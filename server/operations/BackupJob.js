// ============================================================
// BACKUP JOB - CP224
// ============================================================
//
// One bounded attempt: create a dump, look at what was actually
// produced, verify it, and return a result from the CP224
// vocabulary. It decides nothing about policy - that is
// BackupJobContract - and it schedules nothing - that is
// BackupScheduler.
//
// ---- IT DOES NOT MOVE MONEY ----
//
// This module imports no wallet, escrow, withdrawal, deposit,
// settlement, compliance or gameplay code, holds no database
// pool, and issues no SQL. A backup is a read of the database by
// an external process; nothing here can change a balance. Proved
// by B14 and by the Phase 17 source audit, not merely asserted.
//
// ---- IT NEVER SEES A PASSWORD IN ARGV ----
//
// PGPASSWORD is placed in the CHILD PROCESS ENVIRONMENT, exactly
// as CP199's script does. A password in argv is visible to every
// other process on the box through `ps`. Nothing here logs the
// environment, the command line, or any value read from it.
//
// ---- NO SHELL, EVER ----
//
// spawn() with an ARGUMENT ARRAY and no `shell: true`. There is
// no string that gets word-split, so a database name or a path
// containing a quote, a semicolon or a backtick is an argument,
// not syntax. The contract additionally bounds the database name
// to a PostgreSQL identifier before it reaches here, which is
// belt and braces on purpose.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import {
    JOB_RESULT,
    JOB_REASON,
    BACKUP_SCHEDULE_CONFIGURED,
    evaluateBackupOutcome,
    alertSignalFor
} from "./BackupJobContract.js";

/**
 * The PostgreSQL custom-format magic header.
 *
 * The same five bytes CP199's verify-database-backup.mjs checks.
 * Restated rather than imported, because importing that script
 * would execute its `import "dotenv/config"` and its top-level
 * CLI block as a side effect of loading this module - and a
 * backup job that reads .env on import is a backup job with an
 * opinion about configuration it should not have.
 *
 * The test asserts this module and that script agree, so the two
 * copies cannot drift apart silently.
 */
export const CUSTOM_FORMAT_MAGIC = "PGDMP";

/**
 * How long one dump may take before it is abandoned.
 *
 * ---- BOUNDED, BECAUSE SHUTDOWN WAITS ON IT ----
 *
 * An unbounded pg_dump is a shutdown that never completes. Two
 * hours is deliberately generous - a large database on slow disk
 * is slow, not stuck - and deliberately finite.
 */
export const DUMP_TIMEOUT_MS = 7_200_000;

/** The result of a job that was never allowed to start. */
const refused = (reason) => Object.freeze({
    result: JOB_RESULT.NOT_CONFIGURED,
    reason,
    recoveryPoint: false,
    startedAt: null,
    completedAt: null,
    durationMs: null,
    sizeBytes: null,
    alerted: false
});


/**
 * Reads what is actually on disk at `file`.
 *
 * Three separate questions, because they have three separate
 * answers and CP199's script conflated them: does it exist, does
 * it have bytes, and does it carry the archive header. A dump
 * that fails the first is not "empty", and one that fails the
 * third is not "missing".
 *
 * Every filesystem call is wrapped. A permission error while
 * looking at the output must produce a job result, not an
 * exception that escapes into a scheduler tick.
 */
export function inspectOutput(file, { fileSystem = fs } = {}) {

    let stats;

    try {
        stats = fileSystem.statSync(file);
    } catch {
        return { present: false, bytes: null, customFormat: null };
    }

    if (!stats || typeof stats.size !== "number") {
        return { present: false, bytes: null, customFormat: null };
    }

    if (stats.size <= 0) {
        // Present and empty. NOT the same as absent, and the case
        // the previous tooling reported as "OK: 0 bytes written."
        return { present: true, bytes: 0, customFormat: false };
    }

    let handle = null;

    try {

        const head = Buffer.alloc(5);

        handle = fileSystem.openSync(file, "r");
        fileSystem.readSync(handle, head, 0, 5, 0);

        return {
            present: true,
            bytes: stats.size,
            customFormat:
                head.toString("ascii") === CUSTOM_FORMAT_MAGIC
        };

    } catch {

        // Readable enough to stat, not readable enough to inspect.
        // That is a verification question, not an existence one.
        return { present: true, bytes: stats.size, customFormat: null };

    } finally {

        if (handle !== null) {
            try {
                fileSystem.closeSync(handle);
            } catch {
                // A failed close cannot change the answer above.
            }
        }

    }

}


/**
 * Can this directory be written to?
 *
 * Asked by creating the directory and probing it, because
 * `existsSync` answers a different question than "will the write
 * I am about to do succeed". A destination that cannot be written
 * is STORAGE_UNAVAILABLE, and finding that out before spending an
 * hour on pg_dump is the entire point of asking.
 */
export function probeDestination(directory, { fileSystem = fs } = {}) {

    try {

        fileSystem.mkdirSync(directory, { recursive: true });

        // W_OK rather than a test file: a probe file that fails to
        // be cleaned up leaves litter in a backup directory, and
        // CP210 treats an unrecognised file there as something a
        // human must look at.
        fileSystem.accessSync(directory, fs.constants.W_OK);

        return { present: true, writable: true };

    } catch (error) {

        // The ONLY thing taken from the error is its code. A
        // message can carry a path, a username or a mount point.
        const code = error && typeof error.code === "string"
            ? error.code
            : null;

        return {
            present: code !== "ENOENT",
            writable: false
        };

    }

}


/**
 * Runs pg_dump once, as a child process.
 *
 * Returns what happened, never throws, and never reports a
 * credential. `spawn` is given an argument array; there is no
 * shell and no interpolation.
 */
export function runPgDump({
    database,
    file,
    connection = {},
    env = process.env,
    timeoutMs = DUMP_TIMEOUT_MS,
    spawnFn = spawn
} = {}) {

    return new Promise((resolve) => {

        const args = [
            "--host", String(connection.host || "localhost"),
            "--port", String(connection.port || 5432),
            "--username", String(connection.user || "postgres"),
            "--dbname", database,
            "--format", "custom",
            "--no-owner",
            "--no-privileges",
            "--file", file
        ];

        let child;
        let settled = false;
        let timer = null;

        const finish = (outcome) => {

            if (settled) {
                return;
            }

            settled = true;

            if (timer !== null) {
                clearTimeout(timer);
                timer = null;
            }

            resolve(Object.freeze(outcome));

        };

        try {

            child = spawnFn("pg_dump", args, {
                // The password lives HERE and nowhere else.
                env: { ...env, PGPASSWORD: env.DB_PASSWORD },
                // stdout/stderr are discarded rather than
                // inherited. pg_dump's stderr can echo a
                // connection string, and this process logs
                // nothing it did not construct itself.
                stdio: ["ignore", "ignore", "ignore"]
            });

        } catch {

            return finish({
                started: false, exitCode: null, timedOut: false
            });

        }

        if (!child || typeof child.on !== "function") {
            return finish({
                started: false, exitCode: null, timedOut: false
            });
        }

        timer = setTimeout(() => {

            try {
                child.kill("SIGKILL");
            } catch {
                // Already gone. The timeout result stands.
            }

            finish({ started: true, exitCode: null, timedOut: true });

        }, timeoutMs);

        // unref so a pending dump timer cannot by itself hold the
        // process open. The scheduler's drain is what waits.
        if (typeof timer.unref === "function") {
            timer.unref();
        }

        child.on("error", () => {
            finish({
                started: false, exitCode: null, timedOut: false
            });
        });

        child.on("exit", (code) => {
            finish({
                started: true,
                exitCode: typeof code === "number" ? code : null,
                timedOut: false
            });
        });

    });

}


/**
 * One complete backup attempt.
 *
 * ---- IT RETURNS A RESULT. IT DOES NOT THROW. ----
 *
 * Every path - a missing binary, an unwritable directory, a
 * permission error mid-read, a verifier that throws - produces a
 * JOB_RESULT. A scheduler tick must never be the thing that
 * crashes a money-handling server, and the way to guarantee that
 * is for this function to have no uncaught exit.
 *
 * @param {object} options
 * @param {string} options.database  explicit. There is no default.
 * @param {string} options.destination explicit directory.
 * @param {function} [options.sink] the CP223 alerting sink.
 * @returns {Promise<object>} a frozen result
 */
export async function runBackupJob({
    database = null,
    destination = null,
    connection = {},
    env = process.env,
    scheduleConfigured = BACKUP_SCHEDULE_CONFIGURED,
    manualInvocation = false,
    now = () => Date.now(),
    fileSystem = fs,
    spawnFn = spawn,
    timeoutMs = DUMP_TIMEOUT_MS,
    verifier = null,
    sink = null,
    filenameFor = null
} = {}) {

    const startedAt = now();

    // ---- 0. MAY THIS RUN AT ALL? ----
    //
    // Checked before anything is created, so an unconfigured
    // system leaves no trace on disk.
    if (scheduleConfigured === false && manualInvocation !== true) {
        return refused(JOB_REASON.NO_SCHEDULE_CONFIGURED);
    }

    const facts = {
        scheduleConfigured,
        manualInvocation,
        database,
        destination,
        credentialsPresent: Boolean(env && env.DB_PASSWORD)
    };

    // ---- 1. CONFIGURATION, VIA THE CONTRACT ----
    //
    // Asked first with nothing observed yet, so a bad target or a
    // missing credential is refused before a directory is created
    // or a subprocess is spawned.
    const configurationCheck = evaluateBackupOutcome(facts);

    if (configurationCheck.result === JOB_RESULT.CONFIGURATION_INVALID ||
        configurationCheck.result === JOB_RESULT.NOT_CONFIGURED) {

        return finalise(configurationCheck, {
            startedAt, completedAt: now(), sizeBytes: null, sink
        });

    }

    // ---- 2. STORAGE ----
    const probe = probeDestination(destination, { fileSystem });

    facts.destinationPresent = probe.present;
    facts.destinationWritable = probe.writable;

    if (!probe.writable) {
        return finalise(
            evaluateBackupOutcome(facts),
            { startedAt, completedAt: now(), sizeBytes: null, sink });
    }

    // ---- 3. CREATION ----
    const file = path.join(
        destination,
        typeof filenameFor === "function"
            ? filenameFor(database)
            : defaultFilename(database, new Date(startedAt)));

    // Never overwrite. CP199's reasoning, unchanged: overwriting a
    // backup is destroying the thing you were protecting.
    let exists = false;

    try {
        exists = fileSystem.existsSync(file);
    } catch {
        exists = false;
    }

    if (exists) {
        return finalise(
            Object.freeze({
                ...evaluateBackupOutcome({
                    ...facts, dumpStarted: false
                }),
                result: JOB_RESULT.CONFIGURATION_INVALID,
                reason: JOB_REASON.DESTINATION_UNWRITABLE
            }),
            { startedAt, completedAt: now(), sizeBytes: null, sink });
    }

    const dump = await runPgDump({
        database, file, connection, env, timeoutMs, spawnFn
    });

    facts.dumpStarted = dump.started;
    facts.dumpTimedOut = dump.timedOut;
    facts.exitCode = dump.exitCode;

    // ---- 4. WHAT IS ACTUALLY ON DISK ----
    //
    // Asked unconditionally, including after a nonzero exit,
    // because the size of a partial dump is information an
    // operator wants even when the attempt failed.
    const output = inspectOutput(file, { fileSystem });

    facts.outputPresent = output.present;
    facts.outputBytes = output.bytes;
    facts.customFormat = output.customFormat;

    // ---- 5. VERIFICATION ----
    //
    // The injected verifier is the CP211 ladder's entry point. A
    // verifier that throws is VERIFICATION_FAILED, never an
    // exception: a broken verifier must not be able to make a
    // backup look successful OR crash the caller.
    if (output.present && output.bytes > 0 && dump.exitCode === 0) {

        if (typeof verifier === "function") {

            try {

                const verdict = await verifier({
                    file, sizeBytes: output.bytes, database
                });

                facts.verified = verdict === true ||
                    (verdict && verdict.verified === true);

            } catch {

                facts.verifierFaulted = true;

            }

        } else {

            // ---- NO VERIFIER IS NOT A PASS ----
            //
            // Level 1 only: the archive header was read above.
            // That is the weakest rung of the CP211 ladder and it
            // is what an unverified job gets. It is recorded as
            // verified ONLY at level 1, and CP210 requires level 3
            // before a backup is retention-eligible, so this can
            // never by itself unlock deletion.
            facts.verified = output.customFormat === true;

        }

    }

    const outcome = evaluateBackupOutcome(facts);

    return finalise(outcome, {
        startedAt,
        completedAt: now(),
        sizeBytes: output.bytes,
        verificationLevel: typeof verifier === "function"
            ? null
            : "LEVEL_1_ARCHIVE",
        sink
    });

}


/**
 * Attaches timings, and offers the failure to the CP223 sink.
 *
 * ---- ALERTING CANNOT CHANGE THE RESULT ----
 *
 * The result object is built BEFORE the sink is called and is
 * returned unchanged afterwards. The sink call is wrapped, its
 * outcome is ignored, and a sink that throws sets `alerted: false`
 * and nothing else. A backup that succeeded did not stop
 * succeeding because an alert channel is broken.
 */
function finalise(outcome, {
    startedAt, completedAt, sizeBytes, verificationLevel = null, sink
}) {

    const signal = alertSignalFor(outcome.result);

    let alerted = false;

    if (signal !== null && typeof sink === "function") {

        try {

            // The same shape the reconciliation sink consumes:
            // a signal name plus bounded, non-identifying fields.
            // No path, no database name, no host, no byte count
            // that could fingerprint content.
            sink({
                event: signal,
                severity: "CRITICAL",
                health: "DEGRADED",
                outcome: outcome.result,
                classification: outcome.reason,
                occurredAt: new Date(completedAt).toISOString()
            });

            alerted = true;

        } catch {

            // Three layers already sit under this (the sink's own
            // try/catch, the promise .catch, and emitSignal's
            // wrapper). This is the fourth, because the cost of
            // being wrong is a crashed server.
            alerted = false;

        }

    }

    return Object.freeze({
        ...outcome,
        startedAt,
        completedAt,
        durationMs: completedAt - startedAt,
        sizeBytes,
        verificationLevel,
        alertSignal: signal,
        alerted
    });

}


/**
 * The filename CP210's policy already knows how to parse.
 *
 * Deliberately identical to backup-database.mjs's format. A
 * backup this function names and CP210 cannot parse would be
 * MALFORMED_NAME, therefore permanently KEEP, therefore an
 * unbounded directory - so the two must agree, and the test
 * asserts they do against CP210's own parser.
 */
export function defaultFilename(database, at = new Date()) {

    const stamp = at.toISOString().replace(/[:.]/g, "-");

    return `${database}-${stamp}.dump`;

}


export default runBackupJob;

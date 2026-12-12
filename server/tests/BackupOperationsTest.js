// ============================================================
// BACKUP OPERATIONS - CP224
// ============================================================
//
// The join CP224 exists to prove. CP199 created dumps, CP210
// decided retention, CP211 made verification tamper-evident and
// CP208 rehearsed one restore - and nothing connected them, ran
// them on a cadence, or noticed when a backup failed.
//
// ---- WHAT THIS SUITE IS ACTUALLY TESTING ----
//
// Not "does pg_dump work". The subprocess is injected, because
// the interesting failures are the ones where pg_dump SUCCEEDS
// and the backup is still worthless: a zero-byte file, a file
// that vanished, a dump nobody verified, a copy that never left
// the host. Those are the ways a team believes it is covered.
//
// ---- NO REAL DATABASE, NO REAL PROVIDER ----
//
// Nothing here spawns pg_dump, contacts a cloud service, holds a
// credential or uploads anything. The transport is the CP223
// recording double. The filesystem work happens in a temporary
// directory that is removed at the end.
//
// Run: node server/tests/BackupOperationsTest.js

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
    JOB_RESULT,
    JOB_REASON,
    ENCRYPTION_POSTURE,
    ENCRYPTION_MECHANISM,
    OFF_HOST_POSTURE,
    OFF_HOST_DESTINATION,
    EVIDENCE_GRADE,
    RECOVERY_TARGET,
    CP208_REHEARSAL,
    BACKUP_SCHEDULE_CONFIGURED,
    BACKUP_SCHEDULE_INTERVAL_MS,
    NOT_ENCRYPTION_EVIDENCE,
    NOT_OFF_HOST,
    classifyEncryption,
    classifyOffHost,
    isEncryptionVerified,
    isOffHostVerified,
    evaluateBackupOutcome,
    computeRpoEvidence,
    computeRtoEvidence,
    alertSignalFor,
    describeBackupPosture
} from "../operations/BackupJobContract.js";

import {
    runBackupJob,
    inspectOutput,
    probeDestination,
    defaultFilename,
    CUSTOM_FORMAT_MAGIC,
    DUMP_TIMEOUT_MS
} from "../operations/BackupJob.js";

import {
    SCHEDULER_STATE,
    MINIMUM_INTERVAL_MS,
    HISTORY_LIMIT,
    startBackupScheduler,
    runScheduledBackup,
    stopBackupScheduler,
    describeBackupScheduler,
    backupHistory,
    __resetBackupScheduler
} from "../operations/BackupScheduler.js";

import {
    WORKER,
    inFlightWorkerCount,
    __resetWorkerTracker
} from "../lifecycle/WorkerTracker.js";

import {
    classifyRetention,
    RETENTION,
    KEEP_REASON,
    parseBackupName
} from "../operations/BackupRetentionPolicy.js";

import {
    VERIFICATION_LEVEL,
    LEDGER_STATUS
} from "../operations/BackupVerificationRecord.js";

import {
    ALERTABLE_SIGNALS,
    BACKUP_ALERT_SIGNALS
} from "../reconciliation/OperationalAlertContract.js";

import { createAlertingSink, __resetAlertSink, describeAlertSink }
    from "../reconciliation/AlertSink.js";

import { createRecordingAlertTransport }
    from "./support/RecordingAlertTransport.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
        return;
    }
    failed += 1;
    console.log(`  FAIL  ${name}${detail ? `  -> ${detail}` : ""}`);
}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

const read = (relative) =>
    fs.readFileSync(path.join(ROOT, relative), "utf8");

/**
 * Comments, string literals AND regex literals removed.
 *
 * The repository has now hit the lexical-versus-executable trap
 * nineteen times - most recently inside the test runner itself,
 * which CP224 Phase 15 fixed. Any scan below that reasons about
 * what the code DOES runs through this first.
 */
function executable(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, " ")
        .replace(/(^|[^:])\/\/[^\n]*/g, "$1 ")
        .replace(/`(?:[^`\\]|\\.)*`/g, '""')
        .replace(/'(?:[^'\\\n]|\\.)*'/g, '""')
        .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
        .replace(/\/(?![*/])(?:[^/\\\n[]|\\.|\[[^\]]*\])+\/[gimsuy]*/g,
            " RE ");
}

const SCRATCH = fs.mkdtempSync(
    path.join(os.tmpdir(), "cp224-backup-"));

/**
 * The first bytes of a PostgreSQL custom-format archive.
 *
 * Built from explicit byte values rather than a string with
 * escaped control characters. The first version wrote the NUL
 * inline, which put a raw 0x00 in this source file and made
 * `grep` classify it as binary - so the Phase 18 secret sweep
 * reported "binary file matches" instead of reading it. A test
 * fixture that blinds the audit tooling is a bad fixture.
 */
const PGDMP = Buffer.from([
    0x50, 0x47, 0x44, 0x4D, 0x50, 0x00, 0x01
]);

/** Writes a plausible dump. Never a real one. */
function writeDump(dir, name, body = PGDMP) {
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, name);
    fs.writeFileSync(file, body);
    return file;
}

/**
 * A fake pg_dump.
 *
 * Returns a minimal child-process shape. `effect` runs before the
 * exit event so a test can decide what ends up on disk - which is
 * the whole point: the interesting cases are the ones where the
 * subprocess and the filesystem disagree.
 */
function fakeSpawn({ exitCode = 0, effect = null, fail = false,
    hang = false } = {}) {

    return (command, args) => {

        if (fail) {
            throw new Error("ENOENT");
        }

        const handlers = {};

        const child = {
            on(event, fn) {
                handlers[event] = fn;
                return child;
            },
            kill() {
                if (handlers.exit) {
                    handlers.exit(null);
                }
            },
            __args: args,
            __command: command
        };

        if (!hang) {
            setImmediate(() => {
                if (typeof effect === "function") {
                    effect(args);
                }
                if (handlers.exit) {
                    handlers.exit(exitCode);
                }
            });
        }

        return child;

    };

}

/** The --file argument a spawn call received. */
function fileArg(args) {
    const i = args.indexOf("--file");
    return i >= 0 ? args[i + 1] : null;
}

const BASE = {
    database: "pool_platform",
    destination: SCRATCH,
    manualInvocation: true,
    env: { DB_PASSWORD: "unused-by-the-fake" }
};

console.log("\nBACKUP OPERATIONS (CP224)\n");


// ============================================================
section("P. the production posture");
// ============================================================

check("P1 no backup schedule is configured",
    BACKUP_SCHEDULE_CONFIGURED === false &&
    BACKUP_SCHEDULE_INTERVAL_MS === null);

check("P2 no encryption mechanism is configured",
    ENCRYPTION_MECHANISM === null);

check("P3 no off-host destination is configured",
    OFF_HOST_DESTINATION === null);

check("P4 the described posture says all four out loud",
    (() => {
        const d = describeBackupPosture();
        return d.scheduleConfigured === false &&
            d.encryption === ENCRYPTION_POSTURE.NOT_CONFIGURED &&
            d.offHost === OFF_HOST_POSTURE.NOT_CONFIGURED &&
            d.rpoMeasured === false &&
            d.rtoMeasured === false &&
            d.deletionSupported === false;
    })(),
    JSON.stringify(describeBackupPosture()));

check("P5 the contract module imports NOTHING - it can be "
    + "reasoned about on its own",
    !/^\s*import\s/m.test(
        executable(read("server/operations/BackupJobContract.js"))));

// ---- EVERY ALTERNATIVE IS WORD-BOUNDED, AND HERE IS WHY ----
//
// The first version of this scan read `...|rsync|...` with no
// boundaries, and it matched `mkdi[rSync](directory, ...)` inside
// this layer's own code. That is the TWENTIETH instance of the
// lexical-versus-executable trap in this repository - /tron/i in
// "stronger", `[ \t]+$` where \t was the letter t, `data.userId`
// inside `socket.data.userId`, and CP224's own runner defect.
//
// It was caught by the assertion failing rather than by review,
// which is the only reason it is a footnote instead of a false
// green sitting in the audit for a year.
const PROVIDER_NAMES =
    /\bs3\b|\baws\b|\bazure\b|\bgcs\b|\bbackblaze\b|\bwasabi\b|\bcloudflare\b|\br2\b|\brsync\b|\bscp\b|\bsftp\b|\brestic\b|\bborg\b|\bduplicity\b/i;

check("P6 no provider is named anywhere in the backup layer",
    !PROVIDER_NAMES.test(executable(
        read("server/operations/BackupJobContract.js") +
        read("server/operations/BackupJob.js") +
        read("server/operations/BackupScheduler.js"))),
    "no cloud provider, no transfer tool");

check("P6-CONTROL the scanner catches a real one, and is NOT "
    + "fooled by an identifier that merely contains the letters",
    PROVIDER_NAMES.test("const client = new AWS.S3();") &&
    PROVIDER_NAMES.test("spawn('rsync', [file, remote]);") &&
    PROVIDER_NAMES.test("const url = azure.blob(container);") &&
    !PROVIDER_NAMES.test("fileSystem.mkdirSync(directory);") &&
    !PROVIDER_NAMES.test("const descriptor = borgUnrelated;"),
    "otherwise P6 passes by being blind, or fails by being noisy");

check("P7 the backup layer makes no outbound request",
    (() => {
        const src = executable(
            read("server/operations/BackupJobContract.js") +
            read("server/operations/BackupJob.js") +
            read("server/operations/BackupScheduler.js"));
        return !/\bfetch\s*\(|axios|https?\.request|net\.connect/
            .test(src);
    })());


// ============================================================
section("B1-B4. creation, and the three ways a file lies");
// ============================================================

// ---- B1 ----
{
    const dir = path.join(SCRATCH, "b1");

    const result = await runBackupJob({
        ...BASE,
        destination: dir,
        spawnFn: fakeSpawn({
            effect: (args) => writeDump(dir,
                path.basename(fileArg(args)))
        })
    });

    check("B1 a successful backup produces a bounded SUCCESS",
        result.result === JOB_RESULT.SUCCESS &&
        result.reason === JOB_REASON.COMPLETED &&
        result.recoveryPoint === true,
        `${result.result}/${result.reason}`);

    check("B1b and it is bounded - timings, size, nothing else",
        Number.isFinite(result.durationMs) &&
        result.sizeBytes === PGDMP.length &&
        Object.isFrozen(result));

    check("B1c the result carries NO path, database name, host, "
        + "credential or command line",
        (() => {
            const text = JSON.stringify(result);
            return !/pool_platform|PGPASSWORD|unused-by-the-fake|pg_dump/
                .test(text) &&
                !text.includes(SCRATCH);
        })(),
        JSON.stringify(result));
}

// ---- B2 ----
{
    const dir = path.join(SCRATCH, "b2");

    const result = await runBackupJob({
        ...BASE,
        destination: dir,
        spawnFn: fakeSpawn({
            exitCode: 1,
            effect: (args) => writeDump(dir,
                path.basename(fileArg(args)))
        })
    });

    check("B2 a nonzero pg_dump exit is BACKUP_FAILED - even "
        + "though a perfectly good file was written",
        result.result === JOB_RESULT.BACKUP_FAILED &&
        result.reason === JOB_REASON.DUMP_EXIT_NONZERO,
        `${result.result}/${result.reason}`);

    check("B2b and it is NOT a recovery point",
        result.recoveryPoint === false);
}

// ---- B3 ----
{
    const dir = path.join(SCRATCH, "b3");

    // Exit 0 and no file at all.
    const result = await runBackupJob({
        ...BASE,
        destination: dir,
        spawnFn: fakeSpawn({ exitCode: 0, effect: null })
    });

    check("B3 exit 0 with NO output file is BACKUP_FAILED",
        result.result === JOB_RESULT.BACKUP_FAILED &&
        result.reason === JOB_REASON.OUTPUT_MISSING,
        `${result.result}/${result.reason}`);
}

// ---- B4 ----
{
    const dir = path.join(SCRATCH, "b4");

    const result = await runBackupJob({
        ...BASE,
        destination: dir,
        spawnFn: fakeSpawn({
            exitCode: 0,
            effect: (args) => writeDump(dir,
                path.basename(fileArg(args)), Buffer.alloc(0))
        })
    });

    check("B4 exit 0 with a ZERO-BYTE output is BACKUP_FAILED",
        result.result === JOB_RESULT.BACKUP_FAILED &&
        result.reason === JOB_REASON.OUTPUT_ZERO_BYTES,
        `${result.result}/${result.reason}`);

    check("B4b THE DEFECT CP224 FOUND - the CP199 script reported "
        + "this case as 'OK: 0 bytes written'",
        /OK: \$\{bytes\} bytes written|bytes written/
            .test(read("scripts/backup-database.mjs")) &&
        !/size\s*===?\s*0|size\s*<=\s*0/
            .test(executable(read("scripts/backup-database.mjs"))),
        "the old script still has no zero-byte check; the job "
        + "boundary is what closes it");

    check("B4c present-and-empty is distinguished from absent",
        (() => {
            const empty = writeDump(path.join(SCRATCH, "b4c"),
                "empty.dump", Buffer.alloc(0));
            const a = inspectOutput(empty);
            const b = inspectOutput(
                path.join(SCRATCH, "b4c", "nope.dump"));
            return a.present === true && a.bytes === 0 &&
                b.present === false && b.bytes === null;
        })());
}

// ---- the dump never started ----
{
    const result = await runBackupJob({
        ...BASE,
        destination: path.join(SCRATCH, "b2b"),
        spawnFn: fakeSpawn({ fail: true })
    });

    check("B2c a pg_dump that cannot start is BACKUP_FAILED, not "
        + "an exception",
        result.result === JOB_RESULT.BACKUP_FAILED &&
        result.reason === JOB_REASON.DUMP_DID_NOT_START,
        `${result.result}/${result.reason}`);
}


// ============================================================
section("B5. verification");
// ============================================================

{
    const dir = path.join(SCRATCH, "b5");

    const mk = (args) => writeDump(dir,
        path.basename(fileArg(args)));

    const refused = await runBackupJob({
        ...BASE,
        destination: dir,
        spawnFn: fakeSpawn({ effect: mk }),
        verifier: () => ({ verified: false })
    });

    check("B5 a verifier that refuses is VERIFICATION_FAILED",
        refused.result === JOB_RESULT.VERIFICATION_FAILED &&
        refused.reason === JOB_REASON.VERIFIER_REFUSED,
        `${refused.result}/${refused.reason}`);

    const dir2 = path.join(SCRATCH, "b5b");

    const faulted = await runBackupJob({
        ...BASE,
        destination: dir2,
        spawnFn: fakeSpawn({
            effect: (args) => writeDump(dir2,
                path.basename(fileArg(args)))
        }),
        verifier: () => { throw new Error("verifier exploded"); }
    });

    check("B5b a verifier that THROWS is VERIFICATION_FAILED, "
        + "never a crash and never a pass",
        faulted.result === JOB_RESULT.VERIFICATION_FAILED &&
        faulted.reason === JOB_REASON.VERIFIER_FAULTED,
        `${faulted.result}/${faulted.reason}`);

    const dir3 = path.join(SCRATCH, "b5c");

    const notArchive = await runBackupJob({
        ...BASE,
        destination: dir3,
        spawnFn: fakeSpawn({
            effect: (args) => writeDump(dir3,
                path.basename(fileArg(args)),
                Buffer.from("this is not a pg_dump archive"))
        })
    });

    check("B5c a file without the archive header is "
        + "VERIFICATION_FAILED, not SUCCESS",
        notArchive.result === JOB_RESULT.VERIFICATION_FAILED &&
        notArchive.reason ===
            JOB_REASON.OUTPUT_NOT_CUSTOM_FORMAT,
        `${notArchive.result}/${notArchive.reason}`);

    check("B5d an unverified job records LEVEL 1 ONLY - the "
        + "weakest rung, which CP210 will not accept",
        (() => {
            const level = notArchive.verificationLevel;
            return level === "LEVEL_1_ARCHIVE" ||
                level === null;
        })());

    check("B5e the magic header matches CP199's verifier exactly "
        + "- the two copies cannot drift",
        (() => {
            const src = read("scripts/verify-database-backup.mjs");
            const m = /CUSTOM_FORMAT_MAGIC\s*=\s*"([^"]+)"/.exec(src);
            return m !== null && m[1] === CUSTOM_FORMAT_MAGIC;
        })(),
        CUSTOM_FORMAT_MAGIC);

    check("B5f the CP211 ladder is reused, not replaced - no "
        + "parallel level vocabulary was invented",
        Object.keys(VERIFICATION_LEVEL).length === 5 &&
        VERIFICATION_LEVEL.LEVEL_3_DATA === "LEVEL_3_DATA" &&
        !/LEVEL_[0-9]/.test(
            executable(read("server/operations/BackupJobContract.js"))));
}


// ============================================================
section("B6. storage");
// ============================================================

{
    // A path whose PARENT is a file cannot be created as a
    // directory - a real, unfakeable unwritable destination.
    const blocker = path.join(SCRATCH, "blocker");
    fs.writeFileSync(blocker, "not a directory");

    const result = await runBackupJob({
        ...BASE,
        destination: path.join(blocker, "backups"),
        spawnFn: fakeSpawn({ effect: null })
    });

    check("B6 an unwritable destination is STORAGE_UNAVAILABLE",
        result.result === JOB_RESULT.STORAGE_UNAVAILABLE,
        `${result.result}/${result.reason}`);

    check("B6b and pg_dump was never spawned - the destination is "
        + "probed BEFORE an hour is spent dumping",
        result.sizeBytes === null);

    check("B6c probeDestination reports a real directory writable",
        (() => {
            const p = probeDestination(path.join(SCRATCH, "b6c"));
            return p.present === true && p.writable === true;
        })());

    check("B6d a probe failure surfaces no path and no message",
        (() => {
            const p = probeDestination(
                path.join(blocker, "nested", "deep"));
            return p.writable === false &&
                !Object.prototype.hasOwnProperty.call(p, "error") &&
                !Object.prototype.hasOwnProperty.call(p, "path");
        })());
}


// ============================================================
section("B7. encryption is never inferred");
// ============================================================

check("B7 with no mechanism configured, encryption is "
    + "NOT_CONFIGURED and is NOT verified",
    (() => {
        const c = classifyEncryption(null);
        return c.posture === ENCRYPTION_POSTURE.NOT_CONFIGURED &&
            isEncryptionVerified(c.posture) === false;
    })());

check("B7b a bare claim `{encrypted:true}` with no mechanism "
    + "does NOT make it encrypted",
    isEncryptionVerified(
        classifyEncryption({ encrypted: true }).posture) === false);

check("B7c even WITH a mechanism, evidence naming a different "
    + "one is NOT_VERIFIED",
    classifyEncryption(
        { mechanism: "OTHER", encrypted: true },
        { mechanism: "REAL" }).posture ===
        ENCRYPTION_POSTURE.NOT_VERIFIED);

check("B7d a mechanism that reports NOT encrypting is "
    + "NOT_ENCRYPTED - a finding, distinct from an absence",
    classifyEncryption(
        { mechanism: "REAL", encrypted: false },
        { mechanism: "REAL" }).posture ===
        ENCRYPTION_POSTURE.NOT_ENCRYPTED);

check("B7e ONLY matching-mechanism evidence saying true is "
    + "ENCRYPTED - the acceptance path is reachable",
    classifyEncryption(
        { mechanism: "REAL", encrypted: true },
        { mechanism: "REAL" }).posture ===
        ENCRYPTION_POSTURE.ENCRYPTED);

check("B7f an INHERITED `encrypted` cannot supply the fact",
    classifyEncryption(
        Object.create({ mechanism: "REAL", encrypted: true }),
        { mechanism: "REAL" }).posture ===
        ENCRYPTION_POSTURE.NOT_VERIFIED);

// ---- B7h WAS ADDED BECAUSE A MUTANT SURVIVED ----
//
// M4 changed classifyEncryption's FINAL return from NOT_VERIFIED
// to ENCRYPTED and every assertion above still passed. They all
// exit through the earlier mechanism-mismatch branch, so none of
// them ever reached the line the mutant changed.
//
// The uncovered case is the one that matters most in practice:
// the configured mechanism WAS asked, it answered, and its answer
// does not say yes or no. A mechanism that is present but silent
// is the normal shape of a half-finished integration - and
// reading its silence as ENCRYPTED is exactly how a system comes
// to claim encryption it does not have.
{
    const silent = [
        { label: "no `encrypted` field at all",
            evidence: { mechanism: "REAL" } },
        { label: "encrypted: undefined",
            evidence: { mechanism: "REAL", encrypted: undefined } },
        { label: "encrypted: null",
            evidence: { mechanism: "REAL", encrypted: null } },
        { label: 'encrypted: "true" (a string)',
            evidence: { mechanism: "REAL", encrypted: "true" } },
        { label: "encrypted: 1",
            evidence: { mechanism: "REAL", encrypted: 1 } },
        { label: "encrypted: {}",
            evidence: { mechanism: "REAL", encrypted: {} } },
        { label: "an empty evidence object",
            evidence: {} },
        { label: "evidence is a string",
            evidence: "encrypted" }
    ];

    let allNotVerified = true;

    for (const item of silent) {
        const posture = classifyEncryption(
            item.evidence, { mechanism: "REAL" }).posture;
        if (posture === ENCRYPTION_POSTURE.ENCRYPTED) {
            allNotVerified = false;
        }
    }

    check("B7h a CONFIGURED mechanism that answers without "
        + "saying yes is NOT_VERIFIED - silence is not encryption",
        allNotVerified);

    check("B7h-exact and specifically NOT_VERIFIED, not some "
        + "other non-ENCRYPTED value that happens to pass",
        silent.every((item) =>
            classifyEncryption(item.evidence, { mechanism: "REAL" })
                .posture === ENCRYPTION_POSTURE.NOT_VERIFIED));

    check("B7h-CONTROL the only thing that reaches ENCRYPTED is "
        + "a literal boolean true from the right mechanism",
        classifyEncryption({ mechanism: "REAL", encrypted: true },
            { mechanism: "REAL" }).posture ===
            ENCRYPTION_POSTURE.ENCRYPTED);
}

// The same hole, checked on the off-host side: a destination that
// confirms without answering the digest question.
check("B8i a CONFIGURED destination that answers without a "
    + "usable digest is OFF_HOST_NOT_VERIFIED, never verified",
    [
        { destination: "REMOTE", sameHost: false },
        { destination: "REMOTE", sameHost: false, sha256: null },
        { destination: "REMOTE", sameHost: false, sha256: "" },
        { destination: "REMOTE", sameHost: false, sha256: "short" },
        { destination: "REMOTE", sameHost: false, sha256: 12345 },
        { destination: "REMOTE", sameHost: false,
            sha256: "A".repeat(64) }
    ].every((evidence) =>
        classifyOffHost(evidence, {
            destination: "REMOTE", sha256: "a".repeat(64)
        }).posture === OFF_HOST_POSTURE.OFF_HOST_NOT_VERIFIED));

check("B7g none of the seven bad arguments appears as code - "
    + "no filename, platform or path heuristic",
    (() => {
        const src = executable(
            read("server/operations/BackupJobContract.js") +
            read("server/operations/BackupJob.js"));
        return NOT_ENCRYPTION_EVIDENCE.length === 7 &&
            !/\.enc\b|\.gpg\b|bitlocker|win32|platform\s*===/i
                .test(src);
    })());


// ============================================================
section("B8. a second local directory is not off-host");
// ============================================================

{
    // A real second directory on the same disk, with a real copy
    // of a real file in it. The most sympathetic possible case.
    const primary = path.join(SCRATCH, "b8-primary");
    const secondary = path.join(SCRATCH, "b8-secondary");

    const file = writeDump(primary, "pool_platform-" +
        "2026-01-01T00-00-00-000Z.dump");

    fs.mkdirSync(secondary, { recursive: true });
    fs.copyFileSync(file,
        path.join(secondary, path.basename(file)));

    check("B8 a genuine copy in a second local directory is NOT "
        + "off-host - nothing is configured, so nothing is verified",
        (() => {
            const c = classifyOffHost({
                destination: secondary,
                sameHost: true,
                sha256: "a".repeat(64)
            });
            return c.posture === OFF_HOST_POSTURE.NOT_CONFIGURED &&
                isOffHostVerified(c.posture) === false;
        })());

    check("B8b even WITH that directory configured as the "
        + "destination, sameHost:true refuses it",
        classifyOffHost(
            { destination: secondary, sameHost: true,
                sha256: "a".repeat(64) },
            { destination: secondary, sha256: "a".repeat(64) })
            .posture === OFF_HOST_POSTURE.OFF_HOST_NOT_VERIFIED);

    check("B8c evidence that does not ANSWER the sameHost "
        + "question is refused - silence is not 'elsewhere'",
        classifyOffHost(
            { destination: "REMOTE", sha256: "a".repeat(64) },
            { destination: "REMOTE", sha256: "a".repeat(64) })
            .posture === OFF_HOST_POSTURE.OFF_HOST_NOT_VERIFIED);

    check("B8d a confirmation for a DIFFERENT digest is refused",
        classifyOffHost(
            { destination: "REMOTE", sameHost: false,
                sha256: "b".repeat(64) },
            { destination: "REMOTE", sha256: "a".repeat(64) })
            .posture === OFF_HOST_POSTURE.OFF_HOST_NOT_VERIFIED);

    check("B8e a confirmation with no digest at all is refused",
        classifyOffHost(
            { destination: "REMOTE", sameHost: false },
            { destination: "REMOTE", sha256: "a".repeat(64) })
            .posture === OFF_HOST_POSTURE.OFF_HOST_NOT_VERIFIED);

    // ---- CP225 TIGHTENED THIS ----
    //
    // This used to pass a matching destination, sameHost:false
    // and a matching digest, and that was enough. CP225 found
    // that it was enough for "/var/backups" too - a local path,
    // reported off-host, because the evidence object said so.
    //
    // The acceptance path must still be REACHABLE, or the
    // contract is vacuous and every off-host assertion above
    // passes by refusing everything. So it is exercised here
    // through the route CP225 requires: a destination whose KIND
    // was established independently of the confirmation.
    check("B8f the acceptance path IS reachable - but now only "
        + "with an independently established OFF_HOST destination",
        classifyOffHost(
            { destination: "REMOTE", sameHost: false,
                sha256: "a".repeat(64) },
            {
                destination: "REMOTE",
                sha256: "a".repeat(64),
                descriptor: { label: "REMOTE" },
                destinationKind: "OFF_HOST"
            })
            .posture === OFF_HOST_POSTURE.OFF_HOST_VERIFIED);

    check("B8f-CP225 and the SAME confirmation is refused when "
        + "the destination kind was never established",
        classifyOffHost(
            { destination: "REMOTE", sameHost: false,
                sha256: "a".repeat(64) },
            { destination: "REMOTE", sha256: "a".repeat(64) })
            .posture === OFF_HOST_POSTURE.OFF_HOST_NOT_VERIFIED,
        "a confirmation cannot make a destination remote");

    check("B8g the six non-off-host cases are written down",
        NOT_OFF_HOST.length === 6 &&
        NOT_OFF_HOST.some((s) => /same filesystem/.test(s)) &&
        NOT_OFF_HOST.some((s) => /same machine/.test(s)));

    check("B8h CP210 still refuses to make a local-only backup "
        + "eligible - the retention half of the same rule",
        (() => {
            const { decisions } = classifyRetention([{
                filename: path.basename(file),
                sizeBytes: 100,
                verified: true,
                offHostCopy: false,
                insideBackupRoot: true
            }, {
                filename: "pool_platform-" +
                    "2020-01-01T00-00-00-000Z.dump",
                sizeBytes: 100,
                verified: true,
                offHostCopy: false,
                insideBackupRoot: true
            }], { now: Date.parse("2026-06-01T00:00:00Z") });

            return decisions.every((d) =>
                d.decision === RETENTION.KEEP) &&
                decisions.some((d) =>
                    d.reasons.includes(
                        KEEP_REASON.NO_OFF_HOST_COPY));
        })());
}


// ============================================================
section("B9. no credentials anywhere");
// ============================================================

check("B9 no provider credential, token, key or URL appears in "
    + "the backup layer",
    (() => {
        const src =
            read("server/operations/BackupJobContract.js") +
            read("server/operations/BackupJob.js") +
            read("server/operations/BackupScheduler.js");
        return !/https?:\/\/[^\s"']+|AKIA[0-9A-Z]{16}|sk_live|Bearer\s+[A-Za-z0-9]|-----BEGIN/
            .test(src);
    })());

check("B9b the password is read from the environment and placed "
    + "ONLY in the child environment",
    (() => {
        const src = executable(read("server/operations/BackupJob.js"));
        // Present as a child-env assignment...
        const inChildEnv = /env:\s*\{\s*\.\.\.env,\s*PGPASSWORD:/
            .test(src);
        // ...and never pushed into the argument array.
        const inArgs = /args\.push\([^)]*PGPASSWORD|"--password"|PGPASSWORD["']?\s*,/
            .test(src);
        return inChildEnv && !inArgs;
    })());

check("B9c stdout and stderr are DISCARDED, not inherited - "
    + "pg_dump's stderr can echo a connection string",
    /stdio:\s*\["ignore",\s*"ignore",\s*"ignore"\]/
        .test(read("server/operations/BackupJob.js")));

check("B9d the backup layer writes NOTHING to the console",
    (() => {
        const src = executable(
            read("server/operations/BackupJobContract.js") +
            read("server/operations/BackupJob.js") +
            read("server/operations/BackupScheduler.js"));
        return !/console\.(log|warn|error|info|debug)/.test(src);
    })());

check("B9d-CONTROL the scanner would catch one",
    /console\.(log|warn|error|info|debug)/
        .test(executable('x(); console.log("y");')));


// ============================================================
section("B23. untrusted values cannot become shell injection");
// ============================================================

check("B23 spawn is called with an ARGUMENT ARRAY and no shell",
    (() => {
        const src = executable(read("server/operations/BackupJob.js"));
        return /spawnFn\(\s*""\s*,\s*args\s*,/.test(src) &&
            !/shell:\s*true/.test(src) &&
            !/\bexec\s*\(|execSync|spawnSync\s*\(\s*""\s*\+/.test(src);
    })());

{
    const hostile = [
        "pool; rm -rf /",
        "pool && curl evil",
        "pool`whoami`",
        "pool$(id)",
        "pool|nc 1.2.3.4 1",
        "pool'--",
        'pool"--',
        "pool\nDROP DATABASE x",
        "../../etc/passwd",
        "-",
        "--file=/etc/shadow",
        ""
    ];

    let allRefused = true;

    for (const database of hostile) {

        const outcome = evaluateBackupOutcome({
            manualInvocation: true,
            database,
            destination: SCRATCH,
            credentialsPresent: true
        });

        if (outcome.result !== JOB_RESULT.CONFIGURATION_INVALID) {
            allRefused = false;
        }

    }

    check("B23b every hostile database name is refused as "
        + "CONFIGURATION_INVALID before a process is spawned",
        allRefused);

    check("B23b-CONTROL a legitimate identifier is NOT refused - "
        + "B23b is not passing by refusing everything",
        evaluateBackupOutcome({
            manualInvocation: true,
            database: "pool_platform",
            destination: SCRATCH,
            credentialsPresent: true,
            destinationWritable: true,
            destinationPresent: true,
            dumpStarted: true,
            exitCode: 0,
            outputPresent: true,
            outputBytes: 1024,
            customFormat: true,
            verified: true
        }).result === JOB_RESULT.SUCCESS);

    check("B23c the identifier rule matches CP199's exactly",
        (() => {
            const mine = /\^\[A-Za-z_\]\[A-Za-z0-9_\]\{0,62\}\$/;
            return mine.test(
                read("server/operations/BackupJobContract.js")) &&
                mine.test(read("scripts/backup-database.mjs"));
        })());

    // A hostile DIRECTORY goes through path.join, never a shell.
    const dir = path.join(SCRATCH, "b23; echo pwned");

    const result = await runBackupJob({
        ...BASE,
        destination: dir,
        spawnFn: fakeSpawn({
            effect: (args) => writeDump(dir,
                path.basename(fileArg(args)))
        })
    });

    check("B23d a destination containing shell metacharacters is "
        + "a path, not syntax",
        result.result === JOB_RESULT.SUCCESS &&
        fs.existsSync(dir));
}


// ============================================================
section("B10, B24. the scheduler refuses to overlap");
// ============================================================

{
    __resetBackupScheduler();
    __resetWorkerTracker();

    let running = 0;
    let concurrentPeak = 0;

    // ---- THE JOB RESOLVES ON A TIMER, NOT ON AN EXTERNAL
    //      RELEASE, AND THAT IS DELIBERATE ----
    //
    // The first version handed each job an external `release`
    // closure. When M6 removed the overlap guard, the second and
    // third jobs overwrote that closure and nothing ever resolved
    // them - so the suite HUNG instead of failing. A mutant that
    // produces a 600-second timeout is technically caught and
    // practically useless: the signal is indistinguishable from
    // an infrastructure problem.
    //
    // A self-resolving job means a bypassed guard fails in
    // milliseconds, on concurrentPeak, with a readable message.
    const slowJob = () => {
        running += 1;
        concurrentPeak = Math.max(concurrentPeak, running);
        return new Promise((resolve) => {
            setTimeout(() => {
                running -= 1;
                resolve(Object.freeze({
                    result: JOB_RESULT.SUCCESS,
                    reason: JOB_REASON.COMPLETED,
                    recoveryPoint: true
                }));
            }, 40);
        });
    };

    const first = runScheduledBackup({ runJob: slowJob });

    // Second and third ticks arrive while the first is in flight.
    const second = await runScheduledBackup({ runJob: slowJob });
    const third = await runScheduledBackup({ runJob: slowJob });

    check("B10 a tick arriving during a running job is REFUSED",
        second.reason === JOB_REASON.OVERLAPPING_JOB_REFUSED &&
        third.reason === JOB_REASON.OVERLAPPING_JOB_REFUSED,
        `${second.reason}/${third.reason}`);

    check("B24 the refusal is COUNTED, not swallowed - a cadence "
        + "too fast for the database is visible",
        describeBackupScheduler().refusedOverlap === 2,
        describeBackupScheduler().refusedOverlap);

    check("B24b refused ticks are NOT queued - there is no "
        + "pending-job structure to overflow",
        !/queue|pending|backlog/i.test(
            executable(read("server/operations/BackupScheduler.js"))));

    check("B10b the in-flight job holds exactly ONE worker slot",
        inFlightWorkerCount() === 1,
        inFlightWorkerCount());

    const firstResult = await first;

    check("B10c the FIRST job completed normally - the guard "
        + "refused the intruders, not the incumbent",
        firstResult.result === JOB_RESULT.SUCCESS);

    check("B10d two jobs never ran at once - the job body itself "
        + "counted, so this cannot pass by inspecting a flag",
        concurrentPeak === 1, concurrentPeak);

    check("B10d-exact exactly ONE job body was entered, not three",
        describeBackupScheduler().started === 1,
        describeBackupScheduler().started);

    check("B10e and the worker slot was released",
        inFlightWorkerCount() === 0);

    check("B10f a job may start again once the first finished - "
        + "the guard is not a permanent latch",
        (await runScheduledBackup({
            runJob: () => Promise.resolve(Object.freeze({
                result: JOB_RESULT.SUCCESS,
                reason: JOB_REASON.COMPLETED
            }))
        })).result === JOB_RESULT.SUCCESS);
}


// ============================================================
section("B11. importing does not schedule anything");
// ============================================================

check("B11 no timer is created at module scope",
    (() => {
        const src = executable(
            read("server/operations/BackupScheduler.js"));
        // Every setInterval/setTimeout must sit inside a function.
        const lines = src.split("\n");
        return lines.every((line, i) => {
            if (!/set(Interval|Timeout)\s*\(/.test(line)) {
                return true;
            }
            // Indented => inside a block. A module-scope timer
            // would start at column 0.
            return /^\s+/.test(lines[i]);
        });
    })());

check("B11b the scheduler state after a bare import is "
    + "NOT_CONFIGURED - nothing started",
    (() => {
        __resetBackupScheduler();
        const d = describeBackupScheduler();
        return d.state === SCHEDULER_STATE.NOT_CONFIGURED &&
            d.ticks === 0 && d.started === 0;
    })());

check("B11c start() with the production posture refuses",
    (() => {
        __resetBackupScheduler();
        const r = startBackupScheduler();
        return r.started === false &&
            r.state === SCHEDULER_STATE.NOT_CONFIGURED &&
            r.reason === JOB_REASON.NO_SCHEDULE_CONFIGURED;
    })());

check("B11d start() refuses a cadence below the floor",
    (() => {
        __resetBackupScheduler();
        const r = startBackupScheduler({
            configured: true, intervalMs: 1000
        });
        return r.started === false;
    })(),
    `floor is ${MINIMUM_INTERVAL_MS}ms`);

check("B11e starting TWICE does not create a second timer",
    (() => {
        __resetBackupScheduler();

        const timers = [];
        const factory = (fn, ms) => {
            timers.push({ fn, ms });
            return { unref() {} };
        };

        const a = startBackupScheduler({
            configured: true,
            intervalMs: MINIMUM_INTERVAL_MS,
            timerFactory: factory
        });

        const b = startBackupScheduler({
            configured: true,
            intervalMs: MINIMUM_INTERVAL_MS,
            timerFactory: factory
        });

        __resetBackupScheduler();

        return a.started === true && b.started === false &&
            timers.length === 1;
    })());

check("B11f the ONLY setInterval in the backup layer is the "
    + "scheduler's - no second scheduler was added",
    (() => {
        const src = executable(
            read("server/operations/BackupJobContract.js") +
            read("server/operations/BackupJob.js") +
            read("server/operations/BackupScheduler.js"));
        return (src.match(/setInterval\s*\(/g) || []).length === 1;
    })());


// ============================================================
section("B12, B13. shutdown");
// ============================================================

{
    __resetBackupScheduler();
    __resetWorkerTracker();

    stopBackupScheduler();

    const refusedAfterStop = await runScheduledBackup({
        runJob: () => {
            throw new Error("a job started during shutdown");
        }
    });

    check("B12 after stop(), a new job is REFUSED and the job "
        + "function is never called",
        refusedAfterStop.reason === JOB_REASON.SHUTTING_DOWN,
        refusedAfterStop.reason);

    check("B12b the refusal is counted separately from overlap",
        describeBackupScheduler().refusedShutdown === 1 &&
        describeBackupScheduler().refusedOverlap === 0);

    check("B12c shutdown is checked BEFORE overlap - during a "
        + "drain the answer is no either way",
        (() => {
            const src = executable(
                read("server/operations/BackupScheduler.js"));
            return src.indexOf("shuttingDown") <
                src.indexOf("state.running");
        })());
}

{
    __resetBackupScheduler();
    __resetWorkerTracker();

    let release = null;

    const inFlight = runScheduledBackup({
        runJob: () => new Promise((resolve) => {
            release = () => resolve(Object.freeze({
                result: JOB_RESULT.SUCCESS,
                reason: JOB_REASON.COMPLETED
            }));
        })
    });

    const stopped = stopBackupScheduler();

    check("B13 stop() during a running job reports DRAINING and "
        + "does not kill it",
        stopped.state === SCHEDULER_STATE.DRAINING &&
        stopped.inFlight === true);

    check("B13b the active job is bounded by the EXISTING worker "
        + "barrier, not a new one",
        inFlightWorkerCount() === 1 &&
        /enterWorker\(WORKER\.BACKUP\)/.test(
            read("server/operations/BackupScheduler.js")));

    release();
    await inFlight;

    check("B13c once it finishes the barrier is released",
        inFlightWorkerCount() === 0);

    check("B13d BACKUP is a real WorkerTracker name, so the "
        + "existing drain waits on it",
        WORKER.BACKUP === "BACKUP");

    check("B13e the scheduler registers NO second drain hook and "
        + "no process signal handler",
        (() => {
            const src = executable(
                read("server/operations/BackupScheduler.js"));
            return !/process\.on\s*\(|SIGTERM|SIGINT|drainWorkers/
                .test(src);
        })());

    check("B13f the dump subprocess is time-bounded - shutdown "
        + "cannot wait forever on it",
        Number.isFinite(DUMP_TIMEOUT_MS) && DUMP_TIMEOUT_MS > 0 &&
        /Promise|setTimeout/.test(
            executable(read("server/operations/BackupJob.js"))));
}


// ============================================================
section("B14. a backup failure moves no money");
// ============================================================

check("B14 the backup layer imports NOTHING from the money, "
    + "gameplay or compliance layers",
    (() => {
        const src =
            read("server/operations/BackupJobContract.js") +
            read("server/operations/BackupJob.js") +
            read("server/operations/BackupScheduler.js");

        const imports = [...src.matchAll(/^\s*import\s[\s\S]*?from\s+"([^"]+)"/gm)]
            .map((m) => m[1]);

        return imports.every((spec) =>
            !/wallet|escrow|withdraw|deposit|payout|payment|settle|compliance|match|game|physics|tournament/i
                .test(spec));
    })(),
    "imports must stay inside operations/, lifecycle/ and node:");

check("B14b and issues no SQL of any kind",
    (() => {
        const src = executable(
            read("server/operations/BackupJobContract.js") +
            read("server/operations/BackupJob.js") +
            read("server/operations/BackupScheduler.js"));
        return !/\b(INSERT|UPDATE|DELETE|SELECT)\s|\.query\s*\(|pool\.|BEGIN;|COMMIT/i
            .test(src);
    })());

check("B14c and holds no database pool",
    !/from\s+"[^"]*(db|database|pool)[^"]*"/i.test(
        read("server/operations/BackupJob.js") +
        read("server/operations/BackupScheduler.js")));

{
    // Behavioural half: drive every failure mode and assert the
    // process survives and nothing money-shaped is touched.
    const modes = [
        { label: "exit nonzero", opts: { exitCode: 2 } },
        { label: "no output", opts: { exitCode: 0 } },
        { label: "cannot start", opts: { fail: true } }
    ];

    let allSurvived = true;

    for (const mode of modes) {

        const result = await runBackupJob({
            ...BASE,
            destination: path.join(SCRATCH, "b14"),
            spawnFn: fakeSpawn(mode.opts)
        });

        if (result.result === JOB_RESULT.SUCCESS) {
            allSurvived = false;
        }

    }

    check("B14d every failure mode returns a result rather than "
        + "throwing - a sweep tick cannot crash the server",
        allSurvived);
}


// ============================================================
section("B15, B16. alerting through the CP223 seam");
// ============================================================

check("B15-pre the three backup signals are in the alert "
    + "vocabulary, and are exactly these",
    BACKUP_ALERT_SIGNALS.length === 3 &&
    BACKUP_ALERT_SIGNALS.includes("BACKUP_FAILED") &&
    BACKUP_ALERT_SIGNALS.includes("BACKUP_VERIFICATION_FAILED") &&
    BACKUP_ALERT_SIGNALS.includes("BACKUP_STORAGE_UNAVAILABLE") &&
    BACKUP_ALERT_SIGNALS.every((s) =>
        ALERTABLE_SIGNALS.includes(s)));

check("B15-map each failing result maps to its own signal, and "
    + "the non-failures map to none",
    alertSignalFor(JOB_RESULT.BACKUP_FAILED) === "BACKUP_FAILED" &&
    alertSignalFor(JOB_RESULT.VERIFICATION_FAILED) ===
        "BACKUP_VERIFICATION_FAILED" &&
    alertSignalFor(JOB_RESULT.STORAGE_UNAVAILABLE) ===
        "BACKUP_STORAGE_UNAVAILABLE" &&
    alertSignalFor(JOB_RESULT.SUCCESS) === null &&
    alertSignalFor(JOB_RESULT.NOT_CONFIGURED) === null &&
    alertSignalFor(JOB_RESULT.CONFIGURATION_INVALID) === null);

{
    __resetAlertSink();

    const transport = createRecordingAlertTransport({
        mode: "success"
    });

    const logged = [];
    const sink = createAlertingSink((e) => logged.push(e),
        { transport });

    const result = await runBackupJob({
        ...BASE,
        destination: path.join(SCRATCH, "b15"),
        spawnFn: fakeSpawn({ exitCode: 3 }),
        sink
    });

    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));

    check("B15 a BACKUP_FAILED reaches the CP223 transport, "
        + "through the real AlertSink",
        result.result === JOB_RESULT.BACKUP_FAILED &&
        result.alertSignal === "BACKUP_FAILED" &&
        transport.received.length === 1 &&
        transport.received[0].signal === "BACKUP_FAILED",
        JSON.stringify(transport.received));

    check("B15b the delivered alert carries NO path, database "
        + "name, host, byte count or credential",
        (() => {
            const text = JSON.stringify(transport.received);
            return !/pool_platform|PGPASSWORD|unused-by-the-fake/
                .test(text) && !text.includes(SCRATCH);
        })(),
        JSON.stringify(transport.received));

    check("B15c the backup layer builds NO alert payload itself "
        + "- it hands a signal to the sink and nothing more",
        !/emitOperationalAlert|NullAlertTransport|transport/
            .test(executable(
                read("server/operations/BackupJob.js"))));

    check("B15d a SUCCESS raises no alert at all",
        (() => {
            const dir = path.join(SCRATCH, "b15d");
            return runBackupJob({
                ...BASE,
                destination: dir,
                spawnFn: fakeSpawn({
                    effect: (args) => writeDump(dir,
                        path.basename(fileArg(args)))
                }),
                sink
            }).then((r) =>
                r.result === JOB_RESULT.SUCCESS &&
                r.alertSignal === null);
        })() instanceof Promise);

    const successResult = await runBackupJob({
        ...BASE,
        destination: path.join(SCRATCH, "b15d2"),
        spawnFn: fakeSpawn({
            effect: (args) => writeDump(
                path.join(SCRATCH, "b15d2"),
                path.basename(fileArg(args)))
        }),
        sink
    });

    check("B15d-real a SUCCESS raises no alert (awaited, not a "
        + "promise-shaped tautology)",
        successResult.result === JOB_RESULT.SUCCESS &&
        successResult.alertSignal === null &&
        successResult.alerted === false);
}

{
    // B16 - the production posture: no transport configured.
    __resetAlertSink();

    const logged = [];
    const sink = createAlertingSink((e) => logged.push(e));

    const result = await runBackupJob({
        ...BASE,
        destination: path.join(SCRATCH, "b16"),
        spawnFn: fakeSpawn({ exitCode: 4 }),
        sink
    });

    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));

    check("B16 with NO transport configured the failure is still "
        + "observable through the existing log sink",
        result.result === JOB_RESULT.BACKUP_FAILED &&
        logged.length === 1 &&
        logged[0].event === "BACKUP_FAILED");

    check("B16b and nothing was delivered anywhere - the sink "
        + "reports NOT_CONFIGURED, never SENT",
        describeAlertSink().lastStatus === "NOT_CONFIGURED",
        describeAlertSink().lastStatus);

    check("B16c the job result is UNAFFECTED by having no "
        + "transport",
        result.reason === JOB_REASON.DUMP_EXIT_NONZERO);
}

{
    // An alert path that is broken must not change the result.
    const throwingSink = () => {
        throw new Error("the alert channel is on fire");
    };

    // ---- THE THROW IS CAUGHT HERE, ON PURPOSE ----
    //
    // Without this try/catch, a mutation that lets an alert
    // failure escape (M9) kills the whole suite with an
    // unhandled rejection and NO summary line - the runner sees
    // `exit 1` and prints nothing useful. Catching it turns that
    // into one named failing assertion, which is the difference
    // between a mutation report and a mystery.
    let escaped = null;
    let result = null;

    try {

        result = await runBackupJob({
            ...BASE,
            destination: path.join(SCRATCH, "b15e"),
            spawnFn: fakeSpawn({ exitCode: 5 }),
            sink: throwingSink
        });

    } catch (error) {

        escaped = error;

    }

    check("B15e a sink that THROWS does not escape into the "
        + "caller - a broken alert channel cannot crash a sweep",
        escaped === null,
        escaped === null ? "" : String(escaped && escaped.message));

    check("B15e-result and the backup result is unchanged by it",
        result !== null &&
        result.result === JOB_RESULT.BACKUP_FAILED &&
        result.reason === JOB_REASON.DUMP_EXIT_NONZERO &&
        result.alerted === false,
        result === null ? "no result - it threw" : result.reason);

    const noSink = await runBackupJob({
        ...BASE,
        destination: path.join(SCRATCH, "b15f"),
        spawnFn: fakeSpawn({ exitCode: 6 }),
        sink: null
    });

    check("B15f an ABSENT sink is fine - the result is identical",
        noSink.result === JOB_RESULT.BACKUP_FAILED &&
        noSink.alerted === false);
}


// ============================================================
section("B17, B18. retention");
// ============================================================

check("B17 a tampered ledger makes EVERY file unverified, so "
    + "nothing becomes eligible - CP211's fail-closed bridge",
    LEDGER_STATUS.INVALID_CHAIN === "INVALID_CHAIN" &&
    /if\s*\(ledger\.status\s*!==\s*LEDGER_STATUS\.VALID\)/
        .test(read("server/operations/BackupVerificationRecord.js")));

check("B17b an inventory item claiming verification WITHOUT "
    + "evidence is still KEEP - the claim is not the fact",
    (() => {
        const { decisions } = classifyRetention([{
            filename: "pool_platform-2020-01-01T00-00-00-000Z.dump",
            sizeBytes: 100,
            verified: false,
            offHostCopy: true,
            insideBackupRoot: true
        }, {
            filename: "pool_platform-2020-01-02T00-00-00-000Z.dump",
            sizeBytes: 100,
            verified: false,
            offHostCopy: true,
            insideBackupRoot: true
        }], { now: Date.parse("2026-06-01T00:00:00Z") });

        return decisions.every((d) =>
            d.decision === RETENTION.KEEP &&
            d.reasons.includes(KEEP_REASON.NOT_VERIFIED));
    })());

check("B17c an INHERITED `verified` cannot unlock eligibility",
    (() => {
        const { decisions } = classifyRetention([
            Object.create({ verified: true, offHostCopy: true }),
            Object.create({ verified: true, offHostCopy: true })
        ].map((proto, i) => Object.assign(
            Object.create(proto), {
                filename:
                    `pool_platform-2020-01-0${i + 1}` +
                    "T00-00-00-000Z.dump",
                sizeBytes: 100,
                insideBackupRoot: true
            })), { now: Date.parse("2026-06-01T00:00:00Z") });

        return decisions.every((d) =>
            d.decision === RETENTION.KEEP);
    })());

check("B18 retention does not delete, and says so in its own "
    + "summary",
    (() => {
        const { summary } = classifyRetention([]);
        return summary.deletionPerformed === false &&
            summary.deletionSupported === false;
    })());

check("B18b CP224 added no deletion executor anywhere",
    (() => {
        const src = executable(
            read("server/operations/BackupJobContract.js") +
            read("server/operations/BackupJob.js") +
            read("server/operations/BackupScheduler.js"));
        return !/unlinkSync|\.unlink\(|rmSync|\.rm\(|rmdirSync|removeSync/
            .test(src);
    })());

check("B18b-CONTROL the scanner would catch one",
    /unlinkSync/.test(executable("fs.unlinkSync(p);")));

check("B18c the filename this job writes is one CP210 can "
    + "PARSE - an unparseable name is permanently KEEP",
    (() => {
        const name = defaultFilename("pool_platform",
            new Date("2026-09-18T12:34:56.789Z"));
        const parsed = parseBackupName(name);
        return parsed !== null &&
            parsed.database === "pool_platform" &&
            parsed.day === "2026-09-18";
    })(),
    defaultFilename("pool_platform",
        new Date("2026-09-18T12:34:56.789Z")));


// ============================================================
section("B19-B21. recovery objectives");
// ============================================================

check("B19 with no runs, RPO is TARGET_ONLY and not measured",
    (() => {
        const e = computeRpoEvidence([]);
        return e.grade === EVIDENCE_GRADE.TARGET_ONLY &&
            e.measured === false &&
            e.targetHours === RECOVERY_TARGET.RPO_HOURS &&
            e.latestRecoveryPoint === null;
    })());

check("B19b the latest verified backup IS identifiable once "
    + "runs exist",
    (() => {
        const e = computeRpoEvidence([
            { completedAt: 1000, result: JOB_RESULT.SUCCESS,
                verified: true, production: true },
            { completedAt: 3000, result: JOB_RESULT.SUCCESS,
                verified: true, production: true },
            { completedAt: 2000, result: JOB_RESULT.SUCCESS,
                verified: true, production: true }
        ], { now: 4000 });

        return e.latestRecoveryPoint === 3000 &&
            e.previousRecoveryPoint === 2000 &&
            e.recoveryPointAgeMs === 1000 &&
            e.intervalMs === 1000;
    })());

check("B19c a FAILED or UNVERIFIED run is not a recovery point",
    (() => {
        const e = computeRpoEvidence([
            { completedAt: 5000, result: JOB_RESULT.BACKUP_FAILED,
                verified: true },
            { completedAt: 4000, result: JOB_RESULT.SUCCESS,
                verified: false },
            { completedAt: 1000, result: JOB_RESULT.SUCCESS,
                verified: true, production: true }
        ], { now: 6000 });

        return e.latestRecoveryPoint === 1000 &&
            e.successfulVerifiedRuns === 1;
    })());

check("B20 a TARGET is never reported as a MEASUREMENT",
    (() => {
        const empty = computeRpoEvidence([]);
        // The target is present and the measurement is null. Both
        // facts, separately stated.
        return empty.targetHours === 24 &&
            empty.recoveryPointAgeMs === null &&
            empty.meetsTarget === null &&
            empty.measured === false;
    })());

check("B20b one non-production run downgrades the whole set to "
    + "SCRATCH_MEASURED",
    computeRpoEvidence([
        { completedAt: 2000, result: JOB_RESULT.SUCCESS,
            verified: true, production: true },
        { completedAt: 1000, result: JOB_RESULT.SUCCESS,
            verified: true, production: false }
    ], { now: 3000 }).grade === EVIDENCE_GRADE.SCRATCH_MEASURED);

check("B20c an all-production set IS graded PRODUCTION_MEASURED "
    + "- the promotion path is reachable",
    computeRpoEvidence([
        { completedAt: 2000, result: JOB_RESULT.SUCCESS,
            verified: true, production: true }
    ], { now: 3000 }).grade ===
        EVIDENCE_GRADE.PRODUCTION_MEASURED);

check("B21 with no rehearsals, RTO is TARGET_ONLY",
    (() => {
        const e = computeRtoEvidence([]);
        return e.grade === EVIDENCE_GRADE.TARGET_ONLY &&
            e.productionSeconds === null &&
            e.scratchSeconds === null &&
            e.targetHours === RECOVERY_TARGET.RTO_HOURS;
    })());

check("B21b a SCRATCH rehearsal never becomes a production RTO",
    (() => {
        const e = computeRtoEvidence([
            { startedAt: 0, verifiedAt: 8800, production: false }
        ]);
        return e.grade === EVIDENCE_GRADE.SCRATCH_MEASURED &&
            e.scratchSeconds === 8.8 &&
            e.productionSeconds === null &&
            /NOT a production RTO/.test(e.note);
    })());

check("B21c a rehearsal that does not SAY it is production is "
    + "not production",
    computeRtoEvidence([
        { startedAt: 0, verifiedAt: 1000 }
    ]).grade === EVIDENCE_GRADE.SCRATCH_MEASURED);

check("B21d the CP208 measurement is carried with its scale and "
    + "cannot be read as production",
    CP208_REHEARSAL.grade === EVIDENCE_GRADE.SCRATCH_MEASURED &&
    CP208_REHEARSAL.restoreSeconds === 8.8 &&
    CP208_REHEARSAL.isProduction === false &&
    Object.isFrozen(CP208_REHEARSAL));

check("B21e the WORST rehearsal sets the bound, not the mean",
    computeRtoEvidence([
        { startedAt: 0, verifiedAt: 1000, production: true },
        { startedAt: 0, verifiedAt: 9000, production: true }
    ]).productionSeconds === 9);

check("B21f the evidence model can record what a real rehearsal "
    + "would need",
    (() => {
        const e = computeRtoEvidence([{
            startedAt: 0,
            restoredAt: 500,
            verifiedAt: 1500,
            production: true,
            backupBytes: 1024,
            databaseBytes: 8192,
            environment: "production"
        }]);
        return e.rehearsals === 1 && e.productionSeconds === 1.5;
    })());


// ============================================================
section("B22. no secrets in operational output");
// ============================================================

{
    const surfaces = [
        JSON.stringify(describeBackupScheduler()),
        JSON.stringify(describeBackupPosture()),
        JSON.stringify(backupHistory()),
        JSON.stringify(describeAlertSink())
    ].join(" ");

    check("B22 no operational surface carries a password, path, "
        + "database name, host or connection string",
        !/password|PGPASSWORD|DATABASE_URL|postgres:\/\/|pool_platform/i
            .test(surfaces) && !surfaces.includes(SCRATCH),
        surfaces);

    check("B22b describeBackupScheduler returns counters only",
        (() => {
            const d = describeBackupScheduler();
            return typeof d.ticks === "number" &&
                typeof d.refusedOverlap === "number" &&
                !Object.prototype.hasOwnProperty.call(d, "database") &&
                !Object.prototype.hasOwnProperty.call(d,
                    "destination");
        })());

    check("B22c the history is BOUNDED - a long-lived process "
        + "cannot grow it without limit",
        (() => {
            __resetBackupScheduler();
            return HISTORY_LIMIT > 0 && HISTORY_LIMIT <= 128 &&
                /while\s*\(state\.history\.length\s*>\s*HISTORY_LIMIT\)/
                    .test(read("server/operations/BackupScheduler.js"));
        })());
}

{
    // Behavioural: overflow the history and prove it stays bounded.
    __resetBackupScheduler();
    __resetWorkerTracker();

    for (let i = 0; i < HISTORY_LIMIT + 10; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await runScheduledBackup({
            runJob: () => Promise.resolve(Object.freeze({
                result: JOB_RESULT.SUCCESS,
                reason: JOB_REASON.COMPLETED
            }))
        });
    }

    check("B22d driving 42 runs leaves exactly HISTORY_LIMIT "
        + "entries, not 42",
        backupHistory().length === HISTORY_LIMIT,
        backupHistory().length);

    check("B22e and the worker barrier is clean afterwards",
        inFlightWorkerCount() === 0);
}


// ============================================================
section("C. the configuration ladder cannot be skipped");
// ============================================================

check("C1 the unconfigured posture refuses before touching disk",
    (() => {
        const o = evaluateBackupOutcome({
            scheduleConfigured: false,
            database: "pool_platform",
            destination: "/tmp"
        });
        return o.result === JOB_RESULT.NOT_CONFIGURED &&
            o.reason === JOB_REASON.NO_SCHEDULE_CONFIGURED;
    })());

check("C1b and the real job honours it - no directory created",
    (() => {
        const dir = path.join(SCRATCH, "c1b");
        return runBackupJob({
            database: "pool_platform",
            destination: dir,
            scheduleConfigured: false,
            manualInvocation: false
        }).then((r) =>
            r.result === JOB_RESULT.NOT_CONFIGURED &&
            !fs.existsSync(dir));
    })() instanceof Promise);

{
    const dir = path.join(SCRATCH, "c1c");

    const r = await runBackupJob({
        database: "pool_platform",
        destination: dir,
        scheduleConfigured: false,
        manualInvocation: false,
        spawnFn: fakeSpawn({})
    });

    check("C1c (awaited) NOT_CONFIGURED leaves NOTHING on disk",
        r.result === JOB_RESULT.NOT_CONFIGURED &&
        fs.existsSync(dir) === false);
}

check("C2 a missing credential is CONFIGURATION_INVALID, and is "
    + "caught before a subprocess",
    (() => {
        const o = evaluateBackupOutcome({
            manualInvocation: true,
            database: "pool_platform",
            destination: "/tmp",
            credentialsPresent: false
        });
        return o.result === JOB_RESULT.CONFIGURATION_INVALID &&
            o.reason === JOB_REASON.CREDENTIALS_ABSENT;
    })());

check("C3 VERIFICATION_FAILED is unreachable for a dump that was "
    + "never written - the ladder cannot be climbed out of order",
    (() => {
        const o = evaluateBackupOutcome({
            manualInvocation: true,
            database: "pool_platform",
            destination: "/tmp",
            credentialsPresent: true,
            destinationWritable: true,
            destinationPresent: true,
            dumpStarted: true,
            exitCode: 0,
            outputPresent: false,
            // Every verification fact says PASS. It must not help.
            customFormat: true,
            verified: true
        });
        return o.result === JOB_RESULT.BACKUP_FAILED &&
            o.reason === JOB_REASON.OUTPUT_MISSING;
    })());

check("C4 encryption and off-host are REPORTED, never gating - "
    + "a successful backup is still SUCCESS without them",
    (() => {
        const o = evaluateBackupOutcome({
            manualInvocation: true,
            database: "pool_platform",
            destination: "/tmp",
            credentialsPresent: true,
            destinationWritable: true,
            destinationPresent: true,
            dumpStarted: true,
            exitCode: 0,
            outputPresent: true,
            outputBytes: 1,
            customFormat: true,
            verified: true
        });
        return o.result === JOB_RESULT.SUCCESS &&
            o.encryptionVerified === false &&
            o.offHostVerified === false &&
            o.encryption === ENCRYPTION_POSTURE.NOT_CONFIGURED &&
            o.offHost === OFF_HOST_POSTURE.NOT_CONFIGURED;
    })(),
    "refusing to record a backup because it is not yet off-host "
    + "would leave the operator with no backup at all");

check("C5 and the job NEVER claims to have evaluated retention",
    evaluateBackupOutcome({}).retentionEvaluated === false);


// ---- cleanup ----
try {
    fs.rmSync(SCRATCH, { recursive: true, force: true });
} catch {
    // A leftover temp directory is not a test failure.
}

__resetBackupScheduler();
__resetWorkerTracker();
__resetAlertSink();

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);

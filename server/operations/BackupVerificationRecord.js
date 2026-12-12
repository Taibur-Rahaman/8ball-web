import crypto from "crypto";
import fs from "fs";
import path from "path";

// ============================================================
// BACKUP VERIFICATION RECORD - TAMPER-EVIDENT EVIDENCE
// ============================================================
//
// CP211. CP210's retention policy treats verification as a
// precondition for deletion eligibility, and then has no way to
// learn whether anything was verified - so `report-backup-retention`
// honestly reports NOT_VERIFIED for every file and nothing can
// ever become eligible.
//
// This is the evidence layer that closes that, and its entire
// design follows from one rule:
//
//     THE CALLER IS NOT TRUSTED TO SAY A BACKUP IS GOOD.
//
// A `{ verified: true }` field is not evidence, it is an
// assertion. Anyone who can write the evidence file can write
// that field, and a retention policy that consumes it would
// delete backups on the strength of a string somebody typed.
//
// So:
//
//   * The SHA-256 is computed HERE, from the artifact's bytes. A
//     caller-supplied digest is rejected outright, not merely
//     ignored - accepting the field at all would invite someone
//     to believe it mattered.
//
//   * The byte size is measured HERE.
//
//   * The record is bound to the artifact by that digest, so a
//     record whose backup changed by one byte no longer matches
//     it.
//
//   * Records are chained, so removing, editing, reordering or
//     inserting one breaks every record after it.
//
// ---- WHAT THIS IS NOT ----
//
// A local hash chain is tamper-EVIDENT, not tamper-PROOF.
//
// An attacker with write access to BOTH the backup directory and
// the ledger can recompute the whole chain and produce a
// perfectly consistent lie. Nothing in a single local file can
// prevent that; detecting it requires the chain head to be
// witnessed somewhere the attacker does not control.
//
// That is stated plainly rather than papered over:
//
//     EXTERNAL_TAMPER_ANCHOR = NOT_IMPLEMENTED
//
// What the chain does buy is real: it converts silent edits into
// loud ones, which is what turns "the ledger says verified" into
// something an operator can reason about.

/** The verification ladder. CP210 §6, restated. */
export const VERIFICATION_LEVEL = Object.freeze({
    /** Archive header / pg_restore --list. NOT a rehearsal. */
    LEVEL_1_ARCHIVE: "LEVEL_1_ARCHIVE",

    /** Schema restored into a scratch database. */
    LEVEL_2_SCHEMA: "LEVEL_2_SCHEMA",

    /** Row counts, identities and sums matched after restore. */
    LEVEL_3_DATA: "LEVEL_3_DATA",

    /** The application started and answered on the restored copy. */
    LEVEL_4_APPLICATION: "LEVEL_4_APPLICATION",

    /** Append-only triggers refused UPDATE/DELETE/TRUNCATE. */
    LEVEL_5_CONTROLS: "LEVEL_5_CONTROLS"
});

/** The outcome a verification may record. */
export const VERIFICATION_RESULT = Object.freeze({
    PASSED: "PASSED",
    FAILED: "FAILED"
});

/** What the reader concluded about the ledger. */
export const LEDGER_STATUS = Object.freeze({
    VALID: "VALID",
    INVALID_CHAIN: "INVALID_CHAIN",
    INVALID_RECORD: "INVALID_RECORD",
    ARTIFACT_CHANGED: "ARTIFACT_CHANGED",
    ARTIFACT_MISSING: "ARTIFACT_MISSING",
    DUPLICATE_IDENTITY: "DUPLICATE_IDENTITY",
    EMPTY: "EMPTY"
});

/**
 * The first link. A fixed, obviously-not-a-hash value so the
 * genesis record is recognisable and cannot be confused with a
 * real predecessor.
 */
export const GENESIS_HASH = "0".repeat(64);

/** The ledger filename, inside the backup directory. */
export const LEDGER_FILENAME = "backup-verifications.jsonl";

/** Approved final path segments. Same allowlist as CP210. */
const APPROVED_DIRECTORY_NAMES = Object.freeze([
    "backups",
    "backup-copy-simulation"
]);

const LEVELS = new Set(Object.values(VERIFICATION_LEVEL));
const RESULTS = new Set(Object.values(VERIFICATION_RESULT));

const SHA256_SHAPE = /^[0-9a-f]{64}$/;

/** Own, enumerable properties only. Never inherited. CP167. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;

/**
 * The FIELD ORDER of a canonical record. Explicit, and the only
 * thing hashed.
 *
 * ---- WHY NOT JSON.stringify(record) ----
 *
 * `JSON.stringify` preserves insertion order, so two records with
 * identical content but different key order would hash
 * differently - and a caller controlling key order would control
 * the hash. Serialising a fixed list in a fixed order removes the
 * question entirely.
 */
export const RECORD_FIELDS = Object.freeze([
    "recordId",
    "filename",
    "sha256",
    "sizeBytes",
    "level",
    "result",
    "verifiedAt",
    "postgresVersion",
    "migrationVersion",
    "verifierVersion",
    "previousHash"
]);

/**
 * Fields that must NEVER appear in a record, whatever a caller
 * passes. Redundant against the allowlist above - written down so
 * the intent survives an edit that adds a field in a hurry.
 */
export const FORBIDDEN_RECORD_FIELDS = Object.freeze([
    "password", "DB_PASSWORD", "DATABASE_URL", "connectionString",
    "credential", "credentials", "token", "apiKey", "api_key",
    "privateKey", "private_key", "secret", "walletAddress",
    "address", "balance", "amount", "userId", "user_id"
]);

/**
 * Canonical serialisation. Newline-free, field-ordered, and the
 * exact bytes the record hash covers.
 */
export function canonicalise(record) {

    const parts = RECORD_FIELDS.map((field) => {

        const value = own(record, field);

        if (value === undefined || value === null) {
            return `${field}=`;
        }

        // Separator-safe: a value containing the delimiter cannot
        // forge a different field boundary, because the value is
        // JSON-encoded and the delimiter is not.
        return `${field}=${JSON.stringify(String(value))}`;

    });

    return parts.join("");

}

const sha256Hex = (input) =>
    crypto.createHash("sha256").update(input).digest("hex");

/** The hash that chains this record to its predecessor. */
export function recordHashFor(record) {
    return sha256Hex(canonicalise(record));
}

/**
 * Deterministic record identity.
 *
 * ---- WHY NOT A RANDOM UUID ----
 *
 * A random id makes two verifications of the SAME immutable
 * artifact at the SAME level look like two different facts, so
 * duplicates become undetectable and the ledger can be padded
 * with meaningless repetitions.
 *
 * Identity is therefore (artifact, level). The RESULT is
 * deliberately excluded: a backup that failed LEVEL_2 and then
 * "passed" LEVEL_2 on a retry is the same question asked twice,
 * and the duplicate must be visible rather than silently
 * accepted. The reader refuses it.
 *
 * @returns {string|null}
 */
export function verificationIdentity(sha256, level) {

    if (typeof sha256 !== "string" || !SHA256_SHAPE.test(sha256)) {
        return null;
    }

    if (!LEVELS.has(level)) {
        return null;
    }

    // Neither component can contain "::" - a hex digest cannot,
    // and the level vocabulary is closed - so the separator is
    // unambiguous. CP193 found a separator collision of exactly
    // this shape in the alert contract.
    return `backup-verification::${sha256}::${level}`;

}

/**
 * Resolves and validates a backup artifact path.
 *
 * @returns {{ok: boolean, error?: string, resolved?: string,
 *            filename?: string}}
 */
export function resolveArtifactPath(candidate) {

    if (typeof candidate !== "string" || candidate.trim() === "") {
        return { ok: false, error: "a backup path is required" };
    }

    if (candidate.includes("\0")) {
        return { ok: false, error: "malformed path" };
    }

    const resolved = path.resolve(candidate);
    const directory = path.dirname(resolved);
    const base = path.basename(directory);

    // The DIRECTORY's final segment must be an approved backup
    // directory name. A traversal resolves somewhere real but
    // cannot land in a directory with one of these names unless
    // it genuinely is one.
    if (!APPROVED_DIRECTORY_NAMES.includes(base)) {
        return {
            ok: false,
            error:
                `refused: "${base}" is not an approved backup ` +
                "directory"
        };
    }

    let stat;

    try {
        // lstat, not stat: a symlink must be seen as a symlink
        // rather than followed to wherever it points.
        stat = fs.lstatSync(resolved);
    } catch {
        return { ok: false, error: "artifact does not exist" };
    }

    if (stat.isSymbolicLink()) {
        return {
            ok: false,
            error: "refused: symbolic links are not verified"
        };
    }

    if (!stat.isFile()) {
        return { ok: false, error: "refused: not a regular file" };
    }

    if (stat.size <= 0) {
        return { ok: false, error: "refused: artifact is empty" };
    }

    return {
        ok: true,
        resolved,
        filename: path.basename(resolved),
        sizeBytes: stat.size
    };

}

/**
 * Digests an artifact. Computed here, from the bytes, always.
 *
 * @returns {{sha256: string, sizeBytes: number}|null}
 */
export function digestArtifact(resolvedPath) {

    try {

        const bytes = fs.readFileSync(resolvedPath);

        return {
            sha256: sha256Hex(bytes),
            sizeBytes: bytes.length
        };

    } catch {

        return null;

    }

}

/**
 * Appends one verification record.
 *
 * ---- THE CALLER SUPPLIES THE OUTCOME, NEVER THE EVIDENCE ----
 *
 * `level` and `result` come from whatever actually ran the
 * verification - this module cannot perform a restore and does
 * not pretend to. But the digest, the size and the chain are
 * computed here, so a caller can lie about WHAT it checked and
 * still cannot lie about WHICH FILE it checked.
 *
 * A caller-supplied `sha256`, `previousHash`, `recordId` or
 * `recordHash` is REFUSED rather than overwritten.
 *
 * @returns {{ok: boolean, error?: string, record?: object}}
 */
export function appendVerificationRecord({
    artifactPath,
    level,
    result,
    postgresVersion = null,
    migrationVersion = null,
    verifierVersion = null,
    ledgerPath = null,
    verifiedAt = null,
    ...rest
} = {}) {

    // ---- REFUSE ANY ATTEMPT TO SUPPLY EVIDENCE ----
    const smuggled = Object.keys(rest);

    if (smuggled.length > 0) {
        return {
            ok: false,
            error:
                "refused: unknown field(s) - evidence is computed, " +
                `not supplied: ${smuggled.join(", ")}`
        };
    }

    if (!LEVELS.has(level)) {
        return { ok: false, error: "refused: unknown level" };
    }

    if (!RESULTS.has(result)) {
        return { ok: false, error: "refused: unknown result" };
    }

    const located = resolveArtifactPath(artifactPath);

    if (!located.ok) {
        return { ok: false, error: located.error };
    }

    const digest = digestArtifact(located.resolved);

    if (digest === null) {
        return { ok: false, error: "could not read artifact" };
    }

    const ledger = ledgerPath ||
        path.join(path.dirname(located.resolved), LEDGER_FILENAME);

    const existing = readLedger(ledger);

    // A broken ledger must not be extended. Appending to a chain
    // that already fails validation produces evidence nobody can
    // trust and buries the moment it broke.
    if (existing.status !== LEDGER_STATUS.VALID &&
        existing.status !== LEDGER_STATUS.EMPTY) {

        return {
            ok: false,
            error:
                `refused: the ledger is ${existing.status}. ` +
                "Investigate before appending."
        };

    }

    const recordId = verificationIdentity(digest.sha256, level);

    if (recordId === null) {
        return { ok: false, error: "could not derive identity" };
    }

    if (existing.records.some((r) => r.recordId === recordId)) {
        return {
            ok: false,
            error:
                "refused: this artifact has already been verified " +
                "at this level"
        };
    }

    const previousHash = existing.records.length === 0
        ? GENESIS_HASH
        : existing.records[existing.records.length - 1].recordHash;

    const record = {
        recordId,
        filename: located.filename,
        sha256: digest.sha256,
        sizeBytes: digest.sizeBytes,
        level,
        result,
        verifiedAt: verifiedAt || new Date().toISOString(),
        postgresVersion: postgresVersion || null,
        migrationVersion: migrationVersion === null ||
            migrationVersion === undefined
            ? null
            : Number(migrationVersion),
        verifierVersion: verifierVersion || null,
        previousHash
    };

    const recordHash = recordHashFor(record);

    const line = JSON.stringify({ ...record, recordHash });

    try {
        // Append only. There is no write path in this module that
        // can replace an existing line.
        fs.appendFileSync(ledger, `${line}\n`, "utf8");
    } catch (error) {
        return { ok: false, error: `could not append: ${error.code}` };
    }

    return { ok: true, record: Object.freeze({ ...record, recordHash }) };

}

/**
 * Reads and validates the whole ledger.
 *
 * ---- CORRUPTION IS NEVER "SAFE" ----
 *
 * A broken chain does not mean "treat these as unverified and
 * carry on". It means somebody edited the evidence, and that is
 * an operational incident. The status is returned so a caller can
 * say so rather than quietly degrade.
 *
 * @returns {{status: string, records: Array, failures: Array}}
 */
export function readLedger(ledgerPath) {

    let raw;

    try {
        raw = fs.readFileSync(ledgerPath, "utf8");
    } catch {
        return { status: LEDGER_STATUS.EMPTY, records: [],
            failures: [] };
    }

    const lines = raw.split("\n").filter((l) => l.trim() !== "");

    if (lines.length === 0) {
        return { status: LEDGER_STATUS.EMPTY, records: [],
            failures: [] };
    }

    const records = [];
    const failures = [];
    const seen = new Set();

    let previousHash = GENESIS_HASH;
    let status = LEDGER_STATUS.VALID;

    for (let i = 0; i < lines.length; i += 1) {

        let parsed;

        try {
            parsed = JSON.parse(lines[i]);
        } catch {
            failures.push({ index: i, reason: LEDGER_STATUS.INVALID_RECORD });
            status = LEDGER_STATUS.INVALID_RECORD;
            continue;
        }

        // Null-prototype copy: a line containing "__proto__"
        // must be data, never a prototype write.
        const record = Object.create(null);

        for (const field of [...RECORD_FIELDS, "recordHash"]) {
            record[field] = own(parsed, field);
        }

        // ---- THE CHAIN ----
        if (record.previousHash !== previousHash) {
            failures.push({ index: i, recordId: record.recordId,
                reason: LEDGER_STATUS.INVALID_CHAIN });
            status = LEDGER_STATUS.INVALID_CHAIN;
        }

        // ---- THE RECORD'S OWN HASH ----
        const expected = recordHashFor(record);

        if (record.recordHash !== expected) {
            failures.push({ index: i, recordId: record.recordId,
                reason: LEDGER_STATUS.INVALID_RECORD });

            if (status === LEDGER_STATUS.VALID) {
                status = LEDGER_STATUS.INVALID_RECORD;
            }
        }

        // ---- IDENTITY IS DERIVED, NOT DECLARED ----
        const derived = verificationIdentity(record.sha256,
            record.level);

        if (derived === null || derived !== record.recordId) {
            failures.push({ index: i, recordId: record.recordId,
                reason: LEDGER_STATUS.INVALID_RECORD });

            if (status === LEDGER_STATUS.VALID) {
                status = LEDGER_STATUS.INVALID_RECORD;
            }
        }

        if (seen.has(record.recordId)) {
            failures.push({ index: i, recordId: record.recordId,
                reason: LEDGER_STATUS.DUPLICATE_IDENTITY });
            status = LEDGER_STATUS.DUPLICATE_IDENTITY;
        }

        seen.add(record.recordId);

        records.push(record);
        previousHash = record.recordHash;

    }

    return { status, records, failures };

}

/**
 * Checks a record against the artifact it claims to describe.
 *
 * @returns {string} a LEDGER_STATUS value
 */
export function verifyAgainstArtifact(record, artifactPath) {

    const located = resolveArtifactPath(artifactPath);

    if (!located.ok) {
        return LEDGER_STATUS.ARTIFACT_MISSING;
    }

    const digest = digestArtifact(located.resolved);

    if (digest === null) {
        return LEDGER_STATUS.ARTIFACT_MISSING;
    }

    if (digest.sha256 !== own(record, "sha256") ||
        digest.sizeBytes !== own(record, "sizeBytes")) {
        return LEDGER_STATUS.ARTIFACT_CHANGED;
    }

    return LEDGER_STATUS.VALID;

}

/**
 * Turns a validated ledger into the facts CP210's retention
 * policy consumes.
 *
 * ---- THE ONLY BRIDGE, AND IT FAILS CLOSED ----
 *
 * If the ledger is anything other than VALID, EVERY file is
 * reported unverified. A corrupt evidence file must never make a
 * backup MORE deletable than no evidence file at all - that would
 * make breaking the ledger an attack that unlocks deletion.
 *
 * @returns {{ledgerStatus: string, evidence: Map}}
 */
export function verificationEvidence(ledgerPath, {
    requiredLevel = VERIFICATION_LEVEL.LEVEL_3_DATA,
    artifactDirectory = null
} = {}) {

    const ledger = readLedger(ledgerPath);
    const evidence = new Map();

    if (ledger.status !== LEDGER_STATUS.VALID) {
        return { ledgerStatus: ledger.status, evidence };
    }

    const order = Object.values(VERIFICATION_LEVEL);
    const requiredIndex = order.indexOf(requiredLevel);

    for (const record of ledger.records) {

        const levelIndex = order.indexOf(record.level);

        const current = evidence.get(record.filename) || {
            verified: false,
            verificationFailed: false,
            highestLevel: null,
            sha256: record.sha256
        };

        if (record.result === VERIFICATION_RESULT.FAILED) {
            current.verificationFailed = true;
        } else if (levelIndex >= requiredIndex && requiredIndex >= 0) {

            // Re-digest the artifact if it is reachable. A record
            // that no longer matches its file proves nothing.
            if (artifactDirectory) {

                const state = verifyAgainstArtifact(record,
                    path.join(artifactDirectory, record.filename));

                if (state === LEDGER_STATUS.VALID) {
                    current.verified = true;
                } else {
                    current.verificationFailed = true;
                }

            } else {
                current.verified = true;
            }

        }

        if (levelIndex > order.indexOf(current.highestLevel)) {
            current.highestLevel = record.level;
        }

        evidence.set(record.filename, current);

    }

    return { ledgerStatus: ledger.status, evidence };

}

export default appendVerificationRecord;

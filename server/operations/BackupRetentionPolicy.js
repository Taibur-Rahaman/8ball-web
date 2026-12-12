// ============================================================
// BACKUP RETENTION POLICY - DECIDES, NEVER DELETES
// ============================================================
//
// CP210. CP208 proved a backup can be taken, verified, destroyed
// and restored. What it also established is that the backup
// LIFECYCLE does not exist: nothing rotates, nothing is copied
// off-host, nothing is encrypted, and the CP203 policy is
// documentation.
//
// This module is the first half of closing that - the DECISION,
// separated from any action.
//
// ---- IT RETURNS KEEP OR ELIGIBLE_FOR_REVIEW. NEVER DELETE ----
//
// There is no delete path in this file, no `fs.unlink`, no
// `rm`, and no caller can obtain one from it. The most it will
// ever say is "a human could reasonably look at this one".
//
// That is deliberate and it is the whole design. These are
// financial backups: a dump of this database is the only thing
// standing between a bad day and a permanently unreconcilable
// ledger. An automated deleter built in the same checkpoint that
// first wrote the policy down would be the single most dangerous
// script in the repository, and it would be reviewed for the
// first time alongside the rules it enforces.
//
// ---- AGE IS NEVER SUFFICIENT ----
//
// The most important property here, and the one the tests attack
// hardest: **a backup is never eligible merely because it is
// old**. Age is one of EIGHT conditions, and it is the weakest
// of them. A 400-day-old backup that was never verified, or has
// no off-host copy, or is the newest recovery point, stays KEEP.
//
// Getting this backwards - "older than 35 days, therefore
// deletable" - is how organisations discover that their only
// restorable backup was the one the rotation script removed.
//
// ---- THIS MODULE IMPORTS NOTHING ----
//
// No filesystem, no database, no network. It is handed an
// inventory that somebody else read, and it returns decisions.
// A policy engine that can also touch the disk is a policy engine
// that can be wrong destructively.

/** What the policy may conclude. There is no third value. */
export const RETENTION = Object.freeze({
    /** Retain. The default, and the answer whenever unsure. */
    KEEP: "KEEP",

    /**
     * Every safety condition is satisfied and the retention
     * window has passed. A HUMAN may now review it.
     *
     * This is not permission to delete. It is permission to look.
     */
    ELIGIBLE_FOR_REVIEW: "ELIGIBLE_FOR_REVIEW"
});

/** Why a backup is being kept. Bounded, and never a file path. */
export const KEEP_REASON = Object.freeze({
    WITHIN_RETENTION_WINDOW: "WITHIN_RETENTION_WINDOW",
    WITHIN_DAILY_QUOTA: "WITHIN_DAILY_QUOTA",
    NEWEST_RECOVERY_POINT: "NEWEST_RECOVERY_POINT",
    ONLY_BACKUP: "ONLY_BACKUP",
    NOT_VERIFIED: "NOT_VERIFIED",
    VERIFICATION_FAILED: "VERIFICATION_FAILED",
    NO_OFF_HOST_COPY: "NO_OFF_HOST_COPY",

    /**
     * CP225. Encryption at rest is not verified for this file.
     *
     * CP210 required an off-host copy and said nothing about
     * encryption, which left a gap the policy was already
     * reasoning as though it had closed: a backup copied to a
     * third party, unencrypted, satisfied every condition here.
     * Off-host protects against losing the data; encryption
     * protects against somebody else having it. They are
     * different risks and both are now required.
     *
     * Strictly ADDITIVE - it can only ever turn an
     * ELIGIBLE_FOR_REVIEW into a KEEP, never the reverse.
     */
    NOT_ENCRYPTED: "NOT_ENCRYPTED",
    ZERO_BYTES: "ZERO_BYTES",
    STRUCTURALLY_INVALID: "STRUCTURALLY_INVALID",
    MALFORMED_NAME: "MALFORMED_NAME",
    OUTSIDE_BACKUP_ROOT: "OUTSIDE_BACKUP_ROOT",
    RESTORE_IN_PROGRESS: "RESTORE_IN_PROGRESS",
    UNPARSEABLE_TIMESTAMP: "UNPARSEABLE_TIMESTAMP"
});

/** CP203 targets. Restated, not redefined. */
export const RETENTION_TARGET = Object.freeze({
    DAILY_BACKUPS_RETAINED: 7,
    MINIMUM_RETENTION_DAYS: 35
});

const DAY_MS = 86_400_000;

/**
 * The filename `backup-database.mjs` produces:
 *
 *     <database>-<ISO with : and . replaced by ->.dump
 *     pool_platform-2026-09-17T08-02-21-344Z.dump
 *
 * Anchored at both ends. A name this does not match is not a
 * backup this policy will reason about - it is MALFORMED_NAME and
 * therefore KEEP, because an unrecognised file in a backup
 * directory is exactly the thing a human should look at rather
 * than a script should act on.
 */
const BACKUP_NAME =
    /^([A-Za-z_][A-Za-z0-9_]{0,62})-(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z\.dump$/;

/**
 * Parses a backup filename into its parts.
 *
 * @param {string} filename
 * @returns {{database: string, at: number, day: string}|null}
 */
export function parseBackupName(filename) {

    if (typeof filename !== "string") {
        return null;
    }

    // Path separators are refused outright rather than
    // normalised. This function takes a FILENAME; anything
    // carrying a separator is a caller bug or an attempt, and in
    // either case the answer is no.
    if (filename.includes("/") || filename.includes("\\") ||
        filename.includes("\0")) {
        return null;
    }

    const match = BACKUP_NAME.exec(filename);

    if (!match) {
        return null;
    }

    const [, database, y, mo, d, h, mi, s, ms] = match;

    const at = Date.UTC(Number(y), Number(mo) - 1, Number(d),
        Number(h), Number(mi), Number(s), Number(ms));

    if (!Number.isFinite(at)) {
        return null;
    }

    // Round-trip check: Date.UTC happily accepts month 13 and
    // rolls it over, so "2026-13-01" would parse to 2027-01-01
    // rather than being refused.
    const iso = new Date(at).toISOString();

    if (!iso.startsWith(`${y}-${mo}-${d}T`)) {
        return null;
    }

    return { database, at, day: `${y}-${mo}-${d}` };

}

/**
 * Classifies an inventory of backups.
 *
 * ---- THE CALLER SUPPLIES FACTS, NOT CONCLUSIONS ----
 *
 * `verified`, `verificationFailed` and `offHostCopy` must come
 * from something that actually checked. This module cannot tell
 * the difference between "verified" and "someone wrote
 * verified: true", which is precisely why the default for a
 * missing value is the SAFE one: absent verification is
 * NOT_VERIFIED, and NOT_VERIFIED is KEEP.
 *
 * @param {Array} inventory items with
 *        { filename, sizeBytes, verified, verificationFailed,
 *          offHostCopy, encryptionVerified, restoreInProgress,
 *          insideBackupRoot }
 * @param {object} [options]
 * @returns {{decisions: Array, summary: object}}
 */
export function classifyRetention(inventory, {
    now = Date.now(),
    dailyRetained = RETENTION_TARGET.DAILY_BACKUPS_RETAINED,
    minimumRetentionDays = RETENTION_TARGET.MINIMUM_RETENTION_DAYS,
    allowLocalOnlyRetention = false
} = {}) {

    const items = Array.isArray(inventory) ? inventory : [];

    /**
     * Reads an OWN property only.
     *
     * ---- WHY THIS IS NOT PLAIN PROPERTY ACCESS ----
     *
     * `source.verified` resolves through the prototype chain, so
     * an inventory item built with
     * `Object.create({ verified: true })` would report itself
     * verified without ever carrying the fact. That is the CP167
     * hazard class, and here it would mean an UNVERIFIED backup
     * becoming eligible for deletion - the single worst outcome
     * this module exists to prevent.
     *
     * Caught by E-INHERITED, which failed against the first
     * version of this function.
     */
    const own = (source, key) =>
        Object.prototype.hasOwnProperty.call(Object(source), key)
            ? source[key]
            : undefined;

    // ---- PARSE FIRST, DECIDE SECOND ----
    const parsed = items.map((item) => {

        const filename = typeof own(item, "filename") === "string"
            ? own(item, "filename")
            : "";

        return {
            filename,
            parsed: parseBackupName(filename),
            sizeBytes: Number(own(item, "sizeBytes")),
            // Absent == unsafe, every time. Inherited == absent.
            verified: own(item, "verified") === true,
            verificationFailed:
                own(item, "verificationFailed") === true,
            offHostCopy: own(item, "offHostCopy") === true,
            // CP225. Absent == unencrypted, same as every other
            // safety fact here. An inventory built before CP225
            // carries no such field, so every existing item
            // becomes KEEP - which is the safe direction.
            encryptionVerified:
                own(item, "encryptionVerified") === true,
            restoreInProgress:
                own(item, "restoreInProgress") === true,
            insideBackupRoot: own(item, "insideBackupRoot") === true,
            structurallyValid:
                own(item, "structurallyValid") !== false
        };

    });

    // Newest first, by parsed timestamp. Unparseable names sort
    // last and are never treated as a recovery point.
    const dated = parsed
        .filter((p) => p.parsed !== null)
        .sort((a, b) => b.parsed.at - a.parsed.at);

    const newest = dated.length > 0 ? dated[0].filename : null;

    // Distinct calendar days, newest first - the daily quota is
    // counted in DAYS, not files, so three dumps taken on one day
    // consume one slot of the seven.
    const daysNewestFirst = [];

    for (const item of dated) {
        if (!daysNewestFirst.includes(item.parsed.day)) {
            daysNewestFirst.push(item.parsed.day);
        }
    }

    const protectedDays = new Set(
        daysNewestFirst.slice(0, dailyRetained));

    const decisions = parsed.map((item) => {

        const reasons = [];
        const keep = (reason) => reasons.push(reason);

        // ---- 1. STRUCTURE AND IDENTITY ----
        if (item.parsed === null) {
            keep(KEEP_REASON.MALFORMED_NAME);
        }

        if (!item.insideBackupRoot) {
            keep(KEEP_REASON.OUTSIDE_BACKUP_ROOT);
        }

        if (!Number.isFinite(item.sizeBytes) || item.sizeBytes <= 0) {
            keep(KEEP_REASON.ZERO_BYTES);
        }

        if (!item.structurallyValid) {
            keep(KEEP_REASON.STRUCTURALLY_INVALID);
        }

        // ---- 2. VERIFICATION ----
        //
        // Verification must PRECEDE eligibility. An unverified
        // backup might not restore, and a backup that might not
        // restore is the last one you should be considering
        // removing.
        if (item.verificationFailed) {
            keep(KEEP_REASON.VERIFICATION_FAILED);
        } else if (!item.verified) {
            keep(KEEP_REASON.NOT_VERIFIED);
        }

        // ---- 3. OFF-HOST ----
        if (!item.offHostCopy && !allowLocalOnlyRetention) {
            keep(KEEP_REASON.NO_OFF_HOST_COPY);
        }

        // ---- 3b. ENCRYPTION AT REST - CP225 ----
        //
        // Deliberately NOT covered by allowLocalOnlyRetention.
        //
        // That option exists so a deployment that has consciously
        // accepted the off-host risk can still rotate backups. It
        // is not a general "skip the safety conditions" switch,
        // and encryption answers a different question: off-host
        // is about LOSING the data, encryption is about somebody
        // else HAVING it. Letting one waiver silently cover both
        // would be the kind of scope creep that turns a narrow,
        // reviewed exception into a blanket one.
        if (!item.encryptionVerified) {
            keep(KEEP_REASON.NOT_ENCRYPTED);
        }

        // ---- 4. IN USE ----
        if (item.restoreInProgress) {
            keep(KEEP_REASON.RESTORE_IN_PROGRESS);
        }

        // ---- 5. RECOVERY POINTS ----
        if (item.filename === newest && newest !== null) {
            keep(KEEP_REASON.NEWEST_RECOVERY_POINT);
        }

        if (dated.length <= 1) {
            keep(KEEP_REASON.ONLY_BACKUP);
        }

        // ---- 6. AGE, LAST AND LEAST ----
        //
        // Reached only when everything above is satisfied. Age
        // alone never appears in this list without the rest.
        if (item.parsed !== null) {

            const ageDays = (now - item.parsed.at) / DAY_MS;

            if (ageDays < minimumRetentionDays) {
                keep(KEEP_REASON.WITHIN_RETENTION_WINDOW);
            }

            if (protectedDays.has(item.parsed.day)) {
                keep(KEEP_REASON.WITHIN_DAILY_QUOTA);
            }

        } else {
            keep(KEEP_REASON.UNPARSEABLE_TIMESTAMP);
        }

        return Object.freeze({
            filename: item.filename,
            decision: reasons.length === 0
                ? RETENTION.ELIGIBLE_FOR_REVIEW
                : RETENTION.KEEP,
            reasons: Object.freeze(reasons)
        });

    });

    const summary = Object.freeze({
        total: decisions.length,
        keep: decisions.filter(
            (d) => d.decision === RETENTION.KEEP).length,
        eligibleForReview: decisions.filter(
            (d) => d.decision === RETENTION.ELIGIBLE_FOR_REVIEW).length,
        newestRecoveryPoint: newest,
        distinctDays: daysNewestFirst.length,
        dailyRetained,
        minimumRetentionDays,
        // Stated in the output so a report cannot be read as
        // having applied a policy it did not.
        deletionPerformed: false,
        deletionSupported: false
    });

    return { decisions, summary };

}

/**
 * True only when EVERY safety condition holds.
 *
 * Exported so a future deleter - if one is ever written, in its
 * own reviewed checkpoint - has exactly one place to ask, rather
 * than re-deriving the rules and getting them subtly different.
 */
export function isEligibleForReview(decision) {
    return Boolean(decision) &&
        decision.decision === RETENTION.ELIGIBLE_FOR_REVIEW &&
        Array.isArray(decision.reasons) &&
        decision.reasons.length === 0;
}

export default classifyRetention;

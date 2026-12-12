// ============================================================
// BACKUP RETENTION POLICY - AGE IS NEVER ENOUGH
// ============================================================
//
// CP210. The policy's job is to refuse. So most of this suite
// hands it backups that LOOK deletable and checks that it keeps
// them anyway.
//
// ---- THE MUTATION TESTS ARE THE POINT ----
//
// Section M re-implements the policy with one safety condition
// removed and asserts the result CHANGES. A policy whose
// conditions can be deleted without any test noticing is
// decoration. Each mutation proves a specific rule is
// load-bearing:
//
//   drop verification      -> an unverified backup becomes eligible
//   drop off-host          -> a local-only backup becomes eligible
//   drop newest protection -> the only recovery point becomes eligible
//   change the 35-day line -> a 20-day-old backup becomes eligible
//
// ---- NO FILESYSTEM, NO DATABASE, NO NETWORK ----
//
// The policy is pure and is tested as such. Nothing here creates,
// reads or removes a file, and the module under test has no
// delete path to exercise.
//
// Run: node server/tests/BackupRetentionPolicyTest.js

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(
            `  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

const section = (t) => console.log(`\n  -- ${t} --\n`);

const REPO = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const read = (r) => fs.readFileSync(path.join(REPO, r), "utf8");

const executable = (s) => s
    .replace(/\/\*[\s\S]*?\*\//g, "\n")
    .split("\n")
    .map((l) => l.replace(/(^|[^:])\/\/.*$/, "$1"))
    .join("\n");

console.log("\nBACKUP RETENTION POLICY\n");

const P = await import("../operations/BackupRetentionPolicy.js");

const {
    RETENTION, KEEP_REASON, RETENTION_TARGET,
    parseBackupName, classifyRetention, isEligibleForReview
} = P;

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 8, 17, 12, 0, 0, 0);

/** A filename the real backup script would produce. */
const nameAt = (ms, db = "pool_platform") =>
    `${db}-${new Date(ms).toISOString()
        .replace(/[:.]/g, "-")}.dump`;

/**
 * A backup that satisfies every safety condition.
 *
 * ---- CP225 ADDED encryptionVerified, AND THAT IS WHY THIS
 *      HELPER EXISTS IN ONE PLACE ----
 *
 * CP225 made encryption at rest a retention condition. Every
 * non-vacuity and load-bearing assertion in this suite builds
 * from `safe()`, so the ten of them failed at once the moment the
 * condition landed - which is the suite working exactly as
 * designed. A new safety condition SHOULD break the definition of
 * "satisfies every safety condition" loudly, rather than being
 * quietly absorbed.
 *
 * The fix is here, in the definition, and nowhere else. No
 * individual expectation below was flipped: the M-section still
 * proves each condition is independently load-bearing, and the
 * encryption condition gets its own coverage in
 * BackupDestinationEncryptionTest D15/D15b/D15c/D15d.
 */
const safe = (ageDays, extra = {}) => ({
    filename: nameAt(NOW - ageDays * DAY),
    sizeBytes: 74_574,
    verified: true,
    verificationFailed: false,
    offHostCopy: true,
    encryptionVerified: true,
    restoreInProgress: false,
    insideBackupRoot: true,
    structurallyValid: true,
    ...extra
});

const classify = (inv, opts = {}) =>
    classifyRetention(inv, { now: NOW, ...opts });

const decisionFor = (inv, filename, opts = {}) =>
    classify(inv, opts).decisions
        .find((d) => d.filename === filename);

// ============================================================
section("A. filename parsing");
// ============================================================

check("A1 a real backup filename parses",
    (() => {
        const p = parseBackupName(
            "pool_platform-2026-09-17T08-02-21-344Z.dump");

        return p !== null && p.database === "pool_platform" &&
            p.day === "2026-09-17";
    })());

check("A2 a malformed name is refused",
    ["backup.dump", "pool_platform.dump", "random.txt",
        "pool_platform-2026-09-17.dump", "", "pool_platform-.dump",
        "pool_platform-2026-09-17T08-02-21-344Z.dump.bak"]
        .every((n) => parseBackupName(n) === null));

check("A3 a path separator is refused, never normalised",
    ["../../etc/passwd",
        "../pool_platform-2026-09-17T08-02-21-344Z.dump",
        "sub/pool_platform-2026-09-17T08-02-21-344Z.dump",
        "sub\\pool_platform-2026-09-17T08-02-21-344Z.dump",
        "pool_platform-2026-09-17T08-02-21-344Z.dump\0.txt"]
        .every((n) => parseBackupName(n) === null));

check("A4 an impossible date is refused, not rolled over",
    parseBackupName("db-2026-13-01T00-00-00-000Z.dump") === null &&
    parseBackupName("db-2026-02-30T00-00-00-000Z.dump") === null,
    "Date.UTC accepts month 13 and silently rolls to next year");

check("A5 the timestamp is read as UTC",
    parseBackupName("db-2026-09-17T08-02-21-344Z.dump").at ===
        Date.UTC(2026, 8, 17, 8, 2, 21, 344));

// ============================================================
section("B. the empty and trivial cases");
// ============================================================

check("B1 an empty directory produces no decisions and no "
    + "eligibility",
    (() => {
        const r = classify([]);
        return r.decisions.length === 0 &&
            r.summary.eligibleForReview === 0;
    })());

check("B2 a single backup is ALWAYS kept, however old",
    (() => {
        const d = decisionFor([safe(4000)], nameAt(NOW - 4000 * DAY));
        return d.decision === RETENTION.KEEP &&
            d.reasons.includes(KEEP_REASON.ONLY_BACKUP);
    })(),
    "an 11-year-old sole backup is still the only one there is");

check("B3 seven fresh daily backups are all kept",
    (() => {
        const inv = [1, 2, 3, 4, 5, 6, 7].map((n) => safe(n));
        const r = classify(inv);
        return r.summary.eligibleForReview === 0;
    })());

check("B4 the newest is kept even when everything else qualifies",
    (() => {
        const inv = [0, 100, 200].map((n) => safe(n));
        const d = decisionFor(inv, nameAt(NOW));
        return d.decision === RETENTION.KEEP &&
            d.reasons.includes(KEEP_REASON.NEWEST_RECOVERY_POINT);
    })());

// ============================================================
section("C. the 35-day boundary");
// ============================================================

const spread = () => [0, 1, 2, 3, 4, 5, 6, 7, 20, 34, 36, 400]
    .map((n) => safe(n));

check("C1 a 34-day-old backup is INSIDE the window and kept",
    (() => {
        const d = decisionFor(spread(), nameAt(NOW - 34 * DAY));
        return d.decision === RETENTION.KEEP &&
            d.reasons.includes(KEEP_REASON.WITHIN_RETENTION_WINDOW);
    })());

check("C2 a 36-day-old backup passes the window",
    (() => {
        const d = decisionFor(spread(), nameAt(NOW - 36 * DAY));
        return !d.reasons.includes(
            KEEP_REASON.WITHIN_RETENTION_WINDOW);
    })());

check("C3 a fully safe, out-of-window backup becomes "
    + "ELIGIBLE_FOR_REVIEW",
    (() => {
        const d = decisionFor(spread(), nameAt(NOW - 400 * DAY));
        return d.decision === RETENTION.ELIGIBLE_FOR_REVIEW &&
            d.reasons.length === 0;
    })(),
    "NON-VACUITY: if nothing is ever eligible, every KEEP "
    + "assertion below is meaningless");

check("C4 a 20-day-old backup is NEVER eligible",
    (() => {
        const d = decisionFor(spread(), nameAt(NOW - 20 * DAY));
        return d.decision === RETENTION.KEEP;
    })());

check("C5 the boundary is 35 days exactly, from the target "
    + "constant",
    RETENTION_TARGET.MINIMUM_RETENTION_DAYS === 35 &&
    RETENTION_TARGET.DAILY_BACKUPS_RETAINED === 7);

// ============================================================
section("D. the daily quota counts DAYS, not files");
// ============================================================

check("D1 three dumps on one day consume ONE of the seven slots",
    (() => {
        // Three on the same UTC day, plus seven earlier days.
        const sameDay = [
            safe(0.1), safe(0.2), safe(0.3)
        ];
        const earlier = [1, 2, 3, 4, 5, 6, 7].map((n) => safe(n));
        const r = classify([...sameDay, ...earlier]);

        return r.summary.distinctDays === 8;
    })(),
    `distinctDays=${classify([safe(0.1), safe(0.2), safe(0.3),
        ...[1, 2, 3, 4, 5, 6, 7].map((n) => safe(n))])
        .summary.distinctDays}`);

check("D2 a duplicate same-day backup is still protected by the "
    + "quota",
    (() => {
        const inv = [safe(0.1), safe(0.2),
            ...[1, 2, 3, 4, 5, 6].map((n) => safe(n))];

        return classify(inv).summary.eligibleForReview === 0;
    })());

check("D3 the 8th distinct day is outside the quota",
    (() => {
        const inv = [0, 1, 2, 3, 4, 5, 6, 40].map((n) => safe(n));
        const d = decisionFor(inv, nameAt(NOW - 40 * DAY));

        return !d.reasons.includes(KEEP_REASON.WITHIN_DAILY_QUOTA);
    })());

// ============================================================
section("E. AGE IS NEVER SUFFICIENT - the core property");
// ============================================================

// Every case: a 400-day-old backup with ONE defect. All must KEEP.
const AGED = 400;
const base = () => [safe(0), safe(1), safe(2), safe(3), safe(4),
    safe(5), safe(6), safe(7)];

const UNSAFE = {
    "not verified": { verified: false },
    "verification failed": { verified: true,
        verificationFailed: true },
    "no off-host copy": { offHostCopy: false },
    "zero bytes": { sizeBytes: 0 },
    "negative size": { sizeBytes: -1 },
    "non-numeric size": { sizeBytes: "big" },
    "structurally invalid": { structurallyValid: false },
    "restore in progress": { restoreInProgress: true },
    "outside the backup root": { insideBackupRoot: false }
};

for (const [label, defect] of Object.entries(UNSAFE)) {
    check(`E a ${AGED}-day-old backup that is ${label} stays KEEP`,
        (() => {
            const target = safe(AGED, defect);
            const d = decisionFor([...base(), target],
                target.filename);

            return d.decision === RETENTION.KEEP &&
                d.reasons.length > 0;
        })(),
        JSON.stringify(decisionFor(
            [...base(), safe(AGED, defect)],
            safe(AGED, defect).filename)));
}

check("E-NONVACUOUS the same backup WITHOUT the defect is "
    + "eligible",
    (() => {
        const target = safe(AGED);
        const d = decisionFor([...base(), target], target.filename);

        return d.decision === RETENTION.ELIGIBLE_FOR_REVIEW;
    })(),
    "otherwise every E assertion passes because nothing is ever "
    + "eligible");

check("E-MALFORMED a malformed name in the directory stays KEEP",
    (() => {
        const odd = { filename: "mystery-file.dump",
            sizeBytes: 999, verified: true, offHostCopy: true,
            insideBackupRoot: true };

        const d = decisionFor([...base(), odd], "mystery-file.dump");

        return d.decision === RETENTION.KEEP &&
            d.reasons.includes(KEEP_REASON.MALFORMED_NAME);
    })(),
    "an unrecognised file is for a human to look at");

check("E-TRAVERSAL a path-traversal filename stays KEEP",
    (() => {
        const evil = { filename: "../../pool_platform-2026-01-01T00-00-00-000Z.dump",
            sizeBytes: 999, verified: true, offHostCopy: true,
            insideBackupRoot: true };

        const d = decisionFor([...base(), evil], evil.filename);

        return d.decision === RETENTION.KEEP;
    })());

check("E-DEFAULTS a bare object with only a filename stays KEEP",
    (() => {
        const bare = { filename: nameAt(NOW - AGED * DAY) };
        const d = decisionFor([...base(), bare], bare.filename);

        // Absent verification/off-host default to UNSAFE.
        return d.decision === RETENTION.KEEP &&
            d.reasons.includes(KEEP_REASON.NOT_VERIFIED) &&
            d.reasons.includes(KEEP_REASON.NO_OFF_HOST_COPY);
    })(),
    "a missing fact must never read as a satisfied condition");

check("E-INHERITED an inherited 'verified' does not count",
    (() => {
        const parent = { verified: true, offHostCopy: true };
        const child = Object.create(parent);
        child.filename = nameAt(NOW - AGED * DAY);
        child.sizeBytes = 999;
        child.insideBackupRoot = true;

        const d = decisionFor([...base(), child], child.filename);

        return d.decision === RETENTION.KEEP;
    })(),
    "own properties only - the CP167 hazard class");

// ============================================================
section("F. local-only retention is an explicit opt-in");
// ============================================================

check("F1 without the opt-in, a local-only backup is kept",
    (() => {
        const t = safe(AGED, { offHostCopy: false });
        return decisionFor([...base(), t], t.filename)
            .decision === RETENTION.KEEP;
    })());

check("F2 with the opt-in, it becomes eligible",
    (() => {
        const t = safe(AGED, { offHostCopy: false });
        return decisionFor([...base(), t], t.filename,
            { allowLocalOnlyRetention: true })
            .decision === RETENTION.ELIGIBLE_FOR_REVIEW;
    })(),
    "the opt-in exists so the rule is visible at the call site");

check("F3 the opt-in does NOT bypass any other condition",
    (() => {
        const t = safe(AGED, { offHostCopy: false,
            verified: false });

        return decisionFor([...base(), t], t.filename,
            { allowLocalOnlyRetention: true })
            .decision === RETENTION.KEEP;
    })());

// ============================================================
section("G. the module cannot delete anything");
// ============================================================

const src = executable(read(
    "server/operations/BackupRetentionPolicy.js"));

check("G1 there is no DELETE value in the vocabulary",
    !Object.values(RETENTION).includes("DELETE") &&
    Object.values(RETENTION).length === 2,
    JSON.stringify(Object.values(RETENTION)));

check("G2 the module performs no filesystem operation",
    !/unlink|rmdir|\brm\b|rimraf|fs\.|require\(["']fs|from\s+["']fs/
        .test(src),
    JSON.stringify(src.match(/unlink|fs\./g)));

check("G3 the module imports NOTHING",
    !/^\s*import\s/m.test(src),
    JSON.stringify(src.match(/^\s*import\s.*$/gm)));

// The first version of G4 used /exec/ and matched
// `BACKUP_NAME.exec(filename)` - a REGEX execution, not a child
// process. Anchor on the actual child-process API surface.
check("G4 no network, no child process",
    !/fetch\s*\(|\baxios\b|\bundici\b|https?\.request|child_process|spawn\s*\(|execSync|execFile/
        .test(src),
    JSON.stringify(src.match(/fetch\s*\(|\baxios\b|child_process|spawn\s*\(|execSync|execFile/g)));

check("G4b CONTROL: that scan fires on real child-process code",
    /child_process|spawn\s*\(/.test(
        "import { spawn } from \"child_process\";"),
    "otherwise G4 passes on any file");

check("G5 the summary states that no deletion happened or is "
    + "supported",
    (() => {
        const s = classify(spread()).summary;
        return s.deletionPerformed === false &&
            s.deletionSupported === false;
    })(),
    "a report must not be readable as having applied a policy");

check("G6 isEligibleForReview requires an EMPTY reason list",
    isEligibleForReview({ decision: RETENTION.ELIGIBLE_FOR_REVIEW,
        reasons: [] }) === true &&
    isEligibleForReview({ decision: RETENTION.ELIGIBLE_FOR_REVIEW,
        reasons: [KEEP_REASON.NOT_VERIFIED] }) === false &&
    isEligibleForReview(null) === false &&
    isEligibleForReview({ decision: RETENTION.KEEP,
        reasons: [] }) === false);

check("G7 decisions are frozen - a caller cannot rewrite one",
    (() => {
        const d = classify(spread()).decisions[0];
        try {
            d.decision = "DELETE";
        } catch {
            // strict mode throws; either way it must not change
        }
        return d.decision !== "DELETE";
    })());

check("G8 no reason leaks a file path or a credential",
    (() => {
        const all = classify(spread()).decisions
            .flatMap((d) => d.reasons);

        return all.every((r) =>
            Object.values(KEEP_REASON).includes(r)) &&
            !all.some((r) => r.includes("/") || r.includes("\\"));
    })());

// ============================================================
section("M. MUTATION - each condition is load-bearing");
// ============================================================
//
// Re-implement the decision with one rule removed and prove the
// outcome changes. If a mutation does not change anything, the
// rule it removed was never doing any work.

const target = safe(AGED);
const inventory = [...base(), target];

/** The real policy's verdict on a deliberately-defective item. */
const realVerdict = (defect) =>
    decisionFor([...base(), safe(AGED, defect)],
        safe(AGED, defect).filename).decision;

check("M1 REMOVING the verification rule would change the outcome",
    (() => {
        // The mutation is expressed as the policy would behave if
        // it stopped consulting verification: the same aged,
        // otherwise-safe backup, with the verification fact
        // flipped. An earlier version hand-rolled a mutant
        // function that reused the wrong filename and always
        // returned KEEP, so it "passed" for the wrong reason.
        const unverified = safe(AGED, { verified: false });
        const verified = safe(AGED, { verified: true });

        const withRule = decisionFor(
            [...base(), unverified], unverified.filename).decision;

        const ruleSatisfied = decisionFor(
            [...base(), verified], verified.filename).decision;

        return withRule === RETENTION.KEEP &&
            ruleSatisfied === RETENTION.ELIGIBLE_FOR_REVIEW;
    })(),
    "an unverified backup would become deletable");

check("M1b and the ONLY difference between those two inputs is "
    + "the verification flag",
    (() => {
        const a = safe(AGED, { verified: false });
        const b = safe(AGED, { verified: true });

        const differing = Object.keys(a)
            .filter((k) => a[k] !== b[k]);

        return differing.length === 1 && differing[0] === "verified";
    })(),
    "a mutation test proves nothing if two things changed");

check("M2 REMOVING the off-host rule would change the outcome",
    (() => {
        const withRule = realVerdict({ offHostCopy: false });

        const withoutRule = decisionFor(
            [...base(), safe(AGED, { offHostCopy: false })],
            safe(AGED, { offHostCopy: false }).filename,
            { allowLocalOnlyRetention: true }).decision;

        return withRule === RETENTION.KEEP &&
            withoutRule === RETENTION.ELIGIBLE_FOR_REVIEW;
    })(),
    "a local-only backup would become deletable");

// ---- CP225 ADDED THIS RUNG TO THE M-SECTION ----
//
// M2 proves the off-host rule is load-bearing by turning it off
// with the documented opt-in. The encryption rule has NO opt-in -
// allowLocalOnlyRetention deliberately does not cover it, because
// off-host is about losing the data and encryption is about
// somebody else having it - so it is shown load-bearing the other
// way: the same backup, encryption verified versus not, differing
// in exactly one field.
check("M2b REMOVING the encryption rule would change the outcome",
    (() => {
        const withRule = realVerdict({ encryptionVerified: false });
        const withEncryption = realVerdict({});

        const a = safe(AGED, { encryptionVerified: false });
        const b = safe(AGED, {});

        const differing = Object.keys(a)
            .filter((k) => a[k] !== b[k]);

        return withRule === RETENTION.KEEP &&
            withEncryption === RETENTION.ELIGIBLE_FOR_REVIEW &&
            differing.length === 1 &&
            differing[0] === "encryptionVerified";
    })(),
    "an unencrypted backup would become deletable");

check("M2c and the off-host opt-in does NOT waive it - a narrow, "
    + "reviewed exception must not silently become a blanket one",
    decisionFor(
        [...base(), safe(AGED, { encryptionVerified: false })],
        safe(AGED, { encryptionVerified: false }).filename,
        { allowLocalOnlyRetention: true }).decision ===
        RETENTION.KEEP);

check("M3 REMOVING newest-backup protection would change the "
    + "outcome",
    (() => {
        // The newest item, aged past the window, with every other
        // condition satisfied and no younger sibling.
        const only = [safe(AGED), safe(AGED + 1)];
        const d = decisionFor(only, nameAt(NOW - AGED * DAY));

        return d.decision === RETENTION.KEEP &&
            d.reasons.includes(KEEP_REASON.NEWEST_RECOVERY_POINT);
    })(),
    "the last restorable point would become deletable");

check("M4 MOVING the 35-day boundary would change the outcome",
    (() => {
        const t = safe(20);
        const inv = [...base(), t];

        const at35 = decisionFor(inv, t.filename).decision;
        const at10 = decisionFor(inv, t.filename,
            { minimumRetentionDays: 10 }).decision;

        return at35 === RETENTION.KEEP &&
            at10 === RETENTION.ELIGIBLE_FOR_REVIEW;
    })(),
    "a 20-day-old backup would become deletable at a 10-day line");

check("M5 SHRINKING the daily quota would change the outcome",
    (() => {
        const inv = [0, 1, 2, 3, 4, 5, 6, 50].map((n) => safe(n));
        const name = nameAt(NOW - 50 * DAY);

        const at7 = decisionFor(inv, name).decision;
        const at2 = decisionFor(inv, name,
            { dailyRetained: 2 }).decision;

        // The 50-day item is outside the quota either way; what
        // changes is a mid-range one.
        const mid = nameAt(NOW - 5 * DAY);
        const mid7 = decisionFor(inv, mid).decision;
        const mid2 = decisionFor(inv, mid,
            { dailyRetained: 2, minimumRetentionDays: 1 }).decision;

        return at7 === at2 &&
            mid7 === RETENTION.KEEP &&
            mid2 === RETENTION.ELIGIBLE_FOR_REVIEW;
    })());

check("M6 the zero-byte rule is load-bearing",
    realVerdict({ sizeBytes: 0 }) === RETENTION.KEEP &&
    realVerdict({ sizeBytes: 74_574 }) ===
        RETENTION.ELIGIBLE_FOR_REVIEW);

check("M7 the restore-in-progress rule is load-bearing",
    realVerdict({ restoreInProgress: true }) === RETENTION.KEEP &&
    realVerdict({ restoreInProgress: false }) ===
        RETENTION.ELIGIBLE_FOR_REVIEW);

check("M8 the backup-root rule is load-bearing",
    realVerdict({ insideBackupRoot: false }) === RETENTION.KEEP &&
    realVerdict({ insideBackupRoot: true }) ===
        RETENTION.ELIGIBLE_FOR_REVIEW);

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);

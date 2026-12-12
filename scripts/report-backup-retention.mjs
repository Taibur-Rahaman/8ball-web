import fs from "fs";
import path from "path";

import {
    classifyRetention,
    RETENTION,
    RETENTION_TARGET
} from "../server/operations/BackupRetentionPolicy.js";

// CP211. The ONLY source of verification evidence. The report
// never decides for itself that something is verified, and never
// accepts a claim from anywhere else.
import {
    verificationEvidence,
    LEDGER_STATUS,
    LEDGER_FILENAME,
    VERIFICATION_LEVEL
} from "../server/operations/BackupVerificationRecord.js";

// ============================================================
// BACKUP RETENTION REPORT - READ ONLY, ALWAYS
// ============================================================
//
// CP210. Reads a backup directory, applies the retention policy,
// and prints what it found.
//
//     node scripts/report-backup-retention.mjs --directory ./backups
//
// ---- IT CANNOT DELETE ANYTHING ----
//
// There is no --delete flag, no --force, no --prune, and no
// filesystem write of any kind in this file. It opens files for
// READING only, to measure size and check the archive header.
//
// The strongest thing it will ever print is ELIGIBLE_FOR_REVIEW,
// which means "a human could reasonably look at this one". A
// human then decides, using a procedure that does not exist yet
// because CP210 deliberately did not write one.
//
// ---- VERIFICATION IS NOT ASSUMED ----
//
// The policy treats an unverified backup as KEEP. This script
// does NOT mark anything verified: it reports what it can observe
// from the file itself, and a PGDMP header is not a verification.
// CP208 established that only a real restore proves a backup, and
// that has to be recorded by whatever performed the restore.
//
// So every item this script reports will show NOT_VERIFIED unless
// a verification record is supplied, and that is the honest
// answer rather than a limitation to work around.
//
// ---- OFF-HOST IS NOT ASSUMED EITHER ----
//
// `--off-host-manifest` accepts a file listing filenames that are
// known to have an independent copy. Without it, nothing is
// treated as off-host. A second directory on the same disk is not
// off-host and this script will not pretend otherwise.

/** The only directory names a report may target. */
const APPROVED_DIRECTORY_NAMES = Object.freeze([
    "backups",
    "backup-copy-simulation"
]);

/** Databases that must never be reasoned about destructively. */
const PROTECTED_DATABASES = Object.freeze(["pool_platform"]);

export function parseReportArgs(argv) {

    const args = {
        directory: null,
        offHostManifest: null,
        allowLocalOnly: false
    };

    for (let i = 0; i < argv.length; i += 1) {

        const flag = argv[i];
        const value = argv[i + 1];

        if (flag === "--directory") { args.directory = value; i += 1; }
        if (flag === "--off-host-manifest") {
            args.offHostManifest = value;
            i += 1;
        }
        if (flag === "--allow-local-only") {
            args.allowLocalOnly = true;
        }

    }

    return args;

}

/**
 * Is this directory one a report may target?
 *
 * ---- WHY A NAME ALLOWLIST AND NOT A PREFIX CHECK ----
 *
 * `--directory ../../../etc` resolves somewhere real, and a
 * prefix check against a configurable root is only as good as the
 * root. Requiring the FINAL path segment to be a known backup
 * directory name means a traversal cannot arrive anywhere useful,
 * and it needs no configuration to be correct.
 *
 * @returns {{ok: boolean, error?: string, resolved?: string}}
 */
export function validateReportDirectory(directory) {

    if (typeof directory !== "string" || directory.trim() === "") {
        return {
            ok: false,
            error: "--directory is required. There is no default."
        };
    }

    if (directory.includes("\0")) {
        return { ok: false, error: "--directory is malformed." };
    }

    const resolved = path.resolve(directory);
    const base = path.basename(resolved);

    if (!APPROVED_DIRECTORY_NAMES.includes(base)) {
        return {
            ok: false,
            error:
                `refused: "${base}" is not an approved backup ` +
                "directory name. Expected one of: " +
                APPROVED_DIRECTORY_NAMES.join(", ")
        };
    }

    return { ok: true, resolved };

}

/** PGDMP magic. Presence of a header, and nothing more. */
function hasArchiveHeader(file) {

    let fd = null;

    try {

        fd = fs.openSync(file, "r");

        const buffer = Buffer.alloc(5);
        const bytes = fs.readSync(fd, buffer, 0, 5, 0);

        return bytes === 5 && buffer.toString("utf8", 0, 5) === "PGDMP";

    } catch {

        return false;

    } finally {

        if (fd !== null) {
            try { fs.closeSync(fd); } catch { /* nothing to do */ }
        }

    }

}

/** Filenames with a known independent copy. Never inferred. */
function readOffHostManifest(file) {

    if (!file) {
        return new Set();
    }

    try {

        return new Set(
            fs.readFileSync(file, "utf8")
                .split("\n")
                .map((line) => line.trim())
                .filter((line) => line !== "" &&
                    !line.startsWith("#")));

    } catch {

        return new Set();

    }

}

/**
 * Builds the inventory the policy reasons about.
 *
 * Every filename comes from `readdirSync` - never from caller
 * input - so no argument can name a file the report then treats
 * as a backup.
 */
export function buildInventory(resolvedDirectory, offHost,
    evidence = new Map()) {

    const entries = fs.readdirSync(resolvedDirectory,
        { withFileTypes: true });

    const inventory = [];

    for (const entry of entries) {

        if (!entry.isFile()) {
            continue;
        }

        const full = path.join(resolvedDirectory, entry.name);

        let sizeBytes = 0;

        try {
            sizeBytes = fs.statSync(full).size;
        } catch {
            sizeBytes = 0;
        }

        // CP211: verification comes from the tamper-evident
        // ledger, via the trusted reader, or not at all. A PGDMP
        // header is still not a verification.
        const proof = evidence.get(entry.name);

        inventory.push({
            filename: entry.name,
            sizeBytes,

            verified: Boolean(proof && proof.verified),
            verificationFailed: Boolean(
                proof && proof.verificationFailed),

            offHostCopy: offHost.has(entry.name),
            restoreInProgress: false,

            // True by construction: the name came from reading
            // this directory.
            insideBackupRoot: true,

            structurallyValid: hasArchiveHeader(full)
        });

    }

    return inventory;

}

const invokedDirectly =
    process.argv[1] &&
    process.argv[1].endsWith("report-backup-retention.mjs");

if (invokedDirectly) {

    const args = parseReportArgs(process.argv.slice(2));
    const check = validateReportDirectory(args.directory);

    if (!check.ok) {
        console.error(`\n  ${check.error}\n`);
        process.exit(1);
    }

    if (!fs.existsSync(check.resolved)) {
        console.error(
            `\n  refused: ${check.resolved} does not exist.\n`);
        process.exit(1);
    }

    const offHost = readOffHostManifest(args.offHostManifest);

    // ---- CP211: EVIDENCE, OR NOTHING ----
    //
    // A ledger that is anything other than VALID yields an EMPTY
    // evidence map, so every file reports NOT_VERIFIED and stays
    // KEEP. Breaking the ledger must never unlock eligibility.
    const ledgerPath = path.join(check.resolved, LEDGER_FILENAME);

    const { ledgerStatus, evidence } = verificationEvidence(
        ledgerPath, {
            requiredLevel: VERIFICATION_LEVEL.LEVEL_3_DATA,
            artifactDirectory: check.resolved
        });

    const inventory = buildInventory(check.resolved, offHost,
        evidence);

    const { decisions, summary } = classifyRetention(inventory, {
        allowLocalOnlyRetention: args.allowLocalOnly
    });

    console.log("\n  BACKUP RETENTION REPORT  (READ ONLY)\n");
    console.log(`  directory        : ${check.resolved}`);
    console.log(`  files            : ${summary.total}`);
    console.log(`  distinct days    : ${summary.distinctDays}`);
    console.log(`  policy           : keep `
        + `${summary.dailyRetained} daily, minimum `
        + `${summary.minimumRetentionDays} days`);
    console.log(`  off-host manifest: `
        + `${args.offHostManifest ? "supplied" : "NOT SUPPLIED"}`);
    console.log(`  verification ledger: ${ledgerStatus}`
        + `${ledgerStatus === LEDGER_STATUS.VALID
            ? ` (${evidence.size} artifact(s) with evidence)`
            : " - NO evidence will be honoured"}`);
    console.log("");

    for (const decision of decisions) {

        const mark = decision.decision ===
            RETENTION.ELIGIBLE_FOR_REVIEW ? "?" : " ";

        console.log(`  ${mark} ${decision.decision.padEnd(20)}`
            + `${decision.filename}`);

        if (decision.reasons.length > 0) {
            console.log(`      ${decision.reasons.join(", ")}`);
        }

    }

    console.log("");
    console.log(`  KEEP                : ${summary.keep}`);
    console.log(`  ELIGIBLE_FOR_REVIEW : ${summary.eligibleForReview}`);
    if (ledgerStatus !== LEDGER_STATUS.VALID &&
        ledgerStatus !== LEDGER_STATUS.EMPTY) {

        console.log("");
        console.log(`  *** THE VERIFICATION LEDGER IS `
            + `${ledgerStatus}. ***`);
        console.log("  This is an operational INCIDENT, not a "
            + "reason to treat backups as unverified");
        console.log("  and carry on. Somebody edited the "
            + "evidence. Investigate before acting.");

    }

    console.log("");
    console.log("  Nothing was deleted. This report has no delete "
        + "path.");
    console.log("  ELIGIBLE_FOR_REVIEW means a human may look - "
        + "not that a file may go.");

    if (PROTECTED_DATABASES.some((db) =>
        decisions.some((d) => d.filename.startsWith(`${db}-`) &&
            d.decision === RETENTION.ELIGIBLE_FOR_REVIEW))) {

        console.log("");
        console.log("  NOTE: production-database backups appear "
            + "above. Review these with particular care -");
        console.log("        they are the recovery path for real "
            + "balances.");

    }

    console.log("");

    // Exit 0 always: this is a report, and "found something to
    // review" is not a failure.
    process.exit(0);

}

export default classifyRetention;

// ============================================================
// BACKUP VERIFICATION RECORD - TAMPER EVIDENCE
// ============================================================
//
// CP211. The record's value is entirely in what it refuses to
// believe, so this suite spends most of its time forging
// evidence and checking it is caught.
//
// ---- EVERY MUTATION HAS A CONTROL ----
//
// Each tamper test asserts (a) the untouched ledger validates and
// (b) the mutated one does not. A tamper test without the first
// half passes against a reader that rejects everything.
//
// ---- IT WRITES ONLY TO A SCRATCH DIRECTORY ----
//
// Every file this suite creates lives under a temporary
// `backup-copy-simulation` directory that it makes and removes.
// No project backup, no real ledger and no production artifact is
// touched.
//
// Run: node server/tests/BackupVerificationRecordTest.js

import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";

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

console.log("\nBACKUP VERIFICATION RECORD\n");

const V = await import("../operations/BackupVerificationRecord.js");

const {
    VERIFICATION_LEVEL, VERIFICATION_RESULT, LEDGER_STATUS,
    GENESIS_HASH, LEDGER_FILENAME, RECORD_FIELDS,
    canonicalise, recordHashFor, verificationIdentity,
    resolveArtifactPath, digestArtifact,
    appendVerificationRecord, readLedger, verifyAgainstArtifact,
    verificationEvidence
} = V;

// ---- SCRATCH WORKSPACE ----
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "cp211-"));
const DIR = path.join(ROOT, "backup-copy-simulation");
fs.mkdirSync(DIR, { recursive: true });

const LEDGER = path.join(DIR, LEDGER_FILENAME);

/** Writes a PGDMP-headed artifact and returns its path. */
function makeArtifact(name, filler = "a") {
    const file = path.join(DIR, name);
    fs.writeFileSync(file, `PGDMP${filler.repeat(512)}`);
    return file;
}

const NAME_A = "pool_platform-2026-09-17T08-00-00-000Z.dump";
const NAME_B = "pool_platform-2026-09-16T08-00-00-000Z.dump";

const artifactA = makeArtifact(NAME_A, "a");
const artifactB = makeArtifact(NAME_B, "b");

const cleanLedger = () => {
    try { fs.unlinkSync(LEDGER); } catch { /* fine */ }
};

const appendA = (level = VERIFICATION_LEVEL.LEVEL_3_DATA,
    result = VERIFICATION_RESULT.PASSED) =>
    appendVerificationRecord({
        artifactPath: artifactA, level, result,
        ledgerPath: LEDGER
    });

const appendB = (level = VERIFICATION_LEVEL.LEVEL_3_DATA) =>
    appendVerificationRecord({
        artifactPath: artifactB, level,
        result: VERIFICATION_RESULT.PASSED,
        ledgerPath: LEDGER
    });

const lines = () => fs.readFileSync(LEDGER, "utf8")
    .split("\n").filter((l) => l.trim() !== "");

const writeLines = (arr) =>
    fs.writeFileSync(LEDGER, `${arr.join("\n")}\n`, "utf8");

// ============================================================
section("A. the digest is computed, never accepted");
// ============================================================

cleanLedger();

check("A1 a caller-supplied sha256 is REFUSED, not overwritten",
    (() => {
        const r = appendVerificationRecord({
            artifactPath: artifactA,
            level: VERIFICATION_LEVEL.LEVEL_1_ARCHIVE,
            result: VERIFICATION_RESULT.PASSED,
            ledgerPath: LEDGER,
            sha256: "f".repeat(64)
        });

        return r.ok === false && /unknown field/i.test(r.error);
    })(),
    "accepting it silently would invite someone to believe it "
    + "mattered");

check("A2 a caller-supplied verified/recordHash/previousHash is "
    + "refused",
    ["verified", "recordHash", "previousHash", "recordId"]
        .every((field) => {
            const r = appendVerificationRecord({
                artifactPath: artifactA,
                level: VERIFICATION_LEVEL.LEVEL_1_ARCHIVE,
                result: VERIFICATION_RESULT.PASSED,
                ledgerPath: LEDGER,
                [field]: "forged"
            });
            return r.ok === false;
        }));

check("A3 the digest matches an INDEPENDENT hash of the bytes",
    (() => {
        cleanLedger();
        const r = appendA();
        const independent = crypto.createHash("sha256")
            .update(fs.readFileSync(artifactA)).digest("hex");

        return r.ok === true && r.record.sha256 === independent;
    })());

check("A4 the size is measured, matching the real file",
    (() => {
        const r = readLedger(LEDGER).records[0];
        return r.sizeBytes === fs.statSync(artifactA).size;
    })());

check("A5 two different artifacts produce different digests",
    digestArtifact(artifactA).sha256 !==
        digestArtifact(artifactB).sha256);

// ============================================================
section("B. deterministic identity");
// ============================================================

const shaA = digestArtifact(artifactA).sha256;

check("B1 identity is derived from (digest, level)",
    verificationIdentity(shaA, VERIFICATION_LEVEL.LEVEL_3_DATA) ===
        `backup-verification::${shaA}::LEVEL_3_DATA`);

check("B2 the same artifact+level always yields the same identity",
    verificationIdentity(shaA, VERIFICATION_LEVEL.LEVEL_3_DATA) ===
        verificationIdentity(shaA, VERIFICATION_LEVEL.LEVEL_3_DATA));

check("B3 a different level yields a different identity",
    verificationIdentity(shaA, VERIFICATION_LEVEL.LEVEL_1_ARCHIVE) !==
        verificationIdentity(shaA, VERIFICATION_LEVEL.LEVEL_3_DATA));

check("B4 a malformed digest or unknown level yields null",
    verificationIdentity("nothex", VERIFICATION_LEVEL.LEVEL_1_ARCHIVE)
        === null &&
    verificationIdentity(shaA, "LEVEL_9") === null &&
    verificationIdentity(shaA, "") === null &&
    verificationIdentity(null, null) === null);

check("B5 identity is NOT random - re-deriving gives the stored id",
    (() => {
        const r = readLedger(LEDGER).records[0];
        return verificationIdentity(r.sha256, r.level) === r.recordId;
    })());

check("B6 a duplicate (artifact, level) append is REFUSED",
    (() => {
        const again = appendA();
        return again.ok === false && /already been verified/i
            .test(again.error);
    })(),
    "a random UUID would have made this undetectable");

check("B7 the same artifact at a DIFFERENT level is allowed",
    appendA(VERIFICATION_LEVEL.LEVEL_5_CONTROLS).ok === true);

// ============================================================
section("C. canonical form and the chain");
// ============================================================

check("C1 canonicalisation uses a FIXED field order",
    (() => {
        const a = { recordId: "x", filename: "f", sha256: "s" };
        const b = { sha256: "s", filename: "f", recordId: "x" };

        return canonicalise(a) === canonicalise(b);
    })(),
    "JSON.stringify would hash these differently");

check("C2 every declared field appears in the canonical form",
    RECORD_FIELDS.every((f) =>
        canonicalise({ [f]: "v" }).includes(`${f}=`)));

check("C3 a value containing the delimiter cannot forge a field "
    + "boundary",
    (() => {
        const sneaky = canonicalise({ filename: "asha256=evil" });
        const plain = canonicalise({ filename: "a", sha256: "evil" });

        return sneaky !== plain;
    })());

check("C4 the first record chains to GENESIS",
    (() => {
        cleanLedger();
        appendA();
        return readLedger(LEDGER).records[0].previousHash ===
            GENESIS_HASH;
    })());

check("C5 each later record chains to its predecessor's hash",
    (() => {
        appendB();
        appendA(VERIFICATION_LEVEL.LEVEL_5_CONTROLS);

        const recs = readLedger(LEDGER).records;

        return recs.length === 3 &&
            recs[1].previousHash === recs[0].recordHash &&
            recs[2].previousHash === recs[1].recordHash;
    })());

check("C6 CONTROL: the untouched ledger validates",
    readLedger(LEDGER).status === LEDGER_STATUS.VALID,
    "without this, every mutation test below is meaningless");

// ============================================================
section("D. tamper detection - each mutation, with a control");
// ============================================================

const pristine = lines();

const mutate = (label, transform, expected) => {

    // Control: restore, confirm VALID.
    writeLines(pristine);

    const before = readLedger(LEDGER).status;

    // Mutate.
    writeLines(transform(pristine.map((l) => l)));

    const after = readLedger(LEDGER).status;

    writeLines(pristine);

    check(`D ${label}`,
        before === LEDGER_STATUS.VALID && after !== LEDGER_STATUS.VALID
        && (expected ? after === expected : true),
        `before=${before} after=${after}`);

};

mutate("A: changing one record FIELD is detected",
    (ls) => {
        const r = JSON.parse(ls[1]);
        r.result = VERIFICATION_RESULT.FAILED;
        ls[1] = JSON.stringify(r);
        return ls;
    }, LEDGER_STATUS.INVALID_RECORD);

mutate("B: changing recordHash is detected",
    (ls) => {
        const r = JSON.parse(ls[1]);
        r.recordHash = "0".repeat(64);
        ls[1] = JSON.stringify(r);
        return ls;
    });

mutate("C: changing previousHash is detected",
    (ls) => {
        const r = JSON.parse(ls[1]);
        r.previousHash = "1".repeat(64);
        ls[1] = JSON.stringify(r);
        return ls;
    }, LEDGER_STATUS.INVALID_CHAIN);

mutate("D: REMOVING a record is detected",
    (ls) => [ls[0], ls[2]], LEDGER_STATUS.INVALID_CHAIN);

mutate("E: REORDERING two records is detected",
    (ls) => [ls[1], ls[0], ls[2]], LEDGER_STATUS.INVALID_CHAIN);

mutate("F: INSERTING an unauthorised record is detected",
    (ls) => {
        const forged = JSON.parse(ls[0]);
        forged.result = VERIFICATION_RESULT.PASSED;
        return [ls[0], JSON.stringify(forged), ls[1], ls[2]];
    });

mutate("J: DUPLICATING a record is detected",
    (ls) => [ls[0], ls[0], ls[1], ls[2]]);

mutate("K: TRUNCATING the ledger mid-record is detected",
    (ls) => [ls[0], ls[1].slice(0, 40)],
    LEDGER_STATUS.INVALID_RECORD);

mutate("L: a record whose recordId disagrees with its digest is "
    + "detected",
    (ls) => {
        const r = JSON.parse(ls[1]);
        r.recordId = `backup-verification::${"a".repeat(64)}::LEVEL_5_CONTROLS`;
        ls[1] = JSON.stringify(r);
        return ls;
    });

// ---- ARTIFACT MUTATION ----

writeLines(pristine);

check("D G: modifying one BYTE of the backup is detected",
    (() => {
        const record = readLedger(LEDGER).records
            .find((r) => r.filename === NAME_A);

        const before = verifyAgainstArtifact(record, artifactA);

        const original = fs.readFileSync(artifactA);
        const tampered = Buffer.from(original);
        tampered[10] = tampered[10] ^ 0xff;
        fs.writeFileSync(artifactA, tampered);

        const after = verifyAgainstArtifact(record, artifactA);

        fs.writeFileSync(artifactA, original);

        return before === LEDGER_STATUS.VALID &&
            after === LEDGER_STATUS.ARTIFACT_CHANGED;
    })());

check("D H: changing the backup SIZE is detected",
    (() => {
        const record = readLedger(LEDGER).records
            .find((r) => r.filename === NAME_A);

        const original = fs.readFileSync(artifactA);
        fs.appendFileSync(artifactA, "x");

        const after = verifyAgainstArtifact(record, artifactA);

        fs.writeFileSync(artifactA, original);

        return after === LEDGER_STATUS.ARTIFACT_CHANGED;
    })());

check("D I: a MISSING artifact is reported, not treated as valid",
    verifyAgainstArtifact(
        readLedger(LEDGER).records[0],
        path.join(DIR, "not-there.dump")) ===
        LEDGER_STATUS.ARTIFACT_MISSING);

check("D-CONTROL the untouched artifact still validates",
    verifyAgainstArtifact(
        readLedger(LEDGER).records.find((r) => r.filename === NAME_A),
        artifactA) === LEDGER_STATUS.VALID);

check("D M: appending to a BROKEN ledger is refused",
    (() => {
        const broken = pristine.map((l) => l);
        const r = JSON.parse(broken[1]);
        r.result = VERIFICATION_RESULT.FAILED;
        broken[1] = JSON.stringify(r);
        writeLines(broken);

        const attempt = appendVerificationRecord({
            artifactPath: artifactB,
            level: VERIFICATION_LEVEL.LEVEL_5_CONTROLS,
            result: VERIFICATION_RESULT.PASSED,
            ledgerPath: LEDGER
        });

        writeLines(pristine);

        return attempt.ok === false && /ledger is/i.test(attempt.error);
    })(),
    "extending a broken chain buries the moment it broke");

// ============================================================
section("E. prototype safety");
// ============================================================

check("E1 an inherited verified/sha256/level does not establish "
    + "anything",
    (() => {
        const parent = {
            sha256: "f".repeat(64),
            level: VERIFICATION_LEVEL.LEVEL_5_CONTROLS,
            verified: true
        };

        const child = Object.create(parent);
        child.artifactPath = artifactB;
        child.result = VERIFICATION_RESULT.PASSED;

        // level is inherited, so it is not seen -> refused.
        const r = appendVerificationRecord({ ...child,
            ledgerPath: LEDGER });

        return r.ok === false;
    })());

check("E2 a __proto__ key in a ledger line does not pollute",
    (() => {
        const evil = JSON.stringify({
            recordId: "x", "__proto__": { polluted: "yes" }
        });

        writeLines([...pristine, evil]);
        readLedger(LEDGER);
        writeLines(pristine);

        return ({}).polluted === undefined;
    })());

check("E3 records are read into null-prototype objects",
    (() => {
        const r = readLedger(LEDGER).records[0];
        return Object.getPrototypeOf(r) === null;
    })());

check("E4 a polluted Object.prototype does not forge a field",
    (() => {
        Object.prototype.sha256 = "f".repeat(64);

        try {
            const r = appendVerificationRecord({
                artifactPath: artifactB,
                level: VERIFICATION_LEVEL.LEVEL_2_SCHEMA,
                result: VERIFICATION_RESULT.PASSED,
                ledgerPath: LEDGER
            });

            // The digest must still be the real one.
            return r.ok === true &&
                r.record.sha256 === digestArtifact(artifactB).sha256;
        } finally {
            delete Object.prototype.sha256;
            writeLines(pristine);
        }
    })());

// ============================================================
section("F. path safety");
// ============================================================

const PATHS = {
    "traversal ../": "../backup.dump",
    "traversal ..\\": "..\\backup.dump",
    "absolute outside": "/etc/passwd",
    "sibling directory": path.join(ROOT, "elsewhere.dump"),
    "the directory itself": DIR,
    empty: "",
    whitespace: "   ",
    null: null,
    number: 12345,
    "object with toString": { toString: () => artifactA }
};

for (const [label, candidate] of Object.entries(PATHS)) {
    check(`F ${label} is refused`,
        resolveArtifactPath(candidate).ok === false,
        JSON.stringify(resolveArtifactPath(candidate)));
}

check("F-CONTROL a real artifact inside the approved directory is "
    + "accepted",
    resolveArtifactPath(artifactA).ok === true,
    "otherwise every F assertion passes on a resolver that "
    + "refuses everything");

check("F zero-byte artifact is refused",
    (() => {
        const empty = path.join(DIR, "empty.dump");
        fs.writeFileSync(empty, "");
        const r = resolveArtifactPath(empty);
        fs.unlinkSync(empty);
        return r.ok === false && /empty/i.test(r.error);
    })());

check("F a SYMLINK is refused rather than followed",
    (() => {
        const link = path.join(DIR, "link.dump");

        try {
            fs.symlinkSync("/etc/passwd", link);
        } catch {
            console.log("        symlink creation unsupported "
                + "here - NOT_RUN");
            return true;
        }

        const r = resolveArtifactPath(link);
        fs.unlinkSync(link);

        return r.ok === false && /symbolic link/i.test(r.error);
    })());

// ============================================================
section("G. evidence bridge - fails closed");
// ============================================================

writeLines(pristine);

check("G1 a VALID ledger yields verified evidence",
    (() => {
        const { ledgerStatus, evidence } = verificationEvidence(
            LEDGER, { artifactDirectory: DIR });

        return ledgerStatus === LEDGER_STATUS.VALID &&
            evidence.get(NAME_A) &&
            evidence.get(NAME_A).verified === true;
    })());

check("G2 a BROKEN ledger yields NO verified evidence at all",
    (() => {
        const broken = pristine.map((l) => l);
        broken[1] = JSON.stringify({
            ...JSON.parse(broken[1]), result: "FORGED" });
        writeLines(broken);

        const { ledgerStatus, evidence } = verificationEvidence(
            LEDGER, { artifactDirectory: DIR });

        writeLines(pristine);

        return ledgerStatus !== LEDGER_STATUS.VALID &&
            evidence.size === 0;
    })(),
    "breaking the ledger must never UNLOCK deletion eligibility");

check("G3 a record below the required level does not verify",
    (() => {
        const { evidence } = verificationEvidence(LEDGER, {
            requiredLevel: VERIFICATION_LEVEL.LEVEL_5_CONTROLS,
            artifactDirectory: DIR
        });

        const b = evidence.get(NAME_B);
        return !b || b.verified === false;
    })(),
    "a LEVEL_3 record must not satisfy a LEVEL_5 requirement");

check("G4 a FAILED verification marks the artifact failed, not "
    + "unverified",
    (() => {
        cleanLedger();
        appendVerificationRecord({
            artifactPath: artifactB,
            level: VERIFICATION_LEVEL.LEVEL_3_DATA,
            result: VERIFICATION_RESULT.FAILED,
            ledgerPath: LEDGER
        });

        const { evidence } = verificationEvidence(LEDGER,
            { artifactDirectory: DIR });

        const b = evidence.get(NAME_B);
        return b && b.verificationFailed === true &&
            b.verified === false;
    })());

check("G5 a record whose ARTIFACT changed does not verify",
    (() => {
        cleanLedger();
        appendA();

        const original = fs.readFileSync(artifactA);
        fs.appendFileSync(artifactA, "drift");

        const { evidence } = verificationEvidence(LEDGER,
            { artifactDirectory: DIR });

        fs.writeFileSync(artifactA, original);

        const a = evidence.get(NAME_A);
        return a && a.verified === false &&
            a.verificationFailed === true;
    })());

// ============================================================
section("H. no secrets, no deletion, no network");
// ============================================================

cleanLedger();
appendA();
appendB();

const ledgerText = fs.readFileSync(LEDGER, "utf8");

check("H1 the ledger contains no credential or connection string",
    !/password|DATABASE_URL|postgres:\/\/|Bearer|api[_-]?key|private[_-]?key|secret/i
        .test(ledgerText));

check("H2 the ledger contains no financial identifier",
    !/\bbalance\b|\bamount\b|walletAddress|\buserId\b/i
        .test(ledgerText));

check("H3 CONTROL: the sweep would catch a planted secret",
    /password/i.test('{"note":"password=hunter2"}'));

const moduleSrc = fs.readFileSync(
    new URL("../operations/BackupVerificationRecord.js",
        import.meta.url), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "\n")
    .split("\n")
    .map((l) => l.replace(/(^|[^:])\/\/.*$/, "$1"))
    .join("\n");

check("H4 the module has no delete path",
    !/unlink|rmSync|rmdir|rimraf|truncate/.test(moduleSrc),
    JSON.stringify(moduleSrc.match(/unlink|rmSync|truncate/g)));

check("H5 the module writes ONLY by appending",
    /appendFileSync/.test(moduleSrc) &&
    !/writeFileSync/.test(moduleSrc),
    JSON.stringify(moduleSrc.match(/writeFileSync/g)));

check("H6 the module performs no network I/O",
    !/fetch\s*\(|axios|https?\.request|undici|net\./.test(moduleSrc));

check("H7 it reads no credential from the environment",
    !/process\.env/.test(moduleSrc));

// ============================================================
section("I. concurrency - stated honestly");
// ============================================================

check("I1 two sequential appends of the same artifact+level yield "
    + "exactly ONE record",
    (() => {
        cleanLedger();
        const first = appendA();
        const second = appendA();

        return first.ok === true && second.ok === false &&
            readLedger(LEDGER).records.length === 1;
    })());

check("I2 concurrent appends are NOT proven safe - the writer "
    + "takes no lock",
    !/flock|lockfile|proper-lockfile|O_EXCL/.test(moduleSrc),
    "MULTI_PROCESS_APPEND_LOCK = NOT_IMPLEMENTED, and the doc "
    + "says so rather than claiming otherwise");

check("I3 but a duplicate that DID land is detected on read",
    (() => {
        const line = lines()[0];
        writeLines([line, line]);

        const status = readLedger(LEDGER).status;
        cleanLedger();

        return status === LEDGER_STATUS.DUPLICATE_IDENTITY;
    })(),
    "detection at read is the mitigation for the missing lock");

// ---- CLEANUP ----
try {
    fs.rmSync(ROOT, { recursive: true, force: true });
} catch { /* scratch only */ }

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);

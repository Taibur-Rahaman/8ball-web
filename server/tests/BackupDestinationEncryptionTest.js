// ============================================================
// BACKUP DESTINATION & ENCRYPTION EVIDENCE - CP225
// ============================================================
//
// ---- THE DEFECT THIS SUITE WAS WRITTEN AROUND ----
//
// CP224 shipped a rule that read correctly and was wrong:
//
//     classifyOffHost(
//         { destination: "/var/backups",
//           sameHost: false, sha256: d },
//         { destination: "/var/backups", sha256: d })
//     -> OFF_HOST_VERIFIED
//
// A local absolute path, reported off-host, because its own
// evidence object asserted `sameHost: false`. The evidence was
// SELF-CERTIFYING - nothing established what the destination was,
// independently of the confirmation about it.
//
// That is not a malicious input. It is what a half-finished
// integration produces: a confirmation record written by hand to
// get a test green, a staging destination pointed at a local
// folder, a mock left in. And the symptom is a backup reporting
// itself protected while sitting on the disk it protects against.
//
// D2/D3/D4 pin the fix; D1 pins the case that was broken.
//
// ---- SYNTHETIC ONLY ----
//
// No real backup, no real destination, no provider, no
// credential, no network. Every descriptor and confirmation below
// is a literal written in this file.
//
// Run: node server/tests/BackupDestinationEncryptionTest.js

import "./support/severApplicationDatabase.js"; // Step410: sever before any pool-reaching import
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
    DESTINATION_KIND,
    DESTINATION_FIELDS,
    ENCRYPTION_MECHANISM_KIND,
    ENCRYPTION_EVIDENCE_FIELDS,
    ENCRYPTION_RESULT,
    ENCRYPTION_REFUSAL,
    OFF_HOST_REFUSAL,
    READINESS_FLAG,
    OPERATOR_STATUS,
    POSTURE_INPUTS,
    EVIDENCE_LIMITS,
    FORBIDDEN_EVIDENCE_FIELDS,
    NOT_A_LOCATION_SIGNAL,
    LOCAL_HOST_IDENTITY,
    classifyDestinationKind,
    isOffHostKind,
    isIsoTimestamp,
    checkString,
    hasTraversal,
    canonicaliseDestination,
    destinationIdentity,
    canonicaliseEncryption,
    encryptionIdentity,
    carriesForbiddenField,
    verifyOffHostCopy,
    verifyEncryptionEvidence,
    composeBackupPosture,
    describeBackupReadiness,
    readConfiguredIntent
} from "../operations/BackupDestinationContract.js";

import {
    OFF_HOST_POSTURE,
    OFF_HOST_DESTINATION,
    ENCRYPTION_MECHANISM,
    ENCRYPTION_POSTURE,
    JOB_RESULT,
    classifyOffHost,
    classifyEncryption,
    alertSignalFor,
    computeRpoEvidence,
    computeRtoEvidence,
    EVIDENCE_GRADE
} from "../operations/BackupJobContract.js";

import {
    classifyRetention,
    RETENTION,
    KEEP_REASON
} from "../operations/BackupRetentionPolicy.js";

import {
    LEDGER_STATUS,
    LEDGER_FILENAME,
    GENESIS_HASH,
    VERIFICATION_LEVEL,
    verificationEvidence
} from "../operations/BackupVerificationRecord.js";

import {
    GAUGE,
    seriesCount,
    maxSeriesBound,
    snapshotMetrics
} from "../operations/OperationalMetrics.js";

import { collectOperationalMetrics }
    from "../operations/MetricsCollector.js";

import { createAlertingSink, __resetAlertSink }
    from "../reconciliation/AlertSink.js";

import { createRecordingAlertTransport }
    from "./support/RecordingAlertTransport.js";

import {
    runScheduledBackup,
    __resetBackupScheduler,
    describeBackupScheduler
} from "../operations/BackupScheduler.js";

import { runBackupJob } from "../operations/BackupJob.js";

import { __resetWorkerTracker }
    from "../lifecycle/WorkerTracker.js";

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

/** Comments, strings AND regex literals removed. */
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

const DIGEST = "b".repeat(64);
const OTHER_DIGEST = "c".repeat(64);
const WHEN = "2026-09-19T08:00:00.000Z";
const HOST = "attested-remote-host-01";
const LOCAL = "this-machine";

/** A descriptor that DOES establish an off-host destination. */
const OFF_HOST_DESCRIPTOR = Object.freeze({
    label: "attested-remote-store",
    kind: DESTINATION_KIND.OFF_HOST,
    hostId: HOST,
    attestedBy: "platform-owner",
    attestedAt: WHEN
});

/** A confirmation matching the descriptor above. */
const goodConfirmation = (descriptor = OFF_HOST_DESCRIPTOR) =>
    Object.freeze({
        destinationIdentity: destinationIdentity(descriptor),
        sameHost: false,
        artifactSha256: DIGEST,
        confirmedAt: WHEN
    });

const MECHANISM = "attested-mechanism";

const goodEncryption = Object.freeze({
    mechanism: MECHANISM,
    mechanismKind: ENCRYPTION_MECHANISM_KIND.MANAGED_KEY_SERVICE,
    artifactSha256: DIGEST,
    result: ENCRYPTION_RESULT.ENCRYPTED,
    verifiedAt: WHEN,
    verifiedBy: "platform-owner"
});

const offHostOf = (confirmation, descriptor = OFF_HOST_DESCRIPTOR) =>
    verifyOffHostCopy(confirmation, {
        descriptor,
        artifactSha256: DIGEST,
        localHostIdentity: LOCAL
    });

const encryptionOf = (evidence) =>
    verifyEncryptionEvidence(evidence, {
        mechanism: MECHANISM,
        artifactSha256: DIGEST
    });

console.log("\nBACKUP DESTINATION & ENCRYPTION (CP225)\n");


// ============================================================
section("P. the production posture");
// ============================================================

check("P1 no off-host destination and no encryption mechanism "
    + "are configured",
    OFF_HOST_DESTINATION === null &&
    ENCRYPTION_MECHANISM === null);

check("P2 no local host identity is established, so OFF_HOST is "
    + "UNREACHABLE in production",
    LOCAL_HOST_IDENTITY === null &&
    classifyDestinationKind(OFF_HOST_DESCRIPTOR).kind ===
        DESTINATION_KIND.UNKNOWN,
    classifyDestinationKind(OFF_HOST_DESCRIPTOR).reason);

check("P3 os.hostname() is NOT used as a failure-domain "
    + "boundary - it is self-reported and identical across a "
    + "fleet of containers on one host",
    !/hostname|os\.host/i.test(
        executable(read(
            "server/operations/BackupDestinationContract.js"))));

check("P4 the contract imports ONLY node:crypto - nothing from "
    + "this repository, no filesystem, no network",
    (() => {
        const src = read(
            "server/operations/BackupDestinationContract.js");
        const specs = [...src.matchAll(
            /^\s*import[\s\S]*?from\s+"([^"]+)"/gm)].map((m) => m[1]);
        return specs.length === 1 && specs[0] === "node:crypto";
    })());

check("P5 the eight non-location signals are written down",
    NOT_A_LOCATION_SIGNAL.length === 8 &&
    NOT_A_LOCATION_SIGNAL.some((s) => /path syntax/.test(s)) &&
    NOT_A_LOCATION_SIGNAL.some((s) => /drive letter/.test(s)));


// ============================================================
section("D1-D4. local is never off-host");
// ============================================================

// ---- D1 ----
{
    const localPaths = [
        "/var/backups",
        "/backup",
        "C:\\backups",
        "D:\\offsite\\backups",
        "\\\\fileserver\\share\\backups",
        "//nas/volume1/backups",
        "s3://looks-remote-but-is-a-string",
        "https://backups.example",
        "/mnt/offsite-mirror"
        // Traversal deliberately NOT here: it is refused earlier,
        // as LABEL_TRAVERSAL, so it never reaches the LOCAL
        // branch. That is stronger than what D1 asserts and is
        // pinned in D26 instead.
    ];

    let allRefused = true;
    let anyOffHost = false;

    for (const label of localPaths) {

        // Declared LOCAL, as an honest descriptor would be.
        const asLocal = classifyDestinationKind({
            label, kind: DESTINATION_KIND.LOCAL
        }, { localHostIdentity: LOCAL });

        if (asLocal.kind !== DESTINATION_KIND.LOCAL) {
            allRefused = false;
        }

        // And with NO kind declared, which is the common case.
        const bare = classifyDestinationKind({ label },
            { localHostIdentity: LOCAL });

        if (bare.kind !== DESTINATION_KIND.UNKNOWN) {
            allRefused = false;
        }

        if (isOffHostKind(asLocal.kind) || isOffHostKind(bare.kind)) {
            anyOffHost = true;
        }

    }

    check("D1 a LOCAL destination is LOCAL, and a bare one is "
        + "UNKNOWN - never OFF_HOST, whatever the path looks like",
        allRefused && !anyOffHost);

    check("D1b THE CP224 DEFECT: a local path with a "
        + "self-certifying confirmation is now refused",
        offHostOf(
            {
                destinationIdentity: destinationIdentity({
                    label: "/var/backups",
                    kind: DESTINATION_KIND.LOCAL
                }),
                sameHost: false,
                artifactSha256: DIGEST,
                confirmedAt: WHEN
            },
            { label: "/var/backups", kind: DESTINATION_KIND.LOCAL }
        ).verified === false);

    check("D1c and the refusal names the reason - the "
        + "DESTINATION, not the confirmation",
        offHostOf(
            goodConfirmation(),
            { label: "/var/backups", kind: DESTINATION_KIND.LOCAL }
        ).reason === OFF_HOST_REFUSAL.DESTINATION_NOT_OFF_HOST);

    check("D1d a descriptor declaring OFF_HOST but naming THIS "
        + "machine is a LOCAL finding, not an unknown one",
        classifyDestinationKind({
            label: "pretend-remote",
            kind: DESTINATION_KIND.OFF_HOST,
            hostId: LOCAL,
            attestedBy: "someone",
            attestedAt: WHEN
        }, { localHostIdentity: LOCAL }).kind ===
            DESTINATION_KIND.LOCAL);

    check("D1e CP224's classifyOffHost is fixed at its own API "
        + "too - the exact call that used to return VERIFIED",
        classifyOffHost(
            { destination: "/var/backups", sameHost: false,
                sha256: DIGEST },
            { destination: "/var/backups", sha256: DIGEST })
            .posture === OFF_HOST_POSTURE.OFF_HOST_NOT_VERIFIED);
}

// ---- D2: the acceptance path must be REACHABLE ----
check("D2 an attested OFF_HOST descriptor with a matching "
    + "confirmation CAN be verified - the contract is not vacuous",
    offHostOf(goodConfirmation()).verified === true,
    offHostOf(goodConfirmation()).reason);

check("D2b and it reports kind OFF_HOST",
    offHostOf(goodConfirmation()).kind === DESTINATION_KIND.OFF_HOST);

// ---- D3/D4: hostile sameHost values ----
{
    const hostile = [
        ["undefined", undefined],
        ["null", null],
        ['the string "false"', "false"],
        ['the string "true"', "true"],
        ["0", 0],
        ["1", 1],
        ["an empty object", {}],
        ["an empty array", []],
        ["NaN", NaN],
        ["true", true],
        ["the string 'no'", "no"]
    ];

    let allRefused = true;
    const survivors = [];

    for (const [label, sameHost] of hostile) {

        const result = offHostOf({
            destinationIdentity:
                destinationIdentity(OFF_HOST_DESCRIPTOR),
            sameHost,
            artifactSha256: DIGEST,
            confirmedAt: WHEN
        });

        if (result.verified !== false) {
            allRefused = false;
            survivors.push(label);
        }

    }

    check("D3/D4 every non-boolean-false sameHost is refused, "
        + "including \"false\", 0, {} and a MISSING field",
        allRefused, survivors.join(", "));

    check("D3b the refusal code says which rule refused it",
        offHostOf({
            destinationIdentity:
                destinationIdentity(OFF_HOST_DESCRIPTOR),
            artifactSha256: DIGEST,
            confirmedAt: WHEN
        }).reason === OFF_HOST_REFUSAL.SAME_HOST_NOT_DENIED);

    check("D4b an INHERITED sameHost:false cannot satisfy it",
        offHostOf(Object.assign(
            Object.create({ sameHost: false }),
            {
                destinationIdentity:
                    destinationIdentity(OFF_HOST_DESCRIPTOR),
                artifactSha256: DIGEST,
                confirmedAt: WHEN
            })).verified === false);

    check("D4c an inherited destinationIdentity cannot either",
        offHostOf(Object.assign(
            Object.create({
                destinationIdentity:
                    destinationIdentity(OFF_HOST_DESCRIPTOR)
            }),
            {
                sameHost: false,
                artifactSha256: DIGEST,
                confirmedAt: WHEN
            })).verified === false);
}


// ============================================================
section("D5, D6, D18, D19. destination identity and tampering");
// ============================================================

check("D5 a confirmation naming a DIFFERENT destination identity "
    + "is refused",
    offHostOf({
        destinationIdentity: OTHER_DIGEST,
        sameHost: false,
        artifactSha256: DIGEST,
        confirmedAt: WHEN
    }).reason === OFF_HOST_REFUSAL.DESTINATION_CHANGED);

check("D5b a confirmation for a DIFFERENT artifact is refused",
    offHostOf({
        destinationIdentity:
            destinationIdentity(OFF_HOST_DESCRIPTOR),
        sameHost: false,
        artifactSha256: OTHER_DIGEST,
        confirmedAt: WHEN
    }).reason === OFF_HOST_REFUSAL.ARTIFACT_DIGEST_MISMATCH);

check("D5c a malformed digest is refused BEFORE the comparison "
    + "- uppercase, short, long and non-hex all fail",
    ["", "abc", "A".repeat(64), "z".repeat(64),
        "a".repeat(63), "a".repeat(65), 12345, null]
        .every((artifactSha256) =>
            offHostOf({
                destinationIdentity:
                    destinationIdentity(OFF_HOST_DESCRIPTOR),
                sameHost: false,
                artifactSha256,
                confirmedAt: WHEN
            }).verified === false));

// ---- D6: tamper any descriptor field ----
{
    const tampered = [
        ["label", { label: "somewhere-else" }],
        ["kind", { kind: DESTINATION_KIND.LOCAL }],
        ["hostId", { hostId: "a-different-host" }],
        ["attestedBy", { attestedBy: "somebody-else" }],
        ["attestedAt", { attestedAt: "2020-01-01T00:00:00.000Z" }]
    ];

    // The confirmation is bound to the ORIGINAL descriptor.
    const confirmation = goodConfirmation();

    let allDetected = true;

    for (const [field, change] of tampered) {

        const mutated = { ...OFF_HOST_DESCRIPTOR, ...change };

        const result = verifyOffHostCopy(confirmation, {
            descriptor: mutated,
            artifactSha256: DIGEST,
            localHostIdentity: LOCAL
        });

        if (result.verified !== false) {
            allDetected = false;
        }

    }

    check("D6 editing ANY descriptor field after the fact breaks "
        + "the binding - all five detected",
        allDetected);

    check("D6-CONTROL the UNTAMPERED descriptor still verifies - "
        + "D6 is not passing by refusing everything",
        verifyOffHostCopy(confirmation, {
            descriptor: { ...OFF_HOST_DESCRIPTOR },
            artifactSha256: DIGEST,
            localHostIdentity: LOCAL
        }).verified === true);
}

// ---- D18: reorder is NOT a change ----
check("D18 a REORDERED descriptor has the same identity - field "
    + "order is not information",
    (() => {
        const reordered = {
            attestedAt: WHEN,
            hostId: HOST,
            label: "attested-remote-store",
            attestedBy: "platform-owner",
            kind: DESTINATION_KIND.OFF_HOST
        };
        return destinationIdentity(reordered) ===
            destinationIdentity(OFF_HOST_DESCRIPTOR);
    })());

check("D18b the same holds for encryption evidence",
    (() => {
        const reordered = {
            verifiedBy: "platform-owner",
            result: ENCRYPTION_RESULT.ENCRYPTED,
            verifiedAt: WHEN,
            artifactSha256: DIGEST,
            mechanismKind:
                ENCRYPTION_MECHANISM_KIND.MANAGED_KEY_SERVICE,
            mechanism: MECHANISM
        };
        return encryptionIdentity(reordered) ===
            encryptionIdentity(goodEncryption);
    })());

check("D18c canonicalisation is NOT JSON.stringify - a caller "
    + "controlling key order must not control the hash",
    !/JSON\.stringify/.test(executable(read(
        "server/operations/BackupDestinationContract.js"))));

check("D18d a field containing the separator cannot forge "
    + "another field's value",
    destinationIdentity({
        label: "a|OFF_HOST|host", kind: DESTINATION_KIND.LOCAL
    }) !== destinationIdentity({
        label: "a", kind: DESTINATION_KIND.OFF_HOST, hostId: "host"
    }));

// ---- D19: removal is detected ----
{
    const removals = DESTINATION_FIELDS.map((field) => {
        const copy = { ...OFF_HOST_DESCRIPTOR };
        delete copy[field];
        return [field, copy];
    });

    check("D19 REMOVING any descriptor field breaks the binding",
        removals.every(([, descriptor]) =>
            verifyOffHostCopy(goodConfirmation(), {
                descriptor,
                artifactSha256: DIGEST,
                localHostIdentity: LOCAL
            }).verified === false));

    check("D19b removing the CONFIRMATION entirely is refused, "
        + "not treated as absent-therefore-fine",
        offHostOf(null).reason === OFF_HOST_REFUSAL.NO_CONFIRMATION &&
        offHostOf(undefined).verified === false);

    check("D19c a MISSING descriptor is NO_DESTINATION_CONFIGURED",
        verifyOffHostCopy(goodConfirmation(), {
            descriptor: null, artifactSha256: DIGEST
        }).reason === OFF_HOST_REFUSAL.NO_DESTINATION_CONFIGURED);

    check("D19d a DUPLICATED confirmation is not extra evidence - "
        + "two identical confirmations verify exactly as one",
        (() => {
            const one = offHostOf(goodConfirmation());
            const again = offHostOf(goodConfirmation());
            return one.verified === true &&
                again.verified === true &&
                one.reason === again.reason;
        })(),
        "verification is a function of evidence, not a tally");
}


// ============================================================
section("D26. hostile strings cannot escape their boundary");
// ============================================================

{
    const hostile = [
        ["a NUL", "backups\u0000/../../etc/passwd"],
        ["a newline", "backups\nkind=OFF_HOST"],
        ["a carriage return", "backups\rsomething"],
        ["a tab", "backups\tsomething"],
        ["an escape character", "backups\u001b[2Jcleared"],
        ["a DEL character", "backups\u007f"],
        ["traversal", "../../../etc"],
        ["backslash traversal", "..\\..\\windows"],
        ["oversized", "x".repeat(EVIDENCE_LIMITS.MAX_LABEL + 1)],
        ["empty", ""],
        ["a number", 12345],
        ["an object", {}],
        ["an array", []],
        ["null", null]
    ];

    let allRefused = true;
    const survivors = [];

    for (const [what, label] of hostile) {

        const result = classifyDestinationKind({
            label,
            kind: DESTINATION_KIND.OFF_HOST,
            hostId: HOST,
            attestedBy: "platform-owner",
            attestedAt: WHEN
        }, { localHostIdentity: LOCAL });

        if (result.kind !== DESTINATION_KIND.UNKNOWN) {
            allRefused = false;
            survivors.push(what);
        }

    }

    check("D26 every hostile label is refused - NUL, control "
        + "characters, traversal, oversized and non-strings",
        allRefused, survivors.join(", "));

    check("D26-CONTROL a clean label is NOT refused - D26 is not "
        + "passing by refusing everything",
        classifyDestinationKind(OFF_HOST_DESCRIPTOR, {
            localHostIdentity: LOCAL
        }).kind === DESTINATION_KIND.OFF_HOST);

    check("D26b checkString names WHICH rule refused",
        checkString("", 10) === "EMPTY" &&
        checkString("xxxxxxxxxxx", 10) === "TOO_LONG" &&
        checkString("a\u0000b", 10) === "CONTROL_CHARACTER" &&
        checkString(5, 10) === "NOT_A_STRING" &&
        checkString("fine", 10) === null);

    check("D26c traversal is detected on SEGMENTS, so a directory "
        + "legitimately named '..archive' is not a false alarm",
        hasTraversal("a/../b") === true &&
        hasTraversal("a\\..\\b") === true &&
        hasTraversal("..") === true &&
        hasTraversal("..archive") === false &&
        hasTraversal("a/..b/c") === false);

    check("D26d an oversized hostId is refused too",
        classifyDestinationKind({
            ...OFF_HOST_DESCRIPTOR,
            hostId: "h".repeat(EVIDENCE_LIMITS.MAX_HOST_ID + 1)
        }, { localHostIdentity: LOCAL }).kind ===
            DESTINATION_KIND.UNKNOWN);

    check("D26e a bogus attestedAt is refused - Date.parse alone "
        + "accepts '2026', so the value must round-trip",
        ["2026", "not-a-date", "", "2026-13-45T99:99:99Z",
            WHEN.slice(0, 10), 0, null]
            .every((attestedAt) =>
                classifyDestinationKind({
                    ...OFF_HOST_DESCRIPTOR, attestedAt
                }, { localHostIdentity: LOCAL }).kind ===
                    DESTINATION_KIND.UNKNOWN) &&
        isIsoTimestamp(WHEN) === true);
}


// ============================================================
section("D7-D13. encryption is never inferred");
// ============================================================

check("D7 encryption cannot be inferred from a FILENAME",
    (() => {
        const names = ["backup.dump.enc", "backup.gpg",
            "backup.aes256", "encrypted-backup.dump",
            "backup.dump.age", "vault/backup.dump"];

        // The contract has no filename input at all, which is the
        // strongest possible form of this property. Asserted
        // structurally AND behaviourally.
        // Word-bounded. The first version used /\.enc/i and
        // matched ENCRYPTION_RESULT.ENC|RYPTED - the repository's
        // twenty-first lexical-scanner trap, and the second one
        // CP225 tripped over in its own test code.
        const noFilenameInput =
            !/\bfilename\b|\bextension\b|\.enc\b|\.gpg\b|endsWith/i
                .test(executable(read(
                    "server/operations/BackupDestinationContract.js")));

        const noneVerify = names.every((name) =>
            verifyEncryptionEvidence(
                { mechanism: MECHANISM, filename: name,
                    result: ENCRYPTION_RESULT.ENCRYPTED },
                { mechanism: MECHANISM,
                    artifactSha256: DIGEST }).verified === false);

        return noFilenameInput && noneVerify;
    })());

check("D8 encryption cannot be inferred from the FILESYSTEM or "
    + "platform - no platform check exists in the contract",
    !/process\.platform|win32|darwin|linux|bitlocker|luks|filevault/i
        .test(executable(read(
            "server/operations/BackupDestinationContract.js"))));

check("D9 encryption cannot be inferred from DOCUMENTATION - the "
    + "contract reads no document and no env var",
    (() => {
        const src = executable(read(
            "server/operations/BackupDestinationContract.js"));
        return !/process\.env|readFile|require\(|docs\//i.test(src);
    })());

check("D10 missing encryption evidence is NOT verified",
    [null, undefined, {}, [], "", 0, false, { mechanism: MECHANISM }]
        .every((evidence) => encryptionOf(evidence).verified === false));

check("D10b with NO mechanism configured, nothing verifies - "
    + "however good the evidence looks",
    verifyEncryptionEvidence(goodEncryption, {
        mechanism: null, artifactSha256: DIGEST
    }).reason === ENCRYPTION_REFUSAL.NO_MECHANISM_CONFIGURED);

check("D11 positive evidence CAN produce ENCRYPTED - the "
    + "acceptance path is reachable",
    encryptionOf(goodEncryption).verified === true,
    encryptionOf(goodEncryption).reason);

check("D11b all four mechanism KINDS are representable, and none "
    + "is selected",
    Object.keys(ENCRYPTION_MECHANISM_KIND).length === 4 &&
    Object.values(ENCRYPTION_MECHANISM_KIND).every((kind) =>
        verifyEncryptionEvidence(
            { ...goodEncryption, mechanismKind: kind },
            { mechanism: MECHANISM, artifactSha256: DIGEST }
        ).verified === true) &&
    ENCRYPTION_MECHANISM === null);

// ---- the exact representation, not a truthy one ----
{
    const truthy = [
        ["the boolean true", true],
        ['the string "true"', "true"],
        ['the string "yes"', "yes"],
        ["1", 1],
        ["the string \"encrypted\"", "encrypted"],
        ["the string \"Encrypted\"", "Encrypted"],
        ["an object", {}],
        ["undefined", undefined],
        ["null", null]
    ];

    let allRefused = true;
    const survivors = [];

    for (const [what, result] of truthy) {
        if (encryptionOf({ ...goodEncryption, result })
            .verified !== false) {
            allRefused = false;
            survivors.push(what);
        }
    }

    check("D11c only the literal \"ENCRYPTED\" counts - true, "
        + "\"true\", \"yes\", 1 and \"Encrypted\" are all refused",
        allRefused, survivors.join(", "));

    check("D11d and NOT_ENCRYPTED is a FINDING with its own "
        + "reason, distinct from an absence",
        encryptionOf({
            ...goodEncryption,
            result: ENCRYPTION_RESULT.NOT_ENCRYPTED
        }).reason === ENCRYPTION_REFUSAL.REPORTED_NOT_ENCRYPTED &&
        encryptionOf({ ...goodEncryption, result: undefined })
            .reason === ENCRYPTION_REFUSAL.RESULT_NOT_A_VERDICT);
}

// ---- D12: inherited properties ----
{
    const inheritedCases = [
        ["result", { result: ENCRYPTION_RESULT.ENCRYPTED }],
        ["mechanism", { mechanism: MECHANISM }],
        ["artifactSha256", { artifactSha256: DIGEST }],
        ["verifiedAt", { verifiedAt: WHEN }],
        ["mechanismKind", {
            mechanismKind:
                ENCRYPTION_MECHANISM_KIND.MANAGED_KEY_SERVICE
        }],
        ["verifiedBy", { verifiedBy: "platform-owner" }]
    ];

    let allRefused = true;

    for (const [field, proto] of inheritedCases) {
        const own = { ...goodEncryption };
        delete own[field];
        const evidence = Object.assign(Object.create(proto), own);
        if (encryptionOf(evidence).verified !== false) {
            allRefused = false;
        }
    }

    check("D12 an INHERITED property cannot satisfy any required "
        + "field - all six checked",
        allRefused);

    check("D12b a fully-inherited evidence object is refused",
        encryptionOf(Object.create(goodEncryption))
            .verified === false);
}

// ---- D13: tampered encryption evidence ----
{
    const confirmedIdentity = encryptionIdentity(goodEncryption);

    const tampered = ENCRYPTION_EVIDENCE_FIELDS.map((field) => [
        field,
        { ...goodEncryption, [field]: "tampered-value" }
    ]);

    check("D13 a record that no longer hashes to its recorded "
        + "identity is refused - every field checked",
        tampered.every(([, evidence]) =>
            verifyEncryptionEvidence(evidence, {
                mechanism: MECHANISM,
                artifactSha256: DIGEST,
                expectedIdentity: confirmedIdentity
            }).verified === false));

    check("D13-CONTROL the untampered record passes the same "
        + "identity check",
        verifyEncryptionEvidence(goodEncryption, {
            mechanism: MECHANISM,
            artifactSha256: DIGEST,
            expectedIdentity: confirmedIdentity
        }).verified === true);

    check("D13b a changed MECHANISM is refused even without an "
        + "expected identity",
        encryptionOf({ ...goodEncryption, mechanism: "other" })
            .reason === ENCRYPTION_REFUSAL.MECHANISM_MISMATCH);

    check("D13c an unknown mechanism KIND is refused",
        encryptionOf({ ...goodEncryption, mechanismKind: "MADE_UP" })
            .reason === ENCRYPTION_REFUSAL.MECHANISM_KIND_UNKNOWN);

    check("D13d evidence for a DIFFERENT artifact is refused",
        encryptionOf({
            ...goodEncryption, artifactSha256: OTHER_DIGEST
        }).reason === ENCRYPTION_REFUSAL.ARTIFACT_DIGEST_MISMATCH);

    check("D13e a bogus verifiedAt is refused",
        encryptionOf({ ...goodEncryption, verifiedAt: "2026" })
            .reason === ENCRYPTION_REFUSAL.VERIFIED_AT_INVALID);
}


// ============================================================
section("D20. no credentials in evidence");
// ============================================================

{
    let allRefused = true;
    const survivors = [];

    for (const field of FORBIDDEN_EVIDENCE_FIELDS) {

        const evidence = { ...goodEncryption, [field]: "x" };

        if (encryptionOf(evidence).verified !== false) {
            allRefused = false;
            survivors.push(field);
        }

        const confirmation = {
            ...goodConfirmation(), [field]: "x"
        };

        if (offHostOf(confirmation).verified !== false) {
            allRefused = false;
            survivors.push(`confirmation.${field}`);
        }

    }

    check("D20 a record carrying ANY forbidden field is refused "
        + "outright, in both contracts",
        allRefused, survivors.join(", "));

    check("D20b the check is case-insensitive - ApiKey and "
        + "APIKEY are the same mistake as apiKey",
        carriesForbiddenField({ ApiKey: "x" }) === "ApiKey" &&
        carriesForbiddenField({ APIKEY: "x" }) === "APIKEY" &&
        carriesForbiddenField({ harmless: "x" }) === null);

    check("D20c no credential-shaped literal appears in the "
        + "contract itself",
        !/AKIA[0-9A-Z]{16}|sk_live|-----BEGIN|postgres:\/\/|Bearer /
            .test(read(
                "server/operations/BackupDestinationContract.js")));

    check("D20d the identity hash covers ONLY the declared "
        + "fields, so an extra field cannot ride along in it",
        encryptionIdentity({ ...goodEncryption, extra: "payload" })
            === encryptionIdentity(goodEncryption));
}


// ============================================================
section("D14-D16. the retention bridge composes");
// ============================================================

/** Two aged, otherwise-perfect backups. */
const inventory = (extra) => [1, 2].map((n) => ({
    filename: `pool_platform-2020-01-0${n}T00-00-00-000Z.dump`,
    sizeBytes: 4096,
    verified: true,
    offHostCopy: true,
    encryptionVerified: true,
    insideBackupRoot: true,
    ...extra
}));

const AGED = { now: Date.parse("2026-06-01T00:00:00Z") };

const decide = (extra, options = {}) =>
    classifyRetention(inventory(extra), { ...AGED, ...options });

check("D14 retention stays KEEP when off-host is unverified",
    (() => {
        const { decisions } = decide({ offHostCopy: false });
        return decisions.every((d) =>
            d.decision === RETENTION.KEEP &&
            d.reasons.includes(KEEP_REASON.NO_OFF_HOST_COPY));
    })());

check("D15 retention stays KEEP when encryption is unverified",
    (() => {
        const { decisions } = decide({ encryptionVerified: false });
        return decisions.every((d) =>
            d.decision === RETENTION.KEEP &&
            d.reasons.includes(KEEP_REASON.NOT_ENCRYPTED));
    })());

check("D15b an inventory with NO encryption field at all - every "
    + "pre-CP225 caller - is KEEP, the safe direction",
    (() => {
        const items = inventory({});
        for (const item of items) { delete item.encryptionVerified; }
        const { decisions } = classifyRetention(items, AGED);
        return decisions.every((d) =>
            d.reasons.includes(KEEP_REASON.NOT_ENCRYPTED));
    })());

check("D15c an INHERITED encryptionVerified cannot unlock it",
    (() => {
        const items = inventory({}).map((item) => {
            delete item.encryptionVerified;
            return Object.assign(
                Object.create({ encryptionVerified: true }), item);
        });
        return classifyRetention(items, AGED).decisions.every((d) =>
            d.reasons.includes(KEEP_REASON.NOT_ENCRYPTED));
    })());

check("D15d allowLocalOnlyRetention waives OFF-HOST and NOT "
    + "encryption - they are different risks",
    (() => {
        const { decisions } = decide(
            { offHostCopy: false, encryptionVerified: false },
            { allowLocalOnlyRetention: true });
        return decisions.every((d) =>
            !d.reasons.includes(KEEP_REASON.NO_OFF_HOST_COPY) &&
            d.reasons.includes(KEEP_REASON.NOT_ENCRYPTED));
    })());

check("D16 ALL existing conditions still compose - each one "
    + "alone is enough to force KEEP",
    (() => {
        const breakers = [
            { verified: false },
            { verificationFailed: true },
            { offHostCopy: false },
            { encryptionVerified: false },
            { sizeBytes: 0 },
            { structurallyValid: false },
            { insideBackupRoot: false },
            { restoreInProgress: true }
        ];

        return breakers.every((extra) =>
            decide(extra).decisions.every((d) =>
                d.decision === RETENTION.KEEP));
    })());

check("D16-CONTROL with EVERY condition satisfied and the age "
    + "passed, a backup DOES become ELIGIBLE_FOR_REVIEW - so D14, "
    + "D15 and D16 are not passing by refusing everything",
    (() => {
        // Nine distinct days so the 7-day quota does not protect
        // the oldest, and old enough to clear the 35-day window.
        const items = Array.from({ length: 9 }, (unused, i) => ({
            filename: `pool_platform-2020-01-0${i + 1}` +
                "T00-00-00-000Z.dump",
            sizeBytes: 4096,
            verified: true,
            offHostCopy: true,
            encryptionVerified: true,
            insideBackupRoot: true
        }));

        const { decisions, summary } = classifyRetention(items, AGED);

        return summary.eligibleForReview > 0 &&
            decisions.some((d) =>
                d.decision === RETENTION.ELIGIBLE_FOR_REVIEW);
    })());

check("D16b and ELIGIBLE_FOR_REVIEW still is not deletion",
    classifyRetention([]).summary.deletionPerformed === false &&
    classifyRetention([]).summary.deletionSupported === false);

check("D16c CP225 added no deletion path",
    !/unlinkSync|rmSync|rmdirSync|\.unlink\(/.test(executable(
        read("server/operations/BackupDestinationContract.js") +
        read("server/operations/BackupRetentionPolicy.js"))));


// ============================================================
section("D17. CP211 remains authoritative");
// ============================================================

check("D17 CP225 did not touch the CP211 chain - the "
    + "fail-closed bridge is byte-for-byte where it was",
    /if\s*\(ledger\.status\s*!==\s*LEDGER_STATUS\.VALID\)/.test(
        read("server/operations/BackupVerificationRecord.js")) &&
    LEDGER_STATUS.INVALID_CHAIN === "INVALID_CHAIN" &&
    Object.keys(VERIFICATION_LEVEL).length === 5);

// ---- D17-LIVE WAS ADDED BECAUSE N11 DIED TOO EASILY ----
//
// The mutation that made an untrusted CP211 ledger still yield
// evidence was caught only by D17's source-text check above. A
// structural assertion is a fine tripwire and a poor proof: it
// fails if somebody edits that line, and passes if somebody
// achieves the same effect three lines away.
//
// So the bridge is also driven for real, against a ledger file
// with a broken hash chain.
{
    const scratch = fs.mkdtempSync(
        path.join(os.tmpdir(), "cp225-ledger-"));

    const artifact = path.join(scratch, "pool_platform-" +
        "2020-01-01T00-00-00-000Z.dump");

    fs.writeFileSync(artifact, "not a real dump, and not needed");

    const ledgerPath = path.join(scratch, LEDGER_FILENAME);

    const record = {
        recordId: "r1",
        filename: path.basename(artifact),
        sha256: "d".repeat(64),
        sizeBytes: 31,
        level: VERIFICATION_LEVEL.LEVEL_3_DATA,
        result: "PASSED",
        verifiedAt: WHEN,
        postgresVersion: "14",
        migrationVersion: "021",
        verifierVersion: "cp225-test",
        previousHash: GENESIS_HASH
    };

    // A record whose recordHash does NOT match its content: the
    // shape a tampered ledger actually has.
    fs.writeFileSync(ledgerPath, `${JSON.stringify({
        ...record,
        recordHash: "0".repeat(64)
    })}\n`);

    const { ledgerStatus, evidence } =
        verificationEvidence(ledgerPath);

    check("D17-LIVE a TAMPERED ledger yields no verified file - "
        + "driven against a real broken chain, not a source scan",
        ledgerStatus !== LEDGER_STATUS.VALID &&
        [...evidence.values()].every((e) => e.verified !== true),
        `${ledgerStatus}, ${evidence.size} entries`);

    check("D17-LIVE-b and a backup carrying that filename is "
        + "therefore KEEP, never eligible",
        classifyRetention([{
            filename: path.basename(artifact),
            sizeBytes: 31,
            verified: evidence.get(path.basename(artifact))
                ?.verified === true,
            offHostCopy: true,
            encryptionVerified: true,
            insideBackupRoot: true
        }], AGED).decisions[0].decision === RETENTION.KEEP);

    try {
        fs.rmSync(scratch, { recursive: true, force: true });
    } catch {
        // A leftover temp directory is not a test failure.
    }
}

check("D17b the destination contract does NOT re-implement "
    + "verification - no second ledger, no parallel levels",
    !/LEDGER|LEVEL_[0-9]|previousHash|GENESIS/.test(executable(
        read("server/operations/BackupDestinationContract.js"))));

check("D17c composition requires the LEDGER to be trusted - a "
    + "level-3 record in an untrusted ledger proves nothing",
    composeBackupPosture({
        archiveValid: true,
        ledgerTrusted: false,
        verificationLevelMet: true,
        offHostVerified: true,
        encryptionVerified: true
    }).retentionEligible === false);

check("D17d and a trusted ledger at the WRONG level is also not "
    + "enough",
    composeBackupPosture({
        archiveValid: true,
        ledgerTrusted: true,
        verificationLevelMet: false,
        offHostVerified: true,
        encryptionVerified: true
    }).verified === false);


// ============================================================
section("C. composition - no single boolean carries it");
// ============================================================

check("C1 the posture is built from FIVE named inputs",
    POSTURE_INPUTS.length === 5 &&
    POSTURE_INPUTS.includes("offHostVerified") &&
    POSTURE_INPUTS.includes("encryptionVerified"));

check("C2 dropping ANY ONE input makes it ineligible",
    POSTURE_INPUTS.every((omit) => {
        const facts = {};
        for (const key of POSTURE_INPUTS) {
            facts[key] = key !== omit;
        }
        return composeBackupPosture(facts).retentionEligible === false;
    }));

check("C2-CONTROL with all five true it IS eligible",
    composeBackupPosture(
        Object.fromEntries(POSTURE_INPUTS.map((k) => [k, true]))
    ).retentionEligible === true);

check("C3 a caller cannot DECLARE the answer - passing "
    + "retentionEligible:true alongside nothing else is ignored",
    composeBackupPosture({
        retentionEligible: true,
        verified: true
    }).retentionEligible === false,
    "the output is computed here, not copied from the input");

check("C4 only the literal boolean true counts - \"true\", 1 and "
    + "an inherited true contribute nothing",
    composeBackupPosture({
        archiveValid: "true",
        ledgerTrusted: 1,
        verificationLevelMet: "yes",
        offHostVerified: {},
        encryptionVerified: []
    }).missing.length === 5 &&
    composeBackupPosture(Object.create(
        Object.fromEntries(POSTURE_INPUTS.map((k) => [k, true]))
    )).retentionEligible === false);

check("C5 the missing list names exactly what is absent",
    (() => {
        const p = composeBackupPosture({
            archiveValid: true,
            ledgerTrusted: true,
            verificationLevelMet: true
        });
        return p.missing.length === 2 &&
            p.missing.includes("OFF_HOST") &&
            p.missing.includes("ENCRYPTION");
    })());


// ============================================================
section("D22. operator status is bounded");
// ============================================================

{
    // The production call: nothing configured, nothing verified.
    const status = describeBackupReadiness({});

    check("D22 the production readiness is four false flags and "
        + "an UNKNOWN destination kind",
        status[READINESS_FLAG.BACKUP_DESTINATION_CONFIGURED] === false &&
        status[READINESS_FLAG.BACKUP_OFF_HOST_VERIFIED] === false &&
        status[READINESS_FLAG.BACKUP_ENCRYPTION_CONFIGURED] === false &&
        status[READINESS_FLAG.BACKUP_ENCRYPTION_VERIFIED] === false &&
        status.destinationKind === DESTINATION_KIND.UNKNOWN,
        JSON.stringify(status));

    check("D22b the status list uses the bounded vocabulary only",
        status.status.every((s) =>
            Object.values(OPERATOR_STATUS).includes(s)) &&
        status.status.includes(
            OPERATOR_STATUS.BACKUP_OFF_HOST_UNVERIFIED) &&
        status.status.includes(
            OPERATOR_STATUS.BACKUP_ENCRYPTION_UNVERIFIED) &&
        status.status.includes(
            OPERATOR_STATUS.BACKUP_RPO_NOT_MEASURED));

    // A fully-populated call, to prove nothing sensitive leaks
    // even when there IS something to leak.
    const populated = describeBackupReadiness({
        descriptor: OFF_HOST_DESCRIPTOR,
        offHostConfirmation: goodConfirmation(),
        encryptionMechanism: MECHANISM,
        encryptionEvidence: goodEncryption,
        artifactSha256: DIGEST,
        localHostIdentity: LOCAL,
        backupPresent: true
    });

    check("D22c a FULLY POPULATED status leaks no host id, no "
        + "label, no mechanism, no digest and no path",
        (() => {
            const text = JSON.stringify(populated);
            return !text.includes(HOST) &&
                !text.includes(LOCAL) &&
                !text.includes(MECHANISM) &&
                !text.includes(DIGEST) &&
                !text.includes("attested-remote-store") &&
                !text.includes("platform-owner");
        })(),
        JSON.stringify(populated));

    check("D22d and it still reports the TRUE answers - it is "
        + "bounded, not blind",
        populated[READINESS_FLAG.BACKUP_OFF_HOST_VERIFIED] === true &&
        populated[READINESS_FLAG.BACKUP_ENCRYPTION_VERIFIED] === true &&
        populated.destinationKind === DESTINATION_KIND.OFF_HOST &&
        populated.status.includes(OPERATOR_STATUS.BACKUP_AVAILABLE));

    check("D22e the status object is frozen",
        Object.isFrozen(populated) &&
        Object.isFrozen(populated.status));

    check("D22f refusal REASONS are bounded codes, never messages",
        Object.values(OFF_HOST_REFUSAL).includes(status.offHostReason) &&
        Object.values(ENCRYPTION_REFUSAL)
            .includes(status.encryptionReason));
}

check("D22g CONFIGURED is never VERIFIED - a configuration "
    + "string cannot become a verdict",
    (() => {
        const intents = ["/backup", "true", "yes", "1",
            "s3://bucket", "ENCRYPTED"];
        return intents.every((value) => {
            const r = readConfiguredIntent(value);
            return r.configured === true && r.verified === false;
        });
    })(),
    "BACKUP_ENCRYPTION=true configures an intention, not a fact");

check("D22h and BACKUP_DESTINATION=/backup is not off-host",
    describeBackupReadiness({
        descriptor: { label: "/backup" },
        localHostIdentity: LOCAL
    })[READINESS_FLAG.BACKUP_OFF_HOST_VERIFIED] === false);


// ============================================================
section("D23. metrics stay bounded");
// ============================================================

{
    // One collection FIRST, to create the series. The baseline
    // has to be taken after the store is populated, or this
    // measures "collecting creates series" - which it does, once,
    // by design - rather than "collecting repeatedly does not".
    collectOperationalMetrics();

    const before = seriesCount();

    for (let i = 0; i < 50; i += 1) {
        collectOperationalMetrics();
    }

    const after = seriesCount();

    check("D23 fifty further collections create no new series",
        after === before && before > 0, `${before} -> ${after}`);

    check("D23b the five backup gauges exist and are within the "
        + "declared ceiling",
        seriesCount() <= maxSeriesBound() &&
        [GAUGE.BACKUP_DESTINATION_CONFIGURED,
            GAUGE.BACKUP_OFF_HOST_VERIFIED,
            GAUGE.BACKUP_ENCRYPTION_CONFIGURED,
            GAUGE.BACKUP_ENCRYPTION_VERIFIED,
            GAUGE.BACKUP_RPO_MEASURED]
            .every((name) => typeof name === "string"),
        `${seriesCount()} <= ${maxSeriesBound()}`);

    check("D23c the backup gauges carry NO labels - no path, "
        + "database, provider or backup id",
        (() => {
            const snap = JSON.stringify(snapshotMetrics());
            // Each gauge appears with no label braces after it.
            return /backup_off_host_verified/.test(snap) &&
                !/backup_off_host_verified\{/.test(snap);
        })());

    check("D23d they report the honest zeros today",
        (() => {
            const snap = JSON.stringify(snapshotMetrics());
            return /"backup_off_host_verified"\s*:\s*0|backup_off_host_verified.{0,40}?0/
                .test(snap);
        })(),
        "expected 0 until real evidence exists");

    check("D23e no high-cardinality label was added to the "
        + "metric vocabulary",
        !/backup_path|backup_id|database_name|provider_response/
            .test(read("server/operations/OperationalMetrics.js")));

    check("D23f the collector READS and never writes back - the "
        + "backup modules are not modified to emit metrics",
        !/OperationalMetrics|MetricsCollector|setGauge|incrementCounter/
            .test(executable(
                read("server/operations/BackupDestinationContract.js") +
                read("server/operations/BackupJobContract.js"))));
}


// ============================================================
section("D24, D25. alerting uses CP223 and does not storm");
// ============================================================

check("D24 the destination contract creates NO transport and no "
    + "second alert mechanism",
    !/transport|emitOperationalAlert|webhook|notify|alert/i.test(
        executable(read(
            "server/operations/BackupDestinationContract.js"))));

check("D24b the only alert route remains CP223's sink",
    (() => {
        const job = read("server/operations/BackupJob.js");
        return /sink\(/.test(job) &&
            !/emitOperationalAlert|NullAlertTransport/.test(
                executable(job));
    })());

// ---- D25: the unconfigured posture must not storm ----
check("D25 the unconfigured postures raise NO alert signal at all",
    alertSignalFor(JOB_RESULT.NOT_CONFIGURED) === null &&
    alertSignalFor(JOB_RESULT.CONFIGURATION_INVALID) === null,
    "a system alerting every tick that it is unconfigured trains "
    + "people to ignore the channel");

{
    __resetBackupScheduler();
    __resetWorkerTracker();
    __resetAlertSink();

    const transport = createRecordingAlertTransport({
        mode: "success"
    });

    const logged = [];
    const sink = createAlertingSink((e) => logged.push(e),
        { transport });

    // Fifty scheduler ticks against the real production posture:
    // nothing configured, so every job returns NOT_CONFIGURED.
    for (let i = 0; i < 50; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await runScheduledBackup({
            database: "pool_platform",
            destination: "/unused",
            sink
        });
    }

    // ---- AND FIFTY THAT ACTUALLY REACH THE SINK ----
    //
    // The loop above stops inside the SCHEDULER, which returns
    // NOT_CONFIGURED before the job runs - so on its own it
    // proves only that an unreached code path sends nothing.
    // A mutation making NOT_CONFIGURED alertable survived it.
    //
    // These fifty are invoked manually, so runBackupJob runs to
    // completion and calls finalise(), which is where the sink
    // decision is actually made. An unconfigured system that
    // alerts once per tick shows up here.
    for (let i = 0; i < 50; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await runBackupJob({
            database: "pool_platform",
            destination: "/unused",
            manualInvocation: true,
            env: {},
            sink
        });
    }

    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));

    check("D25b ONE HUNDRED runs with nothing configured produce "
        + "ZERO alerts - fifty through the scheduler and fifty "
        + "driven all the way into the sink decision",
        transport.received.length === 0 && logged.length === 0,
        `${transport.received.length} delivered, ${logged.length} logged`);

    check("D25b-CONTROL a REAL failure through the same sink does "
        + "alert - D25b is not passing because the sink is dead",
        await (async () => {
            const probe = createRecordingAlertTransport({
                mode: "success"
            });
            const probeLog = [];
            const probeSink = createAlertingSink(
                (e) => probeLog.push(e), { transport: probe });

            // A WRITABLE destination, so the job gets past the
            // storage rung and fails where this control intends:
            // at pg_dump. "/unused" fails earlier, as
            // STORAGE_UNAVAILABLE, which is a different signal.
            const writable = fs.mkdtempSync(
                path.join(os.tmpdir(), "cp225-alert-"));

            await runBackupJob({
                database: "pool_platform",
                destination: writable,
                manualInvocation: true,
                env: { DB_PASSWORD: "unused-by-the-fake" },
                spawnFn: () => { throw new Error("no pg_dump"); },
                sink: probeSink
            });

            await new Promise((r) => setImmediate(r));
            await new Promise((r) => setImmediate(r));

            try {
                fs.rmSync(writable, { recursive: true, force: true });
            } catch {
                // Not a test failure.
            }

            return probe.received.length === 1 &&
                probe.received[0].signal === "BACKUP_FAILED";
        })());

    check("D25b-STRUCTURAL a NOT_CONFIGURED job returns before "
        + "the sink is consulted at all - the storm is impossible "
        + "by construction, not merely by policy",
        (() => {
            const src = executable(
                read("server/operations/BackupJob.js"));
            // refused() is the early return, and it carries
            // alerted:false without ever touching finalise().
            return /refused\(JOB_REASON\.NO_SCHEDULE_CONFIGURED\)/
                .test(src) &&
                /alerted:\s*false/.test(src);
        })());

    check("D25c and the scheduler still recorded the ticks, so "
        + "the silence is a decision rather than a dropped path",
        describeBackupScheduler().ticks === 50,
        describeBackupScheduler().ticks);

    check("D25d off-host and encryption being UNVERIFIED are not "
        + "themselves alertable conditions",
        !Object.values(OPERATOR_STATUS)
            .some((s) => alertSignalFor(s) !== null));

    __resetBackupScheduler();
    __resetWorkerTracker();
    __resetAlertSink();
}


// ============================================================
section("D21. no money, gameplay or compliance code");
// ============================================================

check("D21 the destination contract imports nothing from the "
    + "money, gameplay or compliance layers",
    (() => {
        const src = read(
            "server/operations/BackupDestinationContract.js");
        const specs = [...src.matchAll(
            /^\s*import[\s\S]*?from\s+"([^"]+)"/gm)].map((m) => m[1]);
        return specs.every((spec) =>
            !/wallet|escrow|withdraw|deposit|payout|payment|settle|compliance|eligib|match|game|physics|tournament/i
                .test(spec));
    })());

check("D21b and contains no SQL and no money vocabulary in code",
    (() => {
        const src = executable(read(
            "server/operations/BackupDestinationContract.js"));
        // CASE-SENSITIVE on the SQL keywords. The first version
        // used /i and matched createHash().update() - the
        // twenty-second lexical trap. SQL in this repository is
        // written in upper case, so requiring that is both
        // correct and the fix.
        return !/\b(INSERT|UPDATE|DELETE|SELECT)\b|\.query\(/
            .test(src) &&
            !/wallet|escrow|balance|payout|withdrawal/i.test(src);
    })());

check("D21c CP222's compliance gate is untouched by CP225",
    (() => {
        const src = read("server/compliance/ComplianceModel.js");
        return /COMPLIANCE_POLICY_CONFIGURED = false/.test(src) &&
            /ALLOWED_JURISDICTIONS = Object\.freeze\(\[\]\)/.test(src);
    })());


// ============================================================
section("I. the six invariants, read from source");
// ============================================================

check("I1 LOCAL !== OFF_HOST and UNKNOWN !== OFF_HOST",
    DESTINATION_KIND.LOCAL !== DESTINATION_KIND.OFF_HOST &&
    DESTINATION_KIND.UNKNOWN !== DESTINATION_KIND.OFF_HOST &&
    isOffHostKind(DESTINATION_KIND.LOCAL) === false &&
    isOffHostKind(DESTINATION_KIND.UNKNOWN) === false);

check("I2 UNVERIFIED !== ENCRYPTED",
    ENCRYPTION_POSTURE.NOT_VERIFIED !==
        ENCRYPTION_POSTURE.ENCRYPTED &&
    classifyEncryption({ encrypted: true }).posture !==
        ENCRYPTION_POSTURE.ENCRYPTED);

check("I3 CONFIGURED !== VERIFIED",
    readConfiguredIntent("anything").verified === false &&
    describeBackupReadiness({
        descriptor: { label: "configured-but-unproven" },
        encryptionMechanism: "configured-but-unproven",
        localHostIdentity: LOCAL
    })[READINESS_FLAG.BACKUP_ENCRYPTION_VERIFIED] === false);

check("I4 SCRATCH !== PRODUCTION",
    EVIDENCE_GRADE.SCRATCH_MEASURED !==
        EVIDENCE_GRADE.PRODUCTION_MEASURED &&
    computeRtoEvidence([{ startedAt: 0, verifiedAt: 8800 }])
        .grade === EVIDENCE_GRADE.SCRATCH_MEASURED);

check("I5 TARGET !== MEASURED",
    computeRpoEvidence([]).grade === EVIDENCE_GRADE.TARGET_ONLY &&
    computeRpoEvidence([]).measured === false &&
    computeRtoEvidence([]).measured === false);

check("I6 the production posture is the honest one",
    OFF_HOST_DESTINATION === null &&
    ENCRYPTION_MECHANISM === null &&
    LOCAL_HOST_IDENTITY === null &&
    computeRpoEvidence([]).measured === false &&
    computeRtoEvidence([]).measured === false);


console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);

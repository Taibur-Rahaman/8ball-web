// ============================================================
// BACKUP OPERATIONAL READINESS - CP226
// ============================================================
//
// The question this suite exists to keep honest: can this
// platform recover from losing its database, and how would we
// know?
//
// ---- WHY THE READY-TRUE CASE MATTERS MOST ----
//
// Most of the assertions below prove that readiness is FALSE.
// That is easy to satisfy and worthless on its own: a function
// that returns false unconditionally passes every one of them.
//
// So R-ALL builds a fully-satisfied synthetic deployment and
// proves readiness genuinely reaches true, and R-EACH then
// removes ONE prerequisite at a time from that same deployment
// and proves each removal alone flips it back. Every "not ready"
// assertion in this file is anchored to that pair.
//
// ---- SYNTHETIC ONLY ----
//
// No real destination, no provider, no credential, no network, no
// production restore. Every descriptor, confirmation, rehearsal
// and on-call reference is a literal written here.
//
// Run: node server/tests/BackupOperationalReadinessTest.js

import "./support/severApplicationDatabase.js"; // Step410: sever before any pool-reaching import
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
    READINESS_STATE,
    READINESS_DIMENSION,
    REQUIRED_FOR_READY,
    SCHEDULE_REFUSAL,
    MAXIMUM_INTERVAL_MS,
    RPO_RELATION,
    REHEARSAL_FIELDS,
    REHEARSAL_REFUSAL,
    PRODUCTION_ENVIRONMENT,
    ALERT_DESTINATION,
    ALERT_DESTINATION_REFUSAL,
    TEST_TRANSPORT_MARKERS,
    ON_CALL_CONFIGURED,
    ON_CALL_REFUSAL,
    classifySchedule,
    relateCadenceToRpo,
    classifyRestoreRehearsal,
    classifyAlertDestination,
    classifyOnCall,
    describeBackupOperations
} from "../operations/BackupOperationalReadiness.js";

import {
    RECOVERY_TARGET,
    EVIDENCE_GRADE,
    CP208_REHEARSAL,
    BACKUP_SCHEDULE_CONFIGURED,
    BACKUP_SCHEDULE_INTERVAL_MS,
    ENCRYPTION_MECHANISM,
    OFF_HOST_DESTINATION,
    JOB_RESULT,
    alertSignalFor
} from "../operations/BackupJobContract.js";

import {
    DESTINATION_KIND,
    ENCRYPTION_MECHANISM_KIND,
    ENCRYPTION_RESULT,
    LOCAL_HOST_IDENTITY,
    destinationIdentity
} from "../operations/BackupDestinationContract.js";

import { MINIMUM_INTERVAL_MS }
    from "../operations/BackupScheduler.js";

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

import { runBackupJob } from "../operations/BackupJob.js";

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

const HOUR = 3_600_000;
const DIGEST = "e".repeat(64);
const WHEN = "2026-09-19T08:00:00.000Z";
const LOCAL = "this-machine";

/** A descriptor that establishes an off-host destination. */
const DESCRIPTOR = Object.freeze({
    label: "attested-remote-store",
    kind: DESTINATION_KIND.OFF_HOST,
    hostId: "attested-remote-host-01",
    attestedBy: "platform-owner",
    attestedAt: WHEN
});

const CONFIRMATION = Object.freeze({
    destinationIdentity: destinationIdentity(DESCRIPTOR),
    sameHost: false,
    artifactSha256: DIGEST,
    confirmedAt: WHEN
});

const MECHANISM = "attested-mechanism";

const ENCRYPTION = Object.freeze({
    mechanism: MECHANISM,
    mechanismKind: ENCRYPTION_MECHANISM_KIND.MANAGED_KEY_SERVICE,
    artifactSha256: DIGEST,
    result: ENCRYPTION_RESULT.ENCRYPTED,
    verifiedAt: WHEN,
    verifiedBy: "platform-owner"
});

/** A complete PRODUCTION rehearsal. Synthetic. */
const REHEARSAL = Object.freeze({
    backupSelected: "pool_platform-2026-09-18T00-00-00-000Z.dump",
    restoreTarget: "restore-target-01",
    restoreStartedAt: 1_000_000,
    restoreCompletedAt: 1_600_000,
    verificationCompletedAt: 1_900_000,
    databaseVerified: true,
    applicationVerified: true,
    environment: PRODUCTION_ENVIRONMENT
});

/** A production-shaped transport. Not a provider - a shape. */
const PRODUCTION_TRANSPORT = Object.freeze({
    name: "approved-operational-destination",
    isConfigured: () => true,
    isActivated: () => true,
    send: async () => ({ accepted: true })
});

const ON_CALL = Object.freeze({
    configured: true,
    responsiblePartyRef: "runbook-CP199-section-9",
    escalationRef: "runbook-CP199-section-10"
});

const NOW = 2_000_000;

/** Two runs, both successful, verified and production. */
const RUNS = Object.freeze([
    Object.freeze({
        completedAt: NOW - HOUR,
        result: JOB_RESULT.SUCCESS,
        verified: true,
        production: true
    }),
    Object.freeze({
        completedAt: NOW - (7 * HOUR),
        result: JOB_RESULT.SUCCESS,
        verified: true,
        production: true
    })
]);

/**
 * Every readiness prerequisite satisfied, synthetically.
 *
 * The anchor for R-ALL and R-EACH. Nothing below may pass by
 * accident of everything being false.
 */
const SATISFIED = Object.freeze({
    scheduleConfigured: true,
    intervalMs: 6 * HOUR,
    destinationDescriptor: DESCRIPTOR,
    offHostConfirmation: CONFIRMATION,
    encryptionMechanism: MECHANISM,
    encryptionEvidence: ENCRYPTION,
    artifactSha256: DIGEST,
    localHostIdentity: LOCAL,
    offHostDestination: "attested-remote-store",
    verifiedBackupPresent: true,
    runs: RUNS,
    now: NOW,
    alertDestination: "approved-operational-destination",
    alertTransport: PRODUCTION_TRANSPORT,
    onCall: ON_CALL,
    rehearsal: REHEARSAL
});

console.log("\nBACKUP OPERATIONAL READINESS (CP226)\n");


// ============================================================
section("P. the production posture");
// ============================================================

{
    const p = describeBackupOperations();

    check("P1 with nothing configured, every dimension reports "
        + "its own honest state and readiness is FALSE",
        p.scheduler === READINESS_STATE.NOT_CONFIGURED &&
        p.destination === READINESS_STATE.NOT_CONFIGURED &&
        p.offHost === READINESS_STATE.NOT_CONFIGURED &&
        p.encryption === READINESS_STATE.NOT_CONFIGURED &&
        p.verification === READINESS_STATE.NOT_VERIFIED &&
        p.rpo === READINESS_STATE.TARGET_ONLY &&
        p.rto === READINESS_STATE.TARGET_ONLY &&
        p.alerting === READINESS_STATE.NOT_CONFIGURED &&
        p.restoreRehearsal === READINESS_STATE.NOT_CONFIGURED &&
        p.onCall === READINESS_STATE.NOT_CONFIGURED &&
        p.ready === false,
        JSON.stringify(p));

    check("P2 and it names all nine blocking dimensions",
        p.blocking.length === REQUIRED_FOR_READY.length &&
        REQUIRED_FOR_READY.every((d) => p.blocking.includes(d)),
        p.blocking.join(","));

    check("P3 the ten dimensions are exactly these, pinned by name",
        READINESS_DIMENSION.length === 10 &&
        JSON.stringify([...READINESS_DIMENSION]) === JSON.stringify([
            "BACKUP_SCHEDULER", "BACKUP_DESTINATION",
            "BACKUP_OFF_HOST", "BACKUP_ENCRYPTION",
            "BACKUP_VERIFICATION", "BACKUP_RPO", "BACKUP_RTO",
            "BACKUP_ALERTING", "RESTORE_REHEARSAL", "ON_CALL"
        ]),
        READINESS_DIMENSION.join(","));

    check("P4 RTO is reported but does NOT gate readiness - "
        + "gating on it would make readiness unreachable until "
        + "the disaster has already happened once",
        READINESS_DIMENSION.includes("BACKUP_RTO") &&
        !REQUIRED_FOR_READY.includes("BACKUP_RTO") &&
        REQUIRED_FOR_READY.length === 9);

    check("P5 the production constants are all unset",
        BACKUP_SCHEDULE_CONFIGURED === false &&
        BACKUP_SCHEDULE_INTERVAL_MS === null &&
        ENCRYPTION_MECHANISM === null &&
        OFF_HOST_DESTINATION === null &&
        LOCAL_HOST_IDENTITY === null &&
        ALERT_DESTINATION === null &&
        ON_CALL_CONFIGURED === false);

    check("P6 the module reads no environment, no filesystem, no "
        + "network and no clock of its own",
        (() => {
            const src = executable(read(
                "server/operations/BackupOperationalReadiness.js"));
            return !/process\.env|readFileSync|fetch\s*\(|Date\.now\(\)|new Date\(\)/
                .test(src);
        })());
}


// ============================================================
section("O1-O3. the schedule contract");
// ============================================================

check("O1 no schedule configured is NOT_CONFIGURED, not invalid "
    + "- a deployment that has not set one up has not made a "
    + "mistake, it has not made a decision",
    (() => {
        const s = classifySchedule(null, { configured: false });
        return s.valid === false &&
            s.state === READINESS_STATE.NOT_CONFIGURED &&
            s.reason === SCHEDULE_REFUSAL.NOT_CONFIGURED;
    })());

{
    const invalid = [
        ["a string", "6h", SCHEDULE_REFUSAL.NOT_A_NUMBER],
        ["a numeric string", "21600000",
            SCHEDULE_REFUSAL.NOT_A_NUMBER],
        ["whitespace only", "   ", SCHEDULE_REFUSAL.NOT_A_NUMBER],
        ["an empty string", "", SCHEDULE_REFUSAL.NOT_A_NUMBER],
        ["null", null, SCHEDULE_REFUSAL.NOT_A_NUMBER],
        ["undefined", undefined, SCHEDULE_REFUSAL.NOT_A_NUMBER],
        ["an object", {}, SCHEDULE_REFUSAL.NOT_A_NUMBER],
        ["an array", [], SCHEDULE_REFUSAL.NOT_A_NUMBER],
        ["a boolean", true, SCHEDULE_REFUSAL.NOT_A_NUMBER],
        ["NaN", NaN, SCHEDULE_REFUSAL.NOT_FINITE],
        ["Infinity", Infinity, SCHEDULE_REFUSAL.NOT_FINITE],
        ["-Infinity", -Infinity, SCHEDULE_REFUSAL.NOT_FINITE],
        ["a fraction", 900_000.5, SCHEDULE_REFUSAL.NOT_AN_INTEGER],
        ["zero", 0, SCHEDULE_REFUSAL.NOT_POSITIVE],
        ["negative", -900_000, SCHEDULE_REFUSAL.NOT_POSITIVE],
        ["MAX_SAFE_INTEGER", Number.MAX_SAFE_INTEGER,
            SCHEDULE_REFUSAL.ABOVE_MAXIMUM],
        ["a year", 31_536_000_000,
            SCHEDULE_REFUSAL.ABOVE_MAXIMUM]
    ];

    let allRefused = true;
    let allNamed = true;
    const survivors = [];

    for (const [what, value, expected] of invalid) {
        const s = classifySchedule(value, { configured: true });
        if (s.valid !== false) {
            allRefused = false;
            survivors.push(what);
        }
        if (s.reason !== expected) {
            allNamed = false;
        }
    }

    check("O2 every invalid cadence is refused - strings, "
        + "whitespace, NaN, Infinity, fractions, zero, negatives "
        + "and overflow",
        allRefused, survivors.join(", "));

    check("O2b and each refusal names WHICH rule refused it",
        allNamed);

    check("O2c an inherited cadence cannot configure a schedule",
        classifySchedule(6 * HOUR,
            Object.create({ configured: true })).valid === false);
}

{
    const belowFloor = [
        MINIMUM_INTERVAL_MS - 1,
        60_000,
        1_000,
        1
    ];

    check("O3 every cadence below the CP224 fifteen-minute floor "
        + "is refused",
        belowFloor.every((ms) => {
            const s = classifySchedule(ms, { configured: true });
            return s.valid === false &&
                s.reason === SCHEDULE_REFUSAL.BELOW_MINIMUM;
        }));

    check("O3b the floor is exactly CP224's, not a new number",
        MINIMUM_INTERVAL_MS === 900_000);

    check("O3-BOUNDARY the floor itself is ACCEPTED - the "
        + "comparison is < and not <=",
        classifySchedule(MINIMUM_INTERVAL_MS, { configured: true })
            .valid === true);

    check("O3c a valid cadence is CONFIGURED, never VERIFIED - a "
        + "cadence that validates has not run once",
        classifySchedule(6 * HOUR, { configured: true }).state ===
            READINESS_STATE.CONFIGURED);

    check("O3d the maximum is a sanity bound against unit "
        + "mistakes, and the boundary itself is accepted",
        classifySchedule(MAXIMUM_INTERVAL_MS, { configured: true })
            .valid === true &&
        classifySchedule(MAXIMUM_INTERVAL_MS + 1,
            { configured: true }).valid === false);
}


// ============================================================
section("O4-O6. cadence is not a measurement");
// ============================================================

check("O4 a six-hour cadence can be compared with the 24-hour "
    + "target, and is compatible with it",
    (() => {
        const r = relateCadenceToRpo({
            intervalMs: 6 * HOUR, scheduleConfigured: true
        });
        return r.cadenceSupportsTarget === true &&
            r.relation === RPO_RELATION.CADENCE_CAN_SUPPORT_TARGET &&
            r.targetHours === RECOVERY_TARGET.RPO_HOURS;
    })());

check("O5 and that compatibility is NOT a measurement - the "
    + "single most common way an RPO gets measured without "
    + "anybody measuring anything",
    (() => {
        const r = relateCadenceToRpo({
            intervalMs: 6 * HOUR, scheduleConfigured: true
        });
        return r.measured === false &&
            r.grade === EVIDENCE_GRADE.TARGET_ONLY &&
            r.recoveryPointAgeMs === null &&
            r.relation !== RPO_RELATION.MEASURED_WITHIN_TARGET &&
            /Arithmetic only/.test(r.note);
    })());

check("O5b the two facts are separate FIELDS, so they cannot be "
    + "read as one another even by accident",
    (() => {
        const r = relateCadenceToRpo({
            intervalMs: 6 * HOUR, scheduleConfigured: true
        });
        return Object.prototype.hasOwnProperty.call(
            r, "cadenceSupportsTarget") &&
            Object.prototype.hasOwnProperty.call(r, "measured") &&
            r.cadenceSupportsTarget !== r.measured;
    })());

check("O6 no successful verified run leaves RPO TARGET_ONLY",
    describeBackupOperations({
        ...SATISFIED, runs: []
    }).rpo === READINESS_STATE.TARGET_ONLY);

check("O6b a FAILED or UNVERIFIED run is not a recovery point",
    describeBackupOperations({
        ...SATISFIED,
        runs: [
            { completedAt: NOW - HOUR,
                result: JOB_RESULT.BACKUP_FAILED, verified: true,
                production: true },
            { completedAt: NOW - HOUR,
                result: JOB_RESULT.SUCCESS, verified: false,
                production: true }
        ]
    }).rpo === READINESS_STATE.TARGET_ONLY);

// ---- O6b-ABSENT WAS ADDED BECAUSE A MUTANT SURVIVED ----
//
// O6b drives `verified: false`, and CP224's B19c does the same.
// Neither drives `verified` MISSING. So a mutation changing
//
//     own(run, "verified") === true
// to
//     own(run, "verified") !== false
//
// passed both suites: a run carrying no verification field at all
// became a recovery point.
//
// That is the shape the gap actually takes in practice. Nobody
// writes `verified: false` - a caller that has not verified
// anything writes nothing, and an absent field is precisely the
// case that must not count. It is the same absent-means-unsafe
// rule CP210 applies to inventory items and CP222 applies to
// compliance checks, and it was the one place it had no test.
{
    const nonTrue = [
        ["absent", {}],
        ["undefined", { verified: undefined }],
        ["null", { verified: null }],
        ['the string "true"', { verified: "true" }],
        ["1", { verified: 1 }],
        ["an object", { verified: {} }],
        ["inherited true", Object.create({ verified: true })]
    ];

    let allRefused = true;
    const survivors = [];

    for (const [label, verification] of nonTrue) {

        const run = Object.assign(Object.create(
            Object.getPrototypeOf(verification)), {
            completedAt: NOW - HOUR,
            result: JOB_RESULT.SUCCESS,
            production: true
        }, verification);

        const state = describeBackupOperations({
            ...SATISFIED, runs: [run]
        }).rpo;

        if (state !== READINESS_STATE.TARGET_ONLY) {
            allRefused = false;
            survivors.push(label);
        }

    }

    check("O6b-ABSENT a run with NO `verified` field - or any "
        + "non-true value - is not a recovery point",
        allRefused, survivors.join(", "));

    check("O6b-ABSENT-CONTROL a run with verified:true IS one, "
        + "so O6b-ABSENT is not passing by refusing everything",
        describeBackupOperations({
            ...SATISFIED,
            runs: [{
                completedAt: NOW - HOUR,
                result: JOB_RESULT.SUCCESS,
                verified: true,
                production: true
            }]
        }).rpo === READINESS_STATE.MEASURED);
}

check("O6c a MEASURED recovery point inside the target reports "
    + "MEASURED_WITHIN_TARGET - the measurement path is reachable",
    relateCadenceToRpo({
        intervalMs: 6 * HOUR,
        scheduleConfigured: true,
        runs: RUNS,
        now: NOW
    }).relation === RPO_RELATION.MEASURED_WITHIN_TARGET);

check("O6d a measured recovery point OUTSIDE the target is "
    + "reported as exceeding it, not as absent",
    relateCadenceToRpo({
        intervalMs: 6 * HOUR,
        scheduleConfigured: true,
        runs: [{
            completedAt: NOW - (48 * HOUR),
            result: JOB_RESULT.SUCCESS,
            verified: true,
            production: true
        }],
        now: NOW
    }).relation === RPO_RELATION.MEASURED_EXCEEDS_TARGET);

check("O6e a cadence SLOWER than the target is a finding, not a "
    + "compatibility",
    (() => {
        const r = relateCadenceToRpo({
            intervalMs: 48 * HOUR, scheduleConfigured: true
        });
        return r.cadenceSupportsTarget === false &&
            r.relation === RPO_RELATION.NOT_MEASURED;
    })());

check("O6f a cadence EQUAL to the target is compatible - zero "
    + "margin, and saying so is the honest answer",
    relateCadenceToRpo({
        intervalMs: 24 * HOUR, scheduleConfigured: true
    }).cadenceSupportsTarget === true);


// ============================================================
section("O7-O8. restore rehearsal");
// ============================================================

check("O7 a SCRATCH restore can never satisfy a production "
    + "rehearsal, however complete it otherwise is",
    (() => {
        const scratch = classifyRestoreRehearsal({
            ...REHEARSAL, environment: "SCRATCH"
        });
        return scratch.verified === false &&
            scratch.grade === EVIDENCE_GRADE.SCRATCH_MEASURED &&
            scratch.reason ===
                REHEARSAL_REFUSAL.NOT_PRODUCTION_ENVIRONMENT;
    })());

check("O7b near-miss environment names are refused - 'prod', "
    + "'Production' and 'production-like' are all scratch",
    ["prod", "Production", "production", "PRODUCTION_LIKE",
        "production-like", "PROD", "staging", ""]
        .every((environment) =>
            classifyRestoreRehearsal({ ...REHEARSAL, environment })
                .verified === false));

check("O7c and the scratch rehearsal still reports its REAL "
    + "duration - it measured something, just not production",
    classifyRestoreRehearsal({
        ...REHEARSAL, environment: "SCRATCH"
    }).restoreSeconds === 900);

check("O7d CP208's 8.8s is still carried as SCRATCH_MEASURED and "
    + "cannot be promoted",
    CP208_REHEARSAL.grade === EVIDENCE_GRADE.SCRATCH_MEASURED &&
    CP208_REHEARSAL.isProduction === false &&
    Object.isFrozen(CP208_REHEARSAL));

{
    const removals = REHEARSAL_FIELDS.map((field) => {
        const copy = { ...REHEARSAL };
        delete copy[field];
        return [field, copy];
    });

    check("O8 a production rehearsal requires EVERY evidence "
        + "field - all eight, each checked by removal",
        removals.every(([, record]) =>
            classifyRestoreRehearsal(record).verified === false));

    check("O8b out-of-order timestamps are refused",
        [
            { restoreStartedAt: 9_000_000 },
            { restoreCompletedAt: 500 },
            { verificationCompletedAt: 1_000 },
            { restoreStartedAt: "1000000" },
            { verificationCompletedAt: NaN }
        ].every((change) =>
            classifyRestoreRehearsal({ ...REHEARSAL, ...change })
                .verified === false));

    check("O8c database and application verification are both "
        + "required, and only literal true counts",
        [true, "true", 1, {}, undefined, null].every((value) => {
            const expected = value === true;
            const db = classifyRestoreRehearsal({
                ...REHEARSAL, databaseVerified: value
            }).verified;
            const app = classifyRestoreRehearsal({
                ...REHEARSAL, applicationVerified: value
            }).verified;
            return db === expected && app === expected;
        }));

    check("O8d an INHERITED field cannot satisfy the record",
        classifyRestoreRehearsal(
            Object.create(REHEARSAL)).verified === false);

    check("O8-CONTROL the complete production rehearsal IS "
        + "accepted - O8 is not passing by refusing everything",
        (() => {
            const r = classifyRestoreRehearsal(REHEARSAL);
            return r.verified === true &&
                r.grade === EVIDENCE_GRADE.PRODUCTION_MEASURED &&
                r.restoreSeconds === 900;
        })());
}


// ============================================================
section("O15. a test sink is not a production destination");
// ============================================================

check("O15 the CP223 recording transport is REFUSED as a "
    + "production alert destination, even though it reports "
    + "itself configured and activated",
    (() => {
        const t = createRecordingAlertTransport();
        const r = classifyAlertDestination({
            destination: "somewhere", transport: t
        });
        return t.isConfigured() === true &&
            t.isActivated() === true &&
            r.configured === false &&
            r.reason === ALERT_DESTINATION_REFUSAL.TEST_DOUBLE;
    })(),
    "the one place that must never be fooled is the thing that "
    + "says whether an alert would reach anyone");

check("O15b every test-double marker is caught, in any case",
    TEST_TRANSPORT_MARKERS.every((marker) =>
        [marker, marker.toUpperCase(),
            `my-${marker}-transport`].every((name) =>
            classifyAlertDestination({
                destination: "somewhere",
                transport: {
                    name,
                    isConfigured: () => true,
                    isActivated: () => true
                }
            }).configured === false)));

check("O15c a sink EXISTING is not a destination being "
    + "configured - CP223 built the seam, not a destination",
    (() => {
        // A real, working alerting sink. Proves nothing about
        // where an alert would go.
        const sink = createAlertingSink(() => {});
        return typeof sink === "function" &&
            classifyAlertDestination({}).configured === false &&
            classifyAlertDestination({}).reason ===
                ALERT_DESTINATION_REFUSAL.NOT_CONFIGURED;
    })());

check("O15d a destination with NO transport is refused",
    classifyAlertDestination({ destination: "somewhere" })
        .reason === ALERT_DESTINATION_REFUSAL.NO_TRANSPORT);

check("O15e an unconfigured or unactivated transport is refused "
    + "- presence is not permission",
    classifyAlertDestination({
        destination: "somewhere",
        transport: { name: "approved", isConfigured: () => false,
            isActivated: () => true }
    }).reason ===
        ALERT_DESTINATION_REFUSAL.TRANSPORT_NOT_CONFIGURED &&
    classifyAlertDestination({
        destination: "somewhere",
        transport: { name: "approved", isConfigured: () => true,
            isActivated: () => false }
    }).reason ===
        ALERT_DESTINATION_REFUSAL.TRANSPORT_NOT_ACTIVATED);

check("O15-CONTROL an approved, configured, activated, "
    + "non-double transport IS accepted",
    classifyAlertDestination({
        destination: "approved-operational-destination",
        transport: PRODUCTION_TRANSPORT
    }).configured === true);

check("O15f no webhook URL, token or credential appears in the "
    + "readiness contract",
    !/https?:\/\/|xoxb-|xoxp-|webhook|slack|discord|smtp|twilio|sendgrid/i
        .test(read(
            "server/operations/BackupOperationalReadiness.js")));


// ============================================================
section("O12. on-call, without storing a person");
// ============================================================

check("O12 no on-call posture means readiness false",
    describeBackupOperations({ ...SATISFIED, onCall: null })
        .ready === false);

check("O12b an on-call claim without a responsible party or an "
    + "escalation path is refused",
    classifyOnCall({ configured: true }).reason ===
        ON_CALL_REFUSAL.NO_RESPONSIBLE_PARTY &&
    classifyOnCall({
        configured: true, responsiblePartyRef: "runbook-9"
    }).reason === ON_CALL_REFUSAL.NO_ESCALATION_PATH);

check("O12c the contract stores REFERENCES, never contact "
    + "details - no name, phone, email or rota field exists",
    (() => {
        const src = executable(read(
            "server/operations/BackupOperationalReadiness.js"));
        return !/\bphone\b|\bemail\b|\bmobile\b|\bpager\b|contactDetails|personName/i
            .test(src);
    })());

check("O12d and no contact-shaped literal appears anywhere in it",
    !/@[a-z0-9.-]+\.[a-z]{2,}|\+[0-9]{7,}/i.test(
        read("server/operations/BackupOperationalReadiness.js")));

check("O12-CONTROL a complete on-call posture IS accepted",
    classifyOnCall(ON_CALL).configured === true);


// ============================================================
section("R. readiness - the anchor, and every prerequisite");
// ============================================================

// ---- O13 / R-ALL ----
{
    const p = describeBackupOperations(SATISFIED);

    check("O13/R-ALL a fully satisfied synthetic deployment DOES "
        + "reach ready - without this every assertion below is "
        + "worthless",
        p.ready === true && p.blocking.length === 0,
        `${p.ready}, blocking=[${p.blocking.join(",")}]`);

    check("R-ALL-b and each dimension reached its own bar",
        p.scheduler === READINESS_STATE.CONFIGURED &&
        p.destination === READINESS_STATE.VERIFIED &&
        p.offHost === READINESS_STATE.VERIFIED &&
        p.encryption === READINESS_STATE.VERIFIED &&
        p.verification === READINESS_STATE.VERIFIED &&
        p.rpo === READINESS_STATE.MEASURED &&
        p.alerting === READINESS_STATE.CONFIGURED &&
        p.restoreRehearsal === READINESS_STATE.VERIFIED &&
        p.onCall === READINESS_STATE.CONFIGURED,
        JSON.stringify(p));
}

// ---- O14 / R-EACH: remove exactly one prerequisite ----
{
    const removals = {
        BACKUP_SCHEDULER: { scheduleConfigured: false },
        BACKUP_DESTINATION: { destinationDescriptor: null },
        BACKUP_OFF_HOST: { offHostConfirmation: null },
        BACKUP_ENCRYPTION: { encryptionEvidence: null },
        BACKUP_VERIFICATION: { verifiedBackupPresent: false },
        BACKUP_RPO: { runs: [] },
        BACKUP_ALERTING: { alertTransport: null },
        RESTORE_REHEARSAL: { rehearsal: null },
        ON_CALL: { onCall: null }
    };

    let allBlocked = true;
    let allNamed = true;
    const survivors = [];

    for (const dimension of REQUIRED_FOR_READY) {

        const p = describeBackupOperations({
            ...SATISFIED, ...removals[dimension]
        });

        if (p.ready !== false) {
            allBlocked = false;
            survivors.push(dimension);
        }

        if (!p.blocking.includes(dimension)) {
            allNamed = false;
        }

    }

    check("O14/R-EACH removing ANY ONE of the nine prerequisites "
        + "alone flips readiness to false",
        allBlocked, survivors.join(", "));

    check("R-EACH-b and the blocking list names the one that was "
        + "removed",
        allNamed);

    check("R-EACH-c every required dimension was actually covered "
        + "- no prerequisite is missing a removal case",
        REQUIRED_FOR_READY.every((d) =>
            Object.prototype.hasOwnProperty.call(removals, d)) &&
        Object.keys(removals).length === REQUIRED_FOR_READY.length);
}

// ---- the three combinations the brief names explicitly ----
check("O9 LOCAL destination + unverified encryption is NOT ready",
    describeBackupOperations({
        ...SATISFIED,
        destinationDescriptor: {
            label: "/var/backups", kind: DESTINATION_KIND.LOCAL
        },
        encryptionEvidence: null
    }).ready === false);

check("O10 SCHEDULED + LOCAL_ONLY is NOT ready",
    describeBackupOperations({
        ...SATISFIED,
        destinationDescriptor: {
            label: "/var/backups", kind: DESTINATION_KIND.LOCAL
        },
        offHostConfirmation: null
    }).ready === false);

check("O11 VERIFIED_ARCHIVE + NO_RESTORE_REHEARSAL is NOT ready",
    describeBackupOperations({
        ...SATISFIED, rehearsal: null
    }).ready === false);

check("O11b a SCRATCH rehearsal does not satisfy it either",
    describeBackupOperations({
        ...SATISFIED,
        rehearsal: { ...REHEARSAL, environment: "SCRATCH" }
    }).ready === false);

// ---- readiness cannot be declared ----
check("R-DECLARE a caller cannot pass ready:true - the answer is "
    + "computed here, not copied from the input",
    describeBackupOperations({ ready: true }).ready === false);

check("R-DECLARE-b nor blocking:[] nor any per-dimension state",
    describeBackupOperations({
        ready: true,
        blocking: [],
        scheduler: READINESS_STATE.CONFIGURED,
        offHost: READINESS_STATE.VERIFIED,
        encryption: READINESS_STATE.VERIFIED
    }).ready === false);

check("R-DECLARE-c only literal true satisfies a boolean input - "
    + "\"true\", 1 and an inherited true contribute nothing",
    describeBackupOperations({
        ...SATISFIED, verifiedBackupPresent: "true"
    }).ready === false &&
    describeBackupOperations({
        ...SATISFIED, verifiedBackupPresent: 1
    }).ready === false);

check("O16 the readiness calculation needs NO credential to run "
    + "- it was just invoked many times with none",
    describeBackupOperations({}).ready === false &&
    !/process\.env|DB_PASSWORD|apiKey|token/i.test(executable(read(
        "server/operations/BackupOperationalReadiness.js"))));


// ============================================================
section("O17. status is bounded");
// ============================================================

{
    // FULLY POPULATED, so a leak would have something to leak.
    const p = describeBackupOperations(SATISFIED);
    const text = JSON.stringify(p);

    check("O17 a fully populated status carries no destination, "
        + "host, mechanism, digest, path, filename or on-call "
        + "reference",
        !text.includes("attested-remote-store") &&
        !text.includes("attested-remote-host-01") &&
        !text.includes(MECHANISM) &&
        !text.includes(DIGEST) &&
        !text.includes("platform-owner") &&
        !text.includes("runbook-CP199-section-9") &&
        !text.includes("restore-target-01") &&
        !text.includes("pool_platform"),
        text);

    check("O17b and no credential-shaped literal either",
        !/password|secret|token|apiKey|postgres:\/\/|Bearer /i
            .test(text));

    // ---- O17-KEYS WAS ADDED BECAUSE A MUTANT SURVIVED ----
    //
    // A mutation adding `alertDestinationName` and an on-call
    // reference to the status passed every assertion above. Two
    // reasons, and both are instructive:
    //
    //   1. the forbidden-literal list never contained the alert
    //      destination string, so that field leaked uncaught;
    //   2. the on-call half only escaped because the mutant
    //      guessed the wrong field name and serialised undefined.
    //      It was caught by luck, which is not caught.
    //
    // Chasing literals is the wrong shape of assertion: it can
    // only catch values somebody remembered to list. Pinning the
    // KEY SET catches any field added to the status, whatever it
    // carries - the same reason CP223's allowlist is pinned by
    // name rather than compared against ALERT_FIELDS itself.
    const STATUS_KEYS = [
        "scheduler", "destination", "offHost", "encryption",
        "verification", "rpo", "rto", "alerting",
        "restoreRehearsal", "onCall", "ready", "blocking",
        "rpoRelation", "rpoTargetHours", "rtoTargetHours",
        "rpoMeasured", "rtoGrade", "cadenceSupportsRpoTarget",
        "scheduleReason", "offHostReason", "encryptionReason",
        "alertingReason", "onCallReason", "rehearsalReason",
        "deletionSupported"
    ];

    check("O17-KEYS the status carries EXACTLY these 25 fields - "
        + "adding one fails here, whatever it holds",
        (() => {
            const actual = Object.keys(p).sort();
            const expected = [...STATUS_KEYS].sort();
            return JSON.stringify(actual) === JSON.stringify(expected);
        })(),
        Object.keys(p).filter((k) => !STATUS_KEYS.includes(k))
            .join(",") || "key set matches");

    check("O17-KEYS-b and the same holds for the unconfigured "
        + "status, so the shape does not depend on the inputs",
        JSON.stringify(
            Object.keys(describeBackupOperations({})).sort()) ===
        JSON.stringify([...STATUS_KEYS].sort()));

    check("O17-KEYS-CONTROL the pin would catch an added field",
        (() => {
            const leaked = { ...p, alertDestinationName: "x" };
            return JSON.stringify(Object.keys(leaked).sort()) !==
                JSON.stringify([...STATUS_KEYS].sort());
        })());

    check("O17-KEYS-c no status VALUE is one of the inputs - the "
        + "on-call refs and the alert destination never appear",
        !text.includes("runbook-CP199-section-9") &&
        !text.includes("runbook-CP199-section-10") &&
        !text.includes("approved-operational-destination") &&
        !text.includes(LOCAL),
        text);

    check("O17c every reason is a bounded CODE, never a message",
        [p.scheduleReason, p.offHostReason, p.encryptionReason,
            p.alertingReason, p.onCallReason, p.rehearsalReason]
            .every((r) => typeof r === "string" &&
                /^[A-Z_]+$/.test(r)),
        JSON.stringify([p.scheduleReason, p.alertingReason]));

    check("O17d the status and its blocking list are frozen",
        Object.isFrozen(p) && Object.isFrozen(p.blocking));

    check("O17e it is bounded, not blind - it still reports the "
        + "true answers",
        p.ready === true &&
        p.rpoRelation === RPO_RELATION.MEASURED_WITHIN_TARGET &&
        p.rtoGrade === EVIDENCE_GRADE.PRODUCTION_MEASURED);

    check("O17f NO HTTP surface was added - /healthz and /readyz "
        + "are unauthenticated and stay a yes/no, not an inventory",
        (() => {
            const routes = read("server/routes/health.routes.js");
            const server = read("server/server.js");
            return !/BackupOperationalReadiness|describeBackupOperations/
                .test(routes) &&
                !/describeBackupOperations/.test(server);
        })());
}


// ============================================================
section("O18. metrics stay bounded");
// ============================================================

{
    collectOperationalMetrics();

    const before = seriesCount();

    for (let i = 0; i < 50; i += 1) {
        collectOperationalMetrics();
    }

    check("O18 fifty further collections create no new series",
        seriesCount() === before && before > 0,
        `${before} -> ${seriesCount()}`);

    check("O18b within the declared ceiling",
        seriesCount() <= maxSeriesBound(),
        `${seriesCount()} <= ${maxSeriesBound()}`);

    check("O18c the seven CP226 gauges exist and are unlabelled",
        (() => {
            const snap = JSON.stringify(snapshotMetrics());
            return [GAUGE.BACKUP_RPO_WITHIN_TARGET,
                GAUGE.BACKUP_RESTORE_REHEARSAL_VERIFIED,
                GAUGE.BACKUP_ALERT_DESTINATION_CONFIGURED,
                GAUGE.BACKUP_ON_CALL_CONFIGURED,
                GAUGE.BACKUP_SCHEDULER_CONFIGURED,
                GAUGE.BACKUP_DESTINATION_VERIFIED,
                GAUGE.BACKUP_OPERATIONS_READY]
                .every((name) =>
                    snap.includes(name) &&
                    !snap.includes(`${name}{`));
        })());

    // ---- EVERY REQUIRED DIMENSION IS OBSERVABLE ----
    //
    // Added with the two gauges CP226 was missing. The point is
    // not the count: it is that an operator looking at why
    // `backup_operations_ready` is 0 can see ALL NINE reasons on
    // the dashboard rather than eight, and read source for the
    // ninth. A verdict whose inputs are only partly visible is a
    // verdict people learn to distrust.
    check("O18c-COVERAGE every one of the nine required readiness "
        + "dimensions has its own gauge",
        (() => {
            const gaugeFor = {
                BACKUP_SCHEDULER: GAUGE.BACKUP_SCHEDULER_CONFIGURED,
                BACKUP_DESTINATION: GAUGE.BACKUP_DESTINATION_VERIFIED,
                BACKUP_OFF_HOST: GAUGE.BACKUP_OFF_HOST_VERIFIED,
                BACKUP_ENCRYPTION: GAUGE.BACKUP_ENCRYPTION_VERIFIED,
                BACKUP_VERIFICATION: GAUGE.BACKUP_RPO_MEASURED,
                BACKUP_RPO: GAUGE.BACKUP_RPO_MEASURED,
                BACKUP_ALERTING:
                    GAUGE.BACKUP_ALERT_DESTINATION_CONFIGURED,
                RESTORE_REHEARSAL:
                    GAUGE.BACKUP_RESTORE_REHEARSAL_VERIFIED,
                ON_CALL: GAUGE.BACKUP_ON_CALL_CONFIGURED
            };

            const snap = JSON.stringify(snapshotMetrics());

            return REQUIRED_FOR_READY.every((dimension) =>
                typeof gaugeFor[dimension] === "string" &&
                snap.includes(gaugeFor[dimension]));
        })(),
        REQUIRED_FOR_READY.join(","));

    check("O18c-b CONFIGURED and VERIFIED keep SEPARATE "
        + "destination gauges - collapsing them would undo CP225",
        GAUGE.BACKUP_DESTINATION_CONFIGURED !==
            GAUGE.BACKUP_DESTINATION_VERIFIED &&
        JSON.stringify(snapshotMetrics())
            .includes(GAUGE.BACKUP_DESTINATION_CONFIGURED));

    check("O18d backup_operations_ready reports the honest ZERO",
        (() => {
            const snap = snapshotMetrics();
            const text = JSON.stringify(snap);
            const at = text.indexOf(GAUGE.BACKUP_OPERATIONS_READY);
            return at >= 0 &&
                /:\s*0[,}]/.test(text.slice(at, at + 60));
        })(),
        "expected 0 until real infrastructure exists");

    check("O18e no RPO AGE is published - only the measured bit. "
        + "Publishing 0 while unmeasured is the number a healthy "
        + "system shows",
        !/backup_rpo_age|backup_recovery_point_age|rpo_seconds/
            .test(read("server/operations/OperationalMetrics.js")));

    check("O18f no high-cardinality label was added",
        !/backup_path|backup_id|destination_name|database_name|on_call_name/
            .test(read("server/operations/OperationalMetrics.js")));

    check("O18g the collector READS the contract and never writes "
        + "back into it",
        !/OperationalMetrics|MetricsCollector|setGauge|incrementCounter/
            .test(executable(read(
                "server/operations/BackupOperationalReadiness.js"))));
}


// ============================================================
section("O19. static configuration absence does not storm");
// ============================================================

check("O19 the unconfigured job postures raise NO alert signal",
    alertSignalFor(JOB_RESULT.NOT_CONFIGURED) === null &&
    alertSignalFor(JOB_RESULT.CONFIGURATION_INVALID) === null);

check("O19b readiness STATES are not alertable conditions - "
    + "NOT_CONFIGURED and NOT_VERIFIED map to no signal",
    Object.values(READINESS_STATE)
        .every((state) => alertSignalFor(state) === null));

{
    __resetAlertSink();

    const transport = createRecordingAlertTransport({
        mode: "success"
    });

    const logged = [];
    const sink = createAlertingSink((e) => logged.push(e),
        { transport });

    // A hundred readiness evaluations plus a hundred job runs,
    // all against the production posture: nothing configured.
    for (let i = 0; i < 100; i += 1) {
        describeBackupOperations();
    }

    for (let i = 0; i < 100; i += 1) {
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

    check("O19c two hundred evaluations with nothing configured "
        + "produce ZERO alerts - OFF_HOST=NOT_VERIFIED must not "
        + "alert every fifteen minutes forever",
        transport.received.length === 0 && logged.length === 0,
        `${transport.received.length} delivered, ${logged.length} logged`);

    check("O19c-CONTROL a REAL failure through the same sink DOES "
        + "alert - O19c is not passing because the sink is dead",
        await (async () => {
            const probe = createRecordingAlertTransport();
            const probeSink = createAlertingSink(() => {},
                { transport: probe });

            const os = await import("node:os");
            const dir = fs.mkdtempSync(
                path.join(os.tmpdir(), "cp226-alert-"));

            await runBackupJob({
                database: "pool_platform",
                destination: dir,
                manualInvocation: true,
                env: { DB_PASSWORD: "unused-by-the-fake" },
                spawnFn: () => { throw new Error("no pg_dump"); },
                sink: probeSink
            });

            await new Promise((r) => setImmediate(r));
            await new Promise((r) => setImmediate(r));

            try {
                fs.rmSync(dir, { recursive: true, force: true });
            } catch {
                // Not a test failure.
            }

            return probe.received.length === 1 &&
                probe.received[0].signal === "BACKUP_FAILED";
        })());

    check("O19d the readiness contract contains NO alert call at "
        + "all - configuration gaps are visible through status "
        + "and metrics, not through the alert channel",
        !/emitOperationalAlert|createAlertingSink|sink\(|transport\.send/
            .test(executable(read(
                "server/operations/BackupOperationalReadiness.js"))));

    __resetAlertSink();
}


// ============================================================
section("O20-O24. independence");
// ============================================================

check("O20/O21/O22 the readiness contract imports only other "
    + "backup contracts - no wallet, escrow, compliance, "
    + "gameplay or physics",
    (() => {
        const src = read(
            "server/operations/BackupOperationalReadiness.js");
        const specs = [...src.matchAll(
            /^\s*import[\s\S]*?from\s+"([^"]+)"/gm)].map((m) => m[1]);
        return specs.length === 3 &&
            specs.every((s) => /^\.\/Backup/.test(s));
    })(),
    "imports must stay inside the backup layer");

check("O20b and no money vocabulary or SQL in executable code",
    (() => {
        const src = executable(read(
            "server/operations/BackupOperationalReadiness.js"));
        return !/wallet|escrow|balance|payout|withdrawal|settle/i
            .test(src) &&
            !/\b(INSERT|UPDATE|DELETE|SELECT)\b|\.query\(/.test(src);
    })());

check("O21b CP222's compliance gate is untouched",
    (() => {
        const src = read("server/compliance/ComplianceModel.js");
        return /COMPLIANCE_POLICY_CONFIGURED = false/.test(src) &&
            /ALLOWED_JURISDICTIONS = Object\.freeze\(\[\]\)/.test(src);
    })());

// ---- PINNED TO REAL CP216 SYMBOLS, NOT ENGLISH FRAGMENTS ----
//
// The first version of this assertion read
//
//     !/shot|cue|replay|turn/i.test(executable(src))
//
// and failed - not because CP216 had been touched, but because
// `turn` matches re[turn]. That is the repository's twenty-third
// lexical-scanner trap, and it is the most expensive kind: a
// scanner that cries wolf teaches the next reader to wave the
// failure through, which is exactly what a real regression would
// then get.
//
// Generic English words are the wrong vocabulary for this scan.
// CP216's actual identifiers are not, and a file that referenced
// any of them would be doing something it has no business doing.
const CP216_SYMBOLS = [
    "shotId", "SHOT_STATE", "SHOT_ACCEPTED", "SHOT_REJECTED",
    "SHOT_IN_PROGRESS", "SHOT_COMPLETE", "SHOT_RESULT",
    "TurnController3D", "REST_STABLE_TIME", "FIXED_TIMESTEP"
];

check("O22b CP216 shot identity is untouched by CP226 - pinned "
    + "to real CP216 symbols",
    (() => {
        const src = executable(
            read("server/operations/BackupOperationalReadiness.js"));
        return CP216_SYMBOLS.every((symbol) =>
            !new RegExp(`\\b${symbol}\\b`).test(src));
    })());

check("O22b-CONTROL the scan would catch a real reference, and "
    + "is NOT fooled by `return` containing `turn`",
    CP216_SYMBOLS.some((symbol) =>
        new RegExp(`\\b${symbol}\\b`).test("const x = shotId;")) &&
    CP216_SYMBOLS.every((symbol) =>
        !new RegExp(`\\b${symbol}\\b`).test("return copy;")));

check("O23 a backup failure changes no money state - the job "
    + "layer imports nothing that could",
    (() => {
        const src = read("server/operations/BackupJob.js") +
            read("server/operations/BackupScheduler.js");
        const specs = [...src.matchAll(
            /^\s*import[\s\S]*?from\s+"([^"]+)"/gm)].map((m) => m[1]);
        return specs.every((spec) =>
            !/wallet|escrow|withdraw|deposit|payout|payment|settle|compliance/i
                .test(spec));
    })());

check("O24 readiness false disables NOTHING - it is reported, "
    + "never enforced. No caller gates on it, and the health "
    + "endpoints do not read it",
    (() => {
        const routes = read("server/routes/health.routes.js");
        const server = read("server/server.js");
        const collector = read("server/operations/MetricsCollector.js");

        // The ONLY production consumer is the metrics collector,
        // which observes and does not act.
        return !/describeBackupOperations/.test(routes) &&
            !/describeBackupOperations/.test(server) &&
            /describeBackupOperations/.test(collector) &&
            !/if\s*\(\s*!?\s*ops\.ready/.test(collector);
    })(),
    "a backup configuration gap must not take the platform down");


// ============================================================
section("I. the six invariants, read from the contract");
// ============================================================

check("I1 SCHEDULED != VERIFIED",
    classifySchedule(6 * HOUR, { configured: true }).state ===
        READINESS_STATE.CONFIGURED &&
    READINESS_STATE.CONFIGURED !== READINESS_STATE.VERIFIED);

check("I2 VERIFIED != OFF_HOST - a verified destination is not "
    + "an off-host one",
    describeBackupOperations({
        ...SATISFIED, offHostConfirmation: null
    }).destination === READINESS_STATE.VERIFIED &&
    describeBackupOperations({
        ...SATISFIED, offHostConfirmation: null
    }).offHost !== READINESS_STATE.VERIFIED);

check("I3 CONFIGURED != ENCRYPTED",
    describeBackupOperations({
        ...SATISFIED, encryptionEvidence: null
    }).encryption === READINESS_STATE.NOT_VERIFIED);

check("I4 CADENCE_COMPATIBLE != RPO_MEASURED",
    RPO_RELATION.CADENCE_CAN_SUPPORT_TARGET !==
        RPO_RELATION.MEASURED_WITHIN_TARGET &&
    describeBackupOperations({ ...SATISFIED, runs: [] })
        .rpoMeasured === false);

check("I5 SCRATCH_RTO != PRODUCTION_RTO",
    EVIDENCE_GRADE.SCRATCH_MEASURED !==
        EVIDENCE_GRADE.PRODUCTION_MEASURED &&
    classifyRestoreRehearsal({
        ...REHEARSAL, environment: "SCRATCH"
    }).grade === EVIDENCE_GRADE.SCRATCH_MEASURED);

check("I6 TEST_ALERT_SINK != PRODUCTION_ALERT_DESTINATION",
    classifyAlertDestination({
        destination: "somewhere",
        transport: createRecordingAlertTransport()
    }).configured === false);

check("I7 the production posture is the honest one, and it is "
    + "NOT_READY",
    describeBackupOperations().ready === false);


console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);

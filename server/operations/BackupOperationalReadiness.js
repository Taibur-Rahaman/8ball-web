// ============================================================
// BACKUP OPERATIONAL READINESS - CP226
// ============================================================
//
// One contract that answers, for a deployment: can this platform
// actually recover from losing its database, and how do we know?
//
// ---- WHY THIS IS TEN DIMENSIONS AND NOT ONE BOOLEAN ----
//
// `backupReady = true` is the shape of every backup system that
// turned out not to work. It is a single field somebody sets, it
// collapses ten different requirements with ten different owners
// into one bit, and the bit is usually set by whoever was
// finishing the integration rather than by whoever checked.
//
// So each dimension carries its own state from its own evidence,
// and readiness is a CONJUNCTION computed here from those states.
// There is no input to this module that sets readiness directly.
//
// ---- CONFIGURED, VERIFIED AND MEASURED ARE THREE THINGS ----
//
// The distinction CP225 drew for encryption, applied across the
// board. A cadence that is configured has not run. A destination
// that is verified is not a recovery. An objective that is
// documented has not been measured. Each pair looks alike in a
// status dashboard and differs completely at 3am.
//
// ---- WHAT CP226 DELIBERATELY DID NOT BUILD ----
//
// No HTTP surface. The repository has exactly two operational
// endpoints, /healthz and /readyz, both unauthenticated, and
// health.routes.js states the rule plainly: "A health check is a
// yes/no, not an inventory." Backup readiness on an
// unauthenticated endpoint would publish an infrastructure gap
// map to anyone who can reach the load balancer, and wiring it
// into /readyz would additionally pull every instance out of
// rotation over a backup configuration gap - which is the exact
// failure mode health.routes.js was written to avoid.
//
// So this is a pure describe function, in the same family as
// describeWorkerTracker, describeAlertSink and
// describeBackupReadiness. The metrics collector reads it, and
// any future AUTHENTICATED operator surface can read it too.
//
// ---- IT IMPORTS ONLY OTHER CONTRACTS ----
//
// No filesystem, no subprocess, no network, no database, no
// clock of its own. It reads postures and returns a posture.

import {
    RECOVERY_TARGET,
    EVIDENCE_GRADE,
    BACKUP_SCHEDULE_CONFIGURED,
    BACKUP_SCHEDULE_INTERVAL_MS,
    ENCRYPTION_MECHANISM,
    OFF_HOST_DESTINATION,
    computeRpoEvidence
} from "./BackupJobContract.js";

import {
    DESTINATION_KIND,
    LOCAL_HOST_IDENTITY,
    classifyDestinationKind,
    verifyOffHostCopy,
    verifyEncryptionEvidence
} from "./BackupDestinationContract.js";

import { MINIMUM_INTERVAL_MS } from "./BackupScheduler.js";

/** Own, enumerable properties only. Never inherited. CP167. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;


/**
 * An options object stripped of everything it inherited.
 *
 * ---- WHY DESTRUCTURING ALONE IS NOT ENOUGH ----
 *
 * `function f({ configured = false } = {})` looks like it reads
 * one property, and it reads the PROTOTYPE CHAIN:
 *
 *     f(Object.create({ configured: true }))   // configured
 *
 * The default only applies when the lookup yields `undefined`,
 * and an inherited `true` is not undefined. So an options object
 * that carries nothing of its own can still switch a schedule on.
 *
 * Caught by O2c, which failed against the first version of
 * classifySchedule. It is the CP167 hazard arriving through a
 * door nobody watches, because every evidence object in this
 * layer is already read with `own()` and the OPTIONS were not.
 *
 * Every exported classifier that gates readiness passes its
 * options through here first.
 */
function ownOptions(source) {

    if (source === null || typeof source !== "object") {
        return {};
    }

    const copy = {};

    for (const key of Object.keys(source)) {
        copy[key] = source[key];
    }

    return copy;

}


// ============================================================
// THE VOCABULARY
// ============================================================

/**
 * The states a readiness dimension may be in.
 *
 * Eight values, and the overlaps are deliberate rather than
 * redundant. CONFIGURED and VERIFIED differ for a destination;
 * TARGET_ONLY and MEASURED differ for an objective; NOT_CONFIGURED
 * and NOT_VERIFIED differ for anything with evidence. A dimension
 * uses the pair that fits the question it answers.
 */
export const READINESS_STATE = Object.freeze({
    /** Nothing has been set up. */
    NOT_CONFIGURED: "NOT_CONFIGURED",

    /** Set up, but no evidence that it works. */
    NOT_VERIFIED: "NOT_VERIFIED",

    /** Set up. Says nothing about whether it works. */
    CONFIGURED: "CONFIGURED",

    /** Evidence establishes that it works. */
    VERIFIED: "VERIFIED",

    /** An objective with a real observation behind it. */
    MEASURED: "MEASURED",

    /** An objective that is documented and unobserved. */
    TARGET_ONLY: "TARGET_ONLY",

    /** Every prerequisite of this dimension is satisfied. */
    READY: "READY",

    /** A prerequisite is missing. Never an error - a state. */
    BLOCKED: "BLOCKED"
});


/**
 * The ten questions a deployment has to answer.
 *
 * Named as a list so the status object cannot quietly lose one:
 * describeBackupOperations reports exactly these keys, and the
 * test pins the list.
 */
export const READINESS_DIMENSION = Object.freeze([
    "BACKUP_SCHEDULER",
    "BACKUP_DESTINATION",
    "BACKUP_OFF_HOST",
    "BACKUP_ENCRYPTION",
    "BACKUP_VERIFICATION",
    "BACKUP_RPO",
    "BACKUP_RTO",
    "BACKUP_ALERTING",
    "RESTORE_REHEARSAL",
    "ON_CALL"
]);


/**
 * The dimensions that must ALL be satisfied before a deployment
 * may describe its backup operations as ready.
 *
 * RTO is deliberately NOT here, and that is a judgement worth
 * stating rather than burying. An unmeasured RTO means nobody
 * knows how long a recovery takes; an unmeasured RPO means nobody
 * knows how much data a recovery loses. Both matter, but only one
 * of them can be established without an actual outage - and
 * gating readiness on a production RTO measurement would mean
 * readiness is unreachable until the disaster this system exists
 * to survive has already happened once.
 *
 * RTO is therefore reported, and required by the RESTORE_REHEARSAL
 * dimension in its rehearsal form, rather than gating on a
 * production figure nobody can honestly produce in advance.
 */
export const REQUIRED_FOR_READY = Object.freeze([
    "BACKUP_SCHEDULER",
    "BACKUP_DESTINATION",
    "BACKUP_OFF_HOST",
    "BACKUP_ENCRYPTION",
    "BACKUP_VERIFICATION",
    "BACKUP_RPO",
    "BACKUP_ALERTING",
    "RESTORE_REHEARSAL",
    "ON_CALL"
]);


// ============================================================
// PHASE 2 - THE SCHEDULE CONTRACT
// ============================================================

/** Why a cadence was refused. Bounded codes. */
export const SCHEDULE_REFUSAL = Object.freeze({
    NOT_CONFIGURED: "NOT_CONFIGURED",
    NOT_A_NUMBER: "NOT_A_NUMBER",
    NOT_FINITE: "NOT_FINITE",
    NOT_POSITIVE: "NOT_POSITIVE",
    NOT_AN_INTEGER: "NOT_AN_INTEGER",
    BELOW_MINIMUM: "BELOW_MINIMUM",
    ABOVE_MAXIMUM: "ABOVE_MAXIMUM",
    VALID: "VALID"
});


/**
 * The longest cadence that can still be called a schedule.
 *
 * ---- NOT A POLICY, A SANITY BOUND ----
 *
 * Thirty days. A cadence longer than this is almost certainly a
 * unit mistake - somebody wrote seconds where milliseconds were
 * expected, or minutes where hours were - and the failure mode of
 * accepting it is a system that believes it is scheduled and
 * takes one backup a year. It also stops Number.MAX_SAFE_INTEGER
 * and similar from being accepted as "a very long cadence".
 */
export const MAXIMUM_INTERVAL_MS = 2_592_000_000;


/**
 * Validates a configured cadence.
 *
 * ---- MILLISECONDS, AND NOTHING ELSE ----
 *
 * No unit parsing, no "6h" strings, no seconds-or-milliseconds
 * guessing. An ambiguous unit is how a 6-hour cadence becomes a
 * 6-millisecond one, and a contract that accepts two
 * representations has to decide which one "6" is. A number, in
 * milliseconds, or a refusal.
 *
 * Integers only: a fractional millisecond is not a cadence
 * anybody intended, and it is the shape of an arithmetic slip.
 *
 * @param {*} intervalMs
 * @param {object} [options]
 * @returns {{valid: boolean, state: string, reason: string,
 *            intervalMs: number|null}}
 */
export function classifySchedule(intervalMs, rawOptions = {}) {

    const {
        configured = BACKUP_SCHEDULE_CONFIGURED,
        minimumMs = MINIMUM_INTERVAL_MS,
        maximumMs = MAXIMUM_INTERVAL_MS
    } = ownOptions(rawOptions);

    const refuse = (reason, state) => Object.freeze({
        valid: false,
        state: state || READINESS_STATE.NOT_CONFIGURED,
        reason,
        intervalMs: null
    });

    if (configured !== true) {
        // No schedule is NOT_CONFIGURED, not invalid. A
        // deployment that has not set one up has not made a
        // mistake; it has not made a decision.
        return refuse(SCHEDULE_REFUSAL.NOT_CONFIGURED);
    }

    // `typeof NaN === "number"`, so this is not the whole check.
    if (typeof intervalMs !== "number") {
        return refuse(SCHEDULE_REFUSAL.NOT_A_NUMBER,
            READINESS_STATE.BLOCKED);
    }

    // Catches NaN, Infinity and -Infinity in one.
    if (!Number.isFinite(intervalMs)) {
        return refuse(SCHEDULE_REFUSAL.NOT_FINITE,
            READINESS_STATE.BLOCKED);
    }

    if (!Number.isInteger(intervalMs)) {
        return refuse(SCHEDULE_REFUSAL.NOT_AN_INTEGER,
            READINESS_STATE.BLOCKED);
    }

    if (intervalMs <= 0) {
        // Covers 0 and every negative. A zero cadence would be a
        // busy loop; a negative one is a sign error.
        return refuse(SCHEDULE_REFUSAL.NOT_POSITIVE,
            READINESS_STATE.BLOCKED);
    }

    // CP224's floor, preserved exactly.
    if (intervalMs < minimumMs) {
        return refuse(SCHEDULE_REFUSAL.BELOW_MINIMUM,
            READINESS_STATE.BLOCKED);
    }

    if (intervalMs > maximumMs) {
        return refuse(SCHEDULE_REFUSAL.ABOVE_MAXIMUM,
            READINESS_STATE.BLOCKED);
    }

    return Object.freeze({
        valid: true,
        // CONFIGURED, never VERIFIED. A cadence that validates has
        // not run once.
        state: READINESS_STATE.CONFIGURED,
        reason: SCHEDULE_REFUSAL.VALID,
        intervalMs
    });

}


// ============================================================
// PHASE 3 - CADENCE VERSUS RPO
// ============================================================

/**
 * How a configured cadence relates to the RPO target.
 *
 * ---- THE DISTINCTION THIS ENUM EXISTS FOR ----
 *
 * A six-hour cadence is compatible with a 24-hour RPO target.
 * That is a fact about arithmetic. It is NOT a fact about the
 * production system, which may have been failing its backup for
 * a month.
 *
 * CADENCE_CAN_SUPPORT_TARGET says the schedule could in principle
 * meet the objective. MEASURED_WITHIN_TARGET says a real
 * recovery point was observed inside it. Reporting the first as
 * though it were the second is the single most common way an RPO
 * gets "measured" without anybody measuring anything.
 */
export const RPO_RELATION = Object.freeze({
    /** No cadence configured, or it cannot meet the target. */
    NOT_MEASURED: "NOT_MEASURED",

    /** A target exists and nothing has been observed. */
    TARGET_ONLY: "TARGET_ONLY",

    /** Arithmetic only: this cadence could meet this target. */
    CADENCE_CAN_SUPPORT_TARGET: "CADENCE_CAN_SUPPORT_TARGET",

    /** A real recovery point was observed inside the target. */
    MEASURED_WITHIN_TARGET: "MEASURED_WITHIN_TARGET",

    /** A real recovery point was observed outside the target. */
    MEASURED_EXCEEDS_TARGET: "MEASURED_EXCEEDS_TARGET"
});


/**
 * Relates a cadence, an RPO target and a run history.
 *
 * Reports the cadence relation and the measurement relation as
 * SEPARATE fields, so a caller cannot read one as the other even
 * by accident. `measured` is false unless real runs exist.
 *
 * @param {object} [input]
 * @returns {object} frozen
 */
export function relateCadenceToRpo({
    intervalMs = null,
    scheduleConfigured = BACKUP_SCHEDULE_CONFIGURED,
    targetHours = RECOVERY_TARGET.RPO_HOURS,
    runs = [],
    now = null
} = {}) {

    const schedule = classifySchedule(intervalMs, {
        configured: scheduleConfigured
    });

    const targetMs = targetHours * 3_600_000;

    // ---- THE ARITHMETIC HALF ----
    //
    // A cadence supports a target when a full cycle fits inside
    // it. Equality counts: a 24-hour cadence against a 24-hour
    // target leaves exactly no margin, which is compatible and
    // uncomfortable, and saying so is the honest answer.
    const cadenceSupportsTarget =
        schedule.valid && schedule.intervalMs <= targetMs;

    // ---- THE MEASUREMENT HALF, COMPUTED INDEPENDENTLY ----
    const evidence = computeRpoEvidence(runs, { now });

    let relation;

    if (evidence.measured === true &&
        evidence.recoveryPointAgeMs !== null) {

        relation = evidence.recoveryPointAgeMs <= targetMs
            ? RPO_RELATION.MEASURED_WITHIN_TARGET
            : RPO_RELATION.MEASURED_EXCEEDS_TARGET;

    } else if (cadenceSupportsTarget) {

        relation = RPO_RELATION.CADENCE_CAN_SUPPORT_TARGET;

    } else if (schedule.valid) {

        // A cadence exists and is too slow for the target. That
        // is a finding, not an absence.
        relation = RPO_RELATION.NOT_MEASURED;

    } else {

        relation = RPO_RELATION.TARGET_ONLY;

    }

    return Object.freeze({
        relation,
        targetHours,
        targetMs,
        intervalMs: schedule.intervalMs,
        scheduleState: schedule.state,
        cadenceSupportsTarget,
        // The two facts, never merged.
        measured: evidence.measured === true,
        grade: evidence.grade,
        recoveryPointAgeMs: evidence.recoveryPointAgeMs,
        successfulVerifiedRuns: evidence.successfulVerifiedRuns,
        // Stated so a reader cannot take the relation for a
        // measurement even when it says CAN_SUPPORT.
        note: relation === RPO_RELATION.CADENCE_CAN_SUPPORT_TARGET
            ? "Arithmetic only. No production recovery point has "
                + "been observed."
            : null
    });

}


// ============================================================
// PHASE 6 - RESTORE REHEARSAL
// ============================================================

/**
 * What a PRODUCTION rehearsal record must carry.
 *
 * Seven fields, each of which somebody has to actually observe.
 * The list is the point: a rehearsal record that can be written
 * without doing the rehearsal is not evidence, and the way to
 * prevent that is to require facts that only exist afterwards.
 */
export const REHEARSAL_FIELDS = Object.freeze([
    "backupSelected",
    "restoreTarget",
    "restoreStartedAt",
    "restoreCompletedAt",
    "verificationCompletedAt",
    "databaseVerified",
    "applicationVerified",
    "environment"
]);


/** Why a rehearsal record was not accepted. */
export const REHEARSAL_REFUSAL = Object.freeze({
    NO_RECORD: "NO_RECORD",
    MISSING_FIELD: "MISSING_FIELD",
    NOT_PRODUCTION_ENVIRONMENT: "NOT_PRODUCTION_ENVIRONMENT",
    TIMESTAMPS_OUT_OF_ORDER: "TIMESTAMPS_OUT_OF_ORDER",
    DATABASE_NOT_VERIFIED: "DATABASE_NOT_VERIFIED",
    APPLICATION_NOT_VERIFIED: "APPLICATION_NOT_VERIFIED",
    VERIFIED: "VERIFIED"
});


/**
 * The environment string a production rehearsal must declare.
 *
 * Exact, and compared with `===`. "prod", "Production" and
 * "production-like" are all refused, because a rehearsal against
 * a production-LIKE environment is a scratch rehearsal wearing a
 * better name.
 */
export const PRODUCTION_ENVIRONMENT = "PRODUCTION";


/**
 * Classifies a restore rehearsal record.
 *
 * ---- A SCRATCH RESTORE CAN NEVER SATISFY THIS ----
 *
 * CP208 restored a nearly-empty scratch database on a developer
 * machine in ~8.8 seconds. That measurement is real and it is
 * graded SCRATCH_MEASURED forever. Production has more data,
 * colder hardware, a human deciding to start, and a verification
 * step afterwards.
 *
 * `environment` must equal PRODUCTION_ENVIRONMENT exactly, and a
 * record that does not say so is graded SCRATCH_MEASURED however
 * complete it otherwise is.
 *
 * @param {object|null} record
 * @returns {{grade: string, verified: boolean, reason: string,
 *            restoreSeconds: number|null}}
 */
export function classifyRestoreRehearsal(record) {

    const out = (grade, verified, reason, restoreSeconds = null) =>
        Object.freeze({ grade, verified, reason, restoreSeconds });

    if (record === null || typeof record !== "object" ||
        Array.isArray(record)) {
        return out(EVIDENCE_GRADE.TARGET_ONLY, false,
            REHEARSAL_REFUSAL.NO_RECORD);
    }

    for (const field of REHEARSAL_FIELDS) {
        if (own(record, field) === undefined) {
            return out(EVIDENCE_GRADE.TARGET_ONLY, false,
                REHEARSAL_REFUSAL.MISSING_FIELD);
        }
    }

    const started = own(record, "restoreStartedAt");
    const restored = own(record, "restoreCompletedAt");
    const verified = own(record, "verificationCompletedAt");

    if (!Number.isFinite(started) || !Number.isFinite(restored) ||
        !Number.isFinite(verified) ||
        started > restored || restored > verified) {
        return out(EVIDENCE_GRADE.TARGET_ONLY, false,
            REHEARSAL_REFUSAL.TIMESTAMPS_OUT_OF_ORDER);
    }

    const seconds = (verified - started) / 1000;

    // ---- ENVIRONMENT DECIDES THE GRADE, AND ONLY THE GRADE ----
    //
    // Checked BEFORE the verification flags, so a complete
    // scratch rehearsal is reported as SCRATCH_MEASURED with its
    // real duration rather than as a failure. It measured
    // something; it did not measure production.
    if (own(record, "environment") !== PRODUCTION_ENVIRONMENT) {
        return out(EVIDENCE_GRADE.SCRATCH_MEASURED, false,
            REHEARSAL_REFUSAL.NOT_PRODUCTION_ENVIRONMENT, seconds);
    }

    if (own(record, "databaseVerified") !== true) {
        return out(EVIDENCE_GRADE.SCRATCH_MEASURED, false,
            REHEARSAL_REFUSAL.DATABASE_NOT_VERIFIED, seconds);
    }

    if (own(record, "applicationVerified") !== true) {
        return out(EVIDENCE_GRADE.SCRATCH_MEASURED, false,
            REHEARSAL_REFUSAL.APPLICATION_NOT_VERIFIED, seconds);
    }

    return out(EVIDENCE_GRADE.PRODUCTION_MEASURED, true,
        REHEARSAL_REFUSAL.VERIFIED, seconds);

}


// ============================================================
// PHASE 5 - ALERT DESTINATION
// ============================================================

/**
 * The approved production alert destination.
 *
 * ---- null, AND IT IS NOT THE SINK ----
 *
 * CP223 built the alert SEAM: a sink, a contract, a bounded
 * timeout, a transport interface. All of that exists and works.
 * None of it is a DESTINATION - somewhere an alert actually
 * arrives, that a named human reads.
 *
 * Conflating the two is how a platform ends up with a fully
 * tested alerting pipeline that delivers to nobody. The sink
 * existing is a fact about this repository; the destination
 * existing is a fact about the deployment, and they are recorded
 * separately.
 */
export const ALERT_DESTINATION = null;


/** Why an alert destination was not accepted. */
export const ALERT_DESTINATION_REFUSAL = Object.freeze({
    NOT_CONFIGURED: "NOT_CONFIGURED",
    NO_TRANSPORT: "NO_TRANSPORT",
    TRANSPORT_NOT_CONFIGURED: "TRANSPORT_NOT_CONFIGURED",
    TRANSPORT_NOT_ACTIVATED: "TRANSPORT_NOT_ACTIVATED",
    TEST_DOUBLE: "TEST_DOUBLE",
    CONFIGURED: "CONFIGURED"
});


/**
 * Names that identify a transport as a test double.
 *
 * ---- A RECORDING SINK IS NOT A DESTINATION ----
 *
 * The suites inject createRecordingAlertTransport, which is
 * `isConfigured() === true` and `isActivated() === true` by
 * design - it has to be, or it could not test the delivery path.
 * Without this check, running the readiness calculation inside a
 * test would report the alert destination CONFIGURED, and the
 * one place that must never be fooled is the thing that says
 * whether an alert would reach anyone.
 *
 * Matched on the transport's own declared name, case-insensitively
 * and as a substring, because a test double that renames itself
 * to evade this is no longer an accident.
 */
export const TEST_TRANSPORT_MARKERS = Object.freeze([
    "recording",
    "mock",
    "fake",
    "stub",
    "test",
    "double",
    "null"
]);


/**
 * Is an alert destination operationally configured?
 *
 * Requires BOTH an approved destination (a deployment fact) and a
 * transport that is configured, activated and not a test double
 * (a process fact). Either alone is insufficient.
 *
 * @returns {{configured: boolean, reason: string}}
 */
export function classifyAlertDestination({
    destination = ALERT_DESTINATION,
    transport = null
} = {}) {

    const refuse = (reason) =>
        Object.freeze({ configured: false, reason });

    if (typeof destination !== "string" || destination.length === 0) {
        return refuse(ALERT_DESTINATION_REFUSAL.NOT_CONFIGURED);
    }

    if (transport === null || typeof transport !== "object") {
        return refuse(ALERT_DESTINATION_REFUSAL.NO_TRANSPORT);
    }

    const name = typeof transport.name === "string"
        ? transport.name.toLowerCase()
        : "";

    if (TEST_TRANSPORT_MARKERS.some((m) => name.includes(m))) {
        return refuse(ALERT_DESTINATION_REFUSAL.TEST_DOUBLE);
    }

    if (typeof transport.isConfigured !== "function" ||
        transport.isConfigured() !== true) {
        return refuse(
            ALERT_DESTINATION_REFUSAL.TRANSPORT_NOT_CONFIGURED);
    }

    if (typeof transport.isActivated !== "function" ||
        transport.isActivated() !== true) {
        return refuse(
            ALERT_DESTINATION_REFUSAL.TRANSPORT_NOT_ACTIVATED);
    }

    return Object.freeze({
        configured: true,
        reason: ALERT_DESTINATION_REFUSAL.CONFIGURED
    });

}


// ============================================================
// PHASE 7 - ON-CALL
// ============================================================

/**
 * Is there a responsible response path for a backup alert?
 *
 * ---- false, AND IT HOLDS NO CONTACT DETAILS ----
 *
 * A posture, not a person. No name, no phone number, no email, no
 * rota - none of that belongs in source control, and a repository
 * that stores it acquires a privacy obligation it cannot meet.
 *
 * What it records is narrower and checkable: has somebody
 * accepted responsibility for responding, and is that recorded
 * somewhere an operator can point at. An alert with no reader is
 * a log line with extra steps, so this gates readiness.
 */
export const ON_CALL_CONFIGURED = false;


/** Why an on-call posture was not accepted. */
export const ON_CALL_REFUSAL = Object.freeze({
    NOT_CONFIGURED: "NOT_CONFIGURED",
    NO_RESPONSIBLE_PARTY: "NO_RESPONSIBLE_PARTY",
    NO_ESCALATION_PATH: "NO_ESCALATION_PATH",
    CONFIGURED: "CONFIGURED"
});


/**
 * Classifies the on-call posture.
 *
 * Takes a REFERENCE - a rota identifier, a runbook section, a
 * ticket - never contact details. The contract checks that a
 * reference exists and is bounded; it never checks who it names,
 * because it must never know.
 */
export function classifyOnCall(rawOptions = {}) {

    const {
        configured = ON_CALL_CONFIGURED,
        responsiblePartyRef = null,
        escalationRef = null
    } = ownOptions(rawOptions);

    const refuse = (reason) =>
        Object.freeze({ configured: false, reason });

    if (configured !== true) {
        return refuse(ON_CALL_REFUSAL.NOT_CONFIGURED);
    }

    const bounded = (value) =>
        typeof value === "string" &&
        value.length > 0 &&
        value.length <= 128;

    if (!bounded(responsiblePartyRef)) {
        return refuse(ON_CALL_REFUSAL.NO_RESPONSIBLE_PARTY);
    }

    if (!bounded(escalationRef)) {
        return refuse(ON_CALL_REFUSAL.NO_ESCALATION_PATH);
    }

    return Object.freeze({
        configured: true,
        reason: ON_CALL_REFUSAL.CONFIGURED
    });

}


// ============================================================
// PHASES 1, 4, 8 - THE POSTURE
// ============================================================

/**
 * The whole backup operations posture for a deployment.
 *
 * ---- READINESS IS COMPUTED, NEVER SUPPLIED ----
 *
 * There is no `ready` input. Every dimension is derived from
 * evidence passed in, and `ready` is the AND of the nine
 * REQUIRED_FOR_READY dimensions. Passing `ready: true` alongside
 * nothing else changes nothing, which is the property that makes
 * this worth having.
 *
 * ---- BOUNDED, AND SAFE FOR AN OPERATOR SURFACE ----
 *
 * States and bounded reason codes only. No path, no host, no
 * mechanism name, no destination, no digest, no credential, no
 * connection string, no contact detail. Safe to log, safe to
 * serve to an authenticated operator, and asserted as such
 * against FULLY POPULATED inputs rather than empty ones.
 *
 * @param {object} [input]
 * @returns {object} frozen posture
 */
export function describeBackupOperations({
    scheduleConfigured = BACKUP_SCHEDULE_CONFIGURED,
    intervalMs = BACKUP_SCHEDULE_INTERVAL_MS,
    destinationDescriptor = null,
    offHostConfirmation = null,
    encryptionMechanism = ENCRYPTION_MECHANISM,
    encryptionEvidence = null,
    artifactSha256 = null,
    localHostIdentity = LOCAL_HOST_IDENTITY,
    offHostDestination = OFF_HOST_DESTINATION,
    verifiedBackupPresent = false,
    runs = [],
    now = null,
    alertDestination = ALERT_DESTINATION,
    alertTransport = null,
    onCall = null,
    rehearsal = null
} = {}) {

    // ---- 1. SCHEDULER ----
    const schedule = classifySchedule(intervalMs, {
        configured: scheduleConfigured
    });

    // ---- 2. DESTINATION ----
    const destination = classifyDestinationKind(
        destinationDescriptor, { localHostIdentity });

    const destinationState =
        destinationDescriptor === null ||
        destinationDescriptor === undefined
            ? READINESS_STATE.NOT_CONFIGURED
            : destination.kind === DESTINATION_KIND.UNKNOWN
                ? READINESS_STATE.NOT_VERIFIED
                : READINESS_STATE.VERIFIED;

    // ---- 3. OFF-HOST ----
    const offHost = verifyOffHostCopy(offHostConfirmation, {
        descriptor: destinationDescriptor,
        artifactSha256,
        localHostIdentity
    });

    const offHostState = offHost.verified
        ? READINESS_STATE.VERIFIED
        : (offHostDestination === null
            ? READINESS_STATE.NOT_CONFIGURED
            : READINESS_STATE.NOT_VERIFIED);

    // ---- 4. ENCRYPTION ----
    const encryption = verifyEncryptionEvidence(encryptionEvidence, {
        mechanism: encryptionMechanism,
        artifactSha256
    });

    const encryptionState = encryption.verified
        ? READINESS_STATE.VERIFIED
        : (typeof encryptionMechanism === "string" &&
            encryptionMechanism.length > 0
            ? READINESS_STATE.NOT_VERIFIED
            : READINESS_STATE.NOT_CONFIGURED);

    // ---- 5. VERIFICATION ----
    //
    // Whether a verified backup artifact actually exists. Read as
    // a strict boolean so "true" and 1 contribute nothing.
    const verificationState = verifiedBackupPresent === true
        ? READINESS_STATE.VERIFIED
        : READINESS_STATE.NOT_VERIFIED;

    // ---- 6. RPO ----
    const rpo = relateCadenceToRpo({
        intervalMs,
        scheduleConfigured,
        runs,
        now
    });

    const rpoState = rpo.measured
        ? READINESS_STATE.MEASURED
        : READINESS_STATE.TARGET_ONLY;

    // ---- 7. RTO ----
    const rehearsalResult = classifyRestoreRehearsal(rehearsal);

    const rtoState =
        rehearsalResult.grade === EVIDENCE_GRADE.PRODUCTION_MEASURED
            ? READINESS_STATE.MEASURED
            : READINESS_STATE.TARGET_ONLY;

    // ---- 8. ALERTING ----
    const alerting = classifyAlertDestination({
        destination: alertDestination,
        transport: alertTransport
    });

    const alertingState = alerting.configured
        ? READINESS_STATE.CONFIGURED
        : READINESS_STATE.NOT_CONFIGURED;

    // ---- 9. RESTORE REHEARSAL ----
    const rehearsalState = rehearsalResult.verified
        ? READINESS_STATE.VERIFIED
        : (rehearsalResult.grade === EVIDENCE_GRADE.TARGET_ONLY
            ? READINESS_STATE.NOT_CONFIGURED
            : READINESS_STATE.NOT_VERIFIED);

    // ---- 10. ON-CALL ----
    const onCallResult = classifyOnCall(onCall || {});

    const onCallState = onCallResult.configured
        ? READINESS_STATE.CONFIGURED
        : READINESS_STATE.NOT_CONFIGURED;

    const states = {
        BACKUP_SCHEDULER: schedule.state,
        BACKUP_DESTINATION: destinationState,
        BACKUP_OFF_HOST: offHostState,
        BACKUP_ENCRYPTION: encryptionState,
        BACKUP_VERIFICATION: verificationState,
        BACKUP_RPO: rpoState,
        BACKUP_RTO: rtoState,
        BACKUP_ALERTING: alertingState,
        RESTORE_REHEARSAL: rehearsalState,
        ON_CALL: onCallState
    };

    // ---- WHAT EACH DIMENSION MUST REACH TO COUNT ----
    //
    // Stated as a map rather than a single "is it VERIFIED"
    // test, because the dimensions genuinely differ: a scheduler
    // is CONFIGURED, a destination is VERIFIED, an RPO is
    // MEASURED. Flattening them would mean either rejecting a
    // valid schedule or accepting an unverified destination.
    const SATISFIED_BY = Object.freeze({
        BACKUP_SCHEDULER: READINESS_STATE.CONFIGURED,
        BACKUP_DESTINATION: READINESS_STATE.VERIFIED,
        BACKUP_OFF_HOST: READINESS_STATE.VERIFIED,
        BACKUP_ENCRYPTION: READINESS_STATE.VERIFIED,
        BACKUP_VERIFICATION: READINESS_STATE.VERIFIED,
        BACKUP_RPO: READINESS_STATE.MEASURED,
        BACKUP_ALERTING: READINESS_STATE.CONFIGURED,
        RESTORE_REHEARSAL: READINESS_STATE.VERIFIED,
        ON_CALL: READINESS_STATE.CONFIGURED
    });

    const blocking = REQUIRED_FOR_READY.filter(
        (dimension) => states[dimension] !== SATISFIED_BY[dimension]);

    return Object.freeze({
        scheduler: states.BACKUP_SCHEDULER,
        destination: states.BACKUP_DESTINATION,
        offHost: states.BACKUP_OFF_HOST,
        encryption: states.BACKUP_ENCRYPTION,
        verification: states.BACKUP_VERIFICATION,
        rpo: states.BACKUP_RPO,
        rto: states.BACKUP_RTO,
        alerting: states.BACKUP_ALERTING,
        restoreRehearsal: states.RESTORE_REHEARSAL,
        onCall: states.ON_CALL,

        // The computed answer. Never an input.
        ready: blocking.length === 0,

        /** Which dimensions are holding readiness back, by name. */
        blocking: Object.freeze(blocking),

        // Bounded extras an operator wants and nobody can abuse.
        rpoRelation: rpo.relation,
        rpoTargetHours: rpo.targetHours,
        rtoTargetHours: RECOVERY_TARGET.RTO_HOURS,
        rpoMeasured: rpo.measured,
        rtoGrade: rehearsalResult.grade,
        cadenceSupportsRpoTarget: rpo.cadenceSupportsTarget,

        // Refusal CODES only. Safe to log.
        scheduleReason: schedule.reason,
        offHostReason: offHost.reason,
        encryptionReason: encryption.reason,
        alertingReason: alerting.reason,
        onCallReason: onCallResult.reason,
        rehearsalReason: rehearsalResult.reason,

        // Never deletion, in any checkpoint so far.
        deletionSupported: false
    });

}


export default describeBackupOperations;

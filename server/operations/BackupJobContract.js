// ============================================================
// BACKUP JOB CONTRACT - CP224
// ============================================================
//
// The provider-neutral vocabulary a backup job is judged by, and
// the posture rules for encryption, off-host storage, RPO and RTO.
//
// ---- THIS MODULE IMPORTS NOTHING ----
//
// No filesystem, no subprocess, no database, no network, no
// clock. It is handed facts that somebody else observed and it
// returns classifications. The same discipline as
// OperationalAlertContract and BackupRetentionPolicy, and for the
// same reason: a module that decides whether a backup is safe
// must not also be able to be wrong destructively.
//
// ---- WHAT CP224 FOUND ----
//
// An audit of the tree before this file existed:
//
//   pg_dump -Fc creation       scripts/backup-database.mjs
//   restore                    scripts/restore-database.mjs
//   archive inspection         scripts/verify-database-backup.mjs
//   retention decisions        BackupRetentionPolicy.js   CP210
//   tamper-evident ledger      BackupVerificationRecord.js CP211
//   retention reporting        scripts/report-backup-retention.mjs
//   RPO/RTO targets            CP199, CP203 - both NOT MEASURED
//   one scratch rehearsal      CP208 - ~8.8s, rehearsal scale
//
// and NO scheduler, NO encryption model, NO off-host model, NO
// job result vocabulary, and no alert route for a backup failure.
// CP210 §1 says it plainly: "Backup frequency: daily full -
// POLICY ONLY, nothing schedules it."
//
// ---- A FILE IS NOT A BACKUP ----
//
// The single idea this file exists to enforce. pg_dump exiting 0
// having written a zero-byte file is a failure. A dump nobody
// verified is not a recovery point. A copy in a second folder on
// the same disk is not off-host. A filesystem somebody believes
// is encrypted is not encryption evidence. Each of those is a way
// to believe you are covered when you are not, and being wrong
// about a backup is discovered at exactly the worst moment.

/**
 * How a backup job ended.
 *
 * Six values, and the five that are not SUCCESS are distinct on
 * purpose. "the dump command failed", "the dump exists but did
 * not verify", "the destination was unreachable", "the
 * configuration is wrong" and "nothing is configured" call for
 * five different operator responses, and collapsing them would
 * turn a specific fault into a shrug.
 */
export const JOB_RESULT = Object.freeze({
    /** Created, non-empty, and verified to the required level. */
    SUCCESS: "SUCCESS",

    /** The dump command failed, or produced nothing usable. */
    BACKUP_FAILED: "BACKUP_FAILED",

    /** A dump exists. It did not pass verification. */
    VERIFICATION_FAILED: "VERIFICATION_FAILED",

    /** The destination could not be written to or reached. */
    STORAGE_UNAVAILABLE: "STORAGE_UNAVAILABLE",

    /** The job was asked to do something it must refuse. */
    CONFIGURATION_INVALID: "CONFIGURATION_INVALID",

    /** No backup configuration exists. Not a failure - a posture. */
    NOT_CONFIGURED: "NOT_CONFIGURED"
});


/**
 * Why a job ended the way it did.
 *
 * Bounded codes, never a path, never a command line, never a
 * message from a subprocess. A reason that can carry arbitrary
 * text is a reason that can carry a connection string.
 */
export const JOB_REASON = Object.freeze({
    NO_SCHEDULE_CONFIGURED: "NO_SCHEDULE_CONFIGURED",
    TARGET_NOT_SPECIFIED: "TARGET_NOT_SPECIFIED",
    TARGET_NOT_AN_IDENTIFIER: "TARGET_NOT_AN_IDENTIFIER",
    DESTINATION_NOT_SPECIFIED: "DESTINATION_NOT_SPECIFIED",
    DESTINATION_UNWRITABLE: "DESTINATION_UNWRITABLE",
    DESTINATION_MISSING: "DESTINATION_MISSING",
    CREDENTIALS_ABSENT: "CREDENTIALS_ABSENT",
    DUMP_EXIT_NONZERO: "DUMP_EXIT_NONZERO",
    DUMP_DID_NOT_START: "DUMP_DID_NOT_START",
    DUMP_TIMED_OUT: "DUMP_TIMED_OUT",
    OUTPUT_MISSING: "OUTPUT_MISSING",
    OUTPUT_ZERO_BYTES: "OUTPUT_ZERO_BYTES",
    OUTPUT_NOT_CUSTOM_FORMAT: "OUTPUT_NOT_CUSTOM_FORMAT",
    VERIFIER_REFUSED: "VERIFIER_REFUSED",
    VERIFIER_FAULTED: "VERIFIER_FAULTED",
    OVERLAPPING_JOB_REFUSED: "OVERLAPPING_JOB_REFUSED",
    SHUTTING_DOWN: "SHUTTING_DOWN",
    COMPLETED: "COMPLETED"
});


// ============================================================
// ENCRYPTION POSTURE
// ============================================================

/**
 * What is known about encryption at rest.
 *
 * NOT_ENCRYPTED and NOT_VERIFIED are deliberately different.
 * "we checked and it is not encrypted" is a finding; "nothing
 * checked" is an absence of one. Reporting the second as the
 * first would be inventing a measurement, and reporting either as
 * ENCRYPTED would be the failure this whole file guards against.
 */
export const ENCRYPTION_POSTURE = Object.freeze({
    /** A configured mechanism produced evidence. */
    ENCRYPTED: "ENCRYPTED",

    /** A configured mechanism reported it is NOT encrypting. */
    NOT_ENCRYPTED: "NOT_ENCRYPTED",

    /** A mechanism is configured; no usable evidence came back. */
    NOT_VERIFIED: "NOT_VERIFIED",

    /** No encryption mechanism is configured at all. */
    NOT_CONFIGURED: "NOT_CONFIGURED"
});


/**
 * The configured encryption mechanism.
 *
 * ---- null, AND NOT A FEATURE FLAG ----
 *
 * The counterpart of COMPLIANCE_POLICY_CONFIGURED and
 * DEPOSIT_RAIL_IMPLEMENTED. Naming a mechanism here is an
 * assertion that one exists, is configured, holds a key somebody
 * manages, and can be asked whether a given artifact is
 * encrypted. None of that is true, so it is null.
 */
export const ENCRYPTION_MECHANISM = null;


/**
 * Things that are NOT encryption evidence.
 *
 * Written down as a list rather than left implicit, because each
 * one is an argument somebody will eventually make in good faith.
 * None of them is a statement about this artifact, at rest, made
 * by something that knows.
 */
export const NOT_ENCRYPTION_EVIDENCE = Object.freeze([
    "the filesystem is assumed to be encrypted",
    "the operating system is Windows and BitLocker may be on",
    "PostgreSQL is running locally",
    "the filename ends in .dump, .gpg or .enc",
    "a cloud provider is mentioned in documentation",
    "a previous backup was encrypted",
    "the disk was encrypted when the machine was set up"
]);


/**
 * Classifies encryption from evidence.
 *
 * ---- EVIDENCE MUST COME FROM THE MECHANISM ----
 *
 * `evidence.mechanism` must equal the configured mechanism. An
 * evidence object naming some other mechanism - or naming none -
 * is not evidence about this system, and an attacker or a hurried
 * edit supplying `{ encrypted: true }` gets NOT_VERIFIED, not a
 * green light.
 *
 * @param {object|null} evidence {mechanism, encrypted, verifiedAt}
 * @param {object} [options]
 * @returns {{posture: string, mechanism: string|null}}
 */
export function classifyEncryption(evidence, {
    mechanism = ENCRYPTION_MECHANISM
} = {}) {

    if (mechanism === null || mechanism === undefined ||
        mechanism === "") {

        // Nothing is configured, so nothing can have been
        // verified. NOT_CONFIGURED is reported as the posture and
        // NOT_VERIFIED is what every consumer must treat it as.
        return {
            posture: ENCRYPTION_POSTURE.NOT_CONFIGURED,
            mechanism: null
        };

    }

    const claimedMechanism = own(evidence, "mechanism");

    if (claimedMechanism !== mechanism) {
        return {
            posture: ENCRYPTION_POSTURE.NOT_VERIFIED,
            mechanism
        };
    }

    const encrypted = own(evidence, "encrypted");

    if (encrypted === true) {
        return { posture: ENCRYPTION_POSTURE.ENCRYPTED, mechanism };
    }

    if (encrypted === false) {
        return {
            posture: ENCRYPTION_POSTURE.NOT_ENCRYPTED,
            mechanism
        };
    }

    return { posture: ENCRYPTION_POSTURE.NOT_VERIFIED, mechanism };

}


/** True only for a posture that may be described as encrypted. */
export function isEncryptionVerified(posture) {
    return posture === ENCRYPTION_POSTURE.ENCRYPTED;
}


// ============================================================
// OFF-HOST POSTURE
// ============================================================

/**
 * What is known about a copy existing somewhere else.
 *
 * "Somewhere else" means a different failure domain. The whole
 * point of an off-host copy is that the event which destroys the
 * primary does not reach it, and a second folder on the same disk
 * shares every failure that matters: the disk, the machine, the
 * room, the ransomware, and the operator who typed the wrong
 * command.
 */
export const OFF_HOST_POSTURE = Object.freeze({
    /** A remote store confirmed it holds this exact artifact. */
    OFF_HOST_VERIFIED: "OFF_HOST_VERIFIED",

    /** A destination is configured; it did not confirm. */
    OFF_HOST_NOT_VERIFIED: "OFF_HOST_NOT_VERIFIED",

    /** No off-host destination is configured. */
    NOT_CONFIGURED: "NOT_CONFIGURED"
});


/**
 * The configured off-host destination.
 *
 * null. No provider is selected, no bucket is named, no
 * credential exists, and nothing in this repository uploads
 * anything anywhere.
 */
export const OFF_HOST_DESTINATION = null;


/**
 * Things that are NOT off-host.
 *
 * The same kind of list as NOT_ENCRYPTION_EVIDENCE, and for the
 * same reason. Every entry shares a failure domain with the
 * primary copy.
 */
export const NOT_OFF_HOST = Object.freeze([
    "a second directory on the same filesystem",
    "a second drive in the same machine",
    "a mounted network path whose location is not verified",
    "a test fixture directory",
    "an external disk that is normally left plugged in",
    "the same directory under a different name"
]);


/**
 * Classifies off-host storage from evidence.
 *
 * Requires the remote store to have confirmed THIS artifact, by
 * digest. A confirmation that does not name the artifact's sha256
 * is a claim that some copy of something exists, which is not the
 * question being asked.
 *
 * @param {object|null} evidence
 *        {destination, sha256, confirmedAt, sameHost}
 * @param {object} [options] {destination, sha256}
 * @returns {{posture: string, destination: string|null}}
 */
export function classifyOffHost(evidence, {
    destination = OFF_HOST_DESTINATION,
    sha256 = null,
    descriptor = null,
    destinationKind = null
} = {}) {

    if (destination === null || destination === undefined ||
        destination === "") {

        return {
            posture: OFF_HOST_POSTURE.NOT_CONFIGURED,
            destination: null
        };

    }

    const notVerified = {
        posture: OFF_HOST_POSTURE.OFF_HOST_NOT_VERIFIED,
        destination
    };

    // ---- CP225: THE DESTINATION MUST BE OFF-HOST FIRST ----
    //
    // The defect this closes, exactly as it was found:
    //
    //   classifyOffHost(
    //       { destination: "/var/backups",
    //         sameHost: false, sha256: d },
    //       { destination: "/var/backups", sha256: d })
    //   -> OFF_HOST_VERIFIED
    //
    // A local absolute path, reported off-host, because its own
    // evidence object said so. The evidence was SELF-CERTIFYING:
    // nothing established what the destination was, independently
    // of the confirmation about it.
    //
    // So a caller must now also establish the destination's KIND,
    // which BackupDestinationContract does from a descriptor that
    // carries a host identity and an attestation. Absent that,
    // the answer is OFF_HOST_NOT_VERIFIED - which is the
    // production posture, since no descriptor exists.
    //
    // `sameHost === false` below is KEPT rather than replaced:
    // the descriptor says where the destination is, the
    // confirmation says the store did not write the copy back to
    // the origin host. Two questions, both required.
    if (destinationKind !== "OFF_HOST") {
        return notVerified;
    }

    if (descriptor === null || descriptor === undefined) {
        return notVerified;
    }

    if (own(evidence, "destination") !== destination) {
        return notVerified;
    }

    // ---- A COPY ON THIS HOST IS NOT OFF-HOST ----
    //
    // Stated positively: the evidence must say it is elsewhere.
    // An evidence object that omits `sameHost` has not answered
    // the question, and an unanswered question is not a yes.
    if (own(evidence, "sameHost") !== false) {
        return notVerified;
    }

    const confirmedDigest = own(evidence, "sha256");

    if (typeof confirmedDigest !== "string" ||
        !/^[0-9a-f]{64}$/.test(confirmedDigest)) {
        return notVerified;
    }

    if (typeof sha256 !== "string" || confirmedDigest !== sha256) {
        return notVerified;
    }

    return {
        posture: OFF_HOST_POSTURE.OFF_HOST_VERIFIED,
        destination
    };

}


/** True only for a posture that may be described as off-host. */
export function isOffHostVerified(posture) {
    return posture === OFF_HOST_POSTURE.OFF_HOST_VERIFIED;
}


// ============================================================
// RECOVERY OBJECTIVES
// ============================================================

/**
 * Where a recovery-objective number came from.
 *
 * The distinction CP208 drew and CP224 must not erase. A restore
 * of a nearly-empty scratch database on a developer machine
 * measured ~8.8 seconds. That number is true and it is not a
 * production RTO - production has more data, colder hardware, a
 * human deciding to start, and a verification step afterwards.
 */
export const EVIDENCE_GRADE = Object.freeze({
    /** A documented objective. Nobody has measured it. */
    TARGET_ONLY: "TARGET_ONLY",

    /** Measured at rehearsal scale. Not production. */
    SCRATCH_MEASURED: "SCRATCH_MEASURED",

    /** Measured against production data, on production hardware. */
    PRODUCTION_MEASURED: "PRODUCTION_MEASURED"
});


/** CP203 §2 targets. Restated, not redefined. */
export const RECOVERY_TARGET = Object.freeze({
    RPO_HOURS: 24,
    RTO_HOURS: 4
});


/**
 * The CP208 rehearsal, recorded so it cannot be quietly promoted.
 *
 * Frozen, graded SCRATCH_MEASURED, and carrying its own scale so
 * a reader cannot mistake what was measured.
 */
export const CP208_REHEARSAL = Object.freeze({
    grade: EVIDENCE_GRADE.SCRATCH_MEASURED,
    restoreSeconds: 8.8,
    scale: "scratch database, rehearsal scale",
    isProduction: false
});


/**
 * Is a backup schedule configured?
 *
 * false. Nothing in this repository runs a backup on a cadence.
 * The scheduler boundary exists (BackupScheduler.js) and refuses
 * to start while this is false.
 */
export const BACKUP_SCHEDULE_CONFIGURED = false;


/** The cadence a configured schedule would run at. null today. */
export const BACKUP_SCHEDULE_INTERVAL_MS = null;


/**
 * Computes RPO evidence from a run history.
 *
 * ---- A SCHEDULE IS NOT A MEASUREMENT ----
 *
 * CP203 §2 is explicit: "we take a daily backup, therefore RPO is
 * 24 hours" measures the schedule, not the recovery. So this
 * function reports the target and the observed recovery-point age
 * as SEPARATE fields, and grades the result TARGET_ONLY unless
 * real successful runs are present.
 *
 * Even with runs present the grade is SCRATCH_MEASURED at best:
 * promoting to PRODUCTION_MEASURED requires an actual production
 * recovery, which is a thing that happens to you, not a thing you
 * compute.
 *
 * @param {Array} runs [{completedAt, result, verified, production}]
 * @param {object} [options] {now}
 * @returns {object} frozen evidence
 */
export function computeRpoEvidence(runs, { now = null } = {}) {

    const at = typeof now === "number" && Number.isFinite(now)
        ? now
        : null;

    const usable = (Array.isArray(runs) ? runs : [])
        .filter((run) =>
            own(run, "result") === JOB_RESULT.SUCCESS &&
            own(run, "verified") === true &&
            Number.isFinite(own(run, "completedAt")))
        .sort((a, b) => b.completedAt - a.completedAt);

    const base = {
        targetHours: RECOVERY_TARGET.RPO_HOURS,
        latestRecoveryPoint: null,
        previousRecoveryPoint: null,
        recoveryPointAgeMs: null,
        intervalMs: null,
        meetsTarget: null,
        successfulVerifiedRuns: usable.length
    };

    if (usable.length === 0) {
        return Object.freeze({
            ...base,
            grade: EVIDENCE_GRADE.TARGET_ONLY,
            measured: false,
            note: "No successful verified backup run has been " +
                "recorded. The target is defined; nothing has " +
                "been measured."
        });
    }

    const latest = usable[0].completedAt;
    const previous = usable.length > 1 ? usable[1].completedAt : null;

    // Every usable run must itself be production for the evidence
    // to be production evidence. One scratch run in the set makes
    // the whole answer a rehearsal answer.
    const allProduction = usable.every(
        (run) => own(run, "production") === true);

    const ageMs = at === null ? null : at - latest;
    const intervalMs = previous === null ? null : latest - previous;

    const targetMs = RECOVERY_TARGET.RPO_HOURS * 3_600_000;

    return Object.freeze({
        ...base,
        latestRecoveryPoint: latest,
        previousRecoveryPoint: previous,
        recoveryPointAgeMs: ageMs,
        intervalMs,
        meetsTarget: ageMs === null ? null : ageMs <= targetMs,
        grade: allProduction
            ? EVIDENCE_GRADE.PRODUCTION_MEASURED
            : EVIDENCE_GRADE.SCRATCH_MEASURED,
        measured: true,
        note: allProduction
            ? "Measured from production run history."
            : "Measured, but not every run is production. This " +
                "is rehearsal evidence."
    });

}


/**
 * Computes RTO evidence from restore rehearsals.
 *
 * Grades by the environment each rehearsal declares. A rehearsal
 * that does not say it was production is not production, because
 * the default for an unanswered question is the one that claims
 * less.
 *
 * @param {Array} rehearsals
 *        [{startedAt, restoredAt, verifiedAt, production,
 *          backupBytes, databaseBytes, environment}]
 * @returns {object} frozen evidence
 */
export function computeRtoEvidence(rehearsals) {

    const items = (Array.isArray(rehearsals) ? rehearsals : [])
        .filter((r) =>
            Number.isFinite(own(r, "startedAt")) &&
            Number.isFinite(own(r, "verifiedAt")) &&
            own(r, "verifiedAt") >= own(r, "startedAt"));

    const base = {
        targetHours: RECOVERY_TARGET.RTO_HOURS,
        scratchSeconds: null,
        productionSeconds: null,
        rehearsals: items.length
    };

    if (items.length === 0) {
        return Object.freeze({
            ...base,
            grade: EVIDENCE_GRADE.TARGET_ONLY,
            measured: false,
            note: "No restore rehearsal is recorded here. CP208 " +
                "performed one at scratch scale; it is carried " +
                "as CP208_REHEARSAL and is not a production RTO."
        });
    }

    const production = items.filter(
        (r) => own(r, "production") === true);

    const scratch = items.filter(
        (r) => own(r, "production") !== true);

    const seconds = (r) => (r.verifiedAt - r.startedAt) / 1000;

    const worst = (set) => set.length === 0
        ? null
        : Math.max(...set.map(seconds));

    return Object.freeze({
        ...base,
        // The WORST rehearsal, not the mean. An objective is a
        // bound, and a bound is set by the slowest case.
        scratchSeconds: worst(scratch),
        productionSeconds: worst(production),
        grade: production.length > 0
            ? EVIDENCE_GRADE.PRODUCTION_MEASURED
            : EVIDENCE_GRADE.SCRATCH_MEASURED,
        measured: true,
        note: production.length > 0
            ? "Measured against production."
            : "Rehearsal scale only. NOT a production RTO."
    });

}


// ============================================================
// THE JOB OUTCOME LADDER
// ============================================================

/**
 * Turns observed facts about one attempt into a job result.
 *
 * ---- ORDER MATTERS, AND IT IS THIS ORDER ----
 *
 * Configuration, then storage, then creation, then verification.
 * Each rung can only be reached by passing the one below, so a
 * job can never report VERIFICATION_FAILED for a dump that was
 * never written, and can never report SUCCESS because a later
 * check happened to pass.
 *
 * Encryption and off-host posture are REPORTED, never gating:
 * refusing to record a backup because it is not yet off-host
 * would leave the operator with no backup at all. They gate
 * RETENTION - which is CP210's job, and CP210 already requires
 * both.
 *
 * @param {object} facts
 * @returns {{result: string, reason: string, ...}}
 */
export function evaluateBackupOutcome(facts = {}) {

    const f = (key) => own(facts, key);

    const encryption = classifyEncryption(f("encryptionEvidence"), {
        mechanism: f("encryptionMechanism") === undefined
            ? ENCRYPTION_MECHANISM
            : f("encryptionMechanism")
    });

    const offHost = classifyOffHost(f("offHostEvidence"), {
        destination: f("offHostDestination") === undefined
            ? OFF_HOST_DESTINATION
            : f("offHostDestination"),
        sha256: f("sha256") || null
    });

    const posture = {
        encryption: encryption.posture,
        offHost: offHost.posture,
        // The two questions retention actually asks. Stated
        // separately from the postures so a caller cannot read
        // NOT_CONFIGURED as a soft yes.
        encryptionVerified: isEncryptionVerified(encryption.posture),
        offHostVerified: isOffHostVerified(offHost.posture)
    };

    const out = (result, reason) => Object.freeze({
        result,
        reason,
        ...posture,
        // A backup is only a recovery point when it was created,
        // is non-empty, and verified. Nothing else sets this.
        recoveryPoint: result === JOB_RESULT.SUCCESS,
        // Retention eligibility is CP210's decision, never this
        // module's. Reported here only as the facts CP210 needs.
        retentionEvaluated: false
    });

    // ---- 0. CONFIGURATION ----
    if (f("scheduleConfigured") === false &&
        f("manualInvocation") !== true) {
        return out(JOB_RESULT.NOT_CONFIGURED,
            JOB_REASON.NO_SCHEDULE_CONFIGURED);
    }

    if (typeof f("database") !== "string" || f("database") === "") {
        return out(JOB_RESULT.CONFIGURATION_INVALID,
            JOB_REASON.TARGET_NOT_SPECIFIED);
    }

    // The value becomes a subprocess argument. Bounded to the
    // shape PostgreSQL accepts unquoted, exactly as CP199's
    // validateBackupArgs does - restated rather than imported so
    // this module keeps its no-imports property, and asserted
    // equal to CP199's rule by the test.
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(f("database"))) {
        return out(JOB_RESULT.CONFIGURATION_INVALID,
            JOB_REASON.TARGET_NOT_AN_IDENTIFIER);
    }

    if (typeof f("destination") !== "string" ||
        f("destination") === "") {
        return out(JOB_RESULT.CONFIGURATION_INVALID,
            JOB_REASON.DESTINATION_NOT_SPECIFIED);
    }

    if (f("credentialsPresent") === false) {
        return out(JOB_RESULT.CONFIGURATION_INVALID,
            JOB_REASON.CREDENTIALS_ABSENT);
    }

    // ---- 1. STORAGE ----
    if (f("destinationWritable") === false) {
        return out(JOB_RESULT.STORAGE_UNAVAILABLE,
            JOB_REASON.DESTINATION_UNWRITABLE);
    }

    if (f("destinationPresent") === false) {
        return out(JOB_RESULT.STORAGE_UNAVAILABLE,
            JOB_REASON.DESTINATION_MISSING);
    }

    // ---- 2. CREATION ----
    if (f("dumpStarted") === false) {
        return out(JOB_RESULT.BACKUP_FAILED,
            JOB_REASON.DUMP_DID_NOT_START);
    }

    if (f("dumpTimedOut") === true) {
        return out(JOB_RESULT.BACKUP_FAILED,
            JOB_REASON.DUMP_TIMED_OUT);
    }

    if (f("exitCode") !== 0) {
        return out(JOB_RESULT.BACKUP_FAILED,
            JOB_REASON.DUMP_EXIT_NONZERO);
    }

    // ---- 3. THE FILE ITSELF ----
    //
    // The three checks CP199's script did not make. pg_dump can
    // exit 0 having written nothing, and the old script's reply
    // to that was "OK: 0 bytes written."
    if (f("outputPresent") !== true) {
        return out(JOB_RESULT.BACKUP_FAILED,
            JOB_REASON.OUTPUT_MISSING);
    }

    const bytes = f("outputBytes");

    if (!Number.isFinite(bytes) || bytes <= 0) {
        return out(JOB_RESULT.BACKUP_FAILED,
            JOB_REASON.OUTPUT_ZERO_BYTES);
    }

    // ---- 4. VERIFICATION ----
    if (f("verifierFaulted") === true) {
        return out(JOB_RESULT.VERIFICATION_FAILED,
            JOB_REASON.VERIFIER_FAULTED);
    }

    if (f("customFormat") === false) {
        return out(JOB_RESULT.VERIFICATION_FAILED,
            JOB_REASON.OUTPUT_NOT_CUSTOM_FORMAT);
    }

    if (f("verified") !== true) {
        return out(JOB_RESULT.VERIFICATION_FAILED,
            JOB_REASON.VERIFIER_REFUSED);
    }

    return out(JOB_RESULT.SUCCESS, JOB_REASON.COMPLETED);

}


/**
 * The signals a backup failure may raise.
 *
 * Restated from the alert contract's vocabulary rather than
 * re-derived, and asserted equal by the test - the CP193
 * discipline. Three, matching the three outcomes an operator can
 * actually act on.
 */
export const BACKUP_ALERT_SIGNAL = Object.freeze({
    [JOB_RESULT.BACKUP_FAILED]: "BACKUP_FAILED",
    [JOB_RESULT.VERIFICATION_FAILED]: "BACKUP_VERIFICATION_FAILED",
    [JOB_RESULT.STORAGE_UNAVAILABLE]: "BACKUP_STORAGE_UNAVAILABLE"
});


/**
 * Which signal, if any, a result should raise.
 *
 * CONFIGURATION_INVALID and NOT_CONFIGURED deliberately raise
 * NOTHING. An unconfigured system alerting on every tick that it
 * is unconfigured trains the operator to ignore the channel, and
 * an alert channel people ignore is worse than no channel.
 */
export function alertSignalFor(result) {
    return Object.prototype.hasOwnProperty.call(
        BACKUP_ALERT_SIGNAL, result)
        ? BACKUP_ALERT_SIGNAL[result]
        : null;
}


/** Own, enumerable properties only. Never inherited. CP167. */
function own(source, key) {
    return Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;
}


/** The whole posture, for a runbook or a status endpoint. */
export function describeBackupPosture() {
    return Object.freeze({
        scheduleConfigured: BACKUP_SCHEDULE_CONFIGURED,
        scheduleIntervalMs: BACKUP_SCHEDULE_INTERVAL_MS,
        encryption: ENCRYPTION_MECHANISM === null
            ? ENCRYPTION_POSTURE.NOT_CONFIGURED
            : ENCRYPTION_POSTURE.NOT_VERIFIED,
        offHost: OFF_HOST_DESTINATION === null
            ? OFF_HOST_POSTURE.NOT_CONFIGURED
            : OFF_HOST_POSTURE.OFF_HOST_NOT_VERIFIED,
        rpoTargetHours: RECOVERY_TARGET.RPO_HOURS,
        rtoTargetHours: RECOVERY_TARGET.RTO_HOURS,
        rpoMeasured: false,
        rtoMeasured: false,
        deletionSupported: false
    });
}


export default evaluateBackupOutcome;

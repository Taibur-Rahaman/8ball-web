// ============================================================
// BACKUP DESTINATION & ENCRYPTION EVIDENCE - CP225
// ============================================================
//
// What a backup destination IS, and what it takes to say a copy
// is somewhere else or that it is encrypted.
//
// ---- THE DEFECT CP225 FOUND ----
//
// CP224 asked the EVIDENCE whether a copy was off-host:
//
//     classifyOffHost(
//         { destination: "/var/backups",
//           sameHost: false,
//           sha256: digest },
//         { destination: "/var/backups", sha256: digest })
//
//     -> OFF_HOST_VERIFIED
//
// A plainly local absolute path, classified as off-host, because
// its own evidence object said `sameHost: false`. The evidence
// was SELF-CERTIFYING: nothing established what the destination
// was, independently of the per-artifact confirmation about it.
//
// That is not a loophole somebody has to be malicious to fall
// into. It is what an integration looks like halfway through -
// a confirmation record written by hand to get a test green, a
// staging destination pointed at a local folder, a mock left in
// place. And the symptom is a backup that reports itself
// protected while sitting on the disk it is protecting against.
//
// ---- THE FIX: TWO INDEPENDENT FACTS ----
//
// A destination has a KIND, established from a descriptor that
// says what it is. An artifact has a CONFIRMATION, saying that
// destination holds this specific artifact. Off-host requires
// BOTH, and neither can supply the other:
//
//     descriptor  -> kind      (LOCAL | OFF_HOST | UNKNOWN)
//     confirmation -> holds this artifact, by digest
//     ------------------------------------------------
//     OFF_HOST_VERIFIED  only when kind is OFF_HOST
//
// So an artifact confirmation can no longer make a local folder
// remote, however it is worded.
//
// ---- THIS MODULE IMPORTS ONLY node:crypto ----
//
// No filesystem, no subprocess, no network, no database, no
// clock, and nothing from this repository. It hashes and it
// classifies. The same discipline as OperationalAlertContract
// and BackupJobContract, and a tested property.

import { createHash } from "node:crypto";

/** Own, enumerable properties only. Never inherited. CP167. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;


// ============================================================
// LIMITS
// ============================================================

/**
 * Bounds on every string that enters this contract.
 *
 * An evidence record is a thing that gets hashed, logged,
 * compared and stored. An unbounded string in one is a way to
 * make all four expensive, and a place to hide a payload.
 */
export const EVIDENCE_LIMITS = Object.freeze({
    MAX_LABEL: 128,
    MAX_PATH: 512,
    MAX_MECHANISM: 64,
    MAX_HOST_ID: 128
});

const SHA256_SHAPE = /^[0-9a-f]{64}$/;

/**
 * Characters that must never appear in a destination string.
 *
 * NUL first, because a NUL truncates the string for anything
 * written in C - including the filesystem layer underneath Node -
 * so a path with a NUL in the middle is two different paths
 * depending on who reads it. The rest are control characters,
 * which have no business in a path and every use in corrupting
 * a log line.
 */
// Built from CODE POINTS rather than written as a literal
// class. The first version escaped them inline, and those
// escapes reached disk as REAL control bytes - which made this
// file "binary" to grep, so the Phase 17 secret sweep would
// have skipped it instead of reading it. A contract that
// blinds the audit tooling is worse than one that is verbose.
const CONTROL_CHARACTERS = new RegExp(
    `[${String.fromCharCode(0)}-${String.fromCharCode(31)}`
    + `${String.fromCharCode(127)}]`);


/**
 * Is this a usable, bounded, non-hostile string?
 *
 * Returns a reason rather than a boolean, because "too long" and
 * "contains a NUL" call for different operator responses.
 */
export function checkString(value, max) {

    if (typeof value !== "string") {
        return "NOT_A_STRING";
    }

    if (value.length === 0) {
        return "EMPTY";
    }

    if (value.length > max) {
        return "TOO_LONG";
    }

    if (CONTROL_CHARACTERS.test(value)) {
        return "CONTROL_CHARACTER";
    }

    return null;

}


/**
 * Does this path attempt to escape its own root?
 *
 * Checked on SEGMENTS rather than by substring, because a
 * substring test for ".." matches a directory legitimately named
 * "..archive" and misses "a/../../b" on a platform using
 * backslashes. Both separators are treated as separators here
 * regardless of the host platform: this contract may be reasoning
 * about a path produced on a different machine from the one
 * reading it.
 */
export function hasTraversal(value) {

    if (typeof value !== "string") {
        return false;
    }

    return value
        .split(/[/\\]/)
        .some((segment) => segment === "..");

}


// ============================================================
// DESTINATION KIND
// ============================================================

/**
 * What a destination IS.
 *
 * Three values, and UNKNOWN is the default rather than an error
 * case. "We have not established where this is" is the honest
 * description of most destinations most of the time, and it is a
 * different fact from "this is on the same machine".
 */
export const DESTINATION_KIND = Object.freeze({
    /** Established to share a failure domain with the primary. */
    LOCAL: "LOCAL",

    /** Established to be in a different failure domain. */
    OFF_HOST: "OFF_HOST",

    /** Not established. The default, and never off-host. */
    UNKNOWN: "UNKNOWN"
});


/**
 * The things a descriptor may NOT be classified from.
 *
 * Written down because each is an inference somebody will make
 * in good faith, and every one of them has been wrong in
 * somebody's outage. A path that begins with two backslashes
 * looks remote and may be a loopback mount. A drive letter looks
 * local and may be an iSCSI target in another building. Neither
 * syntax knows.
 */
export const NOT_A_LOCATION_SIGNAL = Object.freeze([
    "path syntax, including UNC and URL-looking prefixes",
    "the drive letter",
    "a hostname on its own",
    "the directory name",
    "the filename",
    "what the documentation says",
    "the name of the environment variable it came from",
    "the fact that it is not the primary directory"
]);


/**
 * The fields a destination descriptor is built from, in the order
 * they are hashed.
 *
 * ---- WHY A FIXED LIST AND NOT JSON.stringify ----
 *
 * The CP211 reasoning, restated because it applies identically
 * here: JSON.stringify preserves insertion order, so a caller
 * controlling key order would control the identity hash, and two
 * descriptors with the same content would have different
 * identities. Serialising a fixed list in a fixed order removes
 * the question. D18 asserts a reordered descriptor hashes the
 * same; D6 asserts a CHANGED one does not.
 */
export const DESTINATION_FIELDS = Object.freeze([
    "label",
    "kind",
    "hostId",
    "attestedBy",
    "attestedAt"
]);


/**
 * Fields that must never appear in a descriptor or evidence
 * record, whatever a caller passes.
 *
 * Redundant against the allowlist above - written down so the
 * intent survives an edit that adds a field in a hurry. The same
 * list CP211 carries, because evidence records travel and get
 * logged, and a credential in one is a credential in a log.
 */
export const FORBIDDEN_EVIDENCE_FIELDS = Object.freeze([
    "password", "DB_PASSWORD", "DATABASE_URL", "connectionString",
    "credential", "credentials", "token", "apiKey", "api_key",
    "accessKey", "secretKey", "privateKey", "private_key",
    "secret", "sessionToken", "signature", "authorization",
    "walletAddress", "address", "balance", "amount",
    "userId", "user_id", "email"
]);


/**
 * The local host's identity, for comparison.
 *
 * ---- null, AND THAT MATTERS ----
 *
 * Nothing in this repository establishes a stable machine
 * identity. `os.hostname()` was deliberately NOT used: it is
 * self-reported, it changes, it is identical across every
 * container in a fleet, and treating it as a failure-domain
 * boundary would mean two containers on one physical host
 * counted as off-host from each other.
 *
 * While this is null, no descriptor can be proven to be in a
 * different failure domain from the primary, so OFF_HOST is
 * unreachable in production - which is the honest posture and
 * is asserted as such.
 */
export const LOCAL_HOST_IDENTITY = null;


/**
 * Classifies a destination descriptor.
 *
 * ---- OFF_HOST REQUIRES FOUR INDEPENDENT FACTS ----
 *
 *   1. the descriptor is well-formed and bounded
 *   2. it declares kind OFF_HOST - positively, as that exact
 *      string, not inferred from anything
 *   3. it names a hostId, and that hostId differs from the local
 *      host identity, which must itself be known
 *   4. it names who attested to that and when
 *
 * Anything missing gives UNKNOWN. Not LOCAL - because "we could
 * not establish this is elsewhere" is not the same as "we
 * established it is here" - and never OFF_HOST.
 *
 * @param {object} descriptor
 * @param {object} [options] {localHostIdentity}
 * @returns {{kind: string, reason: string}}
 */
export function classifyDestinationKind(descriptor, {
    localHostIdentity = LOCAL_HOST_IDENTITY
} = {}) {

    const out = (kind, reason) => Object.freeze({ kind, reason });

    const unknown = (reason) =>
        out(DESTINATION_KIND.UNKNOWN, reason);

    if (descriptor === null || typeof descriptor !== "object" ||
        Array.isArray(descriptor)) {
        return unknown("NO_DESCRIPTOR");
    }

    const labelProblem = checkString(
        own(descriptor, "label"), EVIDENCE_LIMITS.MAX_LABEL);

    if (labelProblem !== null) {
        return unknown(`LABEL_${labelProblem}`);
    }

    if (hasTraversal(own(descriptor, "label"))) {
        return unknown("LABEL_TRAVERSAL");
    }

    const declared = own(descriptor, "kind");

    // ---- LOCAL IS ALSO POSITIVE ----
    //
    // A descriptor saying LOCAL is a finding. It is reported as
    // LOCAL so an operator can tell "we looked and it is here"
    // from "we never looked", and both refuse off-host.
    if (declared === DESTINATION_KIND.LOCAL) {
        return out(DESTINATION_KIND.LOCAL, "DECLARED_LOCAL");
    }

    if (declared !== DESTINATION_KIND.OFF_HOST) {
        // Covers undefined, null, UNKNOWN, "off_host", "OFF-HOST",
        // true, 1, and every other near-miss. A near-miss is not
        // a declaration.
        return unknown("NOT_DECLARED_OFF_HOST");
    }

    const hostProblem = checkString(
        own(descriptor, "hostId"), EVIDENCE_LIMITS.MAX_HOST_ID);

    if (hostProblem !== null) {
        return unknown(`HOST_ID_${hostProblem}`);
    }

    // ---- WITHOUT A LOCAL IDENTITY, NOTHING IS ELSEWHERE ----
    //
    // The comparison cannot be made, so the claim cannot be
    // checked, so it is not accepted. This is the branch that
    // holds in production today.
    if (typeof localHostIdentity !== "string" ||
        localHostIdentity.length === 0) {
        return unknown("LOCAL_HOST_IDENTITY_UNKNOWN");
    }

    if (own(descriptor, "hostId") === localHostIdentity) {
        // It declared OFF_HOST and named this machine. That is a
        // LOCAL finding, not an unknown one.
        return out(DESTINATION_KIND.LOCAL, "HOST_ID_IS_LOCAL_HOST");
    }

    const attestProblem = checkString(
        own(descriptor, "attestedBy"), EVIDENCE_LIMITS.MAX_LABEL);

    if (attestProblem !== null) {
        return unknown(`ATTESTED_BY_${attestProblem}`);
    }

    const attestedAt = own(descriptor, "attestedAt");

    if (typeof attestedAt !== "string" ||
        !isIsoTimestamp(attestedAt)) {
        return unknown("ATTESTED_AT_INVALID");
    }

    return out(DESTINATION_KIND.OFF_HOST, "ATTESTED_OFF_HOST");

}


/** True only for a kind that may be described as off-host. */
export function isOffHostKind(kind) {
    return kind === DESTINATION_KIND.OFF_HOST;
}


/**
 * A strict ISO-8601 instant, round-tripped.
 *
 * `Date.parse` accepts a great many things including "2026" and
 * assorted locale formats, so the parse is followed by a
 * round-trip comparison. A timestamp that does not survive
 * serialisation is not a timestamp this contract will hash.
 */
export function isIsoTimestamp(value) {

    if (typeof value !== "string" || value.length > 32) {
        return false;
    }

    const at = Date.parse(value);

    if (!Number.isFinite(at)) {
        return false;
    }

    return new Date(at).toISOString() === value;

}


// ============================================================
// DESTINATION IDENTITY
// ============================================================

/**
 * Canonical serialisation of a descriptor. Field-ordered,
 * newline-free, and the exact bytes the identity hash covers.
 *
 * Missing fields serialise as the empty string rather than being
 * skipped, so {a, c} and {a, b:"", c} are the same bytes - which
 * is correct, because they carry the same information - while
 * {a, b:"x", c} is different.
 */
export function canonicaliseDestination(descriptor) {

    return DESTINATION_FIELDS
        .map((field) => {
            const value = own(descriptor, field);
            return typeof value === "string" ? value : "";
        })
        .map((value) => value.replace(/[|\n\r]/g, " "))
        .join("|");

}


/**
 * The identity of a destination: sha256 over its canonical form.
 *
 * Deterministic, order-independent in the input and
 * order-dependent in the field list - which is the property that
 * makes a changed descriptor detectable and a reordered one not a
 * false alarm.
 */
export function destinationIdentity(descriptor) {
    return createHash("sha256")
        .update(canonicaliseDestination(descriptor), "utf8")
        .digest("hex");
}


/**
 * Does this record carry a field it must never carry?
 *
 * Checked on OWN keys, including ones inherited-looking callers
 * might attach, and case-insensitively - because `ApiKey` and
 * `apikey` are the same mistake as `apiKey`.
 */
export function carriesForbiddenField(record) {

    if (record === null || typeof record !== "object") {
        return null;
    }

    const lowered = new Set(
        FORBIDDEN_EVIDENCE_FIELDS.map((f) => f.toLowerCase()));

    for (const key of Object.keys(record)) {
        if (lowered.has(key.toLowerCase())) {
            return key;
        }
    }

    return null;

}


// ============================================================
// OFF-HOST CONFIRMATION
// ============================================================

/** Why an off-host claim was not accepted. Bounded codes. */
export const OFF_HOST_REFUSAL = Object.freeze({
    NO_DESTINATION_CONFIGURED: "NO_DESTINATION_CONFIGURED",
    DESTINATION_NOT_OFF_HOST: "DESTINATION_NOT_OFF_HOST",
    DESTINATION_CHANGED: "DESTINATION_CHANGED",
    NO_CONFIRMATION: "NO_CONFIRMATION",
    CONFIRMATION_FORBIDDEN_FIELD: "CONFIRMATION_FORBIDDEN_FIELD",
    SAME_HOST_NOT_DENIED: "SAME_HOST_NOT_DENIED",
    ARTIFACT_DIGEST_MALFORMED: "ARTIFACT_DIGEST_MALFORMED",
    ARTIFACT_DIGEST_MISMATCH: "ARTIFACT_DIGEST_MISMATCH",
    CONFIRMED_AT_INVALID: "CONFIRMED_AT_INVALID",
    VERIFIED: "VERIFIED"
});


/**
 * Is this artifact confirmed to be at this off-host destination?
 *
 * ---- THE DESCRIPTOR IS CHECKED FIRST, AND SEPARATELY ----
 *
 * The confirmation cannot make a LOCAL or UNKNOWN destination
 * off-host. That is the CP225 fix: whatever the confirmation
 * says, including `sameHost: false`, it is refused unless the
 * destination was independently established as off-host.
 *
 * `sameHost === false` is retained from CP224 as a SECOND,
 * additive requirement rather than replaced by the descriptor
 * check, because the two answer different questions: the
 * descriptor says where the destination is, the confirmation says
 * the store did not just write it back to the origin host.
 *
 * @param {object} confirmation {destinationIdentity, sameHost,
 *        artifactSha256, confirmedAt}
 * @param {object} options {descriptor, artifactSha256,
 *        localHostIdentity}
 * @returns {{verified: boolean, kind: string, reason: string}}
 */
export function verifyOffHostCopy(confirmation, {
    descriptor = null,
    artifactSha256 = null,
    localHostIdentity = LOCAL_HOST_IDENTITY
} = {}) {

    const classified = classifyDestinationKind(descriptor, {
        localHostIdentity
    });

    const refuse = (reason) => Object.freeze({
        verified: false,
        kind: classified.kind,
        reason
    });

    if (descriptor === null || descriptor === undefined) {
        return refuse(OFF_HOST_REFUSAL.NO_DESTINATION_CONFIGURED);
    }

    // ---- THE FIX, IN ONE BRANCH ----
    if (!isOffHostKind(classified.kind)) {
        return refuse(OFF_HOST_REFUSAL.DESTINATION_NOT_OFF_HOST);
    }

    if (confirmation === null || typeof confirmation !== "object" ||
        Array.isArray(confirmation)) {
        return refuse(OFF_HOST_REFUSAL.NO_CONFIRMATION);
    }

    if (carriesForbiddenField(confirmation) !== null) {
        return refuse(
            OFF_HOST_REFUSAL.CONFIRMATION_FORBIDDEN_FIELD);
    }

    // The confirmation must name the destination BY IDENTITY, so
    // editing the descriptor after the fact breaks the binding
    // rather than silently re-pointing the confirmation.
    if (own(confirmation, "destinationIdentity") !==
        destinationIdentity(descriptor)) {
        return refuse(OFF_HOST_REFUSAL.DESTINATION_CHANGED);
    }

    // CP224's rule, preserved exactly. Strict `!== false`, so
    // undefined, null, "false", 0 and {} are all refused.
    if (own(confirmation, "sameHost") !== false) {
        return refuse(OFF_HOST_REFUSAL.SAME_HOST_NOT_DENIED);
    }

    const confirmedDigest = own(confirmation, "artifactSha256");

    if (typeof confirmedDigest !== "string" ||
        !SHA256_SHAPE.test(confirmedDigest)) {
        return refuse(OFF_HOST_REFUSAL.ARTIFACT_DIGEST_MALFORMED);
    }

    if (typeof artifactSha256 !== "string" ||
        !SHA256_SHAPE.test(artifactSha256) ||
        confirmedDigest !== artifactSha256) {
        return refuse(OFF_HOST_REFUSAL.ARTIFACT_DIGEST_MISMATCH);
    }

    if (!isIsoTimestamp(own(confirmation, "confirmedAt"))) {
        return refuse(OFF_HOST_REFUSAL.CONFIRMED_AT_INVALID);
    }

    return Object.freeze({
        verified: true,
        kind: classified.kind,
        reason: OFF_HOST_REFUSAL.VERIFIED
    });

}


// ============================================================
// ENCRYPTION EVIDENCE
// ============================================================

/**
 * The mechanisms this contract can REPRESENT.
 *
 * ---- REPRESENTING IS NOT DEPLOYING ----
 *
 * Four shapes, so a future decision has somewhere to land without
 * this file being rewritten, and so the contract cannot be
 * accused of assuming one. None of them is selected, configured,
 * credentialed or running. ENCRYPTION_MECHANISM in
 * BackupJobContract is null and this list changes nothing about
 * that.
 */
export const ENCRYPTION_MECHANISM_KIND = Object.freeze({
    /** A symmetric cipher applied to the artifact. */
    APPLICATION_SYMMETRIC: "APPLICATION_SYMMETRIC",

    /** A managed key service holds the key. */
    MANAGED_KEY_SERVICE: "MANAGED_KEY_SERVICE",

    /** The storage provider encrypts at rest on its side. */
    PROVIDER_SIDE: "PROVIDER_SIDE",

    /** The filesystem or volume encrypts beneath the file. */
    VOLUME_LEVEL: "VOLUME_LEVEL"
});


/** The fields an encryption evidence record is hashed over. */
export const ENCRYPTION_EVIDENCE_FIELDS = Object.freeze([
    "mechanism",
    "mechanismKind",
    "artifactSha256",
    "result",
    "verifiedAt",
    "verifiedBy"
]);


/** What an encryption verification may conclude. */
export const ENCRYPTION_RESULT = Object.freeze({
    ENCRYPTED: "ENCRYPTED",
    NOT_ENCRYPTED: "NOT_ENCRYPTED"
});


/** Why encryption evidence was not accepted. Bounded codes. */
export const ENCRYPTION_REFUSAL = Object.freeze({
    NO_MECHANISM_CONFIGURED: "NO_MECHANISM_CONFIGURED",
    NO_EVIDENCE: "NO_EVIDENCE",
    EVIDENCE_FORBIDDEN_FIELD: "EVIDENCE_FORBIDDEN_FIELD",
    MECHANISM_MISMATCH: "MECHANISM_MISMATCH",
    MECHANISM_KIND_UNKNOWN: "MECHANISM_KIND_UNKNOWN",
    RESULT_NOT_A_VERDICT: "RESULT_NOT_A_VERDICT",
    ARTIFACT_DIGEST_MALFORMED: "ARTIFACT_DIGEST_MALFORMED",
    ARTIFACT_DIGEST_MISMATCH: "ARTIFACT_DIGEST_MISMATCH",
    VERIFIED_AT_INVALID: "VERIFIED_AT_INVALID",
    VERIFIED_BY_INVALID: "VERIFIED_BY_INVALID",
    IDENTITY_MISMATCH: "IDENTITY_MISMATCH",
    REPORTED_NOT_ENCRYPTED: "REPORTED_NOT_ENCRYPTED",
    VERIFIED: "VERIFIED"
});


/** Canonical serialisation of encryption evidence. */
export function canonicaliseEncryption(evidence) {

    return ENCRYPTION_EVIDENCE_FIELDS
        .map((field) => {
            const value = own(evidence, field);
            return typeof value === "string" ? value : "";
        })
        .map((value) => value.replace(/[|\n\r]/g, " "))
        .join("|");

}


/** The identity of an encryption evidence record. */
export function encryptionIdentity(evidence) {
    return createHash("sha256")
        .update(canonicaliseEncryption(evidence), "utf8")
        .digest("hex");
}


/**
 * Does this evidence establish that this artifact is encrypted?
 *
 * ---- FOUR POSITIVE FACTS, ALL REQUIRED ----
 *
 *   mechanism          matches the configured one, exactly
 *   result             the literal string "ENCRYPTED"
 *   artifact identity  this artifact's digest, not some artifact
 *   verification time  a real ISO instant
 *
 * plus who verified it. `true`, `"true"`, `"yes"` and `1` are all
 * refused as a result: the contract requires the exact
 * representation, so a boolean somebody set while wiring up an
 * integration cannot become a claim about encryption at rest.
 *
 * An `expectedIdentity` may be supplied, in which case the record
 * must also hash to it - which is what makes a tampered record
 * detectable rather than merely well-formed.
 *
 * @returns {{verified: boolean, posture: string, reason: string}}
 */
export function verifyEncryptionEvidence(evidence, {
    mechanism = null,
    artifactSha256 = null,
    expectedIdentity = null
} = {}) {

    const refuse = (reason) => Object.freeze({
        verified: false,
        reason
    });

    if (typeof mechanism !== "string" || mechanism.length === 0) {
        return refuse(ENCRYPTION_REFUSAL.NO_MECHANISM_CONFIGURED);
    }

    if (evidence === null || typeof evidence !== "object" ||
        Array.isArray(evidence)) {
        return refuse(ENCRYPTION_REFUSAL.NO_EVIDENCE);
    }

    if (carriesForbiddenField(evidence) !== null) {
        return refuse(ENCRYPTION_REFUSAL.EVIDENCE_FORBIDDEN_FIELD);
    }

    if (own(evidence, "mechanism") !== mechanism) {
        return refuse(ENCRYPTION_REFUSAL.MECHANISM_MISMATCH);
    }

    const kind = own(evidence, "mechanismKind");

    if (!Object.prototype.hasOwnProperty.call(
        ENCRYPTION_MECHANISM_KIND, String(kind))) {
        return refuse(ENCRYPTION_REFUSAL.MECHANISM_KIND_UNKNOWN);
    }

    const result = own(evidence, "result");

    // ---- THE EXACT REPRESENTATION, NOT A TRUTHY ONE ----
    if (result === ENCRYPTION_RESULT.NOT_ENCRYPTED) {
        return refuse(ENCRYPTION_REFUSAL.REPORTED_NOT_ENCRYPTED);
    }

    if (result !== ENCRYPTION_RESULT.ENCRYPTED) {
        return refuse(ENCRYPTION_REFUSAL.RESULT_NOT_A_VERDICT);
    }

    const digest = own(evidence, "artifactSha256");

    if (typeof digest !== "string" || !SHA256_SHAPE.test(digest)) {
        return refuse(ENCRYPTION_REFUSAL.ARTIFACT_DIGEST_MALFORMED);
    }

    if (typeof artifactSha256 !== "string" ||
        !SHA256_SHAPE.test(artifactSha256) ||
        digest !== artifactSha256) {
        return refuse(ENCRYPTION_REFUSAL.ARTIFACT_DIGEST_MISMATCH);
    }

    if (!isIsoTimestamp(own(evidence, "verifiedAt"))) {
        return refuse(ENCRYPTION_REFUSAL.VERIFIED_AT_INVALID);
    }

    if (checkString(own(evidence, "verifiedBy"),
        EVIDENCE_LIMITS.MAX_LABEL) !== null) {
        return refuse(ENCRYPTION_REFUSAL.VERIFIED_BY_INVALID);
    }

    if (expectedIdentity !== null &&
        encryptionIdentity(evidence) !== expectedIdentity) {
        return refuse(ENCRYPTION_REFUSAL.IDENTITY_MISMATCH);
    }

    return Object.freeze({
        verified: true,
        reason: ENCRYPTION_REFUSAL.VERIFIED
    });

}


// ============================================================
// COMPOSITION
// ============================================================

/**
 * The five independent facts a backup's posture is built from.
 *
 * Named so the composition below cannot be written as one
 * boolean, and so a reader can see that no single field is
 * capable of carrying the answer.
 */
export const POSTURE_INPUTS = Object.freeze([
    "archiveValid",
    "ledgerTrusted",
    "verificationLevelMet",
    "offHostVerified",
    "encryptionVerified"
]);


/**
 * Composes the operational posture of one backup.
 *
 * ---- NO SINGLE BOOLEAN CAN CARRY IT ----
 *
 * `verified: true` cannot override a missing destination or
 * encryption fact, because the output is a CONJUNCTION computed
 * here rather than a field a caller supplies. Every input is
 * compared against `true` explicitly, so undefined, "true" and 1
 * contribute nothing.
 *
 * `retentionEligible` is the AND of all five. It is the FACT
 * CP210 consumes, not a decision - CP210 still applies its own
 * age, quota, recovery-point and in-use rules on top, and this
 * module never sees them.
 *
 * @returns {object} frozen posture
 */
export function composeBackupPosture(facts = {}) {

    const is = (key) => own(facts, key) === true;

    const archiveValid = is("archiveValid");
    const ledgerTrusted = is("ledgerTrusted");
    const levelMet = is("verificationLevelMet");
    const offHost = is("offHostVerified");
    const encryption = is("encryptionVerified");

    // Verification is itself a conjunction: a trusted ledger
    // saying level 1 is not level 3, and a level-3 record in an
    // untrusted ledger proves nothing.
    const verified = archiveValid && ledgerTrusted && levelMet;

    const missing = [];

    if (!archiveValid) { missing.push("ARCHIVE"); }
    if (!ledgerTrusted) { missing.push("LEDGER"); }
    if (!levelMet) { missing.push("VERIFICATION_LEVEL"); }
    if (!offHost) { missing.push("OFF_HOST"); }
    if (!encryption) { missing.push("ENCRYPTION"); }

    return Object.freeze({
        archiveValid,
        ledgerTrusted,
        verificationLevelMet: levelMet,
        verified,
        offHostVerified: offHost,
        encryptionVerified: encryption,
        retentionEligible:
            verified && offHost && encryption,
        missing: Object.freeze(missing),
        // Never a decision, and never deletion.
        deletionSupported: false
    });

}


// ============================================================
// CONFIGURATION POSTURE AND OPERATOR STATUS
// ============================================================

/**
 * The four questions an operator actually asks, and the reason
 * they are four rather than two.
 *
 * CONFIGURED and VERIFIED are different states, and conflating
 * them is the whole failure mode this checkpoint exists to
 * prevent. `BACKUP_DESTINATION=/backup` configures a
 * destination; it verifies nothing. `BACKUP_ENCRYPTION=true`
 * configures an intention; it verifies nothing. An environment
 * variable is a statement about what somebody MEANT, and no
 * amount of it is evidence about what IS.
 */
export const READINESS_FLAG = Object.freeze({
    BACKUP_DESTINATION_CONFIGURED: "BACKUP_DESTINATION_CONFIGURED",
    BACKUP_OFF_HOST_VERIFIED: "BACKUP_OFF_HOST_VERIFIED",
    BACKUP_ENCRYPTION_CONFIGURED: "BACKUP_ENCRYPTION_CONFIGURED",
    BACKUP_ENCRYPTION_VERIFIED: "BACKUP_ENCRYPTION_VERIFIED"
});


/**
 * Operator-visible status values.
 *
 * Bounded and stable: an operator dashboard and an alert rule
 * both key off these strings, so they are a vocabulary rather
 * than free text. None of them carries a path, a host, a
 * database name or a count that could fingerprint content.
 */
export const OPERATOR_STATUS = Object.freeze({
    BACKUP_AVAILABLE: "BACKUP_AVAILABLE",
    BACKUP_VERIFIED: "BACKUP_VERIFIED",
    BACKUP_OFF_HOST_UNVERIFIED: "BACKUP_OFF_HOST_UNVERIFIED",
    BACKUP_ENCRYPTION_UNVERIFIED: "BACKUP_ENCRYPTION_UNVERIFIED",
    BACKUP_RPO_NOT_MEASURED: "BACKUP_RPO_NOT_MEASURED"
});


/**
 * Derives the readiness posture from actual configuration and
 * actual evidence.
 *
 * ---- EVERY FLAG IS DERIVED, NONE IS DECLARED ----
 *
 * A caller cannot pass `offHostVerified: true`. It passes a
 * descriptor and a confirmation, and this function computes the
 * answer - which is the difference between a status report and a
 * press release.
 *
 * The output is bounded on purpose: four booleans, a kind, a
 * list of status strings from the vocabulary above, and nothing
 * else. No path, no host identity, no mechanism name, no digest,
 * no credential. D22 asserts exactly that.
 *
 * @param {object} [input]
 * @returns {object} frozen status
 */
export function describeBackupReadiness({
    descriptor = null,
    offHostConfirmation = null,
    encryptionMechanism = null,
    encryptionEvidence = null,
    artifactSha256 = null,
    localHostIdentity = LOCAL_HOST_IDENTITY,
    rpoMeasured = false,
    backupPresent = false
} = {}) {

    const classified = classifyDestinationKind(descriptor, {
        localHostIdentity
    });

    const offHost = verifyOffHostCopy(offHostConfirmation, {
        descriptor,
        artifactSha256,
        localHostIdentity
    });

    const encryption = verifyEncryptionEvidence(encryptionEvidence, {
        mechanism: encryptionMechanism,
        artifactSha256
    });

    const destinationConfigured =
        descriptor !== null && descriptor !== undefined &&
        classified.reason !== "NO_DESCRIPTOR";

    const encryptionConfigured =
        typeof encryptionMechanism === "string" &&
        encryptionMechanism.length > 0;

    const statuses = [];

    if (backupPresent === true) {
        statuses.push(OPERATOR_STATUS.BACKUP_AVAILABLE);
    }

    if (!offHost.verified) {
        statuses.push(OPERATOR_STATUS.BACKUP_OFF_HOST_UNVERIFIED);
    }

    if (!encryption.verified) {
        statuses.push(
            OPERATOR_STATUS.BACKUP_ENCRYPTION_UNVERIFIED);
    }

    if (rpoMeasured !== true) {
        statuses.push(OPERATOR_STATUS.BACKUP_RPO_NOT_MEASURED);
    }

    return Object.freeze({
        [READINESS_FLAG.BACKUP_DESTINATION_CONFIGURED]:
            destinationConfigured,
        [READINESS_FLAG.BACKUP_OFF_HOST_VERIFIED]:
            offHost.verified,
        [READINESS_FLAG.BACKUP_ENCRYPTION_CONFIGURED]:
            encryptionConfigured,
        [READINESS_FLAG.BACKUP_ENCRYPTION_VERIFIED]:
            encryption.verified,
        destinationKind: classified.kind,
        // Bounded refusal CODES, never messages. Safe to log.
        offHostReason: offHost.reason,
        encryptionReason: encryption.reason,
        status: Object.freeze(statuses)
    });

}


/**
 * Reads a configuration STRING without letting it become a
 * verdict.
 *
 * ---- WHY THIS EXISTS AT ALL ----
 *
 * Because the alternative is somebody writing
 * `process.env.BACKUP_ENCRYPTION === "true"` at a call site, and
 * that line is indistinguishable from evidence once it is three
 * files away from where it was written. Routing configuration
 * through a function that returns `{ configured, verified:
 * false }` makes the ceiling explicit in the type of the answer.
 *
 * `verified` is ALWAYS false here. There is no input to this
 * function that can make it true, which is the point.
 */
export function readConfiguredIntent(value) {

    const configured =
        typeof value === "string" &&
        value.length > 0 &&
        value.length <= EVIDENCE_LIMITS.MAX_LABEL &&
        !CONTROL_CHARACTERS.test(value);

    return Object.freeze({
        configured,
        // Not a mistake, and not a placeholder. Configuration is
        // an intention; verification is an observation.
        verified: false
    });

}


export default classifyDestinationKind;

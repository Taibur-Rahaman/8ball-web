// ============================================================
// PRODUCTION APPROVAL AUDIT - CP233
// ============================================================
//
// The durable, tamper-evident record of an approval decision:
// what was approved, on which evidence, by whom, when, and in
// which environment - written once and never edited.
//
// ---- THE FOUR GAPS CP233 FOUND, BY RUNNING THE CODE ----
//
// 1. A CP232 APPROVAL WAS NOT DURABLE. The contract is pure and
//    exports 45 symbols, none of which persists anything. An
//    eligible result is a frozen object that vanishes when the
//    process exits. Nothing recorded that a decision was ever
//    made, on what, or by whom.
//
// 2. THERE WAS NO APPROVAL AUDIT TABLE, AND NO HASH COLUMN IN
//    ANY OF THE TWENTY-ONE MIGRATIONS. The only tamper-evident
//    chain in the repository is CP224's, and it is a JSONL file
//    on one host - not a database, not replicated, and
//    append-only by the discipline of the code that writes it
//    rather than by anything that would stop a hand-typed
//    statement.
//
// 3. CP232's RESULT CARRIES EVIDENCE IDENTITIES AND NOTHING
//    BINDS THEM TO A DECISION. There is no approval-operation
//    identity, no authority identity, no timestamp and no
//    snapshot, so two approvals of two different evidence sets
//    are indistinguishable after the fact.
//
// 4. THERE IS NO APPROVAL AUTHORITY TO ATTRIBUTE A RECORD TO -
//    and CP233 deliberately does not create one. See below.
//
// ---- IT EXTENDS THE EXISTING PATTERNS, IT DOES NOT DUPLICATE
//      THEM ----
//
// CP224 already owns the canonicalisation-and-chain algorithm:
// a fixed field list in a fixed order, values JSON-encoded so a
// delimiter inside a value cannot forge a field boundary,
// `previousHash` carried INSIDE the canonical form, and a
// genesis of sixty-four zeros. This module uses that algorithm
// unchanged with its own field list, and the test suite asserts
// the two encoders agree byte-for-byte on a shared input.
//
// Migration 018 already owns the append-only table idiom, and
// CP195's store owns the insert-only store idiom. Migration 022
// and ApprovalAuditStore follow both.
//
// ---- IT PROVISIONS NO AUTHORITY ----
//
// CP232 reports APPROVAL_AUTHORITY_NOT_PROVISIONED and CP233
// preserves that exactly. This module states what an authorized
// approval WOULD require; it adds nothing to the operator
// vocabulary and broadens no existing capability. Production
// approval therefore remains unreachable, which is the correct
// state and not an oversight.
//
// ---- TAMPER-EVIDENT, NOT TAMPER-PROOF ----
//
// A chain of SHA-256 digests detects an edit. It does not
// prevent one, and it proves nothing about who wrote a record:
// a party who can rewrite a row can recompute every hash after
// it. What the chain buys is that doing so requires rewriting
// everything downstream, in a table the database refuses to
// UPDATE or DELETE at all. That is a real property and it is
// not blockchain-grade, and calling it the latter would be the
// kind of overclaim this repository has avoided throughout.

import { createHash } from "node:crypto";

import {
    APPROVAL_STATE,
    APPROVAL_DIRECTION,
    APPROVAL_ASSET,
    PROVENANCE,
    ALL_PROVENANCE,
    REQUIRED_APPROVAL_AUTHORITY
} from "../payments/ProductionApprovalContract.js";

/** Own, enumerable properties only. Never inherited. CP167. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;

const sha256Hex = (input) =>
    createHash("sha256").update(input, "utf8").digest("hex");


// ============================================================
// SCHEMA VERSION
// ============================================================

/**
 * The shape of a record, inside the hash.
 *
 * In the canonical form on purpose: if the field list ever
 * changes, records written under the old shape must not silently
 * re-verify under the new one. A version that is not hashed is a
 * version that can be relabelled.
 */
export const AUDIT_SCHEMA_VERSION = "CP233.1";


/** The genesis of a chain. CP224's value, for one convention. */
export const GENESIS_HASH = "0".repeat(64);


const SHA256_SHAPE = /^[0-9a-f]{64}$/;

const CONTROL_CHARACTERS = new RegExp(
    `[${String.fromCharCode(0)}-${String.fromCharCode(31)}`
    + `${String.fromCharCode(127)}]`);


// ============================================================
// PHASE 9 - ENVIRONMENT, DERIVED AND NEVER CLAIMED
// ============================================================

/**
 * Where a record was written.
 *
 * Three, because the repository genuinely has three situations
 * and collapsing them is how a scratch approval becomes a
 * production one: a real deployment, a disposable database a
 * test created, and a developer's ordinary run.
 */
export const AUDIT_ENVIRONMENT = Object.freeze({
    PRODUCTION: "PRODUCTION",
    SCRATCH: "SCRATCH",
    TEST: "TEST"
});


export const ENVIRONMENT_REFUSAL = Object.freeze({
    NO_CONTEXT: "NO_CONTEXT",
    NOT_DERIVED: "NOT_DERIVED",
    CLAIM_MISMATCH: "CLAIM_MISMATCH",
    UNKNOWN: "UNKNOWN"
});


/**
 * Derives the environment from FACTS ABOUT THE PROCESS.
 *
 * ---- A RECORD MAY NOT DECLARE WHERE IT IS ----
 *
 * PHASE 9 forbids a production-looking object satisfying the
 * production guard merely by carrying `environment:
 * "PRODUCTION"`. So the environment is never read from a record.
 * It is computed here from two things the record cannot reach,
 * and the record's claim is then CHECKED against the result.
 *
 * ---- THE TWO FACTS ARE THE ONES CP203 ALREADY CHOSE ----
 *
 * `config/environment.js` refuses to boot when the process is
 * connected to a real-money database while unarmed, and it makes
 * that decision from exactly two facts: the database name the
 * process will actually connect with, and NODE_ENV. Its comment
 * is explicit that this is deliberately not a hostname check,
 * not an origin check and not a "looks like production"
 * heuristic - those guess.
 *
 * CP233 reuses that derivation rather than inventing a second
 * one. A deployment is PRODUCTION when it is connected to a
 * production database AND armed. Anything else is not, whatever
 * it says about itself.
 *
 * ---- WHICH MAKES A PRODUCTION RECORD UNWRITABLE BY A TEST ----
 *
 * A scratch database is by definition not in
 * PRODUCTION_DATABASE_NAMES, so no test - including this
 * checkpoint's own suite - can derive a PRODUCTION context. That
 * is PHASE 16 enforced structurally rather than promised in a
 * comment.
 *
 * The production database names are passed IN rather than
 * imported, so this module stays free of configuration reads and
 * the caller is the one that had to look.
 *
 * @param {object} context
 * @returns {object} frozen derivation
 */
export function deriveEnvironment({
    databaseName = null,
    nodeEnv = null,
    productionDatabaseNames = null,
    scratchDatabase = false
} = {}) {

    const refuse = (reason) => Object.freeze({
        derived: null, reason, production: false
    });

    if (!Array.isArray(productionDatabaseNames)) {
        return refuse(ENVIRONMENT_REFUSAL.NO_CONTEXT);
    }

    if (typeof databaseName !== "string" ||
        databaseName.trim() === "") {
        return refuse(ENVIRONMENT_REFUSAL.NO_CONTEXT);
    }

    const name = databaseName.trim().toLowerCase();

    const onProductionDatabase = productionDatabaseNames
        .map((value) => String(value).trim().toLowerCase())
        .includes(name);

    const armed = nodeEnv === "production";

    // ---- BOTH, OR IT IS NOT PRODUCTION ----
    //
    // The conjunction, not either half. A production database
    // reached by an unarmed process is the situation CP203
    // refuses to boot in; an armed process on a scratch database
    // is a developer doing something ordinary. Neither is a
    // production approval context.
    if (onProductionDatabase && armed) {
        return Object.freeze({
            derived: AUDIT_ENVIRONMENT.PRODUCTION,
            reason: null,
            production: true
        });
    }

    // A test that made its own database says so, and gets the
    // narrower label. Everything else is an ordinary run.
    return Object.freeze({
        derived: scratchDatabase === true
            ? AUDIT_ENVIRONMENT.SCRATCH
            : AUDIT_ENVIRONMENT.TEST,
        reason: null,
        production: false
    });

}


// ============================================================
// PHASE 12 - THE EVENT VOCABULARY
// ============================================================

/**
 * What happened. A closed list, and deliberately short.
 *
 * ---- THERE IS NO `DELETE`, `EDIT` OR `OVERRIDE` ----
 *
 * Migration 018 made the same point about its action vocabulary
 * and it holds harder here: an audit vocabulary is read by
 * whoever builds the next operator tool, and a verb named here
 * is a verb somebody will implement. A production approval must
 * never become editable through the table that records it.
 *
 * Supersession, revocation and expiry are all APPENDS. The
 * original record stays exactly as written, and the current
 * state is derived by walking the history - PHASE 12.
 */
export const APPROVAL_EVENT = Object.freeze({
    /** A decision was taken and recorded. */
    APPROVED: "APPROVED",

    /** A later approval replaced this one. */
    SUPERSEDED: "SUPERSEDED",

    /** An authority withdrew it. */
    REVOKED: "REVOKED",

    /** Its evidence aged out. */
    EXPIRED: "EXPIRED"
});


export const ALL_APPROVAL_EVENTS = Object.freeze(
    Object.values(APPROVAL_EVENT));


/** Events that END an approval rather than establish one. */
export const TERMINAL_EVENTS = Object.freeze([
    APPROVAL_EVENT.SUPERSEDED,
    APPROVAL_EVENT.REVOKED,
    APPROVAL_EVENT.EXPIRED
]);


/** What an approval record can be about. One shape, for now. */
export const SUBJECT_TYPE = Object.freeze({
    NETWORK_PROVIDER_DIRECTION: "NETWORK_PROVIDER_DIRECTION"
});


// ============================================================
// PHASE 13 - INTEGRITY STATUS
// ============================================================

/**
 * The result of checking a record or a chain.
 *
 * ---- CORRUPTION IS NEVER "SAFE" ----
 *
 * CP224 made this point about its ledger and it applies with
 * more force to an approval: a broken chain does not mean "treat
 * these as unapproved and carry on". It means somebody edited
 * the record of a decision to move money, and that is an
 * operational incident. A reader gets the status so it can say
 * so rather than quietly degrade.
 */
export const AUDIT_INTEGRITY = Object.freeze({
    VALID: "VALID",
    EMPTY: "EMPTY",

    /** The umbrella code a caller outside the audit layer sees. */
    AUDIT_INTEGRITY_FAILURE: "AUDIT_INTEGRITY_FAILURE",

    INVALID_RECORD: "INVALID_RECORD",
    INVALID_CHAIN: "INVALID_CHAIN",
    INVALID_IDENTITY: "INVALID_IDENTITY",
    DUPLICATE_IDENTITY: "DUPLICATE_IDENTITY",
    MISSING_HASH: "MISSING_HASH",
    SCHEMA_MISMATCH: "SCHEMA_MISMATCH"
});


/** Every integrity value that is not a pass. */
export const INTEGRITY_FAILURES = Object.freeze(
    Object.values(AUDIT_INTEGRITY)
        .filter((value) => value !== AUDIT_INTEGRITY.VALID &&
            value !== AUDIT_INTEGRITY.EMPTY));


// ============================================================
// PHASE 1 - WHAT A RECORD MAY AND MAY NOT CARRY
// ============================================================

/**
 * The canonical field order. The only thing hashed.
 *
 * ---- WHY NOT JSON.stringify(record) ----
 *
 * CP224's reason, unchanged and restated because it is the whole
 * basis of the chain: `JSON.stringify` preserves INSERTION
 * order, so two records with identical content but different key
 * order hash differently, and a caller controlling key order
 * controls the hash. Serialising a fixed list in a fixed order
 * removes the question.
 *
 * PHASE 2 asks for this explicitly - "do not use JSON.stringify
 * alone unless the repository already has a canonicalization
 * guarantee". It does, in CP224, and this is that guarantee
 * applied to a second field list.
 *
 * `previousHash` is the last field, INSIDE the canonical form,
 * which is what makes the digest a chain link rather than a
 * standalone checksum.
 */
export const AUDIT_FIELDS = Object.freeze([
    "schemaVersion",
    "recordId",
    "environment",
    "subjectType",
    "subjectIdentity",
    "asset",
    "network",
    "provider",
    "direction",
    "event",
    "approvalState",
    "evidenceSetIdentity",
    "evidenceDigest",
    "provenanceSummary",
    "authorityIdentity",
    "authorityCapability",
    "approvedAt",
    "supersedesRecordId",
    "previousHash"
]);


/**
 * Field names that must NEVER appear in a record or a snapshot.
 *
 * An approval record is the longest-lived object this system
 * produces: it is written once and read for as long as the
 * platform exists. Anything in it is in it forever, which is the
 * opposite of what you want for a secret and for personal data
 * alike.
 *
 * The personal-data entries are not decoration. PHASE 1 and
 * PHASE 3 both forbid copying user-level KYC material into an
 * approval audit, and the natural mistake is to put "the
 * evidence" in the record rather than the evidence's IDENTITY.
 */
export const FORBIDDEN_AUDIT_FIELDS = Object.freeze([
    // Secrets
    "apiKey", "api_key", "apiSecret", "secret", "secretKey",
    "privateKey", "private_key", "webhookSecret", "signingKey",
    "accessToken", "access_token", "refreshToken", "bearer",
    "password", "passphrase", "mnemonic", "seed", "seedPhrase",
    "credential", "credentials", "authorization", "custodyKey",
    "walletKey", "keystore", "connectionString", "DATABASE_URL",

    // Money
    "amount", "balance", "walletAddress", "destinationAddress",

    // People
    "userId", "user_id", "email", "dateOfBirth", "dob",
    "nationalId", "passportNumber", "documentImage",
    "kycDocument", "kycDocuments", "fullName", "address",
    "phoneNumber", "ipAddress"
]);


/** The forbidden field this object carries, or null. */
export function carriesForbiddenField(record) {

    if (record === null || typeof record !== "object") {
        return null;
    }

    const lowered = new Set(
        FORBIDDEN_AUDIT_FIELDS.map((f) => f.toLowerCase()));

    for (const key of Object.keys(record)) {
        if (lowered.has(key.toLowerCase())) {
            return key;
        }
    }

    return null;

}


export const AUDIT_LIMITS = Object.freeze({
    MAX_LABEL: 128,
    MAX_SUBJECT: 256,
    MAX_PAGE_SIZE: 200,
    DEFAULT_PAGE_SIZE: 50
});


/** A bounded, printable, trimmed, non-empty label. */
export function isCleanLabel(value, max = AUDIT_LIMITS.MAX_LABEL) {
    return typeof value === "string" &&
        value.length > 0 &&
        value.length <= max &&
        value === value.trim() &&
        !CONTROL_CHARACTERS.test(value);
}


/** A strict ISO-8601 instant, round-tripped. */
export function isIsoInstant(value) {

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
// PHASE 2 / PHASE 5 - CANONICALISATION AND HASHING
// ============================================================

/**
 * Canonical serialisation. CP224's algorithm, this field list.
 *
 * Newline-free, field-ordered, and the exact bytes the record
 * hash covers. A value is JSON-encoded while the `field=`
 * delimiter is not, so a value containing the delimiter cannot
 * forge a different field boundary - CP193 found a separator
 * collision of exactly that shape in the alert contract.
 *
 * Absent and null collapse to the same empty encoding
 * deliberately: `supersedesRecordId` is genuinely absent on an
 * APPROVED record, and a chain that hashed "missing" differently
 * from "null" would break on a round-trip through a database
 * column that returns NULL for both.
 */
export function canonicalise(record) {

    return AUDIT_FIELDS.map((field) => {

        const value = own(record, field);

        if (value === undefined || value === null) {
            return `${field}=`;
        }

        return `${field}=${JSON.stringify(String(value))}`;

    }).join("");

}


/** The hash that chains this record to its predecessor. */
export function recordHashFor(record) {
    return sha256Hex(canonicalise(record));
}


/**
 * The identity of a SET of evidence.
 *
 * Sorted before hashing, because a set has no order: the same
 * thirty-one identities presented in a different sequence are
 * the same evidence, and an order-sensitive digest would make a
 * record fail to verify for a reason that means nothing.
 *
 * The CHAIN is order-sensitive; the evidence set is not. The two
 * are different kinds of thing and the distinction is worth
 * naming, because "reordering must change the hash" is true of
 * one and false of the other.
 */
export function evidenceSetIdentityFor(identities) {

    if (!Array.isArray(identities) || identities.length === 0) {
        return null;
    }

    const clean = identities.filter(
        (value) => typeof value === "string" &&
            SHA256_SHAPE.test(value));

    if (clean.length !== identities.length) {
        return null;
    }

    // Duplicates are refused rather than collapsed. Two copies of
    // one identity means a caller built the list wrong, and
    // silently deduplicating would hide it.
    if (new Set(clean).size !== clean.length) {
        return null;
    }

    return sha256Hex([...clean].sort().join("|"));

}


/**
 * A count of evidence by provenance class. No contents.
 *
 * Enough for an auditor to see at a glance that twenty-eight
 * facts came from outside and two were operator decisions, and
 * not enough to reconstruct anything about a subject. Built by
 * walking ALL_PROVENANCE in its declared order so the string is
 * deterministic regardless of how the input was assembled.
 */
export function provenanceSummaryFor(counts) {

    if (counts === null || typeof counts !== "object") {
        return null;
    }

    const parts = [];

    for (const provenance of ALL_PROVENANCE) {

        const raw = own(counts, provenance);

        if (raw === undefined) {
            continue;
        }

        if (!Number.isInteger(raw) || raw < 0) {
            return null;
        }

        parts.push(`${provenance}=${raw}`);

    }

    return parts.length === 0 ? null : parts.join(",");

}


// ============================================================
// PHASE 3 - THE APPROVAL SNAPSHOT
// ============================================================

/**
 * The non-secret facts needed to reconstruct WHAT was approved.
 *
 * ---- IDENTITIES, NOT CONTENTS ----
 *
 * Every slot holds a CP232 evidence identity - a sha256 - and
 * never the evidence. That is the difference between an audit
 * record and a document store, and it is what lets this table
 * hold a credential's POSTURE without ever holding a credential,
 * and a compliance DECISION without holding anybody's KYC file.
 *
 * PHASE 3 is explicit that legal documents do not go here unless
 * an approved storage architecture supports it. None does, so
 * none do.
 */
export const SNAPSHOT_SLOTS = Object.freeze([
    "networkEvidenceIdentity",
    "validatorEvidenceIdentity",
    "providerEvidenceIdentity",
    "credentialEvidenceIdentity",
    "complianceEvidenceIdentity",
    "operationsEvidenceIdentity",
    "commercialEvidenceIdentity"
]);


export const SNAPSHOT_REFUSAL = Object.freeze({
    MALFORMED: "MALFORMED",
    CARRIES_SECRET: "CARRIES_SECRET",
    SLOT_MISSING: "SLOT_MISSING",
    SLOT_MALFORMED: "SLOT_MALFORMED",
    POSTURE_MALFORMED: "POSTURE_MALFORMED",
    EVIDENCE_EMPTY: "EVIDENCE_EMPTY"
});


/**
 * Builds the frozen snapshot and its digest.
 *
 * The digest covers the slots in their declared order, so a
 * caller reordering the object cannot change it - the same
 * property the record hash has, for the same reason.
 *
 * @returns {object} frozen { valid, reason, snapshot, digest }
 */
export function buildApprovalSnapshot({
    evidenceIdentities = null,
    slots = null,
    credentialPosture = null
} = {}) {

    const refuse = (reason) => Object.freeze({
        valid: false, reason, snapshot: null, digest: null
    });

    if (slots === null || typeof slots !== "object" ||
        Array.isArray(slots)) {
        return refuse(SNAPSHOT_REFUSAL.MALFORMED);
    }

    if (carriesForbiddenField(slots) !== null) {
        return refuse(SNAPSHOT_REFUSAL.CARRIES_SECRET);
    }

    const setIdentity = evidenceSetIdentityFor(evidenceIdentities);

    if (setIdentity === null) {
        return refuse(SNAPSHOT_REFUSAL.EVIDENCE_EMPTY);
    }

    const resolved = {};

    for (const slot of SNAPSHOT_SLOTS) {

        const value = own(slots, slot);

        if (value === undefined || value === null) {
            return refuse(SNAPSHOT_REFUSAL.SLOT_MISSING);
        }

        if (typeof value !== "string" ||
            !SHA256_SHAPE.test(value)) {
            return refuse(SNAPSHOT_REFUSAL.SLOT_MALFORMED);
        }

        resolved[slot] = value;

    }

    // ---- THE CREDENTIAL POSTURE, AND NOT THE CREDENTIAL ----
    //
    // A word - CONFIGURED, VERIFIED - describing a state CP231
    // established. There is no field here a secret could occupy
    // even if a caller wanted one to.
    if (!isCleanLabel(credentialPosture, 32)) {
        return refuse(SNAPSHOT_REFUSAL.POSTURE_MALFORMED);
    }

    const snapshot = Object.freeze({
        ...resolved,
        credentialPosture,
        evidenceSetIdentity: setIdentity,
        evidenceCount: evidenceIdentities.length
    });

    const digestForm = [
        ...SNAPSHOT_SLOTS.map((slot) =>
            `${slot}=${JSON.stringify(resolved[slot])}`),
        `credentialPosture=${JSON.stringify(credentialPosture)}`,
        `evidenceSetIdentity=${JSON.stringify(setIdentity)}`,
        `evidenceCount=${JSON.stringify(
            String(evidenceIdentities.length))}`
    ].join("");

    return Object.freeze({
        valid: true,
        reason: null,
        snapshot,
        digest: sha256Hex(digestForm)
    });

}


// ============================================================
// PHASE 11 - REPLAY PROTECTION
// ============================================================

/**
 * The identity of one approval OPERATION.
 *
 * ---- NOT A TIMESTAMP, AND NOT A RANDOM UUID ----
 *
 * PHASE 11 forbids a timestamp key, and rightly: two submissions
 * of the same decision a second apart would be two different
 * approvals, which is the opposite of idempotent. A random UUID
 * is worse - it makes every submission new by construction, so
 * the duplicate can never be detected at all. CP224 reached the
 * same conclusion about its verification identity.
 *
 * So the identity is derived from WHAT WAS DECIDED: the
 * environment, the rail, the direction, the event, and the
 * evidence set it rested on. Submit the same decision twice and
 * the unique index refuses the second. Approve again on a LATER
 * evidence set and the identity differs, so a genuinely new
 * decision is a new record - which PHASE 11 also requires.
 *
 * The authority is deliberately NOT in the key. Two different
 * approvers each writing an APPROVED row for the same rail on
 * the same evidence would otherwise both succeed, and the table
 * would stop being able to state "one approval per decision" -
 * migration 018's reasoning about its own audit key, unchanged.
 */
export function approvalOperationIdentity({
    environment = null,
    asset = null,
    network = null,
    provider = null,
    direction = null,
    event = null,
    evidenceSetIdentity = null
} = {}) {

    if (!Object.values(AUDIT_ENVIRONMENT).includes(environment)) {
        return null;
    }

    if (asset !== APPROVAL_ASSET) {
        return null;
    }

    if (!isCleanLabel(network) || !isCleanLabel(provider)) {
        return null;
    }

    if (direction !== APPROVAL_DIRECTION.DEPOSIT &&
        direction !== APPROVAL_DIRECTION.PAYOUT) {
        return null;
    }

    if (!ALL_APPROVAL_EVENTS.includes(event)) {
        return null;
    }

    if (typeof evidenceSetIdentity !== "string" ||
        !SHA256_SHAPE.test(evidenceSetIdentity)) {
        return null;
    }

    const form = [
        `environment=${JSON.stringify(environment)}`,
        `asset=${JSON.stringify(asset)}`,
        `network=${JSON.stringify(network)}`,
        `provider=${JSON.stringify(provider)}`,
        `direction=${JSON.stringify(direction)}`,
        `event=${JSON.stringify(event)}`,
        `evidenceSetIdentity=${JSON.stringify(evidenceSetIdentity)}`
    ].join("");

    return sha256Hex(form);

}


/** The subject an approval record is about. */
export function subjectIdentityFor(network, provider, direction) {

    if (!isCleanLabel(network) || !isCleanLabel(provider)) {
        return null;
    }

    if (direction !== APPROVAL_DIRECTION.DEPOSIT &&
        direction !== APPROVAL_DIRECTION.PAYOUT) {
        return null;
    }

    // "::" cannot occur in a canonical network or in a clean
    // provider label containing no control characters and no
    // colons of its own - which is checked below rather than
    // assumed, because CP193 found exactly this collision.
    if (network.includes("::") || provider.includes("::")) {
        return null;
    }

    return `approval::${network}::${provider}::${direction}`;

}


// ============================================================
// PHASE 6 / PHASE 7 - THE AUTHORITY BOUNDARY
// ============================================================

export const AUTHORITY_REFUSAL = Object.freeze({
    CALLER_SUPPLIED: "CALLER_SUPPLIED",
    NOT_PROVISIONED: "NOT_PROVISIONED",
    WRONG_CAPABILITY: "WRONG_CAPABILITY",
    IDENTITY_MALFORMED: "IDENTITY_MALFORMED",
    NOT_AN_APPROVAL_CAPABILITY: "NOT_AN_APPROVAL_CAPABILITY",
    ENVIRONMENT_MISMATCH: "ENVIRONMENT_MISMATCH"
});


/**
 * Fields a caller must never be able to put in an approval.
 *
 * Refused on SIGHT rather than ignored. A silent ignore leaves
 * whoever sent `approvedBy: "admin"` believing it worked, and
 * the next person to read the code believing it is honoured.
 */
export const CALLER_SUPPLIED_VERDICTS = Object.freeze([
    "approved", "authorized", "authorised", "approvedBy",
    "isApproved", "eligible", "activated", "override",
    "force", "bypass"
]);


/**
 * Is this approval attributable to an authorized actor?
 *
 * ---- NOTHING A REQUEST CARRIES IS AUTHORITY ----
 *
 * PHASE 7 lists the shapes: an HTTP body, a query parameter, a
 * socket frame, a provider callback, an environment variable, a
 * test-only authority. None of them appears in this signature.
 * The only thing that counts is `grantedAuthorities` - a list
 * the CALLER LOOKED UP from durable storage before calling, the
 * same shape CP188's reconciliation path already uses.
 *
 * ---- AND THE RECONCILIATION CAPABILITY IS NOT THIS ONE ----
 *
 * Named explicitly because it is the likely mistake: an operator
 * who may acknowledge a discrepancy has a durable, checked,
 * real capability, and it is nothing to do with approving a
 * money rail. CP187/CP188 stay separate and neither is
 * broadened.
 *
 * ---- WHICH MEANS THIS ALWAYS REFUSES TODAY ----
 *
 * REQUIRED_APPROVAL_AUTHORITY is not in the operator vocabulary
 * and CP233 does not add it, so no list can contain it and
 * production approval stays unreachable. That is the point, not
 * a limitation.
 */
export function authorizeApprovalWrite(request, {
    grantedAuthorities = [],
    requiredAuthority = REQUIRED_APPROVAL_AUTHORITY,
    derivedEnvironment = null
} = {}) {

    const refuse = (reason) => Object.freeze({
        authorized: false, reason, authorityIdentity: null
    });

    if (request === null || typeof request !== "object") {
        return refuse(AUTHORITY_REFUSAL.NOT_PROVISIONED);
    }

    for (const field of CALLER_SUPPLIED_VERDICTS) {
        if (own(request, field) !== undefined) {
            return refuse(AUTHORITY_REFUSAL.CALLER_SUPPLIED);
        }
    }

    const identity = own(request, "authorityIdentity");

    if (!isCleanLabel(identity, AUDIT_LIMITS.MAX_SUBJECT)) {
        return refuse(AUTHORITY_REFUSAL.IDENTITY_MALFORMED);
    }

    const capability = own(request, "authorityCapability");

    if (capability !== requiredAuthority) {
        return refuse(AUTHORITY_REFUSAL.WRONG_CAPABILITY);
    }

    if (!Array.isArray(grantedAuthorities) ||
        !grantedAuthorities.includes(requiredAuthority)) {
        return refuse(AUTHORITY_REFUSAL.NOT_PROVISIONED);
    }

    // ---- A TEST AUTHORITY MAY NOT SIGN A PRODUCTION RECORD ----
    //
    // The environment the grant was established in has to be the
    // environment being written to. PHASE 9's requirement applied
    // to the actor rather than the evidence.
    const grantEnvironment = own(request, "authorityEnvironment");

    if (grantEnvironment !== derivedEnvironment) {
        return refuse(AUTHORITY_REFUSAL.ENVIRONMENT_MISMATCH);
    }

    return Object.freeze({
        authorized: true,
        reason: null,
        authorityIdentity: identity
    });

}


// ============================================================
// PHASE 1 / PHASE 10 - BUILDING A RECORD
// ============================================================

export const RECORD_REFUSAL = Object.freeze({
    MALFORMED: "MALFORMED",
    CARRIES_SECRET: "CARRIES_SECRET",
    ENVIRONMENT_NOT_DERIVED: "ENVIRONMENT_NOT_DERIVED",
    ENVIRONMENT_CLAIM_MISMATCH: "ENVIRONMENT_CLAIM_MISMATCH",
    SUBJECT_MALFORMED: "SUBJECT_MALFORMED",
    DIRECTION_UNKNOWN: "DIRECTION_UNKNOWN",
    EVENT_UNKNOWN: "EVENT_UNKNOWN",
    STATE_UNKNOWN: "STATE_UNKNOWN",
    STATE_NOT_ELIGIBLE: "STATE_NOT_ELIGIBLE",
    EVIDENCE_MALFORMED: "EVIDENCE_MALFORMED",
    EVIDENCE_MISMATCH: "EVIDENCE_MISMATCH",
    SNAPSHOT_MALFORMED: "SNAPSHOT_MALFORMED",
    PROVENANCE_MALFORMED: "PROVENANCE_MALFORMED",
    TIMESTAMP_MALFORMED: "TIMESTAMP_MALFORMED",
    TIMESTAMP_IN_FUTURE: "TIMESTAMP_IN_FUTURE",
    PREVIOUS_HASH_MALFORMED: "PREVIOUS_HASH_MALFORMED",
    SUPERSEDES_MALFORMED: "SUPERSEDES_MALFORMED",
    SUPERSEDES_REQUIRED: "SUPERSEDES_REQUIRED",
    SUPERSEDES_FORBIDDEN: "SUPERSEDES_FORBIDDEN",
    NOT_AUTHORIZED: "NOT_AUTHORIZED"
});


/**
 * Builds one immutable, hashed, chain-linked approval record.
 *
 * ---- IT PERSISTS EXACTLY WHAT WAS EVALUATED ----
 *
 * PHASE 10: nothing here re-evaluates evidence, refreshes a
 * timestamp or recomputes a CP232 decision. The approval result
 * arrives as an argument and the record captures it. Re-deriving
 * anything at write time would mean the record describes a
 * moment other than the one that was approved, which is the one
 * thing an audit record must never do.
 *
 * ---- EVERY PROTECTED FACT IS IN THE HASH ----
 *
 * PHASE 2 lists what must invalidate a record if changed after
 * the fact - network, provider, direction, evidence identity,
 * evidence digest, approval state, authority identity, approval
 * timestamp. All eight are in AUDIT_FIELDS, so all eight are in
 * the digest, and the suite asserts each one individually.
 *
 * @returns {object} frozen { valid, reason, record }
 */
export function buildAuditRecord({
    approvalResult = null,
    snapshot = null,
    snapshotDigest = null,
    event = APPROVAL_EVENT.APPROVED,
    environmentContext = null,
    claimedEnvironment = null,
    authorityRequest = null,
    grantedAuthorities = [],
    provenanceCounts = null,
    approvedAt = null,
    now = null,
    previousHash = GENESIS_HASH,
    supersedesRecordId = null
} = {}) {

    const refuse = (reason) => Object.freeze({
        valid: false, reason, record: null
    });

    // ---- PHASE 9: THE ENVIRONMENT IS DERIVED, THEN CHECKED ----
    if (environmentContext === null ||
        typeof environmentContext !== "object" ||
        !Object.values(AUDIT_ENVIRONMENT)
            .includes(own(environmentContext, "derived"))) {
        return refuse(RECORD_REFUSAL.ENVIRONMENT_NOT_DERIVED);
    }

    const environment = environmentContext.derived;

    // A record claiming an environment it is not being written in
    // is refused. The claim never WINS - it is only ever allowed
    // to agree.
    if (claimedEnvironment !== null &&
        claimedEnvironment !== environment) {
        return refuse(RECORD_REFUSAL.ENVIRONMENT_CLAIM_MISMATCH);
    }

    // ---- THE CP232 RESULT ----
    if (approvalResult === null ||
        typeof approvalResult !== "object") {
        return refuse(RECORD_REFUSAL.MALFORMED);
    }

    if (carriesForbiddenField(approvalResult) !== null) {
        return refuse(RECORD_REFUSAL.CARRIES_SECRET);
    }

    const network = own(approvalResult, "network");
    const provider = own(approvalResult, "provider");
    const direction = own(approvalResult, "direction");

    if (!isCleanLabel(network) || !isCleanLabel(provider)) {
        return refuse(RECORD_REFUSAL.SUBJECT_MALFORMED);
    }

    if (direction !== APPROVAL_DIRECTION.DEPOSIT &&
        direction !== APPROVAL_DIRECTION.PAYOUT) {
        return refuse(RECORD_REFUSAL.DIRECTION_UNKNOWN);
    }

    if (!ALL_APPROVAL_EVENTS.includes(event)) {
        return refuse(RECORD_REFUSAL.EVENT_UNKNOWN);
    }

    const approvalState = own(approvalResult, "state");

    if (!Object.values(APPROVAL_STATE).includes(approvalState)) {
        return refuse(RECORD_REFUSAL.STATE_UNKNOWN);
    }

    // ---- AN APPROVAL RECORDS AN APPROVAL ----
    //
    // Only an ACTIVATION_ELIGIBLE result may be written as
    // APPROVED. Recording a NOT_READY evaluation as an approval
    // would make the table's central claim false, and it is the
    // sort of thing a convenience wrapper does by accident.
    //
    // The terminal events are exempt: revoking or superseding an
    // approval is precisely what happens when the state is no
    // longer eligible.
    if (event === APPROVAL_EVENT.APPROVED &&
        approvalState !== APPROVAL_STATE.ACTIVATION_ELIGIBLE) {
        return refuse(RECORD_REFUSAL.STATE_NOT_ELIGIBLE);
    }

    // ---- THE SNAPSHOT AND ITS DIGEST ----
    if (snapshot === null || typeof snapshot !== "object" ||
        !Object.isFrozen(snapshot)) {
        return refuse(RECORD_REFUSAL.SNAPSHOT_MALFORMED);
    }

    if (carriesForbiddenField(snapshot) !== null) {
        return refuse(RECORD_REFUSAL.CARRIES_SECRET);
    }

    if (typeof snapshotDigest !== "string" ||
        !SHA256_SHAPE.test(snapshotDigest)) {
        return refuse(RECORD_REFUSAL.SNAPSHOT_MALFORMED);
    }

    // ---- PHASE 2: BOUND TO THE EXACT EVIDENCE ----
    const evidenceIdentities = own(
        approvalResult, "evidenceIdentities");

    const evidenceSetIdentity = evidenceSetIdentityFor(
        evidenceIdentities);

    if (evidenceSetIdentity === null) {
        return refuse(RECORD_REFUSAL.EVIDENCE_MALFORMED);
    }

    // The snapshot must be about the SAME evidence as the result.
    // Two objects each internally consistent and describing
    // different evidence is the failure this catches, and it is
    // the one a refactor introduces.
    if (own(snapshot, "evidenceSetIdentity") !==
        evidenceSetIdentity) {
        return refuse(RECORD_REFUSAL.EVIDENCE_MISMATCH);
    }

    const provenanceSummary = provenanceSummaryFor(
        provenanceCounts);

    if (provenanceSummary === null) {
        return refuse(RECORD_REFUSAL.PROVENANCE_MALFORMED);
    }

    // ---- PHASE 10: THE TIMESTAMP ----
    if (!isIsoInstant(approvedAt)) {
        return refuse(RECORD_REFUSAL.TIMESTAMP_MALFORMED);
    }

    if (!isIsoInstant(now)) {
        return refuse(RECORD_REFUSAL.TIMESTAMP_MALFORMED);
    }

    if (Date.parse(approvedAt) > Date.parse(now)) {
        return refuse(RECORD_REFUSAL.TIMESTAMP_IN_FUTURE);
    }

    // ---- THE CHAIN LINK ----
    if (typeof previousHash !== "string" ||
        !SHA256_SHAPE.test(previousHash)) {
        return refuse(RECORD_REFUSAL.PREVIOUS_HASH_MALFORMED);
    }

    // ---- PHASE 12: SUPERSESSION POINTS SOMEWHERE ----
    if (TERMINAL_EVENTS.includes(event)) {

        if (typeof supersedesRecordId !== "string" ||
            !SHA256_SHAPE.test(supersedesRecordId)) {
            return refuse(RECORD_REFUSAL.SUPERSEDES_REQUIRED);
        }

    } else if (supersedesRecordId !== null) {

        // An APPROVED record superseding something is a caller
        // conflating two events. The second one is its own row.
        return refuse(RECORD_REFUSAL.SUPERSEDES_FORBIDDEN);

    }

    // ---- PHASE 6: AND SOMEBODY AUTHORIZED IT ----
    const authorized = authorizeApprovalWrite(authorityRequest, {
        grantedAuthorities,
        derivedEnvironment: environment
    });

    if (!authorized.authorized) {
        return refuse(RECORD_REFUSAL.NOT_AUTHORIZED);
    }

    const recordId = approvalOperationIdentity({
        environment,
        asset: APPROVAL_ASSET,
        network,
        provider,
        direction,
        event,
        evidenceSetIdentity
    });

    if (recordId === null) {
        return refuse(RECORD_REFUSAL.MALFORMED);
    }

    const subjectIdentity = subjectIdentityFor(
        network, provider, direction);

    if (subjectIdentity === null) {
        return refuse(RECORD_REFUSAL.SUBJECT_MALFORMED);
    }

    const body = {
        schemaVersion: AUDIT_SCHEMA_VERSION,
        recordId,
        environment,
        subjectType: SUBJECT_TYPE.NETWORK_PROVIDER_DIRECTION,
        subjectIdentity,
        asset: APPROVAL_ASSET,
        network,
        provider,
        direction,
        event,
        approvalState,
        evidenceSetIdentity,
        evidenceDigest: snapshotDigest,
        provenanceSummary,
        authorityIdentity: authorized.authorityIdentity,
        authorityCapability: REQUIRED_APPROVAL_AUTHORITY,
        approvedAt,
        supersedesRecordId,
        previousHash
    };

    return Object.freeze({
        valid: true,
        reason: null,
        record: Object.freeze({
            ...body,
            recordHash: recordHashFor(body)
        })
    });

}


// ============================================================
// PHASE 13 - VERIFICATION
// ============================================================

/**
 * Checks one record against itself.
 *
 * Recomputes the digest from the record's own fields and
 * compares. Also re-derives the identity, because an identity
 * that is merely STORED is an identity a writer chose - CP224's
 * "derived, not declared".
 */
export function verifyRecord(record) {

    if (record === null || typeof record !== "object") {
        return AUDIT_INTEGRITY.INVALID_RECORD;
    }

    if (own(record, "schemaVersion") !== AUDIT_SCHEMA_VERSION) {
        return AUDIT_INTEGRITY.SCHEMA_MISMATCH;
    }

    const stored = own(record, "recordHash");

    if (typeof stored !== "string" || !SHA256_SHAPE.test(stored)) {
        return AUDIT_INTEGRITY.MISSING_HASH;
    }

    if (recordHashFor(record) !== stored) {
        return AUDIT_INTEGRITY.INVALID_RECORD;
    }

    const derived = approvalOperationIdentity({
        environment: own(record, "environment"),
        asset: own(record, "asset"),
        network: own(record, "network"),
        provider: own(record, "provider"),
        direction: own(record, "direction"),
        event: own(record, "event"),
        evidenceSetIdentity: own(record, "evidenceSetIdentity")
    });

    if (derived === null || derived !== own(record, "recordId")) {
        return AUDIT_INTEGRITY.INVALID_IDENTITY;
    }

    return AUDIT_INTEGRITY.VALID;

}


/**
 * Checks a whole chain, in order.
 *
 * Detects, separately: an edited record, a wrong previous-hash,
 * a reordered chain, a truncated chain, a duplicated record and
 * a schema mismatch. Each gets its own failure entry so a reader
 * is told which of those happened rather than "corrupt".
 *
 * ---- A DELETED RECORD IS A BROKEN LINK ----
 *
 * There is no separate "missing" check and none is needed:
 * removing a record from the middle leaves the next record's
 * previousHash pointing at a hash no longer present, which is
 * INVALID_CHAIN. Truncating the END is the one deletion a chain
 * cannot see by itself, which is why the store also records the
 * head - see ApprovalAuditStore.
 *
 * @returns {object} frozen { status, failures, head }
 */
export function verifyChain(records) {

    if (!Array.isArray(records)) {
        return Object.freeze({
            status: AUDIT_INTEGRITY.INVALID_CHAIN,
            failures: Object.freeze([]),
            head: null
        });
    }

    if (records.length === 0) {
        return Object.freeze({
            status: AUDIT_INTEGRITY.EMPTY,
            failures: Object.freeze([]),
            head: GENESIS_HASH
        });
    }

    const failures = [];
    const seen = new Set();

    let previousHash = GENESIS_HASH;
    let status = AUDIT_INTEGRITY.VALID;

    const fail = (index, recordId, reason) => {
        failures.push({ index, recordId, reason });
        // The first failure sets the status; a later one does not
        // overwrite it with something less specific.
        if (status === AUDIT_INTEGRITY.VALID) {
            status = reason;
        }
    };

    for (let i = 0; i < records.length; i += 1) {

        const record = records[i];
        const recordId = own(record, "recordId") || null;

        const selfCheck = verifyRecord(record);

        if (selfCheck !== AUDIT_INTEGRITY.VALID) {
            fail(i, recordId, selfCheck);
        }

        if (own(record, "previousHash") !== previousHash) {
            fail(i, recordId, AUDIT_INTEGRITY.INVALID_CHAIN);
        }

        if (seen.has(recordId)) {
            fail(i, recordId, AUDIT_INTEGRITY.DUPLICATE_IDENTITY);
        }

        seen.add(recordId);

        previousHash = own(record, "recordHash");

    }

    return Object.freeze({
        status,
        failures: Object.freeze(failures),
        head: typeof previousHash === "string"
            ? previousHash : null
    });

}


// ============================================================
// PHASE 12 - CURRENT STATE, DERIVED FROM HISTORY
// ============================================================

/**
 * What is the approval state of each subject, given the history?
 *
 * ---- DERIVED, NEVER STORED ----
 *
 * There is no `is_current` column and no status to update,
 * because a column like that is a thing somebody edits. The
 * answer is a fold over immutable events: an APPROVED row makes
 * a subject approved, and any terminal event for that subject
 * ends it. The original row is still there afterwards, exactly
 * as written.
 *
 * Corrupt history yields no state at all. PHASE 13: a reader
 * must not be handed an answer computed from records that failed
 * verification.
 *
 * @returns {object} frozen { integrity, subjects }
 */
export function deriveCurrentApprovals(records) {

    const verified = verifyChain(records);

    if (verified.status !== AUDIT_INTEGRITY.VALID &&
        verified.status !== AUDIT_INTEGRITY.EMPTY) {
        return Object.freeze({
            integrity: AUDIT_INTEGRITY.AUDIT_INTEGRITY_FAILURE,
            detail: verified.status,
            subjects: Object.freeze({})
        });
    }

    const subjects = {};

    for (const record of records) {

        const subject = own(record, "subjectIdentity");
        const event = own(record, "event");

        if (event === APPROVAL_EVENT.APPROVED) {
            subjects[subject] = Object.freeze({
                approved: true,
                recordId: own(record, "recordId"),
                direction: own(record, "direction"),
                network: own(record, "network"),
                provider: own(record, "provider"),
                approvedAt: own(record, "approvedAt"),
                endedBy: null
            });
            continue;
        }

        if (TERMINAL_EVENTS.includes(event) &&
            own(subjects, subject) !== undefined) {
            subjects[subject] = Object.freeze({
                ...subjects[subject],
                approved: false,
                endedBy: event
            });
        }

    }

    return Object.freeze({
        integrity: verified.status,
        detail: null,
        subjects: Object.freeze(subjects)
    });

}


// ============================================================
// PHASE 8 - DIRECTION SEPARATION
// ============================================================

/**
 * Is this subject approved for this direction?
 *
 * ---- ONE DIRECTION SAYS NOTHING ABOUT THE OTHER ----
 *
 * The direction is in the subject identity, so a deposit
 * approval and a payout approval are different subjects with
 * different records and different hashes. There is no code path
 * by which one could answer for the other - and the suite mutates
 * across the boundary to show it.
 *
 * Withdrawal RESERVATION is outside this entirely. CP179 made
 * reservation independent of the payout rail deliberately,
 * because gating it would strand balances, and an approval
 * record does not change that.
 */
export function isApprovedFor(state, {
    network = null,
    provider = null,
    direction = null
} = {}) {

    if (state === null || typeof state !== "object") {
        return false;
    }

    if (state.integrity !== AUDIT_INTEGRITY.VALID) {
        return false;
    }

    const subject = subjectIdentityFor(network, provider, direction);

    if (subject === null) {
        return false;
    }

    const entry = own(state.subjects, subject);

    return entry !== undefined && entry.approved === true;

}


export default buildAuditRecord;

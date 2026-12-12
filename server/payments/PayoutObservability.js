import {
    WITHDRAWAL_STATE,
    TRANSITION_ACTOR
} from "./WithdrawalStateMachine.js";

// ============================================================
// PAYOUT OBSERVABILITY - WHAT HAPPENED, NEVER WHAT SHOULD
// ============================================================
//
// CP186. The operational record of a payout's life, so that when
// a rail eventually exists there is something to read at 3am
// other than a wallet balance and a guess.
//
// ---- OBSERVABILITY IS NOT ACCOUNTING ----
//
// An event is a note that something was seen. It is not a
// transaction, not a ledger row, not a state, and not permission
// for any of those. wallet_transactions remains the only record
// of money that moved; WithdrawalStateMachine remains the only
// authority on what may move where; WithdrawalSettlementService
// remains the only thing that moves it.
//
// If an event and the withdrawals table ever disagree, the table
// is right and the event is a bug in this file.
//
// ---- IT CANNOT MOVE MONEY ----
//
// This module is pure. No database, no pool, no network, no
// credential, no environment read, no timer, no filesystem.
// Every function takes values and returns values. It cannot move
// money because it cannot reach anything that holds any.
//
// ---- IT DEFINES NO SECOND STATE MACHINE ----
//
// WITHDRAWAL_STATE and TRANSITION_ACTOR are IMPORTED, not
// restated, so the two vocabularies cannot drift. The event types
// below are named FOR those states; they do not add any.
//
// ---- WHY A SEVERITY IS NOT A TRIGGER ----
//
// A CRITICAL discrepancy is a loud note. It does not refund,
// settle, cancel, or mark anything PAID or FAILED, and there is
// no function here that could. Automatic money movement on a
// detector's opinion is how a false positive becomes a double
// payment - and LedgerReconciliation's own header records that
// it runs without locks precisely because a false positive is
// the acceptable failure mode for a detector.

/**
 * The twelve observations. Nothing else is an event.
 *
 * Named for the states and operations that already exist. There
 * is no event here for a transition the state machine does not
 * define, and adding one would be inventing a financial state in
 * the one file that is forbidden to have an opinion about them.
 */
export const PAYOUT_EVENT = Object.freeze({
    WITHDRAWAL_RESERVED: "WITHDRAWAL_RESERVED",
    WITHDRAWAL_CANCELLED: "WITHDRAWAL_CANCELLED",
    PAYOUT_SUBMITTING: "PAYOUT_SUBMITTING",
    PAYOUT_SUBMITTED: "PAYOUT_SUBMITTED",
    PAYOUT_LOOKUP: "PAYOUT_LOOKUP",
    PAYOUT_PAID: "PAYOUT_PAID",
    PAYOUT_FAILED: "PAYOUT_FAILED",
    PAYOUT_REVIEW_REQUIRED: "PAYOUT_REVIEW_REQUIRED",
    PAYOUT_RECOVERY_ATTEMPT: "PAYOUT_RECOVERY_ATTEMPT",
    PAYOUT_RECOVERY_EXHAUSTED: "PAYOUT_RECOVERY_EXHAUSTED",
    RECONCILIATION_DISCREPANCY: "RECONCILIATION_DISCREPANCY",
    RECONCILIATION_RESOLVED: "RECONCILIATION_RESOLVED"
});

/**
 * Who caused the observation.
 *
 * ---- THE THREE THAT TRANSITION ARE IMPORTED ----
 * OWNER, WORKER and OPERATOR are TRANSITION_ACTOR's own strings,
 * referenced rather than copied. A user cancelling is OWNER
 * because that is what the state machine calls them; renaming it
 * USER here would give one actor two names and guarantee that a
 * future query misses half its rows.
 *
 * ---- THE TWO THAT CANNOT ----
 * PROVIDER and SYSTEM are OBSERVATION-ONLY. A rail never performs
 * a transition - it supplies evidence, and the settlement service
 * decides - and SYSTEM is for observations no actor caused, such
 * as a reconciliation sweep's findings. Neither appears in
 * TRANSITION_ACTOR, and OBSERVATION_ONLY_ACTORS below states that
 * so a test can prove it.
 */
export const EVENT_ACTOR = Object.freeze({
    OWNER: TRANSITION_ACTOR.OWNER,
    WORKER: TRANSITION_ACTOR.WORKER,
    OPERATOR: TRANSITION_ACTOR.OPERATOR,
    PROVIDER: "PROVIDER",
    SYSTEM: "SYSTEM"
});

/** Actors that may observe but may never transition. */
export const OBSERVATION_ONLY_ACTORS = Object.freeze([
    EVENT_ACTOR.PROVIDER,
    EVENT_ACTOR.SYSTEM
]);

/** Operational loudness. Never an instruction. */
export const DISCREPANCY_SEVERITY = Object.freeze({
    INFO: "INFO",
    WARNING: "WARNING",
    CRITICAL: "CRITICAL"
});

/** Where a discrepancy is in a human's workflow. */
export const DISCREPANCY_STATUS = Object.freeze({
    OPEN: "OPEN",
    ACKNOWLEDGED: "ACKNOWLEDGED",
    RESOLVED: "RESOLVED"
});

/**
 * Only a human closes a discrepancy.
 *
 * ---- AND NO HUMAN CAN REACH THIS YET ----
 * There is no admin role in this codebase.
 * tournament.routes.js refuses to invent one, CP180.4.1 refused
 * again for withdrawal review, and this refuses a third time.
 * OPERATOR is named so the model can say which action would need
 * one, rather than leaving it apparently open - the same reason
 * TRANSITION_ACTOR names it.
 *
 * The operator HTTP surface is an unresolved boundary, recorded
 * in the CP186 document. Nothing here creates one.
 */
export const DISCREPANCY_RESOLVER = Object.freeze([
    EVENT_ACTOR.OPERATOR
]);

/**
 * ISO-8601, UTC, millisecond precision, Z suffix.
 *
 * The same format CP185's contract uses, for the same reason: a
 * number cannot say whether it is seconds or milliseconds, and an
 * operational record read across timezones during an incident is
 * the worst place to find out.
 */
export const TIMESTAMP_FORMAT = "ISO-8601 UTC, e.g. " +
    "2026-01-31T12:00:00.000Z";

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const nonEmpty = (value) =>
    typeof value === "string" && value.trim() !== "";

const isTimestamp = (value) =>
    typeof value === "string" && ISO_UTC.test(value) &&
    !Number.isNaN(Date.parse(value));

/** The fields an event may carry. Exactly these. */
export const EVENT_FIELDS = Object.freeze([
    "eventId",
    "eventType",
    "occurredAt",
    "withdrawalId",
    "userId",
    "previousState",
    "nextState",
    "actor",
    "provider",
    "providerReference",
    "providerTxId",
    "attemptCount",
    "correlationId",
    "metadata"
]);

/** The fields a discrepancy may carry. Exactly these. */
export const DISCREPANCY_FIELDS = Object.freeze([
    "discrepancyId",
    "discrepancyType",
    "withdrawalId",
    "userId",
    "detectedAt",
    "expected",
    "observed",
    "severity",
    "status",
    "source",
    "correlationId",
    "metadata"
]);

// ============================================================
// METADATA - BOUNDED, AND SWEPT FOR THINGS THAT MUST NOT BE HERE
// ============================================================
//
// An event ends up in a log, an alert, a screenshot in a ticket,
// and eventually a support conversation. Everything below is a
// category that has no business making that journey.

/** Bounds. An event is a note, not a document. */
export const METADATA_LIMITS = Object.freeze({
    MAX_KEYS: 8,
    MAX_KEY_LENGTH: 40,
    MAX_VALUE_LENGTH: 200
});

/**
 * Key names that are refused outright.
 *
 * Whole-word matching on the KEY, not a substring sweep over
 * prose: "attemptCount" must not be refused for containing
 * "count", and a comment explaining why tokens are dangerous
 * must not be mistaken for a token. This list is applied to the
 * keys of a constructed metadata object and to nothing else.
 */
const FORBIDDEN_KEY = new Map([
    // Credentials and authentication
    ["apikey", true], ["api_key", true], ["key", true],
    ["secret", true], ["password", true], ["passphrase", true],
    ["token", true], ["accesstoken", true], ["access_token", true],
    ["refreshtoken", true], ["refresh_token", true],
    ["bearer", true], ["authorization", true], ["auth", true],
    ["privatekey", true], ["private_key", true],
    ["mnemonic", true], ["seed", true], ["seedphrase", true],
    ["signature", true], ["credential", true],

    // Raw provider payloads
    ["raw", true], ["rawresponse", true], ["raw_response", true],
    ["payload", true], ["body", true], ["response", true],
    ["request", true],

    // Destination detail. The REFERENCE is a first-class field;
    // the address is what migration 013 put in its own table so
    // it would live in exactly one place.
    ["address", true], ["destination", true], ["memo", true],
    ["tag", true], ["iban", true], ["account", true],

    // Wallet balances. expected/observed on a DISCREPANCY are
    // first-class and sanctioned - a mismatch cannot be described
    // without them. A balance in generic metadata is a leak.
    ["balance", true], ["available", true], ["locked", true],
    ["availablebalance", true], ["available_balance", true],
    ["lockedbalance", true], ["locked_balance", true],
    ["amount", true]
]);

/**
 * Values that look like a secret or an address regardless of the
 * key they arrived under.
 *
 * Belt and braces: a caller who names the key "note" and puts a
 * private key in it defeats the key list, and this is what
 * catches them.
 */
const FORBIDDEN_VALUE = [
    // Long hex - private keys, and EVM-shaped addresses
    /\b0x[0-9a-fA-F]{40,}\b/,
    /\b[0-9a-fA-F]{64,}\b/,
    // Authorization headers
    /\bbearer\s+\S+/i,
    /\bbasic\s+[A-Za-z0-9+/=]{16,}/i,
    // JSON Web Tokens
    /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\./,
    // Anything announcing itself
    /-----BEGIN [A-Z ]*PRIVATE KEY-----/,

    // ================================================
    // CP196: FOUR SHAPES THIS SWEEP USED TO LET THROUGH
    // ================================================
    //
    // CP195 states the guarantee as "reject secrets; reject
    // destination addresses". CP196 tested that claim against
    // real payloads and found the six patterns above are
    // narrower than the sentence: an API key, a webhook signing
    // secret, a TRON address and a bare seed phrase were all
    // ACCEPTED into an operator note, which is durable and
    // readable by every other operator.
    //
    // Reachable only by an authorized RECONCILIATION_OPERATOR -
    // of which production currently has zero - and it moves no
    // money and grants no authority. The realistic path is an
    // accidental paste out of a terminal, not an attack. It is
    // still a stated guarantee that did not hold.
    //
    // ---- THE FALSE-POSITIVE BUDGET IS THE HARD PART ----
    //
    // A sweep that refuses a legitimate note is worse than one
    // slightly too narrow: an operator who cannot record what
    // they found stops recording anything. Every pattern below
    // is therefore anchored on a shape that does not occur in
    // English prose, and ReconciliationReviewServiceTest runs a
    // corpus of real-sounding notes against them.

    // ---- VENDOR KEY PREFIXES ----
    //
    // These announce themselves as loudly as a PEM header does.
    // Matching the PREFIX plus a length floor means no ordinary
    // word can reach them.
    /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}/i,
    /\bwhsec_[A-Za-z0-9]{16,}/i,
    /\bxox[baprs]-[A-Za-z0-9-]{10,}/i,
    /\bgh[pousr]_[A-Za-z0-9]{20,}/,
    /\bAKIA[0-9A-Z]{16}\b/,
    /\bAIza[0-9A-Za-z_-]{35}\b/,

    // ---- A SECRET BEING ASSIGNED TO SOMETHING ----
    //
    // `password=...`, `api_key: ...`, `token = ...`. The NAME
    // alone is deliberately not enough - "the token was valid"
    // is a sentence an operator may legitimately write, and it
    // has no assignment and no value after it. What is refused
    // is a secret-shaped NAME followed by a separator and a
    // non-trivial VALUE.
    /\b(?:password|passwd|pwd|secret|api[_-]?key|apikey|auth[_-]?token|access[_-]?token|private[_-]?key|seed[_-]?phrase|mnemonic)\s*[:=]\s*\S{6,}/i,

    // ---- TRON-SHAPED ADDRESS ----
    //
    // Base58, 34 characters, always leading T. The EVM pattern
    // above covers 0x-shaped chains and this covers the other
    // family a USDT payout could ever be aimed at - which
    // matters precisely BECAUSE no network has been selected, so
    // a destination pasted into a note could be either.
    //
    // 33 base58 characters with no break cannot occur in prose.
    /\bT[1-9A-HJ-NP-Za-km-z]{33}\b/,

    // ---- A BARE RECOVERY PHRASE IS *NOT* DETECTED HERE ----
    //
    // CP196 wrote this pattern, measured it, and REMOVED it. The
    // attempt and its result are recorded because the next
    // person to notice the gap will reach for the same idea.
    //
    // The shape of a BIP39 phrase is 12/15/18/21/24 short
    // lowercase words. So is:
    //
    //     "checked the ledger against escrow records before
    //      marking this issue resolved today"
    //
    // Anchored at both ends the pattern refused that legitimate
    // note, AND still missed a 24-word phrase - because
    // normalizeReviewNote hands this function a 200-character
    // slice, so a long phrase is never the WHOLE value and the
    // anchors never match. Too broad and too narrow at once.
    //
    // A rule that bounces an operator's real note is worse than
    // the gap it closes: an operator whose notes keep being
    // refused stops writing notes, and the audit trail loses
    // more than the sweep gained.
    //
    // What actually separates a recovery phrase from English is
    // the BIP39 WORDLIST, not the shape. Checking against 2048
    // words is a defensible change and it is not a regex - it
    // needs its own review, its own test corpus and a decision
    // about which languages' wordlists to carry.
    //
    // The ANNOUNCED case is still caught by the assignment
    // pattern above: `mnemonic=`, `seed_phrase=`, `private_key=`.
    // A phrase pasted with no label is the residual gap, and
    // CP196 records it as a finding rather than shipping a
    // detector that cannot be made correct.
];

/** Codes a metadata refusal reports. */
export const OBSERVABILITY_ERROR = Object.freeze({
    INVALID_EVENT: "INVALID_EVENT",
    INVALID_DISCREPANCY: "INVALID_DISCREPANCY",
    UNKNOWN_FIELD: "UNKNOWN_FIELD",
    FORBIDDEN_METADATA: "FORBIDDEN_METADATA",
    METADATA_TOO_LARGE: "METADATA_TOO_LARGE"
});

/**
 * Is this metadata safe to carry?
 *
 * @returns {{ok: boolean, reason?: string, key?: string}}
 */
export function checkMetadata(metadata) {

    if (metadata === undefined || metadata === null) {
        return { ok: true };
    }

    if (typeof metadata !== "object" || Array.isArray(metadata)) {
        return {
            ok: false,
            reason: OBSERVABILITY_ERROR.FORBIDDEN_METADATA
        };
    }

    const keys = Object.keys(metadata);

    if (keys.length > METADATA_LIMITS.MAX_KEYS) {
        return {
            ok: false,
            reason: OBSERVABILITY_ERROR.METADATA_TOO_LARGE
        };
    }

    for (const key of keys) {

        if (key.length > METADATA_LIMITS.MAX_KEY_LENGTH) {
            return {
                ok: false,
                reason: OBSERVABILITY_ERROR.METADATA_TOO_LARGE,
                key
            };
        }

        if (FORBIDDEN_KEY.get(key.toLowerCase()) === true) {
            return {
                ok: false,
                reason: OBSERVABILITY_ERROR.FORBIDDEN_METADATA,
                key
            };
        }

        const value = metadata[key];

        // Only scalars. A nested object is an unbounded document
        // wearing a small name, and it is where a raw provider
        // payload would arrive.
        if (value !== null &&
            !["string", "number", "boolean"].includes(
                typeof value)) {

            return {
                ok: false,
                reason: OBSERVABILITY_ERROR.FORBIDDEN_METADATA,
                key
            };

        }

        if (typeof value === "string") {

            if (value.length > METADATA_LIMITS.MAX_VALUE_LENGTH) {
                return {
                    ok: false,
                    reason: OBSERVABILITY_ERROR.METADATA_TOO_LARGE,
                    key
                };
            }

            if (FORBIDDEN_VALUE.some((bad) => bad.test(value))) {
                return {
                    ok: false,
                    reason: OBSERVABILITY_ERROR.FORBIDDEN_METADATA,
                    key
                };
            }

        }

    }

    return { ok: true };

}

// ============================================================
// EVENT IDENTITY - DETERMINISTIC, AND NOT THE OPERATION IDENTITY
// ============================================================
//
// ---- TWO IDENTITIES, AND THEY ARE NOT THE SAME ONE ----
//
//   withdrawals.id  is the PAYOUT OPERATION identity. One per
//                   withdrawal, forever (migration 012 section
//                   6). CP185 locked it and nothing here adds a
//                   second.
//
//   eventId         is an OBSERVATION identity. Many per
//                   withdrawal, because a withdrawal is observed
//                   many times.
//
// An eventId contains a withdrawalId; it does not replace one,
// and no consumer may parse one out of the other as a shortcut.
//
// ---- WHY NOT randomUUID() ----
//
// Because the same logical observation can be emitted twice. A
// process dies after recording "attempt 4" and before committing
// whatever came next; the sweep runs again; attempt 4 is observed
// a second time. With a random id that is two rows and an
// operator counting attempts gets five. With a deterministic id
// it is the same row, and a sink can drop the duplicate without
// knowing anything about payouts.
//
// Date.now() has the same defect for the same reason.

/**
 * What makes one observation of a type distinct from the next.
 *
 * Most events happen once per withdrawal, so the id is the type
 * and the withdrawal. The recovery events happen once per
 * ATTEMPT, so the attempt number is what separates them - and it
 * is a number the database already holds, not one this module
 * invents.
 */
const ATTEMPT_SCOPED = new Map([
    [PAYOUT_EVENT.PAYOUT_LOOKUP, true],
    [PAYOUT_EVENT.PAYOUT_RECOVERY_ATTEMPT, true],
    [PAYOUT_EVENT.PAYOUT_SUBMITTING, true]
]);

/**
 * The deterministic identity of a logical observation.
 *
 * Stable across restarts, across processes, and across two
 * sweeps that see the same thing.
 *
 * @param {object} input
 * @returns {string|null} null when the input cannot name an event
 */
export function eventIdFor(input) {

    if (!input || typeof input !== "object") {
        return null;
    }

    const { eventType, withdrawalId, attemptCount } = input;

    if (!Object.values(PAYOUT_EVENT).includes(eventType) ||
        !nonEmpty(withdrawalId)) {
        return null;
    }

    const base = `withdrawal::${withdrawalId}::${eventType}`;

    if (ATTEMPT_SCOPED.get(eventType) === true) {

        // A missing attempt count would collapse every attempt
        // into one id, which is the failure this scoping exists
        // to prevent. It is refused rather than defaulted.
        if (!Number.isInteger(attemptCount) || attemptCount < 0) {
            return null;
        }

        return `${base}::${attemptCount}`;

    }

    return base;

}

/**
 * Builds a normalized, frozen event - or refuses.
 *
 * Pure. Refusals are returned values, matching every other
 * service in this repository.
 *
 * @returns {{valid: boolean, reason?: string, key?: string,
 *            event?: object}}
 */
export function buildPayoutEvent(input) {

    if (!input || typeof input !== "object" ||
        Array.isArray(input)) {
        return {
            valid: false,
            reason: OBSERVABILITY_ERROR.INVALID_EVENT
        };
    }

    // ---- UNKNOWN FIELDS ARE REFUSED, NOT DROPPED ----
    //
    // Dropping would let a caller believe a field was carried.
    // Refusing means a new field is a deliberate edit to
    // EVENT_FIELDS, reviewed, rather than something that appeared.
    const unknown = Object.keys(input)
        .filter((key) => !EVENT_FIELDS.includes(key));

    if (unknown.length > 0) {
        return {
            valid: false,
            reason: OBSERVABILITY_ERROR.UNKNOWN_FIELD,
            key: unknown[0]
        };
    }

    if (!Object.values(PAYOUT_EVENT).includes(input.eventType)) {
        return {
            valid: false,
            reason: OBSERVABILITY_ERROR.INVALID_EVENT
        };
    }

    // withdrawalId IS the payout operation identity. A UUID
    // because that is what the column is.
    if (typeof input.withdrawalId !== "string" ||
        !UUID_SHAPE.test(input.withdrawalId)) {
        return {
            valid: false,
            reason: OBSERVABILITY_ERROR.INVALID_EVENT
        };
    }

    if (!isTimestamp(input.occurredAt)) {
        return {
            valid: false,
            reason: OBSERVABILITY_ERROR.INVALID_EVENT
        };
    }

    if (!Object.values(EVENT_ACTOR).includes(input.actor)) {
        return {
            valid: false,
            reason: OBSERVABILITY_ERROR.INVALID_EVENT
        };
    }

    // States, when present, must be states the machine defines.
    // An event naming a state nobody can be in is a lie that
    // would survive in a log forever.
    for (const field of ["previousState", "nextState"]) {

        const value = input[field];

        if (value !== undefined && value !== null &&
            !Object.values(WITHDRAWAL_STATE).includes(value)) {

            return {
                valid: false,
                reason: OBSERVABILITY_ERROR.INVALID_EVENT
            };

        }

    }

    if (input.userId !== undefined && input.userId !== null &&
        (typeof input.userId !== "string" ||
            !UUID_SHAPE.test(input.userId))) {
        return {
            valid: false,
            reason: OBSERVABILITY_ERROR.INVALID_EVENT
        };
    }

    if (input.attemptCount !== undefined &&
        input.attemptCount !== null &&
        (!Number.isInteger(input.attemptCount) ||
            input.attemptCount < 0)) {
        return {
            valid: false,
            reason: OBSERVABILITY_ERROR.INVALID_EVENT
        };
    }

    const metadata = checkMetadata(input.metadata);

    if (!metadata.ok) {
        return {
            valid: false,
            reason: metadata.reason,
            key: metadata.key
        };
    }

    const eventId = input.eventId ||
        eventIdFor({
            eventType: input.eventType,
            withdrawalId: input.withdrawalId,
            attemptCount: input.attemptCount
        });

    if (!nonEmpty(eventId)) {
        return {
            valid: false,
            reason: OBSERVABILITY_ERROR.INVALID_EVENT
        };
    }

    const optional = (value) =>
        value === undefined ? null : value;

    return {
        valid: true,
        event: Object.freeze({
            eventId,
            eventType: input.eventType,
            occurredAt: input.occurredAt,
            withdrawalId: input.withdrawalId,
            userId: optional(input.userId),
            previousState: optional(input.previousState),
            nextState: optional(input.nextState),
            actor: input.actor,
            provider: optional(input.provider),
            providerReference: optional(input.providerReference),
            providerTxId: optional(input.providerTxId),
            attemptCount: optional(input.attemptCount),
            correlationId: optional(input.correlationId),
            metadata: Object.freeze({ ...(input.metadata || {}) })
        })
    };

}

// ============================================================
// DISCREPANCIES
// ============================================================

/**
 * How loud is each thing the reconciler can detect?
 *
 * A Map, total over RECONCILIATION_CODES, and keyed on that
 * object's own strings so a new code cannot be added there
 * without this failing to classify it.
 *
 * ---- SEVERITY IS DESCRIPTIVE ----
 * CRITICAL means "wake someone". It does not mean refund, settle,
 * cancel, or mark anything. Nothing in this module can do those,
 * and severityFor returns a string.
 */
// ---- WHY THESE ARE LITERALS AND NOT AN IMPORT ----
//
// The obvious form is to import RECONCILIATION_CODES from
// LedgerReconciliation.js, keeping one vocabulary. It is the
// wrong form HERE, for a reason this repository has been bitten
// by before: LedgerReconciliation.js imports `pool` from
// config/database.js, which BUILDS A POOL AT MODULE LOAD. CP179.1
// is the checkpoint that learned what import-time database
// construction costs.
//
// Importing it would make this module - which advertises itself
// as pure, and which a test may load before redirecting to a
// scratch database - transitively open a connection pool against
// whatever DB_NAME happened to be set. A file that claims to
// touch no database must not reach one by transitivity either.
//
// So the strings are written out, and the SINGLE VOCABULARY is
// enforced where enforcing it is free: PayoutObservabilityTest
// imports RECONCILIATION_CODES and asserts this map is TOTAL and
// EXACT over it. Adding a sixth code there turns that test red.
const SEVERITY_BY_CODE = new Map([
    // A balance disagreeing with its own ledger is the loudest
    // thing this system can say about itself.
    ["AVAILABLE_MISMATCH", DISCREPANCY_SEVERITY.CRITICAL],
    ["LOCKED_MISMATCH", DISCREPANCY_SEVERITY.CRITICAL],
    ["MALFORMED_LEDGER_ROW", DISCREPANCY_SEVERITY.CRITICAL],
    ["LEDGER_CHAIN_BREAK", DISCREPANCY_SEVERITY.CRITICAL],

    // Rows for a wallet that is gone. Real, and not a live
    // money-safety incident in the way the four above are.
    ["ORPHAN_LEDGER_ROWS", DISCREPANCY_SEVERITY.WARNING]
]);

/** The codes this module classifies. Asserted against the real
 *  RECONCILIATION_CODES by the test, not by an import. */
export const CLASSIFIED_DISCREPANCY_TYPES = Object.freeze(
    [...SEVERITY_BY_CODE.keys()]);

/**
 * @param {string} code a RECONCILIATION_CODES value
 * @returns {string} a DISCREPANCY_SEVERITY. An unrecognised code
 *   is CRITICAL, not INFO: a finding nobody has classified is the
 *   last thing that should be quiet.
 */
export function severityFor(code) {
    return SEVERITY_BY_CODE.get(code) ||
        DISCREPANCY_SEVERITY.CRITICAL;
}

/** Deterministic identity for a logical discrepancy. */
export function discrepancyIdFor(input) {

    if (!input || typeof input !== "object") {
        return null;
    }

    const { discrepancyType, userId, withdrawalId } = input;

    if (!nonEmpty(discrepancyType)) {
        return null;
    }

    const subject = nonEmpty(withdrawalId)
        ? `withdrawal::${withdrawalId}`
        : nonEmpty(userId) ? `wallet::${userId}` : null;

    return subject
        ? `discrepancy::${subject}::${discrepancyType}`
        : null;

}

/**
 * Builds a normalized, frozen discrepancy - or refuses.
 *
 * ---- expected AND observed ARE SANCTIONED, metadata IS NOT ----
 * A mismatch cannot be described without the two figures that
 * mismatch, so they are first-class fields. That is not licence
 * to put balances in metadata, and checkMetadata still refuses
 * them there.
 */
export function buildDiscrepancy(input) {

    if (!input || typeof input !== "object" ||
        Array.isArray(input)) {
        return {
            valid: false,
            reason: OBSERVABILITY_ERROR.INVALID_DISCREPANCY
        };
    }

    const unknown = Object.keys(input)
        .filter((key) => !DISCREPANCY_FIELDS.includes(key));

    if (unknown.length > 0) {
        return {
            valid: false,
            reason: OBSERVABILITY_ERROR.UNKNOWN_FIELD,
            key: unknown[0]
        };
    }

    if (!nonEmpty(input.discrepancyType) ||
        !isTimestamp(input.detectedAt) ||
        !nonEmpty(input.source)) {
        return {
            valid: false,
            reason: OBSERVABILITY_ERROR.INVALID_DISCREPANCY
        };
    }

    const severity = input.severity ||
        severityFor(input.discrepancyType);

    if (!Object.values(DISCREPANCY_SEVERITY).includes(severity)) {
        return {
            valid: false,
            reason: OBSERVABILITY_ERROR.INVALID_DISCREPANCY
        };
    }

    const status = input.status || DISCREPANCY_STATUS.OPEN;

    if (!Object.values(DISCREPANCY_STATUS).includes(status)) {
        return {
            valid: false,
            reason: OBSERVABILITY_ERROR.INVALID_DISCREPANCY
        };
    }

    const metadata = checkMetadata(input.metadata);

    if (!metadata.ok) {
        return {
            valid: false,
            reason: metadata.reason,
            key: metadata.key
        };
    }

    const discrepancyId = input.discrepancyId ||
        discrepancyIdFor(input);

    if (!nonEmpty(discrepancyId)) {
        return {
            valid: false,
            reason: OBSERVABILITY_ERROR.INVALID_DISCREPANCY
        };
    }

    const optional = (value) =>
        value === undefined ? null : value;

    return {
        valid: true,
        discrepancy: Object.freeze({
            discrepancyId,
            discrepancyType: input.discrepancyType,
            withdrawalId: optional(input.withdrawalId),
            userId: optional(input.userId),
            detectedAt: input.detectedAt,
            expected: optional(input.expected),
            observed: optional(input.observed),
            severity,
            status,
            source: input.source,
            correlationId: optional(input.correlationId),
            metadata: Object.freeze({ ...(input.metadata || {}) })
        })
    };

}

/**
 * Normalizes one LedgerReconciliation finding.
 *
 * ---- WHY `actual` BECOMES `observed` ----
 * The reconciler emits {code, expected, actual, delta, detail}.
 * This model's field is `observed`, so the mapping is done HERE,
 * once, at the boundary - rather than leaving two names for one
 * figure loose in the codebase. The reconciler is unchanged.
 *
 * ---- WHAT IS DELIBERATELY NOT CARRIED ----
 * AVAILABLE_MISMATCH findings also carry `head` and `holding`,
 * and LOCKED_MISMATCH carries `escrow` and `reserved`. Those are
 * wallet aggregates. They stay in the reconciler's own report,
 * where an operator with database access reads them; they do not
 * ride into an event that may end up in a ticket.
 *
 * @param {object} finding one entry from reconcileWallets()
 * @param {object} [context] { source, correlationId, detectedAt }
 */
export function discrepancyFromReconciliation(finding, context = {}) {

    if (!finding || typeof finding !== "object") {
        return {
            valid: false,
            reason: OBSERVABILITY_ERROR.INVALID_DISCREPANCY
        };
    }

    return buildDiscrepancy({
        discrepancyType: finding.code,
        userId: finding.userId,
        detectedAt: context.detectedAt,
        expected: finding.expected,
        observed: finding.actual,
        severity: severityFor(finding.code),
        status: DISCREPANCY_STATUS.OPEN,
        source: context.source || "LedgerReconciliation",
        correlationId: context.correlationId
    });

}

/**
 * The legal moves of a discrepancy through a human's workflow.
 *
 * Deliberately one-way. A resolved discrepancy is not reopened -
 * a new detection produces a new record with its own detectedAt,
 * because "when did we see this" is the question an incident
 * review asks and an edited record cannot answer it.
 */
const STATUS_MOVES = new Map([
    [DISCREPANCY_STATUS.OPEN, Object.freeze([
        DISCREPANCY_STATUS.ACKNOWLEDGED,
        DISCREPANCY_STATUS.RESOLVED
    ])],
    [DISCREPANCY_STATUS.ACKNOWLEDGED, Object.freeze([
        DISCREPANCY_STATUS.RESOLVED
    ])],
    [DISCREPANCY_STATUS.RESOLVED, Object.freeze([])]
]);

/**
 * May this actor move this discrepancy to that status?
 *
 * ---- IT MOVES NO MONEY EITHER WAY ----
 * Acknowledging is a note that a human has seen something.
 * Resolving is a note that a human has dealt with it. Neither
 * refunds, settles, cancels or marks anything, and this function
 * returns a boolean.
 */
export function canTransitionDiscrepancy(from, to, actor) {

    const allowed = STATUS_MOVES.get(from);

    return Boolean(allowed) &&
        allowed.includes(to) &&
        DISCREPANCY_RESOLVER.includes(actor);

}

// ============================================================
// SINKS - WHERE AN OBSERVATION GOES
// ============================================================
//
// Injectable, and the production default records NOTHING.
//
// ---- WHY THE DEFAULT IS A NO-OP AND NOT A BUFFER ----
// An in-memory buffer in production is an unbounded array nobody
// empties, on a process that is supposed to run for weeks. A
// no-op is honest: CP186 builds the model and the seam, and
// where events actually go is a deployment decision nobody has
// made. The recording sink lives in server/tests/support/, where
// it cannot become production by accident.
//
// ---- A SINK MAY NOT MOVE MONEY ----
// Stated here and asserted in the tests: neither the interface
// nor any implementation in this repository takes a database
// client, opens a transaction, or touches a wallet.

/** The methods a sink must present. */
export const SINK_METHODS = Object.freeze(["record", "recordMany"]);

/**
 * The production default. Validates, then discards.
 *
 * It still VALIDATES, because a malformed event should fail where
 * it is constructed rather than silently vanish and be discovered
 * missing during an incident.
 */
export const NullPayoutEventSink = Object.freeze({

    name: "NULL_EVENT_SINK",

    record(event) {
        return Boolean(event) && typeof event === "object";
    },

    recordMany(events) {
        return Array.isArray(events) ? events.length : 0;
    }

});

/**
 * The production default alert sink. Signals nowhere.
 *
 * No email, no chat, no webhook, no outbound HTTP, no credential.
 * CP186's requirement is that a discrepancy CAN become an
 * operational signal without moving money - the seam, not the
 * destination.
 */
export const NullPayoutAlertSink = Object.freeze({

    name: "NULL_ALERT_SINK",

    alert(discrepancy) {
        return Boolean(discrepancy) &&
            typeof discrepancy === "object";
    }

});

/**
 * Does this object present the sink interface?
 */
export function implementsEventSink(candidate) {

    return Boolean(candidate) &&
        typeof candidate === "object" &&
        SINK_METHODS.every(
            (method) => typeof candidate[method] === "function");

}

export function implementsAlertSink(candidate) {

    return Boolean(candidate) &&
        typeof candidate === "object" &&
        typeof candidate.alert === "function";

}

// ============================================================
// RECOVERY OBSERVABILITY - READ, NEVER STEER
// ============================================================
//
// ---- PayoutRecoveryWorker.js IS NOT MODIFIED BY CP186 ----
//
// The worker is deliberately untouched, byte for byte. It is
// still unwired - nothing in production calls reapPayouts - and
// threading a sink through it would have meant editing the one
// file whose behaviour CP186 is forbidden to change, for a caller
// that does not exist.
//
// Instead this takes the summary the worker ALREADY returns and
// derives the observations from it. The worker does not know this
// module exists, cannot be made a production caller by it, and
// its retry ceiling of twelve is untouched.
//
// When the worker is eventually wired, whoever wires it passes
// the summary here. That is a later checkpoint's decision.

/**
 * Turns one reapPayouts() summary into observations.
 *
 * Counts only - the summary itself carries no user id, no amount
 * and no destination, which is why it is safe to observe.
 *
 * ---- IT RETURNS A SWEEP OBSERVATION, NOT AN EVENT ----
 * A sweep is not a withdrawal. It has no withdrawalId, and
 * buildPayoutEvent requires one - deliberately, because
 * withdrawalId is the payout operation identity and an event
 * without one could not be attributed to anything.
 *
 * So this returns counts, which is what a sweep actually is, and
 * per-withdrawal events come from recoveryAttemptEvent() below
 * where a row is in hand.
 *
 * @param {object} summary from reapPayouts()
 * @param {object} [context] { occurredAt, correlationId }
 * @returns {object|null} a frozen sweep observation, or null when
 *   the input cannot be observed
 */
export function observeRecoverySummary(summary, context = {}) {

    if (!summary || typeof summary !== "object") {
        return null;
    }

    const occurredAt = context.occurredAt;

    if (!isTimestamp(occurredAt)) {
        return null;
    }

    const counts = {
        claimed: Number(summary.claimed) || 0,
        settled: Number(summary.settled) || 0,
        released: Number(summary.released) || 0,
        review: Number(summary.review) || 0,
        escalated: Number(summary.escalated) || 0,
        unresolved: Number(summary.unresolved) || 0
    };

    return Object.freeze({ occurredAt, counts: Object.freeze(counts) });

}

/**
 * The event a recovery attempt produces for ONE withdrawal.
 *
 * @param {object} input { withdrawalId, attemptCount, exhausted }
 */
export function recoveryAttemptEvent(input) {

    if (!input || typeof input !== "object") {
        return {
            valid: false,
            reason: OBSERVABILITY_ERROR.INVALID_EVENT
        };
    }

    return buildPayoutEvent({
        eventType: input.exhausted === true
            ? PAYOUT_EVENT.PAYOUT_RECOVERY_EXHAUSTED
            : PAYOUT_EVENT.PAYOUT_RECOVERY_ATTEMPT,
        occurredAt: input.occurredAt,
        withdrawalId: input.withdrawalId,
        actor: EVENT_ACTOR.WORKER,
        attemptCount: input.attemptCount,
        correlationId: input.correlationId
    });

}

export default buildPayoutEvent;

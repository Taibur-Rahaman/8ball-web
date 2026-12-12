// ============================================================
// DESTINATION OWNERSHIP - CP248
// ============================================================
//
// CP247 recorded this as one of two RED findings:
//
//     An address typed into a form is an assertion by the
//     user. It is not proof they control the destination. A
//     payout to a mistyped assertion is unrecoverable.
//
// This module states what would have to be true for that
// assertion to become proof. It proves nothing itself, and it
// sends nothing anywhere.
//
// ---- THREE DIFFERENT FACTS, ROUTINELY CONFLATED ----
//
//   1. THE DESTINATION EXISTS
//      A row in withdrawal_destinations. CP228 built this.
//      It means a user typed something and it was stored.
//
//   2. THE DESTINATION IS VALID
//      The string is well-formed for its chain - right
//      length, right alphabet, right checksum. CP228's
//      address validators answer this. A valid address is
//      still an address: a validator cannot tell a user's
//      own wallet from an exchange's hot wallet, from a
//      scammer's, or from a wallet that belongs to nobody
//      because a character was transposed into another
//      valid-looking string.
//
//   3. THE USER CONTROLS THE DESTINATION
//      Nothing in this repository establishes this. That is
//      the gap.
//
// The three are kept as three separate predicates, because
// every real incident in this class comes from a system that
// checked (2) and reported (3).
//
// ---- WHY CHECKSUMS ARE NOT OWNERSHIP ----
//
// It is tempting to argue that a checksummed address cannot
// be mistyped into another valid address, so validation is
// close enough. It is not, for two reasons. First, a user can
// paste a perfectly valid address that is not theirs - the
// commonest case is an exchange deposit address for an
// account that has since closed, or a clipboard hijacker's.
// Second, and worse: ownership failure and typo failure have
// the same remedy requirement (do not send) but different
// detection windows. Ownership can be established BEFORE the
// first payout; a typo is discovered after it settles.
//
// ---- NO MECHANISM IS CHOSEN HERE ----
//
// The brief was explicit: "Do not assume one mechanism." Each
// mechanism below has a different cost, a different failure
// mode, and a different set of chains it works on. Choosing
// between them needs product and legal input this checkpoint
// does not have, so the contract enumerates them and records
// what each would have to demonstrate.
//
// ---- PURE ----
//
// node:crypto only. No database, no network, no clock.

import { createHash } from "node:crypto";

/** Own, enumerable properties only. Never inherited. CP167. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;

/**
 * Every result this module has issued.
 *
 * Module-private and never exported, so no caller can add to
 * it. A WeakSet rather than a flag on the object because a
 * flag can be copied and a set membership cannot.
 */
const ISSUED = new WeakSet();

/** Freezes, brands and returns a result. */
const issue = (result) => {
    const frozen = Object.freeze(result);
    ISSUED.add(frozen);
    return frozen;
};


// ============================================================
// THE THREE PREDICATES
// ============================================================

/**
 * The three facts, as an explicit ordered ladder.
 *
 * Exported as data rather than described in prose so the
 * suite can assert that they are three and not one.
 */
export const DESTINATION_FACT = Object.freeze({
    EXISTS: "EXISTS",
    VALIDATED: "VALIDATED",
    OWNERSHIP_PROVEN: "OWNERSHIP_PROVEN"
});

export const DESTINATION_FACT_LADDER = Object.freeze([
    DESTINATION_FACT.EXISTS,
    DESTINATION_FACT.VALIDATED,
    DESTINATION_FACT.OWNERSHIP_PROVEN
]);

/**
 * The invariant, as a function rather than a comment.
 *
 * `existsImpliesOwnership()` and `validatedImpliesOwnership()`
 * both return false, permanently. A mutation that flips
 * either one is a failing test.
 */
export const existsImpliesOwnership = () => false;
export const validatedImpliesOwnership = () => false;


// ============================================================
// MECHANISMS
// ============================================================

/**
 * Ways a destination's ownership could be established.
 *
 * NONE is first and is the current state.
 */
export const OWNERSHIP_MECHANISM = Object.freeze({

    /** No mechanism. Today's state. */
    NONE: "NONE",

    /**
     * The user signs a challenge with the destination's
     * private key.
     *
     * Strongest, and chain-dependent: straightforward on
     * EVM chains and Solana, awkward on Tron, and impossible
     * when the destination is an exchange account rather
     * than a wallet the user holds keys for - which is where
     * most users want their funds.
     */
    USER_SIGNATURE: "USER_SIGNATURE",

    /**
     * A micro-transfer from the destination to an address we
     * name, proving spend authority.
     *
     * Works where signing does not, including custodial
     * accounts. Costs the user a fee and a round trip, and
     * needs deposit monitoring to observe - which this
     * platform does not have.
     */
    MICRO_TRANSFER: "MICRO_TRANSFER",

    /**
     * The payment provider attests the destination belongs
     * to a verified account it holds.
     *
     * Cheapest to operate, and the weakest link in the
     * chain: it inherits whatever the provider's own
     * verification is worth, which is PROVIDER_ATTESTATION
     * provenance in CP248 terms.
     */
    PROVIDER_VERIFICATION: "PROVIDER_VERIFICATION",

    /**
     * The destination is an account the platform's own
     * custodian controls on the user's behalf.
     *
     * Sidesteps the question by removing the external
     * destination, and replaces it with custody obligations.
     */
    CUSTODIAL_DESTINATION: "CUSTODIAL_DESTINATION",

    /**
     * Something else, established externally.
     *
     * Present so that a future mechanism does not have to be
     * smuggled in as one of the above.
     */
    OTHER_EXTERNAL_VERIFICATION: "OTHER_EXTERNAL_VERIFICATION"

});

export const ALL_MECHANISMS = Object.freeze(
    Object.keys(OWNERSHIP_MECHANISM)
);

/** Mechanisms that could ever establish ownership. */
export const PROVING_MECHANISMS = Object.freeze(
    ALL_MECHANISMS.filter((m) => m !== OWNERSHIP_MECHANISM.NONE)
);

/**
 * What each mechanism must demonstrate to count.
 *
 * `implemented` is measured, and every value is false. That
 * is the finding, restated as data so a test can hold it.
 */
export const MECHANISM_REQUIREMENT = Object.freeze({

    USER_SIGNATURE: Object.freeze({
        implemented: false,
        requires: Object.freeze([
            "a challenge bound to this user and this destination",
            "a challenge that expires",
            "a signature verified against the destination itself",
            "replay rejection across users and destinations",
            "a per-chain signing scheme"
        ]),
        chainDependent: true
    }),

    MICRO_TRANSFER: Object.freeze({
        implemented: false,
        requires: Object.freeze([
            "an amount the platform names, not the user",
            "an observation path that sees the inbound transfer",
            "confirmation depth before the proof counts",
            "an expiry after which the proof is void",
            "refund or credit handling for the transferred value"
        ]),
        chainDependent: true
    }),

    PROVIDER_VERIFICATION: Object.freeze({
        implemented: false,
        requires: Object.freeze([
            "a provider that offers the attestation at all",
            "the attestation bound to this destination",
            "a stated strength for the provider's own check",
            "re-verification when the provider's account changes"
        ]),
        chainDependent: false
    }),

    CUSTODIAL_DESTINATION: Object.freeze({
        implemented: false,
        requires: Object.freeze([
            "a custodian",
            "a custody agreement",
            "segregation of user funds",
            "a withdrawal path out of custody"
        ]),
        chainDependent: false
    }),

    OTHER_EXTERNAL_VERIFICATION: Object.freeze({
        implemented: false,
        requires: Object.freeze([
            "a named mechanism",
            "a stated threat model",
            "external verification of that model"
        ]),
        chainDependent: true
    })

});

/** True when no mechanism is implemented. Measured. */
export function anyMechanismImplemented() {
    return PROVING_MECHANISMS.some(
        (name) => own(MECHANISM_REQUIREMENT, name)?.implemented === true
    );
}


// ============================================================
// OWNERSHIP EVIDENCE
// ============================================================

export const OWNERSHIP_STATE = Object.freeze({
    NOT_ESTABLISHED: "NOT_ESTABLISHED",
    PENDING: "PENDING",
    PROVEN: "PROVEN",
    FAILED: "FAILED",
    EXPIRED: "EXPIRED"
});

export const OWNERSHIP_FIELDS = Object.freeze([
    "destinationId",
    "userId",
    "network",
    "address",
    "mechanism",
    "challenge",
    "provenAt",
    "expiresAt",
    "verifiedBy"
]);

export const OWNERSHIP_REFUSAL = Object.freeze({
    NOT_AN_OBJECT: "NOT_AN_OBJECT",
    UNKNOWN_FIELD: "UNKNOWN_FIELD",
    MISSING_FIELD: "MISSING_FIELD",
    UNKNOWN_MECHANISM: "UNKNOWN_MECHANISM",
    MECHANISM_NOT_IMPLEMENTED: "MECHANISM_NOT_IMPLEMENTED",
    MECHANISM_IS_NONE: "MECHANISM_IS_NONE",
    FORBIDDEN_CONCLUSION: "FORBIDDEN_CONCLUSION",
    INHERITED_FIELD: "INHERITED_FIELD",
    SECRET_SHAPED: "SECRET_SHAPED",
    NOT_A_STRING: "NOT_A_STRING",
    TIMESTAMP_NOT_ISO: "TIMESTAMP_NOT_ISO",
    EXPIRED: "EXPIRED",
    ADDRESS_MISMATCH: "ADDRESS_MISMATCH",
    USER_MISMATCH: "USER_MISMATCH"
});

/**
 * Conclusion fields a caller may never supply.
 *
 * `ownershipProven` heads the list because it is the exact
 * shape a future integration would reach for.
 */
export const FORBIDDEN_OWNERSHIP_FIELDS = Object.freeze([
    "ownershipProven",
    "ownership_proven",
    "owned",
    "isOwner",
    "is_owner",
    "verified",
    "proven",
    "approved",
    "trusted",
    "whitelisted",
    "allowlisted"
]);

/** Strict ISO-8601 instant, UTC, millisecond. */
export function isIsoInstant(value) {

    if (typeof value !== "string") {
        return false;
    }

    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) {
        return false;
    }

    const parsed = Date.parse(value);

    return Number.isFinite(parsed) &&
        new Date(parsed).toISOString() === value;

}

/**
 * A stable identity for an ownership claim.
 *
 * Binds user, destination, network, address and mechanism
 * together: a proof for one user does not transfer to
 * another, and a proof by one mechanism is not a proof by
 * another.
 */
export function buildOwnershipIdentity(claim) {

    const source = Object(claim);

    const canonical = [
        String(own(source, "userId") ?? ""),
        String(own(source, "destinationId") ?? ""),
        String(own(source, "network") ?? ""),
        String(own(source, "address") ?? ""),
        String(own(source, "mechanism") ?? "")
    ].join("␟");

    return createHash("sha256").update(canonical).digest("hex");

}

/**
 * Classifies an ownership claim.
 *
 * ALWAYS returns NOT_ESTABLISHED today, because no mechanism
 * is implemented - but it arrives there by CHECKING, not by
 * returning a constant. The difference matters: when a
 * mechanism is built, flipping `implemented` to true makes
 * this function start doing real work, and the tests that
 * pin the current answer will fail loudly and demand to be
 * rewritten rather than silently continuing to pass.
 *
 * @param {object} claim
 * @param {object} [options]
 * @param {number} [options.now] - epoch ms
 * @param {object} [options.destination] - the stored record
 */
export function classifyOwnership(claim, options = {}) {

    const refusals = [];
    const add = (code, field, detail) =>
        refusals.push(Object.freeze({ code, field, detail }));

    const fail = (state) =>
        issue({
            state,
            refusals: Object.freeze(refusals),
            mechanism: null,
            identity: null
        });

    if (claim === null || typeof claim !== "object" ||
        Array.isArray(claim)) {
        add(OWNERSHIP_REFUSAL.NOT_AN_OBJECT, null, "not an object");
        return fail(OWNERSHIP_STATE.NOT_ESTABLISHED);
    }

    for (const key of Object.keys(claim)) {
        if (!OWNERSHIP_FIELDS.includes(key)) {
            add(OWNERSHIP_REFUSAL.UNKNOWN_FIELD, key, "not a field");
        }
    }

    for (const name of FORBIDDEN_OWNERSHIP_FIELDS) {
        if (Object.prototype.hasOwnProperty.call(claim, name)) {
            add(
                OWNERSHIP_REFUSAL.FORBIDDEN_CONCLUSION,
                name,
                "a caller may not assert ownership"
            );
        }
    }

    for (const field of OWNERSHIP_FIELDS) {
        const inherited =
            !Object.prototype.hasOwnProperty.call(claim, field) &&
            claim[field] !== undefined;
        if (inherited) {
            add(
                OWNERSHIP_REFUSAL.INHERITED_FIELD,
                field,
                "inherited from the prototype"
            );
        }
    }

    for (const field of ["destinationId", "userId", "network",
        "address", "mechanism"]) {
        if (own(claim, field) === undefined) {
            add(OWNERSHIP_REFUSAL.MISSING_FIELD, field, "required");
        } else if (typeof own(claim, field) !== "string") {
            add(
                OWNERSHIP_REFUSAL.NOT_A_STRING,
                field,
                typeof own(claim, field)
            );
        }
    }

    const mechanism = own(claim, "mechanism");

    if (typeof mechanism === "string") {

        if (own(OWNERSHIP_MECHANISM, mechanism) !== mechanism) {
            add(
                OWNERSHIP_REFUSAL.UNKNOWN_MECHANISM,
                "mechanism",
                "not a known mechanism"
            );
        } else if (mechanism === OWNERSHIP_MECHANISM.NONE) {
            add(
                OWNERSHIP_REFUSAL.MECHANISM_IS_NONE,
                "mechanism",
                "NONE establishes nothing"
            );
        } else if (
            own(MECHANISM_REQUIREMENT, mechanism)?.implemented !== true
        ) {
            add(
                OWNERSHIP_REFUSAL.MECHANISM_NOT_IMPLEMENTED,
                "mechanism",
                `${mechanism} is specified but not implemented`
            );
        }

    }

    // The claim must be about the destination the caller says
    // it is about. A proof for address A does not travel to
    // address B because the surrounding record was reused.
    const destination = options.destination;

    if (destination && typeof destination === "object") {

        if (own(destination, "address") !== undefined &&
            own(destination, "address") !== own(claim, "address")) {
            add(
                OWNERSHIP_REFUSAL.ADDRESS_MISMATCH,
                "address",
                "claim is for a different address"
            );
        }

        if (own(destination, "userId") !== undefined &&
            own(destination, "userId") !== own(claim, "userId")) {
            add(
                OWNERSHIP_REFUSAL.USER_MISMATCH,
                "userId",
                "claim is for a different user"
            );
        }

    }

    for (const field of ["provenAt", "expiresAt"]) {
        const value = own(claim, field);
        if (value !== undefined && !isIsoInstant(value)) {
            add(
                OWNERSHIP_REFUSAL.TIMESTAMP_NOT_ISO,
                field,
                "not an ISO-8601 UTC millisecond instant"
            );
        }
    }

    const expiresAt = own(claim, "expiresAt");

    if (isIsoInstant(expiresAt) && Number.isFinite(options.now) &&
        Date.parse(expiresAt) <= options.now) {
        add(OWNERSHIP_REFUSAL.EXPIRED, "expiresAt", "already expired");
        return fail(OWNERSHIP_STATE.EXPIRED);
    }

    if (refusals.length > 0) {
        return fail(OWNERSHIP_STATE.NOT_ESTABLISHED);
    }

    // Unreachable while every mechanism is unimplemented. Left
    // as a real branch, not a throw: when a mechanism is built
    // this is where PROVEN comes from, and the path above
    // already refuses everything that must not reach it.
    return issue({
        state: OWNERSHIP_STATE.PROVEN,
        refusals: Object.freeze([]),
        mechanism,
        identity: buildOwnershipIdentity(claim)
    });

}

/**
 * May a payout be sent to this destination?
 *
 * ---- WHY THIS IS NOT A FIELD READ ----
 *
 * The obvious implementation is
 * `result.state === OWNERSHIP_STATE.PROVEN`. CP248 wrote that
 * first and then attacked it, and it fell immediately:
 *
 *     payoutPermitted({ state: "PROVEN" })   // -> true
 *
 * An object literal is not a proof. Any caller anywhere - a
 * route handler passing through a request body, a future
 * integration reconstructing a record from JSON - could mint
 * permission for an arbitrary address by typing seven
 * characters. That is the same class of defect CP231 found in
 * provider self-certification, one layer down, and it is the
 * most dangerous possible place for it.
 *
 * So results are BRANDED. `ISSUED` is a module-private
 * WeakSet holding every object `classifyOwnership` returned.
 * Nothing outside this file can add to it, JSON cannot
 * survive into it, and a structurally identical literal is
 * not in it. A forged result is now indistinguishable from
 * an absent one, which is the correct answer for both.
 */
export function payoutPermitted(ownershipResult) {

    if (ownershipResult === null ||
        typeof ownershipResult !== "object") {
        return false;
    }

    if (!ISSUED.has(ownershipResult)) {
        return false;
    }

    return own(ownershipResult, "state") === OWNERSHIP_STATE.PROVEN;

}

/** True when this object came from classifyOwnership. */
export function isIssuedResult(value) {
    return (
        value !== null &&
        typeof value === "object" &&
        ISSUED.has(value)
    );
}

/** What CP248 can say about destination ownership today. */
export function describeDestinationOwnershipPosture() {

    return Object.freeze({
        mechanismsEnumerated: ALL_MECHANISMS.length,
        provingMechanisms: PROVING_MECHANISMS.length,
        mechanismsImplemented: 0,
        anyImplemented: anyMechanismImplemented(),
        ownershipProofsHeld: 0,
        existsImpliesOwnership: existsImpliesOwnership(),
        validatedImpliesOwnership: validatedImpliesOwnership(),
        payoutPermittedToday: false,
        finding:
            "RED - an address in a form is an assertion by the " +
            "user, not proof of control. No mechanism is " +
            "implemented, so no payout destination can be proven."
    });

}

export default {
    DESTINATION_FACT,
    DESTINATION_FACT_LADDER,
    OWNERSHIP_MECHANISM,
    ALL_MECHANISMS,
    PROVING_MECHANISMS,
    MECHANISM_REQUIREMENT,
    OWNERSHIP_STATE,
    OWNERSHIP_FIELDS,
    OWNERSHIP_REFUSAL,
    FORBIDDEN_OWNERSHIP_FIELDS,
    existsImpliesOwnership,
    validatedImpliesOwnership,
    anyMechanismImplemented,
    isIsoInstant,
    buildOwnershipIdentity,
    classifyOwnership,
    payoutPermitted,
    isIssuedResult,
    describeDestinationOwnershipPosture
};

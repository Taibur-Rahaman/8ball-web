// ============================================================
// COMMERCIAL PROVIDER EVIDENCE - CP248
// ============================================================
//
// What must be true about a payment provider as a COMPANY -
// not as an API - before it could ever carry real money for
// this platform.
//
// ---- WHY THIS FILE IS SMALLER THAN THE BRIEF ASKED FOR ----
//
// CP248 was briefed with a seventeen-item evidence vocabulary.
// Measured against the tree, TWELVE of those seventeen already
// exist and are already tested:
//
//   PROVIDER_IDENTITY              CP231 PROVIDER_IDENTITY_FIELDS
//   PROVIDER_API_CAPABILITY        CP231 declaredCapability
//   PROVIDER_DEPOSIT_CAPABILITY    CP231 DEPOSIT_CAPABILITY
//   PROVIDER_PAYOUT_CAPABILITY     CP231 PAYOUT_CAPABILITY
//   PROVIDER_WEBHOOK_AUTHENTICITY  CP231 "webhookAuthenticity"
//   PROVIDER_EVENT_IDEMPOTENCY     CP231 "eventIdempotency"
//   PROVIDER_PAYOUT_IDEMPOTENCY    CP231 "idempotency"
//   PROVIDER_PAYOUT_LOOKUP         CP231 "lookup"
//   PROVIDER_UNKNOWN_OUTCOME_RECOVERY
//                                  CP231 "recovery" + CP247
//                                  PayoutProviderContract
//   PROVIDER_NETWORK_SUPPORT       CP229 PROVIDER_NETWORK_*
//   PROVIDER_LEGAL_ENTITY          CP232 PROVIDER_KYB (approval
//                                  layer only - see below)
//   PROVIDER_ACCOUNT               CP232 PAYMENT_RAIL_APPROVAL
//                                  (approval layer only)
//
// Forking a second vocabulary for those would produce two
// disagreeing sources of truth for the same question - the
// failure mode CP245 was explicitly forbidden to create with a
// second discrepancy table. So this module DELEGATES them, by
// name, in DELEGATED_TECHNICAL_EVIDENCE, and adds only what
// nothing in the tree answers.
//
// ---- THE GAP CP248 MEASURED ----
//
// CP232 ProductionApprovalContract has a five-value PROVENANCE
// and treats EXTERNAL_VERIFICATION as qualifying. It does not
// distinguish:
//
//     the provider told us          (PROVIDER_ATTESTATION)
//     someone independent checked   (INDEPENDENT_VERIFICATION)
//
// For a TECHNICAL claim that distinction is often tolerable -
// an API either has a lookup endpoint or it does not, and the
// integration will find out. For a COMMERCIAL claim it is the
// whole question. "Yes, our terms permit gambling-adjacent
// flows" read off a provider's own marketing page is not
// evidence that the provider's compliance department has
// approved THIS platform's account for THAT use. Providers
// terminate accounts for use-case breach after onboarding, and
// the money in flight at that moment is the platform's problem.
//
// So CP248 adds a provenance LADDER with ranks, and requires a
// rank floor per evidence type, rather than a single qualifying
// set.
//
// ---- IT SELECTS NOTHING, CONTACTS NOTHING ----
//
// No provider is named, ranked, recommended or contacted. No
// credential is read. No network is enabled. The readiness
// ladder in this file stops at PRODUCTION_ELIGIBLE and cannot
// reach PRODUCTION_ENABLED, which is CP229's state and is
// reachable only through the CP239-CP246 control plane.
//
// ---- PURE ----
//
// Imports node:crypto and nothing else. No database, no
// network, no filesystem, no environment mutation, no clock of
// its own: every freshness decision takes `now` from the
// caller so it can be tested deterministically.

import { createHash } from "node:crypto";

/** Own, enumerable properties only. Never inherited. CP167. */
const own = (source, key) =>
    Object.prototype.hasOwnProperty.call(Object(source), key)
        ? source[key]
        : undefined;


// ============================================================
// DELEGATION - WHAT THIS MODULE DOES NOT OWN
// ============================================================

/**
 * Technical provider evidence, and the module that already
 * owns it.
 *
 * Present so that a future integration reading THIS file is
 * told where the rest of the requirement lives, instead of
 * concluding the requirement does not exist.
 */
export const DELEGATED_TECHNICAL_EVIDENCE = Object.freeze({
    PROVIDER_IDENTITY: "ProviderCompatibilityContract (CP231)",
    PROVIDER_API_CAPABILITY: "ProviderCompatibilityContract (CP231)",
    PROVIDER_DEPOSIT_CAPABILITY: "ProviderCompatibilityContract (CP231)",
    PROVIDER_PAYOUT_CAPABILITY: "ProviderCompatibilityContract (CP231)",
    PROVIDER_WEBHOOK_AUTHENTICITY: "ProviderCompatibilityContract (CP231)",
    PROVIDER_EVENT_IDEMPOTENCY: "ProviderCompatibilityContract (CP231)",
    PROVIDER_PAYOUT_IDEMPOTENCY: "ProviderCompatibilityContract (CP231)",
    PROVIDER_PAYOUT_LOOKUP: "ProviderCompatibilityContract (CP231)",
    PROVIDER_UNKNOWN_OUTCOME_RECOVERY:
        "ProviderCompatibilityContract (CP231) + " +
        "PayoutProviderContract (CP247)",
    PROVIDER_NETWORK_SUPPORT: "NetworkActivationContract (CP229)"
});

/** The delegated names, as a frozen array. */
export const DELEGATED_EVIDENCE_TYPES = Object.freeze(
    Object.keys(DELEGATED_TECHNICAL_EVIDENCE)
);


// ============================================================
// VOCABULARY - THE COMMERCIAL HALF
// ============================================================

/** The only asset this platform carries. Restated, not inferred. */
export const COMMERCIAL_ASSET = "USDT";

/**
 * Evidence about the provider as a counterparty.
 *
 * Each is a question an API reference cannot answer.
 */
export const COMMERCIAL_EVIDENCE = Object.freeze({

    /** Which legal person is on the other side of the contract. */
    PROVIDER_LEGAL_ENTITY: "PROVIDER_LEGAL_ENTITY",

    /** An onboarded, approved account - not a signup form. */
    PROVIDER_ACCOUNT: "PROVIDER_ACCOUNT",

    /**
     * The jurisdictions the PROVIDER may serve. Distinct from
     * the jurisdictions the PLATFORM may operate in, which is
     * CP232 JURISDICTION and the compliance contract.
     */
    PROVIDER_JURISDICTION_SUPPORT: "PROVIDER_JURISDICTION_SUPPORT",

    /**
     * Written permission for THIS business model. A provider
     * that technically moves USDT has not thereby agreed to
     * move it for real-money skill wagering.
     */
    PROVIDER_USE_CASE_PERMISSION: "PROVIDER_USE_CASE_PERMISSION",

    /** Restrictions the provider imposes, stated by the provider. */
    PROVIDER_RESTRICTIONS: "PROVIDER_RESTRICTIONS",

    /** Compliance obligations the provider pushes onto us. */
    PROVIDER_COMPLIANCE_OBLIGATIONS: "PROVIDER_COMPLIANCE_OBLIGATIONS",

    /** Who holds the keys, and what happens if they fail. */
    PROVIDER_CUSTODY_MODEL: "PROVIDER_CUSTODY_MODEL",

    /** A signed agreement, not a clickthrough. */
    PROVIDER_OPERATIONAL_AGREEMENT: "PROVIDER_OPERATIONAL_AGREEMENT",

    /** Payouts actually available to this account, not listed. */
    PROVIDER_PAYOUT_AVAILABILITY: "PROVIDER_PAYOUT_AVAILABILITY",

    /**
     * A provider-side statement of record the platform can
     * reconcile against. CP232 RECONCILIATION is the
     * platform's own sweep; this is the counterparty's ledger.
     */
    PROVIDER_TRANSACTION_RECONCILIATION:
        "PROVIDER_TRANSACTION_RECONCILIATION"

});

/** Every commercial evidence type, frozen. */
export const ALL_COMMERCIAL_EVIDENCE = Object.freeze(
    Object.keys(COMMERCIAL_EVIDENCE)
);

/** True only for a type this module owns. */
export function isCommercialEvidenceType(value) {
    return (
        typeof value === "string" &&
        own(COMMERCIAL_EVIDENCE, value) === value
    );
}

/** True for a type another checkpoint owns. */
export function isDelegatedEvidenceType(value) {
    return (
        typeof value === "string" &&
        own(DELEGATED_TECHNICAL_EVIDENCE, value) !== undefined
    );
}


// ============================================================
// PROVENANCE - A LADDER, NOT A SET
// ============================================================

/**
 * How a claim came to be believed, weakest first.
 *
 * The rank matters more than the name: a requirement is a
 * FLOOR, so a stronger provenance always satisfies a weaker
 * requirement and never the other way round.
 */
export const PROVENANCE = Object.freeze({

    /** Nothing was supplied. */
    NOT_PROVIDED: "NOT_PROVIDED",

    /**
     * A caller, a config file or a constant asserted it.
     * `providerVerified: true` lands here and can never rise.
     */
    SELF_DECLARED: "SELF_DECLARED",

    /** The provider said so about itself. */
    PROVIDER_ATTESTATION: "PROVIDER_ATTESTATION",

    /** A document exists - contract, letter, policy PDF. */
    EXTERNAL_DOCUMENT: "EXTERNAL_DOCUMENT",

    /** A machine checked it against an external system. */
    AUTOMATED_VERIFICATION: "AUTOMATED_VERIFICATION",

    /** A named human at this platform checked it. */
    OPERATOR_VERIFICATION: "OPERATOR_VERIFICATION",

    /** A party independent of both sides checked it. */
    INDEPENDENT_VERIFICATION: "INDEPENDENT_VERIFICATION"

});

/** Strength order. Index IS the rank. */
export const PROVENANCE_LADDER = Object.freeze([
    PROVENANCE.NOT_PROVIDED,
    PROVENANCE.SELF_DECLARED,
    PROVENANCE.PROVIDER_ATTESTATION,
    PROVENANCE.EXTERNAL_DOCUMENT,
    PROVENANCE.AUTOMATED_VERIFICATION,
    PROVENANCE.OPERATOR_VERIFICATION,
    PROVENANCE.INDEPENDENT_VERIFICATION
]);

/**
 * Provenance that can never satisfy any commercial
 * requirement, however it is dressed up.
 */
export const NEVER_QUALIFYING_PROVENANCE = Object.freeze([
    PROVENANCE.NOT_PROVIDED,
    PROVENANCE.SELF_DECLARED
]);

/**
 * Rank of a provenance value, or -1 when it is not one.
 *
 * -1 rather than 0 so an unknown string is strictly weaker
 * than NOT_PROVIDED and cannot satisfy a floor of zero.
 */
export function provenanceRank(value) {
    if (typeof value !== "string") {
        return -1;
    }
    return PROVENANCE_LADDER.indexOf(value);
}

/** True only for a value on the ladder. */
export function isProvenance(value) {
    return provenanceRank(value) >= 0;
}

/**
 * The minimum provenance each commercial claim needs.
 *
 * Read these as answers to "who would have to be wrong for
 * this to be false?".
 */
export const REQUIRED_PROVENANCE = Object.freeze({

    // Who we are contracting with is a matter of public
    // record; an independent check is possible and cheap.
    PROVIDER_LEGAL_ENTITY: PROVENANCE.INDEPENDENT_VERIFICATION,

    // Only the provider can say an account is approved, but a
    // human here must have seen it.
    PROVIDER_ACCOUNT: PROVENANCE.OPERATOR_VERIFICATION,

    // The provider's own licence footprint is checkable
    // against registers.
    PROVIDER_JURISDICTION_SUPPORT: PROVENANCE.INDEPENDENT_VERIFICATION,

    // The single most expensive thing to get wrong. A
    // marketing page is PROVIDER_ATTESTATION and is not
    // enough; this needs a document.
    PROVIDER_USE_CASE_PERMISSION: PROVENANCE.EXTERNAL_DOCUMENT,

    // The one deliberate PROVIDER_ATTESTATION floor. A
    // provider's own restrictions are the provider's to state:
    // there is no independent register of them, and demanding
    // a stronger source would make the requirement
    // unsatisfiable rather than stronger.
    PROVIDER_RESTRICTIONS: PROVENANCE.PROVIDER_ATTESTATION,

    PROVIDER_COMPLIANCE_OBLIGATIONS: PROVENANCE.EXTERNAL_DOCUMENT,

    PROVIDER_CUSTODY_MODEL: PROVENANCE.EXTERNAL_DOCUMENT,

    PROVIDER_OPERATIONAL_AGREEMENT: PROVENANCE.EXTERNAL_DOCUMENT,

    // Whether payouts work for THIS account is observable.
    PROVIDER_PAYOUT_AVAILABILITY: PROVENANCE.OPERATOR_VERIFICATION,

    PROVIDER_TRANSACTION_RECONCILIATION:
        PROVENANCE.AUTOMATED_VERIFICATION

});

/**
 * Does `provenance` meet the floor for `type`?
 *
 * Unknown type or unknown provenance is false, never true.
 */
export function provenanceSatisfies(type, provenance) {

    if (!isCommercialEvidenceType(type)) {
        return false;
    }

    if (NEVER_QUALIFYING_PROVENANCE.includes(provenance)) {
        return false;
    }

    const required = own(REQUIRED_PROVENANCE, type);
    const floor = provenanceRank(required);
    const actual = provenanceRank(provenance);

    if (floor < 0 || actual < 0) {
        return false;
    }

    return actual >= floor;

}


// ============================================================
// FRESHNESS - A REQUIREMENT CLASS, NOT A STATE
// ============================================================
//
// CP232 FRESHNESS answers "is this evidence item current?".
// This answers the prior question: "does this KIND of evidence
// go stale at all, and how would we know?".

export const FRESHNESS_REQUIREMENT = Object.freeze({

    /** True once, true forever. A company's founding facts. */
    IMMUTABLE: "IMMUTABLE",

    /** Must have been checked recently. Period set externally. */
    FRESHNESS_REQUIRED: "FRESHNESS_REQUIRED",

    /** Carries its own expiry date, which must not have passed. */
    EXPIRY_REQUIRED: "EXPIRY_REQUIRED",

    /** Must be re-checked when a named event happens. */
    EVENT_REVERIFICATION: "EVENT_REVERIFICATION"

});

/**
 * The marker CP247 established for a question this codebase
 * cannot answer from its own source.
 */
export const EXTERNAL_VERIFICATION_REQUIRED =
    "EXTERNAL_VERIFICATION_REQUIRED";

/**
 * Freshness class per commercial evidence type, and the period.
 *
 * Every period is EXTERNAL_VERIFICATION_REQUIRED. That is a
 * measurement, not a placeholder: nothing in this repository
 * establishes how long a provider's use-case permission stays
 * good, and inventing ninety days would be fabricating a
 * compliance control. CP248 records the requirement and
 * refuses to supply the number.
 */
export const FRESHNESS_POLICY = Object.freeze({

    PROVIDER_LEGAL_ENTITY: Object.freeze({
        requirement: FRESHNESS_REQUIREMENT.EVENT_REVERIFICATION,
        period: EXTERNAL_VERIFICATION_REQUIRED,
        event: "change of control, renaming, or reincorporation"
    }),

    PROVIDER_ACCOUNT: Object.freeze({
        requirement: FRESHNESS_REQUIREMENT.FRESHNESS_REQUIRED,
        period: EXTERNAL_VERIFICATION_REQUIRED,
        event: "account suspension or tier change"
    }),

    PROVIDER_JURISDICTION_SUPPORT: Object.freeze({
        requirement: FRESHNESS_REQUIREMENT.FRESHNESS_REQUIRED,
        period: EXTERNAL_VERIFICATION_REQUIRED,
        event: "licence grant, lapse or withdrawal"
    }),

    PROVIDER_USE_CASE_PERMISSION: Object.freeze({
        requirement: FRESHNESS_REQUIREMENT.EXPIRY_REQUIRED,
        period: EXTERNAL_VERIFICATION_REQUIRED,
        event: "terms-of-service revision"
    }),

    PROVIDER_RESTRICTIONS: Object.freeze({
        requirement: FRESHNESS_REQUIREMENT.FRESHNESS_REQUIRED,
        period: EXTERNAL_VERIFICATION_REQUIRED,
        event: "terms-of-service revision"
    }),

    PROVIDER_COMPLIANCE_OBLIGATIONS: Object.freeze({
        requirement: FRESHNESS_REQUIREMENT.EXPIRY_REQUIRED,
        period: EXTERNAL_VERIFICATION_REQUIRED,
        event: "regulatory change in a served jurisdiction"
    }),

    PROVIDER_CUSTODY_MODEL: Object.freeze({
        requirement: FRESHNESS_REQUIREMENT.EVENT_REVERIFICATION,
        period: EXTERNAL_VERIFICATION_REQUIRED,
        event: "custodian change or key-management change"
    }),

    PROVIDER_OPERATIONAL_AGREEMENT: Object.freeze({
        requirement: FRESHNESS_REQUIREMENT.EXPIRY_REQUIRED,
        period: EXTERNAL_VERIFICATION_REQUIRED,
        event: "contract renewal or amendment"
    }),

    PROVIDER_PAYOUT_AVAILABILITY: Object.freeze({
        requirement: FRESHNESS_REQUIREMENT.FRESHNESS_REQUIRED,
        period: EXTERNAL_VERIFICATION_REQUIRED,
        event: "payout failure or provider incident"
    }),

    PROVIDER_TRANSACTION_RECONCILIATION: Object.freeze({
        requirement: FRESHNESS_REQUIREMENT.FRESHNESS_REQUIRED,
        period: EXTERNAL_VERIFICATION_REQUIRED,
        event: "reconciliation discrepancy"
    })

});

/** The freshness policy for a type, or null. */
export function freshnessPolicyFor(type) {
    if (!isCommercialEvidenceType(type)) {
        return null;
    }
    return own(FRESHNESS_POLICY, type) || null;
}

/**
 * True when EVERY commercial evidence type has a freshness
 * policy. Guards the two tables against drifting apart.
 */
export function freshnessPolicyIsTotal() {
    return ALL_COMMERCIAL_EVIDENCE.every(
        (type) => own(FRESHNESS_POLICY, type) !== undefined
    );
}


// ============================================================
// WHAT A CALLER MAY NEVER ASSERT
// ============================================================

/**
 * Field names that, if a caller supplies them, are an attempt
 * to skip the evidence rather than provide it.
 *
 * CP247 measured that CLIENT_FORBIDDEN_FIELDS is about a
 * client supplying a DEPOSIT observation. This list is about a
 * caller supplying a READINESS conclusion, which is a
 * different attack on a different surface.
 */
export const FORBIDDEN_CONCLUSION_FIELDS = Object.freeze([
    "providerVerified",
    "provider_verified",
    "networkSupported",
    "network_supported",
    "compliancePassed",
    "compliance_passed",
    "compliant",
    "payoutReady",
    "payout_ready",
    "depositReady",
    "deposit_ready",
    "jurisdictionAllowed",
    "jurisdiction_allowed",
    "ownershipProven",
    "ownership_proven",
    "verified",
    "approved",
    "configured",
    "supported",
    "ready",
    "eligible",
    "productionEligible",
    "production_eligible"
]);

/** Secret-shaped field names. Never stored, never accepted. */
export const FORBIDDEN_SECRET_FIELDS = Object.freeze([
    "apiKey", "api_key", "apiSecret", "api_secret",
    "secret", "secretKey", "secret_key",
    "privateKey", "private_key",
    "webhookSecret", "webhook_secret",
    "signingKey", "signing_key",
    "accessToken", "access_token",
    "refreshToken", "refresh_token",
    "bearer", "authorization",
    "password", "passphrase",
    "mnemonic", "seed", "seedPhrase", "seed_phrase",
    "credential", "credentials",
    "custodyKey", "custody_key",
    "walletPrivateKey", "wallet_private_key"
]);

/**
 * The first forbidden field found on `value`, or null.
 *
 * Own properties only: an object whose PROTOTYPE carries
 * `verified: true` is not carrying it, and CP167 established
 * that inherited properties are not the caller's to assert.
 */
export function carriesForbiddenField(value, names) {

    if (value === null || typeof value !== "object") {
        return null;
    }

    for (const name of names) {
        if (Object.prototype.hasOwnProperty.call(value, name)) {
            return name;
        }
    }

    return null;

}

/** Convenience: any conclusion field. */
export const carriesForbiddenConclusion = (value) =>
    carriesForbiddenField(value, FORBIDDEN_CONCLUSION_FIELDS);

/** Convenience: any secret-shaped field. */
export const carriesSecretField = (value) =>
    carriesForbiddenField(value, FORBIDDEN_SECRET_FIELDS);

/**
 * True when a STRING looks like a secret regardless of the
 * field it arrived in.
 *
 * Field-name filtering alone is defeated by `note: "<key>"`.
 * This catches the shapes that matter: PEM blocks, long
 * high-entropy tokens, and BIP-39-length word lists.
 */
export function looksLikeSecretValue(value) {

    if (typeof value !== "string") {
        return false;
    }

    const trimmed = value.trim();

    if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(trimmed)) {
        return true;
    }

    // xprv / xpub extended keys.
    if (/^(xprv|xpub|yprv|zprv)[A-Za-z0-9]{50,}$/.test(trimmed)) {
        return true;
    }

    // A 12/15/18/21/24-word all-lowercase list is a seed phrase
    // shape. Ordinary prose fails the all-lowercase test.
    const words = trimmed.split(/\s+/);
    if (
        [12, 15, 18, 21, 24].includes(words.length) &&
        words.every((w) => /^[a-z]{3,8}$/.test(w))
    ) {
        return true;
    }

    // Long unbroken run: sk_live_..., API tokens.
    //
    // MIXED CLASSES ARE REQUIRED, and that is a correction.
    // The first version of this rule was length alone, and it
    // refused a 120-character all-alphabetic provider name -
    // a legitimate label at exactly the field limit. Length
    // is not entropy. A real credential carries both digits
    // and letters; a long human label usually does not.
    if (/^[A-Za-z0-9_\-]{40,}$/.test(trimmed) &&
        /[0-9]/.test(trimmed) &&
        /[A-Za-z]/.test(trimmed)) {
        return true;
    }

    return false;

}

/**
 * The first own property whose VALUE looks like a secret, or
 * null. Shallow by design: evidence payloads are flat, and a
 * deep walk on caller data is a denial-of-service surface.
 */
export function carriesSecretValue(value) {

    if (value === null || typeof value !== "object") {
        return null;
    }

    for (const key of Object.keys(value)) {
        if (looksLikeSecretValue(value[key])) {
            return key;
        }
    }

    return null;

}


// ============================================================
// EVIDENCE SHAPE
// ============================================================

/** What an evidence record may carry. Anything else is refused. */
export const EVIDENCE_FIELDS = Object.freeze([
    "type",
    "provider",
    "network",
    "direction",
    "asset",
    "provenance",
    "reference",
    "recordedAt",
    "expiresAt",
    "recordedBy",
    "note"
]);

/** The fields that must be present on every record. */
export const REQUIRED_EVIDENCE_FIELDS = Object.freeze([
    "type",
    "provider",
    "provenance",
    "recordedAt"
]);

export const DIRECTION = Object.freeze({
    DEPOSIT: "DEPOSIT",
    PAYOUT: "PAYOUT"
});

/**
 * Evidence types whose truth is specific to one network and
 * one direction.
 *
 * CP248 Phase 4: "provider supports USDT" is not the claim
 * that matters. A provider may settle USDT on Tron for
 * deposits and not on Solana at all, and payout availability
 * routinely differs from deposit availability on the same
 * chain.
 */
export const NETWORK_SCOPED_EVIDENCE = Object.freeze([
    COMMERCIAL_EVIDENCE.PROVIDER_PAYOUT_AVAILABILITY,
    COMMERCIAL_EVIDENCE.PROVIDER_CUSTODY_MODEL,
    COMMERCIAL_EVIDENCE.PROVIDER_TRANSACTION_RECONCILIATION
]);

/** Evidence types that are specific to a direction. */
export const DIRECTION_SCOPED_EVIDENCE = Object.freeze([
    COMMERCIAL_EVIDENCE.PROVIDER_PAYOUT_AVAILABILITY,
    COMMERCIAL_EVIDENCE.PROVIDER_TRANSACTION_RECONCILIATION
]);

export const EVIDENCE_REFUSAL = Object.freeze({
    NOT_AN_OBJECT: "NOT_AN_OBJECT",
    UNKNOWN_FIELD: "UNKNOWN_FIELD",
    MISSING_FIELD: "MISSING_FIELD",
    UNKNOWN_TYPE: "UNKNOWN_TYPE",
    DELEGATED_TYPE: "DELEGATED_TYPE",
    UNKNOWN_PROVENANCE: "UNKNOWN_PROVENANCE",
    PROVENANCE_TOO_WEAK: "PROVENANCE_TOO_WEAK",
    INHERITED_FIELD: "INHERITED_FIELD",
    FORBIDDEN_CONCLUSION: "FORBIDDEN_CONCLUSION",
    SECRET_FIELD: "SECRET_FIELD",
    SECRET_VALUE: "SECRET_VALUE",
    LABEL_NOT_CLEAN: "LABEL_NOT_CLEAN",
    LABEL_TOO_LONG: "LABEL_TOO_LONG",
    NOT_A_STRING: "NOT_A_STRING",
    TIMESTAMP_NOT_ISO: "TIMESTAMP_NOT_ISO",
    NETWORK_REQUIRED: "NETWORK_REQUIRED",
    NETWORK_NOT_CANONICAL: "NETWORK_NOT_CANONICAL",
    DIRECTION_REQUIRED: "DIRECTION_REQUIRED",
    DIRECTION_UNKNOWN: "DIRECTION_UNKNOWN",
    ASSET_MISMATCH: "ASSET_MISMATCH",
    EXPIRY_REQUIRED: "EXPIRY_REQUIRED",
    EXPIRY_BEFORE_RECORD: "EXPIRY_BEFORE_RECORD",
    EXPIRED: "EXPIRED"
});

export const EVIDENCE_LIMITS = Object.freeze({
    MAX_LABEL: 120,
    MAX_NOTE: 500
});

/**
 * A label safe to store and print.
 *
 * Control characters are excluded explicitly: CP245 found that
 * a NUL inside a label survives JSON and corrupts a log line.
 */
export function isCleanLabel(value, max = EVIDENCE_LIMITS.MAX_LABEL) {

    if (typeof value !== "string") {
        return false;
    }

    if (value.length === 0 || value.length > max) {
        return false;
    }

    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(value)) {
        return false;
    }

    return value.trim() === value;

}

/** Strict ISO-8601 instant, UTC, to the millisecond. */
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


// ============================================================
// EVIDENCE IDENTITY
// ============================================================

/**
 * A stable identity for one evidence claim.
 *
 * Deliberately EXCLUDES recordedAt, expiresAt, recordedBy and
 * note: re-verifying the same claim about the same provider on
 * the same rail is the SAME claim with fresher backing, not a
 * new one. That is what lets a later record supersede an
 * earlier one instead of accumulating beside it.
 *
 * Provenance IS included: the same claim believed for a
 * different reason is a different claim, and collapsing them
 * would let a PROVIDER_ATTESTATION silently occupy the slot an
 * INDEPENDENT_VERIFICATION had earned.
 */
export function buildEvidenceIdentity(evidence) {

    const source = Object(evidence);

    const parts = [
        String(own(source, "type") ?? ""),
        String(own(source, "provider") ?? ""),
        String(own(source, "network") ?? ""),
        String(own(source, "direction") ?? ""),
        String(own(source, "asset") ?? ""),
        String(own(source, "provenance") ?? "")
    ];

    const canonical = parts.join("␟");

    return createHash("sha256").update(canonical).digest("hex");

}


// ============================================================
// VALIDATION
// ============================================================

const refusal = (code, field, detail) =>
    Object.freeze({ code, field, detail });

/**
 * Validates ONE evidence record.
 *
 * Returns every refusal rather than the first, so an operator
 * fixing a submission sees the whole list instead of peeling
 * it one error at a time.
 *
 * `knownNetwork` is injected rather than imported so this
 * module stays pure and so a test can prove the network check
 * is consulted at all. It defaults to a rejector: a caller
 * that forgets to supply it gets refusals, never acceptances.
 *
 * ---- KNOWN IS NOT ENOUGH; IT MUST BE CANONICAL ----
 *
 * MEASURED: `NetworkRegistry.isKnownNetwork` NORMALISES, so
 * it answers true for "usdt_tron", " USDT_TRON " and
 * "Usdt_Tron" alike. For a routing decision that is right.
 * For EVIDENCE it is wrong, and the first version of this
 * validator was wrong with it.
 *
 * The reason is identity. `buildEvidenceIdentity` hashes the
 * network string as given, and the eligibility scope check
 * compares it with `!==`. Accepting three spellings of one
 * chain would produce three different identities for one
 * claim, and evidence recorded as "usdt_tron" would silently
 * fail to satisfy a rail asked for as "USDT_TRON" - a
 * missing-evidence blocker with no visible cause.
 *
 * So the string must ALREADY be canonical. `canonicalNetwork`
 * is injected for that, and when it is absent the check falls
 * back to requiring `knownNetwork` AND an exact match against
 * a supplied canonical list - never to accepting the value.
 *
 * @param {object} evidence
 * @param {object} [options]
 * @param {(n: string) => boolean} [options.knownNetwork]
 * @param {(n: string) => (string|null)} [options.canonicalNetwork]
 * @param {number} [options.now] - epoch ms, for expiry only
 */
export function validateCommercialEvidence(evidence, options = {}) {

    const refusals = [];
    const add = (...args) => refusals.push(refusal(...args));

    if (evidence === null || typeof evidence !== "object" ||
        Array.isArray(evidence)) {
        return Object.freeze({
            ok: false,
            refusals: Object.freeze([
                refusal(
                    EVIDENCE_REFUSAL.NOT_AN_OBJECT,
                    null,
                    "evidence must be a plain object"
                )
            ])
        });
    }

    const knownNetwork =
        typeof options.knownNetwork === "function"
            ? options.knownNetwork
            : () => false;

    // ---- unknown and inherited fields ----

    for (const key of Object.keys(evidence)) {
        if (!EVIDENCE_FIELDS.includes(key)) {
            add(
                EVIDENCE_REFUSAL.UNKNOWN_FIELD,
                key,
                "not an evidence field"
            );
        }
    }

    // A field reachable only through the prototype is not the
    // caller's to assert. CP167.
    for (const field of EVIDENCE_FIELDS) {
        const inherited =
            !Object.prototype.hasOwnProperty.call(evidence, field) &&
            evidence[field] !== undefined;

        if (inherited) {
            add(
                EVIDENCE_REFUSAL.INHERITED_FIELD,
                field,
                "inherited from the prototype"
            );
        }
    }

    // ---- conclusions and secrets ----

    const conclusion = carriesForbiddenConclusion(evidence);
    if (conclusion) {
        add(
            EVIDENCE_REFUSAL.FORBIDDEN_CONCLUSION,
            conclusion,
            "a caller may not assert a conclusion"
        );
    }

    const secretField = carriesSecretField(evidence);
    if (secretField) {
        add(
            EVIDENCE_REFUSAL.SECRET_FIELD,
            secretField,
            "secret-shaped field name"
        );
    }

    const secretValue = carriesSecretValue(evidence);
    if (secretValue) {
        add(
            EVIDENCE_REFUSAL.SECRET_VALUE,
            secretValue,
            "value looks like a secret"
        );
    }

    // ---- required fields ----

    for (const field of REQUIRED_EVIDENCE_FIELDS) {
        if (own(evidence, field) === undefined) {
            add(
                EVIDENCE_REFUSAL.MISSING_FIELD,
                field,
                "required"
            );
        }
    }

    // ---- type ----

    const type = own(evidence, "type");

    if (type !== undefined) {
        if (isDelegatedEvidenceType(type)) {
            add(
                EVIDENCE_REFUSAL.DELEGATED_TYPE,
                "type",
                `${type} belongs to ` +
                `${DELEGATED_TECHNICAL_EVIDENCE[type]}`
            );
        } else if (!isCommercialEvidenceType(type)) {
            add(
                EVIDENCE_REFUSAL.UNKNOWN_TYPE,
                "type",
                "not a commercial evidence type"
            );
        }
    }

    // ---- labels ----

    for (const field of ["provider", "reference", "recordedBy"]) {
        const value = own(evidence, field);
        if (value === undefined) {
            continue;
        }
        if (typeof value !== "string") {
            add(EVIDENCE_REFUSAL.NOT_A_STRING, field, typeof value);
        } else if (value.length > EVIDENCE_LIMITS.MAX_LABEL) {
            add(
                EVIDENCE_REFUSAL.LABEL_TOO_LONG,
                field,
                `${value.length} > ${EVIDENCE_LIMITS.MAX_LABEL}`
            );
        } else if (!isCleanLabel(value)) {
            add(
                EVIDENCE_REFUSAL.LABEL_NOT_CLEAN,
                field,
                "empty, padded or contains a control character"
            );
        }
    }

    const note = own(evidence, "note");
    if (note !== undefined) {
        if (typeof note !== "string") {
            add(EVIDENCE_REFUSAL.NOT_A_STRING, "note", typeof note);
        } else if (note.length > EVIDENCE_LIMITS.MAX_NOTE) {
            add(
                EVIDENCE_REFUSAL.LABEL_TOO_LONG,
                "note",
                `${note.length} > ${EVIDENCE_LIMITS.MAX_NOTE}`
            );
        } else if (!isCleanLabel(note, EVIDENCE_LIMITS.MAX_NOTE)) {
            add(
                EVIDENCE_REFUSAL.LABEL_NOT_CLEAN,
                "note",
                "empty, padded or contains a control character"
            );
        }
    }

    // ---- asset ----

    const asset = own(evidence, "asset");
    if (asset !== undefined && asset !== COMMERCIAL_ASSET) {
        add(
            EVIDENCE_REFUSAL.ASSET_MISMATCH,
            "asset",
            `only ${COMMERCIAL_ASSET} is carried`
        );
    }

    // ---- network and direction scope ----
    //
    // Phase 4: a claim that is true only of one rail must SAY
    // which rail. "the provider supports USDT" is refused as a
    // substitute for "on this network, in this direction".

    const network = own(evidence, "network");
    const direction = own(evidence, "direction");

    if (isCommercialEvidenceType(type) &&
        NETWORK_SCOPED_EVIDENCE.includes(type)) {

        if (network === undefined) {
            add(
                EVIDENCE_REFUSAL.NETWORK_REQUIRED,
                "network",
                `${type} is true of one network at a time`
            );
        }

    }

    if (network !== undefined) {

        if (typeof network !== "string") {

            add(EVIDENCE_REFUSAL.NOT_A_STRING, "network", typeof network);

        } else if (!knownNetwork(network)) {

            add(
                EVIDENCE_REFUSAL.NETWORK_NOT_CANONICAL,
                "network",
                "not a known network"
            );

        } else if (typeof options.canonicalNetwork === "function") {

            // Known, but is it spelled canonically?
            if (options.canonicalNetwork(network) !== network) {
                add(
                    EVIDENCE_REFUSAL.NETWORK_NOT_CANONICAL,
                    "network",
                    "known but not in canonical form"
                );
            }

        } else {

            // No canonicaliser supplied. Refuse rather than
            // accept a spelling this module cannot verify.
            add(
                EVIDENCE_REFUSAL.NETWORK_NOT_CANONICAL,
                "network",
                "no canonicaliser supplied; canonical form " +
                "cannot be confirmed"
            );

        }

    }

    if (isCommercialEvidenceType(type) &&
        DIRECTION_SCOPED_EVIDENCE.includes(type) &&
        direction === undefined) {
        add(
            EVIDENCE_REFUSAL.DIRECTION_REQUIRED,
            "direction",
            `${type} differs by direction`
        );
    }

    if (direction !== undefined &&
        own(DIRECTION, direction) !== direction) {
        add(
            EVIDENCE_REFUSAL.DIRECTION_UNKNOWN,
            "direction",
            "not DEPOSIT or PAYOUT"
        );
    }

    // ---- provenance ----

    const provenance = own(evidence, "provenance");

    if (provenance !== undefined) {
        if (!isProvenance(provenance)) {
            add(
                EVIDENCE_REFUSAL.UNKNOWN_PROVENANCE,
                "provenance",
                "not on the provenance ladder"
            );
        } else if (isCommercialEvidenceType(type) &&
                   !provenanceSatisfies(type, provenance)) {
            add(
                EVIDENCE_REFUSAL.PROVENANCE_TOO_WEAK,
                "provenance",
                `${type} requires at least ` +
                `${REQUIRED_PROVENANCE[type]}`
            );
        }
    }

    // ---- timestamps and expiry ----

    const recordedAt = own(evidence, "recordedAt");
    const expiresAt = own(evidence, "expiresAt");

    if (recordedAt !== undefined && !isIsoInstant(recordedAt)) {
        add(
            EVIDENCE_REFUSAL.TIMESTAMP_NOT_ISO,
            "recordedAt",
            "not an ISO-8601 UTC millisecond instant"
        );
    }

    if (expiresAt !== undefined && !isIsoInstant(expiresAt)) {
        add(
            EVIDENCE_REFUSAL.TIMESTAMP_NOT_ISO,
            "expiresAt",
            "not an ISO-8601 UTC millisecond instant"
        );
    }

    const policy = freshnessPolicyFor(type);

    if (policy &&
        policy.requirement === FRESHNESS_REQUIREMENT.EXPIRY_REQUIRED &&
        expiresAt === undefined) {
        add(
            EVIDENCE_REFUSAL.EXPIRY_REQUIRED,
            "expiresAt",
            `${type} carries its own expiry`
        );
    }

    if (isIsoInstant(recordedAt) && isIsoInstant(expiresAt) &&
        Date.parse(expiresAt) <= Date.parse(recordedAt)) {
        add(
            EVIDENCE_REFUSAL.EXPIRY_BEFORE_RECORD,
            "expiresAt",
            "expiry is not after the record"
        );
    }

    if (isIsoInstant(expiresAt) &&
        Number.isFinite(options.now) &&
        Date.parse(expiresAt) <= options.now) {
        add(
            EVIDENCE_REFUSAL.EXPIRED,
            "expiresAt",
            "already expired"
        );
    }

    return Object.freeze({
        ok: refusals.length === 0,
        refusals: Object.freeze(refusals)
    });

}


// ============================================================
// THE READINESS LADDER
// ============================================================
//
// Five rungs, and the top one is NOT activation.
//
// CP229 owns ACTIVATION_STATE, whose last value is
// PRODUCTION_ENABLED. Nothing in CP248 may produce that value:
// a provider being ELIGIBLE is a statement about evidence, and
// turning evidence into a live rail is the CP239-CP246 control
// plane's job, through an approval, a handoff and an
// execution, each with its own authority.
//
// Keeping the two ladders in separate modules is what stops a
// future refactor from finding a single enum with
// PRODUCTION_ENABLED one index above PRODUCTION_ELIGIBLE and
// "simplifying" the gap away.

export const PROVIDER_READINESS = Object.freeze({

    /** Nothing has been established. The state today. */
    PROVIDER_NOT_ASSESSED: "PROVIDER_NOT_ASSESSED",

    /** A contract states the requirements. Proves nothing. */
    PROVIDER_CONTRACT_READY: "PROVIDER_CONTRACT_READY",

    /** Every required commercial claim has qualifying evidence. */
    PROVIDER_EVIDENCE_COMPLETE: "PROVIDER_EVIDENCE_COMPLETE",

    /** Credentials and configuration exist for the rail. */
    PROVIDER_CONFIGURED: "PROVIDER_CONFIGURED",

    /** The configuration has been independently verified. */
    PROVIDER_VERIFIED: "PROVIDER_VERIFIED",

    /**
     * Everything CP248 can speak to is satisfied.
     *
     * This is the CEILING of this module. It is an input to a
     * production approval, never a substitute for one.
     */
    PRODUCTION_ELIGIBLE: "PRODUCTION_ELIGIBLE"

});

/** Rung order. Index IS the rank. */
export const READINESS_LADDER = Object.freeze([
    PROVIDER_READINESS.PROVIDER_NOT_ASSESSED,
    PROVIDER_READINESS.PROVIDER_CONTRACT_READY,
    PROVIDER_READINESS.PROVIDER_EVIDENCE_COMPLETE,
    PROVIDER_READINESS.PROVIDER_CONFIGURED,
    PROVIDER_READINESS.PROVIDER_VERIFIED,
    PROVIDER_READINESS.PRODUCTION_ELIGIBLE
]);

/**
 * A state this module must never be able to produce.
 *
 * Asserted by the suite rather than merely commented: a
 * mutation that adds it to the ladder is then a failing test,
 * not a code review question.
 */
export const FORBIDDEN_READINESS_STATE = "PRODUCTION_ENABLED";

export function readinessRank(value) {
    if (typeof value !== "string") {
        return -1;
    }
    return READINESS_LADDER.indexOf(value);
}

export const ELIGIBILITY_BLOCKER = Object.freeze({
    EVIDENCE_MISSING: "EVIDENCE_MISSING",
    EVIDENCE_INVALID: "EVIDENCE_INVALID",
    EVIDENCE_EXPIRED: "EVIDENCE_EXPIRED",
    PROVENANCE_TOO_WEAK: "PROVENANCE_TOO_WEAK",
    NETWORK_NOT_SCOPED: "NETWORK_NOT_SCOPED",
    DIRECTION_NOT_SCOPED: "DIRECTION_NOT_SCOPED",
    PROVIDER_MISMATCH: "PROVIDER_MISMATCH",
    CREDENTIAL_NOT_CONFIGURED: "CREDENTIAL_NOT_CONFIGURED",
    CREDENTIAL_NOT_VERIFIED: "CREDENTIAL_NOT_VERIFIED",
    TECHNICAL_COMPATIBILITY_NOT_ESTABLISHED:
        "TECHNICAL_COMPATIBILITY_NOT_ESTABLISHED",
    DESTINATION_OWNERSHIP_NOT_PROVEN:
        "DESTINATION_OWNERSHIP_NOT_PROVEN",
    COMPLIANCE_NOT_ESTABLISHED: "COMPLIANCE_NOT_ESTABLISHED"
});

/**
 * Derives commercial eligibility for ONE provider on ONE
 * network in ONE direction, from evidence alone.
 *
 * Every input that could shortcut the answer is either refused
 * (conclusion fields) or supplied as a separately-derived
 * fact the caller cannot fabricate into a pass: passing
 * `technicalCompatibility: true` without the other evidence
 * still returns blockers, because the evidence loop runs
 * regardless.
 *
 * @param {object} request
 * @param {string} request.provider
 * @param {string} request.network
 * @param {string} request.direction
 * @param {Array}  request.evidence
 * @param {object} [request.facts] - separately derived
 * @param {object} [options] - knownNetwork, now
 */
export function evaluateCommercialEligibility(request, options = {}) {

    const source = Object(request);

    const provider = own(source, "provider");
    const network = own(source, "network");
    const direction = own(source, "direction");
    const records = own(source, "evidence");
    const facts = Object(own(source, "facts") ?? {});

    const blockers = [];
    const satisfied = [];
    const missing = [];

    const block = (code, type, detail) =>
        blockers.push(Object.freeze({ code, type, detail }));

    // A caller may not hand us a conclusion at the top level
    // either. Checked before anything else so that a hostile
    // request cannot reach the evidence loop at all.
    const conclusion = carriesForbiddenConclusion(source);

    if (conclusion) {
        return Object.freeze({
            state: PROVIDER_READINESS.PROVIDER_NOT_ASSESSED,
            blockers: Object.freeze([
                Object.freeze({
                    code: ELIGIBILITY_BLOCKER.EVIDENCE_INVALID,
                    type: null,
                    detail:
                        `caller supplied "${conclusion}", which is ` +
                        "a conclusion and not evidence"
                })
            ]),
            satisfied: Object.freeze([]),
            missing: Object.freeze(ALL_COMMERCIAL_EVIDENCE.slice()),
            productionEnabled: false
        });
    }

    const list = Array.isArray(records) ? records : [];

    /** type -> the strongest VALID record for this rail. */
    const best = new Map();

    for (const record of list) {

        const result = validateCommercialEvidence(record, options);

        if (!result.ok) {
            const expired = result.refusals.some(
                (r) => r.code === EVIDENCE_REFUSAL.EXPIRED
            );
            const weak = result.refusals.some(
                (r) => r.code === EVIDENCE_REFUSAL.PROVENANCE_TOO_WEAK
            );

            block(
                expired
                    ? ELIGIBILITY_BLOCKER.EVIDENCE_EXPIRED
                    : weak
                        ? ELIGIBILITY_BLOCKER.PROVENANCE_TOO_WEAK
                        : ELIGIBILITY_BLOCKER.EVIDENCE_INVALID,
                own(Object(record), "type") ?? null,
                result.refusals[0].code
            );

            continue;
        }

        const type = own(record, "type");

        // Evidence about a DIFFERENT provider is not evidence
        // about this one, however valid it is in itself.
        if (own(record, "provider") !== provider) {
            block(
                ELIGIBILITY_BLOCKER.PROVIDER_MISMATCH,
                type,
                "evidence names a different provider"
            );
            continue;
        }

        if (NETWORK_SCOPED_EVIDENCE.includes(type) &&
            own(record, "network") !== network) {
            block(
                ELIGIBILITY_BLOCKER.NETWORK_NOT_SCOPED,
                type,
                "evidence is for a different network"
            );
            continue;
        }

        if (DIRECTION_SCOPED_EVIDENCE.includes(type) &&
            own(record, "direction") !== direction) {
            block(
                ELIGIBILITY_BLOCKER.DIRECTION_NOT_SCOPED,
                type,
                "evidence is for a different direction"
            );
            continue;
        }

        const rank = provenanceRank(own(record, "provenance"));
        const held = best.get(type);

        if (!held || rank > held.rank) {
            best.set(type, { rank, record });
        }

    }

    for (const type of ALL_COMMERCIAL_EVIDENCE) {
        if (best.has(type)) {
            satisfied.push(type);
        } else {
            missing.push(type);
            block(
                ELIGIBILITY_BLOCKER.EVIDENCE_MISSING,
                type,
                "no qualifying evidence"
            );
        }
    }

    // ---- facts derived elsewhere, never asserted here ----

    if (own(facts, "technicalCompatibility") !== true) {
        block(
            ELIGIBILITY_BLOCKER.TECHNICAL_COMPATIBILITY_NOT_ESTABLISHED,
            null,
            "ProviderCompatibilityContract (CP231) has not " +
            "returned a verified compatibility for this rail"
        );
    }

    if (own(facts, "credentialConfigured") !== true) {
        block(
            ELIGIBILITY_BLOCKER.CREDENTIAL_NOT_CONFIGURED,
            null,
            "no credential is configured for this rail"
        );
    }

    if (own(facts, "credentialVerified") !== true) {
        block(
            ELIGIBILITY_BLOCKER.CREDENTIAL_NOT_VERIFIED,
            null,
            "the configured credential has not been verified"
        );
    }

    if (direction === DIRECTION.PAYOUT &&
        own(facts, "destinationOwnershipAvailable") !== true) {
        block(
            ELIGIBILITY_BLOCKER.DESTINATION_OWNERSHIP_NOT_PROVEN,
            null,
            "no destination ownership mechanism is established"
        );
    }

    if (own(facts, "complianceEstablished") !== true) {
        block(
            ELIGIBILITY_BLOCKER.COMPLIANCE_NOT_ESTABLISHED,
            null,
            "CommercialComplianceEvidenceContract has not " +
            "returned an established programme"
        );
    }

    // ---- the rung ----

    const evidenceComplete = missing.length === 0 &&
        !blockers.some(
            (b) =>
                b.code === ELIGIBILITY_BLOCKER.EVIDENCE_INVALID ||
                b.code === ELIGIBILITY_BLOCKER.EVIDENCE_EXPIRED ||
                b.code === ELIGIBILITY_BLOCKER.PROVENANCE_TOO_WEAK ||
                b.code === ELIGIBILITY_BLOCKER.PROVIDER_MISMATCH ||
                b.code === ELIGIBILITY_BLOCKER.NETWORK_NOT_SCOPED ||
                b.code === ELIGIBILITY_BLOCKER.DIRECTION_NOT_SCOPED
        );

    let state = PROVIDER_READINESS.PROVIDER_CONTRACT_READY;

    if (evidenceComplete) {

        state = PROVIDER_READINESS.PROVIDER_EVIDENCE_COMPLETE;

        if (own(facts, "credentialConfigured") === true) {
            state = PROVIDER_READINESS.PROVIDER_CONFIGURED;

            if (own(facts, "credentialVerified") === true &&
                own(facts, "technicalCompatibility") === true) {
                state = PROVIDER_READINESS.PROVIDER_VERIFIED;

                if (blockers.length === 0) {
                    state = PROVIDER_READINESS.PRODUCTION_ELIGIBLE;
                }
            }
        }

    }

    return Object.freeze({
        state,
        blockers: Object.freeze(blockers),
        satisfied: Object.freeze(satisfied),
        missing: Object.freeze(missing),

        // Stated, not computed. CP248 cannot enable anything,
        // and says so in its own output so that a consumer
        // reading only the result still learns it.
        productionEnabled: false
    });

}


// ============================================================
// POSTURE
// ============================================================

/**
 * What CP248 can say about commercial readiness right now.
 *
 * Takes no arguments and reads no configuration: the answer
 * is a property of the repository, not of a deployment.
 */
export function describeCommercialProviderPosture() {

    return Object.freeze({
        asset: COMMERCIAL_ASSET,
        commercialEvidenceTypes: ALL_COMMERCIAL_EVIDENCE.length,
        delegatedEvidenceTypes: DELEGATED_EVIDENCE_TYPES.length,
        provenanceRungs: PROVENANCE_LADDER.length,
        readinessRungs: READINESS_LADDER.length,

        // Measured, not aspirational.
        providersAssessed: 0,
        providersEligible: 0,
        evidenceRecordsHeld: 0,

        // Every freshness period in FRESHNESS_POLICY.
        freshnessPeriodsEstablished: 0,
        freshnessPeriodsExternal:
            Object.keys(FRESHNESS_POLICY).length,

        ceiling: PROVIDER_READINESS.PRODUCTION_ELIGIBLE,
        canEnableProduction: false,
        contactsProviders: false,
        storesSecrets: false
    });

}


// ============================================================
// CREDENTIAL EVIDENCE - METADATA ONLY
// ============================================================
//
// A credential record says a credential EXISTS and has been
// checked. It never carries the credential.
//
// The reason is narrow and practical: anything this module
// accepts can reach a stack trace, a log line, an error
// response or a test fixture. CP231 reached the same
// conclusion for provider posture, and CP248 restates it for
// the record itself rather than importing it, so that
// deleting CP231 cannot silently widen this boundary.
//
// A fingerprint is allowed because it is one-way and because
// rotation is otherwise unverifiable: without it, "the key
// changed" and "the key did not change" look identical.

/** What a credential record may carry. Nothing else. */
export const CREDENTIAL_FIELDS = Object.freeze([
    "credentialClass",
    "provider",
    "environment",
    "network",
    "direction",
    "createdAt",
    "expiresAt",
    "verificationState",
    "fingerprint"
]);

export const CREDENTIAL_CLASS = Object.freeze({
    API_KEY: "API_KEY",
    WEBHOOK_SIGNING: "WEBHOOK_SIGNING",
    PAYOUT_AUTHORISATION: "PAYOUT_AUTHORISATION",
    MUTUAL_TLS: "MUTUAL_TLS"
});

export const CREDENTIAL_ENVIRONMENT = Object.freeze({
    SANDBOX: "SANDBOX",
    PRODUCTION: "PRODUCTION"
});

export const CREDENTIAL_VERIFICATION = Object.freeze({
    NOT_VERIFIED: "NOT_VERIFIED",
    VERIFIED: "VERIFIED",
    FAILED: "FAILED",
    REVOKED: "REVOKED"
});

export const CREDENTIAL_REFUSAL = Object.freeze({
    NOT_AN_OBJECT: "NOT_AN_OBJECT",
    UNKNOWN_FIELD: "UNKNOWN_FIELD",
    MISSING_FIELD: "MISSING_FIELD",
    SECRET_FIELD: "SECRET_FIELD",
    SECRET_VALUE: "SECRET_VALUE",
    UNKNOWN_CLASS: "UNKNOWN_CLASS",
    UNKNOWN_ENVIRONMENT: "UNKNOWN_ENVIRONMENT",
    UNKNOWN_VERIFICATION: "UNKNOWN_VERIFICATION",
    FINGERPRINT_NOT_A_DIGEST: "FINGERPRINT_NOT_A_DIGEST",
    TIMESTAMP_NOT_ISO: "TIMESTAMP_NOT_ISO",
    EXPIRED: "EXPIRED"
});

/**
 * A fingerprint must LOOK like a digest.
 *
 * Hex, 64 characters, which is a SHA-256. The check exists
 * so that a caller cannot put the key itself in the
 * fingerprint field and have it stored forever: a real
 * secret is almost never 64 hex characters, and one that is
 * would already be indistinguishable from its own digest.
 */
export function isDigestFingerprint(value) {
    return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}

/**
 * Validates a credential RECORD.
 *
 * Refuses secret-shaped names and secret-shaped values
 * separately: the first catches `apiKey`, the second catches
 * someone hiding the same string in `environment`.
 */
export function validateCredentialRecord(record, options = {}) {

    const refusals = [];
    const add = (code, field, detail) =>
        refusals.push(Object.freeze({ code, field, detail }));

    if (record === null || typeof record !== "object" ||
        Array.isArray(record)) {
        return Object.freeze({
            ok: false,
            refusals: Object.freeze([
                Object.freeze({
                    code: CREDENTIAL_REFUSAL.NOT_AN_OBJECT,
                    field: null,
                    detail: "not an object"
                })
            ])
        });
    }

    for (const key of Object.keys(record)) {
        if (!CREDENTIAL_FIELDS.includes(key)) {
            add(
                CREDENTIAL_REFUSAL.UNKNOWN_FIELD,
                key,
                "not a credential field"
            );
        }
    }

    const secretField = carriesSecretField(record);
    if (secretField) {
        add(
            CREDENTIAL_REFUSAL.SECRET_FIELD,
            secretField,
            "a credential record never carries the credential"
        );
    }

    // The fingerprint is exempt from the value scan: a digest
    // is long, unbroken and high-entropy by construction, and
    // would otherwise trip looksLikeSecretValue every time.
    for (const key of Object.keys(record)) {
        if (key === "fingerprint") {
            continue;
        }
        if (looksLikeSecretValue(record[key])) {
            add(
                CREDENTIAL_REFUSAL.SECRET_VALUE,
                key,
                "value looks like a secret"
            );
        }
    }

    for (const field of ["credentialClass", "provider",
        "environment", "verificationState"]) {
        if (own(record, field) === undefined) {
            add(CREDENTIAL_REFUSAL.MISSING_FIELD, field, "required");
        }
    }

    const klass = own(record, "credentialClass");
    if (klass !== undefined &&
        own(CREDENTIAL_CLASS, klass) !== klass) {
        add(
            CREDENTIAL_REFUSAL.UNKNOWN_CLASS,
            "credentialClass",
            "not a credential class"
        );
    }

    const environment = own(record, "environment");
    if (environment !== undefined &&
        own(CREDENTIAL_ENVIRONMENT, environment) !== environment) {
        add(
            CREDENTIAL_REFUSAL.UNKNOWN_ENVIRONMENT,
            "environment",
            "not SANDBOX or PRODUCTION"
        );
    }

    const verification = own(record, "verificationState");
    if (verification !== undefined &&
        own(CREDENTIAL_VERIFICATION, verification) !== verification) {
        add(
            CREDENTIAL_REFUSAL.UNKNOWN_VERIFICATION,
            "verificationState",
            "not a verification state"
        );
    }

    const fingerprint = own(record, "fingerprint");
    if (fingerprint !== undefined &&
        !isDigestFingerprint(fingerprint)) {
        add(
            CREDENTIAL_REFUSAL.FINGERPRINT_NOT_A_DIGEST,
            "fingerprint",
            "expected 64 lowercase hex characters"
        );
    }

    for (const field of ["createdAt", "expiresAt"]) {
        const value = own(record, field);
        if (value !== undefined && !isIsoInstant(value)) {
            add(
                CREDENTIAL_REFUSAL.TIMESTAMP_NOT_ISO,
                field,
                "not an ISO-8601 UTC millisecond instant"
            );
        }
    }

    const expiresAt = own(record, "expiresAt");
    if (isIsoInstant(expiresAt) && Number.isFinite(options.now) &&
        Date.parse(expiresAt) <= options.now) {
        add(CREDENTIAL_REFUSAL.EXPIRED, "expiresAt", "already expired");
    }

    return Object.freeze({
        ok: refusals.length === 0,
        refusals: Object.freeze(refusals)
    });

}


// ============================================================
// THE COMPATIBILITY MATRIX
// ============================================================
//
// Phase 15. Every cell is either a module that answers the
// question today, or EXTERNAL_VERIFICATION_REQUIRED.
//
// Nothing is marked satisfied. A contract existing is not a
// requirement being met, and the brief was explicit that it
// must not be read as one.

export const MATRIX_OWNER = Object.freeze({
    CP229: "NetworkActivationContract (CP229)",
    CP231: "ProviderCompatibilityContract (CP231)",
    CP232: "ProductionApprovalContract (CP232)",
    CP247_DEPOSIT: "DepositProviderContract (CP247)",
    CP247_PAYOUT: "PayoutProviderContract (CP247)",
    CP248_PROVIDER: "CommercialProviderEvidenceContract (CP248)",
    CP248_DESTINATION: "DestinationOwnershipContract (CP248)",
    CP248_COMPLIANCE:
        "CommercialComplianceEvidenceContract (CP248)",
    NONE: "NOTHING ANSWERS THIS"
});

/**
 * requirement -> { deposit, payout, network, compliance,
 *                  externalEvidence, satisfied }
 *
 * `satisfied` is false on every row. That is the measurement.
 */
export const COMPATIBILITY_MATRIX = Object.freeze({

    PROVIDER_IDENTITY: Object.freeze({
        deposit: MATRIX_OWNER.CP231,
        payout: MATRIX_OWNER.CP231,
        network: MATRIX_OWNER.CP229,
        compliance: MATRIX_OWNER.CP248_PROVIDER,
        externalEvidence: "company register",
        satisfied: false
    }),

    USDT_CAPABILITY: Object.freeze({
        deposit: MATRIX_OWNER.CP231,
        payout: MATRIX_OWNER.CP231,
        network: MATRIX_OWNER.CP229,
        compliance: null,
        externalEvidence: "provider documentation",
        satisfied: false
    }),

    NETWORK_SUPPORT: Object.freeze({
        deposit: MATRIX_OWNER.CP229,
        payout: MATRIX_OWNER.CP229,
        network: MATRIX_OWNER.CP229,
        compliance: null,
        externalEvidence: "provider documentation, per chain",
        satisfied: false
    }),

    WEBHOOK_AUTHENTICITY: Object.freeze({
        deposit: MATRIX_OWNER.CP247_DEPOSIT,
        payout: null,
        network: null,
        compliance: null,
        externalEvidence: "provider signing scheme",
        satisfied: false
    }),

    EVENT_IDEMPOTENCY: Object.freeze({
        deposit: MATRIX_OWNER.CP247_DEPOSIT,
        payout: null,
        network: null,
        compliance: null,
        externalEvidence: "provider event semantics",
        satisfied: false
    }),

    PAYOUT_IDEMPOTENCY: Object.freeze({
        deposit: null,
        payout: MATRIX_OWNER.CP247_PAYOUT,
        network: null,
        compliance: null,
        externalEvidence: "provider idempotency semantics",
        satisfied: false
    }),

    PROVIDER_LOOKUP: Object.freeze({
        deposit: MATRIX_OWNER.CP231,
        payout: MATRIX_OWNER.CP247_PAYOUT,
        network: null,
        compliance: null,
        externalEvidence: "provider API",
        satisfied: false
    }),

    UNKNOWN_OUTCOME_RECOVERY: Object.freeze({
        deposit: MATRIX_OWNER.CP231,
        payout: MATRIX_OWNER.CP247_PAYOUT,
        network: null,
        compliance: null,
        externalEvidence: "provider reconciliation API",
        satisfied: false
    }),

    DESTINATION_OWNERSHIP: Object.freeze({
        deposit: null,
        payout: MATRIX_OWNER.CP248_DESTINATION,
        network: MATRIX_OWNER.CP248_DESTINATION,
        compliance: MATRIX_OWNER.CP248_COMPLIANCE,
        externalEvidence: EXTERNAL_VERIFICATION_REQUIRED,
        satisfied: false
    }),

    KYC: Object.freeze({
        deposit: MATRIX_OWNER.CP248_COMPLIANCE,
        payout: MATRIX_OWNER.CP248_COMPLIANCE,
        network: null,
        compliance: MATRIX_OWNER.CP248_COMPLIANCE,
        externalEvidence: EXTERNAL_VERIFICATION_REQUIRED,
        satisfied: false
    }),

    AML: Object.freeze({
        deposit: MATRIX_OWNER.CP248_COMPLIANCE,
        payout: MATRIX_OWNER.CP248_COMPLIANCE,
        network: null,
        compliance: MATRIX_OWNER.CP248_COMPLIANCE,
        externalEvidence: EXTERNAL_VERIFICATION_REQUIRED,
        satisfied: false
    }),

    SANCTIONS: Object.freeze({
        deposit: MATRIX_OWNER.CP248_COMPLIANCE,
        payout: MATRIX_OWNER.CP248_COMPLIANCE,
        network: null,
        compliance: MATRIX_OWNER.CP248_COMPLIANCE,
        externalEvidence: EXTERNAL_VERIFICATION_REQUIRED,
        satisfied: false
    }),

    JURISDICTION: Object.freeze({
        deposit: MATRIX_OWNER.CP248_COMPLIANCE,
        payout: MATRIX_OWNER.CP248_COMPLIANCE,
        network: null,
        compliance: MATRIX_OWNER.CP248_COMPLIANCE,
        externalEvidence: EXTERNAL_VERIFICATION_REQUIRED,
        satisfied: false
    }),

    TRANSACTION_MONITORING: Object.freeze({
        deposit: MATRIX_OWNER.NONE,
        payout: MATRIX_OWNER.NONE,
        network: null,
        compliance: MATRIX_OWNER.CP248_COMPLIANCE,
        externalEvidence: EXTERNAL_VERIFICATION_REQUIRED,
        satisfied: false
    }),

    RECONCILIATION: Object.freeze({
        deposit: MATRIX_OWNER.CP232,
        payout: MATRIX_OWNER.CP232,
        network: null,
        compliance: null,
        externalEvidence: "provider statement of record",
        satisfied: false
    })

});

export const MATRIX_ROWS = Object.freeze(
    Object.keys(COMPATIBILITY_MATRIX)
);

/** True when no matrix row claims to be satisfied. */
export function noMatrixRowSatisfied() {
    return MATRIX_ROWS.every(
        (row) => COMPATIBILITY_MATRIX[row].satisfied === false
    );
}

/** Rows nothing in the tree answers. Measured, not asserted. */
export function unansweredMatrixRows() {
    return Object.freeze(
        MATRIX_ROWS.filter((row) => {
            const cell = COMPATIBILITY_MATRIX[row];
            return cell.deposit === MATRIX_OWNER.NONE ||
                cell.payout === MATRIX_OWNER.NONE;
        })
    );
}

export default {
    COMMERCIAL_ASSET,
    COMMERCIAL_EVIDENCE,
    ALL_COMMERCIAL_EVIDENCE,
    DELEGATED_TECHNICAL_EVIDENCE,
    DELEGATED_EVIDENCE_TYPES,
    PROVENANCE,
    PROVENANCE_LADDER,
    NEVER_QUALIFYING_PROVENANCE,
    REQUIRED_PROVENANCE,
    FRESHNESS_REQUIREMENT,
    FRESHNESS_POLICY,
    EXTERNAL_VERIFICATION_REQUIRED,
    FORBIDDEN_CONCLUSION_FIELDS,
    FORBIDDEN_SECRET_FIELDS,
    EVIDENCE_FIELDS,
    REQUIRED_EVIDENCE_FIELDS,
    NETWORK_SCOPED_EVIDENCE,
    DIRECTION_SCOPED_EVIDENCE,
    DIRECTION,
    EVIDENCE_REFUSAL,
    EVIDENCE_LIMITS,
    PROVIDER_READINESS,
    READINESS_LADDER,
    FORBIDDEN_READINESS_STATE,
    ELIGIBILITY_BLOCKER,
    isCommercialEvidenceType,
    isDelegatedEvidenceType,
    isProvenance,
    provenanceRank,
    provenanceSatisfies,
    freshnessPolicyFor,
    freshnessPolicyIsTotal,
    carriesForbiddenField,
    carriesForbiddenConclusion,
    carriesSecretField,
    carriesSecretValue,
    looksLikeSecretValue,
    isCleanLabel,
    isIsoInstant,
    buildEvidenceIdentity,
    validateCommercialEvidence,
    readinessRank,
    evaluateCommercialEligibility,
    describeCommercialProviderPosture,
    CREDENTIAL_FIELDS,
    CREDENTIAL_CLASS,
    CREDENTIAL_ENVIRONMENT,
    CREDENTIAL_VERIFICATION,
    CREDENTIAL_REFUSAL,
    isDigestFingerprint,
    validateCredentialRecord,
    MATRIX_OWNER,
    COMPATIBILITY_MATRIX,
    MATRIX_ROWS,
    noMatrixRowSatisfied,
    unansweredMatrixRows
};

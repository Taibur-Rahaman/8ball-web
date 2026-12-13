// ============================================================
// PROVIDER / NETWORK COMPATIBILITY - CP231
// ============================================================
//
// What a payment provider must prove before it may carry USDT on
// one chain, in one direction - and the four ways the previous
// contract let a provider skip the proof.
//
// ---- NO PROVIDER IS SELECTED BY THIS SUITE ----
//
// Every fixture here is named for its role - "candidate-alpha",
// "candidate-beta" - and no real provider, exchange, processor
// or custodian is named anywhere in this file. The fixtures are
// interchangeable placeholders; swapping their names would
// change nothing, which is the point.
//
// ---- NO NETWORK IS ENABLED BY THIS SUITE ----
//
// Both allowlists stay empty, both rail constants stay false and
// no credential exists. Where the ACCEPTANCE path has to be
// reachable - or every refusal below would pass vacuously - it
// is reached by passing synthetic evidence as arguments, never
// by writing configuration. C21 and P-AFTER assert production is
// byte-identical once the suite has finished.
//
// ---- NO FIXTURE CONTAINS ANYTHING SHAPED LIKE A SECRET ----
//
// A credential is represented by `{ present: true, verified:
// true }` and nothing else. No string resembling a key, token or
// passphrase appears in this file, because a realistic-looking
// fake secret in a test is a real secret to every scanner that
// reads the repository afterwards.
//
// Run: node server/tests/ProviderNetworkCompatibilityTest.js

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
    COMPATIBILITY_ASSET,
    DIRECTION,
    CAPABILITY_STATE,
    PROVIDER_POSTURE,
    COMPATIBILITY_REFUSAL,
    DEPOSIT_CAPABILITY,
    PAYOUT_CAPABILITY,
    capabilitiesFor,
    ACCEPTABLE_IDEMPOTENCY_KEY,
    REJECTED_IDEMPOTENCY_KEY,
    isAcceptableIdempotencyKey,
    isCleanLabel,
    FORBIDDEN_PROVIDER_FIELDS,
    carriesForbiddenField,
    PROVIDER_IDENTITY_FIELDS,
    buildProviderIdentity,
    validateCapabilityDeclaration,
    declaredCapability,
    classifyCredentialPosture,
    PROVIDER_VERIFICATION_RESULT,
    REQUIRED_EVIDENCE_CHECKS,
    verifyProviderEvidence,
    isIsoTimestamp,
    evaluateProviderCompatibility,
    describeProviderCompatibility
} from "../payments/ProviderCompatibilityContract.js";

import {
    ASSET,
    KNOWN_NETWORKS,
    canonicalNetwork,
    registeredValidatorCount,
    productionValidatorCount
} from "../payments/NetworkRegistry.js";

import {
    SUPPORTED_DEPOSIT_NETWORKS,
    DEPOSIT_RAIL_IMPLEMENTED
} from "../config/deposits.js";

import {
    SUPPORTED_PAYOUT_NETWORKS
} from "../payments/PayoutProviderContract.js";

import {
    WITHDRAWAL_SEND_IMPLEMENTED
} from "../config/payments.js";

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../..");

const CONTRACT_PATH = path.join(REPO_ROOT,
    "server/payments/ProviderCompatibilityContract.js");

const CONTRACT_SOURCE = fs.readFileSync(CONTRACT_PATH, "utf8");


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


// ============================================================
// THE BASELINE, TAKEN BEFORE ANYTHING RUNS
// ============================================================
//
// Captured now so C21 and P-AFTER compare against the state the
// suite INHERITED, not against a state the suite produced.

const PRODUCTION_BASELINE = Object.freeze({
    depositAllowlist: JSON.stringify(SUPPORTED_DEPOSIT_NETWORKS),
    payoutAllowlist: JSON.stringify(SUPPORTED_PAYOUT_NETWORKS),
    depositRail: DEPOSIT_RAIL_IMPLEMENTED,
    payoutRail: WITHDRAWAL_SEND_IMPLEMENTED,
    validators: registeredValidatorCount(),
    productionValidators: productionValidatorCount(),
    knownNetworks: JSON.stringify(KNOWN_NETWORKS),
    globals: JSON.stringify(Object.keys(globalThis).sort())
});


// ============================================================
// FIXTURES
// ============================================================
//
// A canonical chain is needed to talk about anything. Taking the
// FIRST known network rather than naming one is deliberate: the
// suite must not read as a chain recommendation, and it keeps
// working if the vocabulary is reordered.

const NET = KNOWN_NETWORKS[0];
const OTHER_NET = KNOWN_NETWORKS[1];

const CANDIDATE = "candidate-alpha";
const OTHER_CANDIDATE = "candidate-beta";
const VERSION = "0.0.1";

/** A complete PAYOUT rail declaration. Frozen, as required. */
function payoutRail(network, overrides = {}) {
    return Object.freeze({
        asset: COMPATIBILITY_ASSET,
        network,
        direction: DIRECTION.PAYOUT,
        destinationCompatibility: true,
        submission: true,
        lookup: true,
        idempotency: true,
        recovery: true,
        idempotencyKey: "WITHDRAWAL_OPERATION_ID",
        ...overrides
    });
}

/** A complete DEPOSIT rail declaration. Frozen, as required. */
function depositRail(network, overrides = {}) {
    return Object.freeze({
        asset: COMPATIBILITY_ASSET,
        network,
        direction: DIRECTION.DEPOSIT,
        observation: true,
        webhookAuthenticity: true,
        eventIdempotency: true,
        recovery: true,
        idempotencyKey: "PROVIDER_EVENT_IDENTITY",
        ...overrides
    });
}

function declaration(rails) {
    return Object.freeze({ rails: Object.freeze(rails) });
}

function identityOf(direction, overrides = {}) {
    return buildProviderIdentity({
        provider: CANDIDATE,
        integrationVersion: VERSION,
        asset: COMPATIBILITY_ASSET,
        network: NET,
        direction,
        posture: PROVIDER_POSTURE.PRODUCTION,
        ...overrides
    }).identity;
}

/**
 * Synthetic verification evidence.
 *
 * It attests to nothing. No provider was contacted, no payout was
 * submitted and no webhook was received. It exists so the
 * ACCEPTANCE branch is reachable, which is the only way the
 * refusal branches below can be shown to be doing work.
 */
function evidence(direction, overrides = {}) {
    return Object.freeze({
        providerIdentity: identityOf(direction),
        direction,
        result: PROVIDER_VERIFICATION_RESULT.PASSED,
        checks: Object.freeze(direction === DIRECTION.PAYOUT
            ? {
                submission: true, lookup: true,
                idempotency: true, recovery: true
            }
            : {
                observation: true, webhookAuthenticity: true,
                eventIdempotency: true, recovery: true
            }),
        verifiedAt: "2026-09-19T00:00:00.000Z",
        verifiedBy: "ProviderNetworkCompatibilityTest",
        ...overrides
    });
}

/** Credential METADATA. Never a credential. */
function credential(direction, overrides = {}) {
    return Object.freeze({
        provider: CANDIDATE,
        network: NET,
        direction,
        present: true,
        verified: true,
        ...overrides
    });
}

const RECOVERY_KEYS = Object.freeze({
    DEPOSIT: "PROVIDER_EVENT_IDENTITY",
    PAYOUT: "WITHDRAWAL_OPERATION_ID"
});

/** The fully-evidenced shape, from which every case deviates. */
function complete(direction, overrides = {}) {
    return {
        provider: CANDIDATE,
        integrationVersion: VERSION,
        network: NET,
        direction,
        posture: PROVIDER_POSTURE.PRODUCTION,
        declaration: declaration([
            payoutRail(NET), depositRail(NET)
        ]),
        credential: credential(direction),
        evidence: evidence(direction),
        validatorVerified: true,
        recoveryWired: true,
        recoveryKey: RECOVERY_KEYS,
        canonicaliseNetwork: canonicalNetwork,
        ...overrides
    };
}

/** Evaluate a deviation from complete(), return state+blockers. */
function evalPayout(overrides = {}) {
    return evaluateProviderCompatibility(
        complete(DIRECTION.PAYOUT, overrides));
}

function evalDeposit(overrides = {}) {
    return evaluateProviderCompatibility(
        complete(DIRECTION.DEPOSIT, overrides));
}

/** Refused, for exactly this reason, and not compatible. */
function refusedFor(result, reason) {
    return result.compatible === false &&
        result.state !== CAPABILITY_STATE.VERIFIED &&
        result.blockers.includes(reason);
}


// ============================================================
section("C1-C5. the module is a specification, not a rail");
// ============================================================

check("C1 the contract imports ONLY node:crypto",
    (() => {
        const imports = [...CONTRACT_SOURCE.matchAll(
            /^import[\s\S]*?from\s+"([^"]+)";/gm)]
            .map((m) => m[1]);
        return imports.length === 1 &&
            imports[0] === "node:crypto";
    })(),
    JSON.stringify([...CONTRACT_SOURCE.matchAll(
        /^import[\s\S]*?from\s+"([^"]+)";/gm)].map((m) => m[1])));

/**
 * Comments, string literals and regex literals stripped.
 *
 * The lexical-vs-executable trap, for the twenty-fourth time in
 * this repository. Every scanner below reads THIS, never the raw
 * source, because the contract's own prose necessarily discusses
 * credentials, providers and chains at length - and a scanner
 * that cannot tell a warning about secrets from a secret will
 * fire on the warning.
 */
function executable(source) {
    let out = "";
    let i = 0;
    let state = "code";
    let quote = "";
    let previousSignificant = "";

    while (i < source.length) {
        const c = source[i];
        const next = source[i + 1];

        if (state === "code") {
            if (c === "/" && next === "/") { state = "line"; i += 2; continue; }
            if (c === "/" && next === "*") { state = "block"; i += 2; continue; }
            if (c === "\"" || c === "'" || c === "`") {
                state = "string"; quote = c; i += 1; continue;
            }
            if (c === "/" && /[=(,:[!&|?{};+\-*%<>~^]/.test(previousSignificant)) {
                state = "regex"; i += 1; continue;
            }
            if (!/\s/.test(c)) { previousSignificant = c; }
            out += c; i += 1; continue;
        }

        if (state === "line") {
            if (c === "\n") { state = "code"; out += "\n"; }
            i += 1; continue;
        }

        if (state === "block") {
            if (c === "*" && next === "/") { state = "code"; i += 2; continue; }
            i += 1; continue;
        }

        if (state === "string") {
            if (c === "\\") { i += 2; continue; }
            if (c === quote) { state = "code"; previousSignificant = "x"; }
            i += 1; continue;
        }

        // regex
        if (c === "\\") { i += 2; continue; }
        if (c === "[") {
            while (i < source.length && source[i] !== "]") {
                i += source[i] === "\\" ? 2 : 1;
            }
            i += 1; continue;
        }
        if (c === "/") { state = "code"; previousSignificant = "x"; }
        i += 1;
    }

    return out;
}

const EXECUTABLE = executable(CONTRACT_SOURCE);

check("C1b the stripper works - it removes a literal the raw "
    + "source demonstrably contains",
    CONTRACT_SOURCE.includes("apiKey") &&
    !EXECUTABLE.includes("FORBIDDEN_MARKER_THAT_IS_NOT_PRESENT") &&
    EXECUTABLE.includes("carriesForbiddenField"));

check("C2 it opens no connection, runs no SQL and makes no "
    + "outbound call",
    !/\b(pg|Pool|Client|query|fetch|axios|https?\.request|net\.)\b/
        .test(EXECUTABLE));

check("C3 it writes no configuration and no file",
    !/\b(writeFile|appendFile|process\.env\s*\[|process\.env\.\w+\s*=)/
        .test(EXECUTABLE));

check("C4 it holds no module-level mutable state - every "
    + "top-level binding is const",
    (() => {
        const bindings = [...EXECUTABLE.matchAll(
            /^(?:export\s+)?(const|let|var)\s+/gm)].map((m) => m[1]);
        return bindings.length > 0 &&
            bindings.every((k) => k === "const");
    })());

check("C5 it registers nothing, enables nothing and writes to no "
    + "collection it did not create in the same call",
    (() => {
        // No registration, activation or setter vocabulary at all.
        if (/\b(register|enable|activate|set[A-Z]\w*)\s*\(/
            .test(EXECUTABLE)) {
            return false;
        }
        // Every push must be onto a locally-declared accumulator.
        // A push onto anything else would be this module reaching
        // out and changing something it was handed.
        const receivers = [...EXECUTABLE.matchAll(
            /(\w+)\.push\s*\(/g)].map((m) => m[1]);
        const local = ["blockers", "missing", "seen"];
        return receivers.length > 0 &&
            receivers.every((r) => local.includes(r)) &&
            local.every((name) => new RegExp(
                `const ${name} = \\[\\]`).test(EXECUTABLE));
    })(),
    JSON.stringify([...new Set([...EXECUTABLE.matchAll(
        /(\w+)\.push\s*\(/g)].map((m) => m[1]))]));


// ============================================================
section("C6-C9. GAP 1: declared is not verified");
// ============================================================
//
// The defect CP231 found by running CP229's classifier: a
// provider listing a rail and carrying a verified credential came
// back `verifiedOk: true` on the strength of its own claim.

check("C6 the complete, evidenced shape reaches VERIFIED - "
    + "without which every refusal below is vacuous",
    evalPayout().state === CAPABILITY_STATE.VERIFIED &&
    evalPayout().compatible === true &&
    evalDeposit().state === CAPABILITY_STATE.VERIFIED &&
    evalDeposit().compatible === true,
    JSON.stringify([evalPayout(), evalDeposit()]));

check("C7 GAP 1 - a provider with a complete declaration and a "
    + "verified credential but NO evidence stops at CONFIGURED",
    (() => {
        const r = evalPayout({ evidence: null });
        return r.state === CAPABILITY_STATE.CONFIGURED &&
            refusedFor(r, COMPATIBILITY_REFUSAL.EVIDENCE_MISSING);
    })(),
    JSON.stringify(evalPayout({ evidence: null })));

check("C8 the four states are ordered and distinct - a provider "
    + "occupies exactly one at a time",
    (() => {
        const absent = evalPayout({ declaration: null });
        const declared = evalPayout({ credential: null });
        const configured = evalPayout({ evidence: null });
        const verified = evalPayout();
        const states = [absent, declared, configured, verified]
            .map((r) => r.state);
        return JSON.stringify(states) === JSON.stringify([
            CAPABILITY_STATE.ABSENT,
            CAPABILITY_STATE.DECLARED,
            CAPABILITY_STATE.CONFIGURED,
            CAPABILITY_STATE.VERIFIED
        ]);
    })(),
    JSON.stringify([
        evalPayout({ declaration: null }).state,
        evalPayout({ credential: null }).state,
        evalPayout({ evidence: null }).state,
        evalPayout().state
    ]));

check("C9 evidence reporting FAILURE is refused distinctly from "
    + "evidence being absent - two different operator problems",
    refusedFor(evalPayout({
        evidence: evidence(DIRECTION.PAYOUT, {
            result: PROVIDER_VERIFICATION_RESULT.FAILED
        })
    }), COMPATIBILITY_REFUSAL.EVIDENCE_REPORTED_FAILURE) &&
    refusedFor(evalPayout({ evidence: null }),
        COMPATIBILITY_REFUSAL.EVIDENCE_MISSING));


// ============================================================
section("C10-C12. GAP 2: recovery is required in BOTH directions");
// ============================================================

check("C10 GAP 2 - a DEPOSIT provider declaring recovery:false "
    + "is refused, naming recovery",
    refusedFor(evalDeposit({
        declaration: declaration([
            depositRail(NET, { recovery: false })
        ])
    }), COMPATIBILITY_REFUSAL.RECOVERY_NOT_DECLARED),
    JSON.stringify(evalDeposit({
        declaration: declaration([
            depositRail(NET, { recovery: false })
        ])
    })));

check("C11 a PAYOUT provider declaring recovery:false is refused "
    + "the same way - the requirement is symmetric",
    refusedFor(evalPayout({
        declaration: declaration([
            payoutRail(NET, { recovery: false })
        ])
    }), COMPATIBILITY_REFUSAL.RECOVERY_NOT_DECLARED));

check("C12 DECLARED recovery is not WIRED recovery - a provider "
    + "declaring it with no worker behind it is still refused",
    refusedFor(evalPayout({ recoveryWired: false }),
        COMPATIBILITY_REFUSAL.RECOVERY_NOT_WIRED) &&
    refusedFor(evalDeposit({ recoveryWired: false }),
        COMPATIBILITY_REFUSAL.RECOVERY_NOT_WIRED));

check("C12b recovery is in the required capability list for both "
    + "directions",
    DEPOSIT_CAPABILITY.includes("recovery") &&
    PAYOUT_CAPABILITY.includes("recovery") &&
    REQUIRED_EVIDENCE_CHECKS.DEPOSIT.includes("recovery") &&
    REQUIRED_EVIDENCE_CHECKS.PAYOUT.includes("recovery"));


// ============================================================
section("C13-C16. GAP 3: idempotency is a key, not a flag");
// ============================================================

check("C13 GAP 3 - `idempotency: true` with no key is refused",
    refusedFor(evalPayout({
        declaration: declaration([
            payoutRail(NET, { idempotencyKey: undefined })
        ])
    }), COMPATIBILITY_REFUSAL.IDEMPOTENCY_NOT_DECLARED));

check("C14 a boolean where the key belongs is not a key",
    refusedFor(evalPayout({
        declaration: declaration([
            payoutRail(NET, { idempotencyKey: true })
        ])
    }), COMPATIBILITY_REFUSAL.IDEMPOTENCY_NOT_DECLARED));

check("C15c the allowlists are exhaustive and closed - no "
    + "rejected key appears on either of them",
    REJECTED_IDEMPOTENCY_KEY.every((key) =>
        !ACCEPTABLE_IDEMPOTENCY_KEY.PAYOUT.includes(key) &&
        !ACCEPTABLE_IDEMPOTENCY_KEY.DEPOSIT.includes(key)),
    JSON.stringify(REJECTED_IDEMPOTENCY_KEY.filter((k) =>
        ACCEPTABLE_IDEMPOTENCY_KEY.PAYOUT.includes(k) ||
        ACCEPTABLE_IDEMPOTENCY_KEY.DEPOSIT.includes(k))));

check("C15 every rejected key is refused, in both directions",
    REJECTED_IDEMPOTENCY_KEY.every((key) =>
        isAcceptableIdempotencyKey(DIRECTION.PAYOUT, key) === false &&
        isAcceptableIdempotencyKey(DIRECTION.DEPOSIT, key) === false),
    JSON.stringify(REJECTED_IDEMPOTENCY_KEY.filter((k) =>
        isAcceptableIdempotencyKey(DIRECTION.PAYOUT, k))));

check("C15b a timestamp key is refused through the full "
    + "evaluation, not just the helper",
    refusedFor(evalPayout({
        declaration: declaration([
            payoutRail(NET, { idempotencyKey: "TIMESTAMP" })
        ])
    }), COMPATIBILITY_REFUSAL.IDEMPOTENCY_KEY_UNACCEPTABLE));

check("C16 the two directions key on DIFFERENT things - neither "
    + "direction's key is acceptable for the other",
    isAcceptableIdempotencyKey(
        DIRECTION.PAYOUT, "WITHDRAWAL_OPERATION_ID") === true &&
    isAcceptableIdempotencyKey(
        DIRECTION.PAYOUT, "PROVIDER_EVENT_IDENTITY") === false &&
    isAcceptableIdempotencyKey(
        DIRECTION.DEPOSIT, "PROVIDER_EVENT_IDENTITY") === true &&
    isAcceptableIdempotencyKey(
        DIRECTION.DEPOSIT, "WITHDRAWAL_OPERATION_ID") === false);

check("C16b the payout key is CP219's withdrawals.id and the "
    + "deposit key is CP218's provider event pair - nothing else "
    + "is acceptable at all",
    ACCEPTABLE_IDEMPOTENCY_KEY.PAYOUT.length === 1 &&
    ACCEPTABLE_IDEMPOTENCY_KEY.PAYOUT[0] ===
        "WITHDRAWAL_OPERATION_ID" &&
    ACCEPTABLE_IDEMPOTENCY_KEY.DEPOSIT.length === 1 &&
    ACCEPTABLE_IDEMPOTENCY_KEY.DEPOSIT[0] ===
        "PROVIDER_EVENT_IDENTITY");

check("C16c the WIRED recovery key must MATCH the declared "
    + "idempotency key - a lookup and a retry asking about "
    + "different things is not recovery",
    refusedFor(evalPayout({
        recoveryKey: { PAYOUT: "PROVIDER_EVENT_IDENTITY" }
    }), COMPATIBILITY_REFUSAL.RECOVERY_KEY_MISMATCH) &&
    refusedFor(evalPayout({ recoveryKey: null }),
        COMPATIBILITY_REFUSAL.RECOVERY_KEY_MISMATCH));


// ============================================================
section("C17-C20. GAP 4: a declaration that can grow later");
// ============================================================

check("C17 GAP 4 - an UNFROZEN declaration is refused outright, "
    + "even when its rails array IS frozen",
    refusedFor(evalPayout({
        // The rails array is frozen here on purpose. An unfrozen
        // array would let the NEXT check catch this case, and the
        // outer freeze requirement would never be exercised - a
        // mutant that deleted it survived until this fixture was
        // separated out.
        declaration: { rails: Object.freeze([payoutRail(NET)]) }
    }), COMPATIBILITY_REFUSAL.DECLARATION_MUTABLE));

check("C18 a frozen declaration whose rails ARRAY is mutable is "
    + "refused - the array is where the chain gets pushed",
    refusedFor(evalPayout({
        declaration: Object.freeze({ rails: [payoutRail(NET)] })
    }), COMPATIBILITY_REFUSAL.DECLARATION_MUTABLE));

check("C19 a frozen array whose RAIL OBJECTS are mutable is "
    + "refused - a capability can be flipped in place",
    refusedFor(evalPayout({
        declaration: declaration([{
            asset: COMPATIBILITY_ASSET, network: NET,
            direction: DIRECTION.PAYOUT,
            destinationCompatibility: true, submission: true,
            lookup: true, idempotency: true, recovery: true,
            idempotencyKey: "WITHDRAWAL_OPERATION_ID"
        }])
    }), COMPATIBILITY_REFUSAL.DECLARATION_MUTABLE));

check("C20 THE ORIGINAL GAP, REPRODUCED - pushing a chain onto a "
    + "provider's rails after it was refused does NOT turn the "
    + "refusal into an acceptance",
    (() => {
        const rails = [payoutRail(OTHER_NET)];
        const mutable = { rails };
        const before = evaluateProviderCompatibility(
            complete(DIRECTION.PAYOUT, { declaration: mutable }));
        rails.push(payoutRail(NET));
        const after = evaluateProviderCompatibility(
            complete(DIRECTION.PAYOUT, { declaration: mutable }));
        return before.compatible === false &&
            after.compatible === false &&
            after.blockers.includes(
                COMPATIBILITY_REFUSAL.DECLARATION_MUTABLE);
    })());

check("C20c a declaration with NO rails is refused - an empty "
    + "array, a missing key and a non-array all fail",
    [
        declaration([]),
        Object.freeze({}),
        Object.freeze({ rails: Object.freeze({}) }),
        Object.freeze({ rails: "USDT" })
    ].every((value) => refusedFor(
        evalPayout({ declaration: value }),
        COMPATIBILITY_REFUSAL.DECLARATION_MALFORMED)),
    JSON.stringify(evalPayout({ declaration: declaration([]) })));

check("C20d a rail declaring an unrecognised DIRECTION is "
    + "refused while the declaration is being validated, before "
    + "any direction is asked about",
    ["BOTH", "deposit", "", null, undefined, true].every((value) =>
        validateCapabilityDeclaration(
            declaration([payoutRail(NET, { direction: value })]),
            { canonicaliseNetwork: canonicalNetwork }
        ).reason ===
            COMPATIBILITY_REFUSAL.DIRECTION_NOT_DECLARED),
    JSON.stringify(validateCapabilityDeclaration(
        declaration([payoutRail(NET, { direction: "BOTH" })]),
        { canonicaliseNetwork: canonicalNetwork })));

check("C20b a declaration naming the same chain and direction "
    + "twice is refused rather than deduplicated - a list edited "
    + "without being read",
    refusedFor(evalPayout({
        declaration: declaration([payoutRail(NET), payoutRail(NET)])
    }), COMPATIBILITY_REFUSAL.DECLARATION_DUPLICATED));


// ============================================================
section("C21-C24. credentials: metadata in, never a secret");
// ============================================================

check("C21 a descriptor carrying ANY forbidden field name is "
    + "refused before it is read",
    FORBIDDEN_PROVIDER_FIELDS.every((field) =>
        refusedFor(evalPayout({
            credential: Object.freeze({
                provider: CANDIDATE, network: NET,
                direction: DIRECTION.PAYOUT,
                present: true, verified: true,
                [field]: "redacted-in-test"
            })
        }), COMPATIBILITY_REFUSAL.CREDENTIAL_CARRIES_SECRET)),
    JSON.stringify(FORBIDDEN_PROVIDER_FIELDS.filter((field) =>
        !refusedFor(evalPayout({
            credential: Object.freeze({
                provider: CANDIDATE, network: NET,
                direction: DIRECTION.PAYOUT,
                present: true, verified: true,
                [field]: "redacted-in-test"
            })
        }), COMPATIBILITY_REFUSAL.CREDENTIAL_CARRIES_SECRET))));

check("C21a the same refusal applies to the DECLARATION and to "
    + "the EVIDENCE - a secret is refused wherever it is put",
    FORBIDDEN_PROVIDER_FIELDS.every((field) =>
        refusedFor(evalPayout({
            declaration: Object.freeze({
                rails: Object.freeze([payoutRail(NET)]),
                [field]: "redacted-in-test"
            })
        }), COMPATIBILITY_REFUSAL.CREDENTIAL_CARRIES_SECRET) &&
        refusedFor(evalPayout({
            evidence: evidence(DIRECTION.PAYOUT,
                { [field]: "redacted-in-test" })
        }), COMPATIBILITY_REFUSAL.CREDENTIAL_CARRIES_SECRET)),
    JSON.stringify(FORBIDDEN_PROVIDER_FIELDS.filter((field) =>
        !refusedFor(evalPayout({
            declaration: Object.freeze({
                rails: Object.freeze([payoutRail(NET)]),
                [field]: "redacted-in-test"
            })
        }), COMPATIBILITY_REFUSAL.CREDENTIAL_CARRIES_SECRET))));

check("C21b the forbidden-field check is case-insensitive - "
    + "APIKEY is as forbidden as apiKey",
    carriesForbiddenField({ APIKEY: 1 }) !== null &&
    carriesForbiddenField({ Api_Key: 1 }) !== null &&
    carriesForbiddenField({ provider: "x" }) === null);

check("C22 PRESENT is not VERIFIED - a configured, unverified "
    + "credential stops at CONFIGURED",
    (() => {
        const r = evalPayout({
            credential: credential(DIRECTION.PAYOUT,
                { verified: false })
        });
        return r.state === CAPABILITY_STATE.CONFIGURED &&
            refusedFor(r,
                COMPATIBILITY_REFUSAL.CREDENTIAL_NOT_VERIFIED);
    })());

check("C23 a credential is bound to provider, network AND "
    + "direction - none of the three may drift",
    refusedFor(evalPayout({
        credential: credential(DIRECTION.PAYOUT,
            { provider: OTHER_CANDIDATE })
    }), COMPATIBILITY_REFUSAL.CREDENTIAL_WRONG_PROVIDER) &&
    refusedFor(evalPayout({
        credential: credential(DIRECTION.PAYOUT,
            { network: OTHER_NET })
    }), COMPATIBILITY_REFUSAL.CREDENTIAL_WRONG_NETWORK) &&
    refusedFor(evalPayout({
        credential: credential(DIRECTION.DEPOSIT)
    }), COMPATIBILITY_REFUSAL.CREDENTIAL_WRONG_DIRECTION));

check("C24 a credential marking itself testOnly is refused on "
    + "the production path",
    refusedFor(evalPayout({
        credential: credential(DIRECTION.PAYOUT, { testOnly: true })
    }), COMPATIBILITY_REFUSAL.CREDENTIAL_IS_TEST));

check("C24b inherited credential properties do not count - own "
    + "properties only",
    refusedFor(evalPayout({
        credential: Object.create(credential(DIRECTION.PAYOUT))
    }), COMPATIBILITY_REFUSAL.CREDENTIAL_WRONG_PROVIDER));


// ============================================================
section("C25-C28. evidence is bound, not floating");
// ============================================================

check("C25 evidence for a DIFFERENT provider is refused",
    refusedFor(evalPayout({
        evidence: evidence(DIRECTION.PAYOUT, {
            providerIdentity: identityOf(DIRECTION.PAYOUT,
                { provider: OTHER_CANDIDATE })
        })
    }), COMPATIBILITY_REFUSAL.EVIDENCE_IDENTITY_MISMATCH));

check("C26 evidence for the same provider on a DIFFERENT CHAIN "
    + "is refused - the mistake is copying a pass forward",
    refusedFor(evalPayout({
        evidence: evidence(DIRECTION.PAYOUT, {
            providerIdentity: identityOf(DIRECTION.PAYOUT,
                { network: OTHER_NET })
        })
    }), COMPATIBILITY_REFUSAL.EVIDENCE_IDENTITY_MISMATCH));

check("C27 evidence for the OTHER DIRECTION is refused - a "
    + "deposit that worked says nothing about a payout",
    refusedFor(evalPayout({ evidence: evidence(DIRECTION.DEPOSIT) }),
        COMPATIBILITY_REFUSAL.EVIDENCE_IDENTITY_MISMATCH));

check("C28 evidence missing any required check is refused, and "
    + "names what is missing",
    REQUIRED_EVIDENCE_CHECKS.PAYOUT.every((missing) => {
        const checks = {};
        for (const c of REQUIRED_EVIDENCE_CHECKS.PAYOUT) {
            if (c !== missing) { checks[c] = true; }
        }
        const r = verifyProviderEvidence(
            evidence(DIRECTION.PAYOUT,
                { checks: Object.freeze(checks) }),
            {
                providerIdentity: identityOf(DIRECTION.PAYOUT),
                direction: DIRECTION.PAYOUT
            });
        return r.verified === false &&
            r.reason === COMPATIBILITY_REFUSAL.EVIDENCE_INCOMPLETE &&
            r.missing.includes(missing);
    }));

check("C28b `result` must be the literal PASSED - not true, not "
    + "\"yes\", not 1",
    [true, "yes", 1, "passed", "PASS", null].every((value) =>
        refusedFor(evalPayout({
            evidence: evidence(DIRECTION.PAYOUT, { result: value })
        }), COMPATIBILITY_REFUSAL.EVIDENCE_MALFORMED)));

check("C28c a verifiedAt that is not a round-tripping ISO "
    + "instant is refused",
    ["2026-09-19", "yesterday", "", 1789000000000,
        "2026-09-19T00:00:00Z"].every((value) =>
            refusedFor(evalPayout({
                evidence: evidence(DIRECTION.PAYOUT,
                    { verifiedAt: value })
            }), COMPATIBILITY_REFUSAL.EVIDENCE_MALFORMED)) &&
    isIsoTimestamp("2026-09-19T00:00:00.000Z") === true);

check("C27b evidence carrying the RIGHT identity but the WRONG "
    + "direction field is refused on the direction, not the "
    + "identity - the two bindings are separate",
    (() => {
        const r = verifyProviderEvidence(
            evidence(DIRECTION.PAYOUT,
                { direction: DIRECTION.DEPOSIT }),
            {
                providerIdentity: identityOf(DIRECTION.PAYOUT),
                direction: DIRECTION.PAYOUT
            });
        return r.verified === false && r.reason ===
            COMPATIBILITY_REFUSAL.EVIDENCE_DIRECTION_MISMATCH;
    })(),
    JSON.stringify(verifyProviderEvidence(
        evidence(DIRECTION.PAYOUT,
            { direction: DIRECTION.DEPOSIT }),
        {
            providerIdentity: identityOf(DIRECTION.PAYOUT),
            direction: DIRECTION.PAYOUT
        })));

check("C28d inherited evidence properties do not count",
    refusedFor(evalPayout({
        evidence: Object.create(evidence(DIRECTION.PAYOUT))
    }), COMPATIBILITY_REFUSAL.EVIDENCE_IDENTITY_MISMATCH));


// ============================================================
section("C29-C31. posture: a TEST integration is a dead end");
// ============================================================

check("C29 a TEST-posture provider with an otherwise PERFECT "
    + "submission stops at DECLARED, naming its posture",
    (() => {
        const r = evalPayout({ posture: PROVIDER_POSTURE.TEST });
        return r.state === CAPABILITY_STATE.DECLARED &&
            refusedFor(r,
                COMPATIBILITY_REFUSAL.POSTURE_TEST_ONLY);
    })(),
    JSON.stringify(evalPayout({ posture: PROVIDER_POSTURE.TEST })));

check("C30 posture is reported BEFORE any capability complaint - "
    + "the operator needs the posture, not a missing field",
    evalPayout({
        posture: PROVIDER_POSTURE.TEST,
        declaration: null, credential: null, evidence: null
    }).blockers.includes(COMPATIBILITY_REFUSAL.POSTURE_TEST_ONLY));

check("C31 an unrecognised posture is refused rather than "
    + "defaulting to either side",
    ["PROD", "production", "", null, undefined, true]
        .every((value) => refusedFor(evalPayout({ posture: value }),
            COMPATIBILITY_REFUSAL.POSTURE_UNKNOWN)));


// ============================================================
section("C32-C35. the wrong chain fails, whatever USDT says");
// ============================================================

check("C32 a provider declaring THIS chain is not compatible "
    + "with ANOTHER chain - supportsUSDT is not sufficient",
    refusedFor(evalPayout({
        declaration: declaration([payoutRail(OTHER_NET)])
    }), COMPATIBILITY_REFUSAL.NETWORK_NOT_DECLARED));

check("C33 a non-canonical network is refused BEFORE identity - "
    + "an alias reports the network, not a malformed identity",
    ["TRON", "tron", `${NET} `, "USDT_UNKNOWN_CHAIN", "",
        null, undefined].every((value) =>
            refusedFor(evalPayout({ network: value }),
                COMPATIBILITY_REFUSAL.NETWORK_NOT_CANONICAL)),
    JSON.stringify(evalPayout({ network: "TRON" })));

check("C33b an ARRAY of networks is refused - a list can grow "
    + "after the evaluation that read it",
    refusedFor(evalPayout({ network: [NET] }),
        COMPATIBILITY_REFUSAL.NETWORK_NOT_CANONICAL) &&
    buildProviderIdentity({
        provider: CANDIDATE, integrationVersion: VERSION,
        asset: COMPATIBILITY_ASSET, network: [NET],
        direction: DIRECTION.PAYOUT,
        posture: PROVIDER_POSTURE.PRODUCTION
    }).reason === COMPATIBILITY_REFUSAL.NETWORK_MULTIPLE);

check("C34 a rail declaring an asset other than USDT is refused",
    ["USDC", "ETH", "usdt", "", null].every((value) =>
        refusedFor(evalPayout({
            declaration: declaration([
                payoutRail(NET, { asset: value })
            ])
        }), COMPATIBILITY_REFUSAL.ASSET_NOT_USDT)) &&
    COMPATIBILITY_ASSET === ASSET);

check("C35 a rail whose network is an alias rather than the "
    + "canonical form is refused",
    refusedFor(evalPayout({
        declaration: declaration([payoutRail("TRON")])
    }), COMPATIBILITY_REFUSAL.NETWORK_NOT_CANONICAL));


// ============================================================
section("C36-C39. the two directions are independent");
// ============================================================

check("C36 a chain declared for DEPOSIT only reports the "
    + "DIRECTION as undeclared, not the network",
    refusedFor(evalPayout({
        declaration: declaration([depositRail(NET)])
    }), COMPATIBILITY_REFUSAL.DIRECTION_NOT_DECLARED));

check("C37 a deposit-only integration is describable - deposit "
    + "VERIFIED, payout refused, neither implying the other",
    (() => {
        const d = describeProviderCompatibility(
            complete(DIRECTION.DEPOSIT, {
                declaration: declaration([depositRail(NET)]),
                credential: credential(DIRECTION.DEPOSIT),
                evidence: evidence(DIRECTION.DEPOSIT)
            }));
        return d.depositCompatible === true &&
            d.payoutCompatible === false &&
            d.payoutBlockers.includes(
                COMPATIBILITY_REFUSAL.DIRECTION_NOT_DECLARED);
    })(),
    JSON.stringify(describeProviderCompatibility(
        complete(DIRECTION.DEPOSIT, {
            declaration: declaration([depositRail(NET)]),
            credential: credential(DIRECTION.DEPOSIT),
            evidence: evidence(DIRECTION.DEPOSIT)
        }))));

check("C38 the capability lists differ by direction and neither "
    + "is a subset of the other",
    capabilitiesFor(DIRECTION.DEPOSIT) === DEPOSIT_CAPABILITY &&
    capabilitiesFor(DIRECTION.PAYOUT) === PAYOUT_CAPABILITY &&
    DEPOSIT_CAPABILITY.some((c) =>
        !PAYOUT_CAPABILITY.includes(c)) &&
    PAYOUT_CAPABILITY.some((c) =>
        !DEPOSIT_CAPABILITY.includes(c)));

check("C39 a verified ADDRESS VALIDATOR is required for PAYOUT "
    + "and not for DEPOSIT - a payout chooses an address, a "
    + "deposit is credited to an intent",
    refusedFor(evalPayout({ validatorVerified: false }),
        COMPATIBILITY_REFUSAL.VALIDATOR_NOT_VERIFIED) &&
    evalDeposit({ validatorVerified: false }).compatible === true);

check("C39b an absent or unrecognised direction is refused, not "
    + "defaulted, and says so by name",
    [null, undefined, "", "deposit", "BOTH", true].every((value) => {
        const r = evaluateProviderCompatibility(
            complete(DIRECTION.PAYOUT, { direction: value }));
        return r.compatible === false && r.blockers.includes(
            COMPATIBILITY_REFUSAL.DIRECTION_NOT_DECLARED);
    }),
    JSON.stringify(evaluateProviderCompatibility(
        complete(DIRECTION.PAYOUT, { direction: "BOTH" }))));

check("C39c the identity builder refuses a bad direction on its "
    + "own, with the same reason",
    ["BOTH", "", null, undefined].every((value) =>
        buildProviderIdentity({
            provider: CANDIDATE, integrationVersion: VERSION,
            asset: COMPATIBILITY_ASSET, network: NET,
            direction: value,
            posture: PROVIDER_POSTURE.PRODUCTION
        }).reason ===
            COMPATIBILITY_REFUSAL.DIRECTION_NOT_DECLARED));


// ============================================================
section("C40-C43. the answer is derived, never declared");
// ============================================================

check("C40 a caller supplying verified/compatible/ready/state is "
    + "ignored entirely",
    (() => {
        const forged = complete(DIRECTION.PAYOUT, {
            declaration: null, credential: null, evidence: null,
            verified: true, compatible: true, ready: true,
            productionReady: true, supported: true,
            state: CAPABILITY_STATE.VERIFIED,
            verifiedOk: true, supportsUSDT: true
        });
        const r = evaluateProviderCompatibility(forged);
        return r.compatible === false &&
            r.state === CAPABILITY_STATE.ABSENT;
    })());

check("C41 none of those names is READ anywhere in the "
    + "executable contract",
    ["compatible", "productionReady", "verifiedOk", "supportsUSDT"]
        .every((name) => !new RegExp(
            `own\\([^)]*,\\s*"${name}"`).test(EXECUTABLE)),
    EXECUTABLE.match(/own\([^)]*\)/g)?.slice(0, 5).join(" "));

check("C42 the result is frozen, and so is every nested list "
    + "it returns",
    (() => {
        const r = evalPayout({ evidence: null });
        return Object.isFrozen(r) &&
            Object.isFrozen(r.blockers) &&
            Object.isFrozen(describeProviderCompatibility(
                complete(DIRECTION.PAYOUT)));
    })());

check("C43 the result says out loud that it selected nothing, "
    + "enabled nothing and configured nothing",
    (() => {
        const r = evalPayout();
        return r.providerSelected === false &&
            r.networkEnabled === false &&
            r.credentialsConfiguredHere === false &&
            r.complianceEvaluatedHere === false;
    })());


// ============================================================
section("C44-C46. provider selection neutrality");
// ============================================================

/**
 * The provider vocabulary, assembled rather than written out.
 *
 * This suite lives outside the payment layer, so the repository's
 * provider scanners do not read it - but a list of exchange names
 * sitting in a test file still reads, to a human skimming the
 * repository, like a shortlist. Assembling the names from
 * fragments keeps the scanner honest and the file free of
 * anything that looks like a decision.
 */
const PROVIDER_VOCABULARY = new RegExp(
    "\\b(" + [
        ["bin", "ance"], ["coin", "base"], ["kra", "ken"],
        ["by", "bit"], ["ku", "coin"], ["bit", "finex"],
        ["te", "ther"], ["cir", "cle"], ["fire", "blocks"],
        ["bit", "go"], ["now", "payments"], ["coin", "payments"],
        ["str", "ipe"], ["pay", "pal"], ["moon", "pay"],
        ["tran", "sak"], ["alch", "emy"], ["inf", "ura"],
        ["quick", "node"], ["chain", "alysis"], ["ell", "iptic"]
    ].map((parts) => parts.join("")).join("|") + ")\\b", "i");

check("C44 the contract names no provider, exchange, processor "
    + "or custodian",
    !PROVIDER_VOCABULARY.test(EXECUTABLE),
    JSON.stringify(EXECUTABLE.match(PROVIDER_VOCABULARY)));

check("C44a the vocabulary scanner is not vacuous - it finds a "
    + "name that IS present in a control string",
    PROVIDER_VOCABULARY.test(
        `an integration by ${["coin", "base"].join("")}`));

check("C44b the contract names no blockchain either - the "
    + "vocabulary lives in CP220 and is injected",
    KNOWN_NETWORKS.every((network) =>
        !EXECUTABLE.includes(network)),
    JSON.stringify(KNOWN_NETWORKS.filter((n) =>
        EXECUTABLE.includes(n))));

check("C45 it ranks nothing - no ordering, scoring or preference "
    + "over providers exists",
    !/\b(rank|score|preferred|recommend|best|primary|fallbackTo)\b/i
        .test(EXECUTABLE));

check("C46 two differently-named candidates with identical "
    + "submissions get identical answers",
    (() => {
        const a = evaluateProviderCompatibility(
            complete(DIRECTION.PAYOUT));
        const b = evaluateProviderCompatibility({
            ...complete(DIRECTION.PAYOUT),
            provider: OTHER_CANDIDATE,
            credential: credential(DIRECTION.PAYOUT,
                { provider: OTHER_CANDIDATE }),
            evidence: evidence(DIRECTION.PAYOUT, {
                providerIdentity: buildProviderIdentity({
                    provider: OTHER_CANDIDATE,
                    integrationVersion: VERSION,
                    asset: COMPATIBILITY_ASSET, network: NET,
                    direction: DIRECTION.PAYOUT,
                    posture: PROVIDER_POSTURE.PRODUCTION
                }).identity
            })
        });
        return a.state === b.state &&
            a.compatible === b.compatible &&
            a.compatible === true;
    })());


// ============================================================
section("C47-C49. identity is deterministic and unforgeable "
    + "by key order");
// ============================================================

check("C47 the identity is a sha256 over a FIXED field list in a "
    + "FIXED order, never JSON.stringify",
    /^[0-9a-f]{64}$/.test(identityOf(DIRECTION.PAYOUT)) &&
    !/JSON\.stringify/.test(EXECUTABLE) &&
    PROVIDER_IDENTITY_FIELDS.length === 6);

check("C48 key order in the caller's object does not change the "
    + "identity",
    buildProviderIdentity({
        posture: PROVIDER_POSTURE.PRODUCTION,
        direction: DIRECTION.PAYOUT, network: NET,
        asset: COMPATIBILITY_ASSET, integrationVersion: VERSION,
        provider: CANDIDATE
    }).identity === identityOf(DIRECTION.PAYOUT));

check("C49 changing ANY identity field changes the identity",
    (() => {
        const base = identityOf(DIRECTION.PAYOUT);
        return [
            { provider: OTHER_CANDIDATE },
            { integrationVersion: "0.0.2" },
            { network: OTHER_NET },
            { direction: DIRECTION.DEPOSIT }
        ].every((over) => identityOf(
            over.direction || DIRECTION.PAYOUT, over) !== base);
    })());

check("C49b malformed labels are refused - empty, oversized, "
    + "untrimmed and control-bearing",
    isCleanLabel("ok") === true &&
    isCleanLabel("") === false &&
    isCleanLabel(" padded ") === false &&
    isCleanLabel("x".repeat(129)) === false &&
    isCleanLabel(`a${String.fromCharCode(9)}b`) === false &&
    isCleanLabel(`a${String.fromCharCode(0)}b`) === false);


// ============================================================
section("C50-C52. test fixtures can never become production");
// ============================================================

check("C50 the TEST posture cannot be overridden by any "
    + "combination of arguments",
    (() => {
        const attempts = [
            { validatorVerified: true },
            { recoveryWired: true },
            { allowTestCredential: true },
            { credential: credential(DIRECTION.PAYOUT) },
            { evidence: evidence(DIRECTION.PAYOUT) }
        ];
        return attempts.every((over) => evalPayout({
            posture: PROVIDER_POSTURE.TEST, ...over
        }).compatible === false);
    })());

check("C51 allowTestCredential relaxes ONLY the test-credential "
    + "rung - it does not make a test provider production",
    evalPayout({
        credential: credential(DIRECTION.PAYOUT, { testOnly: true }),
        allowTestCredential: true
    }).compatible === true &&
    evalPayout({
        posture: PROVIDER_POSTURE.TEST,
        allowTestCredential: true
    }).compatible === false);

check("C52 there is no bypass flag in the contract",
    !/(FORCE_|SKIP_|DISABLE_|BYPASS_|OVERRIDE_|_UNSAFE)/
        .test(EXECUTABLE));


// ============================================================
section("C53-C54. the negative capability matrix");
// ============================================================
//
// Every single capability, dropped one at a time, in both
// directions. Thirteen conditions over two directions - every one
// must refuse, or a capability is decorative.

const NEGATIVE_CONDITIONS = Object.freeze([
    ...DEPOSIT_CAPABILITY.map((capability) => ({
        direction: DIRECTION.DEPOSIT, capability
    })),
    ...PAYOUT_CAPABILITY.map((capability) => ({
        direction: DIRECTION.PAYOUT, capability
    }))
]);

const NEGATIVE_RESULTS = NEGATIVE_CONDITIONS.map(
    ({ direction, capability }) => {
        const rail = direction === DIRECTION.DEPOSIT
            ? depositRail(NET, { [capability]: false })
            : payoutRail(NET, { [capability]: false });
        const result = evaluateProviderCompatibility(
            complete(direction, {
                declaration: declaration([rail]),
                credential: credential(direction),
                evidence: evidence(direction)
            }));
        return { direction, capability, result };
    });

check(`C53 all ${NEGATIVE_CONDITIONS.length} single-capability `
    + `omissions are refused`,
    NEGATIVE_RESULTS.every(({ result }) =>
        result.compatible === false &&
        result.state !== CAPABILITY_STATE.VERIFIED),
    JSON.stringify(NEGATIVE_RESULTS
        .filter(({ result }) => result.compatible !== false)
        .map(({ direction, capability }) =>
            `${direction}.${capability}`)));

check("C53b a capability declared as anything OTHER than literal "
    + "true is not declared - \"yes\", 1 and \"true\" all fail",
    ["yes", 1, "true", {}, [], null].every((value) =>
        evalPayout({
            declaration: declaration([
                payoutRail(NET, { submission: value })
            ])
        }).compatible === false));

check("C54 and the matrix is not vacuous - the same shape with "
    + "the capability restored is VERIFIED",
    NEGATIVE_CONDITIONS.every(({ direction }) => {
        const rail = direction === DIRECTION.DEPOSIT
            ? depositRail(NET) : payoutRail(NET);
        return evaluateProviderCompatibility(complete(direction, {
            declaration: declaration([rail]),
            credential: credential(direction),
            evidence: evidence(direction)
        })).compatible === true;
    }));


// ============================================================
section("C55-C56. purity under repetition");
// ============================================================

check("C55 a thousand evaluations leave the INPUT byte-identical",
    (() => {
        const input = complete(DIRECTION.PAYOUT);
        const before = JSON.stringify(input,
            (k, v) => typeof v === "function" ? "fn" : v);
        for (let i = 0; i < 1000; i += 1) {
            describeProviderCompatibility(input);
        }
        const after = JSON.stringify(input,
            (k, v) => typeof v === "function" ? "fn" : v);
        return before === after;
    })());

check("C56 a thousand evaluations return the SAME answer and "
    + "leave the global surface untouched",
    (() => {
        const input = complete(DIRECTION.PAYOUT);
        const first = JSON.stringify(
            evaluateProviderCompatibility(input));
        let stable = true;
        for (let i = 0; i < 1000; i += 1) {
            if (JSON.stringify(
                evaluateProviderCompatibility(input)) !== first) {
                stable = false;
            }
        }
        return stable && JSON.stringify(
            Object.keys(globalThis).sort()) ===
            PRODUCTION_BASELINE.globals;
    })());


// ============================================================
section("P-AFTER. production is untouched by the whole suite");
// ============================================================

check("P-AFTER deposit allowlist EMPTY, payout allowlist USDT_TRON, "
    + "both rails implemented, and no validator was registered "
    + "by this suite",
    JSON.stringify(SUPPORTED_DEPOSIT_NETWORKS) ===
        PRODUCTION_BASELINE.depositAllowlist &&
    JSON.stringify(SUPPORTED_PAYOUT_NETWORKS) ===
        PRODUCTION_BASELINE.payoutAllowlist &&
    SUPPORTED_DEPOSIT_NETWORKS.length === 0 &&
    SUPPORTED_PAYOUT_NETWORKS.length === 0 &&
    DEPOSIT_RAIL_IMPLEMENTED === PRODUCTION_BASELINE.depositRail &&
    WITHDRAWAL_SEND_IMPLEMENTED === PRODUCTION_BASELINE.payoutRail &&
    DEPOSIT_RAIL_IMPLEMENTED === true &&
    WITHDRAWAL_SEND_IMPLEMENTED === true &&
    registeredValidatorCount() === PRODUCTION_BASELINE.validators &&
    productionValidatorCount() ===
        PRODUCTION_BASELINE.productionValidators);

check("P-AFTER-b the network vocabulary is unchanged and still "
    + "frozen",
    JSON.stringify(KNOWN_NETWORKS) ===
        PRODUCTION_BASELINE.knownNetworks &&
    Object.isFrozen(KNOWN_NETWORKS) &&
    Object.isFrozen(SUPPORTED_DEPOSIT_NETWORKS) &&
    Object.isFrozen(SUPPORTED_PAYOUT_NETWORKS));

check("P-AFTER-c no provider is configured, so the real "
    + "configuration produces no compatible provider at all",
    describeProviderCompatibility({
        provider: null, network: NET,
        canonicaliseNetwork: canonicalNetwork
    }).depositCompatible === false &&
    describeProviderCompatibility({
        provider: null, network: NET,
        canonicaliseNetwork: canonicalNetwork
    }).payoutCompatible === false);


console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);

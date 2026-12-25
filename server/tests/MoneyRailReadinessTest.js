// ============================================================
// MONEY RAIL READINESS - CP227
// ============================================================
//
// The eight money-rail prerequisites, in one place, proved
// fail-closed.
//
// ---- WHAT THIS SUITE IS AND IS NOT ----
//
// It is not a test that the rails work. There are no rails. It
// is a test that the repository cannot be made to SAY there are
// rails - that no combination of a configured-looking provider,
// a populated allowlist, a test double, a compliance record or a
// caller-supplied boolean produces a posture claiming real money
// can move.
//
// ---- NO PROVIDER, NO NETWORK, NO CREDENTIAL, NO DATABASE ----
//
// Every provider below is a literal written in this file. No
// network is enabled, no credential exists, nothing is contacted,
// and no SQL runs. The readiness calculation is pure, which is
// itself asserted (M26/M27).
//
// Run: node server/tests/MoneyRailReadinessTest.js

import "./support/severApplicationDatabase.js"; // Step410: sever before any pool-reaching import
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
    RAIL_STATE,
    RAIL_REASON,
    RAIL_DIMENSION,
    TEST_PROVIDER_MARKERS,
    PROVIDER_CAPABILITIES,
    isTestProviderName,
    classifyNetworkPosture,
    classifyProvider,
    classifyDestinationValidation,
    describeMoneyRails,
    describeMoneyRailStatus,
    isAnyMoneyMovementEnabled
} from "../payments/MoneyRailReadiness.js";

import {
    DEPOSIT_RAIL_IMPLEMENTED,
    SUPPORTED_DEPOSIT_NETWORKS
} from "../config/deposits.js";

import {
    WITHDRAWAL_SEND_IMPLEMENTED,
    webhookSecret,
    isIngestionConfigured
} from "../config/payments.js";

import {
    SUPPORTED_PAYOUT_NETWORKS
} from "../payments/PayoutProviderContract.js";

import {
    NullPayoutProvider,
    resolveProvider,
    isSendAvailable
} from "../payments/payoutProvider.js";

import {
    ASSET,
    KNOWN_NETWORKS,
    canonicalNetwork,
    isKnownNetwork,
    isSupportedNetwork,
    registeredValidatorCount
} from "../payments/NetworkRegistry.js";

import {
    COMPLIANCE_POLICY_CONFIGURED,
    ALLOWED_JURISDICTIONS,
    CHECK_STATE,
    ALL_CHECKS,
    MONEY_ACTION
} from "../compliance/ComplianceModel.js";

import {
    evaluateRealMoneyEligibility
} from "../compliance/EligibilityService.js";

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

/** No environment. Every call is explicit about it. */
const NO_ENV = { env: {} };

/**
 * A provider that satisfies EVERY capability check.
 *
 * It exists so the acceptance path is reachable - without it,
 * every refusal below could be passing because nothing is ever
 * accepted. It is named plainly so the test-double check does
 * not fire on it, which is itself the point of M4.
 */
const COMPLETE_PROVIDER = Object.freeze({
    name: "acme-settlement-co",
    implemented: true,
    supportsIdempotency: true,
    submit() { return { accepted: false }; },
    lookup() { return { found: false }; },
    status() { return { ok: false }; }
});

/** The same, but named like the double it is. */
const MOCK_PROVIDER = Object.freeze({
    ...COMPLETE_PROVIDER,
    name: "MockPayoutProvider"
});

/** Everything configured. Synthetic, and never production. */
const FULLY_CONFIGURED = Object.freeze({
    depositRailImplemented: true,
    withdrawalSendImplemented: true,
    depositNetworks: ["USDT_TRON"],
    payoutNetworks: ["USDT_TRON"],
    provider: COMPLETE_PROVIDER,
    depositProvider: COMPLETE_PROVIDER,
    providerCredentialPresent: true,
    depositCredentialPresent: true,
    env: { PAYMENT_WEBHOOK_SECRET: "synthetic-test-secret" },
    validatorCount: 1
});

/**
 * The global key set BEFORE any readiness call.
 *
 * Captured here, at module scope, rather than inside M26c. The
 * first version snapshotted inside the assertion - by which
 * point P5 and thirty other checks had already invoked the
 * contract, so a mutation that stashed a key on the FIRST call
 * had already stashed it before the baseline was taken. Only the
 * value changed during the loop, and nothing was watching that.
 *
 * A baseline has to be older than the thing it is a baseline for.
 */
const GLOBAL_KEYS_AT_START =
    Object.keys(globalThis).sort().join();

console.log("\nMONEY RAIL READINESS (CP227)\n");


// ============================================================
section("P. the production posture, read from the real gates");
// ============================================================

check("P1 deposit rail implemented (2026-12); withdrawal send implemented by the manual operator rail",
    DEPOSIT_RAIL_IMPLEMENTED === true &&
    WITHDRAWAL_SEND_IMPLEMENTED === true);

check("P2 deposit and payout allowlists are BOTH EMPTY, both frozen",
    Array.isArray(SUPPORTED_DEPOSIT_NETWORKS) &&
    SUPPORTED_DEPOSIT_NETWORKS.length === 0 &&
    Object.isFrozen(SUPPORTED_DEPOSIT_NETWORKS) &&
    Array.isArray(SUPPORTED_PAYOUT_NETWORKS) &&
    SUPPORTED_PAYOUT_NETWORKS.length === 0 &&
    Object.isFrozen(SUPPORTED_PAYOUT_NETWORKS));

check("P3 the resolved provider is the Null one and cannot send",
    resolveProvider() === NullPayoutProvider &&
    NullPayoutProvider.implemented === false &&
    isSendAvailable() === false);

check("P4 no address validator is registered",
    registeredValidatorCount() === 0);

check("P5 with no environment the posture is fail-closed: deposit network NOT_CONFIGURED, payout NOT_CONFIGURED, no provider, nothing can move",
    (() => {
        const r = describeMoneyRails(NO_ENV);
        return r.deposit === RAIL_STATE.NOT_CONFIGURED &&
            r.withdrawalPayout === RAIL_STATE.NOT_CONFIGURED &&
            r.depositNetwork === RAIL_STATE.NOT_CONFIGURED &&
            r.payoutNetwork === RAIL_STATE.NOT_CONFIGURED &&
            r.provider === RAIL_STATE.NOT_CONFIGURED &&
            r.destination === RAIL_STATE.NOT_CONFIGURED &&
            r.recovery === RAIL_STATE.NOT_CONFIGURED &&
            isAnyMoneyMovementEnabled(NO_ENV) === false;
    })(),
    JSON.stringify(describeMoneyRails(NO_ENV)));

check("P6 reservation is ENABLED and payout is not - CP179's "
    + "distinction, preserved",
    (() => {
        const r = describeMoneyRails(NO_ENV);
        return r.withdrawalReservation === RAIL_STATE.ENABLED &&
            r.withdrawalPayout !== RAIL_STATE.ENABLED;
    })(),
    "gating reservation on the payout rail would break "
    + "cancellation and strand balances");

check("P7 the eight dimensions are named and distinct",
    RAIL_DIMENSION.length === 8 &&
    new Set(RAIL_DIMENSION).size === 8);


// ============================================================
section("M1, M2, M8, M9, M21, M22. networks");
// ============================================================

check("M1 an EMPTY deposit allowlist is NOT_CONFIGURED",
    classifyNetworkPosture("DEPOSIT", { depositNetworks: [] })
        .state === RAIL_STATE.NOT_CONFIGURED);

check("M2 an EMPTY payout allowlist is NOT_CONFIGURED",
    classifyNetworkPosture("PAYOUT", { payoutNetworks: [] })
        .state === RAIL_STATE.NOT_CONFIGURED);

check("M1/M2-MEANING NO network is supported for DEPOSIT (allowlist "
    + "empty, 13 Dec 2026) and none for PAYOUT (allowlist empty, "
    + "Sir's decision 13 Dec 2026)",
    KNOWN_NETWORKS.every((n) =>
        isSupportedNetwork(n, { direction: "DEPOSIT" }) === false &&
        isSupportedNetwork(n, { direction: "PAYOUT" }) === false),
    "reading an empty allowlist as 'no restriction' would turn "
    + "the safest posture into the most dangerous one");

check("M21 KNOWN is not SUPPORTED - six networks are known, ZERO "
    + "supported for DEPOSIT and ZERO for PAYOUT",
    KNOWN_NETWORKS.length === 6 &&
    KNOWN_NETWORKS.every((n) => isKnownNetwork(n) === true) &&
    SUPPORTED_DEPOSIT_NETWORKS.length === 0 &&
    SUPPORTED_PAYOUT_NETWORKS.length === 0);

check("M22 every alias is refused - only the canonical USDT "
    + "network identifier is accepted",
    ["TRON", "TRC20", "Ethereum", "ETH", "BSC", "BEP20",
        "POLYGON", "MATIC", "SOL", "ARB", "tron", "erc20",
        "USDT", "USDT-TRON", "USDT.TRON", "", "anything"]
        .every((alias) =>
            canonicalNetwork(alias) === null &&
            isKnownNetwork(alias) === false),
    "an allowlist entry of 'TRON' is misconfiguration, not "
    + "permission");

check("M22-CONTROL the canonical identifier IS accepted, in any "
    + "case - so M22 is not passing by refusing everything",
    canonicalNetwork("USDT_TRON") === "USDT_TRON" &&
    canonicalNetwork("usdt_tron") === "USDT_TRON" &&
    isKnownNetwork("USDT_TRON") === true);

check("M22b an allowlist containing an ALIAS is BLOCKED, not "
    + "quietly accepted",
    classifyNetworkPosture("PAYOUT", { payoutNetworks: ["TRON"] })
        .state === RAIL_STATE.BLOCKED &&
    classifyNetworkPosture("PAYOUT", { payoutNetworks: ["TRON"] })
        .reason === RAIL_REASON.NETWORK_NOT_KNOWN);

check("M22c and a CANONICAL allowlist is CONFIGURED - the "
    + "acceptance path is reachable",
    classifyNetworkPosture("PAYOUT",
        { payoutNetworks: ["USDT_TRON"] })
        .state === RAIL_STATE.CONFIGURED);

check("M8 no deposit network blocks the deposit rail",
    describeMoneyRails({
        ...FULLY_CONFIGURED, depositNetworks: []
    }).deposit === RAIL_STATE.NOT_CONFIGURED);

check("M9 no payout network blocks the payout rail",
    describeMoneyRails({
        ...FULLY_CONFIGURED, payoutNetworks: []
    }).withdrawalPayout === RAIL_STATE.NOT_CONFIGURED);

// ---- M9b WAS ADDED BECAUSE A MUTANT SURVIVED ----
//
// Deleting the payout-network requirement from the conjunction
// passed every assertion, including M9. The reason is worth
// recording: with an EMPTY allowlist the destination check also
// refuses - no approved network means no validator for one - so
// the rail stayed blocked through a different clause and the
// missing check was invisible.
//
// Two conditions that happen to fail together are one condition
// as far as a test can tell. The case that separates them is a
// NON-EMPTY but INVALID allowlist: destination validation sees a
// populated list and a registered validator and is satisfied,
// while the network posture is BLOCKED. Only the network clause
// can refuse that, so only this case proves it exists.
check("M9b an allowlist containing an ALIAS blocks the payout "
    + "rail on the NETWORK clause specifically - destination "
    + "validation is satisfied and cannot be what refused it",
    (() => {
        const input = {
            ...FULLY_CONFIGURED,
            payoutNetworks: ["TRON"],
            validatorCount: 1
        };

        const r = describeMoneyRails(input);

        return r.withdrawalPayout === RAIL_STATE.NOT_CONFIGURED &&
            r.payoutNetwork === RAIL_STATE.BLOCKED &&
            r.payoutBlockers.includes(
                RAIL_REASON.NETWORK_NOT_KNOWN) &&
            // the clause that would otherwise mask it is happy
            r.destination === RAIL_STATE.CONFIGURED &&
            !r.payoutBlockers.includes(
                RAIL_REASON.NO_ADDRESS_VALIDATOR);
    })(),
    JSON.stringify(describeMoneyRails({
        ...FULLY_CONFIGURED,
        payoutNetworks: ["TRON"],
        validatorCount: 1
    })));

check("M9c the same separation on the DEPOSIT side",
    (() => {
        const r = describeMoneyRails({
            ...FULLY_CONFIGURED,
            depositNetworks: ["TRC20"]
        });

        return r.deposit === RAIL_STATE.NOT_CONFIGURED &&
            r.depositNetwork === RAIL_STATE.BLOCKED &&
            r.depositBlockers.includes(
                RAIL_REASON.NETWORK_NOT_KNOWN);
    })());

check("M-ASSET the deposit asset and the registry asset agree - "
    + "a disagreement would be a silent mis-credit",
    ASSET === "USDT" &&
    describeMoneyRails(NO_ENV).asset === "USDT" &&
    !describeMoneyRails(FULLY_CONFIGURED).depositBlockers
        .includes(RAIL_REASON.ASSET_MISMATCH));

check("M-REGISTRY no second network registry was created",
    (() => {
        const src = executable(
            read("server/payments/MoneyRailReadiness.js"));
        return /from\s*""/.test(src) &&
            !/KNOWN_NETWORKS\s*=/.test(src) &&
            !/canonicalNetwork\s*\(\s*value\s*\)\s*\{/.test(src);
    })(),
    "one validator that is wrong is a bug; two that disagree is "
    + "a payout to an address nobody checked");


// ============================================================
section("M3-M6, M11, M12, M19, M20. providers");
// ============================================================

check("M3 the Null provider is NOT_CONFIGURED and never ENABLED",
    (() => {
        const p = classifyProvider({
            provider: NullPayoutProvider,
            credentialPresent: true,
            sendAuthorised: true
        });
        return p.state === RAIL_STATE.NOT_CONFIGURED &&
            p.reason === RAIL_REASON.PROVIDER_NOT_IMPLEMENTED;
    })());

// ---- IT THROWS, AND THAT IS THE STRONGER PROPERTY ----
//
// The first version of this assertion expected a refusal OBJECT
// and crashed the suite, because NullPayoutProvider does not
// return a refusal - it raises PAYOUT_PROVIDER_NOT_IMPLEMENTED.
//
// Throwing is the better design and worth pinning as such: a
// returned refusal can be ignored by a caller that forgets to
// check, and the call site that forgets is the one that thinks
// it just sent money. An exception cannot be ignored.
check("M3b the Null provider THROWS on every operation, with a "
    + "bounded code - a refusal that cannot be ignored",
    PROVIDER_CAPABILITIES.every((fn) => {
        try {
            NullPayoutProvider[fn]();
            return false;
        } catch (error) {
            return error &&
                error.code === "PAYOUT_PROVIDER_NOT_IMPLEMENTED" &&
                error.operation === fn;
        }
    }));

check("M3c and it carries no credential, endpoint or address",
    !/https?:\/\/|key|secret|token|0x[0-9a-fA-F]{8,}/i
        .test(JSON.stringify(Object.keys(NullPayoutProvider)) +
            String(NullPayoutProvider.name)));

check("M4 a MOCK provider never satisfies production readiness, "
    + "even with every capability and a credential",
    (() => {
        const p = classifyProvider({
            provider: MOCK_PROVIDER,
            credentialPresent: true,
            sendAuthorised: true
        });
        return p.state === RAIL_STATE.BLOCKED &&
            p.reason === RAIL_REASON.PROVIDER_IS_TEST_DOUBLE;
    })());

check("M4b every test-double marker is caught, in any case and "
    + "as a substring",
    TEST_PROVIDER_MARKERS.every((marker) =>
        isTestProviderName(marker) &&
        isTestProviderName(marker.toUpperCase()) &&
        isTestProviderName(`acme-${marker}-provider`)));

check("M4c an UNNAMED provider is treated as a double - a "
    + "provider that will not say what it is has not been "
    + "configured",
    isTestProviderName(undefined) &&
    isTestProviderName("") &&
    isTestProviderName("   ") &&
    isTestProviderName(null) &&
    isTestProviderName(42));

check("M4d a plainly-named provider is NOT flagged - M4 is not "
    + "passing by rejecting every name",
    isTestProviderName("acme-settlement-co") === false);

check("M5 implementing the CONTRACT alone is not readiness - a "
    + "complete provider with NO credential is NOT_CONFIGURED",
    classifyProvider({
        provider: COMPLETE_PROVIDER,
        credentialPresent: false,
        sendAuthorised: true
    }).reason === RAIL_REASON.CREDENTIAL_NOT_CONFIGURED);

check("M6 a missing credential blocks the payout rail end to end",
    describeMoneyRails({
        ...FULLY_CONFIGURED, providerCredentialPresent: false
    }).withdrawalPayout === RAIL_STATE.NOT_CONFIGURED);

check("M11 a provider with no submit() is BLOCKED",
    (() => {
        const noSubmit = { ...COMPLETE_PROVIDER };
        delete noSubmit.submit;
        return classifyProvider({
            provider: noSubmit,
            credentialPresent: true,
            sendAuthorised: true
        }).reason === RAIL_REASON.PROVIDER_MISSING_SUBMIT;
    })());

check("M12 a provider with no lookup() is BLOCKED - a rail that "
    + "can send but cannot report loses money silently",
    (() => {
        const noLookup = { ...COMPLETE_PROVIDER };
        delete noLookup.lookup;
        return classifyProvider({
            provider: noLookup,
            credentialPresent: true,
            sendAuthorised: true
        }).reason === RAIL_REASON.PROVIDER_MISSING_LOOKUP;
    })());

check("M12b a provider without idempotency is BLOCKED - a retry "
    + "would be a second payment",
    classifyProvider({
        provider: { ...COMPLETE_PROVIDER,
            supportsIdempotency: false },
        credentialPresent: true,
        sendAuthorised: true
    }).reason === RAIL_REASON.PROVIDER_MISSING_IDEMPOTENCY);

check("M12c every capability is required - removing ANY ONE "
    + "refuses",
    PROVIDER_CAPABILITIES.every((capability) => {
        const crippled = { ...COMPLETE_PROVIDER };
        delete crippled[capability];
        return classifyProvider({
            provider: crippled,
            credentialPresent: true,
            sendAuthorised: true
        }).state !== RAIL_STATE.ENABLED;
    }));

check("M19/M20 CONFIGURED is not ENABLED - a complete, "
    + "credentialed provider is VERIFIED while the reviewed "
    + "source constant says sending is not authorised",
    (() => {
        const p = classifyProvider({
            provider: COMPLETE_PROVIDER,
            credentialPresent: true,
            sendAuthorised: false
        });
        return p.state === RAIL_STATE.VERIFIED &&
            p.reason === RAIL_REASON.SEND_NOT_AVAILABLE;
    })(),
    "two edits, both reviewed, is the design");

check("M19b-CONTROL with the constant flipped it DOES reach "
    + "ENABLED - so the refusals above are not vacuous",
    classifyProvider({
        provider: COMPLETE_PROVIDER,
        credentialPresent: true,
        sendAuthorised: true
    }).state === RAIL_STATE.ENABLED);

check("M20b an inherited `implemented` cannot configure a "
    + "provider",
    classifyProvider({
        provider: Object.create({ implemented: true }),
        credentialPresent: true,
        sendAuthorised: true
    }).state !== RAIL_STATE.ENABLED);


// ============================================================
section("M7, M15. deposit authenticity");
// ============================================================

check("M7 no webhook secret means deposits are NOT_ENABLED",
    (() => {
        const r = describeMoneyRails({
            ...FULLY_CONFIGURED, env: {}
        });
        return r.deposit === RAIL_STATE.NOT_CONFIGURED &&
            r.depositBlockers.includes(
                RAIL_REASON.AUTHENTICITY_NOT_CONFIGURED);
    })());

check("M7b the secret reader refuses blanks, not just absence",
    webhookSecret({}) === null &&
    webhookSecret({ PAYMENT_WEBHOOK_SECRET: "" }) === null &&
    webhookSecret({ PAYMENT_WEBHOOK_SECRET: "   " }) === null &&
    isIngestionConfigured({}) === false);

check("M7c the posture reports WHETHER a secret exists and never "
    + "the secret itself",
    (() => {
        const r = describeMoneyRails(FULLY_CONFIGURED);
        return r.authenticityConfigured === true &&
            !JSON.stringify(r).includes("synthetic-test-secret");
    })(),
    JSON.stringify(describeMoneyRails(FULLY_CONFIGURED)));

check("M15 a client cannot self-assert signature verification - "
    + "the readiness contract has no such input, and the "
    + "ingestion boundary derives it",
    (() => {
        // Structural: the contract accepts no signature claim.
        const src = executable(
            read("server/payments/MoneyRailReadiness.js"));
        const noClaimInput =
            !/signatureVerified|signature\s*=|verified\s*=\s*own/
                .test(src);

        // Behavioural: passing one changes nothing.
        const withClaim = describeMoneyRails({
            ...FULLY_CONFIGURED,
            env: {},
            signatureVerified: true,
            authenticityConfigured: true
        });

        return noClaimInput &&
            withClaim.authenticityConfigured === false &&
            withClaim.deposit === RAIL_STATE.NOT_CONFIGURED;
    })());


// ============================================================
section("M10, M23. destination");
// ============================================================

check("M10 no address validator blocks the payout rail",
    describeMoneyRails({
        ...FULLY_CONFIGURED, validatorCount: 0
    }).withdrawalPayout === RAIL_STATE.NOT_CONFIGURED);

check("M10b an approved network with no validator for it is "
    + "NOT_CONFIGURED - it would accept any string as an address",
    classifyDestinationValidation({
        payoutNetworks: ["USDT_TRON"], validatorCount: 0
    }).reason === RAIL_REASON.NO_ADDRESS_VALIDATOR);

check("M10c and with a validator it is CONFIGURED",
    classifyDestinationValidation({
        payoutNetworks: ["USDT_TRON"], validatorCount: 1
    }).state === RAIL_STATE.CONFIGURED);

// ---- M23 WAS TIGHTENED BECAUSE A MUTANT SURVIVED ----
//
// The first version asked whether the words TRIGGER and UPDATE
// appeared anywhere in the file. Removing the CREATE TRIGGER
// statement entirely still passed, because the word "TRIGGER"
// survives in the function name, the comments and the DROP
// statement above it. A substring search over SQL is the same
// lexical-versus-executable mistake this repository keeps
// making, in a different language.
//
// What actually enforces immutability is a trigger BOUND to
// UPDATE on THAT table, firing FOR EACH ROW, calling a function
// that RAISEs. All four, asserted together.
check("M23 destination immutability is enforced by a trigger "
    + "bound to UPDATE on withdrawal_destinations, not by a "
    + "word appearing in the file",
    (() => {
        const sql = read("database/migrations/" +
            "021_immutable_withdrawal_destinations.sql");

        const createsTrigger =
            /CREATE\s+TRIGGER\s+\w+/i.test(sql);

        const boundToUpdate =
            /BEFORE\s+UPDATE\s+ON\s+withdrawal_destinations/i
                .test(sql);

        const perRow = /FOR\s+EACH\s+ROW/i.test(sql);

        const refuses =
            /CREATE\s+(OR\s+REPLACE\s+)?FUNCTION\s+refuse_destination_mutation/i
                .test(sql) && /RAISE\s+EXCEPTION/i.test(sql);

        return createsTrigger && boundToUpdate && perRow && refuses;
    })(),
    "a withdrawal must never be redirectable by mutating an "
    + "existing destination row");

check("M23-CONTROL the scan would notice the trigger being "
    + "removed - it does not pass on the word alone",
    (() => {
        const withoutTrigger =
            "-- DROP TRIGGER trg_destination_immutable\n" +
            "CREATE OR REPLACE FUNCTION " +
            "refuse_destination_mutation() ...\n" +
            "RAISE EXCEPTION 'immutable';\n" +
            "FOR EACH ROW\n";

        return /CREATE\s+TRIGGER\s+\w+/i.test(withoutTrigger) === false;
    })());

check("M23b and CP227 added no second address validator",
    !/checkAddressShape\s*\(\s*address\s*\)\s*\{|validateAddress\s*\(\s*network/
        .test(executable(
            read("server/payments/MoneyRailReadiness.js"))));


// ============================================================
section("M13, M14. recovery");
// ============================================================

check("M13 recovery is NOT_ENABLED with no provider, and is a "
    + "safe no-op rather than an error",
    describeMoneyRails(NO_ENV).recovery ===
        RAIL_STATE.NOT_CONFIGURED);

check("M13b recovery readiness follows LOOKUP, never SEND",
    (() => {
        // A provider that can look up but is not authorised to
        // send still makes recovery available: recovery only
        // ever reads.
        const r = describeMoneyRails({
            ...FULLY_CONFIGURED,
            withdrawalSendImplemented: false
        });
        return r.recovery === RAIL_STATE.ENABLED &&
            r.withdrawalPayout === RAIL_STATE.NOT_CONFIGURED;
    })(),
    "CP221's worker is lookup-only by construction");

check("M14 the recovery worker contains NO submit call - it "
    + "cannot send a second payout",
    (() => {
        const src = executable(
            read("server/payments/PayoutRecoveryWorker.js"));
        return !/\.submit\s*\(/.test(src) &&
            /\.lookup\s*\(/.test(src);
    })(),
    "a recovery that can submit is a recovery that can double-pay");

check("M14-CONTROL the scan would catch a submit call",
    /\.submit\s*\(/.test(executable("await provider.submit(req);")));

check("M14b CP221's ceiling and locking are unchanged",
    (() => {
        const src = read("server/payments/PayoutRecoveryWorker.js");
        return /SKIP LOCKED/i.test(src) &&
            /\b12\b/.test(src);
    })());


// ============================================================
section("M16, M17, M29. CP222 is an INDEPENDENT prerequisite");
// ============================================================

check("M16 a synthetic compliance PASS does NOT activate any "
    + "money rail - the rails stay exactly where they were",
    (() => {
        const before = describeMoneyRails(NO_ENV);

        // An account whose every check passes.
        const record = {
            checks: Object.fromEntries(
                ALL_CHECKS.map((c) => [c, CHECK_STATE.PASS])),
            decidedAt: Date.now()
        };

        const eligibility = evaluateRealMoneyEligibility({
            userId: "synthetic",
            action: MONEY_ACTION.WITHDRAWAL_CREATE,
            record
        });

        const after = describeMoneyRails(NO_ENV);

        return JSON.stringify(before) === JSON.stringify(after) &&
            after.withdrawalPayout === RAIL_STATE.NOT_CONFIGURED &&
            // and the eligibility itself is still refused, since
            // no approved policy exists
            eligibility.allowed !== true;
    })());

check("M17 a FULLY configured money rail does NOT bypass CP222 - "
    + "compliance is still unconfigured and still refuses",
    (() => {
        const rails = describeMoneyRails(FULLY_CONFIGURED);

        const eligibility = evaluateRealMoneyEligibility({
            userId: "synthetic",
            action: MONEY_ACTION.WITHDRAWAL_CREATE,
            record: null
        });

        return rails.withdrawalPayout === RAIL_STATE.ENABLED &&
            COMPLIANCE_POLICY_CONFIGURED === false &&
            eligibility.allowed !== true;
    })(),
    "both directions: a rail cannot imply an eligible account, "
    + "and an eligible account cannot imply a rail");

check("M29 the readiness contract does not import, read or "
    + "evaluate compliance",
    (() => {
        const src = read("server/payments/MoneyRailReadiness.js");
        const specs = [...src.matchAll(
            /^\s*import[\s\S]*?from\s+"([^"]+)"/gm)].map((m) => m[1]);
        return specs.every((s) => !/compliance|Eligibility/i.test(s));
    })());

check("M29b and it says so in its own output, so a reader cannot "
    + "mistake it for a compliance answer",
    describeMoneyRails(NO_ENV).complianceEvaluatedHere === false);

check("M29c CP222's production constants are untouched",
    COMPLIANCE_POLICY_CONFIGURED === false &&
    Array.isArray(ALLOWED_JURISDICTIONS) &&
    ALLOWED_JURISDICTIONS.length === 0 &&
    Object.isFrozen(ALLOWED_JURISDICTIONS));


// ============================================================
section("M18, M24. production gate and caller-supplied state");
// ============================================================

check("M18 the REAL production defaults refuse every rail - no "
    + "argument produces a live operation from them",
    (() => {
        // Called with no overrides at all: the module reads the
        // real constants.
        const r = describeMoneyRails();
        return r.deposit !== RAIL_STATE.ENABLED &&
            r.withdrawalPayout !== RAIL_STATE.ENABLED &&
            isAnyMoneyMovementEnabled() === false;
    })());

check("M24 readiness is COMPUTED - a caller cannot supply it",
    (() => {
        const forced = describeMoneyRails({
            env: {},
            ready: true,
            deposit: RAIL_STATE.ENABLED,
            withdrawalPayout: RAIL_STATE.ENABLED,
            provider: RAIL_STATE.ENABLED,
            payoutNetwork: RAIL_STATE.CONFIGURED,
            depositBlockers: [],
            payoutBlockers: []
        });

        return forced.deposit === RAIL_STATE.NOT_CONFIGURED &&
            forced.withdrawalPayout === RAIL_STATE.NOT_CONFIGURED &&
            forced.payoutBlockers.length > 0;
    })(),
    "the output is computed here, not copied from the input");

check("M24b every blocker is a bounded CODE from the vocabulary",
    (() => {
        const r = describeMoneyRails(NO_ENV);
        const codes = new Set(Object.values(RAIL_REASON));
        return [...r.depositBlockers, ...r.payoutBlockers]
            .every((c) => codes.has(c)) &&
            r.depositBlockers.length > 0 &&
            r.payoutBlockers.length > 0;
    })());

check("M24c removing ANY ONE payout prerequisite blocks the "
    + "rail - each is load-bearing",
    (() => {
        const removals = [
            { withdrawalSendImplemented: false },
            { provider: NullPayoutProvider },
            { providerCredentialPresent: false },
            { payoutNetworks: [] },
            { validatorCount: 0 }
        ];

        return removals.every((removal) =>
            describeMoneyRails({ ...FULLY_CONFIGURED, ...removal })
                .withdrawalPayout !== RAIL_STATE.ENABLED);
    })());

check("M24d and with ALL of them the synthetic rail IS enabled - "
    + "so M24c is not passing by refusing everything",
    describeMoneyRails(FULLY_CONFIGURED).withdrawalPayout ===
        RAIL_STATE.ENABLED);

check("M24e the same for deposits, in both directions",
    (() => {
        const enabled = describeMoneyRails(FULLY_CONFIGURED)
            .deposit === RAIL_STATE.ENABLED;

        const removals = [
            { depositRailImplemented: false },
            { depositProvider: null },
            { depositCredentialPresent: false },
            { depositNetworks: [] },
            { env: {} }
        ];

        return enabled && removals.every((removal) =>
            describeMoneyRails({ ...FULLY_CONFIGURED, ...removal })
                .deposit !== RAIL_STATE.ENABLED);
    })());


// ============================================================
section("M25. status is bounded");
// ============================================================

{
    const status = describeMoneyRailStatus(FULLY_CONFIGURED);
    const text = JSON.stringify(status);

    check("M25 a FULLY configured status carries no secret, "
        + "credential, address, provider name or response",
        !text.includes("synthetic-test-secret") &&
        !text.includes("acme-settlement-co") &&
        !/password|secret|token|apiKey|privateKey|seed|mnemonic/i
            .test(text) &&
        !/0x[0-9a-fA-F]{20,}|T[A-Za-z0-9]{33}/.test(text),
        text);

    const STATUS_KEYS = [
        "depositRail", "depositNetwork", "withdrawalReservation",
        "withdrawalPayout", "payoutProvider", "payoutNetwork",
        "destinationValidation", "recovery", "asset",
        "knownNetworks", "supportedDepositNetworks",
        "supportedPayoutNetworks", "addressValidators"
    ];

    check("M25b the status carries EXACTLY these 13 fields - "
        + "adding one fails here, whatever it holds",
        JSON.stringify(Object.keys(status).sort()) ===
            JSON.stringify([...STATUS_KEYS].sort()),
        Object.keys(status).filter((k) => !STATUS_KEYS.includes(k))
            .join(",") || "key set matches");

    check("M25c-CONTROL the pin would catch an added field",
        JSON.stringify(
            Object.keys({ ...status, leaked: 1 }).sort()) !==
            JSON.stringify([...STATUS_KEYS].sort()));

    check("M25d every value is a state string or a COUNT, never "
        + "an identifier or an amount",
        Object.entries(status).every(([key, value]) =>
            typeof value === "number"
                ? Number.isInteger(value) && value >= 0
                : typeof value === "string" &&
                    /^[A-Z_]+$/.test(value)),
        text);

    check("M25e the status is frozen",
        Object.isFrozen(status));
}


// ============================================================
section("M26, M27. the calculation is pure");
// ============================================================

check("M26/M27 the contract holds no pool, issues no SQL and "
    + "imports nothing that could move money",
    (() => {
        const src = read("server/payments/MoneyRailReadiness.js");

        const specs = [...src.matchAll(
            /^\s*import[\s\S]*?from\s+"([^"]+)"/gm)].map((m) => m[1]);

        const importsClean = specs.every((s) =>
            !/\b(db|database|pool|WalletService|Settlement|Escrow)\b/i
                .test(s));

        const body = executable(src);

        return importsClean &&
            !/\b(INSERT|UPDATE|DELETE|SELECT)\b|\.query\s*\(/
                .test(body) &&
            !/BEGIN|COMMIT|ROLLBACK/.test(body);
    })());

check("M26b it declares that it touched no money state",
    describeMoneyRails(NO_ENV).moneyStateTouched === false);

// ---- M26c WAS STRENGTHENED BECAUSE A MUTANT SURVIVED ----
//
// The first version checked that the OUTPUT was stable and that
// two specific readings - the validator count and the resolved
// provider - had not moved. A mutation that stashed a counter on
// globalThis during every evaluation passed it, because nothing
// was watching anything except those two values.
//
// "Side-effect free" cannot be proved by enumerating the effects
// you thought of. What CAN be checked cheaply is the shape of
// the shared surface: the global key set, the identity and
// contents of the frozen configuration objects, and the module
// singletons. A readiness call that writes anywhere observable
// moves one of them.
check("M26c a thousand evaluations are deterministic and leave "
    + "the shared surface byte-identical",
    (() => {
        const configBefore = JSON.stringify({
            depositNetworks: SUPPORTED_DEPOSIT_NETWORKS,
            payoutNetworks: SUPPORTED_PAYOUT_NETWORKS,
            known: KNOWN_NETWORKS,
            markers: TEST_PROVIDER_MARKERS,
            dimensions: RAIL_DIMENSION
        });

        const providerBefore = resolveProvider();
        const validatorsBefore = registeredValidatorCount();
        const first = JSON.stringify(describeMoneyRails(NO_ENV));

        for (let i = 0; i < 1000; i += 1) {
            describeMoneyRails(NO_ENV);
            describeMoneyRailStatus(NO_ENV);
            describeMoneyRails(FULLY_CONFIGURED);
        }

        return JSON.stringify(describeMoneyRails(NO_ENV)) === first &&
            // nothing was added to, or removed from, globals -
            // measured against a baseline older than the first
            // readiness call
            Object.keys(globalThis).sort().join() ===
                GLOBAL_KEYS_AT_START &&
            // the frozen configuration is identical by content
            JSON.stringify({
                depositNetworks: SUPPORTED_DEPOSIT_NETWORKS,
                payoutNetworks: SUPPORTED_PAYOUT_NETWORKS,
                known: KNOWN_NETWORKS,
                markers: TEST_PROVIDER_MARKERS,
                dimensions: RAIL_DIMENSION
            }) === configBefore &&
            // and by identity, so nothing was replaced wholesale
            resolveProvider() === providerBefore &&
            registeredValidatorCount() === validatorsBefore;
    })());

check("M26c-CONTROL the global-surface check would notice a "
    + "write - it is not passing by watching nothing",
    (() => {
        globalThis.__cp227_control_probe = 1;

        const moved = Object.keys(globalThis).sort().join() !==
            GLOBAL_KEYS_AT_START;

        delete globalThis.__cp227_control_probe;

        return moved &&
            Object.keys(globalThis).sort().join() ===
                GLOBAL_KEYS_AT_START;
    })());

check("M26d the contract writes nothing to the console",
    !/console\.(log|warn|error|info|debug)/.test(
        executable(read("server/payments/MoneyRailReadiness.js"))));


// ============================================================
section("M28, M30. independence from gameplay and accounting");
// ============================================================

check("M28 CP216 shot identity is untouched - pinned to real "
    + "CP216 symbols, not English fragments",
    (() => {
        const src = executable(
            read("server/payments/MoneyRailReadiness.js"));
        return ["shotId", "SHOT_STATE", "SHOT_ACCEPTED",
            "TurnController3D", "REST_STABLE_TIME",
            "FIXED_TIMESTEP"]
            .every((symbol) =>
                !new RegExp(`\\b${symbol}\\b`).test(src));
    })());

check("M28-CONTROL the scan catches a real reference and is not "
    + "fooled by `return` containing `turn`",
    /\bshotId\b/.test("const x = shotId;") &&
    !/\bshotId\b/.test("return copy;"));

check("M30 wallet accounting semantics are unchanged - CP160's "
    + "model is where it was",
    (() => {
        const src = read("server/payments/WithdrawalService.js");
        // RESERVED moves available -> locked; PAID decrements
        // locked and writes one negative ledger row.
        return /available/.test(src) && /locked/.test(src) &&
            !/MoneyRailReadiness/.test(src);
    })(),
    "CP227 added no caller inside the accounting paths");

check("M30b no existing money module imports the readiness "
    + "contract - it is observational, not a gate",
    (() => {
        const files = [
            "server/payments/WithdrawalService.js",
            "server/payments/PaymentCreditProcessor.js",
            "server/payments/DepositIntentService.js",
            "server/payments/PayoutRecoveryWorker.js",
            "server/wallet/WithdrawalSettlementService.js"
        ];
        return files.every((f) =>
            !/MoneyRailReadiness/.test(read(f)));
    })(),
    "readiness reports; it does not enforce. The existing gates "
    + "already refuse, and routing them through a new module "
    + "would add a way to get the refusal wrong");


// ============================================================
section("I. the invariants, read from the contracts");
// ============================================================

const inv = (label, condition, detail) =>
    check(label, condition, detail);

inv("I1 NO PROVIDER -> NO LIVE DEPOSIT OR PAYOUT",
    describeMoneyRails({
        ...FULLY_CONFIGURED, provider: null, depositProvider: null
    }).withdrawalPayout !== RAIL_STATE.ENABLED &&
    describeMoneyRails({
        ...FULLY_CONFIGURED, provider: null, depositProvider: null
    }).deposit !== RAIL_STATE.ENABLED);

inv("I2 NO NETWORK -> NO LIVE DEPOSIT OR PAYOUT",
    describeMoneyRails({
        ...FULLY_CONFIGURED, depositNetworks: [], payoutNetworks: []
    }).withdrawalPayout !== RAIL_STATE.ENABLED);

inv("I3 NO CREDENTIAL -> NO LIVE PROVIDER",
    classifyProvider({
        provider: COMPLETE_PROVIDER,
        credentialPresent: false,
        sendAuthorised: true
    }).state !== RAIL_STATE.ENABLED);

inv("I4 NO DESTINATION VALIDATION -> NO LIVE PAYOUT",
    describeMoneyRails({
        ...FULLY_CONFIGURED, validatorCount: 0
    }).withdrawalPayout !== RAIL_STATE.ENABLED);

inv("I5 NO RECOVERY LOOKUP -> NO LIVE PAYOUT RECOVERY",
    describeMoneyRails({
        ...FULLY_CONFIGURED, recoveryLookupAvailable: false
    }).recovery !== RAIL_STATE.ENABLED);

inv("I6 NO COMPLIANCE POLICY -> NO PAID MATCHMAKING",
    COMPLIANCE_POLICY_CONFIGURED === false &&
    evaluateRealMoneyEligibility({
        userId: "synthetic",
        action: MONEY_ACTION.MATCH_ENTRY,
        record: null
    }).allowed !== true);

inv("I7 MOCK PROVIDER != PRODUCTION PROVIDER",
    classifyProvider({
        provider: MOCK_PROVIDER,
        credentialPresent: true,
        sendAuthorised: true
    }).state !== classifyProvider({
        provider: COMPLETE_PROVIDER,
        credentialPresent: true,
        sendAuthorised: true
    }).state);

inv("I8 KNOWN NETWORK != SUPPORTED NETWORK",
    isKnownNetwork("USDT_BSC") === true &&
    isSupportedNetwork("USDT_BSC", { direction: "PAYOUT" }) === false);

inv("I9 A READINESS CHECK NEVER MOVES MONEY",
    describeMoneyRails(NO_ENV).moneyStateTouched === false &&
    describeMoneyRails(FULLY_CONFIGURED).moneyStateTouched === false);


console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);

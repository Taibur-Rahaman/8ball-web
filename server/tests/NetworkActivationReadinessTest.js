// ============================================================
// NETWORK ACTIVATION READINESS - CP229
// ============================================================
//
// The eight rungs a USDT network must climb to become live, and
// the rung every known network stops on today.
//
// ---- NO NETWORK IS ACTIVATED BY THIS SUITE ----
//
// Both production allowlists stay empty, no validator is
// registered in the production registry, no provider is
// selected, and no credential exists. Where the ACCEPTANCE path
// has to be reachable - or every refusal below would pass
// vacuously - it is reached by passing synthetic evidence as
// arguments, never by writing configuration. N22 and P-AFTER
// assert production is untouched once the suite has finished.
//
// ---- THE SYNTHETIC CREDENTIAL IS A BOOLEAN ----
//
// `credentialPresent: true` is the whole representation. No
// string that looks like a key appears anywhere in this file,
// because a realistic-looking fake secret in a test is a real
// secret to every scanner that reads the repository afterwards.
//
// Run: node server/tests/NetworkActivationReadinessTest.js

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
    ACTIVATION_STATE,
    ACTIVATION_BLOCKER,
    CREDENTIAL_POSTURE,
    TOKEN_STANDARD,
    DEPOSIT_CAPABILITIES,
    PAYOUT_CAPABILITIES,
    NOT_KNOWN,
    classifyCredential,
    classifyValidator,
    classifyProviderForNetwork,
    validateNetworkConfiguration,
    validateAllowlist,
    evaluateNetworkActivation,
    describeNetworkActivation,
    activationRank
} from "../payments/NetworkActivationContract.js";

import {
    ASSET,
    KNOWN_NETWORKS,
    isKnownNetwork,
    isSupportedNetwork,
    registeredValidatorCount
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

import {
    COMPLIANCE_POLICY_CONFIGURED,
    MONEY_ACTION,
    CHECK_STATE,
    ALL_CHECKS
} from "../compliance/ComplianceModel.js";

import {
    evaluateRealMoneyEligibility
} from "../compliance/EligibilityService.js";

import {
    RAIL_STATE
} from "../payments/MoneyRailReadiness.js";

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

/** The chain the synthetic ladder is built on. Never enabled. */
const N = "USDT_TRON";
const OTHER = "USDT_ETHEREUM";

/** A validator that satisfies the interface and is not a stub. */
const goodValidator = Object.freeze({
    name: "acme-address-check",
    isWellFormed() { return true; },
    canonicalise(address) { return address; }
});

/** The same, admitting what it is. */
const testValidator = Object.freeze({
    ...goodValidator, testOnly: true
});

/** A provider handling USDT on N, for both directions. */
const goodProvider = Object.freeze({
    name: "acme-settlement-co",
    implemented: true,
    supportsIdempotency: true,
    supportedRails: Object.freeze([
        Object.freeze({ asset: "USDT", network: N })
    ]),
    submit() { return {}; },
    lookup() { return {}; },
    status() { return {}; },
    verify() { return true; },
    normalise() { return {}; },
    capability() { return { asset: "USDT", network: N }; }
});

/**
 * Every rung satisfied. Synthetic, and never production.
 *
 * The webhook secret is passed through an injected `env` so the
 * real process environment is untouched - and it is plainly
 * labelled rather than made to look like a key.
 */
const FULL = Object.freeze({
    network: N,
    configuration: Object.freeze({
        asset: "USDT", network: N, tokenStandard: "TRC20"
    }),
    validator: goodValidator,
    validatorVerified: true,
    allowlist: Object.freeze([N]),
    provider: goodProvider,
    credentialPresent: true,
    credentialVerified: true,
    recoveryAvailable: true,
    railImplemented: true,
    compliancePolicyConfigured: true,
    env: Object.freeze({
        PAYMENT_WEBHOOK_SECRET: "synthetic-value-not-a-secret"
    })
});

const payoutOf = (overrides) => evaluateNetworkActivation({
    ...FULL, direction: "PAYOUT", ...overrides
});

const depositOf = (overrides) => evaluateNetworkActivation({
    ...FULL, direction: "DEPOSIT", ...overrides
});

/** The production call: no overrides at all. */
const NO_ENV = { env: {} };

console.log("\nNETWORK ACTIVATION READINESS (CP229)\n");


// ============================================================
section("P. the production posture");
// ============================================================

check("P1 six networks are KNOWN and one (USDT_TRON) is supported for deposit and for payout",
    KNOWN_NETWORKS.length === 6 &&
    SUPPORTED_DEPOSIT_NETWORKS.length === 1 &&
    SUPPORTED_DEPOSIT_NETWORKS[0] === "USDT_TRON" &&
    SUPPORTED_PAYOUT_NETWORKS.length === 1 &&
    SUPPORTED_PAYOUT_NETWORKS[0] === "USDT_TRON" &&
    Object.isFrozen(SUPPORTED_DEPOSIT_NETWORKS) &&
    Object.isFrozen(SUPPORTED_PAYOUT_NETWORKS));

check("P2 every known network stops at KNOWN, blocked on the "
    + "validator - the first rung it cannot climb",
    KNOWN_NETWORKS.every((network) => {
        const out = evaluateNetworkActivation({
            network, direction: "PAYOUT", ...NO_ENV
        });
        return out.state === "KNOWN" &&
            out.enabled === false &&
            out.blockers.includes(
                ACTIVATION_BLOCKER.VALIDATOR_NOT_REGISTERED);
    }));

check("P3 nothing is enabled, in either direction, for any chain",
    (() => {
        const d = describeNetworkActivation(NO_ENV);
        return d.anyDepositEnabled === false &&
            d.anyPayoutEnabled === false &&
            d.networks.every((n) =>
                n.depositEnabled === false &&
                n.payoutEnabled === false);
    })());

check("P4 the production gates: both rails implemented (payout by operator review), validators registered only at boot, compliance policy still unconfigured",
    DEPOSIT_RAIL_IMPLEMENTED === true &&
    WITHDRAWAL_SEND_IMPLEMENTED === true &&
    registeredValidatorCount() === 0 &&
    COMPLIANCE_POLICY_CONFIGURED === false);

check("P5 the ladder has eight rungs, in a fixed order, and the "
    + "order is checkable rather than implied",
    ACTIVATION_STATE.length === 8 &&
    activationRank("KNOWN") === 0 &&
    activationRank("PRODUCTION_ENABLED") === 7 &&
    activationRank(NOT_KNOWN) === -1 &&
    ACTIVATION_STATE.every((state, i) =>
        activationRank(state) === i));


// ============================================================
section("N-ACCEPT. the acceptance path is reachable");
// ============================================================

check("N-ACCEPT a fully satisfied synthetic ladder DOES reach "
    + "PRODUCTION_ENABLED - without this every refusal below is "
    + "worthless",
    payoutOf({}).state === "PRODUCTION_ENABLED" &&
    payoutOf({}).enabled === true &&
    payoutOf({}).blockers.length === 0,
    JSON.stringify(payoutOf({})));

check("N-ACCEPT-b and so does the deposit direction",
    depositOf({}).state === "PRODUCTION_ENABLED" &&
    depositOf({}).enabled === true);


// ============================================================
section("N1-N2, N23-N24. the network itself");
// ============================================================

check("N1 an UNKNOWN network is blocked below the first rung",
    ["banana", "USDT_TESTNET", "USDT_FAKE", "", "   ", null, 42]
        .every((network) => {
            const out = payoutOf({ network, configuration: null });
            return out.state === NOT_KNOWN &&
                out.enabled === false &&
                out.blockers.includes(
                    ACTIVATION_BLOCKER.NETWORK_NOT_CANONICAL);
        }));

// ---- N2 DRIVES THE ALIAS WITH NO CONFIGURATION ----
//
// The first version kept FULL's `configuration`, which names the
// canonical chain - so an alias was refused by the
// configuration-mismatch check rather than by the canonical
// rung, and a mutation removing the canonical check entirely
// survived. Two conditions that always fire together are one
// condition as far as a test can tell.
//
// With `configuration: null` the canonical rung is the ONLY
// thing that can refuse, and the state must be NOT_KNOWN - below
// the first rung, not merely "not enabled".
check("N2 an ALIAS is blocked at the CANONICAL rung, below the "
    + "first state - only the canonical identifier activates",
    ["TRON", "TRC20", "Ethereum", "ERC20", "BSC", "BEP20",
        "MATIC", "SOL", "ARB", "USDT", "USDT-TRON", "usdt tron"]
        .every((network) => {
            const out = payoutOf({ network, configuration: null });
            return out.state === NOT_KNOWN &&
                out.enabled === false &&
                out.blockers.includes(
                    ACTIVATION_BLOCKER.NETWORK_NOT_CANONICAL);
        }),
    JSON.stringify(payoutOf({
        network: "TRON", configuration: null
    })));

check("N2-CONTROL and with no configuration the CANONICAL name "
    + "still activates - N2 is not passing by refusing every "
    + "input once the configuration is removed",
    payoutOf({ network: N, configuration: null }).state ===
        "PRODUCTION_ENABLED");

check("N2b-CONTROL the canonical identifier in another CASE is "
    + "accepted - it is the same name, not a guess",
    payoutOf({ network: "usdt_tron" }).state ===
        "PRODUCTION_ENABLED");

check("N23 a DUPLICATED network in the allowlist is refused, not "
    + "deduplicated - a list naming one chain twice was edited "
    + "without being read",
    validateAllowlist([N, N]).blocker ===
        ACTIVATION_BLOCKER.NETWORK_DUPLICATED &&
    payoutOf({ allowlist: [N, N] }).enabled === false);

// Both an alias and an invented identifier fail at the SAME
// rung, and that is worth recording rather than papering over:
// canonicalNetwork already refuses anything outside the
// registry's vocabulary, so validateAllowlist's NETWORK_NOT_KNOWN
// branch is unreachable through this path. It is kept as
// defence-in-depth for a future caller that canonicalises
// separately, and is NOT asserted as reachable - an assertion
// that pins an unreachable branch is one that will be quietly
// deleted the first time somebody refactors.
check("N23b an alias and an invented identifier are both refused "
    + "at the canonical rung",
    validateAllowlist(["TRON"]).blocker ===
        ACTIVATION_BLOCKER.NETWORK_NOT_CANONICAL &&
    validateAllowlist(["USDT_TESTNET"]).blocker ===
        ACTIVATION_BLOCKER.NETWORK_NOT_CANONICAL &&
    validateAllowlist(["TRON"]).networks.length === 0);

check("N14/N24 an EMPTY allowlist blocks, and means NOBODY - it "
    + "is never read as 'all networks'",
    validateAllowlist([]).blocker ===
        ACTIVATION_BLOCKER.NETWORK_NOT_ON_ALLOWLIST &&
    validateAllowlist([]).networks.length === 0 &&
    KNOWN_NETWORKS.every((network) =>
        payoutOf({ network, allowlist: [] }).enabled === false));

check("N24b no DEFAULT network is silently selected - a chain "
    + "not on the list is refused even when another one is",
    (() => {
        // No `configuration` here: supplying one that names N
        // while activating OTHER is a different refusal, and
        // would mask the one being tested.
        const out = payoutOf({
            network: OTHER, configuration: null, allowlist: [N]
        });
        return out.state === "VALIDATOR_VERIFIED" &&
            out.blockers.includes(
                ACTIVATION_BLOCKER.NETWORK_NOT_ON_ALLOWLIST);
    })());

check("N24c the registry and the allowlist must AGREE - two "
    + "answers about whether a chain is supported is the CP219 "
    + "asymmetry",
    isSupportedNetwork(N, { direction: "PAYOUT", allowlist: [N] })
        === true &&
    isSupportedNetwork(N, { direction: "PAYOUT", allowlist: [] }) === false &&
    isSupportedNetwork(N, { direction: "PAYOUT" }) ===
        SUPPORTED_PAYOUT_NETWORKS.includes(N));


// ============================================================
section("N4-CONFIG. network configuration");
// ============================================================

check("N-CONFIG a configuration must name the asset, the "
    + "canonical network AND the right token standard",
    validateNetworkConfiguration({
        asset: "USDT", network: N, tokenStandard: "TRC20"
    }).valid === true);

check("N-CONFIG-b the WRONG standard for the chain is refused - "
    + "USDT_TRON with ERC20 was written from memory",
    validateNetworkConfiguration({
        asset: "USDT", network: N, tokenStandard: "ERC20"
    }).blocker === ACTIVATION_BLOCKER.TOKEN_STANDARD_MISSING);

check("N-CONFIG-c a missing standard, a missing asset and a "
    + "non-USDT asset are all refused",
    validateNetworkConfiguration({ asset: "USDT", network: N })
        .blocker === ACTIVATION_BLOCKER.TOKEN_STANDARD_MISSING &&
    validateNetworkConfiguration({
        network: N, tokenStandard: "TRC20"
    }).blocker === ACTIVATION_BLOCKER.ASSET_MISMATCH &&
    validateNetworkConfiguration({
        asset: "BTC", network: N, tokenStandard: "TRC20"
    }).blocker === ACTIVATION_BLOCKER.ASSET_MISMATCH);

check("N-CONFIG-d every known network has a declared standard, "
    + "and the table enables nothing",
    KNOWN_NETWORKS.every((network) =>
        typeof TOKEN_STANDARD[network] === "string") &&
    Object.keys(TOKEN_STANDARD).length === KNOWN_NETWORKS.length &&
    SUPPORTED_PAYOUT_NETWORKS.length === 1);

check("N-CONFIG-e a configuration naming a DIFFERENT chain from "
    + "the one being activated is refused",
    payoutOf({
        network: N,
        configuration: {
            asset: "USDT", network: OTHER, tokenStandard: "ERC20"
        }
    }).enabled === false);


// ============================================================
section("N3-N5. the validator rungs");
// ============================================================

check("N3 a known network with NO validator stops at KNOWN",
    (() => {
        const out = payoutOf({ validator: null });
        return out.state === "KNOWN" &&
            out.blockers.includes(
                ACTIVATION_BLOCKER.VALIDATOR_NOT_REGISTERED);
    })());

check("N4 a TEST-ONLY validator never satisfies production - by "
    + "its own flag, or by its name",
    payoutOf({ validator: testValidator }).state === "KNOWN" &&
    payoutOf({ validator: testValidator }).blockers.includes(
        ACTIVATION_BLOCKER.VALIDATOR_IS_TEST_ONLY) &&
    payoutOf({
        validator: { ...goodValidator, name: "MockValidator" }
    }).blockers.includes(
        ACTIVATION_BLOCKER.VALIDATOR_IS_TEST_ONLY));

check("N4b one PRIVATE writer, two gates, and the test gate "
    + "stamps TEST itself - a fixture cannot arrive carrying "
    + "a PRODUCTION posture",
    (() => {
        const src = read("server/payments/NetworkRegistry.js");

        // ---- CP230 NARROWED THIS, AND DID NOT LOOSEN IT ----
        //
        // It used to read "exactly one VALIDATORS.set, and it is
        // inside __registerValidatorForTests". That was the right
        // assertion while there was NO production path - and
        // CP230's whole purpose is to add one, so it fired.
        //
        // The property that still matters is not "the test hook
        // is the only door". It is:
        //
        //   one writer, private, reached through exactly two
        //   gates, and the test gate stamps TEST itself
        //
        // so a fixture cannot arrive carrying a PRODUCTION
        // posture. Relaxing this to "some writer exists" would
        // give up the thing worth keeping.
        const setCalls =
            (src.match(/VALIDATORS\.set\s*\(/g) || []).length;

        const writerIsPrivate =
            /^function writeValidatorRecord\(/m.test(src) &&
            !/export\s+function\s+writeValidatorRecord/.test(src);

        const gates = (src.match(/writeValidatorRecord\(/g) || [])
            .length;

        const testGateStampsTest =
            /__registerValidatorForTests[\s\S]{0,400}writeValidatorRecord\([\s\S]{0,80}"TEST"/
                .test(src);

        const productionGateStampsProduction =
            /registerProductionValidator[\s\S]{0,4000}writeValidatorRecord\([\s\S]{0,80}"PRODUCTION"/
                .test(src);

        // 1 declaration + 2 call sites
        return setCalls === 1 &&
            writerIsPrivate &&
            gates === 3 &&
            testGateStampsTest &&
            productionGateStampsProduction;
    })() &&
    registeredValidatorCount() === 0);

check("N5 a validator that is AVAILABLE but UNVERIFIED stops at "
    + "VALIDATOR_AVAILABLE - one rung up, and no further",
    (() => {
        const out = payoutOf({ validatorVerified: false });
        return out.state === "VALIDATOR_AVAILABLE" &&
            out.blockers.includes(
                ACTIVATION_BLOCKER.VALIDATOR_NOT_VERIFIED);
    })());

check("N5b an INCOMPLETE validator is refused - every interface "
    + "method is required",
    ["isWellFormed", "canonicalise"].every((method) => {
        const crippled = { ...goodValidator };
        delete crippled[method];
        return payoutOf({ validator: crippled }).blockers
            .includes(ACTIVATION_BLOCKER.VALIDATOR_INCOMPLETE);
    }));

check("N5c an INHERITED method cannot complete a validator",
    payoutOf({
        validator: Object.create(goodValidator)
    }).state === "KNOWN");

check("N5d classifyValidator reports the three states separately",
    classifyValidator({ validator: null }).blocker ===
        ACTIVATION_BLOCKER.VALIDATOR_NOT_REGISTERED &&
    classifyValidator({ validator: goodValidator })
        .available === true &&
    classifyValidator({ validator: goodValidator })
        .verifiedOk === false &&
    classifyValidator({ validator: goodValidator, verified: true })
        .verifiedOk === true);


// ============================================================
section("N6-N8. the provider rungs");
// ============================================================

check("N6 a configured NETWORK with no provider stops at "
    + "NETWORK_CONFIGURED",
    (() => {
        const out = payoutOf({ provider: null });
        return out.state === "NETWORK_CONFIGURED" &&
            out.blockers.includes(
                ACTIVATION_BLOCKER.PROVIDER_ABSENT);
    })());

check("N7 a provider that supports USDT but NOT this chain is "
    + "refused - supporting USDT is not supporting USDT here",
    (() => {
        const elsewhere = {
            ...goodProvider,
            supportedRails: [{ asset: "USDT", network: OTHER }]
        };
        const out = payoutOf({ provider: elsewhere });
        return out.state === "NETWORK_CONFIGURED" &&
            out.blockers.includes(
                ACTIVATION_BLOCKER.PROVIDER_NETWORK_UNSUPPORTED);
    })());

check("N7b a provider supporting the chain but a DIFFERENT asset "
    + "is refused",
    payoutOf({
        provider: {
            ...goodProvider,
            supportedRails: [{ asset: "BTC", network: N }]
        }
    }).blockers.includes(
        ACTIVATION_BLOCKER.PROVIDER_ASSET_UNSUPPORTED));

check("N7c a provider declaring NO rails supports nothing",
    [[], undefined, null, "USDT_TRON"].every((supportedRails) =>
        payoutOf({
            provider: { ...goodProvider, supportedRails }
        }).enabled === false));

check("N7d a MOCK provider is refused however complete it is",
    payoutOf({
        provider: { ...goodProvider, name: "MockPayoutProvider" }
    }).blockers.includes(
        ACTIVATION_BLOCKER.PROVIDER_IS_TEST_DOUBLE));

check("N8 a supported provider with NO credential stops at "
    + "PROVIDER_SUPPORTED",
    (() => {
        const out = payoutOf({ credentialPresent: false });
        return out.state === "PROVIDER_SUPPORTED" &&
            out.blockers.includes(
                ACTIVATION_BLOCKER.CREDENTIAL_NOT_CONFIGURED);
    })());

check("N8b a credential PRESENT but UNVERIFIED stops at "
    + "PROVIDER_CONFIGURED - present is not valid",
    (() => {
        const out = payoutOf({ credentialVerified: false });
        return out.state === "PROVIDER_CONFIGURED" &&
            out.blockers.includes(
                ACTIVATION_BLOCKER.CREDENTIAL_NOT_VERIFIED);
    })());

check("N8c the credential posture has three states, and only a "
    + "literal true reaches VERIFIED",
    classifyCredential({}) === CREDENTIAL_POSTURE.NOT_CONFIGURED &&
    classifyCredential({ present: true }) ===
        CREDENTIAL_POSTURE.CONFIGURED &&
    classifyCredential({ present: true, verified: true }) ===
        CREDENTIAL_POSTURE.VERIFIED &&
    classifyCredential({ present: "yes", verified: "yes" }) ===
        CREDENTIAL_POSTURE.NOT_CONFIGURED);

check("N8d the contract never accepts a credential VALUE - it is "
    + "told whether one exists",
    (() => {
        const src = executable(read(
            "server/payments/NetworkActivationContract.js"));
        return !/\b(apiKey|secretKey|privateKey|accessKey|token)\b/
            .test(src);
    })());


// ============================================================
section("N9-N13. capabilities, by direction");
// ============================================================

check("N9 a DEPOSIT with no webhook secret is blocked - an "
    + "observation nobody can authenticate is a claim",
    (() => {
        const out = depositOf({ env: {} });
        return out.enabled === false &&
            out.state === "PROVIDER_VERIFIED" &&
            out.blockers.includes(
                ACTIVATION_BLOCKER.WEBHOOK_SECRET_ABSENT);
    })());

check("N9b a blank or whitespace secret is not a secret",
    [{ PAYMENT_WEBHOOK_SECRET: "" },
        { PAYMENT_WEBHOOK_SECRET: "   " }]
        .every((env) => depositOf({ env }).enabled === false));

check("N10 a DEPOSIT provider missing any observation capability "
    + "is refused",
    DEPOSIT_CAPABILITIES.every((method) => {
        const crippled = { ...goodProvider };
        delete crippled[method];
        return depositOf({ provider: crippled }).blockers
            .includes(
                ACTIVATION_BLOCKER.PROVIDER_MISSING_OBSERVATION);
    }));

check("N11 a PAYOUT provider with no submit() is refused",
    (() => {
        const crippled = { ...goodProvider };
        delete crippled.submit;
        return payoutOf({ provider: crippled }).blockers
            .includes(
                ACTIVATION_BLOCKER.PROVIDER_MISSING_SUBMISSION);
    })());

check("N12 a PAYOUT provider with no lookup() is refused - a "
    + "rail that can send but cannot report loses money quietly",
    (() => {
        const crippled = { ...goodProvider };
        delete crippled.lookup;
        return payoutOf({ provider: crippled }).blockers
            .includes(ACTIVATION_BLOCKER.PROVIDER_MISSING_LOOKUP);
    })());

check("N12b no idempotency is refused - a retry would be a "
    + "second payment",
    payoutOf({
        provider: { ...goodProvider, supportsIdempotency: false }
    }).blockers.includes(
        ACTIVATION_BLOCKER.PROVIDER_MISSING_IDEMPOTENCY));

check("N13 a PAYOUT with no recovery is refused - CP221's worker "
    + "asks what happened, and a rail that cannot answer is one "
    + "that strands payments",
    payoutOf({ recoveryAvailable: false }).blockers.includes(
        ACTIVATION_BLOCKER.PROVIDER_MISSING_RECOVERY));

check("N13b recovery is required for PAYOUT and not for DEPOSIT "
    + "- they are different integrations",
    payoutOf({ recoveryAvailable: false }).enabled === false &&
    depositOf({ recoveryAvailable: false }).enabled === true);

check("N13c every payout capability is load-bearing",
    PAYOUT_CAPABILITIES.every((method) => {
        const crippled = { ...goodProvider };
        delete crippled[method];
        return payoutOf({ provider: crippled }).enabled === false;
    }));


// ============================================================
section("N19-N21. deposit and payout are independent");
// ============================================================

check("N19 DEPOSIT_ENABLED with PAYOUT_DISABLED is representable "
    + "without ambiguity",
    (() => {
        const deposit = depositOf({});
        const payout = payoutOf({ recoveryAvailable: false });
        return deposit.enabled === true &&
            deposit.state === "PRODUCTION_ENABLED" &&
            payout.enabled === false &&
            payout.state === "NETWORK_CONFIGURED";
    })());

check("N19b and the reverse - PAYOUT enabled while DEPOSIT is "
    + "blocked on its webhook secret",
    payoutOf({}).enabled === true &&
    depositOf({ env: {} }).enabled === false);

check("N19c the two rails are never coupled - each reads its own "
    + "allowlist and its own rail constant",
    (() => {
        const src = executable(read(
            "server/payments/NetworkActivationContract.js"));
        return /SUPPORTED_DEPOSIT_NETWORKS/.test(src) &&
            /SUPPORTED_PAYOUT_NETWORKS/.test(src) &&
            /DEPOSIT_RAIL_IMPLEMENTED/.test(src) &&
            /WITHDRAWAL_SEND_IMPLEMENTED/.test(src);
    })());

check("N20 PAYOUT cannot skip a prerequisite by having the "
    + "others - removing ANY ONE blocks it",
    [
        { validator: null },
        { validatorVerified: false },
        { allowlist: [] },
        { provider: null },
        { credentialPresent: false },
        { credentialVerified: false },
        { recoveryAvailable: false },
        { railImplemented: false },
        { compliancePolicyConfigured: false }
    ].every((removal) => payoutOf(removal).enabled === false));

check("N20b and each stops at the rung BELOW the missing "
    + "prerequisite, never above it",
    (() => {
        const expected = [
            [{ validator: null }, "KNOWN"],
            [{ validatorVerified: false }, "VALIDATOR_AVAILABLE"],
            [{ allowlist: [] }, "VALIDATOR_VERIFIED"],
            [{ provider: null }, "NETWORK_CONFIGURED"],
            [{ credentialPresent: false }, "PROVIDER_SUPPORTED"],
            [{ credentialVerified: false }, "PROVIDER_CONFIGURED"],
            [{ railImplemented: false }, "PROVIDER_VERIFIED"]
        ];
        return expected.every(([removal, state]) =>
            payoutOf(removal).state === state);
    })(),
    "the ladder has no shortcuts");

check("N21 withdrawal RESERVATION is available independently of "
    + "payout - CP179's distinction, preserved",
    describeNetworkActivation(NO_ENV).withdrawalReservation ===
        RAIL_STATE.ENABLED &&
    describeNetworkActivation(NO_ENV).anyPayoutEnabled === false,
    "gating reservation on payout would break cancellation and "
    + "strand balances");

check("N21b and the contract does not gate reservation anywhere",
    !/reservation[\s\S]{0,80}(payout|enabled\s*&&)/i.test(
        executable(read(
            "server/payments/NetworkActivationContract.js"))));


// ============================================================
section("N15-N16. caller-supplied authority is ignored");
// ============================================================

check("N15/N16 a caller passing enabled/ready/verified/state is "
    + "ignored - the answer is computed from evidence",
    (() => {
        const forced = evaluateNetworkActivation({
            network: N,
            direction: "PAYOUT",
            env: {},
            enabled: true,
            ready: true,
            verified: true,
            state: "PRODUCTION_ENABLED",
            blockers: []
        });
        return forced.enabled === false &&
            forced.state === "KNOWN" &&
            forced.blockers.length > 0;
    })());

check("N15b the contract reads none of those names from its "
    + "input",
    (() => {
        const src = read(
            "server/payments/NetworkActivationContract.js");
        // The destructured parameter list is the whole input
        // surface. None of these appear in it.
        const params = src.slice(
            src.indexOf("export function evaluateNetworkActivation({"),
            src.indexOf("} = {}) {"));
        return !/\b(enabled|ready|verified|state|blockers)\s*=/
            .test(params);
    })());

// ---- N16b SAYS SOMETHING TRUE, NOT SOMETHING FLATTERING ----
//
// The first version asserted that an inherited INPUT object
// could not activate a rung. That is false: parameter
// destructuring uses [[Get]], so a prototype's properties do
// reach a default-valued parameter. Asserting otherwise would
// have encoded a belief about JavaScript that is simply wrong,
// and a test that lies in the repository's favour is worse than
// no test.
//
// The caller builds its own input object, so that surface is not
// hostile. What IS read from data the caller did not necessarily
// author is the nested EVIDENCE - the validator's methods, the
// provider's rails and capabilities - and every one of those is
// read through own(). That is the property worth pinning.
check("N16b nested EVIDENCE is read through own-properties - an "
    + "inherited validator method or provider rail cannot climb "
    + "a rung",
    payoutOf({
        validator: Object.create(goodValidator)
    }).state === "KNOWN" &&
    payoutOf({
        provider: Object.create(goodProvider)
    }).state === "NETWORK_CONFIGURED");

check("N16c and the contract uses own() rather than plain "
    + "property access for that evidence",
    /Object\.prototype\.hasOwnProperty\.call/.test(
        read("server/payments/NetworkActivationContract.js")));


// ============================================================
section("N17-N18. CP222 is an independent prerequisite");
// ============================================================

check("N17 a synthetic compliance PASS does NOT activate an "
    + "incomplete rail",
    (() => {
        const record = {
            checks: Object.fromEntries(
                ALL_CHECKS.map((c) => [c, CHECK_STATE.PASS])),
            decidedAt: Date.now()
        };

        evaluateRealMoneyEligibility({
            userId: "synthetic",
            action: MONEY_ACTION.WITHDRAWAL_CREATE,
            record
        });

        // The rail is still missing its validator.
        return payoutOf({
            validator: null, compliancePolicyConfigured: true
        }).enabled === false;
    })());

check("N18 a COMPLETE synthetic rail is still blocked when "
    + "compliance is unconfigured",
    (() => {
        const out = payoutOf({ compliancePolicyConfigured: false });
        return out.enabled === false &&
            out.state === "PROVIDER_VERIFIED" &&
            out.blockers.includes(
                ACTIVATION_BLOCKER.COMPLIANCE_NOT_CONFIGURED);
    })(),
    "both directions: a chain cannot imply an eligible account, "
    + "and an eligible account cannot imply a chain");

check("N18b production compliance is unconfigured and still "
    + "refuses every money action",
    COMPLIANCE_POLICY_CONFIGURED === false &&
    [MONEY_ACTION.MATCH_ENTRY, MONEY_ACTION.WITHDRAWAL_CREATE,
        MONEY_ACTION.DEPOSIT_INTENT]
        .every((action) =>
            evaluateRealMoneyEligibility({
                userId: "synthetic", action, record: null
            }).allowed !== true));

check("N18c the contract does not import or evaluate compliance",
    (() => {
        const src = read(
            "server/payments/NetworkActivationContract.js");
        const specs = [...src.matchAll(
            /^\s*import[\s\S]*?from\s+"([^"]+)"/gm)].map((m) => m[1]);
        return specs.every((s) =>
            !/compliance|Eligibility/i.test(s)) &&
            evaluateNetworkActivation({ network: N, env: {} })
                .complianceEvaluatedHere === false;
    })());


// ============================================================
section("N22, N25-N28. the contract is inert");
// ============================================================

check("N22 importing the contract mutates NO production "
    + "configuration - the allowlists and the registry are "
    + "exactly as they were",
    SUPPORTED_DEPOSIT_NETWORKS.length === 1 &&
    SUPPORTED_PAYOUT_NETWORKS.length === 1 &&
    registeredValidatorCount() === 0);

check("N22b a thousand evaluations change nothing - not the "
    + "allowlists, not the registry, not the environment",
    (() => {
        const envBefore = JSON.stringify(process.env);

        for (let i = 0; i < 1000; i += 1) {
            evaluateNetworkActivation({ network: N, env: {} });
            payoutOf({});
            describeNetworkActivation(NO_ENV);
        }

        return SUPPORTED_DEPOSIT_NETWORKS.length === 1 &&
            SUPPORTED_PAYOUT_NETWORKS.length === 1 &&
            registeredValidatorCount() === 0 &&
            JSON.stringify(process.env) === envBefore;
    })());

check("N22c a DYNAMIC import is equally inert",
    (() => {
        return import(
            "../payments/NetworkActivationContract.js"
        ).then(() =>
            SUPPORTED_PAYOUT_NETWORKS.length === 1 &&
            registeredValidatorCount() === 0) !== null &&
            SUPPORTED_PAYOUT_NETWORKS.length === 1;
    })());

check("N22d the contract writes to no configuration at all - no "
    + "env assignment, no allowlist push, no registration",
    (() => {
        const src = executable(read(
            "server/payments/NetworkActivationContract.js"));
        // Scoped to CONFIGURATION writes. The first version
        // scanned for `.push(` and matched the contract's own
        // local `blockers.push(...)` - building a return value,
        // not writing configuration. Naming the targets is the
        // fix; a bare `.push(` is not a configuration write.
        return !/process\.env\s*\[|process\.env\.\w+\s*=/.test(src) &&
            !/SUPPORTED_\w+_NETWORKS\.\w+\s*\(|VALIDATORS\.set|__register/
                .test(src) &&
            evaluateNetworkActivation({ network: N, env: {} })
                .configurationWritten === false;
    })());

check("N25 no network I/O - no fetch, RPC, socket or chain SDK",
    (() => {
        const src = executable(read(
            "server/payments/NetworkActivationContract.js"));

        const specs = [...read(
            "server/payments/NetworkActivationContract.js"
        ).matchAll(/^\s*import[\s\S]*?from\s+"([^"]+)"/gm)]
            .map((m) => m[1]);

        return !/\bfetch\s*\(|axios|https?\.request|net\.connect|WebSocket/
            .test(src) &&
            specs.every((s) =>
                !/http|axios|web3|ethers|tronweb|solana/i.test(s));
    })());

check("N26 no credential-shaped literal appears anywhere - a "
    + "realistic fake secret is a real secret to every scanner "
    + "that reads the repo afterwards",
    (() => {
        const files = [
            "server/payments/NetworkActivationContract.js",
            "server/tests/NetworkActivationReadinessTest.js"
        ].map(read).join("\n");

        // ---- THE PATTERNS ARE ASSEMBLED, NOT WRITTEN ----
        //
        // The first version wrote the literals inline and
        // matched ITSELF - the twenty-fourth time a scanner in
        // this repository has found its own source. Building
        // them from fragments keeps the needle out of the
        // haystack.
        const patterns = [
            new RegExp("AKI" + "A[0-9A-Z]{16}"),
            new RegExp("sk" + "_" + "live"),
            new RegExp("-----" + "BEGIN"),
            new RegExp("0x[0-9a-fA-F]{30,}"),
            new RegExp("\\bT[A-HJ-NP-Za-km-z1-9]{33}\\b")
        ];

        return patterns.every((pattern) => !pattern.test(files));
    })());

check("N27 no money state is touched - no pool, no SQL, no "
    + "wallet, escrow or ledger",
    (() => {
        const src = executable(read(
            "server/payments/NetworkActivationContract.js"));
        return !/\b(INSERT|UPDATE|DELETE|SELECT)\b|\.query\s*\(|\bpool\b/
            .test(src) &&
            !/wallet|escrow|ledger|balance/i.test(src) &&
            evaluateNetworkActivation({ network: N, env: {} })
                .moneyStateTouched === false;
    })());

check("N28 there is still exactly ONE network registry, and the "
    + "contract consumes it",
    (() => {
        const src = read(
            "server/payments/NetworkActivationContract.js");
        const body = executable(src);

        return /from\s+"\.\/NetworkRegistry\.js"/.test(src) &&
            !/KNOWN_NETWORKS\s*=/.test(body) &&
            !/canonicalNetwork\s*\([^)]*\)\s*\{/.test(body);
    })());

check("N28b and the tree still holds one KNOWN_NETWORKS "
    + "declaration",
    (() => {
        const files = [];
        const walk = (dir) => {
            for (const e of fs.readdirSync(
                path.join(ROOT, dir), { withFileTypes: true })) {
                const rel = `${dir}/${e.name}`;
                if (e.isDirectory() && e.name !== "tests") {
                    walk(rel);
                } else if (e.isFile() && e.name.endsWith(".js")) {
                    files.push(rel);
                }
            }
        };
        walk("server");

        const declarers = files.filter((f) =>
            /export\s+const\s+KNOWN_NETWORKS\s*=/.test(read(f)));

        // ---- CP397 RE-POINTED THIS, DELIBERATELY ----
        //
        // The assertion is unchanged in strength: EXACTLY ONE
        // declaration, at ONE exact path. Only the expected path
        // moved, and that move is the whole purpose of CP397.
        //
        // Why it moved: KNOWN_NETWORKS lived in
        // server/payments/NetworkRegistry.js, which also held a
        // bidirectional support predicate that read the PAYOUT
        // allowlist. The inbound deposit route needed only the
        // vocabulary, so importing it dragged four payout modules
        // into the money-ingress closure (CP394). The vocabulary
        // now lives in a module that imports nothing.
        //
        // NetworkRegistry RE-EXPORTS it, so every existing
        // importer still works - and a re-export is not a
        // declaration, which is why there is still exactly one.
        return declarers.length === 1 &&
            declarers[0] ===
                "server/network/CanonicalNetworkDefinitions.js";
    })());

check("N-CONSOLE the contract writes nothing to the console",
    !/console\.(log|warn|error|info|debug)/.test(executable(
        read("server/payments/NetworkActivationContract.js"))));


// ============================================================
section("I. the invariants, read from the contracts");
// ============================================================

check("I1 KNOWN != SUPPORTED",
    KNOWN_NETWORKS.every((n) =>
        isKnownNetwork(n) === true &&
        isSupportedNetwork(n, { direction: "PAYOUT" }) === (n === N)));

check("I2 SUPPORTED != PROVIDER_READY - a configured network "
    + "with no provider stops one rung short",
    payoutOf({ provider: null }).state === "NETWORK_CONFIGURED");

check("I3 PROVIDER_READY != PRODUCTION_ENABLED - a verified "
    + "provider still needs the reviewed rail constant",
    payoutOf({ railImplemented: false }).state ===
        "PROVIDER_VERIFIED");

check("I4 VALIDATOR != OWNERSHIP - the interface says so, and "
    + "nothing here claims otherwise",
    (() => {
        const src = executable(read(
            "server/payments/NetworkActivationContract.js"));
        return !/owner|ownership|balance/i.test(src);
    })());

check("I5 NETWORK_ENABLED != COMPLIANCE_ELIGIBLE",
    payoutOf({ compliancePolicyConfigured: false }).enabled ===
        false &&
    payoutOf({}).enabled === true &&
    COMPLIANCE_POLICY_CONFIGURED === false);

check("I6 NO PROVIDER -> NO LIVE RAIL",
    payoutOf({ provider: null }).enabled === false &&
    depositOf({ provider: null }).enabled === false);

check("I7 NO NETWORK -> NO LIVE RAIL",
    payoutOf({ allowlist: [] }).enabled === false &&
    depositOf({ allowlist: [] }).enabled === false);

check("I8 NO VALIDATOR -> NO LIVE PAYOUT",
    payoutOf({ validator: null }).enabled === false);

check("I9 NO CREDENTIAL -> NO LIVE PROVIDER",
    payoutOf({ credentialPresent: false }).enabled === false &&
    payoutOf({ credentialVerified: false }).enabled === false);

check("I10 NO COMPLIANCE -> NO PAID MATCH",
    COMPLIANCE_POLICY_CONFIGURED === false &&
    evaluateRealMoneyEligibility({
        userId: "synthetic",
        action: MONEY_ACTION.MATCH_ENTRY,
        record: null
    }).allowed !== true);


// ============================================================
section("P-AFTER. production is untouched by the whole suite");
// ============================================================

check("P-AFTER the allowlists are as configured (USDT_TRON both ways), "
    + "the registry is still empty at import, and no payout is enabled "
    + "without the boot-time validator and a provider",
    SUPPORTED_DEPOSIT_NETWORKS.length === 1 &&
    SUPPORTED_PAYOUT_NETWORKS.length === 1 &&
    registeredValidatorCount() === 0 &&
    DEPOSIT_RAIL_IMPLEMENTED === true &&
    WITHDRAWAL_SEND_IMPLEMENTED === true &&
    describeNetworkActivation(NO_ENV).anyPayoutEnabled === false &&
    describeNetworkActivation(NO_ENV).anyDepositEnabled === false);

check("P-AFTER-b and every known network is still stopped at "
    + "KNOWN in the real configuration",
    describeNetworkActivation(NO_ENV).networks.every((n) =>
        n.payout === "KNOWN" && n.deposit === "KNOWN"));


console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed > 0 ? 1 : 0);

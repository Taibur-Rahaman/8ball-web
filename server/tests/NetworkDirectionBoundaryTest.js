// ============================================================
// NETWORK DIRECTION BOUNDARY (CP397)
// ============================================================
//
// Four claims:
//
//   1. DIRECTION. A deposit question is answered against the
//      deposit allowlist and a payout question against the payout
//      one. Neither defaults to the other, and an unnamed
//      direction gets no answer at all.
//
//   2. POSTURE. The activation posture reports the two directions
//      SEPARATELY. There is no `supportedNetworks` field any more,
//      because it had no correct value once there were two
//      allowlists.
//
//   3. ONE VOCABULARY. KNOWN_NETWORKS is declared exactly once, in
//      a module that imports nothing.
//
//   4. BOUNDARY. The deposit side cannot reach payout execution
//      and the payout side cannot reach deposit ingress.
//
// ---- WHY THIS SUITE NEEDS NO DATABASE ----
//
// Every claim above is about pure functions, frozen data and the
// import graph. It therefore RUNS, rather than self-skipping,
// which matters: the bug it pins down was invisible precisely
// because both allowlists are empty and nothing observable
// changed.
//
// ---- INJECTED ALLOWLISTS, NEVER MUTATED ONES ----
//
// The production allowlists are Object.freeze([]), so a test that
// needed a supported network could only get one by injection.
// Nothing here writes to a production list - they could not be
// written to - and no network is activated by this file.

import fs from "node:fs";
import path from "node:path";

import {
    ASSET,
    KNOWN_NETWORKS,
    NETWORK_UNRESOLVED,
    canonicalNetwork,
    isKnownNetwork
} from "../network/CanonicalNetworkDefinitions.js";

import {
    DIRECTION as DEPOSIT_DIRECTION,
    SUPPORTED_DEPOSIT_NETWORKS,
    depositSupportedNetworkCount,
    isDepositNetworkSupported
} from "../network/DepositNetworkRegistry.js";

import {
    DIRECTION as PAYOUT_DIRECTION,
    SUPPORTED_PAYOUT_NETWORKS,
    isPayoutNetworkSupported,
    payoutSupportedNetworkCount
} from "../network/PayoutNetworkRegistry.js";

import {
    isSupportedNetwork
} from "../payments/NetworkRegistry.js";

import {
    describeActivationPosture
} from "../payments/ProductionActivationContract.js";
import {
    describeExecutionPosture
} from "../payments/ProductionActivationExecutionContract.js";

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {

    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? `  -> ${detail}` : ""}`);
    }

}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

const REPO_ROOT = process.cwd();

const read = (relative) =>
    fs.readFileSync(path.join(REPO_ROOT, relative), "utf8");

/**
 * Executable source only.
 *
 * `//` LINES FIRST, block comments SECOND - the CP352 ordering.
 * The reverse lets a `//` line containing a block-comment opener
 * swallow the file, which empties a scan instead of failing it
 * (CP351). It matters here because these modules DISCUSS the
 * payout allowlist and the old default at length while importing
 * neither.
 */
const executable = (source) => source
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n")
    .replace(/\/\*[\s\S]*?\*\//g, "");

const CANONICAL = "server/network/CanonicalNetworkDefinitions.js";
const DEPOSIT_REG = "server/network/DepositNetworkRegistry.js";
const PAYOUT_REG = "server/network/PayoutNetworkRegistry.js";

/** A network every table knows, for injection. */
const SAMPLE = "USDT_TRON";
const OTHER = "USDT_ETHEREUM";

console.log("\nNETWORK DIRECTION BOUNDARY\n");

// ============================================================
section("A. one vocabulary, declared once, importing nothing");
// ============================================================

check("A1 KNOWN_NETWORKS is declared EXACTLY ONCE in the whole "
    + "server tree, and it is the canonical module",
    (() => {

        const files = [];

        const walk = (dir) => {
            for (const e of fs.readdirSync(
                path.join(REPO_ROOT, dir), { withFileTypes: true })) {
                const rel = `${dir}/${e.name}`;
                if (e.isDirectory() && e.name !== "tests" &&
                    e.name !== "node_modules") {
                    walk(rel);
                } else if (e.isFile() && e.name.endsWith(".js")) {
                    files.push(rel);
                }
            }
        };

        walk("server");

        const declarers = files.filter((f) =>
            /export\s+const\s+KNOWN_NETWORKS\s*=/.test(read(f)));

        return declarers.length === 1 && declarers[0] === CANONICAL;

    })());

check("A2 the canonical module imports NOTHING - the cheapest "
    + "possible proof that it reaches no registry, no allowlist, "
    + "no provider and no database",
    !/^\s*import\s/m.test(read(CANONICAL)),
    (read(CANONICAL).match(/^\s*import\s.*$/gm) || []).join(" | "));

check("A3 the six known networks are preserved exactly, in order",
    JSON.stringify(KNOWN_NETWORKS) === JSON.stringify([
        "USDT_TRON", "USDT_ETHEREUM", "USDT_BSC",
        "USDT_POLYGON", "USDT_SOLANA", "USDT_ARBITRUM"
    ]) && Object.isFrozen(KNOWN_NETWORKS),
    JSON.stringify(KNOWN_NETWORKS));

check("A4 the asset and the unresolved sentinel came across "
    + "unchanged",
    ASSET === "USDT" && NETWORK_UNRESOLVED === "UNRESOLVED");

check("A5 normalisation behaviour is unchanged - trim, upper, "
    + "known-set, and the sentinel is never a network",
    canonicalNetwork("  usdt_tron ") === "USDT_TRON" &&
    canonicalNetwork("UNRESOLVED") === null &&
    canonicalNetwork("TRC20") === null &&
    canonicalNetwork(null) === null &&
    isKnownNetwork("usdt_bsc") === true);

check("A6 NetworkRegistry RE-EXPORTS rather than re-declaring - "
    + "every existing importer still works and there is still "
    + "exactly one declaration",
    (() => {
        const src = read("server/payments/NetworkRegistry.js");
        return !/export\s+const\s+KNOWN_NETWORKS\s*=/.test(src) &&
            /export\s*\{[\s\S]*?KNOWN_NETWORKS[\s\S]*?\}/.test(src);
    })());

// ============================================================
section("B. KNOWN is not SUPPORTED, in either direction");
// ============================================================

check("B1 all six networks are KNOWN",
    KNOWN_NETWORKS.every((n) => isKnownNetwork(n)));

check("B2 and NO network is supported for deposit (allowlist empty, 13 Dec 2026)",
    KNOWN_NETWORKS.every((n) =>
        isDepositNetworkSupported(n) === false));

check("B3 and exactly one (USDT_TRON) is supported for payout",
    KNOWN_NETWORKS.every((n) =>
        isPayoutNetworkSupported(n) === (n === "USDT_TRON")));

check("B4 deposit allowlist is EMPTY and payout allowlist is USDT_TRON only, both frozen",
    SUPPORTED_DEPOSIT_NETWORKS.length === 0 &&
    SUPPORTED_PAYOUT_NETWORKS.length === 1 &&
    SUPPORTED_PAYOUT_NETWORKS[0] === "USDT_TRON" &&
    Object.isFrozen(SUPPORTED_DEPOSIT_NETWORKS) &&
    Object.isFrozen(SUPPORTED_PAYOUT_NETWORKS));

check("B5 each registry states its own direction, so a reader "
    + "never has to infer which question it answers",
    DEPOSIT_DIRECTION === "DEPOSIT" && PAYOUT_DIRECTION === "PAYOUT");

// ============================================================
section("C. the directions are INDEPENDENT (Phase 10 J and K)");
// ============================================================
//
// Injected allowlists. The production ones are frozen empty
// arrays and are never written to.

check("C1 a DEPOSIT-activated network is NOT payout-activated - "
    + "activating one direction cannot activate the other",
    isDepositNetworkSupported(SAMPLE, [SAMPLE]) === true &&
    isPayoutNetworkSupported(SAMPLE, []) === false);

check("C2 and a PAYOUT-activated network is NOT deposit-activated",
    isPayoutNetworkSupported(SAMPLE, [SAMPLE]) === true &&
    isDepositNetworkSupported(SAMPLE, []) === false);

check("C3 the two counts move independently - a deposit list of "
    + "two leaves the payout count at zero",
    depositSupportedNetworkCount([SAMPLE, OTHER]) === 2 &&
    payoutSupportedNetworkCount([]) === 0);

check("C4 and the reverse",
    payoutSupportedNetworkCount([SAMPLE]) === 1 &&
    depositSupportedNetworkCount([]) === 0);

check("C5 an injected list still cannot smuggle in an UNKNOWN "
    + "network - the KNOWN gate is ahead of the allowlist and no "
    + "injection reaches it",
    isDepositNetworkSupported("USDT_MYSTERY",
        ["USDT_MYSTERY"]) === false &&
    isPayoutNetworkSupported("TRC20", ["TRC20"]) === false);

check("C6 and the counts only ever count KNOWN networks",
    depositSupportedNetworkCount(["USDT_MYSTERY", SAMPLE]) === 1);

// ============================================================
section("D. no generic default-to-PAYOUT remains (Phase 5)");
// ============================================================

const REGISTRY_SRC = read("server/payments/NetworkRegistry.js");

check("D1 THE DEFAULT IS GONE from the source - there is no "
    + "`direction = \"PAYOUT\"`",
    !/direction\s*=\s*["']PAYOUT["']/.test(executable(REGISTRY_SRC)));

check("D2 an UNNAMED direction answers false, not payout - "
    + "measured, not read",
    isSupportedNetwork(SAMPLE) === false &&
    isSupportedNetwork(SAMPLE, {}) === false &&
    isSupportedNetwork(SAMPLE, { direction: "SIDEWAYS" }) === false);

check("D3 a NAMED direction still routes to its own registry",
    isSupportedNetwork(SAMPLE,
        { direction: "DEPOSIT", allowlist: [SAMPLE] }) === true &&
    isSupportedNetwork(SAMPLE,
        { direction: "PAYOUT", allowlist: [SAMPLE] }) === true &&
    // 13 Dec 2026 (DP2d decision): the production DEPOSIT
    // allowlist is empty, so a bare DEPOSIT call now answers
    // false; the PAYOUT leg still answers true from its own
    // (USDT_TRON) allowlist. The injected legs above still
    // prove each direction routes to its own registry.
    isSupportedNetwork(SAMPLE, { direction: "DEPOSIT" }) === false &&
    isSupportedNetwork(SAMPLE, { direction: "PAYOUT" }) === true &&
    isSupportedNetwork(SAMPLE, { direction: "PAYOUT", allowlist: [] }) === false);

check("D4 NO production call site omits the direction - every "
    + "remaining bare call is an INJECTED contract, which CP394 "
    + "established receives its direction positionally",
    (() => {

        const INJECTED_CONTRACT_SITES = [
            "server/audit/ApprovalVerificationContract.js",
            "server/payments/ProductionApprovalContract.js"
        ];

        const files = [];

        const walk = (dir) => {
            for (const e of fs.readdirSync(
                path.join(REPO_ROOT, dir), { withFileTypes: true })) {
                const rel = `${dir}/${e.name}`;
                if (e.isDirectory() && e.name !== "tests" &&
                    e.name !== "node_modules") {
                    walk(rel);
                } else if (e.isFile() && e.name.endsWith(".js")) {
                    files.push(rel);
                }
            }
        };

        walk("server");

        const offenders = files.filter((f) => {

            if (INJECTED_CONTRACT_SITES.includes(f)) {
                return false;
            }

            // The registry's own internal passthrough in
            // checkNetwork forwards whatever options it was given.
            if (f === "server/payments/NetworkRegistry.js") {
                return false;
            }

            // config/deposits.js and the NOWPayments client use a
            // DIFFERENT, deposit-only function of the same name
            // whose second parameter IS the allowlist.
            if (f === "server/config/deposits.js" ||
                f === "server/providers/nowpayments/client.js" ||
                f === "server/payments/DepositProviderContract.js") {
                return false;
            }

            return /isSupportedNetwork\(\s*[A-Za-z_$][\w$]*\s*\)/
                .test(executable(read(f)));

        });

        return offenders.length === 0;

    })(),
    "a bare single-argument call would default to nothing and "
    + "silently report unsupported");

check("D5 THE READWORLD FIX: the activation service passes the "
    + "direction it already had",
    /isSupportedNetwork\(network,\s*\{\s*direction\s*\}\)/
        .test(executable(
            read("server/payments/ProductionActivationService.js"))));

check("D6 THE INJECTED-CONTRACT FIX: the approval decision "
    + "service wraps the registry function, so a positional "
    + "direction string is no longer destructured as options",
    /isSupportedNetwork:\s*\(network,\s*networkDirection\)\s*=>/
        .test(executable(read(
            "server/payments/ProductionApprovalDecisionService.js"))));

check("D7 NON-VACUITY: the bare-call detector bites on a planted "
    + "bare call",
    /isSupportedNetwork\(\s*[A-Za-z_$][\w$]*\s*\)/
        .test("const ok = isSupportedNetwork(network);"));

// ============================================================
section("E. the posture reports both directions (Phase 4)");
// ============================================================

check("E1 describeActivationPosture has NO generic "
    + "supportedNetworks field, and reports both directions",
    (() => {

        const p = describeActivationPosture({
            depositSupportedNetworks: 0,
            payoutSupportedNetworks: 0
        });

        return !Object.prototype.hasOwnProperty.call(
            p, "supportedNetworks") &&
            p.depositSupportedNetworks === 0 &&
            p.payoutSupportedNetworks === 0;

    })(),
    JSON.stringify(Object.keys(describeActivationPosture({}))));

check("E2 describeExecutionPosture likewise",
    (() => {

        const p = describeExecutionPosture({
            depositSupportedNetworks: 0,
            payoutSupportedNetworks: 0
        });

        return !Object.prototype.hasOwnProperty.call(
            p, "supportedNetworks") &&
            p.depositSupportedNetworks === 0 &&
            p.payoutSupportedNetworks === 0;

    })());

check("E3 the two fields are INDEPENDENT in the posture - a "
    + "deposit count does not leak into the payout one",
    (() => {

        const p = describeActivationPosture({
            depositSupportedNetworks: 3,
            payoutSupportedNetworks: 0
        });

        return p.depositSupportedNetworks === 3 &&
            p.payoutSupportedNetworks === 0;

    })());

check("E4 and both still report alongside the SEPARATE rail "
    + "flags they always had",
    (() => {

        const p = describeActivationPosture({
            depositRail: false, payoutRail: false,
            depositSupportedNetworks: 0, payoutSupportedNetworks: 0
        });

        return p.depositRail === false && p.payoutRail === false &&
            p.canActivate === false;

    })());

check("E5 NO misleading alias was kept - `supportedNetworks` is "
    + "absent from both posture contracts' executable source",
    [read("server/payments/ProductionActivationContract.js"),
        read("server/payments/ProductionActivationExecutionContract.js")]
        .every((src) =>
            !/\bsupportedNetworks\b/.test(executable(src))));

// ============================================================
section("F. the dependency boundary (Phase 10 A-F)");
// ============================================================

const importsOf = (rel) =>
    [...read(rel).matchAll(/from\s+["'](\.[^"']+)["']/g)]
        .map((m) => path.normalize(path.join(
            path.dirname(rel), m[1])).replace(/\\/g, "/"));

const closureFrom = (entry) => {

    const seen = new Set();
    const queue = [entry];

    while (queue.length) {
        const rel = queue.shift();
        if (seen.has(rel)) continue;
        seen.add(rel);
        if (!fs.existsSync(path.join(REPO_ROOT, rel))) continue;
        for (const next of importsOf(rel)) queue.push(next);
    }

    return [...seen].sort();

};

const PAYOUT_MODULES = /Payout|Withdrawal|payoutProvider/;

check("F1 (A) the DEPOSIT registry does not import the payout "
    + "registry, the payout contract, the provider or the "
    + "withdrawal state machine",
    closureFrom(DEPOSIT_REG)
        .every((f) => !PAYOUT_MODULES.test(f)),
    JSON.stringify(closureFrom(DEPOSIT_REG)
        .filter((f) => PAYOUT_MODULES.test(f))));

check("F2 (B) the PAYOUT registry does not import deposit "
    + "ingress - no adapter, no webhook route, no ingestion, no "
    + "credit processor",
    closureFrom(PAYOUT_REG).every((f) =>
        !/nowpayments|payments\.routes|PaymentEventIngestion|PaymentCreditProcessor/
            .test(f)),
    JSON.stringify(closureFrom(PAYOUT_REG)));

check("F3 (C) the canonical module imports NEITHER registry - "
    + "its closure is itself alone",
    closureFrom(CANONICAL).length === 1 &&
    closureFrom(CANONICAL)[0] === CANONICAL);

check("F4 (D) the NOWPayments adapter closure reaches NO payout "
    + "module at all",
    closureFrom("server/providers/nowpayments/adapter.js")
        .every((f) => !PAYOUT_MODULES.test(f)),
    JSON.stringify(closureFrom(
        "server/providers/nowpayments/adapter.js")));

check("F5 (E) the inbound money-ingress closure no longer "
    + "requires payout-only files",
    closureFrom("server/routes/payments.routes.js")
        .every((f) => !PAYOUT_MODULES.test(f)),
    JSON.stringify(closureFrom("server/routes/payments.routes.js")
        .filter((f) => PAYOUT_MODULES.test(f))));

check("F6 and NetworkRegistry itself is no longer in the inbound "
    + "closure - the deposit path takes its vocabulary from the "
    + "canonical module",
    !closureFrom("server/routes/payments.routes.js")
        .includes("server/payments/NetworkRegistry.js"));

check("F7 NON-VACUITY: the payout detector bites - "
    + "NetworkRegistry's own closure DOES reach the payout "
    + "subtree, which is where the coupling went",
    closureFrom("server/payments/NetworkRegistry.js")
        .some((f) => PAYOUT_MODULES.test(f)),
    "if this passes trivially the F-series proves nothing");

// F8 pins the exact inbound closure, not just its size, so a new
// edge fails here even when the count happens to stay the same.
// CP534L grew it from sixteen to EIGHTEEN: config/payments.js and
// config/database.js now load .env through config/loadEnvFile.js,
// which reads its ignored keys from config/environment.js. Both are
// security configuration, and F8b keeps them leaves so they cannot
// become a bridge into the payout side.
const INBOUND_CLOSURE = [
    "server/config/database.js",
    "server/config/deployment.js",
    "server/config/deposits.js",
    "server/config/environment.js",
    "server/config/loadEnvFile.js",
    "server/config/payments.js",
    "server/config/stakes.js",
    "server/middleware/rawBody.js",
    "server/network/CanonicalNetworkDefinitions.js",
    "server/payments/PaymentEventIngestion.js",
    "server/payments/signature.js",
    "server/providers/nowpayments/adapter.js",
    "server/providers/nowpayments/amount.js",
    "server/providers/nowpayments/config.js",
    "server/providers/nowpayments/networks.js",
    "server/providers/nowpayments/signature.js",
    "server/providers/nowpayments/status.js",
    "server/routes/payments.routes.js"
];

check("F8 the inbound closure is exactly these EIGHTEEN files",
    JSON.stringify(closureFrom("server/routes/payments.routes.js")) ===
        JSON.stringify(INBOUND_CLOSURE),
    JSON.stringify(closureFrom("server/routes/payments.routes.js")));

check("F8b the CP534L .env loader reaches only environment.js, "
    + "which imports nothing of ours",
    JSON.stringify(closureFrom("server/config/loadEnvFile.js")) ===
        JSON.stringify(["server/config/environment.js",
            "server/config/loadEnvFile.js"]),
    JSON.stringify(closureFrom("server/config/loadEnvFile.js")));

// ============================================================

console.log(
    `\n  ${passed} passed, ${failed} failed\n`
);

process.exitCode = failed === 0 ? 0 : 1;

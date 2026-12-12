import "dotenv/config";

import {
    parseAllowedOrigins,
    resolveTrustProxy,
    isTrustProxyConfigured,
    isMisconfiguredForProduction,
    resolveDatabaseSsl,
    resolvePort,
    resolveShutdownDrainMs
} from "../server/config/deployment.js";

import { TEST_ONLY_TIMING_OVERRIDES } from "../server/config/environment.js";

// ============================================================
// PRODUCTION PREFLIGHT - RUN BEFORE YOU DEPLOY, NOT AT BOOT
// ============================================================
//
// CP200. start-production.js arms NODE_ENV and imports the server.
// It validates one thing - that arming worked - and nothing else.
// A deployment missing JWT_SECRET, or with an empty
// ALLOWED_ORIGINS, or with TRUST_PROXY enabled behind no proxy,
// starts anyway and fails later in a way that looks like a bug in
// something else.
//
// This is the check that fails first instead, with a name.
//
// ---- IT IS NOT WIRED INTO STARTUP, DELIBERATELY ----
//
// Nothing imports it. server.js does not reference it. Adding a
// hard config gate to the boot path is a real behaviour change -
// a deployment that previously started degraded would suddenly
// refuse to start at all, during an incident, which is exactly
// when you least want new failure modes. So this is a separate
// command an operator runs, and its exit code is the gate.
//
//     node scripts/preflight-production.mjs
//     node scripts/preflight-production.mjs --production
//
// ---- IT PRINTS NAMES AND STATUSES, NEVER VALUES ----
//
// SET / UNSET / INVALID and nothing else. Not a prefix, not a
// length, not a first character. A preflight that printed "your
// JWT secret starts with abc" would be a preflight that leaks a
// JWT secret into a deployment log.

/** How a single variable came out. Values never appear. */
export const STATUS = Object.freeze({
    SET: "SET",
    UNSET: "UNSET",
    INVALID: "INVALID",
    DEFAULTED: "DEFAULTED"
});

/** What a failure costs. */
export const CLASS = Object.freeze({
    REQUIRED: "REQUIRED",
    OPTIONAL: "OPTIONAL",
    DEVELOPMENT_ONLY: "DEVELOPMENT-ONLY",
    SAFETY_CRITICAL: "PRODUCTION-SAFETY-CRITICAL"
});

const present = (v) => typeof v === "string" && v.trim() !== "";

/**
 * Evaluates configuration. PURE - no I/O, no network, no database.
 *
 * Returns findings rather than printing them, so the same logic is
 * testable without capturing stdout.
 *
 * @param {object} env
 * @param {boolean} production treat this as a production target
 * @returns {{ok: boolean, findings: Array, failures: number}}
 */
export function evaluateConfiguration(env = process.env, production = false) {

    const findings = [];

    const add = (name, classification, status, note = "") =>
        findings.push({ name, classification, status, note });

    // ---- DATABASE ----
    add("DB_HOST", CLASS.REQUIRED,
        present(env.DB_HOST) ? STATUS.SET : STATUS.DEFAULTED,
        present(env.DB_HOST) ? "" : "defaults to localhost");

    const port = Number(env.DB_PORT);
    add("DB_PORT", CLASS.REQUIRED,
        !present(env.DB_PORT) ? STATUS.DEFAULTED
            : Number.isInteger(port) && port > 0 && port < 65536
                ? STATUS.SET : STATUS.INVALID,
        present(env.DB_PORT) ? "" : "defaults to 5432");

    add("DB_NAME", CLASS.SAFETY_CRITICAL,
        present(env.DB_NAME) ? STATUS.SET : STATUS.UNSET,
        "also the restore guard target");

    add("DB_USER", CLASS.REQUIRED,
        present(env.DB_USER) ? STATUS.SET : STATUS.UNSET);

    add("DB_PASSWORD", CLASS.REQUIRED,
        present(env.DB_PASSWORD) ? STATUS.SET : STATUS.UNSET);

    add("DB_SSL", CLASS.OPTIONAL,
        present(env.DB_SSL) ? STATUS.SET : STATUS.UNSET,
        resolveDatabaseSsl(env) ? "TLS enabled" : "no TLS");

    // ---- AUTHENTICATION SECRETS ----
    //
    // Presence only. Length and content are never inspected and
    // never reported: a "your secret is 12 characters" line is a
    // fact an attacker reading a deploy log would rather have.
    for (const name of ["JWT_SECRET", "ACCESS_TOKEN_SECRET",
        "REFRESH_TOKEN_SECRET"]) {
        if (present(env[name])) {
            add(name, CLASS.REQUIRED, STATUS.SET);
        }
    }

    const anyTokenSecret = ["JWT_SECRET", "ACCESS_TOKEN_SECRET",
        "REFRESH_TOKEN_SECRET"].some((n) => present(env[n]));

    if (!anyTokenSecret) {
        add("JWT_SECRET", CLASS.REQUIRED, STATUS.UNSET,
            "no token signing secret is configured");
    }

    add("PAYMENT_WEBHOOK_SECRET", CLASS.REQUIRED,
        present(env.PAYMENT_WEBHOOK_SECRET)
            ? STATUS.SET : STATUS.UNSET,
        "inbound deposit signature verification");

    // ---- ORIGIN POLICY ----
    //
    // The single most likely production misconfiguration: an empty
    // allowlist means the deployed frontend cannot call its own
    // API, and it surfaces as an opaque CORS error.
    const origins = parseAllowedOrigins(env);

    add("ALLOWED_ORIGINS",
        production ? CLASS.SAFETY_CRITICAL : CLASS.DEVELOPMENT_ONLY,
        origins.length > 0 ? STATUS.SET : STATUS.UNSET,
        origins.length > 0
            ? `${origins.length} origin(s)`
            : production
                ? "production allows NO browser origin"
                : "development loopback + LAN still apply");

    // A wildcard is discarded rather than honoured. Worth saying
    // out loud, because somebody who set it believes it worked.
    if (present(env.ALLOWED_ORIGINS) &&
        env.ALLOWED_ORIGINS.split(",").some((o) => o.trim() === "*")) {
        add("ALLOWED_ORIGINS", CLASS.SAFETY_CRITICAL, STATUS.INVALID,
            "\"*\" is discarded - it is unsafe with credentials");
    }

    // ---- PROXY ----
    //
    // OPTIONAL, not safety-critical-required. Unset is a VALID
    // and safe configuration: it means no reverse proxy, so
    // X-Forwarded-For is not trusted. The dangerous state is
    // setting it when there is no proxy - which lets a client
    // spoof its IP and defeat per-IP rate limiting - and that is
    // not something this script can detect from the environment.
    //
    // The first draft classified UNSET as a failure, so every
    // deployment without a proxy failed preflight. A check that
    // cries wolf is a check operators learn to skip.
    add("TRUST_PROXY", CLASS.OPTIONAL,
        isTrustProxyConfigured(env) ? STATUS.SET : STATUS.UNSET,
        isTrustProxyConfigured(env)
            ? `resolves to ${JSON.stringify(resolveTrustProxy(env))} - ` +
              "ONLY correct behind a real proxy; verify one exists"
            : "X-Forwarded-For is NOT trusted (correct with no proxy)");

    // ---- RUNTIME ----
    //
    // Informational when absent: the preflight is meant to run
    // BEFORE deploying, and `npm start` is what arms production.
    // Requiring it to be armed already would make every honest
    // pre-deploy run fail.
    //
    // A value that is set to something OTHER than production
    // while a production deploy is intended is a real conflict,
    // and only that is flagged.
    const envName = env.NODE_ENV;

    add("NODE_ENV",
        production && present(envName) && envName !== "production"
            ? CLASS.SAFETY_CRITICAL
            : CLASS.OPTIONAL,
        envName === "production" ? STATUS.SET
            : present(envName) && production ? STATUS.INVALID
                : STATUS.UNSET,
        envName === "production"
            ? "production armed"
            : present(envName)
                ? `set to ${JSON.stringify(envName)}` +
                  (production ? " but a production deploy is intended"
                      : "")
                : "npm start arms production at boot");

    add("PORT", CLASS.OPTIONAL,
        present(env.PORT) ? STATUS.SET : STATUS.DEFAULTED,
        `resolves to ${resolvePort(env)}`);

    add("SHUTDOWN_DRAIN_MS", CLASS.OPTIONAL,
        present(env.SHUTDOWN_DRAIN_MS) ? STATUS.SET : STATUS.DEFAULTED,
        `resolves to ${resolveShutdownDrainMs(env)}ms`);

    // ---- THINGS THAT MUST NOT BE SET ----
    //
    // The money gate is closed and no provider is selected. A
    // payout credential appearing in the environment means
    // somebody is part-way through enabling withdrawals outside a
    // reviewed checkpoint, and the preflight should say so.
    for (const name of ["PAYOUT_API_KEY", "PAYOUT_SECRET",
        "PROVIDER_KEY", "WALLET_PRIVATE_KEY", "CUSTODY_KEY",
        "USDT_NETWORK", "PAYOUT_PROVIDER"]) {
        if (present(env[name])) {
            add(name, CLASS.SAFETY_CRITICAL, STATUS.INVALID,
                "payouts are not implemented - this must not be set");
        }
    }

    // ---- TEST-ONLY TIMING SEAMS (CP532) ----
    //
    // The same list server.js refuses at boot when armed, so the
    // preflight and the boot path cannot disagree. Off a
    // production target they are legitimate QA seams and are
    // reported, not failed.
    for (const name of TEST_ONLY_TIMING_OVERRIDES) {
        const raw = env[name];
        if (raw !== undefined && raw !== null && raw !== "") {
            add(name,
                production ? CLASS.SAFETY_CRITICAL
                    : CLASS.DEVELOPMENT_ONLY,
                production ? STATUS.INVALID : STATUS.SET,
                production
                    ? "test-only seam - an armed server refuses to start"
                    : "test-only seam - shortens forfeit timing");
        }
    }

    // ---- WHAT COUNTS AS A FAILURE ----
    //
    // Anything INVALID, plus anything REQUIRED or
    // SAFETY-CRITICAL that is UNSET. DEFAULTED is fine: the code
    // has a documented default. DEVELOPMENT-ONLY is fine when the
    // target is not production.
    const failures = findings.filter((f) =>
        f.status === STATUS.INVALID ||
        (f.status === STATUS.UNSET &&
            (f.classification === CLASS.REQUIRED ||
             f.classification === CLASS.SAFETY_CRITICAL)));

    return {
        ok: failures.length === 0,
        findings,
        failures: failures.length
    };

}

const invokedDirectly =
    process.argv[1] &&
    process.argv[1].endsWith("preflight-production.mjs");

if (invokedDirectly) {

    const forced = process.argv.includes("--production");
    const production = forced || process.env.NODE_ENV === "production";

    const result = evaluateConfiguration(process.env, production);

    console.log(
        `\n  PRODUCTION PREFLIGHT  (target: ` +
        `${production ? "production" : "non-production"})\n`);

    console.log(
        "  STATUS      CLASS                        VARIABLE");

    for (const f of result.findings) {

        const flagged = f.status === STATUS.INVALID ||
            (f.status === STATUS.UNSET &&
                (f.classification === CLASS.REQUIRED ||
                 f.classification === CLASS.SAFETY_CRITICAL));

        console.log(
            `  ${flagged ? "!" : " "} ${f.status.padEnd(10)}` +
            `${f.classification.padEnd(29)}${f.name}` +
            (f.note ? `\n      ${f.note}` : ""));

    }

    // The money gate, restated here because a deployment
    // checklist is exactly where somebody would notice it moved.
    const { WITHDRAWAL_SEND_IMPLEMENTED } =
        await import("../server/config/payments.js");

    const { resolveProvider, NullPayoutProvider } =
        await import("../server/payments/payoutProvider.js");

    const gateClosed = WITHDRAWAL_SEND_IMPLEMENTED === false &&
        resolveProvider() === NullPayoutProvider;

    console.log(
        `\n  money gate  : ${gateClosed
            ? "CLOSED (WITHDRAWAL_SEND_IMPLEMENTED=false, " +
              "NullPayoutProvider)"
            : "*** OPEN - INVESTIGATE BEFORE DEPLOYING ***"}`);

    if (production && isMisconfiguredForProduction(process.env)) {
        console.log(
            "  origins     : production has an EMPTY allowlist - " +
            "no browser can call this API");
    }

    console.log(result.ok && gateClosed
        ? "\n  RESULT: preflight passed\n"
        : `\n  RESULT: PREFLIGHT FAILED (${result.failures} ` +
          "configuration finding(s))\n");

    process.exit(result.ok && gateClosed ? 0 : 1);

}

export default evaluateConfiguration;

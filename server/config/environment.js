// ============================================================
// ENVIRONMENT POSTURE
// ============================================================
//
// Phase 17.9 found that NODE_ENV was set nowhere in this project:
// not in package.json, not in .env, not in any process-manager or
// container config (there are none). Every `devOnly` gate in
// wallet.routes.js and match.routes.js evaluates
//
//     process.env.NODE_ENV === "production"
//
// at MODULE LOAD, so all of them were open on any machine that
// started the server the documented way. The security tests that
// cover those gates pass only because they set NODE_ENV
// themselves before importing the router - they prove the gate
// WORKS, not that it is ARMED.
//
// This module is the fix, split deliberately into two halves:
//
//   armProduction()  - a SIDE EFFECT, called by exactly one file
//                      (server/start-production.js). Never called
//                      on import.
//
//   describeEnvironmentPosture() - PURE. Safe for server.js and
//                      tests to import without arming anything.
//
// The split matters. If arming were a module side effect, then
// `import "./config/environment.js"` anywhere in the tree - a
// test, a script, a stray editor auto-import - would silently
// switch a development machine into production mode and 404 the
// dev endpoints the developer was using. Arming has to be a
// deliberate act by the start script and nothing else.

import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import dotenv from "dotenv";

/**
 * Values that mean "this is a real deployment".
 *
 * Exactly one, deliberately. Node ecosystem convention is that
 * NODE_ENV is production or it is not, and a fuzzy list ("prod",
 * "live", "PRODUCTION") is how a gate ends up open because
 * someone typed the wrong synonym.
 */
export const PRODUCTION = "production";

// ============================================================
// CP532A - DEVELOPMENT FACILITIES ARE OPT-IN, NOT DEFAULT
// ============================================================
//
// Before CP532A every development facility was gated on
//
//     NODE_ENV !== "production"
//
// which FAILS OPEN: unset, a typo ("prod", "Production") or an
// unexpected value ("staging") all left /test-credit live. The
// only backstop was a database-name check (pool_platform).
//
// Now each facility names the environments it is FOR, and any
// other value - unset included - leaves it unavailable:
//
//   dev money endpoints   development, test   (dev tooling, tests)
//   test rack hook        test               (cp3134 e2e only)
//   __testInternals       test               (Node suites only)
//
// Same single-value discipline as PRODUCTION above: exact
// strings, no synonyms, no case folding.

export const DEVELOPMENT = "development";
export const TEST = "test";

/**
 * Whether the development money endpoints (/api/wallet/.../test-*,
 * /api/match/test-*) may respond. Exactly development or test.
 *
 * @param {string|undefined} [value] - NODE_ENV to classify
 * @returns {boolean}
 */
export function devMoneyEndpointsEnabled(value = process.env.NODE_ENV) {
    return value === DEVELOPMENT || value === TEST;
}

/**
 * Whether in-process TEST hooks (the pool:testStageRack socket
 * hook, __testInternals) are available. Exactly test - a
 * development server a human is clicking around in has no use
 * for them.
 *
 * @param {string|undefined} [value] - NODE_ENV to classify
 * @returns {boolean}
 */
export function testHooksEnabled(value = process.env.NODE_ENV) {
    return value === TEST;
}

/**
 * Arms a NON-production environment explicitly.
 *
 * The counterpart of armProduction(), for the entry points that
 * genuinely need development or test facilities:
 *
 *   server/start-development.js   -> development (npm run server)
 *   scripts/browser-gameplay-qa.mjs -> test      (e2e harness)
 *
 * Unlike armProduction() it is NOT unconditional, because the
 * failure it must never produce is the opposite one: an inherited
 * NODE_ENV=production being downgraded so that a production host
 * opens its mint endpoints. So:
 *
 *   unset                  -> set to target
 *   development or test    -> set to target (logged as override)
 *   production             -> REFUSED
 *   anything else          -> REFUSED (unexpected = fail closed)
 *
 * There is no flag that changes any of this.
 *
 * @param {"development"|"test"} target
 * @param {object} [env] - injectable for tests
 * @returns {{ok: boolean, previous: string|null,
 *            current: string|null, overridden: boolean,
 *            reason: string|null}}
 */
export function armNonProduction(target, env = process.env) {

    if (target !== DEVELOPMENT && target !== TEST) {
        throw new Error(
            "armNonProduction target must be \"development\" or " +
            `"test", got ${JSON.stringify(target)}`);
    }

    const previous =
        typeof env.NODE_ENV === "string" && env.NODE_ENV !== ""
            ? env.NODE_ENV
            : null;

    if (previous === PRODUCTION) {
        return {
            ok: false, previous, current: previous, overridden: false,
            reason:
                "NODE_ENV is \"production\" - refusing to arm " +
                `"${target}" over it`
        };
    }

    if (previous !== null &&
        previous !== DEVELOPMENT && previous !== TEST) {
        return {
            ok: false, previous, current: previous, overridden: false,
            reason:
                `NODE_ENV is ${JSON.stringify(previous)}, which is ` +
                "not a recognised environment (expected unset, " +
                "\"development\" or \"test\")"
        };
    }

    env.NODE_ENV = target;

    return {
        ok: true,
        previous,
        current: env.NODE_ENV,
        overridden: previous !== null && previous !== target,
        reason: null
    };

}

// ============================================================
// CP534L - WHERE NODE_ENV MAY COME FROM
// ============================================================
//
// NODE_ENV is decided by the SHELL or by an ENTRY POINT, never by
// .env:
//
//   npm start        start-production.js arms "production"
//   npm run server   start-development.js arms "development"
//   npm test         run-tests.mjs gives every suite "test"
//
// Before CP534L .env could set it after all. config/database.js
// calls dotenv while server.js is still importing, BEFORE the
// routers snapshot NODE_ENV, so a stray NODE_ENV=development in a
// production host's .env opened /test-credit on any process
// started as `node server/server.js`. The comments that said
// otherwise were wrong.
//
// Now:
//   - loadEnvFile() (config/loadEnvFile.js) applies every .env key
//     EXCEPT NODE_ENV, and says so out loud when it skips one.
//   - Both entry points read the .env declaration themselves and
//     REFUSE to start if it disagrees with what they arm, rather
//     than silently winning.
//   - An empty value counts as "not declared", in .env and in the
//     shell alike: NODE_ENV= is unset, never a fourth environment.

/** Keys loadEnvFile() never applies from .env. */
export const DOTENV_IGNORED_KEYS = Object.freeze(["NODE_ENV"]);

/**
 * The NODE_ENV a .env file declares, WITHOUT applying anything.
 *
 * @param {string} [file] - defaults to .env in the working
 *     directory, the same file dotenv itself would read
 * @returns {string|null} the declared value, or null when the
 *     file is missing, unreadable, silent, or declares it empty
 */
export function readDeclaredNodeEnv(
    file = path.resolve(process.cwd(), ".env")) {

    let content;

    try {
        content = fs.readFileSync(file, "utf8");
    } catch {
        return null;
    }

    const declared = dotenv.parse(content).NODE_ENV;

    return typeof declared === "string" && declared !== ""
        ? declared
        : null;

}

/**
 * Whether a .env NODE_ENV declaration is compatible with the
 * environment an entry point is about to arm.
 *
 * Only silence or the SAME value is compatible. Anything else is
 * a contradiction between two pieces of configuration, and the
 * entry point refuses rather than picking a winner - in either
 * direction:
 *
 *   npm start      + .env development  -> refused
 *   npm run server + .env production   -> refused
 *
 * @param {"production"|"development"} target
 * @param {string|null} declared - from readDeclaredNodeEnv()
 * @returns {{ok: boolean, reason: string|null}}
 */
export function checkDeclaredNodeEnv(target, declared) {

    if (declared === null || declared === target) {
        return { ok: true, reason: null };
    }

    return {
        ok: false,
        reason:
            `.env declares NODE_ENV=${JSON.stringify(declared)}, ` +
            `which contradicts the "${target}" this entry point ` +
            "arms. Remove NODE_ENV from .env - it is decided by the " +
            "shell or the entry point, never by .env"
    };

}

// ============================================================
// CP534L - WHICH INTERFACE A NON-PRODUCTION SERVER LISTENS ON
// ============================================================
//
// server.listen(port) with no host binds EVERY interface. In
// development that put /test-credit on the LAN. So:
//
//   production       unchanged - all interfaces. The deployment
//                    sits behind a reverse proxy; changing its
//                    bind is a deployment decision, not this one.
//   anything else    127.0.0.1, unless DEV_LISTEN_HOST names
//                    another address explicitly.
//
// DEV_LISTEN_HOST exists for the phone-testing workflow in
// src/network/apiConfig.js (a phone at 192.168.x.y:5173 calls the
// API at 192.168.x.y:3000). It must be an IP literal or
// "localhost"; anything else refuses to start. A non-loopback
// value is announced at boot, because every authenticated device
// on that network can then reach the development endpoints.

/** The non-production default: loopback only. */
export const DEFAULT_DEV_LISTEN_HOST = "127.0.0.1";

const isLoopback = (host) =>
    host === "localhost" || host === "::1" || /^127\./.test(host);

/**
 * The host server.listen() should bind.
 *
 * @param {object} [env]
 * @returns {{host: string|undefined, remote: boolean,
 *            source: string}} host undefined = all interfaces
 * @throws when DEV_LISTEN_HOST is set but not an address
 */
export function resolveListenHost(env = process.env) {

    if (env.NODE_ENV === PRODUCTION) {
        return { host: undefined, remote: true, source: "production" };
    }

    const raw = env.DEV_LISTEN_HOST;

    if (raw === undefined || raw.trim() === "") {
        return {
            host: DEFAULT_DEV_LISTEN_HOST,
            remote: false,
            source: "default"
        };
    }

    const host = raw.trim();

    if (host !== "localhost" && net.isIP(host) === 0) {
        throw new Error(
            `DEV_LISTEN_HOST=${JSON.stringify(raw)} is not an IP ` +
            "address or \"localhost\". Refusing to guess which " +
            "interface to expose.");
    }

    return {
        host,
        remote: !isLoopback(host),
        source: "DEV_LISTEN_HOST"
    };

}

/**
 * Sets NODE_ENV=production on the given environment object.
 *
 * Called by server/start-production.js BEFORE it imports the
 * server, so every module that snapshots NODE_ENV at load time
 * sees production. ESM hoists static imports above statements,
 * which is why the start script imports the server DYNAMICALLY -
 * see the comment there. This is the same hoisting trap that bit
 * WalletApiSecurityTest on its first run.
 *
 * Assignment is unconditional. The file that calls this is named
 * start-production.js; if it is running, this is production, and
 * an inherited NODE_ENV=development from a developer's shell must
 * not be allowed to win and quietly open the money endpoints.
 * The previous value is returned so the caller can log the
 * override rather than hide it.
 *
 * @param {object} [env] - injectable for tests. Defaults to the
 *   real process environment.
 * @returns {{previous: string|null, current: string,
 *            overridden: boolean}}
 */
export function armProduction(env = process.env) {

    const previous =
        typeof env.NODE_ENV === "string" && env.NODE_ENV !== ""
            ? env.NODE_ENV
            : null;

    env.NODE_ENV = PRODUCTION;

    return {
        previous,
        current: env.NODE_ENV,
        overridden: previous !== null && previous !== PRODUCTION
    };

}

/**
 * Describes the current posture WITHOUT changing it.
 *
 * Pure, so server.js can call it at boot and a test can assert on
 * it without spawning anything or mutating global state.
 *
 * @param {string|undefined} [value] - NODE_ENV to classify.
 * @returns {{armed: boolean, nodeEnv: string|null,
 *            devEndpointsLive: boolean, severity: string,
 *            message: string}}
 */
export function describeEnvironmentPosture(
    value = process.env.NODE_ENV
) {

    const nodeEnv =
        typeof value === "string" && value !== "" ? value : null;

    const armed = nodeEnv === PRODUCTION;

    if (armed) {

        return {
            armed: true,
            nodeEnv,
            devEndpointsLive: false,
            severity: "ok",
            message:
                "NODE_ENV=production - development money " +
                "endpoints are disabled (404)."
        };

    }

    // Explicitly development or test. Say exactly what is exposed
    // rather than a vague "running in development": the whole
    // failure in 17.9 was that nobody realised what "development"
    // implied here.
    if (devMoneyEndpointsEnabled(nodeEnv)) {

        return {
            armed: false,
            nodeEnv,
            devEndpointsLive: true,
            severity: "warning",
            message:
                `NODE_ENV=${nodeEnv}` +
                " - DEVELOPMENT MONEY ENDPOINTS ARE LIVE. " +
                "/api/wallet/:id/test-credit, /test-settle, " +
                "/test-refund and every /api/match/test-* route " +
                "will respond. Start with `npm start` " +
                "(server/start-production.js) for a real deployment."
        };

    }

    // CP532A: unset or unrecognised. Before, this was the most
    // dangerous posture (live mint endpoints). Now development
    // facilities are CLOSED - but production protections are not
    // armed either, so it is still critical: nobody meant this.
    return {
        armed: false,
        nodeEnv,
        devEndpointsLive: false,
        severity: "critical",
        message:
            `NODE_ENV=${nodeEnv === null ? "<unset>" : nodeEnv}` +
            " - not a recognised environment. Development money " +
            "endpoints are DISABLED and production protections " +
            "are NOT armed. Use `npm start` for production or " +
            "`npm run server` for development."
    };

}

/**
 * Multi-line boot banner for a posture that is not armed.
 *
 * Separate from the classification above so the wording can
 * change without touching anything a test asserts on.
 *
 * @param {object} posture - from describeEnvironmentPosture()
 * @returns {string[]} lines to log, empty when armed
 */
/**
 * Databases that hold real user money.
 *
 * ---- WHY THIS LIST, AND WHY HERE ----
 * The repository already had TWO copies of this fact:
 * server/tests/support/scratchDatabase.js:59 and
 * scripts/inspect-test-residue.mjs:71, both naming
 * "pool_platform" so a test harness and a cleanup tool could
 * refuse to touch it. Both are guards on TOOLS. Neither guards
 * the SERVER, which is the one process that serves real players.
 *
 * This is the same fact, stated once more for the boot path. It
 * is deliberately NOT imported from either of those modules:
 * scratchDatabase.js lives under server/tests and pulling test
 * code into the production boot path to obtain a security
 * constant is a worse coupling than three repeated words. If the
 * production database is ever renamed, all three change - and
 * each one names the others in its comment so the search finds
 * them.
 */
export const PRODUCTION_DATABASE_NAMES = ["pool_platform"];

/**
 * Whether this process is about to serve real money UNARMED.
 *
 * ---- THE INVARIANT THIS EXISTS FOR ----
 * describeEnvironmentPosture() answers "are the dev money
 * endpoints live". It cannot answer "does that MATTER here",
 * because a developer running against a scratch database with
 * every dev endpoint live is correct and must keep working.
 *
 * The thing that makes an unarmed process dangerous is not how
 * it was started - it is WHAT IT IS CONNECTED TO. A server
 * holding real-money credentials with /test-credit live can mint
 * balance for any authenticated caller. The same server pointed
 * at a development database can do no such thing.
 *
 * So the refusal is the conjunction of exactly two facts, both
 * read from the environment, neither guessed:
 *
 *     production database  AND  NOT armed   ->  refuse
 *
 * ---- WHAT THIS DELIBERATELY IS NOT ----
 * Not a hostname check, not an origin check, not a "looks like
 * production" heuristic. Those guess. This reads the database
 * name the process will actually connect with - the same string
 * config/database.js:28 passes to the Pool - and the same
 * NODE_ENV the route guards already snapshot. Both are facts
 * about this process, not inferences about the world.
 *
 * ---- THERE IS NO OVERRIDE ----
 * No flag re-enables an unarmed production boot. The fix for a
 * refused start is to start it correctly (`npm start`), never to
 * pass something that silences the check. A bypass variable
 * would become the thing that is set in a hurry at 3am, which is
 * precisely the situation the guard is for.
 *
 * @param {object} [env]
 * @returns {{refuse: boolean, database: string|null,
 *            armed: boolean, reason: string|null}}
 */
export function describeMoneyDatabasePosture(env = process.env) {

    const database =
        typeof env.DB_NAME === "string" && env.DB_NAME.trim() !== ""
            ? env.DB_NAME.trim().toLowerCase()
            : null;

    const armed = env.NODE_ENV === PRODUCTION;

    const isProductionDatabase =
        database !== null &&
        PRODUCTION_DATABASE_NAMES.includes(database);

    if (!isProductionDatabase || armed) {

        return { refuse: false, database, armed, reason: null };

    }

    return {
        refuse: true,
        database,
        armed,
        reason:
            `DB_NAME is "${env.DB_NAME}", a real-money database, ` +
            "but NODE_ENV is not \"production\""
    };

}

/**
 * The refusal message, as lines.
 *
 * Separate from the decision above so the wording can change
 * without touching anything a test asserts on - the same split
 * environmentBannerLines() already uses.
 *
 * Names no credential: not the host, not the user, not the
 * password. The database NAME is already in DB_NAME and is what
 * the operator needs to see to understand the refusal.
 *
 * @param {object} posture - from describeMoneyDatabasePosture()
 * @returns {string[]}
 */
export function moneyDatabaseRefusalLines(posture) {

    if (!posture || !posture.refuse) {
        return [];
    }

    const rule = "=".repeat(62);

    return [
        rule,
        "  !! REFUSING TO START !!",
        "",
        `  ${posture.reason}.`,
        "",
        "  An unarmed process on a real-money database leaves the",
        "  development money endpoints live:",
        "",
        "    POST /api/wallet/:userId/test-credit",
        "    POST /api/wallet/:userId/test-debit",
        "    POST /api/wallet/:userId/test-lock",
        "    POST /api/wallet/test-settle",
        "    POST /api/wallet/test-refund",
        "    POST /api/match/test-*",
        "",
        "  Start production through its own entry point:",
        "",
        "      npm start",
        "",
        "  To work locally, point DB_NAME at a development",
        "  database. There is no flag that disables this check.",
        rule
    ];

}

/**
 * QA seams that shorten how long a real player's stake is at risk.
 *
 * ---- WHY THESE TWO ----
 * server.js reads both at module load (resolveDisconnectGrace-
 * OverrideMs, resolveTurnTimeoutOverrideMs) and hands them to
 * PlayerDisconnectGrace and MatchAbandonmentService. Each one
 * moves the moment a forfeit takes a stake. Before CP532 neither
 * resolver looked at NODE_ENV: a stray variable on a production
 * host was applied with nothing but a warning.
 *
 * The resolvers are deliberately left untouched -
 * DisconnectGraceOverrideTest pins their text. The refusal lives
 * at boot instead, beside describeMoneyDatabasePosture, so an
 * armed process never binds a port with either seam present.
 */
export const TEST_ONLY_TIMING_OVERRIDES = Object.freeze([
    "POOL_DISCONNECT_GRACE_MS",
    "POOL_TURN_TIMEOUT_MS"
]);

/**
 * Whether an ARMED process was handed a test-only timing seam.
 *
 * "Supplied" is the resolvers' own test: anything other than
 * undefined, null or "". An INVALID value counts too - the
 * resolver would ignore it, but its presence on a production host
 * is itself the misconfiguration, and fail-closed means not
 * guessing which kind it was.
 *
 * Unarmed processes are never refused: the e2e harness and the
 * Node suites set these deliberately (CP346-A, TurnTimeoutTest).
 *
 * There is no override, for the same reason as
 * describeMoneyDatabasePosture: the fix is to unset the variable.
 *
 * @param {object} [env]
 * @returns {{refuse: boolean, armed: boolean, supplied: string[],
 *            reason: string|null}}
 */
export function describeTestOverridePosture(env = process.env) {

    const armed = env.NODE_ENV === PRODUCTION;

    const supplied = TEST_ONLY_TIMING_OVERRIDES.filter((name) => {
        const raw = env[name];
        return raw !== undefined && raw !== null && raw !== "";
    });

    if (!armed || supplied.length === 0) {
        return { refuse: false, armed, supplied, reason: null };
    }

    return {
        refuse: true,
        armed,
        supplied,
        reason:
            `NODE_ENV is "production" but ${supplied.join(" and ")} ` +
            `${supplied.length === 1 ? "is" : "are"} set`
    };

}

/**
 * The refusal message, as lines. Names the variables, never their
 * values - same rule as moneyDatabaseRefusalLines.
 *
 * @param {object} posture - from describeTestOverridePosture()
 * @returns {string[]}
 */
export function testOverrideRefusalLines(posture) {

    if (!posture || !posture.refuse) {
        return [];
    }

    const rule = "=".repeat(62);

    return [
        rule,
        "  !! REFUSING TO START !!",
        "",
        `  ${posture.reason}.`,
        "",
        "  These are TEST-ONLY seams. Each one changes how long a",
        "  player has before a forfeit takes their stake:",
        "",
        ...posture.supplied.map((name) => `    ${name}`),
        "",
        "  Unset them in the production environment and start",
        "  again. There is no flag that disables this check.",
        rule
    ];

}

export function environmentBannerLines(posture) {

    if (!posture || posture.armed) {
        return [];
    }

    const rule = "=".repeat(62);

    // CP532A: unset or unrecognised - dev facilities are CLOSED,
    // so the banner must not claim they are live.
    if (!posture.devEndpointsLive) {

        return [
            rule,
            posture.nodeEnv === null
                ? "  !! NODE_ENV IS NOT SET !!"
                : `  !! NODE_ENV IS "${posture.nodeEnv}" - NOT A ` +
                  "RECOGNISED ENVIRONMENT !!",
            "",
            "  Development money endpoints and test hooks are",
            "  DISABLED (404 / unavailable).",
            "",
            "  Production protections are NOT armed either.",
            "",
            "  Production:   npm start",
            "  Development:  npm run server",
            rule
        ];

    }

    return [
        rule,
        `  !! NODE_ENV IS "${posture.nodeEnv}", NOT ` +
            "\"production\" !!",
        "",
        "  Development-only endpoints that MOVE REAL MONEY are",
        "  reachable by any authenticated user:",
        "",
        "    POST /api/wallet/:userId/test-credit",
        "    POST /api/wallet/:userId/test-debit",
        "    POST /api/wallet/:userId/test-lock",
        "    POST /api/wallet/test-settle",
        "    POST /api/wallet/test-refund",
        "    POST /api/match/test-*",
        "",
        "  This is correct for local development and UNSAFE for",
        "  a deployment. Use:  npm start",
        rule
    ];

}

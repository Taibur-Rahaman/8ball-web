// CP534X.31: SEVER THE APPLICATION DATABASE FIRST. This suite reaches
// server/config/database.js (through the modules it imports) and creates
// no scratch database, so its application pool was built from .env's
// DB_* - which the runner hands every suite. No current path queries it;
// severed, a future one fails locally instead of reaching that server.
import "./support/severApplicationDatabase.js";

import PlayerDisconnectGrace, {
    PLAYING_DISCONNECT_GRACE_MS
} from "../net/PlayerDisconnectGrace.js";

import MatchAbandonmentService, {
    PLAYING_RECONCILIATION_BOOT_GRACE_MS
} from "../services/MatchAbandonmentService.js";

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// ============================================================
// CP346-A - THE DISCONNECT GRACE QA SEAM
// ============================================================
//
// POOL_DISCONNECT_GRACE_MS lets a browser QA run observe the
// disconnect -> grace -> abandonment lifecycle without waiting 120
// real seconds. It is modelled line for line on the existing
// POOL_TURN_TIMEOUT_MS seam.
//
// ---- WHAT THIS SUITE IS ACTUALLY GUARDING ----
//
// Not "does an env var parse". The risk is that a QA convenience
// silently changes how long a real player's stake is at risk. So
// the assertions below are, in order of importance:
//
//   1. UNSET must mean 120_000. Exactly. On both services.
//   2. An override must not touch bootGraceMs or turnTimeoutMs,
//      which measure different things.
//   3. An invalid value must be REFUSED and the default must
//      stand - never clamped, never defaulted to something else.
//   4. server.js must actually wire it, and must resolve it ONCE
//      so the two services cannot disagree.
//
// ---- WHY THE RESOLVER IS TESTED THROUGH A REPLICA ----
//
// resolveDisconnectGraceOverrideMs is module-private inside
// server.js, and importing server.js starts a server. Section C
// therefore asserts the CONTRACT against a replica and section D
// asserts, against the real file text, that the production
// resolver is byte-identical in the ways that matter. A drift
// between them fails section D rather than passing silently.

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.error(
            `  FAIL  ${name}${detail ? `  -> ${detail}` : ""}`);
    }
}

const HERE = path.dirname(fileURLToPath(import.meta.url));

const SERVER_SRC = fs.readFileSync(
    path.join(HERE, "..", "server.js"), "utf8");

// ============================================================
// A. THE PRODUCTION DEFAULT IS 120 SECONDS, UNCONDITIONALLY
// ============================================================
//
// The single most important property in this file. If this
// section ever fails, a QA seam has moved a real-money deadline.

console.log("\nA. the production default\n");

check("PLAYING_DISCONNECT_GRACE_MS is exactly 120_000",
    PLAYING_DISCONNECT_GRACE_MS === 120_000,
    String(PLAYING_DISCONNECT_GRACE_MS));

{
    // undefined is what the resolver returns when the variable is
    // unset, so this is the real "production" construction.
    const grace = new PlayerDisconnectGrace({
        graceMs: undefined
    });

    check("PlayerDisconnectGrace with graceMs undefined -> 120_000",
        grace.graceMs === 120_000, String(grace.graceMs));

    const service = new MatchAbandonmentService({
        graceMs: undefined
    });

    check("MatchAbandonmentService with graceMs undefined -> 120_000",
        service.graceMs === 120_000, String(service.graceMs));

    check("and its bootGraceMs is untouched at 150_000",
        service.bootGraceMs === PLAYING_RECONCILIATION_BOOT_GRACE_MS &&
        service.bootGraceMs === 150_000,
        String(service.bootGraceMs));
}

// ============================================================
// B. AN EXPLICIT QA VALUE IS HONOURED, AND ONLY IT
// ============================================================

console.log("\nB. an explicit QA value\n");

{
    const grace = new PlayerDisconnectGrace({ graceMs: 2_000 });

    check("PlayerDisconnectGrace honours an explicit 2_000",
        grace.graceMs === 2_000, String(grace.graceMs));

    const service = new MatchAbandonmentService({ graceMs: 2_000 });

    check("MatchAbandonmentService honours an explicit 2_000",
        service.graceMs === 2_000, String(service.graceMs));

    // The whole point of the separate fields.
    check("overriding graceMs does NOT move bootGraceMs",
        service.bootGraceMs === 150_000,
        String(service.bootGraceMs));

    check("overriding graceMs does NOT move turnTimeoutMs",
        service.turnTimeoutMs !== 2_000,
        String(service.turnTimeoutMs));
}

// ============================================================
// C. THE REFUSAL POLICY, AS POOL_TURN_TIMEOUT_MS DEFINES IT
// ============================================================
//
// Invalid means REFUSED, not clamped and not substituted: the
// resolver returns undefined and the owning class applies its own
// default. Anything else would be a second policy.

console.log("\nC. invalid values are refused\n");

/** Byte-for-byte the production resolver's logic. Pinned by D. */
function replicaResolve(raw, warn = () => {}) {

    if (raw === undefined || raw === null || raw === "") {
        return undefined;
    }

    const parsed = Number(raw);

    if (!Number.isFinite(parsed) || parsed <= 0) {
        warn();
        return undefined;
    }

    return parsed;

}

const REFUSED = [
    ["unset", undefined],
    ["null", null],
    ["empty string", ""],
    ["NaN", "NaN"],
    ["zero", "0"],
    ["negative", "-5000"],
    ["Infinity", "Infinity"],
    ["-Infinity", "-Infinity"],
    ["malformed", "soon"],
    ["units suffix", "2000ms"],
    ["whitespace only", "   "],
    ["object-ish", "{}"]
];

for (const [label, raw] of REFUSED) {

    let warned = false;

    const resolved = replicaResolve(raw, () => { warned = true; });

    check(`${label} -> undefined (default stands)`,
        resolved === undefined, String(resolved));

    // The empty/unset forms are not misconfiguration and must not
    // shout; a malformed value must.
    const shouldWarn = !(raw === undefined || raw === null ||
        raw === "");

    check(`${label} -> warns=${shouldWarn}`,
        warned === shouldWarn, `warned=${warned}`);

    // And the refusal must land on the production default.
    const grace = new PlayerDisconnectGrace({ graceMs: resolved });

    check(`${label} -> PlayerDisconnectGrace still 120_000`,
        grace.graceMs === 120_000, String(grace.graceMs));

}

{
    // Accepted forms, for symmetry.
    check("\"2000\" -> 2000", replicaResolve("2000") === 2000);
    check("\"1\" -> 1", replicaResolve("1") === 1);
    check("\"1500.5\" -> 1500.5",
        replicaResolve("1500.5") === 1500.5);
}

// ============================================================
// D. THE LIVE WIRING IN server.js
// ============================================================
//
// Section C proves a contract; this proves production implements
// THAT contract and actually hands it to both services. Asserted
// against the file text because importing server.js would start a
// server.

console.log("\nD. the live wiring\n");

check("server.js defines resolveDisconnectGraceOverrideMs",
    /function resolveDisconnectGraceOverrideMs\(\)/
        .test(SERVER_SRC));

check("it reads POOL_DISCONNECT_GRACE_MS",
    /process\.env\.POOL_DISCONNECT_GRACE_MS/.test(SERVER_SRC));

check("it returns undefined for unset/null/empty",
    /raw === undefined \|\| raw === null \|\| raw === ""/
        .test(SERVER_SRC));

check("it refuses non-finite and non-positive",
    /!Number\.isFinite\(parsed\) \|\| parsed <= 0/
        .test(SERVER_SRC));

check("it warns loudly when refusing",
    /IGNORING POOL_DISCONNECT_GRACE_MS/.test(SERVER_SRC));

check("its refusal warning says the default stands",
    /The default disconnect grace stands/.test(SERVER_SRC));

check("it warns loudly when the override is ACTIVE",
    /DISCONNECT GRACE OVERRIDDEN to/.test(SERVER_SRC));

check("that warning names it TEST-ONLY/QA",
    /TEST-ONLY\/QA seam/.test(SERVER_SRC));

check("that warning states the production default is 120000ms",
    /production default remains 120000ms/.test(SERVER_SRC));

check("that warning forbids deployment use",
    /never be set for deployment/.test(SERVER_SRC));

// ---- RESOLVED ONCE, SHARED BY BOTH ----
//
// If each service called the resolver itself, a future edit could
// give them different numbers and the in-memory and durable halves
// would disagree about when a stake is forfeit.
check("the override is resolved ONCE into a shared const",
    /const disconnectGraceOverrideMs\s*=\s*\n?\s*resolveDisconnectGraceOverrideMs\(\);/
        .test(SERVER_SRC));

// The `function ` declaration also matches a naive count, so it
// is excluded - what matters is how many times it is CALLED.
{
    const calls = (SERVER_SRC.match(
        /(?<!function\s)resolveDisconnectGraceOverrideMs\(\)/g)
        || []).length;

    check("resolveDisconnectGraceOverrideMs is called exactly once",
        calls === 1, String(calls));
}

// P1F-126A: the options object of the ONE `new PlayerDisconnectGrace(`
// call, extracted by balanced delimiters rather than a fixed-width
// window (P1F-96/98 legitimately grew it past 400 characters). The
// scan skips // and /* */ comments and '...', "..." and `...`
// literals, and keeps only the text at the options object's own top
// level - so a nested value such as the settlement callback's
// `{ userId: loserId, graceMs: 0 }` can never satisfy the check.
{
    const anchor = "new PlayerDisconnectGrace(";
    const at = SERVER_SRC.indexOf(anchor);
    const count = SERVER_SRC.split(anchor).length - 1;
    let topLevel = null;

    if (at >= 0) {
        const open = at + anchor.length - 1;
        const src = SERVER_SRC;
        let depth = 0;
        let out = "";
        let i = open;
        while (i < src.length) {
            const c = src[i];
            if (c === "/" && src[i + 1] === "/") {
                const e = src.indexOf("\n", i);
                i = e < 0 ? src.length : e;
                continue;
            }
            if (c === "/" && src[i + 1] === "*") {
                const e = src.indexOf("*/", i + 2);
                i = e < 0 ? src.length : e + 2;
                continue;
            }
            if (c === "'" || c === "\"" || c === "`") {
                let k = i + 1;
                while (k < src.length && src[k] !== c) {
                    k += src[k] === "\\" ? 2 : 1;
                }
                if (depth === 2) out += " ";
                i = k + 1;
                continue;
            }
            if (c === "(" || c === "[" || c === "{") {
                depth += 1;
                if (depth === 2 && c !== "{") break;
                i += 1;
                continue;
            }
            if (c === ")" || c === "]" || c === "}") {
                depth -= 1;
                if (depth === 0) {
                    topLevel = out;
                    break;
                }
                i += 1;
                continue;
            }
            if (depth === 2) out += c;
            i += 1;
        }
    }

    check("PlayerDisconnectGrace receives graceMs: " +
        "disconnectGraceOverrideMs",
        count === 1 && topLevel !== null &&
        /(?:^|,)\s*graceMs:\s*disconnectGraceOverrideMs\s*(?:,|$)/
            .test(topLevel) &&
        !/graceMs:\s*0\b/.test(topLevel),
        topLevel === null ? `calls=${count}, options not extracted`
            : JSON.stringify(topLevel.replace(/\s+/g, " ").slice(-120)));
}

check("MatchAbandonmentService receives graceMs: " +
    "disconnectGraceOverrideMs",
    /new MatchAbandonmentService\(\{[\s\S]{0,600}?graceMs:\s*disconnectGraceOverrideMs/
        .test(SERVER_SRC));

// ---- WHAT IT MUST NOT REACH ----
check("bootGraceMs is NOT wired to the override",
    !/bootGraceMs:\s*disconnectGraceOverrideMs/.test(SERVER_SRC));

check("turnTimeoutMs is NOT wired to the override",
    !/turnTimeoutMs:\s*disconnectGraceOverrideMs/.test(SERVER_SRC));

// ---- UPDATED FOR THE SHOT CLOCK (2026-12-06) ----
//
// POOL_TURN_TIMEOUT_MS now sets the shot clock's length
// (server/net/ShotClock.js), and the idle sweep's windows are
// backstops derived from it. Still its own seam - read once, and
// never the disconnect-grace override.
check("the turn-timeout seam is untouched and still its own",
    /const turnTimeoutOverrideMs = resolveTurnTimeoutOverrideMs\(\);/
        .test(SERVER_SRC) &&
    /const SWEEP_TURN_BACKSTOP_MS = idleBackstopMs\(SHOT_CLOCK_LENGTH_MS\);/
        .test(SERVER_SRC) &&
    /turnTimeoutMs:\s*SWEEP_TURN_BACKSTOP_MS/.test(SERVER_SRC));

check("no hard-coded 120000 was introduced at the call sites",
    !/graceMs:\s*120_?000/.test(SERVER_SRC));

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);

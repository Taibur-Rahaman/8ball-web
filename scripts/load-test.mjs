// ============================================================
// LOAD TEST — live staging probe (plan P5 remainder, 2026-12-13)
// ============================================================
//
// Drives a RUNNING staging server with practice-only and
// read-only traffic and prints a latency / error summary.
// It is the live counterpart of server/tests/LoadTest.js,
// which does the same thing against the real services on a
// disposable database.
//
// ---- USAGE ----
//
//   LOAD_TEST_BASE_URL=https://staging.8ballx.site \
//   LOAD_TEST_TOKEN=<a staging practice account's access JWT> \
//   LOAD_TEST_TOKEN_2=<a second account's JWT, for joins> \
//   LOAD_TEST_USERS=10 LOAD_TEST_DURATION_S=60 \
//   node scripts/load-test.mjs
//
//   LOAD_TEST_TOKEN is the access token of a throwaway staging
//   account (sign in on staging, copy the token from the
//   session). LOAD_TEST_TOKEN_2 is optional: without it the
//   challenge-join flow is skipped and the summary says so.
//   Without LOAD_TEST_TOKEN at all, only the public probes run
//   (health, google status, privacy page) and the summary says
//   the authenticated flows were skipped.
//
// ---- SAFETY: WHAT THIS NEVER DOES ----
//
//   * No paid flow: no entry fee above 0, no wallet, deposit,
//     withdrawal, or settlement endpoint. The only challenge
//     created is CATEGORIES.PRACTICE at 0 USDT, and it is
//     joined (by token 2) and left to run — never settled,
//     never paid.
//   * No dev route: /test-* endpoints are never called.
//   * Only the paths in ALLOWED_PATHS below are ever fetched.
//     Anything else is refused in code, not by convention.
//
// ---- HOST GUARD ----
//
// The script refuses to run against anything that is not
// staging or localhost, unless the operator explicitly sets
// LOAD_TEST_ALLOW_NON_STAGING_HOST=1. A typo in the base URL
// must never point a load probe at production.
//
// ---- DEFAULTS ----
//
//   base URL   LOAD_TEST_BASE_URL or http://localhost:3000
//              (the server's default port; see server.js)
//   workers    LOAD_TEST_USERS or 10 (concurrent workers)
//   duration   LOAD_TEST_DURATION_S or 60 (seconds)
//
// Exit code 0 when every attempted operation succeeded,
// 1 when any errored, timed out, or the host guard refused.

const BASE_URL = (process.env.LOAD_TEST_BASE_URL ||
    "http://localhost:3000").replace(/\/+$/, "");
const WORKERS = (() => {
    const n = Number(process.env.LOAD_TEST_USERS || 10);
    return Number.isInteger(n) && n > 0 ? n : 10;
})();
const DURATION_MS = (() => {
    const s = Number(process.env.LOAD_TEST_DURATION_S || 60);
    return Number.isFinite(s) && s > 0 ? s * 1000 : 60_000;
})();
const TOKEN = process.env.LOAD_TEST_TOKEN || null;
const TOKEN_2 = process.env.LOAD_TEST_TOKEN_2 || null;

/** One operation slower than this is a TIMEOUT error. */
const OP_TIMEOUT_MS = 30_000;

/**
 * The only paths this script ever fetches. A path outside
 * this list is refused in code: a load probe that can be
 * talked into calling a money endpoint by a typo is not a
 * load probe, it is an incident.
 */
const ALLOWED_PATHS = Object.freeze([
    "/healthz",
    "/readyz",
    "/api/auth/google/status",
    "/privacy.html",
    "/api/notifications",
    "/api/chat/global",
    "/api/challenges"
]);

// ---- host guard ----

const host = (() => {
    try {
        return new URL(BASE_URL).hostname.toLowerCase();
    } catch {
        return "";
    }
})();

const isLocal =
    host === "localhost" || host === "127.0.0.1" || host === "::1";
const isStaging = host.includes("staging");
const override =
    String(process.env.LOAD_TEST_ALLOW_NON_STAGING_HOST || "")
        .trim() === "1";

if (!host || (!isLocal && !isStaging && !override)) {
    console.error(
        `LOAD TEST REFUSED: "${BASE_URL}" is neither staging ` +
        `nor localhost. Set LOAD_TEST_BASE_URL to the staging ` +
        `host, or set LOAD_TEST_ALLOW_NON_STAGING_HOST=1 to ` +
        `override explicitly.`);
    process.exit(1);
}

// ---- timing helpers ----

function percentile(sorted, p) {
    if (sorted.length === 0) return null;
    const rank = Math.ceil((p / 100) * sorted.length);
    return sorted[Math.min(rank, sorted.length) - 1];
}

const samples = [];

function record(op, ms, ok, error = null) {
    samples.push({ op, ms, ok, error });
}

async function timed(op, fn) {
    const start = Date.now();
    let timer = null;
    try {
        const result = await Promise.race([
            fn(),
            new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error(
                    `TIMEOUT after ${OP_TIMEOUT_MS}ms`)),
                    OP_TIMEOUT_MS);
            })
        ]);
        record(op, Date.now() - start, true);
        return { ok: true, result };
    } catch (error) {
        record(op, Date.now() - start, false,
            String((error && error.message) || error));
        return { ok: false, error };
    } finally {
        if (timer !== null) clearTimeout(timer);
    }
}

async function fetchPath(path, { method = "GET", token = null,
    body = null } = {}) {
    if (!ALLOWED_PATHS.some((p) =>
        path === p || path.startsWith(`${p}/`))) {
        throw new Error(`path not allowed: ${path}`);
    }
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== null) {
        headers["Content-Type"] = "application/json";
    }
    const res = await fetch(`${BASE_URL}${path}`, {
        method,
        headers,
        body: body !== null ? JSON.stringify(body) : undefined
    });
    const text = await res.text();
    let parsed = null;
    try { parsed = JSON.parse(text); } catch { /* not JSON */ }
    if (res.status >= 400) {
        throw new Error(
            `HTTP ${res.status} on ${method} ${path}` +
            (parsed && parsed.error ? `: ${parsed.error}` : ""));
    }
    return parsed ?? text;
}

// ---- workers ----

const startedAt = Date.now();
const deadline = startedAt + DURATION_MS;
let challengeSeq = 0;

async function publicWorker(id) {
    // No token needed: liveness, google status, privacy page.
    while (Date.now() < deadline) {
        await timed("healthz", () =>
            fetchPath("/healthz"));
        await timed("googleStatus", () =>
            fetchPath("/api/auth/google/status"));
        await timed("privacyPage", () =>
            fetchPath("/privacy.html"));
        // A breath between rounds so the probe measures the
        // server, not its own loop.
        await new Promise((r) => setTimeout(r, 200));
    }
    return id;
}

async function authedWorker(id) {
    // One worker = one simulated user, pacing its chat posts
    // at least 3 s apart (the server's per-user chat gap), so
    // a refusal here means the server is unhappy, not that
    // the probe tripped its own rate limit.
    let lastChatAt = 0;
    let round = 0;
    while (Date.now() < deadline) {
        round += 1;
        await timed("notificationsList", () =>
            fetchPath("/api/notifications", { token: TOKEN }));
        await timed("chatList", () =>
            fetchPath("/api/chat/global", { token: TOKEN }));
        const wait = 3000 - (Date.now() - lastChatAt);
        if (wait > 0) {
            await new Promise((r) => setTimeout(r, wait));
        }
        lastChatAt = Date.now();
        await timed("chatPost", () =>
            fetchPath("/api/chat/global", {
                method: "POST", token: TOKEN,
                body: { text:
                    `load probe w${id} r${round} ${Date.now()}` }
            }));
        // A practice challenge every few rounds (0 USDT,
        // PRACTICE category only — see the header). The
        // second token joins it when one was supplied; the
        // challenge is then left alone, never settled.
        if (round % 5 === 0) {
            challengeSeq += 1;
            const created = await timed("challengeCreate", () =>
                fetchPath("/api/challenges", {
                    method: "POST", token: TOKEN,
                    body: { category: "PRACTICE",
                        entryFeeUnits: 0 }
                }));
            if (created.ok && TOKEN_2) {
                const challengeId =
                    created.result &&
                    created.result.challenge &&
                    created.result.challenge.id;
                if (challengeId) {
                    await timed("challengeJoin", () =>
                        fetchPath(
                            `/api/challenges/${challengeId}/join`,
                            { method: "POST", token: TOKEN_2,
                                body: {} }));
                }
            }
        }
        await new Promise((r) => setTimeout(r, 500));
    }
    return id;
}

// ---- run ----

console.log(`LOAD TEST: ${BASE_URL}`);
console.log(`  host guard   : ${isStaging ? "staging" :
    isLocal ? "localhost" : "OVERRIDDEN (non-staging host)"}`);
console.log(`  workers      : ${WORKERS}`);
console.log(`  duration     : ${DURATION_MS / 1000}s`);
console.log(`  authenticated: ${TOKEN ? "yes" : "no (public probes only)"}`);
console.log(`  second token : ${TOKEN_2 ? "yes (joins enabled)" :
    "no (challenge joins skipped)"}`);
console.log("  practice-only: yes — 0 USDT, no money endpoints\n");

const workers = [];
for (let i = 0; i < WORKERS; i += 1) {
    workers.push(TOKEN
        ? authedWorker(i)
        : publicWorker(i));
}
await Promise.all(workers);

// ---- summary ----

function summarize(op) {
    const rows = samples.filter((s) => s.op === op);
    const ok = rows.filter((s) => s.ok);
    const bad = rows.filter((s) => !s.ok);
    const ms = ok.map((s) => s.ms).sort((a, b) => a - b);
    return {
        op,
        n: rows.length,
        errors: bad.length,
        p50: percentile(ms, 50),
        p95: percentile(ms, 95),
        max: ms.length ? ms[ms.length - 1] : null,
        firstError: bad.length ? bad[0].error : null
    };
}

const ops = [...new Set(samples.map((s) => s.op))].sort();
console.log("latency summary (ms, ok operations only):");
console.log("  op               n   err    p50    p95    max");
let totalErrors = 0;
for (const op of ops) {
    const s = summarize(op);
    totalErrors += s.errors;
    console.log(
        `  ${op.padEnd(16)} ${String(s.n).padStart(3)} ` +
        `${String(s.errors).padStart(4)} ` +
        `${String(s.p50).padStart(6)} ` +
        `${String(s.p95).padStart(6)} ` +
        `${String(s.max).padStart(6)}` +
        (s.firstError ? `  first error: ${s.firstError}` : ""));
}
if (!TOKEN) {
    console.log("\n  NOTE: no LOAD_TEST_TOKEN — authenticated flows " +
        "(notifications, chat, challenges) were skipped.");
}
if (TOKEN && !TOKEN_2) {
    console.log("\n  NOTE: no LOAD_TEST_TOKEN_2 — challenge joins " +
        "were skipped (a challenge cannot be joined by its own creator).");
}
console.log(
    `\nLOAD TEST: ${samples.length} operations, ` +
    `${totalErrors} errors\n`);
process.exit(totalErrors === 0 ? 0 : 1);

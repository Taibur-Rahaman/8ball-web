// ============================================================
// ADMIN BOOT - stale-session lockout (Wave 26 fix-all P0#1)
// ============================================================
//
// public/admin/index.html boot paths, run for real in a vm
// against a stub DOM + stub fetch (same extraction pattern as
// AdminConfigPanelTest):
//
//   A stale saved token + no game session -> login shown WITH
//     the reason, stale token cleared (not a blank lockout)
//   B stale saved token + live game session -> falls through,
//     refreshes, admin app opens
//   C no token + no game session -> login error surfaced,
//     not swallowed
//   D saved token, 403 not-admin -> not-admin message kept,
//     no game-session retry overwriting it
//   E game session refreshes but account is not admin ->
//     not-admin message surfaced
//   F round 3 Group B: the Google button is wired, first
//     and hinted; the stub DOM now answers selectors like
//     a browser (a bare "googleBtn" tag selector finds
//     nothing), which is the exact bug that killed
//     bootInitial live — $("googleBtn").href threw on null
//     before bootInitial was even defined
//   G API unreachable (fetch rejects): the network error
//     surfaces in #loginErr, never a silent blank login
//
// Run: node server/tests/AdminBootTest.js

import "./support/severApplicationDatabase.js";
import fs from "fs";
import path from "path";
import vm from "vm";
import { fileURLToPath } from "url";

let passed = 0, failed = 0;
function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

const ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const page = fs.readFileSync(
    path.join(ROOT, "public/admin/index.html"), "utf8");
const script = page.match(/<script>([\s\S]*)<\/script>/)[1];

const OVERVIEW = {
    at: "2026-12-17T00:00:00Z",
    players: { online: 1, total: 2, new24h: 0, new7d: 0 },
    matches: {
        live: 0, finished24h: 0, pot24h: 0,
        waiting: 0, playingDb: 0
    },
    balances: { available: 0, locked: 0 },
    fees: { last24h: 0, last7d: 0, total: 0 },
    deposits: { credited24h: 0, open: 0, creditedTotal: 0 },
    withdrawals: { pending: 0, pendingAmount: 0, paidTotal: 0 }
};

function makeElement() {
    const classes = new Set();
    return {
        textContent: "",
        innerHTML: "",
        href: "",
        value: "",
        style: {},
        dataset: {},
        classList: {
            add: (c) => classes.add(c),
            remove: (c) => classes.delete(c),
            toggle: (c, on) => on
                ? classes.add(c) : classes.delete(c),
            contains: (c) => classes.has(c)
        },
        addEventListener() {}
    };
}

/**
 * Runs the admin page script once.
 * routes: array of [urlIncludes, status, body] consumed in
 * order per matching URL (last match repeats).
 */
async function runPage({ stored = {}, routes = [],
        rejectFetch = false }) {
    const elements = new Map();
    // Browser-true selectors: every $() in the page is an
    // #id; a bare tag name like "googleBtn" matches no
    // element and returns null (the round-3 live bug).
    const el = (sel) => {
        if (!/^[#.]/.test(sel)) return null;
        if (!elements.has(sel)) elements.set(sel, makeElement());
        return elements.get(sel);
    };
    const storage = new Map(Object.entries(stored));
    const calls = [];
    const queues = routes.map(([match, status, body]) =>
        ({ match, status, body }));

    const sandbox = {
        console,
        setInterval: () => 0,
        clearInterval: () => {},
        setTimeout,
        clearTimeout,
        location: {
            port: "", protocol: "http:", hostname: "test"
        },
        sessionStorage: {
            getItem: (k) => storage.has(k)
                ? storage.get(k) : null,
            setItem: (k, v) => storage.set(k, String(v))
        },
        document: {
            cookie: "",
            querySelector: el,
            querySelectorAll: () => []
        },
        fetch: async (url) => {
            calls.push(String(url));
            if (rejectFetch) {
                throw new TypeError("Failed to fetch");
            }
            const route = queues.find(
                (q) => String(url).includes(q.match));
            const status = route ? route.status : 404;
            const body = route ? route.body : {};
            return {
                ok: status >= 200 && status < 300,
                status,
                json: async () => body
            };
        }
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(script, sandbox);
    // bootInitial() is fire-and-forget; let its awaits settle.
    for (let i = 0; i < 20; i += 1) {
        await new Promise((r) => setTimeout(r, 0));
    }
    return { el, storage, calls };
}

console.log("\nADMIN BOOT\n");

// A. Stale token, refresh dead: fall through, then show why.
{
    const { el, storage, calls } = await runPage({
        stored: {
            adminToken: "stale-token",
            adminCsrf: "csrf-1",
            adminUser: JSON.stringify({ username: "boss" })
        },
        routes: [
            ["/admin/overview", 401, {}],
            ["/auth/refresh", 401, {}]
        ]
    });
    check("A1 stale token falls through to game session",
        calls.filter((u) => u.includes("/auth/refresh"))
            .length >= 2,
        calls.join(","));
    check("A2 login shown WITH the failure reason",
        el("#loginErr").textContent
            .includes("Saved admin session expired") &&
        el("#loginErr").textContent
            .includes("no active game session"),
        el("#loginErr").textContent);
    check("A3 stale token cleared from storage",
        !storage.get("adminToken"),
        String(storage.get("adminToken")));
    check("A4 app not opened, login visible",
        !el("#app").classList.contains("on") &&
        el("#login").style.display !== "none");
}

// B. Stale token (overview 500), game session live: recovers.
{
    const elements = new Map();
    const el = (sel) => {
        if (!/^[#.]/.test(sel)) return null;
        if (!elements.has(sel)) elements.set(sel, makeElement());
        return elements.get(sel);
    };
    const storage = new Map([
        ["adminToken", "stale-token"],
        ["adminCsrf", "csrf-1"],
        ["adminUser", JSON.stringify({ username: "boss" })]
    ]);
    let overviewCalls = 0;
    const sandbox = {
        console,
        setInterval: () => 0,
        clearInterval: () => {},
        setTimeout,
        clearTimeout,
        location: {
            port: "", protocol: "http:", hostname: "test"
        },
        sessionStorage: {
            getItem: (k) => storage.has(k)
                ? storage.get(k) : null,
            setItem: (k, v) => storage.set(k, String(v))
        },
        document: {
            cookie: "csrfToken=csrf-1",
            querySelector: el,
            querySelectorAll: () => []
        },
        fetch: async (url) => {
            const u = String(url);
            if (u.includes("/auth/refresh")) {
                return { ok: true, status: 200,
                    json: async () => ({
                        accessToken: "fresh-token",
                        csrfToken: "csrf-2" }) };
            }
            if (u.includes("/admin/overview")) {
                overviewCalls += 1;
                if (overviewCalls === 1) {
                    return { ok: false, status: 500,
                        json: async () => ({}) };
                }
                return { ok: true, status: 200,
                    json: async () => OVERVIEW };
            }
            return { ok: false, status: 404,
                json: async () => ({}) };
        }
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(script, sandbox);
    for (let i = 0; i < 20; i += 1) {
        await new Promise((r) => setTimeout(r, 0));
    }
    check("B1 stale token + live game session opens admin",
        el("#app").classList.contains("on") &&
        el("#login").style.display === "none",
        el("#loginErr").textContent);
    check("B2 refreshed token replaces the stale one",
        storage.get("adminToken") === "fresh-token",
        String(storage.get("adminToken")));
}

// C. No token, no game session: reason surfaced, not swallowed.
{
    const { el } = await runPage({
        routes: [["/auth/refresh", 401, {}]]
    });
    check("C1 game-session failure surfaces on the login",
        el("#loginErr").textContent
            .includes("no active game session") &&
        el("#loginErr").textContent.includes("Sign in below"),
        el("#loginErr").textContent);
}

// D. Saved token but not an admin: 403 message kept verbatim.
{
    const { el, calls } = await runPage({
        stored: { adminToken: "player-token" },
        routes: [["/admin/overview", 403, {}]]
    });
    check("D1 403 not-admin message shown",
        el("#loginErr").textContent
            .includes("not a platform admin"),
        el("#loginErr").textContent);
    check("D2 no game-session retry overwrites it",
        !calls.some((u) => u.includes("/auth/refresh")),
        calls.join(","));
}

// E. Game session restores a non-admin: 403 still surfaced.
{
    const { el } = await runPage({
        routes: [
            ["/auth/refresh", 200,
                { accessToken: "player-token" }],
            ["/admin/overview", 403, {}]
        ]
    });
    check("E1 restored non-admin sees the 403 message",
        el("#loginErr").textContent
            .includes("not a platform admin"),
        el("#loginErr").textContent);
}

// F. Google button: wired by script, first in the form,
//    generic hint (no hardcoded owner email), error region
//    announced. The href pin runs the real script: with the
//    old $("googleBtn") selector this threw before boot.
{
    const { el } = await runPage({
        routes: [["/auth/refresh", 401, {}]]
    });
    check("F1 script wires #googleBtn to the API origin",
        el("#googleBtn").href.endsWith("/auth/google/start") &&
        el("#googleBtn").href.includes("test"),
        el("#googleBtn").href);
    const form = page.slice(page.indexOf('id="loginForm"'),
        page.indexOf("</form>"));
    check("F2 Google button comes before the password form",
        form.indexOf('id="googleBtn"') >= 0 &&
        form.indexOf('id="googleBtn"') <
            form.indexOf('id="email"') &&
        form.includes("Continue with Google"));
    const hint = (form.match(
        /id="googleHint"[^>]*>([^<]*)</) || [])[1] || "";
    check("F3 hint names the admin Google account, no email",
        hint.includes("admin Google account") &&
        !hint.includes("@"),
        hint);
    check("F4 loginErr is a visible announced error region",
        form.includes('id="loginErr"') &&
        form.includes('role="alert"') &&
        page.includes(".err:not(:empty)"));
    check("F5 bootInitial failures cannot go silent",
        page.includes("bootInitial().catch"));
}

// G. API unreachable: fetch rejects, error still surfaces.
{
    const { el } = await runPage({ rejectFetch: true });
    check("G1 network failure surfaces in #loginErr",
        el("#loginErr").textContent.includes("network error") &&
        el("#loginErr").textContent.includes("Sign in below"),
        el("#loginErr").textContent);
    check("G2 Google button still wired when API is down",
        el("#googleBtn").href.endsWith("/auth/google/start"),
        el("#googleBtn").href);
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exitCode = failed === 0 ? 0 : 1;

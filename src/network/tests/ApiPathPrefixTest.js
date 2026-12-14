// ============================================================
// API PATH PREFIX - no client may double the /api root
// ============================================================
//
// Live-check defect (2026-12-14): Global Chat showed "Couldn't
// reach the server. Try again." and the Challenges board showed
// REQUEST_FAILED while signed in. Root cause: API_BASE already
// ends in "/api" (apiConfig.js), but ChatClient, ChallengeClient,
// Ws5Client and NotificationClient passed paths beginning
// "/api/..." into `${API_BASE}${path}`, producing
// /api/api/chat/global etc. - a 404 on every call. Seasons,
// clubs, replays, coach, drills and notifications were broken
// the same way; only the socket path kept chat partly alive.
//
// This suite calls one read from each of those clients against
// a fetch double and pins the exact URL: API_BASE + "/chat/..."
// with exactly one /api segment. A source scan also fails if
// any src/network client reintroduces a "/api/ request path.
//
// Run: node src/network/tests/ApiPathPrefixTest.js

import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

class MemoryStorage {
    constructor() { this.map = new Map(); }
    getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
    setItem(k, v) { this.map.set(k, String(v)); }
    removeItem(k) { this.map.delete(k); }
}

globalThis.localStorage = new MemoryStorage();
globalThis.localStorage.setItem("accessToken", "tok-123");

const calls = [];

globalThis.fetch = async (url) => {
    calls.push(String(url));
    return {
        ok: true,
        status: 200,
        async json() { return { success: true }; }
    };
};

const { API_BASE } = await import("../apiConfig.js");
const { default: ChatClient } = await import("../ChatClient.js");
const { default: ChallengeClient } =
    await import("../ChallengeClient.js");
const { default: Ws5Client } = await import("../Ws5Client.js");
const { default: NotificationClient } =
    await import("../NotificationClient.js");

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

check("API_BASE ends in /api", API_BASE.endsWith("/api"), API_BASE);

const cases = [
    ["chat history", () => ChatClient.getHistory(),
        `${API_BASE}/chat/global`],
    ["chat blocks", () => ChatClient.listBlocks(),
        `${API_BASE}/chat/blocks`],
    ["challenges open", () => ChallengeClient.list(),
        `${API_BASE}/challenges`],
    ["challenges mine", () => ChallengeClient.mine(),
        `${API_BASE}/challenges/mine`],
    ["season", () => Ws5Client.getSeason(),
        `${API_BASE}/seasons`],
    ["my club", () => Ws5Client.getMyClub(),
        `${API_BASE}/clubs/mine`],
    ["drills", () => Ws5Client.getDrills(),
        `${API_BASE}/drills`],
    ["notifications", () => NotificationClient.list(),
        `${API_BASE}/notifications`]
];

for (const [name, call, expected] of cases) {
    calls.length = 0;
    await call();
    check(`${name} requests ${expected}`,
        calls.length === 1 && calls[0] === expected,
        `got ${calls[0]}`);
    check(`${name} has no /api/api/`,
        calls.length === 1 && !calls[0].includes("/api/api/"),
        `got ${calls[0]}`);
}

// Source scan: no network client may pass a "/api/ or `/api/
// path into a request again. Comments naming the full route
// (// GET /api/chat/global) are fine - only quoted paths count.
const here = dirname(fileURLToPath(import.meta.url));
const networkDir = join(here, "..");

for (const file of readdirSync(networkDir)) {
    if (!file.endsWith(".js")) continue;
    const source = readFileSync(join(networkDir, file), "utf8");
    const bad = source.match(/["'`]\/api\//g) || [];
    check(`${file} has no quoted /api/ request path`,
        bad.length === 0, `${bad.length} found`);
}

console.log(`\nApiPathPrefixTest: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

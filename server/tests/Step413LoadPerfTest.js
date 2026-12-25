// STEP413 LOAD/PERF/RELIABILITY pins (2026-12-25 launch lane)
// 1 chat fan-out: one batch blockers query, not per-socket serial
// 2 auth limiter: session paths own 10x bucket (CGNAT launch),
//   credential paths stay strict
// 3 pool bounds + socket buffer/deflate + reconnect jitter pins
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { rateLimit } from "../middleware/rateLimit.js";
import * as chatNotifier from "../net/chatNotifier.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => readFileSync(path.join(ROOT, p), "utf8");
let passed = 0, failed = 0;
const check = (n, c, d = "") => { if (c) { passed++; console.log("  PASS  " + n); } else { failed++; console.log("  FAIL  " + n + (d ? " -> " + d : "")); } };

// --- auth limiter buckets ---
function run(mw, pathName, ip = "1.1.1.1") {
    let status = 200;
    const req = { path: pathName, method: "POST", ip };
    const res = { setHeader() {}, status(s) { status = s; return this; }, json() { return this; } };
    let nexted = false;
    mw(req, res, () => { nexted = true; });
    return nexted ? 200 : status;
}
{
    const mw = rateLimit({ env: { AUTH_RATE_LIMIT_MAX: "2", AUTH_RATE_LIMIT_WINDOW_MS: "60000" } });
    check("login strict: 2 allowed", run(mw, "/login") === 200 && run(mw, "/login") === 200);
    check("login strict: 3rd refused 429", run(mw, "/login") === 429);
    let refreshOk = 0;
    for (let i = 0; i < 20; i++) if (run(mw, "/refresh") === 200) refreshOk++;
    check("refresh own bucket: 20 allowed (10x of 2)", refreshOk === 20, String(refreshOk));
    check("refresh bucket bounded: 21st refused", run(mw, "/refresh") === 429);
    check("me/status/logout are session paths",
        run(mw, "/me", "2.2.2.2") === 200 && run(mw, "/status", "2.2.2.2") === 200);
    check("register stays strict bucket", run(mw, "/register") === 429);
    mw.stop();
}
// --- chat fan-out batch ---
{
    const emitted = [];
    const sockets = ["a", "b", "c"].map((id) => ({
        data: { userId: id }, emit: (ev) => emitted.push(id)
    }));
    let batchCalls = 0, perSocketCalls = 0;
    chatNotifier.bind({ in: () => ({ fetchSockets: async () => sockets }),
        to: () => ({ emit() {} }) });
    chatNotifier.setViewerBlockCheck(async () => { perSocketCalls++; return false; });
    chatNotifier.setBlockersOfCheck(async () => { batchCalls++; return new Set(["b"]); });
    chatNotifier.announceChatMessage({ id: 1 }, { authorUserId: "author" });
    await new Promise((r) => setTimeout(r, 50));
    check("fan-out uses ONE batch query", batchCalls === 1, String(batchCalls));
    check("fan-out makes zero per-socket queries", perSocketCalls === 0);
    check("blocker skipped, others emitted", emitted.join(",") === "a,c", emitted.join(","));
    chatNotifier.reset();
}
// --- source pins ---
// Step410 merge: explicit pool max dropped (C5 pins no max,
// same effective pg default); timeouts stay env-tunable.
// Socket cap is security lane's stricter 64KB, not 256KB.
check("pool timeouts bounded, size unset (C5)", /DB_POOL_CONNECT_TIMEOUT_MS/.test(read("server/config/database.js")) &&
    /connectionTimeoutMillis/.test(read("server/config/database.js")) &&
    !/\bmax\s*:/.test(read("server/config/database.js")));
check("socket buffer capped 64KB", /maxHttpBufferSize: 64 \* 1024/.test(read("server/server.js")));
check("deflate threshold raised", /perMessageDeflate: \{ threshold: 4096 \}/.test(read("server/server.js")));
check("batch blockers wired in server", /setChatBlockersOfCheck/.test(read("server/server.js")));
check("listBlockersOf one query", /WHERE blocked_id = \$1/.test(read("server/services/ChatService.js")));
check("client reconnect jitter", /reconnectionDelayMax: 10000/.test(read("src/network/NetworkManager.js")) &&
    /randomizationFactor: 0.5/.test(read("src/network/NetworkManager.js")));
check("money allowlists still empty",
    /Object\.freeze\(\[\]\)/.test(read("server/payments/PayoutProviderContract.js")));

console.log(`\nStep413LoadPerfTest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

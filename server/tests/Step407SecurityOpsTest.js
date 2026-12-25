import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
    apiRateLimit, apiClientKey, createRateLimitStore
} from "../middleware/rateLimit.js";
import { securityHeaders } from "../middleware/securityHeaders.js";
import {
    reportError, scrubContext, alertWebhookUrl
} from "../operations/errorHook.js";

// Step407 launch security/ops pins. Run:
//   node server/tests/Step407SecurityOpsTest.js

const ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => readFileSync(path.join(ROOT, p), "utf8");

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}
const mockRes = () => ({
    headers: {}, statusCode: 200, body: null,
    setHeader(k, v) { this.headers[k] = v; },
    removeHeader() {},
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; }
});

// ---- global API limiter ----
{
    let t = 0;
    const mw = apiRateLimit({
        env: { API_RATE_LIMIT_MAX: "3" }, now: () => t
    });
    const req = (tok) => ({
        method: "GET", path: "/api/chat/global", ip: "1.2.3.4",
        get: () => tok ? `Bearer ${tok}` : "",
        headers: {}
    });
    let nexts = 0;
    for (let i = 0; i < 3; i += 1) mw(req("aaa"), mockRes(), () => nexts += 1);
    const blocked = mockRes();
    mw(req("aaa"), blocked, () => nexts += 1);
    check("api limiter allows max then 429s",
        nexts === 3 && blocked.statusCode === 429 &&
        blocked.headers["Retry-After"]);
    const other = mockRes(); let otherNext = 0;
    mw(req("bbb"), other, () => otherNext += 1);
    check("different token = different bucket (CGNAT-safe)",
        otherNext === 1);
    check("token never stored raw in key",
        !apiClientKey(req("aaa")).includes("aaa") &&
        apiClientKey(req("aaa")).startsWith("tok:"));
    check("anon keys on IP",
        apiClientKey(req(null)) === "ip:1.2.3.4");
    t += 61_000;
    let after = 0;
    mw(req("aaa"), mockRes(), () => after += 1);
    check("window rolls over", after === 1);
    mw.stop();
    const off = apiRateLimit({ env: { RATE_LIMIT_DISABLED: "1" } });
    let offNext = 0;
    for (let i = 0; i < 5; i += 1) off(req("x"), mockRes(), () => offNext += 1);
    check("RATE_LIMIT_DISABLED opt-out honoured", offNext === 5);
    off.stop();
}

// ---- bounded store ----
{
    const store = createRateLimitStore({
        max: 100, windowMs: 60_000, maxKeys: 2, now: () => 0
    });
    check("bounded store admits up to maxKeys",
        store.consume("a").allowed && store.consume("b").allowed);
    check("bounded store refuses new key at capacity",
        !store.consume("c").allowed && store.size() === 2);
    check("existing key still served at capacity",
        store.consume("a").allowed);
}

// ---- no-store default on API/auth ----
{
    const mw = securityHeaders({ env: {} });
    for (const [p, want] of [
        ["/api/wallet", "no-store"], ["/auth/google/callback", "no-store"],
        ["/healthz", undefined]
    ]) {
        const res = mockRes();
        mw({ path: p, secure: false }, res, () => {});
        check(`Cache-Control for ${p}`, res.headers["Cache-Control"] === want);
    }
}

// ---- error hook ----
{
    check("scrub drops sensitive keys",
        JSON.stringify(scrubContext({
            path: "/api/x", token: "s", Authorization: "s",
            password: "s", status: 500
        })) === JSON.stringify({ path: "/api/x", status: 500 }));
    check("webhook url: https ok, http remote refused, junk refused",
        alertWebhookUrl({ ALERT_WEBHOOK_URL: "https://hooks.example/x" }) &&
        !alertWebhookUrl({ ALERT_WEBHOOK_URL: "http://evil.example/x" }) &&
        alertWebhookUrl({ ALERT_WEBHOOK_URL: "http://localhost:9/x" }) &&
        !alertWebhookUrl({ ALERT_WEBHOOK_URL: "not a url" }) &&
        !alertWebhookUrl({}));
    let posted = null, logged = "";
    const payload = await reportError("http_5xx",
        new Error("boom"), { path: "/api/x", status: 500, token: "s" },
        { env: { ALERT_WEBHOOK_URL: "https://hooks.example/x" },
          fetchImpl: async (u, o) => { posted = JSON.parse(o.body); },
          log: (m) => { logged = m; } });
    check("reportError logs [alert] and posts scrubbed payload",
        logged.startsWith("[alert] ") && posted &&
        posted.kind === "http_5xx" && !("token" in posted) &&
        payload.errorMessage === "boom");
    const p2 = await reportError("x", new Error("y"), {}, {
        env: { ALERT_WEBHOOK_URL: "https://hooks.example/x" },
        fetchImpl: async () => { throw new Error("down"); },
        log: () => {}
    });
    check("reportError never throws on webhook failure", !!p2);
}

// ---- wiring pins (server.js / admin / nginx) ----
{
    const srv = read("server/server.js");
    check("global api limiter mounted on /api",
        srv.includes('app.use("/api", apiRateLimit'));
    check("health mounted before api limiter (probes exempt)",
        srv.indexOf("createHealthRouter") <
        srv.indexOf('app.use("/api", apiRateLimit'));
    check("express.json limit pinned 100kb",
        srv.includes('express.json({ limit: "100kb" })'));
    check("socket buffer capped 64KB",
        srv.includes("maxHttpBufferSize: 64 * 1024"));
    check("http timeouts bounded",
        srv.includes("server.headersTimeout = 15_000") &&
        srv.includes("server.requestTimeout = 60_000"));
    check("5xx + crash alert hooks wired, crash exits 1",
        srv.includes('reportError("http_5xx"') &&
        srv.includes("installCrashHandlers()") &&
        srv.includes("process.exit(1)"));
    check("admin + withdrawals per-account limiters",
        read("server/routes/admin.routes.js")
            .includes("userWriteLimiter({ max: 120") &&
        read("server/routes/adminWithdrawals.routes.js")
            .includes("userWriteLimiter({ max: 30"));
    const nginx = read("deploy/nginx.conf.example");
    check("nginx SPA CSP x3 (server + 2 add_header locations)",
        (nginx.match(/Content-Security-Policy/g) || []).length === 3 &&
        nginx.includes("frame-ancestors 'none'") &&
        nginx.includes("'wasm-unsafe-eval'") &&
        !nginx.includes("script-src 'self' 'unsafe-inline'"));
    check("money allowlists still frozen empty",
        /Object\.freeze\(\[\]\)/.test(read("server/config/deposits.js")) &&
        /Object\.freeze\(\[\]\)/.test(
            read("server/payments/PayoutProviderContract.js")));
}

// ---- restore dry-run + drill + logrotate + runbook ----
{
    const dir = mkdtempSync("/tmp/step407-");
    const dump = path.join(dir, "fake.dump");
    writeFileSync(dump, "not a real dump");
    const out = execFileSync("node", [
        path.join(ROOT, "scripts/restore-database.mjs"),
        "--database", "pool_drill", "--file", dump, "--dry-run"
    ], { encoding: "utf8", env: { ...process.env, DB_PASSWORD: "" } });
    check("restore --dry-run plans, needs no credential, touches nothing",
        out.includes("DRY-RUN") && out.includes("pool_drill"));
    const drill = read("deploy/backup-restore-drill.sh");
    check("drill dry-run default, _drill target, never sets confirm",
        drill.includes("APPLY=0") && drill.includes("_drill") &&
        !drill.includes("CONFIRM_PRODUCTION_RESTORE=YES\"") &&
        drill.includes("pg_restore --list"));
    check("logrotate + journal cap example present",
        read("deploy/logrotate-8ball.conf.example")
            .includes("SystemMaxUse=500M"));
    const book = read("docs/launch-ops-runbook.md");
    check("runbook: rotation table + launch checks, names not values",
        book.includes("REFRESH_TOKEN_SECRET") &&
        book.includes("ALERT_WEBHOOK_URL") &&
        book.includes("Launch-day ops checks"));
}

console.log(`\nStep407SecurityOpsTest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

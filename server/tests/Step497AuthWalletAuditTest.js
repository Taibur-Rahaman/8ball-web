// Step497 audit pins: wallet history labels for every ledger
// type the server writes (tournament prize/refund were dropped),
// login/refresh 401 classification (only a genuine credential
// refusal is 401), authenticate's UNAUTHENTICATED shape, and
// login-throttle concurrency (a parallel burst cannot walk
// past the per-account cap before any 401 lands).
// Money OFF; no database (service methods are stubbed).
import "./support/severApplicationDatabase.js";
import { toHistoryModel } from
    "../../src/wallet/WalletModel.js";
import { createLoginThrottle } from
    "../middleware/loginThrottle.js";

// Dummy secrets before anything pulls in config/auth.js.
process.env.ACCESS_TOKEN_SECRET ||=
    "step497-test-access-dummy";
process.env.REFRESH_TOKEN_SECRET ||=
    "step497-test-refresh-dummy";
const { authenticate } = await import(
    "../middleware/authenticate.js");
const { default: AuthService, authRefusal } = await import(
    "../services/AuthService.js");
const { default: AuthController } = await import(
    "../controllers/AuthController.js");

let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
};
const quiet = console.warn; console.warn = () => {};
const quietErr = console.error; console.error = () => {};

// ---- wallet history labels ----
{
    const hist = toHistoryModel([
        { id: "1", type: "TOURNAMENT_PRIZE", amount: 5000000,
            description: "Tournament prize",
            created_at: "2027-01-01" },
        { id: "2", type: "TOURNAMENT_REFUND", amount: 1000000,
            description: "Tournament entry refunded.",
            account_type: "BONUS", created_at: "2027-01-01" },
        { id: "3", type: "TOURNAMENT_ENTRY", amount: -1000000,
            description: "Tournament entry",
            created_at: "2027-01-01" }
    ]);
    check("tournament prize/refund rows are labelled, not dropped",
        hist.ok && hist.droppedCount === 0 &&
        hist.rows[0].label === "Tournament prize" &&
        hist.rows[0].direction === "CREDIT" &&
        hist.rows[1].label === "Tournament entry returned" &&
        hist.rows[2].label === "Tournament entry",
        JSON.stringify(hist.rows.map((r) => r.label)));
}

// ---- authenticate 401 shape ----
{
    const resFor = () => ({
        statusCode: 200, body: null,
        status(c) { this.statusCode = c; return this; },
        json(b) { this.body = b; return this; }
    });
    const missing = resFor();
    authenticate({ get: () => "" }, missing, () => {});
    check("missing token: 401 UNAUTHENTICATED/TOKEN_MISSING",
        missing.statusCode === 401 &&
        missing.body.error === "UNAUTHENTICATED" &&
        missing.body.code === "TOKEN_MISSING");
    const bad = resFor();
    authenticate({ get: () => "Bearer not-a-jwt" }, bad, () => {});
    check("bad token: 401 UNAUTHENTICATED/TOKEN_INVALID",
        bad.statusCode === 401 &&
        bad.body.error === "UNAUTHENTICATED" &&
        bad.body.code === "TOKEN_INVALID");
}

// ---- login/refresh classification ----
{
    const fakeRes = () => ({
        statusCode: 200, headers: {}, body: null,
        setHeader(k, v) { this.headers[k] = v; },
        status(c) { this.statusCode = c; return this; },
        json(b) { this.body = b; return this; }
    });
    const req = { body: { identifier: "u", password: "p" },
        get: () => null, ip: "127.0.0.1" };
    const realLogin = AuthService.login;
    const realRefresh = AuthService.refresh;
    try {
        const cases = [
            [authRefusal("Email/username and password are required.",
                "CREDENTIALS_REQUIRED", 400), 400,
                "CREDENTIALS_REQUIRED"],
            [authRefusal("Invalid credentials.",
                "INVALID_CREDENTIALS", 401), 401,
                "INVALID_CREDENTIALS"],
            [authRefusal("Account is suspended.",
                "ACCOUNT_NOT_ACTIVE", 403), 403,
                "ACCOUNT_NOT_ACTIVE"]
        ];
        for (const [err, status, code] of cases) {
            AuthService.login = async () => { throw err; };
            const res = fakeRes();
            await AuthController.login(req, res);
            check(`login refusal ${code} answers ${status}`,
                res.statusCode === status &&
                res.body.code === code &&
                res.body.message === err.message);
        }
        AuthService.login = async () => {
            throw new Error("connect ECONNREFUSED db.internal:5432");
        };
        const res500 = fakeRes();
        await AuthController.login(req, res500);
        check("login internal error: generic 500, no leak, not 401",
            res500.statusCode === 500 &&
            res500.body.code === "AUTH_UNAVAILABLE" &&
            !JSON.stringify(res500.body).includes("db.internal"));

        AuthService.refresh = async () => {
            throw new Error("pool exhausted at db.internal");
        };
        const resRef500 = fakeRes();
        await AuthController.refresh(req, resRef500);
        check("refresh internal error: 500 (session kept), not 401",
            resRef500.statusCode === 500 &&
            !JSON.stringify(resRef500.body).includes("db.internal"));
        AuthService.refresh = async () => {
            throw authRefusal("Invalid or expired refresh token.",
                "REFRESH_TOKEN_INVALID", 401);
        };
        const resRef401 = fakeRes();
        await AuthController.refresh(req, resRef401);
        check("dead refresh token still answers 401",
            resRef401.statusCode === 401 &&
            resRef401.body.code === "REFRESH_TOKEN_INVALID");
    } finally {
        AuthService.login = realLogin;
        AuthService.refresh = realRefresh;
    }
}

// ---- login throttle concurrency ----
{
    const throttle = createLoginThrottle({ env: {} });
    const start = (identifier) => {
        const handlers = {};
        const res = {
            statusCode: 200, body: null,
            setHeader() {},
            status(c) { this.statusCode = c; return this; },
            json(b) { this.body = b; return this; },
            on(name, fn) { handlers[name] = fn; }
        };
        let reached = false;
        throttle({ body: { identifier } }, res,
            () => { reached = true; });
        return { res, handlers, reached: () => reached };
    };
    const wave = [];
    for (let i = 0; i < 10; i += 1) { wave.push(start("victim")); }
    check("ten parallel attempts reach the login",
        wave.every((a) => a.reached()));
    const eleventh = start("victim");
    check("eleventh parallel attempt refused before any 401 lands",
        !eleventh.reached() && eleventh.res.statusCode === 429);
    // One attempt ends as a server error: its slot is handed back.
    wave[0].res.statusCode = 500; wave[0].handlers.finish();
    check("a 500 settle hands its reservation back",
        start("victim").reached());
    // A hung-up request (close, default statusCode 200) must not
    // wipe the slate.
    const t2 = createLoginThrottle({ env: {} });
    const start2 = (identifier) => {
        const handlers = {};
        const res = {
            statusCode: 200, body: null,
            setHeader() {},
            status(c) { this.statusCode = c; return this; },
            json(b) { this.body = b; return this; },
            on(name, fn) { handlers[name] = fn; }
        };
        let reached = false;
        t2({ body: { identifier } }, res, () => { reached = true; });
        return { res, handlers, reached: () => reached };
    };
    for (let i = 0; i < 9; i += 1) {
        const a = start2("victim");
        a.res.statusCode = 401; a.handlers.finish();
    }
    const hung = start2("victim");
    hung.handlers.close();
    const after = start2("victim");
    after.res.statusCode = 401; after.handlers.finish();
    check("close without finish does not wipe prior failures",
        !start2("victim").reached());
    throttle.stop(); t2.stop();
}

console.warn = quiet; console.error = quietErr;
console.log(`\nStep497AuthWalletAudit: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

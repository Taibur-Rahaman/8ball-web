// ============================================================
// FACEBOOK LOGIN READINESS (Step 370) - no database, no network
// ============================================================
//
// The DB-backed FacebookLoginTest proves accounts, linking and
// friend sync against disposable Postgres. This suite proves the
// readiness gate around it, with injected fakes only:
//
//   - OFF BY DEFAULT: credentials alone never enable sign-in;
//     FACEBOOK_LOGIN_ENABLED must be exactly "true", and the
//     redirect must be https (http on localhost aside). While
//     off, /status says disabled (the login screen keeps SOON)
//     and /start bounces back with ?fb=off.
//   - user_friends is requested only with
//     FACEBOOK_FRIENDS_ENABLED=true (App Review pending), and
//     the friends edge is never called without it.
//   - The code exchange is a POST (app secret out of URLs),
//     debug_token must prove the token valid, unexpired and
//     issued for THIS app, and /me must return that same user.
//   - Callback outcomes stay one word: ok/new/linked/taken/
//     email_exists/expired/cancelled - never a token or secret.
//
// Run: node server/tests/FacebookReadinessTest.js

// 2026-12-24 (Step377, full-suite run149 ApplicationPoolSeveranceTest
// R1): SEVER THE APPLICATION DATABASE FIRST. This suite dynamically
// imports facebookAuth routes/service whose closure reaches
// server/config/database.js and creates no scratch database, so
// without the sever its application pool was built from .env's
// DB_* - which the runner hands every suite. No current path
// queries it; severed, a future one fails locally instead of
// reaching that server.
import "./support/severApplicationDatabase.js";

import express from "express";

// Dummy values so the auth config module loads; nothing here
// signs a real token. Set before the imports below, which pull
// the config in transitively. (The suite runner's dummy .env
// supplies these too; setting them here keeps the suite green
// when run bare.)
process.env.ACCESS_TOKEN_SECRET =
    process.env.ACCESS_TOKEN_SECRET || "dummy-access-secret-for-tests-only-0123456789";
process.env.REFRESH_TOKEN_SECRET =
    process.env.REFRESH_TOKEN_SECRET || "dummy-refresh-secret-for-tests-only-0123456789";

const { createFacebookAuthRouter } =
    await import("../routes/facebookAuth.routes.js");
const { facebookConfig, createGraph, dialogUrl } =
    await import("../services/FacebookAuthService.js");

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

console.log("\nFACEBOOK LOGIN READINESS (Step 370)\n");

const APP_ID = "1234567890123";
const SECRET = "dummy-app-secret-for-tests-only";
const CREDS = {
    FACEBOOK_APP_ID: APP_ID,
    FACEBOOK_APP_SECRET: SECRET,
    APP_PUBLIC_URL: "https://staging.8ballx.site",
    COOKIE_SECURE: "0"
};
const ON = { ...CREDS, FACEBOOK_LOGIN_ENABLED: "true" };

// ---- A. the gate ----
check("A1 nothing set: off", facebookConfig({}) === null);
check("A2 credentials alone: still off (the default)",
    facebookConfig(CREDS) === null);
check("A3 flag must be exactly true",
    facebookConfig({ ...CREDS, FACEBOOK_LOGIN_ENABLED: "1" }) === null &&
    facebookConfig({ ...CREDS, FACEBOOK_LOGIN_ENABLED: "yes" }) === null &&
    facebookConfig({ ...CREDS, FACEBOOK_LOGIN_ENABLED: " TRUE " }) !== null);
check("A4 flag on but no/short secret: off",
    facebookConfig({ FACEBOOK_LOGIN_ENABLED: "true" }) === null &&
    facebookConfig({ ...ON, FACEBOOK_APP_SECRET: "short" }) === null);
check("A5 http public redirect: off; https and localhost http: on",
    facebookConfig({ ...ON, APP_PUBLIC_URL: "http://staging.8ballx.site" }) === null &&
    facebookConfig(ON) !== null &&
    facebookConfig({ ...ON, APP_PUBLIC_URL: "http://localhost:5173" }) !== null);
check("A6 default redirect is APP_PUBLIC_URL + /api/auth/facebook/callback",
    facebookConfig(ON).redirectUri ===
        "https://staging.8ballx.site/api/auth/facebook/callback");
check("A7 scopes: public_profile+email by default, user_friends only when flagged",
    facebookConfig(ON).scopes.join(",") === "public_profile,email" &&
    facebookConfig({ ...ON, FACEBOOK_FRIENDS_ENABLED: "true" })
        .scopes.join(",") === "public_profile,email,user_friends" &&
    !new URL(dialogUrl(facebookConfig(ON), "s"))
        .searchParams.get("scope").includes("user_friends"));

// ---- B. the Graph calls, against a fake fetch ----
{
    const calls = [];
    let debugData = {
        is_valid: true, app_id: APP_ID,
        expires_at: Math.floor(Date.now() / 1000) + 3600, user_id: "4242"
    };
    const fakeFetch = async (url, options = {}) => {
        calls.push({ url: String(url), options });
        const body = String(url).includes("/oauth/access_token")
            ? { access_token: "user-token-xyz" }
            : String(url).includes("/debug_token")
                ? { data: debugData }
                : { id: "4242", name: "Graph Gail", email: "gail@fb.test" };
        return { ok: true, status: 200, json: async () => body };
    };
    const graph = createGraph(facebookConfig(ON), fakeFetch);
    const exchanged = await graph.exchangeCode("the-code");
    const profile = await graph.me(exchanged.accessToken, exchanged.facebookId);
    check("B1 exchange + debug_token + /me agree on the user",
        exchanged.facebookId === "4242" && profile.id === "4242");
    // The one exception is Meta's own debug_token contract:
    // input_token names the token to inspect. The app secret
    // itself is in no URL, ever.
    check("B2 secret in no URL; user token only as debug_token's input_token",
        calls.every((c) => !c.url.includes(SECRET)) &&
        calls.filter((c) => c.url.includes("user-token-xyz"))
            .every((c) => c.url.includes("/debug_token?input_token=")) &&
        calls[0].options.method === "POST" &&
        String(calls[0].options.body).includes("client_secret="));
    check("B3 debug_token uses the app-token header, /me the user-token header + proof",
        calls[1].options.headers.Authorization === `Bearer ${APP_ID}|${SECRET}` &&
        calls[2].options.headers.Authorization === "Bearer user-token-xyz" &&
        /appsecret_proof=[0-9a-f]{64}/.test(calls[2].url));
    for (const [label, data] of [
        ["another app's token", { ...debugData, app_id: "9999999999999" }],
        ["an invalid token", { ...debugData, is_valid: false }],
        ["an expired token", { ...debugData, expires_at: 1 }],
        ["a token with no user", { ...debugData, user_id: undefined }]
    ]) {
        debugData = data;
        let refused = false;
        try { await graph.exchangeCode("the-code"); } catch { refused = true; }
        check(`B4 debug_token refuses ${label}`, refused);
    }
    debugData = { is_valid: true, app_id: APP_ID, expires_at: 0, user_id: "4242" };
    check("B5 expires_at 0 (no expiry) is accepted",
        (await graph.exchangeCode("the-code")).facebookId === "4242");
    let mismatch = false;
    try { await graph.me("user-token-xyz", "5555"); } catch { mismatch = true; }
    check("B6 /me for a different user than debug_token named is refused", mismatch);
    const before = calls.length;
    check("B7 friends edge never called while the friends flag is off",
        (await graph.friendIds("user-token-xyz")).length === 0 &&
        calls.length === before);
}

// ---- C. the router, with a fake service + fake Graph ----
async function serve(env, service, graphFor) {
    const app = express();
    app.use("/api/auth/facebook", createFacebookAuthRouter({ env, service, graphFor }));
    const server = await new Promise((resolve) => {
        const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const base = `http://127.0.0.1:${server.address().port}/api/auth/facebook`;
    const get = async (path, cookie = "") => {
        const r = await fetch(base + path, {
            redirect: "manual",
            headers: cookie ? { cookie } : {}
        });
        return {
            status: r.status,
            location: r.headers.get("location") || "",
            cookies: r.headers.getSetCookie ? r.headers.getSetCookie() : [],
            body: await r.text()
        };
    };
    return { server, get };
}

const fakeService = (overrides = {}) => ({
    async signIn() { return { ok: true, userId: "u-1", created: true }; },
    async link() { return { ok: true, userId: "u-1" }; },
    async syncFriends() { return null; },
    async userIdForRefreshToken(token) { return token === "live-session" ? "u-1" : null; },
    async issueSession() { return { refreshToken: "refresh-xyz" }; },
    ...overrides
});
const fakeGraph = {
    async exchangeCode() { return { accessToken: "tok", facebookId: "4242" }; },
    async me() { return { id: "4242", name: "Gail", email: "gail@fb.test" }; },
    async friendIds() { return []; }
};
const nonceOf = (r) => {
    const c = r.cookies.find((x) => x.startsWith("fb_oauth="));
    return c ? c.split(";")[0].slice("fb_oauth=".length) : null;
};

{
    // Credentials present, flag absent: the public face stays SOON.
    const off = await serve(CREDS, fakeService(), () => fakeGraph);
    const status = JSON.parse((await off.get("/status")).body);
    const start = await off.get("/start");
    check("C1 credentials without the flag: /status disabled, /start ?fb=off",
        status.enabled === false && /\?fb=off$/.test(start.location));
    await new Promise((r) => off.server.close(r));

    const on = await serve(ON, fakeService(), () => fakeGraph);
    const onStatus = JSON.parse((await on.get("/status")).body);
    const onStart = await on.get("/start");
    const dialog = new URL(onStart.location);
    check("C2 flag on: /status enabled, dialog carries app id + exact redirect, no secret",
        onStatus.enabled === true &&
        dialog.hostname === "www.facebook.com" &&
        dialog.searchParams.get("client_id") === APP_ID &&
        dialog.searchParams.get("redirect_uri") ===
            "https://staging.8ballx.site/api/auth/facebook/callback" &&
        dialog.searchParams.get("scope") === "public_profile,email" &&
        !onStart.location.includes(SECRET));
    const state = dialog.searchParams.get("state");
    const nonce = nonceOf(onStart);
    const done = await on.get(
        `/callback?code=abc&state=${encodeURIComponent(state)}`, `fb_oauth=${nonce}`);
    check("C3 callback: ?fb=new, session cookies set, nothing secret in the redirect",
        /\?fb=new$/.test(done.location) &&
        done.cookies.some((c) => c.startsWith("refreshToken=")) &&
        !/tok|4242|secret/i.test(done.location));
    const forged = await on.get(
        `/callback?code=abc&state=${encodeURIComponent(state.slice(0, -2) + "ZZ")}`,
        `fb_oauth=${nonce}`);
    check("C4 forged state: ?fb=expired, no session",
        /\?fb=expired$/.test(forged.location) &&
        !forged.cookies.some((c) => c.startsWith("refreshToken=") && !/Max-Age=0/.test(c)));
    const s2 = await on.get("/start");
    const cancelled = await on.get(
        `/callback?error=access_denied&state=${encodeURIComponent(new URL(s2.location).searchParams.get("state"))}`,
        `fb_oauth=${nonceOf(s2)}`);
    check("C5 player declines at Facebook: ?fb=cancelled",
        /\?fb=cancelled$/.test(cancelled.location));
    await new Promise((r) => on.server.close(r));

    // Email collision never attaches to the existing account.
    const clash = await serve(ON, fakeService({
        async signIn() { return { ok: false, error: "EMAIL_EXISTS" }; }
    }), () => fakeGraph);
    const cs = await clash.get("/start");
    const clashDone = await clash.get(
        `/callback?code=abc&state=${encodeURIComponent(new URL(cs.location).searchParams.get("state"))}`,
        `fb_oauth=${nonceOf(cs)}`);
    check("C6 email already on an account: ?fb=email_exists, no session",
        /\?fb=email_exists$/.test(clashDone.location) &&
        !clashDone.cookies.some((c) => c.startsWith("refreshToken=") && !/Max-Age=0/.test(c)));
    await new Promise((r) => clash.server.close(r));

    // Linking needs the account's own live session.
    const link = await serve(ON, fakeService(), () => fakeGraph);
    const noSession = await link.get("/start?link=1");
    check("C7 link without a live session: ?fb=expired",
        /\?fb=expired$/.test(noSession.location));
    const ls = await link.get("/start?link=1", "refreshToken=live-session");
    const linked = await link.get(
        `/callback?code=abc&state=${encodeURIComponent(new URL(ls.location).searchParams.get("state"))}`,
        `fb_oauth=${nonceOf(ls)}`);
    check("C8 link with the live session: ?fb=linked",
        /\?fb=linked$/.test(linked.location));
    await new Promise((r) => link.server.close(r));
}

// Step500: Meta will not let the app go Live without a data
// deletion path (instructions URL or callback). The public
// instructions page must exist, be linked from privacy, ship
// in the build (deploy.sh asserts it) and be named in
// .env.example so Sir pastes the exact URL into Settings >
// Basic.
{
    const fs = await import("fs");
    const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");
    const page = read("../../public/data-deletion.html");
    check("D1 data-deletion page: request steps + Facebook named",
        /Request account deletion/.test(page) &&
        /Facebook Login/.test(page) &&
        /never receive or store your Facebook password/.test(page));
    check("D2 privacy links the deletion page; sitemap lists it",
        read("../../public/privacy.html").includes('href="/data-deletion.html"') &&
        read("../../public/sitemap.xml")
            .includes("https://staging.8ballx.site/data-deletion.html"));
    check("D3 deploy asserts the page ships; env docs name the URL",
        read("../../deploy/deploy.sh").includes("test -f dist/data-deletion.html") &&
        read("../../.env.example")
            .includes("https://staging.8ballx.site/data-deletion.html"));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exitCode = failed === 0 ? 0 : 1;

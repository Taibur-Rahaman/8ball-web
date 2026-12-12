// ============================================================
// GOOGLE SIGN-IN (2026-12-11)
// ============================================================
//
// /auth/google against a disposable Postgres and a FAKE Google:
// the token and userinfo endpoints are injected, so nothing here
// reaches google.com. What is proved:
//
//   - the OAuth state cannot be forged, replayed, expired or used
//     from another browser, and no session is set when it fails
//   - a first sign-in creates an account (with its empty wallet),
//     a second finds the same one
//   - the id_token is validated (audience, issuer, expiry,
//     subject) and userinfo must agree with it
//   - an UNVERIFIED email is treated as no email at all
//   - an email match NEVER attaches Google to an existing account
//   - connecting Google to an account needs that account's live
//     session cookie
//   - no token, id or secret ever appears in a redirect
//
// The callback lives at /auth/google/callback - the redirect URI
// registered in the Console client - NOT under /api. The router
// is mounted at both, exactly as server.js mounts it, and the
// callback in this test goes through /auth/google, the path
// Google actually calls.
//
// Run: node server/tests/GoogleLoginTest.js

import "dotenv/config";

import { readFileSync } from "node:fs";
import express from "express";

import {
    withScratchDatabase, scratchPool, redirectProcessToScratch
} from "./support/scratchDatabase.js";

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

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const strip = (src) => src.split("\n")
    .filter((l) => !l.trim().startsWith("//") && !l.trim().startsWith("*"))
    .join("\n");

console.log("\nGOOGLE SIGN-IN\n");

section("A. what the code can reach");

{
    const service = strip(readFileSync(
        new URL("../services/GoogleAuthService.js", import.meta.url), "utf8"));
    const routes = strip(readFileSync(
        new URL("../routes/googleAuth.routes.js", import.meta.url), "utf8"));

    check("A1 the only wallet call is creating a new account's empty wallet",
        (service.match(/WalletService\.(?!js\b)\w+/g) || []).every((c) => c === "WalletService.createWallet") &&
        !/Escrow|Settlement|Withdrawal|Payment|Payout|Matchmaking/i.test(service + routes));

    check("A2 every redirect is to Google's authorization page or back to the app with one word",
        (routes.match(/res\.redirect\(302, ([^)]*)\)/g) || []).every((r) =>
            /authUrl\(config, state\)/.test(r) || /\?google=\$\{word\}/.test(r)));

    check("A3 the client secret is never put in the authorization URL",
        !/client_secret/.test(service.slice(service.indexOf("export function authUrl"),
            service.indexOf("export function createGoogleApi"))));

    check("A4 Google's tokens are never stored",
        !/access_token\s*=|INSERT[^;]*token/i.test(service) &&
        !/INSERT[^;]*access_token/i.test(service));

    check("A5 no attach-by-email: signIn refuses on a matching email",
        /EMAIL_EXISTS/.test(service) &&
        !/UPDATE users SET google_id[^;]*email/i.test(service));

    check("A6 the id_token is validated before anything is trusted",
        /info\.aud !== config\.clientId/.test(service) &&
        /accounts\.google\.com/.test(service) &&
        /Number\(info\.exp\) \* 1000 > Date\.now\(\)/.test(service) &&
        /body\.sub !== expectedSub/.test(service));
}

const CLIENT_ID = "123456789012-abcdefghijklmnop.apps.googleusercontent.com";
const ENV = {
    ...process.env,
    GOOGLE_CLIENT_ID: CLIENT_ID,
    GOOGLE_CLIENT_SECRET: "test-client-secret-not-real-0123456789",
    APP_PUBLIC_URL: "https://arena.test",
    COOKIE_SECURE: "0"
};

await withScratchDatabase(async (name) => {

    // MUST precede the imports below: they bind the application pool.
    redirectProcessToScratch(name);

    const { createGoogleAuthRouter } = await import("../routes/googleAuth.routes.js");
    const { googleConfig, signState, usernameFrom } =
        await import("../services/GoogleAuthService.js");
    const { default: AuthService } = await import("../services/AuthService.js");

    const db = scratchPool(name);

    // ---- the fake Google: code -> tokens + profile ----
    const people = new Map();
    let exchangeFails = false;
    let tokenInfoFails = false;
    const fakeGoogle = {
        async exchangeCode(code) {
            if (exchangeFails || !people.has(code)) { throw new Error("GOOGLE_REFUSED"); }
            if (tokenInfoFails) { throw new Error("GOOGLE_REFUSED"); }
            return { accessToken: `tok-${code}`, sub: people.get(code).profile.id };
        },
        async me(token, expectedSub) {
            const p = people.get(token.slice(4)).profile;
            if (p.id !== expectedSub) { throw new Error("GOOGLE_REFUSED"); }
            return p;
        }
    };

    let clock = Date.now();
    const router = createGoogleAuthRouter({
        env: ENV, googleFor: () => fakeGoogle, now: () => clock
    });
    const app = express();
    // Mounted at both, exactly as server.js mounts it.
    app.use("/auth/google", router);
    app.use("/api/auth/google", router);
    const server = await new Promise((resolve) => {
        const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const port = server.address().port;
    const apiBase = `http://127.0.0.1:${port}/api/auth/google`;
    const cbBase = `http://127.0.0.1:${port}/auth/google`;

    const get = async (url, cookie = "") => {
        const r = await fetch(url, {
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
    const cookieValue = (cookies, name) => {
        const c = cookies.find((x) => x.startsWith(name + "="));
        return c ? c.split(";")[0].slice(name.length + 1) : null;
    };

    /** start -> (fake Google) -> callback, as a browser would. */
    const signInAs = async (code, { link = null, cookie = "", tamper = null, skipCookie = false } = {}) => {
        const start = await get(apiBase + (link ? "/start?link=1" : "/start"), cookie);
        const state = new URL(start.location).searchParams.get("state");
        const nonce = cookieValue(start.cookies, "google_oauth");
        const st = tamper ? tamper(state) : state;
        const jar = skipCookie ? "" : `google_oauth=${nonce}`;
        // The callback Google actually calls: /auth/google/callback.
        return get(`${cbBase}/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(st)}`, jar);
    };

    const googleWord = (r) => new URL(r.location).searchParams.get("google");
    const hasSession = (r) => r.cookies.some((c) => c.startsWith("refreshToken=") && !/Max-Age=0/.test(c));

    try {

        section("B. switched on only by its settings");

        check("B1 no client id or secret: off",
            googleConfig({}) === null &&
            googleConfig({ GOOGLE_CLIENT_ID: CLIENT_ID }) === null &&
            googleConfig({ GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: "short" }) === null &&
            googleConfig({ GOOGLE_CLIENT_ID: "not-a-google-client-id", GOOGLE_CLIENT_SECRET: "test-client-secret-not-real-0123456789" }) === null);

        const status = JSON.parse((await get(apiBase + "/status")).body);
        check("B2 /status says it is on here", status.success === true && status.enabled === true);

        const offApp = express();
        offApp.use("/g", createGoogleAuthRouter({ env: {} }));
        const offServer = await new Promise((r) => { const s = offApp.listen(0, "127.0.0.1", () => r(s)); });
        const off = await fetch(`http://127.0.0.1:${offServer.address().port}/g/start`, { redirect: "manual" });
        check("B3 when off, /start sends the browser back saying so",
            off.status === 302 && /\?google=off$/.test(off.headers.get("location")));
        await new Promise((r) => offServer.close(r));

        section("C. start");

        const start = await get(apiBase + "/start");
        const auth = new URL(start.location);
        check("C1 to Google's authorization page, with our client id, the Console redirect URI and the openid/email/profile scopes",
            start.status === 302 && auth.hostname === "accounts.google.com" &&
            auth.pathname === "/o/oauth2/v2/auth" &&
            auth.searchParams.get("client_id") === CLIENT_ID &&
            auth.searchParams.get("redirect_uri") === "https://arena.test/auth/google/callback" &&
            auth.searchParams.get("response_type") === "code" &&
            auth.searchParams.get("scope") === "openid email profile" &&
            Boolean(auth.searchParams.get("state")));
        const nc = start.cookies.find((c) => c.startsWith("google_oauth="));
        check("C2 a nonce cookie: HttpOnly, Lax (it must survive the trip back), 10 minutes, scoped to /auth/google",
            Boolean(nc) && /HttpOnly/.test(nc) && /SameSite=Lax/.test(nc) &&
            /Max-Age=600/.test(nc) && /Path=\/auth\/google/.test(nc), nc);
        check("C3 the secret is nowhere in the redirect", !start.location.includes(ENV.GOOGLE_CLIENT_SECRET));

        section("D. the callback refuses anything it did not start");

        const tok = (n) => `${n}_${Date.now().toString(36).slice(-4)}`;
        people.set("c-ann", { profile: { id: "1001", name: "Ann Lee", email: `${tok("ann")}@g.test`, emailVerified: true } });

        const noCookie = await signInAs("c-ann", { skipCookie: true });
        check("D1 no nonce cookie (another browser): expired, no session",
            googleWord(noCookie) === "expired" && !hasSession(noCookie));

        const forged = await signInAs("c-ann", { tamper: (s) => s.slice(0, -2) + (s.endsWith("A") ? "BB" : "AA") });
        check("D2 a tampered state: expired, no session", googleWord(forged) === "expired" && !hasSession(forged));

        const config = googleConfig(ENV);
        const otherNonce = signState(config, { n: "f".repeat(32), l: null, e: clock + 60_000 });
        const wrong = await get(`${cbBase}/callback?code=c-ann&state=${encodeURIComponent(otherNonce)}`, `google_oauth=${"0".repeat(32)}`);
        check("D3 a state whose nonce is not this browser's: expired", googleWord(wrong) === "expired" && !hasSession(wrong));

        const s1 = await get(apiBase + "/start");
        clock += 11 * 60 * 1000;
        const late = await get(`${cbBase}/callback?code=c-ann&state=${encodeURIComponent(new URL(s1.location).searchParams.get("state"))}`,
            `google_oauth=${cookieValue(s1.cookies, "google_oauth")}`);
        clock -= 11 * 60 * 1000;
        check("D4 after 10 minutes: expired", googleWord(late) === "expired" && !hasSession(late));

        const s2 = await get(apiBase + "/start");
        const cancel = await get(`${cbBase}/callback?error=access_denied&state=${encodeURIComponent(new URL(s2.location).searchParams.get("state"))}`,
            `google_oauth=${cookieValue(s2.cookies, "google_oauth")}`);
        check("D5 the player said no on Google: cancelled, no session", googleWord(cancel) === "cancelled" && !hasSession(cancel));

        exchangeFails = true;
        const refused = await signInAs("c-ann");
        exchangeFails = false;
        check("D6 Google refuses the code: failed, no session", googleWord(refused) === "failed" && !hasSession(refused));

        tokenInfoFails = true;
        const badToken = await signInAs("c-ann");
        tokenInfoFails = false;
        check("D7 the id_token fails validation: failed, no session", googleWord(badToken) === "failed" && !hasSession(badToken));

        section("E. first time creates the account, next time finds it");

        const first = await signInAs("c-ann");
        check("E1 a new account: ?google=new and a session", googleWord(first) === "new" && hasSession(first), first.location);
        const ann = (await db.query("SELECT * FROM users WHERE google_id = '1001'")).rows[0];
        check("E2 with Google's subject id, a legal username and Google's verified email",
            Boolean(ann) && /^[A-Za-z0-9_]{3,30}$/.test(ann.username) && ann.username.startsWith("Ann_") &&
            ann.email === people.get("c-ann").profile.email.toLowerCase());
        check("E3 and its empty wallet, as registration makes",
            (await db.query("SELECT COUNT(*)::int n FROM wallets WHERE user_id = $1", [ann.id])).rows[0].n === 1);
        check("E4 the session cookies are the usual ones",
            first.cookies.some((c) => c.startsWith("refreshToken=") && /HttpOnly/.test(c)) &&
            first.cookies.some((c) => c.startsWith("csrfToken=")));
        check("E5 nothing secret in the way back", !/tok-|1001|secret/i.test(first.location));

        const again = await signInAs("c-ann");
        check("E6 the second time: ?google=ok, the same account, no new one",
            googleWord(again) === "ok" &&
            (await db.query("SELECT COUNT(*)::int n FROM users WHERE google_id = '1001'")).rows[0].n === 1);

        people.set("c-noemail", { profile: { id: "1002", name: "  ", email: null, emailVerified: false } });
        const noEmail = await signInAs("c-noemail");
        const ne = (await db.query("SELECT username, email FROM users WHERE google_id = '1002'")).rows[0];
        check("E7 no email from Google: an undeliverable placeholder, never someone else's",
            googleWord(noEmail) === "new" && ne && ne.email === "google1002@google.invalid" && ne.username.startsWith("player_"));

        people.set("c-unverified", { profile: { id: "1003", name: "Uma", email: `${tok("uma")}@g.test`, emailVerified: false } });
        const unverified = await signInAs("c-unverified");
        const uv = (await db.query("SELECT email FROM users WHERE google_id = '1003'")).rows[0];
        check("E8 an UNVERIFIED email is treated as no email at all",
            googleWord(unverified) === "new" && uv && uv.email === "google1003@google.invalid");

        check("E9 usernames from odd names stay legal",
            /^[A-Za-z0-9_]{3,30}$/.test(usernameFrom("Zoë-Marie Ö'Neil")) &&
            /^player_\d{4}$/.test(usernameFrom("李")));

        section("F. an email match never attaches Google to an account");

        const victimEmail = `${tok("victim")}@mail.test`;
        const victim = (await db.query(
            `INSERT INTO users (username, email, password_hash, rating) VALUES ($1, $2, 'x', 1000) RETURNING id`,
            [tok("victim"), victimEmail])).rows[0];
        people.set("c-mallory", { profile: { id: "6666", name: "Mallory", email: victimEmail.toUpperCase(), emailVerified: true } });
        const mal = await signInAs("c-mallory");
        check("F1 same email (any case): ?google=email_exists and no session",
            googleWord(mal) === "email_exists" && !hasSession(mal));
        check("F2 the existing account is untouched",
            (await db.query("SELECT google_id FROM users WHERE id = $1", [victim.id])).rows[0].google_id === null);

        section("G. connecting Google to an existing account");

        const session = await AuthService.issueSession(victim.id);
        const jar = `refreshToken=${session.refreshToken}`;
        people.set("c-real", { profile: { id: "7777", name: "Vic", email: victimEmail, emailVerified: true } });

        const noSession = await signInAs("c-real", { link: true });
        check("G1 without this account's session cookie: refused (expired)", googleWord(noSession) === "expired");

        const linked = await signInAs("c-real", { link: true, cookie: jar });
        check("G2 with it: ?google=linked, a fresh session, Google connected",
            googleWord(linked) === "linked" && hasSession(linked) &&
            (await db.query("SELECT google_id FROM users WHERE id = $1", [victim.id])).rows[0].google_id === "7777");

        const takenBack = await signInAs("c-ann", { link: true, cookie: jar });
        check("G3 a Google account already on another player cannot be connected",
            googleWord(takenBack) === "already_linked" || googleWord(takenBack) === "taken", takenBack.location);

        const loggedOut = await db.query("UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 RETURNING id", [victim.id]);
        const revoked = await signInAs("c-real", { link: true, cookie: jar });
        check("G4 a revoked session cannot start a link", loggedOut.rows.length > 0 && googleWord(revoked) === "expired");

    } finally {
        await new Promise((resolve) => server.close(resolve));
        await db.end();
    }

});

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;

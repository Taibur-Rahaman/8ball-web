// ============================================================
// FACEBOOK SIGN-IN (2026-12-07)
// ============================================================
//
// /api/auth/facebook against a disposable Postgres and a FAKE
// Facebook: the Graph API is injected, so nothing here reaches
// facebook.com. What is proved:
//
//   - the OAuth state cannot be forged, replayed, expired or used
//     from another browser, and no session is set when it fails
//   - a first sign-in creates an account (with its empty wallet),
//     a second finds the same one
//   - Facebook friends who play become friends automatically, and
//     a pair someone took apart on purpose stays apart
//   - an email match NEVER attaches Facebook to an existing account
//   - connecting Facebook to an account needs that account's live
//     session cookie
//   - no token, id or secret ever appears in a redirect
//
// Run: node server/tests/FacebookLoginTest.js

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

console.log("\nFACEBOOK SIGN-IN\n");

section("A. what the code can reach");

{
    const service = strip(readFileSync(
        new URL("../services/FacebookAuthService.js", import.meta.url), "utf8"));
    const routes = strip(readFileSync(
        new URL("../routes/facebookAuth.routes.js", import.meta.url), "utf8"));

    check("A1 the only wallet call is creating a new account's empty wallet",
        (service.match(/WalletService\.(?!js\b)\w+/g) || []).every((c) => c === "WalletService.createWallet") &&
        !/Escrow|Settlement|Withdrawal|Payment|Payout|Matchmaking/i.test(service + routes));

    check("A2 every redirect is to Facebook's dialog or back to the app with one word",
        (routes.match(/res\.redirect\(302, ([^)]*)\)/g) || []).every((r) =>
            /dialogUrl\(config, state\)/.test(r) || /\?fb=\$\{word\}/.test(r)));

    check("A3 the app secret is never put in the dialog URL",
        !/client_secret/.test(service.slice(service.indexOf("export function dialogUrl"),
            service.indexOf("export function createGraph"))));

    check("A4 Facebook's token is never stored",
        !/access_token\s*=|token\s*\)\s*VALUES|INSERT[^;]*token/i.test(service.replace(/access_token: token/g, "")));

    check("A5 no attach-by-email: signIn refuses on a matching email",
        /EMAIL_EXISTS/.test(service) &&
        !/UPDATE users SET facebook_id[^;]*email/i.test(service));
}

const APP_ID = "1234567890123";
const ENV = {
    ...process.env,
    FACEBOOK_APP_ID: APP_ID,
    FACEBOOK_APP_SECRET: "test-app-secret-not-real-0123456789",
    APP_PUBLIC_URL: "https://arena.test",
    COOKIE_SECURE: "0"
};

await withScratchDatabase(async (name) => {

    // MUST precede the imports below: they bind the application pool.
    redirectProcessToScratch(name);

    const { createFacebookAuthRouter } = await import("../routes/facebookAuth.routes.js");
    const { facebookConfig, signState, usernameFrom } =
        await import("../services/FacebookAuthService.js");
    const { default: AuthService } = await import("../services/AuthService.js");
    const { default: FriendshipService } = await import("../services/FriendshipService.js");

    const db = scratchPool(name);

    // ---- the fake Facebook: code -> profile and friends ----
    const people = new Map();
    let exchangeFails = false;
    let friendsFail = false;
    const fakeGraph = {
        async exchangeCode(code) {
            if (exchangeFails || !people.has(code)) { throw new Error("FACEBOOK_REFUSED"); }
            return `tok-${code}`;
        },
        async me(token) { return people.get(token.slice(4)).profile; },
        async friendIds(token) {
            if (friendsFail) { throw new Error("FACEBOOK_REFUSED"); }
            return people.get(token.slice(4)).friends;
        }
    };

    let clock = Date.now();
    const app = express();
    app.use("/api/auth/facebook", createFacebookAuthRouter({
        env: ENV, graphFor: () => fakeGraph, now: () => clock
    }));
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
    const cookieValue = (cookies, name) => {
        const c = cookies.find((x) => x.startsWith(name + "="));
        return c ? c.split(";")[0].slice(name.length + 1) : null;
    };

    /** start -> (fake Facebook) -> callback, as a browser would. */
    const signInAs = async (code, { link = null, cookie = "", tamper = null, skipCookie = false } = {}) => {
        const start = await get(link ? "/start?link=1" : "/start", cookie);
        const state = new URL(start.location).searchParams.get("state");
        const nonce = cookieValue(start.cookies, "fb_oauth");
        const st = tamper ? tamper(state) : state;
        const jar = skipCookie ? "" : `fb_oauth=${nonce}`;
        return get(`/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(st)}`, jar);
    };

    const fbWord = (r) => new URL(r.location).searchParams.get("fb");
    const hasSession = (r) => r.cookies.some((c) => c.startsWith("refreshToken=") && !/Max-Age=0/.test(c));

    try {

        section("B. switched on only by its settings");

        check("B1 no app id or secret: off",
            facebookConfig({}) === null &&
            facebookConfig({ FACEBOOK_APP_ID: APP_ID }) === null &&
            facebookConfig({ FACEBOOK_APP_ID: APP_ID, FACEBOOK_APP_SECRET: "short" }) === null);

        const status = JSON.parse((await get("/status")).body);
        check("B2 /status says it is on here", status.success === true && status.enabled === true);

        const offApp = express();
        offApp.use("/fb", createFacebookAuthRouter({ env: {} }));
        const offServer = await new Promise((r) => { const s = offApp.listen(0, "127.0.0.1", () => r(s)); });
        const off = await fetch(`http://127.0.0.1:${offServer.address().port}/fb/start`, { redirect: "manual" });
        check("B3 when off, /start sends the browser back saying so",
            off.status === 302 && /\?fb=off$/.test(off.headers.get("location")));
        await new Promise((r) => offServer.close(r));

        section("C. start");

        const start = await get("/start");
        const dialog = new URL(start.location);
        check("C1 to Facebook's dialog, with our app id, callback and the friends scope",
            start.status === 302 && dialog.hostname === "www.facebook.com" &&
            dialog.searchParams.get("client_id") === APP_ID &&
            dialog.searchParams.get("redirect_uri") === "https://arena.test/api/auth/facebook/callback" &&
            dialog.searchParams.get("scope").split(",").includes("user_friends") &&
            Boolean(dialog.searchParams.get("state")));
        const nc = start.cookies.find((c) => c.startsWith("fb_oauth="));
        check("C2 a nonce cookie: HttpOnly, Lax (it must survive the trip back), 10 minutes, its own path",
            Boolean(nc) && /HttpOnly/.test(nc) && /SameSite=Lax/.test(nc) &&
            /Max-Age=600/.test(nc) && /Path=\/api\/auth\/facebook/.test(nc), nc);
        check("C3 the secret is nowhere in the redirect", !start.location.includes(ENV.FACEBOOK_APP_SECRET));

        section("D. the callback refuses anything it did not start");

        const tok = (n) => `${n}_${Date.now().toString(36).slice(-4)}`;
        people.set("c-ann", { profile: { id: "1001", name: "Ann Lee", email: `${tok("ann")}@fb.test` }, friends: [] });

        const noCookie = await signInAs("c-ann", { skipCookie: true });
        check("D1 no nonce cookie (another browser): expired, no session",
            fbWord(noCookie) === "expired" && !hasSession(noCookie));

        const forged = await signInAs("c-ann", { tamper: (s) => s.slice(0, -2) + (s.endsWith("A") ? "BB" : "AA") });
        check("D2 a tampered state: expired, no session", fbWord(forged) === "expired" && !hasSession(forged));

        const config = facebookConfig(ENV);
        const otherNonce = signState(config, { n: "f".repeat(32), l: null, e: clock + 60_000 });
        const wrong = await get(`/callback?code=c-ann&state=${encodeURIComponent(otherNonce)}`, `fb_oauth=${"0".repeat(32)}`);
        check("D3 a state whose nonce is not this browser's: expired", fbWord(wrong) === "expired" && !hasSession(wrong));

        const s1 = await get("/start");
        clock += 11 * 60 * 1000;
        const late = await get(`/callback?code=c-ann&state=${encodeURIComponent(new URL(s1.location).searchParams.get("state"))}`,
            `fb_oauth=${cookieValue(s1.cookies, "fb_oauth")}`);
        clock -= 11 * 60 * 1000;
        check("D4 after 10 minutes: expired", fbWord(late) === "expired" && !hasSession(late));

        const s2 = await get("/start");
        const cancel = await get(`/callback?error=access_denied&state=${encodeURIComponent(new URL(s2.location).searchParams.get("state"))}`,
            `fb_oauth=${cookieValue(s2.cookies, "fb_oauth")}`);
        check("D5 the player said no on Facebook: cancelled, no session", fbWord(cancel) === "cancelled" && !hasSession(cancel));

        exchangeFails = true;
        const refused = await signInAs("c-ann");
        exchangeFails = false;
        check("D6 Facebook refuses the code: failed, no session", fbWord(refused) === "failed" && !hasSession(refused));

        section("E. first time creates the account, next time finds it");

        const first = await signInAs("c-ann");
        check("E1 a new account: ?fb=new and a session", fbWord(first) === "new" && hasSession(first), first.location);
        const ann = (await db.query("SELECT * FROM users WHERE facebook_id = '1001'")).rows[0];
        check("E2 with Facebook's id, a legal username and Facebook's email",
            Boolean(ann) && /^[A-Za-z0-9_]{3,30}$/.test(ann.username) && ann.username.startsWith("Ann_") &&
            ann.email === people.get("c-ann").profile.email.toLowerCase());
        check("E3 and its empty wallet, as registration makes",
            (await db.query("SELECT COUNT(*)::int n FROM wallets WHERE user_id = $1", [ann.id])).rows[0].n === 1);
        check("E4 the session cookies are the usual ones",
            first.cookies.some((c) => c.startsWith("refreshToken=") && /HttpOnly/.test(c)) &&
            first.cookies.some((c) => c.startsWith("csrfToken=")));
        check("E5 nothing secret in the way back", !/tok-|1001|secret/i.test(first.location));

        const again = await signInAs("c-ann");
        check("E6 the second time: ?fb=ok, the same account, no new one",
            fbWord(again) === "ok" &&
            (await db.query("SELECT COUNT(*)::int n FROM users WHERE facebook_id = '1001'")).rows[0].n === 1);

        people.set("c-noemail", { profile: { id: "1002", name: "  " }, friends: [] });
        const noEmail = await signInAs("c-noemail");
        const ne = (await db.query("SELECT username, email FROM users WHERE facebook_id = '1002'")).rows[0];
        check("E7 no email from Facebook: an undeliverable placeholder, never someone else's",
            fbWord(noEmail) === "new" && ne && ne.email === "fb1002@facebook.invalid" && ne.username.startsWith("player_"));

        check("E8 usernames from odd names stay legal",
            /^[A-Za-z0-9_]{3,30}$/.test(usernameFrom("Zoë-Marie Ö'Neil")) &&
            /^player_\d{4}$/.test(usernameFrom("李")));

        section("F. Facebook friends who play become friends");

        people.set("c-bob", { profile: { id: "2002", name: "Bob", email: `${tok("bob")}@fb.test` }, friends: ["1001", "9999"] });
        await signInAs("c-bob");
        const bob = (await db.query("SELECT id FROM users WHERE facebook_id = '2002'")).rows[0];
        const pair = await db.query(
            `SELECT status, source FROM friendships
             WHERE LEAST(requester_id, addressee_id) = LEAST($1::uuid, $2::uuid)
             AND GREATEST(requester_id, addressee_id) = GREATEST($1::uuid, $2::uuid)`, [ann.id, bob.id]);
        check("F1 Bob and Ann are friends at once, marked as from Facebook",
            pair.rows.length === 1 && pair.rows[0].status === "ACCEPTED" && pair.rows[0].source === "FACEBOOK");
        const annList = await FriendshipService.list(db, ann.id);
        check("F2 and Ann sees him, flagged fromFacebook, with Facebook connected",
            annList.friends.some((f) => f.id === bob.id && f.fromFacebook === true) && annList.facebookLinked === true);

        await signInAs("c-bob");
        check("F3 signing in again adds nothing twice",
            (await db.query(`SELECT COUNT(*)::int n FROM friendships WHERE $1 IN (requester_id, addressee_id)`, [bob.id])).rows[0].n === 1);

        friendsFail = true;
        people.set("c-cat", { profile: { id: "3003", name: "Cat", email: `${tok("cat")}@fb.test` }, friends: ["1001"] });
        const cat = await signInAs("c-cat");
        friendsFail = false;
        check("F4 if the friends list fails, sign-in still works", fbWord(cat) === "new" && hasSession(cat));

        section("G. taken apart on purpose stays apart");

        await FriendshipService.remove(db, ann.id, bob.id);
        await signInAs("c-bob");
        check("G1 Ann unfriended Bob: his next Facebook sign-in does not re-add her",
            (await db.query(`SELECT COUNT(*)::int n FROM friendships WHERE $1 IN (requester_id, addressee_id) AND $2 IN (requester_id, addressee_id)`, [ann.id, bob.id])).rows[0].n === 0);

        const bobName = (await db.query("SELECT username FROM users WHERE id = $1", [bob.id])).rows[0].username;
        await FriendshipService.request(db, ann.id, bobName);
        await signInAs("c-bob");
        const back = await db.query(`SELECT status FROM friendships WHERE requester_id = $1 AND addressee_id = $2`, [ann.id, bob.id]);
        check("G2 Ann asks by name again: that clears it, and Bob's Facebook sign-in accepts",
            back.rows.length === 1 && back.rows[0].status === "ACCEPTED");

        section("H. an email match never attaches Facebook to an account");

        const victimEmail = `${tok("victim")}@mail.test`;
        const victim = (await db.query(
            `INSERT INTO users (username, email, password_hash, rating) VALUES ($1, $2, 'x', 1000) RETURNING id`,
            [tok("victim"), victimEmail])).rows[0];
        people.set("c-mallory", { profile: { id: "6666", name: "Mallory", email: victimEmail.toUpperCase() }, friends: [] });
        const mal = await signInAs("c-mallory");
        check("H1 same email (any case): ?fb=email_exists and no session",
            fbWord(mal) === "email_exists" && !hasSession(mal));
        check("H2 the existing account is untouched",
            (await db.query("SELECT facebook_id FROM users WHERE id = $1", [victim.id])).rows[0].facebook_id === null);

        section("I. connecting Facebook to an existing account");

        const session = await AuthService.issueSession(victim.id);
        const jar = `refreshToken=${session.refreshToken}`;
        people.set("c-real", { profile: { id: "7777", name: "Vic", email: victimEmail }, friends: ["1001"] });

        const noSession = await signInAs("c-real", { link: true });
        check("I1 without this account's session cookie: refused (expired)", fbWord(noSession) === "expired");

        const linked = await signInAs("c-real", { link: true, cookie: jar });
        check("I2 with it: ?fb=linked, a fresh session, Facebook connected",
            fbWord(linked) === "linked" && hasSession(linked) &&
            (await db.query("SELECT facebook_id FROM users WHERE id = $1", [victim.id])).rows[0].facebook_id === "7777");
        check("I3 and Facebook friends who play were added",
            (await FriendshipService.list(db, victim.id)).friends.some((f) => f.id === ann.id));

        const takenBack = await signInAs("c-ann", { link: true, cookie: jar });
        check("I4 a Facebook account already on another player cannot be connected",
            fbWord(takenBack) === "already_linked" || fbWord(takenBack) === "taken", takenBack.location);

        const loggedOut = await db.query("UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 RETURNING id", [victim.id]);
        const revoked = await signInAs("c-real", { link: true, cookie: jar });
        check("I5 a revoked session cannot start a link", loggedOut.rows.length > 0 && fbWord(revoked) === "expired");

    } finally {
        await new Promise((resolve) => server.close(resolve));
        await db.end();
    }

});

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;

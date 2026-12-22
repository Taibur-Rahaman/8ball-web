import { readFile } from "node:fs/promises";

import {
    REFRESH_COOKIE,
    CSRF_COOKIE,
    CSRF_HEADER,
    REFRESH_COOKIE_PATH,
    useSecureCookies,
    sameSitePolicy,
    refreshCookieOptions,
    csrfCookieOptions,
    serializeCookie,
    parseCookies,
    sessionCookies,
    clearSessionCookies
} from "../config/cookies.js";

import {
    evaluateCsrf,
    generateCsrfToken,
    safeEqual,
    originOf,
    SAFE_METHODS
} from "../middleware/csrf.js";

// ============================================================
// AUTHENTICATION COOKIE SECURITY
// ============================================================
//
// Phase 6N. The refresh token was a 30-day credential sitting in
// localStorage, readable by any script on the page. It now lives
// in an HttpOnly cookie, which fixes the XSS exposure and
// introduces a CSRF exposure - so both halves are tested here.
//
// ---- TOPOLOGY ----
// SAME-ORIGIN, confirmed rather than assumed: a reverse proxy
// serves the frontend and proxies /api on one origin. That makes
// SameSite=Strict correct. Development is localhost:5173 ->
// localhost:3000, a different origin but the SAME SITE, so the
// identical policy applies in both.
//
// Sections A-D run the real functions. E-H are structural, over
// the real sources, for wiring that lives in files a test cannot
// import.
//
// Run: node server/tests/AuthCookieSecurityTest.js

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const read = (relative) => readFile(
    new URL(relative, import.meta.url), "utf8");

// CP353: "//" lines are removed BEFORE "/* */" blocks, not after.
// Reversed, a glob path inside a line comment - server.js:3002 has
// "// server/game/* is inside PHYSICS-TEXT-DIGEST scope" - opens a
// false block comment and deletes 837 lines of server.js before any
// assertion reads it. The NEGATIVE checks in this file are the ones
// that matter: a "does NOT appear" claim over a truncated source
// passes because its subject was deleted. See CP352 for the proof.
// Caveat: this does not handle a "/*" inside a string literal.
const executable = (source) => source
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n")
    .replace(/\/\*[\s\S]*?\*\//g, "");

const prod = (extra = {}) =>
    ({ NODE_ENV: "production", ...extra });

const dev = (extra = {}) =>
    ({ NODE_ENV: "development", ...extra });

/** Attributes of a Set-Cookie string, lowercased keys. */
function attributesOf(setCookie) {

    const out = {};

    const parts = setCookie.split(";").map((p) => p.trim());

    out.__pair = parts[0];

    for (const part of parts.slice(1)) {

        const index = part.indexOf("=");

        if (index === -1) {
            out[part.toLowerCase()] = true;
        } else {
            out[part.slice(0, index).toLowerCase()] =
                part.slice(index + 1);
        }

    }

    return out;

}

console.log("\nAUTHENTICATION COOKIE SECURITY\n");

// ============================================================
section("A. the refresh cookie");
// ============================================================

{
    const [refresh] = sessionCookies({
        refreshToken: "the-refresh-value",
        csrfToken: "the-csrf-value",
        env: prod()
    });

    const attrs = attributesOf(refresh);

    check("A1 the refresh cookie exists and carries the token",
        attrs.__pair === `${REFRESH_COOKIE}=the-refresh-value`,
        attrs.__pair);

    check("A2 it is HttpOnly",
        attrs.httponly === true,
        "this is what puts it out of JavaScript's reach");

    check("A3 it is Secure in production",
        attrs.secure === true);

    check("A4 it is SameSite=Strict",
        attrs.samesite === "Strict",
        "the topology is same-origin, so Strict is correct");

    check("A5 its Path is narrowed to the auth routes",
        attrs.path === REFRESH_COOKIE_PATH &&
        REFRESH_COOKIE_PATH === "/api/auth",
        "never attached to a wallet, match or tournament call");

    // Persistent login (2026-12-23): 365 days, rotating on
    // every refresh, under Chrome's 400-day cookie cap.
    check("A6 its lifetime matches the refresh TTL",
        Number(attrs["max-age"]) === 365 * 24 * 60 * 60,
        attrs["max-age"]);

    check("A7 a custom TTL is honoured",
        refreshCookieOptions({
            env: prod({ REFRESH_TOKEN_TTL_DAYS: "7" })
        }).maxAge === 7 * 24 * 60 * 60);
}

{
    // Development: everything the same EXCEPT Secure.
    const [refresh] = sessionCookies({
        refreshToken: "v", csrfToken: "c", env: dev()
    });

    const attrs = attributesOf(refresh);

    check("A8 it is NOT Secure in development",
        attrs.secure === undefined,
        "a Secure cookie over plain http is silently dropped");

    check("A9 but it is still HttpOnly in development",
        attrs.httponly === true,
        "the XSS protection is not a production-only luxury");

    check("A10 and still SameSite=Strict",
        attrs.samesite === "Strict");

    check("A11 COOKIE_SECURE can force Secure on",
        useSecureCookies(dev({ COOKIE_SECURE: "1" })) === true);

    check("A12 COOKIE_SECURE can force it off",
        useSecureCookies(prod({ COOKIE_SECURE: "0" })) === false);
}

// ============================================================
section("B. the CSRF cookie");
// ============================================================

{
    const [, csrf] = sessionCookies({
        refreshToken: "r", csrfToken: "the-csrf-value",
        env: prod()
    });

    const attrs = attributesOf(csrf);

    check("B1 the CSRF cookie carries the token",
        attrs.__pair === `${CSRF_COOKIE}=the-csrf-value`);

    check("B2 it is deliberately NOT HttpOnly",
        attrs.httponly === undefined,
        "the client must read it to echo it back");

    check("B3 it is Secure in production",
        attrs.secure === true);

    check("B4 it is SameSite=Strict too",
        attrs.samesite === "Strict");

    check("B5 it is readable from every path",
        attrs.path === "/",
        "the client reads it before calling /api/auth");

    check("B6 it is not the refresh token",
        !csrf.includes("r=") || attrs.__pair.startsWith(CSRF_COOKIE),
        "two separate values, two separate cookies");
}

// ============================================================
section("C. SameSite policy and its guard rail");
// ============================================================

{
    check("C1 Strict is the default",
        sameSitePolicy({}) === "Strict" &&
        sameSitePolicy(prod()) === "Strict");

    check("C2 Lax can be selected",
        sameSitePolicy(dev({ COOKIE_SAMESITE: "lax" })) === "Lax");

    check("C3 None requires Secure, and says so",
        (() => {
            try {
                sameSitePolicy(dev({ COOKIE_SAMESITE: "none" }));
                return false;
            } catch (error) {
                return /requires Secure/.test(error.message);
            }
        })(),
        "browsers drop SameSite=None without Secure");

    check("C4 None is allowed once Secure is on",
        sameSitePolicy(prod({
            COOKIE_SAMESITE: "none", COOKIE_SECURE: "1"
        })) === "None");

    check("C5 an unknown value falls back to Strict",
        sameSitePolicy(prod({ COOKIE_SAMESITE: "banana" }))
            === "Strict",
        "fail closed, never to None");
}

// ============================================================
section("D. serialization, parsing and clearing");
// ============================================================

{
    check("D1 values are percent-encoded",
        serializeCookie("a", "x y;z", { path: "/" })
            .startsWith("a=x%20y%3Bz"),
        "an unescaped ; would forge a second attribute");

    check("D2 an unsafe cookie name is refused",
        (() => {
            try {
                serializeCookie("a b", "v");
                return false;
            } catch {
                return true;
            }
        })());

    check("D3 Max-Age=0 is emitted, not dropped as falsy",
        serializeCookie("a", "", { maxAge: 0 })
            .includes("Max-Age=0"),
        "0 is how a cookie is deleted");

    const parsed = parseCookies(
        `${REFRESH_COOKIE}=abc; ${CSRF_COOKIE}=def; other=1`);

    check("D4 cookies round-trip",
        parsed[REFRESH_COOKIE] === "abc" &&
        parsed[CSRF_COOKIE] === "def");

    check("D5 a malformed pair does not break parsing",
        (() => {
            const p = parseCookies(
                `broken; ${CSRF_COOKIE}=def; =nameless`);
            return p[CSRF_COOKIE] === "def";
        })(),
        "one bad unrelated cookie must not break auth");

    check("D6 an absent header parses to nothing",
        Object.keys(parseCookies(undefined)).length === 0 &&
        Object.keys(parseCookies("")).length === 0);

    // ---- clearing ----
    const cleared = clearSessionCookies({ env: prod() });

    const clearedRefresh = attributesOf(cleared[0]);

    check("D7 logout clears the refresh cookie",
        clearedRefresh.__pair === `${REFRESH_COOKIE}=` &&
        Number(clearedRefresh["max-age"]) === 0);

    check("D8 the clear uses the SAME Path",
        clearedRefresh.path === REFRESH_COOKIE_PATH,
        "a browser matches name AND path; a mismatched clear " +
        "silently leaves the user logged in");

    check("D9 the clear keeps HttpOnly and SameSite",
        clearedRefresh.httponly === true &&
        clearedRefresh.samesite === "Strict");

    check("D10 the CSRF cookie is cleared too",
        Number(attributesOf(cleared[1])["max-age"]) === 0 &&
        attributesOf(cleared[1]).path === "/");
}

// ============================================================
section("E. CSRF enforcement");
// ============================================================

{
    const token = "a".repeat(64);

    const allowed = prod({
        ALLOWED_ORIGINS: "https://example.com"
    });

    const valid = {
        method: "POST",
        origin: "https://example.com",
        cookieHeader: `${CSRF_COOKIE}=${token}`,
        headerToken: token
    };

    check("E1 a valid double-submit passes",
        evaluateCsrf(valid, allowed).ok === true);

    check("E2 a missing header is REFUSED",
        evaluateCsrf({ ...valid, headerToken: undefined }, allowed)
            .ok === false,
        "this is the layer a cross-site form cannot satisfy");

    check("E3 a missing cookie is REFUSED",
        evaluateCsrf({ ...valid, cookieHeader: "" }, allowed)
            .ok === false);

    check("E4 a mismatched token is REFUSED",
        evaluateCsrf({
            ...valid, headerToken: "b".repeat(64)
        }, allowed).ok === false);

    check("E5 a token of the wrong length is REFUSED",
        evaluateCsrf({ ...valid, headerToken: "short" }, allowed)
            .ok === false);

    check("E6 a foreign Origin is REFUSED even with both tokens",
        evaluateCsrf({
            ...valid, origin: "https://evil.example"
        }, allowed).ok === false,
        "the origin allowlist is an independent layer");

    check("E8 safe methods are exempt",
        SAFE_METHODS.every((m) =>
            evaluateCsrf({ method: m }, allowed).ok === true),
        "GET/HEAD/OPTIONS change nothing");

    check("E9 a request with no Origin at all still needs tokens",
        evaluateCsrf({
            method: "POST",
            cookieHeader: `${CSRF_COOKIE}=${token}`,
            headerToken: token
        }, allowed).ok === true &&
        evaluateCsrf({ method: "POST" }, allowed).ok === false,
        "non-browser callers cannot be CSRF'd, but still " +
        "double-submit");

    check("E10 Referer is used when Origin is absent",
        evaluateCsrf({
            method: "POST",
            referer: "https://evil.example/attack.html",
            cookieHeader: `${CSRF_COOKIE}=${token}`,
            headerToken: token
        }, allowed).ok === false);

    check("E11 localhost is accepted in development",
        evaluateCsrf({
            method: "POST",
            origin: "http://localhost:5173",
            cookieHeader: `${CSRF_COOKIE}=${token}`,
            headerToken: token
        }, dev()).ok === true);

    check("E12 localhost is REFUSED in production",
        evaluateCsrf({
            method: "POST",
            origin: "http://localhost:5173",
            cookieHeader: `${CSRF_COOKIE}=${token}`,
            headerToken: token
        }, allowed).ok === false,
        "the 6L origin policy still governs");
}

{
    check("E13 tokens are unguessable and unique",
        (() => {
            const seen = new Set();
            for (let i = 0; i < 200; i += 1) {
                const t = generateCsrfToken();
                if (t.length !== 64 || seen.has(t)) {
                    return false;
                }
                seen.add(t);
            }
            return true;
        })(),
        "32 random bytes, hex");

    check("E14 comparison is length-safe",
        safeEqual("abc", "abcd") === false &&
        safeEqual("", "") === false &&
        safeEqual(null, null) === false);

    check("E15 equal values compare equal",
        safeEqual("abcd", "abcd") === true);

    check("E16 originOf extracts an origin",
        originOf("https://x.example/a/b?c=1") ===
        "https://x.example" &&
        originOf("nonsense") === null);
}

{
    // The middleware returns a code, never the reason it chose.
    // Telling a caller WHICH of the three layers refused them is
    // a free hint for probing the defence.
    const csrfSrc = executable(
        await read("../middleware/csrf.js"));

    check("E17 the 403 body carries a code only",
        /error: \{ code: "CSRF_FAILED" \}/.test(csrfSrc));

    check("E18 the specific reason is logged, not returned",
        /console\.warn\([\s\S]{0,120}outcome\.reason/
            .test(csrfSrc) &&
        !/reason: outcome\.reason|json\([\s\S]{0,80}reason/
            .test(csrfSrc));

    check("E19 the origin check reuses the 6L allowlist",
        /isOriginAllowed/.test(csrfSrc),
        "one definition of who may talk to us, not two");
}

// ============================================================
section("F. the wiring");
// ============================================================

{
    const controller = executable(
        await read("../controllers/AuthController.js"));

    const routes = executable(
        await read("../routes/auth.routes.js"));

    check("F1 no handler spreads the service result any more",
        !/\.\.\.result/.test(controller),
        "that spread is what leaked the refresh token");

    check("F2 the refresh token is destructured OUT of the body",
        /const \{ refreshToken, \.\.\.safe \} = result/
            .test(controller));

    check("F3 only the stripped object is sent",
        /\.\.\.safe\n/.test(controller) &&
        !/refreshToken,\s*\n\s*\.\.\.safe/.test(controller));

    check("F4 the refresh token is read from the COOKIE",
        /cookies\[REFRESH_COOKIE\]/.test(controller));

    check("F5 it is never read from the request body",
        !/req\.body[\s\S]{0,60}refreshToken/.test(controller),
        "a body fallback would mean it still lived in JS");

    // Call sites only. `function sendSession(res, ...)` matches
    // the same pattern, so the definition is excluded rather
    // than counted as a fourth caller.
    const sendSessionCalls =
        (controller.match(/return sendSession\(res/g) || []).length;

    check("F6 register, login and refresh all set the cookies",
        sendSessionCalls === 3, String(sendSessionCalls));

    // Measured INSIDE the logout method. A file-wide indexOf
    // finds the IMPORT of clearSessionCookies at the top and
    // compares that instead - which would pass for the wrong
    // reason, or fail for one.
    const logoutBody = controller.slice(
        controller.indexOf("static async logout(req, res)"),
        controller.indexOf("static async logoutAll"));

    check("F7 logout revokes BEFORE clearing",
        logoutBody.indexOf("AuthService.logout(") > -1 &&
        logoutBody.indexOf("AuthService.logout(") <
        logoutBody.indexOf("clearSessionCookies"),
        "a cleared cookie with a live row would look logged out " +
        "while remaining usable by anyone holding the token");

    check("F8 logout clears the cookies",
        /logout\(req, res\)[\s\S]{0,600}clearSessionCookies/
            .test(controller));

    check("F9 logout-all clears them too",
        /logoutAll\(req, res\)[\s\S]{0,400}clearSessionCookies/
            .test(controller));

    // ---- routes ----
    check("F10 refresh is CSRF protected",
        /router\.post\("\/refresh", requireCsrf\(\)/.test(routes));

    check("F11 logout is CSRF protected",
        /router\.post\("\/logout", requireCsrf\(\)/.test(routes));

    check("F12 logout-all is CSRF protected",
        /"\/logout-all",\s*\n\s*requireCsrf\(\)/.test(routes));

    // 2026-12-08: the login route gained the per-account
    // wrong-password throttle in front of it. Still no CSRF check.
    check("F13 login is NOT CSRF protected",
        /router\.post\("\/login", loginThrottle, AuthController\.login\)/
            .test(routes) &&
        !/router\.post\("\/login",[^;]*requireCsrf/.test(routes),
        "there is no cookie to double-submit before a session");

    check("F14 register is NOT CSRF protected",
        /router\.post\("\/register", AuthController\.register\)/
            .test(routes));

    check("F15 logout-all still requires a bearer token",
        /requireCsrf\(\),\s*\n\s*authenticate/.test(routes),
        "CSRF is added to authentication, not instead of it");
}

// ============================================================
section("G. rotation and revocation are untouched");
// ============================================================

{
    const service = executable(
        await read("../services/AuthService.js"));

    check("G1 refresh tokens are stored hashed",
        /_hashToken/.test(service));

    check("G2 a rotated token goes through the policy decision",
        /refreshDecision\(\{/.test(service) &&
        /decision === "reuse"/.test(service));

    check("G3 rotation happens under a row lock",
        /FOR UPDATE/.test(service));

    check("G4 logout revokes by hash, whole rotation chain",
        /token_hash = \$1/.test(service) &&
        /WITH RECURSIVE chain/.test(service));

    check("G5 logout-all revokes every session",
        /static async logoutAll/.test(service));

    check("G6 the TTL is unchanged",
        /REFRESH_TOKEN_TTL_DAYS/.test(
            await read("../config/auth.js")));

}

{
    const server = executable(await read("../server.js"));

    check("G8 the socket handshake reads a bearer token",
        /socket\.handshake\.auth\?\.token/.test(server));

    check("G9 the socket does NOT read the refresh cookie",
        !/handshake[\s\S]{0,200}cookie/i.test(server),
        "the socket must not depend on an HttpOnly cookie");

    check("G10 the socket verifies and pins a user id",
        /socket\.data\.userId = payload\.sub/.test(server));

    check("G11 CORS still runs with credentials",
        /credentials: true/.test(server),
        "required for the cookie to travel in development");

    check("G12 the 6L origin policy is intact",
        /return isOriginAllowed\(origin\)/.test(server));
}

// ============================================================
section("H. the client cannot reach the refresh token");
// ============================================================

{
    const client = executable(
        await read("../../src/network/AuthClient.js"));

    check("H1 the refreshToken getter returns null, always",
        /static get refreshToken\(\) \{\s*\n\s*return null;/
            .test(client),
        "a tombstone, so the guarantee is assertable");

    check("H2 nothing writes a refresh token to localStorage",
        !/localStorage\.setItem\(\s*\n?\s*"refreshToken"/
            .test(client));

    check("H3 the only mention is the legacy purge",
        (client.match(
            /localStorage\.removeItem\("refreshToken"\)/g) || [])
            .length === 2,
        "logout() and purgeLegacyStorage()");

    check("H4 no refresh token is sent in a request body",
        !/refreshToken: token|\{ refreshToken \}/.test(client));

    check("H5 auth requests include credentials",
        /credentials: "include"/.test(client));

    check("H6 the CSRF header is echoed",
        /headers\["X-CSRF-Token"\] = csrf/.test(client));

    check("H7 the session signal is the CSRF cookie",
        /static get hasSession\(\)[\s\S]{0,120}_csrfToken\(\)/
            .test(client));

    check("H8 a legacy token is purged on boot",
        /purgeLegacyStorage/.test(executable(
            await read("../../src/game3d/main3d.js"))));

    check("H9 _store no longer demands a refresh token",
        !/!result\.refreshToken/.test(client));

    // ---- THE STRUCTURAL GUARD ----
    //
    // The whole point of the phase, pinned so it cannot be
    // undone by a well-meaning future edit.
    const anyWrite =
        /localStorage\.setItem\([^)]*refreshToken/i.test(client) ||
        /sessionStorage[\s\S]{0,40}refreshToken/i.test(client);

    check("H10 GUARD: no storage API is ever given the token",
        anyWrite === false,
        "reintroducing this would restore the exact XSS " +
        "exposure Phase 6N removed");
}

{
    // The guard, applied repository-wide rather than to one file.
    const files = [
        "../../src/network/AuthClient.js",
        "../../src/network/NetworkManager.js",
        "../../src/network/apiConfig.js",
        "../../src/game3d/main3d.js",
        "../../src/game3d/ui/AppShell.js",
        "../../src/game3d/ui/LoginView.js"
    ];

    let offenders = [];

    for (const file of files) {

        const src = executable(await read(file));

        if (/(localStorage|sessionStorage)\.setItem\([^)]*refresh/i
            .test(src)) {
            offenders.push(file);
        }

    }

    check("H11 GUARD: no client file stores a refresh token",
        offenders.length === 0,
        JSON.stringify(offenders));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;

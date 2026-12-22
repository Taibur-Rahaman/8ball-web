// ============================================================
// PERSISTENT SESSION (Sir, 2026-12-23)
// ============================================================
//
// Once logged in, never log the player out until they log out
// themselves. Only manual logout, password reset/change, or
// admin suspension/revocation ends a session.
//
// Asserted here without a database:
//   - the refresh TTL/cookie lifetime is 365 days (rotating on
//     every refresh, under Chrome's 400-day cookie cap)
//   - the rotation policy: live token rotates; a just-rotated
//     token inside the grace window (two tabs / lost response)
//     is NOT a replay; replay after grace or after the chain
//     was revoked nukes the family; a plain revoked token
//     (logout/reset/admin) is refused without nuking others
//   - structural wiring: hashed DB-backed tokens (survive
//     restart/deploy), logout revokes the chain + clears
//     cookies, password reset revokes every session, refresh
//     refuses suspended accounts, no idle timeout in auth.
//
// Run: node server/tests/PersistentSessionTest.js

import { readFile } from "node:fs/promises";

import {
    refreshDecision,
    ROTATION_GRACE_MS
} from "../services/refreshTokenPolicy.js";
import {
    refreshCookieOptions,
    csrfCookieOptions
} from "../config/cookies.js";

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

const executable = (source) => source
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n")
    .replace(/\/\*[\s\S]*?\*\//g, "");

console.log("\nPERSISTENT SESSION\n");

const NOW = Date.parse("2026-12-23T00:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

section("A. lifetime: a year, rotating, under the browser cap");

{
    const prod = { NODE_ENV: "production" };
    const refresh = refreshCookieOptions({ env: prod });
    const csrf = csrfCookieOptions({ env: prod });

    check("A1 refresh cookie lives 365 days",
        refresh.maxAge === 365 * 24 * 60 * 60,
        String(refresh.maxAge));

    check("A2 under Chrome's 400-day Max-Age cap",
        refresh.maxAge < 400 * 24 * 60 * 60);

    check("A3 CSRF cookie matches, so the session signal " +
        "never dies first",
        csrf.maxAge === refresh.maxAge);

    check("A4 HttpOnly + Secure + SameSite=Strict in production",
        refresh.httpOnly === true &&
        refresh.secure === true &&
        refresh.sameSite === "Strict");

    const config = await read("../config/auth.js");

    check("A5 server default TTL is 365 days",
        /REFRESH_TOKEN_TTL_DAYS \|\| 365/.test(config));

    check("A6 access token stays short (15m) - persistence " +
        "is the refresh layer's job",
        /ACCESS_TOKEN_TTL \|\| "15m"/.test(config));
}

section("B. rotation policy");

{
    const live = {
        expires_at: new Date(NOW + 365 * DAY),
        revoked_at: null,
        rotated_to: null
    };

    check("B1 live token rotates (ok)",
        refreshDecision({ stored: live, now: NOW }) === "ok");

    check("B2 a token a year old but unexpired still rotates",
        refreshDecision({
            stored: {
                ...live,
                expires_at: new Date(NOW + DAY)
            },
            now: NOW
        }) === "ok");

    check("B3 expired token is expired",
        refreshDecision({
            stored: {
                ...live,
                expires_at: new Date(NOW - DAY)
            },
            now: NOW
        }) === "expired");

    const rotated = {
        expires_at: new Date(NOW + 364 * DAY),
        revoked_at: new Date(NOW - 5000),
        rotated_to: "next-id"
    };
    const tailLive = {
        expires_at: new Date(NOW + 365 * DAY),
        revoked_at: null,
        rotated_to: null
    };

    check("B4 just-rotated + live chain = grace (two tabs / " +
        "lost response, nobody logged out)",
        refreshDecision({
            stored: rotated,
            chainTail: tailLive,
            now: NOW
        }) === "grace");

    check("B5 rotated long ago = reuse (family revoked)",
        refreshDecision({
            stored: {
                ...rotated,
                revoked_at: new Date(
                    NOW - ROTATION_GRACE_MS - 1000)
            },
            chainTail: tailLive,
            now: NOW
        }) === "reuse");

    check("B6 rotated but chain revoked (logout/reset/admin) " +
        "= reuse, never resurrect",
        refreshDecision({
            stored: rotated,
            chainTail: {
                ...tailLive,
                revoked_at: new Date(NOW - 1000)
            },
            now: NOW
        }) === "reuse");

    check("B7 plain revoked token (manual logout) is refused " +
        "without nuking other sessions",
        refreshDecision({
            stored: {
                ...live,
                revoked_at: new Date(NOW - DAY)
            },
            now: NOW
        }) === "revoked");

    check("B8 grace window is short (<= 60s)",
        ROTATION_GRACE_MS <= 60000);
}

section("C. wiring: what ends a session, and only that");

{
    const service = executable(
        await read("../services/AuthService.js"));
    const controller = executable(
        await read("../controllers/AuthController.js"));
    const recovery = executable(
        await read("../services/AccountRecoveryService.js"));
    const client = executable(
        await read("../../src/network/AuthClient.js"));

    check("C1 refresh tokens are DB-backed and hashed " +
        "(survive restart/deploy, no in-memory sessions)",
        /INSERT INTO refresh_tokens/.test(service) &&
        /_hashToken\(token\)/.test(service));

    check("C2 every refresh issues a fresh-TTL token " +
        "(sliding persistence)",
        /_issueRefreshToken\(\s*client,\s*user\.id/.test(service) &&
        /expiresIn: `\$\{REFRESH_TOKEN_TTL_DAYS\}d`/.test(service));

    check("C3 manual logout revokes the whole rotation chain",
        /WITH RECURSIVE chain/.test(service) &&
        /token_hash = \$1/.test(service));

    check("C4 logout endpoint clears the session cookies",
        /clearSessionCookies/.test(controller));

    check("C5 password reset revokes every refresh token",
        /UPDATE refresh_tokens SET revoked_at = \$2\s*\n?\s*WHERE user_id = \$1 AND revoked_at IS NULL/
            .test(recovery));

    check("C6 refresh refuses a suspended account (admin " +
        "revocation ends the session)",
        /user\.status && user\.status !== "ACTIVE"/
            .test(service));

    check("C7 logout-all exists (admin/user revocation)",
        /static async logoutAll/.test(service));

    check("C8 no idle timeout anywhere in the auth path",
        !/idle/i.test(service) && !/idle/i.test(client));

    check("C9 client never clears the session on a transient " +
        "failure (offline/deploy 5xx/429)",
        /isTransientAuthError/.test(client) &&
        /_onAutoRefreshFailure/.test(client));

    check("C10 manual logout revokes server-side and marks " +
        "the browser signed out",
        /manualLogout/.test(client) &&
        /\/auth\/logout/.test(client) &&
        /SIGNED_OUT_KEY/.test(client));
}

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);

import { loadEnvFile } from "./loadEnvFile.js";

loadEnvFile();

// ============================================================
// AUTH CONFIGURATION
// ============================================================
//
// Fail fast and loudly on missing secrets. A server that silently
// falls back to a default signing key is worse than one that
// refuses to boot: every token it ever issued would be forgeable
// by anyone who read the source.

function required(name) {

    const value = process.env[name];

    if (!value || value.trim() === "") {

        throw new Error(
            `Missing required environment variable: ${name}. ` +
            `Generate one with: ` +
            `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`
        );

    }

    return value;

}

export const ACCESS_TOKEN_SECRET =
    required("ACCESS_TOKEN_SECRET");

export const REFRESH_TOKEN_SECRET =
    required("REFRESH_TOKEN_SECRET");

// Access tokens are deliberately short-lived. They cannot be
// revoked before expiry, so the window in which a stolen one is
// useful should stay small. Revocation happens at the refresh
// layer, which is database-backed.
export const ACCESS_TOKEN_TTL =
    process.env.ACCESS_TOKEN_TTL || "15m";

// Persistent login (Sir, 2026-12-23): once logged in, a player
// stays logged in until they log out themselves. The refresh
// token therefore lives 365 days and ROTATES on every refresh,
// each rotation starting a fresh 365 days - so opening the game
// at least once a year keeps the session alive indefinitely.
// Only manual logout, password reset/change, or admin
// suspension/revocation ends it. 365 also stays under Chrome's
// 400-day cookie Max-Age cap (a longer cookie would be silently
// truncated by the browser). Sessions live in the database
// (refresh_tokens, hashed), so they survive server restarts
// and deploys. NOTE: an explicit REFRESH_TOKEN_TTL_DAYS in the
// deployment .env overrides this default - set it to 365 there.
export const REFRESH_TOKEN_TTL_DAYS =
    Number(process.env.REFRESH_TOKEN_TTL_DAYS || 365);

export const BCRYPT_ROUNDS =
    Number(process.env.BCRYPT_ROUNDS || 12);

export const TOKEN_ISSUER = "8ball-platform";

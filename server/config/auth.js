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

export const REFRESH_TOKEN_TTL_DAYS =
    Number(process.env.REFRESH_TOKEN_TTL_DAYS || 30);

export const BCRYPT_ROUNDS =
    Number(process.env.BCRYPT_ROUNDS || 12);

export const TOKEN_ISSUER = "8ball-platform";

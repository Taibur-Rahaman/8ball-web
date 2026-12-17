// Grant or revoke PLATFORM_ADMIN for the admin panel.
//
//   node scripts/grant-admin.mjs --user <username|email|uuid>
//   node scripts/grant-admin.mjs --user <...> --revoke
//   node scripts/grant-admin.mjs --list
//
// Runs with database credentials from .env. There is no HTTP route
// that grants this; that is the point.
import "dotenv/config";
import pool from "../server/config/database.js";
import { PLATFORM_ADMIN } from "../server/auth/PlatformAdminAuthority.js";

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseArgs(argv) {
    const args = { user: null, revoke: false, list: false };
    for (let i = 0; i < argv.length; i += 1) {
        if (argv[i] === "--revoke") args.revoke = true;
        else if (argv[i] === "--list") args.list = true;
        else if (argv[i] === "--user") { args.user = argv[i + 1]; i += 1; }
    }
    return args;
}

async function findUser(db, needle) {
    const byId = UUID_SHAPE.test(needle);
    const { rows } = await db.query(
        byId
            ? `SELECT id, username, email, status, email_verified_at, google_id FROM users WHERE id = $1`
            : `SELECT id, username, email, status, email_verified_at, google_id FROM users
                WHERE LOWER(username) = LOWER($1)
                   OR LOWER(email) = LOWER($1)
                LIMIT 1`,
        [needle]
    );
    return rows[0] || null;
}

async function main() {
    const args = parseArgs(process.argv.slice(2));

    if (args.list) {
        const { rows } = await pool.query(
            `SELECT u.username, u.email, ua.granted_at
               FROM user_authorities ua
               JOIN users u ON u.id = ua.user_id
              WHERE ua.authority = $1 AND ua.revoked_at IS NULL
              ORDER BY ua.granted_at`,
            [PLATFORM_ADMIN]
        );
        if (rows.length === 0) console.log("No platform admins.");
        for (const r of rows) {
            console.log(`${r.username}  ${r.email}  since ${r.granted_at.toISOString()}`);
        }
        return;
    }

    if (!args.user) {
        console.error("Usage: node scripts/grant-admin.mjs --user <username|email|uuid> [--revoke] | --list");
        process.exitCode = 1;
        return;
    }

    const user = await findUser(pool, args.user);
    if (!user) {
        console.error(`No user matches "${args.user}" in database "${process.env.DB_NAME || "(DB_NAME unset)"}".`);
        const { rows } = await pool.query(
            `SELECT username, email, status, created_at
               FROM users ORDER BY created_at DESC LIMIT 25`);
        if (rows.length === 0) {
            console.error("This database has no accounts yet. Register in the game first " +
                "(npm run server + npm run dev, then sign up), then run this again.");
        } else {
            console.error("Accounts in this database (newest first) - pass the username or email:");
            for (const r of rows) {
                console.error(`  ${r.username.padEnd(20)} ${r.email.padEnd(36)} ${r.status}`);
            }
        }
        process.exitCode = 1;
        return;
    }

    if (args.revoke) {
        const { rowCount } = await pool.query(
            `UPDATE user_authorities
                SET revoked_at = now(), revoked_reason = 'grant-admin --revoke'
              WHERE user_id = $1 AND authority = $2 AND revoked_at IS NULL`,
            [user.id, PLATFORM_ADMIN]
        );
        console.log(rowCount
            ? `Revoked PLATFORM_ADMIN from ${user.username}.`
            : `${user.username} was not a platform admin.`);
        return;
    }

    try {
        // granted_by NULL: a command-line bootstrap grant has no
        // granting operator, the same convention as
        // grant-operator-authority.mjs (which refuses self-grants).
        await pool.query(
            `INSERT INTO user_authorities (user_id, authority, granted_by)
             VALUES ($1, $2, NULL)`,
            [user.id, PLATFORM_ADMIN]
        );
        console.log(`Granted PLATFORM_ADMIN to ${user.username} (${user.email}).`);
        const base = (process.env.APP_PUBLIC_URL || "").replace(/\/+$/, "");
        console.log("Open " + (base ? `${base}/admin/` : "/admin/ on the game site") +
            " and sign in with that account" +
            (user.google_id ? " (Google is linked to it)" : "") +
            ". If its password is unknown and mail is not " +
            "configured, run: node scripts/set-password.mjs " +
            `--user ${user.email}`);
    } catch (error) {
        if (error.code === "23505") {
            console.log(`${user.username} is already a platform admin.`);
        } else if (error.code === "23514" &&
                   error.constraint === "user_authorities_authority_check") {
            console.error("The database does not know PLATFORM_ADMIN yet. Run: npm run migrate");
            process.exitCode = 1;
        } else {
            throw error;
        }
    }
}

main()
    .catch((error) => { console.error(error); process.exitCode = 1; })
    .finally(() => pool.end());

import bcrypt from "bcryptjs";

import pool from "../server/config/database.js";
import { BCRYPT_ROUNDS } from "../server/config/auth.js";

// ============================================================
// DEV USER SEED
// ============================================================
//
//   npm run seed
//
// Creates users rows for the two UUIDs already used throughout
// the paid-matchmaking testing. This matters because the
// database already holds 17 escrows, 15 match_players, 2 wallets
// and 23 wallet_transactions keyed to these ids, all created
// before a users table existed. Inserting these exact ids keeps
// that history coherent instead of orphaning it.
//
// Idempotent: re-running updates the password hash and leaves
// everything else alone.
//
// DEV ONLY. These are known credentials - never run this against
// anything reachable from outside localhost.

const DEV_PASSWORD = "testpass123";

const USERS = [
    {
        id: "550e8400-e29b-41d4-a716-446655440000",
        username: "playerA",
        email: "playera@test.local"
    },
    {
        id: "550e8400-e29b-41d4-a716-446655440002",
        username: "playerB",
        email: "playerb@test.local"
    }
];

async function run() {

    const passwordHash = await bcrypt.hash(
        DEV_PASSWORD,
        BCRYPT_ROUNDS
    );

    for (const user of USERS) {

        await pool.query(
            `
            INSERT INTO users (
                id,
                username,
                email,
                password_hash,
                level,
                exp,
                rating,
                status,
                created_at,
                updated_at
            )
            VALUES ($1, $2, $3, $4, 1, 0, 1000, 'ACTIVE', NOW(), NOW())
            ON CONFLICT (id) DO UPDATE
            SET password_hash = EXCLUDED.password_hash,
                updated_at = NOW()
            `,
            [
                user.id,
                user.username,
                user.email,
                passwordHash
            ]
        );

        // Wallets already exist for these ids from the earlier
        // testing, so this only fills a gap if one is missing.
        await pool.query(
            `
            INSERT INTO wallets (user_id, currency)
            VALUES ($1, 'USDT')
            ON CONFLICT DO NOTHING
            `,
            [user.id]
        );

        const wallet = await pool.query(
            `
            SELECT available_balance, locked_balance
            FROM wallets
            WHERE user_id = $1
            `,
            [user.id]
        );

        const balances = wallet.rows[0] || {
            available_balance: 0,
            locked_balance: 0
        };

        console.log(
            `${user.username.padEnd(8)} ${user.id}  ` +
            `available=${balances.available_balance} ` +
            `locked=${balances.locked_balance}`
        );

    }

    console.log(
        `\nPassword for both: ${DEV_PASSWORD}`
    );

}

run()
    .then(() => pool.end())
    .catch((error) => {

        console.error(error.message);

        pool.end();

        process.exit(1);

    });

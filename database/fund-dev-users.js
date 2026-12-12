import pool from "../server/config/database.js";
import { readDeclaredNodeEnv } from "../server/config/environment.js";
import WalletService from "../server/services/WalletService.js";

// ============================================================
// DEV WALLET FUNDING
// ============================================================
//
//   npm run fund:dev
//   npm run fund:dev -- 25000000        (custom amount)
//
// Tops up the two seeded development wallets so matchmaking
// testing can continue after entry fees have locked the
// available balance.
//
// This does NOT implement a new accounting path. It calls
// WalletService.credit(), the same service the application uses
// for deposits, which already:
//   - runs inside a transaction
//   - takes SELECT ... FOR UPDATE on the wallet row
//   - updates available_balance ONLY, never locked_balance
//   - writes a wallet_transactions ledger entry
//
// It creates no escrows and touches no matches in any state.
//
// DEV ONLY. Guarded twice: environment, and a hard allowlist of
// the two seeded UUIDs. Any other id is refused.

// 1 USDT = 1,000,000 smallest units, matching the entry fees
// used throughout matchmaking (1000000 = 1 USDT).
const UNITS_PER_USDT = 1_000_000;

const DEFAULT_AMOUNT = 10_000_000; // 10 USDT

// Hard allowlist. Funding anything not in this list is a bug,
// not a configuration option.
const DEV_USER_IDS = Object.freeze([
    "550e8400-e29b-41d4-a716-446655440000",
    "550e8400-e29b-41d4-a716-446655440002"
]);

function assertDevEnvironment() {

    // CP534L: the server no longer applies NODE_ENV from .env, so a
    // .env declaring "production" would otherwise stop protecting
    // this script. Read the declaration directly: same decision as
    // before - shell first, then .env, then development.
    const env = process.env.NODE_ENV || readDeclaredNodeEnv() ||
        "development";

    const explicitlyAllowed =
        process.env.DEV_FUNDING === "true";

    const isDevLike =
        env === "development" || env === "test";

    if (!isDevLike && !explicitlyAllowed) {

        throw new Error(
            `Refusing to run: NODE_ENV is "${env}". ` +
            `Set NODE_ENV=development, or DEV_FUNDING=true ` +
            `to override deliberately.`
        );

    }

    return { env, explicitlyAllowed };

}

function assertAllowedUser(userId) {

    if (!DEV_USER_IDS.includes(userId)) {

        throw new Error(
            `Refusing to fund ${userId}: not a seeded ` +
            `development user.`
        );

    }

}

function parseAmount() {

    const raw =
        process.argv[2] ||
        process.env.DEV_FUNDING_AMOUNT;

    if (!raw) {
        return DEFAULT_AMOUNT;
    }

    const amount = Number(raw);

    if (!Number.isInteger(amount) || amount <= 0) {

        throw new Error(
            `Invalid amount "${raw}". Must be a positive ` +
            `integer in smallest units.`
        );

    }

    return amount;

}

function formatUsdt(units) {

    return (Number(units) / UNITS_PER_USDT).toFixed(6);

}

async function readWallet(userId) {

    const result = await pool.query(
        `
        SELECT available_balance, locked_balance
        FROM wallets
        WHERE user_id = $1
        `,
        [userId]
    );

    return result.rows[0] || null;

}

async function run() {

    const { env, explicitlyAllowed } =
        assertDevEnvironment();

    const amount = parseAmount();

    console.log(
        `Environment: NODE_ENV=${env}` +
        (explicitlyAllowed ? " (DEV_FUNDING=true)" : "")
    );

    console.log(
        `Crediting ${amount} units ` +
        `(${formatUsdt(amount)} USDT) to each dev user.\n`
    );

    for (const userId of DEV_USER_IDS) {

        assertAllowedUser(userId);

        const before = await readWallet(userId);

        if (!before) {

            console.error(
                `  ${userId}  SKIPPED - no wallet row. ` +
                `Run "npm run seed" first.`
            );

            continue;

        }

        // Reuses the application's deposit path. Locks the row,
        // credits available_balance, writes the ledger entry.
        await WalletService.credit(
            userId,
            amount,
            "DEPOSIT",
            null,
            "Development wallet top-up (fund-dev-users)."
        );

        const after = await readWallet(userId);

        console.log(`  ${userId}`);

        console.log(
            `    available: ${before.available_balance} -> ` +
            `${after.available_balance} ` +
            `(+${amount})`
        );

        console.log(
            `    locked:    ${before.locked_balance} -> ` +
            `${after.locked_balance} ` +
            `(unchanged)`
        );

        if (
            String(before.locked_balance) !==
            String(after.locked_balance)
        ) {

            throw new Error(
                `locked_balance changed for ${userId}. ` +
                `This should be impossible - investigate ` +
                `before continuing.`
            );

        }

        console.log("");

    }

    console.log("Done. No escrows or matches were touched.");

}

run()
    .then(() => pool.end())
    .catch((error) => {

        console.error(`\n${error.message}\n`);

        pool.end();

        process.exit(1);

    });

import pool from "../config/database.js";
import BonusWalletService from "./BonusWalletService.js";

/**
 * The ledger type a confirmed payout writes. CP180.2.
 *
 * Mirrors shared/constants/TransactionType.js:5 - see the note
 * beside settlePaidWithdrawal for why it is a literal here and
 * not an import.
 */
const WITHDRAW_LEDGER_TYPE = "WITHDRAW";

/**
 * Machine-readable identity for the two refusals
 * releaseLockedWithdrawal raises. CP180.5b.
 *
 * ---- WHY THESE THROWS NEEDED A CODE ----
 * They are conditions a CALLER must distinguish - a missing
 * wallet and a locked balance too small are different answers
 * with different HTTP statuses - and until now the only way to
 * tell them apart was the message text. Matching on prose is how
 * a reworded sentence silently becomes a 500, so the boundary
 * that maps them was blocked on this.
 *
 * Nothing else changed: same condition, same message, same
 * throw, same rollback, same arithmetic. Only identity was
 * added.
 *
 * The strings deliberately equal WITHDRAWAL_ERROR's in
 * WithdrawalService, because they name the same two outcomes and
 * a caller normalising between them should not have to translate.
 * They are restated rather than imported: WalletService imports
 * no payment module (WalletCreditTransactionTest N1/N2 pin its
 * imports: pool + BonusWalletService for the Step414 split),
 * and reaching into the payment layer from the money chokepoint
 * to obtain two strings would be a worse coupling than two lines.
 */
export const WALLET_WITHDRAWAL_ERROR = Object.freeze({
    WALLET_NOT_FOUND: "WALLET_NOT_FOUND",
    INSUFFICIENT_LOCKED_FUNDS: "INSUFFICIENT_LOCKED_FUNDS"
});

/** Attaches a stable code without altering the error otherwise. */
function coded(message, code) {

    const error = new Error(message);

    error.code = code;

    return error;

}

export default class WalletService {

    // =========================================================
    // CREATE WALLET
    // =========================================================

    static async createWallet(userId) {

        const client = await pool.connect();

        try {

            const result = await client.query(
                `
                INSERT INTO wallets (
                    user_id,
                    currency,
                    available_balance,
                    locked_balance
                )
                VALUES ($1, 'USDT', 0, 0)
                ON CONFLICT (user_id)
                DO UPDATE SET
                    updated_at = NOW()
                RETURNING *
                `,
                [userId]
            );

            return result.rows[0];

        } finally {

            client.release();

        }

    }


    // =========================================================
    // GET WALLET
    // =========================================================

    static async getWallet(userId) {

        const result = await pool.query(
            `
            SELECT *
            FROM wallets
            WHERE user_id = $1
            `,
            [userId]
        );

        if (result.rows.length === 0) {

            return null;

        }

        return result.rows[0];

    }


    // =========================================================
    // CREDIT BALANCE
    // =========================================================

    /**
     * Credits available_balance (the CASH account) and writes
     * the matching CASH ledger row, in ONE transaction.
     * Step410 segregation: deposit credit lands here and ONLY
     * here - bonus_balance/bonus_locked_balance are never
     * touched by this method, so a deposit can never become
     * bonus and bonus can never be credited as cash.
     *
     * ---- THE FIRST FIVE ARGUMENTS ARE UNCHANGED ----
     * Every existing caller passes positional arguments only and
     * is unaffected. The sole production caller is the devOnly
     * /test-credit route (wallet.routes.js:238), which passes
     * five.
     *
     * ---- WHY THE NEW VALUES ARRIVE IN AN OPTIONS OBJECT ----
     * MatchService.joinPaidMatch:133-143 is the repository's
     * precedent for an optional caller-owned client, and it uses
     * a trailing positional `externalClient = null`. The
     * OWNERSHIP IDIOM below is copied from it exactly, down to
     * the variable name.
     *
     * The delivery shape is not, because three more trailing
     * positionals would force callers to write
     * credit(u, a, t, r, d, null, null, client) - where a single
     * misplaced null silently becomes a provider name. A trailing
     * options object is the other idiom this repository already
     * uses for optional dependencies (TournamentService's
     * `{ db = pool } = {}`), and it cannot be got wrong by
     * position.
     *
     * @param {string} userId
     * @param {number} amount - integer minor units, > 0
     * @param {string} [type]
     * @param {string|null} [referenceId]
     * @param {string} [description]
     * @param {object} [options]
     * @param {object} [options.client] - caller-owned pg client.
     *   When given, this method runs INSIDE the caller's
     *   transaction and issues no BEGIN, COMMIT or ROLLBACK.
     * @param {string|null} [options.provider] - external rail
     * @param {string|null} [options.externalId] - provider's id
     * @returns {Promise<object>} the updated wallet row
     */
    static async credit(
        userId,
        amount,
        type = "DEPOSIT",
        referenceId = null,
        description = "",
        {
            client: externalClient = null,
            provider = null,
            externalId = null
        } = {}
    ) {

        if (!Number.isInteger(amount) || amount <= 0) {

            throw new Error(
                "Amount must be a positive integer."
            );

        }

        // ---- EXTERNAL IDENTITY MUST BE A PAIR ----
        //
        // Migration 007 enforces this at the database level
        // (wallet_transactions_external_needs_provider), because a
        // NULL provider beside a non-NULL external_id would make
        // the partial unique index treat two identical payments
        // as distinct - NULL is never equal to NULL.
        //
        // Checked here as well so the caller gets a sentence
        // rather than a 23514, and so the fault is reported
        // before a wallet row has been locked.
        if (externalId !== null && provider === null) {

            throw new Error(
                "An external_id requires a provider. The pair is " +
                "the payment identity; either half alone is not."
            );

        }

        // ---- TRANSACTION OWNERSHIP ----
        //
        // Identical to MatchService.joinPaidMatch:140-143. When a
        // caller supplies its client, that caller owns the
        // transaction: this method must not open a second
        // connection, must not nest a BEGIN, and must not COMMIT
        // or ROLLBACK work the caller may still be adding to.
        //
        // It must also not RELEASE the client in `finally` - the
        // caller is still using it.
        const client =
            externalClient || await pool.connect();

        const ownsTransaction = !externalClient;

        try {

            if (ownsTransaction) {
                await client.query("BEGIN");
            }

            const walletResult = await client.query(
                `
                SELECT *
                FROM wallets
                WHERE user_id = $1
                FOR UPDATE
                `,
                [userId]
            );

            if (walletResult.rows.length === 0) {

                throw new Error(
                    "Wallet not found."
                );

            }

            const wallet = walletResult.rows[0];

            const before =
                Number(wallet.available_balance);

            const after =
                before + amount;

            const updateResult = await client.query(
                `
                UPDATE wallets
                SET
                    available_balance = $1,
                    updated_at = NOW()
                WHERE user_id = $2
                RETURNING *
                `,
                [
                    after,
                    userId
                ]
            );

            // ---- THE LEDGER ROW, NOW CARRYING IDENTITY ----
            //
            // provider and external_id default to NULL, so a
            // caller that passes neither writes exactly the row
            // it wrote before: the partial index
            // idx_wallet_transactions_external_identity covers
            // only rows WHERE external_id IS NOT NULL, so an
            // internal transfer is untouched by it.
            //
            // When they ARE supplied, this INSERT is the
            // idempotency check. There is deliberately no
            // preceding SELECT: two concurrent deliveries would
            // both read "unseen" before either wrote. A duplicate
            // raises 23505 here, and because the balance UPDATE
            // above shares this transaction, the credit is undone
            // with it - whether the rollback is this method's or
            // the caller's.
            await client.query(
                `
                INSERT INTO wallet_transactions (
                    user_id,
                    type,
                    amount,
                    balance_before,
                    balance_after,
                    reference_id,
                    description,
                    provider,
                    external_id,
                    account_type
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'CASH')
                `,
                [
                    userId,
                    type,
                    amount,
                    before,
                    after,
                    referenceId,
                    description,
                    provider,
                    externalId
                ]
            );

            if (ownsTransaction) {
                await client.query("COMMIT");
            }

            return updateResult.rows[0];

        } catch (error) {

            // Only unwind what this method started. A caller-owned
            // transaction is the caller's to abandon: rolling it
            // back here would silently discard work this method
            // never saw, and the error is about to reach that
            // caller anyway.
            if (ownsTransaction) {
                await client.query("ROLLBACK");
            }

            throw error;

        } finally {

            // Never release a client this method did not check
            // out. The caller is still using it.
            if (ownsTransaction) {
                client.release();
            }

        }

    }


    // =========================================================
    // DEBIT BALANCE
    // =========================================================

    static async debit(
        userId,
        amount,
        type = "PURCHASE",
        referenceId = null,
        description = ""
    ) {

        if (!Number.isInteger(amount) || amount <= 0) {

            throw new Error(
                "Amount must be a positive integer."
            );

        }

        const client = await pool.connect();

        try {

            await client.query("BEGIN");

            const walletResult = await client.query(
                `
                SELECT *
                FROM wallets
                WHERE user_id = $1
                FOR UPDATE
                `,
                [userId]
            );

            if (walletResult.rows.length === 0) {

                throw new Error(
                    "Wallet not found."
                );

            }

            const wallet = walletResult.rows[0];

            const before =
                Number(wallet.available_balance);

            if (before < amount) {

                throw new Error(
                    "Insufficient balance."
                );

            }

            const after =
                before - amount;

            const updateResult = await client.query(
                `
                UPDATE wallets
                SET
                    available_balance = $1,
                    updated_at = NOW()
                WHERE user_id = $2
                RETURNING *
                `,
                [
                    after,
                    userId
                ]
            );

            await client.query(
                `
                INSERT INTO wallet_transactions (
                    user_id,
                    type,
                    amount,
                    balance_before,
                    balance_after,
                    reference_id,
                    description
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7)
                `,
                [
                    userId,
                    type,
                    -amount,
                    before,
                    after,
                    referenceId,
                    description
                ]
            );

            await client.query("COMMIT");

            return updateResult.rows[0];

        } catch (error) {

            await client.query("ROLLBACK");

            throw error;

        } finally {

            client.release();

        }

    }


    // =========================================================
    // LOCK FUNDS
    // =========================================================

    static async lockFunds(
        userId,
        amount,
        matchId
    ) {

        if (!Number.isInteger(amount) || amount <= 0) {

            throw new Error(
                "Amount must be a positive integer."
            );

        }

        const client = await pool.connect();

        try {

            await client.query("BEGIN");

            const walletResult = await client.query(
                `
                SELECT *
                FROM wallets
                WHERE user_id = $1
                FOR UPDATE
                `,
                [userId]
            );

            if (walletResult.rows.length === 0) {

                throw new Error(
                    "Wallet not found."
                );

            }

            const wallet = walletResult.rows[0];

            const available =
                Number(wallet.available_balance);

            // Step414: bonus-first split at lock (config in
            // BonusWalletService); parts recorded on the escrow.
            const { bonus: bonusBalance, bonusLocked } =
                BonusWalletService.walletBonus(wallet);
            const split = BonusWalletService.splitForStake(
                { cash: available, bonus: bonusBalance }, amount);

            if (!split.ok) {

                throw new Error(
                    "Insufficient balance."
                );

            }

            const newAvailable =
                available - split.cashPart;

            const newLocked =
                Number(wallet.locked_balance) + split.cashPart;
            const newBonusBalance = bonusBalance - split.bonusPart;
            const newBonusLocked = bonusLocked + split.bonusPart;

            await client.query(
                `
                UPDATE wallets
                SET
                    available_balance = $1,
                    locked_balance = $2,
                    bonus_balance = $3,
                    bonus_locked_balance = $4,
                    updated_at = NOW()
                WHERE user_id = $5
                `,
                [
                    newAvailable,
                    newLocked,
                    newBonusBalance,
                    newBonusLocked,
                    userId
                ]
            );

            await client.query(
                `
                INSERT INTO escrows (
                    match_id,
                    user_id,
                    amount,
                    cash_amount,
                    bonus_amount,
                    status
                )
                VALUES ($1, $2, $3, $4, $5, 'LOCKED')
                `,
                [
                    matchId,
                    userId,
                    amount,
                    split.cashPart,
                    split.bonusPart
                ]
            );

            await client.query(
                `
                INSERT INTO wallet_transactions (
                    user_id,
                    type,
                    amount,
                    balance_before,
                    balance_after,
                    reference_id,
                    description
                )
                VALUES ($1, 'MATCH_ENTRY', $2, $3, $4, $5, $6)
                `,
                [
                    userId,
                    -split.cashPart,
                    available,
                    newAvailable,
                    matchId,
                    "Match entry fee locked."
                ]
            );

            if (split.bonusPart > 0) {
                await BonusWalletService.insertBonusLedger(client, {
                    userId, type: "MATCH_ENTRY",
                    amount: -split.bonusPart,
                    before: bonusBalance, after: newBonusBalance,
                    referenceId: matchId,
                    description: "Match bonus stake locked."
                });
            }

            await client.query("COMMIT");

            return {
                availableBalance: newAvailable,
                lockedBalance: newLocked,
                bonusBalance: newBonusBalance,
                bonusLockedBalance: newBonusLocked,
                cashPart: split.cashPart,
                bonusPart: split.bonusPart
            };

        } catch (error) {

            await client.query("ROLLBACK");

            throw error;

        } finally {

            client.release();

        }

    }


    // =========================================================
    // GET TRANSACTIONS
    // =========================================================

    static async getTransactions(
        userId,
        limit = 50
    ) {

        const result = await pool.query(
            `
            SELECT *
            FROM wallet_transactions
            WHERE user_id = $1
            ORDER BY created_at DESC
            LIMIT $2
            `,
            [
                userId,
                limit
            ]
        );

        return result.rows;

    }


    // =========================================================
    // WITHDRAWAL ACCOUNTING - CP180.2
    // =========================================================
    //
    // Two narrowly-scoped primitives, deliberately placed at the
    // foot of this file rather than beside debit(). Six suites
    // assert that debit() is still not transaction-aware, with
    // the shape
    //
    //     !/static async debit\([\s\S]{0,600}externalClient/
    //
    // and a transaction-aware method written within 600
    // characters of that declaration would trip all six as a
    // false positive. The distance here is deliberate.
    //
    // ---- WHY THEY LIVE IN WalletService AT ALL ----
    // PaymentSecurityScannerTest B3 states the rule: "no
    // payment-layer module writes the ledger directly - money
    // must move through WalletService only". A withdrawal
    // settlement writes a ledger row, so it belongs here. The
    // ORCHESTRATION - reading the withdrawal row, checking the
    // transition - belongs above this layer and lives in
    // server/wallet/WithdrawalSettlementService.js.
    //
    // ---- THE LEDGER TYPE IS A LITERAL, NOT AN IMPORT ----
    // shared/constants/TransactionType.js:5 defines
    // WITHDRAW: "WITHDRAW", and this is that value. It is written
    // out rather than imported because NO file under server/
    // imports from shared/ today, and introducing the first such
    // edge to obtain one string would be a new cross-boundary
    // coupling in the money chokepoint. Every other writer in
    // this file uses the literal the same way - credit()'s
    // default is "DEPOSIT" and lockFunds() writes 'MATCH_ENTRY'
    // inline. If the constant is ever renamed, this comment is
    // what the search finds.
    //
    // ---- WHY NEITHER ACCEPTS A POOL ----
    // Both REQUIRE the caller's client. There is no
    // `|| await pool.connect()` fallback, and that absence is a
    // safety property rather than an omission: these must run
    // inside the transaction that already holds the withdrawal
    // row FOR UPDATE. A standalone call would move money without
    // that lock, which is exactly the race the lock exists for.
    // Refusing without a client makes that unreachable.

    /**
     * The balance a wallet's ledger says it should have.
     *
     * The head is `balance_after` of the most recent row, and
     * "most recent" must mean the same thing here as it does in
     * LedgerReconciliation:297, which reads
     * ORDER BY user_id, created_at, id and takes the last. Two
     * rows written in the same transaction share created_at to
     * microsecond precision often enough that ordering by time
     * alone is not deterministic - hence id as the tiebreak, and
     * hence DESC on both here.
     *
     * Returns null when the wallet has NO ledger rows, which the
     * caller must treat as a refusal rather than as zero. See
     * settlePaidWithdrawal for why.
     *
     * @param {object} client - the caller's transaction client
     * @param {string} userId
     * @returns {Promise<number|null>}
     */
    static async _ledgerHead(client, userId) {

        const head = await client.query(
            `
            SELECT balance_after
            FROM wallet_transactions
            WHERE user_id = $1
            ORDER BY created_at DESC, id DESC
            LIMIT 1
            `,
            [userId]
        );

        if (head.rows.length === 0) {
            return null;
        }

        return Number(head.rows[0].balance_after);

    }

    /**
     * A payout confirmed by the rail. locked falls; available does
     * NOT.
     *
     * ---- THE ONE THING TO GET RIGHT ----
     * available is not touched, and that is the whole accounting
     * decision. The reservation ALREADY moved the amount out of
     * available and into locked, without writing a ledger row.
     * Debiting available again here would take it from the user
     * twice, and LedgerReconciliation:597 would report it as an
     * AVAILABLE_MISMATCH of exactly this amount:
     *
     *     expected available = head - holding withdrawals
     *
     * After PAID the row is terminal, so it leaves the holding
     * total; the head must therefore fall by the amount for the
     * equation to balance, and it falls through the ledger row
     * written below. available stays where the reservation left
     * it.
     *
     * ---- WHY balance_before IS THE HEAD, NOT THE BALANCE ----
     * Every other writer in this file passes the live
     * available_balance as balance_before, because for them the
     * two are the same number. Here they are not: after a
     * reservation the wallet shows head - amount while the head
     * still shows the pre-reservation figure, precisely because
     * reserving wrote no row. Appending a row that claimed the
     * live balance as its "before" would break the chain - the
     * new row's before would not equal the previous row's after,
     * and the ledger would no longer be a history.
     *
     * ---- WHY A WALLET WITH NO LEDGER IS REFUSED ----
     * There is nothing to append to. LedgerReconciliation:524
     * already reports such a wallet as NO_LEDGER - "available
     * balance cannot be derived" - and writing the first-ever row
     * here would set the head to -amount, making the wallet
     * reconcilable and WRONG rather than merely underived. In
     * production this cannot arise: funds reach a wallet through
     * credit() or a match payout, all of which write rows.
     *
     * ---- IDEMPOTENCY IS THE INDEX, NOT A CHECK ----
     * (provider, providerTxId) becomes the ledger row's external
     * identity, and migration 007's
     * idx_wallet_transactions_external_identity is UNIQUE on that
     * pair. A second settlement of the same payout raises 23505 at
     * the INSERT, and because the balance UPDATE above shares the
     * caller's transaction, it is undone with it. There is
     * deliberately no preceding SELECT: two concurrent attempts
     * would both read "unseen" before either wrote.
     *
     * @param {string} userId - from the LOCKED withdrawal row
     * @param {number} amount - from the LOCKED withdrawal row
     * @param {object} options
     * @param {object} options.client - REQUIRED
     * @param {string} options.withdrawalId - the operation
     *   identity (migration 012 section 6), stored as reference_id
     * @param {string} options.provider
     * @param {string} options.providerTxId
     * @returns {Promise<object>} the updated wallet row
     */
    static async settlePaidWithdrawal(userId, amount, {
        client = null,
        withdrawalId = null,
        provider = null,
        providerTxId = null
    } = {}) {

        if (!client) {

            throw new Error(
                "settlePaidWithdrawal requires the caller's " +
                "transaction client; it must run under the " +
                "withdrawal row lock."
            );

        }

        // isSafeInteger rather than isInteger: money is in minor
        // units and a value past 2^53 has already lost precision
        // by the time it is a JS number. The other writers in this
        // file check isInteger; this is the stricter superset.
        if (!Number.isSafeInteger(amount) || amount <= 0) {

            throw new Error(
                "Withdrawal amount must be a positive safe integer."
            );

        }

        if (typeof userId !== "string" || userId === "") {
            throw new Error("A withdrawal owner is required.");
        }

        if (typeof withdrawalId !== "string" || withdrawalId === "") {
            throw new Error("A withdrawal id is required.");
        }

        // Both halves, or the unique index cannot do its job:
        // NULL is never equal to NULL in PostgreSQL, so two rows
        // carrying (NULL, '0xabc') would both be accepted. The
        // same reasoning migration 007 applies in SQL, and the
        // same pair-check credit() makes.
        if (typeof provider !== "string" || provider.trim() === "" ||
            typeof providerTxId !== "string" ||
            providerTxId.trim() === "") {

            throw new Error(
                "A confirmed payout requires both a provider and " +
                "a provider transaction id. Either half alone is " +
                "not an identity."
            );

        }

        const walletResult = await client.query(
            `
            SELECT *
            FROM wallets
            WHERE user_id = $1
            FOR UPDATE
            `,
            [userId]
        );

        if (walletResult.rows.length === 0) {
            throw new Error("Wallet not found.");
        }

        const wallet = walletResult.rows[0];

        const lockedBefore = Number(wallet.locked_balance);

        // The database has locked_balance_check (>= 0) as the
        // backstop (002:147-148). This refuses first so the fault
        // is a sentence rather than a 23514, and so it is refused
        // before the ledger row is attempted.
        if (lockedBefore < amount) {

            throw new Error(
                "Locked balance is insufficient to settle this " +
                "withdrawal."
            );

        }

        const head = await WalletService._ledgerHead(client, userId);

        if (head === null) {

            throw new Error(
                "Wallet has no ledger history; refusing to append " +
                "a withdrawal row to a chain that does not exist."
            );

        }

        const updated = await client.query(
            `
            UPDATE wallets
            SET
                locked_balance = locked_balance - $2,
                updated_at = NOW()
            WHERE user_id = $1
            RETURNING *
            `,
            [userId, amount]
        );

        await client.query(
            `
            INSERT INTO wallet_transactions (
                user_id,
                type,
                amount,
                balance_before,
                balance_after,
                reference_id,
                description,
                provider,
                external_id
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
            `,
            [
                userId,
                WITHDRAW_LEDGER_TYPE,
                -amount,
                head,
                head - amount,
                withdrawalId,
                "Withdrawal paid.",
                provider.trim(),
                providerTxId.trim()
            ]
        );

        return updated.rows[0];

    }

    /**
     * A withdrawal that will not be paid. locked falls, available
     * rises, and NO ledger row is written.
     *
     * Serves FAILED and CANCELLED identically, because they are
     * the same movement: the reservation is undone. They differ in
     * what they mean, not in what they do to a balance, and the
     * withdrawals table is where that difference is recorded.
     *
     * ---- WHY NO LEDGER ROW ----
     * wallet_transactions records money that MOVED IN OR OUT of
     * the platform. Releasing a reservation shifts locked back to
     * available on the same wallet and the sum is unchanged, so a
     * row here would claim a transfer that did not happen - the
     * same reasoning that keeps reserveWithdrawal ledger-free.
     * The head is therefore untouched, which is exactly what the
     * reconciler expects: the row leaves the holding total and
     * available rises to meet the unchanged head.
     *
     * @param {string} userId - from the LOCKED withdrawal row
     * @param {number} amount - from the LOCKED withdrawal row
     * @param {object} options
     * @param {object} options.client - REQUIRED
     * @returns {Promise<object>} the updated wallet row
     */
    static async releaseLockedWithdrawal(userId, amount, {
        client = null
    } = {}) {

        if (!client) {

            throw new Error(
                "releaseLockedWithdrawal requires the caller's " +
                "transaction client; it must run under the " +
                "withdrawal row lock."
            );

        }

        if (!Number.isSafeInteger(amount) || amount <= 0) {

            throw new Error(
                "Withdrawal amount must be a positive safe integer."
            );

        }

        if (typeof userId !== "string" || userId === "") {
            throw new Error("A withdrawal owner is required.");
        }

        const walletResult = await client.query(
            `
            SELECT *
            FROM wallets
            WHERE user_id = $1
            FOR UPDATE
            `,
            [userId]
        );

        // CP180.5b: identity only. The message, the condition and
        // everything after them are exactly as they were.
        if (walletResult.rows.length === 0) {
            throw coded(
                "Wallet not found.",
                WALLET_WITHDRAWAL_ERROR.WALLET_NOT_FOUND);
        }

        if (Number(walletResult.rows[0].locked_balance) < amount) {

            throw coded(
                "Locked balance is insufficient to release this " +
                "withdrawal.",
                WALLET_WITHDRAWAL_ERROR.INSUFFICIENT_LOCKED_FUNDS
            );

        }

        const updated = await client.query(
            `
            UPDATE wallets
            SET
                available_balance = available_balance + $2,
                locked_balance = locked_balance - $2,
                updated_at = NOW()
            WHERE user_id = $1
            RETURNING *
            `,
            [userId, amount]
        );

        return updated.rows[0];

    }

}
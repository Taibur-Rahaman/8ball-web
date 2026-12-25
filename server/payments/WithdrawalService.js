import pool from "../config/database.js";

import {
    describeWithdrawalPosture,
    WITHDRAWALS_UNAVAILABLE
} from "../config/payments.js";

import {
    getOwnedDestination,
    checkDestinationMatches,
    DESTINATION_ERROR
} from "./WithdrawalDestinationService.js";

// ============================================================
// WITHDRAWAL SERVICE - RESERVATION ONLY
// ============================================================
//
// Moves a user's funds from available_balance into
// locked_balance and records that they asked to withdraw. That
// is the whole responsibility.
//
// ---- IT SENDS NOTHING ----
// No provider, no payout, no ledger row. A reservation is not a
// payment: the money has not left, it has only stopped being
// spendable. Phase 011 stops here deliberately, because the send
// cannot be made safe without a provider to give it an
// idempotency key.
//
// ---- IT MAY NOW RECORD WHERE A PAYOUT WOULD GO (CP182c) ----
// This paragraph used to say "no destination" alongside the
// three above, and that is no longer true: a caller may supply
// an OPTIONAL destinationId, which is validated inside the
// reservation transaction and stored on the row.
//
// It changes nothing about the sentence above it. A destination
// is an address someone owns, not a rail that can move money -
// there is still no provider, nothing calls submit(), and
// WITHDRAWAL_SEND_IMPLEMENTED is still false. Naming where money
// would go does not make it go there.
//
// What is stored is a REFERENCE - withdrawal_destinations.id -
// and never the address. Migration 013 chose a table over columns
// for exactly that reason: copying an address onto each
// withdrawal would make it mutable per row and leave no place to
// record that a user retired one.
//
// ---- OPTIONAL, AND STAYING OPTIONAL ----
// Omitting it is not an error and never has to become one here.
// Every existing caller passes no destination and is unaffected:
// destination_id stays NULL, which is what every row created
// before migration 013 looks like and what the column still
// permits. Requiring one is a decision that belongs with the
// send path, where a rail's configuration is known - and it
// cannot be made honestly while no network has been selected.
//
// ---- WHY NO LEDGER ROW ----
// wallet_transactions records money that MOVED. Reserving
// shifts available into locked on the same wallet and the sum is
// unchanged, so writing a ledger row would claim a transfer that
// did not happen. The withdrawals table is the audit record for
// the reservation; the ledger stays the record of movement.
//
// ---- THE OWNER COMES FROM THE TOKEN, NEVER FROM A BODY ----
// reserveWithdrawal takes userId as its FIRST positional
// argument, separate from the request payload, so a caller
// cannot smuggle an owner in through the options object. The
// route passes req.userId, set by authenticate.js from a
// verified bearer token. No branch here reads a userId,
// walletId, email, username or balance from the request.
//
// ---- AND destinationId DOES NOT WEAKEN THAT (CP182c) ----
// The request may now carry a destinationId, and it is the one
// thing in the payload that names a row belonging to somebody.
// It is NOT an exception to the rule above, because it never
// answers the question "whose funds are these".
//
// getOwnedDestination is called with the SEPARATE userId
// argument and compares it against the destination row's own
// user_id. A caller naming a stranger's destination is refused -
// it cannot cause a reservation against the stranger's wallet,
// because the wallet was already located and locked by userId
// before the destination was ever read. The worst a forged
// destinationId achieves is its own refusal.

/**
 * Approved: at most three ACTIVE withdrawals per user.
 *
 * The NUMBER is unchanged and is not being revisited here. What
 * changed is what "active" counts - see WITHDRAWAL_HOLDING_STATES.
 */
export const MAX_ACTIVE_WITHDRAWALS = 3;

/**
 * The states in which a withdrawal still holds locked_balance.
 *
 * ---- WHY THIS IS NOT JUST 'RESERVED' ----
 * It was, and correctly so, while migration 011 admitted two
 * states: a withdrawal either held funds or had given them back.
 * Migration 012 added five more, and three of them hold funds
 * exactly as RESERVED does:
 *
 *   SUBMITTING       claimed by a worker, provider call in
 *                    flight. 012:27-32 - "Funds stay locked."
 *   SUBMITTED        the provider accepted it. 012:33-35 -
 *                    "Funds stay locked."
 *   REVIEW_REQUIRED  outcome unknown. 012:43-48 - "Funds STAY
 *                    LOCKED - returning them while a payout may
 *                    have landed pays twice."
 *
 * A cap that counted only RESERVED would therefore let one user
 * accumulate an unbounded number of open payouts simply by having
 * them progress: three reserved, submitted, then three more, then
 * three more. The cap exists to bound a user's exposure to
 * in-flight money, and money in flight is precisely what those
 * three states describe.
 *
 * PAID, FAILED and CANCELLED are excluded, and the reason is the
 * same one stated positively: PAID consumed the locked funds,
 * FAILED and CANCELLED returned them. None of the three holds
 * anything, so none of them may occupy a slot.
 *
 * ---- THIS LIST IS DOCUMENTATION, NOT THE PREDICATE ----
 * The query below spells the four states out literally rather
 * than interpolating this array. That is deliberate: a money
 * predicate should be readable in full at the point it runs, and
 * the static assertions in WithdrawalServiceTest section K read
 * the SQL text itself. This constant is exported so a test can
 * prove the two agree, which is the check that keeps them from
 * drifting apart.
 *
 * If a future migration adds another fund-holding state, it
 * belongs in BOTH places, and in the reconciliation predicate at
 * LedgerReconciliation.js - the same set, for the same reason.
 */
export const WITHDRAWAL_HOLDING_STATES = Object.freeze([
    "RESERVED",
    "SUBMITTING",
    "SUBMITTED",
    "REVIEW_REQUIRED"
]);

/** The states that hold nothing, and so occupy no slot. */
export const WITHDRAWAL_TERMINAL_STATES = Object.freeze([
    "PAID",
    "FAILED",
    "CANCELLED"
]);

/** The single asset this platform holds. */
const SUPPORTED_CURRENCY = "USDT";

/**
 * Bound for the caller-supplied idempotency key.
 *
 * withdrawals.idempotency_key is TEXT and imposes no limit of
 * its own, so this is the only thing between an authenticated
 * endpoint and an arbitrarily large string in a money table.
 * 255 is not invented: it is the bound external_id already
 * carries in wallet_transactions and payment_events, which is
 * this repository's existing answer to "how long may a
 * caller-supplied opaque token be".
 */
const IDEMPOTENCY_KEY_MAX = 255;

/** Stable codes, safe to return to an authenticated caller. */
export const WITHDRAWAL_ERROR = Object.freeze({
    INVALID_AMOUNT: "INVALID_AMOUNT",
    UNSUPPORTED_CURRENCY: "UNSUPPORTED_CURRENCY",
    MISSING_IDEMPOTENCY_KEY: "MISSING_IDEMPOTENCY_KEY",
    IDEMPOTENCY_KEY_TOO_LONG: "IDEMPOTENCY_KEY_TOO_LONG",
    WALLET_NOT_FOUND: "WALLET_NOT_FOUND",

    // ---- Partner accounts (plan §8, migration 062) ----
    // A marked influencer account can never withdraw -
    // promo balance has no withdraw path at all, and even
    // a real USDT balance on the account is refused while
    // it is marked, so promo and real money can never be
    // confused at the payout boundary.
    PARTNER_ACCOUNT_NOT_WITHDRAWABLE:
        "PARTNER_ACCOUNT_NOT_WITHDRAWABLE",
    INSUFFICIENT_FUNDS: "INSUFFICIENT_FUNDS",
    TOO_MANY_ACTIVE_WITHDRAWALS: "TOO_MANY_ACTIVE_WITHDRAWALS",

    // ---- Stage 5, release ----
    INVALID_WITHDRAWAL_ID: "INVALID_WITHDRAWAL_ID",
    WITHDRAWAL_NOT_FOUND: "WITHDRAWAL_NOT_FOUND",
    NOT_WITHDRAWAL_OWNER: "NOT_WITHDRAWAL_OWNER",
    WITHDRAWAL_NOT_RESERVED: "WITHDRAWAL_NOT_RESERVED",
    INSUFFICIENT_LOCKED_FUNDS: "INSUFFICIENT_LOCKED_FUNDS",

    // ---- CP179, the creation safety gate ----
    //
    // Not a fault in the request. Every other code here describes
    // something the CALLER got wrong; this one describes what the
    // repository cannot yet do, which is why it is the only one
    // the route answers 503 to. Defined here rather than beside
    // them so the taxonomy stays in one object, and imported from
    // config/payments.js so the FACT stays in one place.
    WITHDRAWALS_UNAVAILABLE
});

/**
 * Shape of a UUID, checked before it reaches PostgreSQL.
 *
 * An id of the wrong shape makes PostgreSQL raise 22P02 rather
 * than return no rows, and a raised error is not the same answer
 * as "no such withdrawal" - it would surface as a 500 where the
 * honest answer is a refusal. Checked here so the caller gets the
 * refusal.
 */
const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** PostgreSQL unique violation. */
const UNIQUE_VIOLATION = "23505";

/**
 * The index migration 011 created. Matched by NAME so a
 * different unique violation - one from some future constraint -
 * is never silently reported as an idempotent duplicate.
 */
const IDEMPOTENCY_INDEX = "idx_withdrawals_idempotency";


/**
 * Validates the requested amount, currency and key.
 *
 * Pure, so every branch is testable without a database, and so a
 * malformed request is refused before any wallet is locked.
 *
 * @param {object} request
 * @returns {{valid: boolean, reason?: string, value?: object}}
 */
export function validateWithdrawalRequest(request) {

    if (!request || typeof request !== "object" ||
        Array.isArray(request)) {

        return {
            valid: false, reason: WITHDRAWAL_ERROR.INVALID_AMOUNT
        };

    }

    const { amount } = request;

    // Integer minor units, matching wallets exactly. A string, a
    // float, zero, a negative, NaN, Infinity and anything past
    // 2^53 are all refused - beyond that the value has already
    // lost precision before this function saw it, so accepting it
    // would reserve a figure nobody asked for.
    if (typeof amount !== "number" ||
        !Number.isSafeInteger(amount) ||
        amount <= 0) {

        return {
            valid: false, reason: WITHDRAWAL_ERROR.INVALID_AMOUNT
        };

    }

    const currency =
        request.currency === undefined || request.currency === null
            ? SUPPORTED_CURRENCY
            : String(request.currency).trim().toUpperCase();

    if (currency !== SUPPORTED_CURRENCY) {

        return {
            valid: false,
            reason: WITHDRAWAL_ERROR.UNSUPPORTED_CURRENCY
        };

    }

    // ---- THE KEY IS REQUIRED ----
    //
    // A user pressing "withdraw" twice is ambiguous in a way a
    // redelivered webhook is not: it might be one request retried
    // or two genuine withdrawals. Only the caller knows, so the
    // caller must say.
    const idempotencyKey =
        typeof request.idempotencyKey === "string"
            ? request.idempotencyKey.trim()
            : "";

    if (idempotencyKey === "") {

        return {
            valid: false,
            reason: WITHDRAWAL_ERROR.MISSING_IDEMPOTENCY_KEY
        };

    }

    if (idempotencyKey.length > IDEMPOTENCY_KEY_MAX) {

        return {
            valid: false,
            reason: WITHDRAWAL_ERROR.IDEMPOTENCY_KEY_TOO_LONG
        };

    }

    // ---- THE DESTINATION IS OPTIONAL (CP182c) ----
    //
    // Absent, undefined or null all mean the same thing: no
    // destination, destination_id stays NULL, and the reservation
    // behaves exactly as it did before this parameter existed.
    // That is the path every current caller takes.
    //
    // ---- ONLY THE SHAPE IS CHECKED HERE ----
    // Whether it EXISTS, whether the caller OWNS it and whether
    // it is ARCHIVED are all questions about a row, and a pure
    // function must not answer them - they are settled inside the
    // reservation transaction, under the wallet lock, so a
    // refusal rolls the whole thing back.
    //
    // ---- WHY THE UUID SHAPE IS CHECKED AT ALL ----
    // CP180.5c.1 is the checkpoint that learned this: an id of
    // the wrong shape makes `WHERE id = $1` raise 22P02 rather
    // than return no rows, and a raised error is not a refusal -
    // it surfaced as a 500 on the cancellation path where the
    // honest answer was a 4xx. getOwnedDestination guards only
    // against a non-string, so the shape is checked here, before
    // any statement runs and before a connection is even taken.
    //
    // ---- WHY DESTINATION_NOT_FOUND AND NOT A NEW CODE ----
    // An id of the wrong shape names no destination. That is
    // exactly what the existing code says, and it says nothing
    // about whether some other user owns a real one - which is
    // the right amount to tell a caller probing ids.
    const destinationId =
        request.destinationId === undefined ||
        request.destinationId === null
            ? null
            : request.destinationId;

    if (destinationId !== null &&
        (typeof destinationId !== "string" ||
            !UUID_SHAPE.test(destinationId))) {

        return {
            valid: false,
            reason: DESTINATION_ERROR.DESTINATION_NOT_FOUND
        };

    }

    return {
        valid: true,
        value: { amount, currency, idempotencyKey, destinationId }
    };

}


/**
 * Reserves funds for ONE authenticated user.
 *
 * ---- WHY THE WALLET ROW IS LOCKED ----
 * Three separate guards depend on reading a value and then
 * writing based on it: the three-active cap, the sufficient-funds
 * check, and the balance move itself. Each is a race on its own,
 * and together they are the difference between a wallet that
 * cannot be overdrawn and one that can.
 *
 * MatchmakingService.js:40-50 documents the repository's answer -
 * "SELECT wallet FOR UPDATE  <- serialises this USER" - and
 * DepositIntentService relies on the same idiom for its own cap.
 * Taking that lock here means two concurrent requests for one
 * user queue behind each other, so the second counts and checks
 * what the first actually committed. Different users take
 * different locks and do not contend.
 *
 * available_balance_check (>= 0) from migration 002 is the
 * database-level backstop if this logic is ever wrong.
 *
 * ---- IDEMPOTENCY IS THE INSERT, NOT A LOOKUP ----
 * There is deliberately no "have we seen this key?" SELECT. Two
 * concurrent requests would both read "unseen" before either
 * wrote, and the second would reserve the balance a second time.
 * The INSERT raises 23505 instead, which unwinds the whole
 * transaction - including the balance move - and the existing row
 * is then read back OUTSIDE the failed transaction.
 *
 * The INSERT is placed BEFORE the wallet UPDATE so a duplicate
 * short-circuits without the balance arithmetic ever running.
 *
 * @param {string} userId - from req.userId. NEVER from a body.
 * @param {object} request - { amount, currency?, idempotencyKey,
 *   destinationId? }
 * @param {string} [request.destinationId] - OPTIONAL (CP182c).
 *   A withdrawal_destinations.id the caller owns. Omitting it is
 *   not an error: destination_id stays NULL, which is what every
 *   row created before migration 013 looks like. Supplying one
 *   that is malformed, unknown, someone else's or archived is a
 *   refusal, and the refusal costs nothing - it happens inside
 *   the transaction, so no row is written and no balance moves.
 * @param {object} [options]
 * @param {object} [options.db]
 * @returns {Promise<{success: boolean, reason?: string,
 *                    duplicate?: boolean, withdrawal?: object}>}
 *   `reason` is a WITHDRAWAL_ERROR code, or - when a supplied
 *   destination is refused - a DESTINATION_ERROR one:
 *   DESTINATION_NOT_FOUND, NOT_DESTINATION_OWNER,
 *   DESTINATION_ARCHIVED or ASSET_MISMATCH. Deliberately NOT
 *   merged into WITHDRAWAL_ERROR: the destination service owns
 *   that vocabulary, and re-declaring it here would give two
 *   objects the chance to disagree.
 */
export async function reserveWithdrawal(userId, request, {
    db = pool
} = {}) {

    // ---- CP179: THE SECOND HALF OF THE GATE ----
    //
    // The route refuses first, so in production this is never the
    // thing a user meets. It is here because the route is not the
    // only way a function can acquire a caller: a future service,
    // sweep or admin path that imported this module would inherit
    // the defect CP178 found, and a guard that lives only in the
    // transport layer protects only today's callers.
    //
    // FIRST, before validateWithdrawalRequest and before
    // db.connect(). Refusing after a connection was taken would
    // still be correct - no BEGIN, no lock, no write - but it
    // would make the claim "a refused request touches no
    // database" depend on reading the rest of this function.
    // Placed here, that claim is the first statement.
    //
    // Returns the ordinary refusal shape rather than throwing:
    // every caller already handles { success: false, reason },
    // and a throw would surface as a 500 with the detail kept
    // server-side, which is exactly the wrong way to say
    // something this deliberate.
    const posture = describeWithdrawalPosture();

    if (!posture.creationAllowed) {

        return {
            success: false,
            reason: WITHDRAWAL_ERROR.WITHDRAWALS_UNAVAILABLE
        };

    }

    const validation = validateWithdrawalRequest(request);

    if (!validation.valid) {
        return { success: false, reason: validation.reason };
    }

    const { amount, currency, idempotencyKey, destinationId } =
        validation.value;

    const client = await db.connect();

    try {

        await client.query("BEGIN");

        // ---- serialise this user ----
        const wallet = await client.query(
            `
            SELECT available_balance
            FROM wallets
            WHERE user_id = $1
            FOR UPDATE
            `,
            [userId]
        );

        if (wallet.rows.length === 0) {

            // Every registered user has a wallet
            // (AuthService.js:257), so this means the caller is
            // not a user this platform holds funds for.
            await client.query("ROLLBACK");

            return {
                success: false,
                reason: WITHDRAWAL_ERROR.WALLET_NOT_FOUND
            };

        }

        // ---- partner accounts never withdraw (plan §8) ----
        // Inside the wallet lock, before any reservation
        // row or balance movement: a marked influencer
        // account is refused outright. Defence in depth -
        // the promo ledger has no withdraw route, and this
        // closes the real-wallet side while marked.
        const account = await client.query(
            `
            SELECT account_type
            FROM users
            WHERE id = $1
            `,
            [userId]
        );

        if (account.rows[0]?.account_type === "influencer") {

            await client.query("ROLLBACK");

            return {
                success: false,
                reason:
                    WITHDRAWAL_ERROR
                        .PARTNER_ACCOUNT_NOT_WITHDRAWABLE
            };

        }

        // ---- the active cap, inside the lock ----
        //
        // The four states that still hold locked_balance, and no
        // others. See WITHDRAWAL_HOLDING_STATES above for why
        // each is here; the short version is that a cap counting
        // only RESERVED would stop bounding anything the moment a
        // payout worker existed to move rows out of it.
        //
        // The three excluded states are excluded BY ABSENCE from
        // this list, not by arithmetic elsewhere - there is no
        // subtraction for a terminal row to get wrong.
        //
        // Identical in shape and membership to the predicate in
        // LedgerReconciliation.js. The two answer different
        // questions - "may this user open another" and "does this
        // wallet's locked_balance add up" - but both are asking
        // which withdrawals hold money, and they must never give
        // different answers to that.
        const active = await client.query(
            `
            SELECT COUNT(*)::int AS n
            FROM withdrawals
            WHERE user_id = $1
            AND status IN (
                'RESERVED', 'SUBMITTING', 'SUBMITTED',
                'REVIEW_REQUIRED'
            )
            `,
            [userId]
        );

        if (active.rows[0].n >= MAX_ACTIVE_WITHDRAWALS) {

            await client.query("ROLLBACK");

            return {
                success: false,
                reason: WITHDRAWAL_ERROR.TOO_MANY_ACTIVE_WITHDRAWALS
            };

        }

        // ---- sufficient funds, inside the same lock ----
        //
        // Step414: CASH ONLY. available_balance is the cash
        // account; bonus_balance is deliberately NOT selected
        // and never counts here - a bonus-only wallet (cash 0,
        // any bonus) is refused INSUFFICIENT_FUNDS, and a
        // cash-short wallet cannot top up from bonus.
        //
        // Compared as BigInt so a balance beyond 2^53 cannot be
        // made to look sufficient by rounding. No floating-point
        // arithmetic is involved at any point.
        const available = BigInt(wallet.rows[0].available_balance);

        if (available < BigInt(amount)) {

            await client.query("ROLLBACK");

            return {
                success: false,
                reason: WITHDRAWAL_ERROR.INSUFFICIENT_FUNDS
            };

        }

        // ---- the destination, inside the same lock (CP182c) ----
        //
        // Skipped entirely when none was supplied, which is every
        // existing caller: no query, no round trip, nothing.
        //
        // ---- WHY IN THE TRANSACTION ----
        // Not for the destination's sake - it is immutable and
        // needs no protection - but for the WITHDRAWAL's. A
        // refusal here must leave no trace, and the only way to
        // guarantee that is for the check to share the
        // transaction that would otherwise insert the row and
        // move the balance. Validating before BEGIN would be a
        // check against a state the transaction never saw;
        // validating after COMMIT would be an apology.
        //
        // So the client is passed as `db`. getOwnedDestination
        // takes an injectable db and only ever issues a SELECT,
        // so it joins this transaction rather than opening one.
        //
        // ---- WHY AFTER THE BALANCE CHECK ----
        // The order of refusals is the order of costs. Amount,
        // currency and key are refused before a connection is
        // taken; wallet, cap and funds are refused by statements
        // this transaction must run anyway. A destination lookup
        // is one extra SELECT, so it goes last among the guards -
        // a caller who cannot afford the withdrawal is told that
        // without a query about where they wanted it sent.
        //
        // The wallet lock is NOT moved. It is still the first
        // statement after BEGIN, exactly as before, and the three
        // guards it serialises are unchanged.
        //
        // ---- WHY THE DESTINATION IS NOT LOCKED ----
        // An archive committing between this SELECT and our
        // COMMIT would leave a reservation naming a
        // just-archived destination, and that is correct rather
        // than tolerated: archiving means "do not use this for
        // NEW withdrawals from here on", and this withdrawal was
        // validated before it. The row remains readable forever -
        // migration 013 archives rather than deletes precisely so
        // a withdrawal's reference never dangles. Locking it
        // would buy a stricter linearisation of two operations
        // that do not contend over money, at the cost of a lock
        // ordering this repository has not needed.
        let destinationRow = null;

        if (destinationId !== null) {

            const owned = await getOwnedDestination(
                userId, destinationId, { db: client });

            if (!owned.success) {

                await client.query("ROLLBACK");

                return { success: false, reason: owned.reason };

            }

            // ---- THE ASSET MUST MATCH THE WITHDRAWAL ----
            //
            // Both are CHECK-constrained to USDT today, so this
            // cannot currently fail. It is here because the
            // constraint that makes it redundant lives in two
            // separate tables, and "they happen to agree" is not
            // the same claim as "we checked". The NETWORK is
            // deliberately NOT checked: a withdrawal has no
            // network to check against, and inventing one would
            // be choosing a chain in a guard.
            const matches = checkDestinationMatches(
                owned.destination, { currency });

            if (!matches.ok) {

                await client.query("ROLLBACK");

                return { success: false, reason: matches.reason };

            }

            destinationRow = owned.destination;

        }

        // ---- the record, before the money ----
        //
        // status is left to the column default (RESERVED) rather
        // than passed: 011 defaults it, and naming it here would
        // put the state machine in two places.
        //
        // destination_id is the validated row's OWN id, not the
        // string the caller sent. They are equal by construction
        // here, and taking it from the row means a future change
        // to how a destination is resolved cannot store one id
        // while having checked another.
        const inserted = await client.query(
            `
            INSERT INTO withdrawals (
                user_id,
                amount,
                currency,
                idempotency_key,
                destination_id
            )
            VALUES ($1, $2, $3, $4, $5)
            RETURNING id, user_id, amount, currency, status,
                      idempotency_key, reserved_at, created_at,
                      destination_id
            `,
            [
                userId, amount, currency, idempotencyKey,
                destinationRow === null ? null : destinationRow.id
            ]
        );

        // ---- available -> locked ----
        //
        // The SUM is unchanged: this moves money between two
        // columns of one row, it does not create or destroy any.
        // Written as a relative update rather than a computed
        // absolute so the statement itself states the invariant.
        await client.query(
            `
            UPDATE wallets
            SET available_balance = available_balance - $2,
                locked_balance = locked_balance + $2,
                updated_at = NOW()
            WHERE user_id = $1
            `,
            [userId, amount]
        );

        await client.query("COMMIT");

        return {
            success: true,
            duplicate: false,
            withdrawal: inserted.rows[0]
        };

    } catch (error) {

        await client.query("ROLLBACK").catch(() => {});

        if (error.code === UNIQUE_VIOLATION &&
            error.constraint === IDEMPOTENCY_INDEX) {

            // Already reserved. The rollback above has already
            // undone this attempt's balance move, so the wallet
            // is untouched. The existing row is read back outside
            // the failed transaction and is not modified in any
            // way.
            // destination_id is selected so a duplicate answers
            // with the same shape as the original - including the
            // destination the FIRST request stored, which may
            // differ from the one this repeat named. That is the
            // point of an idempotency key: the reservation it
            // names already exists, and a retry does not get to
            // re-aim it.
            const existing = await db.query(
                `
                SELECT id, user_id, amount, currency, status,
                       idempotency_key, reserved_at, created_at,
                       destination_id
                FROM withdrawals
                WHERE user_id = $1 AND idempotency_key = $2
                `,
                [userId, idempotencyKey]
            );

            return {
                success: true,
                duplicate: true,
                withdrawal: existing.rows[0] || null
            };

        }

        throw error;

    } finally {

        client.release();

    }

}


// ============================================================
// RELEASE - THE RESERVATION, UNDONE
// ============================================================
//
// Returns reserved funds to spendable and closes the request.
// The exact inverse of reserveWithdrawal, and nothing more.
//
// ---- WHY CANCELLED AND NOT A NEW STATE ----
// migration 011 admits exactly two states, RESERVED and
// CANCELLED, because a withdrawal that was never sent can only
// end one way. Release is the transition between them. Phase 011
// deliberately has no SENDING, SENT, SETTLED, FAILED or UNKNOWN:
// each of those is a claim about an external rail, and there is
// no rail. A state machine that can express an outcome the system
// cannot observe is a state machine that will eventually lie.
//
// ---- STILL NO LEDGER ROW ----
// For the same reason reserving writes none. Release moves money
// between two columns of one wallet row; the sum is unchanged, so
// nothing was transferred and wallet_transactions - the record of
// movement - has nothing to record. The withdrawals row, now
// CANCELLED and stamped, is the audit trail.
//
// ---- THE OWNER IS CHECKED, NEVER SUPPLIED ----
// releaseWithdrawal takes userId as an AUTHORISATION argument. It
// is compared against the locked row's user_id and is never used
// to find the wallet. The wallet comes from withdrawal.user_id,
// so even a caller who passes someone else's id cannot redirect
// the money - the mismatch is refused before any balance is read.
// No walletId is accepted from anyone.

/**
 * Releases a RESERVED withdrawal back to spendable balance.
 *
 * ---- LOCK ORDER: WITHDRAWAL, THEN WALLET ----
 * The domain row first and the wallet last, which is the order
 * the payment path already uses (payment_events ->
 * deposit_intents -> wallets). It matters here for a second
 * reason: reserveWithdrawal holds the WALLET and then INSERTS a
 * brand-new withdrawals row, so it never waits on an existing
 * withdrawals row. Nothing in the repository takes these two
 * locks in the opposite order, so no cycle exists.
 *
 * ---- PLAIN FOR UPDATE, NEVER SKIP LOCKED ----
 * A second concurrent release must BLOCK on the withdrawal row,
 * wait for the first to commit, and then observe CANCELLED.
 * SKIP LOCKED would step over the held row and return "not
 * found", which is a different and wrong answer: it would report
 * that nothing happened at the exact moment something did.
 *
 * ---- WHY THE GUARDED UPDATE IS NOT BELT-AND-BRACES ----
 * The row is already held FOR UPDATE, so `AND status =
 * 'RESERVED'` cannot fail under correct locking. It is kept
 * because it is what makes the money move and the state change
 * ONE decision rather than two: if the guard ever matches zero
 * rows, the arithmetic above it is rolled back with it. A future
 * edit that weakened the lock would be caught by the row count
 * instead of silently double-releasing.
 *
 * @param {string} userId       - the authenticated caller.
 *                                Compared, never used to locate.
 * @param {string} withdrawalId
 * @param {object} [options]
 * @param {object} [options.db]
 * @param {Function} [options.afterBalanceMove] - test seam. Runs
 *        inside the transaction, after the wallet has been
 *        written and before the commit. Throwing from it proves
 *        the rollback path leaves nothing behind.
 * @returns {Promise<{success: boolean, reason?: string,
 *                    withdrawal?: object}>}
 *
 * ============================================================
 * RETIRED - LEGACY. NO PRODUCTION CALLERS REMAIN. CP180.5d-alt
 * ============================================================
 *
 * @deprecated Superseded by the canonical cancellation path.
 *
 * HTTP cancellation goes through
 * server/wallet/WithdrawalCancellationAdapter.js ->
 * WithdrawalSettlementService.transitionWithdrawal ->
 * WalletService.releaseLockedWithdrawal, which is the single
 * production implementation of the locked -> available move.
 * CP180.5c redirected the route; a repository scan since then
 * finds this function called from no production file.
 *
 * ---- DO NOT GIVE IT A NEW CALLER ----
 * A second caller would restore exactly the duplication CP180.4
 * recorded as finding F-2: two implementations of one money
 * movement, diverging the first time only one of them is
 * changed. WithdrawalCancelTest pins the count at zero and will
 * fail if it rises.
 *
 * ---- WHY IT IS STILL HERE ----
 * One reason, and it is a good one: WithdrawalReleaseTest
 * section D uses the afterBalanceMove seam above to throw INSIDE
 * the open transaction, after the wallet has been written, and
 * then proves the rollback left nothing behind - the wallet
 * byte-for-byte unchanged, locked still holding the amount, the
 * row still RESERVED and unstamped, released_at still NULL, and
 * the connection returned to the pool.
 *
 * The canonical path exposes no equivalent seam, so deleting
 * this would delete that coverage. Adding one is a production
 * change to the money chokepoint and belongs to its own
 * checkpoint, not to a retirement.
 *
 * ---- WHAT DELETION REQUIRES ----
 * Reproduce the mid-transaction rollback coverage on the
 * canonical path FIRST, prove it green against PostgreSQL, and
 * only then remove this function and re-point the remaining test
 * call sites. Until that happens this stays, unused and pinned.
 */
export async function releaseWithdrawal(userId, withdrawalId, {
    db = pool,
    afterBalanceMove = null
} = {}) {

    if (typeof withdrawalId !== "string" ||
        !UUID_SHAPE.test(withdrawalId)) {

        return {
            success: false,
            reason: WITHDRAWAL_ERROR.INVALID_WITHDRAWAL_ID
        };

    }

    const client = await db.connect();

    try {

        await client.query("BEGIN");

        // ---- the withdrawal row, first ----
        const held = await client.query(
            `
            SELECT id, user_id, amount, currency, status
            FROM withdrawals
            WHERE id = $1
            FOR UPDATE
            `,
            [withdrawalId]
        );

        if (held.rows.length === 0) {

            await client.query("ROLLBACK");

            return {
                success: false,
                reason: WITHDRAWAL_ERROR.WITHDRAWAL_NOT_FOUND
            };

        }

        const withdrawal = held.rows[0];

        // ---- ownership, before anything is read about money ----
        //
        // The refusal carries the code and nothing else: no
        // amount, no balance, no owner id. A caller who guesses
        // an id belonging to someone else learns that it is not
        // theirs and learns nothing further.
        if (withdrawal.user_id !== userId) {

            await client.query("ROLLBACK");

            return {
                success: false,
                reason: WITHDRAWAL_ERROR.NOT_WITHDRAWAL_OWNER
            };

        }

        // ---- RESERVED is the only releasable state ----
        //
        // A second release lands here, having waited on the row
        // lock above: it sees CANCELLED and refuses. That is the
        // terminal, harmless answer - no funds move twice.
        if (withdrawal.status !== "RESERVED") {

            await client.query("ROLLBACK");

            return {
                success: false,
                reason: WITHDRAWAL_ERROR.WITHDRAWAL_NOT_RESERVED
            };

        }

        // ---- the wallet, derived from the ROW ----
        const wallet = await client.query(
            `
            SELECT available_balance, locked_balance
            FROM wallets
            WHERE user_id = $1
            FOR UPDATE
            `,
            [withdrawal.user_id]
        );

        if (wallet.rows.length === 0) {

            await client.query("ROLLBACK");

            return {
                success: false,
                reason: WITHDRAWAL_ERROR.WALLET_NOT_FOUND
            };

        }

        // ---- the locked column must actually cover it ----
        //
        // Compared as BigInt so a balance beyond 2^53 cannot be
        // made to look sufficient by rounding. If this ever
        // fails, the wallet and the withdrawals table already
        // disagree and returning the funds would turn a
        // detectable inconsistency into invented money.
        const locked = BigInt(wallet.rows[0].locked_balance);
        const amount = BigInt(withdrawal.amount);

        if (locked < amount) {

            await client.query("ROLLBACK");

            return {
                success: false,
                reason: WITHDRAWAL_ERROR.INSUFFICIENT_LOCKED_FUNDS
            };

        }

        // ---- locked -> available ----
        //
        // Relative, so the statement itself states the invariant:
        // one row, two columns, sum unchanged.
        await client.query(
            `
            UPDATE wallets
            SET available_balance = available_balance + $2,
                locked_balance = locked_balance - $2,
                updated_at = NOW()
            WHERE user_id = $1
            `,
            [withdrawal.user_id, withdrawal.amount]
        );

        if (typeof afterBalanceMove === "function") {

            // Deliberately unguarded. A throw here must destroy
            // the transaction, and the catch below rolls it back
            // with the balance move inside it.
            await afterBalanceMove(client, withdrawal);

        }

        // ---- RESERVED -> CANCELLED, in the same transaction ----
        const stamped = await client.query(
            `
            UPDATE withdrawals
            SET status = 'CANCELLED',
                released_at = NOW(),
                updated_at = NOW()
            WHERE id = $1
            AND status = 'RESERVED'
            RETURNING id, user_id, amount, currency, status,
                      idempotency_key, reserved_at, released_at,
                      created_at, updated_at
            `,
            [withdrawalId]
        );

        if (stamped.rowCount !== 1) {

            // Unreachable under the row lock held above. If it is
            // ever reached, the lock is gone and the money move
            // must not survive - so this throws rather than
            // returning, and the catch rolls everything back.
            throw new Error(
                "Release matched " + stamped.rowCount +
                " withdrawal rows; exactly one was required."
            );

        }

        await client.query("COMMIT");

        return { success: true, withdrawal: stamped.rows[0] };

    } catch (error) {

        await client.query("ROLLBACK").catch(() => {});

        throw error;

    } finally {

        client.release();

    }

}


// ============================================================
// REPORT-ONLY SWEEP - DETECTION, NEVER ACTION
// ============================================================

/**
 * How long a RESERVED withdrawal may sit before it is worth an
 * operator's attention.
 *
 * ---- CHOSEN, NOT COPIED ----
 * PaymentEventRecovery uses five minutes because the longest
 * legitimate gap it covers is a single short transaction. Nothing
 * of the sort applies here: a reservation waits for a HUMAN
 * decision, and there is no rail for that decision to act on yet.
 * A day is an order of magnitude beyond any same-day operational
 * turnaround, so anything older is genuinely stuck rather than
 * merely in progress.
 *
 * It is a REPORTING threshold and nothing else. It expires
 * nothing, releases nothing, and has no effect on any balance.
 */
export const WITHDRAWAL_REPORT_GRACE_MS = 24 * 60 * 60_000;

/**
 * Reports long-lived RESERVED withdrawals. Changes nothing.
 *
 * ---- WHY THIS SWEEP DOES NOT CLAIM ROWS ----
 * PaymentEventRecovery has two paths: a dormant one that runs a
 * single read-only COUNT, and a claiming one that takes
 * FOR UPDATE SKIP LOCKED because it is about to WRITE. This sweep
 * is permanently the first kind. SKIP LOCKED exists to stop two
 * workers doing the same work twice; two workers counting the
 * same rows is not a problem, so a lock here would be
 * machinery that protects nothing while implying this function
 * might one day act.
 *
 * For the same reason it opens no transaction. A single statement
 * is already atomic, and BEGIN/COMMIT around one SELECT buys
 * nothing but the suggestion that a write might follow.
 *
 * ---- WHY IT DOES NOT EXPIRE ANYTHING ----
 * Phase 011 has NO automatic expiry product decision, and an old
 * reservation is not evidence of anything being wrong. Releasing
 * one because it is old would be inventing a refund the user
 * never asked for. Detection is the whole job; deciding belongs
 * to a person.
 *
 * ---- WHAT IT RETURNS ----
 * Counts and one timestamp. No user ids, no idempotency keys, no
 * per-row detail - there is nothing here an operator needs that
 * would also be worth leaking.
 *
 * @param {object} [options]
 * @param {object} [options.db]
 * @param {number} [options.graceMs]
 * @returns {Promise<{scanned: number, totalAmount: string,
 *                    oldestReservedAt: (Date|null),
 *                    graceMs: number, mutated: boolean}>}
 */
export async function reapWithdrawals({
    db = pool,
    graceMs = WITHDRAWAL_REPORT_GRACE_MS
} = {}) {

    const stale = await db.query(
        `
        SELECT COUNT(*)::int AS n,
               COALESCE(SUM(amount), 0)::text AS total,
               MIN(reserved_at) AS oldest
        FROM withdrawals
        WHERE status = 'RESERVED'
        AND reserved_at <
            NOW() - ($1::bigint * INTERVAL '1 millisecond')
        `,
        [graceMs]
    );

    const row = stale.rows[0];

    return {
        scanned: row.n,
        totalAmount: row.total,
        oldestReservedAt: row.oldest,
        graceMs,

        // Stated, not implied. A caller reading this summary is
        // told in the data itself that nothing was changed.
        mutated: false
    };

}


export default reserveWithdrawal;

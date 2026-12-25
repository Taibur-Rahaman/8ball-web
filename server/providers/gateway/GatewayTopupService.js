// ============================================================
// GATEWAY TOPUP SERVICE - Wave24-C
// ============================================================
//
// The provider-neutral half of a topup: the durable row, the
// status transitions, and the ONE place a gateway event becomes
// balance. DemoGateway and NowPaymentsGateway differ only in how
// a topup is opened and how a webhook is verified/parsed; from
// the normalised event onwards there is a single code path, so
// the demo flow Sir checks locally is the flow NOWPayments will
// run later.
//
// ---- IDEMPOTENCY, THREE LAYERS ----
//
//   1. Create: unique (provider, idempotency_key). A retried
//      create returns the existing topup, never a second one.
//   2. Webhook: the topup row is taken FOR UPDATE and
//      credited_at is stamped in the same transaction as the
//      credit. A redelivered "finished" sees credited_at set
//      and answers duplicate without touching the wallet.
//   3. Ledger: WalletService.credit writes provider+external_id,
//      covered by the partial unique index from migration 007
//      (idx_wallet_transactions_external_identity). Even if the
//      two layers above were bypassed, PostgreSQL refuses the
//      second credit and the balance update rolls back with it.
//
// ---- WHAT NEVER CREDITS ----
//
// waiting / confirming / confirmed / sending (recorded, pending),
// partially_paid and unknown statuses (held, no credit), and
// failed / expired / refunded (terminal, no credit). An amount
// that does not match the topup exactly never credits either.
// A terminal topup ignores later events, so a late "finished"
// after "expired" cannot resurrect it, and a late "failed" after
// a credit cannot un-credit it.

import pool from "../../config/database.js";
import WalletService from "../../services/WalletService.js";
import {
    GATEWAY_LEDGER_TYPE,
    isCreditableStatus,
    isTerminalStatus,
    TOPUP_STATUS
} from "./PaymentGateway.js";

const COLUMNS = `
    id, user_id, provider, external_id, idempotency_key,
    amount_units, currency, status, credited_at,
    network, pay_address, pay_amount, deposit_intent_id,
    created_at, updated_at
`;

/** Public shape of a topup row. No internal linkage beyond ids. */
export function toPublicTopup(row) {
    if (!row) {
        return null;
    }
    return {
        id: row.id,
        provider: row.provider,
        externalId: row.external_id,
        amountUnits: Number(row.amount_units),
        currency: row.currency,
        status: row.status,
        credited: row.credited_at !== null &&
            row.credited_at !== undefined,
        // Step 406: the provider's pay instructions, when the
        // create call recorded them (migration 083). Public
        // data the player must see to pay; null on demo rows
        // and on rows opened before the provider answered.
        network: row.network ?? null,
        payAddress: row.pay_address ?? null,
        payAmount: row.pay_amount ?? null,
        demo: row.provider === "DEMO",
        createdAt: row.created_at,
        updatedAt: row.updated_at
    };
}

/**
 * Open a topup row, or return the existing one for a retried
 * idempotency key. The INSERT ... ON CONFLICT is the barrier;
 * there is no preceding SELECT for two concurrent creates to
 * both pass.
 */
export async function openTopup({
    userId, provider, externalId, idempotencyKey, amountUnits,
    db = pool
}) {

    const inserted = await db.query(
        `INSERT INTO gateway_topups (
             user_id, provider, external_id, idempotency_key,
             amount_units, currency, status
         ) VALUES ($1, $2, $3, $4, $5, 'USDT', $6)
         ON CONFLICT (provider, idempotency_key) DO NOTHING
         RETURNING ${COLUMNS}`,
        [userId, provider, externalId, idempotencyKey,
            amountUnits, TOPUP_STATUS.WAITING]);

    if (inserted.rows.length > 0) {
        return { topup: inserted.rows[0], replayed: false };
    }

    const existing = await db.query(
        `SELECT ${COLUMNS} FROM gateway_topups
          WHERE provider = $1 AND idempotency_key = $2`,
        [provider, idempotencyKey]);

    // A replay under a DIFFERENT user is not a replay, it is a
    // key collision: refuse rather than hand one player another
    // player's topup.
    if (existing.rows.length === 0 ||
        existing.rows[0].user_id !== userId) {
        return { topup: null, replayed: true, conflict: true };
    }

    return { topup: existing.rows[0], replayed: true };

}

/** One topup owned by one user, or null. */
export async function getOwnedTopup(userId, topupId, db = pool) {
    const result = await db.query(
        `SELECT ${COLUMNS} FROM gateway_topups
          WHERE id = $1 AND user_id = $2`,
        [topupId, userId]);
    return result.rows[0] ?? null;
}


/**
 * Step 406: bind a provisionally-opened NOWPayments topup to
 * the provider payment the canonical intent rail created.
 * Only a row still carrying its provisional external id may
 * be bound, and only once: the UPDATE predicate is the guard,
 * so a concurrent binder or a replay can never re-aim a row
 * at a second payment. Returns the bound row or null.
 */
export async function bindTopupPayment({
    topupId, provisionalExternalId, externalId,
    network = null, payAddress = null, payAmount = null,
    depositIntentId = null, db = pool
}) {
    const result = await db.query(
        `UPDATE gateway_topups
            SET external_id = $3,
                network = $4,
                pay_address = $5,
                pay_amount = $6,
                deposit_intent_id = $7,
                updated_at = NOW()
          WHERE id = $1 AND external_id = $2
            AND status = 'waiting' AND credited_at IS NULL
          RETURNING ${COLUMNS}`,
        [topupId, provisionalExternalId, externalId, network,
            payAddress, payAmount, depositIntentId]);
    return result.rows[0] ?? null;
}

/**
 * Step 406: a provider create that was deterministically
 * REFUSED leaves no payment to pay to, so the provisional
 * row is terminally failed instead of waiting forever. An
 * INDETERMINATE create must NEVER come here: a payment may
 * exist provider-side, so that row stays waiting for
 * reconciliation (see MoneyRailsReconciliation).
 */
export async function failProvisionalTopup({
    topupId, provisionalExternalId, db = pool
}) {
    const result = await db.query(
        `UPDATE gateway_topups
            SET status = 'failed', updated_at = NOW()
          WHERE id = $1 AND external_id = $2
            AND status = 'waiting' AND credited_at IS NULL
          RETURNING ${COLUMNS}`,
        [topupId, provisionalExternalId]);
    return result.rows[0] ?? null;
}

/**
 * Apply one normalised gateway event:
 *   { provider, externalId, status, amountUnits|null }
 *
 * Returns { outcome, topup } where outcome is one of:
 *   CREDITED          finished, credited exactly once, now
 *   DUPLICATE         finished again; already credited, no-op
 *   RECORDED          pending/review status recorded, no credit
 *   TERMINAL_NO_CREDIT failed/expired/refunded, no credit
 *   IGNORED_TERMINAL  event arrived after a terminal state
 *   AMOUNT_MISMATCH   finished but amount differs; no credit
 *   NOT_FOUND         no such topup for this provider
 *   REAL_MONEY_CREDIT_DISABLED  non-DEMO finished event;
 *                     no credit until CP250 is wired here
 */
export async function applyGatewayEvent(event, db = pool) {

    const status = typeof event?.status === "string"
        ? event.status.trim().toLowerCase()
        : "";

    const client = await db.connect();

    try {

        await client.query("BEGIN");

        const found = await client.query(
            `SELECT ${COLUMNS} FROM gateway_topups
              WHERE provider = $1 AND external_id = $2
              FOR UPDATE`,
            [event.provider, event.externalId]);

        if (found.rows.length === 0) {
            await client.query("ROLLBACK");
            return { outcome: "NOT_FOUND", topup: null };
        }

        const topup = found.rows[0];

        // Already credited: a redelivered finished is a duplicate,
        // anything else is late noise. Neither moves money.
        if (topup.credited_at) {
            await client.query("COMMIT");
            return {
                outcome: isCreditableStatus(status)
                    ? "DUPLICATE"
                    : "IGNORED_TERMINAL",
                topup
            };
        }

        // Terminal without credit (failed/expired/refunded):
        // nothing later may resurrect it.
        if (isTerminalStatus(topup.status)) {
            await client.query("COMMIT");
            return { outcome: "IGNORED_TERMINAL", topup };
        }

        if (!isCreditableStatus(status)) {

            const terminal = isTerminalStatus(status);

            // Unknown statuses are recorded as-is only if they are
            // in the known vocabulary; anything else is held by
            // leaving the status untouched. Either way: no credit.
            const known = Object.values(TOPUP_STATUS)
                .includes(status);

            const updated = known
                ? await client.query(
                    `UPDATE gateway_topups
                        SET status = $1, updated_at = NOW()
                      WHERE id = $2
                      RETURNING ${COLUMNS}`,
                    [status, topup.id])
                : { rows: [topup] };

            await client.query("COMMIT");
            return {
                outcome: terminal
                    ? "TERMINAL_NO_CREDIT"
                    : "RECORDED",
                topup: updated.rows[0]
            };

        }

        // ---- finished: the only crediting transition ----
        //
        // Exact amount or no credit (2026-12-17 run43 security
        // review): amountUnits is null when the provider event
        // carries no amount we can trust (missing/unconvertible
        // actually_paid, unsigned-amount demo payload). That
        // HOLDS as a mismatch - it must never fall through to
        // crediting the row amount, or the day the non-DEMO
        // guard below is replaced by CP250 wiring a finished
        // IPN with no trustworthy amount would credit in full.
        // No status change, so a corrected redelivery can still
        // credit. The server's own demo signedEvent always
        // carries the exact safe-integer amount.
        if (!Number.isSafeInteger(event.amountUnits) ||
            Number(event.amountUnits) !== Number(topup.amount_units)) {
            await client.query("COMMIT");
            return { outcome: "AMOUNT_MISMATCH", topup };
        }

        const demo = topup.provider === "DEMO";

        // Wave24 merge guard (2026-12-17): DEMO is the only
        // provider that may credit today. A real-money gateway
        // event (NOWPayments) must NOT credit through this
        // service until the CP250 compliance decision
        // (executionPermitted) is wired into this path - the
        // existing PaymentCreditProcessor remains the only
        // real-money credit path. Fail closed, no status
        // change, so a redelivery after that wiring can still
        // be applied deliberately.
        if (!demo) {
            await client.query("COMMIT");
            return {
                outcome: "REAL_MONEY_CREDIT_DISABLED",
                topup
            };
        }

        // Balance + ledger in THIS transaction, under the topup
        // row lock. provider+external_id on the ledger row is
        // layer 3 of the idempotency (migration 007 index).
        const wallet = await WalletService.credit(
            topup.user_id,
            Number(topup.amount_units),
            GATEWAY_LEDGER_TYPE[topup.provider] ?? "DEPOSIT",
            topup.id,
            demo
                ? "DEMO TOPUP (demo gateway, no real money)"
                : "Deposit via NOWPayments",
            {
                client,
                provider: topup.provider,
                externalId: topup.external_id
            });

        const updated = await client.query(
            `UPDATE gateway_topups
                SET status = $1, credited_at = NOW(),
                    updated_at = NOW()
              WHERE id = $2
              RETURNING ${COLUMNS}`,
            [TOPUP_STATUS.FINISHED, topup.id]);

        await client.query("COMMIT");

        return {
            outcome: "CREDITED",
            topup: updated.rows[0],
            wallet
        };

    } catch (error) {

        await client.query("ROLLBACK").catch(() => {});

        // Layer 3 fired: the ledger already holds this payment
        // identity. That is a duplicate delivery, not a failure.
        if (error && error.code === "23505") {
            const existing = await db.query(
                `SELECT ${COLUMNS} FROM gateway_topups
                  WHERE provider = $1 AND external_id = $2`,
                [event.provider, event.externalId]);
            return {
                outcome: "DUPLICATE",
                topup: existing.rows[0] ?? null
            };
        }

        throw error;

    } finally {
        client.release();
    }

}

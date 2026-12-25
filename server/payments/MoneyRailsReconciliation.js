// ============================================================
// MONEY RAILS RECONCILIATION REPORT - Step 406
// ============================================================
//
// Read-only operational report over the two NOWPayments
// rails. It moves nothing, credits nothing, releases
// nothing: it names the rows a human or the recovery
// workers must look at, with counts and oldest ages.
//
//   deposits
//     provisionalTopups   gateway rows still carrying the
//                         np_pending_ provisional id (create
//                         in flight or INDETERMINATE - a
//                         payment may exist provider-side)
//     waitingTopups       bound, unpaid, not terminal
//     amountMismatchHeld  finished IPN held by the gateway
//                         surface (status waiting + credited
//                         null is covered by waitingTopups;
//                         the canonical hold lives in
//                         payment_events below)
//     activeIntents       deposit intents awaiting payment
//     heldPaymentEvents   finalised events not credited
//                         (FAILED/REJECTED/RECEIVED) - the
//                         IPN-credit backlog
//   payouts
//     reserved            awaiting instant/admin execution
//     submitting          claim committed, outcome unknown
//     submitted           accepted, awaiting settlement
//     submittedNoReference  SUBMITTED with no provider
//                         reference stored (cannot ask
//                         status(); operator must reconcile
//                         against the provider dashboard)
//     reviewRequired      UNKNOWN ambiguity, funds locked
//     paidWithoutTx       PAID rows missing tx evidence
//                         (must always be zero)
//
// The scheduled job is the existing reaper tick in
// server.js, which already runs reapPaymentEvents +
// reapPayouts + ledger reconciliation; this report is the
// operator read model over the same tables, exposed at
// GET /api/admin/withdrawals/money-report (platform admin).
// Counts only in logs; ids only in the admin response,
// capped per bucket.

import pool from "../config/database.js";
import { describeMoneyRailsPosture }
    from "../config/moneyRails.js";
import { SUPPORTED_DEPOSIT_NETWORKS }
    from "../config/deposits.js";
import { SUPPORTED_PAYOUT_NETWORKS }
    from "./PayoutProviderContract.js";

export const MONEY_REPORT_ID_LIMIT = 20;

async function bucket(db, sql, params = []) {
    const result = await db.query(sql, params);
    const row = result.rows[0] ?? {};
    return {
        count: Number(row.n ?? 0),
        oldestAt: row.oldest ?? null,
        ids: Array.isArray(row.ids)
            ? row.ids.slice(0, MONEY_REPORT_ID_LIMIT)
            : []
    };
}

const idsExpr = (column) =>
    `(ARRAY_AGG(${column} ORDER BY created_at ASC))[1:${MONEY_REPORT_ID_LIMIT}] AS ids`;

export async function moneyRailsReport({
    db = pool,
    env = process.env,
    now = () => new Date().toISOString()
} = {}) {

    const [
        provisionalTopups,
        waitingTopups,
        activeIntents,
        heldPaymentEvents,
        reserved,
        submitting,
        submitted,
        submittedNoReference,
        reviewRequired,
        paidWithoutTx
    ] = await Promise.all([
        bucket(db, `
            SELECT COUNT(*)::int AS n,
                   MIN(created_at) AS oldest,
                   ${idsExpr("id")}
              FROM gateway_topups
             WHERE provider = 'NOWPAYMENTS'
               AND external_id LIKE 'np_pending_%'
               AND status = 'waiting'`),
        bucket(db, `
            SELECT COUNT(*)::int AS n,
                   MIN(created_at) AS oldest,
                   ${idsExpr("id")}
              FROM gateway_topups
             WHERE provider = 'NOWPAYMENTS'
               AND external_id NOT LIKE 'np_pending_%'
               AND status IN ('waiting', 'confirming',
                              'confirmed', 'sending',
                              'partially_paid')
               AND credited_at IS NULL`),
        bucket(db, `
            SELECT COUNT(*)::int AS n,
                   MIN(created_at) AS oldest,
                   ${idsExpr("id")}
              FROM deposit_intents
             WHERE status = 'ACTIVE'
               AND expires_at > NOW()`),
        bucket(db, `
            SELECT COUNT(*)::int AS n,
                   MIN(created_at) AS oldest,
                   ${idsExpr("id")}
              FROM payment_events
             WHERE finalised = TRUE
               AND status IN ('RECEIVED', 'FAILED',
                              'REJECTED')`),
        bucket(db, `
            SELECT COUNT(*)::int AS n,
                   MIN(created_at) AS oldest,
                   ${idsExpr("id")}
              FROM withdrawals WHERE status = 'RESERVED'`),
        bucket(db, `
            SELECT COUNT(*)::int AS n,
                   MIN(created_at) AS oldest,
                   ${idsExpr("id")}
              FROM withdrawals WHERE status = 'SUBMITTING'`),
        bucket(db, `
            SELECT COUNT(*)::int AS n,
                   MIN(created_at) AS oldest,
                   ${idsExpr("id")}
              FROM withdrawals WHERE status = 'SUBMITTED'`),
        bucket(db, `
            SELECT COUNT(*)::int AS n,
                   MIN(created_at) AS oldest,
                   ${idsExpr("id")}
              FROM withdrawals
             WHERE status = 'SUBMITTED'
               AND provider_reference IS NULL`),
        bucket(db, `
            SELECT COUNT(*)::int AS n,
                   MIN(created_at) AS oldest,
                   ${idsExpr("id")}
              FROM withdrawals
             WHERE status = 'REVIEW_REQUIRED'`),
        bucket(db, `
            SELECT COUNT(*)::int AS n,
                   MIN(created_at) AS oldest,
                   ${idsExpr("id")}
              FROM withdrawals
             WHERE status = 'PAID'
               AND (provider_tx_id IS NULL
                    OR provider IS NULL)`)
    ]);

    const deposits = {
        provisionalTopups,
        waitingTopups,
        activeIntents,
        heldPaymentEvents
    };
    const payouts = {
        reserved,
        submitting,
        submitted,
        submittedNoReference,
        reviewRequired,
        paidWithoutTx
    };

    // Attention = rows no automatic path will resolve
    // without a human or a config fix. Waiting/active/
    // submitted-with-reference are normal in-flight states.
    const attention =
        provisionalTopups.count +
        heldPaymentEvents.count +
        submitting.count +
        submittedNoReference.count +
        reviewRequired.count +
        paidWithoutTx.count;

    return {
        generatedAt: now(),
        posture: describeMoneyRailsPosture(env, {
            liveDepositNetworks: SUPPORTED_DEPOSIT_NETWORKS,
            livePayoutNetworks: SUPPORTED_PAYOUT_NETWORKS
        }),
        deposits,
        payouts,
        attention,
        healthy: attention === 0
    };

}

export default moneyRailsReport;

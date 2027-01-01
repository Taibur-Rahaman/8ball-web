// ============================================================
// DEPOSIT RAIL SERVICE
// ============================================================
//
// Opens a deposit for a player end to end:
//
//   1. createIntent      -> a server reference bound to the user
//   2. provider.create   -> NOWPayments payment for that reference
//   3. record            -> address, amount and payment id on the
//                           intent row, so the player can be shown
//                           where to pay and the webhook can match
//
// Money never moves here. Credit happens only when a verified
// provider event arrives on the webhook and PaymentCreditProcessor
// matches it to this intent by reference. This service hands the
// player an address; it does not believe anything about payment.
//
// Provider failure after the intent row exists:
//   REFUSED       -> the intent is CANCELLED (nothing to pay to)
//   INDETERMINATE -> the intent stays ACTIVE and is reported for
//                    review; a payment MAY exist provider-side and
//                    must not be created twice for the same reference

import pool from "../config/database.js";
import { createIntent, INTENT_ERROR } from "./DepositIntentService.js";
import {
    createPayment,
    CREATE_OUTCOME
} from "../providers/nowpayments/client.js";
import { PROVIDER_ID } from "../providers/nowpayments/config.js";
import {
    depositNetwork,
    isSupportedNetwork,
    SUPPORTED_DEPOSIT_NETWORKS
} from "../config/deposits.js";
import {
    depositLimits,
    depositRailEnabled,
    effectiveDepositNetworks
} from "../config/moneyRails.js";

export const RAIL_ERROR = Object.freeze({
    PROVIDER_REFUSED: "PROVIDER_REFUSED",
    PROVIDER_INDETERMINATE: "PROVIDER_INDETERMINATE",
    NETWORK_UNSUPPORTED: "NETWORK_UNSUPPORTED",
    // Step 406: the configured deposit ceiling. Refused
    // before any intent row exists, like the network gate.
    AMOUNT_TOO_LARGE: "DEPOSIT_AMOUNT_TOO_LARGE",
    MAX_NOT_CONFIGURED: "DEPOSIT_MAX_NOT_CONFIGURED"
});

export async function openDeposit(userId, request, options = {}) {

    const env = options.env ?? process.env;
    const db = options.pool ?? pool;
    const create = options.createPayment ?? createPayment;

    // ---- THE NETWORK ALLOWLIST IS A PARAMETER (13 Dec 2026,
    // NETWORK_UNSUPPORTED fix) ----
    //
    // The same seam validateObservation and createPayment already
    // provide (CP218): it defaults to SUPPORTED_DEPOSIT_NETWORKS,
    // so production behaviour is unchanged - the rail still
    // refuses every network that is not allowlisted. A test passes
    // TEST_NETWORKS through the route factory instead, so the
    // HTTP intent path is exercisable without activating a real
    // chain or a live provider. The list is checked here AND
    // handed to the provider call, so the two gates cannot
    // disagree about which networks are open.
    // Step 406: the default allowlist is the EFFECTIVE one -
    // the sandbox env list in sandbox mode with the enable
    // flag, otherwise the (empty) live source allowlist.
    // Tests still inject their own list through options.
    const networks = options.networks ??
        effectiveDepositNetworks(env, SUPPORTED_DEPOSIT_NETWORKS);

    // Step504: the wallet UI posts {amount, currency} with no
    // network. depositNetwork(env) reads the LIVE allowlist
    // (empty), so sandbox deposits died NETWORK_UNSUPPORTED
    // even with the sandbox rail on. Default to the sole
    // effective network, exactly like NowPaymentsGateway.
    const network = typeof request?.network === "string" &&
        request.network.trim() !== ""
        ? request.network.trim().toUpperCase()
        : depositNetwork(env) ??
            (networks.length === 1 ? networks[0] : null);

    if (!network || !isSupportedNetwork(network, networks)) {
        return { success: false, reason: RAIL_ERROR.NETWORK_UNSUPPORTED };
    }

    // Step 406: deposit ceiling, fail-closed. Only when the
    // rail is enabled in this process (sandbox or live): an
    // enabled rail with no configured maximum opens nothing,
    // and an amount above the maximum is refused BEFORE the
    // intent row exists. The minimum stays where it was -
    // checkDepositMinimum inside the provider client, before
    // any socket. Injected-network test calls with the rail
    // disabled keep their previous behaviour exactly.
    if (depositRailEnabled(env) && options.networks === undefined) {
        const limits = depositLimits(env);
        if (!limits.maxConfigured) {
            return {
                success: false,
                reason: RAIL_ERROR.MAX_NOT_CONFIGURED
            };
        }
        const amount = request?.amount;
        if (Number.isSafeInteger(amount) &&
            amount > limits.maxUnits) {
            return {
                success: false,
                reason: RAIL_ERROR.AMOUNT_TOO_LARGE,
                maxUnits: limits.maxUnits
            };
        }
    }

    const intentOutcome = await createIntent(userId, request, {
        db
    });

    if (!intentOutcome.success) {
        return intentOutcome;
    }

    const { reference, intent } = intentOutcome;

    const provider = await create({
        network,
        amountUnits: Number(intent.amount),
        orderId: reference
    }, {
        env,
        networks,
        ...(options.fetchImpl
            ? { fetchImpl: options.fetchImpl }
            : {})
    });

    if (provider.outcome === CREATE_OUTCOME.CREATED) {

        await db.query(
            `
            UPDATE deposit_intents
            SET provider = $2,
                provider_payment_id = $3,
                network = $4,
                pay_currency = $5,
                pay_address = $6,
                pay_amount = $7,
                provider_opened_at = NOW(),
                updated_at = NOW()
            WHERE id = $1
            `,
            [
                intent.id,
                PROVIDER_ID,
                provider.paymentId,
                network,
                provider.payCurrency,
                provider.payAddress,
                provider.payAmount || null
            ]
        );

        return {
            success: true,
            reference,
            intent,
            deposit: {
                provider: PROVIDER_ID,
                paymentId: provider.paymentId,
                network,
                payCurrency: provider.payCurrency,
                payAddress: provider.payAddress,
                payAmount: provider.payAmount || null
            }
        };

    }

    if (provider.outcome === CREATE_OUTCOME.REFUSED) {

        await db.query(
            `
            UPDATE deposit_intents
            SET status = 'CANCELLED', updated_at = NOW()
            WHERE id = $1 AND status = 'ACTIVE'
            `,
            [intent.id]
        );

        console.error(
            "[payments] provider refused deposit:",
            provider.reason, provider.httpStatus ?? "");

        return {
            success: false,
            reason: RAIL_ERROR.PROVIDER_REFUSED,
            providerReason: provider.reason
        };

    }

    console.error(
        "[payments] provider INDETERMINATE for intent",
        intent.id, provider.reason);

    return {
        success: false,
        reason: RAIL_ERROR.PROVIDER_INDETERMINATE,
        providerReason: provider.reason,
        intentId: intent.id
    };

}

/**
 * What the player may see about one of their own intents.
 * Credit state comes from payment_events, never from the provider
 * field on the intent.
 */
export async function describeDeposit(userId, intentId, options = {}) {

    const db = options.pool ?? pool;

    const found = await db.query(
        `
        SELECT
            i.id, i.status, i.currency, i.amount, i.expires_at,
            i.created_at, i.provider, i.network, i.pay_currency,
            i.pay_address, i.pay_amount,
            (i.expires_at <= NOW()) AS is_expired,
            (
                SELECT COUNT(*)::int FROM payment_events e
                WHERE e.deposit_intent_id = i.id
            ) AS event_count
        FROM deposit_intents i
        WHERE i.id = $1 AND i.user_id = $2
        `,
        [intentId, userId]
    );

    if (found.rows.length === 0) {
        return null;
    }

    const row = found.rows[0];
    const stage = depositStage(row);

    return {
        intentId: row.id,
        stage,
        status: row.status,
        amount: String(row.amount),
        currency: row.currency,
        network: row.network,
        payCurrency: row.pay_currency,
        payAddress: row.pay_address,
        payAmount: row.pay_amount,
        expiresAt: row.expires_at,
        createdAt: row.created_at
    };

}

/** Player-facing stage for one intent row (expiry wins). */
export function depositStage(row) {
    return row.status === "CONSUMED" ? "CONFIRMED"
        : row.status === "CANCELLED" ? "CANCELLED"
        : row.status === "EXPIRED" || row.is_expired ? "EXPIRED"
        : row.event_count > 0 ? "SEEN"
        : row.pay_address ? "AWAITING_PAYMENT"
        : "OPENING";
}

/**
 * Step506 defect8: the player's own recent deposits, for
 * wallet history. An expired/cancelled intent writes no
 * ledger row, so history built from the ledger alone hid
 * it entirely. No pay address/reference leaves here -
 * history needs amount, stage and dates only.
 */
export async function listDeposits(userId, options = {}) {
    const db = options.pool ?? pool;
    const limit = Math.min(50, Math.max(1,
        Number.parseInt(options.limit, 10) || 20));
    const found = await db.query(
        `
        SELECT
            i.id, i.status, i.currency, i.amount,
            i.expires_at, i.created_at, i.network,
            i.pay_currency,
            (i.expires_at <= NOW()) AS is_expired,
            (
                SELECT COUNT(*)::int FROM payment_events e
                WHERE e.deposit_intent_id = i.id
            ) AS event_count,
            (i.pay_address IS NOT NULL) AS pay_address
        FROM deposit_intents i
        WHERE i.user_id = $1
        ORDER BY i.created_at DESC
        LIMIT $2
        `,
        [userId, limit]
    );
    return found.rows.map((row) => ({
        intentId: row.id,
        stage: depositStage(row),
        status: row.status,
        amount: String(row.amount),
        currency: row.currency,
        network: row.network,
        payCurrency: row.pay_currency,
        expiresAt: row.expires_at,
        createdAt: row.created_at
    }));
}

export default openDeposit;

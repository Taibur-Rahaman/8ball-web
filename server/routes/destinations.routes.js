import express from "express";
import pool from "../config/database.js";
import authenticate from "../middleware/authenticate.js";
import {
    createDestination,
    archiveDestination,
    payoutDestinationNetworks,
    DESTINATION_ERROR
} from "../payments/WithdrawalDestinationService.js";

/**
 * /api/payments/destinations - a player's own payout addresses -
 * and GET /api/payments/withdrawals, the player's own requests.
 *
 * Reads and address bookkeeping only. Nothing here moves money:
 * reservation lives in withdrawals.routes.js, settlement in the
 * operator review. The address is validated by the registered
 * network validator inside createDestination; the owner is
 * req.userId from the verified token, never the body.
 *
 * ---- REVIEWED WIRING, PAYOUTS OFF (A17b, 20 Dec 2026) ----
 * POST /destinations deliberately reaches createDestination -
 * that wiring was reviewed under Sir's 20 Dec 2026 fix-all
 * order, which authorised the safest route while deposits and
 * payouts stay OFF. The off switch is the one Sir himself chose
 * on 13 Dec 2026: SUPPORTED_PAYOUT_NETWORKS is empty, so
 * createDestination refuses every network at its supported rung
 * (NETWORK_NOT_SUPPORTED, answered 503 below) before any
 * validator runs and before any row is written. The one
 * exception is the gated sandbox posture (Step497 audit):
 * payoutDestinationNetworks adds the sandbox env list only
 * when NOWPAYMENTS_ENV=sandbox + payout flag + named sandbox
 * networks, matching payout execution, so a sandbox payout
 * address can be saved for testing. Live stays empty. This route
 * passes no allowlist, rail or db override - there is no
 * injection seam here for a caller to widen. Do NOT add a
 * network to the payout allowlist without Sir deciding so;
 * AddressValidatorBoundaryTest A17b-A17d pins this boundary.
 */
const router = express.Router();

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function present(row) {
    return {
        id: row.id,
        network: row.network,
        asset: row.asset,
        address: row.address,
        label: row.label ?? null,
        createdAt: row.created_at
    };
}

router.get("/destinations", authenticate, async (req, res) => {
    try {
        const { rows } = await pool.query(
            `SELECT id, network, asset, address, created_at
               FROM withdrawal_destinations
              WHERE user_id = $1 AND archived_at IS NULL
              ORDER BY created_at DESC`,
            [req.userId]
        );
        return res.json({
            success: true,
            networks: [...payoutDestinationNetworks()],
            destinations: rows.map(present)
        });
    } catch (error) {
        console.error("[payments] destinations list failed:", error.message);
        return res.status(500).json({ success: false, error: "DESTINATIONS_FAILED" });
    }
});

router.post("/destinations", authenticate, async (req, res) => {
    try {
        const body = req.body || {};
        const outcome = await createDestination(req.userId, {
            network: body.network,
            address: body.address,
            asset: "USDT"
        });
        if (!outcome.success) {
            const status =
                outcome.reason === DESTINATION_ERROR.NETWORK_NOT_SUPPORTED ||
                outcome.reason === DESTINATION_ERROR.NO_ADDRESS_VALIDATOR
                    ? 503 : 400;
            return res.status(status).json({ success: false, error: outcome.reason });
        }
        return res.status(outcome.duplicate === true ? 200 : 201).json({
            success: true,
            destination: present(outcome.destination)
        });
    } catch (error) {
        console.error("[payments] destination create failed:", error.message);
        return res.status(500).json({ success: false, error: "DESTINATION_FAILED" });
    }
});

router.delete("/destinations/:id", authenticate, async (req, res) => {
    try {
        if (!UUID_SHAPE.test(req.params.id)) {
            return res.status(400).json({ success: false, error: DESTINATION_ERROR.DESTINATION_NOT_FOUND });
        }
        const outcome = await archiveDestination(req.userId, req.params.id);
        if (!outcome.success) {
            const status = outcome.reason === DESTINATION_ERROR.DESTINATION_NOT_FOUND ? 404
                : outcome.reason === DESTINATION_ERROR.NOT_DESTINATION_OWNER ? 403 : 400;
            return res.status(status).json({ success: false, error: outcome.reason });
        }
        return res.json({ success: true });
    } catch (error) {
        console.error("[payments] destination archive failed:", error.message);
        return res.status(500).json({ success: false, error: "DESTINATION_FAILED" });
    }
});

router.get("/withdrawals", authenticate, async (req, res) => {
    try {
        const { rows } = await pool.query(
            `SELECT w.id, w.status, w.amount::bigint AS amount, w.currency,
                    w.provider, w.provider_tx_id, w.failure_reason,
                    w.created_at, w.paid_at, w.failed_at, w.released_at,
                    d.network AS destination_network, d.address AS destination_address
               FROM withdrawals w
               LEFT JOIN withdrawal_destinations d ON d.id = w.destination_id
              WHERE w.user_id = $1
              ORDER BY w.created_at DESC
              LIMIT 50`,
            [req.userId]
        );
        return res.json({
            success: true,
            withdrawals: rows.map((w) => ({
                id: w.id,
                status: w.status,
                amount: String(w.amount),
                currency: w.currency,
                provider: w.provider,
                providerTxId: w.provider_tx_id,
                failureReason: w.failure_reason,
                network: w.destination_network,
                address: w.destination_address,
                createdAt: w.created_at,
                paidAt: w.paid_at,
                failedAt: w.failed_at,
                releasedAt: w.released_at
            }))
        });
    } catch (error) {
        console.error("[payments] withdrawals list failed:", error.message);
        return res.status(500).json({ success: false, error: "WITHDRAWALS_LIST_FAILED" });
    }
});

export default router;

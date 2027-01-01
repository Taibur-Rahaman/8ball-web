import express from "express";
import pool from "../config/database.js";
import authenticate from "../middleware/authenticate.js";
import { userWriteLimiter } from "../middleware/rateLimit.js";
import { requirePlatformAdmin, isPlatformAdmin } from "../auth/PlatformAdminAuthority.js";
import FairPlayService from "../services/FairPlayService.js";
import BonusWalletService from "../services/BonusWalletService.js";
import { registerInfluencerAdminRoutes }
    from "./adminInfluencer.routes.js";
import {
    getPlatformConfig,
    updatePlatformConfig,
    listPlatformConfigAudit
} from "../services/PlatformConfigService.js";
import InviteRewardService, {
    publicInviteOffer
} from "../services/InviteRewardService.js";
import {credentialStatus,setCredentials,loadCredentials} from "../services/NowPaymentsCredentialService.js";
import {twoFactorStatus,setupTwoFactor,enableTwoFactor,disableTwoFactor,requireAdminTwoFactor} from "../services/AdminTwoFactorService.js";
import { classifyUidQuery, displayUid }
    from "../../shared/identity/publicUid.js";
import AdminOpsService, { flagStatus, audit }
    from "../services/AdminOpsService.js";

/**
 * Admin panel API - /api/admin
 *
 * READ-MOSTLY. The only writes here are account status changes
 * (suspend / reinstate) and platform config changes (the fee
 * and the AI win-target bands, co-founder decisions #6/#8 -
 * validated and audited by PlatformConfigService). No endpoint
 * in this file moves money:
 * deposits are credited only by the provider webhook path,
 * withdrawals only by the payout path, matches only by
 * MatchSettlementService. The panel shows the ledger; it does not
 * edit it.
 *
 * Gated by authenticate + PLATFORM_ADMIN (user_authorities).
 */

const UUID_SHAPE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PAGE_MAX = 200;

function page(query) {
    const limit = Math.min(PAGE_MAX, Math.max(1,
        Number.parseInt(query.limit, 10) || 50));
    const offset = Math.max(0, Number.parseInt(query.offset, 10) || 0);
    return { limit, offset };
}

function safe(handler) {
    return async (req, res) => {
        try {
            await handler(req, res);
        } catch (error) {
            console.error(`[admin] ${req.method} ${req.path}:`, error);
            res.status(500).json({ success: false, error: "ADMIN_QUERY_FAILED" });
        }
    };
}

const num = (v) => (v === null || v === undefined ? 0 : Number(v));

// Human names for platform_fees.source_kind (069 added
// CHALLENGE beside MATCH / TOURNAMENT). The raw kind stays in
// every payload for compatibility; kindLabel is what a person
// reads. Unknown kinds title-case rather than leaking an enum.
const FEE_KIND_LABELS = {
    MATCH: "Match",
    TOURNAMENT: "Tournament",
    CHALLENGE: "Challenge"
};
const feeKindLabel = (kind) => FEE_KIND_LABELS[kind] ||
    String(kind || "").toLowerCase()
        .replace(/(^|_)(\w)/g, (_, __, c) => " " + c.toUpperCase())
        .trim();

export function createAdminRouter({ getLiveState, db = pool } = {}) {

    const router = express.Router(); loadCredentials(db);
    router.use(authenticate, requirePlatformAdmin({
        check: (userId) => isPlatformAdmin(userId, { db })
    }));
    // Step407: admin reads are heavy ledger/live queries and
    // writes suspend accounts / change config. Cap per admin
    // account (120/min) so a stolen admin token cannot script
    // the panel at full speed. Normal panel use is far below.
    router.use(userWriteLimiter({ max: 120, windowMs: 60_000 }));
    router.get("/2fa/status",safe(async(req,res)=>res.json({success:true,...await twoFactorStatus(db,req.userId),supportEmail:(process.env.SUPPORT_EMAIL||"").trim()||null})));
    router.post("/2fa/setup",safe(async(req,res)=>{const r=await setupTwoFactor(db,req.userId);res.status(r.ok?200:400).json({success:r.ok,...r})}));
    router.post("/2fa/enable",safe(async(req,res)=>{const r=await enableTwoFactor(db,req.userId,req.body?.code);res.status(r.ok?200:400).json({success:r.ok,...r})}));
    router.post("/2fa/disable",safe(async(req,res)=>{const r=await disableTwoFactor(db,req.userId,req.body?.code);res.status(r.ok?200:400).json({success:r.ok,...r})}));
    router.use(requireAdminTwoFactor({db}));

    // ---- live view (process memory: sockets + paid sessions) ----

    function liveSnapshot() {
        const live = typeof getLiveState === "function" ? getLiveState() : null;
        const online = new Map();
        if (live?.io?.sockets?.sockets) {
            for (const socket of live.io.sockets.sockets.values()) {
                const userId = socket.data?.userId;
                if (!userId) continue;
                const entry = online.get(userId) || { userId, sockets: 0 };
                entry.sockets += 1;
                online.set(userId, entry);
            }
        }
        const matches = [];
        if (live?.paidGameSessions instanceof Map) {
            const seen = new Set();
            for (const s of live.paidGameSessions.values()) {
                // Step506 defect9: "Matches live" counted
                // every session still in memory - waiting,
                // finished and board-gone residue included.
                // Live = PLAYING, one row per match, and
                // (when the board map is supplied) a board
                // that exists and is not game-over.
                if (!s || !s.matchId || seen.has(s.matchId)) {
                    continue;
                }
                if (s.status && s.status !== "PLAYING") {
                    continue;
                }
                if (live.poolGames instanceof Map) {
                    const game = live.poolGames.get(s.matchId);
                    if (!game || (game.rules &&
                            game.rules.gameOver === true)) {
                        continue;
                    }
                }
                seen.add(s.matchId);
                matches.push({
                    matchId: s.matchId,
                    mode: s.mode,
                    status: s.status,
                    entryFee: num(s.entryFee),
                    players: (s.players || []).map((p) => p.userId),
                    currentTurn: s.currentTurn || null,
                    startedAt: s.startedAt || null
                });
            }
        }
        return { online: [...online.values()], matches };
    }

    async function usernames(ids) {
        const unique = [...new Set(ids.filter((id) => UUID_SHAPE.test(String(id))))];
        if (unique.length === 0) return {};
        const { rows } = await db.query(
            `SELECT id, username, country FROM users WHERE id = ANY($1::uuid[])`,
            [unique]
        );
        return Object.fromEntries(rows.map((r) => [r.id, r]));
    }

    // ---- overview ----

    router.get("/overview", safe(async (req, res) => {
        const live = liveSnapshot();
        const [users, money, matches, deposits, withdrawals, fees] =
            await Promise.all([
                db.query(`
                    SELECT COUNT(*)::int AS total,
                           COUNT(*) FILTER (WHERE status = 'ACTIVE')::int AS active,
                           COUNT(*) FILTER (WHERE created_at > now() - interval '24 hours')::int AS new_24h,
                           COUNT(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS new_7d
                      FROM users`),
                db.query(`
                    SELECT COALESCE(SUM(available_balance),0)::bigint AS available,
                           COALESCE(SUM(locked_balance),0)::bigint AS locked
                      FROM wallets`),
                db.query(`
                    SELECT COUNT(*) FILTER (WHERE status = 'PLAYING')::int AS playing,
                           COUNT(*) FILTER (WHERE status = 'WAITING')::int AS waiting,
                           COUNT(*) FILTER (WHERE finished_at > now() - interval '24 hours')::int AS finished_24h,
                           COALESCE(SUM(pot_amount) FILTER (WHERE finished_at > now() - interval '24 hours'),0)::bigint AS pot_24h
                      FROM matches`),
                db.query(`
                    SELECT COUNT(*) FILTER (WHERE status = 'ACTIVE' AND expires_at > now())::int AS open,
                           COALESCE(SUM(amount) FILTER (WHERE type = 'DEPOSIT_CREDIT' AND created_at > now() - interval '24 hours'),0)::bigint AS credited_24h,
                           COALESCE(SUM(amount) FILTER (WHERE type = 'DEPOSIT_CREDIT'),0)::bigint AS credited_total
                      FROM (
                          SELECT status, NULL::varchar AS type, NULL::bigint AS amount, created_at, expires_at FROM deposit_intents
                          UNION ALL
                          SELECT NULL, type, amount, created_at, NULL::timestamptz FROM wallet_transactions WHERE type = 'DEPOSIT_CREDIT'
                      ) t`),
                db.query(`
                    SELECT COUNT(*) FILTER (WHERE status IN ('RESERVED','SUBMITTING','SUBMITTED','REVIEW_REQUIRED'))::int AS pending,
                           COALESCE(SUM(amount) FILTER (WHERE status IN ('RESERVED','SUBMITTING','SUBMITTED','REVIEW_REQUIRED')),0)::bigint AS pending_amount,
                           COALESCE(SUM(amount) FILTER (WHERE status = 'PAID'),0)::bigint AS paid_total
                      FROM withdrawals`),
                db.query(`
                    SELECT COALESCE(SUM(fee_units),0)::bigint AS total,
                           COALESCE(SUM(fee_units) FILTER (WHERE created_at > now() - interval '24 hours'),0)::bigint AS last_24h,
                           COALESCE(SUM(fee_units) FILTER (WHERE created_at > now() - interval '7 days'),0)::bigint AS last_7d,
                           COUNT(*)::int AS settled
                      FROM platform_fees`)
            ]);
        const u = users.rows[0], m = money.rows[0], mt = matches.rows[0];
        const d = deposits.rows[0], w = withdrawals.rows[0], f = fees.rows[0];
        res.json({
            success: true,
            at: new Date().toISOString(),
            players: { total: u.total, active: u.active, new24h: u.new_24h, new7d: u.new_7d,
                       online: live.online.length },
            balances: { available: num(m.available), locked: num(m.locked) },
            matches: { live: live.matches.length, playingDb: mt.playing, waiting: mt.waiting,
                       finished24h: mt.finished_24h, pot24h: num(mt.pot_24h) },
            deposits: { open: d.open, credited24h: num(d.credited_24h), creditedTotal: num(d.credited_total) },
            withdrawals: { pending: w.pending, pendingAmount: num(w.pending_amount), paidTotal: num(w.paid_total) },
            fees: { total: num(f.total), last24h: num(f.last_24h), last7d: num(f.last_7d), settled: f.settled }
        });
    }));

    // ---- live players + matches ----

    router.get("/live", safe(async (req, res) => {
        const live = liveSnapshot();
        const ids = [
            ...live.online.map((o) => o.userId),
            ...live.matches.flatMap((m) => m.players)
        ];
        const names = await usernames(ids);
        const name = (id) => names[id]?.username || null;
        res.json({
            success: true,
            at: new Date().toISOString(),
            online: live.online.map((o) => ({ ...o, username: name(o.userId) })),
            matches: live.matches.map((m) => ({
                ...m,
                players: m.players.map((id) => ({ userId: id, username: name(id) })),
                currentTurnUsername: name(m.currentTurn)
            }))
        });
    }));

    // ---- players ----

    router.get("/players", safe(async (req, res) => {
        const { limit, offset } = page(req.query);
        const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
        const status = typeof req.query.status === "string" ? req.query.status.toUpperCase() : "";
        const params = [limit, offset];
        const where = [];
        if (q) {
            // Step502: admin search accepts UID XXXX-XXXX
            // or XXXXXXXX (normalized), plus username/email.
            const uidQ = classifyUidQuery(q);
            params.push(`%${q}%`);
            const like = params.length;
            let cond = `(u.username ILIKE $${like} OR u.email ILIKE $${like}`;
            if (uidQ && uidQ.kind === "public") {
                params.push(uidQ.uid);
                cond += ` OR u.public_uid = $${params.length}`;
            }
            where.push(cond + ")");
        }
        if (status) { params.push(status); where.push(`u.status = $${params.length}`); }
        const { rows } = await db.query(`
            SELECT u.id, u.public_uid, u.username, u.email, u.status, u.country, u.level, u.rating,
                   u.created_at, u.last_login_at,
                   COALESCE(w.available_balance,0)::bigint AS available,
                   COALESCE(w.locked_balance,0)::bigint AS locked,
                   COUNT(*) OVER()::int AS total
              FROM users u
              LEFT JOIN wallets w ON w.user_id = u.id
              ${where.length ? "WHERE " + where.join(" AND ") : ""}
             ORDER BY u.created_at DESC
             LIMIT $1 OFFSET $2`, params);
        const live = liveSnapshot();
        const onlineSet = new Set(live.online.map((o) => o.userId));
        res.json({
            success: true,
            total: rows[0]?.total ?? 0, limit, offset,
            players: rows.map((r) => ({
                id: r.id, publicUid: displayUid(r.public_uid, r.id),
                username: r.username, email: r.email, status: r.status,
                country: r.country, level: r.level, rating: r.rating,
                createdAt: r.created_at, lastLoginAt: r.last_login_at,
                available: num(r.available), locked: num(r.locked),
                online: onlineSet.has(r.id)
            }))
        });
    }));

    router.get("/players/:id", safe(async (req, res) => {
        const id = req.params.id;
        if (!UUID_SHAPE.test(id)) {
            return res.status(400).json({ success: false, error: "INVALID_USER_ID" });
        }
        const [user, wallet, tx, matches, deposits, withdrawals, authorities] =
            await Promise.all([
                db.query(`SELECT id, public_uid, username, email, status, country, level, exp, rating,
                                 avatar, created_at, last_login_at
                            FROM users WHERE id = $1`, [id]),
                db.query(`SELECT available_balance::bigint AS available, locked_balance::bigint AS locked
                            FROM wallets WHERE user_id = $1`, [id]),
                db.query(`SELECT id, type, amount::bigint AS amount, balance_before::bigint AS balance_before,
                                 balance_after::bigint AS balance_after, reference_id, description, created_at
                            FROM wallet_transactions WHERE user_id = $1
                           ORDER BY created_at DESC LIMIT 50`, [id]),
                db.query(`SELECT m.id, m.mode, m.status, m.entry_fee::bigint AS entry_fee,
                                 m.pot_amount::bigint AS pot_amount, m.winner_id, m.created_at, m.finished_at,
                                 (m.winner_id = $1) AS won
                            FROM match_players mp JOIN matches m ON m.id = mp.match_id
                           WHERE mp.user_id = $1
                           ORDER BY m.created_at DESC LIMIT 50`, [id]),
                db.query(`SELECT id,
                                 CASE WHEN status = 'ACTIVE' AND expires_at <= now()
                                      THEN 'EXPIRED' ELSE status END AS status,
                                 amount::bigint AS amount, provider, network, pay_address,
                                 pay_amount, created_at, expires_at, consumed_at
                            FROM deposit_intents WHERE user_id = $1
                           ORDER BY created_at DESC LIMIT 20`, [id]),
                db.query(`SELECT id, status, amount::bigint AS amount, provider, provider_tx_id,
                                 failure_reason, created_at, paid_at, failed_at
                            FROM withdrawals WHERE user_id = $1
                           ORDER BY created_at DESC LIMIT 20`, [id]),
                db.query(`SELECT authority, granted_at FROM user_authorities
                           WHERE user_id = $1 AND revoked_at IS NULL`, [id])
            ]);
        if (user.rows.length === 0) {
            return res.status(404).json({ success: false, error: "USER_NOT_FOUND" });
        }
        const live = liveSnapshot();
        const u = user.rows[0];
        const stats = {
            played: matches.rows.filter((m) => m.status === "FINISHED").length,
            won: matches.rows.filter((m) => m.won).length
        };
        res.json({
            success: true,
            player: {
                id: u.id, publicUid: displayUid(u.public_uid, u.id),
                username: u.username, email: u.email, status: u.status,
                country: u.country, level: u.level, exp: u.exp, rating: u.rating,
                avatar: u.avatar, createdAt: u.created_at, lastLoginAt: u.last_login_at,
                online: live.online.some((o) => o.userId === u.id),
                available: num(wallet.rows[0]?.available), locked: num(wallet.rows[0]?.locked),
                authorities: authorities.rows.map((a) => a.authority),
                stats
            },
            transactions: tx.rows.map((t) => ({ ...t, amount: num(t.amount),
                balanceBefore: num(t.balance_before), balanceAfter: num(t.balance_after) })),
            matches: matches.rows.map((m) => ({ ...m, entry_fee: num(m.entry_fee), pot_amount: num(m.pot_amount) })),
            deposits: deposits.rows.map((d) => ({ ...d, amount: num(d.amount) })),
            withdrawals: withdrawals.rows.map((w) => ({ ...w, amount: num(w.amount) }))
        });
    }));

    // Suspend / reinstate. Status is what AuthService checks at
    // login ("Account is suspended."). Balances are untouched.
    router.post("/players/:id/status", safe(async (req, res) => {
        const id = req.params.id;
        const status = String(req.body?.status || "").toUpperCase();
        if (!UUID_SHAPE.test(id)) {
            return res.status(400).json({ success: false, error: "INVALID_USER_ID" });
        }
        if (!["ACTIVE", "SUSPENDED"].includes(status)) {
            return res.status(400).json({ success: false, error: "INVALID_STATUS" });
        }
        if (id === req.userId) {
            return res.status(400).json({ success: false, error: "CANNOT_CHANGE_OWN_STATUS" });
        }
        const { rows } = await db.query(
            `UPDATE users SET status = $2, updated_at = now()
              WHERE id = $1 RETURNING id, username, status`,
            [id, status]
        );
        if (rows.length === 0) {
            return res.status(404).json({ success: false, error: "USER_NOT_FOUND" });
        }
        await audit(db, req.userId, "PLAYER_STATUS", "user", id,
            { status, username: rows[0].username,
              reason: typeof req.body?.reason === "string"
                  ? req.body.reason.slice(0, 500) : null });
        console.log(`[admin] ${req.userId} set ${rows[0].username} status=${status}`);
        res.json({ success: true, player: rows[0] });
    }));

    // ---- ledger ----

    // Step411: bonus grant/revoke (never withdrawable, audited).
    router.post("/players/:id/bonus", safe(async (req, res) => {
        const { amount, reason, idempotencyKey } = req.body || {};
        const out = await BonusWalletService.grantBonus({
            userId: req.params.id, amount: Number(amount),
            grantedBy: req.userId, reason: reason || null,
            idempotencyKey: idempotencyKey || null });
        res.json({ success: true, ...out });
    }));
    router.post("/bonus/:grantId/revoke", safe(async (req, res) => {
        const out = await BonusWalletService.revokeBonus({
            grantId: req.params.grantId, revokedBy: req.userId,
            reason: (req.body || {}).reason || null });
        res.json({ success: true, ...out });
    }));

    router.get("/transactions", safe(async (req, res) => {
        const { limit, offset } = page(req.query);
        const params = [limit, offset];
        const where = [];
        if (typeof req.query.type === "string" && req.query.type) {
            params.push(req.query.type.toUpperCase()); where.push(`t.type = $${params.length}`);
        }
        if (typeof req.query.userId === "string" && UUID_SHAPE.test(req.query.userId)) {
            params.push(req.query.userId); where.push(`t.user_id = $${params.length}`);
        }
        if (typeof req.query.q === "string" && req.query.q.trim()) {
            params.push(`%${req.query.q.trim()}%`); where.push(`u.username ILIKE $${params.length}`);
        }
        const { rows } = await db.query(`
            SELECT t.id, t.user_id, u.username, t.type, t.amount::bigint AS amount,
                   t.balance_before::bigint AS balance_before, t.balance_after::bigint AS balance_after,
                   t.reference_id, t.description, t.created_at,
                   COUNT(*) OVER()::int AS total
              FROM wallet_transactions t
              LEFT JOIN users u ON u.id = t.user_id
              ${where.length ? "WHERE " + where.join(" AND ") : ""}
             ORDER BY t.created_at DESC
             LIMIT $1 OFFSET $2`, params);
        const types = await db.query(`SELECT DISTINCT type FROM wallet_transactions ORDER BY type`);
        res.json({
            success: true, total: rows[0]?.total ?? 0, limit, offset,
            types: types.rows.map((r) => r.type),
            transactions: rows.map((t) => ({
                id: t.id, userId: t.user_id, username: t.username, type: t.type,
                amount: num(t.amount), balanceBefore: num(t.balance_before),
                balanceAfter: num(t.balance_after), referenceId: t.reference_id,
                description: t.description, createdAt: t.created_at
            }))
        });
    }));

    // ---- deposits ----

    router.get("/deposits", safe(async (req, res) => {
        const { limit, offset } = page(req.query);
        const params = [limit, offset];
        const where = [];
        if (typeof req.query.status === "string" && req.query.status) {
            const wanted = req.query.status.toUpperCase();
            if (wanted === "EXPIRED") {
                where.push(`(d.status = 'EXPIRED' OR (d.status = 'ACTIVE' AND d.expires_at <= now()))`);
            } else if (wanted === "ACTIVE") {
                where.push(`(d.status = 'ACTIVE' AND d.expires_at > now())`);
            } else {
                params.push(wanted); where.push(`d.status = $${params.length}`);
            }
        }
        const { rows } = await db.query(`
            SELECT d.id, d.user_id, u.username,
                   CASE WHEN d.status = 'ACTIVE' AND d.expires_at <= now()
                        THEN 'EXPIRED' ELSE d.status END AS status,
                   d.amount::bigint AS amount, d.currency,
                   d.provider, d.provider_payment_id, d.network, d.pay_currency, d.pay_address,
                   d.pay_amount, d.created_at, d.expires_at, d.consumed_at,
                   COUNT(*) OVER()::int AS total
              FROM deposit_intents d
              LEFT JOIN users u ON u.id = d.user_id
              ${where.length ? "WHERE " + where.join(" AND ") : ""}
             ORDER BY d.created_at DESC
             LIMIT $1 OFFSET $2`, params);
        res.json({
            success: true, total: rows[0]?.total ?? 0, limit, offset,
            deposits: rows.map((d) => ({
                id: d.id, userId: d.user_id, username: d.username, status: d.status,
                amount: num(d.amount), currency: d.currency, provider: d.provider,
                providerPaymentId: d.provider_payment_id, network: d.network,
                payCurrency: d.pay_currency, payAddress: d.pay_address, payAmount: d.pay_amount,
                createdAt: d.created_at, expiresAt: d.expires_at, consumedAt: d.consumed_at
            }))
        });
    }));

    // ---- withdrawals (read-only here; approval lands with the payout rail) ----

    router.get("/withdrawals", safe(async (req, res) => {
        const { limit, offset } = page(req.query);
        const params = [limit, offset];
        const where = [];
        if (typeof req.query.status === "string" && req.query.status) {
            params.push(req.query.status.toUpperCase()); where.push(`w.status = $${params.length}`);
        }
        const { rows } = await db.query(`
            SELECT w.id, w.user_id, u.username, w.status, w.amount::bigint AS amount, w.currency,
                   w.provider, w.provider_tx_id, w.failure_reason, w.attempt_count,
                   w.created_at, w.submitted_at, w.paid_at, w.failed_at, w.review_required_at, w.released_at,
                   wd.network AS destination_network, wd.address AS destination_address,
                   COUNT(*) OVER()::int AS total
              FROM withdrawals w
              LEFT JOIN users u ON u.id = w.user_id
              LEFT JOIN withdrawal_destinations wd ON wd.id = w.destination_id
              ${where.length ? "WHERE " + where.join(" AND ") : ""}
             ORDER BY w.created_at DESC
             LIMIT $1 OFFSET $2`, params);
        res.json({
            success: true, total: rows[0]?.total ?? 0, limit, offset,
            withdrawals: rows.map((w) => ({
                id: w.id, userId: w.user_id, username: w.username, status: w.status,
                amount: num(w.amount), currency: w.currency, provider: w.provider,
                providerTxId: w.provider_tx_id, failureReason: w.failure_reason,
                attemptCount: w.attempt_count, destinationNetwork: w.destination_network,
                destinationAddress: w.destination_address,
                createdAt: w.created_at, submittedAt: w.submitted_at, paidAt: w.paid_at,
                failedAt: w.failed_at, reviewRequiredAt: w.review_required_at, releasedAt: w.released_at
            }))
        });
    }));

    // ---- matches ----

    router.get("/matches", safe(async (req, res) => {
        const { limit, offset } = page(req.query);
        const params = [limit, offset];
        const where = [];
        if (typeof req.query.status === "string" && req.query.status) {
            params.push(req.query.status.toUpperCase()); where.push(`m.status = $${params.length}`);
        }
        const { rows } = await db.query(`
            SELECT m.id, m.mode, m.status, m.challenge_id, m.entry_fee::bigint AS entry_fee, m.pot_amount::bigint AS pot_amount,
                   m.winner_id, wu.username AS winner_username,
                   m.created_at, m.started_at, m.finished_at,
                   COALESCE(json_agg(json_build_object('userId', mp.user_id, 'username', pu.username,
                                                       'seat', mp.seat_number, 'status', mp.status)
                            ORDER BY mp.seat_number) FILTER (WHERE mp.id IS NOT NULL), '[]') AS players,
                   pf.fee_units::bigint AS fee_units,
                   COUNT(*) OVER()::int AS total
              FROM matches m
              LEFT JOIN users wu ON wu.id = m.winner_id
              LEFT JOIN match_players mp ON mp.match_id = m.id
              LEFT JOIN users pu ON pu.id = mp.user_id
              LEFT JOIN platform_fees pf ON pf.source_kind = 'MATCH' AND pf.source_id = m.id
              ${where.length ? "WHERE " + where.join(" AND ") : ""}
             GROUP BY m.id, wu.username, pf.fee_units
             ORDER BY m.created_at DESC
             LIMIT $1 OFFSET $2`, params);
        res.json({
            success: true, total: rows[0]?.total ?? 0, limit, offset,
            matches: rows.map((m) => ({
                id: m.id, mode: m.mode, status: m.status, entryFee: num(m.entry_fee),
                pot: num(m.pot_amount), winnerId: m.winner_id, winnerUsername: m.winner_username,
                // Challenge tables (mode CHALLENGE, entry 0) carry
                // no MATCH fee row: their retained fee is the
                // CHALLENGE platform_fees row keyed by the
                // winner's escrow (069), and one challenge can
                // settle many pots, so no exact per-table fee
                // exists to join here without double-counting a
                // King challenge's defences across its tables.
                // challengeId lets the UI say where that fee is
                // accounted instead of showing a bare dash.
                challengeId: m.challenge_id || null,
                fee: m.fee_units === null ? null : num(m.fee_units),
                players: m.players, createdAt: m.created_at, startedAt: m.started_at, finishedAt: m.finished_at
            }))
        });
    }));

    // ---- fair play: reports, review flags, shot records ----
    //
    // Read, plus "I have looked at this". Marking something reviewed
    // changes that one row's status and nothing else: no account,
    // match or balance is touched from here.

    router.get("/fairplay", safe(async (req, res) => {
        const { limit } = page(req.query);
        const r = await FairPlayService.listForReview(db, { limit });
        res.json({
            success: true,
            reports: r.reports.map((x) => ({
                id: x.id, matchId: x.match_id, reason: x.reason, note: x.note, status: x.status,
                createdAt: x.created_at, reporterId: x.reporter_id, reporter: x.reporter,
                reportedId: x.reported_id, reported: x.reported, hasShots: x.has_shots === true
            })),
            flags: r.flags.map((x) => ({
                id: x.id, matchId: x.match_id, kind: x.kind, detail: x.detail, status: x.status,
                createdAt: x.created_at, userId: x.user_id, username: x.username
            }))
        });
    }));

    router.get("/fairplay/matches/:id/shots", safe(async (req, res) => {
        const r = await FairPlayService.getShotRecord(db, req.params.id);
        if (!r.ok) {
            return res.status(r.error === "NOT_FOUND" ? 404 : 400)
                .json({ success: false, error: r.error });
        }
        const names = await usernames(Object.keys(r.record.stats || {}));
        res.json({
            success: true, matchId: r.record.match_id, shotCount: r.record.shot_count,
            shots: r.record.shots, stats: r.record.stats, createdAt: r.record.created_at,
            usernames: Object.fromEntries(Object.entries(names).map(([id, u]) => [id, u.username]))
        });
    }));

    router.post("/fairplay/:kind/:id/reviewed", safe(async (req, res) => {
        const r = await FairPlayService.markReviewed(db, req.params.kind, req.params.id);
        if (!r.ok) {
            return res.status(400).json({ success: false, error: r.error });
        }
        res.json({ success: true, changed: r.changed });
    }));

    // ---- platform fees ----

    router.get("/fees", safe(async (req, res) => {
        const days = Math.min(90, Math.max(1, Number.parseInt(req.query.days, 10) || 30));
        // Every reader here sums platform_fees ONLY, all kinds
        // (MATCH / TOURNAMENT / CHALLENGE since 069). Affiliate
        // rake_generated events are an attribution OF these
        // fees (shares sum to fee_units), never added on top -
        // joining or summing them here would double-count.
        // byKind + totals are ALL TIME; daily + window are the
        // last `days` days. Both scopes are named in the
        // payload so the UI cannot present one as the other.
        const [daily, byKind, recent] = await Promise.all([
            db.query(`
                SELECT date_trunc('day', created_at)::date AS day,
                       SUM(fee_units)::bigint AS fee, SUM(gross_units)::bigint AS gross, COUNT(*)::int AS count
                  FROM platform_fees
                 WHERE created_at > now() - ($1 || ' days')::interval
                 GROUP BY 1 ORDER BY 1`, [String(days)]),
            db.query(`
                SELECT source_kind, SUM(fee_units)::bigint AS fee, SUM(gross_units)::bigint AS gross, COUNT(*)::int AS count
                  FROM platform_fees GROUP BY source_kind ORDER BY source_kind`),
            db.query(`
                SELECT pf.id, pf.source_kind, pf.source_id, e.challenge_id,
                       pf.gross_units::bigint AS gross, pf.fee_units::bigint AS fee,
                       pf.fee_bps, pf.created_at
                  FROM platform_fees pf
                  LEFT JOIN escrows e
                    ON pf.source_kind = 'CHALLENGE' AND e.id = pf.source_id
                 ORDER BY pf.created_at DESC LIMIT 50`)
        ]);
        const byKindRows = byKind.rows.map((r) => ({
            kind: r.source_kind, kindLabel: feeKindLabel(r.source_kind),
            fee: num(r.fee), gross: num(r.gross), count: r.count
        }));
        const dailyRows = daily.rows.map((r) => ({
            day: r.day, fee: num(r.fee), gross: num(r.gross), count: r.count
        }));
        const sum = (rows, key) => rows.reduce((a, r) => a + r[key], 0);
        res.json({
            success: true, days,
            daily: dailyRows,
            window: { fee: sum(dailyRows, "fee"),
                      gross: sum(dailyRows, "gross"),
                      count: sum(dailyRows, "count") },
            byKind: byKindRows,
            totals: { fee: sum(byKindRows, "fee"),
                      gross: sum(byKindRows, "gross"),
                      count: sum(byKindRows, "count") },
            // CHALLENGE source_id is the winner's escrow id
            // (one row per settlement; King defences must not
            // collapse), so challengeId is resolved through
            // that escrow for a traceable source. It is null
            // for MATCH / TOURNAMENT, whose source_id already
            // names the match / tournament.
            recent: recent.rows.map((r) => ({ id: r.id, kind: r.source_kind,
                kindLabel: feeKindLabel(r.source_kind), sourceId: r.source_id,
                challengeId: r.challenge_id || null,
                gross: num(r.gross), fee: num(r.fee), feeBps: r.fee_bps, createdAt: r.created_at }))
        });
    }));

    // ---- platform config (decisions #6 + #8) ----
    //
    // The platform fee (bps) and the AI win-target bands,
    // changeable from the admin panel without a deploy. The
    // whole router is already behind authenticate +
    // PLATFORM_ADMIN; validation bounds and the audit row live
    // in PlatformConfigService. The win-target bands are
    // admin-only data (decision #9): they are returned here
    // and nowhere else - no player-facing payload carries them.

    router.get("/config", safe(async (req, res) => {
        const config = await getPlatformConfig(db);
        res.json({ success: true, config });
    }));

    router.put("/config", safe(async (req, res) => {
        const body = req.body && typeof req.body === "object"
            ? req.body : {};
        const change = {};
        if (Object.hasOwn(body, "platformFeeBps")) {
            change.platformFeeBps = body.platformFeeBps;
        }
        if (Object.hasOwn(body, "aiWinTargetBands")) {
            change.aiWinTargetBands = body.aiWinTargetBands;
        }
        // Level tiers (#3/#5): Sir's cutoffs + enable land
        // here, audited by PlatformConfigService. Ships
        // disabled with null cutoffs until he supplies them.
        if (Object.hasOwn(body, "levelTierConfig")) {
            change.levelTierConfig = body.levelTierConfig;
        }
        // Venue strictness (section 5): thresholds or null
        // (disabled, the shipped state) land here, audited by
        // PlatformConfigService; migration 064 admits the key.
        if (Object.hasOwn(body, "venueStrictness")) {
            change.venueStrictness = body.venueStrictness;
        }
        // Spectate broadcast delay (Wave 5): delay seconds
        // or null (OFF, the shipped state) land here, audited
        // by PlatformConfigService. Storing the key needs the
        // CHECK-widening migration noted there; until it
        // lands this write fails at the database and the OFF
        // default stands - it can never half-apply.
        if (Object.hasOwn(body, "spectateBroadcastDelay")) {
            change.spectateBroadcastDelay =
                body.spectateBroadcastDelay;
        }
        const result = await updatePlatformConfig(
            db, change, req.userId);
        if (!result.ok) {
            return res.status(400).json({
                success: false,
                error: result.error,
                detail: result.detail
            });
        }
        console.log(
            `[admin] ${req.userId} config change: ` +
            (result.changed.join(", ") || "none (already current)"));
        res.json({
            success: true,
            config: result.config,
            changed: result.changed
        });
    }));

    // ---- invite reward (Step460O) ----
    // Admin-set signup reward: type BONUS/COINS/SKIN/
    // AVATAR/FRAME, amount or item, recipient, season +
    // start/end window. Demo/money OFF - BONUS is the
    // non-withdrawable bonus balance, COINS are Coins,
    // items are cosmetics. Writes are validated + audited
    // by InviteRewardService; outside the window no
    // reward is granted.
    router.get("/invite-reward", safe(async (req, res) => {
        const config = await InviteRewardService.getConfig(db);
        res.json({
            success: true,
            config,
            offer: publicInviteOffer(config),
            audit: await InviteRewardService.listAudit(
                db, req.query.limit),
            grants: await InviteRewardService.listGrants(
                db, req.query.limit)
        });
    }));

    router.put("/invite-reward", safe(async (req, res) => {
        const body = req.body && typeof req.body === "object"
            ? req.body : {};
        const result = await InviteRewardService.setConfig(
            db,
            Object.hasOwn(body, "config") ? body.config : body,
            req.userId);
        if (!result.ok) {
            return res.status(400).json({
                success: false,
                error: result.error,
                detail: result.detail
            });
        }
        console.log(
            `[admin] ${req.userId} invite reward config ` +
            (result.changed ? "changed" : "unchanged"));
        res.json({
            success: true,
            config: result.config,
            offer: publicInviteOffer(result.config),
            changed: result.changed
        });
    }));

    router.get("/nowpayments", safe(async(req,res)=>res.json({success:true,...await credentialStatus(db)})));
    router.put("/nowpayments", safe(async(req,res)=>{const r=await setCredentials(db,req.body,req.userId);if(!r.ok)return res.status(400).json({success:false,error:r.error});console.log(`[admin] ${req.userId} NOWPayments credentials changed: ${r.changed.join(",")||"none"}`);res.json({success:true,changed:r.changed,...await credentialStatus(db)})}));
    router.get("/config/audit", safe(async (req, res) => {
        const audit = await listPlatformConfigAudit(
            db, req.query.limit);
        res.json({ success: true, audit });
    }));

    // ---- partner ("influencer") accounts (plan §8) ----
    // Behind the same authenticate + PLATFORM_ADMIN gate
    // as the whole router. Ships disabled: config reports
    // programEnabled false / cap null until Sir answers
    // cap + disclosure and an admin enables it with a
    // reason. See adminInfluencer.routes.js.
    registerInfluencerAdminRoutes(router, { db, safe });

    // ---- launch ops (Step414): support queue, announcements,
    // audit log, flag status, stuck-match void, audited cash
    // adjustment. All logic + money writes live in
    // AdminOpsService; this router stays read-mostly SQL.
    const ops = (fn, status = 200) => safe(async (req, res) => {
        const r = await fn(req);
        if (r && r.ok === false) {
            return res.status(r.error === "NOT_FOUND" ? 404 : 400)
                .json({ success: false, error: r.error,
                        ...(r.message ? { message: r.message } : {}) });
        }
        res.status(status).json({ success: true, ...r });
    });

    router.get("/flags", safe(async (req, res) => {
        res.json({ success: true, flags: flagStatus() });
    }));

    router.get("/support", safe(async (req, res) => {
        const { limit, offset } = page(req.query);
        const r = await AdminOpsService.listSupport(db,
            { status: req.query.status || "", limit, offset });
        res.json({ success: true, ...r, limit, offset, supportEmail:(process.env.SUPPORT_EMAIL||"").trim()||null });
    }));

    router.post("/support/:id/status", ops((req) =>
        AdminOpsService.setSupportStatus(db, req.userId, req.params.id, req.body)));

    router.get("/announcements", safe(async (req, res) => {
        res.json({ success: true,
            announcements: await AdminOpsService.listAnnouncements(db) });
    }));

    router.post("/announcements", ops((req) =>
        AdminOpsService.createAnnouncement(db, req.userId, req.body), 201));

    router.post("/announcements/:id/deactivate", ops((req) =>
        AdminOpsService.deactivateAnnouncement(db, req.userId, req.params.id)));

    router.get("/audit", safe(async (req, res) => {
        const { limit, offset } = page(req.query);
        const r = await AdminOpsService.listAudit(db, { limit, offset });
        res.json({ success: true, ...r, limit, offset });
    }));

    router.post("/players/:id/balance-adjust", ops((req) =>
        AdminOpsService.adjustBalance(db, req.userId, req.params.id, req.body)));

    router.post("/matches/:id/void", ops((req) =>
        AdminOpsService.voidStuckMatch(db, req.userId, req.params.id, req.body)));

    return router;
}

export default createAdminRouter;

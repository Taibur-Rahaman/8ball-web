// ============================================================
// ADMIN OPS (Step414, 2026-12-25) - launch operations surface
// ============================================================
// Support queue, announcements, general admin audit log,
// read-only feature-flag status, stuck-match void and the one
// audited balance adjustment. Every mutation requires a reason
// (where money/status moves) and writes admin_audit_log in the
// same call. Money rails stay governed by their allowlists:
// nothing here enables deposits/payouts/spin/facebook.
//
// Balance adjustment: cash or bonus bucket (Step410 merge:
// Step411 bonus schema 081 is in, admin ops is 082). Bonus is
// separate and non-withdrawable: a bonus adjustment moves
// bonus_balance/grants only, never cash, and cash adjustment
// never touches bonus. Cap 100 USDT per adjustment, no
// self-adjustment, idempotency key required, ledger type
// ADMIN_ADJUSTMENT with the reason in the description.

import { SUPPORTED_DEPOSIT_NETWORKS } from "../config/deposits.js";
import { SUPPORTED_PAYOUT_NETWORKS }
    from "../payments/PayoutProviderContract.js";
import { facebookConfig } from "./FacebookAuthService.js";
import { describeMoneyRailsPosture }
    from "../config/moneyRails.js";
import WalletService from "./WalletService.js";
import BonusWalletService from "./BonusWalletService.js";
import MatchVoidService from "./MatchVoidService.js";

export const SUPPORT_STATUSES = Object.freeze(
    ["RECEIVED", "REVIEWING", "CLOSED"]);
export const ANNOUNCEMENT_SEVERITIES = Object.freeze(
    ["INFO", "WARNING", "MAINTENANCE"]);
export const ADJUST_MAX_UNITS = 100_000_000; // 100 USDT
export const VOID_MIN_STALE_MS = 5 * 60_000;
export const VOID_DEFAULT_STALE_MS = 30 * 60_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (error, message) => ({ ok: false, error, ...(message ? { message } : {}) });
const clean = (v, max) => typeof v === "string" ? v.trim().slice(0, max) : "";

export function validateSupportStatus(body) {
    const status = String(body?.status || "").toUpperCase();
    if (!SUPPORT_STATUSES.includes(status)) return fail("INVALID_STATUS");
    const note = clean(body?.note, 1000);
    if (status === "CLOSED" && note.length < 3) {
        return fail("NOTE_REQUIRED", "Closing a report needs a short note.");
    }
    return { ok: true, status, note: note || null };
}

export function validateAnnouncement(body) {
    const title = clean(body?.title, 121);
    const text = clean(body?.body, 1001);
    const severity = String(body?.severity || "INFO").toUpperCase();
    if (title.length < 1 || title.length > 120) return fail("INVALID_TITLE");
    if (text.length < 1 || text.length > 1000) return fail("INVALID_BODY");
    if (!ANNOUNCEMENT_SEVERITIES.includes(severity)) return fail("INVALID_SEVERITY");
    let endsAt = null;
    if (body?.endsAt) {
        const d = new Date(body.endsAt);
        if (Number.isNaN(d.getTime()) || d.getTime() <= Date.now()) {
            return fail("INVALID_ENDS_AT");
        }
        endsAt = d.toISOString();
    }
    return { ok: true, title, body: text, severity, endsAt };
}

export function validateAdjustment(body, { actorId, targetId } = {}) {
    const bucket = String(body?.bucket || "cash").toLowerCase();
    if (!["cash", "bonus"].includes(bucket)) return fail("INVALID_BUCKET");
    const amount = body?.amountUnits;
    if (!Number.isInteger(amount) || amount === 0 ||
        Math.abs(amount) > ADJUST_MAX_UNITS) {
        return fail("INVALID_AMOUNT",
            `amountUnits must be a non-zero integer within ±${ADJUST_MAX_UNITS}.`);
    }
    const reason = clean(body?.reason, 500);
    if (reason.length < 8) return fail("REASON_REQUIRED", "Reason (min 8 chars) required.");
    const key = clean(body?.idempotencyKey, 80);
    if (!/^[A-Za-z0-9._-]{8,80}$/.test(key)) return fail("IDEMPOTENCY_KEY_REQUIRED");
    if (actorId && targetId && actorId === targetId) return fail("CANNOT_ADJUST_SELF");
    return { ok: true, bucket, amountUnits: amount, reason, idempotencyKey: key };
}

export function validateVoid(body) {
    const reason = clean(body?.reason, 500);
    if (reason.length < 8) return fail("REASON_REQUIRED");
    if (body?.confirm !== true) return fail("CONFIRM_REQUIRED");
    let staleMs = VOID_DEFAULT_STALE_MS;
    if (body?.staleMinutes !== undefined) {
        const m = Number(body.staleMinutes);
        if (!Number.isFinite(m) || m * 60_000 < VOID_MIN_STALE_MS) {
            return fail("STALE_TOO_SHORT", "Match must be idle at least 5 minutes.");
        }
        staleMs = Math.round(m * 60_000);
    }
    return { ok: true, reason, staleMs };
}

export function flagStatus(env = process.env) {
    // Step506: same effective posture as the public
    // money-rails endpoint - the live allowlists alone read
    // deposits OFF while the sandbox test rail was open.
    const rails = describeMoneyRailsPosture(env, {
        liveDepositNetworks: SUPPORTED_DEPOSIT_NETWORKS,
        livePayoutNetworks: SUPPORTED_PAYOUT_NETWORKS
    });
    return {
        depositsEnabled: rails.depositEnabled,
        payoutsEnabled: rails.payoutEnabled,
        sandbox: rails.sandbox,
        realMoneyEnabled: !rails.sandbox &&
            rails.depositEnabled && rails.payoutEnabled,
        depositNetworks: [...SUPPORTED_DEPOSIT_NETWORKS],
        payoutNetworks: [...SUPPORTED_PAYOUT_NETWORKS],
        facebookLoginEnabled: facebookConfig(env) !== null,
        // Spin prizes are a Sir decision; no server switch exists.
        spinEnabled: false,
        note: "Read-only. Money/spin/facebook change only by reviewed code/env, never from this panel."
    };
}

export async function audit(db, actorId, action, targetType, targetId, detail = {}) {
    await db.query(
        `INSERT INTO admin_audit_log (actor_id, action, target_type, target_id, detail)
         VALUES ($1,$2,$3,$4,$5::jsonb)`,
        [actorId || null, action, targetType || null,
         targetId ? String(targetId) : null, JSON.stringify(detail)]);
}

export default class AdminOpsService {

    static async listSupport(db, { status = "", limit = 50, offset = 0 } = {}) {
        const params = [limit, offset]; const where = [];
        if (SUPPORT_STATUSES.includes(String(status).toUpperCase())) {
            params.push(String(status).toUpperCase());
            where.push(`pr.status = $${params.length}`);
        }
        const { rows } = await db.query(`
            SELECT pr.id, pr.user_id, u.username, u.email, pr.category,
                   pr.message, pr.match_id, pr.status, pr.created_at,
                   pr.reviewed_by, pr.reviewed_at, pr.review_note,
                   COUNT(*) OVER()::int AS total
              FROM problem_reports pr
              LEFT JOIN users u ON u.id = pr.user_id
              ${where.length ? "WHERE " + where.join(" AND ") : ""}
             ORDER BY CASE pr.status WHEN 'RECEIVED' THEN 0
                      WHEN 'REVIEWING' THEN 1 ELSE 2 END,
                      pr.created_at ASC
             LIMIT $1 OFFSET $2`, params);
        const counts = await db.query(
            `SELECT status, COUNT(*)::int AS n FROM problem_reports GROUP BY status`);
        return {
            total: rows[0]?.total ?? 0,
            counts: Object.fromEntries(counts.rows.map((r) => [r.status, r.n])),
            reports: rows.map((r) => ({
                id: r.id, userId: r.user_id, username: r.username,
                email: r.email, category: r.category, message: r.message,
                matchId: r.match_id, status: r.status,
                createdAt: r.created_at, reviewedBy: r.reviewed_by,
                reviewedAt: r.reviewed_at, reviewNote: r.review_note
            }))
        };
    }

    static async setSupportStatus(db, actorId, id, body) {
        if (!UUID.test(id)) return fail("INVALID_ID");
        const v = validateSupportStatus(body);
        if (!v.ok) return v;
        const { rows } = await db.query(
            `UPDATE problem_reports
                SET status = $2, reviewed_by = $3,
                    reviewed_at = now(), review_note = $4
              WHERE id = $1
              RETURNING id, status, reviewed_at`,
            [id, v.status, actorId, v.note]);
        if (!rows.length) return fail("NOT_FOUND");
        await audit(db, actorId, "SUPPORT_STATUS", "problem_report", id,
            { status: v.status, note: v.note });
        return { ok: true, report: rows[0] };
    }

    static async listAnnouncements(db, { activeOnly = false } = {}) {
        const { rows } = await db.query(`
            SELECT id, title, body, severity, active, starts_at,
                   ends_at, created_by, created_at
              FROM announcements
             ${activeOnly
                ? "WHERE active AND starts_at <= now() AND (ends_at IS NULL OR ends_at > now())"
                : ""}
             ORDER BY created_at DESC LIMIT 50`);
        return rows.map((r) => ({
            id: r.id, title: r.title, body: r.body,
            severity: r.severity, active: r.active,
            startsAt: r.starts_at, endsAt: r.ends_at,
            createdBy: r.created_by, createdAt: r.created_at
        }));
    }

    static async createAnnouncement(db, actorId, body) {
        const v = validateAnnouncement(body);
        if (!v.ok) return v;
        const { rows } = await db.query(
            `INSERT INTO announcements (title, body, severity, ends_at, created_by)
             VALUES ($1,$2,$3,$4,$5)
             RETURNING id, title, severity, active, created_at`,
            [v.title, v.body, v.severity, v.endsAt, actorId]);
        await audit(db, actorId, "ANNOUNCEMENT_CREATE", "announcement",
            rows[0].id, { title: v.title, severity: v.severity });
        return { ok: true, announcement: rows[0] };
    }

    static async deactivateAnnouncement(db, actorId, id) {
        if (!UUID.test(id)) return fail("INVALID_ID");
        const { rows } = await db.query(
            `UPDATE announcements SET active = FALSE WHERE id = $1
              RETURNING id, active`, [id]);
        if (!rows.length) return fail("NOT_FOUND");
        await audit(db, actorId, "ANNOUNCEMENT_DEACTIVATE",
            "announcement", id, {});
        return { ok: true, announcement: rows[0] };
    }

    static async listAudit(db, { limit = 50, offset = 0 } = {}) {
        const { rows } = await db.query(`
            SELECT a.id, a.actor_id, u.username AS actor, a.action,
                   a.target_type, a.target_id, a.detail, a.created_at,
                   COUNT(*) OVER()::int AS total
              FROM admin_audit_log a
              LEFT JOIN users u ON u.id = a.actor_id
             ORDER BY a.created_at DESC LIMIT $1 OFFSET $2`,
            [limit, offset]);
        return {
            total: rows[0]?.total ?? 0,
            entries: rows.map((r) => ({
                id: r.id, actorId: r.actor_id, actor: r.actor,
                action: r.action, targetType: r.target_type,
                targetId: r.target_id, detail: r.detail,
                createdAt: r.created_at
            }))
        };
    }

    static async adjustBalance(db, actorId, targetId, body,
        { wallet = WalletService, bonus = BonusWalletService } = {}) {
        if (!UUID.test(targetId)) return fail("INVALID_USER_ID");
        const v = validateAdjustment(body, { actorId, targetId });
        if (!v.ok) return v;
        // Idempotency: same key = same adjustment, never twice.
        const prior = await db.query(
            `SELECT id FROM wallet_transactions
              WHERE type = 'ADMIN_ADJUSTMENT' AND reference_id = $1`,
            [v.idempotencyKey]);
        if (prior.rows.length) {
            return { ok: true, duplicate: true, transactionId: prior.rows[0].id };
        }
        const desc = `Admin adjustment by ${actorId}: ${v.reason}`;
        try {
            if (v.bucket === "bonus") {
                // Bonus path: grant (positive, creates a grant
                // row with expiry/wagering config) or debit
                // (negative, burns grants FIFO). Idempotency:
                // grant key / ledger reference, checked above
                // and inside both service calls.
                const r = v.amountUnits > 0
                    ? await bonus.grantBonus({
                        userId: targetId, amount: v.amountUnits,
                        grantedBy: actorId, reason: desc,
                        idempotencyKey: v.idempotencyKey }, db)
                    : await bonus.debitBonus({
                        userId: targetId, amount: -v.amountUnits,
                        actorId, reason: desc,
                        idempotencyKey: v.idempotencyKey }, db);
                if (r && r.duplicate) {
                    return { ok: true, duplicate: true,
                        bucket: "bonus" };
                }
            } else if (v.amountUnits > 0) {
                await wallet.credit(targetId, v.amountUnits,
                    "ADMIN_ADJUSTMENT", v.idempotencyKey, desc);
            } else {
                await wallet.debit(targetId, -v.amountUnits,
                    "ADMIN_ADJUSTMENT", v.idempotencyKey, desc);
            }
        } catch (err) {
            return fail("ADJUST_FAILED", err.message);
        }
        await audit(db, actorId, "BALANCE_ADJUST", "user", targetId,
            { bucket: v.bucket, amountUnits: v.amountUnits,
              reason: v.reason, idempotencyKey: v.idempotencyKey });
        return { ok: true, duplicate: false, bucket: v.bucket,
            amountUnits: v.amountUnits };
    }

    static async voidStuckMatch(db, actorId, matchId, body,
        { voider = MatchVoidService } = {}) {
        if (!UUID.test(matchId)) return fail("INVALID_MATCH_ID");
        const v = validateVoid(body);
        if (!v.ok) return v;
        const result = await voider.voidMatch({
            matchId, reason: "STRANDED_STALE", staleMs: v.staleMs
        });
        await audit(db, actorId, "MATCH_VOID_ATTEMPT", "match", matchId,
            { reason: v.reason, staleMs: v.staleMs,
              ok: result?.ok === true, result: result?.reason || null });
        return { ok: result?.ok === true, result };
    }
}

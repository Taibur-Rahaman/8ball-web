import pool from "../config/database.js";
import { bonusConfig, splitStake, settleStake, canWithdraw, balancesView }
    from "../../shared/wallet/bonusBalance.js";

// Step411: BONUS is a separate, never-withdrawable balance.
// Every mutation locks the wallet row, writes an account_type
// ledger row in the same transaction, and is idempotent where
// a caller key exists. Money rails stay OFF; this only accounts.
export default class BonusWalletService {
    static config(env = process.env) { return bonusConfig(env); }

    static async balances(userId, db = pool) {
        const r = await db.query(
            `SELECT available_balance, locked_balance,
                    COALESCE(bonus_balance,0) AS bonus_balance,
                    COALESCE(bonus_locked_balance,0) AS bonus_locked_balance
             FROM wallets WHERE user_id=$1`, [userId]);
        if (!r.rows.length) return null;
        const w = r.rows[0];
        return balancesView({ cash: Number(w.available_balance),
            cashLocked: Number(w.locked_balance),
            bonus: Number(w.bonus_balance),
            bonusLocked: Number(w.bonus_locked_balance) });
    }

    static async assertWithdrawable(userId, amount, db = pool) {
        const b = await this.balances(userId, db);
        if (!b) { const e = new Error("Wallet not found."); e.code = "WALLET_NOT_FOUND"; throw e; }
        if (!canWithdraw({ cash: b.cash, bonus: b.bonus, amount })) {
            const e = new Error("Insufficient cash balance. Bonus balance cannot be withdrawn.");
            e.code = "INSUFFICIENT_CASH_BALANCE"; throw e;
        }
        return b;
    }

    static async grantBonus({ userId, amount, grantedBy = null, reason = null,
        idempotencyKey = null, expiryDays = null, env = process.env }, db = pool) {
        if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("amount must be positive integer units");
        const cfg = bonusConfig(env);
        const days = expiryDays ?? cfg.expiryDays;
        const client = await db.connect();
        try {
            await client.query("BEGIN");
            if (idempotencyKey) {
                const prior = await client.query(
                    "SELECT * FROM bonus_grants WHERE idempotency_key=$1", [idempotencyKey]);
                if (prior.rows.length) { await client.query("COMMIT"); return { grant: prior.rows[0], duplicate: true }; }
            }
            const w = await client.query(
                "SELECT bonus_balance FROM wallets WHERE user_id = $1 FOR UPDATE", [userId]);
            if (!w.rows.length) throw new Error("Wallet not found.");
            const before = Number(w.rows[0].bonus_balance);
            const wagering = Math.floor(amount * cfg.wageringMultiplier);
            const g = await client.query(
                `INSERT INTO bonus_grants (user_id, amount, remaining, wagering_required,
                    granted_by, reason, idempotency_key, expires_at)
                 VALUES ($1,$2,$2,$3,$4,$5,$6, now() + ($7 || ' days')::interval)
                 RETURNING *`,
                [userId, amount, wagering, grantedBy, reason, idempotencyKey, String(days)]);
            await client.query(
                "UPDATE wallets SET bonus_balance=bonus_balance+$2, updated_at=NOW() WHERE user_id=$1",
                [userId, amount]);
            await client.query(
                `INSERT INTO wallet_transactions (user_id,type,amount,balance_before,balance_after,account_type,description)
                 VALUES ($1,'BONUS',$2,$3,$4,'BONUS',$5)`,
                [userId, amount, before, before + amount, reason || "Bonus granted"]);
            await client.query("COMMIT");
            return { grant: g.rows[0], duplicate: false };
        } catch (e) { await client.query("ROLLBACK"); throw e; }
        finally { client.release(); }
    }

    static async revokeBonus({ grantId, revokedBy = null, reason = null }, db = pool) {
        const client = await db.connect();
        try {
            await client.query("BEGIN");
            const g = await client.query(
                "SELECT * FROM bonus_grants WHERE id=$1 FOR UPDATE", [grantId]);
            if (!g.rows.length) throw new Error("Bonus grant not found.");
            const grant = g.rows[0];
            if (grant.status !== "ACTIVE") { await client.query("COMMIT"); return { grant, duplicate: true }; }
            const take = Number(grant.remaining);
            const w = await client.query(
                "SELECT bonus_balance FROM wallets WHERE user_id = $1 FOR UPDATE", [grant.user_id]);
            const before = Number(w.rows[0].bonus_balance);
            const actual = Math.min(take, before);
            await client.query(
                "UPDATE wallets SET bonus_balance=bonus_balance-$2, updated_at=NOW() WHERE user_id=$1",
                [grant.user_id, actual]);
            await client.query(
                "UPDATE bonus_grants SET status='REVOKED', remaining=0, updated_at=NOW() WHERE id=$1", [grantId]);
            await client.query(
                `INSERT INTO wallet_transactions (user_id,type,amount,balance_before,balance_after,account_type,description)
                 VALUES ($1,'BONUS',$2,$3,$4,'BONUS',$5)`,
                [grant.user_id, -actual, before, before - actual,
                 `Bonus revoked by ${revokedBy || "admin"}: ${reason || ""}`.trim()]);
            await client.query("COMMIT");
            return { revoked: actual };
        } catch (e) { await client.query("ROLLBACK"); throw e; }
        finally { client.release(); }
    }

    // Admin bonus debit (Step410 merge wiring): removes bonus
    // only, never cash. Burns grant remaining FIFO so a later
    // revoke/expire cannot take the same bonus twice. Ledger
    // row is ADMIN_ADJUSTMENT on the BONUS chain with the
    // idempotency key as reference_id.
    static async debitBonus({ userId, amount, actorId = null,
        reason = null, idempotencyKey = null }, db = pool) {
        if (!Number.isSafeInteger(amount) || amount <= 0) {
            throw new Error("amount must be positive integer units");
        }
        const client = await db.connect();
        try {
            await client.query("BEGIN");
            if (idempotencyKey) {
                const prior = await client.query(
                    `SELECT id FROM wallet_transactions
                      WHERE type='ADMIN_ADJUSTMENT'
                        AND account_type='BONUS'
                        AND reference_id=$1`, [idempotencyKey]);
                if (prior.rows.length) {
                    await client.query("COMMIT");
                    return { duplicate: true };
                }
            }
            const w = await client.query(
                "SELECT bonus_balance FROM wallets WHERE user_id = $1 FOR UPDATE",
                [userId]);
            if (!w.rows.length) throw new Error("Wallet not found.");
            const before = Number(w.rows[0].bonus_balance);
            if (before < amount) {
                throw new Error("INSUFFICIENT_BONUS_BALANCE");
            }
            await client.query(
                "UPDATE wallets SET bonus_balance=bonus_balance-$2, updated_at=NOW() WHERE user_id=$1",
                [userId, amount]);
            await BonusWalletService.consumeBonusGrants(
                client, userId, amount);
            await BonusWalletService.insertBonusLedger(client, {
                userId, type: "ADMIN_ADJUSTMENT", amount: -amount,
                before, after: before - amount,
                referenceId: idempotencyKey,
                description: reason ||
                    `Bonus adjustment by ${actorId || "admin"}`
            });
            await client.query("COMMIT");
            return { duplicate: false, debited: amount };
        } catch (e) { await client.query("ROLLBACK"); throw e; }
        finally { client.release(); }
    }

    // Expiry sweep: ACTIVE grants past expires_at lose remaining.
    static async expireBonuses(db = pool, limit = 200) {
        const due = await db.query(
            `SELECT id FROM bonus_grants WHERE status='ACTIVE'
             AND expires_at IS NOT NULL AND expires_at <= now()
             ORDER BY expires_at LIMIT $1`, [limit]);
        let expired = 0;
        for (const row of due.rows) {
            const client = await db.connect();
            try {
                await client.query("BEGIN");
                const g = await client.query(
                    "SELECT * FROM bonus_grants WHERE id=$1 AND status='ACTIVE' FOR UPDATE", [row.id]);
                if (!g.rows.length) { await client.query("COMMIT"); continue; }
                const grant = g.rows[0];
                const w = await client.query(
                    "SELECT bonus_balance FROM wallets WHERE user_id = $1 FOR UPDATE", [grant.user_id]);
                const before = Number(w.rows[0].bonus_balance);
                const actual = Math.min(Number(grant.remaining), before);
                await client.query(
                    "UPDATE wallets SET bonus_balance=bonus_balance-$2, updated_at=NOW() WHERE user_id=$1",
                    [grant.user_id, actual]);
                await client.query(
                    "UPDATE bonus_grants SET status='EXPIRED', remaining=0, updated_at=NOW() WHERE id=$1", [row.id]);
                await client.query(
                    `INSERT INTO wallet_transactions (user_id,type,amount,balance_before,balance_after,account_type,description)
                     VALUES ($1,'BONUS',$2,$3,$4,'BONUS','Bonus expired')`,
                    [grant.user_id, -actual, before, before - actual]);
                await client.query("COMMIT"); expired += 1;
            } catch (e) { await client.query("ROLLBACK"); throw e; }
            finally { client.release(); }
        }
        return { expired };
    }

    // ---- Step414 settlement wiring helpers ----
    // An escrow row records how its stake was split at lock:
    // cash_amount sat in locked_balance, bonus_amount in
    // bonus_locked_balance. Legacy rows (pre-081, cash_amount
    // NULL) are all-cash by the migration backfill rule.
    static escrowParts(escrow) {
        const amount = Number(escrow.amount);
        const bonusPart = Number(
            escrow.bonus_amount ?? escrow.bonusPart ?? 0);
        const cashPart = (escrow.cash_amount === null ||
                escrow.cash_amount === undefined)
            ? (escrow.cashPart === undefined
                ? amount - bonusPart : Number(escrow.cashPart))
            : Number(escrow.cash_amount);
        if (![amount, cashPart, bonusPart].every(
                (v) => Number.isSafeInteger(v) && v >= 0) ||
            cashPart + bonusPart !== amount) {
            throw new Error(
                "Escrow cash/bonus parts do not sum to its amount.");
        }
        return Object.freeze({ amount, cashPart, bonusPart });
    }

    static walletBonus(wallet) {
        return {
            bonus: Number(wallet?.bonus_balance ?? wallet?.bonus ?? 0),
            bonusLocked: Number(
                wallet?.bonus_locked_balance ?? wallet?.bonusLocked ?? 0)
        };
    }

    // Winner payout for a stake split: stake parts return to
    // their OWN accounts, profit to CASH (defaults: bonus-first
    // stake, wagering 0, expiry 30d, max bonus stake 100% - all
    // env config, see shared/wallet/bonusBalance.js). If the
    // payout is below the stake (fee ate into it), the shortfall
    // consumes BONUS first, preserving the cash part.
    static settlePayout(parts, payout, env = process.env) {
        const stake = parts.cashPart + parts.bonusPart;
        const profit = payout - stake;
        if (profit >= 0) return this.settle(parts, "WIN", profit, env);
        const cashCredit = Math.min(parts.cashPart, payout);
        return Object.freeze({
            cashCredit, bonusCredit: payout - cashCredit,
            consumedCash: parts.cashPart - cashCredit,
            consumedBonus: parts.bonusPart - (payout - cashCredit)
        });
    }

    // Partial release of a pooled escrow (tournament prize / fee
    // sweep) consumes the BONUS part first, deterministically,
    // so remaining parts are derivable from released_amount
    // alone - no extra columns, no guessing.
    static segmentParts(escrow, amount) {
        const { cashPart, bonusPart } = this.escrowParts(escrow);
        const released = Number(escrow.released_amount ?? 0);
        const bonusSeg = Math.min(released + amount, bonusPart) -
            Math.min(released, bonusPart);
        return Object.freeze({
            cashPart: amount - bonusSeg, bonusPart: bonusSeg,
            stakeCashPart: cashPart, stakeBonusPart: bonusPart
        });
    }

    static remainingParts(escrow) {
        const { amount, cashPart, bonusPart } =
            this.escrowParts(escrow);
        const released = Number(escrow.released_amount ?? 0);
        const remainingBonus = bonusPart -
            Math.min(released, bonusPart);
        const remainingCash = cashPart -
            Math.max(0, released - bonusPart);
        return Object.freeze({
            amount: amount - released,
            cashPart: remainingCash, bonusPart: remainingBonus
        });
    }

    // BONUS-side ledger row: balance_before/after track
    // bonus_balance (the CASH row beside it tracks
    // available_balance), account_type='BONUS' keeps the two
    // chains separate for reconciliation.
    static async insertBonusLedger(client, { userId, type, amount,
        before, after, referenceId = null, description = null }) {
        await client.query(
            `INSERT INTO wallet_transactions (
                user_id, type, amount, balance_before, balance_after,
                reference_id, description, account_type
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,'BONUS')`,
            [userId, type, amount, before, after, referenceId,
                description]);
    }

    // A lost / fee-consumed bonus stake burns grant remaining
    // FIFO (earliest expiry first) in the caller's transaction,
    // so a later revoke/expire cannot take the same bonus twice.
    // No grant rows (bonus from another source) is a no-op.
    static async consumeBonusGrants(client, userId, amount) {
        let left = amount;
        if (!Number.isSafeInteger(left) || left <= 0) return 0;
        const grants = await client.query(
            `SELECT id, remaining FROM bonus_grants
             WHERE user_id=$1 AND status='ACTIVE' AND remaining>0
             ORDER BY expires_at ASC NULLS LAST, created_at ASC
             FOR UPDATE`, [userId]);
        for (const g of grants.rows) {
            if (left <= 0) break;
            const take = Math.min(left, Number(g.remaining));
            await client.query(
                `UPDATE bonus_grants
                 SET remaining=remaining-$2, wagered=wagered+$2,
                     status=CASE WHEN remaining-$2<=0
                         THEN 'CONSUMED' ELSE status END,
                     updated_at=NOW()
                 WHERE id=$1`, [g.id, take]);
            left -= take;
        }
        return amount - left;
    }

    static splitForStake(balances, stake, env = process.env) {
        return splitStake({ cash: balances.cash, bonus: balances.bonus,
            stake, config: bonusConfig(env) });
    }
    static settle(parts, outcome, profit, env = process.env) {
        return settleStake({ ...parts, outcome, profit, config: bonusConfig(env) });
    }
}

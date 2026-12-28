import {
    CUE_SKINS, DEFAULT_CUE_SKIN, findCueSkin, isFreeSkin, isEarnedSkin
} from "../config/cueSkins.js";
import { TEMP_SKIN_DURATIONS } from "../config/rewards.js";
import TemporarySkinService from "./TemporarySkinService.js";
import { debitPromoForShopItem } from "./InfluencerService.js";
import RareSkinService from "./RareSkinService.js";

// ============================================================
// CUE SKINS: WHAT A PLAYER OWNS, BUYS AND PLAYS WITH (2026-12-08)
// ============================================================
//
// Returns {ok, ...} or {ok: false, error: CODE}; throws only when
// the database does.
//
// ---- THE PURCHASE IS ONE TRANSACTION ----
// purchase() locks the player's wallet row, records the purchase,
// lowers available_balance and appends the ledger row, then
// commits. Any failure rolls all four back, so a player is never
// charged for a skin they did not get and never gets one unpaid.
//
// ---- IT CANNOT CHARGE TWICE ----
// cue_skin_purchases is unique on (user_id, skin_id). The insert
// runs after the wallet lock and before the balance changes; a
// repeat (a double tap, a retry, two tabs) inserts nothing and is
// answered ALREADY_OWNED with the balance untouched.
//
// ---- THE PRICE IS THE SERVER'S ----
// The request names a skin id and nothing else. The price comes
// from config/cueSkins.js.
//
// ---- WHY balance_before IS THE LEDGER HEAD ----
// While a withdrawal is reserved, available_balance sits below the
// last ledger row's balance_after by the reserved amount (the
// reservation writes no row). LedgerReconciliation expects
// available = head - reserved withdrawals. Appending a row from the
// head keeps that true whether or not a withdrawal is waiting;
// appending from the live balance would not. With nothing reserved
// the two are the same number. settlePaidWithdrawal does the same.

export const CUE_ERROR = Object.freeze({
    UNKNOWN_SKIN: "UNKNOWN_SKIN",
    ALREADY_OWNED: "ALREADY_OWNED",
    NOT_OWNED: "NOT_OWNED",
    // An earned cue (a streak, a league place) has no price.
    NOT_FOR_SALE: "NOT_FOR_SALE",
    WALLET_NOT_FOUND: "WALLET_NOT_FOUND",
    INSUFFICIENT_BALANCE: "INSUFFICIENT_BALANCE"
});

const fail = (error, extra = {}) => ({ ok: false, error, ...extra });

const PURCHASE_LEDGER_TYPE = "PURCHASE";

export default class CueSkinService {

    /**
     * The catalog as this player sees it.
     *
     * @param {{query: Function}} db
     * @param {string} userId - from the verified token
     */
    static async list(db, userId) {

        const [owned, granted, temp, user] = await Promise.all([
            db.query(
                "SELECT skin_id FROM cue_skin_purchases WHERE user_id = $1",
                [userId]),
            db.query(
                "SELECT skin_id, source FROM cue_skin_grants " +
                "WHERE user_id = $1",
                [userId]),
            // Temporary skins (2026-12-12, plan §12): only
            // unexpired rows count. An expired row is gone from
            // the inventory the moment it expires — no sweeper.
            db.query(
                `SELECT skin_id, expires_at FROM temporary_skins
                 WHERE user_id = $1 AND expires_at > NOW()`,
                [userId]),
            db.query(
                "SELECT cue_skin FROM users WHERE id = $1",
                [userId])
        ]);

        const boughtIds = new Set(owned.rows.map((row) => row.skin_id));
        const grantedIds = new Set(granted.rows.map((row) => row.skin_id));
        // Step460O: an INVITE reward grant is a permanent
        // owned skin (admin chose it as the invite prize),
        // for-sale or earned alike.
        const inviteGrantedIds = new Set(granted.rows
            .filter((row) => row.source === "INVITE")
            .map((row) => row.skin_id));
        const tempById = new Map(temp.rows.map((row) => [
            row.skin_id,
            row.expires_at instanceof Date
                ? row.expires_at.toISOString()
                : String(row.expires_at)
        ]));

        // A bought cue is owned by its purchase; an earned cue only
        // by its grant; a temporary cue only while its grant is
        // unexpired. Neither list can stand in for the other -
        // except an INVITE reward grant (Step460O), which is
        // owned outright. A STREAK/LEAGUE grant row for a
        // for-sale cue still unlocks nothing (D8).
        const has = (skin) => isFreeSkin(skin) ||
            tempById.has(skin.id) ||
            inviteGrantedIds.has(skin.id) ||
            (isEarnedSkin(skin)
                ? grantedIds.has(skin.id)
                : boughtIds.has(skin.id));

        const chosen = user.rows.length ? user.rows[0].cue_skin : null;
        const chosenSkin = findCueSkin(chosen);

        // A stored choice the player no longer has (or a skin since
        // removed from the catalog) falls back to the free one.
        const equipped = chosenSkin && has(chosenSkin)
            ? chosenSkin.id
            : DEFAULT_CUE_SKIN;

        return {
            ok: true,
            equipped,
            skins: CUE_SKINS.map((skin) => ({
                id: skin.id,
                name: skin.name,
                priceUnits: skin.priceUnits,
                owned: has(skin),
                equipped: skin.id === equipped,
                // How an earned cue is come by, for the shop's
                // label: { by: "STREAK"|"LEAGUE", needs }. Absent
                // on a cue that is free or for sale.
                ...(isEarnedSkin(skin)
                    ? { earned: { by: skin.earnedBy, needs: skin.needs } }
                    : {}),
                // A temporary cue carries its expiry, so the
                // inventory can show the countdown (plan §12).
                ...(tempById.has(skin.id)
                    ? { temporary: {
                        expiresAt: tempById.get(skin.id),
                        secondsLeft: Math.max(0, Math.floor(
                            (Date.parse(tempById.get(skin.id)) - Date.now()) / 1000))
                    } }
                    : {})
            }))
        };

    }

    /**
     * The cue each of these players has chosen, for an online match
     * to show the other player (2026-12-08). A look only.
     *
     * The stored choice is checked again here against the catalog
     * and the purchases, exactly as list() does, so a player is
     * never shown with a cue they do not own. Anyone not found, or
     * with no choice, has the free cue.
     *
     * @param {{query: Function}} db
     * @param {string[]} userIds
     * @returns {Promise<Map<string, string>>} userId -> skin id
     */
    static async equippedFor(db, userIds) {

        const ids = Array.isArray(userIds)
            ? userIds.filter((id) => typeof id === "string" && id)
            : [];

        const chosen = new Map(ids.map((id) => [id, DEFAULT_CUE_SKIN]));

        if (ids.length === 0) {
            return chosen;
        }

        const result = await db.query(
            `
            SELECT u.id, u.cue_skin,
                EXISTS (
                    SELECT 1 FROM cue_skin_purchases p
                    WHERE p.user_id = u.id AND p.skin_id = u.cue_skin
                ) AS owned,
                EXISTS (
                    SELECT 1 FROM cue_skin_grants g
                    WHERE g.user_id = u.id AND g.skin_id = u.cue_skin
                ) AS granted,
                EXISTS (
                    SELECT 1 FROM cue_skin_grants g
                    WHERE g.user_id = u.id AND g.skin_id = u.cue_skin
                      AND g.source = 'INVITE'
                ) AS invite_granted,
                EXISTS (
                    SELECT 1 FROM temporary_skins t
                    WHERE t.user_id = u.id AND t.skin_id = u.cue_skin
                    AND t.expires_at > NOW()
                ) AS temp
            FROM users u
            WHERE u.id = ANY($1::uuid[])
            `,
            [ids]
        );

        for (const row of result.rows) {

            const skin = findCueSkin(row.cue_skin);

            const has = isFreeSkin(skin) ||
                row.temp === true ||
                row.invite_granted === true ||
                (isEarnedSkin(skin)
                    ? row.granted === true
                    : row.owned === true);

            if (skin && has) {
                chosen.set(row.id, skin.id);
            }

        }

        return chosen;

    }

    /**
     * Buys one skin from the player's available balance.
     *
     * @param {{connect: Function}} pool
     * @param {string} userId - from the verified token
     * @param {string} skinId
     */
    static async purchase(pool, userId, skinId, {
        rareSkinGrant = (db, args) =>
            RareSkinService.grantForLifetimeSpend(db, args),
        paymentSource = "wallet"
    } = {}) {

        const skin = findCueSkin(skinId);

        if (!skin) {
            return fail(CUE_ERROR.UNKNOWN_SKIN);
        }

        // An earned cue has no price: refused BEFORE anything reads
        // a wallet, so no purchase row and no ledger row can ever
        // exist for one.
        if (isEarnedSkin(skin)) {
            return fail(CUE_ERROR.NOT_FOR_SALE);
        }

        // The free skin is everyone's already.
        if (isFreeSkin(skin)) {
            return fail(CUE_ERROR.ALREADY_OWNED);
        }

        const price = skin.priceUnits;

        // Partner promo branch (plan §8): promo balance is
        // shop-spendable on config-gated items only, in its
        // own ledger - the wallet path below is untouched
        // and no wallet/ledger row is written for promo.
        if (paymentSource === "promo") {
            return CueSkinService._purchaseWithPromo(
                pool, userId, skin);
        }

        const client = await pool.connect();

        try {

            await client.query("BEGIN");

            const walletResult = await client.query(
                `
                SELECT available_balance
                FROM wallets
                WHERE user_id = $1
                FOR UPDATE
                `,
                [userId]
            );

            if (walletResult.rows.length === 0) {
                await client.query("ROLLBACK");
                return fail(CUE_ERROR.WALLET_NOT_FOUND);
            }

            const available = Number(walletResult.rows[0].available_balance);

            const inserted = await client.query(
                `
                INSERT INTO cue_skin_purchases (user_id, skin_id, price_units)
                VALUES ($1, $2, $3)
                ON CONFLICT (user_id, skin_id) DO NOTHING
                RETURNING id
                `,
                [userId, skin.id, price]
            );

            if (inserted.rows.length === 0) {
                await client.query("ROLLBACK");
                return fail(CUE_ERROR.ALREADY_OWNED);
            }

            if (!Number.isSafeInteger(available) || available < price) {
                await client.query("ROLLBACK");
                return fail(CUE_ERROR.INSUFFICIENT_BALANCE, {
                    shortfallUnits: Math.max(0, price - (available || 0))
                });
            }

            const headResult = await client.query(
                `
                SELECT balance_after
                FROM wallet_transactions
                WHERE user_id = $1
                ORDER BY created_at DESC, id DESC
                LIMIT 1
                `,
                [userId]
            );

            // Money reaches a wallet only through rows in the ledger,
            // so a wallet with a balance and no rows is one this must
            // not write to.
            if (headResult.rows.length === 0) {
                await client.query("ROLLBACK");
                return fail(CUE_ERROR.INSUFFICIENT_BALANCE, {
                    shortfallUnits: price
                });
            }

            const head = Number(headResult.rows[0].balance_after);

            const updated = await client.query(
                `
                UPDATE wallets
                SET available_balance = available_balance - $2,
                    updated_at = NOW()
                WHERE user_id = $1
                AND available_balance >= $2
                RETURNING available_balance
                `,
                [userId, price]
            );

            if (updated.rows.length === 0) {
                await client.query("ROLLBACK");
                return fail(CUE_ERROR.INSUFFICIENT_BALANCE);
            }

            await client.query(
                `
                INSERT INTO wallet_transactions (
                    user_id, type, amount,
                    balance_before, balance_after,
                    reference_id, description
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7)
                `,
                [
                    userId,
                    PURCHASE_LEDGER_TYPE,
                    -price,
                    head,
                    head - price,
                    inserted.rows[0].id,
                    `Cue skin: ${skin.name}`
                ]
            );


            // Rare-skin auto-grant (2026-12-14, plan §12):
            // best-effort behind a SAVEPOINT — a grant fault
            // rolls back only the claim/grant, never the
            // purchase or its ledger row. The claim is not
            // burned, so the next purchase retries naturally.
            let rareSkins = [];
            await client.query("SAVEPOINT rare_skin_grant");
            try {
                const reward = await rareSkinGrant(client, { userId });
                rareSkins = reward.granted || [];
                await client.query("RELEASE SAVEPOINT rare_skin_grant");
            } catch {
                await client.query(
                    "ROLLBACK TO SAVEPOINT rare_skin_grant");
                await client.query("RELEASE SAVEPOINT rare_skin_grant");
            }

            await client.query("COMMIT");

            return {
                ok: true,
                rareSkins,
                skinId: skin.id,
                priceUnits: price,
                availableUnits: Number(updated.rows[0].available_balance)
            };

        } catch (error) {

            try {
                await client.query("ROLLBACK");
            } catch {
                // the connection is gone; the transaction went with it
            }

            throw error;

        } finally {

            client.release();

        }

    }

    /**
     * Buys one skin from the partner promo balance
     * (plan §8). Same one-transaction shape as purchase():
     * insert the purchase row (unique - a repeat is
     * ALREADY_OWNED before any balance moves), debit the
     * promo ledger via InfluencerService (which checks
     * program-on + marked account + item allowlist), then
     * commit. No wallet row, no wallet_transactions row,
     * and no rare-skin lifetime-spend grant: promo spend
     * is not real spend.
     */
    static async _purchaseWithPromo(pool, userId, skin) {

        const price = skin.priceUnits;
        const client = await pool.connect();

        try {

            await client.query("BEGIN");

            const inserted = await client.query(
                `
                INSERT INTO cue_skin_purchases (user_id, skin_id, price_units)
                VALUES ($1, $2, $3)
                ON CONFLICT (user_id, skin_id) DO NOTHING
                RETURNING id
                `,
                [userId, skin.id, price]
            );

            if (inserted.rows.length === 0) {
                await client.query("ROLLBACK");
                return fail(CUE_ERROR.ALREADY_OWNED);
            }

            const debited = await debitPromoForShopItem(client, {
                userId,
                itemKey: `cue:${skin.id}`,
                priceUnits: price,
                referenceId: inserted.rows[0].id
            });

            if (!debited.ok) {
                await client.query("ROLLBACK");
                return debited;
            }

            await client.query("COMMIT");

            return {
                ok: true,
                rareSkins: [],
                skinId: skin.id,
                priceUnits: price,
                paymentSource: "promo",
                promoBalanceUnits: debited.promoBalanceUnits
            };

        } catch (error) {

            try {
                await client.query("ROLLBACK");
            } catch {
                // the connection is gone; the transaction went with it
            }

            throw error;

        } finally {

            client.release();

        }

    }

    /**
     * Grants a season-end tier cue skin (2026-12-13, season
     * rollover job). Best-effort by design: the caller catches a
     * failure and still pays the Coins and resets the rating.
     *
     * ---- WHY A TEMPORARY SKIN, NOT A GRANT ROW ----
     * The tier skins (midnight / royal-gold / neon) are FOR-SALE
     * catalog skins, not earned ones: a cue_skin_grants row for
     * one would neither show as owned in list() (grants are only
     * consulted for earned skins) nor pass that table's source
     * CHECK, which allows only STREAK / LEAGUE. temporary_skins
     * is the table that accepts source 'SEASON', and the reward
     * duration is TEMP_SKIN_DURATIONS.SEASON_REWARD (7 days).
     * While unexpired, list() and equip() treat the skin as
     * owned exactly like any other temporary skin.
     *
     * A skin id that is not a for-sale catalog skin (the free cue,
     * an earned cue, an unknown id) is refused: a bad reward table
     * must not write a grant the inventory cannot show.
     *
     * @param {{query: Function}} db
     * @param {string} userId
     * @param {string} skinId
     */
    static async grantSeasonSkin(db, userId, skinId, options = {}) {

        const skin = findCueSkin(skinId);

        if (!skin || isFreeSkin(skin) || isEarnedSkin(skin)) {
            return fail(CUE_ERROR.UNKNOWN_SKIN);
        }

        return TemporarySkinService.grant(
            db, userId, skin.id,
            TEMP_SKIN_DURATIONS.SEASON_REWARD, "SEASON", options);

    }

    /**
     * Chooses the skin to play with. Only one the player owns.
     *
     * @param {{query: Function}} db
     * @param {string} userId - from the verified token
     * @param {string} skinId
     */
    static async equip(db, userId, skinId) {

        const skin = findCueSkin(skinId);

        if (!skin) {
            return fail(CUE_ERROR.UNKNOWN_SKIN);
        }

        // One statement: the choice is written only if the skin is
        // the free one, or a purchase row exists at that moment, or
        // (for an earned cue) a grant row does, or an UNEXPIRED
        // temporary grant does (2026-12-12, plan §12). $4 says
        // which of the two tables may answer, so a grant can never
        // stand in for a purchase or the other way round.
        const result = await db.query(
            `
            UPDATE users
            SET cue_skin = $2, updated_at = NOW()
            WHERE id = $1
            AND (
                $3::boolean
                OR (NOT $4::boolean AND EXISTS (
                    SELECT 1 FROM cue_skin_purchases
                    WHERE user_id = $1 AND skin_id = $2
                ))
                OR ($4::boolean AND EXISTS (
                    SELECT 1 FROM cue_skin_grants
                    WHERE user_id = $1 AND skin_id = $2
                ))
                OR EXISTS (
                    SELECT 1 FROM cue_skin_grants
                    WHERE user_id = $1 AND skin_id = $2
                      AND source = 'INVITE'
                )
                OR EXISTS (
                    SELECT 1 FROM temporary_skins
                    WHERE user_id = $1 AND skin_id = $2
                    AND expires_at > NOW()
                )
            )
            RETURNING id
            `,
            [userId, skin.id, isFreeSkin(skin), isEarnedSkin(skin)]
        );

        if (result.rows.length === 0) {
            return fail(CUE_ERROR.NOT_OWNED);
        }

        return { ok: true, equipped: skin.id };

    }

}

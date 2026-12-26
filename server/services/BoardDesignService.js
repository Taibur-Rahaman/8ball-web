// ============================================================
// BOARD DESIGN SERVICE — permanent table designs (2026-12-12,
// plan §12)
// ============================================================
//
// Board designs are PERMANENT, not temporary: a bought design
// stays in board_design_purchases forever and never expires.
// Bought from USDT through the same one-transaction pattern as
// CueSkinService.purchase (wallet lock + ledger row + purchase
// row, unique per player/design so a double-tap charges once).
// The free design ("classic-green") is everyone's already.
//
// ---- COMMUNITY CONTEST ----
// Players submit a design (name + description; no file upload in
// v1 — artwork submission is NOT built, see the summary). Other
// players vote (one vote per player per entry). The winner is
// EITHER the most-voted entry OR an admin pick: pickWinner()
// supports both, and WHICH decides is an OPEN decision in the
// plan (votes vs admin pick) — the code records the method used
// on the winning entry, it does not settle the question.
//
// ---- CONTEST WINNER -> MAIN BOARD (2026-12-14) ----
// pickWinner() now also puts the winning design on the main
// board: in the same transaction it grants the winner a
// board_design_purchases row (source CONTEST, price 0, design
// id contestDesignId(entryId)) and list() serves every decided
// winner as a permanent, free design for every player, with
// the most recently decided winner flagged featured/mainBoard.
// No wallet or ledger row is ever written — the grant is a
// look, not money (deposits/payouts posture untouched).
// PM DEFAULTS (2026-12-14, Sir has not set these): the featured
// spot lasts until the next winner is decided (no fixed
// duration); a superseded winner stays in the catalog as a
// permanent free design but loses the featured flag. There is
// still no artwork upload, so the featured design is its name
// (+ contest entry reference), not rendered table art.
//
// ---- ELITE GIFT ----
// A player who plays very well AND spends very well occasionally
// gets a premium board free. grantEliteGift() records the gift
// and the reason; WHO qualifies and HOW OFTEN is an OPEN decision
// (plan §12) — there is no automatic trigger here on purpose, so
// no player can farm it and no cron can give away premium boards
// by accident. It is a manual/admin action until Sir decides the
// criteria and frequency.

import { BOARD_DESIGNS, findBoardDesign, isFreeBoardDesign } from "../config/rewards.js";
import RareSkinService from "./RareSkinService.js";
import { debitPromoForShopItem } from "./InfluencerService.js";

export const BOARD_ERROR = Object.freeze({
    UNKNOWN_DESIGN: "UNKNOWN_DESIGN",
    NOT_OWNED: "NOT_OWNED",
    ALREADY_OWNED: "ALREADY_OWNED",
    WALLET_NOT_FOUND: "WALLET_NOT_FOUND",
    INSUFFICIENT_BALANCE: "INSUFFICIENT_BALANCE",
    INVALID_ENTRY: "INVALID_ENTRY",
    UNKNOWN_ENTRY: "UNKNOWN_ENTRY",
    ALREADY_VOTED: "ALREADY_VOTED",
    UNAUTHENTICATED: "UNAUTHENTICATED"
});

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const fail = (error, extra = {}) => ({ ok: false, error, ...extra });

const isUser = (userId) =>
    typeof userId === "string" && UUID_PATTERN.test(userId);

const PURCHASE_LEDGER_TYPE = "PURCHASE";

/**
 * The main-board design id for a contest entry. Deterministic
 * from the entry id, so re-deciding/replaying a winner always
 * names the same design and the (user_id, design_id) unique
 * guard makes the grant idempotent. "contest-" + 16 chars fits
 * the board_design_purchases design check (^[a-z0-9-]{1,24}$).
 */
export function contestDesignId(entryId) {

    if (typeof entryId !== "string") {
        return null;
    }

    const slug = entryId.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 16);

    return slug ? `contest-${slug}` : null;

}

/** The design every player already has; the equipped fallback. */
export const DEFAULT_BOARD_DESIGN = "classic-green";

export default class BoardDesignService {

    /** The catalog as this player sees it, with what they own. */
    static async list(db, userId) {

        if (!isUser(userId)) {
            return fail(BOARD_ERROR.UNAUTHENTICATED);
        }

        const owned = await db.query(
            "SELECT design_id FROM board_design_purchases WHERE user_id = $1",
            [userId]
        );

        const ownedIds = new Set(owned.rows.map((row) => row.design_id));

        // Step427 deep-QA: the equipped choice lives in
        // users.preferences.boardDesign (migration 063 JSONB,
        // no new column). It is only honoured below if the
        // player actually owns that design.
        const pref = await db.query(
            "SELECT preferences ->> 'boardDesign' AS board_design " +
            "FROM users WHERE id = $1",
            [userId]
        );
        const chosen = pref.rows.length
            ? pref.rows[0].board_design : null;

        // Decided contest winners join the main-board catalog for
        // every player (free, permanent). Most recently decided
        // first: the winner's CONTEST grant row is written in the
        // pickWinner transaction, so its created_at IS the
        // decision time; the design id is recomputed in SQL the
        // same way contestDesignId() derives it. A winner decided
        // before this wiring has no grant row yet and sorts last
        // until pickWinner is replayed for it (which heals it).
        const winners = await db.query(
            `
            SELECT e.id, e.design_name, e.decided_by
            FROM board_contest_entries e
            LEFT JOIN board_design_purchases p
                ON p.user_id = e.user_id
                AND p.source = 'CONTEST'
                AND p.design_id =
                    'contest-' || substr(replace(e.id::text, '-', ''), 1, 16)
            WHERE e.status = 'WINNER'
            ORDER BY p.created_at DESC NULLS LAST, e.created_at DESC
            `
        );

        const contestDesigns = winners.rows.map((row, index) => ({
            id: contestDesignId(row.id),
            name: row.design_name,
            priceUnits: 0,
            owned: true,
            source: "CONTEST",
            contestEntryId: row.id,
            decidedBy: row.decided_by,
            // PM DEFAULT (2026-12-14): only the latest winner is
            // the featured main board, until the next decision.
            featured: index === 0,
            mainBoard: index === 0
        }));

        const designs = [
            ...BOARD_DESIGNS.map((design) => ({
                id: design.id,
                name: design.name,
                priceUnits: design.priceUnits,
                owned: isFreeBoardDesign(design) ||
                    ownedIds.has(design.id)
            })),
            ...contestDesigns
        ];
        // A stored choice the player does not own (or that left
        // the catalog) falls back to the free design, exactly
        // like CueSkinService.list does for cue_skin.
        const equipped = designs.some(
            (d) => d.id === chosen && d.owned)
            ? chosen : DEFAULT_BOARD_DESIGN;
        for (const design of designs) {
            design.equipped = design.id === equipped;
        }

        return {
            ok: true,
            designs,
            equipped,
            mainBoardDesignId: contestDesigns.length > 0
                ? contestDesigns[0].id
                : null
        };

    }

    /**
     * Chooses the board design to play with (Step427 deep-QA:
     * owned board skins had no Use/equip tap anywhere - the
     * shop showed a dead "Owned" tag and no equip API existed).
     * Only a design the player owns: the free design, a
     * purchase/gift/contest grant row, or a decided contest
     * winner (free for every player, as list() serves it).
     * One statement, same pattern as CueSkinService.equip: the
     * choice is written only if ownership holds at that moment.
     * A look only - no money, physics or aim value reads it.
     */
    static async equip(db, userId, designId) {

        if (!isUser(userId)) {
            return fail(BOARD_ERROR.UNAUTHENTICATED);
        }

        const design = findBoardDesign(designId);
        const isContest = typeof designId === "string" &&
            /^contest-[a-z0-9]{1,16}$/.test(designId);

        if (!design && !isContest) {
            return fail(BOARD_ERROR.UNKNOWN_DESIGN);
        }

        const result = await db.query(
            `
            UPDATE users
            SET preferences = COALESCE(preferences, '{}'::jsonb) ||
                jsonb_build_object('boardDesign', $2::text),
                updated_at = NOW()
            WHERE id = $1
            AND (
                $3::boolean
                OR EXISTS (
                    SELECT 1 FROM board_design_purchases
                    WHERE user_id = $1 AND design_id = $2
                )
                OR EXISTS (
                    SELECT 1 FROM board_contest_entries e
                    WHERE e.status = 'WINNER'
                    AND 'contest-' ||
                        substr(replace(e.id::text, '-', ''), 1, 16)
                        = $2
                )
            )
            RETURNING id
            `,
            [userId, designId,
                Boolean(design && isFreeBoardDesign(design))]
        );

        if (result.rows.length === 0) {
            // Unknown contest id vs known-but-unowned catalog
            // design: a contest id that names no winner is
            // unknown; a catalog design is simply not owned.
            return fail(isContest
                ? BOARD_ERROR.UNKNOWN_DESIGN
                : BOARD_ERROR.NOT_OWNED);
        }

        return { ok: true, equipped: designId };

    }

    /**
     * Buys one permanent board design from the USDT wallet.
     * Same pattern as CueSkinService.purchase: lock wallet, insert
     * purchase (unique — a repeat is ALREADY_OWNED before any
     * balance moves), debit, ledger row, one transaction.
     */
    static async purchase(pool, userId, designId, {
        rareSkinGrant = (db, args) =>
            RareSkinService.grantForLifetimeSpend(db, args),
        paymentSource = "wallet"
    } = {}) {

        const design = findBoardDesign(designId);

        if (!design) {
            return fail(BOARD_ERROR.UNKNOWN_DESIGN);
        }

        if (isFreeBoardDesign(design)) {
            return fail(BOARD_ERROR.ALREADY_OWNED);
        }

        const price = design.priceUnits;

        // Partner promo branch (plan §8): config-gated
        // items only, promo ledger only - see
        // CueSkinService._purchaseWithPromo.
        if (paymentSource === "promo") {
            return BoardDesignService._purchaseWithPromo(
                pool, userId, design);
        }

        const client = await pool.connect();

        try {

            await client.query("BEGIN");

            const walletResult = await client.query(
                "SELECT available_balance FROM wallets WHERE user_id = $1 FOR UPDATE",
                [userId]
            );

            if (walletResult.rows.length === 0) {
                await client.query("ROLLBACK");
                return fail(BOARD_ERROR.WALLET_NOT_FOUND);
            }

            const available = Number(walletResult.rows[0].available_balance);

            const inserted = await client.query(
                `
                INSERT INTO board_design_purchases
                    (user_id, design_id, price_units, source)
                VALUES ($1, $2, $3, 'PURCHASE')
                ON CONFLICT (user_id, design_id) DO NOTHING
                RETURNING id
                `,
                [userId, design.id, price]
            );

            if (inserted.rows.length === 0) {
                await client.query("ROLLBACK");
                return fail(BOARD_ERROR.ALREADY_OWNED);
            }

            if (!Number.isSafeInteger(available) || available < price) {
                await client.query("ROLLBACK");
                return fail(BOARD_ERROR.INSUFFICIENT_BALANCE, {
                    shortfallUnits: Math.max(0, price - (available || 0))
                });
            }

            const headResult = await client.query(
                `
                SELECT balance_after FROM wallet_transactions
                WHERE user_id = $1
                ORDER BY created_at DESC, id DESC
                LIMIT 1
                `,
                [userId]
            );

            if (headResult.rows.length === 0) {
                await client.query("ROLLBACK");
                return fail(BOARD_ERROR.INSUFFICIENT_BALANCE, {
                    shortfallUnits: price
                });
            }

            const head = Number(headResult.rows[0].balance_after);

            const updated = await client.query(
                `
                UPDATE wallets
                SET available_balance = available_balance - $2,
                    updated_at = NOW()
                WHERE user_id = $1 AND available_balance >= $2
                RETURNING available_balance
                `,
                [userId, price]
            );

            if (updated.rows.length === 0) {
                await client.query("ROLLBACK");
                return fail(BOARD_ERROR.INSUFFICIENT_BALANCE);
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
                [userId, PURCHASE_LEDGER_TYPE, -price, head, head - price,
                    inserted.rows[0].id, `Board design: ${design.name}`]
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
                designId: design.id,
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
     * Buys one board design from the partner promo
     * balance (plan §8): insert purchase row, debit promo
     * ledger (program/marked/allowlist checked in
     * InfluencerService), commit. No wallet or
     * wallet_transactions row; no lifetime-spend grant.
     */
    static async _purchaseWithPromo(pool, userId, design) {

        const price = design.priceUnits;
        const client = await pool.connect();

        try {

            await client.query("BEGIN");

            const inserted = await client.query(
                `
                INSERT INTO board_design_purchases
                    (user_id, design_id, price_units, source)
                VALUES ($1, $2, $3, 'PURCHASE')
                ON CONFLICT (user_id, design_id) DO NOTHING
                RETURNING id
                `,
                [userId, design.id, price]
            );

            if (inserted.rows.length === 0) {
                await client.query("ROLLBACK");
                return fail(BOARD_ERROR.ALREADY_OWNED);
            }

            const debited = await debitPromoForShopItem(client, {
                userId,
                itemKey: `board:${design.id}`,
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
                designId: design.id,
                priceUnits: price,
                paymentSource: "promo",
                promoBalanceUnits: debited.promoBalanceUnits
            };

        } catch (error) {

            try {
                await client.query("ROLLBACK");
            } catch {
                // the connection is gone
            }

            throw error;

        } finally {

            client.release();

        }

    }

    /** Submits a design to the community board contest. */
    static async submitContestEntry(db, userId, { name, description = "" } = {}) {

        if (!isUser(userId)) {
            return fail(BOARD_ERROR.UNAUTHENTICATED);
        }

        if (typeof name !== "string" || name.trim().length < 3 ||
            name.trim().length > 60) {
            return fail(BOARD_ERROR.INVALID_ENTRY);
        }

        const result = await db.query(
            `
            INSERT INTO board_contest_entries (user_id, design_name, description)
            VALUES ($1, $2, $3)
            RETURNING id, design_name, description, votes, status
            `,
            [userId, name.trim(), String(description).slice(0, 500)]
        );

        return { ok: true, entry: result.rows[0] };

    }

    /** One vote per player per entry. */
    static async voteContestEntry(db, voterId, entryId) {

        if (!isUser(voterId) || typeof entryId !== "string" || !entryId) {
            return fail(BOARD_ERROR.UNAUTHENTICATED);
        }

        const voted = await db.query(
            `
            INSERT INTO board_contest_votes (voter_id, entry_id)
            VALUES ($1, $2)
            ON CONFLICT (voter_id, entry_id) DO NOTHING
            RETURNING id
            `,
            [voterId, entryId]
        );

        if (voted.rows.length === 0) {
            return fail(BOARD_ERROR.ALREADY_VOTED);
        }

        await db.query(
            "UPDATE board_contest_entries SET votes = votes + 1 WHERE id = $1",
            [entryId]
        );

        return { ok: true, entryId };

    }

    /** Contest entries, most-voted first. */
    static async listContestEntries(db) {

        const result = await db.query(
            `
            SELECT id, user_id, design_name, description, votes, status
            FROM board_contest_entries
            ORDER BY votes DESC, created_at ASC
            `
        );

        return { ok: true, entries: result.rows };

    }

    /**
     * Declares a contest winner AND puts the winning design on
     * the main board (2026-12-14). `method` is "VOTES" or
     * "ADMIN_PICK" and is recorded on the entry — the plan leaves
     * which method decides OPEN, so the method is always visible.
     *
     * One transaction: mark WINNER + grant the winner the design
     * (board_design_purchases, source CONTEST, price 0). list()
     * then serves it to every player as the featured main-board
     * design. No wallet/ledger write anywhere in this path.
     *
     * Idempotent: re-deciding an already-decided entry changes
     * nothing (the first recorded method stands), replays the
     * same deterministic design id, and the unique
     * (user_id, design_id) guard keeps exactly one grant row.
     * Replaying a winner decided before this wiring heals its
     * missing grant row.
     */
    static async pickWinner(db, entryId, method = "VOTES") {

        if (typeof entryId !== "string" || !entryId ||
            !contestDesignId(entryId)) {
            return fail(BOARD_ERROR.UNKNOWN_ENTRY);
        }

        if (method !== "VOTES" && method !== "ADMIN_PICK") {
            return fail(BOARD_ERROR.INVALID_ENTRY);
        }

        const designId = contestDesignId(entryId);
        const client = typeof db.connect === "function"
            ? await db.connect()
            : null;
        const query = client
            ? (sql, params) => client.query(sql, params)
            : (sql, params) => db.query(sql, params);

        try {

            if (client) {
                await client.query("BEGIN");
            }

            const entry = await query(
                "SELECT id, user_id, design_name, status, decided_by " +
                "FROM board_contest_entries WHERE id = $1 FOR UPDATE",
                [entryId]
            );

            if (entry.rows.length === 0) {
                if (client) {
                    await client.query("ROLLBACK");
                }
                return fail(BOARD_ERROR.UNKNOWN_ENTRY);
            }

            const row = entry.rows[0];
            const alreadyDecided = row.status === "WINNER";
            const decidedBy = alreadyDecided && row.decided_by
                ? row.decided_by
                : method;

            if (!alreadyDecided) {
                await query(
                    "UPDATE board_contest_entries SET status = 'WINNER', decided_by = $2 WHERE id = $1",
                    [entryId, method]
                );
            }

            const granted = await query(
                `
                INSERT INTO board_design_purchases
                    (user_id, design_id, price_units, source)
                VALUES ($1, $2, $3, $4)
                ON CONFLICT (user_id, design_id) DO NOTHING
                RETURNING id
                `,
                [row.user_id, designId, 0, "CONTEST"]
            );

            if (client) {
                await client.query("COMMIT");
            }

            return {
                ok: true,
                entryId,
                method: decidedBy,
                winnerUserId: row.user_id,
                designName: row.design_name,
                designId,
                // A fresh decision (or a healed legacy grant) is
                // the featured main board now; replaying a
                // superseded winner does not steal the spot back —
                // list() is the authority on who is featured.
                featured: !alreadyDecided || granted.rows.length > 0,
                mainBoard: !alreadyDecided || granted.rows.length > 0,
                alreadyDecided,
                granted: granted.rows.length > 0
            };

        } catch (error) {

            if (client) {
                try {
                    await client.query("ROLLBACK");
                } catch {
                    // the connection is gone; the transaction went with it
                }
            }

            throw error;

        } finally {

            if (client) {
                client.release();
            }

        }

    }

    /**
     * Elite gift: a premium board design free, for a player who
     * plays very well AND spends very well. Manual only — no
     * automatic trigger, because the frequency and criteria are
     * OPEN (plan §12). Records the gift and grants the design.
     */
    static async grantEliteGift(db, userId, designId, reason) {

        if (!isUser(userId)) {
            return fail(BOARD_ERROR.UNAUTHENTICATED);
        }

        const design = findBoardDesign(designId);

        if (!design || isFreeBoardDesign(design)) {
            return fail(BOARD_ERROR.UNKNOWN_DESIGN);
        }

        if (typeof reason !== "string" || reason.trim().length < 3) {
            return fail(BOARD_ERROR.INVALID_ENTRY);
        }

        const gifted = await db.query(
            `
            INSERT INTO elite_board_gifts (user_id, design_id, reason)
            VALUES ($1, $2, $3)
            RETURNING id
            `,
            [userId, design.id, reason.trim().slice(0, 500)]
        );

        await db.query(
            `
            INSERT INTO board_design_purchases
                (user_id, design_id, price_units, source)
            VALUES ($1, $2, 0, 'ELITE_GIFT')
            ON CONFLICT (user_id, design_id) DO NOTHING
            `,
            [userId, design.id]
        );

        return { ok: true, designId: design.id, giftId: gifted.rows[0].id };

    }

}

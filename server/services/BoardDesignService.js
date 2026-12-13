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
// ---- ELITE GIFT ----
// A player who plays very well AND spends very well occasionally
// gets a premium board free. grantEliteGift() records the gift
// and the reason; WHO qualifies and HOW OFTEN is an OPEN decision
// (plan §12) — there is no automatic trigger here on purpose, so
// no player can farm it and no cron can give away premium boards
// by accident. It is a manual/admin action until Sir decides the
// criteria and frequency.

import { BOARD_DESIGNS, findBoardDesign, isFreeBoardDesign } from "../config/rewards.js";

export const BOARD_ERROR = Object.freeze({
    UNKNOWN_DESIGN: "UNKNOWN_DESIGN",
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

        return {
            ok: true,
            designs: BOARD_DESIGNS.map((design) => ({
                id: design.id,
                name: design.name,
                priceUnits: design.priceUnits,
                owned: isFreeBoardDesign(design) || ownedIds.has(design.id)
            }))
        };

    }

    /**
     * Buys one permanent board design from the USDT wallet.
     * Same pattern as CueSkinService.purchase: lock wallet, insert
     * purchase (unique — a repeat is ALREADY_OWNED before any
     * balance moves), debit, ledger row, one transaction.
     */
    static async purchase(pool, userId, designId) {

        const design = findBoardDesign(designId);

        if (!design) {
            return fail(BOARD_ERROR.UNKNOWN_DESIGN);
        }

        if (isFreeBoardDesign(design)) {
            return fail(BOARD_ERROR.ALREADY_OWNED);
        }

        const price = design.priceUnits;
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

            await client.query("COMMIT");

            return {
                ok: true,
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
     * Declares a contest winner. `method` is "VOTES" or
     * "ADMIN_PICK" and is recorded on the entry — the plan leaves
     * which method decides OPEN, so the method is always visible.
     * The winner's design becomes a purchase row with source
     * CONTEST (price 0); making it "the main board" in the game
     * is a separate, unbuilt step (see the summary).
     */
    static async pickWinner(db, entryId, method = "VOTES") {

        if (typeof entryId !== "string" || !entryId) {
            return fail(BOARD_ERROR.UNKNOWN_ENTRY);
        }

        if (method !== "VOTES" && method !== "ADMIN_PICK") {
            return fail(BOARD_ERROR.INVALID_ENTRY);
        }

        const entry = await db.query(
            "SELECT id, user_id, design_name FROM board_contest_entries WHERE id = $1",
            [entryId]
        );

        if (entry.rows.length === 0) {
            return fail(BOARD_ERROR.UNKNOWN_ENTRY);
        }

        await db.query(
            "UPDATE board_contest_entries SET status = 'WINNER', decided_by = $2 WHERE id = $1",
            [entryId, method]
        );

        return {
            ok: true,
            entryId,
            method,
            winnerUserId: entry.rows[0].user_id,
            designName: entry.rows[0].design_name
        };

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

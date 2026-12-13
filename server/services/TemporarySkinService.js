// ============================================================
// TEMPORARY SKIN SERVICE — PUBG-style skins that expire
// (2026-12-12, plan §12)
// ============================================================
//
// A temporary skin is a row in temporary_skins with expires_at.
// It is cosmetic only: it paints the cue and changes no shot,
// and no game code reads this file.
//
// ---- EXPIRY IS A READ RULE, NOT A CLEANUP JOB ----
// list() returns only rows with expires_at after the server's
// now, so an expired skin disappears from the inventory the
// moment it expires, with no sweeper to forget. purgeExpired()
// exists for hygiene only. equip() (in CueSkinService, which
// checks this table) refuses an expired row the same way.
//
// A re-grant of a skin the player still holds EXTENDS the expiry
// to the later of the two dates — it never shortens it, and it
// never creates a second row (UNIQUE user_id, skin_id).

import { TEMP_SKIN_SOURCES } from "../config/rewards.js";

export const TEMP_SKIN_ERROR = Object.freeze({
    UNKNOWN_SKIN: "UNKNOWN_SKIN",
    INVALID_SOURCE: "INVALID_SOURCE",
    INVALID_DAYS: "INVALID_DAYS",
    UNAUTHENTICATED: "UNAUTHENTICATED"
});

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SKIN_PATTERN = /^[a-z0-9-]{1,24}$/;

const DAY_MS = 86_400_000;

const fail = (error, extra = {}) => ({ ok: false, error, ...extra });

const isUser = (userId) =>
    typeof userId === "string" && UUID_PATTERN.test(userId);

export default class TemporarySkinService {

    /**
     * Grants a skin for `days` days from now. Extends, never
     * shortens, an unexpired grant of the same skin.
     */
    static async grant(db, userId, skinId, days, source, { now = Date.now() } = {}) {

        if (!isUser(userId)) {
            return fail(TEMP_SKIN_ERROR.UNAUTHENTICATED);
        }

        if (typeof skinId !== "string" || !SKIN_PATTERN.test(skinId)) {
            return fail(TEMP_SKIN_ERROR.UNKNOWN_SKIN);
        }

        if (!Number.isInteger(days) || days < 1 || days > 365) {
            return fail(TEMP_SKIN_ERROR.INVALID_DAYS);
        }

        if (!TEMP_SKIN_SOURCES.includes(source)) {
            return fail(TEMP_SKIN_ERROR.INVALID_SOURCE);
        }

        const expiresAt = new Date(now + days * DAY_MS).toISOString();

        const result = await db.query(
            `
            INSERT INTO temporary_skins
                (user_id, skin_id, source, expires_at)
            VALUES ($1, $2, $3, $4::timestamptz)
            ON CONFLICT (user_id, skin_id) DO UPDATE
            SET expires_at = GREATEST(temporary_skins.expires_at, $4::timestamptz),
                source = $3,
                granted_at = now()
            RETURNING skin_id, source, expires_at
            `,
            [userId, skinId, source, expiresAt]
        );

        const row = result.rows[0];

        return {
            ok: true,
            skinId: row.skin_id,
            source: row.source,
            expiresAt: row.expires_at instanceof Date
                ? row.expires_at.toISOString()
                : String(row.expires_at),
            days
        };

    }

    /** Unexpired temporary skins, with the expiry the client counts down from. */
    static async list(db, userId, { now = Date.now() } = {}) {

        if (!isUser(userId)) {
            return fail(TEMP_SKIN_ERROR.UNAUTHENTICATED);
        }

        const result = await db.query(
            `
            SELECT skin_id, source, expires_at
            FROM temporary_skins
            WHERE user_id = $1 AND expires_at > $2::timestamptz
            ORDER BY expires_at ASC
            `,
            [userId, new Date(now).toISOString()]
        );

        return {
            ok: true,
            skins: result.rows.map((row) => {
                const expiresAt = row.expires_at instanceof Date
                    ? row.expires_at.toISOString()
                    : String(row.expires_at);
                return {
                    skinId: row.skin_id,
                    source: row.source,
                    expiresAt,
                    secondsLeft: Math.max(0, Math.floor(
                        (Date.parse(expiresAt) - now) / 1000))
                };
            })
        };

    }

    /** True only while the grant is unexpired. Pure check over list(). */
    static async has(db, userId, skinId, options = {}) {

        const listed = await TemporarySkinService.list(db, userId, options);

        if (!listed.ok) {
            return listed;
        }

        return {
            ok: true,
            has: listed.skins.some((s) => s.skinId === skinId)
        };

    }

    /** Deletes expired rows. Hygiene only — expiry never depends on it. */
    static async purgeExpired(db, { now = Date.now() } = {}) {

        const result = await db.query(
            "DELETE FROM temporary_skins WHERE expires_at <= $1::timestamptz",
            [new Date(now).toISOString()]
        );

        return { ok: true, removed: result.rowCount || 0 };

    }

}

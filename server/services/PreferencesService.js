// ============================================================
// PREFERENCES SERVICE (client changes 14 Dec §2 + §9,
// 2026-12-15, Wave 3)
// ============================================================
//
// The account copy of the Settings choices: users.preferences
// JSONB (migration 063). The device copy (localStorage) and
// the defaults sit behind it in the client read order - see
// shared/preferences/preferences.js, which both sides
// validate through.
//
// Minimal on purpose: get, patch (merge, strictly validated),
// and the one read another system needs - whether friends may
// watch this player (§9 opt-out, default ON). No money, no
// game state, nothing another player can see except through
// that watch decision.
//
// WIRING (coordinator merge, server.js is a shared hot file):
//   import { createPreferencesRouter }
//       from "./routes/preferences.routes.js";
//   app.use("/api/preferences", createPreferencesRouter());
// And in the spectate:join handler, before admitting a
// friend watcher (public high-stake admission is unchanged -
// the toggle is about friends, per §9):
//   const allowed = await PreferencesService
//       .watchAllowedFor(db, seatedUserIds);
//   if (!allowed) refuse("WATCH_DISABLED");
// with WATCH_DISABLED added to WATCH_REFUSED in
// server/net/spectate.js and its player words in main3d.js.

import pool from "../config/database.js";
import {
    normalizePreferences,
    validatePreferencePatch,
    mergePreferences
} from "../../shared/preferences/preferences.js";

export const PREFERENCE_ERROR = Object.freeze({
    INVALID_PATCH: "INVALID_PREFERENCE_PATCH",
    NOT_FOUND: "PROFILE_NOT_FOUND"
});

export default class PreferencesService {

    /**
     * The stored account preferences, normalised (every key,
     * null where never chosen), or null when no such user.
     * A pre-063 database (column absent) reads as all-null
     * rather than failing the Settings screen: the device
     * copy and defaults still apply.
     */
    static async getPreferences(db = pool, userId) {

        try {

            const { rows } = await db.query(
                "SELECT preferences FROM users WHERE id = $1",
                [userId]);

            if (!rows.length) {
                return null;
            }

            return normalizePreferences(rows[0].preferences);

        } catch (error) {

            if (error && error.code === "42703") {
                return normalizePreferences(null);
            }

            throw error;

        }

    }

    /**
     * Merges a validated patch over the stored preferences and
     * returns the new stored shape. Unknown keys and
     * wrong-typed values are refused whole - a half-applied
     * settings save would be worse than a loud failure.
     *
     * @returns {Promise<{ok: boolean, preferences?: object,
     *   error?: string, errors?: string[]}>}
     */
    static async updatePreferences(db = pool, userId, patch) {

        const checked = validatePreferencePatch(patch);

        if (!checked.ok) {
            return {
                ok: false,
                error: PREFERENCE_ERROR.INVALID_PATCH,
                errors: checked.errors
            };
        }

        const current = await this.getPreferences(db, userId);

        if (current === null) {
            return { ok: false, error: PREFERENCE_ERROR.NOT_FOUND };
        }

        const merged = mergePreferences(current, checked.patch);

        const { rows } = await db.query(
            `UPDATE users
                SET preferences = $2::jsonb
              WHERE id = $1
              RETURNING preferences`,
            [userId, JSON.stringify(merged)]);

        if (!rows.length) {
            return { ok: false, error: PREFERENCE_ERROR.NOT_FOUND };
        }

        return {
            ok: true,
            preferences: normalizePreferences(rows[0].preferences)
        };

    }

    /**
     * §9: may friends watch a match these players are seated
     * in? Default ON - only an explicit allowWatch:false from
     * a seated player closes it. Either seat can close it:
     * consent is per player, and a watcher sees both seats.
     * A read failure answers true (the pre-toggle behaviour)
     * rather than locking friends out on a database hiccup;
     * the caller logs.
     */
    static async watchAllowedFor(db = pool, userIds) {

        const ids = (Array.isArray(userIds) ? userIds : [userIds])
            .filter((id) => typeof id === "string" && id);

        if (!ids.length) {
            return true;
        }

        try {

            const { rows } = await db.query(
                `SELECT preferences ->> 'allowWatch' AS allow_watch
                   FROM users
                  WHERE id = ANY($1::uuid[])`,
                [ids]);

            return !rows.some(
                (row) => row.allow_watch === "false");

        } catch (error) {

            if (error && error.code === "42703") {
                return true;
            }

            throw error;

        }

    }

}

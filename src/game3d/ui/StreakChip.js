// ============================================================
// STREAK CHIP - "DAY 3" in the lobby, counted by the server
// ============================================================
//
// When a signed-in player has the lobby on screen, this asks the
// server once to count today (LeagueClient.checkIn) and shows what
// came back: the day number, how far the next cue is, and - the one
// time it happens - that a cue was just earned.
//
// ---- THE SERVER COUNTS; THIS ASKS AND DRAWS ----
// Nothing is sent but the access token. The day, the streak and
// what it has earned are the server's (StreakService). This module
// only remembers that it has already asked for this player today,
// so the lobby does not ask again on every look.
//
// ---- A DAY NEEDS NO MATCH ----
// Opening the lobby is enough. The chip never says "play to keep
// your streak", because nothing has to be played or paid to keep it.
//
// A failed request shows nothing at all - never an old number.

import { uiTicker } from "./uiTicker.js";

/** How often it looks to see whether the lobby is up and a new day has begun. */
export const STREAK_LOOK_MS = 20_000;

/** "2026-12-08" in UTC, only to know when to ask again. Pure. */
export function utcDayKey(nowMs) {
    return new Date(nowMs).toISOString().slice(0, 10);
}

/**
 * What the chip says for a server answer. Pure.
 *
 * @returns {{day: string, note: string, earned: string|null}|null}
 */
export function streakWords(result) {

    if (!result || result.ok !== true || !Number.isInteger(result.streak) ||
        result.streak < 1) {
        return null;
    }

    const next = result.next && Number.isInteger(result.next.daysLeft) &&
        typeof result.next.name === "string"
        ? result.next
        : null;

    const granted = Array.isArray(result.granted)
        ? result.granted.filter((g) => g && typeof g.name === "string")
        : [];

    return {
        day: `DAY ${result.streak}`,
        note: next
            ? `${next.daysLeft} more ${next.daysLeft === 1 ? "day" : "days"} in a row for the ${next.name} cue`
            : "Every streak cue earned",
        earned: granted.length
            ? `You earned the ${granted.map((g) => g.name).join(" and the ")} cue. It's in your profile, under CUES.`
            : null
    };

}

export default class StreakChip {

    /**
     * @param {object} options
     * @param {object} options.client - { checkIn() }
     * @param {object} options.auth - { userId }
     * @param {() => boolean} options.isLobbyOnScreen
     * @param {(words: object|null) => void} options.show - draws the chip
     * @param {() => number} [options.now]
     * @param {object} [options.ticker]
     */
    constructor({ client, auth, isLobbyOnScreen, show,
        now = () => Date.now(), ticker = uiTicker } = {}) {

        this.client = client;
        this.auth = auth;
        this.isLobbyOnScreen = isLobbyOnScreen;
        this.show = show;
        this.now = now;
        this.ticker = ticker;

        /** "<userId>|<utc day>" of the last answer shown. */
        this._asked = null;
        this._busy = false;
        this._stop = null;

    }

    start() {

        if (this._stop) {
            return;
        }

        this._stop = this.ticker.every(STREAK_LOOK_MS, () => { this.look(); });

        this.look();

    }

    stop() {

        if (this._stop) {
            this._stop();
            this._stop = null;
        }

    }

    /** Asks once per player per UTC day, and only with the lobby up. */
    async look() {

        const userId = this.auth && this.auth.userId;

        if (!userId) {

            // Signed out: the chip goes, and the next player is asked afresh.
            if (this._asked !== null) {
                this._asked = null;
                this.show(null);
            }

            return false;

        }

        if (this._busy || typeof this.isLobbyOnScreen !== "function" ||
            !this.isLobbyOnScreen()) {
            return false;
        }

        const key = `${userId}|${utcDayKey(this.now())}`;

        if (key === this._asked) {
            return false;
        }

        this._busy = true;

        let result = null;

        try {
            result = await this.client.checkIn();
        } catch {
            result = null;
        }

        this._busy = false;

        // Signed out or changed player while the request was away.
        if (!this.auth || this.auth.userId !== userId) {
            return false;
        }

        const words = streakWords(result);

        if (words) {
            this._asked = key;
        }

        this.show(words);

        return Boolean(words);

    }

}

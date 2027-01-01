// ============================================================
// VENUE DISPLAY COUNTS
// ============================================================
//
// Display-only Playing/Waiting numbers for the All Venues /
// Knockout Venues cards. These are intentionally independent
// from the server's real lobby activity: the product asks for
// lively 50-150 numbers, refreshed every 5 or 6 seconds, with
// every venue showing its own pair within a format-size group.
//
// The store is pure state + collision avoidance. The view owns
// the timer and DOM repaint.

export const VENUE_DISPLAY_COUNT_MIN = 50;
export const VENUE_DISPLAY_COUNT_MAX = 150;
export const VENUE_DISPLAY_REFRESH_MIN_MS = 5_000;
export const VENUE_DISPLAY_REFRESH_MAX_MS = 6_000;

const randomInt = (min, max, random = Math.random) =>
    min + Math.floor(random() * (max - min + 1));

export class VenueDisplayCounts {
    constructor(options = {}) {
        this.min = Number.isFinite(options.min)
            ? Math.trunc(options.min)
            : VENUE_DISPLAY_COUNT_MIN;
        this.max = Number.isFinite(options.max)
            ? Math.trunc(options.max)
            : VENUE_DISPLAY_COUNT_MAX;
        if (this.max < this.min) this.max = this.min;
        this.random = typeof options.random === "function"
            ? options.random
            : Math.random;
        // format size -> Map(venue key -> {playing, waiting})
        this._groups = new Map();
    }

    _group(size) {
        const key = Number(size) > 0 ? Number(size) : 2;
        let group = this._groups.get(key);
        if (!group) {
            group = new Map();
            this._groups.set(key, group);
        }
        return group;
    }

    _pick(blocked) {
        const pool = [];
        for (let n = this.min; n <= this.max; n += 1) {
            if (!blocked.has(n)) pool.push(n);
        }
        if (pool.length === 0) {
            for (let n = this.min; n <= this.max; n += 1) {
                pool.push(n);
            }
        }
        return pool[Math.floor(this.random() * pool.length)];
    }

    /** Stable venue key: prefer the venue id, fall back to index. */
    keyFor(venue) {
        if (venue && typeof venue === "object") {
            if (venue.id !== undefined && venue.id !== null &&
                    String(venue.id) !== "") {
                return String(venue.id);
            }
            if (venue.index !== undefined && venue.index !== null) {
                return `index:${venue.index}`;
            }
        }
        if (venue !== undefined && venue !== null &&
                String(venue) !== "") {
            return String(venue);
        }
        return "venue:0";
    }

    pairFor(size, venue) {
        const group = this._group(size);
        const key = this.keyFor(venue);
        const existing = group.get(key);
        if (existing) return { ...existing };
        const pair = this._roll(size, key);
        return { ...pair };
    }

    roll(size, venue) {
        return { ...this._roll(size, this.keyFor(venue)) };
    }

    _roll(size, key) {
        const group = this._group(size);
        const previous = group.get(key);
        const used = new Set();
        for (const [otherKey, pair] of group) {
            if (otherKey !== key && pair) {
                used.add(pair.playing);
                used.add(pair.waiting);
            }
        }

        const blockedPlaying = new Set(used);
        if (previous) blockedPlaying.add(previous.playing);
        const playing = this._pick(blockedPlaying);

        const blockedWaiting = new Set(used);
        if (previous) blockedWaiting.add(previous.waiting);
        blockedWaiting.add(playing);
        const waiting = this._pick(blockedWaiting);

        const pair = { playing, waiting };
        group.set(key, pair);
        return pair;
    }

    /** Re-roll every supplied venue and return the new pairs. */
    rollAll(targets = []) {
        const result = [];
        for (const target of targets) {
            const size = target?.size ?? target?.modeSize ?? 2;
            const venue = target?.venue ?? target?.id ??
                target?.index ?? target;
            result.push(this.roll(size, venue));
        }
        return result;
    }

    nextRefreshDelayMs() {
        return randomInt(
            VENUE_DISPLAY_REFRESH_MIN_MS,
            VENUE_DISPLAY_REFRESH_MAX_MS,
            this.random
        );
    }
}

export default VenueDisplayCounts;

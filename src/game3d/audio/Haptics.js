// ============================================================
// HAPTICS (2026-12-07)
// ============================================================
//
// A short buzz in the hand when a ball drops, a double buzz when
// the cue ball does (a scratch), a faint tap on the strike, and the
// lightest tick on a button press in the menus.
// Ball-on-ball clacks are left to the ears: a break would be ten
// buzzes in a second.
//
// Uses the browser's Vibration API, which Android browsers have
// and iPhones (Safari, and every iOS browser) do not. Where it is
// missing this does nothing at all - no error, no fallback.
//
// On unless the player turned it off on this device ("arena.haptics"
// = "off" in localStorage, read and written through try/catch).

const STORAGE_KEY = "arena.haptics";

/** Two buzzes closer than this become one. */
const MIN_GAP_MS = 90;

export const PATTERNS = Object.freeze({
    tap: 10,
    pocket: 40,
    scratch: Object.freeze([28, 70, 28]),
    strikeMin: 8,
    strikeMax: 18
});

function safeStorage() {
    try {
        return typeof localStorage !== "undefined" ? localStorage : null;
    } catch {
        return null;
    }
}

export default class Haptics {

    /**
     * @param {object} [options]
     * @param {object} [options.navigator] - injectable for tests
     * @param {object} [options.storage]
     * @param {Function} [options.now] - ms clock
     */
    constructor(options = {}) {

        this.nav = options.navigator !== undefined
            ? options.navigator
            : (typeof navigator !== "undefined" ? navigator : null);

        this.storage = options.storage !== undefined ? options.storage : safeStorage();
        this.now = options.now || (() => Date.now());

        this._last = -Infinity;

        this.enabled = true;

        try {
            this.enabled = !(this.storage && this.storage.getItem(STORAGE_KEY) === "off");
        } catch {
            this.enabled = true;
        }

    }

    /** True where the device can vibrate at all. */
    get supported() {
        return Boolean(this.nav) && typeof this.nav.vibrate === "function";
    }

    setEnabled(enabled) {

        this.enabled = Boolean(enabled);

        try {
            if (this.storage) {
                this.storage.setItem(STORAGE_KEY, this.enabled ? "on" : "off");
            }
        } catch {
            // remembered for this visit only
        }

        return this.enabled;

    }

    /** A ball into a pocket; `scratch` when it was the cue ball. */
    pocket(scratch = false) {
        return this._buzz(scratch ? PATTERNS.scratch : PATTERNS.pocket);
    }

    /** A button press in the menus: the lightest tick. */
    tap() {
        return this._buzz(PATTERNS.tap);
    }

    /** The cue strike, stronger with power (0..1). */
    strike(power = 0.5) {
        const p = Math.max(0, Math.min(1, Number(power) || 0));
        return this._buzz(Math.round(PATTERNS.strikeMin + (PATTERNS.strikeMax - PATTERNS.strikeMin) * p));
    }

    _buzz(pattern) {

        if (!this.enabled || !this.supported) {
            return false;
        }

        const t = this.now();

        if (t - this._last < MIN_GAP_MS) {
            return false;
        }

        this._last = t;

        try {
            // false when the browser refuses (no tap on the page yet)
            return this.nav.vibrate(pattern) !== false;
        } catch {
            return false;
        }

    }

}

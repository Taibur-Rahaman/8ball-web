// ============================================================
// ADAPTIVE RENDER QUALITY LADDER (2026-12-15, Wave 9)
// ============================================================
//
// The render cost that pushed phones under 30 FPS (see the
// performance investigation) was answered with fixed caps:
// pixelRatio 1.5, 1024 shadow map, shadow pass only when a
// caster moves. Those caps are rung 0 here - exactly what
// shipped - and this module adds the missing half: measure
// the frame time the device is actually achieving and step
// DOWN the ladder when it cannot hold the frame rate, step
// back UP when it plainly can, with enough hysteresis that
// the picture never oscillates.
//
//   rung 0  High     3x DPR cap, aniso 16, 1024 PCFSoft, clearcoat
//                    (EVERY device starts here - Step458B: Sir's
//                    phone screenshot was exactly 2x, the old
//                    phone start cap, and read blurry)
//   rung 1  Balanced 2.5x, aniso 8, 1024 PCF shadows, clearcoat
//   rung 2  Low      2.25x, aniso 8, 512 PCF shadows, clearcoat
//   rung 3  Minimum  2x (never blurry), aniso 4, no shadows,
//                    clearcoat KEPT (gloss is the ball look),
//                    renders capped at 30 FPS (physics still
//                    steps every animation frame; only the
//                    draw is skipped)
//
// Pure: no THREE, no DOM, no storage. Pool3D feeds it frame
// times and applies the rung it returns; main3d owns the
// player's Auto/High/Low choice. Nothing here touches
// physics - a rung changes only how a frame is drawn, never
// how the simulation advances, so client/server determinism
// is untouched.
//
// ---- why the thresholds look like this ----
//
// On a vsync display the rAF interval cannot go below the
// refresh period: a 60 Hz screen reports 16.7 ms whether the
// GPU finished in 2 ms or 16 ms. So "headroom" is not
// measurable directly - hitting the refresh period sustained
// is the only signal there is, and stepping up is a trial:
// go up one rung, and if the frame rate then falls, come
// straight back down and do not retry that rung for a while.
// Hence the asymmetry:
//
//   down  average frame > 22 ms (< ~45 FPS) over TWO
//         consecutive 1.5 s windows (Step458B: proven slow,
//         not one window of shader compile / GC / a pot
//         burst - one bad window used to drop Sir's phone
//         to a blurry rung for the whole match). A severe
//         window (> 34 ms, < ~29 FPS) is proof on its own
//         but drops ONE rung, never two.
//   hold  17.8-24 ms. The hysteresis band: playable, not
//         proven headroom, change nothing.
//   up    average <= 17.8 ms (hitting a 60 Hz refresh) for
//         SIX consecutive windows (~9 s), one rung at a
//         time, and never back into a rung that just failed
//         for 45 s.
//
// After any change, samples are discarded for a 2 s cooldown (Step452F: 3 s left a slow phone slow through two rungs):
// changing pixel ratio / shadow type recompiles shaders and
// reallocates buffers, and that hitch must not be read as
// the new rung failing.
//
// ---- shot-critical moments ----
//
// Applying a rung can recompile programs and resize the
// drawing buffer; doing it mid-stroke or while balls move
// would read as the table jumping under the shot. So a
// change decided while the caller reports a shot-critical
// moment is held as pending and applied on the first
// non-critical frame. Frame times are still MEASURED during
// the shot - that is exactly the load worth measuring - only
// the application waits. The caller defines critical with
// the same rule that defers a presentation switch
// (POWERING / SHOOTING / BALLS_MOVING in a match).
//
// Known limit: a display or battery-saver mode that caps
// rAF at 30 Hz reports ~33 ms frames on a fast GPU and Auto
// will step down unnecessarily. The player's High override
// is the escape hatch; detecting a refresh cap reliably
// needs more evidence than this module should guess from.

export const QUALITY_MODES = Object.freeze(["auto", "high", "low"]);

/** localStorage key for the player's choice. Device-local on
 * purpose: quality is a property of this device's GPU, so it
 * must not ride the account preferences to a weaker phone. */
export const QUALITY_STORAGE_KEY = "arena.quality";

export function isQualityMode(value) {
    return QUALITY_MODES.includes(value);
}

/** Anything unrecognised is Auto - the default. */
export function normalizeQualityMode(value) {
    return isQualityMode(value) ? value : "auto";
}

export const QUALITY_RUNGS = Object.freeze([
    Object.freeze({
        name: "high",
        anisotropy: 16,
        pixelRatioCap: 3,
        shadowMapSize: 1024,
        shadowType: "pcfsoft",
        clearcoat: 1,
        renderCapFps: null
    }),
    Object.freeze({
        name: "balanced",
        anisotropy: 8,
        pixelRatioCap: 2.5,
        shadowMapSize: 1024,
        shadowType: "pcf",
        clearcoat: 1,
        renderCapFps: null
    }),
    Object.freeze({
        name: "low",
        anisotropy: 8,
        pixelRatioCap: 2.25,
        shadowMapSize: 512,
        shadowType: "pcf",
        clearcoat: 1,
        renderCapFps: null
    }),
    Object.freeze({
        name: "minimum",
        anisotropy: 4,
        pixelRatioCap: 2,
        shadowMapSize: 0,
        shadowType: "pcf",
        clearcoat: 1,
        renderCapFps: 30
    })
]);

export const QUALITY_THRESHOLDS = Object.freeze({
    /** Evaluation window of accumulated frame time. */
    EVAL_MS: 800, // Step467 decide in 0.8s
    /** Average frame above this steps down. */
    DOWN_AVG_MS: 22,
    /** Average frame above this is proven slow in one window. */
    SEVERE_AVG_MS: 34,
    /** Consecutive slow windows before stepping down. */
    DOWN_WINDOWS: 2,
    /** Average frame at or below this counts as headroom. */
    UP_AVG_MS: 17.8,
    /** Consecutive headroom windows before stepping up. */
    UP_WINDOWS: 4,
    /** Samples discarded after a change (recompile hitch). */
    COOLDOWN_MS: 800, // Step467
    /** No return to a rung that just failed, for this long. */
    BLOCKED_RETURN_MS: 30000,
    /** Frames longer than this are a tab switch / stall, not
     * a frame rate, and are ignored. */
    MAX_FRAME_MS: 250,
    /** Grace after the render loop (re)starts. */
    START_GRACE_MS: 1000 // Step467
});

/** The rung a fixed mode pins, or null for Auto. Low pins the
 * minimum rung: it is the player's explicit "make it fast"
 * override, and Auto remains the balanced choice. */
export function rungForMode(mode) {
    if (mode === "high") {
        return 0;
    }
    if (mode === "low") {
        return QUALITY_RUNGS.length - 1;
    }
    return null;
}

// The clearcoat new ball/cue materials should be born with.
// Pool3D sets this when it applies a rung and also rewrites
// the materials already in the scene; this half covers a
// material created after the rung was applied (a cue skin
// swap mid-match), which a scene walk at apply time cannot
// see. One value for balls and cue: both author clearcoat 1.
let currentClearcoat = 1;

export function qualityClearcoat() {
    return currentClearcoat;
}

export function setQualityClearcoat(value) {
    currentClearcoat = value === 0 ? 0 : 1;
    return currentClearcoat;
}

export class AdaptiveQuality {

    /**
     * @param {object} [options]
     * @param {string} [options.mode] - auto | high | low
     * @param {number} [options.rung] - starting rung for Auto
     *   (default 0: start at the shipped quality and step
     *   down only on evidence, so a fast device never sees a
     *   visual regression)
     */
    constructor(options = {}) {

        this.mode = normalizeQualityMode(options.mode);

        const pinned = rungForMode(this.mode);
        const start = Number.isInteger(options.rung)
            ? Math.min(Math.max(options.rung, 0),
                QUALITY_RUNGS.length - 1)
            : 0;

        this.rung = pinned !== null ? pinned : start;
        this.pendingRung = null;
        this.pendingReason = null;

        // Accumulated sampled time; the module's only clock,
        // so tests drive it purely by feeding frames.
        this._clockMs = 0;
        this._windowMs = 0;
        this._windowFrames = 0;
        this._goodWindows = 0;
        this._slowWindows = 0;
        this._cooldownUntilMs = 0;
        this._blockedRung = -1;
        this._blockedUntilMs = 0;
        this._lastAvgMs = null;

    }

    snapshot() {
        return {
            mode: this.mode,
            rung: this.rung,
            rungName: QUALITY_RUNGS[this.rung].name,
            pendingRung: this.pendingRung,
            lastAvgMs: this._lastAvgMs
        };
    }

    /** The render loop (re)started: forget the partial window
     * and allow a grace period for first-frame uploads. A
     * pending change is kept - it still applies on the first
     * non-critical frame. */
    resetSamples() {
        this._windowMs = 0;
        this._windowFrames = 0;
        this._goodWindows = 0;
        this._slowWindows = 0;
        this._cooldownUntilMs = Math.max(
            this._cooldownUntilMs,
            this._clockMs + QUALITY_THRESHOLDS.START_GRACE_MS);
    }

    /**
     * The player changed Auto/High/Low. Returns the change to
     * apply now, or null if nothing changes or the change is
     * held for a non-critical frame.
     */
    requestMode(mode, options = {}) {

        const next = normalizeQualityMode(mode);

        if (next === this.mode) {
            return null;
        }

        const previous = this.mode;
        this.mode = next;
        this._goodWindows = 0;

        let target = rungForMode(next);

        if (target === null) {
            // Back to Auto. From Low, start at Balanced rather
            // than Minimum: the player just asked for Auto, and
            // climbing one rung per ~9 s of headroom from the
            // bottom would feel like the choice did nothing.
            // From High, stay at the top and let evidence move
            // it. Either way Auto re-decides from there.
            target = previous === "low"
                ? 1
                : Math.min(this.rung, 1);
        }

        return this._propose(target, options.critical === true,
            `mode:${next}`);

    }

    /**
     * Feed one rendered frame's interval.
     *
     * @param {number} frameMs - ms since the previous frame
     * @param {object} [options]
     * @param {boolean} [options.critical] - a shot is being
     *   powered, struck or rolling: measure, but do not apply
     * @returns {{rung: number, reason: string}|null} the rung
     *   to apply now, or null for no change
     */
    sample(frameMs, options = {}) {

        const critical = options.critical === true;

        // A held change lands on the first safe frame, even
        // if that frame's interval is itself unusable (the
        // first frame after start reports 0; returning from a
        // hidden tab reports seconds).
        if (this.pendingRung !== null && !critical) {
            const rung = this.pendingRung;
            const reason = this.pendingReason;
            this.pendingRung = null;
            this.pendingReason = null;
            return this._apply(rung, reason);
        }

        if (this.mode !== "auto") {
            return null;
        }

        if (!Number.isFinite(frameMs) || frameMs <= 0 ||
            frameMs > QUALITY_THRESHOLDS.MAX_FRAME_MS) {
            return null;
        }

        this._clockMs += frameMs;

        if (this._clockMs < this._cooldownUntilMs) {
            this._windowMs = 0;
            this._windowFrames = 0;
            return null;
        }

        this._windowMs += frameMs;
        this._windowFrames += 1;

        if (this._windowMs < QUALITY_THRESHOLDS.EVAL_MS) {
            return null;
        }

        const avg = this._windowMs / this._windowFrames;
        this._lastAvgMs = avg;
        this._windowMs = 0;
        this._windowFrames = 0;

        if (avg > QUALITY_THRESHOLDS.DOWN_AVG_MS) {

            this._goodWindows = 0;

            // Step458B proven-slow: one slow window is a
            // hitch, two in a row (or one severe) is the
            // device. Until then hold the sharp rung.
            this._slowWindows += 1;
            const proven =
                avg > QUALITY_THRESHOLDS.SEVERE_AVG_MS ||
                this._slowWindows >=
                    QUALITY_THRESHOLDS.DOWN_WINDOWS;
            if (!proven) {
                return null;
            }
            this._slowWindows = 0;

            const target = Math.min(
                QUALITY_RUNGS.length - 1, this.rung + 1);

            if (target === this.rung) {
                return null;
            }

            // Do not bounce straight back into the rung that
            // just failed.
            this._blockedRung = this.rung;
            this._blockedUntilMs = this._clockMs +
                QUALITY_THRESHOLDS.BLOCKED_RETURN_MS;

            return this._propose(target, critical, "step-down",
                avg > QUALITY_THRESHOLDS.SEVERE_AVG_MS);

        }

        if (avg <= QUALITY_THRESHOLDS.UP_AVG_MS) {

            this._slowWindows = 0;
            this._goodWindows += 1;

            if (this._goodWindows < QUALITY_THRESHOLDS.UP_WINDOWS ||
                this.rung === 0) {
                return null;
            }

            if (this.rung - 1 === this._blockedRung &&
                this._clockMs < this._blockedUntilMs) {
                // Hold one good window short, so the retry
                // happens promptly once the block expires -
                // but only on fresh evidence after it.
                this._goodWindows =
                    QUALITY_THRESHOLDS.UP_WINDOWS - 1;
                return null;
            }

            return this._propose(this.rung - 1, critical,
                "step-up");

        }

        // Hysteresis band: playable, no proven headroom.
        this._slowWindows = 0;
        this._goodWindows = 0;
        return null;

    }

    _propose(target, critical, reason, severe = false) {

        if (target === this.rung) {
            this.pendingRung = null;
            this.pendingReason = null;
            return null;
        }

        // Step467: a SEVERE step-down applies even mid-shot.
        // One resize hitch beats a whole shot in slow motion /
        // hang (Sir phone verdict 29 Dec). Mild changes still wait.
        if (critical && !(reason === "step-down" && severe)) {
            this.pendingRung = target;
            this.pendingReason = reason;
            return null;
        }

        return this._apply(target, reason);

    }

    _apply(rung, reason) {

        this.rung = rung;
        this._windowMs = 0;
        this._windowFrames = 0;
        this._goodWindows = 0;
        this._slowWindows = 0;
        this._cooldownUntilMs = this._clockMs +
            QUALITY_THRESHOLDS.COOLDOWN_MS;

        return { rung, reason };

    }

}

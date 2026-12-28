// ============================================================
// NATIVE MOTION (Step455F, Sir: transitions native-app like)
// ============================================================
//
// One shared motion vocabulary for every surface: page push /
// pop / tab slide / fade (ViewState), sheets and popups
// scale-fade in and out, drawers slide, tab panes swap, dock
// and tab indicators slide. Transform and opacity ONLY, so
// the compositor runs every frame at 60fps with no layout,
// no paint of the page body, and no blank flash: the outgoing
// page stays mounted underneath until the incoming one lands.
//
// prefers-reduced-motion turns ALL of it off (instant swap,
// exactly the pre-455F behaviour). So does a missing WAAPI
// (old webview, node test fakes): canAnimate() is the gate,
// and every helper is a no-op returning null/false there, so
// callers never branch on environment themselves.
//
// Nothing here detaches, clones or re-parents a node: node
// identity, focus and scroll position survive every move.

export const MOTION = Object.freeze({
    pageMs: 320,
    tabMs: 280,
    sheetMs: 240,
    sheetOutMs: 190,
    swapMs: 220,
    indicatorMs: 280,
    // iOS push curve: fast start, long soft landing.
    ease: "cubic-bezier(0.32, 0.72, 0, 1)",
    easeOut: "cubic-bezier(0.2, 0.8, 0.2, 1)"
});

/** True when the player asked the OS for reduced motion. */
export function prefersReducedMotion() {
    try {
        return typeof matchMedia === "function" &&
            matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch {
        return false;
    }
}

/** WAAPI present, element real, motion allowed. */
export function canAnimate(element) {
    return Boolean(element) &&
        typeof element.animate === "function" &&
        !prefersReducedMotion();
}

/**
 * Run one WAAPI animation, transform/opacity only. Returns
 * the Animation or null (reduced motion / no WAAPI / fake
 * DOM). fill:"both" holds the end state until the caller
 * cleans up; callers MUST cancel() when done so no transform
 * lingers (a lingering transform re-parents fixed children).
 */
/**
 * The element's CURRENT visual transform/opacity (Step457C).
 * Mid-animation the inline style already holds the TARGET, so
 * retargeting from style.transform teleports: rapid dock taps
 * jumped the pill 331px (P) / 678px (L) in one frame, and a
 * rotate mid-slide left the WAAPI fill overriding the instant
 * re-glue until it finished. Computed style is where the
 * player's eye actually is; every retarget starts there.
 */
export function currentVisual(element) {
    try {
        if (!element || typeof getComputedStyle !== "function") {
            return null;
        }
        const cs = getComputedStyle(element);
        if (!cs) return null;
        const transform = cs.transform &&
            cs.transform !== "none" ? cs.transform : null;
        const opacity = cs.opacity !== undefined &&
            cs.opacity !== "" ? String(cs.opacity) : null;
        return transform || opacity !== null
            ? { transform, opacity } : null;
    } catch {
        return null;
    }
}

/** Cancel running WAAPI animations on one element. */
export function cancelMotion(element) {
    try {
        if (element && typeof element.getAnimations ===
                "function") {
            for (const anim of element.getAnimations()) {
                try { anim.cancel(); } catch { /* done */ }
            }
        }
    } catch { /* decorative */ }
}

export function runMotion(element, keyframes, options = {}) {
    if (!canAnimate(element)) return null;
    try {
        // Step457C continuity: if this element is already
        // moving (sheet re-opened mid-exit, tab pane re-swapped,
        // page reversed), start from its current visual frame
        // instead of the keyframe endpoint - no teleport, no
        // stacked animations fighting over the same transform.
        // options.fromVisual lets ViewState pass a frame it
        // captured before finalizing the previous move.
        let frames = keyframes;
        const visual = options.fromVisual ||
            currentVisual(element);
        const running = typeof element.getAnimations ===
            "function" && element.getAnimations().length > 0;
        if (visual && (running || options.fromVisual) &&
                Array.isArray(keyframes) && keyframes.length) {
            const first = { ...keyframes[0] };
            if (visual.transform &&
                    "transform" in first) {
                first.transform = visual.transform;
            }
            if (visual.opacity !== null &&
                    visual.opacity !== undefined &&
                    "opacity" in first) {
                first.opacity = visual.opacity;
            }
            frames = [first, ...keyframes.slice(1)];
        }
        if (running) cancelMotion(element);
        return element.animate(frames, {
            duration: options.duration ?? MOTION.swapMs,
            easing: options.easing || MOTION.ease,
            fill: "both"
        });
    } catch {
        return null;
    }
}

/**
 * Page keyframes per direction. Forward push: incoming
 * slides in from the right edge over the outgoing page,
 * which parallaxes left and dims (iOS). Back is the exact
 * reverse: outgoing slides away right, incoming parallaxes
 * in from the left. Tab: both slide laterally by tab order.
 * Fade (login/table/result): scale-fade, no travel, so the
 * board never slides under the player's thumb.
 */
export function pageKeyframes(direction) {
    switch (direction) {
        case "forward":
            return {
                incoming: [
                    { transform: "translate3d(100%, 0, 0)",
                        opacity: 1 },
                    { transform: "translate3d(0, 0, 0)",
                        opacity: 1 }
                ],
                outgoing: [
                    { transform: "translate3d(0, 0, 0)",
                        opacity: 1 },
                    { transform: "translate3d(-22%, 0, 0)",
                        opacity: 0.55 }
                ],
                incomingOnTop: true
            };
        case "back":
            return {
                incoming: [
                    { transform: "translate3d(-22%, 0, 0)",
                        opacity: 0.55 },
                    { transform: "translate3d(0, 0, 0)",
                        opacity: 1 }
                ],
                outgoing: [
                    { transform: "translate3d(0, 0, 0)",
                        opacity: 1 },
                    { transform: "translate3d(100%, 0, 0)",
                        opacity: 1 }
                ],
                incomingOnTop: false
            };
        case "tab-left":
        case "tab-right": {
            const sign = direction === "tab-right" ? 1 : -1;
            return {
                incoming: [
                    { transform:
                        `translate3d(${sign * 56}px, 0, 0)`,
                        opacity: 0 },
                    { transform: "translate3d(0, 0, 0)",
                        opacity: 1 }
                ],
                outgoing: [
                    { transform: "translate3d(0, 0, 0)",
                        opacity: 1 },
                    { transform:
                        `translate3d(${-sign * 56}px, 0, 0)`,
                        opacity: 0 }
                ],
                incomingOnTop: true
            };
        }
        case "fade":
        default:
            return {
                incoming: [
                    { transform: "scale(0.985)", opacity: 0 },
                    { transform: "scale(1)", opacity: 1 }
                ],
                outgoing: [
                    { transform: "scale(1)", opacity: 1 },
                    { transform: "scale(1.01)", opacity: 0 }
                ],
                incomingOnTop: true
            };
    }
}

/** Sheet/dialog entrance: scale-fade up (native sheet). */
export function sheetIn(element, options = {}) {
    return runMotion(element, [
        { transform: "translate3d(0, 14px, 0) scale(0.97)",
            opacity: 0 },
        { transform: "translate3d(0, 0, 0) scale(1)",
            opacity: 1 }
    ], { duration: MOTION.sheetMs, easing: MOTION.easeOut,
        ...options });
}

/** Sheet/dialog exit: the entrance reversed, a touch faster. */
export function sheetOut(element, options = {}) {
    return runMotion(element, [
        { transform: "translate3d(0, 0, 0) scale(1)",
            opacity: 1 },
        { transform: "translate3d(0, 14px, 0) scale(0.97)",
            opacity: 0 }
    ], { duration: MOTION.sheetOutMs, easing: MOTION.ease,
        ...options });
}

/** Drawer entrance/exit: slide from its edge (side "L"|"R"). */
export function drawerIn(element, side = "L") {
    const x = side === "R" ? "100%" : "-100%";
    return runMotion(element, [
        { transform: `translate3d(${x}, 0, 0)`, opacity: 1 },
        { transform: "translate3d(0, 0, 0)", opacity: 1 }
    ], { duration: MOTION.sheetMs, easing: MOTION.ease });
}

export function drawerOut(element, side = "L") {
    const x = side === "R" ? "100%" : "-100%";
    return runMotion(element, [
        { transform: "translate3d(0, 0, 0)", opacity: 1 },
        { transform: `translate3d(${x}, 0, 0)`, opacity: 1 }
    ], { duration: MOTION.sheetOutMs, easing: MOTION.ease });
}

/** Scrim fade in/out (opacity only). */
export function fadeIn(element, duration = MOTION.sheetMs) {
    return runMotion(element, [{ opacity: 0 }, { opacity: 1 }],
        { duration, easing: MOTION.easeOut });
}

export function fadeOut(element, duration = MOTION.sheetOutMs) {
    return runMotion(element, [{ opacity: 1 }, { opacity: 0 }],
        { duration, easing: MOTION.ease });
}

/**
 * In-place content swap (tab pane, wallet sub-view, chat
 * pane): the new content slides/fades in from the direction
 * of travel. The node itself is untouched - only a WAAPI
 * animation rides on it, cancelled on finish so no inline
 * style ever remains.
 */
export function swapIn(element, direction = "forward") {
    if (!canAnimate(element)) return null;
    const x = direction === "back" ? -36
        : direction === "fade" ? 0 : 36;
    const anim = runMotion(element, [
        { transform: `translate3d(${x}px, 0, 0)`, opacity: 0 },
        { transform: "translate3d(0, 0, 0)", opacity: 1 }
    ], { duration: MOTION.swapMs, easing: MOTION.easeOut });
    if (anim) {
        const done = () => { try { anim.cancel(); } catch {} };
        if (anim.finished && typeof anim.finished.then ===
                "function") {
            anim.finished.then(done, done);
        } else {
            setTimeout(done, MOTION.swapMs + 40);
        }
    }
    return anim;
}

/**
 * Slide an indicator element to a target box inside its
 * track, transform only: the indicator is a 1px-wide (or
 * full-track) element scaled on X, so width never animates
 * (no layout). First placement is instant (no slide from
 * the corner on page entry); later moves slide.
 *
 * @param {HTMLElement} indicator - absolute, left:0, width:100%
 *   of track OR width:1px; transform-origin left.
 * @param {{x:number,width:number}|null} box - target rect
 *   relative to the track, or null to hide.
 * @param {boolean} animate
 */
export function slideIndicator(indicator, box, animate = true) {
    if (!indicator || !indicator.style) return false;
    if (!box || !(box.width > 0)) {
        cancelMotion(indicator);
        indicator.style.opacity = "0";
        return false;
    }
    const trackWidth = indicator.offsetWidth || 0;
    const scale = trackWidth > 0 ? box.width / trackWidth : 1;
    const target =
        `translate3d(${box.x}px, 0, 0) scaleX(${scale})`;
    // Step457C: retarget from the CURRENT visual frame, not
    // the inline target of the slide already in flight
    // (rapid taps teleported the pill to the previous tab).
    // Cancelling first also lets an instant re-glue (rotate
    // mid-slide, watchIndicator) win at once instead of the
    // old animation's fill holding the stale box.
    const visual = currentVisual(indicator);
    const wasRunning = typeof indicator.getAnimations ===
        "function" && indicator.getAnimations().length > 0;
    if (wasRunning) cancelMotion(indicator);
    const from = (wasRunning && visual && visual.transform) ||
        indicator.style.transform || "";
    indicator.style.opacity = "1";
    if (!animate || !from || from === target ||
            !canAnimate(indicator)) {
        indicator.style.transform = target;
        return true;
    }
    indicator.style.transform = target;
    const anim = runMotion(indicator, [
        { transform: from }, { transform: target }
    ], { duration: MOTION.indicatorMs, easing: MOTION.ease });
    if (anim) {
        const done = () => { try { anim.cancel(); } catch {} };
        if (anim.finished && typeof anim.finished.then ===
                "function") {
            anim.finished.then(done, done);
        } else {
            setTimeout(done, MOTION.indicatorMs + 40);
        }
    }
    return true;
}

/**
 * Keep a sliding indicator glued to its tab across layout
 * changes (Step456C). slideIndicator() measures once, at
 * selection time; rotating the phone, the proto font-fit
 * rescaling, or a hidden tab copy becoming the visible one
 * (portrait strip <-> landscape head tabs) then left the
 * pill at the old x/width - or invisible - until the next
 * tap, a visible glitch on exactly the rotate Sir checks.
 * measure() returns the current target box (or null to
 * hide); it is re-read, instant (no slide), whenever the
 * indicator's track resizes or the window does. Transform/
 * opacity only, so the observer cannot loop on its own
 * writes. Returns a stop function; fake DOMs get a no-op.
 */
export function watchIndicator(indicator, measure) {
    if (!indicator || typeof measure !== "function") {
        return () => {};
    }
    let raf = 0;
    const place = () => {
        raf = 0;
        try {
            slideIndicator(indicator, measure(), false);
        } catch { /* decorative; selection state is truth */ }
    };
    const schedule = () => {
        if (raf) return;
        if (typeof requestAnimationFrame === "function") {
            raf = requestAnimationFrame(place);
        } else {
            place();
        }
    };
    let observer = null;
    try {
        const track = indicator.parentElement;
        if (track && typeof ResizeObserver === "function") {
            observer = new ResizeObserver(schedule);
            observer.observe(track);
        }
    } catch { observer = null; }
    const win = typeof window !== "undefined" ? window : null;
    if (win && typeof win.addEventListener === "function") {
        win.addEventListener("resize", schedule);
        win.addEventListener("orientationchange", schedule);
    }
    return () => {
        if (raf && typeof cancelAnimationFrame ===
                "function") {
            cancelAnimationFrame(raf);
        }
        raf = 0;
        if (observer) observer.disconnect();
        if (win && typeof win.removeEventListener ===
                "function") {
            win.removeEventListener("resize", schedule);
            win.removeEventListener(
                "orientationchange", schedule);
        }
    };
}

/**
 * Exit-then-hide helper for sheets/drawers/popups: animate
 * out, then run hide() (display:none / remove). Pointer
 * events die at once so a closing sheet cannot be tapped,
 * and a re-open mid-exit cancels the pending hide via the
 * returned token check the caller owns. Reduced motion /
 * no WAAPI: hide() runs synchronously, exactly as before.
 *
 * @returns {boolean} true if the exit is animating async.
 */
export function exitThen(element, animation, hide) {
    if (!animation) {
        hide();
        return false;
    }
    if (element && element.style) {
        element.style.pointerEvents = "none";
    }
    let done = false;
    const finish = () => {
        if (done) return;
        done = true;
        try { animation.cancel(); } catch {}
        hide();
    };
    if (animation.finished &&
            typeof animation.finished.then === "function") {
        animation.finished.then(finish, finish);
    }
    // Safety: a throttled/background tab must never strand a
    // half-open sheet on screen.
    setTimeout(finish, MOTION.sheetOutMs + 160);
    return true;
}

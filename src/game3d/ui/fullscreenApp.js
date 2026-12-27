// ============================================================
// FULLSCREEN NATIVE-APP FEEL (Sir, 27 Dec 2026)
// ============================================================
//
// On the phone the browser bar/text stayed visible after load,
// so the game never felt like a native app. Browsers will not
// let a page enter fullscreen on load - requestFullscreen()
// needs a user gesture (transient activation). The closest
// honest equivalent, and what this module does:
//
//   1. The FIRST tap anywhere (splash, Play, any button) enters
//      fullscreen seamlessly on browsers that support it
//      (Android Chrome and friends). No extra button, no
//      prompt, the tap still does whatever it was for.
//   2. Installed from the home screen, the manifest asks for
//      display: fullscreen (standalone fallback), so there is
//      no browser chrome at all from the first frame.
//   3. iPhone Safari has NO element fullscreen API. There the
//      honest path is the installed standalone app (apple
//      capable metas + black-translucent status bar, already
//      in index.html); in a Safari tab the minimal UI is what
//      Safari gives. This module simply does nothing there -
//      no nagging hint, the install prompt already exists.
//   4. Desktop is never hijacked: only coarse-pointer / touch
//      devices arm the first-tap request.
//   5. If the player deliberately exits fullscreen, we respect
//      it for the session - except entering a match re-arms
//      one tap, because at the table is where Sir wants the
//      native feel most. Orientation lock to the player's
//      chosen presentation is attempted once fullscreen (the
//      existing presentationOrientation lock needs fullscreen
//      or installed to take on Android).
//
// Form fields are excluded from the arming tap: tapping into
// the login box should raise the keyboard, not resize the
// world under it. The next non-field tap arms instead.

export function isStandaloneApp(win, nav) {
    try {
        if (nav && nav.standalone === true) { return true; }
        if (win && typeof win.matchMedia === "function") {
            // Step442E: minimal-ui / window-controls-overlay
            // installs are installed apps too (InstallPrompt
            // already counts them) - first tap must not
            // fullscreen inside the installed app.
            return ["fullscreen", "standalone", "minimal-ui",
                "window-controls-overlay"].some((mode) =>
                win.matchMedia(
                    `(display-mode: ${mode})`).matches);
        }
    } catch { /* fall through */ }
    return false;
}

export function fullscreenElement(doc) {
    if (!doc) { return null; }
    return doc.fullscreenElement || doc.webkitFullscreenElement || null;
}

export function canRequestFullscreen(doc) {
    // Step441E: fullscreenEnabled false (iframe without
    // allowfullscreen, permissions policy) - the request can
    // never succeed, so do not arm and retry on every tap.
    if (doc && (doc.fullscreenEnabled === false ||
            doc.webkitFullscreenEnabled === false)) {
        return false;
    }
    const el = doc && doc.documentElement;
    return Boolean(el &&
        (typeof el.requestFullscreen === "function" ||
         typeof el.webkitRequestFullscreen === "function"));
}

export function isTouchDevice(win, nav) {
    // Step443E: a touch-screen laptop reports a fine
    // primary pointer AND maxTouchPoints > 0 - the
    // fallback armed first-click fullscreen on desktop,
    // which this module promises never to hijack. When
    // matchMedia can answer, it decides; the touch-points
    // fallback is only for engines without it.
    try {
        if (win && typeof win.matchMedia === "function") {
            return Boolean(
                win.matchMedia("(pointer: coarse)").matches);
        }
    } catch { /* fall through */ }
    return Boolean(nav && nav.maxTouchPoints > 0);
}

function isFormField(target) {
    if (!target) { return false; }
    const tag = target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
        return true;
    }
    if (target.isContentEditable === true) { return true; }
    // Step440E: tapping a <label> focuses its field and raises
    // the keyboard exactly like tapping the field itself, so it
    // must not arm fullscreen either (label text / wrapper).
    try {
        const label = tag === "LABEL" ? target
            : (typeof target.closest === "function"
                ? target.closest("label") : null);
        if (label && (label.htmlFor ||
                (typeof label.querySelector === "function" &&
                 label.querySelector("input, textarea, select")))) {
            return true;
        }
    } catch { /* fall through */ }
    return false;
}

/**
 * Ask for fullscreen now. Call only from a user gesture.
 * Resolves true when the request was accepted (or already
 * fullscreen/standalone); never throws.
 */
export async function requestAppFullscreen(win, doc, nav) {
    if (isStandaloneApp(win, nav) || fullscreenElement(doc)) {
        return true;
    }
    if (!canRequestFullscreen(doc)) { return false; }
    const el = doc.documentElement;
    try {
        const req = el.requestFullscreen || el.webkitRequestFullscreen;
        // navigationUI hide removes even the back/forward strip
        // where supported; older engines ignore the options bag
        // or throw on it, so retry bare on failure.
        try {
            await req.call(el, { navigationUI: "hide" });
        } catch {
            await req.call(el);
        }
        return true;
    } catch {
        return false;
    }
}

/**
 * Arm the first-tap fullscreen. Returns a handle:
 *   handle.rearm()       - allow one more arming tap (match entry)
 *   handle.isArmed()     - waiting for a tap
 *   handle.dispose()     - remove listeners
 * Options: win/doc/nav injectable for tests; onEnter/onExit
 * callbacks; lockOrientation: () => orientation string|null,
 * attempted after entering fullscreen.
 */
export function armFirstTapFullscreen(options = {}) {
    const win = options.win ||
        (typeof window !== "undefined" ? window : null);
    const doc = options.doc ||
        (typeof document !== "undefined" ? document : null);
    const nav = options.nav ||
        (typeof navigator !== "undefined" ? navigator : null);

    const handle = {
        rearm() { armed = true; },
        isArmed() { return armed; },
        dispose() {
            if (win && typeof win.removeEventListener === "function") {
                win.removeEventListener("click", onTap, true);
                win.removeEventListener("touchend", onTap, true);
                win.removeEventListener("touchstart", onTap, true);
                win.removeEventListener("touchcancel", onTap, true);
            }
            if (doc && typeof doc.removeEventListener === "function") {
                doc.removeEventListener("fullscreenchange", onChange);
                doc.removeEventListener("webkitfullscreenchange", onChange);
            }
        }
    };

    // Nothing to do: installed app (already chromeless),
    // desktop (never hijack), or no API (iPhone Safari tab -
    // standalone install is the honest path there).
    if (!win || !doc || isStandaloneApp(win, nav) ||
        !isTouchDevice(win, nav) || !canRequestFullscreen(doc)) {
        let armed = false;
        handle.rearm = () => {};
        handle.isArmed = () => false;
        return handle;
    }

    let armed = true;
    let wasFullscreen = Boolean(fullscreenElement(doc));
    let lastTouchAttemptAt = 0;
    let touchStart = null;

    async function onTap(event) {
        // Step442E: record where the touch began so a
        // scroll / pinch ending is not mistaken for the
        // arming tap (touchend fires for those too).
        if (event && event.type === "touchstart") {
            const t = event.touches && event.touches[0];
            touchStart = t ? { x: t.clientX, y: t.clientY,
                at: Date.now(),
                multi: event.touches.length > 1 } : null;
            return;
        }
        if (event && event.type === "touchcancel") {
            // Step443E: a cancelled touch (system gesture,
            // notification shade) left its start recorded;
            // a stray touchend near it then armed.
            touchStart = null;
            return;
        }
        if (!armed || fullscreenElement(doc)) { return; }
        if (event && event.type === "touchend") {
            if (!touchStart) return; // no tracked tap start
            if (event.touches && event.touches.length > 0) {
                return; // pinch: fingers still down
            }
            const end = event.changedTouches &&
                event.changedTouches[0];
            if (touchStart && end) {
                const moved = Math.hypot(
                    end.clientX - touchStart.x,
                    end.clientY - touchStart.y);
                if (touchStart.multi || moved > 24 ||
                        Date.now() - touchStart.at > 800) {
                    touchStart = null;
                    return; // scroll / long-press, not a tap
                }
            }
            touchStart = null;
        }
        // Step441E: right/middle click is not the arming tap,
        // and a real link tap is leaving (legal/external/new
        // tab) - fullscreening the page being left is wrong;
        // the next in-app tap arms instead. Hash links stay.
        if (event && typeof event.button === "number" &&
                event.button > 0) { return; }
        if (event && event.target &&
                typeof event.target.closest === "function") {
            try {
                const link = event.target.closest("a[href]");
                const href = link && (link.getAttribute
                    ? link.getAttribute("href") : link.href);
                if (href && !String(href).startsWith("#")) {
                    return;
                }
            } catch { /* fall through */ }
        }
        if (event && isFormField(event.target)) { return; }
        // Step440E: one physical tap fires touchend AND click.
        // If the touchend request was refused we re-arm, and the
        // trailing click of the SAME tap then requested again
        // (4 attempts per tap with the options retry). Swallow a
        // click that lands right after a touch attempt; a real
        // next tap is later than this window.
        const now = Date.now();
        if (event && event.type === "click" &&
                now - lastTouchAttemptAt < 700) { return; }
        if (event && event.type === "touchend") {
            lastTouchAttemptAt = now;
        }
        armed = false;
        const ok = await requestAppFullscreen(win, doc, nav);
        if (!ok) {
            // Refused (e.g. gesture did not qualify): stay armed
            // for the next tap rather than giving up for good.
            armed = true;
        }
    }

    function onChange() {
        const now = Boolean(fullscreenElement(doc));
        if (now && !wasFullscreen) {
            // Step440E: a throwing onEnter / lockOrientation /
            // sync-throwing orientation.lock must not escape
            // onChange - it left wasFullscreen stale, so a later
            // deliberate exit never fired onExit and the next tap
            // re-entered against the player's choice.
            try {
                if (typeof options.onEnter === "function") {
                    options.onEnter();
                }
                const orientation =
                    typeof options.lockOrientation === "function"
                        ? options.lockOrientation() : null;
                if (orientation && nav && nav.screen &&
                    nav.screen.orientation &&
                    typeof nav.screen.orientation.lock === "function") {
                    // Android takes the lock in fullscreen; refusal
                    // (iOS, policy) is swallowed - forced render
                    // presentation already carries the choice.
                    Promise.resolve(
                        nav.screen.orientation.lock(orientation))
                        .catch(() => {});
                }
            } catch { /* fullscreen state still tracked below */ }
        }
        if (!now && wasFullscreen) {
            // Deliberate exit: respect it. Only rearm() (match
            // entry) asks again, on the player's next tap.
            armed = false;
            try {
                if (typeof options.onExit === "function") {
                    options.onExit();
                }
            } catch { /* state still tracked below */ }
        }
        wasFullscreen = now;
    }

    // Capture phase so the request rides the very first tap
    // even when a view stops propagation; we never preventDefault,
    // the tap still does its own job.
    win.addEventListener("click", onTap, true);
    win.addEventListener("touchend", onTap, true);
    win.addEventListener("touchstart", onTap, true);
    win.addEventListener("touchcancel", onTap, true);
    doc.addEventListener("fullscreenchange", onChange);
    doc.addEventListener("webkitfullscreenchange", onChange);

    return handle;
}

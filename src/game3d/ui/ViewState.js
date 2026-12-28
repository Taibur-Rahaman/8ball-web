// ============================================================
// VIEW STATE
// ============================================================
//
// Which DOM overlay is visible. That is the whole job.
//
// ---- what this deliberately does NOT do ----
// It does not touch the WebGL canvas, dispose Pool3D, create or
// tear down a NetworkManager, open or close a socket, log anyone
// in, or start a match. The 3D scene stays mounted and rendering
// underneath every view, which is the entire reason this exists
// rather than separate HTML pages: navigating between lobby and
// table must not destroy the authenticated socket or re-initialise
// Rapier's WASM.
//
// It also holds no application logic. "Show the lobby" is a view
// change; "fetch the balance" is not, and belongs to whatever owns
// the lobby element. If a login form or a matchmaking call ever
// appears in this file, the separation has been lost.
//
// Views are registered, never created here - the caller owns its
// own DOM. Hiding is `display: none` and nothing more: elements are
// never removed, so listeners, form contents and scroll position
// all survive a round trip.
//
// ---- native transitions (Step455F, Sir) ----
// show() no longer swaps instantly: the incoming page pushes /
// pops / tab-slides / fades over the outgoing page, which stays
// mounted underneath until the move lands - no refresh, no
// glitch, no blank flash. Transform/opacity only (motion.js),
// direction inferred from depth + history so Back always
// reverses, prefers-reduced-motion (or no WAAPI, e.g. node
// test fakes) keeps the instant swap exactly as before. The
// outgoing page is a non-interactive ghost for ~320ms;
// isVisible() still answers for the CURRENT view only, and
// every inline style the transition touches is restored.
import { MOTION, canAnimate, currentVisual, pageKeyframes,
    runMotion }
    from "./motion.js";

export const VIEW = Object.freeze({
    LOGIN: "LOGIN",
    LOBBY: "LOBBY",

    // Queued for a paid match: the stake is LOCKED and no
    // opponent has arrived yet. It is a view of its own rather
    // than a flag on the lobby because it is the one state where
    // the player has money at risk and no game to look at - the
    // lobby must not sit there looking idle while 2 USDT is held.
    SEARCHING: "SEARCHING",

    MATCH: "MATCH",
    RESULT: "RESULT",

    // Progression screens. Reachable only from the lobby and
    // only when no match is running - they are overlays on the
    // same running scene, like every other view here, and
    // returning from either goes back to LOBBY.
    PROFILE: "PROFILE",
    LEADERBOARD: "LEADERBOARD",

    // CP215. The player's own wallet, read-only: available,
    // locked, total and recent activity, all server-authoritative.
    // An overlay on the same running scene like the two above, and
    // reachable only from the lobby for the same reason - a
    // balance read mid-shot would be a network call during play.
    WALLET: "WALLET",

    // Tournaments. Two screens rather than one because the list
    // and a single bracket have nothing in common to share, and
    // because backing out of a bracket must return to the list
    // rather than all the way to the lobby.
    TOURNAMENT: "TOURNAMENT",
    TOURNAMENT_DETAIL: "TOURNAMENT_DETAIL",

    // 2026-12-07. Friends: requests, the list, who is online.
    // Reachable only from the lobby, like PROFILE and LEADERBOARD.
    FRIENDS: "FRIENDS",

    // 2026-12-12. Global Chat: one room, every player.
    // Reachable only from the lobby, like FRIENDS.
    // CHAT removed Step422: chat is ChatDrawer, no view.

    // 2026-12-12. Challenges: the CoC-style challenge board
    // (ChallengeService + ChallengesBoard). Reachable only from
    // the lobby, like TOURNAMENT.
    CHALLENGES: "CHALLENGES",

    // 2026-12-13. WS5 views: Seasons (SeasonService), Clubs
    // (ClubService) and Replays (ReplayService + ShotCoach).
    // Reachable only from the lobby, like CHALLENGES.
    SEASONS: "SEASONS",
    CLUBS: "CLUBS",
    REPLAYS: "REPLAYS",

    // 2026-12-15. Coach / drills (DrillService +
    // ShotCoachService): the backend had no UI entry.
    // Reachable only from the lobby, like REPLAYS.
    COACH: "COACH",

    // 2026-12-13. Notifications (plan P5): the in-app list
    // (NotificationService + NotificationsView). Reachable only
    // from the lobby, like CHALLENGES.
    NOTIFICATIONS: "NOTIFICATIONS",

    // 2026-12-15. Affiliate / invite (client changes §7):
    // own code, link and invited-friends activity, tracking
    // only. Reachable only from the lobby, like the others.
    AFFILIATE: "AFFILIATE",

    // 2026-12-15. Settings (client changes §2 + §9):
    // orientation, sound, vibration, allow-friends-to-watch.
    // Reachable only from the lobby, like the others; the
    // orientation it sets applies in the lobby and the match.
    SETTINGS: "SETTINGS",

    // Wave 24-B: the shop (deposit-soon honest while the
    // rail is OFF; cues/rewards/wallet gathered in one place).
    SHOP: "SHOP",

    // Wave 26: the prototype Venues page (all 16 tiers),
    // reached from home's All-16 entry. Play goes through
    // the lobby's guarded room path, like every venue tap.
    VENUES: "VENUES",

    // Step 203: admin reported-messages review
    // (AdminReportsView over GET /api/chat/admin/reports).
    // Reachable only via the drawer entry main3d reveals
    // after the server confirms the platform-admin role;
    // the server remains the authority either way.
    ADMIN_REPORTS: "ADMIN_REPORTS",

    // Step 213 (design artboards 90-103, "Trust and coming
    // back"): dedicated pages behind Profile (Your game,
    // All matches) and Settings (Help, Add to Home Screen),
    // plus Report a problem from Help. Reachable only from
    // those pages, like PROFILE; backing out returns to the
    // page that opened them. The reconnect overlay is NOT a
    // view - it layers over VIEW.MATCH like the in-match
    // bracket, so it is never registered here.
    YOUR_GAME: "YOUR_GAME",
    MATCH_HISTORY: "MATCH_HISTORY",
    REPORT_PROBLEM: "REPORT_PROBLEM",
    HELP: "HELP",
    ADD_TO_HOME: "ADD_TO_HOME",

    // Step 214 missing boards: loss care (25/26) replaces the
    // result card on a real third loss in a row; streak/goals
    // (29/30) behind Settings; private lounge (36/37) is the
    // challenge-waiting screen; buy-avatar (86/87) is the
    // honest SOON page behind a locked shop avatar. The
    // ball-in-hand overlay (21/22) layers over MATCH and is
    // never registered, like the reconnect overlay.
    LOSS_CARE: "LOSS_CARE",
    STREAK_GOALS: "STREAK_GOALS",
    PRIVATE_LOUNGE: "PRIVATE_LOUNGE",
    BUY_AVATAR: "BUY_AVATAR",

    // Step 223D missing pages: daily spin (5/6, was a Home
    // popup), first-game guide (13/14, had no screen) and
    // incoming challenge (66/67, was a board card state).
    // Splash (34/35) layers over boot, never registered.
    DAILY_SPIN: "DAILY_SPIN",
    FIRST_GAME: "FIRST_GAME",
    INCOMING_CHALLENGE: "INCOMING_CHALLENGE",
    // Step353 batch3: dedicated Challenge-sent page
    // (FinalWaitingP/L; was a board card only).
    CHALLENGE_SENT: "CHALLENGE_SENT",

    // Step 247 (backlog A7): practice level picker. Was
    // only a ProtoPopups sheet over Home (223a #3; Daily
    // Spin already became a full page in 223D, so practice
    // was the remaining popup). Full page now, same
    // pattern as DAILY_SPIN: own Back head, tab bar
    // mapped "none", CurrencyHud excluded. The popup
    // remains only as the unwired fallback in LobbyView.
    PRACTICE: "PRACTICE",

    // Step 345 remaining screens (FinalAccount / FinalSupport
    // / FinalBlocked / FinalTerms): dedicated task pages
    // behind Settings/Help/Login, no tab bar (chrome.json).
    ACCOUNT: "ACCOUNT",
    SUPPORT: "SUPPORT",
    BLOCKED: "BLOCKED",
    TERMS_PRIVACY: "TERMS_PRIVACY",

    // Step454G batch G marketing (money OFF): founding-table
    // interest (100 planned per country, no payment, no
    // income/ownership claim) and the Player Passport
    // (stamps from the real profile record only). Reachable
    // from the drawer, Profile tiles and each other.
    FOUNDING_TABLE: "FOUNDING_TABLE",
    PLAYER_PASSPORT: "PLAYER_PASSPORT"
});

/** True for a name that is one of the known views. */
export function isView(name) {
    return Object.prototype.hasOwnProperty.call(VIEW, name);
}

/**
 * Navigation depth per view: 0 roots (login/home), 1 dock-tab
 * and first-level pages, 2 pages behind those, 3 deepest.
 * Only relative order matters - it decides push vs pop when
 * history cannot. SEARCHING/MATCH/RESULT are fade-only
 * (the board must never slide), handled in
 * transitionDirection before depth is read.
 */
export const VIEW_DEPTH = Object.freeze({
    LOGIN: 0, LOBBY: 0,
    LEADERBOARD: 1, SHOP: 1, CLUBS: 1, PROFILE: 1,
    FRIENDS: 1, CHALLENGES: 1, SEASONS: 1, COACH: 1,
    TOURNAMENT: 1, VENUES: 1, PRACTICE: 1, DAILY_SPIN: 1,
    WALLET: 2, SETTINGS: 2, NOTIFICATIONS: 2, AFFILIATE: 2,
    REPLAYS: 2, ADMIN_REPORTS: 2, FOUNDING_TABLE: 2,
    PLAYER_PASSPORT: 2, YOUR_GAME: 2, MATCH_HISTORY: 2,
    HELP: 2, ADD_TO_HOME: 2, STREAK_GOALS: 2, ACCOUNT: 2,
    SUPPORT: 2, BLOCKED: 2, TERMS_PRIVACY: 2,
    FIRST_GAME: 2, INCOMING_CHALLENGE: 2, CHALLENGE_SENT: 2,
    PRIVATE_LOUNGE: 2, BUY_AVATAR: 2, LOSS_CARE: 2,
    TOURNAMENT_DETAIL: 2, REPORT_PROBLEM: 3,
    SEARCHING: 1, MATCH: 1, RESULT: 1
});

/** Dock order (PageNav): ranks, shop, PLAY/home, clubs, profile. */
export const VIEW_TAB_ORDER = Object.freeze({
    LEADERBOARD: 0, SHOP: 1, LOBBY: 2, CLUBS: 3, PROFILE: 4
});

const FADE_VIEWS = new Set(["LOGIN", "SEARCHING", "MATCH", "RESULT"]);

/**
 * Which way a move travels: "forward" push, "back" pop
 * (exact reverse), "tab-left"/"tab-right" lateral by dock
 * order, or "fade" for login/table/result. Dock tab to
 * dock tab is ALWAYS lateral (Step459C: history used to
 * win, so Profile -> Ranks -> Profile and Profile ->
 * PLAY/home popped like a Back instead of sliding by
 * dock order - the pill slid one way, the page another).
 * Otherwise history wins: returning to an ancestor is
 * always Back, even between equal-depth pages
 * (Settings -> Help -> Back). Pure, so the direction
 * table is unit-testable without a DOM.
 */
export function transitionDirection(from, to, history = []) {
    if (!from || from === to) return "fade";
    if (FADE_VIEWS.has(from) || FADE_VIEWS.has(to)) {
        // Leaving the table/result for home is still a fade:
        // the board cross-fades out, it never slides away.
        return "fade";
    }
    const fromTab = VIEW_TAB_ORDER[from];
    const toTab = VIEW_TAB_ORDER[to];
    if (fromTab !== undefined && toTab !== undefined) {
        return toTab > fromTab ? "tab-right" : "tab-left";
    }
    if (Array.isArray(history) && history.includes(to)) {
        return "back";
    }
    // Step460C: the dock also rides on non-tab pages
    // (Friends/Challenges/Seasons/Coach/Settings/... map
    // to "none" in main3d PAGE_OF_VIEW). A dock tap from
    // there pushed like a forward page (Friends->Profile)
    // or popped like Back (Settings->Ranks) while the
    // pill slid lateral, and stacked the non-tab page as
    // an ancestor. Landing on a tab root that is not an
    // ancestor is a tab switch: slide lateral by the
    // target's side of PLAY/home, history resets to the
    // tab root in _trackHistory. Returning to an ancestor
    // tab (YourGame->Profile) still pops above; home
    // (LOBBY) keeps its Back/pop reading below.
    if (toTab !== undefined && to !== "LOBBY") {
        return toTab > VIEW_TAB_ORDER.LOBBY
            ? "tab-right" : "tab-left";
    }
    const fromDepth = VIEW_DEPTH[from] ?? 1;
    const toDepth = VIEW_DEPTH[to] ?? 1;
    if (toDepth > fromDepth) return "forward";
    if (toDepth < fromDepth) return "back";
    return "forward";
}

export default class ViewState {

    /**
     * @param {object} [options]
     * @param {string} [options.hiddenDisplay] - the display value
     *   used to hide. Overridable because a future view may need
     *   `visibility` semantics instead.
     */
    constructor(options = {}) {

        this.views = new Map();

        // Deterministic starting point: nothing is shown until
        // show() is called. A default of LOGIN would be an
        // application decision, and this class does not make
        // those.
        this.current = null;

        this.hiddenDisplay = options.hiddenDisplay || "none";
        this.visibleDisplay = options.visibleDisplay || "";

        // Step455F: navigation history (ancestors only) so
        // Back reverses, plus the in-flight transition so a
        // rapid second tap finalizes the first move instead
        // of stacking ghosts. transitionMs is overridable
        // for tests; 0 forces the instant swap.
        this.history = [];
        this.transitionMs = Number.isFinite(options.transitionMs)
            ? options.transitionMs : MOTION.pageMs;
        this._transition = null;
        this._scrollMemory = new Map();

    }

    /**
     * Registers an element for a view.
     *
     * Registering does NOT show it - a newly registered view is
     * hidden unless it happens to be the current one, so
     * registration order cannot change what the player sees.
     *
     * @param {string} name - a VIEW value.
     * @param {HTMLElement} element
     * @returns {boolean} false if refused.
     */
    register(name, element) {

        if (!isView(name)) {

            console.warn(
                `[view] refusing to register unknown view "${name}"`
            );

            return false;

        }

        if (!element || !element.style) {

            console.warn(
                `[view] refusing to register "${name}" without ` +
                "an element"
            );

            return false;

        }

        this.views.set(name, element);

        this._apply(name, name === this.current);

        return true;

    }

    /**
     * Shows exactly one view and hides every other registered
     * one - animated native-style (Step455F) unless reduced
     * motion / no WAAPI / first show / same view, which keep
     * the instant swap. The outgoing view stays mounted as a
     * non-interactive ghost under (push/tab/fade) or over
     * (pop) the incoming one until the move lands, then is
     * display:none with every inline style restored.
     *
     * @param {string} name
     * @param {object} [options]
     * @param {string} [options.direction] - force
     *   forward|back|tab-left|tab-right|fade.
     * @param {boolean} [options.instant] - skip the move.
     * @returns {boolean} false if the view is unknown or was
     *   never registered - the current view is then left alone
     *   rather than leaving the screen blank.
     */
    show(name, options = {}) {

        if (!isView(name)) {

            console.warn(`[view] unknown view "${name}" ignored`);

            return false;

        }

        if (!this.views.has(name)) {

            console.warn(
                `[view] "${name}" has not been registered - ` +
                "staying on " + (this.current || "nothing")
            );

            return false;

        }

        const from = this.current;
        const incoming = this.views.get(name);
        const outgoing = from && from !== name
            ? this.views.get(from) : null;

        // Step457C: capture the in-flight visual frames BEFORE
        // finalizing, so reversing mid-push (Back at 90ms)
        // continues from where the pages actually are instead
        // of teleporting both to the pop keyframe endpoints.
        const carry = new Map();
        if (this._transition) {
            for (const el of [this._transition.incoming,
                    this._transition.outgoing]) {
                if (el === incoming || el === outgoing) {
                    const visual = currentVisual(el);
                    if (visual) carry.set(el, visual);
                }
            }
        }
        // A rapid second navigation finalizes the move in
        // flight first: no stacked ghosts, no stuck styles.
        this._finishTransition();

        // Step460C: only the five known directions may be
        // forced - anything else (typo, non-string) falls
        // back to the inferred move instead of crashing
        // on direction.startsWith or sliding as a fade
        // with push history.
        const direction = ["forward", "back", "tab-left",
            "tab-right", "fade"].includes(options.direction)
            ? options.direction
            : transitionDirection(from, name, this.history);
        this._trackHistory(from, name, direction);
        this.lastDirection = direction;

        const animate = Boolean(outgoing) &&
            options.instant !== true &&
            this.transitionMs > 0 &&
            canAnimate(incoming) && canAnimate(outgoing);

        if (!animate) {
            for (const registered of this.views.keys()) {
                this._apply(registered, registered === name);
            }
            this.current = name;
            this._restoreScroll(name);
            this._rescueFocus(name);
            this._notify(name);
            return true;
        }

        // Remember where the outgoing page was scrolled to;
        // display:none must not reset its place (native pages
        // keep theirs). Restored before it next slides in.
        this._captureScroll(from);

        for (const registered of this.views.keys()) {
            if (registered !== name && registered !== from) {
                this._apply(registered, false);
            }
        }
        this._apply(name, true);
        this._apply(from, true);
        this._restoreScroll(name);
        this.current = name;

        const frames = pageKeyframes(direction);
        const saved = {
            incomingZ: incoming.style.zIndex || "",
            outgoingZ: outgoing.style.zIndex || "",
            outgoingPE: outgoing.style.pointerEvents || "",
            incomingWC: incoming.style.willChange || "",
            outgoingWC: outgoing.style.willChange || "",
            outgoingInert: outgoing.inert === true,
            outgoingAria: typeof outgoing.getAttribute ===
                    "function"
                ? outgoing.getAttribute("aria-hidden")
                : null
        };
        // Stacking: push/tab/fade incoming rides over the
        // outgoing page; pop outgoing slides away over the
        // incoming page it reveals. Relative z only - the
        // dock/HUD (body-level, z 40+) stay above both.
        incoming.style.zIndex = frames.incomingOnTop ? "2" : "1";
        outgoing.style.zIndex = frames.incomingOnTop ? "1" : "2";
        outgoing.style.pointerEvents = "none";
        incoming.style.willChange = "transform, opacity";
        outgoing.style.willChange = "transform, opacity";
        if (typeof outgoing.setAttribute === "function") {
            outgoing.setAttribute("aria-hidden", "true");
        }
        // Step459C: aria-hidden alone left the ghost's
        // buttons in the tab order for the whole slide.
        // inert takes it out of focus/AT until it lands.
        if ("inert" in outgoing) {
            outgoing.inert = true;
        }

        const duration = direction.startsWith("tab")
            ? Math.min(this.transitionMs, MOTION.tabMs)
            : this.transitionMs;
        const animIn = runMotion(incoming, frames.incoming,
            { duration, fromVisual: carry.get(incoming) });
        const animOut = runMotion(outgoing, frames.outgoing,
            { duration, fromVisual: carry.get(outgoing) });

        const transition = {
            from, to: name, direction, incoming, outgoing,
            saved, anims: [animIn, animOut].filter(Boolean),
            timer: null
        };
        this._transition = transition;
        const finish = () => {
            if (this._transition === transition) {
                this._finishTransition();
            }
        };
        if (animIn && animIn.finished &&
                typeof animIn.finished.then === "function") {
            animIn.finished.then(finish, finish);
        }
        // Safety: background-tab throttling must never strand
        // the ghost page over the real one.
        transition.timer = setTimeout(finish, duration + 180);
        if (transition.timer &&
                typeof transition.timer.unref === "function") {
            transition.timer.unref();
        }

        this._rescueFocus(name);
        this._notify(name);
        return true;

    }

    _notify(name) {
        // Told after the change, for things that follow the screen
        // (keeping the phone awake in a match). A listener that
        // throws must not stop the screen changing.
        if (typeof this.onChange === "function") {
            try {
                this.onChange(name);
            } catch (error) {
                console.error("[view] onChange failed:", error && error.message);
            }
        }
    }

    /** Ancestor stack: push on forward, pop to target on
     *  back. A dock tab is a root (Step459C): tab hops do
     *  not stack ancestors, so Back from a tab's sub-page
     *  returns to that tab, then home - never through
     *  every tab visited before it. */
    _trackHistory(from, to, direction) {
        if (!from || from === to) return;
        if (direction === "tab-left" ||
                direction === "tab-right") {
            this.history = to === "LOBBY" ? [] : ["LOBBY"];
            return;
        }
        if (direction === "back") {
            const at = this.history.lastIndexOf(to);
            this.history = at >= 0
                ? this.history.slice(0, at) : [];
            return;
        }
        if (to === "LOBBY" || to === "LOGIN") {
            this.history = [];
            return;
        }
        if (this.history[this.history.length - 1] !== from) {
            this.history.push(from);
        }
        // Bound the stack; ancestors beyond this are roots
        // the depth table already handles.
        if (this.history.length > 12) {
            this.history = this.history.slice(-12);
        }
    }

    /**
     * Land the in-flight move NOW: cancel animations (no
     * lingering transform re-parenting fixed children),
     * hide the ghost, restore every inline style touched.
     */
    _finishTransition() {
        const t = this._transition;
        if (!t) return false;
        this._transition = null;
        if (t.timer) clearTimeout(t.timer);
        for (const anim of t.anims) {
            try { anim.cancel(); } catch { /* already done */ }
        }
        t.incoming.style.zIndex = t.saved.incomingZ;
        t.incoming.style.willChange = t.saved.incomingWC;
        t.outgoing.style.zIndex = t.saved.outgoingZ;
        t.outgoing.style.willChange = t.saved.outgoingWC;
        t.outgoing.style.pointerEvents = t.saved.outgoingPE;
        // Step460C: restore the ghost's prior aria-hidden
        // exactly (a page that carried one before the
        // slide keeps it; the common case removes ours).
        if (t.saved.outgoingAria === null ||
                t.saved.outgoingAria === undefined) {
            if (typeof t.outgoing.removeAttribute ===
                    "function") {
                t.outgoing.removeAttribute("aria-hidden");
            }
        } else if (typeof t.outgoing.setAttribute ===
                "function") {
            t.outgoing.setAttribute("aria-hidden",
                t.saved.outgoingAria);
        }
        if ("inert" in t.outgoing) {
            t.outgoing.inert = t.saved.outgoingInert;
        }
        // The ghost hides only if it is still not current
        // (rapid nav may have brought it back).
        if (this.current !== t.from) {
            this._apply(t.from, false);
        }
        return true;
    }

    /** True while a page move is in flight (QA/diagnostics). */
    get transitioning() {
        return this._transition !== null;
    }

    _captureScroll(name) {
        const element = this.views.get(name);
        if (!element || typeof element.querySelectorAll !==
                "function") {
            return;
        }
        try {
            const saved = [];
            const nodes = [element,
                ...element.querySelectorAll("*")];
            nodes.forEach((node, index) => {
                if (node && (node.scrollTop > 0 ||
                        node.scrollLeft > 0)) {
                    saved.push({ index,
                        top: node.scrollTop,
                        left: node.scrollLeft });
                }
            });
            if (saved.length) {
                this._scrollMemory.set(name, saved);
            } else {
                this._scrollMemory.delete(name);
            }
        } catch { /* scroll memory is a courtesy */ }
    }

    _restoreScroll(name) {
        const saved = this._scrollMemory.get(name);
        const element = this.views.get(name);
        if (!saved || !element ||
                typeof element.querySelectorAll !==
                    "function") {
            return;
        }
        try {
            const nodes = [element,
                ...element.querySelectorAll("*")];
            for (const entry of saved) {
                const node = nodes[entry.index];
                if (node) {
                    if (node.scrollTop !== entry.top) {
                        node.scrollTop = entry.top;
                    }
                    if (node.scrollLeft !== entry.left) {
                        node.scrollLeft = entry.left;
                    }
                }
            }
        } catch { /* as above */ }
    }

    getCurrentView() {
        return this.current;
    }

    isVisible(name) {

        const element = this.views.get(name);

        if (!element) {
            return false;
        }

        // Step455F: during a move the outgoing ghost is
        // still display-visible, but it is not the current
        // screen - logic asking "is X on screen" must hear
        // about the destination, never the ghost.
        return name === this.current &&
            element.style.display !== this.hiddenDisplay;

    }

    /** Hides every view without selecting a new one. */
    hideAll() {

        this._finishTransition();
        this.history = [];
        for (const registered of this.views.keys()) {
            this._apply(registered, false);
        }

        this.current = null;

    }

    /**
     * Focus rescue (Step 223E). Hiding the view that holds
     * keyboard focus drops focus to <body>, so a keyboard
     * player's next Tab restarts from the top of the page
     * after every navigation. When (and only when) the
     * focused element just became hidden, move focus to the
     * newly shown view itself - never steal focus from an
     * element that is still visible, and never on a
     * programmatic show while focus is elsewhere.
     */
    _rescueFocus(name) {
        try {
            const doc = typeof document !== "undefined"
                ? document : null;
            const active = doc && doc.activeElement;
            const shown = this.views.get(name);
            if (!active || !shown || active === doc.body ||
                    typeof shown.contains !== "function" ||
                    shown.contains(active)) {
                return;
            }
            let stranded = false;
            for (const [registered, element] of this.views) {
                if (registered !== name && element &&
                        typeof element.contains === "function" &&
                        element.contains(active)) {
                    stranded = true;
                    break;
                }
            }
            if (!stranded || typeof shown.focus !== "function") {
                return;
            }
            if (typeof shown.setAttribute === "function" &&
                    typeof shown.getAttribute === "function" &&
                    !shown.getAttribute("tabindex")) {
                shown.setAttribute("tabindex", "-1");
            }
            shown.focus({ preventScroll: true });
        } catch {
            // Focus is a courtesy; navigation already happened.
        }
    }

    _apply(name, visible) {

        const element = this.views.get(name);

        if (!element) {
            return;
        }

        // Visibility only. The element is never detached, so
        // nothing attached to it is lost on a view change.
        element.style.display = visible
            ? this.visibleDisplay
            : this.hiddenDisplay;

    }

}

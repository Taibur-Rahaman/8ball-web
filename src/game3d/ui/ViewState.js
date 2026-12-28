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
     * Shows exactly one view and hides every other registered one.
     *
     * @param {string} name
     * @returns {boolean} false if the view is unknown or was
     *   never registered - the current view is then left alone
     *   rather than leaving the screen blank.
     */
    show(name) {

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

        for (const registered of this.views.keys()) {
            this._apply(registered, registered === name);
        }

        this.current = name;
        this._rescueFocus(name);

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

        return true;

    }

    getCurrentView() {
        return this.current;
    }

    isVisible(name) {

        const element = this.views.get(name);

        if (!element) {
            return false;
        }

        return element.style.display !== this.hiddenDisplay;

    }

    /** Hides every view without selecting a new one. */
    hideAll() {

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

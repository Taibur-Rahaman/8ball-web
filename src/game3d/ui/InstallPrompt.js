import { withBase } from "../../basePath.js";
// ============================================================
// PLAY IT AS AN APP (2026-12-07)
// ============================================================
//
// A slim card at the top of the lobby that offers to install 8BALL
// ARENA on the home screen. What it offers depends on the device:
//
//   Android, desktop  Chrome and Edge announce that the site can be
//                     installed (beforeinstallprompt). The card holds
//                     that announcement and INSTALL plays it: the
//                     browser's own install sheet, nothing of ours.
//   iPhone, iPad      Safari never announces it and cannot be asked
//                     to; Add to Home Screen is in its Share menu. The
//                     card says so, and HOW opens the three steps.
//   already an app    nothing. Nor anywhere else nothing is possible.
//
// "Not now" hides it for INSTALL_SNOOZE_DAYS on this device; once
// installed it never shows again. All of that is a note in this
// browser's storage and nothing more: the card sends nothing
// anywhere, and the game plays the same in the browser as installed.

export const INSTALL_SNOOZE_DAYS = 14;

/* Step328 BatchE: screen-scoped card sizing (the base
   .p3d-install rules live in the shared arena theme):
   capped width, rounded green, lime INSTALL.
   Step460J (Sir, phone): the card is self-contained now.
   On the proto home it sits in .px-banner (absolute,
   left:50%, translateX(-50%), no width), so the slot is
   shrink-to-fit with only the right half of the screen
   as available width: on a phone the slot collapsed to
   the row's min-content (254px at 390/360/320 wide),
   the words squeezed to one word per line and the card
   grew 203px tall over the hero, icon lost in the
   middle. The phone rules below give the card a real
   viewport width, which sizes the slot with it. The
   .px button reset (background:none, font:inherit)
   also outranked the single-class INSTALL/close rules,
   so INSTALL rendered dark and the cross tiny; the
   two-class selectors here win that back. */
const INSTALL_STYLE_ID = "p3d-install-batch-e";
const INSTALL_CSS = `
.p3d-install { width:100%; max-width:560px; margin:0 auto;
  box-sizing:border-box; border-radius:16px;
  background:linear-gradient(180deg,#161f16,#0d120d);
  border:1px solid rgba(198,255,90,.35);
  padding:10px 10px 10px 12px;
  box-shadow:0 14px 34px rgba(0,0,0,.45); }
.p3d-install__row { display:flex; align-items:center;
  gap:10px; }
.p3d-install__icon { width:40px; height:40px;
  border-radius:10px; flex:0 0 auto; display:block;
  object-fit:cover; }
.p3d-install__text { flex:1 1 auto; min-width:0;
  display:flex; flex-direction:column; gap:2px; }
.p3d-install__title { color:#c6ff5a;
  font:700 11px/1.1 Barlow,system-ui,sans-serif;
  letter-spacing:.18em; }
.p3d-install__sub { color:#eef1e8;
  font:500 13px/1.3 Barlow,system-ui,sans-serif; }
.p3d-install .p3d-install__go { flex:0 0 auto;
  border-radius:12px; min-height:44px;
  background:linear-gradient(180deg,#d8ff8a,#c6ff5a 45%,
    #9be22d);
  color:#070a07; border:0; padding:0 16px; cursor:pointer;
  font:800 13px/1 Barlow,system-ui,sans-serif;
  letter-spacing:.06em; }
.p3d-install .p3d-install__close { flex:0 0 auto;
  width:44px; height:44px; min-width:44px; min-height:44px;
  border:0; border-radius:12px; background:transparent;
  color:rgba(237,239,232,.65); cursor:pointer;
  font:400 22px/1 Barlow,system-ui,sans-serif; }
.p3d-install .p3d-install__go:active,
.p3d-install .p3d-install__close:active {
  transform:scale(.96); }
.p3d-install .p3d-install__go:focus-visible,
.p3d-install .p3d-install__close:focus-visible {
  outline:2px solid #eef1e8; outline-offset:2px; }
.p3d-install__steps { margin:10px 0 2px;
  padding:0 0 0 22px; color:rgba(237,239,232,.85);
  font:500 13px/1.5 Barlow,system-ui,sans-serif; }
@media (prefers-reduced-motion: reduce) {
  .p3d-install .p3d-install__go:active,
  .p3d-install .p3d-install__close:active {
    transform:none; } }
/* Phone portrait (and any narrow window): a real width
   for the shrink-to-fit banner slot, native grid row,
   app-icon sized image. PC landscape and phone
   landscape keep the slim card above, unchanged. */
@media (max-width:700px),
    (orientation:portrait) and (max-width:900px) {
  .p3d-install { width:min(560px,92vw); max-width:92vw;
    padding:12px; border-radius:18px; }
  .p3d-install .p3d-install__row { display:grid;
    grid-template-columns:48px minmax(0,1fr) auto 44px;
    gap:10px; }
  .p3d-install .p3d-install__icon { width:48px; height:48px;
    border-radius:12px; }
  .p3d-install .p3d-install__sub { font-size:12.5px; line-height:1.35;
    color:#d8dcd2; }
  .p3d-install .p3d-install__go { padding:0 14px; }
  .p3d-install__steps { margin-top:12px; }
}
@media (max-width:360px) {
  .p3d-install .p3d-install__row { grid-template-columns:44px
    minmax(0,1fr) auto 44px; gap:8px; }
  .p3d-install .p3d-install__icon { width:44px; height:44px; }
  .p3d-install .p3d-install__sub { font-size:12px; }
  .p3d-install .p3d-install__go { padding:0 12px; }
}
`;
function ensureInstallStyle(doc) {
    if (!doc || typeof doc.getElementById !== "function" ||
        typeof doc.createElement !== "function" ||
        doc.getElementById(INSTALL_STYLE_ID)) return;
    const style = doc.createElement("style");
    style.id = INSTALL_STYLE_ID;
    style.textContent = INSTALL_CSS;
    (doc.head || doc.documentElement)?.appendChild?.(style);
}

const SNOOZE_KEY = "arena.install.snoozedAt";
const INSTALLED_KEY = "arena.install.installed";
const DAY_MS = 24 * 60 * 60 * 1000;

export const INSTALL_COPY = Object.freeze({
    title: "PLAY IT AS AN APP",
    prompt: "Full screen, one tap from your home screen.",
    ios: "In Safari: Share, then Add to Home Screen.",
    // Step 214 design sheet steps, word for word.
    iosSteps: Object.freeze([
        "Tap Share in the browser bar",
        "Choose Add to Home Screen",
        "Tap Add"
    ])
});

/**
 * The design install sheet (FinalInstallP/L), word for word
 * where the behaviour matches. Two design lines are NOT here:
 * "Alerts when a friend challenges you or your knockout
 * starts" (and its iPhone follow-on) - there is no push
 * implementation (no PushManager/VAPID anywhere), so alerts
 * must not be claimed; and "We ask once. It stays in
 * Settings." - "Not now" snoozes for INSTALL_SNOOZE_DAYS, it
 * is not once. The sheet says the true snooze instead; the
 * Settings half is true (Settings carries the row).
 */
export const INSTALL_SHEET_COPY = Object.freeze({
    title: "ADD 8BALLX TO YOUR HOME SCREEN",
    sub: "A few seconds. Nothing to download from a store.",
    benefits: Object.freeze([
        "Opens full screen, without the browser bars",
        "One tap from your Home Screen back to the table"
    ]),
    iosSteps: INSTALL_COPY.iosSteps
});

function safeGet(storage, key) {
    try {
        return storage ? storage.getItem(key) : null;
    } catch {
        return null;
    }
}

function safeSet(storage, key, value) {
    try {
        if (storage) storage.setItem(key, value);
    } catch {
        // Private mode or blocked storage: the card simply comes back.
    }
}

/** True when the page is running as an installed app. */
export function runningAsApp(win, nav) {
    try {
        if (win && typeof win.matchMedia === "function" &&
            // Step441E: the manifest falls back to minimal-ui,
            // so an installed app can run in minimal-ui (or
            // window-controls-overlay) - counting only
            // standalone/fullscreen offered INSTALL inside the
            // already-installed app.
            ["standalone", "fullscreen", "minimal-ui",
             "window-controls-overlay"].some((mode) =>
                win.matchMedia(`(display-mode: ${mode})`).matches)) {
            return true;
        }
    } catch {
        // No matchMedia: fall through.
    }
    return Boolean(nav && nav.standalone === true);
}

/** An iPhone, iPod or iPad, including an iPad that reports itself as a Mac. */
/**
 * Inside another app's webview (Facebook/Instagram/Telegram
 * etc.) there is no Share -> Add to Home Screen and no
 * beforeinstallprompt: the honest instruction is to open the
 * page in the real browser first. Step441E.
 */
export function isInAppBrowser(nav) {
    const ua = String((nav && nav.userAgent) || "");
    return /FBAN|FBAV|FB_IAB|Instagram|Telegram|Line\/|Twitter|Snapchat|Pinterest|MicroMessenger|wv\)/i
        .test(ua);
}

export function isAppleMobile(nav) {
    if (!nav) return false;
    const ua = String(nav.userAgent || "");
    if (/iPad|iPhone|iPod/.test(ua)) return true;
    return nav.platform === "MacIntel" && Number(nav.maxTouchPoints) > 1;
}

export default class InstallPrompt {

    /**
     * @param {object} options
     * @param {Window} [options.window]
     * @param {Document} [options.document]
     * @param {Navigator} [options.navigator]
     * @param {Storage} [options.storage]
     * @param {Function} [options.now]
     */
    constructor({
        window: win = typeof window !== "undefined" ? window : null,
        document: doc = typeof document !== "undefined" ? document : null,
        navigator: nav = typeof navigator !== "undefined" ? navigator : null,
        storage = null,
        now = () => Date.now()
    } = {}) {

        this.win = win;
        this.doc = doc;
        this.nav = nav;
        this.now = now;

        let store = storage;
        if (!store) {
            try {
                store = win && win.localStorage ? win.localStorage : null;
            } catch {
                store = null;
            }
        }
        this.storage = store;

        /** "prompt", "ios" or null: what the card can offer now. */
        this.mode = null;
        this.deferred = null;
        this.element = null;
        this.started = false;
        this._snoozedSession = false;
        this._installedSession = false;

    }

    /** Builds the card (hidden) and starts listening. Safe to call once. */
    start() {

        if (this.started || !this.doc || !this.win) {
            return this;
        }

        this.started = true;
        this._build();

        if (runningAsApp(this.win, this.nav)) {
            return this;
        }

        this.win.addEventListener("beforeinstallprompt", (event) => {
            // Keep the browser's offer for our own button.
            if (event && typeof event.preventDefault === "function") {
                event.preventDefault();
            }
            this.deferred = event;
            this.mode = "prompt";
            this._render();
        });

        this.win.addEventListener("appinstalled", () => {
            this._installedSession = true;
            safeSet(this.storage, INSTALLED_KEY, "1");
            this.deferred = null;
            this.mode = null;
            this._render();
        });

        // Step441E: in an in-app webview the Safari Share
        // steps cannot be followed - no banner with
        // impossible instructions (the install page explains
        // opening in Safari instead).
        if (isAppleMobile(this.nav) && !isInAppBrowser(this.nav)) {
            this.mode = "ios";
        }

        this._render();

        return this;

    }

    /** Whether the card should be on screen now. */
    get visible() {

        if (!this.mode || this._installedSession ||
                safeGet(this.storage, INSTALLED_KEY) === "1") {
            return false;
        }

        // Step436E: with storage unavailable the snooze
        // write is lost and Not now/Escape did nothing.
        if (this._snoozedSession) return false;
        const snoozed = Number(safeGet(this.storage, SNOOZE_KEY));
        // Step441E: a future timestamp (clock change/corrupt
        // storage) hid the card for as long as it was ahead -
        // a year in the probe. Only a past snooze counts.
        const age = this.now() - snoozed;

        return !(Number.isFinite(snoozed) && snoozed > 0 &&
            age >= 0 && age < INSTALL_SNOOZE_DAYS * DAY_MS);

    }

    _el(tag, className, text) {
        const node = this.doc.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    _build() {

        ensureInstallStyle(this.doc);
        const card = this._el("div", "p3d-install");
        card.setAttribute?.("role", "region");
        card.setAttribute?.("aria-label", "Install the app");
        card.style.display = "none";

        const icon = this._el("img", "p3d-install__icon");
        icon.src = withBase("/icons/icon-192.png");
        icon.alt = "";
        // Step460J: intrinsic size up front, so the image
        // box is reserved before the PNG lands and the
        // row never reflows around a late icon.
        icon.width = 192;
        icon.height = 192;
        icon.decoding = "async";
        icon.setAttribute?.("aria-hidden", "true");

        const text = this._el("div", "p3d-install__text");
        text.appendChild(this._el("div", "p3d-install__title", INSTALL_COPY.title));
        this.subEl = this._el("div", "p3d-install__sub", "");
        text.appendChild(this.subEl);

        this.goButton = this._el("button", "p3d-btn p3d-install__go", "INSTALL");
        this.goButton.type = "button";
        this.goButton.addEventListener("click", () => this._go());
        // Step436E: Escape inside the banner did
        // nothing (the install sheet already treats
        // Escape as Not now). Same here, only while
        // focus is inside the banner.
        card.addEventListener?.("keydown", (event) => {
            if (event && event.key === "Escape") {
                event.preventDefault?.();
                this.snooze();
            }
        });

        this.closeButton = this._el("button", "p3d-install__close", "×");
        this.closeButton.type = "button";
        this.closeButton.setAttribute?.("aria-label", "Not now");
        this.closeButton.addEventListener("click", () => this.snooze());

        this.stepsEl = this._el("ol", "p3d-install__steps");
        for (const step of INSTALL_COPY.iosSteps) {
            this.stepsEl.appendChild(this._el("li", null, step));
        }
        this.stepsEl.style.display = "none";

        const row = this._el("div", "p3d-install__row");
        row.append(icon, text, this.goButton, this.closeButton);

        card.append(row, this.stepsEl);
        this.element = card;

    }

    _render() {

        if (!this.element) {
            return;
        }

        const show = this.visible;

        // Step454E: dismissing (Not now / Escape / spent
        // offer) hid the card under the focused button
        // and focus fell to BODY - the next Tab restarted
        // from the top of the lobby. Hand focus to the
        // next control after the card instead.
        if (!show) this._releaseFocus();
        this.element.style.display = show ? "" : "none";

        if (!show) {
            return;
        }

        if (this.mode === "ios") {
            this.subEl.textContent = INSTALL_COPY.ios;
            this.goButton.textContent = "HOW";
            // Step436E: HOW toggles the steps list.
            this.goButton.setAttribute?.("aria-expanded",
                String(this.stepsEl.style.display !== "none"));
        } else {
            this.goButton.removeAttribute?.("aria-expanded");
            this.subEl.textContent = INSTALL_COPY.prompt;
            this.goButton.textContent = "INSTALL";
            this.stepsEl.style.display = "none";
        }

    }

    async _go() {

        if (this.mode === "ios") {
            const open = this.stepsEl.style.display !== "none";
            this.stepsEl.style.display = open ? "none" : "";
            this.goButton.textContent = open ? "HOW" : "OK";
            this.goButton.setAttribute?.("aria-expanded",
                String(!open));
            if (open) this.snooze();
            return "ios";
        }

        const offer = this.deferred;

        if (!offer || typeof offer.prompt !== "function") {
            return null;
        }

        // The browser's offer can be played once.
        this.deferred = null;

        try {
            await offer.prompt();
            const choice = offer.userChoice ? await offer.userChoice : null;
            // Step442E: with storage dead (quota/private
            // mode) the writes below are lost, so a
            // dismissed card returned on the next browser
            // offer and an accepted install still read as
            // not installed. Session flags carry it.
            if (choice && choice.outcome === "accepted") {
                this._installedSession = true;
                safeSet(this.storage, INSTALLED_KEY, "1");
            } else {
                this._snoozedSession = true;
                safeSet(this.storage, SNOOZE_KEY, String(this.now()));
            }
            this.mode = null;
            this._render();
            return choice ? choice.outcome : null;
        } catch {
            // Step443E: prompt() rejecting (already played,
            // policy) vanished the card with no snooze, so
            // the next browser offer re-showed it at once.
            // The offer is spent either way - treat it like
            // a dismissal.
            this._snoozedSession = true;
            safeSet(this.storage, SNOOZE_KEY, String(this.now()));
            this.mode = null;
            this._render();
            return null;
        }

    }

    /**
     * True once this device has the app: running as one now,
     * or installed earlier (the note appinstalled leaves).
     * Step 213: the Add to Home Screen page reads this for
     * its already-installed state.
     */
    get installed() {
        return runningAsApp(this.win, this.nav) ||
            this._installedSession ||
            safeGet(this.storage, INSTALLED_KEY) === "1";
    }

    /**
     * Plays the browser's install offer, for the Add to Home
     * Screen page's INSTALL button (Step 213). Same one-shot
     * offer the lobby card plays; resolves the outcome
     * ("accepted" / "dismissed") or null when there is no
     * offer to play. iOS has no offer - the page shows the
     * Share steps instead and never calls this there.
     */
    install() {
        if (this.mode !== "prompt") {
            return Promise.resolve(null);
        }
        return this._go();
    }

    _releaseFocus() {
        try {
            const active = this.doc &&
                this.doc.activeElement;
            if (!active || !this.element ||
                    typeof this.element.contains !==
                        "function" ||
                    !this.element.contains(active)) {
                return;
            }
            const root = this.doc.body || this.doc;
            const all = typeof root.querySelectorAll ===
                    "function"
                ? [...root.querySelectorAll(
                    "button,a[href],input,select,textarea," +
                    "[tabindex]")]
                : [];
            const usable = all.filter((e) =>
                e !== active && !e.disabled &&
                !(typeof this.element.contains ===
                        "function" &&
                    this.element.contains(e)) &&
                e.tabIndex !== -1 &&
                (typeof e.getClientRects !== "function" ||
                    e.getClientRects().length > 0));
            const after = usable.find((e) =>
                typeof this.element.compareDocumentPosition ===
                        "function" &&
                (this.element.compareDocumentPosition(e) &
                    4) !== 0);
            const target = after || usable[0];
            if (target &&
                    typeof target.focus === "function") {
                target.focus();
            } else if (typeof active.blur ===
                    "function") {
                active.blur();
            }
        } catch { /* focus hand-off is best-effort */ }
    }

    /** "Not now": hidden on this device for INSTALL_SNOOZE_DAYS. */
    snooze() {
        this._snoozedSession = true;
        safeSet(this.storage, SNOOZE_KEY, String(this.now()));
        this._render();
    }

}

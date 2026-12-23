// ============================================================
// SETTINGS VIEW (client changes 14 Dec §2 + §9,
// 2026-12-15, Wave 3)
// ============================================================
//
// The Settings screen the orientation choice needed, made a
// real place rather than a one-row page:
//
//   Orientation   Portrait | Landscape - the presentation the
//                 table is rendered in, forced whatever way
//                 the device is held. Applies in the lobby
//                 and the match, live between shots.
//   Sound         the table sounds (moved in from the table
//                 screen toggle; that button stays as the
//                 in-match shortcut and both read the same
//                 engine state).
//   Haptics       the vibration buzzes (previously a stored
//                 choice with no switch anywhere).
//   Quality       Auto | High | Low - render quality on
//                 THIS device (Wave 9 adaptive ladder).
//                 Auto steps picture quality down/up with
//                 the frame rate; High/Low pin it. Device-
//                 local by design: it never rides the
//                 account copy to a weaker phone.
//   Allow friends to watch
//                 the §9 spectate opt-out, default ON. Off
//                 means friends cannot watch your live
//                 matches; public high-stake listing is a
//                 separate rule and is not changed by this.
//
//   Safety and fair play (Wave 27 Group C, prototype settings):
//                 Fair play / Limits and time check / Muted and
//                 blocked rows, reported through onNavigateTrust
//                 and rendered only when wired - never dead rows.
//   Help and app  (Step 213): Help / Add to Home Screen rows,
//                 same onNavigateTrust door ("help" /
//                 "add-to-home"), same never-dead rule.
//
// The view is display and intent only: it renders the
// effective preferences it is handed and reports each change
// as a one-field patch through onChange. Persistence
// (localStorage + account sync), applying the presentation,
// and the sound/haptics engines are main3d wiring - the same
// separation every other view keeps.

import { ensureProtoTheme, watchProtoFit } from "./protoTheme.js";

const STYLE_ID = "pool3d-settings-style";

const CSS = `
/* Step 293 (2026-12-22): dead settings back removed (quality kept: segment key); provably selector-only in production, no dynamic construction. */
.p3d-settings__note {
    font-size: clamp(11px, 0.95vw, 13px);
    opacity: 0.7;
    margin: -4px 0 14px;
}
.p3d-settings__row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 14px;
    padding: 12px 2px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.07);
}
.p3d-settings__words { min-width: 0; }
.p3d-settings__label {
    font-size: clamp(13px, 1.05vw, 15px);
    font-weight: 700;
}
.p3d-settings__hint {
    font-size: clamp(11px, 0.95vw, 13px);
    opacity: 0.7;
    margin-top: 2px;
}
.p3d-settings__segment {
    display: flex;
    flex: none;
    border: 1px solid rgba(255, 255, 255, 0.16);
    border-radius: 999px;
    overflow: hidden;
}
.p3d-settings__segment button {
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: clamp(12px, 1vw, 14px);
    font-weight: 700;
    padding: 9px 16px;
    min-height: 44px;
    cursor: pointer;
    opacity: 0.65;
}
.p3d-settings__segment button[aria-pressed="true"] {
    background: rgba(198, 255, 90, 0.18);
    color: #C6FF5A;
    opacity: 1;
}
.p3d-settings__switch {
    flex: none;
    width: 56px;
    height: 32px;
    min-height: 44px;
    border-radius: 999px;
    border: 1px solid rgba(255, 255, 255, 0.2);
    background: rgba(255, 255, 255, 0.08);
    position: relative;
    cursor: pointer;
    padding: 0;
}
.p3d-settings__switch::after {
    content: "";
    position: absolute;
    top: 50%;
    left: 4px;
    width: 24px;
    height: 24px;
    border-radius: 50%;
    background: rgba(237, 239, 232, 0.75);
    transform: translateY(-50%);
    transition: left 140ms ease, background 140ms ease;
}
.p3d-settings__switch[aria-checked="true"] {
    background: rgba(198, 255, 90, 0.25);
    border-color: rgba(198, 255, 90, 0.55);
}
.p3d-settings__switch[aria-checked="true"]::after {
    left: 26px;
    background: #C6FF5A;
}
.p3d-settings__quality button { padding: 9px 12px; }
.p3d-settings__status {
    font-size: clamp(11px, 0.95vw, 13px);
    opacity: 0.8;
    margin-top: 12px;
    min-height: 1.2em;
}

/* Wave 26 B17: prototype page chrome (layer pg) over the real
   preference controls. Only preferences that exist render. */
.px.p3d-settings { display:flex; flex-direction:column; height:100%; min-height:0; overflow:hidden; }
.px:not(.P) .pst { display:none; }
.px .p3d-settings__row { padding:.75em 0; border-bottom:1px solid var(--ln); gap:1em; }
.px .p3d-settings__label { font:700 1.4em/1.15 var(--fb); }
.px .p3d-settings__hint { font:600 1.15em/1.35 var(--fb); color:var(--mu); opacity:1; }
.px .p3d-settings__note { font:600 1.3em/1.35 var(--fb); color:var(--mu); opacity:1; margin:0; }
.px .p3d-settings__status { font:600 1.2em/1.4 var(--fb); color:var(--mu); opacity:1; }
.px .p3d-settings__segment { border:0; border-radius:0; overflow:visible; gap:.5em; }
.px .p3d-settings__segment button { --c:.5em; --k:var(--ln); --f:linear-gradient(180deg,#11160F,#0B0E0A); position:relative; isolation:isolate; clip-path:polygon(var(--c) 0,100% 0,100% calc(100% - var(--c)),calc(100% - var(--c)) 100%,0 100%,0 var(--c)); background:var(--k); min-height:3.6em; padding:0 1.2em; font:800 1.45em/1 var(--fc); letter-spacing:.05em; text-transform:uppercase; color:var(--mu); opacity:1; }
.px .p3d-settings__segment button::before { content:""; position:absolute; inset:1px; z-index:-1; clip-path:inherit; background:var(--f); }
.px .p3d-settings__segment button[aria-pressed="true"] { --k:var(--li); --f:linear-gradient(180deg,#263a18,#10160c); color:var(--li); background:var(--k); }
.px .p3d-settings__switch { width:max(48px,4.8em); height:max(41px,2.6em); min-height:max(41px,2.6em); border-radius:1.3em; background:#1a2017; border:1px solid var(--ln); }
.px .p3d-settings__switch::after { left:.3em; top:50%; width:1.8em; height:1.8em; transform:translateY(-50%); background:var(--mu); }
.px .p3d-settings__switch[aria-checked="true"] { background:var(--l4); border-color:var(--li); }
.px .p3d-settings__switch[aria-checked="true"]::after { left:2.5em; background:var(--li); }

/* Step 213 portrait scrolling: the page wrapper card had an
   auto height, so on a tall portrait screen the card grew
   past the viewport, the grid centred it, and the .pbd body
   never scrolled - the last rows were unreachable. The card
   is now exactly the page height and the body is the one
   scroller; every row stays reachable by scrolling. */
.p3d-settings-page .p3d-over__card {
    width: min(880px, 100vw);
    height: 100%;
    max-height: 100%;
    padding: 0;
    overflow: hidden;
    display: flex;
}
.px.p3d-settings { flex: 1 1 auto; width: 100%; }
.px.p3d-settings .pbd {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
}
.px .p3d-settings__trust { min-height: 44px; }
.px .p3d-settings__label { white-space: normal; }

/* Step328 BatchE: design toggle/segment lime #c6ff5a (was
   dark #4f7d18 track), rounded green cards, capped
   two-column body at landscape/wide. No new controls:
   Big ball numbers / Shot celebrations / Clock tick have
   no backing preference (reported, not faked). */
.px .p3d-settings__switch { width:52px; height:32px;
  min-height:44px; border-radius:16px; background:#2a352a;
  border:1px solid #283528; }
.px .p3d-settings__switch::after { left:4px; width:22px;
  height:22px; background:#a9b2a2; }
.px .p3d-settings__switch[aria-checked="true"] {
  background:#c6ff5a; border-color:#c6ff5a; }
.px .p3d-settings__switch[aria-checked="true"]::after {
  left:24px; background:#0a1205; }
.px .p3d-settings__segment button { clip-path:none;
  border-radius:12px; min-height:44px; padding:0 14px;
  background:#0d120d; border:1px solid #283528; }
.px .p3d-settings__segment button::before { display:none; }
.px .p3d-settings__segment button[aria-pressed="true"] {
  background:#c6ff5a; border-color:#c6ff5a; color:#0a1205; }
.px.p3d-settings .cut { border-radius:16px;
  background:linear-gradient(180deg,#161f16,#0d120d); }
.px.p3d-settings .pbd { width:100%; max-width:1060px;
  margin:0 auto; }
.px .p3d-settings__trust { border-radius:14px; min-height:52px; }
@media (min-width:700px) {
  .px.p3d-settings .pbd { display:grid; align-items:start;
    grid-template-columns:minmax(0,1fr) minmax(0,1fr);
    column-gap:18px; row-gap:12px; }
  .px.p3d-settings .pbd > .p3d-settings__note,
  .px.p3d-settings .pbd > .gd2,
  .px.p3d-settings .pbd > .p3d-settings__status {
    grid-column:1 / -1; }
  .px.p3d-settings .pbd > .gd2 {
    grid-template-columns:minmax(0,1fr) minmax(0,1fr); }
}

/* Step341 Settings: r16 grouped cards, 56px rows, entrance. */
@keyframes p3d341-set-in { from { opacity:0; transform:translateY(8px); } }
.p3d-settings__row { min-height:56px; animation:p3d341-set-in .22s ease both; }
.p3d-settings__segment { border-radius:14px; }
.p3d-settings__segment button[aria-pressed="true"] { background:#c6ff5a; color:#0b0f05; opacity:1; }
@media (prefers-reduced-motion: reduce) { .p3d-settings__row { animation:none !important; } }

`;

function ensureStyle(doc) {

    if (!doc || typeof doc.getElementById !== "function" ||
        doc.getElementById(STYLE_ID)) {
        return;
    }

    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    (doc.head || doc.body).appendChild(style);

}

const TOGGLES = Object.freeze([
    Object.freeze({
        key: "sound",
        label: "Sound",
        hint: "Cue, balls, cushions and pockets."
    }),
    Object.freeze({
        key: "haptics",
        label: "Vibration",
        hint: "A buzz on the strike and when a ball drops, " +
            "where the phone can vibrate."
    }),
    Object.freeze({
        key: "leftHanded",
        label: "Left-handed controls",
        hint: "Power, spin and fine aim move to your " +
            "other thumb."
    }),
    Object.freeze({
        key: "allowWatch",
        label: "Allow friends to watch",
        hint: "Friends can watch your live matches. " +
            "Turn this off and they cannot."
    })
]);

export default class SettingsView {

    /**
     * @param {object} [options]
     * @param {(patch: object) => void} [options.onChange] -
     *   one-field patch per change
     * @param {() => void} [options.onBack]
     * @param {Document} [options.document]
     */
    constructor(options = {}) {

        const {
            onChange = null,
            onBack = null,
            wallet = null,
            onWallet = null,
            onNavigateTrust = null,
            document: doc = (typeof document !== "undefined"
                ? document : null)
        } = options;

        this.onChange = onChange;
        this.onBack = onBack;
        this.wallet = wallet;
        this.onWallet = onWallet;
        this.onNavigateTrust = onNavigateTrust;
        this.doc = doc;

        // Effective preferences as last handed in. Defaults
        // mirror shared/preferences so a first render before
        // wiring answers is still honest.
        this.preferences = {
            orientation: "portrait",
            quality: "auto",
            sound: true,
            haptics: true,
            allowWatch: true,
            leftHanded: false
        };

        this.status = "";
        this.element = null;
        this.backButton = null;
        this._controls = {};

        if (this.doc) {
            ensureStyle(this.doc);
            ensureProtoTheme();
            this.element = this._el(
                "div", "px ly pg bgx p3d-section p3d-settings");
            if (typeof window !== "undefined") {
                this._unwatchProtoFit =
                    watchProtoFit(this.element);
            }
            this._render();
        }

    }

    _el(tag, className, text) {

        const node = this.doc.createElement(tag);

        if (className) {
            node.className = className;
        }

        if (text !== undefined) {
            node.textContent = text;
        }

        return node;

    }

    /** Renders the effective preferences main3d resolved. */
    setPreferences(preferences) {

        if (preferences && typeof preferences === "object") {

            if (preferences.orientation === "portrait" ||
                preferences.orientation === "landscape") {
                this.preferences.orientation =
                    preferences.orientation;
            }

            if (preferences.quality === "auto" ||
                preferences.quality === "high" ||
                preferences.quality === "low") {
                this.preferences.quality = preferences.quality;
            }

            for (const { key } of TOGGLES) {
                if (typeof preferences[key] === "boolean") {
                    this.preferences[key] = preferences[key];
                }
            }

        }

        this._render();
        return { ...this.preferences };

    }

    setStatus(text) {
        this.status = typeof text === "string" ? text : "";
        this._render();
    }

    _change(patch) {

        // Optimistic: the switch the player just touched
        // shows its new state at once; main3d re-renders with
        // the resolved truth after persistence.
        this.setPreferences({ ...this.preferences, ...patch });

        if (typeof this.onChange === "function") {
            this.onChange(patch);
        }

    }

    /** One labelled segmented choice row (Orientation, Quality). */
    _segmentRow({ key, label, hint, values }) {

        const row = this._el("div", "kv p3d-settings__row");
        const words = this._el("div", "c f1 p3d-settings__words");
        words.appendChild(this._el(
            "div", "nm p3d-settings__label", label));
        words.appendChild(this._el(
            "div", "t sm m p3d-settings__hint", hint));
        row.appendChild(words);

        const segment = this._el(
            "div",
            `sg p3d-settings__segment p3d-settings__${key}`);
        segment.setAttribute("role", "group");
        segment.setAttribute("aria-label", label);

        for (const [value, text] of values) {

            const button = this._el(
                "button",
                `p3d-settings__${key}-${value}` +
                    (this.preferences[key] === value ? " on" : ""),
                text);

            button.type = "button";
            button.setAttribute("aria-pressed",
                this.preferences[key] === value
                    ? "true" : "false");
            button.addEventListener("click", () => {
                if (this.preferences[key] !== value) {
                    this._change({ [key]: value });
                }
            });

            this._controls[`${key}-${value}`] = button;
            segment.appendChild(button);

        }

        row.appendChild(segment);
        return row;

    }

    _walletPill() {
        const w = this.wallet;
        const pill = this._el(
            typeof this.onWallet === "function" ? "button" : "span",
            "r wm");
        pill.setAttribute?.("aria-label", "Wallet");
        if (pill.tagName === "BUTTON" || pill.type !== undefined) {
            pill.type = "button";
        }
        const amt = (cls, val) => {
            const a = this._el("span", cls);
            a.appendChild(this._el("span", "go", "\u25cf "));
            a.appendChild(this._el("span", null, val));
            return a;
        };
        if (w && (w.usdt !== undefined)) {
            if (w.usdt !== undefined) {
                pill.appendChild(amt("am u", String(w.usdt)));
            }
        } else {
            pill.appendChild(this._el("span", "am", "Wallet"));
        }
        if (typeof this.onWallet === "function") {
            pill.addEventListener("click", () => this.onWallet());
        }
        this.walletPill = pill;
        return pill;
    }

    _card(title, rows) {
        const card = this._el("div", "cut pad c");
        const sec = this._el("div", "sec");
        sec.appendChild(this._el("span", "h", title));
        card.appendChild(sec);
        for (const row of rows) card.appendChild(row);
        return card;
    }

    _toggleRow(toggle) {
        const row = this._el("div", "kv p3d-settings__row");
        const words = this._el("div", "c f1 p3d-settings__words");
        words.appendChild(this._el(
            "div", "nm p3d-settings__label", toggle.label));
        words.appendChild(this._el(
            "div", "t sm m p3d-settings__hint", toggle.hint));
        row.appendChild(words);
        const button = this._el(
            "button",
            "sw p3d-settings__switch " +
            `p3d-settings__toggle-${toggle.key}` +
            (this.preferences[toggle.key] ? " on" : ""));
        button.type = "button";
        button.setAttribute("role", "switch");
        button.setAttribute("aria-label", toggle.label);
        button.setAttribute("aria-checked",
            this.preferences[toggle.key] ? "true" : "false");
        button.addEventListener("click", () => {
            this._change({
                [toggle.key]: !this.preferences[toggle.key]
            });
        });
        this._controls[toggle.key] = button;
        row.appendChild(button);
        return row;
    }

    _render() {

        if (!this.element) {
            return;
        }

        this.element.replaceChildren();
        this._controls = {};

        // Prototype layer('pg') chrome: back / title / wallet.
        const head = this._el("header", "pt");
        const back = this._el(
            "button", "bk cut p3d-settings__backbtn", "\u2039 Back");
        back.type = "button";
        back.addEventListener("click", () => {
            if (typeof this.onBack === "function") {
                this.onBack();
            }
        });
        this.backButton = back;
        head.append(back,
            this._el("h1", "h p3d-settings__title", "Settings"),
            this._el("span", "f1"), this._walletPill());
        this.element.appendChild(head);

        const body = this._el("div", "pbd");
        body.appendChild(this._el(
            "p", "t m p3d-settings__note",
            "Saved on this device and to your account."));

        // B17 cards, real preferences only: Game / Sound /
        // Privacy. Prototype rows with no backing preference
        // (aim guide, music volume, notification switches,
        // account links) are not rendered as dead controls.
        const grid = this._el("div", "gd2");
        grid.style = grid.style || {};
        // Custom properties need setProperty in a real
        // browser; bracket assignment is a silent no-op
        // there and the grid squeezed into two narrow
        // columns on portrait phones (Step 213 QA).
        if (typeof grid.style.setProperty === "function") {
            grid.style.setProperty("--m", "32em");
            grid.style.setProperty("--g", "1.2em");
        } else {
            grid.style["--m"] = "32em";
            grid.style["--g"] = "1.2em";
        }
        grid.style.alignItems = "start";

        const byKey = {};
        for (const toggle of TOGGLES) byKey[toggle.key] = toggle;

        grid.appendChild(this._card("Game", [
            this._segmentRow({
                key: "orientation",
                label: "Screen orientation",
                hint: "How the table is shown, whichever way " +
                    "you hold the phone.",
                values: [
                    ["portrait", "Portrait"],
                    ["landscape", "Landscape"]
                ]
            }),
            this._segmentRow({
                key: "quality",
                label: "Quality",
                hint: "Graphics quality on this device. Auto " +
                    "lowers it if the game runs slowly.",
                values: [
                    ["low", "Low"],
                    ["high", "High"],
                    ["auto", "Auto"]
                ]
            }),
            this._toggleRow(byKey.leftHanded)
        ]));
        grid.appendChild(this._card("Sound", [
            this._toggleRow(byKey.sound),
            this._toggleRow(byKey.haptics)
        ]));
        grid.appendChild(this._card("Privacy", [
            this._toggleRow(byKey.allowWatch)
        ]));
        body.appendChild(grid);

        // Prototype settings: "Safety and fair play" list,
        // plus Step 213 "Help and app". Both render only
        // when wired - never dead rows.
        if (typeof this.onNavigateTrust === "function") {
            const trustCard = (title, entries, cls) => {
                const rows = [];
                for (const [id, label, hint] of entries) {
                    const row = this._el("button",
                        "li p3d-settings__trust " +
                        `p3d-settings__trust-${id}`);
                    row.type = "button";
                    row.setAttribute("data-trust", id);
                    const words = this._el("span",
                        "c f1 p3d-settings__words");
                    words.appendChild(this._el(
                        "span", "nm p3d-settings__label", label));
                    words.appendChild(this._el(
                        "span", "t sm m p3d-settings__hint", hint));
                    row.append(words,
                        this._el("span", null, "\u203a"));
                    row.addEventListener("click",
                        () => this.onNavigateTrust(id));
                    this._controls[`trust-${id}`] = row;
                    rows.push(row);
                }
                const card = this._card(title, rows);
                card.className += ` ${cls}`;
                return card;
            };
            body.appendChild(trustCard("Safety and fair play", [
                ["fair-play", "Fair play", "How a match is decided"],
                ["limits", "Limits and time check",
                    "Deposit limit, breaks, time check"],
                ["muted", "Muted and blocked",
                    "People you muted or blocked"],
                ["blocked", "Play for USDT",
                    "Why paid play is paused"],
                ["account", "Account",
                    "Email, password and sign out"]
            ], "p3d-settings__safety"));
            body.appendChild(trustCard("Your progress", [
                ["streak-goals", "Streak and goals",
                    "Day streak and this week's goals"]
            ], "p3d-settings__progress"));
            body.appendChild(trustCard("Help and app", [
                ["first-game", "First game guide",
                    "Free practice, how a shot works"],
                ["help", "Help",
                    "Fair play, limits and reporting"],
                ["support", "Message support",
                    "Deposits, account, shop or other"],
                ["terms", "Terms and privacy",
                    "The staging terms and privacy policy"],
                ["add-to-home", "Add to Home Screen",
                    "Play full screen from your home screen"]
            ], "p3d-settings__help-app"));
        }

        body.appendChild(this._el(
            "p", "t sm m p3d-settings__status", this.status));
        this.element.appendChild(body);

    }

    mount(parent) {

        if (parent && this.element) {
            parent.appendChild(this.element);
        }

        return this.element;

    }

}

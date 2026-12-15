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
// The view is display and intent only: it renders the
// effective preferences it is handed and reports each change
// as a one-field patch through onChange. Persistence
// (localStorage + account sync), applying the presentation,
// and the sound/haptics engines are main3d wiring - the same
// separation every other view keeps.

const STYLE_ID = "pool3d-settings-style";

const CSS = `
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
.p3d-settings__back { margin-top: 14px; }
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
            document: doc = (typeof document !== "undefined"
                ? document : null)
        } = options;

        this.onChange = onChange;
        this.onBack = onBack;
        this.doc = doc;

        // Effective preferences as last handed in. Defaults
        // mirror shared/preferences so a first render before
        // wiring answers is still honest.
        this.preferences = {
            orientation: "portrait",
            quality: "auto",
            sound: true,
            haptics: true,
            allowWatch: true
        };

        this.status = "";
        this.element = null;
        this.backButton = null;
        this._controls = {};

        if (this.doc) {
            ensureStyle(this.doc);
            this.element = this._el(
                "div", "p3d-section p3d-settings");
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

        const row = this._el("div", "p3d-settings__row");
        const words = this._el("div", "p3d-settings__words");
        words.appendChild(this._el(
            "div", "p3d-settings__label", label));
        words.appendChild(this._el(
            "div", "p3d-settings__hint", hint));
        row.appendChild(words);

        const segment = this._el(
            "div",
            `p3d-settings__segment p3d-settings__${key}`);
        segment.setAttribute("role", "group");
        segment.setAttribute("aria-label", label);

        for (const [value, text] of values) {

            const button = this._el(
                "button",
                `p3d-settings__${key}-${value}`,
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

    _render() {

        if (!this.element) {
            return;
        }

        this.element.replaceChildren();
        this._controls = {};

        this.element.appendChild(
            this._el("h3", "p3d-settings__title", "Settings"));
        this.element.appendChild(this._el(
            "p", "p3d-settings__note",
            "Saved on this device and to your account."));

        // ---- Orientation + Quality segments ----
        this.element.appendChild(this._segmentRow({
            key: "orientation",
            label: "Orientation",
            hint: "How the table is shown, whichever way you " +
                "hold the phone.",
            values: [
                ["portrait", "Portrait"],
                ["landscape", "Landscape"]
            ]
        }));

        this.element.appendChild(this._segmentRow({
            key: "quality",
            label: "Quality",
            hint: "Picture quality on this device. Auto " +
                "lowers it if the game runs slowly.",
            values: [
                ["auto", "Auto"],
                ["high", "High"],
                ["low", "Low"]
            ]
        }));

        // ---- Toggles ----
        for (const toggle of TOGGLES) {

            const row = this._el("div", "p3d-settings__row");
            const words = this._el("div", "p3d-settings__words");
            words.appendChild(this._el(
                "div", "p3d-settings__label", toggle.label));
            words.appendChild(this._el(
                "div", "p3d-settings__hint", toggle.hint));
            row.appendChild(words);

            const button = this._el(
                "button",
                `p3d-settings__switch p3d-settings__toggle-${toggle.key}`);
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
            this.element.appendChild(row);

        }

        this.element.appendChild(this._el(
            "p", "p3d-settings__status", this.status));

        const back = this._el(
            "button", "p3d-btn p3d-settings__back",
            "BACK TO LOBBY");
        back.type = "button";
        back.addEventListener("click", () => {
            if (typeof this.onBack === "function") {
                this.onBack();
            }
        });
        this.backButton = back;
        this.element.appendChild(back);

    }

    mount(parent) {

        if (parent && this.element) {
            parent.appendChild(this.element);
        }

        return this.element;

    }

}

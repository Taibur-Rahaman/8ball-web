// ============================================================
// SOUND TOGGLE (2026-12-07)
// ============================================================
//
// One round button on the table screen: sound on or off. It asks
// the SoundEngine and shows what the engine says; the choice is
// remembered on this device by the engine itself.
//
// On a phone it sits level with EXIT on the opposite side, where
// the HUD has nothing; on a desktop, under the turn clock. Built
// with DOM calls only - the icon is an SVG drawn
// with createElementNS, never from an HTML string.

const STYLE_ID = "pool3d-sound-toggle-style";

const CSS = `
.p3d-sound {
    position: absolute;
    /* Under the turn clock, which holds the top-right corner on a
       desktop; level with it, the button covered the countdown
       (seen in a staging match, 2026-12-07). */
    top: calc(var(--pad, 12px) + 64px);
    right: var(--pad, 12px);
    z-index: 5;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    padding: 0;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: rgba(7, 9, 6, 0.85);
    color: var(--arena-text, #eef1e8);
    cursor: pointer;
    pointer-events: auto;
}
.p3d-sound--off { color: rgba(237, 239, 232, 0.45); }
.p3d-sound svg { width: 22px; height: 22px; }
@media (max-width: 900px) {
    .p3d-sound {
        top: calc(max(12px, env(safe-area-inset-top)) + 78px);
        right: 8px;
    }
}
`;

const SVG = "http://www.w3.org/2000/svg";

function icon(doc, off) {

    const svg = doc.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");

    const path = (d) => {
        const p = doc.createElementNS(SVG, "path");
        p.setAttribute("d", d);
        svg.appendChild(p);
    };

    // the speaker
    path("M4 9h4l5-4v14l-5-4H4z");

    if (off) {
        path("M17 9l5 6M22 9l-5 6");
    } else {
        path("M16.5 8.5a5 5 0 0 1 0 7");
        path("M19 6a8.5 8.5 0 0 1 0 12");
    }

    return svg;

}

export default class SoundToggle {

    /**
     * @param {object} options
     * @param {object} options.sound - SoundEngine
     * @param {Document} [options.document]
     */
    constructor({ sound, document: doc = (typeof document !== "undefined" ? document : null) } = {}) {

        this.sound = sound;
        this.doc = doc;
        this.element = null;

        if (doc) {
            this._build();
        }

    }

    _build() {

        const doc = this.doc;

        if (!doc.getElementById(STYLE_ID)) {
            const style = doc.createElement("style");
            style.id = STYLE_ID;
            style.textContent = CSS;
            doc.head.appendChild(style);
        }

        this.element = doc.createElement("button");
        this.element.type = "button";

        this.element.addEventListener("click", (event) => {
            if (event && typeof event.stopPropagation === "function") {
                // a tap on the button is not a tap on the table
                event.stopPropagation();
            }
            if (this.sound) {
                this.sound.unlock();
                this.sound.toggle();
            }
            this.render();
        });

        // pointerdown on the table aims; this one must not
        this.element.addEventListener("pointerdown", (event) => {
            if (event && typeof event.stopPropagation === "function") {
                event.stopPropagation();
            }
        });

        this.render();

    }

    render() {

        const off = Boolean(this.sound && this.sound.muted);

        this.element.className = "p3d-sound" + (off ? " p3d-sound--off" : "");
        this.element.setAttribute("aria-label", off ? "Sound off - turn on" : "Sound on - turn off");
        this.element.setAttribute("aria-pressed", off ? "false" : "true");

        if (typeof this.element.replaceChildren === "function") {
            this.element.replaceChildren(icon(this.doc, off));
        }

        return off;

    }

    mount(parent) {

        if (parent && this.element) {
            parent.appendChild(this.element);
        }

        return this.element;

    }

}

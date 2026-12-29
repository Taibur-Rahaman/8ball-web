import { ensureOverlayStyles } from "./overlayPrimitive.js";
import { matchSummaryLine as matchLine } from "./ReplaysView.js";
import {
    buildCoachDiagram, coachLineText
} from "./coachDiagram.js";
import { ensureProtoTheme } from "./protoTheme.js";
import { ensureProtoSupplement } from "./protoPage.js";
// Headless DOM stubs may lack dataset; the theme is decoration.
const ensureProto = (doc) => {
    try {
        const d = doc || (typeof document !== "undefined"
            ? document : null);
        if (d && d.createElement("style").dataset) {
            ensureProtoTheme();
            ensureProtoSupplement(d);
        }
    } catch { /* theme only */ }
};

// ============================================================
// COACH / DRILLS VIEW (2026-12-15, live-sweep fix)
// ============================================================
//
// The screen behind the COACH menu entry. The backend existed
// (DrillService + ShotCoachService, /api/drills + /api/coach)
// with no UI entry at all, so neither was reachable.
//
//   * PRACTICE DRILLS: the three 2-minute drills on offer
//     (GET /api/drills), START one (POST /api/drills/start),
//     then report the counts the drill asks for and complete
//     it (POST /api/drills/:id/complete) for the server's
//     score. The counts are self-reported - that is the
//     backend's own contract (it scores what the client
//     reports), and the screen says so plainly instead of
//     dressing it up as measured play.
//   * YOUR DRILL HISTORY: the caller's own feed records
//     (GET /api/drills/feed - own records only, server-side).
//   * SHOT COACH: pick one of your own recorded matches
//     (GET /api/replays/mine) and read the coach lines for it
//     (GET /api/coach/:matchId) - no match id to type.
//
// ---- DISPLAY ONLY / NO MONEY ----
// Named fields only, never a payload dump: no hidden point,
// no wallet, no stake can render here whatever the server
// sends. A passing drill's Coins reward is the one figure
// shown, because the drill offer itself states it.

const STYLE_ID = "pool3d-coach-style";

const CSS = `
.p3d-coach {
    --co-lime: var(--arena-lime, #C6FF5A);
    --co-gold: var(--arena-gold, #F7D250);
    --co-text: var(--arena-text, #eef1e8);
    --co-dim: rgba(237, 239, 232, 0.52);
    --co-line: rgba(237, 239, 232, 0.08);
    --co-display: var(--arena-font-display, system-ui, sans-serif);
    --co-body: var(--arena-font-body, system-ui, sans-serif);
    background: rgba(6, 8, 10, 0.55);
}
.p3d-coach__card {
    width: min(640px, 96vw);
    max-width: calc(100vw - 24px);
    height: min(680px, 92vh);
    max-height: 92vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    text-align: left;
    padding: clamp(14px, 2vw, 24px);
    border-radius: 14px;
    background: rgba(20, 15, 12, 0.94);
    color: var(--co-text);
}
/* Step452E: Coach carries the dock; applyPageNavInset
   lifts the scrim bottom by the dock room, but the
   mobile card was height:100vh, so its last rows sat
   under the dock at scroll-end (TRY THE DRILL P).
   Inside the inset the card fills the lifted scrim. */
.p3d-coach.p3d-pagenav-inset .p3d-coach__card {
    height: 100%;
    max-height: 100%;
}
.p3d-coach__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 12px;
}
.p3d-coach__eyebrow {
    font-family: var(--co-body);
    font-size: 11px;
    letter-spacing: 0.18em;
    color: var(--co-dim);
}
.p3d-coach__title {
    font-family: var(--co-display);
    font-size: 32px;
    line-height: 1;
    letter-spacing: 0.02em;
}
.p3d-coach__body {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
    min-height: 0;
    padding-right: 4px;
}
.p3d-coach__section {
    font-family: var(--co-body);
    font-weight: 700;
    font-size: 13px;
    letter-spacing: 0.08em;
    margin: 16px 0 8px;
}
.p3d-coach__section:first-child { margin-top: 0; }
.p3d-coach__line {
    font-family: var(--co-body);
    font-size: 14px;
    line-height: 1.5;
}
.p3d-coach__dim { color: var(--co-dim); }
.p3d-coach__gold { color: var(--co-gold); }
.p3d-coach__row {
    display: flex;
    gap: 8px;
    margin-top: 10px;
    flex-wrap: wrap;
    align-items: center;
}
.p3d-coach__drill, .p3d-coach__match, .p3d-coach__coach {
    border: 1px solid var(--co-line);
    border-radius: 10px;
    padding: 10px 12px;
    margin-top: 8px;
    font-family: var(--co-body);
    font-size: 14px;
    line-height: 1.5;
}
.p3d-coach__coach { border-color: rgba(247, 210, 80, 0.4); }
.p3d-coach__drill-name {
    font-family: var(--co-display);
    font-size: 19px;
    letter-spacing: 0.03em;
}
.p3d-coach__field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-family: var(--co-body);
    font-size: 12px;
    color: var(--co-dim);
}
.p3d-coach__input {
    width: 92px;
    min-height: 44px;
    border-radius: 10px;
    border: 1px solid var(--co-line);
    background: rgba(237, 239, 232, 0.06);
    color: var(--co-text);
    font-family: var(--co-body);
    font-size: 15px;
    padding: 0 12px;
}
.p3d-coach__status {
    font-family: var(--co-body);
    font-size: 13px;
    min-height: 18px;
    margin-top: 10px;
    color: var(--co-dim);
}
.p3d-coach__status--bad { color: #ff7a7a; }
.p3d-coach__status--good { color: var(--co-lime); }
/* ===== Wave 26 B18: prototype Coach / Drills page. ===== */
.px.p3d-coach { background: rgba(2,3,2,0.74); color: #eef1e8;
    font-family: "Barlow", system-ui, sans-serif; }
.px.p3d-coach .p3d-coach__card {
    width: min(980px, 97vw); border: 0; border-radius: 0;
    clip-path: polygon(16px 0, 100% 0, 100% calc(100% - 16px),
        calc(100% - 16px) 100%, 0 100%, 0 16px);
    background: radial-gradient(70% 90% at 50% -30%,
        rgba(198,255,90,0.15), rgba(5,6,5,0) 62%), #070a07;
    box-shadow: inset 0 0 0 1px rgba(198,255,90,0.42);
}
.px.p3d-coach .p3d-coach__eyebrow {
    font: 700 12px/1 "Barlow Condensed", sans-serif;
    letter-spacing: 0.08em; text-transform: uppercase; color: #a9b2a2;
}
.px.p3d-coach .p3d-coach__title {
    font: 800 38px/1 "Barlow Condensed", sans-serif;
    text-transform: uppercase; letter-spacing: 0.03em;
}
.px.p3d-coach .p3d-btn {
    border: 0; border-radius: 0; min-height: 44px; padding: 0 18px;
    clip-path: polygon(8px 0, 100% 0, 100% calc(100% - 8px),
        calc(100% - 8px) 100%, 0 100%, 0 8px);
    background: rgba(198,255,90,0.09); color: #C6FF5A;
    box-shadow: inset 0 0 0 1px rgba(198,255,90,0.42);
    font: 800 17px/1 "Barlow Condensed", sans-serif;
    letter-spacing: 0.05em; text-transform: uppercase; cursor: pointer;
}
.px.p3d-coach .p3d-btn:hover { filter: brightness(1.12); }
.px.p3d-coach .p3d-btn[disabled] {
    background: #0d100c; color: #8b9486; box-shadow: none;
    cursor: not-allowed;
}
.px.p3d-coach .p3d-coach__section {
    display: flex; align-items: center; gap: 12px;
    font: 800 22px/1 "Barlow Condensed", sans-serif;
    letter-spacing: 0.03em; text-transform: uppercase;
}
.px.p3d-coach .p3d-coach__section::after {
    content: ""; flex: 1; height: 1px;
    background: rgba(237,239,232,0.16);
}
.px.p3d-coach .p3d-coach__drill,
.px.p3d-coach .p3d-coach__match,
.px.p3d-coach .p3d-coach__coach {
    border: 0; border-radius: 0;
    clip-path: polygon(10px 0, 100% 0, 100% calc(100% - 10px),
        calc(100% - 10px) 100%, 0 100%, 0 10px);
    background: linear-gradient(180deg, #161f16, #070a07);
    box-shadow: inset 0 0 0 1px rgba(237,239,232,0.16);
    padding: 16px;
}
.px.p3d-coach .p3d-coach__coach {
    box-shadow: inset 0 0 0 1px rgba(247,210,80,0.5);
}
.px.p3d-coach .p3d-coach__drill-name {
    font: 800 24px/1 "Barlow Condensed", sans-serif;
    text-transform: uppercase;
}
.px.p3d-coach .p3d-coach__input {
    border-radius: 2px; background: #070a07;
    border-color: rgba(237,239,232,0.16); color: #eef1e8;
}
.p3d-coach__segrow { display: flex; justify-content: space-between;
    align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 14px; }
.p3d-coach__lesson { display: grid; gap: 18px;
    grid-template-columns: 1.6fr 1fr; align-items: start; }
@media (max-width: 760px) {
    .p3d-coach__lesson { grid-template-columns: 1fr; }
}
.p3d-coach__diagram {
    position: relative; aspect-ratio: 1100 / 635; width: 100%;
    clip-path: polygon(12px 0, 100% 0, 100% calc(100% - 12px),
        calc(100% - 12px) 100%, 0 100%, 0 12px);
    background: radial-gradient(90% 90% at 50% 40%,
        rgba(198,255,90,0.14), rgba(5,6,5,0) 70%),
        linear-gradient(180deg, #175c33, #0d3d21);
    box-shadow: inset 0 0 0 14px rgba(20,26,18,0.9),
        inset 0 0 0 15px rgba(198,255,90,0.35);
    overflow: hidden;
}
/* Step430E cycle4: diagram labels overlapped each
   other at 420px wide (Cut/Pocket, Ghost/Contact).
   Smaller straight labels, positions spread below. */
.px .p3d-coach__diagram .lbl{font-size:11px;
 padding:2px 6px;white-space:nowrap;font-style:normal}
.p3d-coach__diagram svg { position: absolute; inset: 9% 7%;
    width: 86%; height: 82%; overflow: visible; }
.p3d-coach__dball {
    position: absolute; width: 4.2%; aspect-ratio: 1;
    transform: translate(-50%, -50%); border-radius: 50%;
    display: grid; place-items: center; color: #141414;
    font: 800 11px/1 "Barlow", sans-serif;
    box-shadow: 0 3px 6px rgba(0,0,0,0.55);
}
.p3d-coach__dball--fade { opacity: 0.45; }
.p3d-coach__drills-head {
    display: flex; align-items: center; gap: 16px; flex-wrap: wrap;
    padding: 16px; margin-bottom: 14px;
    clip-path: polygon(10px 0, 100% 0, 100% calc(100% - 10px),
        calc(100% - 10px) 100%, 0 100%, 0 10px);
    background: linear-gradient(180deg, #161f16, #070a07);
    box-shadow: inset 0 0 0 1px rgba(247,210,80,0.5);
}
.p3d-coach__drills-grid { display: grid; gap: 12px;
    grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); }
.p3d-coach__drills-grid .p3d-coach__drill { margin-top: 0; }
@media (max-width: 560px) {
    .p3d-coach__card {
        width: 100vw;
        max-width: 100vw;
        height: 100vh;
        max-height: 100vh;
        border-radius: 0;
        padding: 12px;
        padding-bottom: calc(16px + env(safe-area-inset-bottom));
    }
    @supports (max-height: 100dvh) {
        .p3d-coach__card { height: 100dvh; max-height: 100dvh; }
    }
    .p3d-coach__title { font-size: 28px; }
    .p3d-coach .p3d-btn { min-height: 44px; }
}
`;

function ensureStyle(doc) {
    ensureOverlayStyles(doc);
    if (doc.getElementById(STYLE_ID)) {
        return;
    }
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    doc.head.appendChild(style);
}

/** "long-pot" -> "LONG-POT DRILL". Pure. */
export function drillTitle(kind) {
    const name = typeof kind === "string" && kind !== ""
        ? kind.replace(/-/g, " ").toUpperCase()
        : "PRACTICE";
    return `${name} DRILL`;
}

/**
 * The counts each drill kind is scored on - the exact fields
 * DrillService's scorers read, nothing invented. Pure.
 */
export function drillFields(kind) {
    if (kind === "break") {
        return [
            { key: "attempts", label: "Breaks taken" },
            { key: "pots", label: "Balls potted on the break" }
        ];
    }
    if (kind === "safety") {
        return [
            { key: "attempts", label: "Safeties played" },
            { key: "successful", label: "Left no pot on" }
        ];
    }
    return [
        { key: "attempts", label: "Long pots tried" },
        { key: "pots", label: "Long pots made" },
        { key: "keptTurn", label: "Pots that kept your turn" }
    ];
}

/** One line for a completed drill's server score. Pure. */
export function drillResultText(result) {
    if (!result || !Number.isFinite(result.score)) {
        return "Drill scored.";
    }
    const verdict = result.passed ? "Passed" : "Not passed yet";
    return `${drillTitle(result.drill)} · score ` +
        `${result.score}/100 · ${verdict}`;
}

/** One line for an own drill-history record. Pure. */
export function feedLine(record) {
    const when = record && record.at
        ? new Date(record.at).toLocaleString([], {
            day: "numeric", month: "short",
            hour: "2-digit", minute: "2-digit"
        })
        : "";
    return `${drillTitle(record && record.drill)} · ` +
        `${record && Number.isFinite(record.score)
            ? record.score : "—"}/100 · ` +
        `${record && record.passed ? "passed" : "not passed"}` +
        (when ? ` · ${when}` : "");
}


export { matchLine };

export default class CoachDrillsView {

    /**
     * @param {object} options
     * @param {object} options.ws5Client - getDrills()/
     *   startDrill()/completeDrill()/getDrillFeed()/
     *   getMyReplays()/getCoach()
     * @param {Function} [options.onBack]
     * @param {Document} [options.document]
     * @param {Function} [options.now] - injectable clock (tests)
     */
    constructor(options = {}) {
        const {
            ws5Client = null,
            onBack = null,
            document: doc =
                (typeof document !== "undefined" ? document : null),
            now = () => Date.now()
        } = options;

        this.ws5Client = ws5Client;
        this.onBack = onBack;
        this.doc = doc;
        this.now = now;

        this.drills = null;
        this.feed = null;
        this.matches = null;
        this.activeDrill = null;
        this.lastResult = null;
        this.coach = null;
        this.coachMatchId = "";
        this.state = "idle";
        this.error = null;
        this._timer = null;
        this._inputs = {};

        this.element = null;

        if (this.doc) {
            this._build();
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

    _build() {
        ensureProto(this.doc);
        ensureStyle(this.doc);

        const el = (t, c, x) => this._el(t, c, x);

        this.element = el("div", "px p3d-scrim p3d-scrim--show p3d-coach");
        this.card = el("div", "p3d-panel p3d-coach__card");

        const head = el("div", "p3d-coach__head");
        const titles = el("div");
        const coachTitle = el("div", "p3d-coach__title",
            "Coach");
        // Step452E: page had no heading (Replays got one
        // Step436E); same role/level here.
        coachTitle.setAttribute?.("role", "heading");
        coachTitle.setAttribute?.("aria-level", "1");
        titles.append(
            el("div", "p3d-coach__eyebrow",
                "PRACTICE DRILLS · SHOT COACH"),
            coachTitle
        );

        this.backButton = el("button", "p3d-btn", "BACK TO LOBBY");
        this.backButton.type = "button";
        this.backButton.addEventListener("click", () =>
            this._goBack());
        // Step452E: Escape is Back here too (dead before,
        // unlike Settings/Replays/Admin), never while
        // typing in a count field, only while on screen.
        this.doc.addEventListener?.("keydown", (event) => {
            if (!event || event.key !== "Escape" ||
                typeof this.onBack !== "function") return;
            const tag = event.target?.tagName;
            if (tag === "INPUT" || tag === "TEXTAREA" ||
                tag === "SELECT" ||
                event.target?.isContentEditable) return;
            const elx = this.element;
            if (!elx || (typeof elx.getClientRects ===
                "function" &&
                elx.getClientRects().length === 0)) return;
            this._goBack();
        });

        head.append(titles, this.backButton);

        this.bodyEl = el("div", "p3d-coach__body");
        this.statusEl = el("div", "p3d-coach__status");
        this.statusEl.setAttribute?.("aria-live", "polite");

        this.card.append(head, this.bodyEl, this.statusEl);
        this.element.appendChild(this.card);

        this._render();
    }

    mount(parent) {
        if (parent && this.element) {
            parent.appendChild(this.element);
        }
        return this.element;
    }

    // Step452E: leaving stops the countdown interval (it
    // kept ticking the hidden page until time-up); the
    // drill itself is the server's and _render restarts
    // the clock on re-entry while it still runs.
    _goBack() {
        this._stopClock();
        if (typeof this.onBack === "function") {
            this.onBack();
        }
    }

    // Step452E: a re-render (start/complete/loadCoach)
    // destroyed the focused control and dropped focus
    // to BODY. Remember it by label; restore to its
    // replacement, or to COMPLETE DRILL when the
    // captured START DRILL is now disabled.
    _captureFocus() {
        try {
            const active = this.doc &&
                this.doc.activeElement;
            if (!active || !this.bodyEl ||
                typeof this.bodyEl.contains !== "function" ||
                !this.bodyEl.contains(active)) return null;
            const label = (active.textContent || "")
                .replace(/\s+/g, " ").trim();
            return label || null;
        } catch { return null; }
    }

    _restoreFocus(label) {
        if (!label || !this.bodyEl ||
            typeof this.bodyEl.querySelectorAll !==
                "function") return;
        const buttons = [...this.bodyEl
            .querySelectorAll("button")];
        const byLabel = (want) => buttons.find((b) =>
            !b.disabled &&
            (b.textContent || "").replace(/\s+/g, " ")
                .trim() === want);
        // Step453E: symmetric - COMPLETE DRILL re-render
        // dropped focus to BODY; land back on START DRILL.
        const target = byLabel(label) ||
            (label === "START DRILL"
                ? byLabel("COMPLETE DRILL")
                : label === "COMPLETE DRILL"
                    ? byLabel("START DRILL") : null);
        if (target && typeof target.focus === "function") {
            target.focus();
        }
    }

    _status(text, tone = "") {
        if (!this.statusEl) {
            return;
        }
        this.statusEl.textContent = text || "";
        this.statusEl.className = "p3d-coach__status" +
            (tone ? ` p3d-coach__status--${tone}` : "");
    }

    async _call(fn) {
        if (!this.ws5Client || typeof fn !== "function") {
            return { ok: false, reason: "NO_CLIENT" };
        }
        try {
            return await fn();
        } catch {
            return { ok: false, reason: "REQUEST_FAILED" };
        }
    }

    /**
     * Load-on-entry (the INVITE pattern): drills on offer, own
     * drill history and own recorded matches for the coach,
     * refetched every time the screen is opened. Never throws.
     */
    async load() {
        this.state = "loading";
        this._render();

        const [drills, feed, matches] = await Promise.all([
            this._call(() => this.ws5Client.getDrills()),
            this._call(() => this.ws5Client.getDrillFeed()),
            this._call(() => this.ws5Client.getMyReplays())
        ]);

        if (!drills || !drills.ok || !Array.isArray(drills.drills)) {
            this.state = "error";
            this.error = (drills && drills.reason) || "REQUEST_FAILED";
            this._status(
                `Coach could not be loaded: ${this.error}`, "bad");
            this._render();
            return { ok: false, reason: this.error };
        }

        this.drills = drills.drills;
        this.feed = feed && feed.ok && Array.isArray(feed.feed)
            ? feed.feed : [];
        this.matches = matches && matches.ok &&
            Array.isArray(matches.replays)
            ? matches.replays : [];
        this.state = "idle";
        this.error = null;
        this._status("", "");
        this._render();
        return { ok: true };
    }

    /** Same load-on-entry, under the name the other views use. */
    refresh() {
        return this.load();
    }

    /** Starts one drill; the 2-minute clock is the server's. */
    async startDrill(kind) {
        const result = await this._call(
            () => this.ws5Client.startDrill(kind));
        if (!result || !result.ok || !result.drill) {
            this._status(
                `Drill could not be started: ` +
                `${result && result.reason}`, "bad");
            return { ok: false, reason: result && result.reason };
        }
        this.activeDrill = result.drill;
        this.lastResult = null;
        this._startClock();
        this._status(
            `${drillTitle(kind)} started — 2 minutes. ` +
            "Play it, then report your counts below.", "good");
        this._render();
        return { ok: true };
    }

    /**
     * Completes the active drill with the reported counts.
     * Only the fields the drill is scored on are sent.
     */
    async completeDrill() {
        if (!this.activeDrill) {
            return { ok: false, reason: "NO_ACTIVE_DRILL" };
        }
        const results = {};
        for (const field of drillFields(this.activeDrill.kind)) {
            const input = this._inputs[field.key];
            const value = input
                ? Number.parseInt(input.value, 10)
                : NaN;
            results[field.key] =
                Number.isInteger(value) && value > 0 ? value : 0;
        }
        const drillId = this.activeDrill.drillId;
        const result = await this._call(
            () => this.ws5Client.completeDrill(drillId, results));
        if (!result || !result.ok) {
            this._status(
                `Drill could not be scored: ` +
                `${result && result.reason}`, "bad");
            return { ok: false, reason: result && result.reason };
        }
        this._stopClock();
        this.activeDrill = null;
        this.lastResult = result;
        this._status(drillResultText(result),
            result.passed ? "good" : "");
        // History just gained a record - pull it fresh.
        const feed = await this._call(
            () => this.ws5Client.getDrillFeed());
        if (feed && feed.ok && Array.isArray(feed.feed)) {
            this.feed = feed.feed;
        }
        this._render();
        return { ok: true };
    }

    /** The coach lines for one of the player's own matches. */
    async loadCoach(matchId) {
        const result = await this._call(
            () => this.ws5Client.getCoach(matchId));
        if (!result || !result.ok) {
            this._status(
                `Coach lines could not be loaded: ` +
                `${result && result.reason}`, "bad");
            return { ok: false, reason: result && result.reason };
        }
        this.coach = result;
        this.coachMatchId = matchId;
        this._render();
        return { ok: true };
    }

    _startClock() {
        this._stopClock();
        if (typeof setInterval !== "function") {
            return;
        }
        this._timer = setInterval(() => this._tickClock(), 500);
    }

    _stopClock() {
        if (this._timer !== null) {
            clearInterval(this._timer);
            this._timer = null;
        }
    }

    /** Updates only the countdown line - inputs keep their text. */
    _tickClock() {
        if (!this.activeDrill || !this.clockEl) {
            this._stopClock();
            return;
        }
        const leftMs = Math.max(0,
            (this.activeDrill.endsAt || 0) - this.now());
        const seconds = Math.ceil(leftMs / 1000);
        this.clockEl.textContent = leftMs > 0
            ? `Time left ${Math.floor(seconds / 60)}:` +
                `${String(seconds % 60).padStart(2, "0")}`
            : "Time up — report your counts to score the drill.";
        if (leftMs <= 0) {
            this._stopClock();
        }
    }

    /** Current pane content lands here. */
    _target() {
        return this._paneEl || this.bodyEl;
    }

    _selectPane(key) {
        this._pane = key;
        const toggleOn = (node, on) => {
            const base = String(node.className || "")
                .split(/\s+/).filter((c) => c && c !== "on");
            node.className = base.join(" ") + (on ? " on" : "");
        };
        if (this._segButtons) {
            for (const [k, button] of Object.entries(
                this._segButtons)) {
                toggleOn(button, k === key);
            }
        }
        if (this._panes) {
            for (const [k, pane] of Object.entries(this._panes)) {
                toggleOn(pane, k === key);
            }
        }
    }

    /** Best feed score for a drill kind, or null. */
    _bestScore(kind) {
        let best = null;
        for (const row of this.feed || []) {
            if (row && row.kind === kind &&
                Number.isFinite(row.score)) {
                best = best === null
                    ? row.score : Math.max(best, row.score);
            }
        }
        return best;
    }

    /**
     * Prototype drills header: passed count from the real
     * feed (the prototype star count, honestly sourced).
     */
    _drillsHead() {
        const el = (t, c, x) => this._el(t, c, x);
        const drills = this.drills || [];
        const passed = drills.filter((d) => {
            const best = this._bestScore(d.kind);
            return best !== null &&
                Number.isFinite(d.passScore) &&
                best >= d.passScore;
        }).length;
        const head = el("div", "cut p3d-coach__drills-head");
        const words = el("span", "c");
        words.appendChild(el("span", "h",
            `${passed} of ${drills.length} drills passed`));
        words.appendChild(el("span", "t m",
            "Pass a drill by reaching its pass score."));
        head.appendChild(words);
        if (drills.length > 0) {
            const bar = el("div", "br g");
            const fill = el("i", null);
            if (fill.style) {
                fill.style.width = Math.round(
                    (passed / drills.length) * 100) + "%";
            }
            bar.appendChild(fill);
            head.appendChild(bar);
        }
        const coachButton = el("button", "b q", "Coach");
        coachButton.type = "button";
        coachButton.addEventListener("click", () =>
            this._selectPane("cut"));
        head.appendChild(coachButton);
        this._target().appendChild(head);
    }

    /**
     * Prototype B18 lesson pane: schematic diagram with
     * labels, the three tips, and the drill card (which
     * opens the real Drills pane - progress is the feed's).
     */
    _renderLesson(pane, kind) {

        const el = (t, c, x) => this._el(t, c, x);
        const cut = kind === "cut";
        const grid = el("div", "p3d-coach__lesson");

        const left = el("div", "c");
        const diagram = el("div", "p3d-coach__diagram");
        const svgNs = "http://www.w3.org/2000/svg";
        const svg = this.doc.createElementNS
            ? this.doc.createElementNS(svgNs, "svg")
            : el("svg", null);
        svg.setAttribute?.("viewBox", "0 0 1000 520");
        const line = (x1, y1, x2, y2, stroke, dash) => {
            const node = this.doc.createElementNS
                ? this.doc.createElementNS(svgNs, "line")
                : el("line", null);
            node.setAttribute?.("x1", x1);
            node.setAttribute?.("y1", y1);
            node.setAttribute?.("x2", x2);
            node.setAttribute?.("y2", y2);
            node.setAttribute?.("stroke", stroke);
            node.setAttribute?.("stroke-width", "4");
            node.setAttribute?.("stroke-linecap", "round");
            if (dash) {
                node.setAttribute?.("stroke-dasharray", dash);
            }
            svg.appendChild(node);
        };
        const ghostRing = (cx, cy) => {
            const node = this.doc.createElementNS
                ? this.doc.createElementNS(svgNs, "circle")
                : el("circle", null);
            node.setAttribute?.("cx", cx);
            node.setAttribute?.("cy", cy);
            node.setAttribute?.("r", "24");
            node.setAttribute?.("fill", "none");
            node.setAttribute?.("stroke", "#F7D250");
            node.setAttribute?.("stroke-width", "3");
            node.setAttribute?.("stroke-dasharray", "6 5");
            svg.appendChild(node);
        };
        const ball = (leftPct, topPct, text, bg, fade) => {
            const node = el("div",
                "p3d-coach__dball" +
                (fade ? " p3d-coach__dball--fade" : ""), text);
            if (node.style) {
                node.style.left = leftPct + "%";
                node.style.top = topPct + "%";
                node.style.background = bg;
            }
            diagram.appendChild(node);
        };
        const label = (leftPct, topPct, text) => {
            const node = el("span", "lbl", text);
            if (node.style) {
                node.style.left = leftPct + "%";
                node.style.top = topPct + "%";
            }
            diagram.appendChild(node);
        };

        if (cut) {
            line(180, 400, 560, 250, "#eef1e8", "10 8");
            line(560, 250, 880, 110, "#C6FF5A", "10 8");
            line(560, 250, 700, 420, "rgba(237,239,232,0.4)",
                "4 8");
            ghostRing(560, 250);
            ball(18, 77, "", "#f2efe4", false);
            ball(62, 42, "3", "#d6362b", false);
            ball(70, 81, "", "#f2efe4", true);
            label(30, 46, "Cue ball path");
            label(56, 15, "Cut about 40°");
            label(42, 68, "Ghost ball");
            label(76, 74, "Contact point");
            label(85, 34, "Pocket line");
        } else {
            line(200, 420, 520, 180, "#eef1e8", "10 8");
            line(560, 150, 700, 60, "#C6FF5A", "10 8");
            line(520, 520, 880, 60, "rgba(247,210,80,0.55)",
                "4 8");
            ghostRing(520, 180);
            ball(20, 81, "", "#f2efe4", false);
            ball(56, 29, "8", "#141414", false);
            label(42, 52, "Ghost ball");
            label(64, 14, "Bank point");
            label(30, 88,
                "Aim at mirrored pocket");
            label(84, 34, "Into the corner");
        }
        diagram.appendChild(svg);
        left.appendChild(diagram);
        left.appendChild(el("p", "note",
            "Shot diagram. White: cue ball path. Lime: " +
            "object ball path. Gold: reference points."));
        grid.appendChild(left);

        const right = el("div", "c");
        right.appendChild(el("div", "p3d-coach__section",
            cut ? "Cut shots" : "Bank shots"));
        const tips = cut
            ? [
                "Aim the centre of the cue ball at the centre " +
                    "of the ghost ball. Never aim at the " +
                    "contact point.",
                "A stun shot sends the cue ball off at 90° " +
                    "to the object ball's line. Use it to " +
                    "kill position drift.",
                "Slow cuts go thick, fast cuts go thin. " +
                    "Below half power, aim a touch thinner " +
                    "than the picture says."
            ]
            : [
                "Mirror the pocket through the rail and aim " +
                    "at the reflection. The bank point is " +
                    "halfway there.",
                "Firm banks come off shorter, soft banks " +
                    "longer. Pick a speed and stay with it " +
                    "while you learn.",
                "Running side spin opens the angle. Stay " +
                    "centre ball until the plain bank is " +
                    "automatic."
            ];
        tips.forEach((tip, index) => {
            const row = el("div", "step");
            row.append(
                el("span", "n", String(index + 1)),
                el("span", null, tip));
            right.appendChild(row);
        });

        right.appendChild(el("div", "p3d-coach__section",
            "Drill for this lesson"));
        const card = el("div", "cut on");
        const related = (this.drills || []).find((d) =>
            d && (cut
                ? /pot|cut/i.test(String(d.kind))
                : /bank|rail/i.test(String(d.kind))));
        card.appendChild(el("span", "h",
            related ? drillTitle(related.kind)
                : (cut ? "Thin cut" : "Bank to side")));
        const best = related ? this._bestScore(related.kind)
            : null;
        card.appendChild(el("span", "t m",
            best === null
                ? "No score yet - your first run sets it."
                : `Your best: ${best} / 100`));
        if (best !== null) {
            const bar = el("div", "br");
            const fill = el("i", null);
            if (fill.style) {
                fill.style.width =
                    Math.min(100, best) + "%";
            }
            bar.appendChild(fill);
            card.appendChild(bar);
        }
        const tryButton = el("button", "b l",
            "Try the drill");
        tryButton.type = "button";
        tryButton.addEventListener("click", () =>
            this._selectPane("drills"));
        card.appendChild(tryButton);
        right.appendChild(card);
        grid.appendChild(right);

        pane.appendChild(grid);

    }

    _render() {
        if (!this.bodyEl) {
            return;
        }
        const focusLabel = this._captureFocus();
        const el = (t, c, x) => this._el(t, c, x);
        this.bodyEl.replaceChildren();
        this._paneEl = null;
        this._inputs = {};
        this.clockEl = null;

        if (this.state === "loading") {
            this._target().appendChild(
                el("div", "p3d-coach__line p3d-coach__dim",
                    "Loading your drills and coach…"));
            return;
        }

        if (this.state === "error" || !this.drills) {
            this._target().appendChild(
                el("div", "p3d-coach__line p3d-coach__dim",
                    this.state === "error"
                        ? "Coach could not be loaded. " +
                            "Check your connection and reopen it."
                        : "Open COACH from the menu to load your " +
                            "drills and shot coach."));
            return;
        }

        // Prototype segmented panes; every pane stays in the
        // DOM, only the selected one shows.
        const segRow = el("div", "p3d-coach__segrow");
        const seg = el("div", "sg");
        this._segButtons = {};
        this._panes = {};
        for (const [key, label] of [
            ["cut", "Cut shots"],
            ["bank", "Bank shots"],
            ["drills", "Drills"],
            ["coach", "Shot coach"]
        ]) {
            const button = el("button", "p3d-coach__segbtn", label);
            button.type = "button";
            button.addEventListener("click", () =>
                this._selectPane(key));
            this._segButtons[key] = button;
            seg.appendChild(button);
            this._panes[key] = el("div", "pn");
        }
        const allDrills = el("button", "b q", "All drills");
        allDrills.type = "button";
        allDrills.addEventListener("click", () =>
            this._selectPane("drills"));
        segRow.append(seg, allDrills);
        this.bodyEl.appendChild(segRow);
        this.bodyEl.append(
            this._panes.cut, this._panes.bank,
            this._panes.drills, this._panes.coach);
        this._renderLesson(this._panes.cut, "cut");
        this._renderLesson(this._panes.bank, "bank");
        this._selectPane(this.activeDrill
            ? "drills"
            : (this._pane || "cut"));

        // ---- practice drills ----
        this._paneEl = this._panes.drills;
        this._drillsHead();
        this._target().appendChild(
            el("div", "p3d-coach__section", "PRACTICE DRILLS"));
        this._target().appendChild(
            el("div", "p3d-coach__line p3d-coach__dim",
                "Two minutes each, no opponent, no stake. " +
                "Play the drill, then report your counts — " +
                "the server scores what you report."));

        const drillsGrid = el("div", "p3d-coach__drills-grid");
        for (const drill of this.drills) {
            const node = el("div", "cut p3d-coach__drill");
            node.appendChild(
                el("div", "p3d-coach__drill-name",
                    drillTitle(drill.kind)));
            if (drill.description) {
                node.appendChild(
                    el("div", "p3d-coach__line", drill.description));
            }
            const minutes = Number.isFinite(drill.durationMs)
                ? Math.round(drill.durationMs / 60000) : 2;
            node.appendChild(
                el("div", "p3d-coach__line p3d-coach__dim",
                    `${minutes} minutes · pass at ` +
                    `${drill.passScore ?? 60}/100`));
            const row = el("div", "p3d-coach__row");
            const start = el("button", "p3d-btn", "START DRILL");
            start.type = "button";
            start.disabled = Boolean(this.activeDrill);
            start.addEventListener("click", () =>
                this.startDrill(drill.kind));
            row.appendChild(start);
            // Prototype progress: your best score so far.
            const best = this._bestScore(drill.kind);
            node.appendChild(el("div",
                "p3d-coach__line p3d-coach__dim",
                best === null
                    ? "No score yet"
                    : `Your best: ${best} / 100`));
            if (best !== null) {
                const bar = el("div", "br");
                const fill = el("i", null);
                if (fill.style) {
                    fill.style.width =
                        Math.min(100, best) + "%";
                }
                bar.appendChild(fill);
                node.appendChild(bar);
            }
            node.appendChild(row);
            drillsGrid.appendChild(node);
        }
        this._target().appendChild(drillsGrid);

        // ---- the active drill ----
        if (this.activeDrill) {
            this._target().appendChild(
                el("div", "p3d-coach__section",
                    `${drillTitle(this.activeDrill.kind)} · RUNNING`));
            this.clockEl = el("div",
                "p3d-coach__line p3d-coach__gold", "");
            this._target().appendChild(this.clockEl);
            this._tickClock();
            // Step452E: re-entry after Back stopped the
            // interval - restart it while time remains
            // (a frozen countdown is a lying clock).
            if (this._timer === null &&
                (this.activeDrill.endsAt || 0) >
                    this.now()) {
                this._startClock();
            }
            const form = el("div", "p3d-coach__row");
            for (const field of drillFields(this.activeDrill.kind)) {
                const label = el("label", "p3d-coach__field",
                    field.label);
                const input = el("input", "p3d-coach__input");
                input.type = "number";
                input.min = "0";
                input.value = "0";
                input.setAttribute?.("aria-label", field.label);
                label.appendChild(input);
                form.appendChild(label);
                this._inputs[field.key] = input;
            }
            this._target().appendChild(form);
            const row = el("div", "p3d-coach__row");
            const complete = el("button", "p3d-btn",
                "COMPLETE DRILL");
            complete.type = "button";
            complete.addEventListener("click", () =>
                this.completeDrill());
            row.appendChild(complete);
            this._target().appendChild(row);
        }

        if (this.lastResult) {
            this._target().appendChild(
                el("div", "p3d-coach__section", "LAST DRILL"));
            this._target().appendChild(
                el("div", "p3d-coach__line",
                    drillResultText(this.lastResult)));
        }

        // ---- own drill history ----
        this._target().appendChild(
            el("div", "p3d-coach__section", "YOUR DRILL HISTORY"));
        const feed = Array.isArray(this.feed) ? this.feed : [];
        if (feed.length === 0) {
            this._target().appendChild(
                el("div", "p3d-coach__line p3d-coach__dim",
                    "No drills yet — your scores will land here."));
        } else {
            for (const record of [...feed].reverse().slice(0, 10)) {
                this._target().appendChild(
                    el("div", "p3d-coach__line", feedLine(record)));
            }
        }

        // ---- shot coach ----
        this._paneEl = this._panes.coach;
        this._target().appendChild(
            el("div", "p3d-coach__section", "SHOT COACH"));
        this._target().appendChild(
            el("div", "p3d-coach__line p3d-coach__dim",
                "Pick one of your matches: the coach shows the " +
                "missed shots you most should have made, with " +
                "the line to aim next time."));
        const matches = Array.isArray(this.matches)
            ? this.matches : [];
        if (matches.length === 0) {
            this._target().appendChild(
                el("div", "p3d-coach__line p3d-coach__dim",
                    "No recorded matches yet — finish a match " +
                    "and its coach lines will be here."));
        } else {
            for (const summary of matches) {
                const node = el("div", "p3d-coach__match");
                node.appendChild(
                    el("div", "p3d-coach__line", matchLine(summary)));
                const row = el("div", "p3d-coach__row");
                const coachButton = el("button", "p3d-btn",
                    "COACH THIS MATCH");
                coachButton.type = "button";
                coachButton.addEventListener("click", () =>
                    this.loadCoach(summary.matchId));
                row.appendChild(coachButton);
                node.appendChild(row);
                this._target().appendChild(node);
            }
        }

        if (this.coach) {
            const lines = Array.isArray(this.coach.shots)
                ? this.coach.shots : [];
            this._target().appendChild(
                el("div", "p3d-coach__section", "COACH LINES"));
            this._target().appendChild(
                el("div", "p3d-coach__line p3d-coach__dim",
                    `${this.coach.missed ?? lines.length} missed shot` +
                    `${(this.coach.missed ?? 0) === 1 ? "" : "s"}` +
                    (this.coach.skippedNoTable
                        ? ` · ${this.coach.skippedNoTable} without a recorded table`
                        : "")));
            if (lines.length === 0) {
                this._target().appendChild(
                    el("div", "p3d-coach__line",
                        "No missed shots with a line in this " +
                        "match — either you potted everything, " +
                        "or the shots have no recorded table."));
            } else {
                for (const line of lines) {
                    const card = el("div", "p3d-coach__coach");
                    card.appendChild(el("div", "",
                        coachLineText(line)));
                    const diagram =
                        buildCoachDiagram(this.doc, line);
                    if (diagram) {
                        card.appendChild(diagram);
                    }
                    this._target().appendChild(card);
                }
            }
        }
        this._restoreFocus(focusLabel);
    }

}

import { ensureOverlayStyles } from "./overlayPrimitive.js";
import { matchSummaryLine as matchLine } from "./ReplaysView.js";
import {
    buildCoachDiagram, coachLineText
} from "./coachDiagram.js";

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
    --co-text: var(--arena-text, #EDEFE8);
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
.p3d-coach__status--bad { color: #ff8a7a; }
.p3d-coach__status--good { color: var(--co-lime); }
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
    const reward = Number.isFinite(result.rewardCoins) &&
        result.rewardCoins > 0
        ? ` · +${result.rewardCoins} Coins`
        : "";
    return `${drillTitle(result.drill)} · score ` +
        `${result.score}/100 · ${verdict}${reward}`;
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
        ensureStyle(this.doc);

        const el = (t, c, x) => this._el(t, c, x);

        this.element = el("div", "p3d-scrim p3d-scrim--show p3d-coach");
        this.card = el("div", "p3d-panel p3d-coach__card");

        const head = el("div", "p3d-coach__head");
        const titles = el("div");
        titles.append(
            el("div", "p3d-coach__eyebrow",
                "PRACTICE DRILLS · SHOT COACH"),
            el("div", "p3d-coach__title", "COACH")
        );

        this.backButton = el("button", "p3d-btn", "BACK TO LOBBY");
        this.backButton.type = "button";
        this.backButton.addEventListener("click", () => {
            if (typeof this.onBack === "function") {
                this.onBack();
            }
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

    _render() {
        if (!this.bodyEl) {
            return;
        }
        const el = (t, c, x) => this._el(t, c, x);
        this.bodyEl.replaceChildren();
        this._inputs = {};
        this.clockEl = null;

        if (this.state === "loading") {
            this.bodyEl.appendChild(
                el("div", "p3d-coach__line p3d-coach__dim",
                    "Loading your drills and coach…"));
            return;
        }

        if (this.state === "error" || !this.drills) {
            this.bodyEl.appendChild(
                el("div", "p3d-coach__line p3d-coach__dim",
                    this.state === "error"
                        ? "Coach could not be loaded. " +
                            "Check your connection and reopen it."
                        : "Open COACH from the menu to load your " +
                            "drills and shot coach."));
            return;
        }

        // ---- practice drills ----
        this.bodyEl.appendChild(
            el("div", "p3d-coach__section", "PRACTICE DRILLS"));
        this.bodyEl.appendChild(
            el("div", "p3d-coach__line p3d-coach__dim",
                "Two minutes each, no opponent, no stake. " +
                "Play the drill, then report your counts — " +
                "the server scores what you report."));

        for (const drill of this.drills) {
            const node = el("div", "p3d-coach__drill");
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
                    `${drill.passScore ?? 60}/100` +
                    (Number.isFinite(drill.passRewardCoins)
                        ? ` · +${drill.passRewardCoins} Coins on a pass`
                        : "")));
            const row = el("div", "p3d-coach__row");
            const start = el("button", "p3d-btn", "START DRILL");
            start.type = "button";
            start.disabled = Boolean(this.activeDrill);
            start.addEventListener("click", () =>
                this.startDrill(drill.kind));
            row.appendChild(start);
            node.appendChild(row);
            this.bodyEl.appendChild(node);
        }

        // ---- the active drill ----
        if (this.activeDrill) {
            this.bodyEl.appendChild(
                el("div", "p3d-coach__section",
                    `${drillTitle(this.activeDrill.kind)} · RUNNING`));
            this.clockEl = el("div",
                "p3d-coach__line p3d-coach__gold", "");
            this.bodyEl.appendChild(this.clockEl);
            this._tickClock();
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
            this.bodyEl.appendChild(form);
            const row = el("div", "p3d-coach__row");
            const complete = el("button", "p3d-btn",
                "COMPLETE DRILL");
            complete.type = "button";
            complete.addEventListener("click", () =>
                this.completeDrill());
            row.appendChild(complete);
            this.bodyEl.appendChild(row);
        }

        if (this.lastResult) {
            this.bodyEl.appendChild(
                el("div", "p3d-coach__section", "LAST DRILL"));
            this.bodyEl.appendChild(
                el("div", "p3d-coach__line",
                    drillResultText(this.lastResult)));
        }

        // ---- own drill history ----
        this.bodyEl.appendChild(
            el("div", "p3d-coach__section", "YOUR DRILL HISTORY"));
        const feed = Array.isArray(this.feed) ? this.feed : [];
        if (feed.length === 0) {
            this.bodyEl.appendChild(
                el("div", "p3d-coach__line p3d-coach__dim",
                    "No drills yet — your scores will land here."));
        } else {
            for (const record of [...feed].reverse().slice(0, 10)) {
                this.bodyEl.appendChild(
                    el("div", "p3d-coach__line", feedLine(record)));
            }
        }

        // ---- shot coach ----
        this.bodyEl.appendChild(
            el("div", "p3d-coach__section", "SHOT COACH"));
        this.bodyEl.appendChild(
            el("div", "p3d-coach__line p3d-coach__dim",
                "Pick one of your matches: the coach shows the " +
                "missed shots you most should have made, with " +
                "the line to aim next time."));
        const matches = Array.isArray(this.matches)
            ? this.matches : [];
        if (matches.length === 0) {
            this.bodyEl.appendChild(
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
                this.bodyEl.appendChild(node);
            }
        }

        if (this.coach) {
            const lines = Array.isArray(this.coach.shots)
                ? this.coach.shots : [];
            this.bodyEl.appendChild(
                el("div", "p3d-coach__section", "COACH LINES"));
            this.bodyEl.appendChild(
                el("div", "p3d-coach__line p3d-coach__dim",
                    `${this.coach.missed ?? lines.length} missed shot` +
                    `${(this.coach.missed ?? 0) === 1 ? "" : "s"}` +
                    (this.coach.skippedNoTable
                        ? ` · ${this.coach.skippedNoTable} without a recorded table`
                        : "")));
            if (lines.length === 0) {
                this.bodyEl.appendChild(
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
                    this.bodyEl.appendChild(card);
                }
            }
        }
    }

}

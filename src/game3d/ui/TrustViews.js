// ============================================================
// TRUST AND COMING BACK (Step 213, design artboards 90-103)
// ============================================================
//
// The dedicated screens behind Profile and Settings:
//
//   MatchHistoryView   every finished match, paged from
//                      ProfileClient.getHistory(limit, offset)
//   YourGameView       the player's own aggregates from
//                      ProfileClient.getYourGame()
//   ReportProblemView  general problem reports through
//                      SupportClient (src/network/SupportClient.js)
//   HelpView           honest links to the pages that exist
//   AddToHomeView      the install page, reusing InstallPrompt
//   ReconnectOverlay   self / opponent reconnecting card
//
// ---- HONESTY RULES (the same as every other view) ----
// Every number is the server's, shown as sent. Nothing is
// derived, totalled or predicted here: a null win rate is a
// dash, an empty history says so, a failed load says so and
// offers a retry. Opponent names are shown exactly as the
// server sent them (already masked in match context); this
// file never unmasks, and user text only ever reaches the
// page through textContent. No support hours, response
// times or counters are claimed anywhere on these screens.
//
// Chrome is the prototype page (protoPage): back, title,
// Demo tag, wallet pill, .pbd scrolling body - portrait,
// landscape and PC all ride the .px fit scaling.

import {
    pel, setVar, protoPage, protoSec, protoTag, protoEmpty,
    protoButton, protoIcon, clearNode
} from "./protoPage.js";
import { ensureProtoTheme, watchProtoFit } from "./protoTheme.js";
import {
    INSTALL_COPY, runningAsApp, isAppleMobile
} from "./InstallPrompt.js";
import { formatUsdt } from "../../shared/money.js";

const STYLE_ID = "p3d-trust-style";

// Supplements over the .px sheet: 44px touch targets for this
// file's own controls (the prototype buttons shrink below
// that at landscape fit sizes), form chips, recent-form
// squares and the reconnect card. Colours are the theme's.
const CSS = `
.px .p3d-trust__btn { min-height: 44px; }
.px .p3d-trust__row { min-height: 44px; width: 100%;
  text-align: left; }
.px button.p3d-trust__row { cursor: pointer; }
.px .p3d-trust__chips { display: flex; flex-wrap: wrap;
  gap: .5em; }
.px .p3d-trust__chip { --c:.5em; min-height: 44px;
  padding: 0 1.1em; font: 800 1.45em/1 var(--fc);
  letter-spacing: .05em; text-transform: uppercase;
  color: var(--mu); }
.px .p3d-trust__chip.on { --k: var(--li);
  --f: linear-gradient(180deg,#263a18,#10160c);
  color: var(--li); }
.px .p3d-trust__textarea { min-height: 44px; height: 8em;
  width: 100%; }
.px .p3d-trust__counter { text-align: right; }
.px .p3d-trust__form { display: flex; gap: .4em;
  flex-wrap: wrap; }
.px .p3d-trust__form-chip { width: 2.6em; height: 2.6em;
  display: grid; place-items: center;
  font: 900 1.5em/1 var(--fc);
  clip-path: polygon(.5em 0,100% 0,100% calc(100% - .5em),
    calc(100% - .5em) 100%,0 100%,0 .5em); }
.px .p3d-trust__form-chip--w { background: var(--li);
  color: var(--ink); }
.px .p3d-trust__form-chip--l {
  background: rgba(237,239,232,.12); color: var(--mu); }
.px .p3d-trust__report-msg { overflow-wrap: anywhere;
  white-space: pre-wrap; }
.px .p3d-trust__match-id { overflow-wrap: anywhere; }
/* Page roots carry .px themselves, so the theme's
   descendant .ly rules do not reach them; each proto page
   positions its own root (Clubs/Friends pattern). */
.px.ly.pg.p3d-trust-page { position: absolute; inset: 0;
  display: flex; flex-direction: column; }
.px.ly.ov.p3d-trust-reconnect { position: absolute;
  inset: 0; display: flex; align-items: center;
  justify-content: center; background: rgba(2,3,2,.74);
  z-index: 9600; }
.px.P.ly.ov.p3d-trust-reconnect { align-items: flex-end; }
.px.p3d-trust-reconnect .dlg { text-align: center;
  align-items: center; }
.px .p3d-trust__countdown { font: 900 4.6em/1 var(--fc);
  color: var(--li); letter-spacing: .04em; }
.px .p3d-trust__hero { align-items: center;
  text-align: center; }
.px .p3d-trust__hero .i { --s: 7em; }
.px .p3d-trust__steps { display: flex;
  flex-direction: column; gap: .9em; }
.px .p3d-trust__day { margin-top: .6em; }
.px .p3d-trust__detail { border: 1px solid var(--li); }
.px .p3d-trust__delta { font-size: 1.15em; }
.px .p3d-trust__faq-a { padding: .2em .2em .8em; }
.px.P.p3d-trust-add-home .pbd { justify-content: flex-end; }
.px.P.p3d-trust-add-home .p3d-trust__hero {
  border-bottom: 3px solid var(--li); }
/* Opponent reconnecting: gold banner over the table,
   table stays visible (no dim). Self: full overlay. */
.px.P.ly.ov.p3d-trust-reconnect--opponent,
.px.ly.ov.p3d-trust-reconnect--opponent {
  background: transparent; align-items: flex-start;
  justify-content: center; pointer-events: none;
  padding-top: max(10px, env(safe-area-inset-top)); }
.px.p3d-trust-reconnect--opponent .dlg {
  background: linear-gradient(180deg,#3a2f10,#171204);
  border: 1px solid #F3C649; color: #F3C649;
  width: min(92%, 44em); padding: 1em 1.4em; }
.px.p3d-trust-reconnect--opponent .p3d-trust__countdown {
  color: #F3C649; font-size: 2.6em; }
@media (prefers-reduced-motion: reduce) {
  .px.p3d-trust-page *, .px.p3d-trust-reconnect * {
    transition: none !important;
    animation: none !important; } }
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

/** "24 Aug 2026" - short, local, never a raw timestamp. */
export function formatPlayedDate(value) {
    if (!value) return "";
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleDateString(undefined, {
        day: "numeric", month: "short", year: "numeric"
    });
}

const signed = (n) =>
    Number.isFinite(n) ? (n > 0 ? `+${n}` : String(n)) : "—";

const numOrDash = (n) =>
    Number.isFinite(n) ? String(n) : "—";

/**
 * Shared page plumbing: protoPage chrome, mount, balances.
 * Subclasses fill this.bodyEl; refresh() is theirs.
 */
class TrustPage {

    constructor({ doc, title, onBack, onWallet }) {
        this.doc = doc;
        this.onBack = onBack;
        this.element = null;
        this.bodyEl = null;
        this.backButton = null;
        if (!doc) return;
        ensureStyle(doc);
        this._page = protoPage(doc, {
            title,
            onBack: () => {
                if (typeof this.onBack === "function") {
                    this.onBack();
                }
            },
            onWallet: typeof onWallet === "function"
                ? onWallet : null
        });
        this.element = this._page.root;
        this.element.className += " p3d-trust-page";
        this.backButton = this._page.backButton;
        this.bodyEl = this._page.body;
    }

    mount(parent) {
        if (parent && this.element) {
            parent.appendChild(this.element);
        }
        return this.element;
    }

    /** Wallet pill figures from the shell (server text). */
    setBalances(balances = {}) {
        if (this._page) this._page.setBalances(balances);
    }

    _el(tag, className, text) {
        return pel(this.doc, tag, className, text);
    }

    _clear() {
        clearNode(this.bodyEl);
    }

    _empty(icon, title, sub, button = null) {
        return protoEmpty(this.doc, icon, title, sub, button);
    }

    _retryButton(label, onClick) {
        const b = protoButton(this.doc, label,
            "s l p3d-trust__btn", onClick);
        return b;
    }

}

// ============================================================
// MATCH HISTORY
// ============================================================

export const HISTORY_PAGE_SIZE = 20;

/** Day heading for a played-at value: Today/Yesterday/date. */
export function dayLabel(value, now = new Date()) {
    if (!value) return "";
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return "";
    const start = (x) => new Date(x.getFullYear(),
        x.getMonth(), x.getDate()).getTime();
    const diff = Math.round((start(now) - start(d)) / 86400000);
    if (diff === 0) return "Today";
    if (diff === 1) return "Yesterday";
    return formatPlayedDate(value);
}

export class MatchHistoryView extends TrustPage {

    /**
     * @param {object} options
     * @param {object} [options.profileClient] - getHistory(limit, offset)
     * @param {Function} [options.onBack]
     * @param {Function} [options.onWallet]
     * @param {Document} [options.document]
     */
    constructor(options = {}) {
        const {
            profileClient = null,
            onBack = null,
            onWallet = null,
            onReplay = null,
            onReport = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;
        super({ doc, title: "Match history", onBack, onWallet });
        this.profileClient = profileClient;
        this.onReplay = onReplay;
        this.onReport = onReport;
        this.selectedMatchId = null;
        // "idle" | "loading" | "ready" | "error"
        this.state = "idle";
        this.rows = [];
        this.total = null;
        this.hasMore = false;
        this.offset = 0;
        this.loadingMore = false;
        this.loadMoreError = "";
        this._pending = null;
        if (this.element) {
            this.element.className += " p3d-trust-history";
            this._render();
        }
    }

    /** First page, fresh. Concurrent calls share one promise. */
    refresh() {
        if (this._pending) return this._pending;
        this.state = "loading";
        this.rows = [];
        this.total = null;
        this.hasMore = false;
        this.offset = 0;
        this.loadMoreError = "";
        this._render();
        this._pending = this._loadPage(0, false)
            .finally(() => { this._pending = null; });
        return this._pending;
    }

    /** Next page, appended. A no-op without hasMore. */
    loadMore() {
        if (this._pending || this.loadingMore || !this.hasMore) {
            return Promise.resolve(null);
        }
        this.loadingMore = true;
        this.loadMoreError = "";
        this._render();
        this._pending = this._loadPage(this.offset, true)
            .finally(() => {
                this._pending = null;
                this.loadingMore = false;
                this._render();
            });
        return this._pending;
    }

    async _loadPage(offset, append) {

        const client = this.profileClient;
        let result = null;
        try {
            result = client &&
                typeof client.getHistory === "function"
                ? await client.getHistory(
                    HISTORY_PAGE_SIZE, offset)
                : null;
        } catch {
            result = null;
        }

        if (!result || result.ok !== true ||
            !Array.isArray(result.history)) {
            if (append) {
                // The rows already on screen stay; only the
                // next page failed, and the button can retry.
                this.loadMoreError =
                    "Couldn't load more matches. Try again.";
            } else {
                this.state = "error";
            }
            this._render();
            return null;
        }

        const page = result.history;
        this.rows = append ? this.rows.concat(page) : page;
        this.total = Number.isFinite(result.total)
            ? result.total : null;
        // hasMore is the server's word. Without it (an older
        // payload), a full page is the only honest hint that
        // another page may exist.
        this.hasMore = typeof result.hasMore === "boolean"
            ? result.hasMore
            : page.length >= HISTORY_PAGE_SIZE;
        this.offset = Number.isFinite(result.offset)
            ? result.offset + page.length
            : offset + page.length;
        this.state = "ready";
        this._render();
        return result;

    }

    _render() {
        if (!this.bodyEl) return;
        this._clear();
        const el = (t, c, x) => this._el(t, c, x);

        if (this.state === "loading" || this.state === "idle") {
            this.bodyEl.appendChild(
                el("div", "emp p3d-trust__loading",
                    "Loading your matches…"));
            return;
        }

        if (this.state === "error") {
            const box = this._empty("cueball",
                "Couldn't load your matches.",
                "Check your connection and try again.",
                this._retryButton("Retry",
                    () => this.refresh()));
            box.className += " p3d-trust__error";
            this.bodyEl.appendChild(box);
            return;
        }

        if (!this.rows.length) {
            const box = this._empty("cueball",
                "No matches yet",
                "Play your first match to build your record.");
            box.className += " p3d-trust__empty";
            this.bodyEl.appendChild(box);
            return;
        }

        const head = el("div", "r sb");
        head.appendChild(el("span", "lb",
            this.total !== null
                ? `${this.rows.length} of ${this.total} matches`
                : `${this.rows.length} matches`));
        this.bodyEl.appendChild(head);

        const list = el("div", "lst p3d-trust__list");
        let lastDay = null;
        for (const match of this.rows) {
            const day = dayLabel(match && match.playedAt);
            if (day && day !== lastDay) {
                lastDay = day;
                list.appendChild(el("div",
                    "lb p3d-trust__day", day));
            }
            list.appendChild(this._row(match || {}));
            if (this.selectedMatchId !== null &&
                String(match && match.matchId) ===
                    String(this.selectedMatchId)) {
                list.appendChild(this._detail(match || {}));
            }
        }
        this.bodyEl.appendChild(list);

        if (this.loadMoreError) {
            const note = el("p", "note p3d-trust__more-error",
                this.loadMoreError);
            note.setAttribute("role", "status");
            this.bodyEl.appendChild(note);
        }

        if (this.hasMore) {
            const more = protoButton(this.doc,
                this.loadingMore ? "Loading…" : "Load more",
                "w p3d-trust__btn p3d-trust__load-more",
                () => this.loadMore());
            more.disabled = this.loadingMore;
            if (this.loadingMore) {
                more.setAttribute("aria-disabled", "true");
            }
            this.loadMoreButton = more;
            this.bodyEl.appendChild(more);
        } else {
            this.loadMoreButton = null;
        }

    }

    _row(match) {
        const el = (t, c, x) => this._el(t, c, x);
        const won = match.won === true;
        const row = el("button", "li p3d-trust__row " +
            "p3d-trust__history-row");
        row.type = "button";
        row.setAttribute("aria-expanded",
            String(String(match.matchId) ===
                String(this.selectedMatchId)));
        row.addEventListener("click", () => {
            this.selectedMatchId =
                String(match.matchId) ===
                    String(this.selectedMatchId)
                    ? null : match.matchId;
            this._render();
        });
        const tag = protoTag(this.doc, won ? "WIN" : "LOSS",
            won ? "l" : "m");
        tag.className += " p3d-trust__result";
        row.appendChild(tag);

        const mid = el("span", "f1 c");
        setVar(mid, "--g", ".3em");
        // The opponent exactly as the server sent it -
        // already masked in match context, never unmasked.
        mid.appendChild(el("span",
            "nm p3d-trust__opponent",
            match.opponent ? `vs ${match.opponent}` : "vs —"));
        const sub = [
            formatPlayedDate(match.playedAt),
            Number.isFinite(match.potUnits)
                ? `Pot ${formatUsdt(match.potUnits)}` : "",
            Number.isFinite(match.xpAwarded)
                ? `+${match.xpAwarded} XP` : "",
            Number.isFinite(match.ratingDelta)
                ? `${signed(match.ratingDelta)} Rating` : ""
        ].filter(Boolean).join(", ");
        if (sub) {
            mid.appendChild(el("span", "t sm m", sub));
        }
        row.appendChild(mid);

        const amount = el("span",
            `am ${won ? "u" : ""} p3d-trust__entry`);
        amount.append(protoIcon(this.doc, "coin"),
            el("span", null,
                Number.isFinite(match.entryFeeUnits)
                    ? formatUsdt(match.entryFeeUnits) : "—"));
        row.appendChild(amount);
        return row;
    }

    _detail(match) {
        const el = (t, c, x) => this._el(t, c, x);
        const won = match.won === true;
        const box = el("div",
            "cut pad c p3d-trust__detail");
        box.appendChild(protoSec(this.doc, "Match detail"));
        const rows = [
            ["Opponent", match.opponent || "—"],
            ["Result", won ? "Won" : "Lost"],
            ["Pot", Number.isFinite(match.potUnits)
                ? formatUsdt(match.potUnits) : "—"],
            ["Entry fee", Number.isFinite(match.entryFeeUnits)
                ? formatUsdt(match.entryFeeUnits) : "—"],
            ["Rating", Number.isFinite(match.ratingDelta)
                ? signed(match.ratingDelta) : "—"],
            ["XP", Number.isFinite(match.xpAwarded)
                ? `+${match.xpAwarded}` : "—"],
            ["Played", formatPlayedDate(match.playedAt) || "—"]
        ];
        for (const [k, v] of rows) {
            const line = el("div", "r sb");
            line.append(el("span", "lb", k),
                el("span", "t", String(v)));
            box.appendChild(line);
        }
        const actions = el("div", "r wr");
        setVar(actions, "--g", ".6em");
        if (typeof this.onReplay === "function") {
            const b = protoButton(this.doc, "Replay",
                "s p3d-trust__btn p3d-trust__replay",
                () => this.onReplay(match));
            this.replayButton = b;
            actions.appendChild(b);
        }
        if (typeof this.onReport === "function") {
            const b = protoButton(this.doc, "Report",
                "s q p3d-trust__btn p3d-trust__report-match",
                () => this.onReport(match));
            this.reportMatchButton = b;
            actions.appendChild(b);
        }
        if (actions.children.length) box.appendChild(actions);
        return box;
    }

}

// ============================================================
// YOUR GAME
// ============================================================

export class YourGameView extends TrustPage {

    /**
     * @param {object} options
     * @param {object} [options.profileClient] - getYourGame()
     * @param {Function} [options.onBack]
     * @param {Function} [options.onWallet]
     * @param {Function} [options.onNavigate] - ("match-history")
     * @param {Document} [options.document]
     */
    constructor(options = {}) {
        const {
            profileClient = null,
            onBack = null,
            onWallet = null,
            onNavigate = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;
        super({ doc, title: "Your game", onBack, onWallet });
        this.profileClient = profileClient;
        this.onNavigate = onNavigate;
        this.state = "idle";
        this.yourGame = null;
        this._pending = null;
        if (this.element) {
            this.element.className += " p3d-trust-your-game";
            this._render();
        }
    }

    refresh() {
        if (this._pending) return this._pending;
        this.state = "loading";
        this._render();
        this._pending = (async () => {
            const client = this.profileClient;
            let result = null;
            try {
                result = client &&
                    typeof client.getYourGame === "function"
                    ? await client.getYourGame()
                    : null;
            } catch {
                result = null;
            }
            if (!result || result.ok !== true ||
                !result.yourGame ||
                typeof result.yourGame !== "object") {
                this.state = "error";
                this.yourGame = null;
            } else {
                this.state = "ready";
                this.yourGame = result.yourGame;
            }
            this._render();
            return result;
        })().finally(() => { this._pending = null; });
        return this._pending;
    }

    _render() {
        if (!this.bodyEl) return;
        this._clear();
        const el = (t, c, x) => this._el(t, c, x);

        if (this.state === "loading" || this.state === "idle") {
            this.bodyEl.appendChild(
                el("div", "emp p3d-trust__loading",
                    "Loading your game…"));
            return;
        }

        if (this.state === "error") {
            const box = this._empty("cueball",
                "Couldn't load your game.",
                "Check your connection and try again.",
                this._retryButton("Retry",
                    () => this.refresh()));
            box.className += " p3d-trust__error";
            this.bodyEl.appendChild(box);
            return;
        }

        const g = this.yourGame || {};
        const played = Number.isFinite(g.matchesPlayed)
            ? g.matchesPlayed : null;

        if (played === 0) {
            const box = this._empty("cueball",
                "No matches yet",
                "Play your first match and your record " +
                "starts here.");
            box.className += " p3d-trust__empty";
            this.bodyEl.appendChild(box);
        }

        // Every figure the server's; a missing or null one
        // is a dash, never a derived guess. winRate follows
        // the profile payload's convention: a percent number,
        // or null when there is nothing to rate yet.
        const winRate = Number.isFinite(g.winRate)
            ? `${Number(g.winRate.toFixed(1))}%` : "—";
        const cells = [
            [numOrDash(g.matchesPlayed), "Matches"],
            [numOrDash(g.wins), "Wins"],
            [numOrDash(g.losses), "Losses"],
            [winRate, "Win rate"],
            [numOrDash(g.rating), "Rating"],
            [numOrDash(g.level), "Level"],
            [numOrDash(g.xp), "XP"],
            [numOrDash(g.currentStreak), "Current streak"],
            [numOrDash(g.bestStreak), "Best streak"],
            [Number.isFinite(g.totalWinningsUnits)
                ? formatUsdt(g.totalWinningsUnits,
                    { group: true })
                : "—", "Total winnings"]
        ];

        // LAST 30 DAYS shot aggregates (backend2 payload;
        // null/missing = dash, never sample numbers).
        const last30 = Number.isFinite(g.matchesInWindow)
            ? g.matchesInWindow
            : (Number.isFinite(g.last30Matches)
                ? g.last30Matches : null);
        this.bodyEl.appendChild(protoSec(this.doc,
            last30 !== null
                ? `Last 30 days · ${last30} matches`
                : "Last 30 days"));
        const pct = (v) => Number.isFinite(v)
            ? `${Number((Math.abs(v) <= 1 ? v * 100 : v)
                .toFixed(1))}%` : "—";
        const delta = (v, fmt = (x) => signed(
            Number(x.toFixed(1)))) => Number.isFinite(v)
            ? `${fmt(v)} vs prior 30 days` : "—";
        const d = (g.deltas && typeof g.deltas === "object")
            ? g.deltas : {};
        const shotCells = [
            [pct(g.potRate), "Pot rate",
                delta(g.potRateDelta ?? d.potRate,
                    (x) => signed(Number((Math.abs(x) <= 1
                        ? x * 100 : x).toFixed(1))) + "%")],
            [pct(g.breakSuccess), "Break success",
                delta(g.breakSuccessDelta ?? d.breakSuccess,
                    (x) => signed(Number((Math.abs(x) <= 1
                        ? x * 100 : x).toFixed(1))) + "%")],
            [Number.isFinite(g.avgShotTimeMs)
                ? `${(g.avgShotTimeMs / 1000).toFixed(1)}s`
                : "—", "Average shot time",
                delta(g.avgShotTimeMsDelta ??
                    g.avgShotTimeDeltaMs ??
                    d.avgShotTimeMs,
                    (x) => signed(Number(
                        (x / 1000).toFixed(1))) + "s")],
            [numOrDash(g.longestRun), "Longest run",
                delta(g.longestRunDelta ?? d.longestRun)]
        ];
        const shotGrid = el("div",
            "gd2 p3d-trust__shot-stats");
        setVar(shotGrid, "--m", "14em");
        setVar(shotGrid, "--g", ".6em");
        this.shotStatEls = {};
        for (const [value, label, deltaText] of shotCells) {
            const cell = el("div", "st p3d-trust__stat");
            cell.appendChild(el("span", "lb", label));
            const valueEl = el("b",
                "p3d-trust__stat-value", String(value));
            cell.appendChild(valueEl);
            cell.appendChild(el("span",
                "t sm m p3d-trust__delta", deltaText));
            shotGrid.appendChild(cell);
            this.shotStatEls[label] = valueEl;
        }
        this.bodyEl.appendChild(shotGrid);

        const grid = el("div", "gd2 p3d-trust__stats");
        setVar(grid, "--m", "10em");
        setVar(grid, "--g", ".6em");
        this.statEls = {};
        for (const [value, label] of cells) {
            const cell = el("div", "st p3d-trust__stat");
            cell.appendChild(el("span", "lb", label));
            const valueEl = el("b",
                "p3d-trust__stat-value", String(value));
            cell.appendChild(valueEl);
            grid.appendChild(cell);
            this.statEls[label] = valueEl;
        }
        this.bodyEl.appendChild(grid);

        // Recent form: the server's W/L list, in its order.
        const form = Array.isArray(g.recentForm)
            ? g.recentForm.filter((x) => x === "W" || x === "L")
            : [];
        const formCard = el("div", "cut pad c");
        formCard.appendChild(protoSec(this.doc, "Form"));
        if (form.length) {
            const chips = el("div",
                "p3d-trust__form p3d-trust__recent-form");
            chips.setAttribute("role", "img");
            chips.setAttribute("aria-label",
                `Recent form: ${form.join(", ")}`);
            for (const mark of form) {
                const chip = el("span",
                    "p3d-trust__form-chip " +
                    `p3d-trust__form-chip--${mark.toLowerCase()}`,
                    mark);
                chip.setAttribute("aria-hidden", "true");
                chips.appendChild(chip);
            }
            formCard.appendChild(chips);
        } else {
            formCard.appendChild(el("p", "t m",
                "No finished matches yet."));
        }
        if (Number.isFinite(g.todayMatches)) {
            formCard.appendChild(el("p",
                "t sm m p3d-trust__today",
                `Today: ${g.todayMatches} matches` +
                (Number.isFinite(g.todayWins)
                    ? `, ${g.todayWins} won` : "") +
                (Number.isFinite(g.todayMinutes)
                    ? `, ${g.todayMinutes} min` : "") +
                (Number.isFinite(g.todayNetUnits)
                    ? `, net ${formatUsdt(g.todayNetUnits)}`
                    : "")));
        }
        const last = formatPlayedDate(g.lastPlayedAt);
        formCard.appendChild(el("p",
            "t sm m p3d-trust__last-played",
            last ? `Last played ${last}` : "Last played —"));
        this.bodyEl.appendChild(formCard);

        // Worth practising: server word first; else the
        // lower of the two real percentages, only when
        // both are known. No judgement from missing data.
        const AREA_WORDS = { break: "Break success",
            pot: "Pot rate", run: "Longest run" };
        const weakest = g.worthPractising &&
                typeof g.worthPractising === "object" &&
                AREA_WORDS[g.worthPractising.area]
            ? AREA_WORDS[g.worthPractising.area]
            : (typeof g.worthPractising === "string" &&
                g.worthPractising ? g.worthPractising : null);
        const norm = (v) => Math.abs(v) <= 1 ? v * 100 : v;
        const derived = !weakest &&
                Number.isFinite(g.potRate) &&
                Number.isFinite(g.breakSuccess)
            ? (norm(g.potRate) <= norm(g.breakSuccess)
                ? "Pot rate" : "Break success") : null;
        if (weakest || derived) {
            const card = el("div",
                "cut pad c p3d-trust__worth");
            card.appendChild(protoSec(this.doc,
                "Worth practising"));
            card.appendChild(el("p", "t m",
                weakest || derived));
            if (typeof this.onNavigate === "function") {
                const b = protoButton(this.doc, "PRACTICE",
                    "l p3d-trust__btn p3d-trust__practice",
                    () => this.onNavigate("practice"));
                this.practiceButton = b;
                card.appendChild(b);
            }
            this.bodyEl.appendChild(card);
        }

        if (typeof this.onNavigate === "function") {
            const all = protoButton(this.doc, "All matches",
                "w p3d-trust__btn p3d-trust__all-matches",
                () => this.onNavigate("match-history"));
            this.allMatchesButton = all;
            this.bodyEl.appendChild(all);
        }

    }

}

// ============================================================
// REPORT A PROBLEM
// ============================================================

// Ids and words match SupportClient's PROBLEM_CATEGORIES.
export const REPORT_CATEGORIES = Object.freeze([
    Object.freeze({ id: "match", label: "A match" }),
    Object.freeze({ id: "payment", label: "Payment" }),
    Object.freeze({ id: "account", label: "My account" }),
    Object.freeze({ id: "bug", label: "Something broke" }),
    Object.freeze({ id: "other", label: "Something else" })
]);

export const REPORT_MESSAGE_MAX = 1000;

/**
 * Design reason rows -> backend categories (documented
 * mapping): connection and opponent behaviour are match
 * reports; payment/pot is payment; bug/other is bug.
 * Account/other rows keep the remaining backend
 * categories reachable.
 */
export const REPORT_REASONS = Object.freeze([
    Object.freeze({ id: "connection",
        label: "Connection dropped", category: "match" }),
    Object.freeze({ id: "payment-pot",
        label: "Payment or pot", category: "payment" }),
    Object.freeze({ id: "opponent-behaviour",
        label: "Opponent behaviour", category: "match" }),
    Object.freeze({ id: "bug-other",
        label: "Bug or something else", category: "bug" }),
    Object.freeze({ id: "account",
        label: "My account", category: "account" }),
    Object.freeze({ id: "other",
        label: "Something else", category: "other" })
]);

export function reportCategoryLabel(id) {
    const hit = REPORT_CATEGORIES.find((c) => c.id === id);
    return hit ? hit.label : "Something else";
}

/**
 * The form's own validation, as data: an error sentence or
 * null. The server re-checks everything; this only stops a
 * report that cannot be understood from being sent.
 */
export function validateReport({ category, message } = {}) {
    if (!REPORT_CATEGORIES.some((c) => c.id === category)) {
        return "Choose what this is about.";
    }
    const text = typeof message === "string" ? message.trim() : "";
    if (!text) {
        return "Tell us what happened.";
    }
    if (text.length > REPORT_MESSAGE_MAX) {
        return `Keep it under ${REPORT_MESSAGE_MAX} characters.`;
    }
    return null;
}

const REPORT_REASON_WORDS = Object.freeze({
    RATE_LIMITED:
        "Too many reports just now. Wait a bit and try again.",
    UNAUTHENTICATED:
        "Sign in again to send a report.",
    NETWORK:
        "Couldn't reach the server. Check your connection " +
        "and try again.",
    TIMEOUT:
        "That took too long. Check your connection and " +
        "try again."
});

export class ReportProblemView extends TrustPage {

    /**
     * @param {object} options
     * @param {object} [options.supportClient] -
     *   reportProblem({category,message,matchId}), myReports()
     * @param {Function} [options.onBack]
     * @param {Function} [options.onWallet]
     * @param {string} [options.matchId] - the match this is about
     * @param {Document} [options.document]
     */
    constructor(options = {}) {
        const {
            supportClient = null,
            onBack = null,
            onWallet = null,
            matchId = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;
        super({ doc, title: "Report a problem", onBack, onWallet });
        this.supportClient = supportClient;
        this.matchId = matchId || null;
        this.matchContext = null;
        this.reason = null;
        this.category = null;
        this.message = "";
        // "idle" | "sending" | "success" | "error"
        this.submitState = "idle";
        this.statusText = "";
        this.lastReport = null;
        // "idle" | "loading" | "ready" | "error" | "unavailable"
        this.reportsState = "idle";
        this.reports = [];
        this._pending = null;
        if (this.element) {
            this.element.className += " p3d-trust-report";
            this._render();
        }
    }

    /** The match a report is about (null clears it). */
    setMatchId(matchId) {
        this.matchId = matchId || null;
        this._render();
    }

    /** Prefilled match card (history detail / result). */
    setMatchContext(match) {
        this.matchContext = match && typeof match === "object"
            ? match : null;
        this.matchId = this.matchContext
            ? (this.matchContext.matchId || this.matchId)
            : this.matchId;
        this._render();
    }

    chooseReason(id) {
        const hit = REPORT_REASONS.find((r) => r.id === id);
        if (!hit) return;
        this.reason = id;
        this.category = hit.category;
        if (this.submitState === "error") {
            this.submitState = "idle";
            this.statusText = "";
        }
        this._render();
    }

    /** Loads the player's own reports. */
    refresh() {
        if (this._pending) return this._pending;
        const client = this.supportClient;
        if (!client || typeof client.myReports !== "function") {
            this.reportsState = "unavailable";
            this._render();
            return Promise.resolve(null);
        }
        this.reportsState = "loading";
        this._render();
        this._pending = (async () => {
            let result = null;
            try {
                result = await client.myReports();
            } catch {
                result = null;
            }
            if (result && result.ok === true &&
                Array.isArray(result.reports)) {
                this.reports = result.reports;
                this.reportsState = "ready";
            } else {
                this.reportsState = "error";
            }
            this._render();
            return result;
        })().finally(() => { this._pending = null; });
        return this._pending;
    }

    chooseCategory(id) {
        if (REPORT_CATEGORIES.some((c) => c.id === id)) {
            this.category = id;
            const first = REPORT_REASONS.find(
                (r) => r.category === id);
            this.reason = first ? first.id : null;
            if (this.submitState === "error") {
                this.submitState = "idle";
                this.statusText = "";
            }
            this._render();
        }
    }

    /** Sends the report. Validation first; never throws. */
    async submit() {

        if (this.submitState === "sending") return null;

        const problem = validateReport({
            category: this.category,
            message: this.message
        });
        if (problem) {
            this.submitState = "error";
            this.statusText = problem;
            this._render();
            return null;
        }

        const client = this.supportClient;
        if (!client ||
            typeof client.reportProblem !== "function") {
            this.submitState = "error";
            this.statusText =
                "Reporting isn't available right now.";
            this._render();
            return null;
        }

        this.submitState = "sending";
        this.statusText = "Sending…";
        this._render();

        let result = null;
        try {
            result = await client.reportProblem({
                category: this.category,
                message: this.message.trim(),
                matchId: this.matchId
            });
        } catch {
            result = null;
        }

        if (result && result.ok === true) {
            this.submitState = "success";
            this.lastReport = result.report || null;
            this.message = "";
            this.statusText = "Report received.";
            this._render();
            // The new report joins the list below from the
            // server's own read, not from a local guess.
            this.refresh();
            return result;
        }

        this.submitState = "error";
        this.statusText =
            (result && typeof result.message === "string" &&
                result.message) ||
            REPORT_REASON_WORDS[result && result.reason] ||
            "Couldn't send your report. Try again.";
        this._render();
        return result;

    }

    _render() {
        if (!this.bodyEl) return;
        this._clear();
        const el = (t, c, x) => this._el(t, c, x);

        const card = el("div", "cut pad c p3d-trust__report-form");
        card.appendChild(el("p", "t m",
            "Tell us what went wrong. Your report is saved " +
            "with your account, and you can see its status " +
            "below."));
        if (this.matchContext || this.matchId) {
            const m = this.matchContext || {};
            const matchCard = el("div",
                "cut pad c p3d-trust__match-card");
            matchCard.appendChild(el("span", "lb",
                "About this match"));
            if (m.opponent) {
                matchCard.appendChild(el("span", "nm",
                    `vs ${m.opponent}`));
            }
            const bits = [
                Number.isFinite(m.potUnits)
                    ? `Pot ${formatUsdt(m.potUnits)}` : "",
                formatPlayedDate(m.playedAt)
            ].filter(Boolean).join(", ");
            if (bits) {
                matchCard.appendChild(
                    el("span", "t sm m", bits));
            }
            if (this.matchId) {
                matchCard.appendChild(el("p",
                    "t sm m p3d-trust__match-id",
                    `Match ${this.matchId}`));
            }
            card.appendChild(matchCard);
        }

        card.appendChild(el("span", "lb", "What is it about?"));
        const chips = el("div",
            "p3d-trust__chips p3d-trust__categories");
        chips.setAttribute("role", "group");
        chips.setAttribute("aria-label", "Report category");
        this.categoryButtons = {};
        this.reasonButtons = {};
        for (const reason of REPORT_REASONS) {
            const chip = el("button",
                "cut p3d-trust__chip " +
                `p3d-trust__reason-${reason.id} ` +
                `p3d-trust__category-${reason.category}` +
                (this.reason === reason.id ? " on" : ""),
                reason.label);
            chip.type = "button";
            chip.setAttribute("aria-pressed",
                this.reason === reason.id ? "true" : "false");
            chip.setAttribute("data-reason", reason.id);
            chip.setAttribute("data-category",
                reason.category);
            chip.addEventListener("click",
                () => this.chooseReason(reason.id));
            this.reasonButtons[reason.id] = chip;
            if (!this.categoryButtons[reason.category]) {
                this.categoryButtons[reason.category] = chip;
            }
            chips.appendChild(chip);
        }
        card.appendChild(chips);

        const area = el("textarea",
            "in p3d-trust__textarea p3d-trust__message");
        area.value = this.message;
        area.maxLength = REPORT_MESSAGE_MAX;
        area.setAttribute("maxlength",
            String(REPORT_MESSAGE_MAX));
        area.setAttribute("aria-label", "What happened?");
        area.setAttribute("placeholder", "What happened?");
        const counter = el("span",
            "t sm m p3d-trust__counter",
            `${this.message.length} / ${REPORT_MESSAGE_MAX}`);
        area.addEventListener("input", () => {
            this.message = String(area.value || "");
            counter.textContent =
                `${this.message.length} / ${REPORT_MESSAGE_MAX}`;
        });
        this.messageEl = area;
        this.counterEl = counter;
        card.append(area, counter);

        if (this.statusText) {
            const status = el("p",
                "note p3d-trust__status" +
                (this.submitState === "success" ? " k" : ""),
                this.statusText);
            status.setAttribute("role", "status");
            if (this.submitState === "success") {
                const tag = protoTag(this.doc, "Received", "l");
                tag.className += " p3d-trust__received";
                const row = el("div", "r");
                row.append(tag, status);
                card.appendChild(row);
                if (this.lastReport &&
                    this.lastReport.id !== undefined &&
                    this.lastReport.id !== null) {
                    card.appendChild(el("p",
                        "t sm m p3d-trust__report-ref",
                        `Reference: ${this.lastReport.id}`));
                }
            } else {
                card.appendChild(status);
            }
        }

        const send = protoButton(this.doc,
            this.submitState === "sending"
                ? "Sending…" : "SEND REPORT",
            "l w p3d-trust__btn p3d-trust__send",
            () => this.submit());
        send.disabled = this.submitState === "sending";
        if (send.disabled) {
            send.setAttribute("aria-disabled", "true");
        }
        this.sendButton = send;
        card.appendChild(send);
        this.bodyEl.appendChild(card);

        this.bodyEl.appendChild(
            protoSec(this.doc, "Your reports"));
        this.bodyEl.appendChild(this._reportsList());

    }

    _reportsList() {
        const el = (t, c, x) => this._el(t, c, x);

        if (this.reportsState === "loading" ||
            this.reportsState === "idle") {
            return el("p", "t m p3d-trust__reports-loading",
                "Loading your reports…");
        }
        if (this.reportsState === "unavailable") {
            return el("p", "t m p3d-trust__reports-unavailable",
                "Your reports aren't available right now.");
        }
        if (this.reportsState === "error") {
            const box = el("div", "c p3d-trust__reports-error");
            box.appendChild(el("p", "t m",
                "Couldn't load your reports."));
            box.appendChild(this._retryButton("Retry",
                () => this.refresh()));
            return box;
        }
        if (!this.reports.length) {
            return el("p", "t m p3d-trust__reports-empty",
                "No reports yet.");
        }

        const list = el("div", "lst p3d-trust__reports");
        for (const report of this.reports) {
            const r = report || {};
            const row = el("div",
                "li p3d-trust__row p3d-trust__report-row");
            const mid = el("span", "f1 c");
            setVar(mid, "--g", ".3em");
            mid.appendChild(el("span", "nm",
                reportCategoryLabel(r.category)));
            const when = formatPlayedDate(r.createdAt);
            if (when) {
                mid.appendChild(el("span", "t sm m", when));
            }
            if (typeof r.message === "string" && r.message) {
                mid.appendChild(el("span",
                    "t sm p3d-trust__report-msg", r.message));
            }
            row.appendChild(mid);
            const status = typeof r.status === "string" && r.status
                ? r.status.toUpperCase() : "—";
            const tag = protoTag(this.doc, status,
                status === "RECEIVED" ? "l" : "m");
            tag.className += " p3d-trust__report-status";
            row.appendChild(tag);
            list.appendChild(row);
        }
        return list;

    }

}

// ============================================================
// HELP
// ============================================================

export const HELP_LINKS = Object.freeze([
    Object.freeze({
        id: "fair-play",
        label: "Fair play",
        hint: "How matches are decided and paid"
    }),
    Object.freeze({
        id: "limits",
        label: "Limits and time check",
        hint: "Deposit limit, breaks, time check"
    }),
    Object.freeze({
        id: "muted",
        label: "Muted and blocked",
        hint: "People you muted or blocked"
    }),
    Object.freeze({
        id: "report",
        label: "Report a problem",
        hint: "Tell us what went wrong"
    }),
    Object.freeze({
        id: "add-to-home",
        label: "Add to Home Screen",
        hint: "Play full screen from your home screen"
    })
]);

export const HELP_QUESTIONS = Object.freeze([
    Object.freeze({ id: "reconnects",
        q: "What if my connection drops?",
        a: "You have 120 seconds to come back before " +
            "the match can go to your opponent. Your " +
            "entry stays held while the window runs." }),
    Object.freeze({ id: "pots-fees",
        q: "How are pots and fees worked out?",
        a: "Both entries make the pot. The winner gets " +
            "the pot minus the platform fee shown " +
            "before you join." }),
    Object.freeze({ id: "withdrawals",
        q: "How do withdrawals work?",
        a: "Withdrawals are reviewed and sent by our " +
            "team; the amount is held until then. " +
            "Deposits are not open yet." }),
    Object.freeze({ id: "challenges",
        q: "What if a challenge goes unanswered?",
        a: "Nothing is taken. An unanswered challenge " +
            "simply expires and no entry is held." }),
    Object.freeze({ id: "reporting",
        q: "How do I report a problem?",
        a: "Use Report a problem below. It is saved " +
            "with your account and you can see its " +
            "status there. Sent means the server " +
            "accepted it." }),
    Object.freeze({ id: "limits",
        q: "What are limits and breaks?",
        a: "Limits and time check lets you cap " +
            "deposits and set break reminders. Open " +
            "it from the links above." })
]);

export class HelpView extends TrustPage {

    /**
     * @param {object} options
     * @param {Function} [options.onNavigate] - (HELP_LINKS id)
     * @param {Function} [options.onBack]
     * @param {Function} [options.onWallet]
     * @param {Document} [options.document]
     */
    constructor(options = {}) {
        const {
            onNavigate = null,
            onBack = null,
            onWallet = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;
        super({ doc, title: "Help", onBack, onWallet });
        this.onNavigate = onNavigate;
        if (this.element) {
            this.element.className += " p3d-trust-help";
            this._render();
        }
    }

    refresh() {
        this._render();
        return Promise.resolve(null);
    }

    _render() {
        if (!this.bodyEl) return;
        this._clear();
        const el = (t, c, x) => this._el(t, c, x);

        this.bodyEl.appendChild(el("p", "t m",
            "How matches work, your limits, and where to " +
            "report a problem."));

        // Link rows render only when wired - never dead rows.
        if (typeof this.onNavigate === "function") {
            const list = el("div", "lst p3d-trust__help-links");
            this.linkButtons = {};
            for (const { id, label, hint } of HELP_LINKS) {
                const row = el("button",
                    "li p3d-trust__row p3d-trust__help-link " +
                    `p3d-trust__help-${id}`);
                row.type = "button";
                row.setAttribute("data-help", id);
                const words = el("span", "f1 c");
                setVar(words, "--g", ".3em");
                words.appendChild(el("span", "nm", label));
                words.appendChild(el("span", "t sm m", hint));
                row.append(words, el("span", null, "›"));
                row.addEventListener("click",
                    () => this.onNavigate(id));
                this.linkButtons[id] = row;
                list.appendChild(row);
            }
            this.bodyEl.appendChild(list);
        }

        const faq = el("div", "lst p3d-trust__faq");
        this.faqButtons = {};
        this._faqOpen = this._faqOpen || new Set();
        for (const item of HELP_QUESTIONS) {
            const open = this._faqOpen.has(item.id);
            const row = el("button",
                "li p3d-trust__row p3d-trust__faq-q " +
                `p3d-trust__faq-${item.id}`);
            row.type = "button";
            row.setAttribute("aria-expanded", String(open));
            const words = el("span", "f1 c");
            words.appendChild(el("span", "nm", item.q));
            row.append(words,
                el("span", null, open ? "−" : "+"));
            row.addEventListener("click", () => {
                if (this._faqOpen.has(item.id)) {
                    this._faqOpen.delete(item.id);
                } else {
                    this._faqOpen.add(item.id);
                }
                this._render();
            });
            this.faqButtons[item.id] = row;
            faq.appendChild(row);
            if (open) {
                faq.appendChild(el("p",
                    "t m p3d-trust__faq-a", item.a));
            }
        }
        this.bodyEl.appendChild(faq);

        const notes = el("div", "cut pad c p3d-trust__help-notes");
        notes.appendChild(protoSec(this.doc, "Good to know"));
        for (const text of [
            "If your connection drops during a match, you " +
                "have 120 seconds to come back before the " +
                "match can go to your opponent.",
            "Practice is against a computer model, labelled " +
                "MODEL. Paid tables seat real players only.",
            "When you report a problem it is saved with " +
                "your account. You can see its status under " +
                "Report a problem."
        ]) {
            notes.appendChild(el("p", "t m", text));
        }
        this.bodyEl.appendChild(notes);

    }

}

// ============================================================
// ADD TO HOME SCREEN
// ============================================================

export class AddToHomeView extends TrustPage {

    /**
     * @param {object} options
     * @param {object} [options.installPrompt] - the shared
     *   InstallPrompt (adopted later via setInstallPrompt)
     * @param {Function} [options.onBack]
     * @param {Function} [options.onWallet]
     * @param {Window} [options.window]
     * @param {Navigator} [options.navigator]
     * @param {Document} [options.document]
     */
    constructor(options = {}) {
        const {
            installPrompt = null,
            onBack = null,
            onWallet = null,
            window: win =
                (typeof window !== "undefined" ? window : null),
            navigator: nav =
                (typeof navigator !== "undefined"
                    ? navigator : null),
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;
        super({ doc, title: "Add to Home Screen", onBack, onWallet });
        this.win = win;
        this.nav = nav;
        this.installPrompt = installPrompt;
        this.installing = false;
        if (this.element) {
            this.element.className += " p3d-trust-add-home";
            // The browser's offer can arrive while this page
            // is open; re-render so INSTALL appears honestly.
            if (win && typeof win.addEventListener === "function") {
                win.addEventListener("beforeinstallprompt",
                    () => this._render());
                win.addEventListener("appinstalled",
                    () => this._render());
            }
            this._render();
        }
    }

    /** Adopts the lobby's shared InstallPrompt. */
    setInstallPrompt(installPrompt) {
        this.installPrompt = installPrompt || null;
        this._render();
    }

    /**
     * "installed" | "prompt" | "ios" | "fallback" - what this
     * device can honestly be offered right now.
     */
    get state() {
        const prompt = this.installPrompt;
        if (runningAsApp(this.win, this.nav) ||
            (prompt && prompt.installed === true)) {
            return "installed";
        }
        if (prompt && prompt.mode === "prompt" &&
            prompt.deferred) {
            return "prompt";
        }
        if ((prompt && prompt.mode === "ios") ||
            isAppleMobile(this.nav)) {
            return "ios";
        }
        return "fallback";
    }

    refresh() {
        this._render();
        return Promise.resolve(null);
    }

    async install() {
        const prompt = this.installPrompt;
        if (this.installing || !prompt ||
            typeof prompt.install !== "function" ||
            this.state !== "prompt") {
            return null;
        }
        this.installing = true;
        this._render();
        let outcome = null;
        try {
            outcome = await prompt.install();
        } catch {
            outcome = null;
        }
        this.installing = false;
        this._render();
        return outcome;
    }

    _render() {
        if (!this.bodyEl) return;
        this._clear();
        const el = (t, c, x) => this._el(t, c, x);
        const state = this.state;

        const hero = el("div",
            "cut on pad c p3d-trust__hero p3d-trust__install");
        hero.appendChild(protoIcon(this.doc, "ball8"));
        const title = el("div", "h",
            state === "installed"
                ? "You're already playing as an app"
                : INSTALL_COPY.title);
        setVar(title, "--z", "2.2em");
        hero.appendChild(title);
        hero.appendChild(el("p", "t m", INSTALL_COPY.prompt));
        this.bodyEl.appendChild(hero);

        if (state === "installed") {
            this.bodyEl.appendChild(el("p",
                "t m p3d-trust__installed",
                "8BALLX is on your home screen and opens " +
                "full screen. Nothing more to do."));
            return;
        }

        if (state === "prompt") {
            const button = protoButton(this.doc,
                this.installing ? "Opening…" : "INSTALL",
                "l w p3d-trust__btn p3d-trust__install-btn",
                () => this.install());
            button.disabled = this.installing;
            if (button.disabled) {
                button.setAttribute("aria-disabled", "true");
            }
            this.installButton = button;
            this.bodyEl.appendChild(button);
            if (typeof this.onBack === "function") {
                const notNow = protoButton(this.doc,
                    "Not now",
                    "q w p3d-trust__btn p3d-trust__not-now",
                    () => this.onBack());
                this.notNowButton = notNow;
                this.bodyEl.appendChild(notNow);
            }
            this.bodyEl.appendChild(el("p", "t sm m",
                "Your browser will ask you to confirm. " +
                "The game plays the same in the browser " +
                "as installed."));
            return;
        }

        if (state === "ios") {
            const card = el("div", "cut pad c");
            card.appendChild(el("p", "t m", INSTALL_COPY.ios));
            const steps = el("div",
                "p3d-trust__steps p3d-trust__ios-steps");
            INSTALL_COPY.iosSteps.forEach((text, i) => {
                const step = el("div", "step");
                step.appendChild(el("b", null, String(i + 1)));
                step.appendChild(el("span", "t", text));
                steps.appendChild(step);
            });
            card.appendChild(steps);
            this.bodyEl.appendChild(card);
            return;
        }

        // Honest fallback: no offer from this browser, and
        // nothing is locked behind the app.
        this.bodyEl.appendChild(el("p",
            "t m p3d-trust__install-fallback",
            "Your browser hasn't offered an install option " +
            "here. On many browsers, look for Install or " +
            "Add to Home Screen in the browser menu. You " +
            "can keep playing in the browser - nothing is " +
            "locked behind the app."));

    }

}

// ============================================================
// RECONNECT OVERLAY
// ============================================================

/** Milliseconds left as "m:ss", clamped at zero. */
export function formatCountdown(ms) {
    const total = Math.max(0, Math.ceil(Number(ms) / 1000));
    if (!Number.isFinite(total)) return "0:00";
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export class ReconnectOverlay {

    /**
     * @param {object} [options]
     * @param {Document} [options.document]
     * @param {Function} [options.now]
     * @param {Function} [options.setIntervalFn]
     * @param {Function} [options.clearIntervalFn]
     */
    constructor(options = {}) {
        const {
            document: doc =
                (typeof document !== "undefined" ? document : null),
            now = () => Date.now(),
            setIntervalFn = (fn, ms) => setInterval(fn, ms),
            clearIntervalFn = (id) => clearInterval(id)
        } = options;
        this.doc = doc;
        this.now = now;
        this._setInterval = setIntervalFn;
        this._clearInterval = clearIntervalFn;
        this.element = null;
        this.variant = null;
        this.deadline = null;
        this._timer = null;
        if (doc) this._build();
    }

    _build() {
        const doc = this.doc;
        ensureStyle(doc);
        ensureProtoTheme();
        const root = pel(doc, "div",
            "px ly ov p3d-trust-reconnect");
        root.style.display = "none";
        root.setAttribute("role", "alertdialog");
        root.setAttribute("aria-label", "Reconnecting");
        if (typeof window !== "undefined") {
            this._unwatchProtoFit = watchProtoFit(root);
        }

        const card = pel(doc, "div", "cut dlg pad c");
        const status = pel(doc, "div", "c ce");
        status.setAttribute("aria-live", "polite");
        this.titleEl = pel(doc, "div",
            "h p3d-trust__reconnect-title", "Reconnecting");
        setVar(this.titleEl, "--z", "2.6em");
        this.bodyEl = pel(doc, "p",
            "t m p3d-trust__reconnect-body", "");
        status.append(this.titleEl, this.bodyEl);
        card.appendChild(status);

        // Only rendered when a real deadline was handed in.
        this.countdownEl = pel(doc, "div",
            "p3d-trust__countdown", "");
        this.countdownEl.setAttribute("aria-hidden", "true");
        this.countdownEl.style.display = "none";
        card.appendChild(this.countdownEl);
        this.countdownLabelEl = pel(doc, "div",
            "lb p3d-trust__countdown-label", "Time left");
        this.countdownLabelEl.style.display = "none";
        card.appendChild(this.countdownLabelEl);

        root.appendChild(card);
        this.element = root;
    }

    mount(parent) {
        if (parent && this.element) {
            parent.appendChild(this.element);
        }
        return this.element;
    }

    get visible() {
        return Boolean(this.element) &&
            this.element.style.display !== "none";
    }

    /**
     * Your own connection dropped.
     * @param {object} [options]
     * @param {number|string|null} [options.deadline] - epoch
     *   ms or ISO; the countdown shows only when given.
     */
    showSelf({ deadline = null } = {}) {
        return this._show("self", {
            title: "Reconnecting",
            body: "Your connection dropped. We're trying " +
                "to get you back to your match. You have " +
                "up to 120 seconds to return before the " +
                "match can go to your opponent.",
            deadline
        });
    }

    /**
     * The opponent's connection dropped. `name` is shown
     * exactly as received - callers pass it masked.
     */
    showOpponent({ name = null, deadline = null } = {}) {
        const who = typeof name === "string" && name.trim()
            ? name : "Your opponent";
        return this._show("opponent", {
            title: "Opponent reconnecting",
            body: `${who} lost connection. The match is ` +
                "paused. If they don't return within " +
                "120 seconds, the match can go to you.",
            deadline
        });
    }

    _show(variant, { title, body, deadline }) {
        if (!this.element) return false;
        this.variant = variant;
        this.element.className = "px ly ov " +
            "p3d-trust-reconnect" +
            (variant === "opponent"
                ? " p3d-trust-reconnect--opponent" : "");
        this.titleEl.textContent = title;
        this.bodyEl.textContent = body;
        this.element.setAttribute("aria-label", title);
        const ms = deadline === null || deadline === undefined
            ? NaN
            : (typeof deadline === "number"
                ? deadline : Date.parse(deadline));
        this.deadline = Number.isFinite(ms) ? ms : null;
        this.element.style.display = "";
        this._tick();
        this._stopTimer();
        if (this.deadline !== null) {
            this._timer = this._setInterval(
                () => this._tick(), 500);
        }
        return true;
    }

    _tick() {
        if (!this.countdownEl) return;
        if (this.deadline === null) {
            this.countdownEl.style.display = "none";
            this.countdownLabelEl.style.display = "none";
            this.countdownEl.textContent = "";
            return;
        }
        this.countdownEl.style.display = "";
        this.countdownLabelEl.style.display = "";
        this.countdownEl.textContent =
            formatCountdown(this.deadline - this.now());
    }

    _stopTimer() {
        if (this._timer !== null) {
            this._clearInterval(this._timer);
            this._timer = null;
        }
    }

    hide() {
        this._stopTimer();
        this.variant = null;
        this.deadline = null;
        if (this.element) {
            this.element.style.display = "none";
        }
        return true;
    }

}

export default {
    MatchHistoryView,
    YourGameView,
    ReportProblemView,
    HelpView,
    AddToHomeView,
    ReconnectOverlay
};

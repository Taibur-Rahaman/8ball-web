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
    INSTALL_SHEET_COPY, INSTALL_SNOOZE_DAYS,
    runningAsApp, isAppleMobile
} from "./InstallPrompt.js";
import {
    STAKE_TIERS, getDisplayFeeBps
} from "../../match/StakeConfig.js";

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
.px.ly.pg.p3d-trust-page > .pbd { flex: 1; min-height: 0;
  overflow-y: auto; padding-bottom: 2.4em;
  scroll-padding-bottom: 2.4em; }
.px .p3d-trust__send, .px .p3d-trust__textarea {
  scroll-margin-bottom: 2.4em; }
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
.px .p3d-trust__subline { font-size: 1.1em; }
.px .p3d-trust__reason-row { display: flex; align-items: center;
  gap: .8em; width: 100%; min-height: 44px; text-align: left;
  padding: .4em .2em; border-top: 1px solid var(--ln);
  font: 600 1.35em/1.3 var(--fb); color: var(--tx); }
.px .p3d-trust__radio { flex: none; width: 1.4em; height: 1.4em;
  border-radius: 50%; border: 2px solid #3A4A3A;
  display: grid; place-items: center; }
.px .p3d-trust__radio.on { border-color: var(--li); }
.px .p3d-trust__radio.on::after { content: ""; width: .65em;
  height: .65em; border-radius: 50%; background: var(--li); }
.px .p3d-trust__benefit { display: flex; gap: .7em;
  align-items: flex-start; }
.px .p3d-trust__check { color: var(--li); flex: none; }
.px .p3d-trust__reconnect-lines { text-align: left;
  align-self: stretch; }
.px .p3d-trust__countdown-sub { color: var(--mu); }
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

/** "18:04" - design row time, 24-hour. */
export function formatPlayedTime(value) {
    if (!value) return "";
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleTimeString(undefined, {
        hour: "2-digit", minute: "2-digit", hour12: false
    });
}

/**
 * Design money format: "+0.80", "\u22122.00", "0.00" - two
 * decimals, a real minus sign, USDT only when asked. Extra
 * precision is kept (never rounded away) when the units
 * carry it: 1.234567 stays 1.234567.
 */
export function formatDesignUnits(units, options = {}) {
    if (!Number.isFinite(units)) return "\u2014";
    const abs = Math.abs(Math.trunc(units));
    const whole = Math.floor(abs / 1_000_000);
    let fraction = String(abs % 1_000_000)
        .padStart(6, "0").replace(/0+$/, "");
    if (fraction.length < 2) fraction = fraction.padEnd(2, "0");
    const prefix = units < 0 ? "\u2212"
        : (options.sign && units > 0 ? "+" : "");
    return `${prefix}${whole}.${fraction}` +
        (options.usdt ? " USDT" : "");
}

/** Short match reference for design meta lines. */
export function shortMatchId(matchId) {
    if (matchId === null || matchId === undefined) return "";
    const text = String(matchId);
    return text.length > 8 ? text.slice(0, 8) : text;
}

/** "6 min 40 s" between two stamps, or "" when unknown. */
export function formatMatchDuration(startedAt, playedAt) {
    const start = startedAt
        ? new Date(startedAt).getTime() : NaN;
    const end = playedAt ? new Date(playedAt).getTime() : NaN;
    const ms = end - start;
    if (!Number.isFinite(ms) || ms < 0 ||
        ms > 3 * 60 * 60 * 1000) {
        return "";
    }
    const total = Math.round(ms / 1000);
    return `${Math.floor(total / 60)} min ` +
        `${String(total % 60).padStart(2, "0")} s`;
}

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

/**
 * Design row venue (artboard 96): the venue whose entry fee
 * the match was played at. Matches carry no venue column;
 * the fee is the venue key (STAKE_TIERS), exact match only -
 * a custom-stake challenge has no venue and shows none,
 * never a guessed room. Title case as the design reads.
 */
export function venueNameForEntry(entryFeeUnits) {
    const tier = STAKE_TIERS.find(
        (t) => t.entryFeeUnits === entryFeeUnits);
    if (!tier) return "";
    return tier.name.toLowerCase()
        .replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * The fee the display figures are worked out at, in units:
 * the server-configured display fee (10% by default, the
 * design's figure), never a hard-coded rate settlement may
 * no longer charge.
 */
export function historyFeeUnits(potUnits) {
    return Number.isFinite(potUnits)
        ? Math.floor(potUnits * getDisplayFeeBps() / 10000)
        : null;
}

/** "10" / "7.5" - the display fee as a percent number. */
export function feePercentText() {
    return String(Number((getDisplayFeeBps() / 100).toFixed(2)));
}

/**
 * Design row amount (FinalHistoryP): the NET result on the
 * match - "+0.80" for a win at a 1.00 entry (prize 1.80
 * less the entry already paid), "\u22122.00" for a loss at
 * a 2.00 entry, "0.00" void. The footer says it plainly:
 * "Amounts are your result on each match, in USDT." Null
 * when the figures are not known.
 */
export function historyAmountUnits(match) {
    if (!match) return null;
    if (match.void === true) return 0;
    if (match.won === true) {
        return Number.isFinite(match.potUnits) &&
                Number.isFinite(match.entryFeeUnits)
            ? match.potUnits - historyFeeUnits(match.potUnits) -
                match.entryFeeUnits
            : null;
    }
    return Number.isFinite(match.entryFeeUnits)
        ? -match.entryFeeUnits : null;
}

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
        this.wonTotal = null;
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
        this.wonTotal = null;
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
        this.wonTotal = Number.isFinite(result.wonTotal)
            ? result.wonTotal : null;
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

        const list = el("div", "lst p3d-trust__list");
        let lastDay = null;
        for (const match of this.rows) {
            const day = dayLabel(match && match.playedAt);
            if (day && day !== lastDay) {
                lastDay = day;
                list.appendChild(el("div",
                    "lb p3d-trust__day", day.toUpperCase()));
            }
            list.appendChild(this._row(match || {}));
            if (this.selectedMatchId !== null &&
                String(match && match.matchId) ===
                    String(this.selectedMatchId)) {
                list.appendChild(this._detail(match || {}));
            }
        }
        this.bodyEl.appendChild(list);

        // Design footer, the server's totals: "42 matches in
        // all \u00b7 24 won. Amounts are your result on each
        // match, in USDT." Without wonTotal (older payload)
        // only what is known is said.
        const footer = this.total !== null
            ? `${this.total} matches in all` +
                (this.wonTotal !== null
                    ? ` \u00b7 ${this.wonTotal} won` : "") +
                ". Amounts are your result on each match, " +
                "in USDT."
            : "Amounts are your result on each match, in USDT.";
        this.bodyEl.appendChild(el("p",
            "t sm m p3d-trust__history-footer", footer));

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
        const isVoid = match.void === true;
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
        const tag = protoTag(this.doc,
            isVoid ? "VOID" : (won ? "WON" : "LOST"),
            won && !isVoid ? "l" : "m");
        tag.className += " p3d-trust__result";
        row.appendChild(tag);

        const mid = el("span", "f1 c");
        setVar(mid, "--g", ".3em");
        // The opponent exactly as the server sent it -
        // already masked in match context, never unmasked.
        mid.appendChild(el("span",
            "nm p3d-trust__opponent",
            match.opponent ? `vs ${match.opponent}` : "vs —"));
        // Design sub-line: venue · time, nothing else.
        const sub = [
            venueNameForEntry(match.entryFeeUnits),
            formatPlayedTime(match.playedAt)
        ].filter(Boolean).join(" · ");
        if (sub) {
            mid.appendChild(el("span", "t sm m", sub));
        }
        row.appendChild(mid);

        const amountUnits = historyAmountUnits(match);
        const amount = el("span",
            `am ${won && !isVoid ? "u" : ""} p3d-trust__amount`,
            amountUnits !== null
                ? formatDesignUnits(amountUnits, { sign: true })
                : "—");
        row.appendChild(amount);
        return row;
    }

    _detail(match) {
        const el = (t, c, x) => this._el(t, c, x);
        const won = match.won === true;
        const isVoid = match.void === true;
        const box = el("div",
            "cut pad c p3d-trust__detail");
        const resultWord = isVoid ? "Cancelled"
            : (won ? "Won" : "Lost");
        box.appendChild(el("div", "nm p3d-trust__detail-title",
            match.opponent
                ? `${resultWord} · vs ${match.opponent}`
                : resultWord));
        const venue = venueNameForEntry(match.entryFeeUnits);
        const day = dayLabel(match.playedAt);
        const when = day
            ? `${day.toLowerCase()} ` +
                formatPlayedTime(match.playedAt)
            : formatPlayedTime(match.playedAt);
        const sub = [venue, "1 on 1", when.trim()]
            .filter(Boolean).join(" · ");
        if (sub) {
            box.appendChild(el("div",
                "t sm m p3d-trust__detail-sub", sub));
        }
        // Design key/values, word for word at the 10% fee.
        const entry = Number.isFinite(match.entryFeeUnits)
            ? match.entryFeeUnits : null;
        const pot = Number.isFinite(match.potUnits)
            ? match.potUnits : null;
        const fee = pot !== null ? historyFeeUnits(pot) : null;
        const prize = pot !== null && fee !== null
            ? pot - fee : null;
        const net = historyAmountUnits(match);
        let rows;
        if (isVoid) {
            rows = [
                ["Your entry", entry !== null
                    ? `Returned, ${formatDesignUnits(entry)}`
                    : "Returned"],
                ["Fee", "None"],
                ["Rating", "No change"]
            ];
        } else if (won) {
            rows = [
                [entry !== null
                    ? `Pot, two entries of ` +
                        formatDesignUnits(entry) : "Pot",
                    pot !== null
                        ? formatDesignUnits(pot) : "—"],
                [`Fee, ${feePercentText()}%`,
                    fee !== null
                        ? formatDesignUnits(-fee) : "—"],
                ["Your entry", entry !== null
                    ? formatDesignUnits(-entry) : "—"],
                ["Up on this match", net !== null
                    ? formatDesignUnits(net,
                        { sign: true, usdt: true }) : "—"]
            ];
        } else {
            rows = [
                [entry !== null
                    ? `Pot, two entries of ` +
                        formatDesignUnits(entry) : "Pot",
                    pot !== null
                        ? formatDesignUnits(pot) : "—"],
                [`Fee, ${feePercentText()}%`,
                    fee !== null
                        ? formatDesignUnits(-fee) : "—"],
                [match.opponent
                    ? `${match.opponent} got`
                    : "Opponent got",
                    prize !== null
                        ? formatDesignUnits(prize) : "—"],
                ["Your entry, not returned", entry !== null
                    ? formatDesignUnits(-entry, { usdt: true })
                    : "—"]
            ];
        }
        for (const [k, v] of rows) {
            const line = el("div", "r sb p3d-trust__kv");
            line.append(el("span", "t sm m", k),
                el("span", "t", String(v)));
            box.appendChild(line);
        }
        // Meta: rating before → after · duration · match id,
        // each part only when the record holds it.
        const meta = [
            Number.isFinite(match.ratingBefore) &&
                    Number.isFinite(match.ratingAfter)
                ? `Rating ${match.ratingBefore.toLocaleString()} ` +
                    `→ ${match.ratingAfter.toLocaleString()}`
                : "",
            formatMatchDuration(match.startedAt,
                match.playedAt),
            match.matchId !== null &&
                    match.matchId !== undefined
                ? `Match ${shortMatchId(match.matchId)}` : ""
        ].filter(Boolean).join(" · ");
        if (meta) {
            box.appendChild(el("div",
                "t sm m p3d-trust__detail-meta", meta));
        }
        const actions = el("div", "r wr");
        setVar(actions, "--g", ".6em");
        if (typeof this.onReplay === "function") {
            const b = protoButton(this.doc, "REPLAY",
                "s p3d-trust__btn p3d-trust__replay",
                () => this.onReplay(match));
            this.replayButton = b;
            actions.appendChild(b);
        }
        if (typeof this.onReport === "function") {
            const b = protoButton(this.doc, "REPORT A PROBLEM",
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
        // Design artboard 102 is exactly: LAST 30 DAYS 2x2,
        // FORM, Worth practising, All matches, footer. The
        // Step 213 extra profile-stats grid (matches/wins/
        // rating/level/XP/streaks/winnings) is trimmed in
        // Step 214 - those figures live on Profile.
        this.statEls = {};

        // LAST 30 DAYS shot aggregates (backend2 payload;
        // null/missing = dash, never sample numbers).
        // Design cells: label, value, arrow + delta words
        // ("Up 4 points" / "Down 2 points" / "No change" /
        // "1.4 s quicker"), then the count sub-line.
        const last30 = Number.isFinite(g.matchesInWindow)
            ? g.matchesInWindow
            : (Number.isFinite(g.last30Matches)
                ? g.last30Matches : null);
        this.bodyEl.appendChild(protoSec(this.doc,
            last30 !== null
                ? `LAST 30 DAYS · ${last30} MATCHES`
                : "LAST 30 DAYS"));
        const pct = (v) => Number.isFinite(v)
            ? `${Math.round(Math.abs(v) <= 1 ? v * 100 : v)}%`
            : "—";
        const pointsDelta = (v) => {
            if (!Number.isFinite(v)) return ["", "—"];
            const points = Math.round(
                Math.abs(v) <= 1 ? v * 100 : v);
            if (points === 0) return ["—", "No change"];
            return [points > 0 ? "↑" : "↓",
                `${points > 0 ? "Up" : "Down"} ` +
                `${Math.abs(points)} ` +
                `${Math.abs(points) === 1 ? "point" : "points"}`];
        };
        const d = (g.deltas && typeof g.deltas === "object")
            ? g.deltas : {};
        const count = (...values) => {
            for (const v of values) {
                if (Number.isFinite(v)) return v;
            }
            return null;
        };
        const potting = count(g.pottingShotsInWindow,
            g.pottingShots);
        const shots = count(g.shotsInWindow, g.shots);
        const breaks = count(g.breaksInWindow, g.breaks);
        const breakWins = count(g.successfulBreaksInWindow,
            g.successfulBreaks);
        const avgDeltaMs = g.avgShotTimeMsDelta ??
            g.avgShotTimeDeltaMs ?? d.avgShotTimeMs;
        const avgDelta = !Number.isFinite(avgDeltaMs)
            ? ["", "—"]
            : (Math.abs(avgDeltaMs) < 50
                ? ["—", "No change"]
                : [avgDeltaMs < 0 ? "↓" : "↑",
                    `${(Math.abs(avgDeltaMs) / 1000)
                        .toFixed(1)} s ` +
                    `${avgDeltaMs < 0 ? "quicker" : "slower"}`]);
        const runDeltaValue = g.longestRunDelta ?? d.longestRun;
        const runDelta = !Number.isFinite(runDeltaValue)
            ? ["", "—"]
            : (runDeltaValue === 0
                ? ["—", "No change"]
                : [runDeltaValue > 0 ? "↑" : "↓",
                    `${runDeltaValue > 0 ? "Up" : "Down"} ` +
                    `${Math.abs(runDeltaValue)} ` +
                    `${Math.abs(runDeltaValue) === 1
                        ? "ball" : "balls"}`]);
        const shotCells = [
            [pct(g.potRate), "POT RATE",
                pointsDelta(g.potRateDelta ?? d.potRate),
                potting !== null && shots !== null
                    ? `${potting} of ${shots} shots potted`
                    : ""],
            [pct(g.breakSuccess), "BREAK SUCCESS",
                pointsDelta(
                    g.breakSuccessDelta ?? d.breakSuccess),
                breakWins !== null && breaks !== null
                    ? `A ball down on ${breakWins} of ` +
                        `${breaks} breaks`
                    : ""],
            [Number.isFinite(g.avgShotTimeMs)
                ? `${(g.avgShotTimeMs / 1000).toFixed(1)} s`
                : "—", "AVERAGE SHOT TIME", avgDelta,
                "Out of your 30 seconds"],
            [Number.isFinite(g.longestRun)
                ? `${g.longestRun} ` +
                    `${g.longestRun === 1 ? "ball" : "balls"}`
                : "—", "LONGEST RUN", runDelta,
                // "Your best ever is N" only when an all-time
                // figure is actually sent; the 30-day payload
                // does not hold one, so no line is invented.
                Number.isFinite(g.bestLongestRun)
                    ? `Your best ever is ${g.bestLongestRun}`
                    : ""]
        ];
        const shotGrid = el("div",
            "gd2 p3d-trust__shot-stats");
        setVar(shotGrid, "--m", "14em");
        setVar(shotGrid, "--g", ".6em");
        this.shotStatEls = {};
        for (const [value, label, [arrow, deltaText], sub]
                of shotCells) {
            const cell = el("div", "st p3d-trust__stat");
            cell.appendChild(el("span", "lb", label));
            const valueEl = el("b",
                "p3d-trust__stat-value", String(value));
            cell.appendChild(valueEl);
            const deltaEl = el("span",
                "t sm p3d-trust__delta");
            if (arrow) {
                const arrowEl = el("span",
                    "p3d-trust__delta-arrow", arrow);
                arrowEl.setAttribute("aria-hidden", "true");
                deltaEl.appendChild(arrowEl);
                deltaEl.appendChild(
                    el("span", null, ` ${deltaText}`));
            } else {
                deltaEl.textContent = deltaText;
            }
            cell.appendChild(deltaEl);
            if (sub) {
                cell.appendChild(el("span",
                    "t sm m p3d-trust__subline", sub));
            }
            shotGrid.appendChild(cell);
            this.shotStatEls[label] = valueEl;
        }
        this.bodyEl.appendChild(shotGrid);

        // Recent form: the server's W/L list, in its order.
        const form = Array.isArray(g.recentForm)
            ? g.recentForm.filter((x) => x === "W" || x === "L")
            : [];
        const formCard = el("div", "cut pad c");
        const formWon = form.filter((x) => x === "W").length;
        formCard.appendChild(protoSec(this.doc, "FORM"));
        if (form.length) {
            formCard.appendChild(el("p",
                "t sm m p3d-trust__form-sub",
                `Last ${form.length} matches, newest first · ` +
                `${formWon} won`));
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
        this.bodyEl.appendChild(formCard);

        // Worth practising: the server's weakest measured
        // area only (all three measured - see the service).
        // No judgement from missing data, and no invented
        // "long pots" figure the records do not hold.
        const AREA_WORDS = { break: "Break success",
            pot: "Pot rate", run: "Longest run" };
        const worth = g.worthPractising &&
                typeof g.worthPractising === "object" &&
                AREA_WORDS[g.worthPractising.area]
            ? g.worthPractising : null;
        if (worth) {
            const card = el("div",
                "cut pad c p3d-trust__worth");
            card.appendChild(protoSec(this.doc,
                "WORTH PRACTISING"));
            card.appendChild(el("p", "nm",
                AREA_WORDS[worth.area]));
            if (Number.isFinite(worth.value)) {
                const shown = worth.area === "run"
                    ? `${worth.value} ` +
                        `${worth.value === 1 ? "ball" : "balls"}`
                    : pct(worth.value);
                card.appendChild(el("p", "t sm m",
                    `${shown} in the last 30 days. ` +
                    "It's your lowest number."));
            }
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
            const all = protoButton(this.doc, "Match history",
                "w p3d-trust__btn p3d-trust__all-matches",
                () => this.onNavigate("match-history"));
            this.allMatchesButton = all;
            this.bodyEl.appendChild(all);
        }

        // Design footer, sentence for sentence, with the
        // real window count.
        this.bodyEl.appendChild(el("p",
            "t sm m p3d-trust__window-note",
            last30 !== null
                ? `From your last 30 days: ${last30} ` +
                    `${last30 === 1 ? "match" : "matches"}. ` +
                    "Arrows compare with the 30 days before. " +
                    "With this few matches, the numbers " +
                    "move a lot."
                : "Arrows compare with the 30 days before. " +
                    "With this few matches, the numbers " +
                    "move a lot."));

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
 * Design reason rows (FinalReportP/L), word for word, mapped
 * to the backend's five categories: a shot that did not go
 * where aimed is a bug report; result/payout is payment;
 * abuse, cheating and connection are match reports;
 * something else is other. ("account" stays a valid backend
 * category via chooseCategory, but the design has no row
 * for it.)
 */
export const REPORT_REASONS = Object.freeze([
    Object.freeze({ id: "shot-aim",
        label: "A shot didn’t go where I aimed",
        category: "bug" }),
    Object.freeze({ id: "result-payout",
        label: "The result or the payout looks wrong",
        category: "payment" }),
    Object.freeze({ id: "abusive-chat",
        label: "The other player was abusive in chat",
        category: "match" }),
    Object.freeze({ id: "cheated",
        label: "I think the other player cheated",
        category: "match" }),
    Object.freeze({ id: "connection",
        label: "A connection problem cost me the match",
        category: "match" }),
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
        return "Choose what happened.";
    }
    // The design textarea is optional ("Tell us what you saw
    // (optional)"); the chosen reason is the report, and the
    // words, when given, ride with it.
    const text = typeof message === "string" ? message.trim() : "";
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
     * @param {Function} [options.onNavigate] - ("match-history")
     *   for the design BACK TO HISTORY button; without it the
     *   sent panel falls back to onBack, never a dead button
     * @param {string} [options.matchId] - the match this is about
     * @param {Document} [options.document]
     */
    constructor(options = {}) {
        const {
            supportClient = null,
            onBack = null,
            onWallet = null,
            onNavigate = null,
            matchId = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;
        super({ doc, title: "Report a problem", onBack, onWallet });
        this.supportClient = supportClient;
        this.onNavigate = onNavigate;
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
        this.submitState = "idle";
        this.statusText = "";
        this._render();
    }

    /** Prefilled match card (history detail / result). */
    setMatchContext(match) {
        this.matchContext = match && typeof match === "object"
            ? match : null;
        this.matchId = this.matchContext
            ? (this.matchContext.matchId || this.matchId)
            : this.matchId;
        this.submitState = "idle";
        this.statusText = "";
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

        // The backend needs a message; the design words are
        // optional, so the chosen reason leads and the
        // player's words follow it. Staff read the exact
        // design reason, never a bare category.
        const reason = REPORT_REASONS.find(
            (r) => r.id === this.reason);
        const details = this.message.trim();
        const composed = reason
            ? reason.label + (details ? `\n${details}` : "")
            : details;
        if (composed.length > REPORT_MESSAGE_MAX) {
            this.submitState = "error";
            this.statusText =
                `Keep it under ${REPORT_MESSAGE_MAX} characters.`;
            this._render();
            return null;
        }

        let result = null;
        try {
            result = await client.reportProblem({
                category: this.category,
                message: composed,
                matchId: this.matchId
            });
        } catch {
            result = null;
        }

        if (result && result.ok === true) {
            this.submitState = "success";
            this.lastReport = result.report || null;
            this.sentReason = reason ? reason.label : "";
            this.message = "";
            this.statusText = "REPORT SENT";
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

        if (this.submitState === "success") {
            this.bodyEl.appendChild(this._sentPanel());
        } else {
            const card = el("div",
                "cut pad c p3d-trust__report-form");
            if (this.matchContext || this.matchId) {
                card.appendChild(this._matchCard());
            } else {
                card.appendChild(el("p", "t m",
                    "Tell us what went wrong. Your report is " +
                    "saved with your account, and you can see " +
                    "its status below."));
            }

            card.appendChild(el("span", "lb", "WHAT HAPPENED"));
            const group = el("div",
                "p3d-trust__reasons");
            group.setAttribute("role", "radiogroup");
            group.setAttribute("aria-label", "What happened");
            this.categoryButtons = {};
            this.reasonButtons = {};
            for (const reason of REPORT_REASONS) {
                const on = this.reason === reason.id;
                const row = el("button",
                    "p3d-trust__reason-row " +
                    `p3d-trust__reason-${reason.id} ` +
                    `p3d-trust__category-${reason.category}` +
                    (on ? " on" : ""));
                row.type = "button";
                row.setAttribute("role", "radio");
                row.setAttribute("aria-checked",
                    on ? "true" : "false");
                row.setAttribute("aria-pressed",
                    on ? "true" : "false");
                row.setAttribute("data-reason", reason.id);
                row.setAttribute("data-category",
                    reason.category);
                const dot = el("span",
                    "p3d-trust__radio" + (on ? " on" : ""));
                dot.setAttribute("aria-hidden", "true");
                row.append(dot, el("span", null, reason.label));
                row.addEventListener("click",
                    () => this.chooseReason(reason.id));
                this.reasonButtons[reason.id] = row;
                if (!this.categoryButtons[reason.category]) {
                    this.categoryButtons[reason.category] = row;
                }
                group.appendChild(row);
            }
            card.appendChild(group);

            const area = el("textarea",
                "in p3d-trust__textarea p3d-trust__message");
            area.value = this.message;
            area.maxLength = REPORT_MESSAGE_MAX;
            area.setAttribute("maxlength",
                String(REPORT_MESSAGE_MAX));
            area.setAttribute("aria-label",
                "Tell us what you saw");
            area.setAttribute("placeholder",
                "Tell us what you saw (optional)");
            area.addEventListener("input", () => {
                this.message = String(area.value || "");
            });
            this.messageEl = area;
            card.appendChild(area);

            if (this.matchContext || this.matchId) {
                card.appendChild(el("p", "t sm m",
                    "The server keeps its own record of " +
                    "every shot. We check your report " +
                    "against it."));
            }

            if (this.statusText) {
                const status = el("p",
                    "note p3d-trust__status", this.statusText);
                status.setAttribute("role", "status");
                card.appendChild(status);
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
        }

        this.bodyEl.appendChild(
            protoSec(this.doc, "Your reports"));
        this.bodyEl.appendChild(this._reportsList());

    }

    /** ABOUT THIS MATCH card, design words. */
    _matchCard() {
        const el = (t, c, x) => this._el(t, c, x);
        const m = this.matchContext || {};
        const card = el("div",
            "cut pad c p3d-trust__match-card");
        card.appendChild(el("span", "lb", "ABOUT THIS MATCH"));
        const result = m.void === true ? "Cancelled"
            : (m.won === true ? "Won"
                : (m.won === false ? "Lost" : ""));
        const title = [result,
            m.opponent ? `vs ${m.opponent}` : ""]
            .filter(Boolean).join(" · ");
        if (title) {
            card.appendChild(el("span", "nm", title));
        }
        const day = dayLabel(m.playedAt);
        const when = day
            ? `${day.toLowerCase()} ` +
                formatPlayedTime(m.playedAt)
            : formatPlayedDate(m.playedAt);
        const bits = [
            venueNameForEntry(m.entryFeeUnits),
            when.trim(),
            this.matchId
                ? `Match ${shortMatchId(this.matchId)}` : ""
        ].filter(Boolean).join(" · ");
        if (bits) {
            card.appendChild(el("span",
                "t sm m p3d-trust__match-id", bits));
        }
        return card;
    }

    /**
     * REPORT SENT, design words - with one honest change:
     * the design says "The answer comes to Notifications",
     * but no notification producer exists for problem
     * reports (SupportService only stores the row; nothing
     * writes a notification or moves its status), so the
     * status home that does exist is named instead. The
     * design NOTIFICATIONS button is likewise omitted.
     */
    _sentPanel() {
        const el = (t, c, x) => this._el(t, c, x);
        const card = el("div",
            "cut pad c p3d-trust__report-sent");
        const title = el("div", "h p3d-trust__sent-title",
            "REPORT SENT");
        setVar(title, "--z", "2.2em");
        card.appendChild(title);
        const sub = [
            this.matchId
                ? `Match ${shortMatchId(this.matchId)}` : "",
            this.sentReason || ""
        ].filter(Boolean).join(" · ");
        if (sub) {
            card.appendChild(el("p", "t m", sub));
        }
        card.appendChild(el("p", "t m",
            (this.matchId
                ? "We check it against the server’s record " +
                    "of the match. "
                : "") +
            "Its status shows below, under Your reports."));
        if (this.lastReport &&
                this.lastReport.id !== undefined &&
                this.lastReport.id !== null) {
            card.appendChild(el("p",
                "t sm m p3d-trust__report-ref",
                `Reference: ${this.lastReport.id}`));
        }
        if (typeof this.onNavigate === "function") {
            const back = protoButton(this.doc,
                "BACK TO HISTORY",
                "l w p3d-trust__btn p3d-trust__back-history",
                () => this.onNavigate("match-history"));
            this.backHistoryButton = back;
            card.appendChild(back);
        } else if (typeof this.onBack === "function") {
            const back = protoButton(this.doc, "BACK",
                "l w p3d-trust__btn p3d-trust__back-history",
                () => this.onBack());
            this.backHistoryButton = back;
            card.appendChild(back);
        }
        return card;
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

/**
 * STILL STUCK? rows (FinalHelpP/L). "Message support" is
 * the report page; its design sub-line ("The answer comes
 * to Notifications") is not claimed - no notification
 * producer exists for problem reports, so the status home
 * that exists is named. See ReportProblemView._sentPanel.
 */
export const HELP_LINKS = Object.freeze([
    Object.freeze({
        id: "report",
        label: "Message support",
        hint: "Tell us what went wrong. You can see its " +
            "status under Report a problem."
    }),
    Object.freeze({
        id: "match-history",
        label: "Match history",
        hint: "Every match, with the pot, the fee and " +
            "your result"
    }),
    Object.freeze({
        id: "fair-play",
        label: "Fair play",
        hint: "How a match is judged"
    })
]);

/**
 * COMMON QUESTIONS (FinalHelpP/L), word for word, with the
 * design's 90 seconds corrected to the real 120-second
 * reconnect window. The cost answer's 10% / 1.80 example
 * is the default fee; HelpView reworks it at the
 * server-configured display fee when that differs.
 */
export const HELP_QUESTIONS = Object.freeze([
    Object.freeze({ id: "judged",
        q: "How is a match judged?",
        a: "Your phone sends aim, power and spin. The " +
            "server runs the shot and tells both players " +
            "where the balls stopped." }),
    Object.freeze({ id: "cost",
        q: "What does a match cost?",
        a: "Only your entry. The fee is 10% of the pot " +
            "and comes out of the winner’s side: two " +
            "entries of 1 USDT make a pot of 2, and the " +
            "winner gets 1.80." }),
    Object.freeze({ id: "connection",
        q: "What if my connection drops?",
        a: "You have 120 seconds to come back, and the " +
            "server holds the table meanwhile. Your shot " +
            "clock keeps running; a shot that times out " +
            "is a foul, not a loss. If you’re not back " +
            "in time, the match goes to the other " +
            "player. If you both drop, the match is " +
            "cancelled and both entries are returned." }),
    Object.freeze({ id: "withdrawal",
        q: "When does a withdrawal arrive?",
        a: "A person may check a withdrawal before it’s " +
            "sent. Its status shows in Wallet, under " +
            "Activity." }),
    Object.freeze({ id: "wrong",
        q: "Something looked wrong in a match",
        a: "Open Match history, pick the match and tap " +
            "Report a problem. The server keeps its own " +
            "record of every shot." }),
    Object.freeze({ id: "play-less",
        q: "I want to play less",
        a: "Limits and time check lets you cap " +
            "deposits, set a reminder, or pause paid " +
            "matches for a day or longer." })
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

        this.bodyEl.appendChild(el("div", "lb",
            "COMMON QUESTIONS"));
        const faq = el("div", "lst p3d-trust__faq");
        this.faqButtons = {};
        // Design default: the connection answer open.
        if (!this._faqOpen) {
            this._faqOpen = new Set(["connection"]);
        }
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
                    "t m p3d-trust__faq-a",
                    this._answerText(item)));
            }
        }
        this.bodyEl.appendChild(faq);

        // Link rows render only when wired - never dead rows.
        if (typeof this.onNavigate === "function") {
            this.bodyEl.appendChild(el("div", "lb",
                "STILL STUCK?"));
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

    }

    /**
     * The cost answer at the real display fee: design words
     * at the 10% default, the same sentence reworked when
     * the server-configured fee differs.
     */
    _answerText(item) {
        if (item.id !== "cost") return item.a;
        const bps = getDisplayFeeBps();
        if (bps === 1000) return item.a;
        const winner = 2_000_000 -
            Math.floor(2_000_000 * bps / 10000);
        return `Only your entry. The fee is ` +
            `${feePercentText()}% of the pot and comes ` +
            "out of the winner’s side: two entries of " +
            "1 USDT make a pot of 2, and the winner gets " +
            `${formatDesignUnits(winner)}.`;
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

        // Design sheet (FinalInstallP/L): title, sub,
        // benefits - minus the alerts benefit, which no
        // push implementation backs (see INSTALL_SHEET_COPY).
        const hero = el("div",
            "cut on pad c p3d-trust__hero p3d-trust__install");
        hero.appendChild(protoIcon(this.doc, "ball8"));
        const title = el("div", "h",
            state === "installed"
                ? "You're already playing as an app"
                : INSTALL_SHEET_COPY.title);
        setVar(title, "--z", "2.2em");
        hero.appendChild(title);
        hero.appendChild(el("p", "t m",
            state === "installed"
                ? "8BALLX is on your home screen and opens " +
                    "full screen. Nothing more to do."
                : INSTALL_SHEET_COPY.sub));
        if (state !== "installed") {
            for (const benefit of INSTALL_SHEET_COPY.benefits) {
                const line = el("div",
                    "p3d-trust__benefit t");
                const tick = el("span",
                    "p3d-trust__check", "✓");
                tick.setAttribute("aria-hidden", "true");
                line.append(tick, el("span", null, benefit));
                hero.appendChild(line);
            }
        }
        this.bodyEl.appendChild(hero);

        if (state === "installed") {
            this.bodyEl.appendChild(el("p",
                "t m p3d-trust__installed",
                "Nothing more to do."));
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
        } else if (state === "ios") {
            const card = el("div", "cut pad c");
            const steps = el("div",
                "p3d-trust__steps p3d-trust__ios-steps");
            INSTALL_SHEET_COPY.iosSteps.forEach((text, i) => {
                const step = el("div", "step");
                step.appendChild(el("b", null, String(i + 1)));
                step.appendChild(el("span", "t", text));
                steps.appendChild(step);
            });
            card.appendChild(steps);
            this.bodyEl.appendChild(card);
            if (typeof this.onBack === "function") {
                const gotIt = protoButton(this.doc, "GOT IT",
                    "l w p3d-trust__btn p3d-trust__got-it",
                    () => this._dismiss());
                this.gotItButton = gotIt;
                this.bodyEl.appendChild(gotIt);
            }
        } else {
            // Honest fallback: no offer from this browser,
            // and nothing is locked behind the app.
            this.bodyEl.appendChild(el("p",
                "t m p3d-trust__install-fallback",
                "Your browser hasn't offered an install " +
                "option here. On many browsers, look for " +
                "Install or Add to Home Screen in the " +
                "browser menu. You can keep playing in " +
                "the browser - nothing is locked behind " +
                "the app."));
        }

        if (typeof this.onBack === "function") {
            const notNow = protoButton(this.doc, "Not now",
                "q w p3d-trust__btn p3d-trust__not-now",
                () => this._dismiss());
            this.notNowButton = notNow;
            this.bodyEl.appendChild(notNow);
        }
        // Design: "We ask once. It stays in Settings." The
        // first half is not true - Not now snoozes the card
        // for INSTALL_SNOOZE_DAYS - so the true version is
        // said. The Settings half is true.
        this.bodyEl.appendChild(el("p",
            "t sm m p3d-trust__ask-note",
            `Not now hides this for ${INSTALL_SNOOZE_DAYS} ` +
            "days. It stays in Settings."));

    }

    /** GOT IT / Not now: snooze the card, leave the sheet. */
    _dismiss() {
        if (this.installPrompt &&
                typeof this.installPrompt.snooze === "function") {
            this.installPrompt.snooze();
        }
        if (typeof this.onBack === "function") {
            this.onBack();
        }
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

/** The real reconnect window, in seconds (design: 90). */
export const RECONNECT_WINDOW_SECONDS = 120;

export class ReconnectOverlay {

    /**
     * @param {object} [options]
     * @param {Document} [options.document]
     * @param {Function} [options.now]
     * @param {Function} [options.setIntervalFn]
     * @param {Function} [options.clearIntervalFn]
     * @param {Function} [options.onRetry] - TRY AGAIN NOW;
     *   the button renders only when wired (the caller owns
     *   the socket; an unwired button would be a fake)
     */
    constructor(options = {}) {
        const {
            document: doc =
                (typeof document !== "undefined" ? document : null),
            now = () => Date.now(),
            setIntervalFn = (fn, ms) => setInterval(fn, ms),
            clearIntervalFn = (id) => clearInterval(id),
            onRetry = null
        } = options;
        this.doc = doc;
        this.now = now;
        this._setInterval = setIntervalFn;
        this._clearInterval = clearIntervalFn;
        this.onRetry = onRetry;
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
            "h p3d-trust__reconnect-title", "RECONNECTING");
        setVar(this.titleEl, "--z", "2.6em");
        this.bodyEl = pel(doc, "p",
            "t m p3d-trust__reconnect-body", "");
        status.append(this.titleEl, this.bodyEl);
        card.appendChild(status);

        // Only rendered when a real deadline was handed in.
        const countdownRow = pel(doc, "div", "r ce");
        this.countdownEl = pel(doc, "div",
            "p3d-trust__countdown", "");
        this.countdownEl.setAttribute("aria-hidden", "true");
        this.countdownLabelEl = pel(doc, "div",
            "t sm p3d-trust__countdown-label " +
            "p3d-trust__countdown-sub", "");
        countdownRow.append(this.countdownEl,
            this.countdownLabelEl);
        countdownRow.style.display = "none";
        this.countdownRowEl = countdownRow;
        card.appendChild(countdownRow);

        this.linesEl = pel(doc, "div",
            "c p3d-trust__reconnect-lines");
        setVar(this.linesEl, "--g", ".5em");
        card.appendChild(this.linesEl);

        this.retryButton = protoButton(doc, "TRY AGAIN NOW",
            "l w p3d-trust__btn p3d-trust__retry",
            () => {
                if (typeof this.onRetry === "function") {
                    this.onRetry();
                }
            });
        this.retryButton.style.display = "none";
        card.appendChild(this.retryButton);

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
     * Your own connection dropped (FinalReconnectP/L, with
     * the design's 90 corrected to the real 120).
     * @param {object} [options]
     * @param {number|string|null} [options.deadline] - epoch
     *   ms or ISO; the countdown shows only when given.
     * @param {string} [options.opponentName] - masked, as
     *   received; named in the not-back line when known
     * @param {Function} [options.onRetry] - TRY AGAIN NOW
     */
    showSelf({ deadline = null, opponentName = null,
            onRetry = null } = {}) {
        const who = typeof opponentName === "string" &&
                opponentName.trim()
            ? opponentName : "your opponent";
        return this._show("self", {
            title: "RECONNECTING",
            body: "Your connection dropped. Trying again.",
            lines: [
                "The server is holding the table.",
                "Balls, turn and pot stay exactly as " +
                    "they were.",
                "Your 30-second shot clock keeps running. " +
                    "A shot that times out is a foul, " +
                    "not a loss.",
                `Not back within ${RECONNECT_WINDOW_SECONDS} ` +
                    `seconds: the match goes to ${who}.`,
                "If both players drop, the match is " +
                    "cancelled and both entries are returned."
            ],
            deadline,
            countdownLabel:
                `left to get back, out of ` +
                `${RECONNECT_WINDOW_SECONDS}`,
            onRetry
        });
    }

    /**
     * The opponent's connection dropped (FinalOppAwayP/L).
     * `name` is shown exactly as received - callers pass it
     * masked. The "you win X USDT" line shows only when the
     * prize is actually known.
     */
    showOpponent({ name = null, deadline = null,
            prizeUnits = null } = {}) {
        const who = typeof name === "string" && name.trim()
            ? name : "Your opponent";
        const prizeKnown = Number.isFinite(prizeUnits) &&
            prizeUnits > 0;
        return this._show("opponent", {
            title: `${who} lost connection`,
            body: prizeKnown
                ? "Play on. Not back in time: you win " +
                    `${formatDesignUnits(prizeUnits)} USDT`
                : "Play on. Not back in time: the match " +
                    "goes to you.",
            lines: [],
            deadline,
            countdownLabel: "",
            onRetry: null
        });
    }

    _show(variant, { title, body, lines, deadline,
            countdownLabel, onRetry }) {
        if (!this.element) return false;
        this.variant = variant;
        this.element.className = "px ly ov " +
            "p3d-trust-reconnect" +
            (variant === "opponent"
                ? " p3d-trust-reconnect--opponent" : "");
        this.titleEl.textContent = title;
        this.bodyEl.textContent = body;
        this.element.setAttribute("aria-label", title);
        clearNode(this.linesEl);
        for (const line of lines || []) {
            this.linesEl.appendChild(pel(this.doc, "p",
                "t sm p3d-trust__reconnect-line", line));
        }
        this.linesEl.style.display =
            lines && lines.length ? "" : "none";
        if (typeof onRetry === "function") {
            this.onRetry = onRetry;
        }
        this.retryButton.style.display =
            variant === "self" &&
                typeof this.onRetry === "function"
                ? "" : "none";
        this._countdownLabel = countdownLabel || "";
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
            this.countdownRowEl.style.display = "none";
            this.countdownEl.style.display = "none";
            this.countdownLabelEl.style.display = "none";
            this.countdownEl.textContent = "";
            this.countdownLabelEl.textContent = "";
            return;
        }
        this.countdownRowEl.style.display = "";
        this.countdownEl.style.display = "";
        this.countdownLabelEl.style.display =
            this._countdownLabel ? "" : "none";
        this.countdownLabelEl.textContent =
            this._countdownLabel || "";
        const seconds = Math.max(0,
            Math.ceil((this.deadline - this.now()) / 1000));
        this.countdownEl.textContent = `${seconds} s`;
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

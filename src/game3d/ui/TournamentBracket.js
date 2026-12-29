import { ensureProtoTheme } from "./protoTheme.js";
import { paintGlyphIcon } from "./resourceArt.js";

// ============================================================
// TOURNAMENT BRACKET - the board, and nothing else
// ============================================================
//
// Draws a persisted bracket. That is the entire job.
//
// ---- WHY THIS IS ITS OWN FILE ----
// The bracket is needed in two places that agree about nothing
// else: the tournament detail SCREEN, where a player registers,
// reads prizes and starts their match, and the in-match OVERLAY,
// where a player who is already at a table wants to see the board
// without leaving the game. Those two have different lifecycles,
// different navigation and different rights - the screen may
// subscribe and enter matches, the overlay may do neither.
//
// Sharing the renderer rather than the screen is what keeps that
// difference honest. Everything dangerous - fetching,
// subscribing, entering a match - lives in the callers. This file
// could not perform any of them if it tried: it has no client, no
// socket, no session and no navigation.
//
// ---- THE BRACKET IS THE SERVER'S ----
// `bracket` is the exact JSON persisted in tournaments.bracket -
// the same object every match was played against and the same one
// finalisation derived its standings from. This file walks it and
// draws it. It does not build one, seed one, decide who advances,
// or work out who is eliminated.
//
// That distinction is the whole point. A client that computed
// advancement would show a bracket that could disagree with the
// one the money was paid against, and there would be no way to
// tell which was right. So the only bracket that exists here is
// the one that arrived.
//
// ---- NO MONEY, EVER ----
// There is no prize split in this file - no percentages, no
// shares, no remainder handling, no entry fee arithmetic. The
// board shows who played whom and who won. What that was worth is
// the server's to say, and it says it elsewhere.

const STYLE_ID = "pool3d-tournament-bracket-style";

// Class names are deliberately unchanged from when these rules
// lived in TournamentDetailView. The detail screen's own
// stylesheet still supplies everything AROUND the board - card,
// header, stats, the player's own row - and these supply the
// board itself, so the two compose exactly as they did before the
// split and the screen looks identical.
const CSS = `
/* Step 293 (2026-12-22): dead tdet tick removed (stop states kept: dynamic); provably selector-only in production, no dynamic construction. */
/* ---- A BRACKET DRAWN AS A BRACKET (2026-12-08) ----
 *
 * The owner asked for a roadmap. The rounds used to be a stack of
 * lists on a phone; they are now a tree: one column a round, every
 * match centred between the two that feed it, lines joining them,
 * and the champion's place at the end. It scrolls sideways and
 * opens on the player's own next match, with the player's path
 * drawn in lime. Over it, a strip of the rounds shows how far the
 * player has come. Still only what the server's bracket says. */
.p3d-tdet__rounds { display: block; min-width: 0; }

.p3d-tdet__road {
    display: flex; align-items: center; gap: 0;
    margin: 0 0 12px; padding: 10px 12px;
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.03);
    border: 1px solid rgba(255, 255, 255, 0.08);
    overflow-x: auto; scrollbar-width: none;
}
.p3d-tdet__road::-webkit-scrollbar { display: none; }
.p3d-tdet__stop {
    flex: 0 0 auto; display: flex; flex-direction: column;
    align-items: center; gap: 5px; min-width: 46px;
}
.p3d-tdet__stop-dot {
    width: 22px; height: 22px; border-radius: 50%;
    display: grid; place-items: center;
    font: 800 11px/1 system-ui, sans-serif;
    color: rgba(255, 255, 255, 0.5);
    background: rgba(255, 255, 255, 0.05);
    border: 1.5px solid rgba(255, 255, 255, 0.22);
}
.p3d-tdet__stop-name {
    font: 800 11px/1 system-ui, sans-serif; letter-spacing: 0.1em;
    color: rgba(255, 255, 255, 0.45); white-space: nowrap;
}
.p3d-tdet__stop--won .p3d-tdet__stop-dot {
    background: #C6FF5A; border-color: #C6FF5A; color: #10160a;
}
.p3d-tdet__stop--won .p3d-tdet__stop-name { color: #C6FF5A; }
.p3d-tdet__stop--now .p3d-tdet__stop-dot {
    border-color: #C6FF5A; color: #C6FF5A;
    box-shadow: 0 0 0 3px rgba(198, 255, 90, 0.18);
}
.p3d-tdet__stop--now .p3d-tdet__stop-name { color: #fff; }
.p3d-tdet__stop--out .p3d-tdet__stop-dot {
    border-color: rgba(255, 122, 117, 0.65); color: #ff7a7a;
}
.p3d-tdet__stop--cup .p3d-tdet__stop-dot {
    border-color: rgba(233, 200, 119, 0.6); color: #e9c877;
}
.p3d-tdet__stop--cup.p3d-tdet__stop--won .p3d-tdet__stop-dot {
    background: #e9c877; border-color: #e9c877; color: #2a1f02;
}
.p3d-tdet__stop--cup.p3d-tdet__stop--won .p3d-tdet__stop-name { color: #e9c877; }
.p3d-tdet__leg {
    flex: 1 1 14px; min-width: 14px; height: 2px; margin-bottom: 13px;
    background: rgba(255, 255, 255, 0.14);
}
.p3d-tdet__leg--done { background: #C6FF5A; }

.p3d-tdet__tree {
    display: flex; align-items: stretch; gap: 0;
    overflow-x: auto; padding-bottom: 8px;
    scroll-snap-type: x proximity;
    -webkit-overflow-scrolling: touch;
}
.p3d-tdet__round {
    flex: 0 0 auto; width: clamp(150px, 42vw, 210px);
    display: flex; flex-direction: column;
    scroll-snap-align: center;
}
.p3d-tdet__round-name {
    font: 800 11px/1.4 system-ui, sans-serif;
    letter-spacing: 0.12em;
    color: rgba(255, 255, 255, 0.45);
    padding: 0 14px 8px 0; text-align: center;
}
.p3d-tdet__cells {
    flex: 1 1 auto; display: flex; flex-direction: column;
}
/* Every match has an equal share of its column, and sits in the
   middle of it: so a match is always level with the join of the
   two before it. */
.p3d-tdet__cell {
    flex: 1 1 0; min-height: 76px; position: relative;
    display: flex; align-items: center;
    padding: 5px 14px 5px 0;
}
.p3d-tdet__round + .p3d-tdet__round .p3d-tdet__cell { padding-left: 14px; }
/* The lines: out of a match to the right, down (or up) to its
   pair, and into the next round's match from the left. */
.p3d-tdet__cell--feeds::after {
    content: ""; position: absolute; right: 0; width: 14px;
    border: 0 solid rgba(255, 255, 255, 0.22);
    border-right-width: 2px;
}
.p3d-tdet__cell--feeds:nth-child(odd)::after {
    top: 50%; height: 50%; border-top-width: 2px;
    border-top-right-radius: 6px;
}
.p3d-tdet__cell--feeds:nth-child(even)::after {
    top: 0; height: 50%; border-bottom-width: 2px;
    border-bottom-right-radius: 6px;
}
.p3d-tdet__cell--fed::before {
    content: ""; position: absolute; left: 0; top: 50%;
    width: 14px; height: 2px; margin-top: -1px;
    background: rgba(255, 255, 255, 0.22);
}
.p3d-tdet__cell--path::after { border-color: #C6FF5A; }
.p3d-tdet__cell--mine.p3d-tdet__cell--fed::before { background: #C6FF5A; }

.p3d-tdet__node {
    flex: 1 1 auto; min-width: 0;
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.1);
    overflow: hidden;
}
.p3d-tdet__node--mine {
    border-color: rgba(198, 255, 90, 0.8);
    box-shadow: 0 0 0 1px rgba(198, 255, 90, 0.2), 0 0 14px rgba(198, 255, 90, 0.12);
}
.p3d-tdet__slot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 8px 10px;
    font: 700 12px/1.3 system-ui, sans-serif;
    color: rgba(255, 255, 255, 0.82);
    min-width: 0;
}
.p3d-tdet__slot + .p3d-tdet__slot {
    border-top: 1px solid rgba(255, 255, 255, 0.08);
}
.p3d-tdet__slot--won {
    color: var(--p3d-gold, #e9c877);
    background: rgba(233, 200, 119, 0.1);
}
.p3d-tdet__slot--lost { opacity: 0.42; }
.p3d-tdet__slot--tbd { opacity: 0.35; font-style: italic; }
.p3d-tdet__slot--me .p3d-tdet__who { color: #C6FF5A; }
.p3d-tdet__slot--me.p3d-tdet__slot--lost .p3d-tdet__who { color: inherit; }
.p3d-tdet__who {
    min-width: 0; overflow: hidden; text-overflow: ellipsis;
    white-space: nowrap;
}
.p3d-tdet__seed {
    flex: 0 0 auto;
    font: 700 11px/1 system-ui, sans-serif;
    letter-spacing: 0.08em;
    color: rgba(255, 255, 255, 0.35);
}

/* The champion's place, at the end of the road. */
.p3d-tdet__round--cup { width: clamp(120px, 34vw, 170px); }
.p3d-tdet__cup {
    flex: 1 1 auto; min-width: 0; text-align: center;
    padding: 12px 8px; border-radius: 12px;
    border: 1px dashed rgba(233, 200, 119, 0.45);
    background: rgba(233, 200, 119, 0.05);
}
.p3d-tdet__cup-icon { font: 400 22px/1 system-ui, sans-serif; }
.p3d-tdet__cup-name {
    margin-top: 6px; font: 800 12px/1.3 system-ui, sans-serif;
    color: rgba(255, 255, 255, 0.4);
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.p3d-tdet__cup--won {
    border-style: solid; border-color: #e9c877;
    background: rgba(233, 200, 119, 0.14);
    box-shadow: 0 0 18px rgba(233, 200, 119, 0.2);
}
.p3d-tdet__cup--won .p3d-tdet__cup-name { color: #e9c877; }

.p3d-tdet__empty {
    padding: clamp(18px, 3vw, 34px) 8px;
    text-align: center;
    font: 600 clamp(11px,1vw,12px)/1.6 system-ui, sans-serif;
    color: rgba(255, 255, 255, 0.55);
}

/* Wave 26 B15 bracket: prototype .bkt/.rnd/.mtc over the
   server board. Scores are not in the persisted bracket, so
   no score figure is invented. */
.px .p3d-tdet__tree { gap:2.4em; padding:.4em .2em 1em; min-height:22em; }
.px .p3d-tdet__round { width:18em; gap:1em; }
.px .p3d-tdet__round-name { font:800 1.5em/1 var(--fc); letter-spacing:.03em; text-transform:uppercase; color:var(--tx); padding:0; text-align:left; }
.px .p3d-tdet__cells { justify-content:space-around; gap:1em; }
.px .p3d-tdet__cell { min-height:0; padding:0; }
.px .p3d-tdet__cell--feeds::after, .px .p3d-tdet__cell--fed::before { display:none; }
.px .p3d-tdet__node { border:0; border-radius:0; background:transparent; overflow:visible; }
.px .p3d-tdet__slot { padding:.55em .8em; font:700 1.3em/1 var(--fb); color:var(--tx); gap:.6em; justify-content:flex-start; }
.px .p3d-tdet__slot + .p3d-tdet__slot { border-top:1px solid var(--ln); }
.px .p3d-tdet__slot--won { color:var(--li); background:transparent; }
.px .p3d-tdet__slot--lost { color:var(--mu); opacity:1; }
.px .p3d-tdet__slot--tbd { color:var(--mu); opacity:1; font-style:normal; }
.px .p3d-tdet__seed { font:700 max(11px,1.05em)/1 var(--fb); color:var(--mu); margin-left:auto; }
.px .p3d-tdet__cup { border:0; border-radius:0; background:transparent; }
.px .p3d-tdet__cup-name { font:700 1.3em/1 var(--fb); color:var(--mu); }
.px .p3d-tdet__cup--won .p3d-tdet__cup-name { color:var(--go); }
.px .p3d-tdet__empty { font:600 1.3em/1.35 var(--fb); color:var(--mu); }
.px .p3d-tdet__road { border:0; border-radius:0; background:rgba(237,239,232,.05); }

/* Step 328 Batch C: bracket density - semi/final visible in one
   portrait frame (grouped rounds, design-style), rounds as
   fitting columns in landscape/desktop, rounded green-black,
   lime #c6ff5a. Board data/rendering logic untouched. */
.px.p3d-tdet__rounds .p3d-tdet__road { padding:7px 10px;
    margin:0 0 8px; border-radius:12px; background:#0d120d;
    border:1px solid rgba(237,239,232,.09); }
.px.p3d-tdet__rounds .p3d-tdet__stop { min-width:42px; gap:3px; }
.px.p3d-tdet__rounds .p3d-tdet__stop-dot { width:20px; height:20px;
    font-size:11px; }
.px.p3d-tdet__rounds .p3d-tdet__stop-name { font-size:11px; }
.px.p3d-tdet__rounds .p3d-tdet__tree { gap:10px; padding:0;
    min-height:0; overflow:visible; align-items:start; }
.px.p3d-tdet__rounds .p3d-tdet__round { flex:1 1 0; width:auto;
    min-width:0; gap:7px; }
.px.p3d-tdet__rounds .p3d-tdet__round-name { font-size:14px;
    letter-spacing:.08em; }
.px.p3d-tdet__rounds .p3d-tdet__cells { gap:7px;
    justify-content:flex-start; }
.px.p3d-tdet__rounds .p3d-tdet__node { border-radius:12px;
    clip-path:none; background:#161f16;
    border:1px solid rgba(237,239,232,.1); overflow:hidden; }
.px.p3d-tdet__rounds .p3d-tdet__node::before { display:none; }
.px.p3d-tdet__rounds .p3d-tdet__node--mine {
    border-color:rgba(198,255,90,.65); background:#161f16; }
.px.p3d-tdet__rounds .p3d-tdet__slot { padding:6px 9px;
    font-size:13px; gap:7px; min-height:38px; }
.px.p3d-tdet__rounds .p3d-tdet__slot .avw { width:26px;
    height:26px; padding:0; font-size:12px; display:grid;
    place-items:center; border-radius:50%; clip-path:none;
    background:#20291a; }
.px.p3d-tdet__rounds .p3d-tdet__seed { font-size:11px; }
.px.p3d-tdet__rounds .p3d-tdet__cup { padding:10px 8px;
    border-radius:12px; clip-path:none; background:#161f16;
    border:1px dashed rgba(247,210,80,.45); gap:3px; }
.px.p3d-tdet__rounds .p3d-tdet__cup::before { display:none; }
.px.p3d-tdet__rounds .p3d-tdet__cup-icon { font-size:19px; }
.px.p3d-tdet__rounds .p3d-tdet__cup-name { font-size:13px; }
.px.p3d-tdet__rounds .p3d-tdet__empty { font-size:13px;
    padding:14px 4px; }
@media (max-width:620px) {
    /* Portrait: grouped rounds stacked (QUARTER/SEMI/FINAL all
       in frame), each match one compact row. */
    .px.p3d-tdet__rounds .p3d-tdet__tree {
        flex-direction:column; gap:12px; }
    .px.p3d-tdet__rounds .p3d-tdet__round { width:100%; }
    .px.p3d-tdet__rounds .p3d-tdet__node { display:flex; }
    .px.p3d-tdet__rounds .p3d-tdet__slot { flex:1 1 0;
        min-width:0; }
    .px.p3d-tdet__rounds .p3d-tdet__slot + .p3d-tdet__slot {
        border-top:0; border-left:1px solid rgba(237,239,232,.1); }
}

/* Step 340 Bracket board (FinalBracketP/L): grouped round
   cards r16, 47px match rows, round-name labels, cup card;
   P rounds stacked full width, L rounds side by side. */
.px.p3d-tdet__rounds .p3d-tdet__node{border-radius:16px}
.px.p3d-tdet__rounds .p3d-tdet__slot{min-height:47px}
.px.p3d-tdet__rounds .p3d-tdet__round-name{
  letter-spacing:.1em;color:#a9b2a2}
.px.p3d-tdet__rounds .p3d-tdet__cup{border-radius:16px}
.px.p3d-tdet__rounds .p3d-tdet__node{
  animation:s340rise .35s ease both}
@keyframes s340rise{from{opacity:0;transform:translateY(6px)}
  to{opacity:1;transform:none}}
@media (max-width:620px){
  .px.p3d-tdet__rounds .p3d-tdet__slot{min-height:44px}
}
@media (prefers-reduced-motion:reduce){
  .px.p3d-tdet__rounds *{animation:none!important;
    transition:none!important}}

`;

/** Injects the board's rules once per document. */
export function ensureBracketStyle(doc) {

    if (!doc || doc.getElementById(STYLE_ID)) {
        return false;
    }

    const style = doc.createElement("style");

    style.id = STYLE_ID;
    style.textContent = CSS;

    doc.head.appendChild(style);

    return true;

}

/**
 * What a round is called, counting back from the final.
 *
 * Naming only. The number of rounds is the server's - it comes
 * from the persisted bracket - and nothing here infers how big a
 * tournament is or who is left in it.
 */
/** The same, short enough for the road strip. */
export function shortRoundLabel(round, totalRounds) {

    const fromEnd = totalRounds - round;

    if (fromEnd === 0) {
        return "FINAL";
    }

    if (fromEnd === 1) {
        return "SEMI";
    }

    if (fromEnd === 2) {
        return "QUARTER";
    }

    return `ROUND ${round}`;

}

export function roundLabel(round, totalRounds) {

    const fromEnd = totalRounds - round;

    if (fromEnd === 0) {
        return "FINAL";
    }

    if (fromEnd === 1) {
        return "SEMI-FINALS";
    }

    if (fromEnd === 2) {
        return "QUARTER-FINALS";
    }

    return `ROUND ${round}`;

}

/**
 * A read-only bracket renderer.
 *
 * Holds no state of its own beyond the last thing it was given.
 * Callers own the data and the lifecycle; this owns the pixels.
 */
export default class TournamentBracket {

    /**
     * @param {object} [options]
     * @param {Document} [options.document] - injected for tests
     */
    constructor(options = {}) {

        this.doc = options.document ||
            (typeof document !== "undefined" ? document : null);

        // The server's roster, used only to turn a user id into a
        // name and a seed. Never used to decide anything.
        this.players = [];

        if (!this.doc) {
            this.element = null;
            return;
        }

        ensureBracketStyle(this.doc);
        ensureProtoTheme();

        this.element = this._el("div", "px p3d-tdet__rounds");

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

    /**
     * Draws a bracket.
     *
     * Always rebuilds from scratch through replaceChildren, so
     * rendering the same bracket twice produces one board rather
     * than two. That matters for the in-match overlay, which can
     * be reopened any number of times during a game.
     *
     * @param {object} [input]
     * @param {object} [input.bracket] - the persisted bracket
     * @param {Array} [input.players] - the server's roster
     * @param {string} [input.userId] - who "me" is, for highlighting
     * @param {string} [input.emptyText] - shown when there is no board
     * @returns {HTMLElement|null} the rendered root
     */
    render({
        bracket = null,
        players = [],
        userId = null,
        emptyText =
            "The bracket is drawn when the knockout fills."
    } = {}) {

        if (!this.element) {
            return null;
        }

        this.players = Array.isArray(players) ? players : [];

        this.element.replaceChildren();

        if (!bracket || !Array.isArray(bracket.matches) ||
            bracket.matches.length === 0) {

            this.element.appendChild(
                this._el("div", "emp p3d-tdet__empty", emptyText));

            return this.element;

        }

        // The server's own round count where it gave one. The
        // fallback reads the highest round PRESENT rather than
        // inferring one from the number of players, so a partial
        // bracket draws what exists instead of inventing rounds.
        const totalRounds = bracket.rounds ||
            Math.max(...bracket.matches.map((m) => m.round));

        const winnerOf = (n) =>
            (n && n.winner !== undefined && n.winner !== null)
                ? n.winner
                : (n ? n.winnerId : null);
        const isMine = (n) => Boolean(
            userId && (n.playerA === userId || n.playerB === userId));

        const champion = bracket.championId || null;

        // ---- the road: how far the player has come ----
        //
        // Read off the server's bracket and nothing else: a round is
        // "won" when the player's match in it is resolved for them,
        // "now" when they have an unresolved match in it, "out" when
        // it is resolved against them. Rounds the bracket has not
        // placed them in yet are simply ahead.
        if (userId && bracket.matches.some(isMine)) {

            const road = this._el("div", "p3d-tdet__road");
            let out = false;

            for (let round = 1; round <= totalRounds; round += 1) {

                const mine = bracket.matches.find(
                    (m) => m.round === round && isMine(m));

                let state = "";

                if (mine && !out) {
                    if (!mine.resolved) {
                        state = "now";
                    } else if (winnerOf(mine) === userId) {
                        state = "won";
                    } else {
                        state = "out";
                        out = true;
                    }
                }

                if (round > 1) {
                    road.appendChild(this._el("div",
                        "p3d-tdet__leg" +
                        (state ? " p3d-tdet__leg--done" : "")));
                }

                const stop = this._el("div",
                    "p3d-tdet__stop" +
                    (state ? ` p3d-tdet__stop--${state}` : ""));

                const dot = this._el("div", "p3d-tdet__stop-dot",
                    state === "won" || state === "out" ? "" : String(round));
                if (state === "won") paintGlyphIcon(dot, "check", 14);
                if (state === "out") paintGlyphIcon(dot, "cross", 14);
                stop.appendChild(dot);
                stop.appendChild(this._el("div", "p3d-tdet__stop-name",
                    shortRoundLabel(round, totalRounds)));

                road.appendChild(stop);

            }

            const crowned = Boolean(champion && champion === userId);

            road.appendChild(this._el("div",
                "p3d-tdet__leg" + (crowned ? " p3d-tdet__leg--done" : "")));

            const cup = this._el("div",
                "p3d-tdet__stop p3d-tdet__stop--cup" +
                (crowned ? " p3d-tdet__stop--won" : ""));
            const cupDot = this._el("div", "p3d-tdet__stop-dot");
            paintGlyphIcon(cupDot, "star", 16);
            cup.appendChild(cupDot);
            cup.appendChild(this._el("div", "p3d-tdet__stop-name", "CHAMPION"));
            road.appendChild(cup);

            this.element.appendChild(road);

        }

        // ---- the tree ----
        const tree = this._el("div", "bkt p3d-tdet__tree");
        let focus = null;

        for (let round = 1; round <= totalRounds; round += 1) {

            const nodes = bracket.matches
                .filter((m) => m.round === round);

            if (nodes.length === 0) {
                continue;
            }

            const column = this._el("div", "rnd p3d-tdet__round");

            column.appendChild(this._el(
                "div",
                "h p3d-tdet__round-name",
                roundLabel(round, totalRounds)
            ));

            const cells = this._el("div", "rm p3d-tdet__cells");

            for (const node of nodes) {

                const mine = isMine(node);

                // The player's path runs on from a match they won.
                const onward = mine && node.resolved &&
                    winnerOf(node) === userId;

                const cell = this._el("div",
                    "mw p3d-tdet__cell" +
                    (round < totalRounds ? " p3d-tdet__cell--feeds" : "") +
                    (round > 1 ? " p3d-tdet__cell--fed" : "") +
                    (mine ? " p3d-tdet__cell--mine" : "") +
                    (onward ? " p3d-tdet__cell--path" : ""));

                cell.appendChild(this._buildNode(node, userId));
                cells.appendChild(cell);

                if (mine && (!node.resolved || !focus)) {
                    focus = cell;
                }

            }

            column.appendChild(cells);
            tree.appendChild(column);

        }

        // The champion's place: a name once the server has named one.
        {
            const column = this._el("div",
                "rnd p3d-tdet__round p3d-tdet__round--cup");
            column.appendChild(this._el(
                "div", "h p3d-tdet__round-name", "CHAMPION"));

            const cells = this._el("div", "rm p3d-tdet__cells");
            const cell = this._el("div",
                "mw p3d-tdet__cell p3d-tdet__cell--fed");
            const cup = this._el("div",
                "cut pad c ce p3d-tdet__cup" +
                (champion ? " gd p3d-tdet__cup--won" : ""));

            cup.appendChild(this._el("div", "h go p3d-tdet__cup-icon", "\u265b"));
            cup.appendChild(this._el("div", "p3d-tdet__cup-name",
                champion ? this._nameFor(champion) : "To be decided"));

            cell.appendChild(cup);
            cells.appendChild(cell);
            column.appendChild(cells);
            tree.appendChild(column);
        }

        this.element.appendChild(tree);

        this._bringIntoView(tree, focus);

        return this.element;

    }

    /**
     * Opens the tree on the player's own match: sideways only, and
     * only the tree itself moves - never the page.
     */
    _bringIntoView(tree, cell) {

        if (!tree || !cell) {
            return;
        }

        const move = () => {
            try {
                const column = cell.parentNode && cell.parentNode.parentNode;
                if (!column || typeof column.offsetLeft !== "number") {
                    return;
                }
                const want = column.offsetLeft -
                    (tree.clientWidth - column.offsetWidth) / 2;
                tree.scrollLeft = Math.max(0, want);
            } catch {
                // a board that cannot scroll is still a board
            }
        };

        const view = this.doc.defaultView;

        if (view && typeof view.requestAnimationFrame === "function") {
            view.requestAnimationFrame(move);
        } else {
            move();
        }

    }

    _buildNode(node, me) {

        const el = (t, c, x) => this._el(t, c, x);

        const mine = Boolean(
            me && (node.playerA === me || node.playerB === me));

        const wrap = el(
            "div",
            "mtc cut p3d-tdet__node" +
            (mine ? " mine p3d-tdet__node--mine" : "")
        );

        // `resolved` and the winner are the server's. This does
        // not decide a winner; it reads one.
        //
        // ---- WHICH FIELD, AND WHY BOTH ----
        // The PERSISTED bracket - what GET /api/tournaments/:id
        // returns, unmapped - stores `winner`. That is what
        // TournamentBracket.advance() writes and what
        // createBracket() initialises to null.
        //
        // `winnerId` is a different object's field: the return
        // value of TournamentService.recordMatchResult(). It is
        // legitimate, it is just not a bracket node.
        //
        // This file previously read winnerId only, so on real
        // server data no node ever matched and the won/lost
        // styling silently never applied. `winner` is authoritative
        // and is read first; winnerId is still accepted so any
        // caller already passing that shape keeps working.
        const winnerOf = (n) =>
            (n && n.winner !== undefined && n.winner !== null)
                ? n.winner
                : (n ? n.winnerId : null);

        const nodeWinner = winnerOf(node);

        const slot = (userId) => {

            const row = el("div", "p3d-tdet__slot");

            if (!userId) {

                row.className += " p3d-tdet__slot--tbd";
                const blank = el("span", "cut avw");
                blank.style = blank.style || {};
                blank.style["--s"] = "2.4em";
                row.append(blank,
                    el("span", "m p3d-tdet__who",
                        "To be decided"));

                return row;

            }

            if (node.resolved) {

                row.className += nodeWinner === userId
                    ? " wn p3d-tdet__slot--won"
                    : " ls p3d-tdet__slot--lost";

            }

            if (me && userId === me) {
                row.className += " p3d-tdet__slot--me";
            }

            const av = el("span", "cut avw",
                (this._nameFor(userId) || "P").slice(0, 1)
                    .toUpperCase());
            av.style = av.style || {};
            av.style["--s"] = "2.4em";
            av.style.textAlign = "center";
            row.appendChild(av);
            row.appendChild(el(
                "span", "p3d-tdet__who", this._nameFor(userId)));
            if (node.live === true ||
                    node.status === "PLAYING" ||
                    node.status === "IN_PROGRESS") {
                row.appendChild(el("span", "tg v", "Live"));
            }

            const seed = this._seedFor(userId);

            if (seed) {

                row.appendChild(el(
                    "span", "p3d-tdet__seed", `#${seed}`));

            }

            return row;

        };

        wrap.append(slot(node.playerA), slot(node.playerB));

        return wrap;

    }

    _nameFor(userId) {

        if (!userId) {
            return null;
        }

        const player = this.players.find(
            (p) => p.userId === userId);

        return player ? player.username : "Player";

    }

    _seedFor(userId) {

        const player = this.players.find(
            (p) => p.userId === userId);

        return player ? player.seed : null;

    }

}

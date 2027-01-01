// ============================================================
// POCKET CALL UI
// ============================================================
//
// The 8-ball nomination: before shooting at the 8 the player taps
// the pocket they are calling, on the table itself.
//
// ---- ON THE TABLE (2026-12-07) ----
// The six markers used to sit in a little grid under the table,
// laid out for the old landscape camera. On the vertical table
// that grid was upside down: its top row was pockets 4 and 5,
// which the portrait camera draws at the BOTTOM of the screen, so
// a player who tapped the grid's top-left dot named the
// bottom-left pocket - and an 8 potted in the pocket they meant
// would have lost them the game.
//
// Now each marker is a ring drawn over its own pocket, placed
// through the same camera that draws the table (follow(), once a
// frame while shown). The pocket a player taps is, by
// construction, the pocket they call. What stays under the table
// is a small prompt: what to do, the pocket named, and the
// warning when they try to shoot before calling.
//
// DOM overlay, for the reasons AimPowerUI already sets out and
// CueBallEnglishUI repeats - a HUD element rendered in the scene
// has to be re-oriented on every camera move and is affected by
// the table lighting and tone mapping. A DOM ring also takes the
// tap itself, so the press never reaches the canvas and never
// swings the cue.
//
// ---- IDENTITY IS THE INDEX, AND ONLY THE INDEX ----
// A pocket IS its index into PoolTable.pocketPositions(). The
// coordinates are imported to PLACE and NAME the markers and for
// nothing else: they are never compared against a shot, never
// rounded into an identity, and never travel anywhere. What
// leaves this file is an integer 0-5, which is the same thing the
// sensors report and the same thing the server validates.
//
// Importing PoolTable pulls Three.js, which this module already
// sits alongside in the browser bundle - GameplayHUD and the
// renderer are in the same graph - so it costs nothing here. It
// would be wrong on the server, which is why PoolMatchState
// states its 0-5 bound as literals instead.
//
// ---- WHAT THIS FILE DOES NOT DO ----
// It does not know what the 8-ball rule is, does not decide when
// a call is required, and never learns where the 8 actually
// went. It reports a selection. GameplayScene decides when to
// show it, and GameRules - on the server - decides what it means.

import * as THREE from "three";

import {
    pocketPositions,
    visualPocketCircles,
    isCornerPocket
} from "../table/PoolTable.js";
import { ensureProtoTheme } from "./protoTheme.js";
// Headless DOM stubs may lack dataset; the theme is decoration.
const ensureProto = (doc) => {
    try {
        const d = doc || (typeof document !== "undefined"
            ? document : null);
        if (d && d.createElement("style").dataset) {
            ensureProtoTheme();
        }
    } catch { /* theme only */ }
};

/** How long the prompt stays on screen each time it speaks, in ms. */
export const PROMPT_MS = 1000;

/** The widget's own prompt waits this long, so whatever else is drawn that frame is known. */
const PROMPT_DELAY_MS = 90;

/** How long a gated prompt keeps waiting for the spot to free. */
const PROMPT_WAIT_MS = 4000;

/** Retry cadence while waiting. */
const PROMPT_RETRY_MS = 250;

const STYLE_ID = "pool3d-pocketcall-style";

/** A marker is never smaller than a comfortable fingertip. */
const MIN_MARKER = 44;

/** Step452F (Sir phone 360px): was 84 + breathe scale 1.24
 * at inset -7 = ~122px visual, huge and clipped at both
 * rails. 58 keeps a 44px+ tap target and clears the hole. */
const MAX_MARKER = 58;

/** Room around the drawn hole, so the ring sits outside it. */
const MARKER_PAD = 8;

const _v = new THREE.Vector3();

const CSS = `
/* Step 319 (2026-12-22): dead bottom/transform/gap/padding/
   border-radius/background/border/box-shadow/white-space/
   transition pruned (the later .p3d-call card rule below
   redeclares each). */
.p3d-call {
    position: absolute;
    left: 50%;
    display: flex;
    flex-direction: column;
    align-items: center;
    /* The prompt takes no taps: the rings on the table do. */
    pointer-events: none;
    opacity: 0;
}

/* Shown only while the 8 is legally on - see GameplayScene. */
.p3d-call--visible {
    opacity: 1;
}

.p3d-call__title {
    font: 800 13px/1.1 var(--arena-font-display, system-ui), system-ui, sans-serif;
    letter-spacing: 0.14em;
    color: var(--arena-lime, #C6FF5A);
}

.p3d-call__status {
    font: 600 11px/1.25 var(--arena-font-body, system-ui), system-ui, sans-serif;
    color: rgba(237, 239, 232, 0.74);
    min-height: 13px;
}

/* Raised while the player has not chosen yet and tried to
   shoot - the reason the cue would not fire. */
.p3d-call__status--warn {
    color: #FFB547;
}

/* On the 8 but placing the cue ball: the prompt stays, dimmed.
   Only while it is meant to be shown - a bare --disabled used to
   put a faded "call the 8" under the table on EVERY ball in hand,
   8 or not (seen on a phone, 2026-12-07). */
.p3d-call--dimmed {
    opacity: 0.34;
}

/* ---- the rings, one over each pocket ---- */
.p3d-call-layer {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
    opacity: 0;
    transition: opacity 180ms ease;
}

.p3d-call-layer--visible {
    opacity: 1;
}

.p3d-call__pocket {
    position: absolute;
    /* Off screen until follow() has placed it. */
    left: -200px;
    top: -200px;
    width: 48px;
    height: 48px;
    box-sizing: border-box;
    border-radius: 50%;
    border: 2px solid rgba(198, 255, 90, 0.92);
    background: rgba(198, 255, 90, 0.07);
    box-shadow: 0 0 0 2px rgba(0, 0, 0, 0.45),
                0 0 16px rgba(198, 255, 90, 0.45);
    display: grid;
    place-items: center;
    cursor: pointer;
    pointer-events: none;
    touch-action: none;
    -webkit-tap-highlight-color: transparent;
    transition: border-color 140ms ease,
                background-color 140ms ease,
                box-shadow 140ms ease;
}

.p3d-call-layer--visible .p3d-call__pocket {
    pointer-events: auto;
}

/* Until a pocket is named the rings breathe, so they read as
   something to tap rather than decoration. */
.p3d-call__pocket::before {
    content: "";
    position: absolute;
    inset: -3px;
    border-radius: 50%;
    border: 2px solid rgba(198, 255, 90, 0.6);
    opacity: 0;
    pointer-events: none;
}

.p3d-call-layer--visible:not(.p3d-call-layer--chosen) .p3d-call__pocket::before {
    animation: p3d-call-breathe 1.6s ease-out infinite;
}

@keyframes p3d-call-breathe {
    0% { opacity: 0.9; transform: scale(0.84); }
    100% { opacity: 0; transform: scale(1.10); }
}

/* Once one is named the others step back. They still take a tap,
   which changes the call. */
.p3d-call-layer--chosen .p3d-call__pocket {
    border-color: rgba(237, 239, 232, 0.34);
    background: transparent;
    box-shadow: 0 0 0 2px rgba(0, 0, 0, 0.35);
}

.p3d-call-layer .p3d-call__pocket.p3d-call__pocket--selected {
    border: 4px solid var(--arena-lime, #C6FF5A);
    /* no fill: the pocket shows through its ring */
    background: transparent;
    box-shadow: 0 0 0 2px rgba(0, 0, 0, 0.5),
                0 0 22px rgba(198, 255, 90, 0.8);
}

/* A shot tried before a call: the rings turn amber. */
.p3d-call-layer--warn .p3d-call__pocket {
    border-color: #FFB547;
    box-shadow: 0 0 0 2px rgba(0, 0, 0, 0.45),
                0 0 18px rgba(255, 181, 71, 0.6);
}

/* The 8 sits in the pocket it was called for. */
.p3d-call__eight {
    display: none;
    position: relative;
    width: 24px;
    height: 24px;
    border-radius: 50%;
    background: radial-gradient(circle at 34% 30%, #4a4a4a, #0a0a0a 62%);
    box-shadow: 0 2px 6px rgba(0, 0, 0, 0.7);
    pointer-events: none;
}

.p3d-call__eight::before {
    content: "8";
    position: absolute;
    inset: 6px;
    border-radius: 50%;
    background: #F4F4EE;
    color: #111;
    font: 800 11px/12px system-ui, sans-serif;
    text-align: center;
}

/* ---- THE OTHER PLAYER'S CALL IS SHOWN ON THE BOARD ----
 * (2026-12-08, the owner: "when the opponent selects a pocket, show
 * it on the board - which pocket the opponent chose".) No message:
 * the pocket they named wears a gold ring for a moment, and the
 * other five show nothing. It cannot be tapped. */
.p3d-call-layer--preview {
    opacity: 1;
}

.p3d-call-layer--preview .p3d-call__pocket {
    opacity: 0;
    pointer-events: none;
}

.p3d-call-layer--preview .p3d-call__pocket.p3d-call__pocket--selected {
    opacity: 1;
    border: 4px solid #F7D250;
    background: transparent;
    box-shadow: 0 0 0 2px rgba(0, 0, 0, 0.5),
                0 0 26px rgba(247, 210, 80, 0.9);
    animation: p3d-call-theirs 0.9s ease-in-out infinite alternate;
}

@keyframes p3d-call-theirs {
    from { transform: scale(1); }
    to { transform: scale(1.14); }
}

@media (prefers-reduced-motion: reduce) {
    .p3d-call-layer--preview .p3d-call__pocket.p3d-call__pocket--selected { animation: none; }
}

/* ---- THE PROMPT IS A ONE-SECOND NOTE, IN THE MIDDLE ----
 * (2026-12-08, the owner: "don't show those messages on the board,
 * show in the middle just one second".) The box used to sit at the
 * foot of the table for as long as a call was wanted, over the
 * balls there. Now it appears in the middle of the table when it
 * has something new to say - a call is wanted, a pocket was named,
 * a shot was tried without one - and is gone a second later. The
 * rings on the pockets stay; they are the control. */
.p3d-call {
    top: 46%;
    bottom: auto;
    transform: translate(-50%, -50%) scale(0.92);
    /* A card, the same one GROUPS DECIDED uses (the owner: "show
     * those in the middle of the screen like in a card"): its
     * size, corners, edge and shadow, so the two read as one kind
     * of message. */
    z-index: 6;
    width: min(88vw, 340px);
    box-sizing: border-box;
    gap: 8px;
    padding: 16px 16px 16px;
    border-radius: 18px;
    background: rgba(8, 12, 10, 0.92);
    border: 1px solid rgba(198, 255, 90, 0.45);
    box-shadow: 0 18px 50px rgba(0, 0, 0, 0.6);
    white-space: normal;
    text-align: center;
    transition: opacity 240ms ease, transform 240ms ease;
}

.p3d-call .p3d-call__title {
    font: 800 11px/1.4 system-ui, sans-serif;
    letter-spacing: 0.2em;
}

.p3d-call .p3d-call__status {
    font: 800 20px/1.2 var(--arena-font-display, system-ui), system-ui, sans-serif;
    letter-spacing: 0.04em;
    color: #eef1e8;
    min-height: 24px;
}

.p3d-call .p3d-call__status--warn {
    color: #FFB547;
}

.p3d-call.p3d-call--visible,
.p3d-call.p3d-call--dimmed {
    opacity: 0;
}

.p3d-call.p3d-call--visible.p3d-call--flash,
.p3d-call.p3d-call--dimmed.p3d-call--flash {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1);
}

@media (prefers-reduced-motion: reduce) {
    .p3d-call { transition: opacity 240ms ease; transform: translate(-50%, -50%); }
}

/* The chosen pocket is marked by its ring alone (the owner,
 * 2026-12-08): nothing is drawn inside it, so the pocket itself
 * stays in view. The little 8 that used to sit there is gone for
 * every call, the 8-ball's included. */
.p3d-call__pocket--selected .p3d-call__eight {
    display: none;
}

@media (prefers-reduced-motion: reduce) {
    .p3d-call-layer--visible:not(.p3d-call-layer--chosen) .p3d-call__pocket::before {
        animation: none;
        opacity: 0.6;
        transform: none;
    }
}

@media (max-width: 900px) {
    /* The prompt is a card in the middle now (2026-12-08); it no
     * longer sits at the foot of the table, so nothing to keep
     * clear of the home indicator here. */
    .p3d-call {
        bottom: auto;
    }
}
/* Wave 26 B4: prototype dashed pocket rings, solid lime when
   called, and the persistent Called pocket box. */
.p3d-call-layer.px .p3d-call__pocket {
    border: 2px dashed rgba(237,239,232,0.55);
    background: transparent; box-shadow: none;
}
.p3d-call-layer.px .p3d-call__pocket:hover { border-color: #C6FF5A; }
.p3d-call-layer.px .p3d-call__pocket.p3d-call__pocket--selected {
    border: 2px solid #C6FF5A;
    box-shadow: 0 0 18px #C6FF5A, inset 0 0 12px rgba(198,255,90,0.5);
}
.p3d-call.px {
    border: 0; border-radius: 0;
    clip-path: polygon(14px 0, 100% 0, 100% calc(100% - 14px),
        calc(100% - 14px) 100%, 0 100%, 0 14px);
    background: linear-gradient(180deg, #161f16, #070a07);
    box-shadow: inset 0 0 0 1px rgba(198,255,90,0.42);
}
.p3d-call__called {
    position: absolute; right: calc(70px + env(safe-area-inset-right));
    bottom: calc(204px + env(safe-area-inset-bottom)); z-index: 6;
    display: none; flex-direction: column; align-items: center;
    gap: 3px; padding: 9px 14px; pointer-events: none;
    clip-path: polygon(8px 0, 100% 0, 100% calc(100% - 8px),
        calc(100% - 8px) 100%, 0 100%, 0 8px);
    background: linear-gradient(180deg, #161f16, #070a07);
    box-shadow: inset 0 0 0 1px rgba(237,239,232,0.16);
    text-align: center;
}
.p3d-call__called--show { display: flex; }
.p3d-call__called-cap {
    font: 700 11px/1 "Barlow Condensed", sans-serif;
    letter-spacing: 0.08em; text-transform: uppercase; color: #a9b2a2;
}
.p3d-call__called-name {
    font: 800 20px/1 "Barlow Condensed", sans-serif; color: #C6FF5A;
    text-transform: uppercase; letter-spacing: 0.03em;
}
@media (max-width: 900px) {
    .p3d-call__called {
        right: calc(58px + env(safe-area-inset-right));
        bottom: calc(198px + env(safe-area-inset-bottom));
        padding: 7px 10px;
    }
    .p3d-call__called-name { font-size: 16px; }
}

/* ---- FINAL MATCH (Batch F, Sir 22 Dec): called-pocket chip
   rounded green-black, lime name. Position unchanged (pinned
   above the preset row). ---- */
.px.p3d-call__called{clip-path:none;border-radius:14px;background:linear-gradient(180deg,#20291a,#0d120d);border:1px solid rgba(198,255,90,.35)}



/* Step426B (Claude at-the-table + Watching/Replay L): the
   called pocket wears a lime pill beside its ring, about
   84x24, tick + CALLED (Step478: 11px floor). The bottom hint bar is only the
   uncalled instruction slot; once called it leaves and
   this chip (projected with the rings) carries the state
   in both orientations. Opponent preview: gold, matching
   their ring. */
.p3d-call__chip{position:absolute;left:-200px;top:-200px;width:84px;height:24px;border-radius:12px;background:#C6FF5A;color:#070a07;font:800 11px/24px "Barlow",system-ui,sans-serif;letter-spacing:.08em;text-align:center;pointer-events:none;z-index:7;display:none;box-shadow:0 2px 8px rgba(0,0,0,.45);white-space:nowrap}
.p3d-call__chip--show{display:block}
.p3d-call__chip--theirs{background:#F7D250}

/* Batch F wide: called chip clear of the right-rail power track. */
@media (min-width:901px){
 .px.p3d-call__called{right:96px}
}

/* Step455A called/last-shot bar: portrait design slot under
   the table (10,781 322x51 at 390x844; SHOOT owns the sidebar
   foot), landscape right column under WINNER. */
@media (orientation:portrait){
 #app .px.px.p3d-call__called{left:10px!important;right:62px!important;top:auto!important;bottom:12px!important;width:auto!important;height:51px!important;z-index:6!important}
}
@media (orientation:portrait) and (max-height:700px){
 #app .px.px.p3d-call__called{left:8px!important;right:58px!important;bottom:8px!important;height:44px!important}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-call__called{left:auto!important;right:calc((100dvw - min(100dvw - 180px,(100dvh - 55px)*1.8))*0.2295 - 51px)!important;top:114px!important;bottom:auto!important;width:102px!important;height:48px!important;z-index:6!important}
 #app .px.px.p3d-call__called .p3d-call__called-cap{display:block!important}
}
@media (orientation:landscape) and (max-height:340px){
 #app .px.px.p3d-call__called{right:2px!important;top:96px!important;width:88px!important;height:42px!important}
}

@media (orientation:portrait) and (max-height:800px){
 #app .px.px.p3d-call__called{left:8px!important;right:58px!important;bottom:8px!important;height:44px!important}
}

`;

function ensureStyle() {

    if (
        typeof document === "undefined" ||
        document.getElementById(STYLE_ID)
    ) {
        return;
    }

    const style = document.createElement("style");

    style.id = STYLE_ID;
    style.textContent = CSS;

    document.head.appendChild(style);

}

/** setAttribute where the element has it (the test stubs do not). */
function attr(element, name, value) {

    if (element && typeof element.setAttribute === "function") {
        element.setAttribute(name, value);
    }

}

/**
 * A pocket's name before the markers have been placed, from the
 * vertical table every screen now uses: the rack end (-z) at the
 * top. Display only; nothing downstream reads it.
 */
function describePocket(position) {

    if (!isCornerPocket(position)) {
        return position.x < 0 ? "LEFT SIDE" : "RIGHT SIDE";
    }

    const end = position.z < 0 ? "TOP" : "BOTTOM";
    const side = position.x < 0 ? "LEFT" : "RIGHT";

    return `${end} ${side}`;

}

/**
 * Names from where the markers actually sit on screen, so the
 * words always agree with the picture whatever the camera does.
 * Display only, like describePocket.
 */
function namesFromScreen(points, pockets) {

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (const p of points) {
        minX = Math.min(minX, p.x);
        maxX = Math.max(maxX, p.x);
        minY = Math.min(minY, p.y);
        maxY = Math.max(maxY, p.y);
    }

    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const tall = maxY - minY >= maxX - minX;

    return points.map((p, i) => {

        const horizontal = p.x < cx ? "LEFT" : "RIGHT";
        const vertical = p.y < cy ? "TOP" : "BOTTOM";

        if (isCornerPocket(pockets[i])) {
            return `${vertical} ${horizontal}`;
        }

        return `${tall ? horizontal : vertical} SIDE`;

    });

}

/**
 * Step455A: bar text for a completed shot, from the record
 * alone. Returns {name, cap, ball} or null (no shot yet).
 */
export function lastShotBarText(result, localSeat = null, names = []) {
    if (!result || typeof result !== "object") return null;
    const mine = Number.isInteger(localSeat) &&
        result.player === localSeat;
    const theirs = Number.isInteger(localSeat) &&
        Number.isInteger(result.player) && !mine;
    const potted = Array.isArray(result.pocketedBalls)
        ? result.pocketedBalls : [];
    if (result.rerack) {
        return { name: "Re-rack", cap: "8-ball on the break", ball: 8 };
    }
    if (result.cueBallScratch) {
        return { name: mine ? "You scratched" : "Scratch",
            cap: "Cue ball potted · ball in hand", ball: 0 };
    }
    if (result.foul) {
        return { name: mine ? "Your foul" : "Foul",
            cap: "Ball in hand to " + (mine ? "them" : "you"),
            ball: potted[0] ?? result.firstContactBall ?? 8 };
    }
    if (potted.length > 0) {
        const list = potted.length === 1
            ? `the ${potted[0]}`
            : potted.slice(0, -1).join(", ") +
                ` and ${potted[potted.length - 1]}`;
        const pocket = result.pocketedIn
            ? result.pocketedIn[potted[0]] : null;
        const cap = result.continuesTurn
            ? (mine ? "Your turn continues"
                : theirs ? "Their turn continues" : "Turn continues")
            : Number.isInteger(pocket) && names[pocket]
                ? `Into the ${names[pocket].toLowerCase()} pocket`
                : "Turn passes";
        return { name: `${mine ? "You potted" : theirs ? "They potted" : "Potted"} ${list}`,
            cap, ball: potted[0] };
    }
    if (result.legal) {
        return { name: mine ? "You missed" : "No pot",
            cap: Number.isInteger(result.firstContactBall)
                ? `Hit the ${result.firstContactBall} first`
                : "No ball potted",
            ball: result.firstContactBall ?? 8 };
    }
    return null;
}

export default class PocketCallUI {

    /**
     * @param {HTMLElement} container - the element the table is
     *   drawn into; the rings are laid over it in its own pixels
     */
    constructor(container) {

        this.available = typeof document !== "undefined";

        /** The selected pocket, 0-5, or null for none. */
        this.selected = null;

        this.onCall = null;

        // Mirrors pocketPositions() exactly: index i in this array
        // IS pocket i. Held so the markers and their handlers can
        // be built once, never per frame.
        this.pockets = pocketPositions();

        // The holes as drawn, in the same order - where each ring
        // is centred and how big it is. Layout only.
        this.holes = visualPocketCircles();

        this.names = this.pockets.map(describePocket);

        this.visible = false;
        this.enabled = true;
        this.chipVisible = false;
        this.lastShot = null;

        /** True once follow()/placeMarkers() has put the rings down. */
        this.placed = false;

        this._warning = false;

        // Scratch for follow(): one point per pocket, reused.
        this._points = this.pockets.map(() => ({ x: 0, y: 0, r: 0 }));
        this._boxes = this.pockets.map(() => null);

        if (!this.available) {
            return;
        }

        ensureProto();
        ensureStyle();

        this.container = container;

        // ---- the prompt, under the table ----
        this.root = document.createElement("div");
        this.root.className = "px p3d-call";

        this.title = document.createElement("div");
        this.title.className = "p3d-call__title";
        this.title.textContent = "CALL THE 8";

        this.status = document.createElement("div");
        this.status.className = "p3d-call__status";
        this.status.textContent = "";

        this.root.appendChild(this.title);
        this.root.appendChild(this.status);

        // ---- the rings, over the pockets ----
        this.layer = document.createElement("div");
        this.layer.className = "px p3d-call-layer";

        // ---- DOM ORDER IS NOT IDENTITY ----
        //
        // The rings are appended in an order that is deliberately
        // not the canonical one. Each carries its OWN index, and
        // that index is what is reported, so nothing can come to
        // depend on where a ring sits in the tree.
        const order = [4, 5, 2, 3, 0, 1];

        this.markers = [];
        this._handlers = [];

        for (const index of order) {

            const position = this.pockets[index];

            const marker = document.createElement("div");

            marker.className = "p3d-call__pocket" +
                (isCornerPocket(position)
                    ? ""
                    : " p3d-call__pocket--side");

            attr(marker, "role", "button");
            attr(marker, "aria-label", this._label(index));
            // A ring lies over the table, and a ball can hang in the
            // pocket under it: a mouse on it still aims (2027-01-01,
            // InputController3D).
            attr(marker, "data-aim-through", "");
            // Step433B: Claude focus order includes the table
            // (pockets), but the rings were pointer-only -
            // tabIndex -1, no key handler, no pressed state, so
            // a keyboard player could not call a pocket at all.
            // Tabbable only while shown+enabled+not previewing
            // (synced in _applyShown); Enter/Space picks through
            // the same _onPick gate as a tap.
            attr(marker, "aria-pressed", "false");
            marker.tabIndex = -1;

            const eight = document.createElement("span");
            eight.className = "p3d-call__eight";
            marker.appendChild(eight);

            const handler = (event) => this._onPick(event, index);

            marker.addEventListener("pointerdown", handler);

            const keyHandler = (event) => {
                if (!event) return;
                if (event.key === "Enter" ||
                    event.key === " " || event.key === "Spacebar") {
                    this._onPick(event, index);
                    return;
                }
                // Step435B: arrows/Home/End did nothing and
                // Tab order is the scrambled DOM order
                // (bottom pockets first), so keyboard pocket
                // choice had no spatial path. Arrows move
                // focus to the nearest ring that way on
                // screen; Home/End to first/last ring.
                const dirs = { ArrowLeft: [-1, 0],
                    ArrowRight: [1, 0], ArrowUp: [0, -1],
                    ArrowDown: [0, 1] };
                if (!dirs[event.key] && event.key !== "Home" &&
                    event.key !== "End") return;
                event.preventDefault?.();
                event.stopPropagation?.();
                const live = (this.markers || []).filter(
                    (m) => m && m.tabIndex === 0);
                if (!live.length) return;
                const centre = (m) => {
                    const r = m.getBoundingClientRect?.();
                    return r ? { x: r.left + r.width / 2,
                        y: r.top + r.height / 2 } : null;
                };
                if (event.key === "Home" || event.key === "End") {
                    const sorted = [...live].sort((a, b) => {
                        const ca = centre(a), cb = centre(b);
                        if (!ca || !cb) return 0;
                        return (ca.y - cb.y) || (ca.x - cb.x);
                    });
                    (event.key === "Home" ? sorted[0]
                        : sorted[sorted.length - 1])?.focus?.();
                    return;
                }
                const from = centre(marker);
                if (!from) return;
                const [dx, dy] = dirs[event.key];
                let best = null, bestScore = Infinity;
                for (const m of live) {
                    if (m === marker) continue;
                    const c = centre(m);
                    if (!c) continue;
                    const vx = c.x - from.x, vy = c.y - from.y;
                    const along = vx * dx + vy * dy;
                    if (along <= 4) continue;
                    const score = along +
                        Math.abs(vx * dy - vy * dx) * 2;
                    if (score < bestScore) {
                        bestScore = score; best = m;
                    }
                }
                best?.focus?.();
            };

            marker.addEventListener("keydown", keyHandler);

            this._handlers.push({ marker, handler, keyHandler });

            // Stored by canonical index, so markers[3] is pocket 3
            // whatever order they were appended in.
            this.markers[index] = marker;

            this.layer.appendChild(marker);

        }

        // Prototype B4 Called pocket box (display only; the
        // rings above remain the control).
        this.calledEl = document.createElement("div");
        this.calledEl.className = "px p3d-call__called";
        // FinalMatch bottom strip: ball disc + title/sub words.
        const calledBall = document.createElement("span");
        calledBall.className = "p3d-call__called-ball";
        calledBall.textContent = "8";
        this.calledBallEl = calledBall;
        const calledWords = document.createElement("span");
        calledWords.className = "p3d-call__called-words";
        this.calledNameEl = document.createElement("span");
        this.calledNameEl.className = "p3d-call__called-name";
        this.calledNameEl.textContent = "Not called";
        const calledCap = document.createElement("span");
        calledCap.className = "p3d-call__called-cap";
        calledCap.textContent = "Tap a pocket";
        this.calledCapEl = calledCap;
        calledWords.appendChild(this.calledNameEl);
        calledWords.appendChild(calledCap);
        this.calledEl.appendChild(calledBall);
        this.calledEl.appendChild(calledWords);

        this.chipEl = document.createElement("div");
        this.chipEl.className = "p3d-call__chip";
        this.chipEl.textContent = "\u2713 CALLED";
        this.chipEl.setAttribute?.("aria-hidden", "true");
        this._chipBox = null;
        // Step450E: _points array (init above) must survive;
        // nulling it crashed follow() before first placement.

        container.appendChild(this.layer);
        container.appendChild(this.root);
        container.appendChild(this.calledEl);
        container.appendChild(this.chipEl);

        this._render();
        this._renderStatus();

    }

    // --------------------------------------------------------
    // State the gameplay layer drives
    // --------------------------------------------------------

    /**
     * Shown only while the 8 is legally on and the player may
     * shoot. GameplayScene owns that decision - this file does
     * not know the rule and must not learn it.
     *
     * @param {boolean} visible
     */
    /**
     * What the prompt asks for (2026-12-08): every shot is called
     * now, so the scene says whether this one is the 8 or not.
     * Words only.
     */
    setTitle(text) {

        if (this.title && typeof text === "string" && text !== "" &&
            this.title.textContent !== text) {

            this.title.textContent = text;

            if (this.visible) {
                this._prompt();
            }

        }

    }

    /**
     * The prompt the widget raises BY ITSELF (a call is wanted): a
     * moment later, and only if nothing more important holds that
     * spot (noteGate, set by the scene). What the player does - names
     * a pocket, tries to shoot without one - is said at once, through
     * _flash, and is never gated.
     */
    _prompt() {

        // 2026-12-14 (live-check defect): a prompt that found
        // the gate closed - GROUPS DECIDED holding the middle
        // of the screen on the very shot that set the groups -
        // used to be dropped for good: rings on the pockets,
        // no CALL YOUR POCKET, and nothing said why. It now
        // waits, retrying while a call is still wanted and
        // still unnamed, and says it when the spot frees.
        // Bounded: a gate that never clears must not leave a
        // timer running for the whole match.
        const deadline = Date.now() + PROMPT_WAIT_MS;

        const say = () => {
            if (!this.visible || this.previewing ||
                this.selected !== null) {
                return;
            }
            let clear = true;
            try {
                clear = typeof this.noteGate !== "function" || this.noteGate() !== false;
            } catch {
                clear = true;
            }
            if (clear) {
                this._flash();
                return;
            }
            if (typeof setTimeout !== "function" ||
                Date.now() >= deadline) {
                return;
            }
            const timer = setTimeout(say, PROMPT_RETRY_MS);
            if (timer && typeof timer.unref === "function") {
                timer.unref();
            }
        };

        if (typeof setTimeout !== "function") {
            say();
            return;
        }

        const timer = setTimeout(say, PROMPT_DELAY_MS);

        if (timer && typeof timer.unref === "function") {
            timer.unref();
        }

    }

    /**
     * Shows the prompt for a moment, then lets it go. Called when it
     * has something new to say; the rings are not affected.
     */
    _flash(ms = PROMPT_MS) {

        if (!this.available || !this.root || !this.root.classList) {
            return;
        }

        // The other player's call is a ring on the board, never a
        // message (see setPreview).
        if (this.previewing) {
            return;
        }

        this.root.classList.toggle("p3d-call--flash", true);

        if (typeof clearTimeout === "function" && this._flashTimer) {
            clearTimeout(this._flashTimer);
        }

        if (typeof setTimeout !== "function") {
            return;
        }

        this._flashTimer = setTimeout(() => {
            this._flashTimer = null;
            if (this.root && this.root.classList) {
                this.root.classList.toggle("p3d-call--flash", false);
            }
        }, ms);

        // never keep a test or a closing page waiting on a note
        if (this._flashTimer && typeof this._flashTimer.unref === "function") {
            this._flashTimer.unref();
        }

    }

    /**
     * Showing the OTHER player's call (2026-12-08): only the ring on
     * the pocket they named, in gold, untappable, with no message.
     * The scene turns this on with setSelected(their pocket) and off
     * again when the moment has passed.
     */
    setPreview(on) {

        this.previewing = Boolean(on);

        if (this.previewing && this.root && this.root.classList) {
            this.root.classList.toggle("p3d-call--flash", false);
        }

        this._applyShown();

    }

    /**
     * Which call this is: "eight" (the 8-ball's own nomination, the
     * wording and the little 8 it always had) or "any" (an ordinary
     * called shot: a tick in the ring, "Called: ..." underneath).
     * Looks and words only.
     */
    /**
     * Step455A: the bar under the table says what the last
     * shot did (Claude design: "Bank on the 4", not a bare
     * "Not called" after a shot). Built only from the real
     * shot record - no bank/kick is claimed, the record does
     * not name one. Null clears (new rack).
     */
    setLastShot(result, localSeat = null) {
        const next = lastShotBarText(result, localSeat, this.names);
        const key = next ? `${next.name}|${next.cap}|${next.ball}` : "";
        if (key === this._lastShotKey) return;
        this._lastShotKey = key;
        this.lastShot = next;
        this._renderStatus();
        this._applyShown();
    }

    setKind(kind) {

        this.kind = kind === "any" ? "any" : "eight";

        if (this.layer && this.layer.classList) {
            this.layer.classList.toggle("p3d-call-layer--any", this.kind === "any");
        }

        this._renderStatus();

    }

    setVisible(visible) {

        if (!this.available) {
            return;
        }

        const was = this.visible;

        this.visible = Boolean(visible);

        this._applyShown();

        if (this.visible && !was) {
            this._prompt();
        }

        if (!this.visible) {
            this.clearWarning();
        }

    }

    /**
     * The gameplay gate - currently ball-in-hand. Kept apart from
     * visibility so restoring one cannot silently clear the other.
     *
     * @param {boolean} enabled
     */
    /** Step488: the call bar/chip gate. The scene sets this
     * ONLY while a call must be made or the opponent's call
     * is being previewed - the bar and chip are not permanent
     * furniture (no NOT CALLED / last-shot bar on the break,
     * open table, or the opponent's ordinary turn). */
    setChipVisible(visible) {
        if (!this.available) return;
        const next = Boolean(visible);
        if (this.chipVisible === next) return;
        this.chipVisible = next;
        this._applyShown();
    }

    setEnabled(enabled) {

        if (!this.available) {
            return;
        }

        this.enabled = Boolean(enabled);

        this.root.classList.toggle(
            "p3d-call--disabled", !this.enabled);

        this._applyShown();

    }

    /**
     * Reflects a selection WITHOUT emitting.
     *
     * Used for the authoritative replay: the server's broadcast
     * says which pocket the shooter named, and both browsers show
     * it. Emitting here would write back into the controller the
     * value came from.
     *
     * @param {number|null} index - 0-5, or null
     */
    setSelected(index) {

        // Pocket 0 is a real nomination. `?? null` rather than
        // `|| null`, which would erase it.
        const before = this.selected;

        this.selected = index ?? null;

        this.clearWarning();

        this._render();

        // "Called: ..." is said once, when the pocket is named.
        if (this.selected !== null && this.selected !== before && this.visible) {
            this._flash();
        }

        return this.selected;

    }

    /** Returns to "no pocket named". Does not emit. */
    reset() {

        this.selected = null;

        this.clearWarning();

        this._render();

        // A continuation turn (potted, shoot again) never
        // crosses the visible false->true edge, so without
        // this the rings return with no CALL YOUR POCKET at
        // all (2026-12-14). Still wanted, still unnamed: say
        // it again.
        if (this.visible && !this.previewing) {
            this._prompt();
        }

    }

    /**
     * Says why the cue did not fire. Presentation only - the gate
     * itself lives in GameplayScene, next to the release path.
     */
    warnRequired() {

        if (!this.available) {
            return;
        }

        this._warning = true;

        this.status.textContent = "Tap a pocket on the table first";

        // toggle(name, true) rather than add(): it is the only
        // classList method the headless DOM stubs in this repo
        // implement, and CueBallEnglishUI/AimPowerUI already keep
        // to it. One idiom, and the widget stays constructible in
        // every existing test harness.
        this.status.classList.toggle(
            "p3d-call__status--warn", true);

        this.layer.classList.toggle("p3d-call-layer--warn", true);

        this._flash();

    }

    clearWarning() {

        if (!this.available) {
            return;
        }

        this._warning = false;

        this.status.classList.toggle(
            "p3d-call__status--warn", false);

        this.layer.classList.toggle("p3d-call-layer--warn", false);

        this._renderStatus();

    }

    // --------------------------------------------------------
    // Placement
    // --------------------------------------------------------

    /**
     * Lays each ring over its pocket as `camera` draws the table
     * on a `width` x `height` overlay (the container's own CSS
     * pixels). Cheap enough to call every frame while shown, and
     * it writes to the DOM only when a ring actually moves.
     *
     * @returns {boolean} whether the rings were placed
     */
    follow(camera, width, height) {

        if (
            !this.available ||
            !this.visible ||
            !camera ||
            !(width > 0) ||
            !(height > 0)
        ) {
            return false;
        }

        this._overlayW = width;
        this._overlayH = height;

        if (typeof camera.updateMatrixWorld === "function") {
            camera.updateMatrixWorld();
        }

        for (let i = 0; i < this.holes.length; i += 1) {

            const hole = this.holes[i];
            const point = this._points[i];

            if (!this._project(camera, hole.x, hole.z, width, height)) {
                return false;
            }

            const x = _v.x;
            const y = _v.y;

            // The hole's two half-axes, as drawn: the larger one
            // sets the ring, so it clears the whole hole.
            this._project(camera, hole.x + hole.rx, hole.z, width, height);
            const ra = Math.hypot(_v.x - x, _v.y - y);

            this._project(camera, hole.x, hole.z + hole.rz, width, height);
            const rb = Math.hypot(_v.x - x, _v.y - y);

            point.x = x;
            point.y = y;
            point.r = Math.max(ra, rb);

        }

        return this.placeMarkers(this._points);

    }

    /**
     * Puts the rings at screen points the caller has worked out:
     * points[i] = { x, y, r } in the container's pixels, r being
     * the drawn hole's radius. Index i is pocket i.
     *
     * @returns {boolean} whether the rings were placed
     */
    placeMarkers(points) {

        if (
            !this.available ||
            !Array.isArray(points) ||
            points.length !== this.markers.length
        ) {
            return false;
        }

        // All or nothing: a half-placed set of rings would put a
        // pocket's ring over another pocket.
        for (let i = 0; i < points.length; i += 1) {

            const p = points[i];

            if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) {
                return false;
            }

        }

        let moved = false;

        for (let i = 0; i < points.length; i += 1) {

            const p = points[i];

            const size = Math.round(Math.min(MAX_MARKER, Math.max(
                MIN_MARKER,
                2 * (Number.isFinite(p.r) ? p.r : 0) + MARKER_PAD)));

            // Step452F: clamp the whole ring inside the
            // overlay - corner pockets sit near the rail, so
            // an unclamped ring ran off the phone edge.
            const maxLeft = this._overlayW > size
                ? this._overlayW - size - 2 : 2;
            const maxTop = this._overlayH > size
                ? this._overlayH - size - 2 : 2;
            const left = Math.round(Math.min(maxLeft,
                Math.max(2, p.x - size / 2)));
            const top = Math.round(Math.min(maxTop,
                Math.max(2, p.y - size / 2)));

            const last = this._boxes[i];

            if (
                last &&
                last.left === left &&
                last.top === top &&
                last.size === size
            ) {
                continue;
            }

            this._boxes[i] = { left, top, size };
            moved = true;

            const style = this.markers[i].style;

            style.left = `${left}px`;
            style.top = `${top}px`;
            style.width = `${size}px`;
            style.height = `${size}px`;

        }

        // Names follow the rings, so they only need working out
        // again when a ring has moved - not on every frame.
        const names = moved
            ? namesFromScreen(points, this.pockets)
            : this.names;

        if (names.some((name, i) => name !== this.names[i])) {

            this.names = names;

            for (let i = 0; i < this.markers.length; i += 1) {
                attr(this.markers[i], "aria-label", this._label(i));
            }

            if (!this._warning) {
                this._renderStatus();
            }

        }

        this._points = points.map((q) => ({ x: q.x, y: q.y }));
        this._placeChip(points);

        this.placed = true;

        return true;

    }

    /** Beside the selected ring, toward the table centre,
     * clamped inside the overlay. Pure placement: the
     * pocket identity is still only the index. */
    _placeChip(points) {
        if (!this.chipEl || this.selected === null ||
            !points || !points[this.selected]) {
            return;
        }
        const pt = points[this.selected];
        const box = this._boxes[this.selected];
        const size = box ? box.size : 48;
        const host = this.chipEl.parentNode;
        const W = (host && host.clientWidth) ||
            Math.max(...points.map((q) => q.x)) * 1.15;
        const H = (host && host.clientHeight) ||
            Math.max(...points.map((q) => q.y)) * 1.15;
        const left = Math.round(Math.max(4, Math.min(W - 88,
            pt.x < W / 2 ? pt.x + size / 2 + 6
                : pt.x - size / 2 - 6 - 84)));
        const top = Math.round(Math.max(4, Math.min(H - 28,
            pt.y - 12)));
        if (this._chipBox && this._chipBox.left === left &&
            this._chipBox.top === top) {
            return;
        }
        this._chipBox = { left, top };
        this.chipEl.style.left = `${left}px`;
        this.chipEl.style.top = `${top}px`;
    }

    dispose() {

        if (!this.available) {
            return;
        }

        for (const { marker, handler, keyHandler } of this._handlers) {
            marker.removeEventListener("pointerdown", handler);
            if (keyHandler) {
                marker.removeEventListener("keydown", keyHandler);
            }
        }

        this._handlers = [];

        this.root.remove();
        this.layer.remove();
        if (this.calledEl) this.calledEl.remove();
        if (this.chipEl) this.chipEl.remove();

        this.onCall = null;

    }

    // --------------------------------------------------------
    // Input
    // --------------------------------------------------------

    _onPick(event, index) {

        if (!this.visible || !this.enabled || this.previewing) {
            return;
        }

        // Stops the canvas beneath treating the same press as an
        // aim gesture, which would swing the cue while the player
        // is choosing a pocket.
        event.stopPropagation();

        if (event.preventDefault) {
            event.preventDefault();
        }

        // The scene accepts or refuses the call (2026-12-14):
        // the ring shows selected only when the call actually
        // landed. Setting selected first left a lit ring over
        // a null calledPocket whenever the scene dropped the
        // call, and the next shot was refused despite the
        // visual. An onCall that returns nothing (older
        // callers, test stubs) still counts as accepted; only
        // an explicit false refuses.
        if (this.onCall && this.onCall(index) === false) {
            return;
        }

        this.selected = index;

        this.clearWarning();

        this._render();

        // "Called: ...", for a second
        this._flash();

    }

    // --------------------------------------------------------

    /** Screen pixels of a cloth point, left in _v; false if behind. */
    _project(camera, x, z, width, height) {

        _v.set(x, 0, z).project(camera);

        if (!Number.isFinite(_v.x) || !Number.isFinite(_v.y) || _v.z > 1) {
            return false;
        }

        _v.set(
            (_v.x + 1) * 0.5 * width,
            (1 - _v.y) * 0.5 * height,
            0);

        return true;

    }

    _label(index) {
        return this.kind === "eight"
            ? `Call the 8 in the ${this.names[index].toLowerCase()} pocket`
            : `Call the ${this.names[index].toLowerCase()} pocket`;
    }

    _renderStatus() {

        if (!this.available) {
            return;
        }

        this.status.textContent =
            this.selected === null
                ? "Tap a pocket on the table"
                : this.kind === "any"
                    ? `Called: ${this.names[this.selected]}`
                    : `8-ball → ${this.names[this.selected]}`;

        // Step488: while a call is owed the bar says so; the
        // last shot's story does not stand in for the prompt.
        const owed = this.visible && !this.previewing &&
            this.selected === null;
        if (this.calledNameEl) {
            this.calledNameEl.textContent = this.selected !== null
                ? this.names[this.selected]
                : owed ? "Not called"
                : this.lastShot ? this.lastShot.name : "Not called";
        }
        if (this.calledCapEl) {
            this.calledCapEl.textContent = this.selected !== null
                ? "Called pocket"
                : owed ? "Tap a pocket"
                : this.lastShot ? this.lastShot.cap
                : "Tap a pocket";
        }
        if (this.calledBallEl) {
            this.calledBallEl.textContent = this.selected !== null
                ? "8"
                : owed ? "8"
                : this.lastShot ? String(this.lastShot.ball) : "8";
        }

    }

    _applyShown() {

        // Step488: bar words follow the gate (owed vs last
        // shot), so re-render when shown/preview changes.
        if (!this._warning) {
            this._renderStatus();
        }

        const shown = this.visible && this.enabled;

        this.root.classList.toggle("p3d-call--visible", shown);
        this.root.classList.toggle(
            "p3d-call--dimmed", this.visible && !this.enabled);
        this.layer.classList.toggle("p3d-call-layer--visible", shown);
        this.layer.classList.toggle(
            "p3d-call-layer--preview",
            Boolean(this.visible && this.previewing));
        // Step433B: rings join the tab order only while they
        // can actually be picked - never while hidden, placing
        // (disabled) or showing the other player's preview.
        const pickable = shown && !this.previewing;
        for (const marker of this.markers || []) {
            if (marker) marker.tabIndex = pickable ? 0 : -1;
        }
        if (this.calledEl) {
            // Step488: bar only while a call must be made and
            // is still unmade (chipVisible is that same gate
            // from the scene, kept for the placing state where
            // the rings are disabled); a made call shows as
            // the on-table chip instead, and the opponent's
            // preview is chip-only. No last-shot bar.
            this.calledEl.classList.toggle(
                "p3d-call__called--show",
                (shown || this.chipVisible) &&
                    this.selected === null && !this.previewing);
        }
        if (this.chipEl) {
            this.chipEl.classList.toggle(
                "p3d-call__chip--show",
                this.selected !== null &&
                    (shown || this.chipVisible ||
                        (this.visible && this.previewing)));
            this.chipEl.classList.toggle(
                "p3d-call__chip--theirs",
                Boolean(this.previewing));
            if (this.placed && this._points) this._placeChip(this._points);
        }

    }

    /**
     * Writes the selected state onto markers built once in the
     * constructor. No element is created or destroyed here, so
     * this is safe to call as often as the state changes.
     */
    _render() {

        if (!this.available) {
            return;
        }

        for (let i = 0; i < this.markers.length; i += 1) {

            const marker = this.markers[i];

            if (!marker) {
                continue;
            }

            marker.classList.toggle(
                "p3d-call__pocket--selected", i === this.selected);
            attr(marker, "aria-pressed",
                i === this.selected ? "true" : "false");

        }

        this.layer.classList.toggle(
            "p3d-call-layer--chosen", this.selected !== null);

        this._applyShown();

    }

}

import { paintAvatar } from "./avatars.js";
import {
    partnerBadgeLabel
} from "../../../shared/identity/partnerBadge.js";
import {
    buildHudModel,
    buildShotMessage,
    sideBallsFor
} from "./HudModel.js";

import { GROUP } from "../game/GameState.js";

import { TURN_PHASE, SHOT_CLOCK_WARNING_SECONDS } from "../network/TurnClock.js";
import { ensureProtoTheme } from "./protoTheme.js";
import { maskUsername } from "../../../shared/identity/maskUsername.js";
import { STAY_MS } from "./TableStay.js";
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

// ============================================================
// GAMEPLAY HUD
// ============================================================
//
// Screen-space overlay: player panels, turn indicator, shot
// messages and the game-over card.
//
// Reads a HudModel built from GameRules and renders it. It owns
// no rules: no group assignment, no foul detection, no winner
// logic, no ball counting. If a value is not in the model, the
// HUD does not know it.
//
// DOM rather than in-scene geometry - a screen-space overlay must
// not move with the camera, and it should not be subject to the
// table's tone mapping or lighting.
//
// Everything is built once; update() only writes changed values,
// so a value that has not moved costs nothing.

const STYLE_ID = "pool3d-hud-style";

const CSS = `
.p3d-hud, .p3d-hud * { box-sizing: border-box; }

.p3d-hud {
    position: absolute;
    inset: 0;
    pointer-events: none;
    user-select: none;
    font-family: system-ui, "Segoe UI", sans-serif;
    color: #f2ece0;
    /* Anchored with percentages and clamp() rather than fixed
       pixels, so 1280x720 through 1920x1080 all work without
       breakpoints. */
    --pad: clamp(10px, 1.4vw, 26px);
    --panel: clamp(150px, 15vw, 236px);
}

/* ---- player panels ---- */
.p3d-hud__players {
    position: absolute;
    top: var(--pad);
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    gap: clamp(10px, 1.6vw, 30px);
    align-items: stretch;
}

.p3d-player {
    width: var(--panel);
    padding: clamp(7px, 0.8vw, 12px) clamp(9px, 1vw, 15px);
    border-radius: 10px;
    background: rgba(14, 12, 11, 0.72);
    border: 1px solid rgba(196, 160, 92, 0.22);
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.45);
    backdrop-filter: blur(3px);
    transition: border-color 220ms ease, box-shadow 220ms ease,
                background 220ms ease;
}

/* Active player: border + glow + a text label, never colour
   alone - colour on its own is unreadable to a lot of people. */
.p3d-player--active {
    background: rgba(30, 24, 16, 0.86);
    border-color: rgba(224, 186, 106, 0.85);
    box-shadow: 0 0 0 1px rgba(224, 186, 106, 0.35),
                0 0 22px rgba(214, 170, 84, 0.30),
                0 6px 18px rgba(0, 0, 0, 0.5);
}

/* The username gets the whole first line after the avatar, and the
   turn label a line of its own under it (2026-12-07). Sharing one
   line, the label left a 192px desktop card room for about seven
   letters of the name. Phones have done this since CP310 F2 (see the
   max-width: 900px block); now every width does. */
.p3d-player__top {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    row-gap: 2px;
}

.p3d-player__avatar {
    width: clamp(24px, 2.2vw, 34px);
    height: clamp(24px, 2.2vw, 34px);
    border-radius: 50%;
    /* Step 319 (2026-12-22): dead first background pruned (invalid #4a3career hex, and redeclared by the next line). */
    background: linear-gradient(160deg, #59422c, #2a1f18);
    border: 1px solid rgba(224, 186, 106, 0.30);
    flex: none;
    display: grid;
    place-items: center;
    font-size: clamp(11px, 0.9vw, 13px);
    font-weight: 700;
    color: rgba(240, 226, 184, 0.85);
}

.p3d-player__name {
    flex: 1 1 auto;
    min-width: 0;
    font-size: clamp(11px, 1vw, 14px);
    font-weight: 700;
    letter-spacing: 0.04em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}

.p3d-player__partner-badge {
    flex: 0 0 auto;
    padding: 2px 7px;
    border-radius: 999px;
    border: 1px solid rgba(255, 176, 66, 0.65);
    color: #ffb042;
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 0.08em;
    text-transform: uppercase;
}
.p3d-player__partner-badge--off { display: none; }

.p3d-player__turn {
    flex: 0 0 100%;
    margin-left: 0;
    font-size: clamp(11px, 0.7vw, 11px);
    font-weight: 700;
    letter-spacing: 0.10em;
    color: #e9c877;
    opacity: 0;
    transition: opacity 200ms ease;
    white-space: nowrap;
}

.p3d-player--active .p3d-player__turn { opacity: 1; }

.p3d-player__row {
    margin-top: 6px;
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
}

.p3d-player__group {
    font-size: clamp(11px, 0.85vw, 12.5px);
    letter-spacing: 0.06em;
    opacity: 0.9;
    display: flex;
    align-items: center;
    gap: 6px;
}

.p3d-dot {
    width: 9px; height: 9px;
    border-radius: 50%;
    flex: none;
    border: 1px solid rgba(255,255,255,0.35);
}
.p3d-dot--solid  { background: #d8b23f; }
.p3d-dot--stripe {
    background: linear-gradient(
        180deg, #f2efe4 0 28%, #2f74c0 28% 72%, #f2efe4 72%);
}
.p3d-dot--none   { background: rgba(255,255,255,0.16); }

.p3d-player__balls {
    font-size: clamp(11px, 0.85vw, 12.5px);
    opacity: 0.78;
    white-space: nowrap;
}

.p3d-player__eight {
    margin-top: 5px;
    font-size: clamp(11px, 0.72vw, 11px);
    letter-spacing: 0.09em;
    opacity: 0.55;
}
.p3d-player__eight--ready {
    color: #7ee0a0;
    opacity: 1;
}

/* ---- who has solids, who has stripes (2026-12-08) ---- */
.p3d-groupcall {
    position: absolute;
    left: 50%;
    top: 46%;
    transform: translate(-50%, -50%) scale(0.92);
    z-index: 6;
    width: min(88vw, 340px);
    padding: 14px 16px 12px;
    border-radius: 18px;
    background: rgba(8, 12, 10, 0.9);
    border: 1px solid rgba(198, 255, 90, 0.45);
    box-shadow: 0 18px 50px rgba(0, 0, 0, 0.6);
    opacity: 0;
    pointer-events: none;
    transition: opacity 240ms ease, transform 240ms ease;
}
.p3d-groupcall--show { opacity: 1; transform: translate(-50%, -50%) scale(1); }
.p3d-groupcall__title {
    text-align: center;
    font: 800 11px/1.4 system-ui, sans-serif;
    letter-spacing: 0.2em;
    color: #C6FF5A;
    margin-bottom: 10px;
}
.p3d-groupcall__row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 4px 10px;
    padding: 8px 10px;
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.05);
}
.p3d-groupcall__row + .p3d-groupcall__row { margin-top: 8px; }
.p3d-groupcall__row--mine { background: rgba(198, 255, 90, 0.10); }
.p3d-groupcall__who {
    font: 800 14px/1.2 system-ui, sans-serif;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.p3d-groupcall__group {
    font: 800 15px/1.2 system-ui, sans-serif;
    letter-spacing: 0.08em;
    color: #C6FF5A;
}
.p3d-groupcall__chips {
    grid-column: 1 / -1;
    display: flex;
    gap: 5px;
}
.p3d-groupcall__chips .p3d-chip { flex: 0 0 auto; }
@media (prefers-reduced-motion: reduce) {
    .p3d-groupcall { transition: opacity 240ms ease; transform: translate(-50%, -50%); }
}


/* ---- B4 MATCH HUD (Claude merged prototype, Sir 18 Dec) ----
   Supersedes gold-card header: cut-corner long player cards
   flanking a central circular timer, pause II left, phrases
   right, bottom prize/instruction strip. */
.px.p3d-hud{display:block} /* explicit: CurrencyHud once hid this via shared .p3d-hud{display:none} (18 Dec live blank) */
.px.p3d-hud .p3d-hud__players{left:0;right:0;transform:none;top:10px;padding:0 84px;gap:14px;align-items:center}
.px.p3d-hud .p3d-player{flex:1 1 0;width:auto;min-width:0;height:76px;padding:8px 14px;border:0;border-radius:0;background:linear-gradient(180deg,#141B11,#0B0E0A);clip-path:polygon(12px 0,100% 0,100% calc(100% - 12px),calc(100% - 12px) 100%,0 100%,0 12px);box-shadow:inset 0 0 0 1px rgba(237,239,232,.16)}
.px.p3d-hud .p3d-player--active{box-shadow:inset 0 0 0 2px #C6FF5A,0 0 22px rgba(198,255,90,.28)}
.px.p3d-hud .p3d-player__avatar{width:52px;height:52px;border-radius:0;clip-path:polygon(8px 0,100% 0,100% calc(100% - 8px),calc(100% - 8px) 100%,0 100%,0 8px);background:#1B2416;border:0;color:#C6FF5A;font:800 18px "Barlow Condensed",sans-serif;position:relative}
/* Step 319: dead right:-2px/bottom:-2px pruned (later identical-selector rule sets right:0;bottom:0). */
.px.p3d-hud .p3d-player__level{position:absolute;background:#C6FF5A;color:#0B0E0A;font:800 11px/1 "Barlow Condensed",sans-serif;padding:2px 4px}
.px.p3d-hud .p3d-player__name{font:800 20px/1 "Barlow Condensed",sans-serif;letter-spacing:.03em;color:#EDEFE8;text-transform:uppercase}
.px.p3d-hud .p3d-player__group{font:700 11px/1 "Barlow Condensed",sans-serif;letter-spacing:.1em;color:#C6FF5A;text-transform:uppercase}
.px.p3d-hud .p3d-player__chips{display:flex;gap:4px;margin-top:4px}
.px.p3d-hud .p3d-player__eight,.px.p3d-hud .p3d-player__balls,.px.p3d-hud .p3d-player__status{display:none}
.px.p3d-hud .p3d-turnclock{position:relative;top:auto;right:auto;flex:none;width:88px;height:88px;border-radius:50%;display:grid;place-items:center;background:conic-gradient(#C6FF5A var(--left,70%),rgba(237,239,232,.14) 0);border:0}
.px.p3d-hud .p3d-turnclock::before{content:"";position:absolute;inset:7px;border-radius:50%;background:#0B0E0A}
.px.p3d-hud .p3d-turnclock__value{position:relative;font:800 38px/1 "Barlow Condensed",sans-serif;color:#EDEFE8}
.px.p3d-hud .p3d-turnclock__label{display:none}
.px.p3d-hud .p3d-turnclock--urgent{background:conic-gradient(#FF7A7A var(--left,20%),rgba(237,239,232,.14) 0)}
.px.p3d-hud button.p3d-btn.p3d-hud__exit,.px.p3d-hud .p3d-hud__phrases{position:absolute;top:14px;width:60px;height:60px;display:grid;place-items:center;border:0;border-radius:0;clip-path:polygon(10px 0,100% 0,100% calc(100% - 10px),calc(100% - 10px) 100%,0 100%,0 10px);background:linear-gradient(180deg,#141B11,#0B0E0A);color:#EDEFE8;font:800 20px "Barlow Condensed",sans-serif;pointer-events:auto;cursor:pointer;z-index:61}
.px.p3d-hud button.p3d-btn.p3d-hud__exit{left:12px}
.px.p3d-hud .p3d-hud__phrases{right:12px;font-size:24px}
/* Step 319: dead background/letter-spacing pruned (later grouped rule containing this selector redeclares both). */
.px.p3d-hud .p3d-strip{left:0;right:0;transform:none;bottom:0;padding:10px 16px;border-top:1px solid rgba(237,239,232,.12);font:700 14px "Barlow Condensed",sans-serif;text-align:left}
.px.p3d-hud .p3d-practice-tag{top:104px}
@media (max-width:900px){
 .px.p3d-hud .p3d-hud__players{padding:0 58px;gap:8px;top:6px}
 .px.p3d-hud .p3d-player{height:58px;padding:5px 8px}
 .px.p3d-hud .p3d-player__avatar{width:36px;height:36px;font-size:13px}
 .px.p3d-hud .p3d-player__name{font-size:14px}
 .px.p3d-hud .p3d-turnclock{width:58px;height:58px}
 .px.p3d-hud .p3d-turnclock__value{font-size:24px}
 .px.p3d-hud button.p3d-btn.p3d-hud__exit,.px.p3d-hud .p3d-hud__phrases{width:44px;height:44px;top:8px}
 .px.p3d-hud .p3d-practice-tag{top:118px}
}


.px.p3d-hud .p3d-player__top{flex-wrap:nowrap}
.px.p3d-hud .p3d-player__turn{flex:0 0 auto;color:#C6FF5A}
.px.p3d-hud .p3d-player__row{margin-top:2px;margin-left:64px}
.px.p3d-hud .p3d-player__level{right:0;bottom:0}
@media (orientation:portrait) and (max-width:700px){
 /* Step 319: dead players/player/exit declarations pruned (the identical-media block below redeclares each with !important, same values); justify-content kept. */
 .px.p3d-hud .p3d-hud__players{justify-content:flex-start}
 .px.p3d-hud .p3d-player__row{margin-left:42px}
 .px.p3d-hud .p3d-hud__phrases{top:8px;right:6px}
 .px.p3d-hud .p3d-mobile-balls{display:none}
 .px.p3d-hud .p3d-strip{display:block !important}
}


@media (orientation:portrait) and (max-width:700px){
 .px.p3d-hud .p3d-hud__players{padding:0 54px !important;left:0 !important;right:0 !important;width:auto !important;gap:6px !important}
 .px.p3d-hud .p3d-player{width:auto !important;flex:1 1 0 !important;height:62px !important;border-radius:0 !important}
 .px.p3d-hud .p3d-player__turn{display:none !important}
 .px.p3d-hud .p3d-player__name{font-size:13px !important}
 .px.p3d-hud .p3d-turnclock{position:relative !important;left:auto !important;transform:none !important;width:58px !important;height:58px !important}
 .px.p3d-hud button.p3d-btn.p3d-hud__exit{top:8px !important;left:6px !important;height:44px !important}
 .px.p3d-hud .p3d-strip{left:0 !important;right:0 !important;width:auto !important;white-space:normal !important;max-width:none !important}
}

/* Phone landscape: same B4 header row as PC/portrait (Sir
   18 Dec phone+PC). Arena sideways column layout put cards
   under exit/clock; restore header row, strip bottom bar. */
@media (orientation:landscape) and (max-height:520px){
 .px.p3d-hud .p3d-hud__players{display:flex !important;padding:0 58px;gap:8px;top:6px;left:0;right:0;width:auto}
 .px.p3d-hud .p3d-player{position:relative;top:auto;width:auto;flex:1 1 0;height:58px}
 .px.p3d-hud .p3d-player__avatar{width:30px;height:30px}
 .px.p3d-hud .p3d-turnclock{position:relative;top:auto;right:auto;left:auto;transform:none;width:52px;height:52px}
 .px.p3d-hud button.p3d-btn.p3d-hud__exit{top:8px !important;left:6px;width:44px;height:44px}
 .px.p3d-hud .p3d-hud__phrases{top:8px;right:6px;width:44px;height:44px}
 .px.p3d-hud .p3d-player{overflow:visible}
 .px.p3d-hud .p3d-strip{left:0 !important;right:0 !important;width:auto !important;max-width:none !important;bottom:0;top:auto !important;white-space:normal}
 .px.p3d-hud .p3d-practice-tag{top:64px}
}

/* ---- centre banner ---- */
.p3d-banner {
    position: absolute;
    top: calc(var(--pad) + clamp(74px, 7.4vw, 108px));
    left: 50%;
    transform: translateX(-50%);
    text-align: center;
    opacity: 0;
    transition: opacity 260ms ease;
}
.p3d-banner--show { opacity: 1; }
/* Step420B: Small celebrations - quieter banner, no burst. */
.p3d-banner--small .p3d-banner__title { font-size: 62% !important; }
.p3d-banner--small .p3d-banner__burst,
.p3d-banner--small .p3d-banner__bars { display: none; }

.p3d-banner__title {
    font-size: clamp(14px, 1.5vw,21px);
    font-weight: 800;
    letter-spacing: 0.16em;
    text-shadow: 0 2px 10px rgba(0,0,0,0.85);
}
.p3d-banner__detail {
    margin-top: 2px;
    font-size: clamp(11px, 0.9vw, 13px);
    opacity: 0.82;
    letter-spacing: 0.05em;
}
.p3d-banner--bad     .p3d-banner__title { color: #ff8a72; }
.p3d-banner--good    .p3d-banner__title { color: #8fe3a8; }
.p3d-banner--neutral .p3d-banner__title { color: #ecd9a8; }

/* A decided match, still in sight (2027-01-01): there is nothing to
   leave any more, and the server has closed the chat. */
.p3d-hud--over .p3d-hud__exit,
.p3d-hud--over .p3d-hud__phrases { visibility: hidden !important; }
/* Its words stay for seconds, where a shot's are gone in one: no
   ring across them, and room for a long name. */
#app .px.p3d-hud .p3d-banner.p3d-banner--over {
    width: max-content !important;
    max-width: min(560px, calc(100vw - 84px));
}
#app .px.p3d-hud .p3d-banner.p3d-banner--over .p3d-banner__burst { display: none; }
#app .px.p3d-hud .p3d-banner.p3d-banner--over .p3d-banner__title { max-width: none !important; }
#app .px.p3d-hud .p3d-banner.p3d-banner--over.p3d-banner--long .p3d-banner__title {
    font-size: 26px; white-space: normal; text-align: center;
}
/* A tablet held upright: over the middle of the table, as on a
   phone. Without this they lay across the top rail. */
@media (orientation: portrait) and (min-width: 701px) {
    #app .px.p3d-hud .p3d-banner.p3d-banner--over {
        top: 46% !important; left: calc((100dvw - 54px) / 2) !important;
    }
}

/* ---- state strip (break / open table / ball in hand) ---- */
.p3d-strip {
    position: absolute;
    bottom: calc(var(--pad) + 4px);
    left: 50%;
    transform: translateX(-50%);
    text-align: center;
    padding: 7px 16px;
    border-radius: 999px;
    background: rgba(14, 12, 11, 0.7);
    border: 1px solid rgba(196, 160, 92, 0.22);
    font-size: clamp(11px, 0.9vw, 13px);
    letter-spacing: 0.10em;
    font-weight: 700;
    opacity: 0;
    transition: opacity 200ms ease;
    white-space: nowrap;
}
.p3d-strip--show { opacity: 1; }
.p3d-strip__hint {
    display: block;
    margin-top: 2px;
    font-size: clamp(11px, 0.75vw, 11px);
    font-weight: 500;
    letter-spacing: 0.04em;
    opacity: 0.75;
}
.p3d-strip--bad { border-color: rgba(255,120,96,0.5); color: #ff8a72; }
/* Turn-transition progress (2026-12-15): under the waiting strip
   and under the portrait match line (where the strip is hidden).
   Indeterminate by default - a travelling bar, because no honest
   percentage exists for balls rolling out; a determinate share
   (--p) pins it when the model supplies one. */
.p3d-waitbar {
    display: none;
    height: 4px;
    margin-top: 6px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.14);
    overflow: hidden;
}
.p3d-waitbar--show { display: block; }
.p3d-waitbar__fill {
    height: 100%;
    width: 38%;
    border-radius: inherit;
    background: #c6ff5a;
    animation: p3d-waitbar-slide 1.15s ease-in-out infinite;
}
.p3d-waitbar--determinate .p3d-waitbar__fill {
    width: calc(var(--p, 0) * 100%);
    animation: none;
    transition: width 200ms ease;
}
@keyframes p3d-waitbar-slide {
    0% { transform: translateX(-110%); }
    100% { transform: translateX(280%); }
}
@media (prefers-reduced-motion: reduce) {
    .p3d-waitbar__fill { animation: none; width: 100%; opacity: 0.55; }
}
.p3d-hud__match .p3d-waitbar { width: min(240px, 62vw); margin: 2px auto 0; }
/* WS6: ball in hand is a state the player must not miss - the
   table is frozen until the ball is placed, and the clock is
   running. A slow pulse on the strip, next to the placement
   hint it already carries. */
@keyframes p3d-strip-pulse {
    0%, 100% { box-shadow: 0 0 0 0 rgba(198, 255, 90, 0.35); }
    50% { box-shadow: 0 0 0 6px rgba(198, 255, 90, 0); }
}
.p3d-strip--ballinhand {
    border-color: rgba(198, 255, 90, 0.6);
    animation: p3d-strip-pulse 1.6s ease-in-out infinite;
}

/* ---- turn countdown ----
   TOP-RIGHT, and the corner is not arbitrary. Every other anchor
   is taken: .p3d-hud__players is top-centre with the same
   translateX(-50%), .p3d-hud__tournament is top-left, and the
   bottom-centre strip is a single-slot message (BALL IN HAND /
   BREAK / OPEN TABLE). Sharing any of those would mean choosing
   between telling a player what they may do and telling them how
   long they have left to do it - and with a stake on the table,
   losing either one costs real money.

   Display is toggled inline by _renderTurnClock rather than by
   an opacity class, because "no clock" is the common case -
   offline play, friendly games, finished matches - and it should
   occupy nothing at all rather than sit there invisible. */
.p3d-turnclock {
    position: absolute;
    top: var(--pad);
    right: var(--pad);
    text-align: center;
    padding: 6px 18px;
    border-radius: 999px;
    background: rgba(14, 12, 11, 0.7);
    border: 1px solid rgba(196, 160, 92, 0.22);
    line-height: 1.1;
    transition: color 200ms ease, border-color 200ms ease;
}
.p3d-turnclock__value {
    display: block;
    /* WS6: big and visible - the clock is the difference
       between a shot and a forfeit, and 13px on a phone is
       neither. */
    font-size: clamp(20px, 2.2vw,28px);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
}
.p3d-turnclock__label {
    display: block;
    margin-top: 1px;
    font-size: clamp(11px, 0.7vw, 11px);
    font-weight: 600;
    letter-spacing: 0.10em;
    opacity: 0.7;
}
/* Urgency is a DISPLAY threshold only. It changes nothing about
   when the server forfeits the turn. WS6: at ten seconds the
   clock pulses, so a player looking at the table still sees
   the time running out. */
@keyframes p3d-turnclock-pulse {
    0%, 100% { box-shadow: 0 0 0 0 rgba(255, 120, 96, 0.45); }
    50% { box-shadow: 0 0 0 7px rgba(255, 120, 96, 0); }
}
.p3d-turnclock--urgent {
    color: #ff8a72;
    border-color: rgba(255, 120, 96, 0.5);
    animation: p3d-turnclock-pulse 1s ease-in-out infinite;
}

/* ---- spectator / watcher-count pill (§9, 2026-12-15) ----
   Bottom-left: the strip owns bottom-centre, EXIT top-left, the
   clock top-right, the seats top-centre. For a watcher it says
   LIVE · WATCHING; for a seated player it appears only while
   somebody is actually watching ("3 watching" - a count, never
   who). Hidden otherwise, so an unwatched match looks as it
   always has. */
.p3d-spectator {
    position: absolute;
    left: var(--pad);
    bottom: calc(var(--pad) + 4px);
    z-index: 6;
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 7px 14px;
    border-radius: 999px;
    background: rgba(10, 13, 9, 0.88);
    border: 1px solid rgba(255, 77, 77, 0.4);
    font-size: clamp(11px, 0.9vw, 13px);
    letter-spacing: 0.10em;
    font-weight: 700;
    white-space: nowrap;
    pointer-events: none;
}
.p3d-spectator::before {
    content: "";
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #ff4d4d;
}
.p3d-spectator--off { display: none; }

/* ---- tournament button ----
   Top-left, clear of the centred player panels and clear of the
   bottom strip, so it covers no existing gameplay control. On
   mobile the ball panel sits lower down, so this does not collide
   with it either. */
.p3d-hud__tournament {
    position: absolute;
    top: var(--pad);
    left: var(--pad);
    min-height: 44px;
    min-width: 44px;
    z-index: 5;
}

/* ---- EXIT & FORFEIT ----
 * Top-right, always visible during play. Pressing it never leaves
 * the match by itself: it opens the confirm sheet below, and only
 * "EXIT & FORFEIT" there calls onExit. */
.p3d-practice-tag{position:absolute;top:calc(var(--pad) + 124px);left:50%;transform:translateX(-50%);z-index:60;padding:6px 14px;background:rgba(5,6,5,.88);color:#C6FF5A;font:800 15px/1 "Barlow Condensed",sans-serif;letter-spacing:.08em;pointer-events:none;white-space:nowrap}
.p3d-hud--practice .p3d-hud__exit{display:inline-flex !important;z-index:60;pointer-events:auto}
.p3d-hud__exit {
    position: absolute;
    top: var(--pad);
    left: var(--pad);
    min-height: 44px;
    min-width: 44px;
    z-index: 5;
}
/* a bracket match shows TOURNAMENT at top-left; EXIT sits beneath */
.p3d-hud__tournament:not([style*="display: none"]) ~ .p3d-hud__exit {
    top: calc(var(--pad) + 52px);
}
.p3d-exit__title { font-size: clamp(16px, 1.6vw,22px); font-weight: 800; letter-spacing: 0.06em; }
.p3d-exit__body { margin-top: 8px; opacity: 0.8; font-size: clamp(11px, 1vw, 13px); line-height: 1.4; }
.p3d-exit__stake { margin-top: 10px; font-weight: 700; }
/* Step345 FinalLeave: rounded sheet, design rows, stacked
   full-width KEEP PLAYING (lime) over leave (danger). */
.px.p3d-hud .p3d-exit .p3d-over__card { border-radius:20px;
  clip-path:none; }
.px.p3d-hud .p3d-exit__title { font-style:italic; }
.px.p3d-hud .p3d-exit__rows { margin-top:12px;
  border:1px solid rgba(237,239,232,.16); border-radius:14px;
  padding:4px 14px; }
.px.p3d-hud .p3d-exit__row { display:flex; gap:12px;
  justify-content:space-between; align-items:center;
  min-height:44px; font:600 14px/1.3 "Barlow",system-ui,sans-serif;
  color:#A3AC9C; }
.px.p3d-hud .p3d-exit__row + .p3d-exit__row {
  border-top:1px solid rgba(237,239,232,.12); }
.px.p3d-hud .p3d-exit__row b { color:#EDEFE8; text-align:right;
  overflow-wrap:anywhere; }
.px.p3d-hud .p3d-exit__note { margin-top:10px;
  font:600 13px/1.45 "Barlow",system-ui,sans-serif;
  color:#A3AC9C; }
.px.p3d-hud .p3d-exit .p3d-over__buttons {
  flex-direction:column; }
.px.p3d-hud .p3d-exit .p3d-over__buttons .p3d-btn {
  width:100%; min-height:52px; border-radius:14px;
  clip-path:none; }
/* Step345 FinalFreeResult: eyebrow + honest rows over the
   practice game-over card; no money, no rating move. */
.px.p3d-hud .p3d-over__eyebrow { text-align:center;
  font:800 12px/1 "Barlow Condensed",sans-serif;
  letter-spacing:.14em; color:#A3AC9C; margin-bottom:8px; }
.px.p3d-hud .p3d-over__rows { margin-top:14px;
  border:1px solid rgba(237,239,232,.16); border-radius:14px;
  padding:4px 14px; }
.px.p3d-hud .p3d-over__row { display:flex; gap:12px;
  justify-content:space-between; align-items:center;
  min-height:44px; font:600 14px/1.3 "Barlow",system-ui,sans-serif;
  color:#A3AC9C; }
.px.p3d-hud .p3d-over__row + .p3d-over__row {
  border-top:1px solid rgba(237,239,232,.12); }
.px.p3d-hud .p3d-over__row b { color:#EDEFE8; }
.px.p3d-hud .p3d-over--free .p3d-over__card {
  border-radius:20px; clip-path:none; text-align:center; }
.px.p3d-hud .p3d-over--free .p3d-over__buttons {
  flex-direction:column; }
.px.p3d-hud .p3d-over--free .p3d-over__buttons .p3d-btn {
  width:100%; min-height:52px; border-radius:14px;
  clip-path:none; }
/* Step355C (FinalFreeResultP/L): design free card -
   skewed eyebrow pill, gold italic verdict, subline,
   lime PLAY AGAIN over ghost TRY/HOME. Weekly-goal row
   stays absent: no goal data reaches this card. */
.px.p3d-hud .p3d-over--free .p3d-over__eyebrow {
  display:inline-block; background:#283528; color:#d7ddd0;
  transform:skewX(-12deg); padding:3px 12px; margin:0 auto 10px;
  font:800 13px/1.25 "Barlow Condensed",sans-serif;
  letter-spacing:.03em; }
.px.p3d-hud .p3d-over--free .p3d-over__card {
  display:flex; flex-direction:column; align-items:stretch; }
.px.p3d-hud .p3d-over--free .p3d-over__winner {
  text-align:center; font:italic 800 44px/1
  "Barlow Condensed",sans-serif; color:#f7d250;
  text-shadow:0 2px 0 rgba(0,0,0,.45),
  0 14px 28px rgba(247,210,80,.22); }
.px.p3d-hud .p3d-over--free .p3d-over__reason {
  text-align:center; font-size:14px; color:#d8dcd2;
  margin-top:6px; }
.px.p3d-hud .p3d-over--free .p3d-over__row {
  min-height:40px; font-size:13.5px; }
.px.p3d-hud .p3d-over--free .p3d-over__buttons {
  gap:10px; margin-top:14px; }
.px.p3d-hud .p3d-over--free .p3d-over__buttons .p3d-btn {
  font:800 18px/1 "Barlow Condensed",sans-serif;
  letter-spacing:.04em; text-transform:uppercase;
  background:#141b11; color:#eef1e8;
  border:1px solid #283528; box-shadow:none; }
.px.p3d-hud .p3d-over--free .p3d-over__buttons
  .p3d-over__again { background:linear-gradient(180deg,
  #d8ff8a,#c6ff5a 45%,#9be22d); color:#0b0f05;
  border-color:#c6ff5a; min-height:52px; }
/* Step421E1 (Batch E P1): FreeResult landscape card fits
   420px height - HOME never clipped at the bottom edge. */
@media (min-width:700px) and (max-height:560px){
 .px.p3d-hud .p3d-over--free .p3d-over__card{
  width:min(520px,92vw);max-height:calc(100dvh - 16px);
  padding:12px 18px;overflow-y:auto}
 .px.p3d-hud .p3d-over--free .p3d-over__eyebrow{
  margin-bottom:4px}
 .px.p3d-hud .p3d-over--free .p3d-over__winner{font-size:34px}
 .px.p3d-hud .p3d-over--free .p3d-over__reason{
  margin-top:2px;font-size:13px}
 .px.p3d-hud .p3d-over--free .p3d-over__rows{margin-top:8px}
 .px.p3d-hud .p3d-over--free .p3d-over__row{min-height:32px}
 .px.p3d-hud .p3d-over--free .p3d-over__buttons{
  gap:7px;margin-top:9px}
 .px.p3d-hud .p3d-over--free .p3d-over__buttons .p3d-btn,
 .px.p3d-hud .p3d-over--free .p3d-over__buttons
  .p3d-over__again{min-height:42px}
}
@media (prefers-reduced-motion: reduce) {
  .px.p3d-hud .p3d-exit .p3d-btn,
  .px.p3d-hud .p3d-over--free .p3d-btn { transition:none; } }

@media (max-width: 720px) {
    /* Same 44px floor, kept explicit: this sits over a live
       real-money game where a mis-tap costs a shot. */
    .p3d-hud__tournament {
        min-height: 44px;
        min-width: 44px;
        padding: 8px 14px;
    }
}

/* ---- game over ---- */
.p3d-over {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    background: rgba(6, 8, 10, 0.55);
    opacity: 0;
    pointer-events: none;
    /* Step433B: opacity-only hiding left KEEP PLAYING /
       LEAVE AND LOSE / REMATCH / RESET in the tab order
       during live play (invisible but focusable). */
    visibility: hidden;
    transition: opacity 280ms ease, visibility 280ms;
}
.p3d-over--show { opacity: 1; pointer-events: auto; visibility: visible; }

/* ---- CP310 F3: A HIDDEN GAME-OVER CARD MUST NOT TAKE TAPS ----
 *
 * .p3d-over is opacity: 0 and pointer-events: none while a game
 * is live, but it is NOT display: none - its card still has a
 * real layout box in the middle of the screen. .p3d-btn sets
 * pointer-events: auto, and a child re-enabling pointer events
 * is not blocked by a none on its ancestor, so REMATCH and
 * RESET stayed hit-testable over the centre of the table
 * throughout play.
 *
 * Measured in the CP309-E browser audit, with gameOver false:
 * document.elementFromPoint() at the canvas centre returned
 * BUTTON.p3d-btn - not the canvas - at 375x667, 390x844 and
 * 430x932, on both players' pages. REMATCH measured 91x44 at
 * (101,320) / (109,409) / (129,453).
 *
 * This is the same defect class CP309-B fixed for .p3d-hidden:
 * invisible, but still taking input.
 *
 * The fix reuses the EXISTING show/hide class rather than adding
 * a state: while .p3d-over lacks --show, its buttons are inert.
 * Specificity (0,3,0) beats .p3d-btn (0,1,0), so no !important
 * is needed, and because the selector is scoped to a NOT-shown
 * card it stops applying the moment --show lands - at which
 * point .p3d-btn's own pointer-events: auto governs again and
 * the real game-over buttons are fully interactive.
 *
 * Deliberately NOT done: disabling pointer-events on .p3d-btn
 * generally. That button class is shared with the lobby, the
 * login screen and the tournament control. */
.p3d-over:not(.p3d-over--show) .p3d-btn {
    pointer-events: none;
}

/* ---- CP170: THE CARD IS NOW BOUNDED ----
 *
 * This had no max-height and no overflow. The .p3d-over parent
 * is a place-items: center grid, so a card taller than the
 * viewport centres and overflows BOTH edges - and because that
 * parent is inset: 0 with no scrolling, the part that escapes
 * cannot be reached at all. On a short landscape phone that is the
 * buttons: a player could finish a paid match and be unable to
 * press anything.
 *
 * It is also the base class every overlay view extends, which is
 * why eight of them each re-declare their own max-height in a
 * mobile block. Fixing it here gives the game-over card - the
 * one surface that never had such a block - the same guarantee.
 *
 * max-height before overflow-y so the scroll only ever engages
 * when the bound actually bites; a short result card is
 * unchanged, still shrink-to-fit and still centred.
 *
 * overflow-x stays hidden so bounding the height cannot
 * introduce a sideways scrollbar, and the safe-area inset keeps
 * the buttons clear of a home indicator in landscape. */
.p3d-over__card {
    min-width: clamp(240px, 26vw, 380px);
    max-width: calc(100vw - 24px);
    max-height: calc(100vh - 24px);
    overflow-y: auto;
    overflow-x: hidden;
    padding: clamp(18px, 2vw, 30px);
    padding-bottom: calc(
        clamp(18px, 2vw, 30px) + env(safe-area-inset-bottom));
    text-align: center;
    border-radius: 14px;
    background: rgba(20, 15, 12, 0.94);
    border: 1px solid rgba(224, 186, 106, 0.42);
    box-shadow: 0 18px 50px rgba(0,0,0,0.6);
}
@supports (max-height: 100dvh) {
    .p3d-over__card { max-height: calc(100dvh - 24px); }
}
/* CP170: this holds the winner's USERNAME - up to thirty
 * characters at 30px bold with 0.10em tracking, which is far
 * wider than a phone. The card now bounds its own width, so
 * without a wrap rule the name would be the thing that clips. */
.p3d-over__winner {
    font-size: clamp(19px, 2vw,30px);
    font-weight: 800;
    letter-spacing: 0.10em;
    color: #f0d79a;
    overflow-wrap: anywhere;
}
.p3d-over__reason {
    margin-top: 6px;
    font-size: clamp(11px, 0.95vw, 14px);
    opacity: 0.8;
}
.p3d-over__buttons {
    margin-top: 18px;
    display: flex;
    gap: 10px;
    justify-content: center;
}
.p3d-btn {
    pointer-events: auto;
    cursor: pointer;
    padding: 8px 18px;
    border-radius: 8px;
    font: 700 clamp(11px, 0.85vw, 12.5px)/1 system-ui, sans-serif;
    letter-spacing: 0.09em;
    color: #f2ece0;
    background: rgba(92, 64, 38, 0.85);
    border: 1px solid rgba(224, 186, 106, 0.45);
    transition: background 160ms ease;
}
.p3d-btn:hover { background: rgba(126, 88, 50, 0.95); }

/* ---- CP170: THE TOUCH FLOOR, DECLARED ONCE ----
 *
 * .p3d-btn is the shared button and had no min-height at all -
 * 8px padding on a ~12.5px font is roughly 29px, well under the
 * 44px floor. Seven view files each re-assert min-height: 44px
 * in their own mobile block precisely because the base never
 * did, and any button in a view that forgot to was simply small.
 *
 * Declared here, in the file that owns .p3d-btn, so every
 * consumer inherits it. The seven existing re-assertions become
 * redundant rather than wrong, and are deliberately left alone -
 * removing them is a CSS cleanup, not a safety fix.
 *
 * Mobile-only, matching how those seven already scope it:
 * desktop proportions are unchanged, and 44px is a thumb
 * measurement, not a mouse one. 900px is the wider of the two
 * breakpoints in use, so it covers the 720px views too. */
@media (max-width: 900px) {
    .p3d-btn { min-height: 44px; }
}

/* ---- mobile landscape layout ---- */
.p3d-mobile-balls {
    display: none;
}

/*
 * ---- THE HUD IS NOT ALWAYS ON (CP272 / CP271-04) ----
 *
 * The gameplay HUD used to render from page load, which put
 * player cards, the ball panel and the spin control on top of the
 * LOGIN card. A signed-out visitor saw two players and a turn
 * indicator for a match that did not exist.
 *
 * The HUD now opts in: main3d reconciles this class from the SAME
 * viewState that already gates the render loop
 * (getCurrentView() === VIEW.MATCH), so there is one source of
 * truth for "a match is on the table" and not a second state
 * machine. Default is INACTIVE - a HUD that has never been told
 * anything must not assert a match.
 */
/*
 * Compound selector, NOT !important. OrientationResizeTest G5
 * forbids display:none !important in this file, and it is
 * to: that is how the old portrait gate force-hid gameplay, and a
 * blanket override is indistinguishable from it by text. Two
 * classes give specificity 0,2,0, which beats every single-class
 * rule here - including the ones inside the max-width block -
 * without reaching for the hammer the test bans.
 */
.p3d-hud.p3d-hud--inactive {
    display: none;
}

/*
 * .p3d-landscape-gate is gone. Portrait gameplay is supported,
 * so there is no orientation in which the game refuses to run
 * and no element that says ROTATE DEVICE.
 */

/*
 * MOBILE HUD - BOTH ORIENTATIONS.
 *
 * This was width + orientation:landscape,
 * paired with a portrait block that hid every gameplay element
 * and raised a ROTATE DEVICE gate. Portrait play is now a
 * supported product requirement, so the orientation condition is
 * gone and the compact mobile sizing applies whichever way the
 * phone is held.
 *
 * Still a width query, not a device list - no resolution is
 * hard-coded anywhere in this file.
 */
@media (max-width: 900px) {

    .p3d-hud {
        --pad: max(7px, env(safe-area-inset-top));
    }

    /* ---- CP310 F1: THE CARD ROW RESERVES THE CLOCK'S BAND ----
     *
     * The row is centred, so its right edge is
     * (100vw + width) / 2. The turn clock is anchored to the
     * right edge and is content-sized; the CP309-E audit measured
     * it at 49px wide with "TO SHOOT" under "88". min(72vw, 430px)
     * therefore reached INTO it:
     *
     *   375x667   row.right 322.5   clock.x 320.0   2.5px overlap
     *   390x844   row.right 335.4   clock.x 335.0   0.4px overlap
     *   430x932   row.right 369.8   clock.x 375.0   5.2px clear
     *
     * --clock-reserve is the width the clock needs on the right:
     * its own box plus its inset plus a margin. Because the row is
     * centred, the SAME amount has to come off the left, which is
     * why it is subtracted twice - taking it off one side only
     * would shift the row off-centre instead of narrowing it.
     *
     * Resulting clearance, all three viewports: 7px.
     *
     *   375   width 251   row.right 313.0   clock.x 320.0
     *   390   width 266   row.right 328.0   clock.x 335.0
     *   430   width 306   row.right 368.0   clock.x 375.0
     *
     * The clock is neither hidden nor moved nor shrunk, and the
     * desktop rule above is untouched - this lives inside the
     * <=900px block. 56px is the measured 49px plus 7px of slack;
     * if the clock's text ever grows past that, the e2e overlap
     * check in cp309-mobile-visual.spec.js is what catches it. */
    .p3d-hud__players {
        --clock-reserve: calc(
            56px + max(6px, env(safe-area-inset-right)));

        top: max(6px, env(safe-area-inset-top));
        width: min(
            72vw,
            430px,
            calc(100vw - 2 * var(--clock-reserve)));
        justify-content: center;
        gap: 6px;
    }

    /* ---- CP309-B: THE TOURNAMENT BUTTON LEAVES THE CARD BAND ----
     *
     * The base rule pins this top-left, and its own comment says
     * that is "clear of the centred player panels". That was true
     * for the desktop geometry, where --panel tops out at 236px on
     * a wide viewport. It is not true here.
     *
     * At these widths the card container is min(72vw, 430px)
     * centred, so its left edge is only (100vw - 72vw)/2 = 14vw
     * from the screen edge: 52.5px at 375, 54.6px at 390, 60.2px
     * at 430. With left: var(--pad) (7px) and 14px of horizontal
     * padding, the button clears the cards only if "TOURNAMENT"
     * renders narrower than ~17-25px at 10px - which it does not.
     * It also carries z-index: 5, so it paints OVER player 1.
     *
     * ---- WHY BOTTOM-LEFT, AND WHY NOT A NUDGE ----
     *
     * A negative offset or a smaller top value would still be
     * sharing the band with an element whose height this
     * stylesheet cannot know. Anchoring to the opposite edge
     * removes the question: the cards are anchored to the TOP, the
     * button is now anchored to the BOTTOM, so they cannot meet
     * unless a card is taller than the gap between them.
     *
     * The bottom offset stacks above the english widget rather
     * than guessing: 14px is CueBallEnglishUI's mobile bottom
     * offset, 78px is its mobile height, 8px is clearance. So the
     * button's bottom edge sits 100px above the viewport bottom
     * and its box runs upward from there - clear of the english
     * disc below it, clear of the bottom-centre strip (which is
     * ~30px tall at bottom: 7px), and clear of the power meter,
     * which is anchored to the RIGHT edge.
     *
     * Non-overlap with the cards therefore holds for any card
     * height up to viewport height minus ~144px - 523px at the
     * shortest target viewport (375x667). Measured card heights
     * are an order of magnitude below that.
     *
     * Preserved: the 44px touch floor, the padding, the font, the
     * text, z-index, pointer-events, and every JS path. Nothing
     * here changes tournament availability or clickability, and
     * the desktop rule above is untouched. */
    .p3d-hud__tournament {
        top: auto;
        left: max(10px, env(safe-area-inset-left));
        bottom: calc(
            max(64px, env(safe-area-inset-bottom)) + 78px + 8px);
    }

    /* Step 319: dead min-width:0 pruned (later same-media .p3d-player rule redeclares it). */
    .p3d-player {
        width: 50%;
        padding: 5px 7px;
        border-radius: 8px;
    }

    .p3d-player__avatar {
        width: 22px;
        height: 22px;
        font-size: 11px;
    }

    /*
     * CP271-03: at 375px and 390px this truncated to "Play...".
     * The ellipsis rule is kept for genuinely long names, but the
     * card is now allowed to give the name the room it needs and
     * the glyphs are tightened rather than clipped.
     */
    .p3d-player__name {
        font-size: clamp(11px, 2.6vw, 12px);
        letter-spacing: 0;
        min-width: 0;

        /* CP310 F2: grow into the line the turn label vacated. */
        flex: 1 1 auto;
    }
    .p3d-player { min-width: 0; }
    .p3d-player__avatar { flex: 0 0 auto; }

    /* ---- CP310 F2: THE NAME AND THE TURN LABEL STOP COMPETING
     *      FOR ONE LINE ----
     *
     * CP271-03 widened the name but left both it and the turn
     * label sharing a single flex row with the avatar, so the
     * three still divided one card width between them. The
     * CP309-E browser audit measured the result:
     *
     *   375x667   BOTH cards truncated (scrollWidth 37 vs
     *             clientWidth 31 - "Player 1" needed 6px more)
     *   390x844   the card carrying THEIR TURN truncated; the
     *             one carrying YOUR TURN did not
     *   430x932   neither truncated
     *
     * The 390 split is the tell: "THEIR TURN" is one character
     * longer than "YOUR TURN", and that one character was the
     * difference between fitting and clipping. A layout decided
     * by which word the label happens to hold is the wrong
     * layout.
     *
     * So at mobile widths the label wraps to its own line
     * (flex-basis: 100% on a wrapping row) and the name gets the
     * whole first line after the avatar. Nothing is deleted,
     * nothing is hidden, both labels keep their exact text, both
     * cards keep their identity, and the ellipsis rule stays for
     * genuinely long names once real usernames arrive.
     *
     * Room for the name on line 1, after CP310 F1 narrowed the
     * row (card content width minus the 22px avatar and one 8px
     * gap):
     *
     *   375   76px     390   84px     430   104px
     *
     * against the 37px "Player 1" needs. The card grows by about
     * one 7px line - roughly 40px tall to 49px - which stays far
     * clear of the mobile ball panel at top: 18% (120/152/168px).
     *
     * margin-left is reset because the base rule uses
     * margin-left: auto to push the label to the right of a
     * shared line; on its own line that would strand it. */
    .p3d-player__top {
        flex-wrap: wrap;
        row-gap: 1px;
    }

    .p3d-player__turn {
        font-size: 11px;
        flex: 0 0 100%;
        margin-left: 0;
    }
    .p3d-player__row,
    .p3d-player__eight { display: none; }

    .p3d-mobile-balls {
        position: absolute;

        /*
         * ---- OFF THE SIDE POCKETS (CP272 / CP271-02) ----
         *
         * This was top:50% + translateY(-50%) - vertically
         * centred, which is precisely where the two SIDE pockets
         * sit. Pinned right, it landed on the right-hand one by
         * construction, at every portrait width. Measured at
         * 375x667 and 390x844 before this change.
         *
         * The table is centred in the viewport, so the band
         * between the top rail and the side pocket is the
         * nearest reliably clear strip. 18% puts the panel under
         * the player cards and above the side pocket without
         * needing a per-device offset, and the table is NOT
         * moved to accommodate it.
         */
        top: 18%;
        right: max(6px, env(safe-area-inset-right));
        width: clamp(96px, 15vw, 124px);
        display: flex;
        flex-direction: column;
        gap: 7px;
        padding: 7px;
        border-radius: 10px;
        background: rgba(10, 9, 8, 0.74);
        border: 1px solid rgba(224, 186, 106, 0.28);
        box-shadow: 0 8px 24px rgba(0,0,0,.42);
        backdrop-filter: blur(4px);
        pointer-events: none;
    }

    .p3d-mobile-player { min-width: 0; }

    .p3d-mobile-player + .p3d-mobile-player {
        padding-top: 6px;
        border-top: 1px solid rgba(255,255,255,.10);
    }

    .p3d-mobile-player__header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 4px;
        font-size: 11px;
        font-weight: 800;
        letter-spacing: .08em;
        text-transform: uppercase;
    }

    .p3d-mobile-player__group { opacity: .75; }
    .p3d-mobile-player__count { color: #e9c877; }

    .p3d-mobile-player__balls {
        display: grid;
        grid-template-columns: repeat(4, 1fr);
        gap: 4px;
        margin-top: 5px;
    }

    .p3d-mobile-ball {
        width: 100%;
        aspect-ratio: 1;
        display: grid;
        place-items: center;
        border-radius: 50%;
        font-size: 11px;
        font-weight: 800;
        color: #151515;
        background: #e7dfc9;
        border: 1px solid rgba(255,255,255,.5);
        box-shadow: 0 1px 3px rgba(0,0,0,.45);
    }

    .p3d-mobile-ball--solid {
        background: #d2a43d;
    }

    .p3d-mobile-ball--stripe {
        background: linear-gradient(180deg, #f3eee1 0 28%, #d2a43d 28% 72%, #f3eee1 72%);
    }

    .p3d-mobile-ball--potted {
        opacity: .22;
        filter: grayscale(1);
        text-decoration: line-through;
    }

    .p3d-mobile-ball--eight {
        color: #fff;
        background: #151515;
        border-color: rgba(255,255,255,.35);
    }

    .p3d-mobile-empty {
        font-size: 11px;
        line-height: 1.3;
        opacity: .55;
        padding: 3px 0;
    }

    /* CP170: the bottom inset was already handled; the RIGHT one
     * was not. In landscape on a notched phone the inset is on
     * the side, so the meter and its label could sit under it -
     * and the meter is the touch control that sets shot power. */
    .p3d-power {
        right: calc(
            clamp(92px, 16vw, 132px) + 14px
            + env(safe-area-inset-right));
        bottom: max(10px, env(safe-area-inset-bottom));
        width: 18px;
        height: min(30vh, 150px);
        border-radius: 9px;
    }

    .p3d-power__label {
        right: calc(42px + env(safe-area-inset-right));
        bottom: max(10px, env(safe-area-inset-bottom));
        min-width: 52px;
        font-size: 11px;
    }

    .p3d-strip {
        bottom: max(7px, env(safe-area-inset-bottom));
        max-width: 45vw;
        padding: 5px 9px;
        font-size: 11px;
    }

    /* The player panels take min(72vw, 430px) of the centre here,
       so the right margin is narrow. Shrink to fit rather than
       overlap them - an unreadable clock is bad, a clock sitting
       on top of the score is worse. */
    .p3d-turnclock {
        top: max(6px, env(safe-area-inset-top));
        right: max(6px, env(safe-area-inset-right));
        padding: 3px 7px;
    }

    .p3d-turnclock__value { font-size: 18px; }
    .p3d-turnclock__label { font-size: 11px; letter-spacing: 0.04em; }

    .p3d-hud__keys { display: none; }
}

/*
 * The portrait media query is GONE.
 *
 * It used to do two things: hide every gameplay element with
 * display:none !important, and raise the ROTATE DEVICE gate
 * over the table. Portrait gameplay is now supported, so both
 * are wrong - there is no orientation in which the game hides
 * itself.
 *
 * The compact mobile sizing that used to be landscape-only now
 * applies at any mobile width, in either orientation, from the
 * single max-width:900px block above.
 */

/* ---- debug keys ---- */
.p3d-hud__keys {
    position: absolute;
    left: var(--pad);
    bottom: var(--pad);
    font-size: clamp(11px, 0.72vw, 11px);
    line-height: 1.5;
    opacity: 0.32;
}

/* ===== Board header RESTORED (Sir, 18 Dec 2026): the original
   pre-Wave-26 header - rounded gold-bordered player cards
   top-centre, circular avatar, pill turn clock top-right,
   brown/gold EXIT - is the base CSS above. The Wave 26
   prototype cut-corner/lime overrides for the header were
   removed; pause/reconnect/banner surfaces below keep the
   prototype treatment. ===== */
/* Header buttons keep the original brown/gold .p3d-btn look,
   not the prototype cut-corner button below. */
.px.p3d-hud button.p3d-btn.p3d-hud__exit,
.px.p3d-hud button.p3d-btn.p3d-hud__tournament {
    border: 1px solid rgba(224, 186, 106, 0.45);
    border-radius: 8px; clip-path: none;
    background: rgba(92, 64, 38, 0.85); color: #f2ece0;
    box-shadow: none;
    font: 700 clamp(11px, 0.85vw, 12.5px)/1 system-ui, sans-serif;
    letter-spacing: 0.09em; text-transform: none;
    padding: 8px 18px;
}
@media (max-width: 900px) {
    .px.p3d-hud button.p3d-btn.p3d-hud__exit { top: calc(var(--pad) + 62px); }
}
/* Prototype .ib pause button + .b buttons, scoped to the HUD. */
.px.p3d-hud .p3d-btn {
    border: 0; border-radius: 0;
    clip-path: polygon(8px 0, 100% 0, 100% calc(100% - 8px),
        calc(100% - 8px) 100%, 0 100%, 0 8px);
    background: rgba(198,255,90,0.09); color: #C6FF5A;
    box-shadow: inset 0 0 0 1px rgba(198,255,90,0.42);
    font: 800 15px/1 "Barlow Condensed", sans-serif;
    letter-spacing: 0.05em; text-transform: uppercase;
    min-height: 44px; padding: 0 18px;
}
.px.p3d-hud .p3d-btn:hover { filter: brightness(1.12); background: rgba(198,255,90,0.14); }
.px.p3d-hud .p3d-btn--secondary {
    background: linear-gradient(180deg, #E2FF93, #C6FF5A 34%,
        #9BE22D 84%, #78B81C 84%, #3B5F0C);
    color: #0B0F05; box-shadow: none; padding-bottom: 5px;
}
.px.p3d-hud .p3d-btn--danger {
    background: rgba(255,122,122,0.08); color: #FF7A7A;
    box-shadow: inset 0 0 0 1px rgba(255,122,122,0.5);
}
/* Bottom match line / prize / strip / banner / spectator. */
.px.p3d-hud .p3d-strip,
.px.p3d-hud .p3d-spectator,
.px.p3d-hud .p3d-hud__prize {
    border: 0; border-radius: 0;
    clip-path: polygon(8px 0, 100% 0, 100% calc(100% - 8px),
        calc(100% - 8px) 100%, 0 100%, 0 8px);
    background: rgba(5,6,5,0.86);
    box-shadow: inset 0 0 0 1px rgba(237,239,232,0.16);
    color: #EDEFE8;
    font-family: "Barlow Condensed", sans-serif;
    letter-spacing: 0.05em; text-transform: uppercase;
}
.px.p3d-hud .p3d-strip--bad { color: #FF7A7A; }
.px.p3d-hud .p3d-hud__prize-amount { color: #F7D250; }
.px.p3d-hud .p3d-banner__title {
    font: 800 clamp(20px, 2.4vw,34px)/1 "Barlow Condensed", sans-serif;
    letter-spacing: 0.03em; text-transform: uppercase;
    text-shadow: 0 1px 0 #9BE22D, 0 2px 0 #78B81C,
        0 10px 22px rgba(0,0,0,0.7);
}
.px.p3d-hud .p3d-banner--bad .p3d-banner__title {
    color: #FF7A7A; text-shadow: 0 8px 22px rgba(0,0,0,0.7);
}
.px.p3d-hud .p3d-banner--good .p3d-banner__title { color: #C6FF5A; }
.px.p3d-hud .p3d-banner--neutral .p3d-banner__title { color: #EDEFE8; }
.px.p3d-hud .p3d-groupcall,
.px.p3d-hud .p3d-mobile-balls {
    border: 0; border-radius: 0;
    clip-path: polygon(14px 0, 100% 0, 100% calc(100% - 14px),
        calc(100% - 14px) 100%, 0 100%, 0 14px);
    background: linear-gradient(180deg, #141b11, #0B0E0A);
    box-shadow: inset 0 0 0 1px rgba(198,255,90,0.42),
        0 18px 50px rgba(0,0,0,0.6);
}
.px.p3d-hud .p3d-groupcall__row {
    border-radius: 0; background: rgba(237,239,232,0.05);
}
.px.p3d-hud .p3d-groupcall__row--mine {
    background: linear-gradient(90deg, rgba(198,255,90,0.24),
        rgba(198,255,90,0.04));
    box-shadow: inset 2px 0 0 #C6FF5A;
}
/* Pause menu / game-over dialog (.dlg) and its rows. */
.px.p3d-hud .p3d-over { background: rgba(2,3,2,0.74); z-index: 80; padding: 16px; box-sizing: border-box; }
.px.p3d-hud .p3d-over__card {
    width: min(440px, calc(100vw - 32px)); max-width: calc(100vw - 32px);
    height: auto; max-height: calc(100dvh - 32px); overflow-y: auto; overflow-x: hidden;
    padding: clamp(18px, 2vw, 28px); box-sizing: border-box; display: block;
    border: 0; border-radius: 0; text-align: left;
    clip-path: polygon(16px 0, 100% 0, 100% calc(100% - 16px),
        calc(100% - 16px) 100%, 0 100%, 0 16px);
    background: linear-gradient(180deg, #141b11, #0B0E0A 130px);
    box-shadow: inset 0 0 0 1px rgba(198,255,90,0.42),
        0 18px 50px rgba(0,0,0,0.6);
    color: #EDEFE8;
}
.px.p3d-hud .p3d-exit__title,
.px.p3d-hud .p3d-over__winner {
    font: 800 clamp(24px, 2.4vw,34px)/1 "Barlow Condensed", sans-serif;
    letter-spacing: 0.03em; text-transform: uppercase; color: #EDEFE8;
}
.px.p3d-hud .p3d-exit__body { color: #A3AC9C; opacity: 1; }
.px.p3d-hud .p3d-exit__stake { color: #F7D250; }
.p3d-pause__note {
    margin-top: 12px; padding: 10px 12px;
    border-left: 2px solid #C6FF5A;
    background: rgba(198,255,90,0.07); color: #dcefb9;
    font: 600 13px/1.4 "Barlow", system-ui, sans-serif;
}
.p3d-pause__rows { margin-top: 6px; }
.p3d-pause__row {
    display: flex; justify-content: space-between; flex-wrap: wrap;
    align-items: center; gap: 14px; padding: 10px 0;
    border-bottom: 1px solid rgba(237,239,232,0.16);
}
.p3d-pause__row:last-child { border-bottom: 0; }
.p3d-pause__label { display: flex; flex-direction: column; gap: 2px; }
.p3d-pause__name {
    font: 700 15px/1.15 "Barlow", system-ui, sans-serif; color: #EDEFE8;
}
.p3d-pause__sub { font: 600 12px/1.3 "Barlow", system-ui, sans-serif;
    color: #A3AC9C; }
.p3d-pause__value {
    font: 800 17px/1 "Barlow Condensed", sans-serif; color: #EDEFE8;
    text-transform: uppercase; letter-spacing: 0.03em;
    text-align: right; overflow-wrap: anywhere; min-width: 0;
}
.px.p3d-hud .p3d-exit__title, .px.p3d-hud .p3d-exit__body { overflow-wrap: anywhere; }
@media (max-height: 500px) {
    .px.p3d-hud .p3d-over__card { padding: 14px 18px; }
    .px.p3d-hud .p3d-pause__row { padding: 6px 0; }
    .px.p3d-hud .p3d-pause__note { margin-top: 8px; padding: 7px 10px; }
}
.px.p3d-hud .p3d-pause__sw { flex: none; }
.px.p3d-hud .p3d-pause__sw[disabled] { opacity: 0.45; cursor: not-allowed; }
/* Step421F1 FinalLeave: no settings rows in the exit sheet;
   landscape is the design two-column sheet (rows left,
   notes + buttons right) so both buttons stay on screen. */
.px.p3d-hud .p3d-exit__clock { margin-top:10px;
  font:600 13px/1.45 "Barlow",system-ui,sans-serif; color:#A3AC9C; }
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-hud .p3d-exit .p3d-over__card{width:min(760px,calc(100vw - 32px));
  display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,.95fr);
  column-gap:22px;align-items:start;padding:16px 20px}
 .px.p3d-hud .p3d-exit__title{grid-column:1}
 .px.p3d-hud .p3d-exit__body{grid-column:1}
 .px.p3d-hud .p3d-exit__stake{grid-column:1}
 .px.p3d-hud .p3d-exit__rows{grid-column:1;margin-top:10px}
 .px.p3d-hud .p3d-exit__row{min-height:36px}
 .px.p3d-hud .p3d-exit__clock{grid-column:2;grid-row:1;margin-top:2px}
 .px.p3d-hud .p3d-exit__note{grid-column:2;grid-row:2;margin-top:8px}
 .px.p3d-hud .p3d-exit .p3d-over__buttons{grid-column:2;grid-row:3/span 3;
  margin-top:12px;gap:10px}
 .px.p3d-hud .p3d-exit .p3d-over__buttons .p3d-btn{min-height:48px}
}
/* Reconnect card (prototype match-reconnect, banner form: the
   HUD is told a state, not a countdown, so no timer is faked). */
.px.p3d-hud .p3d-connection {
    position: absolute; z-index: 40; pointer-events: none;
    top:calc(8px + env(safe-area-inset-top)); left: 50%;
    transform: translateX(-50%);
    display: flex; align-items: center; gap: 12px;
    max-width: calc(100vw - 24px); padding: 12px 18px;
    clip-path: polygon(12px 0, 100% 0, 100% calc(100% - 12px),
        calc(100% - 12px) 100%, 0 100%, 0 12px);
    background: linear-gradient(180deg, #241616, #0B0E0A);
    box-shadow: inset 0 0 0 1px rgba(255,122,122,0.5),
        0 18px 50px rgba(0,0,0,0.6);
    color: #EDEFE8; text-align: left;
}
.p3d-connection__glyph { color: #FF7A7A; font-size: 22px; line-height: 1; }
.p3d-connection__title {
    display: block;
    font: 800 22px/1 "Barlow Condensed", sans-serif;
    letter-spacing: 0.03em; text-transform: uppercase;
}
.p3d-connection__sub {
    display: block; margin-top: 3px;
    font: 600 12px/1.3 "Barlow", system-ui, sans-serif; color: #A3AC9C;
}
/* Spectate note (B21): watcher-only line under the pill. */
.p3d-watchnote {
    position: absolute; left: var(--pad);
    bottom: calc(var(--pad) + 44px); z-index: 5;
    display: none; max-width: min(320px, 70vw);
    padding: 8px 12px; pointer-events: none;
    clip-path: polygon(8px 0, 100% 0, 100% calc(100% - 8px),
        calc(100% - 8px) 100%, 0 100%, 0 8px);
    background: rgba(5,6,5,0.86);
    box-shadow: inset 0 0 0 1px rgba(237,239,232,0.16);
    font: 600 12px/1.35 "Barlow", system-ui, sans-serif;
    color: #A3AC9C;
}
.px.p3d-hud--watching .p3d-watchnote { display: block; }

/* ---- FINAL MATCH HEADER (Sir, 22 Dec 23:02: "আপাতত এটাতেই করো"
   - the FinalMatch design header is the target, superseding the
   B4 cut-corner cards/centre clock above) ----
   Rounded green-black seat cards (radius 16, #20291a -> #0d120d),
   avatar circle, name + YOUR SHOT/WAITING with the shot seconds in
   the active card, SOLIDS 1-7 / STRIPES 9-15, ball chips; EXIT
   pill and phrases button on the row/rail below; lime #C6FF5A
   only where the design puts it. The centre conic clock is
   retired visually - its seconds live in the active card now -
   but the element and its render path stay, so nothing that
   reads the clock breaks. */
.px.p3d-hud .p3d-hud__players .p3d-turnclock{display:none}
.px.p3d-hud .p3d-player{clip-path:none;border-radius:16px;background:linear-gradient(180deg,#20291a,#0d120d);border:1px solid rgba(237,239,232,.14);box-shadow:0 10px 24px rgba(0,0,0,.5);position:relative}
.px.p3d-hud .p3d-player--active{border-color:#C6FF5A;box-shadow:0 0 0 1px rgba(198,255,90,.45),0 10px 24px rgba(0,0,0,.5)}
.px.p3d-hud .p3d-player__avatar{border-radius:50%;clip-path:none;background:radial-gradient(circle at 35% 25%,#4c5747,#161f16 70%);border:2px solid rgba(198,255,90,.5);color:#C6FF5A}
.px.p3d-hud .p3d-player__level{right:-4px;bottom:-4px;border-radius:999px;background:#C6FF5A;color:#0d120d}
.px.p3d-hud .p3d-player__name{text-transform:none;color:#EEF1E8}
.px.p3d-hud .p3d-player__turn{display:none}
.px.p3d-hud .p3d-player__status{display:block;margin-top:2px;font:700 11px/1.2 "Barlow",system-ui,sans-serif;letter-spacing:.06em;color:#A9B2A2;white-space:nowrap}
.px.p3d-hud .p3d-player__status--on{color:#C6FF5A}
.px.p3d-hud .p3d-player__status--urgent{color:#FF7A7A}
.px.p3d-hud .p3d-player__row{margin-left:0;margin-top:6px}
.px.p3d-hud .p3d-player__group{color:#C9CEC4;font:700 11px/1 "Barlow",system-ui,sans-serif;letter-spacing:.08em}
.px.p3d-hud .p3d-player__group .p3d-dot{display:none}
.px.p3d-hud .p3d-player__chips{display:flex;gap:3px;margin-top:6px}
.px.p3d-hud .p3d-chip{width:17px;height:17px;flex:0 0 17px;font-size:11px}
/* Opponent card mirrored, as drawn: avatar right, words right.
   :last-child, not nth-child(2) - the retired clock sits between
   the cards in the DOM, so nth-child(2) was the clock. */
.px.p3d-hud .p3d-player:last-child .p3d-player__top{flex-direction:row-reverse}
.px.p3d-hud .p3d-player:last-child .p3d-player__name,
.px.p3d-hud .p3d-player:last-child .p3d-player__status{text-align:right}
.px.p3d-hud .p3d-player:last-child .p3d-player__row{justify-content:flex-end}
.px.p3d-hud .p3d-player:last-child .p3d-player__chips{justify-content:flex-end}
.px.p3d-hud button.p3d-btn.p3d-hud__exit,.px.p3d-hud .p3d-hud__phrases{clip-path:none;border-radius:12px;background:linear-gradient(180deg,#20291a,#0d120d);border:1px solid rgba(237,239,232,.16);box-shadow:0 8px 18px rgba(0,0,0,.45)}
.px.p3d-hud button.p3d-btn.p3d-hud__exit{color:#FF9A9A;font:800 15px/1 "Barlow",system-ui,sans-serif;letter-spacing:.04em}
.px.p3d-hud .p3d-hud__phrases{color:#EEF1E8;font-size:19px}
.px.p3d-hud .p3d-strip{clip-path:none;border-radius:14px;background:linear-gradient(180deg,#161f16,#0d120d);border:1px solid rgba(237,239,232,.12)}
.px.p3d-hud .p3d-banner__title{font:italic 800 clamp(30px,7vw,52px)/1.05 "Barlow Condensed",sans-serif;letter-spacing:.02em;color:#EEF1E8;text-shadow:0 3px 0 rgba(198,255,90,.55),0 10px 28px rgba(0,0,0,.8)}
.px.p3d-hud .p3d-banner__detail{font:800 clamp(11px,2.4vw,15px)/1.2 "Barlow",sans-serif;letter-spacing:.22em;color:#C6FF5A}
.px.p3d-hud .p3d-hud__prize{clip-path:none;border-radius:14px;background:linear-gradient(180deg,#20291a,#0d120d);border:1px solid rgba(247,210,80,.35)}
.px.p3d-hud .p3d-practice-tag{clip-path:none;border-radius:999px;border:1px solid rgba(198,255,90,.4)}
.px.p3d-hud .p3d-connection{clip-path:none;border-radius:16px}
.px.p3d-hud .p3d-watchnote{clip-path:none;border-radius:12px}
@media (orientation:portrait) and (max-width:700px){
 .px.p3d-hud .p3d-hud__players{top:8px;padding:0 8px;gap:8px}
 .px.p3d-hud .p3d-player{height:92px;padding:10px}
 .px.p3d-hud .p3d-player__avatar{width:40px;height:40px;font-size:14px}
 .px.p3d-hud .p3d-player__name{font-size:15px}
 .px.p3d-hud button.p3d-btn.p3d-hud__exit{top:108px;left:8px;width:84px;height:44px}
 .px.p3d-hud .p3d-hud__phrases{top:108px;right:8px;width:44px;height:44px}
 .px.p3d-hud .p3d-hud__match{top:112px;left:100px;right:60px}
 .px.p3d-hud .p3d-hud__prize{position:fixed;top:160px;right:8px;width:56px;display:flex;flex-direction:column;align-items:center;gap:3px;text-align:center}
 .px.p3d-hud .p3d-practice-tag{top:160px;left:8px;transform:none}
 .px.p3d-hud .p3d-strip{left:8px;right:8px;bottom:8px}
}
@media (orientation:landscape) and (max-height:520px){
 .px.p3d-hud .p3d-hud__players{top:6px;padding:0 8px;gap:8px}
 .px.p3d-hud .p3d-player{flex:0 1 264px;height:64px;padding:8px 12px;border-radius:16px}
 .px.p3d-hud .p3d-player:first-child{margin-right:auto}
 .px.p3d-hud .p3d-player:last-child{margin-left:auto}
 .px.p3d-hud .p3d-player__avatar{width:34px;height:34px;font-size:12px}
 .px.p3d-hud .p3d-player__name{font-size:15px}
 .px.p3d-hud .p3d-player__status{position:absolute;top:26px;left:58px;margin:0}
 .px.p3d-hud .p3d-player:last-child .p3d-player__status{left:auto;right:58px}
 .px.p3d-hud .p3d-player__row{position:absolute;bottom:8px;right:12px;margin:0}
 .px.p3d-hud .p3d-player:last-child .p3d-player__row{right:auto;left:12px}
 .px.p3d-hud .p3d-player__chips{position:absolute;bottom:7px;left:58px;margin:0}
 .px.p3d-hud .p3d-player:last-child .p3d-player__chips{left:auto;right:58px}
 .px.p3d-hud .p3d-chip{width:15px;height:15px;flex-basis:15px}
 .px.p3d-hud button.p3d-btn.p3d-hud__exit{top:78px;left:8px;width:76px;height:42px}
 .px.p3d-hud .p3d-hud__phrases{top:auto;bottom:8px;left:8px;right:auto;width:44px;height:44px}
 .px.p3d-hud .p3d-hud__match{display:flex;position:absolute;top:14px;left:290px;right:290px;flex-direction:column;align-items:center;pointer-events:none;z-index:2}
 .px.p3d-hud .p3d-hud__prize{position:fixed;top:78px;right:8px;width:56px;display:flex;flex-direction:column;align-items:center;gap:3px;padding:7px 4px;text-align:center}
 .px.p3d-hud .p3d-practice-tag{top:78px}
 .px.p3d-hud .p3d-strip{display:none}
}
@media (min-width:901px){
 .px.p3d-hud .p3d-hud__players{top:12px;padding:0 16px;gap:16px}
 .px.p3d-hud .p3d-player{flex:0 1 360px;height:84px;padding:12px 16px}
 .px.p3d-hud .p3d-player:first-child{margin-right:auto}
 .px.p3d-hud .p3d-player:last-child{margin-left:auto}
 .px.p3d-hud .p3d-player__avatar{width:46px;height:46px}
 .px.p3d-hud .p3d-player__name{font-size:19px}
 .px.p3d-hud button.p3d-btn.p3d-hud__exit{top:108px;left:16px;width:92px;height:46px}
 .px.p3d-hud .p3d-hud__phrases{top:164px;left:16px;right:auto;width:46px;height:46px}
 .px.p3d-hud .p3d-hud__match{display:flex;position:absolute;top:22px;left:calc(50% - 240px);right:calc(50% - 240px);flex-direction:column;align-items:center;pointer-events:none;z-index:2}
 .px.p3d-hud .p3d-hud__prize{position:fixed;top:108px;right:16px;width:64px;display:flex;flex-direction:column;align-items:center;gap:3px;padding:8px 4px;text-align:center}
 .px.p3d-hud .p3d-practice-tag{top:108px}
 .px.p3d-hud .p3d-strip{left:50%;right:auto;transform:translateX(-50%);bottom:12px;width:min(720px,62vw);text-align:center}
}

/* Batch F portrait card grid: avatar spans the words, chips run
   the card's full width under them, as drawn. !important tops
   because the retired B4 portrait block pins exit/cards with
   !important and would otherwise win. */
.px.p3d-hud .p3d-player{display:grid;grid-template-columns:44px 1fr;column-gap:8px;align-content:start}
.px.p3d-hud .p3d-player__top{display:contents}
.px.p3d-hud .p3d-player__avatar{grid-row:1/4}
.px.p3d-hud .p3d-player__partner-badge{grid-column:2}
.px.p3d-hud .p3d-player__status{grid-column:2}
.px.p3d-hud .p3d-player__row{grid-column:2}
.px.p3d-hud .p3d-player__chips{grid-column:1/-1}
.px.p3d-hud .p3d-player:last-child{grid-template-columns:1fr 44px}
.px.p3d-hud .p3d-player:last-child .p3d-player__avatar{grid-column:2}
.px.p3d-hud .p3d-player:last-child .p3d-player__name,
.px.p3d-hud .p3d-player:last-child .p3d-player__status,
.px.p3d-hud .p3d-player:last-child .p3d-player__row{grid-column:1}
.px.p3d-hud .p3d-hud__prize-coin{display:none}
@media (orientation:portrait) and (max-width:700px){
 .px.p3d-hud .p3d-hud__players{top:8px !important;padding:0 8px !important;gap:8px !important}
 .px.p3d-hud .p3d-player{height:92px !important}
 .px.p3d-hud button.p3d-btn.p3d-hud__exit{top:108px !important;left:8px !important;height:44px !important}
 .px.p3d-hud .p3d-hud__phrases{top:108px !important;right:8px !important}
 .px.p3d-hud .p3d-hud__prize{padding:7px 4px}
}
@media (orientation:landscape) and (max-height:520px){
 .px.p3d-hud .p3d-player{display:block}
 .px.p3d-hud button.p3d-btn.p3d-hud__exit{top:78px !important;left:8px !important}
 .px.p3d-hud .p3d-hud__phrases{top:auto !important;bottom:8px !important;left:8px !important;right:auto !important}
}
@media (min-width:901px){
 .px.p3d-hud .p3d-player{grid-template-columns:52px 1fr}
 .px.p3d-hud .p3d-player:last-child{grid-template-columns:1fr 52px}
}


/* Batch F card rows, explicit (DOM order is top/row/eight/
   status/chips, which is not the drawn order). */
.px.p3d-hud .p3d-player__name{grid-row:1;align-self:end}
.px.p3d-hud .p3d-player__status{grid-row:2}
.px.p3d-hud .p3d-player__row{grid-row:3}
.px.p3d-hud .p3d-player__chips{grid-row:4}
.px.p3d-hud button.p3d-btn.p3d-hud__exit{white-space:nowrap;display:inline-flex;align-items:center;justify-content:center;gap:6px}


/* Batch F landscape seat pills: two drawn lines - avatar/name/
   status, then chips/group - inside a 64px pill. */
.px.p3d-hud .p3d-hud__prize-words{display:flex;flex-direction:column;align-items:center;gap:2px}
.px.p3d-hud .p3d-hud__prize-label{font-size:11px;letter-spacing:.08em;color:#A9B2A2}
.px.p3d-hud .p3d-hud__prize-amount{font:800 13px/1.1 "Barlow",sans-serif;color:#F7D250;white-space:normal;text-align:center}
@media (orientation:landscape) and (max-height:520px){
 .px.p3d-hud .p3d-player{display:grid;grid-template-columns:40px 1fr auto;grid-template-rows:24px 20px;column-gap:7px;align-content:center}
 .px.p3d-hud .p3d-player__avatar{grid-row:1/3;grid-column:1}
 .px.p3d-hud .p3d-player__name{grid-row:1;grid-column:2;align-self:center}
 .px.p3d-hud .p3d-player__status{position:static;grid-row:1;grid-column:3;align-self:center}
 .px.p3d-hud .p3d-player__chips{position:static;grid-row:2;grid-column:2;margin:0}
 .px.p3d-hud .p3d-player__row{position:static;grid-row:2;grid-column:3;margin:0;align-self:center}
 .px.p3d-hud .p3d-player:last-child{grid-template-columns:auto 1fr 40px}
 .px.p3d-hud .p3d-player:last-child .p3d-player__avatar{grid-column:3}
 .px.p3d-hud .p3d-player:last-child .p3d-player__name{grid-column:2;text-align:right}
 .px.p3d-hud .p3d-player:last-child .p3d-player__status{grid-column:1}
 .px.p3d-hud .p3d-player:last-child .p3d-player__chips{grid-column:2;justify-content:flex-end}
 .px.p3d-hud .p3d-player:last-child .p3d-player__row{grid-column:1}
}


/* Batch F card grid, explicit columns; partner badge and the
   eight-ball line float in the card corner instead of taking a
   grid cell (an auto-placed badge pushed the status into an
   implicit third column, truncating YOUR SHOT). */
.px.p3d-hud .p3d-player__name{grid-column:2}
.px.p3d-hud .p3d-player__status{grid-column:2}
.px.p3d-hud .p3d-player__row{display:flex;grid-column:2;align-items:center;gap:6px}
.px.p3d-hud .p3d-player:last-child .p3d-player__name,
.px.p3d-hud .p3d-player:last-child .p3d-player__status,
.px.p3d-hud .p3d-player:last-child .p3d-player__row{grid-column:1}
.px.p3d-hud .p3d-player__partner-badge{position:absolute;top:6px;right:8px}
.px.p3d-hud .p3d-player:last-child .p3d-player__partner-badge{right:auto;left:8px}
.px.p3d-hud .p3d-player__eight{position:absolute;bottom:6px;right:8px}
@media (orientation:landscape) and (max-height:520px){
 .px.p3d-hud .p3d-player__name{grid-column:2}
 .px.p3d-hud .p3d-player__status{grid-column:3}
 .px.p3d-hud .p3d-player__row{grid-column:3}
 .px.p3d-hud .p3d-player:last-child .p3d-player__name{grid-column:2}
 .px.p3d-hud .p3d-player:last-child .p3d-player__status{grid-column:1}
 .px.p3d-hud .p3d-player:last-child .p3d-player__row{grid-column:1}
}


/* Batch F: status line flush with the name column (arena theme
   indented it 43px, truncating YOUR SHOT · 18 s). */
.px.p3d-hud .p3d-player__status{margin:2px 0 0;text-align:left}
.px.p3d-hud .p3d-player:last-child .p3d-player__status{text-align:right}
@media (orientation:landscape) and (max-height:520px){
 .px.p3d-hud .p3d-player__status{margin:0}
}


/* ---- Step446D (Sir 27 Dec 21:21 items 13-16): board/panel
   geometry. The panel NEVER overlaps the board: portrait keeps a
   vertical rail on the right, landscape a horizontal panel along
   the bottom, and the whose-move heading sits at the very top.
   The board's reserved edges live in camera/hudSafeArea.js
   (coordinator patch, step446D-summary.md) and MUST match these
   numbers: portrait top108 right rail+6 bottom42 left4;
   landscape-phone top54 bottom60 sides6. Doubled .px class beats
   arenaTheme's #app rules regardless of injection order. */
:root{--s446-rail:clamp(54px,15dvw,64px)}
@media (orientation:portrait){
 #app .px.px.p3d-hud .p3d-hud__players{top:32px!important;left:4px!important;right:calc(var(--s446-rail) + 10px)!important;padding:0!important;gap:6px!important}
 #app .px.px.p3d-hud .p3d-player{height:68px!important}
 #app .px.px.p3d-hud .p3d-hud__match{position:absolute;inset:0;pointer-events:none}
 #app .px.px.p3d-hud .p3d-hud__match-line{position:absolute;top:4px;left:4px;right:calc(var(--s446-rail) + 10px);height:24px;display:flex!important;align-items:center;justify-content:center;font:italic 800 17px/1 "Barlow Condensed",sans-serif;letter-spacing:.06em;color:#EEF1E8;text-transform:uppercase;white-space:nowrap;overflow:hidden}
 #app .px.px.p3d-hud .p3d-hud__match-turn--mine{color:#C6FF5A}
 #app .px.px.p3d-hud .p3d-hud__match-turn--bad{color:#FF7A75}
 #app .px.px.p3d-hud .p3d-hud__match-hint{display:none}
 #app .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:auto!important;bottom:4px!important;left:8px!important;width:76px;min-width:76px;height:34px!important;min-height:34px}
 #app .px.px.p3d-hud .p3d-strip{top:auto!important;bottom:2px;left:92px!important;right:calc(var(--s446-rail) + 12px)!important;width:auto!important;height:38px;transform:none;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:2px 8px;overflow:hidden}
 #app .px.px.p3d-hud .p3d-strip:not(.p3d-strip--show){display:none}
 #app .px.px.p3d-hud .p3d-hud__phrases{top:116px!important;bottom:auto!important;left:auto!important;right:calc((var(--s446-rail) - 38px)/2)!important;width:44px!important;height:44px!important}
 #app .px.px.p3d-hud .p3d-hud__rotate{top:166px!important;bottom:auto!important;left:auto!important;right:calc((var(--s446-rail) - 38px)/2)!important;width:44px;height:44px}
 #app .px.px.p3d-hud .p3d-hud__prize{position:fixed;top:216px;bottom:auto;left:auto;right:calc((var(--s446-rail) - 46px)/2);width:52px;height:48px;padding:4px 2px}
 #app .px.px.p3d-hud .p3d-spectator{position:absolute;left:92px;right:calc(var(--s446-rail) + 12px);bottom:4px;top:auto;justify-content:center}
 #app .px.px.p3d-hud .p3d-practice-tag{display:none!important}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-hud .p3d-hud__players{top:5px!important;left:8px!important;right:8px!important;padding:0!important}
 #app .px.px.p3d-hud .p3d-player{height:42px!important}
 #app .px.px.p3d-hud .p3d-hud__match{position:absolute;inset:0;pointer-events:none}
 #app .px.px.p3d-hud .p3d-hud__match-line{position:absolute;top:5px;left:272px;right:316px;height:42px;display:flex!important;align-items:center;justify-content:center;text-align:center;font:italic 800 18px/1.1 "Barlow Condensed",sans-serif;letter-spacing:.06em;color:#EEF1E8;text-transform:uppercase;overflow:hidden}
 #app .px.px.p3d-hud .p3d-hud__match-turn--mine{color:#C6FF5A}
 #app .px.px.p3d-hud .p3d-hud__match-turn--bad{color:#FF7A75}
 #app .px.px.p3d-hud .p3d-hud__match-hint{display:none}
 #app .px.px.p3d-hud .p3d-strip{top:5px!important;bottom:auto;left:272px!important;right:316px!important;width:auto!important;max-width:none;height:42px;transform:none;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:2px 8px;overflow:hidden}
 #app .px.px.p3d-hud .p3d-strip:not(.p3d-strip--show){display:none}
 #app .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:auto!important;bottom:4px!important;left:8px!important;width:60px;min-width:60px;height:42px!important;min-height:42px}
 #app .px.px.p3d-hud .p3d-hud__rotate{top:auto!important;bottom:4px!important;left:74px!important;right:auto!important;width:36px;height:42px}
 #app .px.px.p3d-hud .p3d-hud__phrases{top:auto!important;bottom:4px!important;left:116px!important;right:auto!important;width:40px!important;height:42px!important}
 #app .px.px.p3d-hud .p3d-hud__prize{position:fixed;top:auto;bottom:4px;left:162px;right:auto;width:54px;height:42px;padding:3px 2px}
 #app .px.px.p3d-hud .p3d-spectator{position:absolute;top:5px;left:272px;right:316px;bottom:auto;justify-content:center}
 #app .px.px.p3d-hud .p3d-practice-tag{display:none!important}
}
@media (orientation:landscape) and (max-height:700px) and (max-width:800px){
 /* Step447B small landscape: cards shrink, heading slot ends
    before the sound button so nothing overlaps (was heading~
    card2 + sound~card2 at 740/568). */
 #app .px.px.p3d-hud .p3d-player{width:210px!important;max-width:210px;flex:0 1 210px!important;min-width:0}
 #app .px.px.p3d-hud .p3d-hud__match-line{left:224px;right:264px;font-size:15px}
 #app .px.px.p3d-hud .p3d-strip{left:224px!important;right:264px!important}
 #app .px.px.p3d-hud .p3d-spectator{left:224px;right:264px}
}
@media (orientation:portrait) and (max-height:700px){
 /* Step447B short portrait: rail compresses (controls shrink
    small, Sir item 15) so power never rides over fine aim
    (was power~fine 2240px2 at 320x568). */
 #app .px.px.p3d-hud .p3d-hud__phrases{top:108px!important;height:40px!important}
 #app .px.px.p3d-hud .p3d-hud__rotate{top:152px!important;height:40px}
 #app .px.px.p3d-hud .p3d-hud__prize{top:196px;height:42px}
}


/* ---- Step448 (Sir 27 Dec 23:12): back to Claude FinalMatch.
   No invented heading, design cards/row2, slim 52px portrait rail
   and 56px landscape columns hugging the table, board maximum in
   the remaining band, panel never overlaps. Reserves mirror
   hudSafeArea: P top156 bottom58 left8 right58 (short P 140/54);
   L top56 bottom6 sides62. */
:root{--s448-rail:52px;--s448-col:56px;--s448-tablew:min(calc(100dvw - 124px),calc((100dvh - 62px)*1.8));--s448-colx:max(6px,calc((100dvw - var(--s448-tablew))/2 - 62px))}
@media (orientation:portrait){
 #app .px.px.p3d-hud .p3d-hud__match-line{display:none!important}
 #app .px.px.p3d-hud .p3d-hud__players{top:8px!important;left:8px!important;right:8px!important;padding:0!important;gap:6px!important}
 #app .px.px.p3d-hud .p3d-player{display:grid!important;height:94px!important;border-radius:14px!important;padding:9px 10px!important;background:#0F150F!important;border:1px solid #283528!important;box-shadow:none!important}
 #app .px.px.p3d-hud .p3d-player--active{background:#101A0C!important;border-color:#C6FF5A!important}
 #app .px.px.p3d-hud .p3d-player__avatar{position:relative!important;width:40px!important;height:40px!important}
 #app .px.px.p3d-hud .p3d-player__name{font:700 13.5px/1.15 Barlow,sans-serif!important;letter-spacing:0!important;text-transform:none!important}
 #app .px.px.p3d-hud .p3d-player__status{font:700 11px/1.2 Barlow,sans-serif!important;letter-spacing:.6px!important}
 #app .px.px.p3d-hud .p3d-player__group{font:700 11px/1.2 Barlow,sans-serif!important;letter-spacing:1px!important;color:#A9B2A2!important}
 #app .px.px.p3d-hud .p3d-player__chips{gap:3px!important;margin-top:5px!important}
 #app .px.px.p3d-hud .p3d-chip{width:19px!important;height:19px!important;flex-basis:19px!important}
 #app .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:108px!important;bottom:auto!important;left:8px!important;width:70px!important;min-width:70px!important;height:40px!important;min-height:40px!important;border-radius:12px!important}
 #app .px.px.p3d-hud .p3d-hud__rotate{top:108px!important;bottom:auto!important;left:auto!important;right:54px!important;width:40px!important;height:40px!important;border-radius:12px!important}
 #app .px.px.p3d-hud .p3d-hud__phrases{top:108px!important;bottom:auto!important;left:auto!important;right:8px!important;width:40px!important;height:40px!important;border-radius:12px!important}
 #app .px.px.p3d-hud .p3d-hud__prize{top:156px!important;bottom:auto!important;left:auto!important;right:6px!important;width:52px!important;height:50px!important;padding:5px 2px!important;border-radius:12px!important;background:#1A1608!important;border:1px solid #5A4C16!important}
 #app .px.px.p3d-hud .p3d-strip{top:auto!important;bottom:8px!important;left:8px!important;right:68px!important;width:auto!important;height:48px!important;border-radius:14px!important}
 #app .px.px.p3d-hud .p3d-spectator{left:8px!important;right:68px!important;bottom:8px!important;top:auto!important}
}
@media (orientation:portrait) and (max-height:700px){
 #app .px.px.p3d-hud .p3d-hud__players{top:6px!important}
 #app .px.px.p3d-hud .p3d-player{height:84px!important;padding:7px 9px!important}
 #app .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:96px!important;height:36px!important;min-height:36px!important}
 #app .px.px.p3d-hud .p3d-hud__rotate,#app .px.px.p3d-hud .p3d-hud__phrases{top:96px!important;width:36px!important;height:36px!important}
 #app .px.px.p3d-hud .p3d-hud__rotate{right:50px!important}
 #app .px.px.p3d-hud .p3d-hud__prize{top:140px!important;height:44px!important}
 #app .px.px.p3d-hud .p3d-strip{bottom:6px!important;height:44px!important}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-hud .p3d-hud__match-line{display:none!important}
 #app .px.px.p3d-hud .p3d-hud__players{top:6px!important;left:8px!important;right:8px!important;padding:0!important;gap:8px!important}
 #app .px.px.p3d-hud .p3d-player{display:grid!important;flex:0 1 264px!important;width:auto!important;max-width:264px!important;height:44px!important;border-radius:24px!important;padding:5px 12px!important;background:#0F150F!important;border:1px solid #283528!important;box-shadow:none!important}
 #app .px.px.p3d-hud .p3d-player--active{background:#101A0C!important;border-color:#C6FF5A!important}
 #app .px.px.p3d-hud .p3d-player__avatar{position:relative!important;width:34px!important;height:34px!important}
 #app .px.px.p3d-hud .p3d-player__name{font:700 13px/1.1 Barlow,sans-serif!important;letter-spacing:0!important;text-transform:none!important}
 #app .px.px.p3d-hud .p3d-player__status{font:700 11px/1.1 Barlow,sans-serif!important;letter-spacing:.76px!important}
 #app .px.px.p3d-hud .p3d-player__group{font:700 11px/1.1 Barlow,sans-serif!important;letter-spacing:.76px!important;color:#A9B2A2!important}
 #app .px.px.p3d-hud .p3d-chip{width:15px!important;height:15px!important;flex:0 1 15px!important;min-width:0!important}
 #app .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:56px!important;bottom:auto!important;left:var(--s448-colx)!important;width:56px!important;min-width:56px!important;height:38px!important;min-height:38px!important;border-radius:11px!important}
 #app .px.px.p3d-hud .p3d-hud__rotate{top:100px!important;bottom:auto!important;left:calc(var(--s448-colx) + 6px)!important;right:auto!important;width:44px!important;height:38px!important;border-radius:11px!important}
 #app .px.px.p3d-hud .p3d-hud__phrases{top:auto!important;bottom:6px!important;left:calc(var(--s448-colx) + 6px)!important;right:auto!important;width:44px!important;height:38px!important;border-radius:11px!important}
 #app .px.px.p3d-hud .p3d-hud__prize{top:56px!important;bottom:auto!important;left:auto!important;right:var(--s448-colx)!important;width:56px!important;height:50px!important;padding:5px 2px!important;border-radius:12px!important;background:#1A1608!important;border:1px solid #5A4C16!important}
 #app .px.px.p3d-hud .p3d-strip{display:none!important}
 #app .px.px.p3d-hud .p3d-strip--show{display:flex!important;top:52px!important;bottom:auto!important;left:50%!important;right:auto!important;transform:translateX(-50%)!important;width:min(420px,60dvw)!important;height:34px!important}
 #app .px.px.p3d-hud .p3d-spectator{top:12px!important;left:50%!important;right:auto!important;transform:translateX(-50%)!important}
}
@media (orientation:landscape) and (max-height:700px) and (max-width:800px){
 #app .px.px.p3d-hud .p3d-player{flex-basis:248px!important;max-width:248px!important}
}
@media (orientation:landscape) and (max-height:700px) and (max-width:640px){
 #app .px.px.p3d-hud .p3d-player{flex-basis:212px!important;max-width:212px!important;padding:5px 8px!important}
 #app .px.px.p3d-hud .p3d-player__group{display:none!important}
 #app .px.px.p3d-hud .p3d-chip{width:12px!important;height:12px!important;flex-basis:12px!important}
}

/* Step448 card-internal alignment (design rows, no overlap). */
@media (orientation:portrait){
 #app .px.px.p3d-hud .p3d-player{grid-template-rows:19px 15px 15px 24px!important;align-content:start!important;row-gap:1px!important}
 #app .px.px.p3d-hud .p3d-player__name{align-self:center!important;min-width:0!important;overflow:hidden!important;text-overflow:ellipsis!important;white-space:nowrap!important}
 #app .px.px.p3d-hud .p3d-player__status{align-self:center!important;margin:0!important}
 #app .px.px.p3d-hud .p3d-player__row{align-self:center!important;margin:0!important}
 #app .px.px.p3d-hud .p3d-player__chips{align-self:end!important;margin:0!important}
 #app .px.px.p3d-hud .p3d-player:last-child .p3d-player__row{justify-content:flex-end!important}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-hud .p3d-player{grid-template-rows:20px 18px!important;align-content:center!important;row-gap:2px!important}
 #app .px.px.p3d-hud .p3d-player__name{position:static!important;display:block!important;min-width:0!important;overflow:hidden!important;text-overflow:ellipsis!important;white-space:nowrap!important;align-self:center!important}
 #app .px.px.p3d-hud .p3d-player__status{position:static!important;margin:0!important;align-self:center!important;white-space:nowrap!important}
 #app .px.px.p3d-hud .p3d-player__chips{position:static!important;margin:0!important;align-self:center!important;flex-wrap:nowrap!important}
 #app .px.px.p3d-hud .p3d-player__row{position:static!important;margin:0!important;align-self:center!important}
}

@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-hud .p3d-player{grid-template-columns:36px minmax(0,1fr) auto!important}
 #app .px.px.p3d-hud .p3d-player:last-child{grid-template-columns:auto minmax(0,1fr) 36px!important}
 #app .px.px.p3d-hud .p3d-player__avatar{grid-column:1!important;grid-row:1/3!important}
 #app .px.px.p3d-hud .p3d-player:last-child .p3d-player__avatar{grid-column:3!important}
 #app .px.px.p3d-hud .p3d-player__name{grid-column:2!important;grid-row:1!important}
 #app .px.px.p3d-hud .p3d-player__status{grid-column:3!important;grid-row:1!important}
 #app .px.px.p3d-hud .p3d-player:last-child .p3d-player__status{grid-column:1!important}
 #app .px.px.p3d-hud .p3d-player__chips{grid-column:2!important;grid-row:2!important}
 #app .px.px.p3d-hud .p3d-player__row{grid-column:3!important;grid-row:2!important}
 #app .px.px.p3d-hud .p3d-player:last-child .p3d-player__row{grid-column:1!important}
}

/* ---- Step449B cycle17 BOARD DESIGN EXACT: Sir still saw divided
   design, empty sides, big sidebars, shrunk table, cards under
   header misaligned. No app chrome (spec: no header); whose-move
   heading restored top-centre on the SAME baseline as aligned
   compact cards; reserves P138/56/52/6 L52/4/56 so board is
   maximum; sidebar surfaces fill the aspect gutter to the edge
   (controls centred in them, never over board). */
:root{--s448-rail:50px;--s448-col:50px;--s448-tablew:min(calc(100dvw - 112px),calc((100dvh - 56px)*1.8));--s448-colx:max(0px,calc((100dvw - var(--s448-tablew))/2 - 56px))}
@media (orientation:portrait){
 #app .px.px.p3d-hud .p3d-hud__players{top:6px!important;left:6px!important;right:6px!important}
 #app .px.px.p3d-hud .p3d-player{height:84px!important;padding:7px 10px!important;grid-template-rows:18px 14px 14px 21px!important}
 #app .px.px.p3d-hud .p3d-player__avatar{width:38px!important;height:38px!important}
 #app .px.px.p3d-hud .p3d-chip{width:18px!important;height:18px!important;flex-basis:18px!important}
 #app .px.px.p3d-hud .p3d-hud__match-line{display:flex!important;position:absolute;top:98px;left:84px;right:134px;height:34px;align-items:center;justify-content:center;text-align:center;font:italic 800 16px/1.05 "Barlow Condensed",sans-serif;letter-spacing:.05em;color:#EEF1E8;text-transform:uppercase;white-space:nowrap;overflow:hidden}
 #app .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:96px!important;left:6px!important;width:70px!important;min-width:70px!important;height:38px!important;min-height:38px!important}
 #app .px.px.p3d-hud .p3d-hud__rotate{top:96px!important;right:50px!important;width:38px!important;height:38px!important}
 #app .px.px.p3d-hud .p3d-hud__phrases{top:96px!important;right:6px!important;width:38px!important;height:38px!important}
 #app .px.px.p3d-hud .p3d-hud__prize{top:138px!important;right:3px!important;width:50px!important;height:46px!important}
 #app .px.px.p3d-hud .p3d-strip{bottom:6px!important;left:6px!important;right:62px!important;height:44px!important}
 #app .px.px.p3d-hud .p3d-spectator{left:6px!important;right:62px!important;bottom:6px!important}
 #app .px.px.p3d-hud::after{content:"";position:absolute;top:138px;bottom:0;right:0;width:56px;background:linear-gradient(180deg,rgba(22,31,22,.72),rgba(13,18,13,.72));border-left:1px solid #283528;pointer-events:none;z-index:0}
}
@media (orientation:portrait) and (max-height:700px){
 #app .px.px.p3d-hud .p3d-player{height:76px!important}
 #app .px.px.p3d-hud .p3d-hud__match-line{top:88px;left:80px;right:124px;height:32px;font-size:14px}
 #app .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:86px!important;height:34px!important;min-height:34px!important}
 #app .px.px.p3d-hud .p3d-hud__rotate,#app .px.px.p3d-hud .p3d-hud__phrases{top:86px!important;width:34px!important;height:34px!important}
 #app .px.px.p3d-hud .p3d-hud__rotate{right:46px!important}
 #app .px.px.p3d-hud .p3d-hud__prize{top:124px!important;height:42px!important}
 #app .px.px.p3d-hud .p3d-strip{height:40px!important}
 #app .px.px.p3d-hud::after{top:124px}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-hud .p3d-hud__players{top:5px!important;left:6px!important;right:6px!important}
 #app .px.px.p3d-hud .p3d-player{flex:0 1 248px!important;max-width:248px!important;height:42px!important}
 #app .px.px.p3d-hud .p3d-hud__match-line{display:flex!important;position:absolute;top:5px;left:262px;right:262px;height:42px;align-items:center;justify-content:center;text-align:center;font:italic 800 17px/1.05 "Barlow Condensed",sans-serif;letter-spacing:.05em;color:#EEF1E8;text-transform:uppercase;white-space:nowrap;overflow:hidden}
 #app .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:52px!important;left:calc(var(--s448-colx) + 3px)!important;width:50px!important;min-width:50px!important;height:36px!important;min-height:36px!important}
 #app .px.px.p3d-hud .p3d-hud__rotate{top:94px!important;left:calc(var(--s448-colx) + 6px)!important;width:44px!important;height:36px!important}
 #app .px.px.p3d-hud .p3d-hud__phrases{bottom:4px!important;left:calc(var(--s448-colx) + 6px)!important;width:44px!important;height:36px!important}
 #app .px.px.p3d-hud .p3d-hud__prize{top:52px!important;right:calc(var(--s448-colx) + 3px)!important;width:50px!important;height:46px!important}
 #app .px.px.p3d-hud::before,#app .px.px.p3d-hud::after{content:"";position:absolute;top:52px;bottom:0;width:calc(var(--s448-colx) + 56px);background:linear-gradient(180deg,rgba(22,31,22,.72),rgba(13,18,13,.72));pointer-events:none;z-index:0}
 #app .px.px.p3d-hud::before{left:0;border-right:1px solid #283528}
 #app .px.px.p3d-hud::after{right:0;border-left:1px solid #283528}
}
@media (orientation:landscape) and (max-height:700px) and (max-width:800px){
 #app .px.px.p3d-hud .p3d-player{flex-basis:232px!important;max-width:232px!important}
 #app .px.px.p3d-hud .p3d-hud__match-line{left:246px;right:246px;font-size:15px}
}
@media (orientation:landscape) and (max-height:700px) and (max-width:640px){
 #app .px.px.p3d-hud .p3d-player{flex-basis:196px!important;max-width:196px!important}
 #app .px.px.p3d-hud .p3d-hud__match-line{left:206px;right:206px;font-size:13px}
}


/* Step449B portrait strip sits 6px under the board (no dead gap). */
@media (orientation:portrait){
 :root{--s449-bh:min(calc((100dvw - 62px)*1.8),calc(100dvh - 190px))}
 #app .px.px.p3d-hud .p3d-strip{top:calc(138px + (100dvh - 190px - var(--s449-bh))/2 + var(--s449-bh) + 6px)!important;bottom:auto!important}
}
@media (orientation:portrait) and (max-height:700px){
 :root{--s449-bh:min(calc((100dvw - 62px)*1.8),calc(100dvh - 172px))}
 #app .px.px.p3d-hud .p3d-strip{top:calc(124px + (100dvh - 172px - var(--s449-bh))/2 + var(--s449-bh) + 6px)!important}
}

/* ---- Step450B cycle18 BOARD/PRACTICE exact: whose-move heading at
   the VERY TOP in portrait too (above slim aligned cards), 52px
   rail/columns centred in the filled gutter surface, board maximum
   (reserves P128/52/48/4 short116/48, L46/2/52), panel no overlap.
   Chat presets+emoji, no typing (EmoteBar). */
:root{--s448-rail:52px;--s448-col:52px;--s448-tablew:min(calc(100dvw - 104px),calc((100dvh - 48px)*1.8));--s448-colx:max(2px,calc((100dvw - var(--s448-tablew))/4 - 24px))}
@media (orientation:portrait){
 #app .px.px.p3d-hud .p3d-hud__match-line{display:flex!important;top:2px!important;left:6px!important;right:6px!important;height:20px!important;font-size:15px!important}
 #app .px.px.p3d-hud .p3d-hud__players{top:26px!important;left:4px!important;right:4px!important;gap:6px!important}
 #app .px.px.p3d-hud .p3d-player{height:64px!important;padding:5px 8px!important;grid-template-rows:15px 12px 12px 17px!important}
 #app .px.px.p3d-hud .p3d-player__avatar{width:30px!important;height:30px!important}
 #app .px.px.p3d-hud .p3d-chip{width:16px!important;height:16px!important;flex-basis:16px!important}
 #app .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:94px!important;left:4px!important;width:66px!important;min-width:66px!important;height:36px!important;min-height:36px!important}
 #app .px.px.p3d-hud .p3d-hud__rotate{top:94px!important;right:44px!important;width:36px!important;height:36px!important}
 #app .px.px.p3d-hud .p3d-hud__phrases{top:94px!important;right:4px!important;width:36px!important;height:36px!important}
 #app .px.px.p3d-hud .p3d-hud__prize{top:132px!important;right:2px!important;width:48px!important;height:44px!important}
 #app .px.px.p3d-hud .p3d-strip{left:4px!important;right:58px!important;height:42px!important}
 #app .px.px.p3d-hud .p3d-spectator{left:4px!important;right:58px!important;bottom:6px!important}
 #app .px.px.p3d-hud::after{top:128px!important;width:52px!important}
 :root{--s449-bh:min(calc((100dvw - 56px)*1.8),calc(100dvh - 176px))}
 #app .px.px.p3d-hud .p3d-strip{top:calc(128px + (100dvh - 176px - var(--s449-bh))/2 + var(--s449-bh) + 6px)!important;bottom:auto!important}
}
@media (orientation:portrait) and (max-height:700px){
 #app .px.px.p3d-hud .p3d-hud__match-line{top:2px!important;height:18px!important;font-size:13px!important}
 #app .px.px.p3d-hud .p3d-hud__players{top:22px!important}
 #app .px.px.p3d-hud .p3d-player{height:58px!important;grid-template-rows:14px 11px 11px 15px!important}
 #app .px.px.p3d-hud .p3d-player__avatar{width:26px!important;height:26px!important}
 #app .px.px.p3d-hud .p3d-chip{width:14px!important;height:14px!important;flex-basis:14px!important}
 #app .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:84px!important;width:60px!important;min-width:60px!important;height:32px!important;min-height:32px!important}
 #app .px.px.p3d-hud .p3d-hud__rotate,#app .px.px.p3d-hud .p3d-hud__phrases{top:84px!important;width:32px!important;height:32px!important}
 #app .px.px.p3d-hud .p3d-hud__rotate{right:40px!important}
 #app .px.px.p3d-hud .p3d-hud__prize{top:116px!important;height:40px!important}
 #app .px.px.p3d-hud::after{top:116px!important}
 :root{--s449-bh:min(calc((100dvw - 56px)*1.8),calc(100dvh - 164px))}
 #app .px.px.p3d-hud .p3d-strip{top:calc(116px + (100dvh - 164px - var(--s449-bh))/2 + var(--s449-bh) + 6px)!important;height:38px!important}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-hud .p3d-hud__players{top:4px!important;left:6px!important;right:6px!important}
 #app .px.px.p3d-hud .p3d-player{flex:0 1 248px!important;max-width:248px!important;height:40px!important;padding:4px 10px!important;grid-template-rows:17px 15px!important}
 #app .px.px.p3d-hud .p3d-player__avatar{width:30px!important;height:30px!important}
 #app .px.px.p3d-hud .p3d-chip{width:14px!important;height:14px!important;flex-basis:14px!important}
 #app .px.px.p3d-hud .p3d-hud__match-line{top:4px!important;left:262px!important;right:262px!important;height:40px!important;font-size:16px!important}
 #app .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:46px!important;left:var(--s448-colx)!important;width:48px!important;min-width:48px!important;height:36px!important;min-height:36px!important}
 #app .px.px.p3d-hud .p3d-hud__rotate{top:86px!important;left:calc(var(--s448-colx) + 2px)!important;width:44px!important;height:36px!important}
 #app .px.px.p3d-hud .p3d-hud__phrases{bottom:4px!important;left:calc(var(--s448-colx) + 2px)!important;width:44px!important;height:36px!important}
 #app .px.px.p3d-hud .p3d-hud__prize{top:46px!important;right:var(--s448-colx)!important;width:48px!important;height:44px!important}
 #app .px.px.p3d-hud::before,#app .px.px.p3d-hud::after{top:46px!important;width:calc((100dvw - var(--s448-tablew))/2)!important}
 #app .px.px.p3d-hud .p3d-strip--show{top:48px!important;height:32px!important}
}
@media (orientation:landscape) and (max-height:700px) and (max-width:800px){
 #app .px.px.p3d-hud .p3d-player{flex-basis:232px!important;max-width:232px!important}
 #app .px.px.p3d-hud .p3d-hud__match-line{left:246px!important;right:246px!important;font-size:15px!important}
}
@media (orientation:landscape) and (max-height:700px) and (max-width:640px){
 #app .px.px.p3d-hud .p3d-player{flex-basis:196px!important;max-width:196px!important}
 #app .px.px.p3d-hud .p3d-hud__match-line{left:206px!important;right:206px!important;font-size:13px!important}
}

/* Step453B: EXIT/rotate/chat visual buttons are 36px tall
   (32px on short portrait) - under a fingertip, Sir's chat/
   rotate taps missed. Hit area expands to 44px+ via ::after
   with no layout shift (board/heading/cards untouched). */
@media (orientation:portrait),(orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-hud .p3d-hud__phrases::after,
 #app .px.px.p3d-hud .p3d-hud__rotate::after{content:"";position:absolute;inset:-6px}
}

/* ---- Step455A cycle23 BOARD DESIGN RECONCILE (Claude
   deviations vs step450, bigger-table variant; Sir conditions:
   exact design + largest board + slim sidebar + minimum side
   space; SHOOT/sound/ZOOM/chat/rotate/heading KEPT).
   Portrait 390x844: heading top (Sir), design cards 182x97 at
   10,26 / 198,26 (y offset is the heading), EXIT row 129,
   table 334x601 at 2,181, sidebar 336..390 (54px).
   Landscape 844x390: cards 234/246x44 at y7, table 602x335 at
   131,52, columns are the aspect slack. Reserves mirror
   hudSafeArea.js Step455A. Sidebar surface sits BEHIND the
   controls (z0; spin/power/fine/shoot z6+), never over them. */
:root{--s455-rail:54px}
#app .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{font:700 13px/1 "Barlow",system-ui,sans-serif!important;letter-spacing:0!important;gap:5px!important}
#app .px.px.p3d-hud .p3d-hud__exit-door{display:inline-grid;place-items:center;flex:none}
#app .px.px.p3d-hud .p3d-hud__prize{overflow:hidden}
#app .px.px.p3d-hud .p3d-hud__prize-amount{white-space:nowrap!important;overflow:hidden;text-overflow:ellipsis;max-width:100%}
@media (orientation:portrait){
 #app .px.px.p3d-hud .p3d-hud__match-line{top:2px!important;left:6px!important;right:44px!important;height:20px!important}
 #app .px.px.p3d-hud .p3d-hud__players{top:26px!important;left:10px!important;right:10px!important;gap:6px!important}
 #app .px.px.p3d-hud .p3d-player{height:97px!important;padding:8px 9px!important;align-content:space-between!important;grid-template-columns:40px minmax(0,1fr)!important;grid-template-rows:19px 15px 15px 22px!important;row-gap:3px!important;column-gap:7px!important;border-radius:14px!important}
 #app .px.px.p3d-hud .p3d-player:last-child{grid-template-columns:minmax(0,1fr) 40px!important}
 #app .px.px.p3d-hud .p3d-player__avatar{width:40px!important;height:40px!important;font-size:13px!important}
 #app .px.px.p3d-hud .p3d-player__name{font-size:13.5px!important;line-height:17px!important;margin-top:0!important}
 #app .px.px.p3d-hud .p3d-player__status{font-size:11px!important;line-height:12px!important;margin-top:0!important}
 #app .px.px.p3d-hud .p3d-chip{width:19px!important;height:19px!important;flex-basis:19px!important;font-size:11px!important}
 #app .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:129px!important;left:10px!important;width:70px!important;min-width:70px!important;height:42px!important;min-height:42px!important}
 #app .px.px.p3d-hud .p3d-hud__rotate{top:130px!important;right:58px!important;width:40px!important;height:40px!important}
 #app .px.px.p3d-hud .p3d-hud__phrases{top:130px!important;right:10px!important;width:40px!important;height:40px!important}
 #app .px.px.p3d-hud .p3d-hud__prize{top:187px!important;right:0!important;width:58px!important;height:51.8px!important;padding:5px 2px!important}
 #app .px.px.p3d-hud .p3d-strip{top:133px!important;left:88px!important;right:106px!important;width:auto!important;height:34px!important}
 #app .px.px.p3d-hud::after{top:181px!important;width:54px!important;z-index:0!important;background:linear-gradient(180deg,rgba(22,31,22,.55),rgba(13,18,13,.55))!important}
 :root{--s449-bh:min(calc((100dvw - 56px)*1.8),calc(100dvh - 243px))}
}
@media (orientation:portrait) and (max-height:700px){
 #app .px.px.p3d-hud .p3d-hud__players{top:24px!important;left:8px!important;right:8px!important}
 #app .px.px.p3d-hud .p3d-player{height:72px!important;padding:6px 8px!important;grid-template-columns:34px minmax(0,1fr)!important;grid-template-rows:16px 12px 12px 17px!important;row-gap:1px!important}
 #app .px.px.p3d-hud .p3d-player:last-child{grid-template-columns:minmax(0,1fr) 34px!important}
 #app .px.px.p3d-hud .p3d-player__avatar{width:34px!important;height:34px!important}
 #app .px.px.p3d-hud .p3d-chip{width:16px!important;height:16px!important;flex-basis:16px!important}
 #app .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:102px!important;left:8px!important;width:64px!important;min-width:64px!important;height:36px!important;min-height:36px!important}
 #app .px.px.p3d-hud .p3d-hud__rotate{top:102px!important;right:50px!important;width:36px!important;height:36px!important}
 #app .px.px.p3d-hud .p3d-hud__phrases{top:102px!important;right:8px!important;width:36px!important;height:36px!important}
 #app .px.px.p3d-hud .p3d-hud__prize{top:144px!important;width:54px!important;height:48px!important}
 #app .px.px.p3d-hud .p3d-strip{top:103px!important;left:80px!important;right:94px!important}
 #app .px.px.p3d-hud::after{top:136px!important}
 :root{--s449-bh:min(calc((100dvw - 56px)*1.8),calc(100dvh - 184px))}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-hud .p3d-hud__players{top:7px!important;left:10px!important;right:10px!important;gap:0!important}
 #app .px.px.p3d-hud .p3d-player{flex:0 1 234px!important;max-width:234px!important;height:44px!important;padding:4px 10px!important;grid-template-columns:36px minmax(0,1fr) auto!important;grid-template-rows:19px 17px!important}
 #app .px.px.p3d-hud .p3d-player:last-child{flex:0 1 246px!important;max-width:246px!important;grid-template-columns:auto minmax(0,1fr) 36px!important}
 #app .px.px.p3d-hud .p3d-player__avatar{width:36px!important;height:36px!important;font-size:12px!important}
 #app .px.px.p3d-hud .p3d-chip{width:15px!important;height:15px!important;flex-basis:15px!important}
 #app .px.px.p3d-hud .p3d-hud__match-line{top:7px!important;left:252px!important;right:306px!important;height:44px!important;font-size:16px!important}
 #app .px.px.p3d-hud .p3d-strip{top:7px!important;left:252px!important;right:264px!important;height:44px!important}
 #app .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:56px!important;left:calc((100dvw - min(100dvw - 180px,(100dvh - 55px)*1.8))*0.2705 - 34px)!important;width:68px!important;min-width:68px!important;height:38px!important;min-height:38px!important}
 #app .px.px.p3d-hud .p3d-hud__rotate{top:100px!important;left:calc((100dvw - min(100dvw - 180px,(100dvh - 55px)*1.8))*0.2705 - 22px)!important;width:44px!important;height:38px!important}
 #app .px.px.p3d-hud .p3d-hud__phrases{top:auto!important;bottom:8px!important;left:calc((100dvw - min(100dvw - 180px,(100dvh - 55px)*1.8))*0.2705 - 22px)!important;width:44px!important;height:42px!important}
 #app .px.px.p3d-hud .p3d-hud__prize{top:56px!important;right:calc((100dvw - min(100dvw - 180px,(100dvh - 55px)*1.8))*0.2295 - 32px)!important;width:64px!important;height:51.8px!important;padding:5px 2px!important}
 #app .px.px.p3d-hud::before,#app .px.px.p3d-hud::after{top:52px!important;z-index:0!important;background:linear-gradient(180deg,rgba(22,31,22,.55),rgba(13,18,13,.55))!important}
 #app .px.px.p3d-hud::before{width:calc((100dvw - min(100dvw - 180px,(100dvh - 55px)*1.8))*0.541)!important}
 #app .px.px.p3d-hud::after{width:calc((100dvw - min(100dvw - 180px,(100dvh - 55px)*1.8))*0.459)!important}
}
@media (orientation:landscape) and (max-height:340px){
 #app .px.px.p3d-hud .p3d-player{height:40px!important}
 #app .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:46px!important;left:2px!important;width:48px!important;min-width:48px!important;height:36px!important;min-height:36px!important}
 #app .px.px.p3d-hud .p3d-hud__rotate{top:86px!important;left:4px!important}
 #app .px.px.p3d-hud .p3d-hud__phrases{left:4px!important}
 #app .px.px.p3d-hud .p3d-hud__prize{top:46px!important;right:2px!important;width:48px!important;height:44px!important}
 #app .px.px.p3d-hud::before,#app .px.px.p3d-hud::after{top:46px!important;width:52px!important}
}

/* ---- Step460A PER-SIDE TRAYS (Sir 29 Dec 00:34: pocketed
   balls on EACH player's own side/card, যার যার সাইডে, NOT
   centre-only; remaining clear per player). The centre tray
   is gone; the centre keeps only the heading/strip turn
   text. Each card's chip row is that player's tray:
   pocketed balls glossy with a bright ring first (pot
   order), then the remaining ones, a little quieter but in
   their own colours (2027-01-01: they were grey, so solids
   and stripes looked the same). Same card style both
   sides. ---- */
#app .px.px.p3d-hud .p3d-player__chips{align-items:center}
#app .px.px.p3d-hud .p3d-chip--in{box-shadow:0 0 0 1.5px #C6FF5A,0 2px 5px rgba(0,0,0,.5)}
#app .px.px.p3d-hud .p3d-chip--left{filter:brightness(.84);box-shadow:none}
#app .px.px.p3d-hud .p3d-chip--eight-next{box-shadow:0 0 0 1.5px #F2C230,0 2px 5px rgba(0,0,0,.5)}
#app .px.px.p3d-hud .p3d-player__count{flex:none;font:800 11px/1 "Barlow Condensed","Barlow",system-ui,sans-serif;letter-spacing:.05em;color:#C6FF5A;white-space:nowrap;border:1px solid rgba(198,255,90,.45);border-radius:999px;padding:3px 6px;margin-left:2px}
#app .px.px.p3d-hud .p3d-player__none{font:700 11px/1 "Barlow",system-ui,sans-serif;letter-spacing:.08em;color:#A9B2A2;white-space:nowrap}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-hud .p3d-player__count{font-size:11px;padding:2px 5px}
 #app .px.px.p3d-hud .p3d-player__none{font-size:11px}
}
/* Step480 Safari portrait (664-800px page): compact header
   like short portrait, table reserve top136/bottom48. */
@media (orientation:portrait) and (max-height:800px){
 #app .px.px.p3d-hud .p3d-hud__players{top:24px!important;left:8px!important;right:8px!important}
 #app .px.px.p3d-hud .p3d-player{height:72px!important;padding:6px 8px!important;grid-template-columns:34px minmax(0,1fr)!important;grid-template-rows:16px 12px 12px 17px!important;row-gap:1px!important}
 #app .px.px.p3d-hud .p3d-player:last-child{grid-template-columns:minmax(0,1fr) 34px!important}
 #app .px.px.p3d-hud .p3d-player__avatar{width:34px!important;height:34px!important}
 #app .px.px.p3d-hud .p3d-chip{width:16px!important;height:16px!important;flex-basis:16px!important}
 #app .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:102px!important;left:8px!important;width:64px!important;min-width:64px!important;height:36px!important;min-height:36px!important}
 #app .px.px.p3d-hud .p3d-hud__rotate{top:102px!important;right:50px!important;width:36px!important;height:36px!important}
 #app .px.px.p3d-hud .p3d-hud__phrases{top:102px!important;right:8px!important;width:36px!important;height:36px!important}
 #app .px.px.p3d-hud .p3d-hud__prize{top:144px!important;width:54px!important;height:48px!important}
 #app .px.px.p3d-hud .p3d-strip{top:103px!important;left:80px!important;right:94px!important}
 #app .px.px.p3d-hud::after{top:136px!important}
 :root{--s449-bh:min(calc((100dvw - 56px)*1.8),calc(100dvh - 184px))}
}

/* Step487 Claude FinalMatch: compact header, left exit/chat, right winner, no bottom clutter */
@media (orientation:landscape){
 #app .px.px.p3d-hud .p3d-hud__players{top:7px!important;padding:0 10px!important}
 #app .px.px.p3d-hud .p3d-player{height:44px!important;flex-basis:246px!important;padding:5px 10px!important;border-radius:24px!important}
 #app .px.px.p3d-hud .p3d-player__avatar{width:28px!important;height:28px!important}
 #app .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:58px!important;left:22px!important;width:68px!important;height:38px!important}
 #app .px.px.p3d-hud .p3d-hud__phrases{top:auto!important;bottom:10px!important;left:34px!important;right:auto!important;width:44px!important;height:38px!important}
 #app .px.px.p3d-hud .p3d-hud__prize{top:58px!important;right:22px!important;width:64px!important}
 #app .px.px.p3d-hud .p3d-strip{display:none!important}
 #app .px.px.p3d-hud .p3d-strip--show{display:flex!important;top:7px!important;left:50%!important;right:auto!important;transform:translateX(-50%)!important;width:min(300px,34dvw)!important;height:34px!important}
 #app .px.px.p3d-hud .p3d-practice-tag{top:7px!important;left:50%!important;transform:translateX(-50%)!important}
}
@media (orientation:portrait){
 #app .px.px.p3d-hud .p3d-player{height:72px!important}
 #app .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:88px!important;left:10px!important;width:70px!important;height:42px!important}
 #app .px.px.p3d-hud .p3d-hud__phrases{top:88px!important;right:10px!important}
 #app .px.px.p3d-hud .p3d-strip{height:44px!important}
}
/* Step488: count pill out of the chip row (it crowded/overflowed
   the card; the chips themselves plus the aria-label carry the
   count), and the chips never flex-shrink/squash. */
#app .px.px.p3d-hud .p3d-player__chips{flex:none!important}
#app .px.px.p3d-hud .p3d-chip{flex:none!important}
#app .px.px.p3d-hud .p3d-player__none{flex:none!important}
/* Step488: placement hint never overlaps/clips - one line,
   ellipsised inside the strip, and the landscape notice
   strip grows to fit its two lines instead of clipping the
   hint at a fixed 34px. Width stays inside the centre gap
   between the seat cards. */
#app .px.px.p3d-hud .p3d-strip--ballinhand .p3d-strip__hint{max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@media (orientation:landscape){
 #app .px.px.p3d-hud .p3d-strip--show{height:auto!important;min-height:34px!important;max-width:min(320px,36dvw)!important;padding:4px 10px!important;box-sizing:border-box!important}
}
/* Step488 prize text: amount never shrinks under 11px
   (setMatchInfo tiers) and is never ellipsised - it wraps
   in the WINNER box and the box grows. Condensed numerals
   (numbers token) fit more per line than Barlow. */
#app .px.px.p3d-hud .p3d-hud__prize{height:auto!important;min-height:44px!important;overflow:visible!important}
#app .px.px.p3d-hud .p3d-hud__prize-amount{font-family:"Barlow Condensed","Barlow",system-ui,sans-serif!important;white-space:normal!important;overflow:visible!important;text-overflow:clip!important;overflow-wrap:anywhere;line-height:1.1!important}
#app .px.px.p3d-hud .p3d-hud__prize-label{font-size:11px!important;line-height:1.1!important}
`;

// How long a shot banner stays up.
const BANNER_MS = 2000;

/**
 * How long the "who has solids, who has stripes" card stays up
 * (2026-12-08). Long enough to read two lines; it never blocks play.
 */
export const GROUP_CALL_MS = 4200;

// How long a newly potted ball's chip keeps p3d-chip--just-potted, so
// arenaTheme.js can sink it into its socket (2026-12-07).
const JUST_POTTED_MS = 700;

/** The shot clock is heard from this many seconds left. */
export const CLOCK_TICK_FROM = 5;

const clockMs = () => (typeof performance !== "undefined" &&
    typeof performance.now === "function")
    ? performance.now()
    : Date.now();

/**
 * The balls in `now` that were not in `before` - what this frame
 * newly potted. Display only: both sets are the model's.
 *
 * @param {Set<number>} before
 * @param {Set<number>} now
 * @returns {number[]}
 */
export function freshlyPotted(before, now) {
    const fresh = [];
    for (const number of now) {
        if (!before.has(number)) {
            fresh.push(number);
        }
    }
    return fresh;
}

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

function el(tag, className, text) {

    const node = document.createElement(tag);

    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;

    return node;

}

/** The exit sheet's words, for a real match and for practice. */
export const EXIT_COPY = Object.freeze({
    match: Object.freeze({
        title: "LEAVE THIS MATCH?",
        body: "Leaving now forfeits the match. Your opponent is " +
            "declared the winner and the pot is settled to them.",
        go: "LEAVE AND LOSE"
    }),
    practice: Object.freeze({
        title: "LEAVE PRACTICE?",
        body: "Nothing is at stake in a practice game, and it is " +
            "not saved. You go back to the lobby.",
        go: "LEAVE"
    }),
    // WATCHING a friend's match (2026-12-08): leaving forfeits
    // nothing, because the watcher was never in it.
    watch: Object.freeze({
        title: "STOP WATCHING?",
        body: "You're only watching this match. Leaving changes " +
            "nothing for the players.",
        go: "STOP WATCHING"
    })
});

export default class GameplayHUD {

    constructor(container, options = {}) {

        this.available = typeof document !== "undefined";

        this.onRematch = options.onRematch || null;
        this.onReset = options.onReset || null;

        // Opens the in-match bracket. A display request and
        // nothing more - the HUD neither knows nor can reach a
        // tournament, a socket or a match.
        this.onTournament = options.onTournament || null;
        this.onExit = options.onExit || null;
        // Pause-menu switches (Wave 26 B4): wired only when the
        // app hands a callback; without one the switch is
        // honestly disabled rather than a dead control.
        this.pauseOptions = options.pause || null;

        // A practice game against the computer, or null (see
        // setPracticeMode).
        this._practice = null;

        // ---- THE END OF A GAME (2027-01-01) ----
        //
        // The owner: "after win stay minimum 5 seconds at the
        // table." When a game is over the table first says so in
        // big words and stays in sight; see _noteOver.
        this.stayMs = Number.isFinite(options.stayMs)
            ? options.stayMs : STAY_MS;

        /** Told once per game: { won } - true, false, or null for
         *  somebody who is only watching. */
        this.onOver = options.onOver || null;

        /** A match, or one that is watched: see setMatchTable. */
        this._matchTable = false;

        /** When this table learned the game was over, or null. */
        this._overAt = null;

        /** The last game's end, still standing in the rules. */
        this._overIsOld = false;

        /** Why it ended, when no ball did it ("OPPONENT LEFT"). */
        this._overWhy = null;

        /** Somebody else says who won now: see endIsToldElsewhere. */
        this._overTold = false;

        // What was potted as of the last render, and which balls
        // went in since (see _notePotted).
        this._pottedBefore = new Set();
        this._justPotted = null;
        // Step460A per-side trays: who pocketed each ball while
        // the table was open (noted at the drop, when the
        // shooter is still the current player). Display
        // attribution only; assigned groups override it.
        this._potShooter = new Map();
        this._trayBefore = null;

        if (!this.available) {
            return;
        }

        ensureProto();
        ensureStyle();

        this.container = container;

        this.root = el("div", "px p3d-hud p3d-hud--inactive");

        this._buildPlayers();
        this._buildMobileBallPanel();
        this._buildBanner();
        this._buildGroupCall();
        this._buildStrip();
        this._buildMatchInfo();
        this._buildSpectator();
        this._buildTurnClock();
        this._buildTournamentButton();
        this._buildExit();
        this._buildGameOver();
        this._buildKeys();

        container.appendChild(this.root);

        this._cache = {};
        this._bannerUntil = 0;
        this._bannerKey = null;

    }

    // --------------------------------------------------------
    // Construction
    // --------------------------------------------------------

    _buildPlayers() {

        this.playersEl = el("div", "p3d-hud__players");

        this.panels = [1, 2].map((id) => {

            const panel = el("div", "p3d-player");

            const top = el("div", "p3d-player__top");

            const avatar = el("div", "p3d-player__avatar", `P${id}`);
            const level = el("span", "p3d-player__level", "—");
            avatar.appendChild(level);
            const name = el("div", "p3d-player__name", `Player ${id}`);
            // Partner mark (§8, Wave 4) beside the seat name;
            // hidden until setSeatPartnerBadges marks a seat.
            const partner = el("span",
                "p3d-player__partner-badge " +
                "p3d-player__partner-badge--off", "");
            const turn = el("div", "p3d-player__turn", "YOUR TURN");

            top.append(avatar, name, partner, turn);

            const row = el("div", "p3d-player__row");

            const group = el("div", "p3d-player__group");
            const dot = el("span", "p3d-dot p3d-dot--none");
            const groupText = el("span", null, "OPEN TABLE");

            group.append(dot, groupText);

            const balls = el("div", "p3d-player__balls", "");

            row.append(group, balls);

            const eight = el(
                "div", "p3d-player__eight", "8-BALL LOCKED"
            );

            // ---- ARENA CARDS (2026-12) ----
            // The design board's cards carry the group's balls: what
            // is left in colour, what is potted as an empty socket,
            // plus a one-line status. Filled by _renderCardChips from
            // the same model as the mobile panel; the arena theme
            // shows them in portrait.
            const status = el("div", "p3d-player__status", "");
            const chips = el("div", "p3d-player__chips");

            panel.append(top, row, eight, status, chips);

            this.playersEl.appendChild(panel);

            return {
                panel, avatar, level, name, partner, turn, dot, groupText,
                balls, eight, status, chips, chipsKey: null
            };

        });

        this.root.appendChild(this.playersEl);

    }

    /**
     * Puts each seat's chosen avatar on its card (2026-12-08).
     * Display only. `players` is the match roster ({seatNumber,
     * avatar}); a seat with no avatar, or one this build cannot
     * draw, shows the lettered disc (its name's first letter,
     * P1 / P2 only while nameless). An empty list resets both.
     *
     * @param {Array<{seatNumber: number, avatar?: string|null}>} [players]
     */
    setSeatAvatars(players = []) {

        if (!Array.isArray(this.panels)) {
            return;
        }

        const bySeat = new Map();

        for (const entry of Array.isArray(players) ? players : []) {
            if (entry && Number.isInteger(entry.seatNumber)) {
                bySeat.set(entry.seatNumber, entry.avatar);
            }
        }

        this.panels.forEach((panel, index) => {
            if (panel && panel.avatar) {
                paintAvatar(panel.avatar, bySeat.get(index + 1), (panel.name.textContent.trim().charAt(0) || `P${index + 1}`).toUpperCase());
            }
        });

    }

    /**
     * Partner chip beside each seat name (plan §8, Wave 4).
     * Display only, from the same match roster as the avatars
     * ({seatNumber, accountType, partnerBadge}); a watcher
     * sees it beside the masked seat name, a seated player
     * beside both names. Ordinary seats - and an empty list,
     * the reset - show nothing. Inert while nobody is marked.
     */
    setSeatLevels(players = []) {
        if (!Array.isArray(this.panels)) return;
        const bySeat = new Map();
        for (const e of Array.isArray(players) ? players : []) {
            if (e && Number.isInteger(e.seatNumber)) bySeat.set(e.seatNumber, e.level);
        }
        this.panels.forEach((panel, i) => {
            const lv = bySeat.get(i + 1);
            if (panel && panel.level) panel.level.textContent =
                Number.isInteger(lv) && lv > 0 ? String(lv) : "—";
        });
    }

    setSeatPartnerBadges(players = []) {

        if (!Array.isArray(this.panels)) {
            return;
        }

        const bySeat = new Map();

        for (const entry of Array.isArray(players) ? players : []) {
            if (entry && Number.isInteger(entry.seatNumber)) {
                bySeat.set(entry.seatNumber,
                    partnerBadgeLabel(entry));
            }
        }

        this.panels.forEach((panel, index) => {

            if (!panel || !panel.partner) {
                return;
            }

            const label = bySeat.get(index + 1) || null;

            panel.partner.textContent = label || "";
            panel.partner.className =
                "p3d-player__partner-badge" +
                (label ? "" : " p3d-player__partner-badge--off");

        });

    }

    _buildMobileBallPanel() {

        this.mobileBallsEl = el("div", "p3d-mobile-balls");

        this.mobilePanels = [1, 2].map((id) => {

            const section = el("div", "p3d-mobile-player");
            const header = el("div", "p3d-mobile-player__header");
            const name = el("span", null, `Player ${id}`);
            const group = el("span", "p3d-mobile-player__group", "OPEN TABLE");
            const count = el("span", "p3d-mobile-player__count", "");

            header.append(name, group, count);

            const balls = el("div", "p3d-mobile-player__balls");
            section.append(header, balls);
            this.mobileBallsEl.appendChild(section);

            return { section, name, group, count, balls };

        });

        this.root.appendChild(this.mobileBallsEl);

    }

    _renderMobileBallPanel(model) {

        const data = [
            {
                name: model.player1Name,
                group: model.player1Group,
                label: model.player1GroupLabel,
                numbers: model.player1BallNumbers
            },
            {
                name: model.player2Name,
                group: model.player2Group,
                label: model.player2GroupLabel,
                numbers: model.player2BallNumbers
            }
        ];

        const potted = new Set(model.pottedBalls || []);

        this.mobilePanels.forEach((panel, index) => {

            const d = data[index];
            const numbers = d.numbers || [];

            panel.name.textContent = d.name || `Player ${index + 1}`;
            panel.group.textContent = d.label || "OPEN TABLE";

            const remaining = numbers.filter((n) => !potted.has(n)).length;
            panel.count.textContent = d.group === GROUP.NONE
                ? ""
                : `${remaining}/7`;

            panel.balls.replaceChildren();

            if (d.group === GROUP.NONE) {
                panel.balls.appendChild(
                    el("div", "p3d-mobile-empty", "GROUP NOT ASSIGNED")
                );
                return;
            }

            for (const number of numbers) {

                const chip = el(
                    "div",
                    "p3d-mobile-ball" +
                    (d.group === GROUP.STRIPES
                        ? " p3d-mobile-ball--stripe"
                        : " p3d-mobile-ball--solid") +
                    (potted.has(number)
                        ? " p3d-mobile-ball--potted"
                        : "")
                );

                chip.textContent = String(number);
                panel.balls.appendChild(chip);

            }

            if (model[`player${index + 1}EightAvailable`]) {
                const eight = el(
                    "div",
                    "p3d-mobile-ball p3d-mobile-ball--eight"
                );
                eight.textContent = "8";
                eight.title = "8-ball available";
                panel.balls.appendChild(eight);
            }

        });

    }

    /**
     * Notes the balls potted since the last render, so their chips
     * can sink into the socket once (2026-12-07). One shot pots one
     * or two balls; more appearing at once is a reconnect or a
     * re-sync catching up, and those are not animated.
     */
    _notePotted(model) {

        const now = new Set(model.pottedBalls || []);
        const fresh = freshlyPotted(this._pottedBefore, now);

        this._pottedBefore = now;

        if (fresh.length > 0 && fresh.length <= 2) {
            this._justPotted = {
                numbers: new Set(fresh),
                until: clockMs() + JUST_POTTED_MS
            };
        }

    }

    _isJustPotted(number) {
        return Boolean(this._justPotted &&
            this._justPotted.numbers.has(number) &&
            clockMs() < this._justPotted.until);
    }

    /**
     * Step460A: note who pocketed each ball while the table
     * is open, so it shows on that player's own card. A ball
     * lands in trayBalls at the drop, while the shooter is
     * still the current player. The first render is only a
     * baseline (reconnect: shooter unknown, never guessed);
     * a pure addition after that is a live pot. Balls that
     * leave the tray (re-rack / re-spot / new game) forget
     * their shooter. Assigned groups override this note.
     */
    _noteTrayShooter(model) {

        const tray = [];
        for (const n of model.trayBalls || model.pottedBalls || []) {
            if (Number.isInteger(n) && n >= 1 && n <= 15 &&
                !tray.includes(n)) {
                tray.push(n);
            }
        }

        if (this._trayBefore === null) {
            this._trayBefore = tray;
            return tray;
        }

        const before = new Set(this._trayBefore);
        const pureAddition = this._trayBefore.every(
            (n) => tray.includes(n));

        if (pureAddition &&
            (model.currentPlayer === 1 ||
                model.currentPlayer === 2)) {
            for (const n of tray) {
                if (!before.has(n) && !this._potShooter.has(n)) {
                    this._potShooter.set(n, model.currentPlayer);
                }
            }
        }

        for (const n of [...this._potShooter.keys()]) {
            if (!tray.includes(n)) {
                this._potShooter.delete(n);
            }
        }

        this._trayBefore = tray;
        return tray;

    }

    /**
     * The card's ball row and status line. Display only: the
     * numbers, groups and potted set are the model's, which the
     * rules (and in a match, the server) decide. Rebuilt only when
     * something it shows changed, because render() runs per frame.
     */
    _renderCardChips(model) {

        // Per-side tray lands as soon as the ball drops
        // (trayBalls), not only at rules evaluation.
        const tray = this._noteTrayShooter(model);

        this.panels.forEach((panel, index) => {

            const id = index + 1;
            const group = model[`player${id}Group`];
            const numbers = model[`player${id}BallNumbers`] || [];
            const active = model.currentPlayer === id && !model.gameOver;
            // A watcher (2026-12-08) is in neither seat: without
            // this, "seat unknown" fell back to "mine" and a friend's
            // card read YOUR SHOT on the watcher's screen.
            const mine = this._watching
                ? false
                : Number.isInteger(model.localSeat)
                    ? model.localSeat === id
                    : true;

            const seconds = active &&
                typeof model.turnSecondsLeft === "number"
                ? model.turnSecondsLeft : null;
            // Step460A: this seat's own pocketed + remaining.
            const side = sideBallsFor({
                seat: id, group, trayBalls: tray,
                shooterByBall: this._potShooter
            });
            const eightNext =
                model[`player${id}EightAvailable`] === true;
            const key = [group, numbers.join(","),
                tray.join(","), side.pocketed.join(","),
                side.remaining.join(","), eightNext,
                active, mine, seconds,
                model.ballInHand === true,
                model.foul ? model.foulLabel : ""].join("|");

            if (panel.chipsKey === key || !panel.chips) {
                return;
            }

            panel.chipsKey = key;

            // Step421B1 (FinalBallInHand): the placing card
            // reads BALL IN HAND with the real shot seconds
            // appended below; the fouling card names the
            // foul instead of a bare WAITING.
            // Step458B: inactive card says nothing (was
            // WAITING on every frame); the active card is
            // the one turn indicator. A foul still names
            // itself - that is relevant information.
            const who = active && model.ballInHand
                ? "BALL IN HAND"
                : active ? (mine ? "YOUR SHOT" : "SHOOTING")
                : (model.ballInHand && model.foul &&
                        model.foulLabel)
                    ? `FOUL · ${String(model.foulLabel)
                        .toUpperCase()}`
                    : "";

            // As the design board writes it: the state, then the
            // count picked out in white, then "/7 POTTED" muted.
            // Same text as before, so anything reading textContent
            // still reads "YOUR SHOT · 1/7 POTTED".
            // FinalMatch card line (Batch F): YOUR SHOT · 18 s on
            // the active card, WAITING on the other. The potted
            // count the line used to carry is already in the chips
            // (dimmed sockets), so it is not repeated here. No
            // clock running (offline/practice) shows no seconds -
            // never an invented countdown.
            panel.status.replaceChildren();
            panel.status.append(
                el("span", "p3d-player__state", who),
                ...(seconds !== null
                    ? [el("span", "p3d-player__of", ` · ${seconds} s`)]
                    : []));
            panel.status.classList.toggle("p3d-player__status--on", active);
            panel.status.classList.toggle(
                "p3d-player__status--urgent",
                seconds !== null &&
                    seconds <= SHOT_CLOCK_WARNING_SECONDS);

            // Step460A per-side tray: pocketed glossy first
            // (pot order, bright ring), remaining dimmed but
            // numbered, 8 next when unlocked. (Step488: the
            // trailing count pill is gone.)
            // Open table: this seat's pocketed balls, or an
            // honest empty note - never the centre tray.
            panel.chips.setAttribute("role", "img");
            panel.chips.setAttribute("aria-label", side.assigned
                ? `${group === GROUP.STRIPES ? "Stripes" : "Solids"}. ` +
                  `Pocketed: ${side.pocketed.join(", ") || "none"}. ` +
                  `${side.remaining.length} left: ` +
                  `${side.remaining.join(", ") || "none"}` +
                  (eightNext ? ". 8-ball next" : "")
                : side.pocketed.length
                    ? `Pocketed: ${side.pocketed.join(", ")}. ` +
                      `Open table, ${15 - side.totalPocketed} ` +
                      "balls remaining"
                    : "Open table, no balls pocketed yet");
            // Avatar ring is the shot clock (spec): conic sweep
            // full at the turn window, empty at 0; red + beat
            // only in the last warning seconds.
            if (panel.avatar) {
                const windowSeconds =
                    model.turnWindowSeconds || 30;
                const pct = seconds !== null
                    ? Math.max(0, Math.min(100,
                        (seconds / windowSeconds) * 100))
                    : 100;
                panel.avatar.style.setProperty(
                    "--clock", `${pct}%`);
                panel.avatar.classList.toggle(
                    "p3d-player__avatar--urgent",
                    seconds !== null &&
                        seconds <= SHOT_CLOCK_WARNING_SECONDS);
            }
            panel.chips.replaceChildren();

            const chipFor = (number, kind) => el("span",
                `p3d-chip p3d-chip--${number}` +
                (number > 8 ? " p3d-chip--stripe" : "") +
                ` p3d-chip--${kind}` +
                (kind === "in" && this._isJustPotted(number)
                    ? " p3d-chip--just-potted" : ""),
                String(number));

            for (const number of side.pocketed) {
                panel.chips.appendChild(chipFor(number, "in"));
            }
            for (const number of side.remaining) {
                panel.chips.appendChild(chipFor(number, "left"));
            }
            if (eightNext) {
                panel.chips.appendChild(el("span",
                    "p3d-chip p3d-chip--8 p3d-chip--eight-next",
                    "8"));
            }
            if (!side.assigned && side.pocketed.length === 0) {
                panel.chips.appendChild(el("span",
                    "p3d-player__none", "NO BALLS IN YET"));
            }
            // Step488: no count pill - the glossy/dimmed chips show
            // in/left at a glance and the row's aria-label (above)
            // carries the exact count.

        });

    }

    // --------------------------------------------------------
    // Who has solids, who has stripes (2026-12-08)
    // --------------------------------------------------------
    //
    // The owner asked that once a shot decides the groups, the
    // screen says who is solids and who is stripes. Until now the
    // only sign was the small label on each card changing.
    //
    // The card appears at the moment the model's groups go from
    // open to assigned, stays a few seconds and fades. It reads the
    // same model as the cards (GameRules' groups, through HudModel)
    // and decides nothing. It lets every touch through, so it never
    // holds up a shot.

    _buildGroupCall() {

        this.groupCallEl = el("div", "p3d-groupcall");
        // The HUD is also built on thin stand-in documents (tests,
        // and anywhere the scene runs without a page): a node there
        // may lack these, and the card simply stays unused.
        if (typeof this.groupCallEl.setAttribute === "function") {
            this.groupCallEl.setAttribute("role", "status");
            this.groupCallEl.setAttribute("aria-live", "polite");
        }

        /** null until the first render; then whether groups were assigned. */
        this._groupsWereAssigned = null;
        this._groupCallUntil = 0;

        this.root.appendChild(this.groupCallEl);

    }

    _renderGroupCall(model) {

        if (!this.groupCallEl || !this.groupCallEl.classList ||
            typeof this.groupCallEl.replaceChildren !== "function") {
            return;
        }

        const g1 = model.player1Group;
        const g2 = model.player2Group;
        const assigned = g1 !== GROUP.NONE && g2 !== GROUP.NONE &&
            g1 !== undefined && g2 !== undefined;

        const before = this._groupsWereAssigned;

        this._groupsWereAssigned = assigned;

        // Only the change from open to assigned is news. A match
        // rejoined with the groups already set (before === null)
        // shows nothing: the cards already say it.
        if (assigned && before === false && !model.gameOver) {

            const rows = [1, 2].map((id) => {

                const mine = Number.isInteger(model.localSeat) &&
                    model.localSeat === id;

                const row = el("div", "p3d-groupcall__row" +
                    (mine ? " p3d-groupcall__row--mine" : ""));

                const name = model[`player${id}Name`] || `Player ${id}`;

                row.append(
                    el("div", "p3d-groupcall__who", mine ? `YOU · ${name}` : name),
                    el("div", "p3d-groupcall__group", model[`player${id}GroupLabel`] || ""));

                const chips = el("div", "p3d-groupcall__chips");

                for (const number of model[`player${id}BallNumbers`] || []) {
                    chips.appendChild(el("span",
                        `p3d-chip p3d-chip--${number}` +
                        (number > 8 ? " p3d-chip--stripe" : ""),
                        String(number)));
                }

                row.appendChild(chips);

                return row;

            });

            this.groupCallEl.replaceChildren(
                el("div", "p3d-groupcall__title", "GROUPS DECIDED"), ...rows);

            this.groupCallEl.classList.add("p3d-groupcall--show");
            this._groupCallUntil = Date.now() + GROUP_CALL_MS;

        }

        if (this._groupCallUntil &&
            (Date.now() > this._groupCallUntil || !assigned || model.gameOver)) {

            this._groupCallUntil = 0;
            this.groupCallEl.classList.remove("p3d-groupcall--show");

        }

    }

    _buildBanner() {

        this.bannerEl = el("div", "p3d-banner");

        this.bannerTitle = el("div", "p3d-banner__title", "");
        this.bannerDetail = el("div", "p3d-banner__detail", "");

        this.bannerBurst = el("div", "p3d-banner__burst");
        this.bannerBurst.setAttribute?.("aria-hidden", "true");
        const bars = el("div", "p3d-banner__bars");
        for (let i = 0; i < 4; i += 1) {
            bars.appendChild(el("span", "p3d-banner__bar"));
        }
        this.bannerEl.append(this.bannerBurst, this.bannerTitle, bars, this.bannerDetail);

        this.root.appendChild(this.bannerEl);

    }

    _buildStrip() {

        this.stripEl = el("div", "p3d-strip");

        this.stripText = el("span", null, "");
        this.stripHint = el("span", "p3d-strip__hint", "");
        this.stripWaitbar = el("div", "p3d-waitbar");
        this.stripWaitbarFill = el("div", "p3d-waitbar__fill");
        this.stripWaitbar.append(this.stripWaitbarFill);

        this.stripEl.append(
            this.stripText, this.stripHint, this.stripWaitbar);

        this.root.appendChild(this.stripEl);

    }

    /**
     * ---- THE MATCH LINE AND PRIZE (ARENA, 2026-12) ----
     *
     * The design board's centre column above the table: one line,
     * "8X · ROUND 2 OF 3 · YOUR SHOT", and a pill, "Champion
     * receives 72.00 USDT". The line's turn part is the strip's own
     * message when it has one (WAITING, BALL IN HAND, BREAK, OPEN
     * TABLE) and otherwise whose shot it is; the strip decides, this
     * only repeats it, so the two can never disagree. The tag and
     * the pill come from setMatchInfo() and are absent in a game
     * with nothing at stake. The arena theme shows this column in
     * portrait, where it takes the strip's place.
     */
    _buildMatchInfo() {

        this.matchEl = el("div", "p3d-hud__match");

        const line = el("div", "p3d-hud__match-line");
        this.matchTag = el("span", "p3d-hud__match-tag", "");
        this.matchTurn = el("span", "p3d-hud__match-turn", "");
        line.append(this.matchTag, this.matchTurn);

        this.matchHint = el("div", "p3d-hud__match-hint", "");
        this.matchWaitbar = el("div", "p3d-waitbar");
        this.matchWaitbarFill = el("div", "p3d-waitbar__fill");
        this.matchWaitbar.append(this.matchWaitbarFill);

        this.prizeEl = el("div", "p3d-hud__prize");
        const coin = el("span", "p3d-hud__prize-coin", "₮");
        const words = el("span", "p3d-hud__prize-words");
        this.prizeLabel = el("span", "p3d-hud__prize-label", "");
        this.prizeAmount = el("span", "p3d-hud__prize-amount", "");
        words.append(this.prizeLabel, this.prizeAmount);
        this.prizeEl.append(coin, words);
        this.prizeEl.style.display = "none";

        this.matchEl.append(
            line, this.matchHint, this.matchWaitbar, this.prizeEl);
        this.root.appendChild(this.matchEl);

        this._matchInfo = null;

    }

    /**
     * What this table is and what it pays, from matchInfoFor().
     * Null clears it - an offline or friendly game shows neither.
     *
     * @param {{tag: string, prizeLabel: string|null,
     *   prizeText: string|null}|null} info
     */
    setMatchInfo(info) {

        if (!this.available || !this.matchEl) {
            return;
        }

        const tag = info && typeof info.tag === "string" ? info.tag : "";
        const label = info && info.prizeLabel ? String(info.prizeLabel) : "";
        const amount = info && info.prizeText ? String(info.prizeText) : "";

        this._matchInfo = tag ? { tag,
            entryText: info && typeof info.entryText === "string"
                ? info.entryText : null,
            opponentGetsText: info &&
                typeof info.opponentGetsText === "string"
                ? info.opponentGetsText : null,
            rated: info.rated !== false } : null;
        this._watchLabel = info &&
            typeof info.watchLabel === "string" &&
            info.watchLabel.trim()
            ? info.watchLabel.trim() : null;
        this.matchTag.textContent = tag;

        // A new match line is a new match: last match's watcher
        // count must not sit on this table. The server re-feeds
        // it (spectate:joined / spectate:watchers) if anyone is
        // watching this one.
        this.setWatcherCount(0);

        this.prizeLabel.textContent =
            /^winner gets$/i.test(label) ? "WINNER"
            : /^champion receives$/i.test(label) ? "CHAMPION"
            : label;
        this.prizeAmount.textContent = amount;
        // Step455A: long amounts shrink to fit inside the
        // 58/64px WINNER box instead of spilling over its edge.
        // Step488: never below the 11px label floor (was
        // 10.5/9/8px - unreadable); the amount wraps inside
        // the box instead (Step488 CSS below) and the box
        // grows in height rather than the text shrinking.
        if (this.prizeAmount.style) {
            this.prizeAmount.style.fontSize =
                amount.length <= 7 ? "13px"
                : amount.length <= 10 ? "12px" : "11px";
        }
        this.prizeEl.style.display = label && amount ? "" : "none";
        this._paintExitRows();

        // The line's turn part is memoised; force it to redraw.
        if (this._cache) {
            delete this._cache.matchLine;
        }

    }

    _buildSpectator() {

        this.spectatorEl = el(
            "div", "p3d-spectator p3d-spectator--off", "");
        this.spectatorEl.setAttribute?.("role", "status");
        this._watcherCount = 0;
        this.root.appendChild(this.spectatorEl);

        // Prototype B21 spectate line, watcher-only (CSS gates
        // it on the watching class setWatchMode already owns).
        this.watchNoteEl = el("div", "p3d-watchnote",
            "You\u2019re watching, so there are no controls. " +
            "The players can\u2019t see your messages, and " +
            "you may see the table a moment after they do.");
        this.root.appendChild(this.watchNoteEl);

    }

    /**
     * How many are watching this match, from the server
     * (spectate:watchers / spectate:joined). Shown to the
     * seated players and the watchers alike; a watcher also
     * gets the LIVE · WATCHING words. Zero or nonsense hides
     * it for a seated player - never a remembered count.
     */
    setWatcherCount(count) {

        this._watcherCount = Number.isInteger(count) && count > 0
            ? count
            : 0;

        this._renderSpectator();

    }

    /**
     * The broadcast delay this watcher is under (Wave 5),
     * from spectate:joined. Zero is live and the pill says
     * LIVE; a delay must never be dressed as live, so the
     * pill says DELAYED with the seconds instead.
     */
    setBroadcastDelay(seconds) {

        this._broadcastDelaySeconds =
            Number.isInteger(seconds) && seconds > 0 ? seconds : 0;

        this._renderSpectator();

    }

    _renderSpectator() {

        if (!this.spectatorEl) {
            return;
        }

        const n = this._watcherCount || 0;
        const delay = this._broadcastDelaySeconds || 0;
        // Step353 batch7 (FinalWatchingP/L): the pill names
        // what is being watched (venue/mode label when the
        // server sent one) and how many are watching; a
        // delay is still stated, never dressed as live.
        const head = delay > 0
            ? `Watching \u00b7 delayed ${delay}s`
            : "Watching";
        const parts = [head];
        if (this._watchLabel) parts.push(this._watchLabel);
        if (n > 0) parts.push(`${n} watching`);
        const text = this._watching
            ? parts.join(" \u00b7 ")
            : (n > 0 ? `${n} watching` : "");

        this.spectatorEl.textContent = text;
        this.spectatorEl.className = "p3d-spectator" +
            (text ? "" : " p3d-spectator--off");

    }

    _renderMatchLine(model) {

        if (!this.matchEl) {
            return;
        }

        // Step458B (Sir extra-text removal): the heading is
        // the match tag only ("PRACTICE · MEDIUM", venue /
        // round) - never a turn suffix. Whose shot it is
        // lives on the active profile card with the seconds;
        // repeating WAITING / YOUR SHOT / COMPUTER'S SHOT
        // here, in the strip and on SHOOT was the clutter in
        // Sir's screenshot. Disclosure stays: the tag and
        // the COMPUTER card still name the computer.
        const tag = this._matchInfo && this._matchInfo.tag
            ? this._matchInfo.tag : "";
        const strip = this._stripState ||
            { text: "", hint: "", bad: false };

        this._set("matchLine", `${tag}|${strip.waiting}`, () => {

            this._paintWaitbar(this.matchWaitbar, strip.waiting);
            this.matchTag.textContent = tag;
            this.matchTurn.textContent = "";
            this.matchHint.textContent = "";
            this.matchHint.style.display = "none";

        });

    }

    /**
     * The turn countdown.
     *
     * ---- WHY IT IS NOT PART OF THE STRIP ----
     *
     * The strip is a single-slot, priority-ordered message:
     * BALL IN HAND beats BREAK beats OPEN TABLE, and only one is
     * ever shown. Putting the clock there would mean choosing
     * between telling a player they may place the cue ball and
     * telling them how long they have left to do it - and losing
     * either one costs them real money.
     *
     * So it gets its own element, and the two never compete.
     *
     * Hidden by default and revealed only when the server sends a
     * deadline. An offline game, a friendly game, and a finished
     * game all show nothing at all, because in none of them is
     * there a forfeit to warn about.
     */
    _buildTurnClock() {

        this.turnClockEl = el("div", "p3d-turnclock");

        this.turnClockValue = el("span", "p3d-turnclock__value", "");
        this.turnClockLabel = el("span", "p3d-turnclock__label", "");

        this.turnClockEl.append(
            this.turnClockValue, this.turnClockLabel
        );

        this.turnClockValue.textContent = "—";
        if (this.playersEl && typeof this.playersEl.insertBefore === "function" && this.panels && this.panels[1]) {
            this.playersEl.insertBefore(this.turnClockEl, this.panels[1].panel);
        } else {
            this.root.appendChild(this.turnClockEl);
        }

    }

    /**
     * The TOURNAMENT button.
     *
     * ---- WHY IT CANNOT STEAL A SHOT ----
     * .p3d-hud is pointer-events: none and every control opts in
     * individually, so the button is the only pixel here that
     * receives a pointer at all. The aim gesture starts with a
     * pointerdown on the CANVAS, which this never covers.
     *
     * It is hidden unless the player is actually in a tournament,
     * so a 1v1 table looks and behaves exactly as it always has -
     * no extra control, no extra listener firing, nothing.
     */
    _buildTournamentButton() {

        this.tournamentBtn = el(
            "button", "p3d-btn p3d-hud__tournament", "TOURNAMENT");

        this.tournamentBtn.type = "button";

        // Hidden by default. setTournamentAvailable() is the only
        // thing that reveals it, and main3d only calls that for a
        // table that IS a bracket match.
        this.tournamentBtn.style.display = "none";

        this.tournamentBtn.addEventListener("click", () => {

            if (this.onTournament) {
                this.onTournament();
            }

        });

        this.root.appendChild(this.tournamentBtn);

    }

    /**
     * Shows or hides the TOURNAMENT button.
     *
     * Called by main3d when a table turns out to be a bracket
     * match. A 1v1 never calls it, so the button never appears
     * and the 1v1 HUD is unchanged.
     *
     * @param {boolean} available
     * @returns {boolean} whether the button is now shown
     */
    setTournamentAvailable(available) {

        if (!this.available || !this.tournamentBtn) {
            return false;
        }

        const show = Boolean(available);

        this.tournamentBtn.style.display = show ? "" : "none";

        return show;

    }

    _buildGameOver() {

        this.overEl = el("div", "p3d-over");

        const card = el("div", "p3d-over__card");
        // Step436B: the game-over card is modal in fact
        // (full-screen dim, board behind it) but carried no
        // dialog semantics, took no focus, and Tab walked
        // EXIT/power/spin/fine/SHOOT behind it
        // (probe-measured). Same treatment as Leave.
        card.setAttribute?.("role", "dialog");
        card.setAttribute?.("aria-modal", "true");
        card.setAttribute?.("aria-label", "Match result");

        this.overEyebrow = el("div", "p3d-over__eyebrow", "");
        this.overEyebrow.style.display = "none";
        this.overWinner = el("div", "p3d-over__winner", "");
        this.overReason = el("div", "p3d-over__reason", "");
        this.overRows = el("div", "p3d-over__rows", "");
        this.overRows.style.display = "none";

        const buttons = el("div", "p3d-over__buttons");

        this.rematchBtn = el("button",
            "p3d-btn p3d-over__again", "REMATCH");
        this.tryNextBtn = el("button", "p3d-btn", "");
        this.tryNextBtn.style.display = "none";
        this.tryNextBtn.addEventListener("click", () => {
            if (this._practice &&
                    typeof this._practice.onTryNext ===
                        "function") {
                this._practice.onTryNext();
            }
        });
        this.resetBtn = el("button", "p3d-btn", "RESET");

        this.rematchBtn.addEventListener("click", () => {
            if (this.onRematch) this.onRematch();
        });

        this.resetBtn.addEventListener("click", () => {
            // In practice this button is LOBBY.
            if (this._practice && typeof this._practice.onLeave === "function") {
                this._practice.onLeave();
                return;
            }
            if (this.onReset) this.onReset();
        });

        buttons.append(this.rematchBtn, this.tryNextBtn,
            this.resetBtn);

        card.append(this.overEyebrow, this.overWinner,
            this.overReason, this.overRows, buttons);

        this.overEl.appendChild(card);

        this.root.appendChild(this.overEl);

    }

    _buildExit() {

        this.exitBtn = el("button", "p3d-btn p3d-hud__exit");
        this.exitBtn.type = "button";
        // Step455A: design EXIT is Barlow 700 13px with a door
        // icon; the label is its own span so the watching
        // LEAVE/EXIT swap never eats the icon.
        this.exitLabel = el("span", "p3d-hud__exit-label", "EXIT");
        try {
            const door = el("span", "p3d-hud__exit-door");
            door.innerHTML =
                '<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 4h6v16h-6"></path><path d="M13 4 5 6v12l8 2z"></path><circle cx="10.5" cy="12" r="1" fill="currentColor" stroke="none"></circle></svg>';
            this.exitBtn.append(door, this.exitLabel);
        } catch { this.exitBtn.appendChild(this.exitLabel); }
        this.exitBtn.setAttribute?.("aria-label", "Exit match");
        this.exitBtn.addEventListener("click", () => this.openExitSheet());
        this.root.appendChild(this.exitBtn);
        // FinalMatch rotate control: asks for the other
        // presentation. Step424C: it emits a bare TOGGLE, not a
        // target computed from the viewport shape - the HUD
        // does not know which presentation is applied (it may
        // already be forced opposite the viewport, pillarbox /
        // letterbox, where a viewport-derived target named the
        // presentation already on screen and the tap did
        // nothing). main3d owns the applied orientation, flips
        // it through the preference path (forced branch +
        // persistence) and attempts the device lock there.
        this.rotateBtn = el("button", "p3d-hud__rotate");
        this.rotateBtn.type = "button";
        this.rotateBtn.setAttribute?.("aria-label",
            "Rotate the whole screen to the other orientation");
        try {
            this.rotateBtn.innerHTML =
                '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="13" height="8" rx="1.6"></rect><path d="M8 7.5A7 7 0 0 1 19.5 9"></path><path d="M20 5.4v3.8h-3.8"></path></svg>';
        } catch { this.rotateBtn.textContent = "⟳"; }
        this.rotateBtn.addEventListener("click", () => {
            if (typeof this.onRotate === "function") {
                this.onRotate();
            } else if (typeof document !== "undefined") {
                document.dispatchEvent?.(new CustomEvent(
                    "p3d:rotate", { detail: { toggle: true } }));
            }
        });
        this.root.appendChild(this.rotateBtn);
        this.phrasesBtn = el("button", "p3d-hud__phrases");
        try {
            this.phrasesBtn.innerHTML =
                '<svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16v11H9l-5 4z"></path></svg>';
        } catch { this.phrasesBtn.textContent = "Chat"; }
        this.phrasesBtn.type = "button";
        this.phrasesBtn.setAttribute?.("aria-label", "Phrases and emotes");
        // Step434B: quick chat is a menu popup; EmoteBar
        // keeps aria-expanded in sync as it opens/closes.
        this.phrasesBtn.setAttribute?.("aria-haspopup", "menu");
        this.phrasesBtn.setAttribute?.("aria-expanded", "false");
        this.phrasesBtn.addEventListener("click", () => {
            if (typeof this.onPhrases === "function") this.onPhrases();
            else if (typeof document !== "undefined") {
                document.dispatchEvent?.(new CustomEvent("p3d:phrases"));
            }
        });
        this.root.appendChild(this.phrasesBtn);
        if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
            document.addEventListener("keydown", (e) => {
                // Step435B: aria-modal Leave sheet let Tab walk
                // out to EXIT/power/spin/fine/SHOOT behind it
                // (probe-measured) - SHOOT was keyboard-firable
                // while deciding whether to leave. Trap Tab
                // between the sheet's two choices.
                // Step436B: trap Tab inside the game-over
                // card too (visible choices only).
                if (e.key === "Tab" &&
                    this.overEl?.classList?.contains(
                        "p3d-over--show") &&
                    !this.exitEl?.classList?.contains(
                        "p3d-over--show")) {
                    e.preventDefault?.();
                    const btns = [this.rematchBtn,
                        this.tryNextBtn, this.resetBtn]
                        .filter((b) => b &&
                            b.style?.display !== "none");
                    if (!btns.length) return;
                    const i = btns.indexOf(
                        document.activeElement);
                    const next = e.shiftKey
                        ? btns[(i <= 0 ? btns.length : i) - 1]
                        : btns[(i + 1) % btns.length];
                    next?.focus?.();
                    return;
                }
                if (e.key === "Tab" &&
                    this.exitEl?.classList?.contains(
                        "p3d-over--show")) {
                    e.preventDefault?.();
                    const btns = [this.exitStayBtn,
                        this.exitGoBtn].filter(Boolean);
                    const i = btns.indexOf(document.activeElement);
                    const next = e.shiftKey
                        ? btns[(i <= 0 ? btns.length : i) - 1]
                        : btns[(i + 1) % btns.length];
                    next?.focus?.();
                    return;
                }
                if (e.key === "Escape" &&
                    !this.root.classList.contains("p3d-hud--inactive")) {
                    // Step433B: Escape closes an open Leave
                    // sheet instead of re-opening it.
                    if (this.exitEl?.classList?.contains(
                        "p3d-over--show")) {
                        this.closeExitSheet();
                    } else if (this.overEl?.classList
                        ?.contains("p3d-over--show")) {
                        // Step436B: Escape after game over
                        // stacked Leave ("KEEP PLAYING") over
                        // the result card. The match is over;
                        // Escape does nothing here.
                    } else {
                        this.openExitSheet();
                    }
                }
            });
        }

        this.exitEl = el("div", "p3d-over p3d-exit");
        const card = el("div", "p3d-over__card");
        card.setAttribute?.("role", "dialog");
        card.setAttribute?.("aria-modal", "true");
        card.setAttribute?.("aria-label", "Exit match");
        this.exitTitleEl = el("div", "p3d-exit__title", EXIT_COPY.match.title);
        this.exitBodyEl = el("div", "p3d-exit__body", EXIT_COPY.match.body);
        card.appendChild(this.exitTitleEl);
        card.appendChild(this.exitBodyEl);
        this.exitStakeEl = el("div", "p3d-exit__stake", "");
        card.appendChild(this.exitStakeEl);
        // Step345 FinalLeave rows: server stake text only
        // (never an invented amount) + rating consequence.
        this.exitRowsEl = el("div", "p3d-exit__rows", "");
        card.appendChild(this.exitRowsEl);
        this.exitNoteEl = el("div", "p3d-exit__note",
            "Lost your connection instead? The table is " +
            "held for 120 seconds while you come back.");
        card.appendChild(this.exitNoteEl);

        // Step421F1: the leave sheet is only the leave
        // decision (FinalLeave). Sound/music/rules live in
        // Settings + the table sound button, not here - the
        // extra rows pushed both buttons off-screen in L.
        this.exitClockEl = el("div", "p3d-exit__clock",
            "Your shot clock keeps running while you decide.");
        card.appendChild(this.exitClockEl);
        this.pauseSwitches = {};
        const buttons = el("div", "p3d-over__buttons");
        const stay = el("button", "p3d-btn p3d-btn--secondary", "KEEP PLAYING");
        stay.type = "button";
        this.exitStayBtn = stay;
        stay.addEventListener("click", () => this.closeExitSheet());
        const go = el("button", "p3d-btn p3d-btn--danger", EXIT_COPY.match.go);
        go.type = "button";
        this.exitGoBtn = go;
        go.addEventListener("click", () => {
            this.closeExitSheet();
            if (this.onExit) this.onExit();
        });
        buttons.append(stay, go);
        card.appendChild(buttons);
        // Step444B: backdrop tap did nothing and dropped
        // focus to BODY (probe P+L); it is the safe
        // choice, same as KEEP PLAYING/Escape. Card
        // clicks (target inside) never dismiss.
        this.exitEl.addEventListener("click", (event) => {
            if (event && event.target === this.exitEl &&
                this.exitEl.classList?.contains(
                    "p3d-over--show")) {
                this.closeExitSheet();
            }
        });
        this.exitEl.appendChild(card);
        this.root.appendChild(this.exitEl);

    }

    /**
     * ---- PRACTICE AGAINST THE COMPUTER (2026-12-07) ----
     *
     * A free game on this device. The result offers PLAY AGAIN and
     * LOBBY, the exit sheet says leaving costs nothing, the winner
     * line reads YOU WIN or COMPUTER WINS, and the turn line names
     * the computer. Null puts every word back for a real match.
     *
     * @param {{computerSeat: number, onLeave: Function}|null} info
     */
    setPracticeMode(info) {

        this._practice = info && typeof info === "object" ? info : null;

        if (!this.available) {
            return;
        }

        const on = Boolean(this._practice);
        const copy = on ? EXIT_COPY.practice : EXIT_COPY.match;
        this.root?.classList?.toggle("p3d-hud--practice", on);
        if (on && !this.practiceTagEl) {
            this.practiceTagEl = el("div", "p3d-practice-tag", "");
            this.root.appendChild(this.practiceTagEl);
        }
        if (this.practiceTagEl) {
            this.practiceTagEl.textContent = on ? (info.label || "PRACTICE") : "";
            this.practiceTagEl.style.display = on ? "block" : "none";
        }
        if (this.exitBtn) this.exitBtn.style.display = on ? "inline-flex" : "";

        this.rematchBtn.textContent = on ? "PLAY AGAIN" : "REMATCH";
        this.resetBtn.textContent = on ? "HOME" : "RESET";

        if (this.exitTitleEl) this.exitTitleEl.textContent = copy.title;
        if (this.exitBodyEl) this.exitBodyEl.textContent = copy.body;

        if (this.exitGoBtn) {
            this.exitGoBtn.textContent = copy.go;
            this.exitGoBtn.classList?.toggle("p3d-btn--danger", !on);
        }
        if (!on) this._paintExitRows();

        // Nothing is at stake in practice.
        if (on && this.exitStakeEl) {
            this.exitStakeEl.textContent = "";
        }

        this.exitBtn?.setAttribute?.("aria-label", on ? "Leave practice" : "Exit match");

        // The memoised lines redraw in the new words.
        if (this._cache) {
            delete this._cache.winner;
            delete this._cache.matchLine;
        }

    }

    /** True during a practice game against the computer. */
    get practice() {
        return Boolean(this._practice);
    }

    /**
     * WATCHING a friend's match (2026-12-08). The exit sheet stops
     * talking about a forfeit - a watcher has nothing to forfeit -
     * and the root carries a class the stylesheet uses to put the
     * controls away. Turning it off restores the match's words.
     *
     * @param {boolean} on
     */
    setWatchMode(on) {

        this._watching = on === true;

        if (!this.available) {
            return;
        }

        const copy = this._watching ? EXIT_COPY.watch : EXIT_COPY.match;

        if (this.exitTitleEl) this.exitTitleEl.textContent = copy.title;
        if (this.exitBodyEl) this.exitBodyEl.textContent = copy.body;

        if (this.exitGoBtn) {
            this.exitGoBtn.textContent = copy.go;
            this.exitGoBtn.classList?.toggle("p3d-btn--danger", !this._watching);
        }
        if (!this._watching) this._paintExitRows();

        if (this.exitStayBtn) {
            this.exitStayBtn.textContent = this._watching
                ? "KEEP WATCHING"
                : "KEEP PLAYING";
        }

        if (this._watching && this.exitStakeEl) {
            this.exitStakeEl.textContent = "";
        }

        this.exitBtn?.setAttribute?.(
            "aria-label", this._watching ? "Stop watching" : "Exit match");
        // Design word for a spectator is LEAVE, not EXIT.
        if (this.exitLabel) {
            this.exitLabel.textContent = this._watching
                ? "LEAVE" : "EXIT";
        } else if (this.exitBtn) {
            this.exitBtn.textContent = this._watching
                ? "LEAVE" : "EXIT";
        }

        this.root?.classList?.toggle("p3d-hud--watching", this._watching);

        if (!this._watching) {
            this._watcherCount = 0;
            this._broadcastDelaySeconds = 0;
        }

        this._renderSpectator();

    }

    /** Big ball numbers on the HUD ball rows (FeedbackSpec
     *  readability). No settings pref backs this yet - the
     *  Settings row stays SOON until one does. */
    setBigBallNumbers(on) {
        this.root?.classList?.toggle(
            "p3d-hud--big-balls", on === true);
    }

    /** True while this client is only watching the table. */
    get watching() {
        return this._watching === true;
    }

    /** Shows the confirm sheet. `stakeText` names what is at risk. */
    /**
     * Wave 26 integration: the app's real settings prefs for
     * the pause switches ({sound, onSound, ...}). A switch
     * with no callback stays disabled - music/long-press have
     * no preference behind them yet and say so.
     */
    setPauseOptions(options) {
        // Kept for the app wiring: the leave sheet no longer
        // carries pause switches (Step421F1), so this only
        // remembers the prefs object.
        this.pauseOptions = options || null;
    }

    /** Step421F1 FinalLeave rows: entry, opponent gets
     *  (real 1v1 prize from matchInfoFor - pot less fee),
     *  rating. Amounts only from the server-stated entry;
     *  nothing is invented when they are unknown. */
    _paintExitRows() {
        if (!this.exitRowsEl) return;
        const real = !this._practice && !this._watching;
        this.exitRowsEl.style.display = real ? "" : "none";
        if (this.exitNoteEl) {
            this.exitNoteEl.style.display = real ? "" : "none";
        }
        if (this.exitClockEl) {
            this.exitClockEl.style.display = real ? "" : "none";
        }
        if (!real) return;
        const info = this._matchInfo || {};
        const stake = this.exitStakeEl
            ? this.exitStakeEl.textContent.trim() : "";
        const entry = info.entryText
            ? `${info.entryText}, not returned` : stake;
        const opp = this._exitOpponentName || "";
        if (this.exitBodyEl) {
            this.exitBodyEl.textContent = opp
                ? `Leaving gives the match to ${opp}.`
                : EXIT_COPY.match.body;
        }
        const rows = [];
        if (entry) rows.push(["Your entry", entry]);
        if (info.opponentGetsText) {
            rows.push([opp ? `${opp} gets` : "Opponent gets",
                info.opponentGetsText]);
        }
        rows.push(["Your rating", info.rated === false
            ? "Stays as it is" : "Drops, as for a loss"]);
        this.exitRowsEl.replaceChildren(...rows.map(
            ([label, value]) => {
                const row = el("div", "p3d-exit__row");
                row.append(el("span", null, label),
                    el("b", null, value));
                return row;
            }));
        if (stake && this.exitStakeEl) {
            this.exitStakeEl.style.display = "none";
        }
        // LEAVE AND LOSE <entry> (design); bare words when
        // the entry is not known - never a guessed amount.
        if (this.exitGoBtn) {
            const m = /([\d,]+(?:\.\d+)?)\s*USDT/i
                .exec(entry || "");
            const amt = m
                ? m[1].replace(/\.0+$/, "")
                    .replace(/(\.\d*?)0+$/, "$1")
                : null;
            this.exitGoBtn.textContent = amt
                ? `LEAVE AND LOSE ${amt} USDT`
                : EXIT_COPY.match.go;
        }
    }

    openExitSheet(stakeText = null) {
        if (!this.exitEl) return;
        // The match is decided: there is nothing left to forfeit,
        // and the result is on its way.
        if (this._overAt !== null && this._matchTable &&
            !this._practice) return;
        // A watcher has no stake to be reminded of.
        if (stakeText !== null && !this._watching) this.exitStakeEl.textContent = stakeText;
        this._paintExitRows();
        this.exitEl.classList?.add("p3d-over--show");
        // Step433B: dialog takes focus on the safe choice;
        // it used to stay on EXIT behind the sheet. Deferred
        // a tick: the sheet is visibility:hidden until the
        // --show transition starts, and a synchronous focus()
        // into a hidden subtree is dropped (probe-measured).
        const focusStay = () => {
            try {
                if (this.exitEl?.classList?.contains(
                    "p3d-over--show")) {
                    this.exitStayBtn?.focus?.();
                }
            } catch { /* stub */ }
        };
        if (typeof setTimeout === "function") {
            // Step435B: one 60ms attempt landed while the
            // sheet was still visibility:hidden in the
            // harness mount and focus stayed on BODY for
            // good (probe-measured). Retry until focus is
            // inside the sheet, without stealing it back
            // once the player has tabbed within it.
            for (const ms of [60, 200, 400]) {
                const t = setTimeout(() => {
                    try {
                        if (!this.exitEl?.contains?.(
                            document.activeElement)) {
                            focusStay();
                        }
                    } catch { focusStay(); }
                }, ms);
                if (t && typeof t.unref === "function") t.unref();
            }
        } else {
            focusStay();
        }
    }

    closeExitSheet() {
        if (!this.exitEl) return;
        const wasShown = this.exitEl.classList?.contains(
            "p3d-over--show");
        this.exitEl.classList?.remove("p3d-over--show");
        // Step433B: hand focus back to EXIT when it was
        // inside the sheet, so keyboard play resumes there.
        try {
            const active = typeof document !== "undefined"
                ? document.activeElement : null;
            // Step444B: backdrop dismissal leaves focus
            // on BODY; hand it back to EXIT like the
            // inside-sheet path, without stealing focus
            // from any other live control.
            if (wasShown && active &&
                (this.exitEl.contains?.(active) ||
                    active === document.body)) {
                this.exitBtn?.focus?.();
            }
        } catch { /* stub */ }
    }

    /** Names the stake on the confirm sheet, e.g. "Stake at risk: 5 USDT". */
    setExitStake(text) {
        if (this.exitStakeEl) this.exitStakeEl.textContent = text || "";
        this._paintExitRows();
    }

    _buildKeys() {

        const keys = el("div", "p3d-hud__keys");

        keys.innerHTML =
            "1 3D &nbsp; 2 top-down &nbsp; B break &nbsp; " +
            "C cue &nbsp; P physics &nbsp; G game";

        this.root.appendChild(keys);

    }

    // --------------------------------------------------------
    // Update
    // --------------------------------------------------------

    _set(key, value, apply) {

        if (this._cache[key] === value) {
            return;
        }

        this._cache[key] = value;

        apply(value);

    }

    /**
     * @param {object} model - from buildHudModel()
     * @param {object} [extra] - cameraMode, etc.
     */
    /**
     * Connection state for a network match.
     *
     * Deliberately a separate element from the shot banner: the
     * banner is keyed on shot number and cleared by the next
     * render, and "you cannot shoot, the connection is gone" must
     * not disappear on a timer.
     *
     * @param {"CONNECTED"|"RECONNECTING"|"DISCONNECTED"|"OFFLINE"} state
     */
    /**
     * Whether a match is actually on the table (CP272).
     *
     * ---- WHY THIS IS A SETTER AND NOT A GUESS ----
     *
     * The HUD used to render from page load, so a signed-out
     * visitor saw two player cards, a turn indicator and a ball
     * panel over the LOGIN card - a match that did not exist.
     *
     * It cannot decide this for itself: "is there a match" is a
     * VIEW question, and main3d already answers it once, from
     * viewState, to gate the render loop. This is fed from that
     * same answer rather than from a second state machine, and
     * the HUD makes no inference from page load.
     *
     * @param {boolean} active - true only for VIEW.MATCH
     */
    setActive(active) {

        if (!this.available || !this.root) {
            return;
        }

        this.root.classList.toggle(
            "p3d-hud--inactive", active !== true);

    }

    setConnectionState(state) {

        if (!this.available) {
            return;
        }

        if (!this.connectionEl) {

            this.connectionEl = el("div", "p3d-connection");
            this.connectionEl.setAttribute?.("role", "alert");
            const glyph = el("span",
                "p3d-connection__glyph", "⌁");
            glyph.setAttribute?.("aria-hidden", "true");
            const words = el("span", null);
            this.connectionTitleEl = el("span",
                "p3d-connection__title", "");
            this.connectionSubEl = el("span",
                "p3d-connection__sub", "");
            words.append(this.connectionTitleEl,
                this.connectionSubEl);
            this.connectionEl.append(glyph, words);

            this.root.appendChild(this.connectionEl);

        }

        // Offline preview is not a fault condition - show nothing.
        const hidden =
            state === "CONNECTED" || state === "OFFLINE" || !state;

        this.connectionEl.style.display = hidden ? "none" : "flex";

        if (hidden) {
            return;
        }

        // Prototype match-reconnect words; the safe-area top
        // inset lives in the stylesheet rule now (CP170).
        this.connectionTitleEl.textContent =
            state === "RECONNECTING"
                ? "Reconnecting you"
                : "Connection lost";
        this.connectionSubEl.textContent =
            (state === "RECONNECTING"
                ? "RECONNECTING" : "NETWORK DISCONNECTED") +
            " - shooting disabled until you are back.";

    }

    render(model, extra = {}) {

        if (!this.available) {
            return;
        }

        this._noteOver(model);
        this._notePotted(model);
        this._renderPlayers(model);
        this._renderMobileBallPanel(model);
        this._renderCardChips(model);
        this._renderStrip(model);
        this._renderMatchLine(model);
        this._renderTurnClock(model);
        this._renderBanner(model);
        this._renderGroupCall(model);
        this._renderGameOver(model);

    }

    _renderPlayers(model) {

        // Step421F1: who leaving hands the match to (masked
        // first3+###, as everywhere in-match). A disclosed House
        // Computer seat keeps its clear label.
        const exitName = model.localSeat === 1
            ? model.player2Name : model.player1Name;
        const exitIsHouseBot = model.localSeat === 1
            ? model.player2HouseBot === true
            : model.player1HouseBot === true;
        this._exitOpponentName = Number.isInteger(model.localSeat)
            ? (exitIsHouseBot ? (exitName || "") : maskUsername(exitName))
            : "";
        const data = [
            {
                group: model.player1Group,
                label: model.player1GroupLabel,
                remaining: model.player1Remaining,
                eight: model.player1EightAvailable,
                name: model.player1Name
            },
            {
                group: model.player2Group,
                label: model.player2GroupLabel,
                remaining: model.player2Remaining,
                eight: model.player2EightAvailable,
                name: model.player2Name
            }
        ];

        this.panels.forEach((panel, index) => {

            const d = data[index];
            const id = index + 1;

            const active =
                model.currentPlayer === id && !model.gameOver;

            this._set(`active${id}`, active, (v) => {
                panel.panel.classList.toggle(
                    "p3d-player--active", v
                );
            });

            // ---- WHOSE TURN, SAID CORRECTLY (CP269) ----
            //
            // The label used to read "YOUR TURN" on whichever
            // seat was active, so on the opponent's turn the
            // game told you it was your turn over THEIR panel.
            // The highlight was right and the words were wrong.
            //
            // model.localSeat is the authoritative answer, taken
            // from the server's seat map and the authenticated
            // user id. When it is null - offline, or a hot-seat
            // game where both seats are the same person - the
            // original wording is kept, because there "your
            // turn" is true of whichever seat is active.
            this._set(`turnLabel${id}`,
                this._watching
                    ? (active ? "SHOOTING" : "WAITING")
                    : Number.isInteger(model.localSeat)
                    ? (model.localSeat === id
                        ? "YOUR TURN"
                        : "THEIR TURN")
                    : "YOUR TURN",
                (v) => { panel.turn.textContent = v; });

            this._set(`name${id}`,
                Number.isInteger(model.localSeat) &&
                    model.localSeat === id && d.name
                    ? `You\u0001${d.name}` : d.name, (v) => {
                if (v) {
                    // Step455A: own card reads "You" (design);
                    // the username stays for screen readers.
                    const [shown, real] = String(v).split("\u0001");
                    panel.name.textContent = shown;
                    panel.name.title = real || shown;
                    panel.panel.setAttribute?.("aria-label",
                        real || shown);
                    v = real || shown;
                    // Spec: default avatar is a lettered disc.
                    if (panel.avatar.firstChild &&
                        /^(P[12]|[A-Za-z])$/.test(
                            String(panel.avatar.firstChild.textContent || "").trim())) {
                        panel.avatar.firstChild.textContent =
                            v.trim().charAt(0).toUpperCase();
                    }
                }
            });

            this._set(`group${id}`, d.label, (v) => {
                panel.groupText.textContent =
                    v === "SOLIDS" ? "SOLIDS 1–7"
                    : v === "STRIPES" ? "STRIPES 9–15"
                    : v;
            });

            this._set(`dot${id}`, d.group, (v) => {

                panel.dot.className =
                    "p3d-dot p3d-dot--" +
                    (v === GROUP.SOLIDS
                        ? "solid"
                        : v === GROUP.STRIPES
                            ? "stripe"
                            : "none");

            });

            this._set(`balls${id}`, d.remaining, (v) => {

                panel.balls.textContent =
                    v === null
                        ? ""
                        : `${v} BALL${v === 1 ? "" : "S"}`;

            });

            this._set(`eight${id}`, d.eight, (v) => {

                panel.eight.textContent = v
                    ? "8-BALL AVAILABLE"
                    : "8-BALL LOCKED";

                panel.eight.classList.toggle(
                    "p3d-player__eight--ready", v
                );

            });

        });

    }

    /**
     * Draws the turn countdown.
     *
     * ---- THIS METHOD DECIDES NOTHING ----
     *
     * It does not compute time, compare clocks, round, or judge
     * when a turn has expired. Every one of those belongs to the
     * server, via TurnClock. This reads a resolved number and a
     * phase and turns them into pixels - which is the only reason
     * it is safe for it to run on every animation frame.
     *
     * The three states are distinguished exactly as the server
     * states them, and the null case is FIRST, deliberately: no
     * clock is the common case (offline play, friendly games,
     * finished games) and it must be impossible to fall through
     * into showing one.
     */
    _renderTurnClock(model) {

        const seconds = model.turnSecondsLeft;

        const running = model.turnPhase !== null
            && typeof seconds === "number";

        // Memoized on everything that can change the drawing, so
        // a 60fps render loop writes to the DOM roughly once a
        // second instead of sixty times.
        const windowSeconds = model.turnWindowSeconds;

        if (this.pauseClockEl &&
            typeof windowSeconds === "number" &&
            windowSeconds > 0) {
            const text = `${windowSeconds} seconds`;
            if (this.pauseClockEl.textContent !== text) {
                this.pauseClockEl.textContent = text;
            }
        }

        const key = running
            ? `${seconds}|${model.turnPhase}|${windowSeconds}`
            : "off";

        // ---- THE LAST FIVE SECONDS ARE HEARD (2026-12-08) ----
        // One call per second from 5 down to 1, and only on the
        // local player's own clock: it is their time running out.
        // The HUD only reports the second; whoever owns the sound
        // decides what to play (main3d hands it to the sound
        // engine, so mute rules it).
        const ticking = running && model.localIsCurrent === true &&
            !model.gameOver && seconds >= 1 && seconds <= CLOCK_TICK_FROM;

        if (ticking && this._lastTick !== seconds) {

            this._lastTick = seconds;

            if (typeof this.onClockTick === "function") {
                try {
                    this.onClockTick(seconds);
                } catch {
                    // a sound is never worth a frame
                }
            }

        } else if (!ticking) {
            this._lastTick = null;
        }

        this._set("turnclock", key, () => {

            if (!running) {
                this.turnClockValue.textContent = "—";
                this.turnClockEl.style.setProperty?.("--left", "0%");
                return;
            }

            this.turnClockEl.style.display = "";

            this.turnClockValue.textContent = `${seconds}`;

            // The ring's lit share (ARENA board: a lime arc that
            // runs down). Unknown window: a full ring.
            const left = typeof windowSeconds === "number" &&
                windowSeconds > 0
                ? Math.max(0, Math.min(1, seconds / windowSeconds))
                : 1;

            this.turnClockEl.style.setProperty?.(
                "--left", `${Math.round(left * 100)}%`);

            // A first turn is not the player dawdling - it is
            // their opponent's client still loading, or their
            // own. Saying "TURN" there would blame somebody for
            // a download.
            this.turnClockLabel.textContent =
                model.turnPhase === TURN_PHASE.FIRST
                    ? "TO START"
                    : "TO SHOOT";

            // Urgency is a display threshold, NOT a rule. It
            // changes nothing about when the server acts.
            this.turnClockEl.classList.toggle(
                "p3d-turnclock--urgent",
                seconds <= SHOT_CLOCK_WARNING_SECONDS
            );

        });

        // ---- THE TEN-SECOND WARNING (WS6) ----
        // One call per turn, the first frame the clock reads at
        // or under SHOT_CLOCK_WARNING_SECONDS, on the local
        // player's own clock only. Whoever owns the sound
        // decides what to play (main3d hands it to the sound
        // engine, so mute rules it) - the HUD only reports the
        // crossing. Keyed on the shot count, which is what
        // changes when the turn does.
        //
        // This sits AFTER the _set("turnclock") above on
        // purpose: ClockTickTest slices the five-second tick
        // block out of this file and runs it on its own, and
        // that slice ends at the _set call - anything between
        // the tick block and the _set would run inside the
        // test's sandbox, where the imported constant does not
        // exist.
        const warning = running && model.localIsCurrent === true &&
            !model.gameOver &&
            seconds <= SHOT_CLOCK_WARNING_SECONDS;

        if (warning && this._warningFor !== model.shotCount) {

            this._warningFor = model.shotCount;

            if (typeof this.onClockWarning === "function") {
                try {
                    this.onClockWarning(seconds);
                } catch {
                    // a sound is never worth a frame
                }
            }

        } else if (!running) {
            this._warningFor = null;
        }

    }

    _renderStrip(model) {

        // Priority: network wait, placement prompt, break, open
        // table.
        //
        // ---- CP530E: WHY THE WAIT COMES FIRST ----
        //
        // The other three describe what the player may DO. A wait
        // describes why they cannot do anything yet, so it has to
        // outrank them: "BALL IN HAND" next to a frozen table, with
        // no explanation that the server has not answered, reads as
        // a broken game rather than a slow one.
        //
        // It is also the only one of the four that is transient by
        // nature and cleared by an event rather than by a rule, so
        // leaving it lower in the ladder would let a stale
        // placement prompt mask it.
        let text = "";
        let hint = "";
        let bad = false;

        if (model.waitingText) {

            text = "WAITING";

            hint = model.waitingText;

            // Not `bad`. A wait is not a fault, and colouring it
            // like one teaches players to distrust the screen
            // during normal play - the same reason FEEDBACK gives
            // WAITING_RESULT the BUSY tone rather than WARN.
            bad = false;

        } else if (model.ballInHand) {

            text = "BALL IN HAND";

            // Which gesture places it, for the hand on the screen
            // (2026-12-07): phones had no way to know.
            hint = !model.placementValid
                ? "Cannot place here"
                : model.touch
                    ? "Drag the cue ball, let go to place it"
                    : "Click to place the cue ball";

            bad = !model.placementValid;

            // Step488: seat-aware - on the opponent's placement
            // this screen places nothing, so it gets neither
            // the drag instruction nor the red invalid colour
            // for a preview it does not own.
            if (model.placementMine === false) {
                hint = "Opponent places the cue ball";
                bad = false;
            }

            // A watcher places nothing (2026-12-08): say whose it
            // is to place, and never colour it as a fault.
            if (this._watching) {
                hint = "The shooter places the cue ball";
                bad = false;
            }

        } else if (model.aimHeld) {

            // The cue stopped following the mouse: say why, and how
            // to get it back (2027-01-01).
            text = "AIM HELD";
            hint = "Click the table to aim again";

        } else if (model.isBreak) {

            text = "BREAK";

            // The cue ball may be moved behind the line first
            // (2026-12-08); say how, to the player who may.
            if (model.breakPlacement) {
                hint = model.touch
                    ? "Drag the cue ball to move it, or just break"
                    : "Click the cue ball to move it, or just break";
            }

        }
        // No OPEN TABLE strip - both profile cards already
        // say it, with each side's pocketed balls (Step460A).

        // The cue ball was placed after a foul and may still be
        // moved until the shot (2026-12-08): say so where nothing
        // more pressing is being said.
        if (model.breakPlacement && !model.isBreak && hint === "" &&
            text === "") {
            text = text || "CUE BALL";
            hint = model.touch
                ? "Drag the cue ball to move it again"
                : "Click the cue ball to move it again";
        }

        const waiting = model.waitingText
            ? model.waitingProgress : undefined;
        const key = `${text}|${hint}|${bad}|${waiting}`;

        this._stripState = { text, hint, bad, waiting };

        this._set("strip", key, () => {

            this.stripText.textContent = text;
            this.stripHint.textContent = hint;

            this.stripEl.classList.toggle(
                "p3d-strip--show",
                text !== ""
            );

            // A relevant strip message takes the centre slot;
            // the heading returns when it clears (Step460A).
            if (this.root && this.root.classList) {
                this.root.classList.toggle(
                    "p3d-hud--strip-show", text !== "");
            }

            this.stripEl.classList.toggle("p3d-strip--bad", bad);

            // WS6: ball in hand pulses, so the frozen table
            // cannot be mistaken for a broken one.
            this.stripEl.classList.toggle(
                "p3d-strip--ballinhand",
                text === "BALL IN HAND"
            );

            this._paintWaitbar(this.stripWaitbar, waiting);

        });

    }

    /** Shows/hides one waiting progress bar (strip or match line). */
    _paintWaitbar(bar, waiting) {

        if (!bar) {
            return;
        }

        const show = waiting !== undefined;
        const determinate = typeof waiting === "number";

        bar.classList.toggle("p3d-waitbar--show", show);
        bar.classList.toggle(
            "p3d-waitbar--determinate", show && determinate);

        if (show && determinate &&
            bar.style && typeof bar.style.setProperty === "function") {
            bar.style.setProperty("--p", String(waiting));
        }

    }

    /** Step420B issue 11: full | small | off celebrations. */
    setCelebrationMode(mode) {
        this._celebrationMode =
            mode === "small" || mode === "off" ? mode : "full";
    }

    /**
     * ---- A MATCH HAS A RESULT PAGE OF ITS OWN ----
     *
     * True at the table of a match against somebody, or one that is
     * watched: main3d opens the result page after the stay, so the
     * card here never comes up. False for practice, whose card is
     * the result. Called when a match starts, so whatever the rules
     * still say then is the end of the game before.
     *
     * @param {boolean} on
     */
    setMatchTable(on) {

        this._matchTable = on === true;
        this._overAt = null;
        this._overIsOld = true;
        this._overWhy = null;
        this._overTold = false;

        this.root?.classList?.toggle("p3d-hud--over", false);

    }

    /**
     * The result has come up over this table - the card of a watched
     * match does - so the big words make way for it.
     */
    endIsToldElsewhere() {
        this._overTold = true;
    }

    /** Why the match ended when no shot ended it, in a few words. */
    setOverReason(text) {
        this._overWhy = typeof text === "string" && text ? text : null;
    }

    /** Notes the moment a game ends, and the moment a new one runs. */
    _noteOver(model) {

        if (!model.gameOver) {

            this._overIsOld = false;

            if (this._overAt !== null) {
                this._overAt = null;
                this._overWhy = null;
                this._overTold = false;
                this.root.classList.toggle("p3d-hud--over", false);
            }

            return;

        }

        if (this._overAt !== null || this._overIsOld) {
            return;
        }

        this._overAt = Date.now();

        // Someone may have been asking "leave this match?".
        this.closeExitSheet();

        this.root.classList.toggle("p3d-hud--over",
            this._matchTable && !this._practice);

        if (typeof this.onOver === "function") {
            this.onOver({ won: this._localWon(model) });
        }

    }

    /** Did the player at this screen win? null: only watching. */
    _localWon(model) {

        if (!Number.isInteger(model.winner)) {
            return null;
        }

        if (this._practice) {
            return model.winner !== this._practice.computerSeat;
        }

        return Number.isInteger(model.localSeat)
            ? model.winner === model.localSeat : null;

    }

    /** Is the card up? Only after the table has been looked at. */
    _cardIsUp(model) {

        return Boolean(model.gameOver) && this._overAt !== null &&
            (Boolean(this._practice) || !this._matchTable) &&
            Date.now() - this._overAt >= this.stayMs;

    }

    /** The big words over the table between the last shot and the
     *  result, or null. */
    _endMessage(model) {

        if (this._overAt === null || this._overTold ||
            this._cardIsUp(model)) {
            return null;
        }

        const won = this._localWon(model);

        return {
            title: won ? "YOU WON" : this._winnerLine(model),
            detail: this._overWhy || (model.foul
                ? `${won ? "Opponent's foul" : "Foul"}: ${model.foulLabel}`
                : (model.lastShotPotted.includes(8)
                    ? "8-BALL POCKETED" : "Match over")),
            tone: won === false ? "neutral" : "good",
            level: won ? 4 : 0,
            key: "over",
            // Until the result takes its place.
            ms: 600_000
        };

    }

    _renderBanner(model) {

        let message = buildShotMessage(model);

        // Off suppresses only the celebration (good pot);
        // foul / timeout / missed information still shows.
        if (message && this._celebrationMode === "off" &&
            message.tone === "good" &&
            (message.level || 0) >= 1) {
            message = null;
        }

        // Who won is no celebration: it is said in every setting.
        message = this._endMessage(model) || message;

        // The words of a finished game go with it: the card is up,
        // or a new game has started.
        if (this._bannerKey === "over" && !(message &&
            message.key === "over")) {
            this._bannerKey = null;
            this._bannerUntil = 0;
            this.bannerEl.classList.remove("p3d-banner--show");
        }

        // Key on the shot number so the same message on a later
        // shot re-triggers rather than being swallowed.
        // A message may name its own key (a timeout carries a
        // sequence number, so two timeouts in a row - same title,
        // same wording - each still show). Otherwise it is keyed
        // on the shot, as before.
        const key = message
            ? (message.key ||
                `${model.shotCount}:${message.title}:${message.detail}`)
            : null;

        if (key && key !== this._bannerKey) {

            this._bannerKey = key;
            // A message may ask to stay up longer (a timeout: the
            // player may have looked away - that is why it happened).
            this._bannerUntil = Date.now() +
                (Number.isFinite(message.ms) ? message.ms : BANNER_MS);

            this.bannerTitle.textContent = message.title;
            this.bannerDetail.textContent = message.detail || "";

            this.bannerEl.className =
                `p3d-banner p3d-banner--show ` +
                `p3d-banner--${message.tone} ` +
                `p3d-banner--level${message.level || 0}` +
                (message.key === "over" ? " p3d-banner--over" +
                    (message.title.length > 13
                        ? " p3d-banner--long" : "") : "") +
                (this._celebrationMode === "small" &&
                    message.tone === "good" &&
                    message.key !== "over"
                    ? " p3d-banner--small" : "");

        }

        // Fade out once the window has passed. Never blocks play.
        if (
            this._bannerUntil &&
            Date.now() > this._bannerUntil
        ) {

            this._bannerUntil = 0;

            this.bannerEl.classList.remove("p3d-banner--show");

        }

    }

    /** Who won, in words: for the banner and for the card. */
    _winnerLine(model) {

        // In practice the line is about the person and the
        // computer, not two names: "YOU WIN" reads better than the
        // player's own name followed by WINS.
        const practice = this._practice;

        return practice && Number.isInteger(model.winner)
            ? (model.winner === practice.computerSeat
                ? (practice.discloseComputer === false
                    ? (model.winnerName
                        ? `${model.winnerName.toUpperCase()} WINS`
                        : "OPPONENT WINS")
                    : "COMPUTER WINS")
                : "YOU WON")
            : (model.winnerName ? `${model.winnerName.toUpperCase()} WINS` : "GAME OVER");

    }

    _renderGameOver(model) {

        // The card comes after the table has been looked at, and
        // not at all where the result has a page of its own.
        this._set("over", model.gameOver &&
            this._cardIsUp(model), (v) => {

            this.overEl.classList.toggle("p3d-over--show", v);

            // Step436B: focus the first result choice when
            // the card appears (retry like Leave: the sheet
            // is visibility:hidden until --show lands, and
            // never steal focus already inside the card).
            if (v && typeof setTimeout === "function") {
                for (const ms of [60, 200, 400]) {
                    const t = setTimeout(() => {
                        try {
                            if (this.overEl?.classList
                                    ?.contains(
                                        "p3d-over--show") &&
                                !this.overEl.contains?.(
                                    document.activeElement)) {
                                this.rematchBtn?.focus?.();
                            }
                        } catch { /* stub */ }
                    }, ms);
                    if (t && typeof t.unref === "function") {
                        t.unref();
                    }
                }
            }

        });

        if (!model.gameOver) {
            return;
        }

        const practice = this._practice;

        this._set("winner", this._winnerLine(model), (v) => {

            this.overWinner.textContent = v;

        });

        // Step345 FinalFreeResult: practice/bot free card.
        // MODEL is named only where practice discloses it;
        // a bot match never names the model (decision 9).
        const free = Boolean(practice);
        this.overEl.classList.toggle("p3d-over--free", free);
        if (this.overEyebrow) {
            this.overEyebrow.style.display = free ? "" : "none";
            this.overEyebrow.textContent = free
                ? (practice.discloseComputer === false
                    ? "FREE GAME"
                    : `FREE PRACTICE · ${(practice.label ||
                        "COMPUTER").replace(/^PRACTICE · /, "")}`)
                : "";
        }
        if (this.overRows) {
            this.overRows.style.display = free ? "" : "none";
            if (free) {
                this.overRows.replaceChildren(
                    ...[["USDT", "None in, none out"],
                        ["Rating", "No change"]].map(
                        ([label, value]) => {
                            const row = el("div",
                                "p3d-over__row");
                            row.append(el("span", null, label),
                                el("b", null, value));
                            return row;
                        }));
            }
        }

        // Step355C: practice subline names the level the
        // MODEL label already carries (Medium/Hard/Easy);
        // a foul still says so. TRY THE NEXT LEVEL shows
        // only on a win when PracticeMatch wired a next
        // tier - never a dead button.
        // Step456A: keep the level label verbatim - the
        // strongest level is exactly "Human Model", and
        // lower-casing would print "Human model".
        const levelWord = practice
            ? String(practice.label || "")
                .replace(/^PRACTICE · /, "")
                .replace(/^MODEL /, "")
            : "";
        const youWon = practice &&
            Number.isInteger(model.winner) &&
            model.winner !== practice.computerSeat;
        this.overReason.textContent = model.foul
            ? `8-ball lost: ${model.foulLabel}`
            : practice && practice.discloseComputer !== false
                ? (youWon
                    ? `You beat the computer on ${levelWord}.`
                    : `The computer beat you on ${levelWord}.`)
                : "8-BALL POCKETED";
        if (this.tryNextBtn) {
            const showTry = Boolean(free && youWon &&
                practice.nextLevelLabel &&
                typeof practice.onTryNext === "function");
            this.tryNextBtn.style.display = showTry
                ? "" : "none";
            if (showTry) {
                this.tryNextBtn.textContent =
                    `TRY THE ${practice.nextLevelLabel} LEVEL`;
            }
        }

    }

    dispose() {

        if (!this.available) {
            return;
        }

        this.root.remove();

    }

}

// ============================================================
// ARENA THEME - THE DESIGN APPLIED OVER THE SHIPPING VIEWS
// ============================================================
//
// arenaTokens.js declares the palette; this sheet USES it. Every
// view in src/game3d/ui still builds the same DOM with the same
// `p3d-*` class names and injects its own legacy sheet, so no view
// logic changes here. This sheet restyles those classes to the
// Arena design (near-black ground, lime actions, gold for USDT,
// Barlow Condensed display type) and nothing else.
//
// ---- HOW IT WINS ----
//
// Views inject their sheets lazily, on first render, so a sheet
// injected at boot would be overridden by equal-specificity rules
// appended later. ensureArenaTheme() therefore keeps its <style>
// LAST in <head>: it moves itself to the end whenever another
// sheet lands after it (a MutationObserver on <head>). Source order
// then decides, and no rule here needs !important.
//
// ---- WHAT IT DOES NOT DO ----
//
// It does not rename, remove or add a class, does not touch any
// view's DOM, and declares no network resource. Fonts arrive from
// the @fontsource packages imported in main3d.js (self-hosted,
// bundled by Vite); if those imports are absent the token font
// stacks fall back to system faces exactly as arenaTokens.js says.

import { ensureArenaTokens } from "./arenaTokens.js";

export const ARENA_THEME_STYLE_ID = "arena-theme";

const LIME = "var(--arena-lime, #C6FF5A)";
const LIME2 = "var(--arena-lime-2, #9BE22D)";
const LIME3 = "var(--arena-lime-3, #78B81C)";
const GOLD = "var(--arena-gold, #F7D250)";
const GOLD2 = "var(--arena-gold-2, #F2C14E)";
const BG = "var(--arena-bg, #050605)";
const CARD1 = "var(--arena-card-1, #0B0E0A)";
const CARD2 = "var(--arena-card-2, #0F130E)";
const TEXT = "var(--arena-text, #EDEFE8)";
const DISPLAY = "var(--arena-font-display)";
const BODY = "var(--arena-font-body)";
const MONO = "var(--arena-font-mono)";

export const ARENA_THEME_CSS = `
/* ============ ground, type, shared ============ */
html, body { background: ${BG}; }
body { color: ${TEXT}; font-family: ${BODY}; }

.p3d-btn {
    font: 800 clamp(13px, 1vw, 15px)/1 ${DISPLAY};
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #0B0F05;
    background: linear-gradient(180deg, ${LIME} 0%, ${LIME2} 100%);
    border: 1px solid rgba(198, 255, 90, 0.55);
    border-radius: var(--arena-radius-2, 12px);
    padding: 12px 18px;
    box-shadow: 0 6px 18px rgba(155, 226, 45, 0.18);
    transition: transform var(--arena-motion-fast, 120ms) var(--arena-motion-ease, ease),
                filter var(--arena-motion-fast, 120ms) var(--arena-motion-ease, ease);
}
.p3d-btn:hover { background: linear-gradient(180deg, ${LIME} 0%, ${LIME} 100%); filter: brightness(1.05); }
.p3d-btn:active { transform: translateY(1px) scale(0.97); }
.p3d-btn:focus-visible { outline: none; box-shadow: var(--arena-focus-ring), 0 6px 18px rgba(155, 226, 45, 0.18); }
.p3d-btn--disabled, .p3d-btn:disabled {
    background: ${CARD2}; color: rgba(237, 239, 232, 0.45);
    border-color: rgba(255,255,255,0.08); box-shadow: none; cursor: default;
}
.p3d-btn--secondary, .p3d-btn--ghost {
    background: transparent; color: ${TEXT};
    border: 1px solid rgba(237, 239, 232, 0.18); box-shadow: none;
}
/* Its own hover (2026-12-07): the lime one above kept the light text,
   so RETURN TO LOBBY and KEEP PLAYING went light-on-lime, hard to read.
   On a phone that happens whenever the last tap lands where the button
   then appears. */
.p3d-btn--secondary:hover, .p3d-btn--ghost:hover {
    background: rgba(237, 239, 232, 0.08); filter: none;
    border-color: rgba(237, 239, 232, 0.32);
}
.p3d-btn--danger { background: transparent; color: #FF7A7A; border: 1px solid rgba(255,122,122,0.5); box-shadow: none; }
.p3d-btn--danger:hover { background: rgba(255,122,122,0.12); filter: none; }
.p3d-hud__exit { background: rgba(7,9,6,0.85); color: ${TEXT}; border: 1px solid rgba(255,255,255,0.14); box-shadow: none; padding: 10px 14px; }
.p3d-hud__exit:hover { background: rgba(7,9,6,0.95); border-color: rgba(255,122,122,0.5); color: #FF9A9A; }
.p3d-exit__title { font: 900 22px/1 ${DISPLAY}; letter-spacing: 0.04em; color: ${TEXT}; }
.p3d-exit__stake { color: ${GOLD}; font-family: ${DISPLAY}; }

.p3d-over {
    position: absolute; inset: 0; display: grid; place-items: center;
    background: rgba(5, 6, 5, 0.72); backdrop-filter: blur(6px);
    opacity: 0; pointer-events: none; transition: opacity var(--arena-motion-base, 200ms) ease;
}
.p3d-over--show { opacity: 1; pointer-events: auto; }
.p3d-over__card, .p3d-panel {
    box-sizing: border-box; width: min(440px, 92vw); padding: clamp(18px, 3vw, 28px);
    background: ${CARD1};
    border: 1px solid rgba(198, 255, 90, 0.16);
    border-radius: var(--arena-radius-4, 22px);
    box-shadow: 0 30px 80px rgba(0,0,0,0.6);
    color: ${TEXT};
}

/* The table is seen only in a match (2026-12-07). main3d.js puts
   p3d-off-table on #app for every other view; the 3D canvas, the spin
   control and the power meter are hidden under it, so no page shows a
   blurred table behind its card. Visibility only: nothing is torn down. */
#app.p3d-off-table > canvas,
#app.p3d-off-table .p3d-english,
#app.p3d-off-table .p3d-power,
/* SHOOT and fine-aim belong to the table too (2026-12-15):
   SHOOT was omitted and stayed over the lobby after practice. */
#app.p3d-off-table .p3d-shoot,
#app.p3d-off-table .p3d-fineaim { visibility: hidden; }

/* The pocket rings and their note belong to the table too
   (2026-12-08). They are drawn over the pockets from the last frame
   the table was shown, so on leaving a practice game mid-turn they
   stayed on screen over the lobby - the owner's screenshot. Hidden
   with the rest; a hidden ring cannot be tapped either. */
#app.p3d-off-table .p3d-call-layer,
#app.p3d-off-table .p3d-call,
#app.p3d-off-table .p3d-groupcall { visibility: hidden; }

/* Quick chat (2026-12-08) belongs to the table too. */
#app.p3d-off-table .p3d-emote,
#app.p3d-off-table .p3d-emote__bubble { visibility: hidden; }

/* ============ LOBBY ============ */
.p3d-lobby { background: ${BG}; place-items: start center; }
.p3d-lobby__card {
    box-sizing: border-box;
    background: ${BG}; border: 0; border-radius: 0; box-shadow: none;
    width: min(1100px, 100vw); max-width: 100vw; max-height: 100vh;
    padding: clamp(12px, 2vw, 24px) clamp(14px, 2vw, 26px);
}
@supports (max-height: 100dvh) { .p3d-lobby__card { max-height: 100dvh; } }
.p3d-lobby__main { background: transparent; border: 0; box-shadow: none; }

.p3d-lobby__header {
    background: transparent; border-bottom: 0; padding-bottom: 6px;
    align-items: center;
}
.p3d-lobby__brand {
    font: 900 clamp(20px, 2vw, 26px)/1 ${DISPLAY}; letter-spacing: 0.04em;
    color: ${TEXT};
}
.p3d-lobby__brand::after { content: ""; display: block; width: 36px; height: 3px; margin-top: 6px; border-radius: 2px; background: ${LIME}; }
.p3d-lobby__wallet { align-items: center; }
.p3d-lobby__balance-block {
    display: flex; align-items: center; gap: 8px;
    background: ${CARD1}; border: 1px solid rgba(247, 210, 80, 0.28);
    border-radius: var(--arena-radius-pill, 999px); padding: 7px 14px 7px 10px;
}
.p3d-lobby__balance-block::before {
    content: "₮"; display: inline-grid; place-items: center;
    width: 22px; height: 22px; border-radius: 50%;
    background: radial-gradient(circle at 35% 30%, #FFE68A, #C9A44A 70%);
    color: #2a1f02; font: 800 13px/1 ${DISPLAY};
}
.p3d-lobby__balance-block .p3d-lobby__label { display: none; }
.p3d-lobby__balance-block .p3d-lobby__value, .p3d-lobby__value {
    color: ${GOLD}; font: 800 clamp(15px, 1.3vw, 18px)/1 ${DISPLAY}; letter-spacing: 0.02em;
}
.p3d-lobby__wallet > .p3d-btn {
    width: 40px; height: 40px; padding: 0; border-radius: 50%; font-size: 0;
    display: inline-grid; place-items: center;
}
.p3d-lobby__wallet > .p3d-btn::before { content: "+"; font: 900 24px/1 ${DISPLAY}; color: #0B0F05; }
/* Deposits off (live sweep 2026-12-15): the disabled button was
   squeezed into the same 40px circle with font-size:0 hiding
   "DEPOSIT SOON" and the "+" painted near-black on the dark
   disabled card - a blank circle that does nothing on tap.
   Disabled, it is a labelled pill instead: its condition is
   readable before anyone taps it. The armed "+" circle above
   is unchanged. */
.p3d-lobby__wallet > .p3d-btn--disabled {
    width: auto; height: 40px; padding: 0 14px;
    border-radius: var(--arena-radius-pill, 999px);
    font-size: 11px; letter-spacing: 0.1em; white-space: nowrap;
}
.p3d-lobby__wallet > .p3d-btn--disabled::before { content: none; }

.p3d-lobby__hero { text-align: center; padding: 12px 0 10px; }
.p3d-lobby__logo {
    font: 900 clamp(34px, 5vw, 56px)/0.95 ${DISPLAY}; letter-spacing: 0.02em;
    color: ${TEXT};
    background: linear-gradient(180deg, #FFFFFF 0%, #B9BDB3 100%);
    -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent;
}
.p3d-lobby__tagline {
    color: ${LIME}; font: 600 clamp(11px, 1vw, 13px)/1.4 ${BODY}; letter-spacing: 0.26em;
}

.p3d-lobby__modes { grid-template-columns: 1fr 1fr; }
.p3d-lobby__mode {
    min-height: 118px; padding: 14px 16px; align-items: flex-start; flex-direction: column;
    justify-content: space-between; border-radius: 16px;
    background: ${CARD1}; border: 1px solid rgba(198, 255, 90, 0.35);
    box-shadow: inset 0 0 0 1px rgba(0,0,0,0.4), 0 0 24px rgba(155,226,45,0.06);
    color: ${TEXT};
}
.p3d-lobby__mode--1v1, .p3d-lobby__mode--tournament { background: ${CARD1}; }
.p3d-lobby__mode:hover { border-color: ${LIME}; box-shadow: 0 0 0 1px ${LIME3}, 0 0 28px rgba(155,226,45,0.18); }
.p3d-lobby__mode-info { order: 2; gap: 2px; }
.p3d-lobby__mode-name { font: 800 clamp(15px, 1.3vw, 18px)/1.1 ${DISPLAY}; letter-spacing: 0.04em; }
.p3d-lobby__mode-sub { color: rgba(237,239,232,0.6); font: 500 11px/1.3 ${BODY}; letter-spacing: 0.02em; text-transform: none; }
.p3d-lobby__mode-count {
    order: 1; background: transparent; border: 0; padding: 0;
    font: 900 clamp(38px, 5vw, 52px)/1 ${DISPLAY}; letter-spacing: 0;
    color: ${GOLD};
    background: linear-gradient(180deg, #FFE28A 0%, #E0A93A 100%);
    -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent;
}

.p3d-lobby__modes { grid-template-columns: repeat(2, minmax(0, 1fr)); }
@media (min-width: 901px) { .p3d-lobby__modes { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
.p3d-lobby__mode[aria-pressed="true"] { border-color: ${LIME}; }
.p3d-lobby__venue-head { display: flex; align-items: center; gap: 14px; margin: 6px 0 14px; }
.p3d-lobby__venue-titles .p3d-lobby__heading { margin: 0; }
.p3d-lobby__venue-mode { margin-top: 5px; color: rgba(237,239,232,0.6); font: 500 12px/1.4 ${BODY}; }
.p3d-lobby__back {
    min-height: 40px; padding: 0 14px; border-radius: var(--arena-radius-pill, 999px);
    background: ${CARD1}; color: ${TEXT}; border: 1px solid rgba(198,255,90,0.3);
    font: 800 13px/1 ${DISPLAY}; letter-spacing: 0.08em;
}
.p3d-lobby__back:hover { border-color: ${LIME}; color: ${LIME}; }
.p3d-lobby__heading {
    font: 800 clamp(18px, 1.6vw, 22px)/1 ${DISPLAY}; letter-spacing: 0.04em; color: ${TEXT};
    margin: 18px 0 10px;
}
.p3d-lobby__grid { grid-template-columns: repeat(auto-fill, minmax(165px, 1fr)); }

.p3d-room {
    background: ${CARD1}; border: 1px solid var(--p3d-room-frame, rgba(198, 255, 90, 0.22)); border-radius: 18px;
    padding: 12px; gap: 3px;
    box-shadow: inset 0 0 0 1px rgba(0,0,0,0.5);
}
.p3d-room:hover { border-color: var(--p3d-room-active, ${LIME}); }
.p3d-room__preview {
    height: clamp(70px, 18vw, 96px); border-radius: 12px; border: 0;
    background: radial-gradient(ellipse at 50% 40%, #121a10 0%, #070906 80%);
    margin-bottom: 8px; position: relative; overflow: hidden;
}
/* The city scene sits under a soft shade that deepens toward the
   bottom, so the little table in front of it reads; the venue's own
   light comes down from the top. */
.p3d-room__preview::before {
    content: ""; position: absolute; inset: 0; z-index: 1; pointer-events: none;
    background:
        linear-gradient(180deg, transparent 42%, rgba(4,5,4,0.6) 100%),
        radial-gradient(ellipse at 50% 0%, var(--p3d-venue-glow, rgba(198,255,90,0.16)), transparent 60%);
}
/* Each card's cloth is the cloth that venue's table wears in the game
   (TableEnvironmentConfig): venueArt.js sets it per venue as
   --p3d-felt, --p3d-felt-deep and --p3d-felt-rail. */
.p3d-room__felt {
    width: 76%; height: 54%; border-radius: 5px; border: 4px solid var(--p3d-felt-rail, #3a2616);
    background: radial-gradient(circle, var(--p3d-felt, #1d8a4e), var(--p3d-felt-deep, #0d5a32));
    box-shadow: 0 10px 20px rgba(0,0,0,0.6), inset 0 0 18px rgba(0,0,0,0.35);
    transform: perspective(240px) rotateX(38deg);
}
.p3d-room__name { font: 800 clamp(16px, 1.4vw, 19px)/1 ${DISPLAY}; letter-spacing: 0.06em; color: ${TEXT}; }
.p3d-room__subtitle { color: rgba(237,239,232,0.55); font: 500 11px/1.3 ${BODY}; }
.p3d-room__fee {
    display: inline-flex; align-items: baseline; gap: 4px; margin: 6px 0 2px;
    font: 800 clamp(18px, 1.6vw, 22px)/1 ${DISPLAY}; color: ${GOLD};
}
.p3d-room__fee::before { content: "ENTRY"; font: 700 9px/1 ${BODY}; letter-spacing: 0.16em; color: rgba(237,239,232,0.45); margin-right: 4px; }
.p3d-room__prize-label { font: 700 9px/1 ${BODY}; letter-spacing: 0.16em; color: rgba(237,239,232,0.45); margin-top: 6px; }
.p3d-room__prize { color: ${LIME}; font: 800 clamp(14px, 1.2vw, 16px)/1.2 ${DISPLAY}; }
.p3d-room__play { margin-top: 10px; }
.p3d-room__lock { color: ${GOLD2}; font: 600 10px/1.3 ${BODY}; }
/* "ADD 3 USDT": the balance does not cover this entry, so the same
   live button is drawn as the deposit action it leads to. */
.p3d-room__play--add {
    background: transparent; color: ${GOLD};
    border: 1px solid rgba(247, 210, 80, 0.6); box-shadow: none;
}
.p3d-room__play--add:hover { background: rgba(247, 210, 80, 0.1); filter: none; }

/* who is at the tables: the server's counts, a lime live dot */
.p3d-lobby__mode-live, .p3d-room__live {
    color: ${LIME}; font: 600 11px/1.2 ${BODY}; letter-spacing: 0.03em; text-transform: none;
}
.p3d-lobby__mode-live { margin-top: 5px; }
.p3d-lobby__track .p3d-room__live { grid-area: live; margin: -4px 0 12px; font-size: 12px; }

/* PLAY AGAIN: the last table, under the modes */
.p3d-lobby__again {
    background: ${CARD1}; border: 1px solid rgba(198, 255, 90, 0.3); border-radius: 16px;
    box-shadow: inset 0 0 0 1px rgba(0,0,0,0.4), 0 0 24px rgba(155,226,45,0.06);
}
.p3d-lobby__again-label { color: ${LIME}; font: 700 10px/1 ${BODY}; letter-spacing: 0.2em; opacity: 1; }
.p3d-lobby__again-table { color: ${TEXT}; font: 800 18px/1.1 ${DISPLAY}; letter-spacing: 0.05em; }
.p3d-lobby__again-prize { color: rgba(237,239,232,0.6); font: 500 12px/1.3 ${BODY}; opacity: 1; }
.p3d-lobby__again-play { min-height: 46px; padding: 0 16px; font-size: 15px; }

/* PLAY IT AS AN APP: the install card at the top of the lobby
   (2026-12-07, InstallPrompt.js). Slim, so it never pushes the match
   step off a phone screen; hidden entirely when there is nothing to
   offer. */
.p3d-lobby__banner:empty { display: none; }
.p3d-install {
    margin: 0 0 12px; padding: 10px 10px 10px 12px; border-radius: 16px;
    background: ${CARD1}; border: 1px solid rgba(198,255,90,0.35);
    box-shadow: inset 0 0 0 1px rgba(0,0,0,0.4);
}
.p3d-install__row { display: flex; align-items: center; gap: 10px; }
.p3d-install__icon { width: 40px; height: 40px; border-radius: 10px; flex: 0 0 auto; }
.p3d-install__text { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.p3d-install__title { color: ${LIME}; font: 700 10px/1.1 ${BODY}; letter-spacing: 0.18em; }
.p3d-install__sub { color: ${TEXT}; font: 500 13px/1.3 ${BODY}; }
.p3d-lobby .p3d-install__go { flex: 0 0 auto; min-height: 44px; padding: 0 14px; font-size: 13px; }
.p3d-install__close {
    flex: 0 0 auto; width: 44px; height: 44px; border: 0; border-radius: 12px;
    background: transparent; color: rgba(237,239,232,0.6); font: 400 22px/1 ${BODY}; cursor: pointer;
}
.p3d-install__close:hover { color: ${TEXT}; }
.p3d-install__steps {
    margin: 10px 0 2px; padding: 0 0 0 22px; color: rgba(237,239,232,0.78);
    font: 500 13px/1.5 ${BODY};
}

/* PRACTICE: free games against the computer, under the paid modes
   (2026-12-07). Quieter than a mode card - no gold, no prize - so it
   never reads as one of the money tables. */
.p3d-lobby__practice {
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;
    margin: 12px 0 clamp(14px, 3vw, 22px); padding: 12px 14px; border-radius: 16px;
    background: rgba(255,255,255,0.03); border: 1px dashed rgba(237,239,232,0.22);
}
.p3d-lobby__practice-info { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.p3d-lobby__practice-label { color: ${LIME}; font: 700 10px/1 ${BODY}; letter-spacing: 0.2em; }
.p3d-lobby__practice-title { color: ${TEXT}; font: 800 16px/1.1 ${DISPLAY}; letter-spacing: 0.04em; }
.p3d-lobby__practice-sub { color: rgba(237,239,232,0.6); font: 500 12px/1.3 ${BODY}; }
.p3d-lobby__practice-levels { display: flex; gap: 6px; flex: 0 0 auto; }
.p3d-lobby .p3d-lobby__practice-level {
    min-height: 44px; min-width: 0; padding: 0 12px; border-radius: 12px;
    background: ${CARD1}; color: ${TEXT}; border: 1px solid rgba(198,255,90,0.3);
    font: 800 13px/1 ${DISPLAY}; letter-spacing: 0.06em; box-shadow: none;
}
.p3d-lobby .p3d-lobby__practice-level:hover { border-color: ${LIME}; color: ${LIME}; }

/* PRACTICE QUEUE: the free online queue. The row takes the
   full width under the local practice row. No disclosure text
   (co-founder decision 9). */
.p3d-lobby__practice-queue-row {
    flex: 1 1 100%; display: flex; flex-direction: column; gap: 8px;
}
.p3d-lobby .p3d-lobby__practice-queue {
    width: 100%; min-height: 44px; border-radius: 12px;
    background: ${CARD1}; color: ${TEXT}; border: 1px solid rgba(198,255,90,0.3);
    font: 800 13px/1 ${DISPLAY}; letter-spacing: 0.06em; box-shadow: none;
}
.p3d-lobby .p3d-lobby__practice-queue:hover { border-color: ${LIME}; color: ${LIME}; }
@media (max-width: 420px) {
    .p3d-lobby__practice { flex-direction: column; align-items: stretch; }
    .p3d-lobby__practice-levels > .p3d-lobby__practice-level { flex: 1 1 0; }
}

/* venue carousel: the centred venue is the big card */
.p3d-lobby__track > .p3d-room {
    display: grid; grid-template-columns: 1fr 1fr; column-gap: 12px; align-content: start;
    grid-template-areas: "preview preview" "name name" "sub sub" "live live" "fee plabel" "fee prize" "play play" "lock lock";
    padding: 14px; border-radius: 22px;
    background: linear-gradient(180deg, #10150e 0%, #070906 100%);
}
.p3d-lobby__track > .p3d-room--active {
    border-color: var(--p3d-room-active, ${LIME});
    box-shadow: 0 0 0 1px rgba(198,255,90,0.35), 0 0 18px rgba(155,226,45,0.12);
}
/* the top venues (venueCardCss marks them) wear gold when centred */
.p3d-lobby__track > .p3d-room--istanbul.p3d-room--active,
.p3d-lobby__track > .p3d-room--venice.p3d-room--active,
.p3d-lobby__track > .p3d-room--monaco.p3d-room--active,
.p3d-lobby__track > .p3d-room--manhattan.p3d-room--active {
    box-shadow: 0 0 0 1px rgba(247,210,80,0.4), 0 0 20px rgba(247,210,80,0.14);
}
/* wide screens: neighbours fade out at the edges instead of being cut */
@media (min-width: 901px) {
    .p3d-lobby__grid.p3d-lobby__track {
        -webkit-mask-image: linear-gradient(90deg, transparent 0, #000 7%, #000 93%, transparent 100%);
        mask-image: linear-gradient(90deg, transparent 0, #000 7%, #000 93%, transparent 100%);
    }
}
/* phones: the carousel runs edge to edge so the neighbours peek in */
@media (max-width: 900px) {
    .p3d-lobby__carousel { margin: 0 -12px; }
}
.p3d-lobby__track .p3d-room__preview {
    grid-area: preview; height: clamp(130px, 42vw, 196px); margin-bottom: 12px;
    align-items: flex-end; padding-bottom: 5%;
}
.p3d-lobby__track .p3d-room__felt { position: relative; width: 56%; height: 40%; border-width: 5px; }
.p3d-lobby__track .p3d-room__felt::after {
    content: ""; position: absolute; inset: 0;
    background:
        radial-gradient(circle at 26% 50%, #f4f1e8 0 4px, transparent 5px),
        radial-gradient(circle at 66% 50%, #f7d250 0 4px, transparent 5px),
        radial-gradient(circle at 71% 41%, #d0342c 0 4px, transparent 5px),
        radial-gradient(circle at 71% 59%, #2456c8 0 4px, transparent 5px),
        radial-gradient(circle at 76% 32%, #e67e22 0 4px, transparent 5px),
        radial-gradient(circle at 76% 50%, #111111 0 4px, transparent 5px),
        radial-gradient(circle at 76% 68%, #7d3c98 0 4px, transparent 5px);
}
.p3d-lobby__track .p3d-room__name { grid-area: name; font-size: clamp(22px, 6vw, 28px); }
.p3d-lobby__track .p3d-room__subtitle { grid-area: sub; margin: 4px 0 10px; font-size: 12px; }
.p3d-lobby__track .p3d-room__fee {
    grid-area: fee; display: flex; flex-direction: column; align-items: flex-start; gap: 6px; margin: 0;
    font-size: clamp(22px, 5.6vw, 28px);
}
.p3d-lobby__track .p3d-room__fee::before { margin: 0; }
.p3d-lobby__track .p3d-room__prize-label { grid-area: plabel; margin: 0; }
.p3d-lobby__track .p3d-room__prize { grid-area: prize; font-size: clamp(20px, 5vw, 26px); align-self: end; }
.p3d-lobby__track .p3d-room__play { grid-area: play; margin-top: 14px; min-height: 52px; font-size: 16px; }
.p3d-lobby__track .p3d-room__lock { grid-area: lock; }
.p3d-lobby__arrow {
    background: ${CARD1}; color: ${TEXT}; border: 1px solid rgba(198,255,90,0.3);
    font: 800 26px/1 ${DISPLAY};
}
.p3d-lobby__arrow:hover:not(:disabled) { border-color: ${LIME}; color: ${LIME}; }
.p3d-lobby__dot { --p3d-dot: rgba(237,239,232,0.22); --p3d-dot-on: ${LIME}; }
.p3d-lobby__swipe-hint { color: rgba(237,239,232,0.45); font: 600 10px/1 ${BODY}; letter-spacing: 0.2em; text-transform: uppercase; }

/* nav: a bottom tab bar on phones, a side rail on wide screens */
.p3d-lobby__nav-item {
    background: transparent; border: 1px solid transparent; color: rgba(237,239,232,0.6);
    font: 700 11px/1 ${DISPLAY}; letter-spacing: 0.12em; border-radius: 12px;
}
.p3d-lobby__nav-item--on { background: rgba(255,255,255,0.03); border-color: rgba(255,255,255,0.06); color: rgba(237,239,232,0.75); }
.p3d-lobby__nav-item--current { background: rgba(198,255,90,0.08); border-color: rgba(198,255,90,0.35); color: ${LIME}; }
.p3d-lobby__nav-item:hover { color: ${TEXT}; }
.p3d-lobby__soon { border-color: rgba(247,210,80,0.4); color: ${GOLD2}; }
@media (max-width: 900px) {
    /* fill the screen so the tab bar sits at the bottom even when
     * the mode step is short */
    .p3d-lobby__card { padding: 10px 12px 0; min-height: 100vh; display: flex; flex-direction: column; }
    @supports (min-height: 100dvh) { .p3d-lobby__card { min-height: 100dvh; } }
    .p3d-lobby__body { flex: 1 1 auto; }
    .p3d-lobby__main { flex: 1 1 auto; }
    /* the match step sits right above the tab bar, where a thumb is.
     * The spacer only takes height that is left over, so a short
     * screen still scrolls from the top. */
    .p3d-lobby__main { display: flex; flex-direction: column; }
    .p3d-lobby__main::before { content: ""; flex: 1 0 0; order: 3; }
    /* the account footer sat under the tab bar here; LOG OUT is on
     * the Profile page now */
    .p3d-lobby__footer { display: none; }
    .p3d-lobby__nav {
        gap: 0; overflow: hidden; margin: 0 -12px;
        padding: 6px 4px; padding-bottom: max(8px, env(safe-area-inset-bottom));
        background: rgba(7, 9, 6, 0.97); border-top: 1px solid rgba(198,255,90,0.14);
        backdrop-filter: blur(10px);
    }
    .p3d-lobby__nav-item {
        position: relative; flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; align-items: center; justify-content: center;
        gap: 4px; padding: 0 0 4px; font-size: 9.5px; letter-spacing: 0.06em; white-space: nowrap; border: 0; border-radius: 0;
    }
    .p3d-lobby__nav-item--on { background: transparent; border: 0; color: rgba(237,239,232,0.6); }
    .p3d-lobby__nav-item--current { background: transparent; border: 0; color: ${LIME}; }
    /* top to bottom: the lime "you are here" bar, the icon, the name */
    .p3d-lobby__nav-item::before { order: -2; content: ""; display: block; width: 18px; height: 3px; border-radius: 2px; background: transparent; margin-bottom: 3px; }
    .p3d-lobby__nav-item--current::before { background: ${LIME}; }
    .p3d-lobby__nav-icon { width: 23px; height: 23px; }
    .p3d-lobby__nav-item--current .p3d-lobby__nav-icon { filter: drop-shadow(0 0 6px rgba(198,255,90,0.45)); }
    /* SOON rides on the icon's corner, so FRIENDS lines up with the rest */
    .p3d-lobby__soon { font-size: 7px; padding: 1px 4px; }
    .p3d-lobby__nav-item--soon .p3d-lobby__soon { position: absolute; top: 4px; left: calc(50% + 6px); margin: 0; font-size: 6.5px; padding: 1px 3px; }
}
.p3d-lobby__footer { border-top-color: rgba(255,255,255,0.08); }
/* Hidden at every size now (2026-12-07). All it held was the player
   pill, which shows the account's internal id - a UUID styled as a
   gold balance under the tables on a desktop. The name and LOG OUT
   live on the Profile page. */
.p3d-lobby__footer { display: none; }
/* Bigger tap areas for small text buttons, without changing how they
   look: an invisible box around each takes the tap. "Create an
   account" and "Sign in" were 23px tall, FRIENDS 17px. */
.p3d-login__link,
.p3d-lobby__friends-title, .p3d-lobby__friends-add { position: relative; }
.p3d-login__link::after,
.p3d-lobby__friends-title::after, .p3d-lobby__friends-add::after {
    content: ""; position: absolute; inset: -12px -8px;
}
.p3d-lobby__status { font: 500 12px/1.4 ${BODY}; }
.p3d-lobby__status--ok { color: ${LIME}; }
.p3d-lobby__status--warn { color: ${GOLD2}; }
/* The lobby's status line is a toast (2026-12-07). Under the rooms it
   sat behind the phone's bottom bar, so a refund notice or "not
   enough USDT" was never seen. Now it slides in near the top, fades
   after a few seconds (LobbyView adds --gone), and a tap puts it
   away. Only in the lobby: the search card has its own status line. */
.p3d-lobby .p3d-lobby__status:not(:empty) {
    position: fixed; z-index: 40;
    left: 50%; top: calc(env(safe-area-inset-top, 0px) + 84px);
    width: min(520px, calc(100vw - 32px)); box-sizing: border-box;
    transform: translateX(-50%);
    padding: 12px 16px; border-radius: 12px;
    background: ${CARD2}; border: 1px solid rgba(237, 239, 232, 0.2);
    box-shadow: 0 14px 36px rgba(0, 0, 0, 0.6);
    font: 600 14px/1.4 ${BODY}; color: ${TEXT}; text-align: center;
    opacity: 1; cursor: pointer; pointer-events: auto;
    animation: p3d-toast-in 240ms cubic-bezier(0.2, 0.8, 0.2, 1);
    transition: opacity 300ms ease, transform 300ms ease;
}
.p3d-lobby .p3d-lobby__status--ok:not(:empty) { border-color: rgba(198, 255, 90, 0.55); }
.p3d-lobby .p3d-lobby__status--warn:not(:empty) { border-color: rgba(242, 193, 78, 0.6); }
.p3d-lobby .p3d-lobby__status--error:not(:empty) { border-color: rgba(255, 122, 122, 0.6); color: #FFB4A8; }
.p3d-lobby .p3d-lobby__status--gone:not(:empty) {
    opacity: 0; transform: translate(-50%, -8px); pointer-events: none;
}
@keyframes p3d-toast-in {
    from { opacity: 0; transform: translate(-50%, -14px); }
    to { opacity: 1; transform: translate(-50%, 0); }
}
@media (prefers-reduced-motion: reduce) {
    .p3d-lobby .p3d-lobby__status:not(:empty) { animation: none; transition: none; }
}

.p3d-search__title { font: 800 22px/1 ${DISPLAY}; letter-spacing: 0.04em; }
.p3d-search__room { color: ${GOLD}; font: 700 14px/1.3 ${DISPLAY}; letter-spacing: 0.08em; }
.p3d-search__vs { color: ${LIME}; font: 800 14px/1 ${DISPLAY}; letter-spacing: 0.2em; }

/* Profile NET RESULT (2026-12-07): lime when ahead, red when down,
   plain at zero. The sign is in the text too, so colour is never
   the only way to tell. */
.p3d-stat__value--up { color: ${LIME}; }
.p3d-stat__value--down { color: #FF8A72; }

/* ============ SEARCHING (2026-12-07) ============
   The search was loose text over the table: its card class was never
   styled. Now a centred arena card - a radar that pulses while the
   server looks, the room and entry, a clock, YOU VS <name> once both
   seats are filled, and CANCEL as the quiet way out. */
.p3d-search {
    display: flex; flex-direction: column; align-items: center;
    gap: 8px; text-align: center;
}
.p3d-search__radar { position: relative; width: 104px; height: 104px; margin: 2px 0 8px; }
.p3d-search__ring {
    position: absolute; inset: 0; border-radius: 50%;
    border: 2px solid rgba(198, 255, 90, 0.6);
    opacity: 0; transform: scale(0.3);
    animation: p3d-search-ping 2.4s cubic-bezier(0.2, 0.6, 0.3, 1) infinite;
}
.p3d-search__ring + .p3d-search__ring { animation-delay: 1.2s; }
.p3d-search__ball {
    position: absolute; left: 50%; top: 50%;
    width: 28px; height: 28px; margin: -14px 0 0 -14px; border-radius: 50%;
    background: radial-gradient(circle at 35% 30%, #FFFFFF 0%, #E9ECE4 45%, #AEB4A8 100%);
    box-shadow: 0 6px 14px rgba(0, 0, 0, 0.55);
    transition: background var(--arena-motion-base, 200ms) ease;
}
@keyframes p3d-search-ping {
    0% { opacity: 0.9; transform: scale(0.3); }
    100% { opacity: 0; transform: scale(1); }
}
.p3d-search--found .p3d-search__ring { animation: none; opacity: 0; }
.p3d-search--found .p3d-search__ball {
    background: radial-gradient(circle at 35% 30%, #F4FFD9 0%, ${LIME} 55%, ${LIME3} 100%);
    box-shadow: 0 0 0 6px rgba(198, 255, 90, 0.14), 0 6px 14px rgba(0, 0, 0, 0.55);
}
.p3d-search .p3d-search__room { margin-top: 2px; }
.p3d-search__fee { color: rgba(237, 239, 232, 0.72); font: 600 13px/1.3 ${BODY}; opacity: 1; }

.p3d-search__clock {
    min-height: 16px; font: 700 14px/1 ${MONO};
    letter-spacing: 0.08em; color: rgba(237, 239, 232, 0.6);
    font-variant-numeric: tabular-nums;
}
.p3d-search .p3d-search__vs {
    display: flex; align-items: center; justify-content: center;
    gap: 12px; width: 100%; margin-top: 4px;
}
.p3d-search .p3d-search__vs.p3d-hidden { display: none; }
.p3d-search__seat {
    flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis;
    white-space: nowrap; text-align: right;
    font: 800 17px/1.2 ${DISPLAY}; letter-spacing: 0.04em; color: ${TEXT};
}
.p3d-search__seat--them { text-align: left; color: ${TEXT}; }
.p3d-search__vs-mid { flex: 0 0 auto; color: ${LIME}; font: 900 14px/1 ${DISPLAY}; letter-spacing: 0.2em; }
.p3d-search .p3d-lobby__status { min-height: 1.4em; color: rgba(237, 239, 232, 0.72); }
.p3d-search .p3d-btn { width: 100%; min-height: 48px; margin-top: 4px; }
@media (prefers-reduced-motion: reduce) {
    .p3d-search__ring { animation: none; opacity: 0.3; transform: scale(0.85); }
    .p3d-search__ring + .p3d-search__ring { opacity: 0.15; transform: scale(1); }
}

/* ============ WALLET ============ */
.p3d-wallet { background: ${BG}; color: ${TEXT}; }
.p3d-wallet__title, .p3d-wallet__brand { font: 900 clamp(26px, 3vw, 34px)/1 ${DISPLAY}; letter-spacing: 0.02em; color: ${TEXT}; }
.p3d-wallet__sub { color: rgba(237,239,232,0.55); }
.p3d-wallet__head, .p3d-wallet__body, .p3d-wallet__split, .p3d-wallet__history {
    background: ${CARD1}; border: 1px solid rgba(198,255,90,0.18); border-radius: 18px;
}
.p3d-wallet__cell { background: ${CARD2}; border: 1px solid rgba(255,255,255,0.06); border-radius: 12px; }
.p3d-wallet__cell-label { font: 600 10px/1 ${BODY}; letter-spacing: 0.14em; color: rgba(237,239,232,0.5); text-transform: uppercase; }
.p3d-wallet__cell-value { font: 800 15px/1.2 ${DISPLAY}; color: ${TEXT}; }
.p3d-wallet__total { font: 900 clamp(36px, 5vw, 48px)/1 ${DISPLAY}; color: ${GOLD}; }
.p3d-wallet__actions { display: flex; gap: 10px; }
.p3d-wallet__action {
    flex: 1 1 0; display: flex; flex-direction: row; align-items: center; justify-content: center; gap: 8px;
    min-height: 54px; padding: 12px 14px; border-radius: 14px; cursor: pointer;
    background: linear-gradient(180deg, ${LIME} 0%, ${LIME2} 100%); color: #0B0F05;
    border: 1px solid rgba(198,255,90,0.55); box-shadow: 0 6px 18px rgba(155,226,45,0.18);
}
.p3d-wallet__action-label { font: 800 16px/1 ${DISPLAY}; letter-spacing: 0.08em; text-transform: uppercase; }
.p3d-wallet__action .p3d-wallet__badge { background: rgba(0,0,0,0.22); color: #0B0F05; border-color: transparent; }
.p3d-wallet__action + .p3d-wallet__action, .p3d-wallet__action:disabled {
    background: transparent; color: ${TEXT}; border: 1px solid rgba(198,255,90,0.35); box-shadow: none;
}
.p3d-wallet__action:disabled { color: rgba(237,239,232,0.5); border-color: rgba(255,255,255,0.12); cursor: default; }
.p3d-wallet__action + .p3d-wallet__action .p3d-wallet__badge, .p3d-wallet__action:disabled .p3d-wallet__badge {
    background: rgba(247,210,80,0.12); color: ${GOLD2}; border-color: rgba(247,210,80,0.35);
}
.p3d-wallet__badge { background: rgba(198,255,90,0.12); color: ${LIME}; border: 1px solid rgba(198,255,90,0.3); font: 700 9px/1 ${BODY}; letter-spacing: 0.12em; border-radius: 999px; padding: 3px 7px; }
.p3d-wallet__row { background: ${CARD1}; border: 1px solid rgba(255,255,255,0.06); border-radius: 14px; }
.p3d-wallet__row-label { font: 600 14px/1.3 ${BODY}; color: ${TEXT}; }
.p3d-wallet__row-when { color: rgba(237,239,232,0.45); font: 500 11px/1.3 ${BODY}; }
.p3d-wallet__row-amount { font: 800 15px/1 ${DISPLAY}; }
.p3d-wallet__row--credit .p3d-wallet__row-amount { color: ${LIME}; }
.p3d-wallet__row--debit .p3d-wallet__row-amount { color: ${TEXT}; }
.p3d-wallet__empty, .p3d-wallet__reason { color: rgba(237,239,232,0.5); }

/* deposit view */
.p3d-deposit, .p3d-deposit__card { background: ${CARD1}; border-color: rgba(198,255,90,0.18); border-radius: 18px; color: ${TEXT}; }
.p3d-deposit__title { font: 900 24px/1 ${DISPLAY}; }
.p3d-deposit__amount, .p3d-deposit__pay-amount { color: ${GOLD}; font-family: ${DISPLAY}; }
.p3d-deposit__address { font-family: ${MONO}; }
.p3d-deposit__chip { background: ${CARD2}; border: 1px solid rgba(198,255,90,0.25); color: ${TEXT}; border-radius: 999px; }
.p3d-deposit__chip--on, .p3d-deposit__chip[aria-pressed="true"] {
    background: rgba(198,255,90,0.14); border-color: ${LIME}; color: ${LIME};
}
.p3d-deposit__stage { color: ${LIME}; }
.p3d-deposit__stage--bad { color: #FF8A85; }
/* the primary action is the lime action every other screen uses */
.p3d-deposit__primary {
    background: linear-gradient(180deg, ${LIME} 0%, ${LIME2} 100%); color: #0B0F05;
    border: 1px solid rgba(198, 255, 90, 0.55); box-shadow: 0 6px 18px rgba(155, 226, 45, 0.18);
    font: 800 16px/1 ${DISPLAY}; letter-spacing: 0.08em;
}
.p3d-deposit__ghost { font-family: ${DISPLAY}; letter-spacing: 0.08em; border-color: rgba(237,239,232,0.18); }
/* a TRC-20 address is 34 characters: small enough to sit on one line
   on a phone, so it can be read against the wallet app's copy */
.p3d-deposit__addr { font: 500 12px/1.4 ${MONO}; letter-spacing: 0; }
/* STATUS: the design's tracker - lime done, blue in progress, grey to come */
.p3d-deposit__status {
    border: 1px solid #2a3a26; border-radius: 18px;
    background: linear-gradient(180deg, #141b12 0%, #0a0d09 100%);
    box-shadow: inset 0 1px 0 rgba(198,255,90,0.12), 0 12px 28px rgba(0,0,0,0.5);
}
.p3d-deposit__status-title { font: 700 14px/1 ${DISPLAY}; letter-spacing: 0.08em; color: #A3AA9E; opacity: 1; }
.p3d-deposit__step { font: 600 14px/1.3 ${BODY}; }
.p3d-deposit__step--done .p3d-deposit__mark { background: ${LIME2}; border-color: ${LIME2}; }

/* ============ LOGIN ============ */
.p3d-login__form { background: transparent; border: 0; border-radius: 0; }
.p3d-login__input {
    box-sizing: border-box; width: 100%;
    background: ${BG}; border: 1px solid rgba(255,255,255,0.12); border-radius: 12px; color: ${TEXT};
    font: 500 15px/1.2 ${BODY}; padding: 13px 14px;
}
.p3d-login__input:focus { border-color: ${LIME}; outline: none; box-shadow: 0 0 0 2px rgba(198,255,90,0.25); }
.p3d-login__msg--error { color: #FF7A7A; }
.p3d-login__msg--busy { color: rgba(237,239,232,0.6); }
.p3d-login__switch { color: rgba(237,239,232,0.6); font: 500 13px/1.4 ${BODY}; margin-top: 14px; text-align: center; }
.p3d-login__link { color: ${LIME}; font: 700 13px/1.4 ${BODY}; text-decoration: none; border-bottom: 1px solid rgba(198,255,90,0.4); padding: 2px 0; }
.p3d-login__link:hover { color: ${TEXT}; border-bottom-color: ${TEXT}; }

/* ============ RESULT ============ */
.p3d-result { color: ${TEXT}; }
.p3d-result__eyebrow { color: rgba(237,239,232,0.5); font: 700 11px/1 ${BODY}; letter-spacing: 0.2em; }
.p3d-result__verdict { font: 900 clamp(40px, 6vw, 64px)/1 ${DISPLAY}; letter-spacing: 0.02em; }
.p3d-result__verdict--win { color: ${LIME}; text-shadow: 0 0 30px rgba(198,255,90,0.35); }
.p3d-result__verdict--loss { color: #FF7A7A; }
.p3d-result__vs { font: 700 13px/1.3 ${BODY}; color: rgba(237,239,232,0.7); }
.p3d-result__cell { background: ${CARD2}; border: 1px solid rgba(255,255,255,0.06); border-radius: 14px; }
.p3d-result__label { font: 600 10px/1 ${BODY}; letter-spacing: 0.14em; color: rgba(237,239,232,0.5); }
.p3d-result__value { font: 800 20px/1.2 ${DISPLAY}; color: ${GOLD}; }
.p3d-result__value--up { color: ${LIME}; }
.p3d-result__value--down { color: #FF7A7A; }
.p3d-result__delta, .p3d-result__rating, .p3d-result__xpline { font-family: ${DISPLAY}; }
.p3d-result__pending, .p3d-result__pendingnote { color: ${GOLD2}; }
.p3d-bar { background: rgba(255,255,255,0.08); border-radius: 999px; }
.p3d-bar__fill { background: linear-gradient(90deg, ${LIME3}, ${LIME}); border-radius: 999px; }

/* ============ GAMEPLAY HUD ============ */
.p3d-hud { font-family: ${BODY}; color: ${TEXT}; }
.p3d-player {
    background: rgba(7, 9, 6, 0.82); border: 1px solid rgba(255,255,255,0.08);
    border-radius: 14px; backdrop-filter: blur(8px);
}
.p3d-player--active { border-color: rgba(198,255,90,0.6); box-shadow: 0 0 0 1px rgba(198,255,90,0.25), 0 0 24px rgba(155,226,45,0.18); }
.p3d-player__name { font: 800 14px/1 ${DISPLAY}; letter-spacing: 0.06em; color: ${TEXT}; }
.p3d-player__group { font: 600 9px/1 ${BODY}; letter-spacing: 0.14em; color: rgba(237,239,232,0.55); }
.p3d-player--active .p3d-player__group { color: ${LIME}; }
.p3d-player__avatar { background: ${CARD2}; border: 2px solid rgba(198,255,90,0.35); color: ${LIME}; font-family: ${DISPLAY}; font-weight: 800; }
.p3d-player__turn { color: ${LIME}; font: 800 9px/1 ${DISPLAY}; letter-spacing: 0.16em; }
.p3d-player--active .p3d-player__turn::before { content: "● "; font-size: 7px; vertical-align: 1px; }
.p3d-mobile-player__header { display: flex; align-items: center; gap: 6px; }
.p3d-mobile-player__group { font: 600 9px/1 ${BODY}; letter-spacing: 0.1em; color: rgba(237,239,232,0.55); }
.p3d-player__eight--ready { box-shadow: 0 0 0 2px ${LIME}; }
.p3d-mobile-player { background: rgba(7, 9, 6, 0.85); border: 1px solid rgba(255,255,255,0.08); border-radius: 12px; }
.p3d-mobile-player__header { font: 800 12px/1 ${DISPLAY}; letter-spacing: 0.06em; }
.p3d-mobile-player__count { color: ${LIME}; font-family: ${DISPLAY}; }
.p3d-mobile-ball--potted { opacity: 0.18; filter: grayscale(1); }
.p3d-turnclock { background: rgba(7, 9, 6, 0.85); border: 1px solid rgba(198,255,90,0.3); border-radius: 999px; }
.p3d-turnclock__value { font: 800 16px/1 ${DISPLAY}; color: ${LIME}; }
.p3d-turnclock__label { font: 600 9px/1 ${BODY}; letter-spacing: 0.14em; color: rgba(237,239,232,0.55); }
.p3d-turnclock--urgent { border-color: #FF7A7A; }
.p3d-turnclock--urgent .p3d-turnclock__value { color: #FF7A7A; }
.p3d-banner { background: rgba(7, 9, 6, 0.9); border: 1px solid rgba(255,255,255,0.1); border-radius: 14px; backdrop-filter: blur(8px); }
.p3d-banner__title { font: 900 22px/1 ${DISPLAY}; letter-spacing: 0.04em; }
.p3d-banner--good .p3d-banner__title { color: ${LIME}; }
.p3d-banner--bad .p3d-banner__title { color: #FF7A7A; }
.p3d-banner__detail { color: rgba(237,239,232,0.7); font: 500 12px/1.3 ${BODY}; }
.p3d-strip { background: rgba(7, 9, 6, 0.85); border: 1px solid rgba(198,255,90,0.25); border-radius: 999px; color: ${TEXT}; font: 600 12px/1 ${BODY}; }
.p3d-strip--bad { border-color: rgba(255,122,122,0.5); color: #FF9A9A; }
.p3d-strip__hint { color: rgba(237,239,232,0.55); }
.p3d-power { background: rgba(7, 9, 6, 0.8); border: 1px solid rgba(255,255,255,0.08); border-radius: 12px; }
.p3d-power__label { font: 700 9px/1 ${BODY}; letter-spacing: 0.14em; color: rgba(237,239,232,0.6); }

/* ---- THE POWER BAR (2026-12-07): a groove, a fill and a grip ----
   On a phone it was an empty dark strip with a faint arrow. The fill
   now rises in a groove and a grip rides on top of it - something to
   push up - with two arrows over the grip until power goes on. --p
   (0..1) comes from AimPowerUI.update(). The fill's colours span the
   whole groove, so a soft shot shows lime and only a hard one reaches
   red. The grip and arrows show only where the bar is the control
   (touch); on a desktop it stays a readout. The phone sizes are in
   the portrait block below. */
.p3d-power { overflow: visible; }
.p3d-power__track { position: absolute; inset: 0; border-radius: inherit; overflow: hidden; }
.p3d-power__fill {
    background: linear-gradient(to top, ${LIME3} 0%, ${LIME} 40%, ${GOLD2} 70%, #FF5A4E 100%);
    background-size: 100% calc(100% / max(var(--p, 1), 0.02));
    background-position: bottom;
    background-repeat: no-repeat;
    box-shadow: inset 0 2px 0 rgba(255,255,255,0.55);
}
.p3d-power__grip { display: none; }
.p3d-power--interactive .p3d-power__grip {
    display: block; position: absolute; left: -6px; right: -6px; height: 16px;
    bottom: calc(var(--p, 0) * 100% - 8px);
    border-radius: 8px; pointer-events: none;
    background: linear-gradient(180deg, #F4F6EF, #B7BFAF);
    border: 1px solid rgba(0,0,0,0.55);
    box-shadow: 0 3px 8px rgba(0,0,0,0.65);
    transition: box-shadow 140ms ease;
}
.p3d-power__grip::before {
    content: ""; position: absolute; left: 32%; right: 32%; top: 4px; bottom: 4px;
    background: repeating-linear-gradient(to bottom, rgba(34,42,30,0.6) 0 1px, transparent 1px 3px);
}
.p3d-power--live .p3d-power__grip {
    box-shadow: 0 3px 8px rgba(0,0,0,0.65), 0 0 0 2px ${LIME}, 0 0 14px rgba(198,255,90,0.6);
}
.p3d-power.p3d-power--interactive::before { display: none; }
.p3d-power--interactive .p3d-power__track::before,
.p3d-power--interactive .p3d-power__track::after {
    content: ""; position: absolute; left: 50%; width: 6px; height: 6px; margin-left: -4px;
    border-left: 2px solid ${LIME}; border-top: 2px solid ${LIME};
    transform: rotate(45deg); opacity: 0.8; transition: opacity 160ms ease;
    pointer-events: none;
}
.p3d-power--interactive .p3d-power__track::before { bottom: 26px; }
.p3d-power--interactive .p3d-power__track::after { bottom: 36px; opacity: 0.45; }
.p3d-power--live .p3d-power__track::before,
.p3d-power--live .p3d-power__track::after { opacity: 0; }
.p3d-hud__keys { color: rgba(237,239,232,0.45); font: 500 11px/1.3 ${BODY}; }
.p3d-hud__tournament { background: ${CARD1}; color: ${GOLD}; border: 1px solid rgba(247,210,80,0.4); }

/* ---- ARENA GAMEPLAY (2026-12): the GameplayPortrait board ----
 * The debug key list is for developers, not players. The card ball
 * row and status line exist everywhere but show in portrait only,
 * where they replace the side panel that sat on the right rail. */
.p3d-hud__keys { display: none; }
.p3d-player__status, .p3d-player__chips { display: none; }
.p3d-hud__match { display: none; }
.p3d-chip {
    width: 15px; height: 15px; flex: 0 0 15px; border-radius: 50%;
    display: grid; place-items: center; font: 800 6.5px/1 ${BODY}; color: #111;
    box-shadow: 0 2px 3px rgba(0,0,0,0.65);
    background:
        radial-gradient(circle at 50% 50%, #f4f1ea 0 3.7px, transparent 4.1px),
        radial-gradient(circle at 35% 28%, rgba(255,255,255,0.8) 0, rgba(255,255,255,0.2) 22%, rgba(255,255,255,0) 40%, rgba(0,0,0,0) 62%, rgba(0,0,0,0.5) 100%),
        var(--chip, #F5C518);
}
.p3d-chip--1, .p3d-chip--9 { --chip: #F5C518; }
.p3d-chip--2, .p3d-chip--10 { --chip: #1E4FD8; }
.p3d-chip--3, .p3d-chip--11 { --chip: #D62828; }
.p3d-chip--4, .p3d-chip--12 { --chip: #5B2A86; }
.p3d-chip--5, .p3d-chip--13 { --chip: #F07C1A; }
.p3d-chip--6, .p3d-chip--14 { --chip: #0F7A3E; }
.p3d-chip--7, .p3d-chip--15 { --chip: #7A1E1E; }
.p3d-chip--stripe {
    background:
        radial-gradient(circle at 50% 50%, #f4f1ea 0 3.7px, transparent 4.1px),
        radial-gradient(circle at 35% 28%, rgba(255,255,255,0.6) 0, rgba(255,255,255,0) 40%, rgba(0,0,0,0) 62%, rgba(0,0,0,0.45) 100%),
        linear-gradient(180deg, #f4f1ea 0 27%, var(--chip) 27% 73%, #f4f1ea 73%);
}
.p3d-chip--potted {
    background: #070907; color: #3a4335; font-size: 7px;
    box-shadow: inset 0 2px 4px rgba(0,0,0,0.95), inset 0 -1px 0 rgba(255,255,255,0.07);
}
@media (orientation: portrait) and (max-width: 700px) {
    .p3d-mobile-balls { display: none; }
    .p3d-hud__players {
        top: max(6px, env(safe-area-inset-top)); left: 8px; right: 8px;
        width: auto; transform: none; justify-content: space-between; gap: 0;
    }
    .p3d-player {
        width: min(150px, calc(50% - 37px)); padding: 5px 6px 6px 5px; border-radius: 14px;
        background: linear-gradient(180deg, rgba(26,36,20,0.97), rgba(8,11,7,0.97));
        border: 1px solid rgba(255,255,255,0.10);
        box-shadow: inset 0 1px 0 rgba(255,255,255,0.08), 0 10px 22px rgba(0,0,0,0.6);
    }
    .p3d-player--active {
        border-color: ${LIME2};
        box-shadow: inset 0 1px 0 rgba(255,255,255,0.1), 0 10px 22px rgba(0,0,0,0.6), 0 0 18px rgba(155,226,45,0.4);
    }
    .p3d-player__top { flex-wrap: nowrap; gap: 7px; align-items: flex-start; }
    .p3d-player__avatar {
        width: 36px; height: 36px; border-radius: 10px; font: 800 14px/1 ${DISPLAY};
        background: radial-gradient(circle at 35% 25%, #4c5747 0%, #222a1f 55%, #0e120c 100%);
        border: 1px solid #3a4a30; color: ${LIME};
    }
    .p3d-player__name { font: 800 15px/1 ${DISPLAY}; letter-spacing: 0; padding-top: 3px; }
    .p3d-player__turn { display: none; }
    .p3d-player__status {
        display: block; margin: -17px 0 0 43px; min-height: 11px;
        font: 700 10.5px/1 ${DISPLAY}; letter-spacing: 0; color: #8A9285;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .p3d-player__status--on .p3d-player__state { color: ${LIME2}; }
    .p3d-player__count { color: ${TEXT}; font-weight: 700; }
    .p3d-player__of { color: #7E8779; }
    /* "4/7" says it; the word did not fit the card. */
    .p3d-player__potted { display: none; }
    .p3d-player__chips { display: flex; gap: 2px; margin-top: 5px; }
    .p3d-player:nth-child(2) .p3d-player__top { flex-direction: row-reverse; }
    .p3d-player:nth-child(2) .p3d-player__name { text-align: right; }
    .p3d-player:nth-child(2) .p3d-player__status { margin: -17px 43px 0 0; text-align: right; }
    .p3d-player:nth-child(2) .p3d-player__chips { justify-content: flex-end; }
    .p3d-player:nth-child(2) .p3d-player__avatar {
        background: radial-gradient(circle at 35% 25%, #6b5a2e 0%, #3a2f17 55%, #1a140a 100%);
        border-color: #5c4a22; color: ${GOLD};
    }
    /* The board's shot clock: a lime arc that runs down (--left is
       set from the turn's window), on a dark track, round a dark
       face with the seconds in white. Red when it is urgent.
       2026-12-07: 62px -> 54px, a touch smaller, as asked. */
    .p3d-turnclock {
        top: calc(max(6px, env(safe-area-inset-top)) + 8px); left: 50%; right: auto; transform: translateX(-50%);
        width: 54px; height: 54px; padding: 0; border: 0; border-radius: 50%;
        display: grid; place-items: center; align-content: center;
        background: conic-gradient(var(--ring, ${LIME2}) 0 var(--left, 100%), #1f261c var(--left, 100%) 100%);
        box-shadow: 0 0 0 3px #1b2119, 0 0 0 4px rgba(255,255,255,0.10), 0 8px 18px rgba(0,0,0,0.65), 0 0 15px rgba(155,226,45,0.4);
    }
    .p3d-turnclock::before {
        content: ""; position: absolute; inset: 5px; border-radius: 50%;
        background: radial-gradient(circle at 50% 30%, #121712, #050605);
    }
    .p3d-turnclock__value { position: relative; font: 800 25px/1 ${DISPLAY}; color: ${TEXT}; }
    .p3d-turnclock__label { display: none; }
    .p3d-turnclock--urgent {
        --ring: #FF7A75;
        box-shadow: 0 0 0 3px #1b2119, 0 0 0 4px rgba(255,255,255,0.10), 0 8px 18px rgba(0,0,0,0.65), 0 0 15px rgba(255,122,117,0.45);
    }
    .p3d-turnclock--urgent .p3d-turnclock__value { color: ${TEXT}; }
    /* The board's EXIT: red, italic, with the leave icon.
     *
     * ---- A COMPACT TOP BAR (2026-12-07) ----
     * The owner wanted the table bigger still. EXIT and the sound
     * button come up level with the match line, 34px tall instead of
     * 44, and the prize moves into the column on the right, over
     * POWER, so nothing sits between the top bar and the table: it
     * starts at 126px instead of 150 (camera/hudSafeArea.js). */
    .p3d-hud__exit {
        top: calc(max(6px, env(safe-area-inset-top)) + 62px); left: 8px;
        height: 34px; min-height: 34px; padding: 0 11px 0 8px; border-radius: 10px;
        display: inline-flex; align-items: center; gap: 5px;
        border: 1px solid #3a2a2a; background: rgba(14,10,10,0.92); color: #FF7A75;
        font: italic 900 16px/1 ${DISPLAY}; letter-spacing: 0.02em;
    }
    .p3d-hud .p3d-sound {
        top: calc(max(6px, env(safe-area-inset-top)) + 62px); right: 8px;
        width: 34px; height: 34px;
    }
    .p3d-hud .p3d-sound svg { width: 18px; height: 18px; }
    .p3d-hud__exit::before {
        content: ""; width: 15px; height: 15px; flex: none;
        background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23FF7A75' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5M14 8l4 4-4 4M18 12H9'/%3E%3C/svg%3E") no-repeat center / contain;
    }
    .p3d-hud__exit:hover { background: rgba(24,12,12,0.95); border-color: rgba(255,122,117,0.5); color: #FF9A95; }
    /* The strip's message moves into the match line below. */
    .p3d-strip { display: none !important; }
    /* The shot banner (FOUL, TIME'S UP, BALL POCKETED) sits over the
     * table, clear of the match line and the prize it used to land on. */
    .p3d-banner {
        top: 34%; z-index: 5; padding: 12px 18px;
        width: max-content; max-width: calc(100vw - 48px);
    }
    .p3d-banner__detail { margin-top: 6px; }
    .p3d-hud__match {
        position: absolute; top: calc(max(6px, env(safe-area-inset-top)) + 64px); left: 52px; right: 52px;
        display: flex; flex-direction: column; align-items: center; gap: 3px;
        pointer-events: none; z-index: 2;
    }
    .p3d-hud__match-line { font: 700 min(15px, 3.8vw)/1 ${DISPLAY}; color: #C9CEC4; white-space: nowrap; }
    .p3d-hud__match-turn--mine { color: ${LIME2}; }
    .p3d-hud__match-turn--bad { color: #FF7A75; }
    .p3d-hud__match-hint { font: 600 11px/1.2 ${BODY}; color: #A3AA9E; }
    /* The prize stands in the column on the right, over POWER and
       centred on it (2026-12-07): the coin, who gets it, the amount.
       Out of the way of the table, which now starts right under the
       top bar. Positioned from the match block it belongs to. */
    .p3d-hud__prize {
        position: absolute; top: 40px; right: -43px; width: 64px; box-sizing: border-box;
        display: flex; flex-direction: column; align-items: center; gap: 5px;
        padding: 8px 4px 9px; border-radius: 14px; text-align: center;
        border: 1px solid #20271d; background: rgba(10,14,9,0.92);
        box-shadow: 0 8px 18px rgba(0,0,0,0.55);
    }
    .p3d-hud__prize-coin {
        width: 24px; height: 24px; border-radius: 50%; background: #1f8a6a;
        display: grid; place-items: center; font: 800 13px/1 ${BODY}; color: ${TEXT};
    }
    .p3d-hud__prize-words { display: flex; flex-direction: column; align-items: center; gap: 3px; line-height: 1; }
    .p3d-hud__prize-label { font: 600 9px/1.15 ${BODY}; color: #A3AA9E; }
    .p3d-hud__prize-amount { font: 800 14px/1.05 ${DISPLAY}; color: #F2C14E; white-space: normal; }
    /* The power bar (2026-12-07): a 44px capsule, tick marks down
       both sides of a groove, the grip riding the fill, and POWER
       over it as SPIN is under the spin control. */
    .p3d-power {
        right: calc(max(6px, env(safe-area-inset-right)) + 9px); left: auto; top: 300px; bottom: auto;
        width: 38px; height: calc(100% - 420px); max-height: 430px; border-radius: 19px;
        border: 1px solid rgba(255,255,255,0.10);
        box-shadow: inset 0 1px 0 rgba(255,255,255,0.06), 0 10px 22px rgba(0,0,0,0.6);
        background:
            repeating-linear-gradient(to top, rgba(237,239,232,0.24) 0 1px, transparent 1px 10%) 6px 14px / 5px calc(100% - 28px) no-repeat,
            repeating-linear-gradient(to top, rgba(237,239,232,0.24) 0 1px, transparent 1px 10%) right 6px top 14px / 5px calc(100% - 28px) no-repeat,
            linear-gradient(180deg, #151b13, #070907);
    }
    .p3d-power__track {
        inset: 14px auto 14px 50%; width: 14px; margin-left: -7px; border-radius: 7px;
        background: #030403;
        box-shadow: inset 0 2px 5px rgba(0,0,0,0.95), inset 0 0 0 1px rgba(255,255,255,0.05);
    }
    .p3d-power--interactive .p3d-power__grip {
        left: 5px; right: 5px; height: 18px; border-radius: 9px;
        bottom: calc(5px + var(--p, 0) * (100% - 28px));
    }
    .p3d-power__label {
        right: calc(max(6px, env(safe-area-inset-right)) + 9px); left: auto; top: 280px; bottom: auto;
        width: 38px; min-width: 0; text-align: center;
        font: 800 12px/1 ${DISPLAY}; font-style: italic; letter-spacing: 0.02em; color: ${LIME};
    }
    .p3d-power__label::before { content: "POWER"; }
    /* 56px (2026-12-08: the owner asked for the table a little bigger
       again; it was 62, and 78 before that). 62px, not 78 (2026-12-07, the owner's call): a narrower column
       down the right edge leaves the table more of the screen. The
       power bar is centred over it. */
    .p3d-english {
        left: auto; right: max(6px, env(safe-area-inset-right)); bottom: max(26px, env(safe-area-inset-bottom));
        width: 56px; height: 56px;
        border: 3px solid ${LIME}; box-shadow: 0 0 18px rgba(155,226,45,0.35), 0 8px 18px rgba(0,0,0,0.6);
    }
    .p3d-english__tip { width: 14px; height: 14px; margin: -7px 0 0 -7px; }
    .p3d-english::before {
        content: "SPIN"; position: absolute; left: 0; right: 0; bottom: -20px; text-align: center;
        font: 800 13px/1 ${DISPLAY}; font-style: italic; letter-spacing: 0.04em; color: ${LIME};
        pointer-events: none;
    }
}
/* ---- A PHONE HELD SIDEWAYS (2026-12-08) ----
 *
 * The owner asked for the game to fit phones better. Sideways, the
 * match screen was the one that did not: the player cards lay over
 * the top rail and a pocket, an old ball panel sat under the sound
 * button, and the power bar was a thin strip over a corner pocket.
 *
 * Now the table has the middle of the screen to itself and the
 * controls stand in a column each side of it (the camera keeps the
 * table between them: camera/hudSafeArea.js):
 *
 *   left:  EXIT, player one's card, the spin control
 *   right: sound, player two's card, the power bar
 */
@media (orientation: landscape) and (max-height: 520px) {
    .p3d-mobile-balls { display: none; }
    .p3d-hud__players { display: contents; }
    .p3d-player {
        position: absolute; top: 48px; width: 84px; box-sizing: border-box;
        padding: 6px; border-radius: 12px; pointer-events: none;
        background: linear-gradient(180deg, rgba(26,36,20,0.97), rgba(8,11,7,0.97));
        border: 1px solid rgba(255,255,255,0.10);
        box-shadow: inset 0 1px 0 rgba(255,255,255,0.08), 0 8px 18px rgba(0,0,0,0.6);
    }
    .p3d-player:nth-child(1) { left: max(6px, env(safe-area-inset-left)); }
    .p3d-player:nth-child(2) { right: max(6px, env(safe-area-inset-right)); }
    .p3d-player--active {
        border-color: ${LIME2};
        box-shadow: inset 0 1px 0 rgba(255,255,255,0.1), 0 8px 18px rgba(0,0,0,0.6), 0 0 14px rgba(155,226,45,0.4);
    }
    .p3d-player__top { flex-direction: column; flex-wrap: nowrap; gap: 5px; align-items: flex-start; }
    .p3d-player__avatar {
        width: 24px; height: 24px; flex: none; border-radius: 8px; font: 800 11px/1 ${DISPLAY};
        background: radial-gradient(circle at 35% 25%, #4c5747 0%, #222a1f 55%, #0e120c 100%);
        border: 1px solid #3a4a30; color: ${LIME};
    }
    .p3d-player:nth-child(2) .p3d-player__avatar {
        background: radial-gradient(circle at 35% 25%, #6b5a2e 0%, #3a2f17 55%, #1a140a 100%);
        border-color: #5c4a22; color: ${GOLD};
    }
    .p3d-player__name {
        font: 800 13px/1.1 ${DISPLAY}; letter-spacing: 0; min-width: 0; max-width: 100%;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .p3d-player__turn, .p3d-player__potted { display: none; }
    .p3d-player__status {
        display: block; margin: 5px 0 0; min-height: 10px;
        font: 700 9.5px/1.15 ${DISPLAY}; letter-spacing: 0; color: #8A9285;
        white-space: normal;
    }
    .p3d-player__status--on .p3d-player__state { color: ${LIME2}; }
    .p3d-player__chips { display: flex; flex-wrap: wrap; gap: 2px; margin-top: 5px; }

    .p3d-hud__exit {
        top: 6px; left: max(6px, env(safe-area-inset-left));
        width: 84px; height: 34px; min-height: 34px; padding: 0; border-radius: 10px;
        display: inline-flex; align-items: center; justify-content: center; gap: 5px;
        border: 1px solid #3a2a2a; background: rgba(14,10,10,0.92); color: #FF7A75;
        font: italic 900 15px/1 ${DISPLAY}; letter-spacing: 0.02em;
    }
    .p3d-hud .p3d-sound {
        top: 6px; right: max(6px, env(safe-area-inset-right)); left: auto;
        width: 34px; height: 34px;
    }
    .p3d-hud .p3d-sound svg { width: 18px; height: 18px; }
    .p3d-turnclock {
        top: 6px; right: calc(max(6px, env(safe-area-inset-right)) + 44px); left: auto;
        transform: none;
    }

    .p3d-english {
        left: calc(max(6px, env(safe-area-inset-left)) + 11px); right: auto;
        bottom: max(10px, env(safe-area-inset-bottom));
        width: 62px; height: 62px;
        border: 3px solid ${LIME}; box-shadow: 0 0 18px rgba(155,226,45,0.35), 0 8px 18px rgba(0,0,0,0.6);
    }
    .p3d-english__tip { width: 14px; height: 14px; margin: -7px 0 0 -7px; }

    .p3d-power {
        right: calc(max(6px, env(safe-area-inset-right)) + 23px); left: auto;
        top: auto; bottom: max(10px, env(safe-area-inset-bottom));
        width: 38px; height: calc(100% - 172px); max-height: 300px; border-radius: 19px;
        border: 1px solid rgba(255,255,255,0.10);
        box-shadow: inset 0 1px 0 rgba(255,255,255,0.06), 0 10px 22px rgba(0,0,0,0.6);
        background:
            repeating-linear-gradient(to top, rgba(237,239,232,0.24) 0 1px, transparent 1px 10%) 6px 14px / 5px calc(100% - 28px) no-repeat,
            repeating-linear-gradient(to top, rgba(237,239,232,0.24) 0 1px, transparent 1px 10%) right 6px top 14px / 5px calc(100% - 28px) no-repeat,
            linear-gradient(180deg, #151b13, #070907);
    }
    .p3d-power__track {
        inset: 14px auto 14px 50%; width: 14px; margin-left: -7px; border-radius: 7px;
        background: #030403;
        box-shadow: inset 0 2px 5px rgba(0,0,0,0.95), inset 0 0 0 1px rgba(255,255,255,0.05);
    }
    .p3d-power--interactive .p3d-power__grip {
        left: 5px; right: 5px; height: 18px; border-radius: 9px;
        bottom: calc(5px + var(--p, 0) * (100% - 28px));
    }
    .p3d-power__label { display: none; }

    /* The hint line: in the left column, under player one's card. */
    .p3d-strip {
        top: 150px; bottom: auto; left: max(6px, env(safe-area-inset-left)); right: auto;
        transform: none; width: 84px; box-sizing: border-box;
        padding: 5px 6px; border-radius: 10px; font-size: 10.5px; line-height: 1.25;
        text-align: center; white-space: normal;
    }
}
/* ---- SMALL PHONES (2026-12-08): what a check of every screen at
 * 320 to 430px wide, and sideways, turned up ---- */
/* The leaderboard's title ran under BACK TO LOBBY at 320px. */
@media (max-width: 380px) {
    .p3d-board__title { font-size: clamp(22px, 7.6vw, 30px) !important; }
    .p3d-board__head { gap: 8px; }
    .p3d-board__head > :first-child { min-width: 0; }
}
/* On a short screen the venue card and its JOIN button were pushed
   below the fold by the friends card: while a venue is being chosen,
   the friends card steps aside. */
@media (max-height: 700px) {
    .p3d-lobby:has(.p3d-lobby__venue:not([style*="none"])) .p3d-lobby__friends { display: none; }
}
/* The wallet opened blank for a second while its balance loaded. */
.p3d-wallet__body:empty::before {
    content: ""; display: block; height: 190px; border-radius: 14px;
    background:
        linear-gradient(rgba(255,255,255,0.07), rgba(255,255,255,0.07)) 50% 22px / 44% 18px no-repeat,
        linear-gradient(rgba(255,255,255,0.10), rgba(255,255,255,0.10)) 50% 56px / 34% 34px no-repeat,
        linear-gradient(rgba(255,255,255,0.05), rgba(255,255,255,0.05)) 50% 112px / 88% 30px no-repeat,
        linear-gradient(rgba(255,255,255,0.05), rgba(255,255,255,0.05)) 50% 152px / 88% 30px no-repeat;
    animation: p3d-skel-pulse 1.2s ease-in-out infinite;
}
/* "Create an account" and "Sign in" were 23px tall: a finger needs more. */
.p3d-login__link { display: inline-block; padding: 10px 6px; margin: -10px -6px; }
.p3d-over__winner { font: 900 clamp(28px, 4vw, 40px)/1 ${DISPLAY}; color: ${LIME}; text-align: center; letter-spacing: 0.02em; }
.p3d-login__form { gap: 10px; }
.p3d-login__form .p3d-btn { width: 100%; min-height: 50px; font-size: 16px; margin-top: 4px; }
.p3d-over__reason { color: rgba(237,239,232,0.7); }
.p3d-landscape-gate { background: ${BG}; color: ${TEXT}; font-family: ${BODY}; }

/* ============ LEADERBOARD / PROFILE / TOURNAMENTS (shared surfaces) ============ */
.p3d-leaderboard, .p3d-profile, .p3d-tlobby, .p3d-tdetail, .p3d-tresult, .p3d-tjoin { color: ${TEXT}; }
.p3d-leaderboard__title, .p3d-profile__title, .p3d-tlobby__title, .p3d-tdetail__title, .p3d-tresult__title {
    font: 900 clamp(26px, 3vw, 34px)/1 ${DISPLAY}; letter-spacing: 0.02em; color: ${TEXT};
}

/* ============ MENU SCREENS ARE PAGES (2026-12-07) ============ */
/* Leaderboard, profile, wallet and the two tournament screens used
   to sit over the game table on a see-through, blurred backdrop, so
   the table showed behind them. It was plainest in the instant
   after a tap, while the screen's data was still loading and its
   card was small. They are pages now, like the lobby: an opaque
   background, content from the top, no fade in, and on a phone the
   card fills the screen. */
.p3d-scrim.p3d-board,
.p3d-scrim.p3d-friends,
.p3d-over.p3d-profile,
.p3d-over.p3d-wallet-over,
.p3d-over.p3d-tour,
.p3d-over.p3d-tdet {
    background: ${BG};
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
    transition: none;
    place-items: start center;
}
.p3d-board .p3d-board__card,
.p3d-friends .p3d-friends__card,
.p3d-profile .p3d-over__card,
.p3d-wallet-over .p3d-over__card,
.p3d-tour .p3d-over__card,
.p3d-tdet .p3d-over__card {
    background: ${BG};
    box-shadow: none;
}
@media (max-width: 900px) {
    .p3d-board .p3d-board__card,
    .p3d-friends .p3d-friends__card,
    .p3d-profile .p3d-over__card,
    .p3d-wallet-over .p3d-over__card,
    .p3d-tour .p3d-over__card,
    .p3d-tdet .p3d-over__card {
        width: 100vw;
        max-width: 100vw;
        min-height: 100vh;
        border: 0;
        border-radius: 0;
        padding-top: calc(14px + env(safe-area-inset-top, 0px));
        padding-bottom: calc(16px + env(safe-area-inset-bottom, 0px));
    }
    @supports (min-height: 100dvh) {
        .p3d-board .p3d-board__card,
        .p3d-friends .p3d-friends__card,
        .p3d-profile .p3d-over__card,
        .p3d-wallet-over .p3d-over__card,
        .p3d-tour .p3d-over__card,
        .p3d-tdet .p3d-over__card { min-height: 100dvh; }
    }
}
/* The ladder wants room for its podium and four columns (.p3d-panel
   above caps every card at 440px). And its pinned "you" bar has to
   sit on the bottom edge: a sticky box stops at the scroller's
   padding, so the card keeps no bottom padding and the bar's own
   slot carries that room, home indicator included. Declared after
   the phone block so it wins there too; the phone block's width
   still applies because this one is for wide screens only. */
.p3d-board .p3d-board__card { padding-bottom: 0; }
@media (min-width: 901px) {
    .p3d-board .p3d-board__card { width: min(720px, 96vw); }
    .p3d-friends .p3d-friends__card { width: min(640px, 96vw); }
}

/* ============ MOTION (2026-12-07) ============
   Short, and only for devices that have not asked for reduced motion:
   everything in this block is inside the media query, so for anyone
   else the screens simply appear as before. None of it moves money or
   changes a number: the prize and the balance land on the server's
   figure (MatchResultView, LobbyView), the rest is decoration. */
@media (prefers-reduced-motion: no-preference) {

    /* Screens fade in. ViewState shows a view by taking it out of
       display:none, which restarts these. Cards also lift a few
       pixels; the lobby card only fades, because its status toast is
       position:fixed and a transform would move it while it plays. */
    .p3d-over__card { animation: p3d-card-in 220ms cubic-bezier(0.2, 0.8, 0.2, 1); }
    .p3d-lobby__card { animation: p3d-fade-in 200ms ease-out; }

    /* Lobby buttons press in under a finger. */
    .p3d-lobby__nav-item, .p3d-lobby__mode {
        transition: transform var(--arena-motion-fast, 120ms) ease;
    }
    .p3d-lobby__nav-item:active, .p3d-lobby__mode:active { transform: scale(0.96); }

    /* A ball potted: its chip in the score bar sinks into the socket. */
    .p3d-chip--just-potted { position: relative; }
    .p3d-chip--just-potted::after {
        content: ""; position: absolute; inset: 0; border-radius: 50%;
        background:
            radial-gradient(circle at 35% 28%, rgba(255,255,255,0.75) 0, rgba(255,255,255,0) 45%),
            var(--chip, #F5C518);
        animation: p3d-chip-sink 560ms cubic-bezier(0.4, 0, 0.6, 1) forwards;
        pointer-events: none;
    }

    /* The balance rolls to its new figure (LobbyView) and glows lime
       when it went up, red when it went down. */
    .p3d-lobby__value--up { animation: p3d-balance-up 1100ms ease-out; }
    .p3d-lobby__value--down { animation: p3d-balance-down 1100ms ease-out; }

    /* VICTORY lands with a short lime burst behind it. */
    .p3d-result__verdict { animation: p3d-verdict-in 380ms cubic-bezier(0.2, 0.8, 0.2, 1); }
    .p3d-result__verdict--win { position: relative; isolation: isolate; }
    .p3d-result__verdict--win::before,
    .p3d-result__verdict--win::after {
        content: ""; position: absolute; left: 50%; top: 50%;
        border-radius: 50%; pointer-events: none; z-index: -1;
    }
    .p3d-result__verdict--win::before {
        width: 260px; height: 260px; margin: -130px 0 0 -130px;
        background: radial-gradient(circle, rgba(198, 255, 90, 0.38) 0, rgba(198, 255, 90, 0) 62%);
        animation: p3d-burst-glow 900ms ease-out forwards;
    }
    .p3d-result__verdict--win::after {
        width: 120px; height: 120px; margin: -60px 0 0 -60px;
        border: 3px solid rgba(247, 210, 80, 0.85);
        animation: p3d-burst-ring 700ms cubic-bezier(0.2, 0.8, 0.2, 1) forwards;
    }
    /* The prize figure itself counts up in MatchResultView. */
    .p3d-result__value--counting { font-variant-numeric: tabular-nums; }
}

@keyframes p3d-card-in {
    from { opacity: 0; transform: translateY(12px) scale(0.985); }
    to { opacity: 1; transform: none; }
}
@keyframes p3d-fade-in { from { opacity: 0; } to { opacity: 1; } }
@keyframes p3d-chip-sink {
    0% { transform: scale(1.3); opacity: 1; box-shadow: 0 0 0 3px rgba(198, 255, 90, 0.75); }
    55% { transform: scale(0.95); opacity: 1; }
    100% { transform: scale(0.2); opacity: 0; box-shadow: 0 0 0 0 rgba(198, 255, 90, 0); }
}
@keyframes p3d-balance-up {
    0%, 35% { color: ${LIME}; text-shadow: 0 0 14px rgba(198, 255, 90, 0.7); }
}
@keyframes p3d-balance-down {
    0%, 35% { color: #FF8A72; text-shadow: 0 0 14px rgba(255, 122, 122, 0.55); }
}
@keyframes p3d-verdict-in {
    from { opacity: 0; transform: scale(0.82); }
    to { opacity: 1; transform: none; }
}
@keyframes p3d-burst-glow {
    0% { opacity: 0; transform: scale(0.4); }
    30% { opacity: 1; }
    100% { opacity: 0; transform: scale(1.25); }
}
@keyframes p3d-burst-ring {
    0% { opacity: 1; transform: scale(0.3); }
    100% { opacity: 0; transform: scale(2.2); }
}

/* ============================================================
   LEGIBILITY AND THUMBS (2026-12-08)
   ============================================================
   An audit of every screen at phone size found labels at 8 to 10px
   and three buttons under 44px. Nothing is laid out again: the
   small labels come up to 11px, and the small buttons get an
   invisible box that takes the tap, so the table keeps its size. */
.p3d-login__soon, .p3d-board__soon, .p3d-board__tier,
.p3d-board__headrow, .p3d-board__headrow > *,
.p3d-profile__sub, .p3d-profile__badge, .p3d-profile__meta,
.p3d-bar__label, .p3d-bar__label span,
.p3d-tour__empty, .p3d-wallet__badge, .p3d-wallet__cell-label,
.p3d-lobby__practice-label, .p3d-cue__tier { font-size: 11px; }
/* The match cards' status line stays at 10.5px: at 11 "YOUR SHOT ·
   OPEN TABLE" no longer fitted its card and was cut short. */
.p3d-tour__empty { font-size: 14px; }
.p3d-wallet__badge { white-space: nowrap; }

.p3d-hud__exit, .p3d-hud .p3d-sound { overflow: visible; }
.p3d-hud__exit::after, .p3d-hud .p3d-sound::after {
    content: ""; position: absolute; inset: -6px;
}


/* ============================================================
   ONE HEADER ON EVERY PAGE (2026-12-08)
   ============================================================
   Wallet, Friends, Profile, Leaderboard and Tournaments each had
   their own header. They now share the leaderboard's: a small lime
   line over a large italic title, left-aligned. */
.p3d-friends__eyebrow, .p3d-board__eyebrow, .p3d-tour__eyebrow,
.p3d-profile__brand, .p3d-wallet__brand {
    font: 700 11px/1 ${BODY}; letter-spacing: 0.22em; text-transform: uppercase;
    color: ${LIME}; margin: 0 0 6px; text-align: left; text-shadow: none;
}
.p3d-friends__title, .p3d-board__title, .p3d-tour__title,
.p3d-profile__sub, .p3d-wallet__sub {
    font: italic 800 clamp(28px, 7.6vw, 40px)/0.95 ${DISPLAY}; letter-spacing: 0.01em;
    text-transform: uppercase; color: #fff; opacity: 1; margin: 0; text-align: left;
}
.p3d-friends__head, .p3d-board__head, .p3d-tour__head,
.p3d-profile__head, .p3d-wallet__head {
    display: flex; align-items: flex-end; justify-content: space-between; gap: 12px;
    text-align: left; margin: 0 0 16px; padding: 4px 0 12px;
    background: none; border: 0; border-bottom: 1px solid rgba(255,255,255,0.08);
    border-radius: 0; box-shadow: none;
}


/* ---- loading placeholders (2026-12-08): grey bars, not a word ---- */
.p3d-skel { display: grid; gap: 10px; padding: 6px 0; }
.p3d-skel__label {
    position: absolute; width: 1px; height: 1px; overflow: hidden;
    clip: rect(0 0 0 0); white-space: nowrap;
}
.p3d-skel__bar {
    height: 46px; border-radius: 12px; background: rgba(255,255,255,0.06);
    animation: p3d-skel-pulse 1.2s ease-in-out infinite;
}
.p3d-skel__bar--short { width: 62%; }
@keyframes p3d-skel-pulse { 0%, 100% { opacity: 0.55; } 50% { opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
    .p3d-skel__bar, .p3d-wallet__body:empty::before { animation: none; }
}


/* ---- the wallet page scrolls as one page (2026-12-08) ----
   The wallet panel bounds itself to 80% of the screen and hides
   what does not fit, expecting its history list to take up the
   slack. With the email reminder showing there was no slack left on
   a phone: RECENT ACTIVITY was cut off below its heading and could
   not be reached. On its own page the panel now grows to its
   content and the page's card does the scrolling. */
.p3d-wallet-over .p3d-wallet { max-height: none; overflow: visible; }
/* hidden, not visible: the body has no height limit of its own, so
   nothing is cut off, and its rounded corners stay rounded */
.p3d-wallet-over .p3d-wallet__body { overflow: hidden; }
.p3d-wallet-over .p3d-wallet__history { max-height: none; overflow: visible; flex: 0 0 auto; }


/* ============================================================
   THE MODE CARDS, REDESIGNED (2026-12-08)
   ============================================================
   Four identical boxes became: the 1v1 as a wide card on top, the
   three knockouts in a row under it, a colour and a drawing for
   each, and the prize as the biggest thing on the card. */
.p3d-lobby__modes { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
@media (min-width: 901px) { .p3d-lobby__modes { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
.p3d-lobby__mode { --mode: 198, 255, 90; }
.p3d-lobby__mode--4x { --mode: 96, 170, 255; }
.p3d-lobby__mode--8x { --mode: 186, 146, 255; }
.p3d-lobby__mode--16x { --mode: 243, 198, 73; }
.p3d-lobby__mode {
    position: relative; overflow: hidden; isolation: isolate;
    min-height: 138px; padding: 12px 12px 12px; gap: 6px;
    display: flex; flex-direction: column; align-items: flex-start; justify-content: flex-end;
    border: 1px solid rgba(var(--mode), 0.42);
    background:
        radial-gradient(120% 90% at 85% 0%, rgba(var(--mode), 0.22) 0%, rgba(var(--mode), 0) 62%),
        linear-gradient(180deg, #11150f 0%, #080a07 100%);
    box-shadow: inset 0 0 0 1px rgba(0,0,0,0.4), 0 6px 22px rgba(var(--mode), 0.10);
    color: rgb(var(--mode));
    transition: transform 120ms ease, box-shadow 160ms ease, border-color 160ms ease;
}
.p3d-lobby__mode:hover, .p3d-lobby__mode:focus-visible, .p3d-lobby__mode[aria-pressed="true"] {
    border-color: rgb(var(--mode));
    box-shadow: 0 0 0 1px rgba(var(--mode), 0.55), 0 8px 30px rgba(var(--mode), 0.25);
}
.p3d-lobby__mode:active { transform: scale(0.97); }
.p3d-lobby__mode-art {
    order: 0; align-self: stretch; height: 46px; margin: 14px 0 2px; pointer-events: none;
}
.p3d-lobby__mode-art svg { width: 100%; height: 100%; display: block; }
.p3d-lobby__mode-count {
    order: 0; position: absolute; top: 9px; left: 10px;
    padding: 3px 8px; border-radius: 999px;
    font: 900 11px/1.3 ${DISPLAY}; letter-spacing: 0.08em;
    color: #0B0F05; background: rgb(var(--mode));
    -webkit-background-clip: border-box; background-clip: border-box; -webkit-text-fill-color: #0B0F05;
}
.p3d-lobby__mode-info { order: 2; display: flex; flex-direction: column; gap: 2px; align-items: flex-start; text-align: left; min-width: 0; max-width: 100%; }
.p3d-lobby__mode-prize {
    font: 900 clamp(22px, 6.4vw, 30px)/1 ${DISPLAY}; letter-spacing: 0.01em; white-space: nowrap;
    color: #fff; text-shadow: 0 0 18px rgba(var(--mode), 0.55);
}
.p3d-lobby__mode-name { color: rgb(var(--mode)); font: 800 12px/1.15 ${DISPLAY}; letter-spacing: 0.06em; }
.p3d-lobby__mode-sub { color: rgba(237,239,232,0.62); font: 500 11px/1.25 ${BODY}; }
.p3d-lobby__mode-live:empty { display: none; }

/* the 1v1: the whole row, drawing on the right */
.p3d-lobby__mode--2x {
    grid-column: 1 / -1; min-height: 132px; padding: 38px 16px 14px;
    flex-direction: row; align-items: flex-end; justify-content: space-between; gap: 12px;
}
.p3d-lobby__mode--2x .p3d-lobby__mode-art { order: 3; align-self: center; flex: 0 0 44%; height: 82px; margin: 0; }
.p3d-lobby__mode--2x .p3d-lobby__mode-info { flex: 1 1 auto; }
.p3d-lobby__mode--2x .p3d-lobby__mode-prize { font-size: clamp(34px, 10vw, 46px); }
.p3d-lobby__mode--2x .p3d-lobby__mode-name { font-size: 14px; }
/* narrow phones: three cards across leave about 70px of text each */
.p3d-lobby__mode-name { white-space: normal; overflow-wrap: break-word; max-width: 100%; }
@media (max-width: 380px) {
    .p3d-lobby__modes { gap: 7px; }
    .p3d-lobby__mode { padding: 10px 8px; }
    .p3d-lobby__mode-count { left: 8px; }
    .p3d-lobby__mode-prize { font-size: 18px; }
    .p3d-lobby__mode-name { font-size: 11px; letter-spacing: 0.02em; }
    .p3d-lobby__mode--2x { padding: 36px 12px 12px; }
    .p3d-lobby__mode--2x .p3d-lobby__mode-prize { font-size: 32px; }
}
@media (prefers-reduced-motion: reduce) { .p3d-lobby__mode { transition: none; } .p3d-lobby__mode:active { transform: none; } }


/* ---- room for fine aim (2026-12-08) ----
   The two fine-aim buttons sit between the power bar and the spin
   control on an upright phone, so the bar stops a little higher. */
@media (orientation: portrait) and (max-width: 700px) {
    .p3d-power { height: calc(100% - 476px); }
}


/* ============================================================
   CHOOSING A VENUE, REDESIGNED (2026-12-08)
   ============================================================
   The picture now runs to the card's edges with the venue's name
   on it; entry and prize are two tiles with the prize the brighter;
   the cards beside the chosen one step back; and the row of dots
   became a ladder of stakes to jump along. Same cards, same
   buttons, same figures - only how they are laid out and lit. */
.p3d-lobby__track { counter-reset: venue; }
.p3d-lobby__track > .p3d-room {
    counter-increment: venue;
    grid-template-columns: 1fr 1fr; column-gap: 10px; row-gap: 0;
    grid-template-areas: "preview preview" "live live" "fee prize" "play play" "lock lock";
    padding: 0 0 14px; overflow: hidden; border-radius: 24px;
    background: linear-gradient(180deg, #0f140d 0%, #060805 100%);
    transition: transform 260ms ease, opacity 260ms ease, box-shadow 260ms ease;
    transform: scale(0.94); opacity: 0.55;
}
.p3d-lobby__track > .p3d-room--active {
    transform: none; opacity: 1;
    box-shadow: 0 0 0 1px var(--p3d-room-active, ${LIME}), 0 18px 44px rgba(0,0,0,0.6),
        0 0 34px var(--p3d-venue-glow, rgba(155,226,45,0.18));
}
.p3d-lobby__track .p3d-room__preview {
    grid-area: preview; height: clamp(170px, 52vw, 236px); margin: 0 0 12px;
    border-radius: 0; align-items: flex-end; padding-bottom: 20%;
}
.p3d-lobby__track .p3d-room__preview::before {
    background:
        linear-gradient(180deg, rgba(4,5,4,0.05) 30%, rgba(4,5,4,0.55) 66%, rgba(6,8,5,0.96) 100%),
        radial-gradient(ellipse at 50% 0%, var(--p3d-venue-glow, rgba(198,255,90,0.16)), transparent 60%);
}
/* which venue of how many, on the picture */
.p3d-lobby__track .p3d-room__preview::after {
    content: counter(venue) " / 16"; position: absolute; z-index: 2; top: 10px; right: 10px;
    padding: 4px 9px; border-radius: 999px;
    font: 800 11px/1.2 ${DISPLAY}; letter-spacing: 0.08em; color: #fff;
    background: rgba(0,0,0,0.55); border: 1px solid rgba(255,255,255,0.18);
}
/* the name and its line sit on the picture's dark foot */
.p3d-lobby__track .p3d-room__name {
    grid-area: preview; align-self: end; z-index: 2; margin: 0 16px 34px;
    font: 900 clamp(24px, 7vw, 32px)/1 ${DISPLAY}; letter-spacing: 0.04em; color: #fff;
    text-shadow: 0 2px 14px rgba(0,0,0,0.9);
}
.p3d-lobby__track .p3d-room__subtitle {
    grid-area: preview; align-self: end; z-index: 2; margin: 0 16px 16px;
    font: 500 12px/1.2 ${BODY}; color: rgba(255,255,255,0.78);
}
.p3d-lobby__track .p3d-room__live { margin: 0 16px 8px; }
.p3d-lobby__track .p3d-room__live:empty { display: none; }
/* entry and prize: two tiles */
.p3d-lobby__track .p3d-room__fee,
.p3d-lobby__track .p3d-room__prize {
    display: flex; flex-direction: column; align-items: flex-start; justify-content: center; gap: 6px;
    min-height: 64px; padding: 10px 12px; border-radius: 14px; align-self: stretch;
    font: 900 clamp(20px, 5.6vw, 26px)/1 ${DISPLAY}; white-space: nowrap;
}
.p3d-lobby__track .p3d-room__fee {
    grid-area: fee; margin: 0 0 0 14px;
    background: rgba(247,210,80,0.07); border: 1px solid rgba(247,210,80,0.28);
}
.p3d-lobby__track .p3d-room__prize {
    grid-area: prize; margin: 0 14px 0 0;
    background: rgba(198,255,90,0.10); border: 1px solid rgba(198,255,90,0.45);
    box-shadow: 0 0 22px rgba(155,226,45,0.14); color: ${LIME};
}
.p3d-lobby__track .p3d-room__fee::before,
.p3d-lobby__track .p3d-room__prize::before {
    font: 700 10px/1 ${BODY}; letter-spacing: 0.16em; margin: 0;
}
.p3d-lobby__track .p3d-room__prize::before { content: "WINNER GETS"; color: rgba(198,255,90,0.8); }
/* the label now rides inside the prize tile */
.p3d-lobby__track .p3d-room__prize-label { display: none; }
.p3d-lobby__track .p3d-room__play { grid-area: play; width: auto; min-width: 0; justify-self: stretch; box-sizing: border-box; margin: 12px 14px 0; min-height: 54px; font-size: 17px; }
.p3d-lobby__track .p3d-room__lock { grid-area: lock; margin: 6px 16px 0; }
.p3d-lobby__track .p3d-room__lock:empty { display: none; }

/* the dots, as a ladder of stakes */
.p3d-lobby__dots {
    justify-content: flex-start; gap: 6px; margin: 12px 0 4px; padding: 2px 12px 6px;
    overflow-x: auto; scrollbar-width: none; -webkit-overflow-scrolling: touch;
    scroll-snap-type: x proximity;
}
.p3d-lobby__dots::-webkit-scrollbar { display: none; }
.p3d-lobby__dots::before {
    content: "ENTRY"; flex: 0 0 auto; align-self: center; margin-right: 2px;
    font: 700 10px/1 ${BODY}; letter-spacing: 0.16em; color: rgba(237,239,232,0.5);
}
.p3d-lobby__dot {
    width: auto; min-width: 44px; height: 36px; padding: 0 10px; border-radius: 999px;
    border: 1px solid rgba(255,255,255,0.14); background: rgba(255,255,255,0.04);
    scroll-snap-align: center; transition: background 160ms ease, border-color 160ms ease;
}
.p3d-lobby__dot::before { display: none; }
.p3d-lobby__dot::after {
    content: attr(data-fee); position: static;
    font: 800 13px/1 ${DISPLAY}; letter-spacing: 0.02em; color: rgba(237,239,232,0.72);
}
.p3d-lobby__dot--on { width: auto; background: ${LIME}; border-color: ${LIME}; }
.p3d-lobby__dot--on::after { color: #0B0F05; }
.p3d-lobby__swipe-hint { display: none; }
/* a phone held sideways has little height: a shorter picture */
@media (orientation: landscape) and (max-height: 520px) {
    .p3d-lobby__track .p3d-room__preview { height: 118px; padding-bottom: 12%; }
    .p3d-lobby__track .p3d-room__name { font-size: 22px; margin-bottom: 30px; }
    .p3d-lobby__track .p3d-room__fee, .p3d-lobby__track .p3d-room__prize { min-height: 52px; padding: 7px 12px; }
    .p3d-lobby__track .p3d-room__play { min-height: 46px; margin-top: 8px; }
}
@media (prefers-reduced-motion: reduce) {
    .p3d-lobby__track > .p3d-room { transition: none; }
}


/* ---- the result screen, lit by its result (2026-12-08) ----
   The screen already told the whole story (prize, rating, XP,
   streak). It now also looks like a win or a loss at a glance: the
   card is lit from above in lime or in red, and the rating change
   sits in a pill. Colour only; every figure is the server's. */
.p3d-result .p3d-over__card:has(.p3d-result__verdict--win) {
    background-image: radial-gradient(120% 46% at 50% 0%, rgba(198,255,90,0.20) 0%, rgba(198,255,90,0) 70%);
    border-color: rgba(198,255,90,0.45);
}
.p3d-result .p3d-over__card:has(.p3d-result__verdict--loss) {
    background-image: radial-gradient(120% 46% at 50% 0%, rgba(255,90,90,0.16) 0%, rgba(255,90,90,0) 70%);
    border-color: rgba(255,122,117,0.35);
}
.p3d-result__delta {
    display: inline-block; margin-top: 6px; padding: 5px 12px; border-radius: 999px;
    background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.12);
}
.p3d-result__delta.p3d-result__value--up { background: rgba(198,255,90,0.10); border-color: rgba(198,255,90,0.4); }
.p3d-result__delta.p3d-result__value--down { background: rgba(255,90,90,0.10); border-color: rgba(255,122,117,0.4); }


/* ---- INSTALLED ON THE HOME SCREEN (2026-12-08) ----
 *
 * The owner's iPhone Air, app installed from Safari: the lobby's
 * header sat under the clock and battery, and a dark band showed
 * under the bottom menu.
 *
 * Three causes. (1) The phone lobby card had no room for the status
 * bar: the app draws under it (viewport-fit=cover, translucent
 * bar), and every other page already leaves that room. (2) In an
 * installed iOS app 100dvh comes out SHORTER than the screen, by
 * about the safe areas (WebKit bug 254868, and again on iOS 26.0),
 * so everything sized to it stopped short of the bottom. There
 * 100vh is the whole screen, and with no address bar to slide
 * there is nothing for dvh to track anyway. In a browser tab
 * nothing here applies except the status-bar room, which is zero
 * wherever there is no notch. */
@media (max-width: 900px) {
    .p3d-lobby .p3d-lobby__card { padding-top: max(10px, env(safe-area-inset-top, 0px)); }
    /* (3) The message line sits under the menu and, with nothing to
     * say, still held 24px there: a band below the menu on any tall
     * phone, installed or not. A message shows as a floating note
     * (above), so the empty line needs no room. Kept in the page,
     * not hidden, so screen readers still hear it speak. */
    .p3d-lobby .p3d-lobby__status:empty { min-height: 0; height: 0; margin: 0; padding: 0; }
}
@media all and (display-mode: standalone) {
    html .p3d-lobby__card,
    html .p3d-board__card,
    html .p3d-friends__card,
    html .p3d-profile .p3d-over__card,
    html .p3d-tour .p3d-over__card,
    html .p3d-tdet .p3d-over__card,
    html .p3d-tover__card,
    html .p3d-tjoin__card,
    html .p3d-tres__card { max-height: 100vh; }
    html .p3d-over__card { max-height: calc(100vh - 24px); }
}
@media all and (display-mode: standalone) and (max-width: 900px) {
    html .p3d-lobby__card,
    html .p3d-board .p3d-board__card,
    html .p3d-friends .p3d-friends__card,
    html .p3d-profile .p3d-over__card,
    html .p3d-wallet-over .p3d-over__card,
    html .p3d-tour .p3d-over__card,
    html .p3d-tdet .p3d-over__card { min-height: 100vh; }
}

/* ---- THE HOUSE RULES LINE (2026-12-08) ----
 * Under the mode cards: call-shot and the 30-second clock, so a
 * player reads them before their first game. */
.p3d-lobby__rules {
    display: flex; align-items: baseline; gap: 8px;
    margin: 2px 2px 0; padding: 8px 10px;
    border: 1px solid rgba(198, 255, 90, 0.16); border-radius: 10px;
    background: rgba(198, 255, 90, 0.04);
}
.p3d-lobby__rules-tag {
    flex: 0 0 auto;
    font: 800 11px/1 ${DISPLAY}; letter-spacing: 0.16em; color: ${LIME};
}
.p3d-lobby__rules-text {
    font: 500 11.5px/1.35 ${BODY}; color: rgba(237, 239, 232, 0.72);
}

/* ---- POWER: PULL DOWN TO CHARGE (2026-12-08) ----
 * The owner agreed to turn the touch power control round: the thumb
 * pulls DOWN, as a hand draws a cue back, where it used to push up.
 * So on the touch control the grip rests at the TOP, the fill grows
 * downward from there, and the hint arrows point down. Letting go
 * back at the top is a cancel, as letting go at the bottom was.
 * Only the touch control (--interactive); the mouse's meter is as
 * it was. The cue on the table draws back with the same pull. */
.p3d-power--interactive .p3d-power__fill {
    top: 0; bottom: auto;
    background: linear-gradient(to bottom, ${LIME3} 0%, ${LIME} 40%, ${GOLD2} 70%, #FF5A4E 100%);
    background-size: 100% calc(100% / max(var(--p, 1), 0.02));
    background-position: top;
    background-repeat: no-repeat;
    box-shadow: inset 0 -2px 0 rgba(255,255,255,0.55);
}
.p3d-power--interactive .p3d-power__grip {
    bottom: auto;
    top: calc(var(--p, 0) * 100% - 8px);
}
.p3d-power--interactive .p3d-power__track::before,
.p3d-power--interactive .p3d-power__track::after {
    bottom: auto;
    transform: rotate(225deg);
}
.p3d-power--interactive .p3d-power__track::before { top: 26px; }
.p3d-power--interactive .p3d-power__track::after { top: 36px; opacity: 0.45; }
@media (max-width: 900px) {
    .p3d-power--interactive .p3d-power__grip {
        bottom: auto;
        top: calc(5px + var(--p, 0) * (100% - 28px));
    }
    /* while a shot is charged the label says what letting go does */
    .p3d-power--live .p3d-power__label::before { content: "RELEASE"; }
}

/* The knockout cards' racks want a little more room than the
 * bracket lines did. */
.p3d-lobby__mode:not(.p3d-lobby__mode--2x) .p3d-lobby__mode-art { height: 58px; margin: 12px 0 0; }

/* ---- FAIR PLAY, THE FEE AND THE RATINGS (2026-12-08) ----
 * The link at the end of the rules line, and the two lines the
 * OPPONENT FOUND card gained: both ratings, and how the pair was
 * made. Words only. */
.p3d-lobby__rules { flex-wrap: wrap; }
.p3d-lobby__rules-text { flex: 1 1 180px; }
.p3d-lobby__fair {
    flex: 0 0 auto; margin-left: auto; min-height: 32px; padding: 0 12px;
    border-radius: 999px; border: 1px solid rgba(198, 255, 90, 0.45);
    background: rgba(198, 255, 90, 0.08); color: ${LIME};
    font: 800 11px/1 ${DISPLAY}; letter-spacing: 0.14em; cursor: pointer;
}
.p3d-search__ratings {
    font: 700 13px/1.3 ${BODY}; color: rgba(237, 239, 232, 0.9);
    font-variant-numeric: tabular-nums;
}
.p3d-search__ratings:empty { display: none; }
.p3d-search__fair {
    display: none; max-width: 30ch; margin: 0 auto; text-align: center;
    font: 500 11.5px/1.4 ${BODY}; color: rgba(237, 239, 232, 0.55);
}
.p3d-search--found .p3d-search__fair { display: block; }

/* ---- REPORT THIS MATCH (2026-12-08) ----
 * A quiet link under the result card's buttons, four reasons, and
 * one line saying the report arrived. */
.p3d-result__report { margin-top: 12px; display: flex; flex-direction: column; align-items: center; gap: 8px; }
.p3d-result__report-link {
    min-height: 36px; padding: 0 10px; border: 0; background: none; cursor: pointer;
    color: rgba(237, 239, 232, 0.6); font: 500 12.5px/1 ${BODY}; text-decoration: underline;
}
.p3d-result__report-title { font: 800 11px/1 ${DISPLAY}; letter-spacing: 0.16em; color: rgba(237, 239, 232, 0.7); }
.p3d-result__report-list { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; width: 100%; }
.p3d-result__report-reason {
    min-height: 44px; padding: 6px 8px; border-radius: 12px; cursor: pointer;
    border: 1px solid rgba(237, 239, 232, 0.18); background: rgba(0, 0, 0, 0.3);
    color: ${TEXT}; font: 600 12.5px/1.2 ${BODY};
}
.p3d-result__report-note { text-align: center; font: 500 12.5px/1.4 ${BODY}; color: rgba(237, 239, 232, 0.66); }
.p3d-result__report-note--ok { color: ${LIME}; }
.p3d-result__cell-note { margin-top: 4px; font: 500 10.5px/1.2 ${BODY}; color: rgba(237, 239, 232, 0.55); letter-spacing: 0.02em; }
.p3d-result__report-list { margin-bottom: 2px; }

/* ---- THE LEAGUE TAB AND THE STREAK CHIP (2026-12-08) ---- */
button.p3d-board__tab { border: 0; cursor: pointer; appearance: none; -webkit-appearance: none; min-width: 0; }
button.p3d-board__tab.p3d-board__tab--on:not(.p3d-board__tab--current) {
    background: none; box-shadow: none; color: rgba(237, 239, 232, 0.72);
}
button.p3d-board__tab.p3d-board__tab--current { cursor: default; }
/* Four tabs on a phone: tighter letters, and the SOON badge under its label. */
@media (max-width: 480px) {
    .p3d-board__tabs { gap: 2px; padding: 3px; }
    .p3d-board__tab { padding: 0 4px; font-size: 10.5px; letter-spacing: 0.06em; flex-direction: column; gap: 2px; }
}
.p3d-board__league {
    display: flex; flex-direction: column; gap: 4px; margin: 0 0 10px; padding: 10px 12px;
    border: 1px solid rgba(198, 255, 90, 0.16); border-radius: 12px; background: rgba(198, 255, 90, 0.04);
}
.p3d-board__league-line { font: 500 12px/1.4 ${BODY}; color: rgba(237, 239, 232, 0.74); }
.p3d-board__league-line:first-child { font-weight: 700; color: ${LIME}; }
.p3d-board__league-last { color: rgba(237, 239, 232, 0.55); }
.p3d-lobby__streak {
    display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 6px 8px;
    margin-top: 8px;
}
.p3d-lobby__streak:empty { display: none; }
.p3d-lobby__streak-day {
    padding: 5px 10px; border-radius: 999px; border: 1px solid rgba(247, 210, 80, 0.5);
    background: rgba(247, 210, 80, 0.1); color: #F7D250;
    font: 800 11px/1 ${DISPLAY}; letter-spacing: 0.14em;
}
.p3d-lobby__streak-note { font: 500 12px/1.3 ${BODY}; color: rgba(237, 239, 232, 0.66); }
.p3d-lobby__streak-earned { flex: 1 0 100%; text-align: center; font: 700 12.5px/1.35 ${BODY}; color: ${LIME}; }
.p3d-cue__price { text-transform: none; }

/* ---- WATCHING A FRIEND'S MATCH (2026-12-08) ----
 * A watcher cannot aim, set power or put spin on, so those controls
 * are put away; the table, the seats and the clock stay. */
#app.p3d-watching .p3d-english,
#app.p3d-watching .p3d-power,
#app.p3d-watching .p3d-power__label,
#app.p3d-watching .p3d-shoot,
#app.p3d-watching .p3d-fineaim { visibility: hidden; }
`;

let observed = null;

function keepLast(doc, style) {
    if (!doc.head || typeof MutationObserver === "undefined" || observed === doc) {
        return;
    }
    observed = doc;
    let moving = false;
    new MutationObserver(() => {
        if (moving || doc.head.lastElementChild === style) {
            return;
        }
        moving = true;
        doc.head.appendChild(style);
        moving = false;
    }).observe(doc.head, { childList: true });
}

/**
 * Injects the Arena token sheet and the theme, and keeps the theme
 * last in <head> so it wins over view sheets injected later.
 * Idempotent.
 *
 * @param {Document} doc
 * @returns {boolean} true when this call injected the theme.
 */
export function ensureArenaTheme(doc = (typeof document !== "undefined" ? document : null)) {
    if (!doc || !doc.head) {
        return false;
    }
    ensureArenaTokens(doc);
    let style = doc.getElementById(ARENA_THEME_STYLE_ID);
    const injected = !style;
    if (!style) {
        style = doc.createElement("style");
        style.id = ARENA_THEME_STYLE_ID;
        style.textContent = ARENA_THEME_CSS;
    }
    doc.head.appendChild(style);
    keepLast(doc, style);
    return injected;
}

export default ensureArenaTheme;

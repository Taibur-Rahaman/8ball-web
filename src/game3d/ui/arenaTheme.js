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
const BG = "var(--arena-bg, #070A07)";
const CARD1 = "var(--arena-card-1, #0D120D)";
const CARD2 = "var(--arena-card-2, #161F16)";
const TEXT = "var(--arena-text, #EEF1E8)";
const DISPLAY = "var(--arena-font-display)";
const BODY = "var(--arena-font-body)";
const MONO = "var(--arena-font-mono)";
import { TYPOGRAPHY_CSS } from "./arenaTypography.js";

export const ARENA_THEME_CSS = `
/* Step 291 (2026-12-22): board/friends/profile/wallet/tour header + landscape-gate dead rules removed; provably selector-only in production, no dynamic construction. */
/* Step 313 (2026-12-22): dead mode--1v1/--tournament rule + 20 fully-overridden earlier rules removed (later same-selector rules redeclare every property); cascade unchanged. */
/* Step 315 (2026-12-22): 35 dead declarations pruned from 12 partially-overridden rules below (later same-selector rule redeclares each; surviving declarations unchanged); cascade unchanged. */
/* ============ ground, type, shared ============ */
html, body { background: ${BG}; }
body { color: ${TEXT}; font-family: ${BODY}; }

/* Step 223E: keyboard focus must be visible on every
   control, not only the views that remembered a rule.
   :focus-visible only, so taps/clicks gain no outline. */
button:focus-visible, a:focus-visible,
input:focus-visible, select:focus-visible,
textarea:focus-visible, [role="button"]:focus-visible,
[tabindex]:focus-visible {
    outline: 2px solid var(--arena-lime, #C6FF5A);
    outline-offset: 2px;
}
.p3d-btn {
    min-height: 41px;
    font: 800 clamp(13px, 1vw, 15px)/1 ${DISPLAY};
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #070A07;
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
    background: ${CARD2}; color: rgba(238, 241, 232, 0.45);
    border-color: rgba(255,255,255,0.08); box-shadow: none; cursor: default;
}
.p3d-btn--secondary, .p3d-btn--ghost {
    background: transparent; color: ${TEXT};
    border: 1px solid rgba(238, 241, 232, 0.18); box-shadow: none;
}
/* Its own hover (2026-12-07): the lime one above kept the light text,
   so RETURN TO LOBBY and KEEP PLAYING went light-on-lime, hard to read.
   On a phone that happens whenever the last tap lands where the button
   then appears. */
.p3d-btn--secondary:hover, .p3d-btn--ghost:hover {
    background: rgba(238, 241, 232, 0.08); filter: none;
    border-color: rgba(238, 241, 232, 0.32);
}
.p3d-btn--danger { background: transparent; color: #FF7A7A; border: 1px solid rgba(255,122,122,0.5); box-shadow: none; }
.p3d-btn--danger:hover { background: rgba(255,122,122,0.12); filter: none; }
.p3d-hud__exit { background: rgba(7,10,7,0.85); color: ${TEXT}; border: 1px solid rgba(255,255,255,0.14); box-shadow: none; padding: 10px 14px; }
.p3d-hud__exit:hover { background: rgba(7,10,7,0.95); border-color: rgba(255,122,122,0.5); color: #FF7A7A; }
.p3d-exit__title { font: 800 22px/1 ${DISPLAY}; letter-spacing: 0.04em; color: ${TEXT}; }
.p3d-exit__stake { color: ${GOLD}; font-family: ${DISPLAY}; }

.p3d-over {
    position: absolute; inset: 0; display: grid; place-items: center;
    background: rgba(7,10,7, 0.72); backdrop-filter: blur(6px);
    opacity: 0; pointer-events: none; visibility: hidden;
    transition: opacity var(--arena-motion-base, 200ms) ease, visibility var(--arena-motion-base, 200ms);
}
.p3d-over--show { opacity: 1; pointer-events: auto; visibility: visible; }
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
#app.p3d-off-table .p3d-power__label,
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
    color: #070A07; font: 800 13px/1 ${DISPLAY};
}
.p3d-lobby__balance-block .p3d-lobby__label { display: none; }
.p3d-lobby__balance-block .p3d-lobby__value, .p3d-lobby__value {
    color: ${GOLD}; font: 800 clamp(15px, 1.3vw, 18px)/1 ${DISPLAY}; letter-spacing: 0.02em;
}
.p3d-lobby__wallet > .p3d-btn {
    width: 40px; height: 40px; padding: 0; border-radius: 50%; font-size: 0;
    display: inline-grid; place-items: center;
}
.p3d-lobby__wallet > .p3d-btn::before { content: "+"; font: 800 24px/1 ${DISPLAY}; color: #070A07; }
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
    font: 800 clamp(34px, 5vw, 56px)/0.95 ${DISPLAY}; letter-spacing: 0.02em;
    color: ${TEXT};
    background: linear-gradient(180deg, #EEF1E8 0%, #A9B2A2 100%);
    -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent;
}
.p3d-lobby__tagline {
    color: ${LIME}; font: 600 clamp(11px, 1vw, 13px)/1.4 ${BODY}; letter-spacing: 0.26em;
}

.p3d-lobby__mode { border-radius: 16px; }
.p3d-lobby__mode-sub { letter-spacing: 0.02em; text-transform: none; }
.p3d-lobby__mode-count { border: 0; }

.p3d-lobby__venue-head { display: flex; align-items: center; gap: 14px; margin: 6px 0 14px; }
.p3d-lobby__venue-titles .p3d-lobby__heading { margin: 0; }
.p3d-lobby__venue-mode { margin-top: 5px; color: rgba(238,241,232,0.6); font: 500 12px/1.4 ${BODY}; }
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
    background: radial-gradient(ellipse at 50% 40%, #0D120D 0%, #070A07 80%);
    margin-bottom: 8px; position: relative; overflow: hidden;
}
/* The city scene sits under a soft shade that deepens toward the
   bottom, so the little table in front of it reads; the venue's own
   light comes down from the top. */
.p3d-room__preview::before {
    content: ""; position: absolute; inset: 0; z-index: 1; pointer-events: none;
    background:
        linear-gradient(180deg, transparent 42%, rgba(7,10,7,0.6) 100%),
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
.p3d-room__subtitle { color: rgba(238,241,232,0.55); font: 500 11px/1.3 ${BODY}; }
.p3d-room__fee {
    display: inline-flex; align-items: baseline; gap: 4px; margin: 6px 0 2px;
    font: 800 clamp(18px, 1.6vw, 22px)/1 ${DISPLAY}; color: ${GOLD};
}
.p3d-room__fee::before { content: "ENTRY"; font: 700 11px/1 ${BODY}; letter-spacing: 0.16em; color: rgba(238,241,232,0.45); margin-right: 4px; }
.p3d-room__prize-label { font: 700 11px/1 ${BODY}; letter-spacing: 0.16em; color: rgba(238,241,232,0.45); margin-top: 6px; }
.p3d-room__prize { color: ${LIME}; font: 800 clamp(14px, 1.2vw, 16px)/1.2 ${DISPLAY}; }
.p3d-room__play { margin-top: 10px; }
.p3d-room__lock { color: ${GOLD2}; font: 600 11px/1.3 ${BODY}; }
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
.p3d-lobby__track .p3d-room__live { grid-area: live; font-size: 12px; }

/* PLAY AGAIN: the last table, under the modes */
.p3d-lobby__again {
    background: ${CARD1}; border: 1px solid rgba(198, 255, 90, 0.3); border-radius: 16px;
    box-shadow: inset 0 0 0 1px rgba(0,0,0,0.4), 0 0 24px rgba(155,226,45,0.06);
}
.p3d-lobby__again-label { color: ${LIME}; font: 700 11px/1 ${BODY}; letter-spacing: 0.2em; opacity: 1; }
.p3d-lobby__again-table { color: ${TEXT}; font: 800 18px/1.1 ${DISPLAY}; letter-spacing: 0.05em; }
.p3d-lobby__again-prize { color: rgba(238,241,232,0.6); font: 500 12px/1.3 ${BODY}; opacity: 1; }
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
.p3d-install__title { color: ${LIME}; font: 700 11px/1.1 ${BODY}; letter-spacing: 0.18em; }
.p3d-install__sub { color: ${TEXT}; font: 500 13px/1.3 ${BODY}; }
.p3d-lobby .p3d-install__go { flex: 0 0 auto; min-height: 44px; padding: 0 14px; font-size: 13px; }
.p3d-install__close {
    flex: 0 0 auto; width: 44px; height: 44px; border: 0; border-radius: 12px;
    background: transparent; color: rgba(238,241,232,0.6); font: 400 22px/1 ${BODY}; cursor: pointer;
}
.p3d-install__close:hover { color: ${TEXT}; }
.p3d-install__steps {
    margin: 10px 0 2px; padding: 0 0 0 22px; color: rgba(238,241,232,0.78);
    font: 500 13px/1.5 ${BODY};
}

/* PRACTICE: free games against the computer, under the paid modes
   (2026-12-07). Quieter than a mode card - no gold, no prize - so it
   never reads as one of the money tables. */
.p3d-lobby__practice {
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;
    margin: 12px 0 clamp(14px, 3vw, 22px); padding: 12px 14px; border-radius: 16px;
    background: rgba(255,255,255,0.03); border: 1px dashed rgba(238,241,232,0.22);
}
.p3d-lobby__practice-info { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.p3d-lobby__practice-label { color: ${LIME}; font: 700 11px/1 ${BODY}; letter-spacing: 0.2em; }
.p3d-lobby__practice-title { color: ${TEXT}; font: 800 16px/1.1 ${DISPLAY}; letter-spacing: 0.04em; }
.p3d-lobby__practice-sub { color: rgba(238,241,232,0.6); font: 500 12px/1.3 ${BODY}; }
.p3d-lobby__practice-levels { display: flex; flex-wrap: wrap; gap: 6px; flex: 0 0 auto; }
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
.p3d-lobby__track > .p3d-room { display: grid; align-content: start; }
.p3d-lobby__track > .p3d-room--active { border-color: var(--p3d-room-active, ${LIME}); }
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
.p3d-lobby__track .p3d-room__prize-label { grid-area: plabel; margin: 0; }
.p3d-lobby__arrow {
    background: ${CARD1}; color: ${TEXT}; border: 1px solid rgba(198,255,90,0.3);
    font: 800 26px/1 ${DISPLAY};
}
.p3d-lobby__arrow:hover:not(:disabled) { border-color: ${LIME}; color: ${LIME}; }
.p3d-lobby__dot { --p3d-dot: rgba(238,241,232,0.22); --p3d-dot-on: ${LIME}; }
.p3d-lobby__swipe-hint { color: rgba(238,241,232,0.45); font: 600 11px/1 ${BODY}; letter-spacing: 0.2em; text-transform: uppercase; }

/* nav: a bottom tab bar on phones, a side rail on wide screens */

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

    
    
    /* top to bottom: the lime "you are here" bar, the icon, the name */

    .p3d-lobby__nav-icon { width: 23px; height: 23px; }
    
    /* SOON rides on the icon's corner, so FRIENDS lines up with the rest */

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
    background: ${CARD2}; border: 1px solid rgba(238, 241, 232, 0.2);
    box-shadow: 0 14px 36px rgba(0, 0, 0, 0.6);
    font: 600 14px/1.4 ${BODY}; color: ${TEXT}; text-align: center;
    opacity: 1; cursor: pointer; pointer-events: auto;
    animation: p3d-toast-in 240ms cubic-bezier(0.2, 0.8, 0.2, 1);
    transition: opacity 300ms ease, transform 300ms ease;
}
.p3d-lobby .p3d-lobby__status--ok:not(:empty) { border-color: rgba(198, 255, 90, 0.55); }
.p3d-lobby .p3d-lobby__status--warn:not(:empty) { border-color: rgba(242, 193, 78, 0.6); }
.p3d-lobby .p3d-lobby__status--error:not(:empty) { border-color: rgba(255, 122, 122, 0.6); color: #FF7A7A; }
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

/* Profile NET RESULT (2026-12-07): lime when ahead, red when down,
   plain at zero. The sign is in the text too, so colour is never
   the only way to tell. */
.p3d-stat__value--up { color: ${LIME}; }
.p3d-stat__value--down { color: #FF7A7A; }

/* Step 283 (2026-12-22): the legacy searching-card rules
   (.p3d-search, --found, __radar/__ring/__ball/__clock/
   __seat/__seat--them/__vs-mid and the p3d-search-ping
   keyframes) were removed: no production DOM
   creator exists - the searching screen is ProtoVenues'
   proto radar/clock/seats. Audit: step283 summary.
   Step 289 (2026-12-22): the standalone searching title/
   room/vs/fee rules were then proven dead the same way
   (selector-only; ProtoVenues owns the searching screen)
   and removed here and from LobbyView's sheet. */

/* ============ WALLET ============ */
.p3d-wallet { background: ${BG}; color: ${TEXT}; }

.p3d-wallet__history {
    background: ${CARD1}; border: 1px solid rgba(198,255,90,0.18); border-radius: 18px;
}

.p3d-wallet__total { font: 800 clamp(36px, 5vw, 48px)/1 ${DISPLAY}; color: ${GOLD}; }
.p3d-wallet__actions { display: flex; gap: 10px; }
.p3d-wallet__action {
    flex: 1 1 0; display: flex; flex-direction: row; align-items: center; justify-content: center; gap: 8px;
    min-height: 54px; padding: 12px 14px; border-radius: 14px; cursor: pointer;
    background: linear-gradient(180deg, ${LIME} 0%, ${LIME2} 100%); color: #070A07;
    border: 1px solid rgba(198,255,90,0.55); box-shadow: 0 6px 18px rgba(155,226,45,0.18);
}
.p3d-wallet__action-label { font: 800 16px/1 ${DISPLAY}; letter-spacing: 0.08em; text-transform: uppercase; }

.p3d-wallet__action + .p3d-wallet__action, .p3d-wallet__action:disabled {
    background: transparent; color: ${TEXT}; border: 1px solid rgba(198,255,90,0.35); box-shadow: none;
}
.p3d-wallet__action:disabled { color: rgba(238,241,232,0.5); border-color: rgba(255,255,255,0.12); cursor: default; }

.p3d-wallet__row { background: ${CARD1}; border: 1px solid rgba(255,255,255,0.06); border-radius: 14px; }

.p3d-wallet__row-amount { font: 800 15px/1 ${DISPLAY}; }
.p3d-wallet__row--credit .p3d-wallet__row-amount { color: ${LIME}; }
.p3d-wallet__row--debit .p3d-wallet__row-amount { color: ${TEXT}; }
.p3d-wallet__empty, .p3d-wallet__reason { color: rgba(238,241,232,0.5); }

/* deposit view */
.p3d-deposit { background: ${CARD1}; border-color: rgba(198,255,90,0.18); border-radius: 18px; color: ${TEXT}; }
.p3d-deposit__title { font: 800 24px/1 ${DISPLAY}; }
.p3d-deposit__amount { color: ${GOLD}; font-family: ${DISPLAY}; }
.p3d-deposit__chip { background: ${CARD2}; border: 1px solid rgba(198,255,90,0.25); color: ${TEXT}; border-radius: 999px; }
.p3d-deposit__chip[aria-pressed="true"] {
    background: rgba(198,255,90,0.14); border-color: ${LIME}; color: ${LIME};
}
.p3d-deposit__stage { color: ${LIME}; }
.p3d-deposit__stage--bad { color: #FF7A7A; }
/* the primary action is the lime action every other screen uses */
.p3d-deposit__primary {
    background: linear-gradient(180deg, ${LIME} 0%, ${LIME2} 100%); color: #070A07;
    border: 1px solid rgba(198, 255, 90, 0.55); box-shadow: 0 6px 18px rgba(155, 226, 45, 0.18);
    font: 800 16px/1 ${DISPLAY}; letter-spacing: 0.08em;
}
.p3d-deposit__ghost { font-family: ${DISPLAY}; letter-spacing: 0.08em; border-color: rgba(238,241,232,0.18); }
/* a TRC-20 address is 34 characters: small enough to sit on one line
   on a phone, so it can be read against the wallet app's copy */
.p3d-deposit__addr { font: 500 12px/1.4 ${MONO}; letter-spacing: 0; }
/* STATUS: the design's tracker - lime done, blue in progress, grey to come */
.p3d-deposit__status {
    border: 1px solid #283528; border-radius: 18px;
    background: linear-gradient(180deg, #161F16 0%, #0D120D 100%);
    box-shadow: inset 0 1px 0 rgba(198,255,90,0.12), 0 12px 28px rgba(0,0,0,0.5);
}
.p3d-deposit__status-title { font: 700 14px/1 ${DISPLAY}; letter-spacing: 0.08em; color: #A9B2A2; opacity: 1; }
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
.p3d-login__msg--busy { color: rgba(238,241,232,0.6); }
.p3d-login__switch { color: rgba(238,241,232,0.6); font: 500 13px/1.4 ${BODY}; margin-top: 14px; text-align: center; }
.p3d-login__link { color: ${LIME}; font: 700 13px/1.4 ${BODY}; text-decoration: none; border-bottom: 1px solid rgba(198,255,90,0.4); }
.p3d-login__link:hover { color: ${TEXT}; border-bottom-color: ${TEXT}; }

/* ============ RESULT ============ */
.p3d-result { color: ${TEXT}; }
.p3d-result__eyebrow { color: rgba(238,241,232,0.5); font: 700 11px/1 ${BODY}; letter-spacing: 0.2em; }
.p3d-result__verdict { font: 800 clamp(40px, 6vw, 64px)/1 ${DISPLAY}; letter-spacing: 0.02em; }
.p3d-result__verdict--win { color: ${LIME}; text-shadow: 0 0 30px rgba(198,255,90,0.35); }
.p3d-result__verdict--loss { color: #FF7A7A; }
.p3d-result__vs { font: 700 13px/1.3 ${BODY}; color: rgba(238,241,232,0.7); }
.p3d-result__cell { background: ${CARD2}; border: 1px solid rgba(255,255,255,0.06); border-radius: 14px; }
.p3d-result__label { font: 600 11px/1 ${BODY}; letter-spacing: 0.14em; color: rgba(238,241,232,0.5); }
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
    background: rgba(7, 10, 7, 0.82); border: 1px solid rgba(255,255,255,0.08);
    border-radius: 14px; backdrop-filter: blur(8px);
}
.p3d-player--active { border-color: rgba(198,255,90,0.6); box-shadow: 0 0 0 1px rgba(198,255,90,0.25), 0 0 24px rgba(155,226,45,0.18); }
.p3d-player__name { font: 800 14px/1 ${DISPLAY}; letter-spacing: 0.06em; color: ${TEXT}; }
.p3d-player__group { font: 600 11px/1 ${BODY}; letter-spacing: 0.14em; color: rgba(238,241,232,0.55); }
.p3d-player--active .p3d-player__group { color: ${LIME}; }
.p3d-player__avatar { background: ${CARD2}; border: 2px solid rgba(198,255,90,0.35); color: ${LIME}; font-family: ${DISPLAY}; font-weight: 800; }
.p3d-player__turn { color: ${LIME}; font: 800 11px/1 ${DISPLAY}; letter-spacing: 0.16em; }
.p3d-player--active .p3d-player__turn::before { content: "● "; font-size: 7px; vertical-align: 1px; }
.p3d-mobile-player__header { display: flex; align-items: center; gap: 6px; }
.p3d-mobile-player__group { font: 600 11px/1 ${BODY}; letter-spacing: 0.1em; color: rgba(238,241,232,0.55); }
.p3d-player__eight--ready { box-shadow: 0 0 0 2px ${LIME}; }
.p3d-mobile-player { background: rgba(7, 10, 7, 0.85); border: 1px solid rgba(255,255,255,0.08); border-radius: 12px; }
.p3d-mobile-player__header { font: 800 12px/1 ${DISPLAY}; letter-spacing: 0.06em; }
.p3d-mobile-player__count { color: ${LIME}; font-family: ${DISPLAY}; }
.p3d-mobile-ball--potted { opacity: 0.18; filter: grayscale(1); }
.p3d-turnclock { background: rgba(7, 10, 7, 0.85); border: 1px solid rgba(198,255,90,0.3); border-radius: 999px; }
.p3d-turnclock__value { font: 800 16px/1 ${DISPLAY}; color: ${LIME}; }
.p3d-turnclock__label { font: 600 11px/1 ${BODY}; letter-spacing: 0.14em; color: rgba(238,241,232,0.55); }
.p3d-turnclock--urgent { border-color: #FF7A7A; }
.p3d-turnclock--urgent .p3d-turnclock__value { color: #FF7A7A; }
.p3d-banner { background: rgba(7, 10, 7, 0.9); border: 1px solid rgba(255,255,255,0.1); border-radius: 14px; backdrop-filter: blur(8px); }
.p3d-banner__title { font: 800 22px/1 ${DISPLAY}; letter-spacing: 0.04em; }
.p3d-banner--good .p3d-banner__title { color: ${LIME}; }
.p3d-banner--bad .p3d-banner__title { color: #FF7A7A; }
.p3d-banner__detail { color: rgba(238,241,232,0.7); font: 500 12px/1.3 ${BODY}; }
.p3d-strip { background: rgba(7, 10, 7, 0.85); border: 1px solid rgba(198,255,90,0.25); border-radius: 999px; color: ${TEXT}; font: 600 12px/1 ${BODY}; }
.p3d-strip--bad { border-color: rgba(255,122,122,0.5); color: #FF7A7A; }
.p3d-strip__hint { color: rgba(238,241,232,0.55); }
.p3d-power { background: rgba(7, 10, 7, 0.8); border: 1px solid rgba(255,255,255,0.08); border-radius: 12px; }
.p3d-power__label { font: 700 11px/1 ${BODY}; letter-spacing: 0.14em; color: rgba(238,241,232,0.6); }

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
    background: linear-gradient(to top, ${LIME3} 0%, ${LIME} 40%, ${GOLD2} 70%, #FF7A7A 100%);
    background-size: 100% calc(100% / max(var(--p, 1), 0.02));
    background-position: bottom;
    background-repeat: no-repeat;
    box-shadow: inset 0 2px 0 rgba(255,255,255,0.55);
}
.p3d-power__grip { display: none; }
.p3d-power--interactive .p3d-power__grip {
    display: block; position: absolute; left: -6px; right: -6px; height: 16px;
    border-radius: 8px; pointer-events: none;
    background: linear-gradient(180deg, #EEF1E8, #A9B2A2);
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
    opacity: 0.8; transition: opacity 160ms ease;
    pointer-events: none;
}
.p3d-power--live .p3d-power__track::before,
.p3d-power--live .p3d-power__track::after { opacity: 0; }
.p3d-hud__keys { color: rgba(238,241,232,0.45); font: 500 11px/1.3 ${BODY}; }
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
    display: grid; place-items: center; font: 800 11px/1 ${BODY}; color: #111;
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
    background: #070A07; color: #3a4335; font-size: 11px;
    box-shadow: inset 0 2px 4px rgba(0,0,0,0.95), inset 0 -1px 0 rgba(255,255,255,0.07);
}
@media (orientation: portrait) and (max-width: 700px) {
    .p3d-mobile-balls { display: none; }
    .p3d-hud__players {
        top: max(6px, env(safe-area-inset-top)); left: 8px; right: 8px;
        width: auto; transform: none; justify-content: space-between; gap: 0;
    }
    .p3d-player {
        width: min(158px, calc(50% - 30px)); padding: 4px 6px 5px 5px; border-radius: 14px;
        background: linear-gradient(180deg, rgba(32,41,26,0.97), rgba(13,18,13,0.97));
        border: 1px solid rgba(255,255,255,0.10);
        box-shadow: inset 0 1px 0 rgba(255,255,255,0.08), 0 10px 22px rgba(0,0,0,0.6);
    }
    .p3d-player--active {
        border-color: ${LIME2};
        box-shadow: inset 0 1px 0 rgba(255,255,255,0.1), 0 10px 22px rgba(0,0,0,0.6), 0 0 18px rgba(155,226,45,0.4);
    }
    .p3d-player__top { flex-wrap: nowrap; gap: 7px; align-items: flex-start; }
    .p3d-player__avatar {
        width: 32px; height: 32px; border-radius: 9px; font: 800 13px/1 ${DISPLAY};
        background: radial-gradient(circle at 35% 25%, #4c5747 0%, #20291A 55%, #0D120D 100%);
        border: 1px solid #283528; color: ${LIME};
    }
    .p3d-player__name { font: 800 14px/1 ${DISPLAY}; letter-spacing: 0; padding-top: 3px; }
    .p3d-player__turn { display: none; }
    .p3d-player__status {
        display: block; margin: -15px 0 0 39px; min-height: 11px;
        font: 700 11px/1 ${DISPLAY}; letter-spacing: 0; color: #A9B2A2;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .p3d-player__status--on .p3d-player__state { color: ${LIME2}; }
    .p3d-player__count { color: ${TEXT}; font-weight: 700; }
    .p3d-player__of { color: #A9B2A2; }
    /* "4/7" says it; the word did not fit the card. */
    .p3d-player__potted { display: none; }
    .p3d-player__chips { display: flex; gap: 2px; margin-top: 4px; }
    .p3d-player:nth-child(2) .p3d-player__top { flex-direction: row-reverse; }
    .p3d-player:nth-child(2) .p3d-player__name { text-align: right; }
    .p3d-player:nth-child(2) .p3d-player__status { margin: -15px 39px 0 0; text-align: right; }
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
        background: conic-gradient(var(--ring, ${LIME2}) 0 var(--left, 100%), #20291A var(--left, 100%) 100%);
        box-shadow: 0 0 0 3px #161F16, 0 0 0 4px rgba(255,255,255,0.10), 0 8px 18px rgba(0,0,0,0.65), 0 0 15px rgba(155,226,45,0.4);
    }
    .p3d-turnclock::before {
        content: ""; position: absolute; inset: 5px; border-radius: 50%;
        background: radial-gradient(circle at 50% 30%, #0D120D, #070A07);
    }
    .p3d-turnclock__value { position: relative; font: 800 25px/1 ${DISPLAY}; color: ${TEXT}; }
    .p3d-turnclock__label { display: none; }
    .p3d-turnclock--urgent {
        --ring: #FF7A7A;
        box-shadow: 0 0 0 3px #161F16, 0 0 0 4px rgba(255,255,255,0.10), 0 8px 18px rgba(0,0,0,0.65), 0 0 15px rgba(255,122,122,0.45);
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
        border: 1px solid rgba(255,122,122,0.5); background: rgba(22,31,22,0.92); color: #FF7A7A;
        font: italic 800 16px/1 ${DISPLAY}; letter-spacing: 0.02em;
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
    .p3d-hud__exit:hover { background: rgba(22,31,22,0.95); border-color: rgba(255,122,122,0.5); color: #FF7A7A; }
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
    .p3d-hud__match-line { font: 700 max(11px, min(15px, 3.8vw))/1 ${DISPLAY}; color: #EEF1E8; white-space: nowrap; }
    .p3d-hud__match-turn--mine { color: ${LIME2}; }
    .p3d-hud__match-turn--bad { color: #FF7A7A; }
    .p3d-hud__match-hint { font: 600 11px/1.2 ${BODY}; color: #A9B2A2; }
    /* The prize stands in the column on the right, over POWER and
       centred on it (2026-12-07): the coin, who gets it, the amount.
       Out of the way of the table, which now starts right under the
       top bar. Positioned from the match block it belongs to. */
    .p3d-hud__prize {
        position: absolute; top: 40px; right: -43px; width: 64px; box-sizing: border-box;
        display: flex; flex-direction: column; align-items: center; gap: 5px;
        padding: 8px 4px 9px; border-radius: 14px; text-align: center;
        border: 1px solid #283528; background: rgba(13,18,13,0.92);
        box-shadow: 0 8px 18px rgba(0,0,0,0.55);
    }
    .p3d-hud__prize-coin {
        width: 24px; height: 24px; border-radius: 50%; background: #F7D250;
        display: grid; place-items: center; font: 800 13px/1 ${BODY}; color: #070A07;
    }
    .p3d-hud__prize-words { display: flex; flex-direction: column; align-items: center; gap: 3px; line-height: 1; }
    .p3d-hud__prize-label { font: 600 11px/1.15 ${BODY}; color: #A9B2A2; }
    .p3d-hud__prize-amount { font: 800 14px/1.05 ${DISPLAY}; color: #F2C14E; white-space: normal; }
    /* The power bar (2026-12-07): a 44px capsule, tick marks down
       both sides of a groove, the grip riding the fill, and POWER
       over it as SPIN is under the spin control. */
    .p3d-power {
        right: calc(max(6px, env(safe-area-inset-right)) + 9px); left: auto; top: 300px; bottom: auto;
        width: 38px; max-height: 430px; border-radius: 19px;
        border: 1px solid rgba(255,255,255,0.10);
        box-shadow: inset 0 1px 0 rgba(255,255,255,0.06), 0 10px 22px rgba(0,0,0,0.6);
        background:
            repeating-linear-gradient(to top, rgba(238,241,232,0.24) 0 1px, transparent 1px 10%) 6px 14px / 5px calc(100% - 28px) no-repeat,
            repeating-linear-gradient(to top, rgba(238,241,232,0.24) 0 1px, transparent 1px 10%) right 6px top 14px / 5px calc(100% - 28px) no-repeat,
            linear-gradient(180deg, #161F16, #070A07);
    }
    .p3d-power__track {
        inset: 14px auto 14px 50%; width: 14px; margin-left: -7px; border-radius: 7px;
        background: #070A07;
        box-shadow: inset 0 2px 5px rgba(0,0,0,0.95), inset 0 0 0 1px rgba(255,255,255,0.05);
    }
    .p3d-power--interactive .p3d-power__grip {
        left: 5px; right: 5px; height: 18px; border-radius: 9px;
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
        left: auto; right: max(6px, env(safe-area-inset-right)); bottom: max(64px, env(safe-area-inset-bottom));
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
        background: linear-gradient(180deg, rgba(32,41,26,0.97), rgba(13,18,13,0.97));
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
        background: radial-gradient(circle at 35% 25%, #4c5747 0%, #20291A 55%, #0D120D 100%);
        border: 1px solid #283528; color: ${LIME};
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
        font: 700 11px/1.15 ${DISPLAY}; letter-spacing: 0; color: #A9B2A2;
        white-space: normal;
    }
    .p3d-player__status--on .p3d-player__state { color: ${LIME2}; }
    .p3d-player__chips { display: flex; flex-wrap: wrap; gap: 2px; margin-top: 5px; }

    .p3d-hud__exit {
        top: 6px; left: max(6px, env(safe-area-inset-left));
        width: 84px; height: 34px; min-height: 34px; padding: 0; border-radius: 10px;
        display: inline-flex; align-items: center; justify-content: center; gap: 5px;
        border: 1px solid rgba(255,122,122,0.5); background: rgba(22,31,22,0.92); color: #FF7A7A;
        font: italic 800 15px/1 ${DISPLAY}; letter-spacing: 0.02em;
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
        bottom: max(48px, env(safe-area-inset-bottom));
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
            repeating-linear-gradient(to top, rgba(238,241,232,0.24) 0 1px, transparent 1px 10%) 6px 14px / 5px calc(100% - 28px) no-repeat,
            repeating-linear-gradient(to top, rgba(238,241,232,0.24) 0 1px, transparent 1px 10%) right 6px top 14px / 5px calc(100% - 28px) no-repeat,
            linear-gradient(180deg, #161F16, #070A07);
    }
    .p3d-power__track {
        inset: 14px auto 14px 50%; width: 14px; margin-left: -7px; border-radius: 7px;
        background: #070A07;
        box-shadow: inset 0 2px 5px rgba(0,0,0,0.95), inset 0 0 0 1px rgba(255,255,255,0.05);
    }
    .p3d-power--interactive .p3d-power__grip {
        left: 5px; right: 5px; height: 18px; border-radius: 9px;
    }
    .p3d-power__label { display: none; }

    /* The hint line: in the left column, under player one's card. */
    .p3d-strip {
        top: 150px; bottom: auto; left: max(6px, env(safe-area-inset-left)); right: auto;
        transform: none; width: 84px; box-sizing: border-box;
        padding: 5px 6px; border-radius: 10px; font-size: 11px; line-height: 1.25;
        text-align: center; white-space: normal;
    }
}
/* ---- SMALL PHONES (2026-12-08): what a check of every screen at
 * 320 to 430px wide, and sideways, turned up ---- */
/* The leaderboard's title ran under BACK TO LOBBY at 320px. */

/* On a short screen the venue card and its JOIN button were pushed
   below the fold by the friends card: while a venue is being chosen,
   the friends card steps aside. */
@media (max-height: 700px) {
    .p3d-lobby:has(.p3d-lobby__venue:not([style*="none"])) .p3d-lobby__friends { display: none; }
}
/* The wallet opened blank for a second while its balance loaded. */

/* "Create an account" and "Sign in" were 23px tall: a finger needs more. */
.p3d-login__link { display: inline-block; padding: 10px 6px; margin: -10px -6px; }
.p3d-over__winner { font: 800 clamp(28px, 4vw, 40px)/1 ${DISPLAY}; color: ${LIME}; text-align: center; letter-spacing: 0.02em; }
.p3d-login__form { gap: 10px; }
.p3d-login__form .p3d-btn { width: 100%; min-height: 50px; font-size: 16px; margin-top: 4px; }
.p3d-over__reason { color: rgba(238,241,232,0.7); }

/* ============ LEADERBOARD / PROFILE / TOURNAMENTS (shared surfaces) ============ */
.p3d-profile, .p3d-tjoin { color: ${TEXT}; }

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
.p3d-tour .p3d-over__card,
.p3d-tdet .p3d-over__card {
    background: ${BG};
    box-shadow: none;
}
@media (max-width: 900px) {
    .p3d-board .p3d-board__card,
    .p3d-friends .p3d-friends__card,
    .p3d-profile .p3d-over__card,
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
    /* Step 353 batch 1: Ranks card was capped 720px while
       its grid reserved a 300px rail, cropping every row
       to ~138px (unreadable names in Sir's video). The
       card is the protoPage body: full shell width. */
    .p3d-board .p3d-board__card { width: 100%; }
    .p3d-friends .p3d-friends__card {
        width: min(1400px, 100%); }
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
    0%, 35% { color: #FF7A7A; text-shadow: 0 0 14px rgba(255, 122, 122, 0.55); }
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
.p3d-login__soon,
.p3d-board__tier,
.p3d-profile__badge,
.p3d-profile__meta,
.p3d-bar__label,
.p3d-bar__label span,
.p3d-tour__empty,
.p3d-lobby__practice-label,
.p3d-cue__tier { font-size: 11px; }
/* The match cards' status line stays at 10.5px: at 11 "YOUR SHOT ·
   OPEN TABLE" no longer fitted its card and was cut short. */
.p3d-tour__empty { font-size: 14px; }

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

.p3d-friends__title,
.p3d-tour__title {
    font: italic 800 clamp(28px, 7.6vw, 40px)/0.95 ${DISPLAY}; letter-spacing: 0.01em;
    text-transform: uppercase; color: #fff; opacity: 1; margin: 0; text-align: left;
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
    .p3d-skel__bar { animation: none; }
}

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
        linear-gradient(180deg, #161F16 0%, #070A07 100%);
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
    font: 800 11px/1.3 ${DISPLAY}; letter-spacing: 0.08em;
    color: #070A07; background: rgb(var(--mode));
    -webkit-background-clip: border-box; background-clip: border-box; -webkit-text-fill-color: #070A07;
}
.p3d-lobby__mode-info { order: 2; display: flex; flex-direction: column; gap: 2px; align-items: flex-start; text-align: left; min-width: 0; max-width: 100%; }
.p3d-lobby__mode-prize {
    font: 800 clamp(22px, 6.4vw, 30px)/1 ${DISPLAY}; letter-spacing: 0.01em; white-space: nowrap;
    color: #fff; text-shadow: 0 0 18px rgba(var(--mode), 0.55);
}
.p3d-lobby__mode-name { color: rgb(var(--mode)); font: 800 12px/1.15 ${DISPLAY}; letter-spacing: 0.06em; }
.p3d-lobby__mode-sub { color: rgba(238,241,232,0.62); font: 500 11px/1.25 ${BODY}; }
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
    background: linear-gradient(180deg, #161F16 0%, #0D120D 100%);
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
        linear-gradient(180deg, rgba(7,10,7,0.05) 30%, rgba(7,10,7,0.55) 66%, rgba(7,10,7,0.96) 100%),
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
    font: 800 clamp(24px, 7vw, 32px)/1 ${DISPLAY}; letter-spacing: 0.04em; color: #fff;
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
    font: 800 clamp(20px, 5.6vw, 26px)/1 ${DISPLAY}; white-space: nowrap;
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
    font: 700 11px/1 ${BODY}; letter-spacing: 0.16em; margin: 0;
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
    font: 700 11px/1 ${BODY}; letter-spacing: 0.16em; color: rgba(238,241,232,0.5);
}
.p3d-lobby__dot {
    width: auto; min-width: 44px; height: 36px; padding: 0 10px; border-radius: 999px;
    border: 1px solid rgba(255,255,255,0.14); background: rgba(255,255,255,0.04);
    scroll-snap-align: center; transition: background 160ms ease, border-color 160ms ease;
}
.p3d-lobby__dot::before { display: none; }
.p3d-lobby__dot::after {
    content: attr(data-fee); position: static;
    font: 800 13px/1 ${DISPLAY}; letter-spacing: 0.02em; color: rgba(238,241,232,0.72);
}
.p3d-lobby__dot--on { width: auto; background: ${LIME}; border-color: ${LIME}; }
.p3d-lobby__dot--on::after { color: #070A07; }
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
    background-image: radial-gradient(120% 46% at 50% 0%, rgba(255,122,122,0.16) 0%, rgba(255,122,122,0) 70%);
    border-color: rgba(255,122,122,0.35);
}
.p3d-result__delta {
    display: inline-block; margin-top: 6px; padding: 5px 12px; border-radius: 999px;
    background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.12);
}
.p3d-result__delta.p3d-result__value--up { background: rgba(198,255,90,0.10); border-color: rgba(198,255,90,0.4); }
.p3d-result__delta.p3d-result__value--down { background: rgba(255,122,122,0.10); border-color: rgba(255,122,122,0.4); }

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
    font: 500 11.5px/1.35 ${BODY}; color: rgba(238, 241, 232, 0.72);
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
    background: linear-gradient(to bottom, ${LIME3} 0%, ${LIME} 40%, ${GOLD2} 70%, #FF7A7A 100%);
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
 * The link at the end of the rules line. Words only.
 * (Step 283, 2026-12-22: the OPPONENT FOUND card's
 * __ratings/__fair rules went with the legacy searching
 * card above - no production DOM creator.) */
.p3d-lobby__rules { flex-wrap: wrap; }
.p3d-lobby__rules-text { flex: 1 1 180px; }
.p3d-lobby__fair {
    flex: 0 0 auto; margin-left: auto; min-height: 32px; padding: 0 12px;
    border-radius: 999px; border: 1px solid rgba(198, 255, 90, 0.45);
    background: rgba(198, 255, 90, 0.08); color: ${LIME};
    font: 800 11px/1 ${DISPLAY}; letter-spacing: 0.14em; cursor: pointer;
}

/* ---- REPORT THIS MATCH (2026-12-08) ----
 * A quiet link under the result card's buttons, four reasons, and
 * one line saying the report arrived. */
.p3d-result__report { margin-top: 12px; display: flex; flex-direction: column; align-items: center; gap: 8px; }
.p3d-result__report-link {
    min-height: 36px; padding: 0 10px; border: 0; background: none; cursor: pointer;
    color: rgba(238, 241, 232, 0.6); font: 500 12.5px/1 ${BODY}; text-decoration: underline;
}
.p3d-result__report-title { font: 800 11px/1 ${DISPLAY}; letter-spacing: 0.16em; color: rgba(238, 241, 232, 0.7); }
.p3d-result__report-list { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; width: 100%; }
.p3d-result__report-reason {
    min-height: 44px; padding: 6px 8px; border-radius: 12px; cursor: pointer;
    border: 1px solid rgba(238, 241, 232, 0.18); background: rgba(0, 0, 0, 0.3);
    color: ${TEXT}; font: 600 12.5px/1.2 ${BODY};
}
.p3d-result__report-note { text-align: center; font: 500 12.5px/1.4 ${BODY}; color: rgba(238, 241, 232, 0.66); }
.p3d-result__report-note--ok { color: ${LIME}; }
.p3d-result__cell-note { margin-top: 4px; font: 500 11px/1.2 ${BODY}; color: rgba(238, 241, 232, 0.55); letter-spacing: 0.02em; }
.p3d-result__report-list { margin-bottom: 2px; }

/* ---- THE LEAGUE TAB AND THE STREAK CHIP (2026-12-08) ---- */
button.p3d-board__tab { border: 0; cursor: pointer; appearance: none; -webkit-appearance: none; min-width: 0; }
button.p3d-board__tab.p3d-board__tab--on:not(.p3d-board__tab--current) {
    background: none; box-shadow: none; color: rgba(238, 241, 232, 0.72);
}
button.p3d-board__tab.p3d-board__tab--current { cursor: default; }
/* Four tabs on a phone: tighter letters, and the SOON badge under its label. */
@media (max-width: 480px) {
    
    .p3d-board__tab { padding: 0 4px; font-size: 11px; letter-spacing: 0.06em; flex-direction: column; gap: 2px; }
}
.p3d-board__league {
    display: flex; flex-direction: column; gap: 4px; margin: 0 0 10px; padding: 10px 12px;
    border: 1px solid rgba(198, 255, 90, 0.16); border-radius: 12px; background: rgba(198, 255, 90, 0.04);
}
.p3d-board__league-line { font: 500 12px/1.4 ${BODY}; color: rgba(238, 241, 232, 0.74); }
.p3d-board__league-line:first-child { font-weight: 700; color: ${LIME}; }
.p3d-board__league-last { color: rgba(238, 241, 232, 0.55); }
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
.p3d-lobby__streak-note { font: 500 12px/1.3 ${BODY}; color: rgba(238, 241, 232, 0.66); }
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

/* ============================================================
   STEP 328 BATCH B - CHROME / SYSTEMIC (desktop+landscape)
   Audit step324 ranked #1 chrome, #2 square grey, #3 no
   max-width/two-column. This sheet is kept last in <head>,
   so these rules lift every screen that uses the shared
   class families without editing screen files. Portrait
   phone layout is not changed by the chrome rules below.
   ============================================================ */

/* ---- container primitives screens inherit ---- */
/* Step 353 batch 1: 1100px shell killed (Sir wide video). */
.p3d-shell { width: 100%; margin-inline: auto;
    box-sizing: border-box; }
.p3d-two-col { display: grid; gap: 14px;
    grid-template-columns: 1fr; align-items: start; }
@media (orientation: landscape) and (min-width: 700px),
       (min-width: 1000px) {
    .p3d-two-col { grid-template-columns: 1fr 1fr; }
    .p3d-two-col--wide-first { grid-template-columns: 1.4fr 1fr; }
}

/* ---- #2 square grey -> rounded green-black ----
   Generic card/row/item families get the design radius;
   full-bleed page cards are excluded. Known grey
   surfaces get the design green gradient + hairline. */
[class*="__card"]:not(.p3d-lobby__card):not(.p3d-board__card):not(.p3d-friends__card):not(.p3d-tour__card):not(.p3d-login__card) {
    border-radius: 16px; }
[class*="__row"], [class*="__item"] { border-radius: 12px; }
.p3d-clubs__card, .p3d-clubs__row, .p3d-clubs__item,
.p3d-board__row, .p3d-history__row, .p3d-trust__row,
.p3d-settings__row, .p3d-notifications__item,
.p3d-friends__row, .p3d-chal__row, .p3d-replays__row,
.p3d-coach__row, .p3d-wallet__row {
    background: linear-gradient(180deg, #161F16, #0D120D);
    border: 1px solid #283528; }
.p3d-clubs__input, .p3d-clubs__select {
    border-radius: 12px; background: #0D120D;
    border: 1px solid #283528; color: #EEF1E8; }
.ms-card, .mp-card {
    background: linear-gradient(180deg, #161F16, #0D120D);
    border-color: #283528; border-radius: 16px; }
.ms-btn, .mp-btn, .ms-back, .mp-back { border-radius: 14px; }
.ms-btn--lime, .mp-btn--lime {
    background: linear-gradient(180deg, #C6FF5A, #C6FF5A 45%, #9BE22D); }

/* ---- #1 chrome on ms/mp pages (landscape/wide) ----
   Wordmark row above back+title, matching the Final*
   top bar; title lands near the design y~80. No balance
   pill here: ms/mp chrome carries no balance data, and
   inventing one would be a fake figure. Portrait phone
   keeps back+title at the top, unchanged. */
@media (orientation: landscape) and (min-width: 700px),
       (min-width: 1000px) {
    .ms-head, .mp-head { flex-wrap: wrap; row-gap: 6px; }
    /* Step421A1: pages with a real topbar brand (Goals,
       Spin, Practice) must not get a second wordmark. */
    .ms-page:not(:has(.ms-topbar)) .ms-head::before,
    .mp-page:not(:has(.mp-topbar)) .mp-head::before {
        content: "8BALLX"; flex: 1 0 100%;
        font: italic 800 24px/1 var(--arena-font-display);
        letter-spacing: 0.04em; color: #EEF1E8; }
    .ms-wrap, .mp-wrap { padding-top: 14px; }
}

/* ---- #3 wide caps: rows stop stretching ~1300px ---- */
@media (min-width: 1100px) {
    /* Step 353 batch 1: no 1100px centred column on wide;
       ms/mp task pages keep a design-like 1440px cap. */
    .p3d-clubs__body { max-width: none;
        width: 100%; box-sizing: border-box; }
    .ms-wrap, .mp-wrap { max-width: 1440px; }
}
/* px screens that never inject the proto supplement
   (Clubs et al.) still get rounded green surfaces. */
.px .cut, .px .dlg { border-radius: 16px; }
.px .li, .px .st { border-radius: 14px;
    background: linear-gradient(180deg, #161F16, #0D120D);
    border: 1px solid #283528; }
.px .b { border-radius: 14px; }
.px .in { border-radius: 12px; background: #0D120D; }
.px .tg, .px .pc { border-radius: 999px; }
/* Clubs header is hand-built .pt, not protoPage: give it
   the same wordmark row in landscape/wide. */
@media (orientation: landscape) and (min-width: 700px),
       (min-width: 1000px) {
    .p3d-clubs .pt { flex-wrap: wrap; row-gap: 4px; }
    .p3d-clubs .pt::before {
        content: "8BALLX"; flex: 1 0 100%;
        font: italic 800 22px/1 var(--arena-font-display);
        letter-spacing: 0.04em; color: #EEF1E8; }
}
/* ============================================================
   STEP 353 BATCH 1 - SYSTEMIC CHROME (shared sheet, last)
   Icon-only back on hand-built .pt pages (Friends, Clubs,
   Challenges, Chat, Notifications, Settings, Tournament):
   design 46x46 P / 38x38 L, label sr-only in markup.
   ProtoPage pages get the same from its supplement; this
   sheet wins ties so both stay identical.
   ============================================================ */
.px .pt .bk { clip-path: none; width: 46px; height: 46px;
    min-height: 46px; padding: 0; display: grid;
    place-items: center; border: 1px solid #283528;
    border-radius: 12px; background: rgba(238,241,232,.04);
    color: #EEF1E8; flex: none; position: relative; }
.px .pt .bk::before { content: "‹";
    font: 800 28px/1 var(--arena-font-display, sans-serif); }
.px .pt .bk:has(svg)::before { content: none; }
.px .pt .bk svg { width: 22px; height: 22px; }
.px .bk-label, .px .bk-sr { position: absolute;
    width: 1px; height: 1px; overflow: hidden;
    clip: rect(0 0 0 0); white-space: nowrap; }
@media (orientation: landscape) and (max-height: 560px) {
    .px .pt .bk { width: 38px; height: 38px;
        min-height: 38px; }
}
@media (orientation: landscape) and (max-height: 560px) {
    /* Landscape phone: ms/mp wraps already cap at 980;
       keep the foot clear of the floating dock even on
       pages the inset helper has not touched. */
    .ms-wrap, .mp-wrap {
        padding-bottom: calc(84px + env(safe-area-inset-bottom, 0px)); }
    .p3d-pagenav-inset .ms-wrap,
    .p3d-pagenav-inset .mp-wrap {
        padding-bottom: calc(20px + env(safe-area-inset-bottom, 0px)); }
}

/* ============================================================
   STEP 334 FINAL MATCH SAME-TO-SAME (Sir 23 Dec)
   FinalMatchP 390x844 / FinalMatchL 844x390 artboards.
   Board between header/rails/bottom rows (hudSafeArea insets
   match these numbers). Functional extras the artboard omits
   (spin presets, SHOOT, called strip in landscape) live in a
   bottom control row / right rail, never over the felt.
   Animation: design x-* keyframes, transform/opacity only.
   ============================================================ */
@keyframes fm-up{from{opacity:0;transform:translateY(18px)}}
@keyframes fm-pop{from{opacity:0;transform:scale(.55)}60%{transform:scale(1.08)}}
@keyframes fm-inl{from{opacity:0;transform:translateX(-80px)}}
@keyframes fm-inr{from{opacity:0;transform:translateX(80px)}}
@keyframes fm-callout{from{opacity:0;transform:scale(2.1) rotate(-4deg)}45%{opacity:1;transform:scale(.94) rotate(-4deg)}70%{transform:scale(1.03) rotate(-4deg)}to{opacity:1;transform:scale(1) rotate(-4deg)}}
@keyframes fm-slam{from{opacity:0;transform:scale(2.8) rotate(-10deg)}55%{opacity:1;transform:scale(.9) rotate(2deg)}78%{transform:scale(1.05) rotate(0deg)}to{opacity:1;transform:scale(1)}}
@keyframes fm-burst{from{opacity:0;transform:scale(.25)}35%{opacity:1}to{opacity:1;transform:scale(1)}}
@keyframes fm-beat{0%,100%{transform:scale(1)}50%{transform:scale(1.07)}}
@keyframes fm-glow{0%,100%{opacity:.45}50%{opacity:1}}
@keyframes fm-bubble{from{opacity:0;transform:translate(-50%,10px) scale(.92)}to{opacity:1;transform:translate(-50%,0) scale(1)}}
@keyframes fm-bubble-p{from{opacity:0;transform:translateY(10px) scale(.92)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:no-preference){
 #app .px.p3d-hud .p3d-player:first-child{animation:fm-inl .6s cubic-bezier(.2,.8,.2,1) backwards}
 #app .px.p3d-hud .p3d-player:last-child{animation:fm-inr .6s cubic-bezier(.2,.8,.2,1) backwards}
 #app .px.p3d-hud button.p3d-btn.p3d-hud__exit{animation:fm-up .55s cubic-bezier(.2,.8,.2,1) .08s backwards}
 #app .px.p3d-hud .p3d-hud__rotate{animation:fm-up .55s cubic-bezier(.2,.8,.2,1) .16s backwards}
 #app .px.p3d-hud .p3d-hud__phrases{animation:fm-up .55s cubic-bezier(.2,.8,.2,1) .24s backwards}
 #app .px.p3d-hud .p3d-hud__prize{animation:fm-pop .55s cubic-bezier(.3,1.4,.5,1) .16s backwards}
 #app .px.p3d-english .p3d-english__ring{animation:fm-beat 2.4s ease-in-out infinite}
 #app .px.p3d-power{animation:fm-up .55s cubic-bezier(.2,.8,.2,1) .32s backwards}
 #app .px.p3d-power__label{animation:fm-up .55s cubic-bezier(.2,.8,.2,1) .32s backwards}
 #app .p3d-fineaim{animation:fm-up .55s cubic-bezier(.2,.8,.2,1) .4s backwards}
 #app .px.p3d-call__called{animation:fm-up .55s cubic-bezier(.2,.8,.2,1) .32s backwards}
 #app .px.p3d-shoot{animation:fm-pop .55s cubic-bezier(.3,1.4,.5,1) .4s backwards}
 #app .px.p3d-hud .p3d-banner--show .p3d-banner__title{animation:fm-callout .85s cubic-bezier(.2,.9,.3,1) backwards}
 #app .px.p3d-hud .p3d-banner--show .p3d-banner__bars{animation:fm-burst .75s ease-out .12s backwards}
 #app .px.p3d-hud .p3d-banner--show .p3d-banner__detail{animation:fm-up .55s cubic-bezier(.2,.8,.2,1) .2s backwards}
 #app .px.p3d-hud .p3d-player--active .p3d-player__avatar{animation:fm-beat 1s ease-in-out infinite}
 #app .px.p3d-hud .p3d-player__status--urgent{animation:fm-glow 1s ease-in-out infinite}
 #app .px.p3d-call__called--show .p3d-call__called-ball{animation:fm-pop .55s cubic-bezier(.3,1.4,.5,1) backwards}
 #app .p3d-emote__bubble--on{animation:fm-bubble .45s cubic-bezier(.3,1.4,.5,1) backwards}
 #app .px.p3d-hud .p3d-over--show .p3d-over__winner{animation:fm-slam .75s cubic-bezier(.2,.9,.3,1) backwards}
 #app .px.p3d-hud .p3d-groupcall--show{animation:fm-pop .55s cubic-bezier(.3,1.4,.5,1) backwards}
 #app .px.p3d-english .p3d-english__preset{transition:transform .16s cubic-bezier(.3,1.6,.5,1),background .16s ease,color .16s ease}
 #app .px.p3d-english .p3d-english__preset:active{transform:scale(.94)}
 #app .px.p3d-shoot{transition:transform .16s cubic-bezier(.3,1.6,.5,1),filter .16s ease}
 #app .px.p3d-shoot:active{transform:scale(.96)}
 #app .px.p3d-hud .p3d-player{transition:border-color .25s ease,background .25s ease}
 #app .px.p3d-power .p3d-power__grip{transition:top 60ms linear}
 #app .px.p3d-english .p3d-english__tip{transition:transform 60ms linear}
}
@media (prefers-reduced-motion:reduce){
 #app .px.p3d-hud .p3d-player,#app .px.p3d-english,#app .px.p3d-power,#app .px.p3d-shoot,#app .p3d-emote__bubble--on{animation:none!important;transition:none!important}
}
/* ---- common FinalMatch surfaces ---- */
html,body{background:radial-gradient(90% 34% at 50% -4%,rgba(255,214,140,.11),rgba(255,214,140,0) 70%),radial-gradient(140% 60% at 50% 112%,rgba(18,70,46,.38),rgba(18,70,46,0) 70%),#070A07}
/* Step498: Claude gradient.screenLandscape in landscape/PC */
@media (orientation:landscape){html,body{background:radial-gradient(60% 50% at 50% -10%,rgba(255,214,140,.11),rgba(255,214,140,0) 70%),radial-gradient(140% 60% at 50% 112%,rgba(18,70,46,.38),rgba(18,70,46,0) 70%),#070A07}}
#app .px.p3d-hud{font-family:"Barlow",system-ui,sans-serif;color:#EEF1E8;box-shadow:inset 0 90px 70px -40px rgba(255,214,140,.10),inset 0 -120px 90px -50px rgba(18,70,46,.45)}
#app .px.p3d-hud .p3d-hud__match-line,#app .px.p3d-hud .p3d-hud__match-hint,#app .px.p3d-hud .p3d-hud__match .p3d-waitbar{display:none!important}
#app .px.p3d-hud .p3d-player{clip-path:none;background:#161F16;border:1px solid #283528;box-shadow:none;position:relative}
#app .px.p3d-hud .p3d-player--active{background:#161F16;border-color:#C6FF5A;box-shadow:none}
#app .px.p3d-hud .p3d-player__avatar{border-radius:50%;clip-path:none;border:0;background:radial-gradient(circle at 35% 25%,#4c5747,#161f16 70%);color:#C6FF5A;box-shadow:0 0 0 2px #070A07,0 0 0 4px rgba(238,241,232,.12)}
#app .px.p3d-hud .p3d-player--active .p3d-player__avatar{box-shadow:0 0 0 2px #070A07,0 0 0 4px #C6FF5A}
#app .px.p3d-hud .p3d-player__level{display:none}
#app .px.p3d-hud .p3d-player__name{font:700 13.5px/1.2 "Barlow",system-ui,sans-serif;letter-spacing:0;text-transform:none;color:#EEF1E8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#app .px.p3d-hud .p3d-player__status{display:block;margin:0;font:700 11px/1.3 "Barlow",system-ui,sans-serif;letter-spacing:.06em;color:#A9B2A2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:left}
#app .px.p3d-hud .p3d-player__status--on{color:#C6FF5A}
#app .px.p3d-hud .p3d-player__status--on .p3d-player__state{color:#C6FF5A}
#app .px.p3d-hud .p3d-player__status .p3d-player__of{color:inherit}
#app .px.p3d-hud .p3d-player__status--urgent{color:#FF7A7A}
#app .px.p3d-hud .p3d-player:last-child .p3d-player__name,#app .px.p3d-hud .p3d-player:last-child .p3d-player__status{text-align:right}
#app .px.p3d-hud .p3d-player__row{margin:0;display:flex;align-items:center}
#app .px.p3d-hud .p3d-player__group{font:700 11px/1.2 "Barlow",system-ui,sans-serif;letter-spacing:.1em;color:#A9B2A2}
#app .px.p3d-hud .p3d-player__group .p3d-dot{display:none}
#app .px.p3d-hud .p3d-player__balls,#app .px.p3d-hud .p3d-player__eight,#app .px.p3d-hud .p3d-player__turn{display:none!important}
#app .px.p3d-hud .p3d-player__chips{display:flex;gap:3px;margin:0}
#app .px.p3d-hud .p3d-player:last-child .p3d-player__chips{justify-content:flex-end}
#app .px.p3d-hud .p3d-chip{width:19px;height:19px;flex:0 0 19px;font:800 11px/1 "Barlow Condensed",sans-serif;color:#121212;background:radial-gradient(circle at 32% 26%,rgba(255,255,255,.65) 0,rgba(255,255,255,0) 26%),radial-gradient(circle at 50% 50%,#FBF8EF 0 6.1px,rgba(0,0,0,0) 6.5px),radial-gradient(circle at 46% 42%,rgba(0,0,0,0) 48%,rgba(0,0,0,.45) 100%),var(--chip,#F2C230);box-shadow:0 2px 4px rgba(0,0,0,.45)}
#app .px.p3d-hud .p3d-chip--1,#app .px.p3d-hud .p3d-chip--9{--chip:#F2C230}
#app .px.p3d-hud .p3d-chip--2,#app .px.p3d-hud .p3d-chip--10{--chip:#2D6CDF}
#app .px.p3d-hud .p3d-chip--3,#app .px.p3d-hud .p3d-chip--11{--chip:#D8412F}
#app .px.p3d-hud .p3d-chip--4,#app .px.p3d-hud .p3d-chip--12{--chip:#7B4FD0}
#app .px.p3d-hud .p3d-chip--5,#app .px.p3d-hud .p3d-chip--13{--chip:#F08A24}
#app .px.p3d-hud .p3d-chip--6,#app .px.p3d-hud .p3d-chip--14{--chip:#2E9E5B}
#app .px.p3d-hud .p3d-chip--7,#app .px.p3d-hud .p3d-chip--15{--chip:#8B2332}
#app .px.p3d-hud .p3d-chip--stripe{background:radial-gradient(circle at 32% 26%,rgba(255,255,255,.65) 0,rgba(255,255,255,0) 26%),radial-gradient(circle at 50% 50%,#FBF8EF 0 6.1px,rgba(0,0,0,0) 6.5px),linear-gradient(180deg,#F1ECDF 0,#F1ECDF 23%,var(--chip) 23%,var(--chip) 77%,#F1ECDF 77%,#F1ECDF 100%)}
#app .px.p3d-hud .p3d-chip--potted{background:transparent;border:1.5px dashed rgba(238,241,232,.24);box-sizing:border-box;color:rgba(238,241,232,.32);box-shadow:none;font-size:11px}
#app .px.p3d-hud button.p3d-btn.p3d-hud__exit{clip-path:none;border-radius:12px;border:1px solid rgba(255,122,122,0.5);background:transparent;color:#FF7A7A;font:700 12.5px/1 "Barlow",system-ui,sans-serif;letter-spacing:0;box-shadow:none;display:inline-flex;align-items:center;justify-content:center;gap:5px;pointer-events:auto;cursor:pointer;z-index:61}
#app .px.p3d-hud .p3d-hud__rotate,#app .px.p3d-hud .p3d-hud__phrases{position:absolute;clip-path:none;border-radius:12px;border:1px solid #283528;background:#161F16;color:#EEF1E8;display:grid;place-items:center;pointer-events:auto;cursor:pointer;z-index:61;padding:0}
#app .px.p3d-hud .p3d-hud__phrases{color:#C6FF5A}
#app .p3d-emote__bubble{clip-path:none;border-radius:14px 14px 14px 4px;background:#161F16;border:1px solid #283528;color:#EEF1E8;font:400 13px/1.3 "Barlow",system-ui,sans-serif;box-shadow:none;padding:8px 12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;z-index:60}
#app .p3d-emote__bubble b{color:#F7D250;font-weight:700}
#app .px.p3d-hud .p3d-hud__prize{clip-path:none;border-radius:12px;border:1px solid #C9A44A;background:#161F16;box-shadow:none;text-align:center;box-sizing:border-box}
#app .px.p3d-hud .p3d-hud__prize-coin{display:none}
#app .px.p3d-hud .p3d-hud__prize-words{display:flex;flex-direction:column;align-items:center;gap:1px}
#app .px.p3d-hud .p3d-hud__prize-label{font:700 11px/1.2 "Barlow",system-ui,sans-serif;letter-spacing:.04em;color:#A9B2A2}
#app .px.p3d-hud .p3d-hud__prize-amount{font:700 12.5px/1.15 "Barlow",system-ui,sans-serif;color:#F7D250;white-space:normal;text-align:center}
#app .px.p3d-english{border:0;background:radial-gradient(circle at 34% 30%,#FFFFFF 0,#ECE6D6 55%,#9E978A 100%);box-shadow:0 4px 10px rgba(0,0,0,.45)}
#app .px.p3d-english .p3d-english__ring{inset:3px;border-color:rgba(38,42,48,.18)}
#app .px.p3d-english .p3d-english__cross-h,#app .px.p3d-english .p3d-english__cross-v{display:none}
#app .px.p3d-english .p3d-english__tip{width:8px;height:8px;margin:-4px 0 0 -4px;background:#D8412F;border:0;box-shadow:0 0 0 2px rgba(255,255,255,.6)}
#app .px.p3d-english::before{content:"SPIN";position:absolute;left:50%;transform:translateX(-50%);top:calc(100% + 5px);bottom:auto;font:700 11px/1 "Barlow",system-ui,sans-serif;letter-spacing:.1em;color:#A9B2A2;pointer-events:none;white-space:nowrap}
#app .px.p3d-power{clip-path:none;width:28px;border-radius:14px;background:linear-gradient(180deg,#161F16 0%,#0D120D 100%);border:1px solid #283528;box-shadow:inset 0 1px 0 rgba(255,255,255,.06),0 10px 22px rgba(0,0,0,.42);overflow:visible}
#app .px.p3d-power .p3d-power__track{inset:3px;width:auto;height:auto;margin:0;left:3px;right:3px;top:3px;bottom:3px;border-radius:11px;overflow:hidden;background:repeating-linear-gradient(180deg,rgba(238,241,232,.10) 0,rgba(238,241,232,.10) 1px,transparent 1px,transparent 20%)}
#app .px.p3d-power .p3d-power__fill{background:linear-gradient(to bottom,#78B81C,#C6FF5A 55%,#F7D250 85%,#FF7A7A)}
#app .px.p3d-power .p3d-power__grip{display:block;position:absolute;left:50%;right:auto;width:38px;height:10px;margin-left:-19px;border-radius:5px;background:#EEF1E8;border:0;box-shadow:0 2px 6px rgba(0,0,0,.6);top:calc(var(--p,0) * (100% - 14px) + 2px);pointer-events:none;z-index:2}
#app .px.p3d-power .p3d-power__grip::before{display:none}
#app .px.p3d-power__label{display:block;text-align:center;pointer-events:none}
#app .px.p3d-power__label::before{content:none}
#app .px.p3d-power__label .p3d-power__cap{font:700 11px/1 "Barlow",system-ui,sans-serif;letter-spacing:.1em;text-transform:uppercase;color:#A9B2A2}
#app .px.p3d-power__label .p3d-power__pct{display:none}
#app .p3d-fineaim{display:none;flex-direction:column;gap:0;width:44px;border-radius:12px;border:1px solid #283528;box-sizing:border-box;background:linear-gradient(180deg,rgba(7,10,7,.95) 0,rgba(7,10,7,0) 26%,rgba(7,10,7,0) 74%,rgba(7,10,7,.95) 100%),repeating-linear-gradient(180deg,#20291A 0,#20291A 2px,#0D120D 2px,#0D120D 7px);box-shadow:inset 0 1px 0 rgba(255,255,255,.06);overflow:visible}
#app .p3d-fineaim::before{content:"FINE AIM";position:absolute;left:50%;transform:translateX(-50%);top:-18px;font:700 11px/1 "Barlow",system-ui,sans-serif;letter-spacing:.1em;color:#A9B2A2;white-space:nowrap;pointer-events:none}
#app .p3d-fineaim .p3d-fineaim__btn{width:44px;flex:1 1 0;min-height:30px;border:0;border-radius:0;background:transparent;color:#EEF1E8;font:700 16px/1 "Barlow",system-ui,sans-serif;box-shadow:none;display:grid;place-items:center;text-align:center;padding:0;box-sizing:border-box}
#app .p3d-fineaim .p3d-fineaim__btn:active{background:rgba(198,255,90,.22)}
#app .p3d-fineaim .p3d-fineaim__btn--zoom{font-size:11px;letter-spacing:.08em;color:#A9B2A2}
#app .p3d-fineaim .p3d-fineaim__btn--zoom.p3d-fineaim__btn--on{color:#C6FF5A;background:rgba(198,255,90,.18)}
#app .px.p3d-english .p3d-english__presets{position:fixed;display:flex;flex-wrap:nowrap;gap:4px;pointer-events:auto;z-index:6}
#app .px.p3d-english .p3d-english__preset{clip-path:none;flex:1 1 0;min-width:0;height:44px;padding:0 2px;border-radius:10px;border:1px solid #283528;background:#161F16;color:#A9B2A2;font:700 11px/1 "Barlow",system-ui,sans-serif;letter-spacing:.02em;box-shadow:none;cursor:pointer}
#app .px.p3d-english .p3d-english__preset:active{background:#161F16;color:#C6FF5A}
#app .px.p3d-shoot{clip-path:none;border-radius:999px;border:0;background:linear-gradient(180deg,#C6FF5A,#C6FF5A 55%,#9BE22D);color:#070A07;font:800 16px/1 "Barlow",system-ui,sans-serif;letter-spacing:.04em;box-shadow:0 10px 24px rgba(198,255,90,.28),0 8px 18px rgba(0,0,0,.45);min-height:44px;padding:0 10px;z-index:6}
#app .px.p3d-call__called{clip-path:none;border-radius:14px;border:1px solid #283528;background:#161F16;box-shadow:none;flex-direction:row;align-items:center;gap:10px;padding:9px 12px;text-align:left;box-sizing:border-box;z-index:6}
#app .px.p3d-call__called--show{display:flex}
#app .p3d-call__called-ball{flex:none;width:26px;height:26px;border-radius:50%;background:radial-gradient(circle at 32% 26%,rgba(255,255,255,.65) 0,rgba(255,255,255,0) 26%),radial-gradient(circle at 50% 50%,#FBF8EF 0 8.3px,rgba(0,0,0,0) 8.7px),#151515;color:#121212;display:grid;place-items:center;font:800 13px/1 "Barlow Condensed",sans-serif;box-shadow:0 2px 4px rgba(0,0,0,.45)}
#app .p3d-call__called-words{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}
#app .p3d-call__called-name{font:700 13.5px/1.25 "Barlow",system-ui,sans-serif;color:#EEF1E8;text-transform:none;letter-spacing:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#app .p3d-call__called-cap{font:400 11.5px/1.3 "Barlow",system-ui,sans-serif;color:#A9B2A2;text-transform:none;letter-spacing:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#app .px.p3d-hud .p3d-banner{background:transparent;border:0;box-shadow:none;backdrop-filter:none;padding:4px 22px 6px;width:max-content;max-width:calc(100vw - 24px);z-index:7;pointer-events:none}
#app .px.p3d-hud .p3d-banner__title{font:italic 800 40px/1 "Barlow Condensed",sans-serif;letter-spacing:0;color:#EEF1E8;text-shadow:0 0 16px rgba(198,255,90,.75),0 2px 0 #78B81C,0 4px 0 #4F7D12,0 10px 18px rgba(0,0,0,.6);background:linear-gradient(90deg,rgba(7,10,7,0) 0,rgba(7,10,7,.72) 18%,rgba(7,10,7,.72) 82%,rgba(7,10,7,0) 100%);padding:4px 18px 6px;white-space:nowrap}
#app .px.p3d-hud .p3d-banner--bad .p3d-banner__title{color:#EEF1E8;text-shadow:0 0 16px rgba(255,122,122,.75),0 2px 0 #B81C1C,0 4px 0 #7D1212,0 10px 18px rgba(0,0,0,.6)}
#app .px.p3d-hud .p3d-banner__bars{display:flex;gap:4px;justify-content:center;margin-top:2px}
#app .px.p3d-hud .p3d-banner__bar{width:18px;height:5px;border-radius:3px;background:#C6FF5A;box-shadow:0 0 8px #C6FF5A}
#app .px.p3d-hud .p3d-banner__bar:last-child{background:rgba(238,241,232,.22);box-shadow:none}
#app .px.p3d-hud .p3d-banner__detail{margin-top:4px;font:700 11.5px/1.3 "Barlow",system-ui,sans-serif;letter-spacing:.08em;color:#C6FF5A;text-transform:uppercase}
#app .px.p3d-hud .p3d-strip{clip-path:none;border-radius:14px;border:1px solid #283528;background:#161F16;color:#EEF1E8;font:700 12px/1.25 "Barlow",system-ui,sans-serif;letter-spacing:.04em;box-shadow:none;z-index:60}
#app .px.p3d-hud .p3d-strip__hint{font:400 11px/1.25 "Barlow",system-ui,sans-serif;color:#A9B2A2;letter-spacing:0}
#app .px.p3d-hud .p3d-groupcall{border-radius:14px;background:#161F16;border:1px solid #283528}
#app .px.p3d-hud .p3d-practice-tag{border-radius:999px;border:1px solid rgba(198,255,90,.4);background:rgba(7,10,7,.88);color:#C6FF5A;font:800 12px/1 "Barlow",system-ui,sans-serif;letter-spacing:.06em;padding:6px 12px;z-index:60}
/* ---- PORTRAIT phone: FinalMatchP ---- */
@media (orientation:portrait) and (max-width:700px){
 #app .px.p3d-hud .p3d-hud__players{top:calc(10px + env(safe-area-inset-top,0px))!important;left:10px!important;right:10px!important;width:auto!important;padding:0!important;gap:6px!important;transform:none}
 #app .px.p3d-hud .p3d-player{flex:1 1 0!important;width:auto!important;height:93px!important;padding:8px!important;border-radius:14px!important;display:grid;grid-template-columns:40px minmax(0,1fr);grid-template-rows:19px 15px 15px 19px;column-gap:7px;row-gap:3px;align-content:start;overflow:hidden}
 #app .px.p3d-hud .p3d-player:last-child{grid-template-columns:minmax(0,1fr) 40px}
 #app .px.p3d-hud .p3d-player__top{display:contents}
 #app .px.p3d-hud .p3d-player__avatar{width:40px;height:40px;grid-row:1/3;grid-column:1;font-size:13px}
 #app .px.p3d-hud .p3d-player:last-child .p3d-player__avatar{grid-column:2}
 #app .px.p3d-hud .p3d-player__name{grid-row:1;grid-column:2;align-self:center}
 #app .px.p3d-hud .p3d-player:last-child .p3d-player__name{grid-column:1}
 #app .px.p3d-hud .p3d-player__status{grid-row:2;grid-column:2;align-self:center}
 #app .px.p3d-hud .p3d-player:last-child .p3d-player__status{grid-column:1}
 #app .px.p3d-hud .p3d-player__row{grid-row:3;grid-column:1/-1;align-self:center}
 #app .px.p3d-hud .p3d-player:last-child .p3d-player__row{justify-content:flex-end}
 #app .px.p3d-hud .p3d-player__chips{grid-row:4;grid-column:1/-1}
 #app .px.p3d-hud .p3d-player__partner-badge{position:absolute;top:6px;right:8px}
 #app .px.p3d-hud button.p3d-btn.p3d-hud__exit{top:calc(109px + env(safe-area-inset-top,0px))!important;left:10px!important;width:auto;min-width:72px;height:40px!important;min-height:40px;padding:0 10px}
 #app .px.p3d-hud .p3d-hud__rotate{top:calc(109px + env(safe-area-inset-top,0px));right:58px;width:40px;height:40px}
 #app .px.p3d-hud .p3d-hud__phrases{top:calc(109px + env(safe-area-inset-top,0px))!important;right:10px!important;width:40px!important;height:40px!important}
 #app .p3d-emote__bubble{top:calc(109px + env(safe-area-inset-top,0px));left:90px;right:106px;transform:none;max-width:none;height:40px;box-sizing:border-box;display:none;align-items:center}
 #app .p3d-emote__bubble--on{display:flex;animation-name:fm-bubble-p}
 #app .px.p3d-hud .p3d-strip{top:calc(109px + env(safe-area-inset-top,0px));bottom:auto;left:90px;right:106px;width:auto;transform:none;height:40px;box-sizing:border-box;padding:4px 10px;text-align:left;white-space:normal;overflow:hidden}
 #app .px.p3d-hud .p3d-strip:not(.p3d-strip--show){display:none}
 #app .px.p3d-hud .p3d-hud__match{position:absolute;inset:0;pointer-events:none}
 #app .px.p3d-hud .p3d-hud__prize{position:fixed;top:calc(164px + env(safe-area-inset-top,0px));right:10px;width:58px;padding:5px 2px}
 #app .px.p3d-english{right:16px;left:auto;top:calc(230px + env(safe-area-inset-top,0px));bottom:auto;width:46px;height:46px}
 #app .px.p3d-power__label{position:absolute;right:10px;left:auto;top:calc(300px + env(safe-area-inset-top,0px));bottom:auto;width:58px;min-width:0}
 #app .px.p3d-power{right:25px;left:auto;top:calc(320px + env(safe-area-inset-top,0px));bottom:auto;height:calc(100dvh - 564px);min-height:120px}
 #app .p3d-fineaim{display:flex;right:17px;left:auto;top:auto;bottom:calc(128px + env(safe-area-inset-bottom,0px));height:96px}
 #app .px.p3d-english .p3d-english__presets{left:10px;right:114px;bottom:calc(76px + env(safe-area-inset-bottom,0px));width:auto}
 #app .px.p3d-shoot{left:auto;right:10px;bottom:calc(76px + env(safe-area-inset-bottom,0px));transform:none;width:96px;min-width:96px;height:44px}
 #app .px.p3d-call__called{left:10px;right:10px;bottom:calc(12px + env(safe-area-inset-bottom,0px));width:auto;height:56px}
 #app .px.p3d-hud .p3d-banner{top:37%;left:42%}
 #app .px.p3d-hud .p3d-banner__title{font-size:34px}
 #app .px.p3d-hud .p3d-practice-tag{top:calc(164px + env(safe-area-inset-top,0px));left:10px;transform:none}
 #app .px.p3d-hud .p3d-spectator{left:10px;bottom:calc(128px + env(safe-area-inset-bottom,0px))}
 #app .p3d-emote{top:calc(157px + env(safe-area-inset-top,0px));right:10px;left:auto}
 #app .p3d-emote .p3d-emote__list{top:0;right:0;left:auto}
}
/* ---- LANDSCAPE phone: FinalMatchL ---- */
@media (orientation:landscape) and (max-height:520px){
 #app .px.p3d-hud .p3d-hud__players{top:8px;left:10px;right:10px;width:auto;padding:0;gap:8px;transform:none;align-items:flex-start}
 #app .px.p3d-hud .p3d-player{flex:0 1 264px;width:auto;height:44px;padding:3px 10px 3px 3px;border-radius:24px;display:grid;grid-template-columns:36px minmax(0,1fr) auto;grid-template-rows:20px 18px;column-gap:7px;row-gap:0;align-content:center;overflow:hidden}
 #app .px.p3d-hud .p3d-player:first-child{margin-right:auto}
 #app .px.p3d-hud .p3d-player:last-child{margin-left:auto;grid-template-columns:auto minmax(0,1fr) 36px;padding:3px 3px 3px 10px}
 #app .px.p3d-hud .p3d-player__top{display:contents}
 #app .px.p3d-hud .p3d-player__avatar{width:36px;height:36px;grid-row:1/3;grid-column:1;font-size:12px}
 #app .px.p3d-hud .p3d-player:last-child .p3d-player__avatar{grid-column:3}
 #app .px.p3d-hud .p3d-player__name{grid-row:1;grid-column:2;align-self:center;font-size:13px}
 #app .px.p3d-hud .p3d-player__status{position:static;grid-row:1;grid-column:3;align-self:center;font-size:11px;letter-spacing:.08em;margin:0}
 #app .px.p3d-hud .p3d-player:last-child .p3d-player__status{grid-column:1}
 #app .px.p3d-hud .p3d-player__chips{position:static;grid-row:2;grid-column:2;margin:0;gap:2px;align-self:center}
 #app .px.p3d-hud .p3d-player:last-child .p3d-player__chips{grid-column:2}
 #app .px.p3d-hud .p3d-chip{width:15px;height:15px;flex-basis:15px;font-size:11px}
 #app .px.p3d-hud .p3d-player__row{position:static;grid-row:2;grid-column:3;margin:0;align-self:center}
 #app .px.p3d-hud .p3d-player:last-child .p3d-player__row{grid-column:1}
 #app .px.p3d-hud .p3d-player__group{font-size:11px;letter-spacing:.08em}
 #app .p3d-emote__bubble{top:10px;left:50%;right:auto;transform:translateX(-50%);max-width:220px;height:38px;box-sizing:border-box;display:none;align-items:center}
 #app .p3d-emote__bubble--on{display:flex}
 #app .px.p3d-hud .p3d-strip{top:10px;bottom:auto;left:50%;right:auto;transform:translateX(-50%);width:min(300px,40vw);height:38px;box-sizing:border-box;padding:3px 12px;text-align:center;white-space:normal;overflow:hidden}
 #app .px.p3d-hud .p3d-strip:not(.p3d-strip--show){display:none}
 #app .px.p3d-hud button.p3d-btn.p3d-hud__exit{top:58px!important;left:10px!important;width:76px;height:36px!important;min-height:36px;padding:0 10px;font-size:12px}
 #app .px.p3d-hud .p3d-hud__rotate{top:100px;left:36px;width:44px;height:38px}
 #app .px.p3d-english{left:35px;right:auto;top:138px;bottom:auto;width:46px;height:46px}
 #app .p3d-fineaim{display:flex;left:36px;right:auto;top:auto;bottom:80px;height:92px}
 #app .px.p3d-hud .p3d-hud__phrases{top:auto!important;bottom:8px!important;left:36px!important;right:auto!important;width:44px!important;height:38px!important}
 #app .px.p3d-hud .p3d-hud__match{position:absolute;inset:0;pointer-events:none}
 #app .px.p3d-hud .p3d-hud__prize{position:fixed;top:58px;right:26px;width:64px;padding:5px 2px}
 #app .px.p3d-call__called{right:6px;left:auto;top:122px;bottom:auto;width:102px;height:52px;padding:6px 8px;gap:6px}
 #app .px.p3d-call__called .p3d-call__called-ball{width:22px;height:22px}
 #app .px.p3d-call__called .p3d-call__called-name{font-size:12px}
 #app .p3d-call__called-ball{width:22px;height:22px;font-size:11px}
 #app .p3d-call__called-name{font-size:12px}
 #app .p3d-call__called-cap{display:none}
 #app .px.p3d-power__label{position:absolute;right:29px;left:auto;top:186px;bottom:auto;width:58px;min-width:0}
 #app .px.p3d-power{right:44px;left:auto;top:206px;bottom:auto;height:calc(100dvh - 268px);min-height:70px}
 #app .px.p3d-english .p3d-english__presets{left:106px;right:106px;bottom:8px;width:auto}
 #app .px.p3d-shoot{left:auto;right:16px;bottom:8px;transform:none;width:84px;min-width:84px;height:44px}
 #app .px.p3d-hud .p3d-banner{top:46%}
 #app .px.p3d-hud .p3d-practice-tag{top:58px;left:50%;transform:translateX(-50%)}
 #app .p3d-emote{top:auto;bottom:54px;left:10px;right:auto}
 /* Step441B: quick-chat beside left rail, below cards;
    was left:0 and rail/cards clipped QUICK CHAT/GOOD LUCK */
 #app .p3d-emote .p3d-emote__list{top:auto;bottom:0;left:62px;right:auto;max-height:calc(100dvh - 104px);overflow-y:auto;padding:10px;gap:6px}
 #app .p3d-emote .p3d-emote__phrase{min-height:36px}
}
/* ---- WIDE follows landscape ---- */
@media (min-width:901px) and (orientation:landscape){
 #app .px.p3d-hud .p3d-hud__players{top:12px;left:16px;right:16px;width:auto;padding:0;gap:16px;transform:none;align-items:flex-start}
 #app .px.p3d-hud .p3d-player{flex:0 1 320px;width:auto;height:52px;padding:5px 14px 5px 5px;border-radius:28px;display:grid;grid-template-columns:40px minmax(0,1fr) auto;grid-template-rows:22px 20px;column-gap:8px;row-gap:0;align-content:center;overflow:hidden}
 #app .px.p3d-hud .p3d-player:first-child{margin-right:auto}
 #app .px.p3d-hud .p3d-player:last-child{margin-left:auto;grid-template-columns:auto minmax(0,1fr) 40px;padding:5px 5px 5px 14px}
 #app .px.p3d-hud .p3d-player__top{display:contents}
 #app .px.p3d-hud .p3d-player__avatar{width:40px;height:40px;grid-row:1/3;grid-column:1}
 #app .px.p3d-hud .p3d-player:last-child .p3d-player__avatar{grid-column:3}
 #app .px.p3d-hud .p3d-player__name{grid-row:1;grid-column:2;align-self:center;font-size:15px}
 #app .px.p3d-hud .p3d-player__status{position:static;grid-row:1;grid-column:3;align-self:center;margin:0}
 #app .px.p3d-hud .p3d-player:last-child .p3d-player__status{grid-column:1}
 #app .px.p3d-hud .p3d-player__chips{position:static;grid-row:2;grid-column:2;margin:0;align-self:center}
 #app .px.p3d-hud .p3d-player__row{position:static;grid-row:2;grid-column:3;margin:0;align-self:center}
 #app .px.p3d-hud .p3d-player:last-child .p3d-player__row{grid-column:1}
 #app .px.p3d-hud .p3d-chip{width:17px;height:17px;flex-basis:17px}
 #app .p3d-emote__bubble{top:16px;left:50%;right:auto;transform:translateX(-50%);max-width:280px;height:42px;box-sizing:border-box;display:none;align-items:center}
 #app .p3d-emote__bubble--on{display:flex}
 #app .px.p3d-hud .p3d-strip{top:16px;bottom:auto;left:50%;right:auto;transform:translateX(-50%);width:min(360px,36vw);height:42px;box-sizing:border-box;padding:4px 14px;text-align:center;white-space:normal;overflow:hidden}
 #app .px.p3d-hud .p3d-strip:not(.p3d-strip--show){display:none}
 #app .px.p3d-hud button.p3d-btn.p3d-hud__exit{top:84px;left:20px;width:84px;height:40px;min-height:40px}
 #app .px.p3d-hud .p3d-hud__rotate{top:134px;left:40px;width:44px;height:40px}
 #app .px.p3d-english{left:37px;right:auto;top:220px;bottom:auto;width:46px;height:46px}
 #app .p3d-fineaim{display:flex;left:38px;right:auto;top:auto;bottom:110px;height:110px}
 #app .px.p3d-hud .p3d-hud__phrases{top:auto;bottom:16px;left:38px;right:auto;width:44px;height:40px}
 #app .px.p3d-hud .p3d-hud__match{position:absolute;inset:0;pointer-events:none}
 #app .px.p3d-hud .p3d-hud__prize{position:fixed;top:84px;right:26px;width:64px;padding:5px 2px}
 #app .px.p3d-call__called{right:10px;left:auto;top:150px;bottom:auto;width:102px;height:56px;padding:7px 9px;gap:7px}
 #app .p3d-call__called-cap{display:none}
 #app .px.p3d-power__label{position:absolute;right:31px;left:auto;top:226px;bottom:auto;width:58px;min-width:0}
 #app .px.p3d-power{right:46px;left:auto;top:248px;bottom:auto;height:calc(100dvh - 390px);min-height:140px}
 #app .px.p3d-english .p3d-english__presets{left:116px;right:116px;bottom:16px;width:auto;max-width:560px;margin:0 auto}
 #app .px.p3d-shoot{left:auto;right:20px;bottom:16px;transform:none;width:92px;min-width:92px;height:48px}
 #app .px.p3d-hud .p3d-banner{top:44%}
 #app .px.p3d-hud .p3d-banner__title{font-size:52px}
 #app .px.p3d-hud .p3d-practice-tag{top:84px;left:50%;transform:translateX(-50%)}
 #app .p3d-emote{top:auto;bottom:66px;left:16px;right:auto}
 #app .p3d-emote .p3d-emote__list{top:auto;bottom:0;left:62px;right:auto;max-height:calc(100dvh - 116px);overflow-y:auto;padding:10px;gap:6px}
 #app .p3d-emote .p3d-emote__phrase{min-height:36px}
}
/* ---- Claude spec 334: table rects, presets popup, SHOOT off table ---- */
#app .px.p3d-english .p3d-english__presets{width:272px;max-width:calc(100vw - 24px);padding:6px;border-radius:14px;border:1px solid #283528;background:rgba(22,31,22,.96);box-shadow:0 14px 34px rgba(0,0,0,.55);opacity:0;visibility:hidden;pointer-events:none;transform:translateY(8px) scale(.97);transition:opacity .18s ease,transform .18s ease,visibility .18s;z-index:70}
#app .px.p3d-english--presets-open .p3d-english__presets{opacity:1;visibility:visible;pointer-events:auto;transform:none}
@media (orientation:portrait) and (max-width:700px){
 #app .px.p3d-hud .p3d-player{height:97px!important;row-gap:4px}
 #app .px.p3d-hud button.p3d-btn.p3d-hud__exit{top:calc(113px + env(safe-area-inset-top,0px))!important}
 #app .px.p3d-hud .p3d-hud__rotate{top:calc(113px + env(safe-area-inset-top,0px))}
 #app .px.p3d-hud .p3d-hud__phrases{top:calc(113px + env(safe-area-inset-top,0px))!important}
 #app .p3d-emote__bubble{top:calc(113px + env(safe-area-inset-top,0px))}
 #app .px.p3d-hud .p3d-strip{top:calc(113px + env(safe-area-inset-top,0px))}
 #app .px.p3d-hud .p3d-hud__prize{top:calc(187px + env(safe-area-inset-top,0px))}
 #app .px.p3d-english{top:calc(253px + env(safe-area-inset-top,0px))}
 #app .px.p3d-power__label{top:calc(323px + env(safe-area-inset-top,0px))}
 #app .px.p3d-power{top:calc(343px + env(safe-area-inset-top,0px));height:calc(100dvh - 587px)}
 #app .p3d-fineaim{bottom:calc(128px + env(safe-area-inset-bottom,0px))}
 #app .px.p3d-english .p3d-english__presets{left:auto;right:76px;top:calc(253px + env(safe-area-inset-top,0px));bottom:auto}
 #app .px.p3d-shoot{right:10px;bottom:calc(76px + env(safe-area-inset-bottom,0px));width:58px;min-width:58px;height:44px;font-size:13px}
 #app .px.p3d-call__called{left:10px;right:76px;bottom:calc(11px + env(safe-area-inset-bottom,0px));height:52px}
 #app .px.p3d-hud .p3d-practice-tag{top:calc(159px + env(safe-area-inset-top,0px))}
 #app .p3d-emote{top:calc(161px + env(safe-area-inset-top,0px))}
}
@media (orientation:landscape) and (max-height:520px){
 #app .px.p3d-hud button.p3d-btn.p3d-hud__exit{left:23px!important}
 #app .px.p3d-hud .p3d-hud__rotate{left:39px!important}
 #app .px.p3d-english{left:38px}
 #app .p3d-fineaim{left:39px}
 #app .px.p3d-hud .p3d-hud__phrases{left:39px!important}
 #app .px.p3d-english .p3d-english__presets{left:96px;right:auto;top:138px;bottom:auto}
 #app .px.p3d-shoot{right:19px}
}
@media (orientation:landscape) and (min-height:521px){
 #app .px.p3d-english .p3d-english__presets{left:104px;right:auto;top:220px;bottom:auto}
}
/* ---- Claude spec geometry (at-the-table.json) ---- */
#app .px.p3d-hud .p3d-player,#app .px.p3d-hud button.p3d-btn.p3d-hud__exit,#app .px.p3d-hud .p3d-hud__rotate,#app .px.p3d-hud .p3d-hud__phrases,#app .px.p3d-hud .p3d-hud__prize,#app .px.p3d-power,#app .p3d-fineaim,#app .px.p3d-shoot,#app .px.p3d-call__called{animation:none}
#app .px.p3d-hud button:active{transform:scale(.96)}
@media (orientation:portrait) and (max-width:700px){
 #app .px.p3d-hud button.p3d-btn.p3d-hud__exit{width:70px;min-width:70px;height:42px!important}
 #app .p3d-emote__bubble{left:88px;right:98px;height:42px}
 #app .px.p3d-hud .p3d-strip{left:88px;right:98px;height:42px}
 #app .px.p3d-hud .p3d-hud__prize{height:52px}
 #app .px.p3d-english{top:calc(246px + env(safe-area-inset-top,0px))}
 #app .px.p3d-power__label{top:calc(318px + env(safe-area-inset-top,0px))}
 #app .px.p3d-power{top:calc(337px + env(safe-area-inset-top,0px));height:288px}
 #app .p3d-fineaim{bottom:calc(97px + env(safe-area-inset-bottom,0px))}
 #app .px.p3d-call__called{right:10px;height:51px}
 #app .px.p3d-hud .p3d-practice-tag{display:none!important}
}
@media (orientation:landscape) and (max-height:520px){
 #app .px.p3d-hud .p3d-player{flex:0 1 auto;max-width:264px;margin-top:0;margin-bottom:0}
 #app .px.p3d-hud .p3d-player:first-child{margin-left:0}
 #app .px.p3d-hud .p3d-player:last-child{margin-right:0}
 #app .px.p3d-hud button.p3d-btn.p3d-hud__exit{top:56px!important;left:32px!important;width:68px;height:38px!important;min-height:38px}
 #app .px.p3d-hud .p3d-hud__rotate{top:100px;left:44px!important;width:44px;height:38px}
 #app .px.p3d-english{left:43px;top:158px}
 #app .p3d-fineaim{left:44px;bottom:70px;height:92px}
 #app .px.p3d-hud .p3d-hud__phrases{left:44px!important;bottom:8px!important;width:44px!important;height:38px!important}
 #app .px.p3d-hud .p3d-hud__prize{top:56px;right:34px;width:64px;height:52px}
 #app .px.p3d-power__label{top:114px;left:722px;right:auto;width:112px}
 #app .px.p3d-power{right:51px;top:132px;width:30px;height:194px;min-height:0}
 #app .px.p3d-call__called{display:none!important}
 #app .px.p3d-shoot{right:34px;bottom:8px;width:64px;min-width:64px;height:44px;font-size:13px}
 #app .px.p3d-hud .p3d-practice-tag{display:none}
}
@media (orientation:landscape) and (min-height:521px){
 #app .px.p3d-call__called{display:none!important}
 #app .px.p3d-hud .p3d-practice-tag{display:none}
}

/* ---- Step353 batch7: Watching (FinalWatchingP/L),
   Match L label, FeedbackSpec burst/big numbers ---- */
/* Spectator gating: no spin/power/fine-aim/SHOOT/chat/
   called chip; LEAVE + rotate + sound stay. */
#app.p3d-watching .p3d-english,
#app.p3d-watching .p3d-power,
#app.p3d-watching .p3d-power__label,
#app.p3d-watching .p3d-shoot,
#app.p3d-watching .p3d-fineaim,
#app.p3d-watching .p3d-emote,
#app.p3d-watching .p3d-emote__bubble,
#app.p3d-watching .p3d-call__called,
#app .px.p3d-hud--watching .p3d-hud__prize,
#app .px.p3d-hud--watching .p3d-hud__phrases,
#app .px.p3d-hud--watching .p3d-strip{visibility:hidden!important;pointer-events:none!important}
#app .px.p3d-hud .p3d-spectator{clip-path:none;border-radius:999px;border:1px solid #283528;background:#161F16;color:#EEF1E8;font:700 12px/1 "Barlow",system-ui,sans-serif;letter-spacing:.02em;text-transform:none;padding:9px 14px;white-space:nowrap;max-width:calc(100vw - 20px);overflow:hidden;text-overflow:ellipsis;z-index:61}
#app .px.p3d-hud .p3d-watchnote{clip-path:none;border-radius:14px;border:1px solid #283528;background:rgba(22,31,22,.94);color:#A9B2A2;font:600 12.5px/1.45 "Barlow",system-ui,sans-serif;padding:12px 14px;z-index:61}
@media (orientation:portrait) and (max-width:700px){
 /* Compact header: cards shrink to name+status, centre
    clock disc, watching pill + LEAVE row under, lock
    note pinned bottom full width. */
 #app.p3d-watching .px.p3d-hud .p3d-player{height:66px!important;grid-template-rows:19px 15px!important}
 #app.p3d-watching .px.p3d-hud .p3d-player__row,
 #app.p3d-watching .px.p3d-hud .p3d-player__chips{display:none!important}
 #app.p3d-watching .px.p3d-hud .p3d-hud__players .p3d-turnclock{display:grid;position:absolute;left:50%;top:calc(10px + env(safe-area-inset-top,0px));transform:translateX(-50%);width:50px;height:50px;z-index:62}
 #app.p3d-watching .px.p3d-hud .p3d-turnclock__value{font-size:20px}
 #app.p3d-watching .px.p3d-hud .p3d-spectator{position:absolute;left:10px;top:calc(85px + env(safe-area-inset-top,0px));bottom:auto;height:46px;box-sizing:border-box;display:flex;align-items:center;max-width:calc(100vw - 139px);font-size:11.5px;padding:9px 10px}
 #app.p3d-watching .px.p3d-hud button.p3d-btn.p3d-hud__exit{top:calc(85px + env(safe-area-inset-top,0px))!important;left:auto!important;right:10px;width:69px;min-width:69px;height:46px!important}
 #app.p3d-watching .px.p3d-hud .p3d-hud__rotate{top:calc(139px + env(safe-area-inset-top,0px));right:10px;width:40px;height:40px}
 #app.p3d-watching .px.p3d-hud .p3d-sound{top:calc(88px + env(safe-area-inset-top,0px));right:85px;width:36px;height:36px}
 #app.p3d-watching .px.p3d-hud .p3d-watchnote{left:10px;right:10px;bottom:calc(12px + env(safe-area-inset-bottom,0px));max-width:none}
}
@media (orientation:landscape) and (max-height:520px){
 /* FINE AIM label under its wheel (design y326), clear
    of the SPIN label above the spin ball (y210). */
 #app .p3d-fineaim::before{top:calc(100% + 5px)}
 #app.p3d-watching .px.p3d-hud .p3d-spectator{position:absolute;left:50%;top:10px;transform:translateX(-50%);height:36px;box-sizing:border-box;display:flex;align-items:center}
 #app.p3d-watching .px.p3d-hud button.p3d-btn.p3d-hud__exit{top:56px!important;left:17px!important;width:98px;min-width:98px;height:40px!important}
 #app.p3d-watching .px.p3d-hud .p3d-hud__rotate{top:104px;left:44px!important}
 #app.p3d-watching .px.p3d-hud .p3d-sound{top:10px;right:10px;width:36px;height:36px}
 #app.p3d-watching .px.p3d-hud .p3d-watchnote{left:auto;right:10px;bottom:10px;width:190px;max-width:190px}
}
/* FeedbackSpec: burst ring behind level 3-4 callouts;
   level 1 stays small, level 0 plain. */
#app .px.p3d-hud .p3d-banner__burst{display:none}
#app .px.p3d-hud .p3d-banner--level3 .p3d-banner__burst,
#app .px.p3d-hud .p3d-banner--level4 .p3d-banner__burst{display:block;position:absolute;left:50%;top:50%;width:110px;height:110px;margin:-55px 0 0 -55px;border-radius:50%;border:3px solid rgba(198,255,90,.95);box-shadow:0 0 0 10px rgba(198,255,90,.35),0 0 44px rgba(198,255,90,.55);pointer-events:none;animation:fm-burst .75s ease-out .12s backwards}
#app .px.p3d-hud .p3d-banner--level1 .p3d-banner__title{font-size:26px}
#app .px.p3d-hud .p3d-banner--level4 .p3d-banner__title{font-size:46px}
/* Big ball numbers surface (pref not backed yet). */
#app .px.p3d-hud--big-balls .p3d-chip{width:26px;height:26px;flex-basis:26px;font-size:13px}
/* Step357 pixel round3: back chevron was clipped at the
   button's left edge (.cut clip-path + ::before layering
   beat the batch1 rule). Stronger selector, centred glyph. */
.px .pt button.bk.cut{clip-path:none!important;display:grid;
 place-items:center;padding:0}
.px .pt button.bk.cut::before{content:"‹";position:static;
 inset:auto;z-index:auto;clip-path:none;background:none;
 font:800 28px/1 var(--arena-font-display,sans-serif);
 color:#EEF1E8;transform:translateY(-1px);justify-self:center;text-align:center;width:100%}
.px .pt button.bk.cut:has(svg)::before{content:none}

/* ---- Step360 board pixel round6 (at-the-table spec) ----
   Chat bubble to spec box (P 196x34@y117, L 127x30@y14);
   portrait name/status onto spec lines (23.5/40.5);
   landscape cards flush to x10; avatar ring = shot-clock
   conic sweep, beat only in last warning seconds; spin
   ring still (spec: board is deliberately still, no
   entrance, only press/burst/callout/clock-last-5);
   callout delay 200ms per spec. */
@media (orientation:portrait) and (max-width:700px){
 #app .p3d-emote__bubble{top:calc(117px + env(safe-area-inset-top,0px));left:88px;right:106px;height:34px;padding:0 12px}
 #app .px.p3d-hud .p3d-strip{top:calc(117px + env(safe-area-inset-top,0px));left:88px;right:106px;height:34px}
 #app .px.p3d-hud .p3d-player__name{margin-top:7px}
 #app .px.p3d-hud .p3d-player__status{margin-top:-4.5px}
}
@media (orientation:landscape) and (max-height:520px){
 #app .px.p3d-hud .p3d-hud__players{top:7px;left:10px;right:10px;padding:0!important}
 #app .px.p3d-hud .p3d-player:first-child{margin-left:0}
 #app .px.p3d-hud .p3d-player:last-child{margin-right:0}
 #app .p3d-emote__bubble{top:14px;height:30px;padding:0 12px;font-size:12.5px}
 #app .px.p3d-hud .p3d-strip{top:14px;height:30px}
}
#app .px.p3d-hud .p3d-player--active .p3d-player__avatar{
 background:radial-gradient(circle at 35% 25%,#4c5747,#161f16 70%) padding-box,
  conic-gradient(#C6FF5A var(--clock,100%),rgba(238,241,232,.12) var(--clock,100%)) border-box;
 border:4px solid transparent;box-shadow:none}
#app .px.p3d-hud .p3d-player--active .p3d-player__avatar--urgent{
 background:radial-gradient(circle at 35% 25%,#4c5747,#161f16 70%) padding-box,
  conic-gradient(#FF7A7A var(--clock,100%),rgba(238,241,232,.12) var(--clock,100%)) border-box}
@media (prefers-reduced-motion:no-preference){
 #app .px.p3d-english .p3d-english__ring{animation:none}
 #app .px.p3d-hud .p3d-player--active .p3d-player__avatar{animation:none}
 #app .px.p3d-hud .p3d-player--active .p3d-player__avatar--urgent{animation:fm-beat 1.1s ease-in-out infinite}
 #app .px.p3d-hud .p3d-banner--show .p3d-banner__title{animation-delay:.2s}
 #app .px.p3d-hud button{transition:transform .16s cubic-bezier(.3,1.6,.5,1)}
}
@media (prefers-reduced-motion:reduce){
 #app .px.p3d-hud .p3d-player__avatar,#app .px.p3d-english .p3d-english__ring{animation:none!important}
}

/* ---- Step365 portrait card entrance stillness ----
   Spec (claude-139 at-the-table): "The match screen is
   deliberately still... there's no entrance animation:
   when play starts, the screen is already there." Step361
   stilled the landscape cards; portrait still ran
   fm-inl/inr because the entrance selectors carry
   :first-child/:last-child (one pseudo-class above the
   Step334 animation:none list). Same fix mirrored for
   portrait: equal-specificity selectors, later in sheet.
   Placed before the Step361 block so its landscape-only
   test pin (slice to EOF) stays valid. Settled portrait
   geometry untouched (cards 10,10/198,10 182x97). */
@media (orientation:portrait) and (max-width:700px){
 #app .px.p3d-hud .p3d-player:first-child{animation:none}
 #app .px.p3d-hud .p3d-player:last-child{animation:none}
}

/* ---- Step361 board pixel round7 (landscape cards) ----
   Root cause of the L card deltas: the 3-column grid sized
   its middle column by the 117px chips row and its last
   column by the wider of status/group, so the self card
   grew to 263px (spec 234.1), sat at x16 (spec x10) and
   pushed status into a right column (x187; spec: beside
   the name). The spec card is two flex rows beside an
   absolute avatar: name+status, then chips+group, giving
   exactly 234.1 / 246.4 with the spec group labels.
   Bubble/strip slot centres between the cards (x352.5),
   not on the screen centre. Callout centre to tableNorm
   y .4601 (206 at 844x390). Portrait untouched. */
@media (orientation:landscape) and (max-height:520px){
 #app .px.p3d-hud .p3d-hud__players{padding:0!important;gap:0}
 #app .px.p3d-hud .p3d-player:first-child{margin-left:0!important;animation:none}
 #app .px.p3d-hud .p3d-player:last-child{margin-right:0!important;animation:none}
 #app .p3d-emote__bubble--on{animation-name:fm-bubble-p}
 #app .px.p3d-hud .p3d-player{left:auto;right:auto;display:flex;flex-wrap:wrap;align-items:center;align-content:center;column-gap:6px;row-gap:2px;margin:0 auto 0 0!important;width:235px;max-width:235px;padding:4px 10px 5px 46px}
 #app .px.p3d-hud .p3d-player:last-child{flex-direction:row-reverse;width:247px;max-width:247px;margin:0 0 0 auto!important;padding:4px 46px 5px 10px}
 #app .px.p3d-hud .p3d-player__avatar{position:absolute;left:3px;top:3px}
 #app .px.p3d-hud .p3d-player:last-child .p3d-player__avatar{left:auto;right:3px}
 #app .px.p3d-hud .p3d-player__name{order:1;flex:0 1 auto;max-width:76px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
 #app .px.p3d-hud .p3d-player__status{order:2;white-space:nowrap}
 #app .px.p3d-hud .p3d-player__chips{order:3;flex:0 0 117px}
 #app .px.p3d-hud .p3d-player__row{order:4}
 #app .px.p3d-hud .p3d-player__partner-badge{position:absolute;top:2px;right:8px}
 #app .p3d-emote__bubble{left:calc(50% - 69px);transform:none}
 #app .px.p3d-hud .p3d-strip{left:calc(50% - 69px);transform:none;width:auto;max-width:240px}
 #app .px.p3d-hud .p3d-banner{top:calc(46% - 9px)}
}

/* ---- Step385E board/newer pixel audit fixes (layout/CSS only) ----
   Measured vs claude-139 FinalMatchP/L geometry + tokens:
   - P notice strip/chat slot was full-width (x0 w390) under an
     !important legacy rule, covering EXIT/rotate/chat; pin it to
     the design chat-bubble slot x88..284 y117 h34.
   - Sound toggle covered the opponent ball row (P), avatar (L)
     and WINNER amount (wide); move it to free HUD space in each
     orientation (design has no speaker button; function kept).
   - P SHOOT (y724 h44) overlapped FINE AIM (651..747); sit it in
     the 747..782 gap above the hint bar, same right column.
   - Leave sheet in phone landscape overflowed the viewport with
     KEEP PLAYING / EXIT & FORFEIT off-screen; cap + scroll, and
     compact the pause rows so the buttons are reachable.
   - Token deltas: name 13.5px P, prize amount letter-spacing,
     phrases icon ink (was sky) + no shadow, EXIT danger fill,
     group label full opacity, potted chip solid ghost ring. */
#app .px.p3d-hud .p3d-hud__prize-amount{letter-spacing:normal}
#app .px.p3d-hud .p3d-hud__phrases{color:#EEF1E8;box-shadow:none}
#app .px.p3d-hud button.p3d-btn.p3d-hud__exit{background:#161F16}
#app .px.p3d-hud .p3d-player__group{opacity:1}
#app .px.p3d-hud .p3d-chip--potted{border-style:solid}
#app .px.p3d-hud .p3d-sound{background:#161F16;border:1px solid #283528}
@media (orientation:portrait) and (max-width:700px){
 #app .px.p3d-hud .p3d-strip{left:88px!important;right:106px!important;width:auto!important;top:calc(117px + env(safe-area-inset-top,0px));height:34px}
 #app .px.p3d-hud .p3d-player__name{font-size:13.5px!important;line-height:17px}
 #app .px.p3d-hud .p3d-player__status{line-height:12px}
 #app .px.p3d-hud .p3d-hud__rotate,#app .px.p3d-hud .p3d-hud__phrases{top:114px!important}
 #app .px.p3d-shoot{top:748px;bottom:auto;height:34px;min-height:34px}
 #app .px.p3d-hud .p3d-sound{top:156px;left:10px;right:auto;width:30px;height:30px}
 #app.p3d-watching .px.p3d-hud .p3d-sound{top:88px;left:auto;right:85px;width:36px;height:36px}
}
@media (orientation:landscape) and (max-height:520px){
 #app .px.p3d-hud .p3d-hud__exit,#app .px.p3d-hud .p3d-hud__rotate,#app .px.p3d-hud .p3d-hud__phrases{border-radius:11px}
 #app .px.p3d-hud .p3d-sound{top:10px;left:498px;right:auto;width:34px;height:34px}
 #app.p3d-watching .px.p3d-hud .p3d-sound{top:10px;left:498px;right:auto;width:34px;height:34px}
 #app .px.p3d-hud .p3d-exit .p3d-over__card{max-height:calc(100dvh - 16px);overflow-y:auto}
 #app .px.p3d-hud .p3d-pause__row{min-height:40px}
}
@media (orientation:landscape) and (min-height:521px){
 /* Step396: FINE AIM left arrow/label clipped at the
    wide screen edge; inset the rail and keep the label
    inside the viewport. P/L spec slots untouched. */
 #app .p3d-fineaim{left:max(44px,env(safe-area-inset-left,0px));width:46px;box-sizing:border-box}
 #app .p3d-fineaim .p3d-fineaim__btn{width:100%;box-sizing:border-box;display:grid;place-items:center;text-align:center;padding:0}
 #app .p3d-fineaim::before{left:0;transform:none;
  width:100%;text-align:center}
 #app .px.p3d-hud .p3d-sound{top:144px;right:26px;width:44px;height:44px}
 #app .px.p3d-hud .p3d-player:last-child .p3d-player__chips{justify-content:flex-end}
 #app .px.p3d-hud .p3d-exit .p3d-over__card{max-height:calc(100dvh - 24px);overflow-y:auto}
}

/* ---- Step412 board/phone launch lane ----
   - Callout to spec: P title 40 (was 34), wide 70 = 40x1.75
     stage scale (was 52), bars 18.3x6.2 (was 18x5).
   - Chip colours = 3D ball colours (disc already present).
   - Avatar image disc inset 32-in-40 like the artboard
     (letter fallback unchanged when no avatar chosen).
   - P SHOOT anchored to the hint bar (bottom 62) instead of
     fixed top:748, so shorter/taller phones keep the gap;
     power track shrinks on short screens instead of running
     into FINE AIM.
   - Wide HUD stage scale at >=1600px landscape: cards,
     avatar, chips, EXIT, spin, prize, fine-aim, SHOOT grow
     toward the s=1.75 design recommendation; table slot
     insets unchanged (camera fills them exactly, Step412). */
#app .px.p3d-hud .p3d-banner__bar{width:18.3px;height:6.2px}
#app .px.p3d-hud .p3d-chip--1,#app .px.p3d-hud .p3d-chip--9{--chip:#F6B81C}
#app .px.p3d-hud .p3d-chip--2,#app .px.p3d-hud .p3d-chip--10{--chip:#1648C9}
#app .px.p3d-hud .p3d-chip--3,#app .px.p3d-hud .p3d-chip--11{--chip:#DF1B2D}
#app .px.p3d-hud .p3d-chip--4,#app .px.p3d-hud .p3d-chip--12{--chip:#7B2AE0}
#app .px.p3d-hud .p3d-chip--5,#app .px.p3d-hud .p3d-chip--13{--chip:#F26A0A}
#app .px.p3d-hud .p3d-chip--6,#app .px.p3d-hud .p3d-chip--14{--chip:#12B45E}
#app .px.p3d-hud .p3d-chip--7,#app .px.p3d-hud .p3d-chip--15{--chip:#862233}
#app .px.p3d-hud .p3d-player__avatar.p3d-ava-art{overflow:hidden}
#app .px.p3d-hud .p3d-player__avatar.p3d-ava-art>svg{width:80%;height:80%;margin:10%;border-radius:50%}
@media (orientation:portrait) and (max-width:700px){
 #app .px.p3d-hud .p3d-banner__title{font-size:40px}
 #app .px.p3d-shoot{top:auto;bottom:calc(62px + env(safe-area-inset-bottom,0px))}
 #app .px.p3d-power{height:min(288px,calc(100dvh - 530px))}
}
@media (min-width:1600px) and (orientation:landscape){
 #app .px.p3d-hud .p3d-player{flex-basis:410px;height:72px;border-radius:38px;grid-template-columns:56px minmax(0,1fr) auto;grid-template-rows:30px 28px;padding:7px 18px 7px 7px}
 #app .px.p3d-hud .p3d-player:last-child{grid-template-columns:auto minmax(0,1fr) 56px;padding:7px 7px 7px 18px}
 #app .px.p3d-hud .p3d-player__avatar{width:56px;height:56px;font-size:20px}
 #app .px.p3d-hud .p3d-player__name{font-size:21px}
 #app .px.p3d-hud .p3d-player__status{font-size:13px}
 #app .px.p3d-hud .p3d-player__group{font-size:13px}
 #app .px.p3d-hud .p3d-chip{width:24px;height:24px;flex-basis:24px;font-size:12px}
 #app .px.p3d-hud button.p3d-btn.p3d-hud__exit{top:100px;left:24px;width:112px;height:54px;min-height:54px;font-size:17px}
 #app .px.p3d-hud .p3d-hud__rotate{top:168px;left:52px;width:58px;height:54px}
 #app .px.p3d-english{left:31px;top:280px;width:64px;height:64px}
 #app .p3d-fineaim{left:44px;bottom:140px;height:150px;width:64px}
 #app .p3d-fineaim .p3d-fineaim__btn{width:64px}
 #app .px.p3d-hud .p3d-hud__phrases{left:44px;bottom:20px;width:58px;height:54px}
 #app .px.p3d-hud .p3d-hud__prize{top:100px;right:24px;width:92px;height:76px}
 #app .px.p3d-power{right:58px;top:300px}
 #app .px.p3d-power__label{right:24px;top:268px;width:92px}
 #app .px.p3d-shoot{right:24px;bottom:20px;width:120px;min-width:120px;height:60px;font-size:19px}
 #app .px.p3d-hud .p3d-banner__title{font-size:70px}
 #app .px.p3d-hud .p3d-banner__detail{font-size:16px}
 #app .px.p3d-hud .p3d-strip{height:54px;width:min(440px,36vw);font-size:15px}
 #app .px.p3d-hud .p3d-sound{top:188px;right:24px;width:52px;height:52px}
}

/* ---- Step420C gameplay issues 6,9,17 (Sir, 26 Dec) ----
   9: player cards smaller than design - portrait height 97->68,
      avatar 40->32, ball chips 19->15 (landscape avatar 36->32,
      chips already 15, card stays compact).
   17: full-bleed table both orientations - HUD rows move up /
      into the 84px landscape columns to match hudSafeArea
      insets P{118,24,74,8} L{36,84,4,84}; right portrait
      controls ride over the rail. No space gaps at 420x912 /
      912x420. Step427A: env() offsets are BUDGETED (top 14,
      bottom 8, landscape sides 30) matching hudSafeArea
      DEVICE_INSET_BUDGET, so iPhone insets no longer shrink
      the table / reopen the gaps. */
@media (orientation:portrait) and (max-width:700px){
 #app .px.p3d-hud .p3d-hud__players{top:calc(8px + min(env(safe-area-inset-top,0px),14px))!important;left:8px!important;right:8px!important;gap:6px!important}
 #app .px.p3d-hud .p3d-player{height:68px!important;padding:5px 8px!important;grid-template-columns:32px minmax(0,1fr);grid-template-rows:16px 12px 12px 15px;row-gap:1px;column-gap:6px;border-radius:12px!important}
 #app .px.p3d-hud .p3d-player:last-child{grid-template-columns:minmax(0,1fr) 32px}
 #app .px.p3d-hud .p3d-player__avatar{width:32px;height:32px;font-size:11px}
 #app .px.p3d-hud .p3d-player__name{font-size:13px!important;line-height:16px;margin-top:0}
 #app .px.p3d-hud .p3d-player__status{font-size:11px;line-height:12px;margin-top:0}
 #app .px.p3d-hud .p3d-player__group{font-size:11px}
 #app .px.p3d-hud .p3d-chip{width:15px;height:15px;flex:0 0 15px;font-size:11px}
 #app .px.p3d-hud button.p3d-btn.p3d-hud__exit{top:calc(82px + min(env(safe-area-inset-top,0px),14px))!important;left:8px!important;height:38px!important;min-height:38px}
 #app .px.p3d-hud .p3d-hud__rotate{top:calc(82px + min(env(safe-area-inset-top,0px),14px))!important;right:54px}
 #app .px.p3d-hud .p3d-hud__phrases{top:calc(82px + min(env(safe-area-inset-top,0px),14px))!important;right:8px!important;width:38px!important;height:38px!important}
 #app .p3d-emote__bubble{top:calc(84px + min(env(safe-area-inset-top,0px),14px));left:86px;right:100px;height:34px}
 #app .px.p3d-hud .p3d-strip{top:calc(126px + min(env(safe-area-inset-top,0px),14px));left:86px!important;right:100px!important;height:34px}
 #app .px.p3d-hud .p3d-hud__prize{top:calc(184px + min(env(safe-area-inset-top,0px),14px));right:6px;width:52px;height:48px}
 #app .px.p3d-hud .p3d-practice-tag{display:none}
 #app .px.p3d-hud .p3d-sound{top:auto;bottom:calc(62px + min(env(safe-area-inset-bottom,0px),8px));left:8px;width:30px;height:30px}
 #app .px.p3d-english{top:calc(242px + min(env(safe-area-inset-top,0px),14px));right:10px;width:44px;height:44px}
 #app .px.p3d-power__label{top:calc(296px + min(env(safe-area-inset-top,0px),14px));right:4px;width:52px}
 #app .px.p3d-power{top:calc(316px + min(env(safe-area-inset-top,0px),14px));right:18px;height:min(240px,calc(100dvh - 560px));min-height:100px}
 #app .p3d-fineaim{right:12px;bottom:calc(150px + min(env(safe-area-inset-bottom,0px),8px));height:92px}
 #app .px.p3d-shoot{right:64px;bottom:calc(62px + min(env(safe-area-inset-bottom,0px),8px));width:58px;min-width:58px;height:40px}
 #app .px.p3d-call__called{left:8px;right:8px;bottom:calc(8px + min(env(safe-area-inset-bottom,0px),8px));height:48px}
 #app .px.p3d-english .p3d-english__presets{right:62px;top:calc(242px + min(env(safe-area-inset-top,0px),14px))}
 #app .p3d-emote{top:calc(126px + min(env(safe-area-inset-top,0px),14px));right:8px}
}
@media (orientation:landscape) and (max-height:520px){
 #app .px.p3d-hud .p3d-hud__players{top:0;left:calc(8px + min(env(safe-area-inset-left,0px),30px));right:calc(8px + min(env(safe-area-inset-right,0px),30px))}
 /* Step427A: card 48->42 at top:0 ends 42 vs table top 36 -
    6px over the rail, not 18; chip rack explicitly shown. */
 #app .px.p3d-hud .p3d-player{height:42px;padding:3px 10px 3px 42px;width:252px;max-width:252px;grid-template-rows:16px 15px;row-gap:1px}
 #app .px.p3d-hud .p3d-player__row{display:flex;position:absolute;right:10px;bottom:3px}
 #app .px.p3d-hud .p3d-player:last-child .p3d-player__row{right:auto;left:10px}
 #app .px.p3d-hud .p3d-player__chips{display:flex!important;gap:2px;align-self:center}
 #app .px.p3d-hud .p3d-player__group{font-size:11px;letter-spacing:.04em}
 #app .px.p3d-hud .p3d-player__name{max-width:140px}
 #app .px.p3d-hud .p3d-practice-tag{display:none!important}
 #app .px.p3d-hud .p3d-player:last-child{padding:4px 42px 4px 10px;width:264px;max-width:264px}
 #app .px.p3d-hud .p3d-player__avatar{width:32px;height:32px;left:5px;top:5px;font-size:11px}
 #app .px.p3d-hud .p3d-player:last-child .p3d-player__avatar{left:auto;right:5px}
 #app .px.p3d-hud .p3d-chip{width:15px;height:15px;flex-basis:15px;font-size:11px}
 #app .px.p3d-hud button.p3d-btn.p3d-hud__exit{top:52px!important;left:calc(8px + min(env(safe-area-inset-left,0px),30px))!important;width:68px;height:36px!important;min-height:36px}
 #app .px.p3d-hud .p3d-hud__rotate{top:94px;left:calc(20px + min(env(safe-area-inset-left,0px),30px))!important;width:44px;height:36px}
 #app .px.p3d-english{left:calc(20px + min(env(safe-area-inset-left,0px),30px));top:136px;width:44px;height:44px}
 #app .p3d-fineaim{left:calc(20px + min(env(safe-area-inset-left,0px),30px));bottom:74px;height:88px}
 #app .px.p3d-hud .p3d-hud__phrases{left:calc(20px + min(env(safe-area-inset-left,0px),30px))!important;bottom:8px!important;width:44px!important;height:38px!important}
 #app .px.p3d-hud .p3d-hud__prize{top:52px;right:calc(10px + min(env(safe-area-inset-right,0px),30px));width:60px;height:48px}
 #app .px.p3d-power__label{top:108px;left:auto;right:calc(6px + min(env(safe-area-inset-right,0px),30px));width:72px}
 #app .px.p3d-power{top:128px;right:calc(26px + min(env(safe-area-inset-right,0px),30px));width:28px;height:min(190px,calc(100dvh - 230px));min-height:70px}
 #app .px.p3d-shoot{right:calc(10px + min(env(safe-area-inset-right,0px),30px));bottom:8px;width:64px;min-width:64px;height:42px}
 #app .px.p3d-english .p3d-english__presets{left:calc(72px + min(env(safe-area-inset-left,0px),30px));top:136px}
 #app .px.p3d-hud .p3d-sound{top:8px;left:calc(50% - 17px)}
}
/* Step421B1 (FinalWatchingP/L): ball racks stay in the
   seat cards while watching (were hidden), pill row
   under the cards with LEAVE + wired sound beside it.
   No share button: no match share link is wired. */
@media (orientation:portrait) and (max-width:700px){
 #app.p3d-watching .px.p3d-hud .p3d-player{height:68px!important}
 #app.p3d-watching .px.p3d-hud .p3d-player__row{display:flex!important}
 #app.p3d-watching .px.p3d-hud .p3d-player__chips{display:flex!important}
 #app.p3d-watching .px.p3d-hud .p3d-hud__players .p3d-turnclock{display:none}
 #app.p3d-watching .px.p3d-hud .p3d-spectator{top:calc(84px + min(env(safe-area-inset-top,0px),14px));left:10px;right:10px;max-width:none;justify-content:center}
 #app.p3d-watching .px.p3d-hud button.p3d-btn.p3d-hud__exit{top:calc(132px + min(env(safe-area-inset-top,0px),14px))!important;right:62px;width:76px}
 #app.p3d-watching .px.p3d-hud .p3d-sound{top:calc(132px + min(env(safe-area-inset-top,0px),14px));left:auto;right:10px;width:44px;height:46px}
 #app.p3d-watching .px.p3d-hud .p3d-hud__rotate{display:none!important}
}
@media (orientation:landscape) and (max-height:520px){
 #app.p3d-watching .px.p3d-hud .p3d-player__chips{display:flex!important}
 #app.p3d-watching .px.p3d-hud .p3d-spectator{top:62px;left:50%;transform:translateX(-50%)}
 #app.p3d-watching .px.p3d-hud button.p3d-btn.p3d-hud__exit{top:110px!important;left:10px!important;right:auto;width:98px}
 #app.p3d-watching .px.p3d-hud .p3d-sound{top:110px;left:116px;right:auto;width:44px;height:40px}
 #app.p3d-watching .px.p3d-hud .p3d-hud__rotate{display:none!important}
}

/* Step426B: Claude btn.exit / Watching LEAVE are text-only;
   the legacy door-arrow ::before survived the Step425B
   plain-label fix. */
#app .px.p3d-hud button.p3d-btn.p3d-hud__exit::before{display:none;content:none}
#app .px.p3d-hud button.p3d-btn.p3d-hud__exit{gap:0}

/* Step426B iPhone 420x912: SPIN and POWER labels overlapped
   in portrait; separate them (Claude spin label ~299,
   power label 318 at 390 wide). */
@media (orientation:portrait) and (max-width:700px){
 #app .px.p3d-power__label{top:calc(310px + env(safe-area-inset-top,0px))}
 #app .px.p3d-power{top:calc(330px + env(safe-area-inset-top,0px));height:min(220px,calc(100dvh - 574px))}
}

/* Step430B cycle4: BIH/break strip hint was clipped in
   portrait (34px fixed height, two lines, overflow hidden).
   Strip grows to its text. Landscape strip stays hidden by
   design (status line + tip carry BIH there). */
@media (orientation:portrait) and (max-width:700px){
 #app .px.p3d-hud .p3d-strip{height:auto;min-height:34px;padding:5px 10px}
 #app .px.p3d-hud .p3d-strip__hint{display:block}
}

/* Step446D coordinator: CALLED chip + sound clear of new rail/panel */
@media (orientation:portrait) and (max-width:700px){
 #app .px.px.p3d-call__called{left:92px;right:calc(var(--s446-rail,54px) + 12px);bottom:2px;height:38px;width:auto}
 #app .px.px.p3d-hud .p3d-sound{top:auto;bottom:4px;left:auto;right:calc(var(--s446-rail,54px) * 0.5 - 17px);width:34px;height:34px}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-hud .p3d-sound{top:9px;left:auto;right:276px;width:34px;height:34px}
}
@media (orientation:landscape) and (max-height:700px) and (max-width:800px){
 /* Step447B: sound sits between heading slot and shrunk card2 */
 #app .px.px.p3d-hud .p3d-sound{right:224px}
}

/* Step448: sound in row2 gap portrait / beside bubble landscape;
   CALLED chip in bottom hint slot, clear of board. */
@media (orientation:portrait) and (max-width:700px){
 #app .px.px.p3d-call__called{left:8px;right:68px;bottom:8px;height:48px;width:auto}
 #app .px.px.p3d-hud .p3d-sound{top:111px;bottom:auto;left:auto;right:100px;width:34px;height:34px}
}
@media (orientation:portrait) and (max-width:700px) and (max-height:700px){
 #app .px.px.p3d-hud .p3d-sound{top:97px;right:92px}
 #app .px.px.p3d-call__called{bottom:6px;height:44px}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-hud .p3d-sound{top:11px;left:calc(50% + 82px);right:auto;width:30px;height:30px}
}
@media (orientation:landscape) and (max-height:700px) and (max-width:640px){
 #app .px.px.p3d-hud .p3d-sound{left:calc(50% + 58px)}
}


/* Step449B sound in row2 / beside heading; CALLED in hint slot. */
@media (orientation:portrait) and (max-width:700px){
 #app .px.px.p3d-call__called{left:6px;right:62px;bottom:6px;height:44px}
 #app .px.px.p3d-hud .p3d-sound{top:98px;right:94px;width:34px;height:34px}
}
@media (orientation:portrait) and (max-width:700px) and (max-height:700px){
 #app .px.px.p3d-hud .p3d-sound{top:86px;right:86px}
 #app .px.px.p3d-call__called{height:40px}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-hud .p3d-sound{top:11px;left:calc(50% + 86px);width:30px;height:30px}
}


@media (orientation:portrait) and (max-width:700px){
 #app .px.px.p3d-call__called{top:calc(138px + (100dvh - 190px - var(--s449-bh,600px))/2 + var(--s449-bh,600px) + 6px);bottom:auto}
}
@media (orientation:portrait) and (max-width:700px) and (max-height:700px){
 #app .px.px.p3d-call__called{top:calc(124px + (100dvh - 172px - var(--s449-bh,400px))/2 + var(--s449-bh,400px) + 6px)}
}

/* Step452F Sir-phone rail: labels fully inside the 52px
   rail/viewport (FINE AIM ran off the right edge at 360px),
   SHOOT clear of the edge, chat/rotate tap targets 44px. */
@media (orientation:portrait) and (max-width:700px){
 #app .p3d-fineaim::before{left:auto!important;right:0!important;transform:none!important;width:48px!important;text-align:center!important;font-size:11px!important;letter-spacing:.04em!important}
 #app .px.p3d-english::before{left:auto!important;right:-2px!important;transform:none!important;width:48px!important;text-align:center!important}
 #app .px.px.p3d-power__label{right:2px!important;width:48px!important}
 #app .px.px.p3d-shoot{right:6px!important;width:46px!important;min-width:46px!important;font-size:13px!important;letter-spacing:.02em!important;padding:0!important}
 #app .px.px.p3d-hud .p3d-hud__phrases{right:4px!important;width:44px!important}
 #app .px.px.p3d-hud .p3d-hud__rotate{right:52px!important;width:44px!important}
 #app .px.px.p3d-shoot--blocked{width:auto!important;min-width:96px!important;max-width:150px!important;padding:0 10px!important;font-size:12px!important}
}
@media (orientation:landscape) and (max-height:700px){
 #app .p3d-fineaim::before{left:0!important;right:auto!important;transform:none!important;width:48px!important;text-align:center!important;font-size:11px!important;letter-spacing:.04em!important}
 #app .px.px.p3d-shoot{width:46px!important;min-width:46px!important;font-size:13px!important;letter-spacing:.02em!important;padding:0!important}
 #app .px.px.p3d-shoot--blocked{width:auto!important;min-width:96px!important;max-width:150px!important;padding:0 10px!important;font-size:12px!important}
}

/* ---- Step455A banner/callout + sound (Claude deviations) ----
   Callout 207.6x89, tilted -4deg, centred on the TABLE (not
   the screen: portrait sidebar shifts the centre left).
   Burst ring 44px (was 110 round the words); the pocket ring
   itself is PocketFlash, on the pocket, ~44px. Sound kept
   (Sir) clear of the chat line: portrait heading-row right,
   landscape beside the heading. */
#app .px.p3d-hud .p3d-banner{width:207.6px!important;min-height:89px!important;box-sizing:border-box!important;display:flex!important;flex-direction:column!important;align-items:center!important;justify-content:center!important;transform:translate(-50%,-50%) rotate(-4deg)!important}
#app .px.p3d-hud .p3d-banner:not(.p3d-banner--show){opacity:0!important}
#app .px.p3d-hud .p3d-banner__title{max-width:100%!important;padding:4px 10px 6px!important}
#app .px.p3d-hud .p3d-banner--level3 .p3d-banner__burst,#app .px.p3d-hud .p3d-banner--level4 .p3d-banner__burst{width:44px!important;height:44px!important;margin:-22px 0 0 -22px!important}
@media (orientation:portrait) and (max-width:700px){
 #app .px.p3d-hud .p3d-banner{top:46%!important;left:calc((100dvw - 54px)/2)!important}
 #app .px.px.p3d-hud .p3d-sound{top:0!important;bottom:auto!important;left:auto!important;right:6px!important;width:30px!important;height:26px!important;z-index:61!important}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.p3d-hud .p3d-banner{top:53%!important;left:calc(50% + 10px)!important}
 #app .px.px.p3d-hud .p3d-sound{top:11px!important;left:auto!important;right:272px!important;width:30px!important;height:30px!important;z-index:61!important}
}
@media (orientation:landscape) and (max-height:700px) and (max-width:700px){
 #app .px.px.p3d-hud .p3d-sound{right:232px!important}
}

/* Step455A strip/called slots (arena wins last). */
@media (orientation:portrait) and (max-width:700px){
 #app .px.px.p3d-hud .p3d-strip{top:133px!important;left:88px!important;right:106px!important;width:auto!important;height:34px!important;transform:none!important}
 #app .px.px.p3d-hud .p3d-strip__hint{font-size:11px!important;line-height:1.2!important;white-space:nowrap!important;overflow:hidden!important;text-overflow:ellipsis!important;font-size:11px!important}
}
@media (orientation:landscape) and (max-height:700px){
 #app .px.px.p3d-hud .p3d-strip{top:7px!important;left:252px!important;right:264px!important;width:auto!important;height:44px!important;transform:none!important}
 #app .px.px.p3d-hud .p3d-strip__hint{font-size:11px!important;line-height:1.2!important;white-space:nowrap!important;overflow:hidden!important;text-overflow:ellipsis!important}
 #app .px.px.p3d-call__called{left:auto!important;right:calc((100dvw - min(100dvw - 180px,(100dvh - 55px)*1.8))*0.2295 - 51px)!important;top:114px!important;bottom:auto!important;width:102px!important;height:48px!important}
 #app .px.px.p3d-call__called--show{display:flex!important}
 #app .px.px.p3d-call__called .p3d-call__called-cap{display:block!important;font-size:11px!important}
 #app .p3d-fineaim.p3d-fineaim::before{top:calc(100% + 3px)!important;bottom:auto!important;font-size:11px!important}
}


/* ============================================================
   Step458A cycle26 batch A: FOUR board designs (Sir verdict:
   phone portrait perfect, landscape ok, power works - those
   slots are preserved; only the overlaps in his screenshots
   move). One class per device class + orientation, set from
   effective app dims (presentationOrientation), so rotated
   phone-landscape uses the phone-landscape design instead of
   portrait media rules. --bw/--bh are the app dims in both
   native (dvw/dvh) and rotated (--p3d-app-w/h) cases.
   Fixes: tray balls peeking cut behind the top rail (smaller
   top bar + clear gap above the board), OPPONENT'S TURN pill
   expanding over the board (blocked SHOOT wraps inside its
   rail slot), waiting strip covering the board in rotated
   landscape (strip lives in the header row), left-column
   features colliding (one spaced column), EXIT never over
   the board, PC portrait/landscape restored to the earlier
   desktop feel (centred board, side columns, header above,
   strip/called below) instead of stretched phone slots.
   ============================================================ */
#app{--bw:var(--p3d-app-w,100dvw);--bh:var(--p3d-app-h,100dvh)}
#app .px.px.p3d-shoot--blocked{white-space:normal!important;overflow:hidden!important;line-height:1.05!important;text-align:center!important}
#app .px.px.p3d-hud .p3d-strip{box-sizing:border-box!important;overflow:hidden!important}
#app .px.px.p3d-call__called{box-sizing:border-box!important;overflow:hidden!important}
#app.p3d-board--phone-landscape:has(.p3d-strip--show) .px.px.p3d-hud .p3d-hud__match-line{visibility:hidden!important}

/* ---- 1. PHONE PORTRAIT: board/power/spin/fine/shoot slots
   untouched (Sir: perfect). Top bar smaller: heading 16,
   cards 84, EXIT row 38 ends 148; board top stays 181, so a
   33px clear band shows the ball-return tray whole instead
   of balls peeking cut behind the rail. ---- */
#app.p3d-board--phone-portrait .px.px.p3d-hud .p3d-hud__match-line{top:1px!important;height:16px!important;font-size:14px!important}
#app.p3d-board--phone-portrait .px.px.p3d-hud .p3d-hud__players{top:20px!important}
#app.p3d-board--phone-portrait .px.px.p3d-hud .p3d-player{height:84px!important;padding:7px 9px!important;grid-template-rows:17px 13px 13px 20px!important;row-gap:2px!important}
#app.p3d-board--phone-portrait .px.px.p3d-hud .p3d-player__avatar{width:36px!important;height:36px!important}
#app.p3d-board--phone-portrait .px.px.p3d-hud .p3d-chip{width:17px!important;height:17px!important;flex-basis:17px!important}
#app.p3d-board--phone-portrait .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:110px!important;height:38px!important;min-height:38px!important}
#app.p3d-board--phone-portrait .px.px.p3d-hud .p3d-hud__rotate{top:110px!important;height:38px!important}
#app.p3d-board--phone-portrait .px.px.p3d-hud .p3d-hud__phrases{top:110px!important;height:38px!important}
#app.p3d-board--phone-portrait .px.px.p3d-hud .p3d-strip{top:110px!important;height:38px!important}
#app.p3d-board--phone-portrait .p3d-emote__bubble{top:110px!important;height:38px!important}
#app.p3d-board--phone-portrait .px.px.p3d-hud .p3d-sound{top:0!important;height:18px!important;width:26px!important}
#app.p3d-board--phone-portrait .px.px.p3d-shoot--blocked{width:46px!important;min-width:46px!important;max-width:46px!important;padding:0 2px!important;font-size:11px!important}
@media (orientation:portrait) and (max-height:700px){
 #app.p3d-board--phone-portrait .px.px.p3d-hud .p3d-hud__players{top:18px!important}
 #app.p3d-board--phone-portrait .px.px.p3d-hud .p3d-player{height:64px!important}
 #app.p3d-board--phone-portrait .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:88px!important;height:34px!important;min-height:34px!important}
 #app.p3d-board--phone-portrait .px.px.p3d-hud .p3d-hud__rotate{top:88px!important;height:34px!important}
 #app.p3d-board--phone-portrait .px.px.p3d-hud .p3d-hud__phrases{top:88px!important;height:34px!important}
 #app.p3d-board--phone-portrait .px.px.p3d-hud .p3d-strip{top:88px!important;height:34px!important}
}

/* ---- 2. PHONE LANDSCAPE (native + rotated): smaller top
   bar (cards/strip 38 at y4), board top 58 with tray gap,
   left column EXIT/rotate/spin/fine/phrases spaced in the
   aspect-slack column, right prize/called/power/SHOOT.
   Waiting strip in the header row, never over the board. ---- */
#app.p3d-board--phone-landscape .px.px.p3d-hud .p3d-hud__players{top:4px!important;left:10px!important;right:10px!important}
#app.p3d-board--phone-landscape .px.px.p3d-hud .p3d-player{height:38px!important;padding:3px 10px!important}
#app.p3d-board--phone-landscape .px.px.p3d-hud .p3d-player__avatar{width:26px!important;height:26px!important}
#app.p3d-board--phone-landscape .px.px.p3d-hud .p3d-hud__match-line{top:4px!important;left:262px!important;right:288px!important;height:38px!important;font-size:14px!important}
#app.p3d-board--phone-landscape .px.px.p3d-hud .p3d-strip{top:4px!important;left:262px!important;right:288px!important;padding:2px 8px!important;height:38px!important;transform:none!important;width:auto!important}
#app.p3d-board--phone-landscape .px.px.p3d-hud .p3d-sound{top:9px!important;right:254px!important;left:auto!important;width:28px!important;height:28px!important}
#app.p3d-board--phone-landscape .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:50px!important;left:calc((var(--bw) - min(var(--bw) - 180px,(var(--bh) - 61px)*1.8))*0.2705 - 34px)!important;width:68px!important;min-width:68px!important;height:36px!important;min-height:36px!important}
#app.p3d-board--phone-landscape .px.px.p3d-hud .p3d-hud__rotate{top:92px!important;left:calc((var(--bw) - min(var(--bw) - 180px,(var(--bh) - 61px)*1.8))*0.2705 - 22px)!important;width:44px!important;height:36px!important}
#app.p3d-board--phone-landscape .px.px.p3d-english{top:134px!important;left:calc((var(--bw) - min(var(--bw) - 180px,(var(--bh) - 61px)*1.8))*0.2705 - 23px)!important;right:auto!important;width:46px!important;height:46px!important}
#app.p3d-board--phone-landscape .px.px.p3d-english .p3d-english__presets{top:134px!important;left:calc((var(--bw) - min(var(--bw) - 180px,(var(--bh) - 61px)*1.8))*0.2705 + 31px)!important;right:auto!important;bottom:auto!important}
#app.p3d-board--phone-landscape .p3d-fineaim.p3d-fineaim{display:flex!important;flex-direction:column!important;top:auto!important;bottom:54px!important;left:calc((var(--bw) - min(var(--bw) - 180px,(var(--bh) - 61px)*1.8))*0.2705 - 22px)!important;right:auto!important;width:44px!important;height:96px!important}
#app.p3d-board--phone-landscape .p3d-fineaim.p3d-fineaim::before{top:-16px!important;bottom:auto!important}
#app.p3d-board--phone-landscape .px.px.p3d-hud .p3d-strip__hint{font-size:11px!important;line-height:1.1!important}
#app.p3d-board--phone-landscape .px.px.p3d-hud .p3d-hud__phrases{top:auto!important;bottom:6px!important;left:calc((var(--bw) - min(var(--bw) - 180px,(var(--bh) - 61px)*1.8))*0.2705 - 22px)!important;width:44px!important;height:38px!important}
#app.p3d-board--phone-landscape .p3d-emote.p3d-emote{top:auto!important;bottom:6px!important;left:calc((var(--bw) - min(var(--bw) - 180px,(var(--bh) - 61px)*1.8))*0.2705 - 22px)!important;right:auto!important;width:44px!important;height:38px!important}
#app.p3d-board--phone-landscape .px.px.p3d-hud .p3d-hud__prize{top:50px!important;right:calc((var(--bw) - min(var(--bw) - 180px,(var(--bh) - 61px)*1.8))*0.2295 - 32px)!important;width:64px!important;height:48px!important}
#app.p3d-board--phone-landscape .px.px.p3d-call__called{top:104px!important;bottom:auto!important;left:auto!important;right:calc((var(--bw) - min(var(--bw) - 180px,(var(--bh) - 61px)*1.8))*0.2295 - 51px)!important;width:102px!important;height:44px!important}
#app.p3d-board--phone-landscape .px.px.p3d-power__label{top:154px!important;right:calc((var(--bw) - min(var(--bw) - 180px,(var(--bh) - 61px)*1.8))*0.2295 - 24px)!important;left:auto!important;width:48px!important}
#app.p3d-board--phone-landscape .px.px.p3d-power{top:172px!important;right:calc((var(--bw) - min(var(--bw) - 180px,(var(--bh) - 61px)*1.8))*0.2295 - 14px)!important;left:auto!important;width:28px!important;height:calc(var(--bh) - 232px)!important;min-height:64px!important}
#app.p3d-board--phone-landscape .px.px.p3d-shoot{top:auto!important;bottom:6px!important;right:calc((var(--bw) - min(var(--bw) - 180px,(var(--bh) - 61px)*1.8))*0.2295 - 32px)!important;left:auto!important;width:64px!important;min-width:64px!important;height:42px!important;min-height:42px!important;transform:none!important}
#app.p3d-board--phone-landscape .px.px.p3d-shoot--blocked{width:64px!important;min-width:64px!important;max-width:64px!important;padding:0 3px!important;font-size:11px!important}
#app.p3d-board--phone-landscape .px.px.p3d-hud::before,#app.p3d-board--phone-landscape .px.px.p3d-hud::after{top:46px!important}
#app.p3d-board--phone-landscape .px.px.p3d-hud::before{width:calc((var(--bw) - min(var(--bw) - 180px,(var(--bh) - 61px)*1.8))*0.541)!important}
#app.p3d-board--phone-landscape .px.px.p3d-hud::after{width:calc((var(--bw) - min(var(--bw) - 180px,(var(--bh) - 61px)*1.8))*0.459)!important}

/* ---- 3. PC PORTRAIT: centred board column, header above,
   EXIT/chat left column, prize/spin/power/fine/SHOOT right
   column, called bar below the board. ---- */
#app.p3d-board--pc-portrait .px.px.p3d-hud .p3d-hud__match,#app.p3d-board--pc-landscape .px.px.p3d-hud .p3d-hud__match{display:block!important;position:absolute!important;inset:0!important;pointer-events:none!important}
#app.p3d-board--pc-portrait .px.px.p3d-hud .p3d-hud__match-line{position:absolute!important;display:flex!important;align-items:center!important;justify-content:center!important;top:8px!important;left:120px!important;right:120px!important;height:20px!important;font:italic 800 16px/1 "Barlow Condensed",sans-serif!important;color:#EEF1E8!important;text-transform:uppercase!important}
#app.p3d-board--pc-portrait .px.px.p3d-hud .p3d-hud__players{display:flex!important;top:34px!important;left:max(16px,calc((var(--bw) - 760px)/2))!important;right:auto!important;width:min(760px,calc(var(--bw) - 32px))!important;gap:12px!important}
#app.p3d-board--pc-portrait .px.px.p3d-hud .p3d-player{flex:none!important;width:calc((min(var(--bw),760px) - 92px)/2)!important;max-width:none!important;height:76px!important;padding:8px 12px!important}
#app.p3d-board--pc-portrait .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:120px!important;left:20px!important;width:84px!important;min-width:84px!important;height:44px!important;min-height:44px!important}
#app.p3d-board--pc-portrait .px.px.p3d-hud .p3d-hud__rotate{top:172px!important;left:20px!important;width:48px!important;height:44px!important}
#app.p3d-board--pc-portrait .px.px.p3d-hud .p3d-hud__phrases{top:224px!important;left:20px!important;right:auto!important;width:48px!important;height:44px!important}
#app.p3d-board--pc-portrait .p3d-emote.p3d-emote{top:224px!important;left:20px!important;right:auto!important;width:48px!important;height:44px!important}
#app.p3d-board--pc-portrait .px.px.p3d-hud .p3d-strip{top:120px!important;left:120px!important;right:120px!important;height:40px!important;transform:none!important;width:calc(var(--bw) - 240px)!important;max-width:none!important}
#app.p3d-board--pc-portrait .px.px.p3d-hud .p3d-hud__prize{top:120px!important;right:20px!important;width:64px!important;height:52px!important}
#app.p3d-board--pc-portrait .px.px.p3d-hud .p3d-sound{top:180px!important;right:28px!important;left:auto!important;width:40px!important;height:40px!important}
#app.p3d-board--pc-portrait .px.px.p3d-english{top:292px!important;right:24px!important;left:auto!important;width:56px!important;height:56px!important}
#app.p3d-board--pc-portrait .px.px.p3d-english .p3d-english__presets{top:292px!important;right:88px!important;left:auto!important;bottom:auto!important}
#app.p3d-board--pc-portrait .px.px.p3d-power__label{top:364px!important;right:20px!important;left:auto!important;width:64px!important}
#app.p3d-board--pc-portrait .px.px.p3d-power{top:384px!important;right:38px!important;left:auto!important;width:28px!important;height:min(260px,calc(var(--bh) - 720px))!important;min-height:110px!important}
#app.p3d-board--pc-portrait .p3d-fineaim.p3d-fineaim{display:flex!important;flex-direction:column!important;top:auto!important;bottom:168px!important;right:28px!important;left:auto!important;width:48px!important;height:118px!important}
#app.p3d-board--pc-portrait .px.px.p3d-shoot{top:auto!important;bottom:96px!important;right:20px!important;left:auto!important;width:64px!important;min-width:64px!important;height:52px!important;min-height:52px!important;transform:none!important}
#app.p3d-board--pc-portrait .px.px.p3d-shoot--blocked{width:64px!important;min-width:64px!important;max-width:64px!important;padding:0 3px!important;font-size:11px!important}
#app.p3d-board--pc-portrait .px.px.p3d-call__called{top:auto!important;bottom:16px!important;left:120px!important;right:120px!important;width:auto!important;height:52px!important}
#app.p3d-board--pc-portrait .px.px.p3d-hud::before,#app.p3d-board--pc-portrait .px.px.p3d-hud::after{content:none!important}
#app.p3d-board--pc-portrait .px.px.p3d-hud .p3d-practice-tag,#app.p3d-board--pc-landscape .px.px.p3d-hud .p3d-practice-tag{display:none!important}
#app.p3d-board--pc-portrait .px.px.p3d-hud--practice .p3d-hud__prize,#app.p3d-board--pc-landscape .px.px.p3d-hud--practice .p3d-hud__prize{display:none!important}
#app.p3d-board--pc-portrait .px.px.p3d-hud .p3d-mobile-balls,#app.p3d-board--pc-landscape .px.px.p3d-hud .p3d-mobile-balls{display:none!important}

/* ---- 4. PC LANDSCAPE: earlier desktop feel - cards top,
   EXIT/chat/fine left column, prize/spin/power/SHOOT right
   column, strip + called in the row below the board. ---- */
#app.p3d-board--pc-landscape .px.px.p3d-hud .p3d-hud__match-line{position:absolute!important;display:flex!important;align-items:center!important;justify-content:center!important;top:34px!important;left:380px!important;right:380px!important;height:24px!important;font:italic 800 17px/1 "Barlow Condensed",sans-serif!important;color:#EEF1E8!important;text-transform:uppercase!important}
#app.p3d-board--pc-landscape .px.px.p3d-hud .p3d-hud__players{top:10px!important;left:16px!important;right:16px!important;gap:16px!important}
#app.p3d-board--pc-landscape .px.px.p3d-hud .p3d-player{flex:0 1 340px!important;max-width:340px!important;height:72px!important;padding:8px 14px!important}
#app.p3d-board--pc-landscape .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:100px!important;left:20px!important;width:84px!important;min-width:84px!important;height:44px!important;min-height:44px!important}
#app.p3d-board--pc-landscape .px.px.p3d-hud .p3d-hud__rotate{top:152px!important;left:20px!important;width:48px!important;height:44px!important}
#app.p3d-board--pc-landscape .px.px.p3d-hud .p3d-hud__phrases{top:204px!important;left:20px!important;right:auto!important;width:48px!important;height:44px!important}
#app.p3d-board--pc-landscape .p3d-emote.p3d-emote{top:204px!important;left:20px!important;right:auto!important;width:48px!important;height:44px!important}
#app.p3d-board--pc-landscape .p3d-fineaim.p3d-fineaim{display:flex!important;flex-direction:column!important;top:auto!important;bottom:96px!important;left:28px!important;right:auto!important;width:48px!important;height:118px!important}
#app.p3d-board--pc-landscape .px.px.p3d-hud .p3d-hud__prize{top:100px!important;right:20px!important;width:64px!important;height:52px!important}
#app.p3d-board--pc-landscape .px.px.p3d-hud .p3d-sound{top:160px!important;right:28px!important;left:auto!important;width:40px!important;height:40px!important}
#app.p3d-board--pc-landscape .px.px.p3d-english{top:252px!important;right:24px!important;left:auto!important;width:56px!important;height:56px!important}
#app.p3d-board--pc-landscape .px.px.p3d-english .p3d-english__presets{top:252px!important;right:88px!important;left:auto!important;bottom:auto!important}
#app.p3d-board--pc-landscape .px.px.p3d-power__label{top:324px!important;right:20px!important;left:auto!important;width:64px!important}
#app.p3d-board--pc-landscape .px.px.p3d-power{top:344px!important;right:38px!important;left:auto!important;width:28px!important;height:min(180px,calc(var(--bh) - 540px))!important;min-height:80px!important}
#app.p3d-board--pc-landscape .px.px.p3d-shoot{top:auto!important;bottom:96px!important;right:20px!important;left:auto!important;width:72px!important;min-width:72px!important;height:52px!important;min-height:52px!important;transform:none!important}
#app.p3d-board--pc-landscape .px.px.p3d-shoot--blocked{width:72px!important;min-width:72px!important;max-width:72px!important;padding:0 3px!important;font-size:11px!important}
#app.p3d-board--pc-landscape .px.px.p3d-hud .p3d-strip{top:auto!important;bottom:16px!important;left:320px!important;right:180px!important;height:44px!important;transform:none!important;width:calc(var(--bw) - 500px)!important;max-width:none!important}
#app.p3d-board--pc-landscape .px.px.p3d-call__called{display:none!important;top:auto!important;bottom:16px!important;left:20px!important;right:auto!important;width:280px!important;height:48px!important}
#app.p3d-board--pc-landscape .px.px.p3d-call__called--show{display:flex!important}
#app.p3d-board--pc-landscape .px.px.p3d-hud::before,#app.p3d-board--pc-landscape .px.px.p3d-hud::after{content:none!important}

/* ============================================================
   Step459A cycle27 batch A (Sir corrections 23:39-23:48):
   PC/laptop = Claude landscape layout ALWAYS: landscape
   screen, wide landscape board, player cards same top sides,
   upright
   readable text, NO whole-screen rotation on PC (that made
   angled text, black right half, vertical clipped dock,
   sideways HUD/modal). Phone landscape keeps whole-screen
   rotation + landscape board; phone portrait untouched.
   Root causes fixed here: Step458B tray shared the header-
   centre slot with the heading (phoneL 9660px2, pcL 9120px2
   overlap, tray over pc-portrait rail/behind EXIT), pc
   controls pinned to window edges instead of the board
   (Claude: positioned from the table rect, stage centred),
   tiny/short windows overlapping spin/fine and power/shoot.
   ============================================================ */
/* Step460A FINAL ratio (Sir, 29 Dec): PC landscape, phone
   follows auto-rotate, desktop-site landscape - no manual
   rotate option on the board, button hidden every layout. */
#app .px.px.p3d-hud .p3d-hud__rotate{display:none!important}
/* Step460A chat fix (Sir: board message not going properly):
   PC list was bottom-anchored to the moved emote anchor, so
   the panel ran off the top (y=-193 at 1366x768) and preset
   taps hit nothing. List now opens downward from the chat
   button, inside the viewport, scrolls if short. Bubble
   rides the strip/heading slot ABOVE it (was hidden behind
   the strip) and the slot text hides while it shows, so
   exactly one message is visible, no overlap/clipping. */
#app.p3d-board--pc-landscape .p3d-emote .p3d-emote__list{top:0!important;bottom:auto!important;left:56px!important;right:auto!important;max-height:min(540px,calc(var(--bh) - 224px))!important;overflow-y:auto!important}
#app .p3d-emote__bubble--on{z-index:80!important}
#app:has(.p3d-emote__bubble--on) .px.px.p3d-hud .p3d-strip--show{visibility:hidden!important}
#app:has(.p3d-emote__bubble--on) .px.px.p3d-hud .p3d-hud__match-line{visibility:hidden!important}
/* Step460A: centre tray removed (pocketed balls live on
   each player's own card now); centre keeps only heading /
   strip turn text. Phone landscape heading sits between
   the cards; a strip message takes that slot instead. */
#app.p3d-board--phone-landscape .px.px.p3d-hud.p3d-hud--strip-show .p3d-hud__match-line{display:none!important}
#app.p3d-board--phone-landscape .px.px.p3d-call__called{width:min(102px,calc((var(--bw) - min(var(--bw) - 180px,(var(--bh) - 61px)*1.8))*0.459 - 8px))!important;right:max(4px,calc((var(--bw) - min(var(--bw) - 180px,(var(--bh) - 61px)*1.8))*0.2295 - 51px))!important}
@media (max-height:340px){
 #app.p3d-board--phone-landscape .p3d-fineaim.p3d-fineaim{bottom:50px!important;height:72px!important}
}
/* PC stage: board height estimate from the safe rect
   (top92/bottom76/sides112, board aspect 1.8); every control
   hangs off the board rect, so a tall window centres the
   whole Claude landscape stage instead of stretching it. */
#app.p3d-board--pc-landscape{--pcbh:min(calc((var(--bw) - 224px)/1.8),calc(var(--bh) - 168px));--pcbt:calc(50% - var(--pcbh)/2)}
#app.p3d-board--pc-landscape .px.px.p3d-hud .p3d-hud__players{display:flex!important;justify-content:space-between!important;top:calc(var(--pcbt) - 82px)!important;left:16px!important;right:16px!important;width:auto!important;gap:16px!important}
#app.p3d-board--pc-landscape .px.px.p3d-hud .p3d-player{max-width:min(340px,calc((var(--bw) - 182px)/2))!important}
/* Step460A PC centre: heading only, in the old tray slot
   between the cards, aligned with the card row. */
#app.p3d-board--pc-landscape .px.px.p3d-hud .p3d-hud__match-line{top:calc(var(--pcbt) - 78px)!important;left:50%!important;right:auto!important;transform:translateX(-50%)!important;width:min(380px,max(150px,calc(var(--bw) - 728px)))!important;height:44px!important;display:flex!important;align-items:center!important;justify-content:center!important;text-align:center!important;overflow:hidden!important;white-space:nowrap!important}
#app.p3d-board--pc-landscape .px.px.p3d-hud button.p3d-btn.p3d-hud__exit{top:calc(var(--pcbt) + 8px)!important}
#app.p3d-board--pc-landscape .px.px.p3d-hud .p3d-hud__rotate{top:calc(var(--pcbt) + 60px)!important}
#app.p3d-board--pc-landscape .px.px.p3d-hud .p3d-hud__phrases{top:calc(var(--pcbt) + 112px)!important}
#app.p3d-board--pc-landscape .p3d-emote.p3d-emote{top:calc(var(--pcbt) + 112px)!important}
#app.p3d-board--pc-landscape .p3d-fineaim.p3d-fineaim{top:max(calc(var(--pcbt) + var(--pcbh) - 138px),calc(var(--pcbt) + 164px))!important;bottom:auto!important}
#app.p3d-board--pc-landscape .px.px.p3d-hud .p3d-hud__prize{top:calc(var(--pcbt) + 8px)!important}
#app.p3d-board--pc-landscape .px.px.p3d-hud .p3d-sound{top:calc(var(--pcbt) + 68px)!important}
#app.p3d-board--pc-landscape .px.px.p3d-english{top:calc(var(--pcbt) + 160px)!important}
#app.p3d-board--pc-landscape .px.px.p3d-english .p3d-english__presets{top:calc(var(--pcbt) + 160px)!important}
#app.p3d-board--pc-landscape .px.px.p3d-power__label{top:calc(var(--pcbt) + 232px)!important}
#app.p3d-board--pc-landscape .px.px.p3d-power{top:calc(var(--pcbt) + 252px)!important;height:min(180px,max(76px,calc(var(--pcbh) - 336px)))!important;min-height:76px!important}
#app.p3d-board--pc-landscape .px.px.p3d-shoot{top:max(calc(var(--pcbt) + var(--pcbh) - 72px),calc(var(--pcbt) + 340px))!important;bottom:auto!important}
#app.p3d-board--pc-landscape .px.px.p3d-hud .p3d-strip{top:max(calc(var(--pcbt) + var(--pcbh) + 16px),calc(var(--pcbt) + 300px))!important;bottom:auto!important;left:min(320px,45%)!important;right:min(180px,25%)!important;width:auto!important}
#app.p3d-board--pc-landscape .px.px.p3d-call__called{top:max(calc(var(--pcbt) + var(--pcbh) + 14px),calc(var(--pcbt) + 298px))!important;bottom:auto!important;width:min(280px,calc(45% - 40px))!important}

/* ============================================================
   Step460A cycle28 batch A (Sir 29 Dec 00:34): pocketed
   balls on EACH player's own card, remaining clear per
   player, no centre tray. Portrait preserved: chips stay
   17px, the IN/LEFT count sits in the group row's empty
   end. Phone landscape: chip row spans under name/status
   (group word hidden there - solid/stripe chips + count
   carry it; portrait/PC keep the word). PC upright
   landscape unchanged, count in the chip row.
   ============================================================ */
#app.p3d-board--phone-portrait .px.px.p3d-hud .p3d-player__group{letter-spacing:.02em!important}
#app.p3d-board--phone-portrait .px.px.p3d-hud .p3d-player__count{position:absolute;top:41px;right:9px;font-size:11px;padding:2px 5px;margin:0}
#app.p3d-board--phone-portrait .px.px.p3d-hud .p3d-player:last-child .p3d-player__count{right:auto;left:9px}
@media (orientation:portrait) and (max-height:700px){
 #app.p3d-board--phone-portrait .px.px.p3d-hud .p3d-player__count{top:35px}
}
#app.p3d-board--phone-landscape .px.px.p3d-hud .p3d-player__row{display:none!important}
#app.p3d-board--phone-landscape .px.px.p3d-hud .p3d-player__chips{grid-column:2/4!important;gap:2px!important}
#app.p3d-board--phone-landscape .px.px.p3d-hud .p3d-chip{width:14px!important;height:14px!important;flex-basis:14px!important}
#app.p3d-board--pc-landscape .px.px.p3d-hud .p3d-player__chips{flex:0 1 auto!important}

/* ============================================================
   Step461 cycle29 live defects (Sir Chrome 1915x1080):
   1. Chat BACK chevron read clipped: the text glyph in
      Barlow Condensed renders tiny and left-of-centre in
      the 46px box. Drawn border chevron, centred, full
      size on every .pt back button; header keeps a safe
      left inset so the box never hugs the screen edge.
   2. Practice HUD: OPEN TABLE (group row) collided with
      the OPEN - n IN count pill. Count pill now sits in
      its own clear slot: portrait keeps it at the group
      row end but the group word shrinks/ellipsises before
      it; PC chip row wraps below the group row with the
      count pushed to the card end, never over the word.
   ============================================================ */
.px .pt{padding-left:max(16px,env(safe-area-inset-left,0px));
 padding-right:max(16px,env(safe-area-inset-right,0px))}
.px .pt .bk::before,.px .pt button.bk.cut::before{
 content:"";width:11px;height:11px;flex:none;
 border-left:3px solid #EEF1E8;border-bottom:3px solid #EEF1E8;
 border-radius:1px;transform:rotate(45deg) translate(1px,-1px);
 justify-self:center;align-self:center}
.px .pt .bk:has(svg)::before{content:none}
#app.p3d-board--phone-portrait .px.px.p3d-hud .p3d-player__row{
 min-width:0}
#app.p3d-board--phone-portrait .px.px.p3d-hud .p3d-player__group{
 min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#app.p3d-board--pc-landscape .px.px.p3d-hud .p3d-player__row{
 min-width:0}
#app.p3d-board--pc-landscape .px.px.p3d-hud .p3d-player__group{
 min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#app.p3d-board--pc-landscape .px.px.p3d-hud .p3d-player__chips{
 flex-wrap:nowrap;min-width:0;justify-content:flex-end}
#app.p3d-board--pc-landscape .px.px.p3d-hud .p3d-player:last-child .p3d-player__chips{
 justify-content:flex-start}
#app.p3d-board--pc-landscape .px.px.p3d-hud .p3d-player__row{
 justify-content:flex-start!important}
#app.p3d-board--pc-landscape .px.px.p3d-hud .p3d-player:last-child .p3d-player__row{
 justify-content:flex-end!important}
#app.p3d-board--pc-landscape .px.px.p3d-hud .p3d-player__count{
 margin-left:2px}

/* ============================================================
   Step478 cycle46: 11px board label floor (HUD/FineAim chips
   were exempt in Step477). Chip numbers, count/none pills,
   status/group, prize/power/spin labels, strip hint, called
   cap, blocked SHOOT and FINE AIM all sit at >=11px in every
   layout; containers reflow instead of shrinking text:
   - ball chips: see SMALL BALLS below;
   - FINE AIM wraps to two centred lines inside its 48px
     rail slot (one line at 11px needs ~64px and ran off the
     phone edge, Step452F), label lifted to top:-26px so the
     second line clears the button stack, no rotation;
   - count pill letter-spacing/padding trimmed, group word
     already ellipsises before it (Step461). */
/* ---- SMALL BALLS (2027-01-01) ----
   The owner: the cards must show which player has solids and which
   has stripes. A ball is 14 to 19px here and an 11px number needs a
   white disc of 15, so the disc had grown over the whole ball and
   all fifteen were white. Now there's no disc. A solid is its colour
   all over, a stripe is white with its colour across the middle, and
   the number stands on the colour: white on the dark ones, near
   black on yellow, orange and green. The colours are those of the
   balls on the table (balls/BallTextures.js). */
#app .px.p3d-hud .p3d-chip{--ball-look:var(--chip,#F2C230);font-size:11px;line-height:1;letter-spacing:0;color:#fff;text-shadow:0 0 2px rgba(0,0,0,.5);background:radial-gradient(circle at 33% 20%,rgba(255,255,255,.62) 0,rgba(255,255,255,0) 30%),radial-gradient(circle at 46% 40%,rgba(0,0,0,0) 54%,rgba(0,0,0,.38) 100%),var(--ball-look)}
#app .px.p3d-hud .p3d-chip--stripe{--ball-look:linear-gradient(180deg,#FBF8EF 0,#FBF8EF 23%,var(--chip) 23%,var(--chip) 77%,#FBF8EF 77%,#FBF8EF 100%)}
#app .px.p3d-hud .p3d-chip:is(.p3d-chip--1,.p3d-chip--9,.p3d-chip--5,.p3d-chip--13,.p3d-chip--6,.p3d-chip--14){color:#14110A;text-shadow:none}
#app .px.p3d-hud .p3d-chip--8{--chip:#17181A}
#app .px.p3d-hud .p3d-chip--just-potted::after{background:radial-gradient(circle at 35% 28%,rgba(255,255,255,.75) 0,rgba(255,255,255,0) 45%),var(--ball-look)}
#app .px.p3d-hud .p3d-chip--potted{background:transparent;font-size:11px}
#app .px.p3d-hud .p3d-player__count{font-size:11px;letter-spacing:0;padding:2px 5px}
#app .px.p3d-hud .p3d-player__none{font-size:11px;letter-spacing:.02em}
#app .px.p3d-hud .p3d-player__status{font-size:11px;letter-spacing:.04em}
#app .px.p3d-hud .p3d-player__group{font-size:11px;letter-spacing:.04em}
#app .px.p3d-hud .p3d-hud__prize-label{font-size:11px;letter-spacing:0}
#app .px.p3d-hud .p3d-strip__hint{font-size:11px}
#app .px.px.p3d-call__called .p3d-call__called-cap{font-size:11px}
#app .px.px.p3d-shoot--blocked{font-size:11px}
#app .px.p3d-english::before{font-size:11px;letter-spacing:.04em}
#app .px.p3d-power__label .p3d-power__cap{font-size:11px;letter-spacing:.04em}
#app .px.p3d-english .p3d-english__preset{font-size:11px;letter-spacing:0}
#app .p3d-fineaim .p3d-fineaim__btn--zoom{font-size:11px;letter-spacing:.04em}
#app .p3d-fineaim::before{font-size:11px!important;letter-spacing:0!important;width:48px!important;white-space:normal!important;line-height:1.05!important;text-align:center!important;overflow:visible!important;top:-26px!important;bottom:auto!important}
@media (orientation:portrait) and (max-width:700px){
 #app .p3d-fineaim::before{left:auto!important;right:0!important;transform:none!important}
}
@media (orientation:landscape) and (max-height:700px){
 #app .p3d-fineaim::before{left:0!important;right:auto!important;transform:none!important}
}

${TYPOGRAPHY_CSS}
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

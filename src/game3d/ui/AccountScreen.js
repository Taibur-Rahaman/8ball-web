// ============================================================
// ACCOUNT SCREEN - the shared frame for the three account pages
// ============================================================
//
// Forgot password (1.6), Reset password (1.7) and Verify email
// (1.5) from the Arena design board share one look: a full-screen
// page on the ground colour with a lime glow at the top, a back
// arrow, a ringed icon, a big italic title, 56px fields and the
// lime primary button. This module is that look and the little
// machinery the three need (an icon, a status line, a countdown),
// so each page holds only its own flow.
//
// They are OVERLAYS, appended to <body> above everything else -
// not ViewState views - because they sit across the app's states:
// a reset link can open over the lobby or over the login, and the
// verify page opens right after sign-up over the lobby.
//
// Presentation and input only. Every decision - whether a link is
// still good, whether a code is right, how long to wait - is the
// server's, carried by AccountClient.

import { uiTicker } from "./uiTicker.js";
import { protoRoot, svgIcon, setVar } from "./protoPage.js";

export const STYLE_ID = "p3d-acct";

const DISPLAY = "var(--arena-font-display,'Barlow Condensed',system-ui,sans-serif)";
const BODY = "var(--arena-font-body,'Barlow',system-ui,sans-serif)";

const CSS = `
.p3d-acct { position:fixed; inset:0; z-index:9500; overflow-y:auto; -webkit-overflow-scrolling:touch;
  background:radial-gradient(110% 55% at 50% -8%, #16210f 0%, rgba(5,6,5,0) 60%), #050605;
  color:#EDEFE8; font-family:${BODY}; }
.p3d-acct * { box-sizing:border-box; }
.p3d-acct__glow { position:absolute; left:0; right:0; top:0; height:380px; pointer-events:none;
  background:radial-gradient(70% 60% at 50% 30%, rgba(155,226,45,.13), transparent 70%); }
.p3d-acct__col { position:relative; width:100%; max-width:420px; min-height:100%; margin:0 auto;
  padding:14px 28px 28px; display:flex; flex-direction:column; }
.p3d-acct__head { display:flex; align-items:center; min-height:44px; margin:0; gap:8px; }
.p3d-acct__back { width:auto; min-width:44px; height:44px; flex:none; border:0; padding:0 10px; gap:4px; white-space:nowrap; background:transparent; color:#9BE22D;
  display:flex; align-items:center; justify-content:center; cursor:pointer; border-radius:12px; }
.p3d-acct__back svg { width:24px; height:24px; }
.p3d-acct__step { flex:1; text-align:center; margin-right:0; font:700 14px/1 ${DISPLAY};
  letter-spacing:.12em; color:#A3AA9E; }
.p3d-acct__hero { display:flex; flex-direction:column; align-items:center; gap:14px; padding-top:40px; text-align:center; }
.p3d-acct__hero--left { align-items:flex-start; text-align:left; padding-top:24px; gap:10px; }
.p3d-acct__ring { width:96px; height:96px; border-radius:50%; border:2px solid #9BE22D; background:rgba(155,226,45,.08);
  box-shadow:0 0 30px rgba(155,226,45,.32); display:flex; align-items:center; justify-content:center; color:#C6FF5A; }
.p3d-acct__ring svg { width:44px; height:44px; }
.p3d-acct__title { margin:6px 0 0 0; font:italic 800 44px/1 ${DISPLAY}; letter-spacing:.005em; }
.p3d-acct__hero--left .p3d-acct__title { margin:0; font-size:46px; }
.p3d-acct__lead { margin:0; font-size:15px; line-height:1.5; color:#C9CEC4; }
.p3d-acct__lead b { color:#EDEFE8; font-weight:700; }
.p3d-acct__form { display:flex; flex-direction:column; gap:14px; padding-top:28px; }
.p3d-acct__label { display:flex; flex-direction:column; gap:8px; }
.p3d-acct__label-text { font:700 14px/1 ${DISPLAY}; letter-spacing:.08em; color:#A3AA9E; }
.p3d-acct__field { display:flex; align-items:center; gap:10px; height:56px; padding:0 8px 0 16px; border-radius:12px;
  border:1px solid #3a4335; background:#0B0E0A; }
.p3d-acct__field:focus-within { border-color:#9BE22D; box-shadow:0 0 0 1px #9BE22D, 0 0 20px rgba(155,226,45,.35); }
.p3d-acct__field-icon { flex:none; width:20px; height:20px; color:#9BE22D; display:flex; }
.p3d-acct__field-icon svg { width:20px; height:20px; }
.p3d-acct__input { flex:1; min-width:0; height:100%; background:transparent; border:0; outline:none; color:#EDEFE8;
  font:500 17px/1.2 ${BODY}; }
.p3d-acct__input::placeholder { color:#7E8779; }
.p3d-acct__input[type=password] { letter-spacing:.2em; }
.p3d-acct__eye { width:44px; height:44px; flex:none; border:0; padding:0; background:transparent; color:#A3AA9E;
  display:flex; align-items:center; justify-content:center; cursor:pointer; border-radius:10px; }
.p3d-acct__eye svg { width:22px; height:22px; }
.p3d-acct__match { flex:none; display:flex; align-items:center; gap:4px; padding-right:8px; font-size:12px;
  font-weight:600; white-space:nowrap; }
.p3d-acct__match > span { display:flex; align-items:center; }
.p3d-acct__match svg { width:14px; height:14px; }
.p3d-acct__match--ok { color:#9BE22D; }
.p3d-acct__match--bad { color:#FF7A75; }
.p3d-acct__primary { width:100%; text-align:center; height:56px; border:0; border-radius:12px; cursor:pointer; color:#0a0d06;
  background:linear-gradient(180deg,#DCFF86 0%,#B3F43F 38%,#8ED124 68%,#6EAB18 100%);
  box-shadow:inset 0 1px 0 rgba(255,255,255,.55), inset 0 -2px 0 rgba(0,0,0,.22), 0 6px 16px rgba(155,226,45,.35),
    0 0 30px rgba(155,226,45,.22);
  font:italic 800 24px/1 ${DISPLAY}; letter-spacing:.01em; }
.p3d-acct__primary:disabled { cursor:default; filter:saturate(.3) brightness(.62); box-shadow:none; }
.p3d-acct__status { display:flex; gap:10px; align-items:flex-start; padding:12px 14px; border-radius:12px;
  font-size:13px; line-height:1.45; }
.p3d-acct__status--ok { background:rgba(155,226,45,.08); border:1px solid rgba(155,226,45,.4); color:#D7F5B0; }
.p3d-acct__status--bad { background:rgba(255,90,85,.07); border:1px solid rgba(255,90,85,.45); color:#FFC2BF; }
.p3d-acct__status-icon { flex:none; width:18px; height:18px; margin-top:1px; display:flex; }
.p3d-acct__status--ok .p3d-acct__status-icon { color:#9BE22D; }
.p3d-acct__status--bad .p3d-acct__status-icon { color:#FF7A75; }
.p3d-acct__status-icon svg { width:18px; height:18px; }
.p3d-acct__foot { margin-top:auto; padding-top:32px; display:flex; flex-direction:column; align-items:center;
  gap:6px; font-size:15px; text-align:center; }
.p3d-acct__link { background:none; border:0; padding:6px 4px; min-height:40px; color:#9BE22D; cursor:pointer;
  font:600 15px/1.2 ${BODY}; }
.p3d-acct__link:disabled { color:#7E8779; cursor:default; }
.p3d-acct__link--quiet { color:#A3AA9E; font-weight:500; }
.p3d-acct__note { margin:0; font-size:13px; line-height:1.5; color:#8A9285; text-align:center; }
.p3d-acct__meter { display:flex; align-items:center; gap:10px; }
.p3d-acct__bars { flex:1; display:flex; gap:6px; }
.p3d-acct__bar { flex:1; height:5px; border-radius:5px; background:#2a3027; }
.p3d-acct__meter--1 .p3d-acct__bar--on { background:#FF7A75; }
.p3d-acct__meter--2 .p3d-acct__bar--on { background:#FFB13D; }
.p3d-acct__meter--3 .p3d-acct__bar--on { background:#C6FF5A; }
.p3d-acct__meter--4 .p3d-acct__bar--on { background:#9BE22D; }
.p3d-acct__meter-label { min-width:52px; text-align:right; font-size:13px; font-weight:700; color:#8A9285; }
.p3d-acct__meter--1 .p3d-acct__meter-label { color:#FF7A75; }
.p3d-acct__meter--2 .p3d-acct__meter-label { color:#FFB13D; }
.p3d-acct__meter--3 .p3d-acct__meter-label, .p3d-acct__meter--4 .p3d-acct__meter-label { color:#9BE22D; }
.p3d-acct__rules { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:6px; font-size:13px; }
.p3d-acct__rule { display:flex; align-items:center; gap:8px; color:#8A9285; }
.p3d-acct__rule-mark { flex:none; width:14px; height:14px; display:flex; align-items:center; justify-content:center; }
.p3d-acct__rule-mark svg { width:14px; height:14px; }
.p3d-acct__rule--ok { color:#C9CEC4; }
.p3d-acct__rule--ok .p3d-acct__rule-mark { color:#9BE22D; }
.p3d-acct__rule--bad { color:#FF7A75; }
.p3d-acct__otp { display:grid; grid-template-columns:repeat(6, minmax(0, 1fr)); gap:8px; border:0; margin:0; padding:0; }
.p3d-acct__digit { height:60px; min-width:0; width:100%; border-radius:12px; border:1px solid #3a4335; background:#0B0E0A;
  color:#EDEFE8; text-align:center; font:800 28px/1 ${DISPLAY}; caret-color:#9BE22D; padding:0; }
.p3d-acct__digit:focus { outline:none; border:1.5px solid #9BE22D; background:#0d140a; box-shadow:0 0 16px rgba(155,226,45,.35); }
.p3d-acct__row { display:flex; justify-content:space-between; align-items:center; gap:10px; font-size:14px; }
.p3d-acct__wait { color:#A3AA9E; }
.p3d-acct__wait b { color:#EDEFE8; font-weight:700; }
.p3d-acct__row .p3d-acct__link { font-size:14px; padding:4px 0; min-height:36px; white-space:nowrap; }
.p3d-acct button:focus-visible { outline:2px solid #C6FF5A; outline-offset:2px; }
.p3d-acct__field .p3d-acct__input:focus, .p3d-acct__field .p3d-acct__input:focus-visible {
  outline:none; box-shadow:none; border:0; }
@media (max-height: 700px) { .p3d-acct__hero { padding-top:20px; } .p3d-acct__ring { width:76px; height:76px; } }

/* ---- Step 328: account pages in px, Final landscape design ----
   Same root cause as login: the proto fit() font scaled the
   em-based title/buttons with the window, and the single
   420px column ran past the fold at 844x390 (CONFIRM y400,
   SET NEW PASSWORD y507, SEND RESET LINK y352). Portrait is
   the Final P board (back + step, left title, no ring);
   landscape/desktop is the Final L two-column board. DOM
   order and flows unchanged: hero/form are display:contents
   in landscape so their children join the grid. */
.px.ly.pg.p3d-acct {
    box-sizing: border-box;
    font-size: 10px !important;
    overflow-y: auto;
    overflow-x: hidden;
    background:
        radial-gradient(70% 55% at 50% -10%,
            rgba(198, 255, 90, 0.13), rgba(7, 10, 7, 0) 62%),
        #070a07;
}
.px.p3d-acct .p3d-acct__col {
    width: 100%;
    max-width: 440px;
    min-height: 100%;
    margin: 0 auto;
    padding: 18px 20px 24px;
    box-sizing: border-box;
}
.px.p3d-acct .p3d-acct__head { min-height: 40px; gap: 10px; }
.px.p3d-acct .p3d-acct__back {
    height: 40px;
    min-height: 40px;
    padding: 0 14px 0 8px;
    border-radius: 12px;
    border: 1px solid #283528;
    background: #10160f;
    color: #eef1e8;
    font-size: 14px;
}
.px.p3d-acct .p3d-acct__step {
    flex: none;
    text-align: left;
    font: italic 800 20px/1 var(--fc, sans-serif);
    letter-spacing: 0.03em;
    color: #eef1e8;
}
.px.p3d-acct .p3d-acct__hero,
.px.p3d-acct .p3d-acct__hero--left {
    align-items: flex-start;
    text-align: left;
    padding-top: 20px;
    gap: 8px;
}
.px.p3d-acct .p3d-acct__ring { display: none; }
.px.p3d-acct .p3d-acct__title,
.px.p3d-acct .p3d-acct__hero--left .p3d-acct__title {
    margin: 0;
    /* Step441A: display title italic Condensed 800 in own
       CSS too (was straight outside #app typography). */
    font-family: var(--fc, 'Barlow Condensed', sans-serif);
    font-style: italic;
    font-weight: 800;
    font-size: 32px;
    line-height: 1;
}
.px.p3d-acct .p3d-acct__step {
    font-family: var(--fc, 'Barlow Condensed', sans-serif);
    font-style: italic;
    font-weight: 800;
}
.px.p3d-acct .p3d-acct__lead {
    margin: 0;
    font-size: 14.5px;
    line-height: 1.45;
    color: #a9b2a2;
}
.px.p3d-acct .p3d-acct__form { gap: 14px; padding-top: 20px; }
.px.p3d-acct .p3d-acct__form--verify { gap: 14px; padding-top: 20px; }
.px.p3d-acct .p3d-acct__form--reset { gap: 12px; padding-top: 0; }
.px.p3d-acct .p3d-acct__label { gap: 7px; }
.px.p3d-acct .p3d-acct__label-text {
    font: 600 12.5px/1.2 var(--fb, system-ui, sans-serif);
    letter-spacing: 0.06em;
    color: #a9b2a2;
}
.px.p3d-acct .p3d-acct__field {
    height: 52px;
    border-radius: 14px;
    border: 1px solid #283528;
    background: #0f150f;
}
.px.p3d-acct .p3d-acct__field:focus-within {
    border-color: #c6ff5a;
    box-shadow: 0 0 0 1px rgba(198, 255, 90, 0.55);
}
.px.p3d-acct .p3d-acct__input {
    font-size: 15px;
    -webkit-user-select: text;
    user-select: text;
    -webkit-touch-callout: default;
}
.px.p3d-acct .p3d-acct__primary {
    width: 100%;
    height: 54px;
    min-height: 54px;
    border-radius: 14px;
    font-size: 20px;
}
.px.p3d-acct .p3d-acct__link {
    border: 0;
    background: none;
    min-height: 40px;
    color: #c6ff5a;
    font-size: 14.5px;
}
.px.p3d-acct .p3d-acct__link--quiet { color: #a9b2a2; }
.px.p3d-acct .p3d-acct__link:disabled { color: #7e8779; }
.px.p3d-acct .p3d-acct__note {
    padding: 14px;
    border-radius: 14px;
    border: 1px solid #283528;
    background: #10160f;
    font-size: 13px;
    line-height: 1.5;
    color: #c9cec4;
    text-align: left;
}
.px.p3d-acct .p3d-acct__digit {
    height: 58px;
    border-radius: 14px;
    border: 1px solid #283528;
    background: #0f150f;
    font-size: 28px;
    -webkit-user-select: text;
    user-select: text;
    -webkit-touch-callout: default;
}
.px.p3d-acct .p3d-acct__row { font-size: 14px; }
.px.p3d-acct .p3d-acct__foot {
    margin-top: auto;
    padding-top: 20px;
    align-items: flex-start;
    text-align: left;
}
.px.p3d-acct .p3d-acct__status { border-radius: 14px; }
.px.p3d-acct .p3d-acct__rules { gap: 6px; font-size: 13px; }
/* Verify portrait follows Final P: digits, CONFIRM, then the
   resend/change row, then the why-we-ask card. */
.px.p3d-acct--verify .p3d-acct__otp { order: 1; }
.px.p3d-acct--verify .p3d-acct__label { order: 1; }
.px.p3d-acct--verify .p3d-acct__primary { order: 2; }
.px.p3d-acct--verify .p3d-acct__row { order: 3; }
.px.p3d-acct--verify .p3d-acct__slot { order: 4; }
.px.p3d-acct--verify .p3d-acct__note { order: 5; }
.px.p3d-acct--verify .p3d-acct__form > .p3d-acct__link { order: 6; }

@media (min-width: 700px) and (min-aspect-ratio: 1/1) {
    .px.ly.pg.p3d-acct {
        padding: clamp(12px, 3vh, 28px) clamp(16px, 3vw, 40px);
    }
    .px.p3d-acct .p3d-acct__col {
        display: grid;
        width: min(980px, 100%);
        max-width: 980px;
        height: min(500px, 100%);
        min-height: 0;
        margin: auto;
        padding: 0;
        flex: none;
        grid-template-columns:
            minmax(300px, 440px) minmax(330px, 440px);
        grid-template-rows:
            auto auto auto auto auto minmax(0, 1fr) auto;
        justify-content: center;
        column-gap: clamp(24px, 4vw, 56px);
        row-gap: 0;
    }
    .px.p3d-acct .p3d-acct__head {
        grid-column: 1 / -1;
        grid-row: 1;
    }
    .px.p3d-acct .p3d-acct__hero,
    .px.p3d-acct .p3d-acct__form { display: contents; }
    .px.p3d-acct .p3d-acct__title {
        grid-column: 1;
        grid-row: 2;
        margin-top: 16px;
    }
    .px.p3d-acct .p3d-acct__lead {
        grid-column: 1;
        grid-row: 3;
        margin-top: 8px;
        max-width: 420px;
    }
    .px.p3d-acct .p3d-acct__foot {
        grid-column: 1;
        grid-row: 7;
        align-self: end;
        margin: 0;
        padding: 0;
    }
    /* Verify: digits + CONFIRM left, resend + why card right. */
    .px.p3d-acct--verify .p3d-acct__otp {
        grid-column: 1;
        grid-row: 4;
        margin-top: 18px;
    }
    .px.p3d-acct--verify .p3d-acct__label {
        grid-column: 1;
        grid-row: 4;
        margin-top: 18px;
    }
    .px.p3d-acct--verify .p3d-acct__primary {
        grid-column: 1;
        grid-row: 5;
        margin-top: 14px;
    }
    .px.p3d-acct--verify .p3d-acct__slot {
        grid-column: 1;
        grid-row: 6;
        align-self: start;
        margin-top: 12px;
    }
    .px.p3d-acct--verify .p3d-acct__row {
        grid-column: 2;
        grid-row: 2;
        align-self: start;
        margin-top: 22px;
    }
    .px.p3d-acct--verify .p3d-acct__note {
        grid-column: 2;
        grid-row: 3 / span 2;
        align-self: start;
        margin-top: 14px;
    }
    .px.p3d-acct--verify .p3d-acct__form > .p3d-acct__link {
        grid-column: 2;
        grid-row: 5;
        justify-self: start;
        margin-top: 14px;
    }
    /* Reset: title, rules and note left; fields right. */
    .px.p3d-acct--reset .p3d-acct__label:first-of-type {
        grid-column: 2;
        grid-row: 2;
        margin-top: 16px;
    }
    .px.p3d-acct--reset .p3d-acct__meter {
        grid-column: 2;
        grid-row: 3;
        margin-top: 10px;
    }
    .px.p3d-acct--reset .p3d-acct__rules {
        grid-column: 1;
        grid-row: 4;
        margin-top: 18px;
    }
    .px.p3d-acct--reset .p3d-acct__label:last-of-type {
        grid-column: 2;
        grid-row: 4;
        margin-top: 14px !important;
    }
    .px.p3d-acct--reset .p3d-acct__primary {
        grid-column: 2;
        grid-row: 5;
        margin-top: 14px !important;
    }
    .px.p3d-acct--reset .p3d-acct__form > .p3d-acct__slot {
        grid-column: 2;
        grid-row: 6;
        align-self: start;
        margin-top: 12px;
    }
    .px.p3d-acct--reset .p3d-acct__note {
        grid-column: 1;
        grid-row: 5;
        align-self: start;
        margin-top: 16px;
    }
    /* Problem / saved states: status + button right. */
    .px.p3d-acct--reset .p3d-acct__col > .p3d-acct__form > .p3d-acct__slot {
        grid-column: 2;
        grid-row: 2;
        align-self: start;
        margin-top: 16px;
    }
    .px.p3d-acct--reset .p3d-acct__col > .p3d-acct__form > .p3d-acct__primary {
        grid-column: 2;
        grid-row: 3;
        margin-top: 14px;
    }
    /* Forgot: explanation left, field + button right. */
    .px.p3d-acct--forgot .p3d-acct__field {
        grid-column: 2;
        grid-row: 2;
        margin-top: 16px;
    }
    .px.p3d-acct--forgot .p3d-acct__primary {
        grid-column: 2;
        grid-row: 3;
        margin-top: 14px;
    }
    .px.p3d-acct--forgot .p3d-acct__slot {
        grid-column: 2;
        grid-row: 4;
        align-self: start;
        margin-top: 12px;
    }
}
@media (min-width: 700px) and (min-aspect-ratio: 1/1)
    and (max-height: 540px) {
    .px.p3d-acct .p3d-acct__title { font-size: 28px; }
    .px.p3d-acct .p3d-acct__digit { height: 52px; }
    .px.p3d-acct .p3d-acct__field { height: 48px; }
    .px.p3d-acct .p3d-acct__primary {
        height: 50px;
        min-height: 50px;
    }
}
@media (min-width: 700px) and (min-aspect-ratio: 1/1)
    and (min-height: 600px) {
    /* Desktop: the two columns sit on one centred card. */
    .px.p3d-acct .p3d-acct__col { position: relative; }
    .px.p3d-acct .p3d-acct__col::before {
        content: "";
        position: absolute;
        inset: -26px -30px;
        border-radius: 20px;
        border: 1px solid #283528;
        background: linear-gradient(180deg, #10160f, #0d120d);
        z-index: -1;
    }
    .px.p3d-acct .p3d-acct__title { font-size: 36px; }
    .px.p3d-acct .p3d-acct__digit { height: 62px; }
    .px.p3d-acct .p3d-acct__field { height: 54px; }
    .px.p3d-acct .p3d-acct__primary {
        height: 56px;
        min-height: 56px;
    }
}
`;

const SVG = Object.freeze({
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="m15 5-7 7 7 7"/></svg>',
    key: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="8" cy="15" r="4"/><path d="m10.8 12.2 8.2-8.2M16 7l2.5 2.5M14 9l2 2"/></svg>',
    mail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8"><path d="m5 12 5 5 9-10"/></svg>',
    warn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 2 20h20zM12 10v4M12 17v.01"/></svg>',
    dot: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="3"/></svg>',
    cross: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
    eyeOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path d="M3 3l18 18"/></svg>',
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>'
});

export const EMAIL_RULE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** "cueking@gmail.com" -> "cue•••@gmail.com", as the server masks. */
export function maskEmail(email) {
    const text = String(email || "");
    const at = text.lastIndexOf("@");
    if (at <= 0) {
        return "your email";
    }
    const local = text.slice(0, at);
    const keep = Math.min(3, Math.max(1, local.length - 2));
    return `${local.slice(0, keep)}•••${text.slice(at)}`;
}

/** 42 -> "0:42", 75 -> "1:15". */
export function clockText(seconds) {
    const s = Math.max(0, Math.ceil(seconds));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** What a transport failure means, for every page. */
export function commonProblem(reason) {
    switch (reason) {
        case "NETWORK":
        case "TIMEOUT":
            return "Can't reach the game server. Check your connection and try again.";
        case "TOO_MANY_REQUESTS":
            return "Too many tries from here. Wait a few minutes, then try again.";
        case "MAIL_UNAVAILABLE":
            return "Email isn't set up on this server yet, so nothing can be sent. Try again later.";
        case "MAIL_FAILED":
            return "The email couldn't be sent just now. Try again in a moment.";
        case "UNAUTHENTICATED":
            return "Your session has ended. Log in again first.";
        default:
            return "Something went wrong. Try again.";
    }
}

function ensureStyle(doc) {
    if (!doc || (doc.getElementById && doc.getElementById(STYLE_ID))) {
        return;
    }
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    (doc.head || doc.documentElement || doc.body).appendChild(style);
}

export class AccountScreen {

    /**
     * @param {object} [options]
     * @param {Document} [options.doc]
     * @param {Function} [options.now] - ms clock, for countdowns
     * @param {object} [options.ticker] - { every(ms, fn) -> stop }
     */
    constructor(options = {}) {
        this.doc = options.doc || (typeof document !== "undefined" ? document : null);
        this.now = options.now || (() => Date.now());
        this.ticker = options.ticker || uiTicker;
        this.element = null;
        this._stopTick = null;
    }

    get isOpen() {
        return this.element !== null;
    }

    _el(tag, className, text) {
        const node = this.doc.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    /** A decorative inline icon. Hidden from assistive technology. */
    _icon(name, className) {
        const span = this._el("span", className);
        span.setAttribute("aria-hidden", "true");
        span.innerHTML = SVG[name] || "";
        return span;
    }

    _button(className, text, onClick) {
        // Wave 26: prototype button dress for the shared kinds.
        const proto = className.includes("p3d-acct__primary")
            ? "b l w xl " : className.includes("p3d-acct__link")
                ? "pc " : "";
        const b = this._el("button", proto + className, text);
        b.type = "button";
        b.addEventListener("click", (event) => {
            if (event && event.preventDefault) event.preventDefault();
            onClick();
        });
        return b;
    }

    /** A lead line with one bold part: "We sent a code to <b>x</b>". */
    _lead(before, bold = null, after = "") {
        const p = this._el("p", "t m p3d-acct__lead");
        this._setLead(p, before, bold, after);
        return p;
    }

    _setLead(p, before, bold = null, after = "") {
        const parts = [this.doc.createTextNode
            ? this.doc.createTextNode(before) : this._el("span", null, before)];
        if (bold !== null) {
            parts.push(this._el("b", null, bold));
            if (after) {
                parts.push(this.doc.createTextNode
                    ? this.doc.createTextNode(after) : this._el("span", null, after));
            }
        }
        p.replaceChildren(...parts);
    }

    /**
     * The page frame: overlay, glow, column and a header with a back
     * arrow (and an optional step label). Returns the column.
     */
    _frame({ label = null, back = null, backLabel = "Back",
        variant = null } = {}) {
        ensureStyle(this.doc);
        const overlay = this._el("div", "ly pg bgx p3d-acct" +
            (variant ? ` p3d-acct--${variant}` : ""));
        protoRoot(this.doc, overlay);
        overlay.setAttribute("role", "dialog");
        overlay.setAttribute("aria-modal", "true");
        overlay.appendChild(this._el("div", "p3d-acct__glow"));
        const col = this._el("div", "p3d-acct__col");
        const head = this._el("header", "p3d-acct__head");
        if (back) {
            const b = this._button(
                "bk cut p3d-acct__back", undefined, back);
            b.setAttribute("aria-label", backLabel);
            b.append(svgIcon(this.doc, "back"),
                this._el("span", "bk-label", "Back"));
            head.appendChild(b);
        }
        if (label) {
            head.appendChild(this._el("span", "p3d-acct__step", label));
        }
        col.appendChild(head);
        overlay.appendChild(col);
        this.element = overlay;
        return col;
    }

    _hero(icon, title, { left = false } = {}) {
        const hero = this._el("div", left ? "p3d-acct__hero p3d-acct__hero--left" : "p3d-acct__hero");
        if (icon) {
            hero.appendChild(this._icon(icon, "p3d-acct__ring"));
        }
        const h1 = this._el("h1", "h p3d-acct__title");
        setVar(h1, "--z", "4.4em");
        const lines = String(title).split("\n");
        lines.forEach((line, i) => {
            if (i > 0) h1.appendChild(this._el("br"));
            h1.appendChild(this._el("span", null, line));
        });
        h1.setAttribute("aria-label", lines.join(" "));
        hero.appendChild(h1);
        this.element.setAttribute("aria-label", lines.join(" ").toLowerCase());
        return hero;
    }

    /** A status line: kind "ok" or "bad", or null to clear it. */
    _status(slot, kind, text) {
        slot.replaceChildren();
        if (!kind) {
            slot.style.display = "none";
            return null;
        }
        slot.style.display = "";
        const box = this._el("div",
            `cut pad r t sm p3d-acct__status p3d-acct__status--${kind}`);
        box.setAttribute("role", kind === "bad" ? "alert" : "status");
        box.appendChild(this._icon(kind === "ok" ? "check" : "warn", "p3d-acct__status-icon"));
        box.appendChild(this._el("span", "p3d-acct__status-text", text));
        slot.appendChild(box);
        return box;
    }

    _mount() {
        const host = this.doc.body || this.doc.documentElement;
        host.appendChild(this.element);
    }

    _focus(node) {
        if (node && typeof node.focus === "function") {
            try { node.focus({ preventScroll: true }); } catch { node.focus(); }
        }
    }

    _startTick(fn) {
        this._stopTicking();
        this._stopTick = this.ticker.every(1000, fn);
    }

    _stopTicking() {
        if (this._stopTick) {
            this._stopTick();
            this._stopTick = null;
        }
    }

    close() {
        this._stopTicking();
        if (this.element && this.element.parentNode) {
            this.element.parentNode.removeChild(this.element);
        }
        this.element = null;
    }

}

export default AccountScreen;

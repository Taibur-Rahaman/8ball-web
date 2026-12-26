// ============================================================
// MISSING SCREENS SHARED (Step 263, backlog A11 phase 6)
// ============================================================
//
// The ms-* style sheet and BaseView chrome, moved verbatim
// out of MissingScreens.js. EAGER: BallInHandOverlay (live
// table) and LossCareView (instant on a settled result)
// extend/use them, so they stay in the entry chunk; the
// lazy StreakGoals/PrivateLounge/BuyAvatar pages in
// MissingScreensLazy.js import the same sheet/base, so the
// single style element and cascade are unchanged.

const STYLE_ID = "pool3d-missing-screens-style";

/* ------------------------------------------------------------
   Shared chrome + CSS (portrait / landscape / PC)
   ------------------------------------------------------------ */


const CSS = `
/* Step 293 (2026-12-22): dead ms value-lime removed (value-red kept: literal); provably selector-only in production, no dynamic construction. */
.ms-page{position:absolute;inset:0;overflow-y:auto;background:
 radial-gradient(90% 70% at 50% 0%,#101A0C 0%,#070A07 60%);
 color:#EEF1E8;font-family:"Barlow",system-ui,sans-serif;
 -webkit-overflow-scrolling:touch}
.ms-wrap{max-width:560px;margin:0 auto;padding:18px 16px 96px;
 display:flex;flex-direction:column;gap:14px;box-sizing:border-box}
.ms-head{display:flex;align-items:center;gap:12px}
.ms-back{min-height:44px;padding:0 16px;border-radius:10px;
 border:1px solid #283528;background:#0E140E;color:#EEF1E8;
 font:800 14px "Barlow Condensed",sans-serif;letter-spacing:.06em;
 cursor:pointer}
.ms-kicker{font:800 12px "Barlow Condensed",sans-serif;
 letter-spacing:.14em;color:#A6E23A;text-transform:uppercase}
.ms-title{font:italic 800 30px/1.05 "Barlow Condensed",sans-serif;
 letter-spacing:.02em;text-transform:uppercase;margin:2px 0 0}
.ms-sub{color:#A9B2A2;font-size:15px;line-height:1.45;margin:0}
.ms-card{background:linear-gradient(180deg,#121A12,#0C110C);
 border:1px solid #283528;border-radius:16px;padding:16px;
 display:flex;flex-direction:column;gap:10px}
.ms-card--lime{border-color:#5E8A1C;
 background:linear-gradient(180deg,#16220F,#0C110C)}
.ms-row{display:flex;justify-content:space-between;gap:14px;
 align-items:baseline}
.ms-row+.ms-row{border-top:1px solid #1C261C;padding-top:10px}
.ms-label{color:#A9B2A2;font-size:14px}
.ms-value{font:800 17px "Barlow Condensed",sans-serif;
 letter-spacing:.03em;text-align:right}
.ms-value--red{color:#FF9B8C}
.ms-big{font:800 54px/1 "Barlow Condensed",sans-serif;color:#C6FF5A}
.ms-btn{min-height:52px;border-radius:12px;border:1px solid #283528;
 background:#101810;color:#EEF1E8;cursor:pointer;padding:10px 16px;
 font:800 17px "Barlow Condensed",sans-serif;letter-spacing:.07em;
 text-transform:uppercase;text-align:center}
.ms-btn--lime{background:linear-gradient(180deg,#E2FFA6,#C6FF5A 45%,#9BE22D);
 color:#0B0F05;border-color:#5E8A1C}
.ms-btn--danger{color:#FF9B8C;border-color:#5A2F2A}
.ms-btn[disabled]{opacity:.45;cursor:not-allowed}
.ms-btn small{display:block;font:600 12px "Barlow",sans-serif;
 letter-spacing:0;text-transform:none;opacity:.85;margin-top:2px}
.ms-actions{display:flex;flex-direction:column;gap:10px}
.ms-tag{display:inline-block;align-self:flex-start;padding:3px 9px;border-radius:999px;
 border:1px solid #5E8A1C;color:#C6FF5A;
 font:800 11px "Barlow Condensed",sans-serif;letter-spacing:.12em}
.ms-tag--gold{border-color:#8A7428;color:#F7D250}
.ms-days{display:flex;gap:8px}
.ms-day{flex:1;aspect-ratio:1;max-height:56px;border-radius:12px;
 border:1px solid #283528;background:#0E140E;display:flex;
 flex-direction:column;align-items:center;justify-content:center;
 font:800 14px "Barlow Condensed",sans-serif;color:#A9B2A2}
.ms-day--played{background:#1E2E12;color:#C6FF5A;border-color:#5E8A1C}
.ms-day--today{outline:2px solid #C6FF5A;color:#EEF1E8}
.ms-goal{display:flex;flex-direction:column;gap:6px}
.ms-bar{height:8px;border-radius:99px;background:#1A241A;overflow:hidden}
.ms-bar i{display:block;height:100%;background:#C6FF5A;border-radius:99px}
.ms-seats{display:flex;align-items:center;justify-content:center;
 gap:18px;padding:8px 0}
.ms-seat{display:flex;flex-direction:column;align-items:center;gap:6px;
 font:800 14px "Barlow Condensed",sans-serif;letter-spacing:.05em}
.ms-seat .ms-state{font-size:11px;letter-spacing:.12em;color:#A9B2A2}
.ms-seat .ms-state--ready{color:#C6FF5A}
.ms-vs{font:800 22px "Barlow Condensed",sans-serif;color:#A9B2A2}
.ms-count{font:800 34px/1 "Barlow Condensed",sans-serif;color:#F7D250}
.ms-avatar-hero{display:flex;justify-content:center;padding:10px 0 2px;
 font-size:22px}
.ms-note{color:#A9B2A2;font-size:13px;line-height:1.5;margin:0}
.ms-status{min-height:1.2em;color:#F7D250;font-size:14px}
@media (orientation:landscape) and (max-height:560px){
 .ms-wrap{max-width:980px;padding:12px 18px 28px}
 .ms-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;
  align-items:start}
 .ms-title{font-size:26px}.ms-big{font-size:42px}
 .ms-actions{flex-direction:row;flex-wrap:wrap}
 .ms-actions .ms-btn{flex:1 1 180px}
}
@media (min-width:1000px){
 .ms-wrap{max-width:880px;padding-top:34px}
 .ms-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;
  align-items:start}
 .ms-actions{flex-direction:row;flex-wrap:wrap}
 .ms-actions .ms-btn{flex:1 1 200px}
}
/* Ball-in-hand overlay + first-foul tip (21/22) */
.ms-bih{position:absolute;inset:0;pointer-events:none;z-index:7;
 display:none}
.ms-bih--show{display:block}
.ms-bih__place{position:absolute;left:50%;bottom:calc(150px +
 env(safe-area-inset-bottom));transform:translateX(-50%);
 pointer-events:auto;min-width:210px;min-height:54px;
 border-radius:14px;border:1px solid #5E8A1C;cursor:pointer;
 background:linear-gradient(180deg,#E2FFA6,#C6FF5A 45%,#9BE22D);
 color:#0B0F05;font:800 19px "Barlow Condensed",sans-serif;
 letter-spacing:.08em;box-shadow:0 8px 24px rgba(0,0,0,.55)}
.ms-bih__tip{position:absolute;left:50%;bottom:calc(220px +
 env(safe-area-inset-bottom));transform:translateX(-50%);
 width:min(420px,calc(100vw - 32px));pointer-events:auto;
 background:linear-gradient(180deg,#121A12,#0C110C);
 border:1px solid #5E8A1C;border-radius:16px;padding:16px;
 color:#EEF1E8;font-family:"Barlow",system-ui,sans-serif;
 box-shadow:0 12px 32px rgba(0,0,0,.6);box-sizing:border-box}
.ms-bih__tip p{margin:6px 0 12px;line-height:1.45;font-size:15px}
.ms-bih__got{min-height:46px;width:100%;border-radius:11px;
 border:1px solid #5E8A1C;cursor:pointer;color:#0B0F05;
 background:linear-gradient(180deg,#E2FFA6,#C6FF5A 45%,#9BE22D);
 font:800 16px "Barlow Condensed",sans-serif;letter-spacing:.08em}
@media (orientation:landscape) and (max-height:560px){
 .ms-bih__place{bottom:calc(96px + env(safe-area-inset-bottom))}
 .ms-bih__tip{bottom:auto;top:64px;width:min(380px,60vw)}
}
/* Left-handed flip: mirror the thumb controls. Power and spin
   swap sides, fine-aim swaps, SHOOT mirrors off centre the
   other way, and the PLACE button stays centred. */
.p3d-left-handed .p3d-power{left:28px;right:auto}
.p3d-left-handed .p3d-power__label{left:auto;right:64px;
 text-align:right}
.p3d-left-handed .p3d-english{left:max(10px,env(safe-area-inset-left));
 right:auto}
.p3d-left-handed .p3d-english__presets{left:0;right:auto;
 justify-content:flex-start}
.p3d-left-handed .p3d-shoot{transform:translateX(calc(-50% - 96px))}
@media (max-width:900px){
 .p3d-left-handed .p3d-shoot{transform:translateX(calc(-50% - 58px))}
 .p3d-left-handed .p3d-english{left:max(10px,env(safe-area-inset-left));
  right:auto}
}
@media (orientation:portrait) and (max-width:700px){
 .p3d-left-handed .p3d-fineaim{left:max(4px,env(safe-area-inset-left));
  right:auto}
 .p3d-left-handed .p3d-power{left:calc(44px +
  env(safe-area-inset-left));right:auto}
 .p3d-left-handed .p3d-power__label{right:calc(78px +
  env(safe-area-inset-right));left:auto}
}
@media (orientation:landscape) and (max-height:520px){
 .p3d-left-handed .p3d-fineaim{right:calc(max(6px,
  env(safe-area-inset-right)) + 10px);left:auto}
 .p3d-left-handed .p3d-english{right:max(10px,env(safe-area-inset-right));
  left:auto}
 .p3d-left-handed .p3d-english__presets{right:0;left:auto;
  justify-content:flex-end}
}
/* Step 328 Batch H: unowned screens (Goals / Lounge /
   AvatarBuy / Loss). Rounded green surfaces, capped centred
   column, two-column at >=700px, CTAs side by side and
   above the tab bar at P/L/W. Layout only: SOON honesty,
   masking, MODEL labelling and copy are unchanged. */
.ms-wrap{max-width:980px;padding:14px 16px 24px;gap:12px}
.ms-head{gap:10px}
.ms-back{border-radius:12px;background:#141d14}
.ms-kicker{color:#c6ff5a}
.ms-title{font-size:28px}
.ms-sub{font-size:14px}
.ms-card{background:linear-gradient(180deg,#20291a,#0d120d);
 border-radius:18px;padding:14px;gap:8px}
.ms-card--lime{background:linear-gradient(180deg,#26351b,#0d120d)}
.ms-btn{border-radius:14px;min-height:50px}
.ms-actions{flex-direction:row;flex-wrap:wrap}
.ms-actions .ms-btn{flex:1 1 150px}
.ms-avatar-hero{padding:2px 0}
.ms-page .ms-avatar-hero .avw{width:148px;height:148px;
 border-radius:50%;clip-path:none}
.ms-seat .avw{width:52px;height:52px;border-radius:50%;
 clip-path:none}
.ms-page .avw{display:block;overflow:hidden;flex:none}
.ms-page .avw .av{display:block;width:100%;height:100%}
.ms-page .avw .av svg{display:block;width:100%;height:100%}
.ms-page .ms-seat .avw .av{display:flex;align-items:center;
 justify-content:center;font:800 16px "Barlow Condensed",sans-serif;
 color:#c6ff5a;background:#1e2e12}
.ms-day{border-radius:12px;max-height:48px}
.ms-goal{gap:4px}
.ms-bar{height:7px}
.ms-status{margin:0}
@media (min-width:700px){
 .ms-grid{display:grid;grid-template-columns:1fr 1fr;
  gap:12px;align-items:start}
 .ms-actions .ms-btn{flex:1 1 200px}
}
/* Short landscape (844x390): head/sub compact, cards in two
   columns, actions tucked under the shorter column via a
   display:contents grid so the CTA clears the tab dock
   (~y326) without scrolling. */
@media (orientation:landscape) and (max-height:560px){
 .ms-wrap{max-width:980px;padding:10px 18px 16px;gap:8px}
 .ms-back{min-height:38px;padding:0 12px}
 .ms-title{font-size:22px}
 .ms-sub{font-size:13px}
 .ms-card{padding:12px;gap:6px;border-radius:16px}
 .ms-big{font-size:36px}
 .ms-note{font-size:12.5px;line-height:1.4}
 .ms-btn{min-height:46px;padding:8px 12px}
 .ms-day{max-height:38px}
 .ms-seats{padding:2px 0;gap:14px}
 .ms-count{font-size:28px}
 .ms-page .ms-avatar-hero .avw{width:118px;height:118px}
 .ms-screen-goals .ms-wrap,.ms-screen-avatarbuy .ms-wrap,
 .ms-screen-lounge .ms-wrap,.ms-screen-loss .ms-wrap{
  display:grid;grid-template-columns:1fr 1fr;gap:8px 12px;
  align-items:start}
 .ms-screen-goals .ms-grid,.ms-screen-avatarbuy .ms-grid,
 .ms-screen-lounge .ms-grid,.ms-screen-loss .ms-grid{
  display:contents}
 .ms-screen-goals .ms-head,.ms-screen-avatarbuy .ms-head,
 .ms-screen-lounge .ms-head,.ms-screen-loss .ms-head{
  grid-column:1;grid-row:1}
 .ms-screen-goals .ms-sub,.ms-screen-avatarbuy .ms-sub,
 .ms-screen-loss .ms-sub{grid-column:2;grid-row:1;
  align-self:center;text-align:right}
 .ms-screen-lounge .ms-head{grid-column:1/-1}
 .ms-screen-lounge .ms-sub{grid-column:1/-1;grid-row:2}
 .ms-screen-goals .ms-card:first-child,
 .ms-screen-avatarbuy .ms-card:first-child,
 .ms-screen-loss .ms-card:first-child,
 .ms-screen-lounge .ms-card:first-child{
  grid-column:1;grid-row:3}
 .ms-screen-lounge .ms-card:first-child{grid-row:3}
 .ms-screen-goals .ms-card:last-child,
 .ms-screen-avatarbuy .ms-card:last-child{
  grid-column:2;grid-row:3/span 2}
 .ms-screen-loss .ms-card:last-child,
 .ms-screen-lounge .ms-card:last-child{
  grid-column:2;grid-row:3}
 .ms-screen-goals .ms-actions,
 .ms-screen-avatarbuy .ms-actions{
  grid-column:1;grid-row:4}
 .ms-actions .ms-btn{flex:1 1 120px}
 .ms-row+.ms-row{padding-top:6px}
 .ms-value{font-size:16px}
 .ms-goal{flex-direction:row;align-items:center;gap:10px}
 .ms-goal .ms-row{flex:1}
 .ms-goal .ms-bar{flex:1}
 .ms-screen-lounge .ms-actions{grid-column:1/-1}
 .ms-screen-loss .ms-actions{display:grid;
  grid-template-columns:1fr;gap:6px;grid-row:4}
 .ms-screen-loss .ms-actions .ms-btn{min-height:42px;
  padding:5px 8px;font-size:15px}
 .ms-screen-loss .ms-btn small{font-size:11px}
 .ms-screen-loss .ms-loss-foot{grid-column:2;grid-row:4;
  align-self:end;align-items:center;justify-content:flex-end}
 .ms-wrap{padding-top:6px}
 .ms-card{padding:10px;gap:4px}
 .ms-big{font-size:30px}
 .ms-day{max-height:34px}
 .ms-btn small{display:inline;margin:0 0 0 6px;font-size:11px}
 .ms-page .ms-avatar-hero .avw{width:96px;height:96px}
 .ms-seat .avw{width:40px;height:40px}
 .ms-seat{gap:3px}
 .ms-goal .ms-value{white-space:nowrap}
 .ms-screen-lounge .ms-head{grid-column:1;grid-row:1}
 .ms-screen-lounge .ms-sub{grid-column:2;grid-row:1;
  align-self:center;text-align:right}
 .ms-screen-lounge .ms-actions{grid-row:4}
 .ms-label{font-size:13px}
 .ms-screen-loss .ms-btn{font-size:14px;padding:4px 8px;
  min-height:40px}
 .ms-screen-loss .ms-btn small{font-size:10px}
 .ms-card{padding:8px 10px;gap:3px}
 .ms-day{max-height:30px}
 .ms-big{font-size:28px}
 .ms-note{font-size:11.5px;line-height:1.3}
 .ms-screen-loss .ms-actions{width:100%}
 .ms-screen-loss .ms-actions .ms-btn{width:100%}
 .ms-screen-loss .ms-btn small{display:none}
 .ms-screen-loss .ms-loss-foot .ms-btn{min-height:40px}
 .ms-screen-loss .ms-actions,.ms-screen-loss .ms-loss-foot{
  justify-self:stretch}
 .ms-screen-loss .ms-wrap{gap:6px 12px}
 .ms-screen-loss .ms-back{min-height:34px}
 .ms-screen-loss .ms-row+.ms-row{padding-top:4px}
 .ms-screen-loss .ms-actions{gap:4px}
 .ms-screen-loss .ms-actions .ms-btn{min-height:40px}
 .ms-screen-loss .ms-actions{display:grid!important;
  grid-template-columns:1fr!important;width:100%!important;
  justify-self:stretch!important}
 .ms-screen-loss .ms-actions .ms-btn{width:100%!important;
  box-sizing:border-box}
 .ms-screen-loss .ms-actions--care{grid-column:1}
 .ms-screen-loss .ms-actions--next{grid-column:2}
 .ms-screen-loss .ms-loss-foot .ms-btn{min-height:38px;
  padding:4px 14px}
}
/* Wide: Loss actions two-column, everything capped. */
@media (min-width:1000px){
 .ms-wrap{max-width:980px;padding-top:22px}
 .ms-screen-loss .ms-actions{display:grid;
  grid-template-columns:1fr 1fr;gap:10px}
 .ms-page .ms-avatar-hero .avw{width:168px;height:168px}
}


/* Step 353 batch 2 (FinalGoalsP/L): design title slot,
   day circles 34px at 49px pitch with labels under,
   goal rows at design pitch. Server goals only - no
   reward labels invented; shield stays SOON. */
.ms-screen-goals .ms-wrap{padding-top:0;gap:12px}
.ms-screen-goals .ms-topbar{margin-bottom:-9px}
.ms-screen-goals .ms-head{gap:12px}
.ms-screen-goals .ms-back{width:46px;height:46px;min-height:46px;
 padding:0;border-radius:14px;font-size:0;position:relative;
 display:grid;place-items:center}
.ms-screen-goals .ms-back::before{content:none}
.ms-screen-goals .ms-back span{display:none}
.ms-back{display:inline-flex;align-items:center;gap:4px;
 justify-content:center}
.ms-screen-goals .ms-head .ms-kicker{display:none}
.ms-screen-goals .ms-title{font-size:30px;text-transform:none;
 margin:0}
.ms-screen-goals .ms-wrap>.ms-sub{display:none}
.ms-screen-goals .ms-card{padding:14px;gap:10px}
.ms-screen-goals .ms-big{font-size:54px;color:#F7D250}
.ms-screen-goals .ms-tag{font:800 20px "Barlow Condensed",
 sans-serif;border:0;color:#EEF1E8;padding:0;letter-spacing:.02em}
.ms-screen-goals .ms-row{align-items:center;justify-content:flex-start;
 gap:12px}
.ms-screen-goals .ms-card .ms-sub{font-size:12.5px;line-height:1.3}
.ms-days{gap:15px;padding:0 1px}
.ms-day{flex:none;width:34px;height:34px;aspect-ratio:auto;
 max-height:none;border-radius:50%;font-size:10.5px;
 position:relative}
.ms-day--today{outline:2px solid #C6FF5A}
.ms-screen-goals .ms-note{font-size:11.5px;line-height:1.35}
.ms-screen-goals .ms-kicker{font-size:10.5px;color:#A9B2A2}
.ms-goal{gap:8px;padding:10px 0}
.ms-goal .ms-row{justify-content:space-between;width:100%}
.ms-goal+.ms-goal{border-top:1px solid #1C261C}
.ms-goal .ms-label{font-size:14px;font-weight:700;color:#EEF1E8}
.ms-goal .ms-value{font-size:13px;color:#A9B2A2}
.ms-bar{height:7px}
.ms-screen-goals .ms-actions .ms-btn{min-height:48px;
 font-size:20px}
@media (orientation:landscape) and (max-height:560px){
 .ms-screen-goals .ms-wrap{padding:0 12px 64px;gap:8px 24px;grid-template-rows:54px 38px 0px auto auto;
  grid-template-columns:342px minmax(0,1fr);max-width:880px}
 .ms-screen-goals .ms-head{grid-column:1;grid-row:2}
 .ms-screen-goals .ms-back{width:38px;height:38px;
  min-height:38px}
 .ms-screen-goals .ms-title{font-size:23px;
  text-transform:uppercase}
 .ms-screen-goals .ms-big{font-size:40px}
 .ms-days{gap:11px}
 .ms-screen-goals .ms-card{padding:12px;gap:8px}
 .ms-goal{padding:7px 0}
}


/* Step391: design top bar for Goals (mirror of mp-topbar:
   8BALLX + gold balance pill + bell, P 71 / L 54). Pill
   and bell are buttons only with a real destination
   handed in; otherwise plain spans, never dead controls. */
.ms-topbar{display:flex;align-items:center;gap:10px;
 min-height:71px;margin:0 -16px;padding:14px 16px 11px;
 box-sizing:border-box}
.ms-brand{font:italic 800 24px/1.2 "Barlow Condensed",sans-serif;
 letter-spacing:.02em;flex:none}
.ms-brand-x{color:#C6FF5A}
.ms-topbar .ms-topsp{flex:1 1 auto}
.ms-bal{display:flex;align-items:center;min-height:46px;height:46px;
 padding:0 15px;border:1px solid #5A4C16;border-radius:22px;
 background:#1A1608;color:#F7D250;font:700 15px/1 "Barlow",sans-serif;
 flex:none}
.ms-bell{width:46px;height:46px;flex:none;display:grid;place-items:center;
 border:1px solid #283528;border-radius:12px;background:rgba(237,239,232,.04);
 color:#EEF1E8;font-size:20px}
button.ms-bal,button.ms-bell{cursor:pointer}
@media (orientation:landscape) and (max-height:560px){
 .ms-topbar{min-height:54px;padding:4px 14px}
 .ms-brand{font-size:23px}
 .ms-bal{min-height:44px;height:44px}
 .ms-bell{width:44px;height:44px}
 .ms-screen-goals .ms-wrap>.ms-topbar{grid-column:1/-1;
  grid-row:1;margin:0 -12px}
 .ms-screen-goals .ms-card:first-child{grid-row:4}
 .ms-screen-goals .ms-card:last-child{grid-row:4/span 2}
 .ms-screen-goals .ms-actions{grid-row:5}
}
/* Step385B Goals: P CTA below fold + L title/CTA overlap.
   Compress card rhythm only; shield SOON/no rewards kept. */
.ms-screen-goals .ms-card{box-shadow:inset 0 1px 0 rgba(255,255,255,.06),0 10px 22px rgba(0,0,0,.42)}
@media (orientation:portrait){
 .ms-screen-goals .ms-wrap{gap:10px;padding-bottom:104px;
  scroll-padding-bottom:96px}
 .ms-screen-goals .ms-card{padding:12px;gap:8px}
 .ms-goal{padding:7px 0}
}
@media (orientation:landscape) and (max-height:560px){
 .ms-screen-goals .ms-wrap{padding:0 12px 72px;
  grid-template-rows:54px 56px 0px auto auto;row-gap:6px}
 .ms-screen-goals .ms-head{align-self:center;min-height:40px}
 .ms-screen-goals .ms-title{font-size:21px;line-height:1}
 .ms-screen-goals .ms-card{padding:10px 12px;gap:6px}
 .ms-screen-goals .ms-big{font-size:34px}
 .ms-days{gap:9px}
 .ms-day{width:30px;height:30px}
 .ms-screen-goals .ms-note{font-size:11px;line-height:1.3}
 .ms-screen-goals .ms-actions .ms-btn{min-height:44px;
  font-size:18px}
 .ms-goal{padding:5px 0}
}
/* Step353 batch3 (FinalLoungeP/L): hero/ribbon, preset
   chips, CTAs pinned bottom, labels 10-11px. */
.ms-screen-lounge .ms-title{font-size:32px;text-align:center}
.ms-screen-lounge .ms-head{justify-content:center;position:relative}
.ms-screen-lounge .ms-head .ms-back{position:absolute;left:0}
/* Step426A: chevron-only chip (the "Back" word squeezed
   beside the SVG inside the 46px chip, design FinalLounge). */
.ms-screen-lounge .ms-head .ms-back span{display:none}
.ms-screen-lounge .ms-head .ms-back::before{content:none}
.ms-screen-lounge .ms-head .ms-back{display:grid;
 place-items:center}
.ms-lounge-ribbon{align-self:center;background:#c6ff5a;color:#0b0f05;border-radius:999px;padding:5px 14px;font:800 11px "Barlow Condensed",sans-serif;letter-spacing:.1em}
.ms-lounge-waiting{text-align:center;font-size:15px;color:#d8dcd2}
.ms-lounge-waiting:empty{display:none}
.ms-lounge-rule{display:flex;gap:8px;margin:0;font-size:13px;line-height:1.4;color:#d8dcd2}
.ms-check{color:#c6ff5a;font-weight:800;flex:none}
.ms-lounge-hello{display:flex;flex-direction:column;gap:8px}
.ms-lounge-hello .ms-kicker{font-size:10.5px}
.ms-lounge-chips{display:flex;gap:8px;flex-wrap:wrap}
.ms-lounge-chip{min-height:36px;padding:0 14px;border-radius:999px;border:1px solid #283528;background:#141b11;color:#eef1e8;font-size:13px;cursor:pointer}
.ms-lounge-chip.on{background:#c6ff5a;color:#0b0f05;border-color:#c6ff5a}
.ms-screen-lounge .ms-actions{position:sticky;bottom:14px;z-index:3}
.ms-screen-lounge .ms-actions .ms-btn{min-height:52px}
.ms-screen-lounge .ms-kicker{font-size:11px}
@media (orientation:landscape) and (max-height:560px){
 .ms-screen-lounge .ms-title{font-size:26px}
 .ms-screen-lounge .ms-actions{position:static}
}
/* Step353 batch5 (FinalAvatarBuyP/L): sheet-width wrap,
   actions exactly 52px at design ratio 143:201 (P) /
   172:242 (L), no sub-line inside the buy button. */
.ms-screen-avatarbuy .ms-wrap{max-width:640px}
.ms-screen-avatarbuy .ms-actions{display:grid;
 grid-template-columns:143fr 201fr;gap:10px}
.ms-screen-avatarbuy .ms-actions .ms-btn{height:52px;
 min-height:52px;padding:0 10px;font-size:18px}
.ms-screen-avatarbuy .ms-title{font-size:28px}
@media (orientation:landscape) and (max-height:560px){
 .ms-screen-avatarbuy .ms-wrap{max-width:980px}
 .ms-screen-avatarbuy .ms-actions{
  grid-template-columns:172fr 242fr}
 .ms-screen-avatarbuy .ms-actions .ms-btn{height:52px;
  min-height:52px}
}
/* Step355C (FinalAvatarBuyP/L): sheet-over-shop look on
   the full page (routing unchanged, escalation stands):
   dim page, wrap is the sheet anchored to the bottom in
   portrait with a grab handle, centred card in L/W;
   compact hero row; facts 13.5px rows; BUY.SOON gold
   like design BUY (disabled, no price invented). */
.ms-screen-avatarbuy{background:rgba(2,3,2,.72);
 display:flex;flex-direction:column;justify-content:flex-end}
.ms-screen-avatarbuy .ms-wrap{width:100%;max-width:640px;
 margin:0 auto;background:linear-gradient(180deg,#161f16,#0d120d);
 border:1px solid #283528;border-bottom:0;
 border-radius:20px 20px 0 0;padding:10px 16px 18px;
 position:relative}
.ms-screen-avatarbuy .ms-wrap::before{content:"";
 width:44px;height:5px;border-radius:3px;background:#3a4a3a;
 margin:2px auto 4px}
.ms-screen-avatarbuy .ms-head .ms-kicker{display:none}
.ms-screen-avatarbuy .ms-title{font-size:22px}
.ms-screen-avatarbuy .ms-wrap>.ms-sub{display:none}
.ms-screen-avatarbuy .ms-back{min-height:40px;
 padding:0 12px}
.ms-screen-avatarbuy .ms-grid{display:flex;
 flex-direction:column;gap:10px}
.ms-avatarbuy-hero{flex-direction:row;align-items:center;
 gap:14px;padding:12px 14px}
.ms-screen-avatarbuy .ms-avatar-hero{padding:0;flex:none}
.ms-page.ms-screen-avatarbuy .ms-avatar-hero .avw{
 width:72px;height:72px;border:2px solid rgba(247,210,80,.65);
 border-radius:50%}
.ms-avatarbuy-words{display:flex;flex-direction:column;
 gap:3px;align-items:flex-start;min-width:0}
.ms-avatarbuy-name{font:800 24px/1.05 "Barlow",sans-serif;
 color:#eef1e8}
.ms-avatarbuy-sub{font-size:13px;color:#a9b2a2}
.ms-screen-avatarbuy .ms-row{min-height:38px;
 align-items:center}
.ms-screen-avatarbuy .ms-label{font-size:13.5px}
.ms-screen-avatarbuy .ms-value{font:700 13.5px "Barlow",
 sans-serif;letter-spacing:0}
.ms-btn--gold{background:linear-gradient(180deg,#ffe27a,#f7d250);
 color:#141005;border-color:#f7d250}
.ms-screen-avatarbuy .ms-btn[disabled]{opacity:.55;filter:saturate(.35)}
@media (min-width:700px){
 .ms-screen-avatarbuy{justify-content:center;padding:16px;
  box-sizing:border-box}
 .ms-screen-avatarbuy .ms-wrap{border-bottom:1px solid #283528;
  border-radius:20px;max-height:calc(100dvh - 32px);
  overflow-y:auto}
}
@media (orientation:landscape) and (max-height:560px){
 .ms-screen-avatarbuy .ms-wrap{display:flex;
  flex-direction:column;max-width:760px}
 .ms-screen-avatarbuy .ms-grid{display:grid;
  grid-template-columns:1fr 1fr;align-items:start}
 .ms-screen-avatarbuy .ms-actions{grid-column:auto}
 .ms-page.ms-screen-avatarbuy .ms-avatar-hero .avw{
  width:60px;height:60px}
}
@media (orientation:landscape) and (max-height:560px){
 .ms-screen-avatarbuy .ms-wrap{display:grid;
  grid-template-columns:1fr 1.25fr;gap:8px 12px;
  align-items:start;padding:8px 14px 12px}
 .ms-screen-avatarbuy .ms-wrap::before{grid-column:1/-1}
 .ms-screen-avatarbuy .ms-head{grid-column:1/-1;
  margin:0}
 .ms-screen-avatarbuy .ms-grid{display:contents}
 .ms-screen-avatarbuy .ms-avatarbuy-hero{grid-column:1}
 .ms-screen-avatarbuy .ms-grid>.ms-card:not(.ms-avatarbuy-hero){
  grid-column:2;grid-row:3/span 2}
 .ms-screen-avatarbuy .ms-actions{grid-column:1;
  grid-template-columns:1fr 1.4fr}
 .ms-screen-avatarbuy .ms-row{min-height:32px}
 .ms-screen-avatarbuy .ms-title{font-size:20px}
}

/* Step353 batch6 (FinalLossP/L): centred pill/title, dark
   option cards, footer card with inline SET A LIMIT. */
.ms-screen-loss .ms-wrap{max-width:560px;padding:18px 16px 24px;
 gap:14px}
.ms-loss-head{position:relative;display:flex;flex-direction:column;
 align-items:center;gap:10px;text-align:center;padding-top:2px}
.ms-loss-back{position:absolute;left:0;top:0;width:44px;height:44px;
 min-height:44px;padding:0;font-size:24px;border-radius:12px}
.ms-loss-pill{background:#283528;color:#d7ddd0;transform:skewX(-12deg);
 padding:3px 12px;font:800 13px/1.25 "Barlow Condensed",sans-serif;
 letter-spacing:.03em;text-transform:uppercase}
/* Step427B V1: 1v1 keeps its small v inside the pill. */
.ms-loss-pill .ms-mode{text-transform:none}
.ms-screen-loss .ms-loss-title{font-size:34px;font-style:italic;
 line-height:1;text-align:center;max-width:340px;margin:34px 0 0}
.ms-loss-sub{font-size:13px;text-align:center}
.ms-screen-loss .ms-loss-facts{padding:12px 15px;gap:0}
.ms-screen-loss .ms-loss-facts .ms-row{padding:3px 0;
 align-items:center}
.ms-screen-loss .ms-loss-facts .ms-row+.ms-row{border-top:0;
 padding-top:3px}
.ms-screen-loss .ms-loss-facts .ms-label{font-size:13px}
.ms-screen-loss .ms-loss-facts .ms-value{font:700 13px "Barlow",
 sans-serif;letter-spacing:0;color:#eef1e8}
.ms-screen-loss .ms-loss-facts .ms-value--red{color:#ff9b8c}
.ms-loss-care{padding:14px 13px;gap:10px}
.ms-loss-care-label{font:800 10.5px "Barlow Condensed",sans-serif;
 letter-spacing:.14em;text-transform:uppercase;color:#c6ff5a}
.ms-screen-loss .ms-loss-care .ms-sub{font-size:13px;line-height:1.4}
.ms-loss-options{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.ms-screen-loss .ms-loss-option{display:flex;flex-direction:column;
 align-items:flex-start;gap:5px;text-align:left;min-height:96px;
 padding:12px;background:#0d120d;border:1px solid #283528;
 border-radius:14px}
.ms-loss-icon{color:#c6ff5a;font-size:16px;line-height:1;flex:none}
.ms-loss-option-label{font:800 17px/1.05 "Barlow Condensed",
 sans-serif;font-style:italic;letter-spacing:.02em;
 text-transform:uppercase}
.ms-screen-loss .ms-loss-option small{font:400 11.5px/1.35 "Barlow",
 sans-serif;color:#a9b2a2;text-transform:none;letter-spacing:0}
.ms-screen-loss .ms-loss-break{display:flex;align-items:center;
 gap:12px;text-align:left;min-height:64px;padding:10px 12px;
 background:#0d120d;border:1px solid #283528;border-radius:14px;
 width:100%}
.ms-loss-break-words{display:flex;flex-direction:column;gap:2px;flex:1}
.ms-loss-break-label{font:700 13.5px "Barlow",sans-serif;
 text-transform:none;letter-spacing:0}
.ms-screen-loss .ms-loss-break small{font:400 11.5px/1.35 "Barlow",
 sans-serif;color:#a9b2a2;text-transform:none;letter-spacing:0}
.ms-loss-chev{color:#a9b2a2;font-size:20px}
.ms-screen-loss .ms-loss-next{display:grid;
 grid-template-columns:1fr 1fr;gap:10px}
.ms-screen-loss .ms-loss-next .ms-btn{min-height:44px;font-size:14px;
 background:#141b11}
.ms-loss-foot{display:flex;align-items:center;gap:10px;
 border:1px solid #283528;border-radius:14px;padding:10px 12px;
 background:linear-gradient(180deg,#161f16,#0d120d)}
.ms-loss-foot .ms-label{font-size:12.5px;color:#d8dcd2;flex:1}
.ms-loss-limit{background:none;border:0;color:#c6ff5a;cursor:pointer;
 font:800 12.5px "Barlow Condensed",sans-serif;letter-spacing:.06em;
 text-transform:uppercase;min-height:36px;padding:0 2px;flex:none}
@media (orientation:landscape) and (max-height:560px){
 .ms-screen-loss .ms-wrap{display:grid;max-width:880px;
  grid-template-columns:330px minmax(0,1fr);
  grid-template-areas:"head care" "facts care" "next next"
   "foot foot";gap:10px 14px;padding:10px 14px 14px;
  align-items:start}
 .ms-loss-head{grid-area:head;align-items:flex-start;
  text-align:left;padding-left:0}
 .ms-loss-back{position:absolute;left:0;top:0;width:38px;
  height:38px;min-height:38px}
 .ms-loss-pill{margin-left:48px}
 .ms-screen-loss .ms-loss-title{font-size:28px;text-align:left;
  margin-top:8px;max-width:330px}
 .ms-loss-sub{text-align:left}
 .ms-loss-facts{grid-area:facts}
 .ms-loss-care{grid-area:care}
 .ms-screen-loss .ms-wrap .ms-loss-next{grid-area:next;
  display:grid!important;grid-template-columns:1fr 1fr!important;
  width:100%!important}
 .ms-screen-loss .ms-loss-next .ms-btn{width:auto!important}
 .ms-screen-loss .ms-loss-option small{display:block}
 .ms-screen-loss .ms-loss-care{padding:12px}
 .ms-screen-loss .ms-loss-option{min-height:76px}
 .ms-loss-foot{grid-area:foot}
 .ms-screen-loss .ms-loss-option{min-height:76px}
}

/* Step355A playflow round2 (FinalLoungeP/L): title at
   design y66, seats as hero (no card chrome, 88px discs),
   waiting line under seats, rules card, preset chips +
   CTAs pinned to the foot (was ~180px empty below).
   Masking kept, no SEND AGAIN invented. */
.ms-screen-lounge .ms-wrap{min-height:100dvh;padding:14px 16px 16px;gap:10px}
.ms-screen-lounge .ms-head{margin-top:52px}
.ms-screen-lounge .ms-head .ms-back{top:-52px;width:46px;height:46px;
 min-height:46px;padding:0}
.ms-screen-lounge .ms-lounge-waiting{order:3}
.ms-screen-lounge .ms-grid{order:2;display:flex;flex-direction:column;gap:12px}
.ms-screen-lounge .ms-card--lime{background:none;border:0;padding:6px 0 0}
.ms-screen-lounge .ms-seat .avw{width:88px!important;height:88px!important}
.ms-screen-lounge .ms-seats{gap:28px;padding:0}
.ms-screen-lounge .ms-count{font-size:20px}
.ms-screen-lounge .ms-lounge-hello{order:4;margin-top:auto;align-items:center}
.ms-screen-lounge .ms-lounge-chips{justify-content:center}
.ms-screen-lounge .ms-actions{order:5;flex-direction:row;gap:8px;
 position:static}
.ms-screen-lounge .ms-actions .ms-btn{flex:1 1 0;min-height:48px}
.ms-screen-lounge .ms-status{order:6}
/* Step355A round2b: waiting line between seats and rules. */
.ms-screen-lounge .ms-grid{display:contents}
.ms-screen-lounge .ms-grid>.ms-card--lime{order:2}
.ms-screen-lounge .ms-grid>.ms-card:not(.ms-card--lime){order:4}
.ms-screen-lounge .ms-lounge-hello{order:5}
.ms-screen-lounge .ms-actions{order:6}

@media (orientation:landscape) and (max-height:560px){
 .ms-screen-lounge .ms-wrap{max-width:none;padding:12px 16px;gap:8px}
 .ms-screen-lounge .ms-head{margin-top:40px}
 .ms-screen-lounge .ms-head .ms-back{top:-40px;width:42px;height:42px;min-height:42px}
 .ms-screen-lounge .ms-title{font-size:28px}
 .ms-screen-lounge .ms-grid{display:grid;grid-template-columns:1fr 1fr;align-items:start}
 .ms-screen-lounge .ms-seat .avw{width:64px!important;height:64px!important}
 .ms-screen-lounge .ms-lounge-hello{margin-top:0}
}
@media (min-width:1100px){
 .ms-screen-lounge .ms-wrap{max-width:980px}
}

/* Step357 pixel round3 (FinalLoungeP/L): chevron-only
   back, seats lower with 8-ball centre, waiting card,
   hello label sr-only, Back dark left / Cancel right. */
.ms-screen-lounge .ms-back{font-size:0!important}
.ms-screen-lounge .ms-back::before{content:"‹";font-size:28px;line-height:1}
.ms-screen-lounge .ms-grid>.ms-card--lime{margin-top:26px}
.ms-screen-lounge .ms-vs{width:54px;height:54px;flex:none;border-radius:50%;background:radial-gradient(circle at 35% 30%,#3a3f3a,#050605 72%);border:1px solid #3a4a33;display:grid;place-items:center;color:#eef1e8;font-size:20px}
.ms-screen-lounge .ms-lounge-waiting{order:3;background:linear-gradient(180deg,#161f16,#0d120d);border:1px solid #283528;border-radius:16px;padding:13px 15px;text-align:left}
.ms-screen-lounge .ms-lounge-waiting .ms-row{padding:0}
.ms-screen-lounge .ms-lounge-waiting .ms-note{margin:4px 0 0}
.ms-screen-lounge .ms-lounge-waiting:empty{display:none}
.ms-screen-lounge .ms-lounge-hello .ms-kicker{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
.ms-screen-lounge .ms-actions .ms-btn--lime{order:-1;background:#141b11;border:1px solid #283528;color:#eef1e8}
.ms-screen-lounge .ms-actions .ms-btn--danger{background:rgba(255,122,122,.08);border:1px solid rgba(255,122,122,.5);color:#ff9a9a}
@media (orientation:landscape) and (max-height:560px){
 .ms-screen-lounge .ms-grid>.ms-card--lime{margin-top:0}
}


/* Step358 pixel round4 (FinalLoungeP/L): rules card to
   design three check lines (format/entry one compact
   row each kept, tighter); L ribbon pill auto-width
   centred (was stretched full column), title centred,
   seats left / waiting+actions right, rules under seats. */
.ms-screen-lounge .ms-grid>.ms-card:not(.ms-card--lime){padding:12px 15px;gap:5px}
.ms-screen-lounge .ms-grid>.ms-card:not(.ms-card--lime) .ms-row{padding:2px 0;min-height:0}
.ms-screen-lounge .ms-lounge-rule{font-size:12.5px;line-height:1.35}
@media (orientation:landscape) and (max-height:560px){
 .ms-screen-lounge .ms-wrap{display:grid;grid-template-columns:minmax(0,1.12fr) minmax(0,1fr);grid-template-rows:auto auto minmax(0,1fr) auto auto;gap:6px 16px;padding:10px 16px 12px;min-height:100dvh;box-sizing:border-box}
 .ms-screen-lounge .ms-head{grid-column:1/-1;grid-row:1;margin-top:34px}
 .ms-screen-lounge .ms-head .ms-back{top:-34px}
 .ms-screen-lounge .ms-lounge-ribbon{grid-column:1/-1;grid-row:2;justify-self:center;width:auto}
 .ms-screen-lounge .ms-grid{display:contents}
 .ms-screen-lounge .ms-grid>.ms-card--lime{grid-column:1;grid-row:3;align-self:end;margin-top:0}
 .ms-screen-lounge .ms-lounge-waiting{grid-column:2;grid-row:3;align-self:end}
 .ms-screen-lounge .ms-grid>.ms-card:not(.ms-card--lime){grid-column:1;grid-row:4}
 .ms-screen-lounge .ms-lounge-hello{grid-column:1;grid-row:5;align-self:center}
 .ms-screen-lounge .ms-actions{grid-column:2;grid-row:4/6;align-self:center;flex-direction:row}
 .ms-screen-lounge .ms-actions .ms-btn{min-height:46px}
 .ms-screen-lounge .ms-status{grid-column:2;grid-row:5}
}


@media (orientation:landscape) and (max-height:560px){
 .ms-screen-lounge .ms-lounge-hello{grid-row:4}
 .ms-screen-lounge .ms-grid>.ms-card:not(.ms-card--lime){grid-row:5}
}

/* Step359 round5: L logo/back clipped at left edge. */
@media (orientation:landscape) and (max-height:560px){
 .ms-screen-lounge .ms-wrap{padding-left:22px}
}

/* Step385A play-flow (FinalLounge vs tokens): title
   800 ls normal (was 900 ls.64), invite timer 12/700
   Barlow gold inline size (was condensed 20/900),
   preset chips 13/700 Barlow r18 bg #101810 border
   #2F3F2F (were 400 Arial r999), rules label lime
   ls1.4. Masking + BACK label kept. */
.ms-screen-lounge .ms-title{font-weight:800;letter-spacing:normal}
.ms-screen-lounge .ms-count{font:700 12px Barlow,sans-serif;color:#F7D250}
/* Step421B1 (FinalBallInHandP/L): PLACE full-width at the
   foot in portrait, bottom-left in landscape; tip above
   it; SHOOT hidden while placing. */
body.p3d-placing .p3d-shoot{display:none!important}
/* Step431B cycle5: fine aim also hides while placing - the
   first-foul tip covered it (40x62px overlap at 420x912,
   ZOOM unreachable under the tip) and there is no aim to
   trim until the cue ball is placed. */
body.p3d-placing .p3d-fineaim{display:none!important}
.ms-bih__place{left:16px;right:16px;width:auto;transform:none;bottom:calc(14px + env(safe-area-inset-bottom));min-height:56px}
.ms-bih__tip{bottom:calc(84px + env(safe-area-inset-bottom));padding:12px 14px}
.ms-bih__tip p{margin:4px 0 8px;font-size:13.5px;line-height:1.35}
.ms-bih__got{min-height:40px}
.ms-bih__got{width:auto;min-width:110px;float:right}
@media (orientation:landscape) and (max-height:560px){
 .ms-bih__place{left:76px;right:auto;width:min(220px,32vw);bottom:calc(14px + env(safe-area-inset-bottom))}
 .ms-bih__tip{left:auto;right:76px;transform:none;top:auto;bottom:calc(84px + env(safe-area-inset-bottom));width:min(300px,38vw);padding:12px 14px;font-size:13px}
}
/* Step421B1 (FinalLoungeP/L): hall art band behind hero;
   head/back fully inside the frame in landscape (logo/
   back were clipped top-left). */
.ms-screen-lounge .ms-wrap{position:relative}
.ms-lounge-hall{position:absolute;top:0;left:0;right:0;height:300px;overflow:hidden;pointer-events:none;z-index:0}
.ms-lounge-hall img{width:100%;height:100%;object-fit:cover;object-position:center 32%;display:block;opacity:.6;mask-image:linear-gradient(180deg,#000 58%,transparent);-webkit-mask-image:linear-gradient(180deg,#000 58%,transparent)}
.ms-screen-lounge .ms-wrap>*{position:relative;z-index:1}
.ms-screen-lounge .ms-wrap>.ms-lounge-hall{position:absolute;z-index:0}
.ms-lounge-cues{width:54px;height:54px;object-fit:contain;display:block}
.ms-screen-lounge .ms-seat .av{border-radius:50%;overflow:hidden}
@media (orientation:landscape) and (max-height:560px){
 .ms-lounge-hall{height:190px;grid-column:1/-1}
 .ms-screen-lounge .ms-wrap{padding-left:16px}
 .ms-screen-lounge .ms-head{margin-top:26px}
 .ms-screen-lounge .ms-head .ms-back{top:6px;left:104px}
 .ms-lounge-cues{width:44px;height:44px}
}
.ms-screen-lounge .ms-lounge-chip{font:700 13px Barlow,sans-serif;border-radius:18px;background:#101810;border:1px solid #2F3F2F;padding:0 18px;transition:transform .16s cubic-bezier(.3,1.6,.5,1)}
.ms-screen-lounge .ms-lounge-chip:active{transform:scale(.96);transition-duration:.06s}

/* Step421D1 (Batch D AvatarBuy P1+P2): chrome + sheet
   filling the page (was a card floating under a black
   void); L sheet wide, actions above the foot. */
.ms-screen-avatarbuy{justify-content:flex-start;background:radial-gradient(90% 70% at 50% 0%,#101A0C 0%,#070A07 60%)}
.ms-screen-avatarbuy .ms-wrap{flex:1;min-height:0;width:100%;max-width:760px;margin:0 auto;background:transparent;border:0;border-radius:0;padding:0 14px 14px;display:flex;flex-direction:column;gap:10px;box-sizing:border-box}
.ms-screen-avatarbuy .ms-wrap::before{display:none}
.ms-screen-avatarbuy .ms-topbar{margin:0 -14px;padding:12px 14px 4px;min-height:60px}
.ms-screen-avatarbuy .ms-head .ms-kicker{display:none}
.ms-screen-avatarbuy .ms-title{font-size:26px;text-transform:uppercase}
.ms-avatarbuy-sheet{flex:1;min-height:0;display:flex;flex-direction:column;gap:12px;background:linear-gradient(180deg,#161f16,#0d120d);border:1px solid #283528;border-radius:20px;padding:16px;box-shadow:0 24px 60px rgba(0,0,0,.5);overflow-y:auto}
.ms-avatarbuy-sheet::before{content:"";width:44px;height:5px;border-radius:3px;background:#3a4a3a;margin:0 auto;flex:none}
.ms-screen-avatarbuy .ms-actions{margin-top:auto}
@media (orientation:landscape) and (max-height:560px){
.ms-screen-avatarbuy{padding:0}
.ms-screen-avatarbuy .ms-wrap{max-width:980px;padding:0 16px 10px;gap:6px}
.ms-screen-avatarbuy .ms-topbar{min-height:48px;padding:6px 16px 0;margin:0 -16px}
.ms-screen-avatarbuy .ms-title{font-size:21px}
.ms-screen-avatarbuy .ms-back{min-height:36px}
.ms-avatarbuy-sheet{padding:12px 16px;gap:8px}
.ms-screen-avatarbuy .ms-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.25fr);gap:12px;align-items:start}
.ms-screen-avatarbuy .ms-row{min-height:30px}
.ms-screen-avatarbuy .ms-head::before{content:none}
.ms-screen-avatarbuy .ms-wrap{padding-bottom:10px}
.ms-screen-avatarbuy .ms-actions{position:sticky;bottom:0;background:#0b100b;padding:8px 0 2px;z-index:3}
.ms-screen-avatarbuy .ms-row{min-height:24px}
.ms-screen-avatarbuy .ms-row+.ms-row{padding-top:5px}
.ms-screen-avatarbuy .ms-actions .ms-btn{height:46px;min-height:46px}
.ms-screen-avatarbuy .ms-card{padding:10px 12px;gap:5px}
.ms-page.ms-screen-avatarbuy .ms-avatar-hero .avw{width:52px;height:52px}
.ms-screen-avatarbuy .ms-wrap{gap:4px}
.ms-screen-avatarbuy .ms-title{font-size:19px}
.ms-screen-avatarbuy .ms-back{min-height:32px}
.ms-screen-avatarbuy .ms-row{min-height:22px}
.ms-screen-avatarbuy .ms-card{gap:3px;padding:8px 12px}
.ms-screen-avatarbuy .ms-note{font-size:11.5px;line-height:1.3}
}

/* Step421A1 Goals: ticks/TODAY, shield card, icon goal
   cards, landscape PRACTICE NOW above the dock. */
.ms-screen-goals .ms-title{text-transform:uppercase}
.ms-day-cell{display:flex;flex-direction:column;align-items:center;
 gap:4px;flex:1}
.ms-days{gap:6px}
.ms-day{width:38px;height:38px;font-size:16px;color:#0A1205}
.ms-day--played{background:#C6FF5A;border-color:#C6FF5A;
 color:#0A1205;font-weight:800}
.ms-day--today{outline:none;border:2px dashed #C6FF5A;
 background:transparent;color:#C6FF5A}
.ms-day--today.ms-day--played{background:#C6FF5A;color:#0A1205}
.ms-day-lab{font:700 10px "Barlow",sans-serif;color:#A9B2A2;
 letter-spacing:.06em}
.ms-day-lab--today{color:#C6FF5A;font-weight:800}
.ms-shield{display:flex;gap:12px;align-items:flex-start;
 border:1px solid #283528;border-radius:14px;padding:11px 13px;
 background:rgba(198,255,90,.05)}
.ms-shield-ic{color:#7FB2E5;flex:none;display:grid;
 place-items:center;width:38px;height:38px;border-radius:11px;
 border:1px solid #283528;background:#0D120D}
.ms-shield-words{display:flex;flex-direction:column;gap:3px;
 min-width:0}
.ms-shield-words b{font-size:14.5px;color:#EEF1E8}
.ms-goal{flex-direction:row;align-items:center;gap:12px;
 border:1px solid #222E22;border-radius:14px;padding:11px 13px;
 background:#0F150F}
.ms-goal+.ms-goal{border-top:1px solid #222E22}
.ms-goal-ic{flex:none;width:44px;height:44px;border-radius:12px;
 border:1px solid #283528;background:#141B11;color:#C6FF5A;
 display:grid;place-items:center}
.ms-goal-mid{flex:1;min-width:0;display:flex;
 flex-direction:column;gap:7px}
.ms-goal .ms-row{width:100%}
@media (orientation:landscape) and (max-height:560px){
 .ms-screen-goals .ms-wrap{grid-template-rows:50px auto auto auto;
  padding:0 12px 12px;row-gap:6px}
 .ms-screen-goals .ms-head{grid-column:1;grid-row:2}
 .ms-screen-goals .ms-card:first-child{grid-column:1;grid-row:3}
 .ms-screen-goals .ms-card:last-child{grid-column:2;
  grid-row:2/span 3}
 .ms-screen-goals .ms-actions{grid-column:1;grid-row:4}
 .ms-screen-goals .ms-card{padding:9px 12px;gap:5px}
 .ms-screen-goals .ms-big{font-size:30px}
 .ms-day{width:29px;height:29px;font-size:13px}
 .ms-day-lab{font-size:8.5px}
 .ms-shield{padding:7px 10px}
 .ms-shield-ic{width:30px;height:30px}
 .ms-goal{padding:7px 11px}
 .ms-goal-ic{width:36px;height:36px}
 .ms-screen-goals .ms-actions .ms-btn{min-height:42px}
}

/* Step421A1 loop: Goals CTA above dock P+L. */
@media (orientation:portrait){
 .ms-screen-goals .ms-wrap{gap:8px}
 .ms-screen-goals .ms-card{padding:10px 12px;gap:6px}
 .ms-screen-goals .ms-big{font-size:42px}
 .ms-day{width:34px;height:34px}
 .ms-shield{padding:8px 11px}
 .ms-goal{padding:8px 11px}
 .ms-goal-ic{width:38px;height:38px}
 .ms-screen-goals .ms-actions .ms-btn{min-height:52px}
}
@media (orientation:landscape) and (max-height:560px){
 .ms-screen-goals .ms-wrap{grid-template-rows:50px auto auto auto;
  padding-bottom:64px;row-gap:5px}
 .ms-screen-goals .ms-head{grid-column:1;grid-row:2}
 .ms-screen-goals .ms-goals-streak{grid-column:1;grid-row:3}
 .ms-screen-goals .ms-goals-list{grid-column:2;
  grid-row:2/span 3}
 .ms-screen-goals .ms-actions{grid-column:1;grid-row:4}
 .ms-screen-goals .ms-card{padding:8px 11px;gap:4px}
 .ms-screen-goals .ms-big{font-size:28px}
 .ms-goal{padding:6px 10px}
 .ms-goal-ic{width:32px;height:32px}
 .ms-screen-goals .ms-actions .ms-btn{min-height:40px}
}
/* Step426D cycle3 (FinalAvatarBuy): portrait sheet hugs
   its content at the foot (design bottom sheet) instead
   of a full-height panel with an empty void above
   CANCEL/BUY-SOON; back is the design icon square. */
@media (orientation:portrait){
.ms-screen-avatarbuy .ms-avatarbuy-sheet{flex:none;margin-top:auto}
.ms-screen-avatarbuy .ms-actions{margin-top:4px}
.ms-screen-avatarbuy .ms-back{width:46px;height:46px;min-height:46px;padding:0;display:grid;place-items:center;font-size:0;border-radius:14px}
.ms-screen-avatarbuy .ms-back::before{content:none}
.ms-screen-avatarbuy .ms-back span{display:none}
}

`;

export function ensureStyle(doc) {

    if (!doc || typeof doc.getElementById !== "function" ||
        doc.getElementById(STYLE_ID)) {
        return;
    }

    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    (doc.head || doc.body).appendChild(style);

}

export class BaseView {

    constructor(options = {}) {

        this.doc = options.document ||
            (typeof document !== "undefined" ? document : null);
        this.onBack = options.onBack || null;
        this.element = null;
        // Step425A: demo balance until BOTH rails open.
        this.moneyRails = null;

        if (this.doc) {
            ensureStyle(this.doc);
            this.element = this._el("div", "ms-page");
            this.wrap = this._el("div", "ms-wrap");
            this.element.appendChild(this.wrap);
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

    mount(parent) {

        if (parent && this.element) {
            parent.appendChild(this.element);
        }

        return this.element;

    }

    _moneyLive() {
        return Boolean(this.moneyRails) &&
            this.moneyRails.depositsEnabled === true &&
            this.moneyRails.payoutsEnabled === true;
    }

    setMoneyRails(rails) {
        this.moneyRails = rails && typeof rails === "object"
            ? { depositsEnabled: rails.depositsEnabled === true,
                payoutsEnabled: rails.payoutsEnabled === true }
            : null;
        if (typeof this._render === "function") this._render();
        return this._moneyLive();
    }

    _balLabel(balanceText) {
        if (!balanceText) return "USDT \u00b7 SOON";
        return this._moneyLive() || /^demo\b/i.test(balanceText)
            ? balanceText : `Demo ${balanceText}`;
    }

    _topbar(balanceText, handlers = {}) {

        const { onWallet = null,
            onNotifications = null } = handlers || {};
        const bar = this._el("div", "ms-topbar");
        const brand = this._el("span", "ms-brand");
        brand.setAttribute?.("aria-hidden", "true");
        brand.append(this._el("span", null, "8BALL"),
            this._el("span", "ms-brand-x", "X"));
        const bal = this._el(
            typeof onWallet === "function"
                ? "button" : "span", "ms-bal",
            this._balLabel(balanceText));
        if (typeof onWallet === "function") {
            bal.type = "button";
            bal.setAttribute?.("aria-label", "Wallet");
            bal.addEventListener("click", onWallet);
        } else {
            bal.setAttribute?.("aria-label",
                balanceText ? `Balance ${this._balLabel(balanceText)}`
                    : "Balance not loaded yet");
        }
        this.walletButton = bal;
        const bell = this._el(
            typeof onNotifications === "function"
                ? "button" : "span", "ms-bell");
        try {
            bell.innerHTML = "<svg width=\"22\" height=\"22\" " +
                "viewBox=\"0 0 24 24\" fill=\"none\" " +
                "stroke=\"currentColor\" stroke-width=\"1.8\">" +
                "<path d=\"M6 9a6 6 0 1 1 12 0c0 5 2 6 2 6H4s2-1 2-6\"/>" +
                "<path d=\"M10 20a2 2 0 0 0 4 0\"/></svg>";
        } catch { /* text-free span in fake DOMs */ }
        if (typeof onNotifications === "function") {
            bell.type = "button";
            bell.setAttribute?.("aria-label",
                "Notifications");
            bell.addEventListener("click",
                onNotifications);
        } else {
            bell.setAttribute?.("aria-hidden", "true");
        }
        this.bellButton = bell;
        bar.append(brand, this._el("span", "ms-topsp"),
            bal, bell);
        this.wrap.appendChild(bar);
        return bar;

    }

    _head(kicker, title, sub) {

        const head = this._el("div", "ms-head");
        const back = this._el("button", "ms-back");
        // Step425A: SVG chevron (Barlow "‹" renders tiny).
        try {
            back.innerHTML = "<svg width=\"20\" height=\"20\" " +
                "viewBox=\"0 0 24 24\" fill=\"none\" " +
                "stroke=\"currentColor\" stroke-width=\"2.4\" " +
                "stroke-linecap=\"round\" stroke-linejoin=\"round\" " +
                "aria-hidden=\"true\">" +
                "<path d=\"M14.5 5.5 8 12l6.5 6.5\"/></svg>" +
                "<span>Back</span>";
        } catch { back.textContent = "‹ Back"; }
        back.setAttribute?.("aria-label", "Back");
        back.type = "button";
        back.addEventListener("click", () => {
            if (typeof this.onBack === "function") {
                this.onBack();
            }
        });
        this.backButton = back;
        const words = this._el("div");
        if (kicker) {
            words.appendChild(
                this._el("div", "ms-kicker", kicker));
        }
        words.appendChild(
            this._el("h1", "ms-title", title));
        head.append(back, words);
        this.wrap.appendChild(head);

        if (sub) {
            this.wrap.appendChild(this._el("p", "ms-sub", sub));
        }

    }

    _card(cls) {

        const card = this._el("div",
            `ms-card${cls ? ` ${cls}` : ""}`);
        return card;

    }

    _row(label, value, valueCls) {

        const row = this._el("div", "ms-row");
        row.append(
            this._el("span", "ms-label", label),
            this._el("span",
                `ms-value${valueCls ? ` ${valueCls}` : ""}`,
                value));
        return row;

    }

    _button(label, cls, onClick, small) {

        const button = this._el("button",
            `ms-btn${cls ? ` ${cls}` : ""}`);
        button.type = "button";
        button.appendChild(this._el("span", null, label));

        if (small) {
            button.appendChild(this._el("small", null, small));
        }

        if (typeof onClick === "function") {
            button.addEventListener("click", onClick);
        }

        return button;

    }

    _clear() {

        if (this.wrap) {
            this.wrap.replaceChildren();
        }

    }

}


// ============================================================
// MISSING PAGES 223 SHARED (Step 263, backlog A11 phase 6)
// ============================================================
//
// The mp-* style sheet and BasePage chrome, moved verbatim
// out of MissingPages223.js. EAGER: FirstGameView,
// IncomingChallengeView and SplashOverlay (teach page /
// instant incoming challenge / boot splash) extend/use
// them, so they stay in the entry chunk; the lazy
// DailySpin/Practice pages in MissingPages223Lazy.js
// import the same sheet/base, so the single style element
// and cascade are unchanged.

import { slotUrl } from "./branding.js";

const STYLE_ID = "pool3d-missing-pages-223-style";

/* ------------------------------------------------------------
   Shared chrome + CSS (portrait / landscape / PC)
   ------------------------------------------------------------ */


const CSS = `
.mp-page{position:absolute;inset:0;overflow-y:auto;background:
 radial-gradient(90% 70% at 50% 0%,#101A0C 0%,#070A07 60%);
 color:#EEF1E8;font-family:"Barlow",system-ui,sans-serif;
 -webkit-overflow-scrolling:touch}
.mp-wrap{max-width:560px;margin:0 auto;padding:18px 16px 96px;
 display:flex;flex-direction:column;gap:14px;box-sizing:border-box}
.mp-head{display:flex;align-items:center;gap:12px}
.mp-back{width:46px;height:46px;min-height:46px;padding:0;border-radius:14px;
 border:1px solid #283528;background:#161f16;color:#EEF1E8;
 font:800 26px/1 "Barlow Condensed",sans-serif;
 cursor:pointer;flex:none;display:flex;align-items:center;justify-content:center}
.mp-back__chev{display:grid;place-items:center;line-height:0}
.mp-back__sr{position:absolute;width:1px;height:1px;overflow:hidden;
 clip:rect(0 0 0 0);white-space:nowrap}
.mp-kicker{font:800 12px "Barlow Condensed",sans-serif;
 letter-spacing:.14em;color:#A6E23A;text-transform:uppercase}
.mp-title{font:italic 800 34px/1.05 "Barlow Condensed",sans-serif;
 letter-spacing:.02em;text-transform:uppercase;margin:2px 0 0}
.mp-sub{color:#A9B2A2;font-size:15px;line-height:1.45;margin:0}
.mp-card{background:linear-gradient(180deg,#161F16,#0D120D);
 box-shadow:inset 0 1px 0 rgba(255,255,255,.06),0 10px 22px rgba(0,0,0,.42);
 border:1px solid #283528;border-radius:16px;padding:16px;
 display:flex;flex-direction:column;gap:10px}
.mp-card--lime{border-color:#5E8A1C;
 background:linear-gradient(180deg,#101A0C,#0D120D)}
.mp-row{display:flex;justify-content:space-between;gap:14px;
 align-items:baseline}
.mp-row+.mp-row{border-top:1px solid #1C261C;padding-top:10px}
.mp-label{color:#A9B2A2;font-size:14px}
.mp-value{font:800 17px "Barlow Condensed",sans-serif;
 letter-spacing:.03em;text-align:right}
.mp-value--lime{color:#C6FF5A}
.mp-value--gold{color:#F7D250}
.mp-btn{min-height:52px;border-radius:12px;border:1px solid #283528;
 background:#161f16;color:#EEF1E8;cursor:pointer;padding:10px 16px;
 font:800 17px "Barlow Condensed",sans-serif;letter-spacing:.07em;
 text-transform:uppercase;text-align:center}
.mp-btn--lime{background:linear-gradient(180deg,#D9FF8C,#C6FF5A 45%,#A6E23A);
 color:#070a07;border-color:#5E8A1C}
.mp-btn--danger{color:#FF9B8C;border-color:#5A2F2A}
.mp-btn[disabled]{opacity:.45;cursor:not-allowed}
.mp-btn--lime[disabled]{opacity:.35;filter:grayscale(.55)}/* Lane4: SOON spin must not look tappable-lime */
.mp-btn small{display:block;font:600 12px "Barlow",sans-serif;
 letter-spacing:0;text-transform:none;opacity:.85;margin-top:2px}
.mp-actions{display:flex;flex-direction:column;gap:10px}
.mp-tag{display:inline-block;align-self:flex-start;padding:3px 9px;
 border-radius:999px;border:1px solid #5E8A1C;color:#C6FF5A;
 font:800 11px "Barlow Condensed",sans-serif;letter-spacing:.12em}
.mp-tag--gold{border-color:#8A7428;color:#F7D250}
.mp-note{color:#A9B2A2;font-size:13px;line-height:1.5;margin:0}
.mp-status{min-height:1.2em;color:#F7D250;font-size:14px}
.mp-wheel{position:relative;width:min(300px,78vw);aspect-ratio:1;
 margin:0 auto}
.mp-wheel img{position:absolute;object-fit:contain}
.mp-wheel .mp-wheel-face{inset:4%;width:92%;height:92%}
.mp-wheel .mp-wheel-frame{inset:0;width:100%;height:100%}
.mp-bonus{display:flex;align-items:center;gap:14px}
.mp-bonus img{width:54px;height:44px;object-fit:contain;flex:none}
.mp-bonus .mp-bonus-words{flex:1;min-width:0;display:flex;
 flex-direction:column;gap:2px}
.mp-bonus .mp-bonus-title{font:800 19px "Barlow Condensed",sans-serif;
 letter-spacing:.04em;text-transform:uppercase}
.mp-bonus .mp-btn{min-height:44px;padding:8px 14px;flex:none}
.mp-hero{width:100%;border-radius:16px;border:1px solid #283528;
 object-fit:cover;aspect-ratio:16/10;background:#070a07}
.mp-seats{display:flex;align-items:center;justify-content:center;
 gap:18px;padding:8px 0;text-align:center}
.mp-seat{display:flex;flex-direction:column;align-items:center;gap:4px;
 font:800 15px "Barlow Condensed",sans-serif;letter-spacing:.05em;
 min-width:0}
.mp-seat .mp-seat-sub{font-size:11px;letter-spacing:.12em;color:#A9B2A2}
.mp-vs{font:800 22px "Barlow Condensed",sans-serif;color:#A9B2A2}
.mp-count{font:800 34px/1 "Barlow Condensed",sans-serif;color:#F7D250}
.mp-tips{display:flex;flex-direction:column;gap:8px}
.mp-tip{display:flex;gap:10px;align-items:baseline;font-size:15px}
.mp-tip b{color:#C6FF5A;font-family:"Barlow Condensed",sans-serif;
 letter-spacing:.05em;flex:none}
@media (orientation:landscape) and (max-height:560px){
 .mp-wrap{max-width:980px;padding:12px 18px 28px}
 .mp-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;
  align-items:start}
 .mp-title{font-size:26px}
 .mp-actions{flex-direction:row;flex-wrap:wrap}
 .mp-actions .mp-btn{flex:1 1 180px}
 .mp-wheel{width:min(240px,44vh)}
}
@media (min-width:1000px){
 .mp-wrap{max-width:880px;padding-top:34px}
 .mp-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;
  align-items:start}
 .mp-actions{flex-direction:row;flex-wrap:wrap}
 .mp-actions .mp-btn{flex:1 1 200px}
}
/* Step 247 practice page: level radio rows + fixed
   switches, mirroring the old popup's rows. */
.mp-robot{width:min(220px,60vw);aspect-ratio:1;object-fit:contain;
 margin:0 auto}
.mp-level{display:flex;align-items:center;gap:12px;width:100%;
 min-height:56px;padding:10px 14px;border-radius:12px;cursor:pointer;
 border:1px solid #283528;background:#161f16;color:#EEF1E8;
 text-align:left;box-sizing:border-box}
.mp-level--on{border-color:#5E8A1C;background:#16220F}
.mp-level-words{flex:1;min-width:0;display:flex;
 flex-direction:column;gap:2px}
.mp-level-name{font:800 19px "Barlow Condensed",sans-serif;
 letter-spacing:.04em;text-transform:uppercase}
.mp-level-dot{font-size:20px;flex:none}
.mp-switch{width:52px;height:30px;border-radius:999px;flex:none;
 border:1px solid #5E8A1C;background:#2A4413;position:relative;
 cursor:not-allowed;padding:0}
.mp-switch::after{content:"";position:absolute;top:3px;right:3px;
 width:22px;height:22px;border-radius:50%;background:#C6FF5A}
.mp-switch[disabled]{opacity:.75}
/* Splash (34/35): full-bleed branding art, wordmark, connect
   line, 18+ footer. Sits above every view until hidden. */
.mp-splash{position:fixed;inset:0;z-index:200;background:#070a07;
 color:#EEF1E8;font-family:"Barlow",system-ui,sans-serif;
 display:flex;flex-direction:column;align-items:center;
 justify-content:center;gap:14px;text-align:center;
 padding:24px;box-sizing:border-box;transition:opacity .25s}
.mp-splash--hide{opacity:0;pointer-events:none}
/* Step 235 (F2): one <picture> - the browser fetches only
   the orientation that matches, instead of both <img>s
   with one display:none (which still downloads). */
.mp-splash__bg{position:absolute;inset:0;display:block}
.mp-splash__bg img{width:100%;height:100%;display:block;
 object-fit:cover;opacity:.88}/* Step421A1: design-bright art (was .55, visibly darker) */
/* Step 353 batch 2 (FinalSplashP/L): wordmark at the
   design top (P y96 66px, L x44 y123 72px), tag under
   it, progress bar + connecting + legal at the design
   foot. Absolute so the ball art stays centred. */
.mp-splash__logo{position:absolute;top:96px;left:50%;
 transform:translateX(-50%);max-width:min(280px,72vw);
 max-height:90px;object-fit:contain}
.mp-splash__word{position:absolute;top:96px;left:0;right:0;
 text-shadow:0 2px 18px rgba(0,0,0,.85);
 font:italic 800 66px/.9 "Barlow Condensed",sans-serif;
 letter-spacing:.01em}
.mp-splash__word span{color:#C6FF5A}
.mp-splash__tag{position:absolute;top:161px;left:0;right:0;
 font:700 13px "Barlow",sans-serif;letter-spacing:.32em;
 color:#D7DDD0;text-indent:.32em}
.mp-splash__bar{position:absolute;left:50%;
 transform:translateX(-50%);bottom:89px;width:220px;
 height:6px;border-radius:3px;overflow:hidden;
 background:rgba(237,239,232,.18)}
.mp-splash__bar-fill{display:block;height:100%;width:62%;
 border-radius:3px;background:#C6FF5A;
 animation:mp-splash-fill 2.2s cubic-bezier(.2,.8,.2,1)}
@keyframes mp-splash-fill{from{width:8%}to{width:62%}}
.mp-splash__connect{position:absolute;left:0;right:0;
 bottom:67px;text-shadow:0 1px 10px rgba(0,0,0,.9);
 color:#D7DDD0;font-size:12px}
/* Step412 FinalOffline: message + TRY AGAIN 180x46 lime. */
.mp-splash__offline{position:absolute;left:16px;right:16px;
 bottom:188px;color:#EEF1E8;font:700 17px "Barlow",sans-serif;
 text-shadow:0 1px 10px rgba(0,0,0,.9)}
.mp-splash__offline-note{position:absolute;left:16px;right:16px;
 bottom:146px;color:#D7DDD0;font:600 13.5px/1.45 "Barlow",sans-serif;
 text-shadow:0 1px 10px rgba(0,0,0,.9)}
.mp-splash__retry{position:absolute;left:50%;bottom:89px;
 transform:translateX(-50%);width:180px;height:46px;border:0;
 border-radius:13px;cursor:pointer;color:#0B0F05;
 font:800 15px "Barlow",sans-serif;letter-spacing:.04em;
 background:linear-gradient(180deg,#D8FF8A,#C6FF5A 55%,#9BE22D);
 box-shadow:0 10px 24px rgba(198,255,90,.28)}
.mp-splash__retry:active{transform:translateX(-50%) scale(.96)}
.mp-splash__legal{position:absolute;left:16px;right:16px;
 bottom:calc(34px + env(safe-area-inset-bottom));
 color:#A9B2A2;font-size:11px;line-height:1.4}
@media (orientation:landscape) and (max-height:560px){
 .mp-splash{align-items:flex-start;text-align:left}
 .mp-splash__logo{top:110px;left:44px;transform:none}
 .mp-splash__word{top:123px;left:44px;right:auto;
  font-size:72px}
 .mp-splash__tag{top:194px;left:44px;right:auto;
  text-indent:0}
 .mp-splash__bar{left:44px;transform:none;bottom:auto;
  top:240px}
 .mp-splash__connect{left:44px;right:auto;bottom:auto;
  top:253px}
 .mp-splash__legal{left:44px;right:auto;bottom:20px;
  text-align:left}
 /* Step421F1: heading, explainer and TRY AGAIN share the
    logo's left edge (44px), never centred/clipped. */
 .mp-splash__offline{left:44px;right:auto;bottom:auto;
  top:232px;text-align:left}
 .mp-splash__offline-note{left:44px;right:auto;bottom:auto;
  top:260px;width:min(430px,calc(100vw - 88px));text-align:left}
 .mp-splash__retry{left:44px;bottom:auto;top:312px;
  transform:none}
 .mp-splash__retry:active{transform:scale(.96)}
}
@media (prefers-reduced-motion:reduce){
 .mp-splash__bar-fill{animation:none}}
/* Step 230 L1: splash spinner/fade honour reduced motion
   (venue swipe already did; this sheet had no block). */

/* Step 328 batch D: landscape/wide two-column layouts in
   the Final L artboards' shape (rounded green cards,
   lime #C6FF5A). Portrait rules above are untouched. */
.mp-seat-ava{width:64px;height:64px;border-radius:50%;
 display:grid;place-items:center;font:800 24px
 "Barlow Condensed",sans-serif;color:#EEF1E8;
 background:radial-gradient(circle at 35% 30%,#2b3a22,#0d120d 72%);
 border:2px solid rgba(198,255,90,.55)}
.mp-count{text-align:center}
@media (orientation:landscape) and (max-height:560px),
       (min-width:1000px){
 .mp-wrap{max-width:1120px}
 .mp-card{border-radius:18px;
  background:linear-gradient(180deg,#20291a,#0d120d)}
 .mp-btn{border-radius:14px}
 .mp-grid--practice,.mp-grid--spin{display:grid;gap:14px;
  align-items:start}
 .mp-grid--practice{grid-template-columns:minmax(0,1fr)
   minmax(0,1.1fr);grid-template-areas:"hero levels"
   "hero start" "fixed online" "coach coach"}
 .mp-grid--practice>.mp-actions{display:contents}
 .mp-practice-hero{grid-area:hero}
 .mp-practice-levels{grid-area:levels}
 .mp-practice-fixed{grid-area:fixed}
 .mp-practice-online{grid-area:online}
 .mp-practice-start{grid-area:start}
 .mp-practice-coach{grid-area:coach}
 .mp-grid--spin{grid-template-columns:minmax(0,.95fr)
   minmax(0,1.05fr)}
 .mp-wrap:has(.mp-incoming-seats),
 .mp-wrap:has(.mp-first-hero){display:grid;gap:12px 16px;
  grid-template-columns:minmax(0,1fr) minmax(0,1.1fr);
  align-content:start}
 .mp-wrap:has(.mp-incoming-seats)>.mp-head,
 .mp-wrap:has(.mp-incoming-seats)>.mp-sub,
 .mp-wrap:has(.mp-first-hero)>.mp-head,
 .mp-wrap:has(.mp-first-hero)>.mp-sub{grid-column:1/-1}
 .mp-incoming-seats{grid-column:1;grid-row:3/5;
  justify-content:center}
 .mp-incoming-money{grid-column:2;grid-row:3}
 .mp-incoming-status{grid-column:2;grid-row:4;margin:0}
 .mp-incoming-actions{grid-column:1/-1;flex-direction:row}
 .mp-incoming-actions .mp-btn{flex:1 1 0}
 .mp-count{font-size:48px}
 .mp-first-hero{grid-column:1;grid-row:3/5;height:100%;
  min-height:220px;aspect-ratio:auto}
 .mp-first-seats{grid-column:2;grid-row:3}
 .mp-first-tips{grid-column:2;grid-row:4}
 .mp-first-actions{grid-column:1/-1;flex-direction:row}
 .mp-first-actions .mp-btn{flex:1 1 0}
}
@media (orientation:landscape) and (max-height:560px){
 .mp-wrap{max-width:1060px;padding:8px 16px 76px;gap:8px}
 .mp-title{font-size:24px}
 .mp-sub{font-size:13px;margin-top:-4px}
 .mp-head{gap:10px}
 .mp-back{min-height:40px}
 .mp-card{padding:12px;gap:8px}
 .mp-robot{width:min(190px,40vh)}
 .mp-practice-hero .mp-note{font-size:12px}
 .mp-level{min-height:42px;padding:5px 12px;border-radius:14px}
 .mp-level-name{font-size:17px}
 .mp-level .mp-note{font-size:12px}
 .mp-practice-levels{gap:6px}
 .mp-practice-levels .mp-actions{gap:6px}
 .mp-practice-note{display:none}
 .mp-practice-start{min-height:48px;font-size:19px}
 .mp-wheel{width:min(168px,42vh)}
 .mp-spin-sub{display:none}
 .mp-grid--spin .mp-actions{gap:8px}
 .mp-bonus{gap:10px}
 .mp-bonus img{width:42px;height:36px}
 .mp-bonus .mp-bonus-title{font-size:17px}
 .mp-bonus .mp-btn{min-height:42px}
 .mp-first-hero{min-height:0}
 .mp-seat-ava{width:52px;height:52px;font-size:20px}
 .mp-count{font-size:38px}
 /* Compact head + 2x2 levels so levels+START (Practice)
    and hourly/win-box/odds (Spin) sit above the tab bar
    at 844x390; secondary rows scroll below. */
 .mp-wrap:has(.mp-grid--practice)>.mp-sub,
 .mp-wrap:has(.mp-grid--spin)>.mp-sub{display:none}
 .mp-practice-levels .mp-actions{display:grid;
  grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:6px}
 .mp-level{min-height:52px}
 .mp-robot{width:min(112px,30vh)}
 .mp-practice-hero .mp-note{display:none}
 .mp-wheel{width:min(118px,32vh)}
 .mp-bonus-words{min-width:0}
 .mp-bonus .mp-bonus-title{white-space:nowrap;font-size:16px}
 .mp-bonus .mp-note{white-space:nowrap;overflow:hidden;
  text-overflow:ellipsis}
 .mp-bonus .mp-btn{padding:8px 10px;font-size:14px;max-width:44%}
 .mp-level{min-height:46px;padding:4px 10px}
 .mp-level .mp-note{font-size:11px;line-height:1.25}
 .mp-practice-hero{padding:8px;gap:4px}
 .mp-grid--spin .mp-card{padding:10px;gap:6px}
 .mp-grid--spin .mp-btn{min-height:44px}
 .mp-level .mp-note{white-space:nowrap;overflow:hidden;
  text-overflow:ellipsis}
 .mp-level-words{min-width:0}
 .mp-level{min-height:44px}
 .mp-practice-levels{padding:10px;gap:6px}
 .mp-practice-levels .mp-level{min-width:0}
 .mp-wrap:has(.mp-first-hero)>.mp-sub{display:none}
 .mp-first-seats .mp-note{display:none}
 .mp-incoming-money .mp-note{display:none}
 .mp-incoming-money .mp-row{padding:3px 0}
 .mp-incoming-money,.mp-incoming-seats{padding:10px}
 .mp-incoming-seats .mp-seat-ava{width:44px;height:44px;
  font-size:18px}
 .mp-incoming-actions .mp-btn{min-height:46px}
}
@media (min-width:1000px){
 .mp-wrap{padding-top:26px}
 .mp-title{font-size:34px}
 .mp-wheel{width:min(320px,44vh)}
 .mp-robot{width:min(280px,52vh)}
 .mp-level{min-height:58px}
}

/* Step338 Home/play: entrance/press motion, design head,
   spin wheel uncarded, practice hero/levels/start. */
.mp-wrap>*{animation:mp-rise .45s cubic-bezier(.2,.8,.2,1) backwards}
.mp-wrap>*:nth-child(2){animation-delay:.05s}
.mp-wrap>*:nth-child(3){animation-delay:.1s}
@keyframes mp-rise{from{opacity:0;transform:translateY(10px)}}
.mp-btn,.mp-level,.mp-back{transition:transform .16s cubic-bezier(.3,1.6,.5,1)}
.mp-btn:active,.mp-level:active,.mp-back:active{transform:scale(.96);transition-duration:.06s}
.mp-card.mp-spin-hero{background:none;border:0;padding:0;align-items:center;text-align:center}
.mp-spin-hero .mp-wheel{width:min(248px,64vw)}
.mp-spin-headline{font:italic 800 28px/1.05 "Barlow Condensed",sans-serif;text-transform:uppercase}
.mp-spin-hero .mp-btn{width:100%;min-height:54px;border-radius:14px;font-size:22px}
.mp-odds-head{display:flex;justify-content:space-between;align-items:center;gap:12px}
/* Step441D: Fair play link was 28px tall */
.mp-odds-link{background:none;border:0;color:#C6FF5A;cursor:pointer;
 font:800 13px "Barlow",sans-serif;padding:6px 0;min-height:40px;display:inline-flex;align-items:center}
.mp-practice-hero{display:grid;grid-template-columns:minmax(0,1fr) auto;
 align-items:center;gap:8px;border-radius:18px}
.mp-practice-hero .mp-robot{width:min(168px,42vw);margin:0}
.mp-practice-words{display:flex;flex-direction:column;gap:8px;min-width:0}
.mp-practice-vs{font:italic 800 40px/.95 "Barlow Condensed",sans-serif;text-transform:uppercase}
.mp-tag--lime{background:#C6FF5A;color:#070a07;border-color:#C6FF5A;border-radius:3px;transform:skewX(-8deg)}
.mp-level-bars{display:flex;align-items:flex-end;gap:3px;flex:none;width:26px}
.mp-level-bars i{display:block;width:6px;border-radius:2px;background:#3A4A3A}
.mp-level-bars i:nth-child(1){height:8px}.mp-level-bars i:nth-child(2){height:14px}.mp-level-bars i:nth-child(3){height:20px}
.mp-level-bars i.on{background:#C6FF5A}
.mp-level-dot{width:22px;height:22px;border:2px solid #F7D250;border-radius:50%;
 display:grid;place-items:center;font-size:11px;color:#C6FF5A;box-sizing:border-box}
.mp-level--on .mp-level-dot{border-color:#C6FF5A}
.mp-practice-levels{background:none;border:0;padding:0}
.mp-practice-levels>.mp-kicker{text-align:center;color:#EEF1E8;font-size:20px;font-style:italic}
.mp-practice-start{position:sticky;bottom:14px;z-index:3;min-height:56px;
 border-radius:14px;font-size:22px;box-shadow:0 4px 0 #5E8A1C,0 12px 20px rgba(198,255,90,.14)}
@media (orientation:landscape) and (max-height:560px){
 .mp-back{width:42px;height:42px;min-height:42px}
 .mp-title{font-size:28px}
 .mp-spin-hero .mp-wheel{width:min(190px,48vh)}
 .mp-practice-hero .mp-robot{width:min(150px,38vh)}
 .mp-practice-vs{font-size:32px}
 .mp-practice-start{position:static}
}
@media (prefers-reduced-motion:reduce){
 .mp-splash{transition:none}
 .mp-splash__spin{animation:none}
 .mp-wrap>*,.mp-btn,.mp-level,.mp-back{animation:none!important;transition:none!important}
}

/* Step 339 Social (FinalIncomingP/L): DECLINE left /
   ACCEPT wide right on one row (was stacked, decline
   under the dock); big gold countdown; round seats. */
.mp-incoming-actions{flex-direction:row}
.mp-incoming-actions .mp-btn{flex:1 1 0}
.mp-incoming-actions .mp-btn--lime{flex:1.8 1 0;order:2}
.mp-incoming-actions .mp-btn--danger{order:1}
.mp-count{font-size:52px;text-align:center}
.mp-seat-ava{border-radius:50%}
/* Step385B: Practice P sticky START overlapped toggles at
   first paint - reserve scroll room so Shot clock/Long aim
   clear it; level sub in condensed italic per design. */
.mp-wrap:has(.mp-grid--practice){padding-bottom:110px;
 scroll-padding-bottom:96px}
.mp-level .mp-note{font-family:"Barlow Condensed",sans-serif;
 font-style:italic;font-weight:700}
.mp-level-name{font-style:italic}
/* Step385B Spin wide: stack bonus cards full column width
   (was squeezed 59px word column), hero centred column,
   wrap capped/centred, no top-third scatter. */
@media (min-width:1000px){
 .mp-wrap:has(.mp-grid--spin){max-width:1080px;
  padding-top:44px;width:100%}
 .mp-page:has(.mp-grid--spin){display:flex;
  flex-direction:column;justify-content:center}
 .mp-grid--spin{grid-template-columns:420px minmax(0,1fr);
  align-items:start}
 .mp-spin-hero{flex-direction:column;flex-wrap:nowrap;
  align-items:center;text-align:center}
 .mp-spin-hero .mp-wheel{width:300px;height:300px}
 .mp-grid--spin>.mp-actions{flex-direction:column;
  flex-wrap:nowrap}
 .mp-grid--spin .mp-bonus-words{min-width:180px}
 .mp-grid--spin .mp-bonus .mp-note{white-space:normal}
 .mp-grid--spin .mp-card{padding:14px 16px}
}
/* Step385B Spin/Goals slice/odds clear of tab dock. */
.mp-wrap:has(.mp-grid--spin){padding-bottom:110px;
 scroll-padding-bottom:96px}
@media (prefers-reduced-motion:reduce){.mp-page *{animation:none!important;transition:none!important}}

/* Step 353 batch 2 (FinalSpinP/L, FinalPracticeP/L):
   design title/back slots, below-wheel bonus/odds rows at
   design pitch, practice level rows at design height.
   SOON/MODEL+PRO honesty unchanged; no odds invented. */
.mp-wrap:has(.mp-grid--spin){padding-top:0;gap:8px}
.mp-wrap:has(.mp-grid--spin)>.mp-head{margin-top:3px}
.mp-wrap:has(.mp-grid--spin)>.mp-sub{display:none}
.mp-wrap:has(.mp-grid--spin) .mp-title{font-size:30px;
 text-transform:none;margin:0}
.mp-spin-hero{flex-direction:row;flex-wrap:wrap;
 justify-content:center;align-items:center;gap:6px 10px}
.mp-spin-hero .mp-wheel{flex:none;width:232px;height:232px}
.mp-spin-headline{font-size:26px}
.mp-spin-hero .mp-tag{align-self:center}
.mp-spin-sub{flex:0 0 100%;font-size:12.5px;line-height:1.35;
 text-align:center}
.mp-spin-hero .mp-btn{flex:0 0 100%;min-height:54px;
 font-size:26px}
.mp-spin-hero .mp-btn small{display:none}
.mp-grid--spin .mp-actions{gap:8px}
.mp-grid--spin .mp-card{padding:7px 12px}
.mp-grid--spin .mp-bonus{gap:10px}
.mp-grid--spin .mp-bonus img{width:64px;height:50px}
.mp-grid--spin .mp-bonus .mp-bonus-title{font-size:20px;white-space:nowrap}
.mp-grid--spin .mp-bonus .mp-note{font-size:14.5px}
.mp-grid--spin .mp-bonus .mp-btn{min-height:44px;
 font-size:18px}
.mp-odds-head .mp-kicker{font-size:11px;color:#A9B2A2}
.mp-odds-link{font-size:12.5px}
.mp-wrap:has(.mp-grid--practice){padding-top:14px;gap:10px}
.mp-wrap:has(.mp-grid--practice) .mp-title{font-size:30px;
 text-transform:none;margin:0}
.mp-practice-hero{padding:16px}
.mp-practice-words{gap:8px}
.mp-practice-words .mp-kicker{font-size:11px;color:#A9B2A2}
.mp-practice-vs{font-size:42px}
.mp-practice-words .mp-tag{font-size:15px;padding:4px 9px}
.mp-practice-words .mp-note{font-size:12px;line-height:1.35;
 max-width:172px}
.mp-practice-words .mp-note:nth-child(4){font-size:16px;
 font-weight:700;color:#EEF1E8}
.mp-practice-levels>.mp-kicker{font-size:24px}
.mp-practice-levels .mp-actions{gap:8px}
.mp-level{min-height:62px;padding:6px 14px;border-radius:16px}
.mp-level-name{font-size:22px;line-height:1.05}
.mp-level .mp-note{font-size:14px;font-weight:700;line-height:1.2}
.mp-practice-note{font-size:12.5px}
.mp-practice-start{min-height:56px;font-size:25px}
@media (orientation:landscape) and (max-height:560px){
 .mp-wrap:has(.mp-grid--spin){display:grid;
  grid-template-columns:300px minmax(0,1fr);
  grid-template-rows:54px 68px auto auto auto;
  gap:6px 22px;padding:0 16px 64px;max-width:880px}
 .mp-wrap:has(.mp-grid--spin)>.mp-topbar{grid-column:1/-1;
  grid-row:1;margin:0 -16px}
 .mp-wrap:has(.mp-grid--spin)>.mp-head{grid-column:1;grid-row:2;
  margin-top:0}
 .mp-wrap:has(.mp-grid--spin) .mp-title{font-size:25px;
  text-transform:uppercase}
 .mp-grid--spin,.mp-spin-hero{display:contents}
 .mp-spin-hero .mp-wheel{grid-column:1;grid-row:3/7;
  width:236px;align-self:start}
 .mp-spin-headline{grid-column:2;grid-row:2;align-self:end;
  font-size:24px}
 .mp-spin-hero .mp-tag{grid-column:2;grid-row:2;
  justify-self:end;align-self:end}
 .mp-spin-sub{display:block;grid-column:2;grid-row:3;
  text-align:left;font-size:11.5px}
 .mp-spin-hero .mp-btn{grid-column:2;grid-row:4;
  min-height:48px;font-size:24px}
 .mp-grid--spin>.mp-actions{grid-column:2;grid-row:5;
  flex-direction:column;flex-wrap:nowrap;gap:7px}
 .mp-grid--spin .mp-card{padding:5px 12px}
 .mp-grid--spin .mp-bonus img{width:56px;height:44px}
 .mp-grid--spin .mp-bonus .mp-bonus-title{font-size:18px}
 .mp-grid--spin .mp-bonus .mp-note{font-size:13px}
 .mp-grid--spin .mp-bonus .mp-btn{min-height:40px;
  font-size:16px}
 .mp-wrap:has(.mp-grid--practice){padding:54px 12px 64px;
  max-width:880px;position:relative}
 .mp-wrap:has(.mp-grid--practice)>.mp-head{position:absolute;
  left:27px;top:29px;z-index:3;gap:8px}
 .mp-wrap:has(.mp-grid--practice) .mp-back{width:40px;
  height:40px;min-height:40px}
 .mp-wrap:has(.mp-grid--practice) .mp-title{font-size:18px;
  text-transform:uppercase}
 .mp-grid--practice{grid-template-columns:466px 330px;
  gap:8px 24px}
 .mp-practice-hero{min-height:278px;padding:16px 14px}
 .mp-practice-words{padding-top:14px}
 .mp-practice-words .mp-kicker{display:none}
 .mp-practice-vs{font-size:38px}
 .mp-practice-words .mp-tag{font-size:14px}
 .mp-practice-hero .mp-robot{width:220px}
 .mp-practice-levels>.mp-kicker{font-size:21px}
 .mp-practice-levels .mp-actions{display:flex;
  flex-direction:column;gap:6px}
 .mp-level{min-height:50px;padding:6px 12px}
 .mp-level-name{font-size:19px}
 .mp-level .mp-note{font-size:12.5px;white-space:normal}
 .mp-practice-start{min-height:48px;font-size:22px}
}


/* Step353 batch3 (FinalIncomingP/L, FinalWaitingP/L):
   countdown one line 72px P with "left to answer" below,
   trust check-lines, DECLINE 116 / ACCEPT 232 pinned
   above the fold P+L (L CTA was y373/390, below fold);
   Waiting hero/count/held-notified cards, cancel pinned.
   Labels 10-11px tracked. */
.mp-kicker{font-size:11px}
.mp-count{font-size:72px;line-height:1;white-space:nowrap}
.mp-count-sub{text-align:center;font-size:13px;color:#A9B2A2;margin-top:-4px}
.mp-trust{display:flex;flex-direction:column;gap:6px;margin-top:4px}
.mp-trust-line{display:flex;gap:8px;align-items:flex-start;margin:0;font-size:13px;line-height:1.4;color:#D8DCD2}
.mp-check{color:#C6FF5A;font-weight:800;flex:none}
.mp-incoming-actions{position:sticky;bottom:14px;z-index:3;gap:10px}
.mp-incoming-actions .mp-btn{min-height:54px}
.mp-incoming-actions .mp-btn--danger{flex:116 1 0}
.mp-incoming-actions .mp-btn--lime{flex:232 1 0}
.mp-wrap:has(.mp-incoming-seats){padding-bottom:24px}
.mp-waiting-hero{align-items:center;text-align:center;gap:6px;padding:20px 16px}
.mp-waiting-ava{width:72px;height:72px;border-radius:50%;display:grid;place-items:center;font:800 30px "Barlow Condensed",sans-serif;background:radial-gradient(circle at 35% 30%,#2b3a22,#0d120d 72%);border:2px solid rgba(198,255,90,.55)}
.mp-waiting-for{font-size:15px;color:#A9B2A2;margin-top:6px}
.mp-waiting-who{font:800 30px/1.1 "Barlow Condensed",sans-serif}
.mp-waiting-count{font-size:64px}
.mp-waiting-sub{font-size:13px;color:#A9B2A2}
.mp-waiting-row{display:flex;gap:10px;align-items:flex-start;padding:6px 0}
.mp-waiting-row+.mp-waiting-row{border-top:1px solid #1C261C}
.mp-waiting-words{display:flex;flex-direction:column;gap:2px;font-size:15px}
.mp-waiting-words span{font-size:12.5px;color:#A9B2A2}
.mp-waiting-note b{font-size:14.5px}
.mp-waiting-actions{position:sticky;bottom:14px;z-index:3}
.mp-waiting-actions .mp-btn{min-height:54px;width:100%}
.mp-waiting-leave{text-align:center}
/* Step355A round2b */
.mp-card.mp-waiting-hero{background:none;border:0;box-shadow:none}
/* Step355A round2c */
.mp-wrap:has(>.mp-topbar) .mp-head::before{content:none!important}
@media (orientation:landscape) and (max-height:560px){
 .mp-waiting-hero{grid-row:3/6}
 .mp-waiting-ava{width:40px;height:40px;font-size:18px}
 .mp-waiting-for{margin-top:6px}
 .mp-waiting-who{font-size:24px}
 .mp-waiting-count{font-size:40px;margin-top:4px}
 .mp-waiting-sub{margin-top:4px}
 .mp-waiting-card{padding:8px 14px}
 .mp-waiting-note{padding:8px 14px;gap:2px}
 .mp-waiting-note .mp-note{font-size:12px;line-height:1.35}
}

@media (orientation:landscape) and (max-height:560px){
 .mp-wrap:has(.mp-waiting-hero){height:100dvh;box-sizing:border-box;
  grid-template-rows:auto auto minmax(0,1fr) auto auto}
 .mp-waiting-hero{grid-row:3}
 .mp-waiting-card{grid-row:3}
 .mp-waiting-note{grid-row:4}
 .mp-waiting-status{display:none}
 .mp-waiting-actions{grid-row:5}
 .mp-waiting-leave{grid-row:5}
 .mp-wrap:has(.mp-incoming-seats) .mp-trust{gap:4px;margin-top:6px}
 .mp-wrap:has(.mp-incoming-seats) .mp-trust-line{font-size:12px;line-height:1.3}
 .mp-incoming-actions{position:sticky;bottom:8px}
}

.mp-wrap:has(.mp-waiting-hero){padding-bottom:24px}
@media (orientation:landscape) and (max-height:560px){
 .mp-count{font-size:56px}
 .mp-waiting-count{font-size:48px}
 .mp-wrap:has(.mp-incoming-seats){grid-template-columns:minmax(0,1fr) minmax(0,1.1fr);gap:8px 16px;padding:10px 16px 12px}
 .mp-incoming-seats{grid-column:1;grid-row:2/5}
 .mp-incoming-money{grid-column:2;grid-row:2}
 .mp-incoming-money .mp-trust{display:flex}
 .mp-incoming-status{grid-column:2;grid-row:3}
 .mp-incoming-actions{grid-column:2;grid-row:4;position:static}
 .mp-incoming-actions .mp-btn{min-height:54px}
 .mp-wrap:has(.mp-waiting-hero){display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.1fr);gap:8px 16px;padding:10px 16px 12px;align-content:start}
 .mp-wrap:has(.mp-waiting-hero)>.mp-head{grid-column:1/-1}
 .mp-waiting-hero{grid-column:1;grid-row:2/5;padding:12px}
 .mp-waiting-ava{width:52px;height:52px;font-size:22px}
 .mp-waiting-card{grid-column:2;grid-row:2}
 .mp-waiting-note{grid-column:2;grid-row:3}
 .mp-waiting-status{grid-column:2;grid-row:4;margin:0}
 .mp-waiting-actions{grid-column:2;grid-row:5;position:static}
 .mp-waiting-leave{grid-column:1/-1}
}

@media (orientation:landscape) and (max-height:560px){
 .mp-wrap:has(.mp-incoming-seats) .mp-title{display:none}
 .mp-wrap:has(.mp-incoming-seats) .mp-head{gap:8px}
 .mp-incoming-seats .mp-seats{padding:2px 0;gap:12px}
 .mp-incoming-seats .mp-seat-ava{width:40px;height:40px;font-size:17px}
 .mp-wrap:has(.mp-incoming-seats) .mp-count{font-size:44px}
 .mp-incoming-money{gap:4px;padding:10px 14px}
 .mp-incoming-money .mp-row{padding:2px 0}
 .mp-incoming-money .mp-trust{gap:3px}
 .mp-incoming-money .mp-trust-line{font-size:12px;line-height:1.3}
 .mp-incoming-actions{position:sticky;bottom:8px}
}
/* Step353 batch7 FirstShot on-table overlay. */
.mp-first-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.mp-first-top{display:flex;align-items:center;gap:10px}
.mp-first-pill{background:#C6FF5A;color:#070a07;font:italic 800 14px/1 "Barlow Condensed",sans-serif;letter-spacing:.04em;padding:7px 12px;clip-path:polygon(7px 0,100% 0,calc(100% - 7px) 100%,0 100%)}
.mp-first-nousdt{color:#A9B2A2;font-size:13px;flex:1;min-width:0}
.mp-first-skip{min-height:40px!important;padding:6px 4px!important;border:0!important;background:none!important;color:#C6FF5A!important;font-size:14px!important;letter-spacing:0!important;text-transform:none!important}
.mp-first-vs{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 12px;border:1px solid #283528;border-radius:14px;background:#0D120D}
.mp-first-seat{display:flex;align-items:center;gap:9px;min-width:0}
.mp-first-seat .mp-seat-ava{width:40px;height:40px;border-radius:50%;display:grid;place-items:center;background:#16220F;border:2px solid #5E8A1C;font:800 16px "Barlow Condensed",sans-serif;flex:none}
.mp-first-seat-words{display:flex;flex-direction:column;min-width:0}
.mp-first-seat--cpu{text-align:right}
.mp-first-seat--cpu .mp-seat-sub{color:#C6FF5A}
.mp-first-stage{position:relative;border-radius:16px;overflow:hidden;border:1px solid #283528;background:#0B3D20;min-height:420px}
.mp-first-stage .mp-first-hero{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border:0;border-radius:0;aspect-ratio:auto}
.mp-first-hero--l{display:none}
.mp-first-callout{position:absolute;z-index:2;max-width:46%;padding:10px 12px;border-radius:12px;font:700 14px/1.3 Barlow,sans-serif}
.mp-first-callout--power{right:76px;top:34%;background:#C6FF5A;color:#0B0F05}
.mp-first-callout--aim{left:12px;bottom:13%;background:rgba(5,8,5,.88);color:#EEF1E8}
.mp-first-rail{position:absolute;z-index:2;right:8px;top:10px;bottom:10px;width:58px;display:flex;flex-direction:column;align-items:center;gap:7px}
.mp-first-rail-pill{padding:5px 6px;border:1px solid #283528;border-radius:9px;background:rgba(13,18,13,.9);color:#C6FF5A;font:800 10px/1.25 Barlow,sans-serif;text-align:center;letter-spacing:.06em}
.mp-first-spinball{width:44px;height:44px;border-radius:50%;background:radial-gradient(circle at 50% 50%,#D8412F 0 4px,#F5F2EA 5px);flex:none}
.mp-first-rail-lab{font:800 10px/1 Barlow,sans-serif;letter-spacing:.1em;color:#EEF1E8}
.mp-first-rail-lab--lime{color:#C6FF5A}
.mp-first-power{flex:1;width:22px;border:2px solid #C6FF5A;border-radius:12px;background:linear-gradient(180deg,rgba(198,255,90,.28),rgba(198,255,90,.04));position:relative}
.mp-first-power::before{content:"";position:absolute;top:8px;left:2px;right:2px;height:8px;border-radius:5px;background:#EEF1E8}
.mp-first-note{margin:0;padding:12px 14px;border:1px solid #283528;border-radius:14px;background:#0D120D;color:#D8DCD2;font-size:13.5px;line-height:1.45}
@media (orientation:landscape) and (max-height:560px){
 .mp-wrap:has(.mp-first-stage){display:flex;flex-direction:column;gap:8px;padding:8px 14px 76px}
 .mp-first-stage{min-height:120px;height:calc(100dvh - 256px)}
 .mp-first-hero--p{display:none}
 .mp-first-hero--l{display:block}
 .mp-first-actions .mp-btn{min-height:44px;padding:6px 12px}
 .mp-first-callout--power{right:84px;top:auto;bottom:12%}
 .mp-first-callout--aim{left:34%;bottom:38%}
 .mp-first-note{display:none}
}

/* Step355A playflow round2: design top bar (FinalWaiting/
   FinalIncoming chrome 390x71 P, 844x54 L) painted by the
   page itself - main3d hides CurrencyHud on these views,
   so before this the whole stack sat ~60px too high.
   Balance pill shows the real figure or an honest dash.
   Step391: pill/bell are buttons only when the view was
   handed a real destination (onWallet/onNotifications,
   the protoTopBar contract); without one they stay plain
   spans, never dead buttons. */
.mp-topbar{display:flex;align-items:center;gap:10px;
 min-height:71px;margin:0 -16px;padding:14px 16px 11px;
 box-sizing:border-box}
.mp-brand{font:italic 800 24px/1.2 "Barlow Condensed",sans-serif;
 letter-spacing:.02em;flex:none}
.mp-brand-x{color:#C6FF5A}
.mp-topbar .mp-topsp{flex:1 1 auto}
.mp-bal{display:flex;align-items:center;min-height:46px;height:46px;
 padding:0 15px;border:1px solid #5A4C16;border-radius:22px;
 background:#1A1608;color:#F7D250;font:700 15px/1 "Barlow",sans-serif;
 flex:none}
.mp-bell{width:46px;height:46px;flex:none;display:grid;place-items:center;
 border:1px solid #283528;border-radius:12px;background:rgba(237,239,232,.04);
 color:#EEF1E8;font-size:20px}
button.mp-bal,button.mp-bell{cursor:pointer}
button.mp-bal{font:700 15px/1 "Barlow",sans-serif}
.mp-wrap:has(>.mp-topbar){padding-top:0;gap:0;min-height:100dvh;
 box-sizing:border-box}
.mp-wrap:has(>.mp-topbar)>.mp-head{margin-top:14px}
.mp-wrap:has(>.mp-topbar) .mp-title{font-size:28px;line-height:1.21;
 text-transform:none;font-style:normal;font-weight:800;
 font-family:"Barlow",sans-serif;letter-spacing:0}
/* Waiting P to FinalWaitingP slots. */
.mp-waiting-hero{background:none;border:0;padding:0;margin-top:18px;gap:0}
.mp-waiting-for{margin-top:14px}
.mp-waiting-who{line-height:1.2}
.mp-waiting-count{margin-top:8px}
.mp-waiting-sub{margin-top:8px;text-transform:none}
.mp-waiting-card{margin-top:17px;padding:14px 16px;gap:0}
.mp-waiting-row{gap:28px;padding:5px 0}
.mp-waiting-note{margin-top:14px;padding:14px 16px;gap:6px}
.mp-waiting-actions{margin-top:auto;padding-top:18px}
.mp-waiting-leave{margin-top:8px;font-size:12.5px}
.mp-wrap:has(.mp-waiting-hero){padding-bottom:16px}
/* Incoming P to FinalIncomingP slots: kicker row, seats
   without card chrome, money rows pitch 31, trust lines
   plain below the card, CTA pinned at design y774. */
.mp-wrap:has(.mp-incoming-seats) .mp-title{display:none}
.mp-incoming-seats{background:none;border:0;padding:0;margin-top:20px;gap:0}
.mp-incoming-seats .mp-seats{padding:0;gap:26px}
.mp-incoming-seats .mp-seat-ava{width:64px;height:64px}
.mp-incoming-seats .mp-vs{font-size:30px}
.mp-wrap:has(.mp-incoming-seats) .mp-count{margin-top:14px}
.mp-incoming-money{margin-top:22px;padding:12px 15px;gap:0}
.mp-incoming-money .mp-row{padding:7px 0}
.mp-incoming-money .mp-row+.mp-row{padding-top:7px}
.mp-incoming-money .mp-label{font-size:14px}
.mp-incoming-money .mp-value{font-size:14px;font-family:"Barlow",sans-serif}
.mp-trust{margin-top:16px;gap:6px}
.mp-trust-line{line-height:1.54}
.mp-incoming-status{margin:6px 0 0}
.mp-incoming-actions{margin-top:auto;padding-top:16px}
.mp-wrap:has(.mp-incoming-seats){padding-bottom:16px}
@media (orientation:landscape) and (max-height:560px){
 .mp-topbar{min-height:54px;padding:4px 14px;margin:0 -16px}
 .mp-brand{font-size:23px}
 .mp-bal{min-height:44px;height:44px}
 .mp-bell{width:44px;height:44px}
 .mp-wrap:has(>.mp-topbar)>.mp-head{margin-top:0}
 .mp-wrap:has(>.mp-topbar) .mp-title{font-size:24px;line-height:1}
 .mp-wrap:has(>.mp-topbar) .mp-back{width:38px;height:38px;min-height:38px}
 /* Waiting L: hero left, card/note/cancel right, all
    above the fold (cancel was y427 in a 390 viewport). */
 .mp-wrap:has(.mp-waiting-hero){grid-template-rows:auto auto auto auto auto;
  padding:0 16px 10px;gap:6px 16px;min-height:0}
 .mp-wrap:has(.mp-waiting-hero)>.mp-topbar{grid-column:1/-1;grid-row:1}
 .mp-wrap:has(.mp-waiting-hero)>.mp-head{grid-column:1/-1;grid-row:2}
 .mp-waiting-hero{grid-row:3/7;margin-top:4px;gap:0}
 .mp-waiting-card{grid-column:2;grid-row:3;margin-top:0;padding:10px 14px}
 .mp-waiting-row{padding:3px 0;gap:16px}
 .mp-waiting-note{grid-column:2;grid-row:4;margin-top:0;padding:10px 14px}
 .mp-waiting-status{grid-column:2;grid-row:5}
 .mp-waiting-actions{grid-column:2;grid-row:6;margin-top:0;padding-top:0}
 .mp-waiting-actions .mp-btn{min-height:48px}
 .mp-waiting-leave{grid-column:1;grid-row:7;text-align:left}
 /* Incoming L: seats+count left, money+trust+CTA right
    (FinalIncomingL), CTA visible at y~326. */
 .mp-wrap:has(.mp-incoming-seats){display:grid;
  grid-template-columns:minmax(0,1fr) minmax(0,1.05fr);
  gap:4px 16px;padding:0 16px 10px;align-content:start;min-height:0}
 .mp-wrap:has(.mp-incoming-seats)>.mp-topbar{grid-column:1/-1;grid-row:1}
 .mp-wrap:has(.mp-incoming-seats)>.mp-head{grid-column:1;grid-row:2}
 .mp-incoming-seats{grid-column:1;grid-row:3;margin-top:6px}
 .mp-incoming-seats .mp-seat-ava{width:48px;height:48px}
 .mp-wrap:has(.mp-incoming-seats) .mp-count{font-size:56px;margin-top:8px}
 .mp-incoming-money{grid-column:2;grid-row:2/4;margin-top:0}
 .mp-wrap:has(.mp-incoming-seats)>.mp-trust{grid-column:2;grid-row:4;margin-top:8px}
 .mp-incoming-status{grid-column:2;grid-row:5}
 .mp-incoming-actions{grid-column:2;grid-row:6;margin-top:4px;padding-top:0}
}
@media (min-width:1000px){
 .mp-wrap:has(>.mp-topbar){max-width:880px}
}

/* Step357 pixel round3 (FinalWaiting/FinalIncoming):
   uppercase title, filled gold/lime discs, circled
   checks, sentence-case ratings, dark DECLINE left. */
.mp-wrap:has(>.mp-topbar) .mp-title{text-transform:uppercase;font-family:"Barlow Condensed",sans-serif;letter-spacing:.02em}
.mp-waiting-ava{background:radial-gradient(circle at 35% 30%,#ffe98a,#f7d250 70%);color:#0b0f05;border:2px solid rgba(255,255,255,.7)}
.mp-waiting-row .mp-check{width:26px;height:26px;flex:none;border:1.5px solid #c6ff5a;border-radius:50%;display:grid;place-items:center;font-size:13px;margin-top:2px}
.mp-waiting-sub{text-transform:none}
.mp-incoming-seats .mp-seat-ava{background:radial-gradient(circle at 35% 30%,#e4ff9a,#c6ff5a 72%);color:#0b0f05;border:2px solid rgba(255,255,255,.7)}
.mp-incoming-seats .mp-seat:last-child .mp-seat-ava{background:radial-gradient(circle at 35% 30%,#ffe98a,#f7d250 70%)}
.mp-incoming-seats .mp-seat-sub{text-transform:none;letter-spacing:0;font-size:12.5px}
.mp-incoming-actions .mp-btn--danger{order:-1;background:#161f16;border:1px solid #283528;color:#eef1e8}
.mp-bal{padding:0 8px 0 15px}
.mp-bal::after{content:"+";width:30px;height:30px;margin-left:8px;border:1.5px solid #8a7428;border-radius:50%;display:grid;place-items:center;color:#f7d250;font-size:18px}


/* Step358 pixel round4 (FinalWaiting/FinalIncoming):
   hear-back note compact (no TURN ON - no push backing),
   L right column fits fold: cancel + leave note under it
   in right column (was below fold / wrong column). */
.mp-waiting-note{padding:11px 16px}
.mp-waiting-note .mp-note{font-size:12.5px;line-height:1.35}
@media (orientation:landscape) and (max-height:560px){
 .mp-waiting-card{padding:8px 14px}
 .mp-waiting-row{padding:2px 0}
 .mp-waiting-words{font-size:13.5px;gap:1px}
 .mp-waiting-words span{font-size:11.5px}
 .mp-waiting-note{padding:8px 14px;gap:2px}
 .mp-waiting-status{display:none}
 .mp-waiting-actions .mp-btn{min-height:46px}
 .mp-waiting-leave{grid-column:2;grid-row:7;text-align:center;margin-top:2px}
 .mp-waiting-hero{padding:6px 12px}
}

/* Step421P0 Waiting TURN ON card (FinalWaiting): bell +
   words + real-permission button, one row both
   orientations; clock check gold like design. */
.mp-waiting-notify{flex-direction:row;align-items:center;gap:12px}
.mp-waiting-bell{flex:none;font-size:20px;color:#9fd8ff;display:grid;place-items:center}
.mp-waiting-notify-words{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
.mp-waiting-turnon{flex:none;min-height:44px;padding:0 16px;border-radius:12px;border:1px solid #283528;background:#161f16;color:#EEF1E8;font:800 14px/1 "Barlow Condensed",sans-serif;letter-spacing:.06em;cursor:pointer}
.mp-waiting-turnon[disabled]{opacity:.65;cursor:default}
.mp-waiting-row .mp-check--clock{border-color:#f7d250;color:#f7d250}
@media (orientation:landscape) and (max-height:560px){
 .mp-waiting-notify{gap:8px}
 .mp-waiting-bell{font-size:16px}
 .mp-waiting-turnon{min-height:44px;padding:0 12px}
}
/* Step385A play-flow (FinalIncoming/Waiting vs
   tokens): countdown/VS/who 800 (was 900), buttons
   r14 ls1.08 lime/dark token gradients+shadows,
   danger cancel gradient+border. Honest TURN ON
   absence kept. */
.mp-count,.mp-vs,.mp-waiting-who{font-weight:800}
.mp-btn{border-radius:14px;letter-spacing:1.08px}
.mp-btn--lime{background:linear-gradient(180deg,#D9FF8C 0%,#C6FF5A 45%,#A6E23A 100%);box-shadow:inset 0 1px 0 rgba(255,255,255,.6),0 4px 0 #5E8A1C,0 12px 20px rgba(198,255,90,.14);color:#070a07}
.mp-btn--danger{background:linear-gradient(180deg,#2A1512 0%,#190C0A 100%);border:1px solid #5A2F2A;color:#FF9B8C}
/* Step421B1: Incoming avatar art discs (protoAvatar). */
.mp-incoming-seats .mp-seat .avw{width:64px;height:64px;border-radius:50%;overflow:hidden;display:grid;place-items:center}
.mp-incoming-seats .mp-seat .av{width:100%;height:100%;display:grid;place-items:center;border-radius:50%;overflow:hidden}
@media (orientation:landscape) and (max-height:560px){
 .mp-incoming-seats .mp-seat .avw{width:48px;height:48px}
}


/* Step421A1 batch-A P1/P2: Practice fit + chrome, Spin
   info, FirstShot table/rails. */
.mp-info-btn{margin-left:auto;width:42px;height:42px;flex:none;
 border-radius:12px;border:1px solid #5E8A1C;background:#161f16;
 color:#C6FF5A;font:800 19px/1 Georgia,serif;font-style:italic;
 cursor:pointer;display:grid;place-items:center}
.mp-screen-practice .mp-topbar{display:none}
.mp-screen-practice .mp-wrap{padding:14px 16px 24px;gap:10px;
 min-height:0}
.mp-screen-practice .mp-head{margin-top:0}
.mp-screen-practice .mp-title{font:italic 800 30px/1.05
 "Barlow Condensed",sans-serif;text-transform:uppercase;
 letter-spacing:.02em}
.mp-screen-practice .mp-practice-hero{padding:14px}
.mp-screen-practice .mp-practice-hero .mp-robot{
 width:min(196px,46vw)}
.mp-screen-practice .mp-level{min-height:54px;padding:5px 14px}
.mp-screen-practice .mp-practice-levels .mp-actions{gap:7px}
.mp-screen-practice .mp-practice-fixed{padding:8px 14px;gap:2px}
.mp-screen-practice .mp-practice-fixed .mp-row{
 align-items:center;padding:5px 0}
.mp-screen-practice .mp-practice-start{position:static;
 min-height:54px}
.mp-screen-practice .mp-practice-online,
.mp-screen-practice .mp-practice-coach{min-height:46px}
.mp-screen-practice .mp-grid--practice .mp-actions{gap:8px}
@media (orientation:landscape) and (max-height:560px){
 .mp-screen-practice .mp-topbar{display:flex;min-height:50px;
  margin:0 -12px;padding:3px 14px}
 .mp-screen-practice .mp-wrap{display:block;max-width:980px;
  padding:0 12px 16px;min-height:0}
 .mp-screen-practice .mp-head{position:absolute;top:58px;
  left:26px;z-index:3;margin:0}
 .mp-screen-practice .mp-back{width:38px;height:38px;
  min-height:38px}
 .mp-screen-practice .mp-title{font-size:19px}
 .mp-grid--practice{display:grid;gap:10px 14px;
  grid-template-columns:minmax(0,1.05fr) minmax(0,1fr);
  grid-template-areas:"hero levels" "fixed start"
   "fixed online" "fixed coach"}
 .mp-grid--practice>.mp-actions{display:contents}
 .mp-practice-hero{grid-area:hero;min-height:0;padding:34px 14px 10px}
 .mp-practice-words{padding-top:0}
 .mp-practice-hero .mp-robot{width:min(172px,40vh)}
 .mp-practice-vs{font-size:34px}
 .mp-practice-levels{grid-area:levels}
 .mp-practice-levels>.mp-kicker{font-size:19px}
 .mp-practice-levels .mp-actions{display:flex;gap:5px}
 .mp-screen-practice .mp-level{min-height:41px;padding:3px 12px}
 .mp-screen-practice .mp-level-name{font-size:17px}
 .mp-screen-practice .mp-level .mp-note{font-size:11.5px;
  white-space:normal}
 .mp-practice-note{display:none}
 .mp-practice-fixed{grid-area:fixed}
 .mp-practice-start{grid-area:start;min-height:44px;
  font-size:21px}
 .mp-practice-online{grid-area:online;min-height:40px}
 .mp-practice-coach{grid-area:coach;min-height:38px}
}
/* FirstShot: table keeps its rails/aspect, controls sit
   OUTSIDE the table (design), EXIT left in landscape. */
.mp-screen-first .mp-wrap{max-width:560px;padding:12px 14px 18px;
 gap:10px;min-height:0}
.mp-first-board{display:grid;gap:10px;align-items:stretch;
 grid-template-columns:minmax(0,1fr) 62px}
.mp-first-stage{position:relative;border-radius:16px;
 overflow:hidden;border:1px solid #283528;background:#0B3D20;
 min-height:0;aspect-ratio:960/1767;max-height:calc(100dvh - 330px);
 margin:0 auto;width:100%}
.mp-first-stage .mp-first-hero{position:absolute;inset:0;
 width:100%;height:100%;object-fit:cover}
.mp-first-rail{position:static;width:auto;display:flex;
 flex-direction:column;align-items:center;gap:7px;
 padding:6px 0}
.mp-first-rail--left{display:none}
.mp-first-power{flex:1;width:22px;min-height:120px}
.mp-first-fine{width:34px;flex:1;min-height:64px;
 border:1px solid #283528;border-radius:10px;
 background:repeating-linear-gradient(180deg,#161f16 0 7px,
  #0D120D 7px 14px)}
.mp-first-exit{min-height:40px;padding:6px 10px;
 border-radius:10px;border:1px solid #5A2F2A;background:#160E0C;
 color:#FF9B8C;font:800 14px "Barlow Condensed",sans-serif;
 letter-spacing:.08em;cursor:pointer}
.mp-first-callout--power{right:12px;top:32%}
.mp-first-callout--aim{left:10px;bottom:16%}
.mp-screen-first .mp-first-actions{flex-direction:column}
.mp-screen-first .mp-first-actions .mp-btn{width:100%}
@media (orientation:landscape) and (max-height:560px){
 .mp-screen-first .mp-wrap{max-width:980px;
  padding:8px 14px 12px;gap:7px}
 .mp-first-board{grid-template-columns:64px minmax(0,1fr) 62px}
 .mp-first-rail--left{display:flex}
 .mp-first-rail--right .mp-first-spinball,
 .mp-first-rail--right .mp-first-spin-lab{display:none}
 .mp-first-stage{aspect-ratio:1767/960;
  max-height:calc(100dvh - 190px);width:auto;max-width:100%;
  height:calc(100dvh - 190px)}
 .mp-first-hero--p{display:none}
 .mp-first-hero--l{display:block}
 .mp-first-callout--power{right:14px;top:auto;bottom:12%}
 .mp-first-callout--aim{left:36%;bottom:40%}
 .mp-screen-first .mp-first-note{display:none}
 .mp-screen-first .mp-first-actions{flex-direction:row}
 .mp-screen-first .mp-first-actions .mp-btn{min-height:42px}
 .mp-first-vs{padding:5px 12px}
 .mp-first-seat .mp-seat-ava{width:34px;height:34px}
}

/* Step421A1 loop: Practice START+ONLINE above dock P+L,
   head clear of chrome, Spin L info right + card fit. */
.mp-screen-practice .mp-wrap{gap:8px;padding-top:10px}
.mp-screen-practice .mp-practice-hero{padding:10px 14px}
.mp-screen-practice .mp-practice-hero .mp-robot{
 width:min(150px,38vw);flex:none}
.mp-screen-practice .mp-practice-vs{font-size:36px}
.mp-screen-practice .mp-level{min-height:46px}
.mp-screen-practice .mp-practice-note{font-size:11.5px;
 line-height:1.3}
.mp-screen-practice .mp-practice-fixed .mp-row{padding:3px 0}
.mp-screen-practice .mp-practice-start{min-height:50px}
.mp-screen-practice .mp-practice-online{min-height:50px}
@media (orientation:landscape) and (max-height:560px){
 .mp-screen-practice .mp-topbar .mp-brand{display:none}
 .mp-screen-practice .mp-head{top:6px;left:14px}
 .mp-screen-practice .mp-practice-hero{padding:12px 14px 8px}
 .mp-screen-practice .mp-practice-hero .mp-robot{
  width:min(132px,32vh)}
 .mp-screen-practice .mp-level{min-height:37px}
 .mp-screen-practice .mp-practice-start{min-height:42px}
 .mp-screen-practice .mp-practice-online{min-height:42px}
 .mp-grid--practice{gap:7px 14px}
 .mp-screen-spin .mp-head{width:100%}
 .mp-screen-spin .mp-wrap{gap:6px}
 .mp-screen-spin .mp-spin-wheel{width:min(196px,48vh)}
 .mp-screen-spin .mp-btn{min-height:42px}
 .mp-screen-spin .mp-card{padding:8px 12px}
}

/* Step421A1 loop2: Practice fit, Spin L card fit. */
.mp-screen-practice .mp-practice-hero .mp-robot{
 width:min(126px,32vw)}
.mp-screen-practice .mp-level{padding:3px 14px;min-height:42px}
.mp-screen-practice .mp-level-name{font-size:19px}
.mp-screen-practice .mp-level .mp-note{font-size:12px}
@media (orientation:landscape) and (max-height:560px){
 .mp-screen-practice .mp-practice-hero .mp-robot{
  width:min(108px,26vh)}
 .mp-screen-practice .mp-level{min-height:34px;
  padding:2px 12px}
 .mp-screen-practice .mp-level-name{font-size:16px}
 .mp-screen-practice .mp-level .mp-note{font-size:11px}
 .mp-screen-practice .mp-practice-levels>.mp-kicker{
  font-size:16px}
 .mp-screen-practice .mp-practice-start{min-height:40px}
 .mp-screen-practice .mp-practice-online{min-height:40px}
 .mp-info-btn{margin-left:2px}
 .mp-grid--spin .mp-bonus img{width:44px;height:34px}
 .mp-grid--spin .mp-bonus .mp-btn{min-height:36px}
 .mp-spin-hero .mp-btn{min-height:42px}
 .mp-wrap:has(.mp-grid--spin){gap:4px 22px;
  grid-template-rows:50px 54px auto auto auto}
}

/* Step421A1 loop3: ONLINE + slices fully above dock L. */
@media (orientation:landscape) and (max-height:560px){
 .mp-screen-practice .mp-practice-online small{display:none}
 .mp-screen-practice .mp-practice-start small{display:none}
 .mp-screen-practice .mp-practice-fixed .mp-row{padding:2px 0}
 .mp-wrap:has(.mp-grid--spin){
  grid-template-rows:50px 40px auto auto auto}
 .mp-grid--spin .mp-bonus{padding:2px 10px}
 .mp-grid--spin .mp-bonus img{width:38px;height:28px}
 .mp-grid--spin .mp-bonus .mp-note{font-size:11.5px}
 .mp-grid--spin>.mp-actions{gap:5px}
}

/* Step421A1 loop4 */
@media (orientation:landscape) and (max-height:560px){
 .mp-screen-practice .mp-practice-fixed .mp-note{display:none}
 .mp-screen-practice .mp-practice-fixed{padding:6px 14px}
 .mp-grid--practice{gap:5px 14px}
 .mp-spin-headline{font-size:21px}
 .mp-spin-hero .mp-btn{min-height:38px;font-size:21px}
 .mp-grid--spin .mp-bonus .mp-bonus-title{font-size:16px}
 .mp-grid--spin .mp-bonus .mp-btn{min-height:32px}
 .mp-grid--spin .mp-card{padding:6px 12px}
}

/* Step421A1 loop5 */
@media (orientation:landscape) and (max-height:560px){
 .mp-screen-practice .mp-level{padding:1px 12px;min-height:32px}
 .mp-screen-practice .mp-level-name{font-size:15px}
 .mp-screen-practice .mp-practice-start,
 .mp-screen-practice .mp-practice-online{
  padding:5px 12px;font-size:19px;min-height:38px}
 .mp-grid--spin .mp-bonus .mp-note{display:none}
 .mp-grid--spin .mp-bonus{padding:4px 10px}
}

/* Step421A1 loop6 spin L */
@media (orientation:landscape) and (max-height:560px){
 .mp-wrap:has(.mp-grid--spin){
  grid-template-rows:48px 34px auto auto auto;gap:3px 22px}
 .mp-spin-hero .mp-btn{min-height:34px}
 .mp-grid--spin .mp-bonus img{width:34px;height:24px}
 .mp-grid--spin .mp-bonus .mp-btn{min-height:30px}
 .mp-grid--spin .mp-card{padding:5px 12px}
}
/* Step425B (FinalWaitingL): right column compact so the
   leave note sits inside the 390px fold, not clipped. */
@media (orientation:landscape) and (max-height:560px){
 .mp-wrap:has(.mp-waiting-hero){padding:6px 16px 8px;gap:5px 16px}
 .mp-waiting-card{padding:6px 14px}
 .mp-waiting-note{padding:6px 14px}
 .mp-waiting-actions .mp-btn{min-height:44px}
 .mp-waiting-leave{margin-top:0;font-size:11.5px;line-height:1.3}
 .mp-waiting-hero{padding:2px 12px}
 .mp-waiting-count{font-size:36px;margin-top:2px}
 .mp-waiting-ava{width:44px;height:44px;font-size:19px}
}

/* Step460G FINAL ratio rule: PC/desktop-site mp pages
   (Practice/Daily Spin/etc) are landscape ratio
   full-width - wrap spans the viewport with a scaled
   inset (was max-width 880/1120 centred, side void at
   1600/1920, desktop-site 980). Phone portrait /
   phone landscape follow device orientation. */
@media (min-width:900px){
 .mp-wrap{max-width:none;width:100%;
  padding-left:clamp(18px,3vw,48px);
  padding-right:clamp(18px,3vw,48px)}
 .mp-wrap:has(.mp-grid--practice),
 .mp-wrap:has(.mp-grid--spin){max-width:none}
}


@media (min-width:900px){
 .mp-grid--practice,.mp-grid--spin{display:grid;gap:14px;
  align-items:start;grid-template-columns:minmax(0,1fr)
  minmax(0,1.1fr)}
 .mp-grid--practice{grid-template-areas:"hero levels"
  "hero start" "fixed online" "coach coach"}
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

export class BasePage {

    constructor(options = {}) {
        this.doc = options.document ||
            (typeof document !== "undefined" ? document : null);
        this.onBack = options.onBack || null;
        this.options = options;
        // Step425A: balance is demo until BOTH money rails
        // open (same contract as Login/Home); default demo.
        this.moneyRails = null;
        this.element = null;
        if (this.doc) {
            ensureStyle(this.doc);
            this.element = this._el("div", "mp-page");
            this.wrap = this._el("div", "mp-wrap");
            this.element.appendChild(this.wrap);
        }
    }

    _el(tag, className, text) {
        const node = this.doc.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    _img(slot, className) {
        const url = slotUrl(slot);
        if (!url) return null;
        const img = this._el("img", className);
        img.setAttribute?.("src", url);
        img.setAttribute?.("alt", "");
        // Step 235 (F2): popup art is never first paint.
        img.setAttribute?.("loading", "lazy");
        img.setAttribute?.("decoding", "async");
        img.setAttribute?.("data-brand-slot", slot);
        img.onerror = () => { img.style.display = "none"; };
        return img;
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
        const next = rails && typeof rails === "object"
            ? { depositsEnabled: rails.depositsEnabled === true,
                payoutsEnabled: rails.payoutsEnabled === true }
            : null;
        // Step452A: same-value re-read must not rebuild
        // the page under the player (waiting/incoming).
        const same = JSON.stringify(next) ===
            JSON.stringify(this.moneyRails || null);
        this.moneyRails = next;
        if (!same && typeof this._render === "function") {
            this._render();
        }
        return this._moneyLive();
    }

    /** Pill label: "Demo 42 USDT" while money is OFF. */
    _balLabel(balanceText) {
        if (!balanceText) return "USDT \u00b7 SOON";
        return this._moneyLive() || /^demo\b/i.test(balanceText)
            ? balanceText : `Demo ${balanceText}`;
    }

    _topbar(balanceText, handlers = {}) {
        const { onWallet = null,
            onNotifications = null } = handlers || {};
        const bar = this._el("div", "mp-topbar");
        const brand = this._el("span", "mp-brand");
        brand.setAttribute?.("aria-hidden", "true");
        brand.append(this._el("span", null, "8BALL"),
            this._el("span", "mp-brand-x", "X"));
        // Step391: the pill is the wallet door only when a
        // real onWallet was handed in (protoTopBar
        // contract); otherwise a plain balance span.
        const bal = this._el(
            typeof onWallet === "function"
                ? "button" : "span", "mp-bal",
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
                ? "button" : "span", "mp-bell");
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
        bar.append(brand, this._el("span", "mp-topsp"),
            bal, bell);
        this.wrap.appendChild(bar);
        return bar;
    }

    _head(kicker, title, sub, opts = {}) {
        const head = this._el("div", "mp-head");
        const back = this._el("button", "mp-back");
        // Step421B1: pages whose design has no back chip
        // (Incoming - DECLINE is the exit) can omit it.
        if (opts && opts.back === false) {
            back.style.display = "none";
        }
        // Step425A: SVG chevron - the "‹" glyph renders
        // tiny/clipped in Barlow Condensed (design chip
        // carries a full-height chevron, cf. protoPage bk).
        const chev = this._el("span", "mp-back__chev");
        chev.setAttribute?.("aria-hidden", "true");
        try {
            chev.innerHTML = "<svg width=\"22\" height=\"22\" " +
                "viewBox=\"0 0 24 24\" fill=\"none\" " +
                "stroke=\"currentColor\" stroke-width=\"2.4\" " +
                "stroke-linecap=\"round\" stroke-linejoin=\"round\">" +
                "<path d=\"M14.5 5.5 8 12l6.5 6.5\"/></svg>";
        } catch { chev.textContent = "‹"; }
        back.append(chev,
            this._el("span", "mp-back__sr", "Back"));
        back.setAttribute?.("aria-label", "Back");
        back.type = "button";
        back.setAttribute?.("data-focus-key", "__back");
        back.addEventListener("click", () => {
            if (typeof this.onBack === "function") this.onBack();
        });
        this.backButton = back;
        const words = this._el("div");
        if (kicker) {
            words.appendChild(
                this._el("div", "mp-kicker", kicker));
        }
        words.appendChild(this._el("h1", "mp-title", title));
        head.append(back, words);
        this.wrap.appendChild(head);
        if (sub) {
            this.wrap.appendChild(this._el("p", "mp-sub", sub));
        }
    }

    _card(cls) {
        return this._el("div", `mp-card${cls ? ` ${cls}` : ""}`);
    }

    _row(label, value, valueCls) {
        const row = this._el("div", "mp-row");
        row.append(
            this._el("span", "mp-label", label),
            this._el("span",
                `mp-value${valueCls ? ` ${valueCls}` : ""}`,
                value));
        return row;
    }

    _button(label, cls, onClick, small) {
        const button = this._el("button",
            `mp-btn${cls ? ` ${cls}` : ""}`);
        button.type = "button";
        button.setAttribute?.("data-focus-key", String(label));
        button.appendChild(this._el("span", null, label));
        if (small) {
            button.appendChild(this._el("small", null, small));
        }
        if (typeof onClick === "function") {
            button.addEventListener("click", onClick);
        }
        return button;
    }

    /**
     * Step 230 M1: a full re-render must not destroy
     * keyboard focus. These pages re-render asynchronously
     * (wallet/profile resolve, accept/decline result,
     * expiry) after the user may already be tabbing, and
     * replaceChildren() dropped focus to <body> - worst on
     * Incoming Accept/Decline. _clear() records the focused
     * control's identity; _restoreFocus() (end of every
     * _render) refocuses its equivalent, or Back when the
     * equivalent is gone/disabled (acting, expired).
     */
    _clear() {
        const retained = this._pendingFocusKey || null;
        this._pendingFocusKey = null;
        const active = this.doc && this.doc.activeElement;
        if (active && this.wrap &&
            this._contains(this.wrap, active)) {
            this._pendingFocusKey =
                (typeof active.getAttribute === "function" &&
                    active.getAttribute("data-focus-key")) ||
                (typeof active.getAttribute === "function" &&
                    active.getAttribute("aria-label")) ||
                String(active.textContent || "").trim() ||
                String(active.className || "");
            // A retained key (control temporarily disabled
            // while acting) outranks the park fallback it
            // was left on, so focus returns to the
            // original control when it re-enables. Step452A:
            // the park node is tracked by identity - the
            // old "__back"-only rule lost the key when the
            // back chip was display:none (Incoming with
            // DECLINE offered) and focus parked elsewhere
            // or on <body> (real-browser probe P+L).
            if (retained && retained !== "__back" &&
                (this._pendingFocusKey === "__back" ||
                 active === this._parkedFocusNode)) {
                this._pendingFocusKey = retained;
            }
            this._parkedFocusNode = null;
        } else if (retained) {
            // Step452A: focus fell to <body> (park target
            // was hidden/disabled); the retained key is
            // still owed to the re-enabling render.
            this._pendingFocusKey = retained;
        }
        if (this.wrap) this.wrap.replaceChildren();
    }

    _contains(root, node) {
        if (!root || !node) return false;
        if (root === node) return true;
        if (typeof root.contains === "function") {
            try { return root.contains(node); } catch { /* fall through */ }
        }
        for (const child of root.children || []) {
            if (this._contains(child, node)) return true;
        }
        return false;
    }

    _restoreFocus() {
        const key = this._pendingFocusKey;
        this._pendingFocusKey = null;
        if (!key || !this.wrap) return;
        const candidates = [];
        const walk = (node) => {
            if (!node || typeof node !== "object") return;
            const tag = String(node.tagName || "").toUpperCase();
            if (tag === "BUTTON" || tag === "A" ||
                tag === "INPUT" || tag === "SELECT" ||
                tag === "TEXTAREA" ||
                (typeof node.getAttribute === "function" &&
                    node.getAttribute("tabindex") !== null)) {
                candidates.push(node);
            }
            for (const child of node.children || []) walk(child);
        };
        walk(this.wrap);
        const keyOf = (node) =>
            (typeof node.getAttribute === "function" &&
                (node.getAttribute("data-focus-key") ||
                    node.getAttribute("aria-label"))) ||
            String(node.textContent || "").trim() ||
            String(node.className || "");
        const anyMatch = candidates.find((node) =>
            keyOf(node) === key);
        if (anyMatch && anyMatch.disabled) {
            // Park on Back below, but retain the key for
            // the re-render that re-enables this control
            // (accept/decline failure). show() clears it.
            this._pendingFocusKey = key;
        }
        const match = anyMatch && !anyMatch.disabled
            ? anyMatch : null;
        // Step452A: never park on a display:none control
        // (focus() on it is a no-op in a real browser).
        const visible = (node) => !node.disabled &&
            !(node.style && node.style.display === "none");
        const target = match ||
            candidates.find((node) =>
                keyOf(node) === "__back" && visible(node)) ||
            candidates.find(visible);
        if (target && typeof target.focus === "function") {
            if (!match) this._parkedFocusNode = target;
            try { target.focus(); } catch { /* noop */ }
        }
    }

}


// Step428 FONT major fix (Sir, 26 Dec 2026): one typography
// system for every page, measured from Claude design-139
// source/*.dc.html (139 screens, 4,625 styled text nodes):
//   italic = 555 nodes, ALL Barlow Condensed 800 display
//     headings / brand / hero / large primary CTA only.
//   straight = everything else: body, subheadings, labels,
//     numbers, names, tabs, secondary buttons.
//   weights in design: 500/600/700/800 only — never 900.
//   body sizes cluster 12.5-14.5px, labels 10.5-11px ls.16em,
//   condensed straight 14/15/18px ls.06em, brand 24P/23L,
//   page title 28P/24L italic, hero 36-52 italic lh.95.
// Root cause of the mix: each view hand-wrote font shorthand
// (793 declarations, 88 at weight 900, titles italic in some
// views and straight in others, clamp/vw/em sizes). This sheet
// is appended to arenaTheme (kept last in <head>) and wins by
// element type, so a view cannot drift again. Sizes are only
// forced where Claude fixes them (chrome/page title/brand);
// hero/display sizes stay per-screen as drawn.
export const TYPE_TOKENS = Object.freeze({
    display: "'Barlow Condensed',sans-serif",
    body: "'Barlow',system-ui,sans-serif",
    title: "italic 800 28px/1 'Barlow Condensed',sans-serif",
    titleLandscape: "italic 800 24px/1 'Barlow Condensed',sans-serif",
    brand: "italic 800 24px/1 'Barlow Condensed',sans-serif",
    hero: "italic 800 36px/0.95 'Barlow Condensed',sans-serif",
    subheading: "800 18px/1.1 'Barlow Condensed',sans-serif",
    bodyText: "500 14px/1.4 'Barlow',system-ui,sans-serif",
    secondary: "500 12.5px/1.4 'Barlow',system-ui,sans-serif",
    label: "700 11px/1 'Barlow',system-ui,sans-serif",
    buttonPrimary: "italic 800 18px/1 'Barlow Condensed',sans-serif",
    button: "800 15px/1 'Barlow Condensed',sans-serif",
    number: "800 18px/1 'Barlow Condensed',sans-serif",
});

export const TYPOGRAPHY_CSS = `
/* Step428 typography tokens (Claude design-139 measured) */
:root{
 --type-display:'Barlow Condensed',sans-serif;
 --type-body:'Barlow',system-ui,sans-serif;
 --type-title-size:28px; --type-brand-size:24px;
 --type-sub-size:18px; --type-body-size:14px;
 --type-secondary-size:12.5px; --type-label-size:11px;
 --type-button-size:15px; --type-cta-size:18px;
}
@media (orientation:landscape) and (max-height:500px){
 :root{--type-title-size:24px;--type-brand-size:23px}
}
/* DISPLAY: italic condensed 800 — headings, brand, hero */
#app .px .h,#app [class*="__title"],#app [class*="-title"],
#app [class*="__brand"],#app .pbrand,#app .px .big,
#app .fh-h1,#app .fh-tile-t,#app h1,#app h2{
 font-family:var(--type-display)!important;
 font-style:italic!important;font-weight:800!important;
 letter-spacing:.01em}
#app .px .ptitle>.h{font-size:var(--type-title-size)!important;
 line-height:1!important}
#app .pbrand,#app [class*="__brand"]{
 font-size:var(--type-brand-size)!important;line-height:1!important}
/* Page titles: one size everywhere (auth/hero/result keep
   their drawn display sizes via their own classes below) */
#app .p3d-settings__title,#app .p3d-friends__title,
#app .p3d-clubs__title,#app .p3d-rewards__title,
#app .p3d-notifications__title,#app .p3d-admin__title,
#app .p3d-coach__title,#app .p3d-fair__title,
#app .p3d-limits__title,#app .p3d-replays__title,
#app .p3d-chat__title,#app .p3d-drawer__title,
#app .p3d-chal__title,#app .p3d-tour__title,
#app .p3d-affiliate__title,#app .p3d-admin-reports__title,
#app .p3d-mkt__title{
 font-size:var(--type-title-size)!important;line-height:1!important}
/* Step447E: legal section heads + fair-play card heads are
   subheadings, not display - straight Barlow (the #app h2
   display rule above made them italic condensed). */
#app .p3d345-legal h2,#app .p3d-fair__h{
 font-family:var(--type-body)!important;
 font-style:normal!important;font-weight:700!important;
 letter-spacing:0;text-transform:none}
/* Step456D: deposit/withdraw __title are SECTION heads
   (Amount / Send to / Send exactly), not page titles -
   the page-title token slanted them at 28P/24L. Straight
   condensed subheading size, per straight-rest rule. */
#app .px .h.p3d-deposit__title,#app .px .h.p3d-withdraw__title,
#app .p3d-deposit__title,#app .p3d-withdraw__title{
 font-family:var(--type-display)!important;
 font-style:normal!important;font-weight:800!important;
 font-size:var(--type-sub-size)!important;line-height:1.1!important;
 letter-spacing:.02em}
/* SUBHEADING / CARD TITLE: straight condensed 800 */
#app [class*="__subtitle"],#app [class*="__subheading"],
#app .p3d-section__title{
 font-family:var(--type-display)!important;
 font-style:normal!important;font-weight:800!important;
 font-size:var(--type-sub-size)!important;line-height:1.1!important;
 letter-spacing:.02em}
/* BODY: straight Barlow. Step488 sub collision:
   [class*="__sub"] also matches __subtitle/__subheading,
   and this rule sits AFTER the subheading rule, so card
   subtitles rendered in Barlow body instead of straight
   Condensed 800. Exclude the subheading classes. */
#app .px .t,#app [class*="__sub"]:not([class*="__subtitle"]):not([class*="__subheading"]),#app [class*="__note"],
#app [class*="__desc"],#app [class*="__hint"],#app p{
 font-family:var(--type-body)!important;
 font-style:normal!important}
#app .px .t{font-size:var(--type-body-size)!important;
 font-weight:500!important;line-height:1.4!important}
/* LABEL / EYEBROW: straight Barlow 700, wide tracking.
   Step488 label floor: this rule set family/weight but no
   size, so em-scaled proto labels shrank under 11px in
   landscape (the enumerated 11px floors below kept having
   to chase individual pages). The label token IS the
   floor: max(11px, token), one size everywhere. */
#app .px .lb,#app [class*="__label"],#app [class*="__eyebrow"]{
 font-family:var(--type-body)!important;
 font-style:normal!important;font-weight:700!important;
 font-size:max(11px,var(--type-label-size))!important;
 line-height:1.15!important;
 letter-spacing:.16em;text-transform:uppercase}
/* BUTTONS: primary CTA italic, secondary/tabs straight */
#app .px .b,#app .p3d-btn{
 font-family:var(--type-display)!important;font-weight:800!important;
 font-style:normal!important;letter-spacing:.06em;
 text-transform:uppercase}
#app .px .b.l,#app .px .b.xl,#app .p3d-btn--primary{
 font-style:italic!important;letter-spacing:.01em}
#app .px .sg button,#app .px .tb button{
 font-family:var(--type-display)!important;font-weight:800!important;
 font-style:normal!important;letter-spacing:.05em;
 text-transform:uppercase}
/* NAMES + NUMBERS: straight condensed 800, tabular */
#app [class*="__name"],#app [class*="__amount"],
#app [class*="__balance"],#app [class*="__count"],
#app [class*="__score"],#app .px .am,#app .px .nm{
 font-family:var(--type-display)!important;
 font-style:normal!important;font-weight:800!important;
 font-variant-numeric:tabular-nums}
#app .px .nm{font-family:var(--type-body)!important;font-weight:700!important}
/* Small label-titles are labels, not display headings */
#app [class*="__fb-title"],#app [class*="__special-title"],
#app [class*="__bestshot-title"],#app [class*="__prematch-title"],
#app [class*="__ready-title"],#app [class*="__warn-title"],
#app [class*="__ok-title"],#app [class*="__next-title"],
#app [class*="__connection__title"],#app [class*="__groupcall__title"],
#app [class*="__call__title"],#app [class*="__status-title"]{
 font-style:normal!important}

/* Step430A cycle4: .h is reused for names/amounts in
   Challenges/Choose/Knockouts — design draws those straight
   (names Barlow 700 ~15px, amounts Condensed 800 straight),
   never italic display. Page-title size must not leak into
   the challenge name (was 28px italic). */
#app .px .h.p3d-chal__title,#app .px .p3d-chal__flowcard .h{font-family:var(--type-body)!important;
 font-style:normal!important;font-weight:700!important;
 font-size:15px!important;line-height:1.2!important;
 letter-spacing:0!important;text-transform:none!important}
#app .px .h.p3d-tour__value,#app .fh-eamt{font-style:normal!important}
#app .px .p3d-table-money .h,#app .px .p3d-table-stat .h{font-style:normal!important}
/* Step430B: kv values are numbers/amounts, not headings -
   the .h italic rule above slanted every settle figure
   (win/loss/void). Straight, tabular. */
#app .px .kv .h{font-style:normal!important;
 font-variant-numeric:tabular-nums}
/* Step430B: <b> bolder-from-800 computed to 900 (exit sheet
   rating line) - design max is 800, cap it. */
#app .px b,#app .px strong{font-weight:800}
/* Step430D: card names + money numbers are straight even
   when they carry .h (Claude FinalCues/Wallet: names and
   balances upright; only headings/hero italic). The .h
   display rule above outranks the __name/__amount rule on
   specificity, so restate at equal-or-higher weight. */
#app .px .h[class*="__name"],#app .px .h[class*="__amount"],
#app .px .h.p3d-wallet__total{
 font-style:normal!important;font-variant-numeric:tabular-nums}
/* No weight above 800 anywhere (design max) */
#app .px .b.xl,#app .px .bdg,#app .px .rk,#app .px .vs,
#app .px .clock,#app .px .step>b{font-weight:800!important}

/* Step433A cycle7 batch A: auth social buttons + or-divider
   are sentence-case straight Barlow in Claude
   FinalSignIn/FinalCreateAccount ("Continue with Google",
   "or use email"); the .b/.lb tokens above forced ALL-CAPS
   condensed over LoginView's own drawn rules. Create title
   is straight condensed on the board (LoginView draws
   font-style:normal; the __title token slanted it). Bracket
   round labels are straight subheadings, not display.
   Venues PLAY/SELECTED chips are straight small labels. */
#app .px.p3d-login .p3d-login__social-btn,
#app .px.p3d-login .p3d-login__social-label{
 font-family:var(--type-body)!important;font-weight:600!important;
 font-style:normal!important;letter-spacing:0!important;
 text-transform:none!important}
#app .px.p3d-login .p3d-login__or .lb{
 font-family:var(--type-body)!important;font-weight:400!important;
 font-style:normal!important;letter-spacing:0!important;
 text-transform:none!important}
#app .px.p3d-login .p3d-login__title{font-style:normal!important}
#app .px.p3d-tdet .sec .h{font-style:normal!important}
#app .px .b.s.p3d-vcard__play{font-style:normal!important}
/* Step434A cycle8 batch A: Challenges row buttons are
   straight condensed on FinalChallenges (DECLINE/ACCEPT/
   PLAY); only DECLINE was straight live, the .b.l token
   slanted ACCEPT/PLAY (and its 1 USDT figure). King card
   title is a straight subheading, not display. Choose
   money/stat values keep source case ("30 s", design),
   the .h uppercase token rendered "30 S". NEW CHALLENGE
   (.p3d-chal__new, not .p3d-btn) stays italic display. */
#app .px.b328-chal .p3d-btn{font-style:normal!important}
#app .px .h.p3d-chal__king-title{font-style:normal!important;
 text-transform:none!important}
#app .px .p3d-table-money .h,#app .px .p3d-table-stat .h{
 text-transform:none!important}
/* Step434E cycle8 trust/settings: eyebrow/sentence-case/
   subheading/number nodes the .h/__title/.b tokens above
   slanted or capped against their boards/system.
   Install banner title is a 10px eyebrow label, Not now
   is sentence-case Barlow (FinalInstall), Admin card
   heads are straight subheadings with straight % numbers,
   OppAway title is a masked name sentence, empty-state
   disc is a number. */
#app .p3d-install__title{font-family:var(--type-body)!important;
 font-style:normal!important;font-weight:700!important;
 font-size:11px!important;letter-spacing:.18em!important}
#app .px .p3d-trust__not-now.b{font-family:var(--type-body)!important;
 font-style:normal!important;font-weight:600!important;
 font-size:14px!important;letter-spacing:0!important;
 text-transform:none!important}
#app .px.p3d-admin .p3d-admin__card .h{font-style:normal!important;
 font-size:18px!important;font-variant-numeric:tabular-nums}
@media (orientation:landscape) and (max-height:560px){
 #app .px.p3d-admin .p3d-admin__card .h{font-size:17px!important}}
#app .px.p3d-trust-reconnect--opponent .p3d-trust__reconnect-title{
 font-family:var(--type-body)!important;font-style:normal!important;
 font-weight:700!important;font-size:16px!important;
 letter-spacing:0!important;text-transform:none!important}
#app .px .p3d-replays__empty-disc{font-style:normal!important;
 font-variant-numeric:tabular-nums}
/* Step457E cycle25 batch E all-pages deep QA (P420x912 +
   L912x420, ~78 screens): self-found fixes.
   1. PracticeView level rows: name + note were condensed
      italic (missingPages223Shared Step385B) - names/body
      are straight per Sir font rule. Title/hero/kicker
      display italic unchanged.
   2. Page titles off token: goals 30P/21L, lounge
      32P/28L, matchmaking search 28L -> 28P/24L italic
      Condensed 800 (found-state vs head keeps 14px).
   3. Sub-44px taps in landscape/short rows keep drawn
      size, gain invisible 44px hit area (456D pattern):
      result buttons 30/34, report reason rows 31,
      hello chips 32, chat BLOCKED 32, settings/practice
      switches 28-32 tall (knob is ::after, use ::before). */
#app .mp-level-name{font-style:normal!important}
#app .mp-level .mp-note{font-family:var(--type-body)!important;
 font-style:normal!important;font-weight:600!important}
#app .ms-screen-goals .ms-title,#app .ms-screen-lounge .ms-title,
#app .px.p3d-mm:not([data-found="1"]) h1.h{
 font-size:var(--type-title-size)!important;line-height:1!important}
#app .px.p3d-result .p3d-btn,
#app .px .p3d-trust__reason-row,#app .px.p3d-mm .p3d-mm-hellochip,
#app .px.p3d-chat .p3d-chat__blocked-btn{position:relative}
#app .px.p3d-result .p3d-btn::after,
#app .px .p3d-trust__reason-row::after,
#app .px.p3d-mm .p3d-mm-hellochip::after,
#app .px.p3d-chat .p3d-chat__blocked-btn::after{
 content:"";position:absolute;left:0;right:0;top:50%;
 height:44px;transform:translateY(-50%)}
#app .px .p3d-settings__switch,#app .mp-switch{position:relative}
#app .px .p3d-settings__switch::before,#app .mp-switch::before{
 content:"";position:absolute;left:0;right:0;top:50%;
 height:44px;transform:translateY(-50%)}
/* Step462 cycle30: body-text measure (Friends/Notifications/
   Wallet/Challenges/Tournament/Coach/Rewards/Venues/Auth/
   Account x P/L/PC) - main body was 14/500 on most pages but
   Coach 16/400, Rewards 11-13/400, Tournament 12.5-13.5/400,
   Venues-L 10-10.5, Account lead 14.5-15.5 (proto --u scale).
   One body token everywhere: 14px/500 straight Barlow;
   secondary/label floor 11px. Headings/hero unchanged. */
#app .px.p3d-coach .p3d-coach__line,
#app .px.p3d-coach .p3d-coach__drill,
#app .px.p3d-coach .p3d-coach__match,
#app .px.p3d-coach .p3d-coach__coach,
#app .p3d-rewards p,#app .p3d-rewards [class*="__sub"],
#app .p3d-rewards [class*="__note"],
#app .px .p3d-tour__note,#app .px .p3d-tour__desc,
#app .px .p3d-tour__how p,#app .px .p3d-tour p{
 font-family:var(--type-body)!important;font-style:normal!important;
 font-size:var(--type-body-size)!important;font-weight:500!important;
 line-height:1.45!important}
#app .px.p3d-coach .li,#app .px.p3d-coach .st,
#app .px .p3d-tour__empty,#app .px .p3d-tour__status,
#app .px .p3d-tour .t,#app .px .p3d-tour .t span{
 font-family:var(--type-body)!important;font-style:normal!important;
 font-size:var(--type-body-size)!important;font-weight:500!important;
 line-height:1.45!important}
#app .px .p3d-vcard__money *{font-size:11px!important}
#app .px.p3d-coach .step,#app .px.p3d-coach .step span,
#app .px.p3d-coach .note,
#app .px.b328-ko .b328-ko__how,#app .px.b328-ko .b328-ko__how span,
#app .px.b328-ko .sec .t,#app .px.b328-ko .sec p{
 font-family:var(--type-body)!important;font-style:normal!important;
 font-size:var(--type-body-size)!important;font-weight:500!important;
 line-height:1.45!important}
@media (orientation:landscape) and (max-height:560px){
 #app .px .p3d-vcard__money{flex-wrap:wrap!important}
 #app .px .b.s.p3d-vcard__play{padding:0 5px!important}
}
body .px.p3d-acct .p3d-acct__lead{
 font-size:var(--type-body-size)!important;font-weight:500!important;
 line-height:1.45!important}
/* Tiny-label floor 11px (was 9.5-10.5 Venues-L/Friends-L/
   Challenges win figures); PLAY chip stays straight. */
#app .px .p3d-vcard__crowd,#app .px .p3d-vcard__crowd span,
#app .px .p3d-vcard__money,#app .px .p3d-vcard__room,
#app .px .p3d-vcard__room>span:first-child,
#app .px .b.s.p3d-vcard__play{
 font-size:11px!important}
#app .px .p3d-friends__section,#app .px .p3d-chal__section{
 font-size:11px!important}
/* Friends P: sub line ellipsised the UID (sw227/cw194);
   wrap to a second line instead of cutting the UID. */
#app .px .p3d-friends__sub{white-space:normal!important;
 overflow:visible!important;text-overflow:clip!important;
 line-height:1.35!important}
/* Wallet P: limits sub truncated (sw231/cw216) - wrap. */
#app .px .p3d-wallet__limits .t{white-space:normal!important;
 overflow:visible!important;text-overflow:clip!important}
/* Venues L: room name truncated (Harbour Lou... sw71/cw63)
   in the 4-across card; wrap, crowd chip may wrap too. */
#app .px .p3d-vcard__room{white-space:normal!important;
 overflow:visible!important;text-overflow:clip!important;
 flex-wrap:wrap!important}
/* Coach PC: card capped 980 centred (black sides at 1920)
   and drill title clipped by the cut corner (THIN CUT T
   cut, note on same line). Wide cap 1440, drill card
   inset padding, name/note stacked. */
@media (min-width:1100px){
 #app .px.p3d-coach .p3d-coach__card{
  width:min(1440px,97vw)!important}
}
#app .px.p3d-coach .p3d-coach__drill{padding:16px 20px!important}
#app .px.p3d-coach .p3d-coach__drill-name{
 display:block!important;line-height:1.1!important}
/* Auth PC width: login cap was 1180 (370px black sides at
   1920, terms last line clipped at hero bottom) and account
   col 980. One wide cap 1440 landscape, terms clear. */
@media (min-width:1100px) and (min-aspect-ratio:1/1){
 #app .px.p3d-login .p3d-login__hero{
  left:calc((100vw - 1440px)/2)!important;width:640px!important}
 #app .px.p3d-login .p3d-login__card{
  margin-left:calc((100vw - 1440px)/2 + 662px)!important;
  margin-right:calc((100vw - 1440px)/2)!important}
 #app .px.p3d-login .p3d-login__wordmark,
 #app .px.p3d-login .p3d-login__titlerow,
 #app .px.p3d-login .p3d-login__subtitle,
 #app .px.p3d-login .p3d-login__social,
 #app .px.p3d-login .p3d-login__terms{
  left:calc((100vw - 1440px)/2 + 18px)!important;width:604px!important}
 #app .px.p3d-login .p3d-login__terms{bottom:40px!important}
 body .px.p3d-acct .p3d-acct__col{
  width:min(1440px,100%)!important;max-width:1440px!important;
  grid-template-columns:minmax(300px,560px) minmax(330px,560px)!important}
}
/* Step465 cycle33 audit top: clipped Coach/Skins/Friends/
   Daily, empty modals. Names/subs wrap instead of cutting;
   flex children may shrink (min-width:0); modal empty state
   gets real height + centred art, never a blank sheet. */
#app .px.p3d-coach .p3d-coach__drill-name,
#app .px.p3d-coach .p3d-coach__line,
#app .px .p3d-shop__name,#app .px .p3d-friends__name,
#app .px .p3d-friends__sub,#app .mp-bonus-title,
#app .mp-spin-headline,#app .mp-spin-sub{
 white-space:normal!important;overflow:visible!important;
 text-overflow:clip!important;overflow-wrap:anywhere;
 min-width:0!important}
#app .px.p3d-coach .p3d-coach__drill,
#app .px .p3d-shop__card,#app .px .p3d-friends__row,
#app .mp-bonus,#app .mp-bonus-words{min-width:0!important}
#app .mp-bonus{flex-wrap:wrap!important}
#app .mp-bonus-words{flex:1 1 160px!important}
#app .mp-wheel{max-width:min(72vw,340px)!important;
 max-height:min(72vw,340px)!important;margin-inline:auto!important}
#app .px .emp{display:flex!important;flex-direction:column!important;
 align-items:center!important;justify-content:center!important;
 gap:10px!important;text-align:center!important;
 min-height:180px!important;padding:24px 18px!important}
#app .px.ly.ov .dlg .emp{min-height:220px!important}
#app .px .emp .h{line-height:1.1!important}
#app .px .emp .t{max-width:36em!important;line-height:1.45!important}

/* Step465b clipping audit: Shop skin tile fixed height cut
   the USE/BUY button off on every viewport (content ~153px
   in 118-150px tile); Coach lesson card text sat in the
   chamfered corner; Friends rows squeezed name/sub in
   landscape; Daily Spin landscape rows overlapped head. */
#app .px.b328-shop .pn>.gd2>.cut{height:auto!important;
 min-height:176px!important}
@media (orientation:landscape) and (max-height:560px){
 #app .px.b328-shop .pn>.gd2>.cut{min-height:164px!important}
 #app .mp-wrap:has(.mp-grid--spin){
  grid-template-rows:54px 40px auto auto auto!important}
 #app .px .p3d-friends__row{flex-wrap:wrap!important}
}
#app .p3d-shop__state,#app .px.b328-shop .pn>.gd2 .tg{
 max-width:100%!important;white-space:normal!important;
 text-align:center!important}
#app .px.b328-shop .pn>.gd2 .b.s{white-space:normal!important;
 line-height:1.05!important;padding:0 6px!important}
#app .px.p3d-coach .cut.on{padding:16px 20px!important;
 clip-path:none!important;border-radius:16px!important}
#app .px.p3d-coach .sg button{min-height:42px!important;
 padding:0 8px!important;white-space:normal!important}
#app .px .p3d-friends__sub{font-size:12.5px!important;
 line-height:1.3!important}
@media (max-width:480px){
 #app .px .p3d-friends__row{flex-wrap:wrap!important}
 #app .mp-bonus-title{white-space:normal!important}
}
#app .p3d-rewards__bal{min-width:0!important;max-width:42%!important;
 overflow:hidden!important;text-overflow:ellipsis!important;
 white-space:nowrap!important}
#app .p3d-rewards__chip{max-width:100%!important;
 white-space:normal!important}

/* Step470 cycle38: Step462 noted leftovers. Root causes:
   Tournament empty-card <p> is fixed 13.5px/400 in
   TournamentLobbyView and Step462's .p3d-tour selectors
   never matched it (card lives under .b328-ko, no
   .p3d-tour ancestor) -> body token 14px/500.
   Friends split-btn <small> ("free, unranked" /
   "USDT - SOON") fixed 10.5px, 9.5px in compact
   landscape -> 11px floor (split-btn min-height 46 P /
   32 L still holds 13px label + 11px small + 1px gap).
   Wallet CASH BALANCE is proto .lb 1.15em, so the
   landscape proto scale shrank it to 8.3px -> floor at
   11px, larger drawn sizes (P 13px) unchanged via max().
   The balance-card .lb is only CASH BALANCE (Coins card
   carries no balance-card class and is hidden). */
#app .px.b328-ko .b328-ko__emptycard p{
 font-family:var(--type-body)!important;font-style:normal!important;
 font-size:var(--type-body-size)!important;font-weight:500!important;
 line-height:1.45!important}
#app .px.p3d-friends .p3d-friends__split-btn small{
 font-size:11px!important;line-height:1.1!important}
#app .px .p3d-wallet__balance-card .lb{
 font-size:max(11px,1.15em)!important}

/* Step471 cycle39: Auth/Account PC width + un-QA'd pages.
   1. Login PC cap was a fixed 1440px centred with
      (100vw-1440px)/2 from min-width:1100px, so at a
      1280px PC window hero sat at x=-80 and the form
      card ran to x=1360 (20 elements past the right
      edge, measured). Cap is now fluid:
      min(1440px,100vw), hero/form keep the 640/778
      split proportionally; 1920px unchanged (240..1680),
      phone P/L untouched (media starts at 1100px).
   2. Forgot-password account card was widened to 1440px
      by Step462 but every item stayed grid-column:1
      (560px), leaving the right half empty. Lead stays
      left; email label/primary/slot move to column 2,
      matching Reset's two-column board.
   3. Venues PC flow chip: fixed 64px segment width
      clipped "1v1 - 2 PLAYERS" (scrollWidth 77 >
      clientWidth 62 at 1920; landscape already had the
      auto/min-156 fix, PC did not).
   4. Challenges sub-11px labels: win figure 10.5px in
      compact landscape and BRONZE tier label 10.5px at
      every size -> 11px floor (Step462/470 rule). */
@media (min-width:1100px) and (min-aspect-ratio:1/1){
 #app .px.p3d-login{--authw:min(1440px,calc(100vw - 28px))}
 #app .px.p3d-login .p3d-login__hero{
  left:calc((100vw - var(--authw))/2)!important;
  width:calc(var(--authw)*.4444)!important}
 #app .px.p3d-login .p3d-login__card{
  margin-left:calc((100vw - var(--authw))/2 + var(--authw)*.4597)!important;
  margin-right:calc((100vw - var(--authw))/2)!important}
 #app .px.p3d-login .p3d-login__wordmark,
 #app .px.p3d-login .p3d-login__titlerow,
 #app .px.p3d-login .p3d-login__subtitle,
 #app .px.p3d-login .p3d-login__social,
 #app .px.p3d-login .p3d-login__terms{
  left:calc((100vw - var(--authw))/2 + 18px)!important;
  width:calc(var(--authw)*.4444 - 36px)!important}
 body .px.p3d-acct--forgot .p3d-acct__col{
  grid-template-columns:1fr 1fr!important}
 body .px.p3d-acct--forgot .p3d-acct__lead{
  grid-column:1!important;grid-row:2!important}
 body .px.p3d-acct--forgot .p3d-acct__label{
  grid-column:2!important;grid-row:2!important;margin-top:10px!important}
 body .px.p3d-acct--forgot .p3d-acct__primary{
  grid-column:2!important;grid-row:3!important}
 body .px.p3d-acct--forgot .p3d-acct__form>.p3d-acct__slot{
  grid-column:2!important;grid-row:4!important}
 #app .px .p3d-venues-left .sg button{
  width:auto!important;min-width:156px!important;padding:0 12px!important}
}
#app .px.b328-chal .p3d-chal__money span,
#app .px.b328-chal .gd2 .st .lb{font-size:11px!important}

/* Step472 cycle40: Season Pass modal tier cards (Sir
   screenshot 29 Dec). Root cause: modal reused proto
   .trk2/.tier/.no - .no is font 1.6em/2.4em, so the
   two-line wrap ("BRONZE - YOUR / TIER") made a ~150px
   mostly-empty header card, and reward cards sized to
   their own text (Bronze 1 line shorter than the rest).
   Scoped sp-pop-* classes: compact single-line header,
   4-col grid PC/landscape, 2x2 phone portrait, reward
   cards stretch to one height with 2-line text reserve. */
#app .px .sp-pop-track{display:grid!important;
 grid-template-columns:repeat(4,minmax(0,1fr))!important;
 gap:12px!important;overflow:visible!important;
 padding:0!important;align-items:stretch!important}
#app .px .sp-pop-tier{width:auto!important;min-width:0!important;
 display:flex!important;flex-direction:column!important;
 gap:0!important}
#app .px .sp-pop-tier .no{display:flex!important;
 align-items:center!important;justify-content:center!important;
 min-height:36px!important;padding:7px 6px!important;
 font-size:17px!important;line-height:1.1!important;
 letter-spacing:.04em!important;text-align:center!important;
 white-space:nowrap!important;border-radius:12px 12px 0 0!important}
#app .px .sp-pop-tier .rw{flex:1!important;height:auto!important;
 min-height:148px!important;justify-content:flex-start!important;
 padding:14px 10px 12px!important;gap:6px!important;
 border-radius:0 0 16px 16px!important}
#app .px .sp-pop-tier .rw .t{min-height:2.6em!important;
 display:flex!important;align-items:flex-start!important;
 justify-content:center!important}
@media (max-aspect-ratio:1/1){
 #app .px .sp-pop-track{grid-template-columns:
  repeat(2,minmax(0,1fr))!important;gap:10px!important}
 #app .px .sp-pop-tier .no{font-size:15px!important;
  min-height:34px!important}
 #app .px .sp-pop-tier .rw{min-height:138px!important}
}
@media (orientation:landscape) and (max-height:560px){
 #app .px .sp-pop-tier .no{font-size:14px!important;
  min-height:30px!important;padding:5px 4px!important}
 #app .px .sp-pop-tier .rw{min-height:118px!important;
  padding:10px 8px!important}
}

/* Step472b: Home bottom row (This Week / Shop promo /
   Live) stretches to the leftover grid height on
   landscape/PC, but content stayed natural size at the
   top: measured empty bottom PC week 64px, shop 98px,
   live 201px (L 9/42/99). Fill instead of shrink so
   the equal-height design row stays: goal chips grow
   and spread, shop art/title scale up, live rail
   centres its content. Portrait already compact
   (empty 13px) and untouched. */
@media (orientation:landscape){
 #app .fh .fh-main{align-content:start!important}
 #app .fh .fh-week .fh-goals{flex:1!important;
  align-items:stretch!important}
 #app .fh .fh-week .fh-goal{justify-content:space-between!important;
  padding:calc(var(--u)*1) calc(var(--u)*.9)!important}
 #app .fh .fh-promo{gap:calc(var(--u)*1.6)!important}
 #app .fh .fh-promo-av,#app .fh .fh-promo-av .fh-img{
  width:calc(var(--u)*8.6)!important;
  height:calc(var(--u)*8.6)!important}
 #app .fh .fh-promo-t{font-size:calc(var(--u)*2.8)!important}
 #app .fh .fh-promo-s{font-size:calc(var(--u)*1.35)!important}
 #app .fh .fh-promo-mid{gap:calc(var(--u)*.45)!important}
 #app .fh .fh-live .fh-live-rail{flex:1!important;
  justify-content:center!important}
 #app .fh .fh-spin-art,#app .fh .fh-spin-art .fh-img{
  width:calc(var(--u)*8)!important;
  height:calc(var(--u)*8)!important}
}

/* Step473 cycle41 (Sir 29 Dec): Shop featured cue/ball
   too big on phone + ALL pages font/text/heading same
   match. Audit 15 pages x P/L/PC/W800/PC1280 found:
   page titles already one token (28P/24L italic
   Condensed 800) but sub-11px labels survived on
   Settings (10.5 heads, 9.5 NEW), Seasons (10.5 icon
   names x15), Clubs (9.5 tabs), Shop (10.5 PREVIEW,
   10 IN USE), Home (9.5-10.8 labels); body outliers
   12/12.5/13.5px at weight 400 (Shop/Seasons/Auth)
   vs 14/500 token; row names 14.5/700 (Settings/Shop)
   vs 15/700 name token. Featured: Doomsday ball art
   88px on phone dwarfed its 22px name; cue hero name
   26px off the 28/24 heading token; Home shop promo
   ball 86px L / 153px PC after Step472 fill.
   One scale everywhere: title 28/24, subhead 18,
   name 15/700, body 14/500, secondary 12.5/500,
   label 11/700 floor. Hero/display sizes stay drawn. */
#app .px.b328-shop .b353-doom-art{width:64px!important;
 height:64px!important}
#app .px.b328-shop .b353-doom-name,
#app .px .p3d-cues .b353-cue-hero-name{
 font-family:var(--type-display)!important;
 font-style:italic!important;font-weight:800!important;
 font-size:var(--type-title-size)!important;line-height:1!important}
#app .px .p3d-cues .b353-cue-art{height:40px!important}
#app .fh .fh-promo-av,#app .fh .fh-promo-av .fh-img{
 max-width:96px!important;max-height:96px!important}
@media (orientation:landscape) and (max-height:560px){
 #app .px.b328-shop .b353-doom-art{width:52px!important;
  height:52px!important}
 #app .fh .fh-promo-av,#app .fh .fh-promo-av .fh-img{
  max-width:72px!important;max-height:72px!important}
}
/* Label floor 11px on every page (was 9.5-10.8) */
#app .px.p3d-settings .sec .h,#app .p3d-settings__new,
#app .sp-icon-name,#app .p3d-clubs__tab,
#app .px .b353-cue-preview,#app .px .p3d-cue__inuse,
#app .fh .fh-elab,#app .fh .fh-kick,#app .fh .fh-goal-n,
#app .fh .fh-promo-badge,#app .fh .fh-tile-s{
 font-size:11px!important}
/* Body one token: 14/500 main, 12.5/500 secondary;
   weight 400 body text is gone (400 stays only on
   auth or-divider / terms fine print by design). */
#app .px.b328-shop .b353-cue-hero-sub,
#app .px.b328-shop .b353-doom-copy,
#app .px.b328-shop .b353-looks,
#app .px.b328-shop .b353-edition-copy,
#app .px.b328-shop .b353-cue-looks,
#app .px .p3d-cue__sub{
 font-size:var(--type-secondary-size)!important;
 font-weight:500!important;line-height:1.4!important}
#app .px.p3d-settings .p3d-settings__label,
#app .px.b328-shop .b353-cue-edition-name{
 font-size:15px!important;font-weight:700!important}

`;
export default TYPOGRAPHY_CSS;

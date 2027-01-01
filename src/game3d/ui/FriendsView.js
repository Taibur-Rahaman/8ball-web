import { buildSkeleton } from "./skeleton.js";
import RankManager from "../../ranking/RankManager.js";

import { ensureOverlayStyles } from "./overlayPrimitive.js";

import { initialsFor } from "./initials.js";
import { displayUid, classifyUidQuery,
    uppercaseUidTyping }
    from "../../../shared/identity/publicUid.js";
import { paintAvatar } from "./avatars.js";
import { emptyArtEl } from "./resourceArt.js";
import { formatUsdt } from "../../shared/money.js";
import { ensureProtoTheme, watchProtoFit } from "./protoTheme.js";
import { tabUid, paintTab, wireTabKeys, wireTabPanel, addTabIndicator } from "./tablist.js";
import { protoTopBar } from "./protoPage.js";

// ============================================================
// FRIENDS VIEW (2026-12-07)
// ============================================================
//
// Find players by name, send and answer friend requests, and see
// which friends are online. A page like the leaderboard: opaque,
// from the top, full-screen on a phone.
//
// ---- WHAT IT DOES NOT DO ----
// Nothing here starts a match or touches money. The CHALLENGE
// button on a friend (2026-12-14, live-check defect: no entry
// point existed) only opens the Challenges board's compose
// with that friend named; posting is still the player's own
// tap there. Since Wave 6 the thrown challenge is a true
// private duel: only that friend can take the seat, it is
// hidden from everyone else's board, and the friend is
// notified (server-enforced; this view only passes the id).
//
// ---- THE SERVER DECIDES ----
// Who is a friend, who asked whom and who is online all come from
// GET /api/friends. After any write the lists are fetched again
// rather than patched locally, so the screen never shows a state
// the server did not confirm. Refusals are shown in plain words,
// never as the server's code.

const STYLE_ID = "pool3d-friends-style";

const CSS = `
/* Step 291 (2026-12-22): dead head/eyebrow removed (status--bad/good kept: dynamic); provably selector-only in production, no dynamic construction. */
.p3d-friends {
    --fr-lime: var(--arena-lime, #C6FF5A);
    --fr-gold: var(--arena-gold, #F7D250);
    --fr-text: var(--arena-text, #eef1e8);
    --fr-dim: rgba(237, 239, 232, 0.52);
    --fr-line: rgba(237, 239, 232, 0.08);
    --fr-display: var(--arena-font-display, system-ui, sans-serif);
    --fr-body: var(--arena-font-body, system-ui, sans-serif);
    background: rgba(6, 8, 10, 0.55);
}
.p3d-friends__card {
    width: min(640px, 96vw);
    max-width: calc(100vw - 24px);
    max-height: 92vh;
    overflow-y: auto;
    overflow-x: hidden;
    text-align: left;
    padding: clamp(14px, 2vw, 24px);
    border-radius: 14px;
    background: rgba(20, 15, 12, 0.94);
    color: var(--fr-text);
}

.p3d-friends__title {
    font: italic 800 clamp(30px, 5vw, 44px)/0.95 var(--fr-display);
    color: #fff;
}
.p3d-friends__search {
    display: flex;
    gap: 8px;
    padding: 6px;
    border-radius: 14px;
    border: 1px solid var(--fr-line);
    background: rgba(255, 255, 255, 0.03);
}
.p3d-friends__input {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 44px;
    padding: 0 12px;
    border: 0;
    outline: none;
    border-radius: 10px;
    background: transparent;
    color: #fff;
    font: 600 15px/1 var(--fr-body);
}
.p3d-friends__input::placeholder { color: var(--fr-dim); }
.p3d-friends__status {
    min-height: 18px;
    margin: 8px 2px 4px;
    font: 600 12px/1.4 var(--fr-body);
    color: var(--fr-dim);
}
.p3d-friends__status--good { color: var(--fr-lime); }
.p3d-friends__status--bad { color: #ff7a7a; }
.p3d-friends__section {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 18px 2px 8px;
    font: 800 12px/1 var(--fr-body);
    letter-spacing: 0.18em;
    color: var(--fr-dim);
}
.p3d-friends__section::after {
    content: "";
    flex: 1 1 auto;
    height: 1px;
    background: var(--fr-line);
}
.p3d-friends__count {
    padding: 3px 7px;
    border-radius: 999px;
    background: rgba(198, 255, 90, 0.12);
    color: var(--fr-lime);
    letter-spacing: 0.06em;
}
.p3d-friends__row {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 60px;
    padding: 8px 10px 8px 12px;
    margin-bottom: 6px;
    border-radius: 12px;
    border: 1px solid var(--fr-line);
    background: rgba(255, 255, 255, 0.025);
}
.p3d-friends__ava {
    position: relative;
    flex: none;
    width: 40px;
    height: 40px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    font: 800 14px/1 var(--fr-display);
    color: #fff;
    background: radial-gradient(circle at 35% 30%, #2b3227, #070a07 72%);
    border: 2px solid rgba(237, 239, 232, 0.25);
}
.p3d-friends__dot {
    position: absolute;
    right: -2px;
    bottom: -2px;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    border: 2px solid #070a07;
    background: #59605a;
}
.p3d-friends__dot--on {
    background: var(--fr-lime);
    box-shadow: 0 0 10px rgba(198, 255, 90, 0.8);
}
.p3d-friends__who { flex: 1 1 auto; min-width: 0; }
.p3d-friends__name {
    font: 700 15px/1.2 var(--fr-body);
    color: #fff;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.p3d-friends__sub {
    margin-top: 3px;
    font: 700 11px/1 var(--fr-body);
    letter-spacing: 0.08em;
    color: var(--fr-dim);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.p3d-friends__sub--on { color: var(--fr-lime); }
.p3d-friends__actions { display: flex; gap: 6px; flex: none; }
.p3d-friends__act {
    min-height: 36px;
    padding: 0 12px;
    font-size: 11px;
}
.p3d-friends__live {
    border: 1px solid rgba(255, 77, 77, 0.55);
    background: rgba(255, 77, 77, 0.14);
    color: #fff;
    box-shadow: none;
}
.p3d-friends__sub--live { color: #ff7a7a; }
.p3d-friends__ghost {
    background: transparent;
    border: 1px solid rgba(237, 239, 232, 0.18);
    color: var(--fr-text);
    box-shadow: none;
}
.p3d-friends__empty {
    padding: 18px 14px;
    border-radius: 12px;
    border: 1px dashed rgba(237, 239, 232, 0.14);
    font: 600 13px/1.5 var(--fr-body);
    color: var(--fr-dim);
    text-align: center;
}
.p3d-friends__fb {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-top: 14px;
    padding: 12px 12px 12px 14px;
    border-radius: 14px;
    border: 1px solid rgba(24, 119, 242, 0.45);
    background: linear-gradient(90deg, rgba(24, 119, 242, 0.16), rgba(24, 119, 242, 0.04));
}
.p3d-friends__fb-text { flex: 1 1 auto; min-width: 0; }
.p3d-friends__fb-title {
    font: 800 14px/1.2 var(--fr-body);
    color: #fff;
}
.p3d-friends__fb-sub {
    margin-top: 3px;
    font: 600 12px/1.4 var(--fr-body);
    color: var(--fr-dim);
}
.p3d-friends__fb-btn {
    flex: none;
    min-height: 40px;
    padding: 0 14px;
    border: 0;
    border-radius: 10px;
    background: #1877F2;
    color: #fff;
    font: 800 11px/1 var(--fr-body);
    letter-spacing: 0.1em;
    cursor: pointer;
}
.p3d-friends__fbline {
    margin-top: 12px;
    font: 700 11px/1.4 var(--fr-body);
    letter-spacing: 0.06em;
    color: #7fb2ff;
}
@media (max-width: 900px) {
    .p3d-friends__card {
        width: 100vw;
        max-width: 100vw;
        max-height: 100vh;
        border-radius: 0;
        padding: 12px;
        padding-bottom: calc(16px + env(safe-area-inset-bottom));
    }
    @supports (max-height: 100dvh) {
        .p3d-friends__card { max-height: 100dvh; }
    }
    .p3d-friends__title { font-size: 32px; }
    .p3d-friends .p3d-btn { min-height: 44px; }
}

/* Wave 26 B12: prototype friends page. No money chrome on
   this screen (standing no-money rule). */
.px.p3d-friends { display:flex; flex-direction:column; }
.px:not(.P) .pst { display:none; }
.px .p3d-friends__card { width:100%; max-width:none; height:100%; max-height:none; padding:0; border:0; border-radius:0; background:transparent; display:flex; flex-direction:column; overflow:hidden; }
.px .p3d-friends__row { border:0; border-radius:0; background:rgba(237,239,232,.05); min-height:4.8em; padding:.7em 1em; margin:0; gap:.7em 1em; flex-wrap:wrap; }
.px .p3d-friends__who { flex:1 1 9em; min-width:7.5em; }
.px .p3d-friends__actions { flex-wrap:wrap; margin-left:auto; justify-content:flex-end; }
.px .p3d-friends__invite { display:flex; flex-wrap:wrap; align-items:center; gap:.7em 1em; padding:1em; background:rgba(198,255,90,.08); border:1px solid rgba(198,255,90,.35); }
.px .p3d-friends__invite-words { flex:1 1 14em; min-width:0; display:flex; flex-direction:column; gap:.3em; }
.px .p3d-friends__ava { width:4em; height:4em; border-radius:0; font:800 1.4em/1 var(--fc); }
.px .p3d-friends__name { font:700 1.4em/1.15 var(--fb); }
.px .p3d-friends__sub { font:600 max(11px,1.15em)/1.35 var(--fb); letter-spacing:0; color:var(--mu); }
.px .p3d-friends__sub--on { color:var(--li); }
.px .p3d-friends__section { font:700 max(11px,1.15em)/1 var(--fc); letter-spacing:.08em; text-transform:uppercase; color:var(--mu); margin:0; }
.px .p3d-friends__count { border-radius:1em; background:var(--li); color:var(--ink); font:800 1.3em/1.9em var(--fc); padding:0 .5em; }
.px .p3d-friends__search { border:0; border-radius:0; padding:0; background:transparent; gap:.6em; }
.px .p3d-friends__input { height:4em; min-height:4em; padding:0 1.1em; background:#070a07; border:1px solid var(--ln); border-radius:2px; font:600 1.4em var(--fb); }
.px .p3d-friends__status { font:600 max(11px,1.2em)/1.4 var(--fb); color:var(--mu); margin:0; min-height:0; }
.px .p3d-friends__empty { border:0; border-radius:0; font:600 1.3em/1.35 var(--fb); color:var(--mu); }
.px .p3d-friends__fb { border-radius:0; }
.px .p3d-btn { min-height:max(41px,3.2em); padding:0 1em; font:800 1.35em/1 var(--fc); letter-spacing:.05em; text-transform:uppercase; border-radius:0; clip-path:polygon(.5em 0,100% 0,100% calc(100% - .5em),calc(100% - .5em) 100%,0 100%,0 .5em); }
.px .p3d-friends__act { min-height:max(41px,3.2em); padding:0 1em; font-size:1.35em; }

/* Wave 26 round 3 Group B (2026-12-17 live QA): Friends is
   a full page, not a scrim card. Three stacked causes hid
   its header/tab bar: (1) main3d keeps the fixed
   CurrencyHud (z-index 45) shown on this view, and this
   root had no z-index, so the HUD covered the .pt header
   and tabs and swallowed their clicks; (2) arenaTheme
   injects last and its .p3d-friends .p3d-friends__card
   width:min(640px,96vw) tied .px .p3d-friends__card on
   specificity and won, shrinking the page to a 640px
   card; (3) .px .bgx / .px .ly are descendant selectors
   and never match this root (it carries px+ly+bgx itself),
   so the translucent scrim background rgba(6,8,10,.55)
   showed through. The three-class selectors below beat
   arenaTheme regardless of injection order: opaque page
   background, z-index above the HUD (45) and bottom nav
   (40; main3d cuts this element's bottom by the nav
   height, so the nav stays visible) and below the nav
   drawer (90), card at full width/height. */
.px.p3d-friends.p3d-scrim {
    position: absolute;
    inset: 0;
    z-index: 50;
    display: flex;
    flex-direction: column;
    background:
        radial-gradient(70% 90% at 50% -30%,
            rgba(198, 255, 90, .15), rgba(5, 6, 5, 0) 62%),
        radial-gradient(50% 50% at 50% 118%,
            rgba(198, 255, 90, .12), rgba(5, 6, 5, 0) 70%),
        var(--bg, #070a07);
}
.px.p3d-friends .p3d-friends__card {
    width: 100%;
    max-width: none;
    height: 100%;
    max-height: none;
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: 0;
    box-shadow: none;
    background: transparent;
    display: flex;
    flex-direction: column;
    overflow: hidden;
}
.px.p3d-friends .pt,
.px.p3d-friends .pst { position: relative; z-index: 1; flex: none; }
/* Step 328 batch D: landscape/wide - centred max-width
   column, rounded green rows, px-floored type/buttons
   (proto-fit shrank buttons to 9.45px at 844x390). */
@media (orientation:landscape) and (max-height:560px),
       (min-width:1000px){
 .px.p3d-friends .pbd{width:min(1080px,100%);margin:0 auto;
  padding:14px 18px 84px}
 .px.p3d-friends .pt,.px.p3d-friends .pst{
  width:min(1080px,100%);margin:0 auto}
 .px .p3d-friends__row{border-radius:16px;clip-path:none;
  background:linear-gradient(180deg,#20291a,#0d120d);
  border:1px solid rgba(198,255,90,.18);min-height:64px}
 .px .p3d-friends__invite{border-radius:16px}
 .px .p3d-friends__ava{border-radius:50%;clip-path:none;width:48px;
  height:48px;font-size:16px;overflow:visible}
 .px .p3d-friends__name{font-size:max(15px,1.4em)}
 .px .p3d-friends__sub{font-size:max(12px,1.15em)}
 .px .p3d-friends__section{font-size:max(12px,1.15em)}
 .px.p3d-friends .p3d-btn,.px .p3d-friends__act{
  min-height:42px;font-size:max(14px,1.35em);
  border-radius:12px;clip-path:none;padding:0 14px}
 .px .p3d-friends__input{border-radius:14px;
  font-size:max(14px,1.4em);min-height:46px}
 .px.p3d-friends .tb button{font-size:max(14px,1.5em);
  height:44px}
 .px.p3d-friends .bk{font-size:max(13px,1.4em);height:42px}
}


/* Step 339 Social (FinalFriendsP/L): portrait was still the
   square clip-path proto (Step328 rounded only L/W). Design:
   round letter discs, rounded rows/cards/buttons, quiet
   section labels. Tabs + MESSAGE/REMOVE kept (product);
   FRIENDLY/FOR-USDT split needs a friendly-challenge path
   the board compose does not carry yet - escalated. */
.px.p3d-friends .p3d-friends__row{border-radius:16px;clip-path:none;
 background:linear-gradient(180deg,#1a2314,#0d120d);
 border:1px solid rgba(237,239,232,.09);margin-bottom:8px}
.px.p3d-friends .p3d-friends__invite{border-radius:16px}
.px.p3d-friends .p3d-friends__ava{border-radius:50%;clip-path:none;
 width:46px;height:46px;font-size:16px;overflow:visible;display:grid;place-items:center;text-align:center;
 background:radial-gradient(circle at 35% 30%,#3a4a2c,#10160d 75%);
 border:2px solid rgba(198,255,90,.45)}
.px.p3d-friends .p3d-btn{border-radius:12px;clip-path:none}
.px.p3d-friends .p3d-friends__ava::before{display:none}
.px.p3d-friends .p3d-friends__count{background:rgba(198,255,90,.14);
 color:var(--li);font-size:12px;line-height:1.6}
.px.p3d-friends .p3d-friends__input{border-radius:12px}
.px.p3d-friends .p3d-friends__row{animation:s339rise .35s ease both}
@keyframes s339rise{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
/* Step353 batch4 (FinalFriendsP/L): compact rows pitch
   ~55, 38px disc, invite-link field, FRIENDLY/FOR-USDT
   split under the expanded row, L three columns. */
.px.p3d-friends .p3d-friends__row{min-height:54px;padding:7px 10px;
 margin-bottom:6px;flex-wrap:nowrap;gap:10px}
.px.p3d-friends .p3d-friends__ava{width:38px;height:38px;font-size:14px}
.px.p3d-friends .p3d-friends__name{font-size:14px}
.px.p3d-friends .p3d-friends__sub{font-size:11.5px}
.px.p3d-friends .p3d-friends__act{min-height:36px;padding:0 12px;font-size:12.5px}
.px.p3d-friends .p3d-friends__section{font-size:11px;letter-spacing:.08em}
.px.p3d-friends .p3d-friends__invite{flex-direction:column;align-items:stretch;
 padding:12px 14px;gap:8px}
.px.p3d-friends .p3d-friends__invite-words{flex:none}
.px.p3d-friends .p3d-friends__invite-linkrow{display:flex;gap:8px;flex-wrap:nowrap}
.px.p3d-friends .p3d-friends__invite-linkrow{width:100%;box-sizing:border-box}
.px.p3d-friends .p3d-friends__invite-linkrow .p3d-btn{padding:0 10px} /* Step431C: SHARE inside card edge L */ /* Step425C FinalFriendsL: link+copy+SHARE one row */
.px.p3d-friends .p3d-friends__invite-linkrow .p3d-btn{flex:none}
.px.p3d-friends .p3d-friends__invite-link{min-width:0}
.px.p3d-friends .p3d-friends__invite-link{flex:1 1 0;min-width:0} /* Step431C: SHARE clipped in 300px L column */
.px.p3d-friends .p3d-friends__invite-link{flex:1 1 0;min-width:0;height:42px; /* Step431C: basis auto clipped SHARE */
 padding:0 12px;border-radius:11px;border:1px solid var(--ln);
 background:#070a07;color:var(--tx);font-size:13px}
/* Step432C FinalFriends art: crossed cues top-right */
.px.p3d-friends .p3d-friends__invite{position:relative}
.px.p3d-friends .p3d-friends__invite-art{position:absolute;top:10px;right:12px;line-height:0;pointer-events:none}
.px.p3d-friends .p3d-friends__invite-words{padding-right:58px}
.px.p3d-friends .p3d-friends__split{display:grid;grid-template-columns:1fr 1fr;
 gap:8px;margin:-2px 0 8px 48px}
.px.p3d-friends .p3d-friends__split-btn{min-height:46px;border-radius:11px;
 display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;
 cursor:pointer;font:800 13px/1.15 var(--fc);letter-spacing:.05em}
.px.p3d-friends .p3d-friends__split-btn small{font:600 11px/1 var(--fb);
 letter-spacing:0;text-transform:none;opacity:.75}
.px.p3d-friends .p3d-friends__split-friendly{background:rgba(198,255,90,.12);
 border:1px solid rgba(198,255,90,.45);color:var(--li)}
.px.p3d-friends .p3d-friends__split-usdt{background:rgba(247,210,80,.1);
 border:1px solid rgba(247,210,80,.45);color:var(--go)}
.px.p3d-friends .p3d-friends__quiet{display:flex;gap:14px;margin:0 0 8px 48px}
/* Step440C cycle11: MESSAGE/REMOVE were 22px-tall text
   links (REMOVE is destructive) - real tap targets now. */
.px.p3d-friends .p3d-friends__quiet button{background:none;border:0;cursor:pointer;
 color:var(--mu);font-size:12px;text-decoration:underline;padding:10px 6px;
 min-height:36px}
.px.p3d-friends .p3d-friends__cols{display:flex;flex-direction:column;gap:12px}
.px.p3d-friends .p3d-friends__col{display:flex;flex-direction:column;gap:8px;min-width:0}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-friends .p3d-friends__cols{display:grid;
  grid-template-columns:230px 1fr 1fr;align-items:start;gap:18px}
 .px.p3d-friends .p3d-friends__split{margin-left:0}
 .px.p3d-friends .p3d-friends__quiet{margin-left:0}
}
/* Step355B (FinalFriendsP/L): topbar+title rows (protoPage),
   invite card design pitch, copy-link button, rows flat
   with 38px disc, L columns invite|live+friends|games. */
.px.p3d-friends .pbd{padding:2px 16px 28px}
.px.p3d-friends .p3d-friends__status:empty{display:none}
/* Step506 defect5: error/status is a real banner in flow -
   wraps fully, sits above panes, never clipped or overlapped. */
.px.p3d-friends .p3d-friends__status{position:relative;z-index:2;flex:none;box-sizing:border-box;max-width:100%;padding:10px 12px;border:1px solid var(--ln);border-radius:12px;background:rgba(13,18,13,.96);white-space:normal;overflow:visible;overflow-wrap:anywhere;line-height:1.45}
.px.p3d-friends .p3d-friends__status--bad{color:#ff9a9a;border-color:rgba(255,122,122,.55);background:rgba(46,14,14,.96)}
.px.p3d-friends .p3d-friends__status--good{color:var(--li);border-color:rgba(198,255,90,.45)}
.px.p3d-friends .p3d-friends__suggested-empty{padding:14px;border:1px dashed var(--ln);border-radius:12px;color:var(--mu);font:600 13px/1.5 var(--fb);text-align:center;overflow-wrap:anywhere}
.px.p3d-friends .p3d-friends__invite{padding:14px;gap:10px;
  border-radius:16px;background:linear-gradient(180deg,#161F16,#0D120D);
  border:1px solid var(--ln)}
#app .px.p3d-friends .p3d-friends__invite-words .lb{
  font:italic 800 17px/1.1 var(--fc)!important;letter-spacing:.04em; /* Step431C FinalFriends: italic heading, arena .lb straight !important beat it */
  text-transform:uppercase;color:var(--tx)}
.px.p3d-friends .p3d-friends__invite-words .t{
  font-size:12.5px;line-height:1.4;color:var(--mu)}
.px.p3d-friends .p3d-friends__copy{flex:none;width:42px;
  height:42px;border-radius:11px;border:1px solid var(--ln);
  background:rgba(237,239,232,.05);color:var(--tx);
  font-size:16px;cursor:pointer}
.px.p3d-friends .p3d-friends__invite-linkrow .p3d-btn{
  min-height:42px;border-radius:11px}
.px.p3d-friends .p3d-friends__section{font-size:11px;
  letter-spacing:.14em}
.px.p3d-friends .p3d-friends__row{min-height:56px;
  padding:8px 12px;border-radius:14px}
.px.p3d-friends .p3d-friends__act{min-height:38px;
  border-radius:999px;padding:0 14px}
.px.p3d-friends .p3d-friends__split{margin-left:50px}
.px.p3d-friends .p3d-friends__quiet{margin-left:50px}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-friends .pbd{width:100%;padding:4px 14px 20px}
 .px.p3d-friends .p3d-friends__cols{
  grid-template-columns:300px minmax(0,1fr) minmax(0,1fr); /* Step425C: invite col fits link+copy+SHARE */
  gap:14px}
 .px.p3d-friends .p3d-friends__split{margin-left:0}
 .px.p3d-friends .p3d-friends__quiet{margin-left:0}
 .px.p3d-friends .p3d-friends__row{min-height:52px;
  padding:6px 10px}
}
@media (min-width:1000px){
 .px.p3d-friends .pbd{width:100%;
  padding:8px clamp(16px,3vw,48px) 32px}
 .px.p3d-friends .p3d-friends__cols{display:grid;
  grid-template-columns:minmax(260px,1fr) minmax(0,1.2fr) minmax(0,1fr);
  align-items:start;gap:18px}
}
@media (prefers-reduced-motion:reduce){.px.p3d-friends *{animation:none!important;transition:none!important}}


/* Step385C: design action radius 11 (not pill), invite
   card radius 18 + token card shadow, title ink. */
.px.p3d-friends .p3d-friends__act{border-radius:11px}
.px.p3d-friends .p3d-friends__invite{border-radius:18px;
 box-shadow:inset 0 1px 0 rgba(255,255,255,.06),0 10px 22px rgba(0,0,0,.42)}
/* Step421C1: invite field always present (honest loading/
   unavailable state, never a fake link); FOR USDT split is
   money-OFF disabled; copy feedback in the button. */
.px.p3d-friends .p3d-friends__invite-link:disabled{opacity:.65}
.px.p3d-friends .p3d-friends__copy:disabled{opacity:.45;cursor:default}
.px.p3d-friends .p3d-friends__split-usdt:disabled{opacity:.55;cursor:default}
.px.p3d-friends .p3d-friends__row{
 box-shadow:inset 0 1px 0 rgba(255,255,255,.06),0 10px 22px rgba(0,0,0,.42)}
.px.p3d-friends .ptitle>.h{color:#EEF1E8}
/* Step436C cycle10: landscape columns ellipsised the
   row meta ("Sat, Dec 26 · 1 ..." / "In the app now ·
   1,...") hiding entry/rating. Wrap to two lines in
   landscape instead of truncating. */
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-friends .p3d-friends__sub{white-space:normal;
  overflow:visible;text-overflow:clip;line-height:1.25}
}
.px.p3d-friends .ptitle .bk::before{content:"‹";
  font:800 28px/1 system-ui,sans-serif;color:#EEF1E8}
/* Step442C cycle13 (FinalFriendsL): FRIENDLY / FOR USDT
   split row sat clipped under the tab bar at first paint
   (design shows it whole + next friend). Compact L
   middle-column pitch: rows, split, tabs. */
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-friends .pbd{padding-top:2px}
 .px.p3d-friends .p3d-friends__col{gap:6px}
 .px.p3d-friends .p3d-friends__row{min-height:46px;
  padding:5px 10px;margin-bottom:0}
 .px.p3d-friends .p3d-friends__ava{width:34px;height:34px}
 .px.p3d-friends .p3d-friends__sub{line-height:1.2}
 .px.p3d-friends .p3d-friends__split{margin-bottom:0}
 .px.p3d-friends .p3d-friends__split-btn{min-height:40px}
 .px.p3d-friends .tb button{height:38px}
}

/* Step443C cycle14 (FinalFriendsL): TanvirPool row sat
   under the dock (CHALLENGE bottom 438; design shows
   the row whole). Compact L pitch further: tabs, rows,
   split, message/remove line; name/sub whole, button
   bottom 361 vs dock top 356. Targets stay >=30px. */
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-friends .tb button{height:30px}
 .px.p3d-friends .pbd{gap:4px;padding-top:0}
 .px.p3d-friends .ptitle{min-height:30px}
 .px.p3d-friends .p3d-friends__col{gap:3px}
 .px.p3d-friends .p3d-friends__section{font-size:11px;line-height:1.1}
 .px.p3d-friends .p3d-friends__row{min-height:36px;padding:2px 10px}
 .px.p3d-friends .p3d-friends__ava{width:26px;height:26px}
 .px.p3d-friends .p3d-friends__split-btn{min-height:32px}
 .px.p3d-friends .p3d-friends__act{min-height:34px;height:34px;max-height:34px;padding-top:0;padding-bottom:0;line-height:1}
 .px.p3d-friends .p3d-friends__quiet{margin-bottom:0}
 .px.p3d-friends .p3d-friends__quiet button{min-height:30px;padding:6px}
 .px.p3d-friends .p3d-friends__split-btn small{font-size:11px}
 .px.p3d-friends .p3d-friends__name{line-height:1.15}
 .px.p3d-friends .p3d-friends__sub{line-height:1.1}
}
`;

function ensureStyle(doc) {

    ensureOverlayStyles(doc);

    if (doc.getElementById(STYLE_ID)) {
        return;
    }

    const style = doc.createElement("style");

    style.id = STYLE_ID;
    style.textContent = CSS;

    doc.head.appendChild(style);

}

/** The server's refusal codes, in words a player understands. */
export const MESSAGES = Object.freeze({
    PLAYER_NOT_FOUND: "No player has that name.",
    CANNOT_ADD_SELF: "That's you.",
    INVALID_USERNAME: "Names are 3–30 letters, numbers or _.",
    INVALID_QUERY: "Type at least 2 letters of a name.",
    FRIEND_LIMIT: "Your friends list is full.",
    TOO_MANY_PENDING: "Too many requests waiting. Wait for some answers first.",
    REQUEST_NOT_FOUND: "That request isn't there any more.",
    INVALID_PLAYER: "That player isn't there any more.",
    NOT_FOUND: "Already gone.",
    TRY_AGAIN: "Something changed at the same moment. Try again."
});

const say = (reason) => MESSAGES[reason] || "Couldn't reach the server. Try again.";

const QUERY_PATTERN = /^[A-Za-z0-9_]{2,30}$/;

const tierOf = (p) => (p.rank && p.rank.rank)
    ? p.rank.rank
    : RankManager.rankFor(p.rating);

export default class FriendsView {

    /**
     * @param {object} options
     * @param {object} options.friendsClient - FriendsClient
     * @param {Function} [options.onBack]
     * @param {Function} [options.onChange] - after any write, so
     *        the lobby's friends strip can refresh
     * @param {Document} [options.document]
     */
    constructor(options = {}) {

        const {
            friendsClient = null,
            onBack = null,
            onChange = null,
            onWatch = null,
            onChallenge = null,
            onMessage = null,
            onInvite = null,
            onWallet = null,
            onNotifications = null,
            profileClient = null,
            inviteClient = null,
            inviteOrigin = null,
            // How the browser is sent to connect Facebook. A test
            // passes a recorder; the page uses a real navigation.
            navigate = (url) => {
                if (typeof window !== "undefined") {
                    window.location.assign(url);
                }
            },
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;

        this.client = friendsClient;
        this.onBack = onBack;
        this.onChange = onChange;

        // WATCH (2026-12-08): (friend) => void. Offered on a friend
        // the SERVER says is seated at a live match; the server
        // decides again, at the tap, whether this player may watch.
        this.onWatch = onWatch;

        // CHALLENGE (2026-12-14): (friend) => void. Opens the
        // Challenges board compose naming this friend; sends
        // nothing by itself.
        this.onChallenge = onChallenge;
        // DM entry (B12): opens the chat Friends thread for
        // this friend; sending stays in ChatDrawer.
        this.onMessage = onMessage;
        // FinalFriends INVITE A FRIEND: opens the real invite
        // page (affiliate link); without it the button opens
        // the Find tab instead of pretending to share.
        this.onInvite = onInvite;
        this.onWallet = onWallet;
        this.onNotifications = onNotifications;
        // YOUR GAMES WITH FRIENDS reads the server history;
        // rows the server left unmasked are friend games.
        this.profileClient = profileClient;
        this.inviteClient = inviteClient;
        this.inviteOrigin = inviteOrigin;
        this.inviteLink = "";
        this._expandedId = null;
        this.games = null;
        this.tab = "friends";
        this.navigate = navigate;
        this.doc = doc;

        // Facebook: whether sign-in is on (the server's /status) and
        // whether this player has connected it (GET /api/friends).
        this.facebookEnabled = false;
        this._facebookAsked = false;

        this.state = "idle";
        this.data = { friends: [], incoming: [], outgoing: [], recent: [] };
        this.results = null;
        this.busy = false;

        this._pending = null;

        this.element = null;

        if (this.doc) {
            this._build();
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

    _clear(node) {

        if (typeof node.replaceChildren === "function") {
            node.replaceChildren();
        } else {
            node.children = [];
        }

    }

    _tabs() {
        const el = (t, c, x) => this._el(t, c, x);
        const tabs = el("div", "tb");
        tabs.setAttribute?.("role", "tablist");
        const incoming = this.data?.incoming?.length || 0;
        // Step 241 (A9): roving tabindex + arrow keys +
        // tabpanel wiring (panes wired in _build).
        this._tabUid ||= tabUid("p3d-friends");
        const ids = ["friends", "requests", "find", "recent"];
        const buttons = [];
        for (const [id, label] of [["friends", "Friends"],
                ["requests", "Requests"], ["find", "Find"],
                ["recent", "Recent"]]) {
            const b = el("button",
                "p3d-friends__tab" +
                (this.tab === id ? " on" : ""));
            b.type = "button";
            b.id = `${this._tabUid}-tab-` +
                `${(this._tabButtonSets?.[id] || []).length}-${id}`;
            b.setAttribute?.("role", "tab");
            b.setAttribute?.("aria-controls",
                `${this._tabUid}-panel-${id}`);
            paintTab(b, this.tab === id);
            b.appendChild(el("span", null, label));
            if (id === "requests" && incoming > 0) {
                b.appendChild(el("span", "bdg",
                    String(incoming)));
            }
            b.addEventListener("click", () => {
                this.tab = id;
                this._paintTabs();
            });
            (this._tabButtonSets ||= {})[id] ||= [];
            this._tabButtonSets[id].push(b);
            (this.tabButtons ||= {})[id] =
                this.tabButtons[id] || b;
            buttons.push(b);
            tabs.appendChild(b);
        }
        wireTabKeys(buttons, (i) => {
            this.tab = ids[i];
            this._paintTabs();
        });
        const byId = {};
        ids.forEach((id, i) => { byId[id] = buttons[i]; });
        (this._tabIndicators ||= []).push(
            addTabIndicator(this.doc, tabs, byId));
        return tabs;
    }

    _paintTabs() {
        for (const ind of this._tabIndicators || []) {
            ind?.slide(this.tab);
        }
        for (const id of ["friends", "requests", "find",
                "recent"]) {
            for (const b of this._tabButtonSets?.[id] || []) {
                b.className = "p3d-friends__tab" +
                    (this.tab === id ? " on" : "");
                paintTab(b, this.tab === id);
            }
            if (this.panes?.[id]) {
                this.panes[id].className = "pn" +
                    (this.tab === id ? " on" : "");
            }
        }
    }

    _build() {

        ensureStyle(this.doc);
        ensureProtoTheme();

        const el = (t, c, x) => this._el(t, c, x);

        this.element = el("div",
            "px ly pg bgx p3d-scrim p3d-scrim--show p3d-friends");
        if (typeof window !== "undefined") {
            this._unwatchProtoFit = watchProtoFit(this.element);
        }
        this.card = el("div", "p3d-panel p3d-friends__card");

        const head = el("header", "pt pt--social");
        this.topBar = protoTopBar(this.doc, {
            onWallet: this.onWallet,
            onNotifications: this.onNotifications
        });
        const titleRow = el("div", "ptitle");
        this.backButton = el("button", "bk cut");
        this.backButton.setAttribute("aria-label", "Back");
        this.backButton.appendChild(
            el("span", "bk-label", "Back"));
        this.backButton.type = "button";
        this.backButton.addEventListener("click", () => {
            if (typeof this.onBack === "function") {
                this.onBack();
            }
        });
        this.tabButtons = {};
        this._tabButtonSets = {};
        titleRow.append(this.backButton,
            el("h1", "h p3d-friends__title", "Friends"),
            this._tabs());
        head.append(this.topBar.element, titleRow);
        const pst = el("div", "pst");
        pst.appendChild(this._tabs());

        // ---- search (Find tab) ----
        const search = el("div", "cin p3d-friends__search");
        this.input = el("input", "in p3d-friends__input");
        this.input.type = "search";
        this.input.placeholder = "Name or UID";
        this.input.setAttribute?.("aria-label",
            "Find a player by username or UID");
        this.input.setAttribute?.("autocomplete", "off");
        // Step460D: 48, not 36 - a grouped legacy UID is
        // 39 chars ("a3f9 0c1b 1234 ...", Step459D) and
        // "UID: " + grouped is 44; 36 truncated the paste
        // before classifyUidQuery ever saw it. Same cap
        // on the two ProtoPopupScreens search boxes.
        this.input.setAttribute?.("maxlength", "48");
        // Step453C: UID is ALL CAPITAL - phone keyboard
        // starts capitalised, no autocorrect mangling a
        // pasted/typed UID, hex uppercases as typed
        // (caret kept, same input node).
        this.input.setAttribute?.("autocapitalize",
            "characters");
        this.input.setAttribute?.("autocorrect", "off");
        this.input.setAttribute?.("spellcheck", "false");
        this.input.addEventListener("input", () => {
            const v = this.input.value;
            const up = uppercaseUidTyping(v);
            if (up !== v) {
                const at = this.input.selectionStart;
                this.input.value = up;
                if (Number.isInteger(at)) {
                    try {
                        this.input.setSelectionRange(at, at);
                    } catch { /* noop */ }
                }
            }
        });
        this.input.addEventListener("keydown", (event) => {
            if (event && event.key === "Enter") {
                this.search(this.input.value);
            }
        });
        this.searchButton = el("button", "b l p3d-btn", "FIND");
        this.searchButton.type = "button";
        this.searchButton.addEventListener(
            "click", () => this.search(this.input.value));
        search.append(this.input, this.searchButton);

        this.statusEl = el("div", "p3d-friends__status");
        this.statusEl.setAttribute?.("aria-live", "polite");
        this.resultsEl = el("div", "lst p3d-friends__results");

        this.panes = {
            friends: el("div", "pn on"),
            requests: el("div", "pn"),
            find: el("div", "pn"),
            recent: el("div", "pn")
        };
        for (const id of ["friends", "requests", "find",
                "recent"]) {
            wireTabPanel(this.panes[id], this.tabButtons?.[id],
                `${this._tabUid}-panel-${id}`);
        }
        this.paneEls = {
            friends: el("div", "c p3d-friends__body"),
            requests: el("div", "c"),
            recent: el("div", "c")
        };
        this.bodyEl = this.paneEls.friends;
        this.panes.friends.appendChild(this.paneEls.friends);
        this.panes.requests.appendChild(this.paneEls.requests);
        this.panes.find.append(search,
            el("span", "lb", "Suggested"), this.resultsEl);
        this.panes.recent.appendChild(this.paneEls.recent);

        const body = el("div", "pbd");
        body.append(this.statusEl, this.panes.friends,
            this.panes.requests, this.panes.find,
            this.panes.recent);
        this.card.append(head, pst, body);
        this.element.appendChild(this.card);
        this._paintTabs();
        this._renderResults();
        this._renderBody();

    }


    /** Step355B topbar balance: server figure text only. */
    setBalances(balances = {}) {
        this.topBar?.setBalances(balances);
    }

    mount(parent) {

        if (parent && this.element) {
            parent.appendChild(this.element);
        }

        return this.element;

    }

    /**
     * Arrive from the result screen's CHALLENGE A FRIEND
     * (Wave13-C): say what the next tap does, honestly - the
     * challenge composed for the picked friend is private,
     * only they can join it. Posts nothing by itself.
     */
    showChallengeHint() {

        this._status(
            "Pick a friend and tap CHALLENGE - only they can " +
            "join your private challenge.");

    }

    _status(text, tone = "") {

        this.statusEl.textContent = text || "";
        this.statusEl.className = "p3d-friends__status" +
            (tone ? ` p3d-friends__status--${tone}` : "");

    }

    // --------------------------------------------------------
    // Reading
    // --------------------------------------------------------

    /** Fetches the lists again. One request at a time. */
    refresh() {

        if (this._pending) {
            return this._pending;
        }

        if (!this.client || typeof this.client.getFriends !== "function") {
            this.state = "error";
            this._renderBody();
            return Promise.resolve(null);
        }

        if (this.state !== "ready") {
            this.state = "loading";
            this._renderBody();
        }

        this._pending = (async () => {

            try {

                const [result, history, invite] = await Promise.all([
                    this.client.getFriends(),
                    this.profileClient &&
                    typeof this.profileClient.getHistory ===
                        "function"
                        ? this.profileClient.getHistory(20)
                            .catch(() => null)
                        : Promise.resolve(null),
                    this.inviteClient &&
                    typeof this.inviteClient.getStats ===
                        "function"
                        ? this.inviteClient.getStats()
                            .catch(() => null)
                        : Promise.resolve(null)
                ]);
                this.inviteLink = invite && invite.ok &&
                        typeof invite.invitePath === "string" &&
                        invite.invitePath
                    ? `${this.inviteOrigin ||
                        (typeof location !== "undefined"
                            ? location.origin : "")}` +
                        invite.invitePath
                    : "";
                this.games = history && history.ok &&
                    Array.isArray(history.history)
                    ? history.history.filter((g) =>
                        g && g.opponentMasked === false &&
                        g.opponentId && g.opponent)
                    : null;

                if (!result || !result.ok) {
                    // Step453C: a failed re-read keeps the
                    // lists already on screen (no refresh
                    // wipe); first load still errors.
                    if (this.state !== "ready") {
                        this.state = "error";
                    } else {
                        this._status(
                            "Couldn't refresh friends. " +
                            "Showing the last list.", "bad");
                    }
                    return null;
                }

                this.data = {
                    friends: Array.isArray(result.friends) ? result.friends : [],
                    incoming: Array.isArray(result.incoming) ? result.incoming : [],
                    outgoing: Array.isArray(result.outgoing) ? result.outgoing : [],
                    recent: Array.isArray(result.recent) ? result.recent : [],
                    facebookLinked: result.facebookLinked === true
                };

                if (!this._facebookAsked &&
                    typeof this.client.facebookStatus === "function") {
                    this._facebookAsked = true;
                    const status = await this.client.facebookStatus()
                        .catch(() => null);
                    this.facebookEnabled = Boolean(
                        status && status.ok && status.enabled === true);
                }

                this.state = "ready";

                return result;

            } catch {

                if (this.state !== "ready") {
                    this.state = "error";
                }
                return null;

            } finally {

                this._pending = null;
                this._renderBody();

            }

        })();

        return this._pending;

    }

    /** Looks players up by name prefix. */
    async search(raw) {

        const query = String(raw || "").trim();
        // Step457D: sequence guard - a slow earlier search
        // landing after a newer one overwrote its results
        // (and the add-by-UID row) with the stale query's.
        const seq = (this._searchSeq =
            (this._searchSeq || 0) + 1);

        // Step453C: the client pattern rejected every UID
        // form the server accepts except bare 8-hex -
        // grouped "B7C8 D9E0", the old full UUID and the
        // 32-hex form all failed here before any search.
        if (!QUERY_PATTERN.test(query) &&
                !classifyUidQuery(query)) {
            this.results = null;
            this._renderResults();
            this._status(MESSAGES.INVALID_QUERY, "bad");
            return null;
        }

        if (!this.client || typeof this.client.search !== "function") {
            return null;
        }

        this._lastQuery = query;
        this._status("Searching…");

        const result = await this.client.search(query).catch(() => null);

        if (seq !== this._searchSeq) return null;

        if (!result || !result.ok) {
            this.results = null;
            this._renderResults();
            this._status(say(result && result.reason), "bad");
            return null;
        }

        this.results = Array.isArray(result.players) ? result.players : [];
        this._renderResults();
        const uidQuery = classifyUidQuery(query);
        this._status(this.results.length
            ? ""
            : uidQuery
                ? uidQuery.kind === "legacy"
                    // The old full UID is not the 8-digit
                    // form; never echo it back as "the UID".
                    ? "No player has that old UID."
                    : `No player has UID ${displayUid(uidQuery.uid)}.`
                : `No player names start with "${query}".`);

        return this.results;

    }

    // --------------------------------------------------------
    // Writing - always followed by a fresh read
    // --------------------------------------------------------

    async _write(run, success) {

        if (this.busy) {
            return null;
        }

        // Step452C: busy+refresh rebuilds dropped the
        // focused ACCEPT/DECLINE/ADD to BODY (probe P+L).
        // Remember its label; _renderBody/_renderResults
        // hand focus to the rebuilt equivalent, or to the
        // status line when the row is gone for good.
        const a0 = this.doc?.activeElement;
        this._writeFocusKey = a0 && a0 !== this.doc.body &&
                this.element?.contains?.(a0)
            ? a0.getAttribute?.("aria-label") ||
                (a0.textContent || "").trim() || null
            : null;
        this.busy = true;
        this._renderBody();
        this._renderResults();

        let result = null;

        try {
            result = await run();
        } catch {
            result = null;
        }

        this.busy = false;

        if (result && result.ok) {
            this._status(success(result), "good");
        } else {
            this._status(say(result && result.reason), "bad");
        }

        await this.refresh();

        if (this.results && this._lastQuery) {
            const again = await this.client.search(this._lastQuery).catch(() => null);
            this.results = again && again.ok && Array.isArray(again.players)
                ? again.players
                : this.results;
        }

        this._renderResults();
        this._restoreWriteFocus();

        if (result && result.ok && typeof this.onChange === "function") {
            this.onChange();
        }

        return result;

    }

    add(player) {

        // Step454C: ask by the exact UID when the row
        // carries one - a username that is itself 8 hex
        // digits would resolve to that UID's owner instead.
        return this._write(
            () => this.client.request(
                displayUid(player.publicUid, player.id) ||
                player.username),
            (r) => r.status === "FRIENDS"
                ? `You and ${player.username} are friends now.`
                : `Request sent to ${player.username}.`
        );

    }

    accept(player) {

        return this._write(
            () => this.client.accept(player.id),
            () => `You and ${player.username} are friends now.`
        );

    }


    remove(player, what) {

        return this._write(
            () => this.client.remove(player.id),
            () => what === "decline"
                ? `Request from ${player.username} declined.`
                : what === "cancel"
                    ? `Request to ${player.username} cancelled.`
                    : `${player.username} removed from your friends.`
        );

    }

    // --------------------------------------------------------
    // Rendering
    // --------------------------------------------------------

    _button(label, onClick, ghost = false, extraClass = "") {

        const b = this._el("button",
            "b s p3d-btn p3d-friends__act" + (ghost ? " q p3d-friends__ghost" : " l") +
                (extraClass ? ` ${extraClass}` : ""),
            label);

        b.type = "button";
        b.disabled = this.busy;
        b.addEventListener("click", onClick);

        return b;

    }

    _row(player, { online = null, sub = null, actions = [], live = false } = {}) {

        const el = (t, c, x) => this._el(t, c, x);

        const row = el("div", "li p3d-friends__row");

        const tier = tierOf(player);

        const ava = el("span", "cut avw p3d-friends__ava", initialsFor(player.username));
        // Real emblem when the payload carries one;
        // initials stay where there is no art.
        paintAvatar(ava, player.avatar,
            initialsFor(player.username));

        ava.style.borderColor = tier.tone;

        if (online !== null) {
            ava.appendChild(el("span",
                "dot p3d-friends__dot" + (online ? " on p3d-friends__dot--on" : "")));
        }

        const who = el("span", "f1 c p3d-friends__who");

        who.appendChild(el("span", "nm p3d-friends__name", player.username || "—"));

        who.appendChild(el("span",
            "t sm m p3d-friends__sub" + (live
                ? " p3d-friends__sub--live"
                : online ? " p3d-friends__sub--on" : ""),
            // Step455D: UID in place on EVERY row (friends,
            // requests, live, recent), not only search -
            // a custom sub used to hide it entirely.
            (sub || `LV ${player.level ?? 1} · ${tier.name} · ` +
                `${Number(player.rating || 0).toLocaleString("en-US")}`) +
                (displayUid(player.publicUid, player.id) &&
                        !(sub || "").includes("UID ")
                    ? ` · UID ${displayUid(
                        player.publicUid, player.id)}`
                    : "")));

        const acts = el("span", "r wr p3d-friends__actions");

        for (const a of actions) {
            acts.appendChild(a);
        }

        row.append(ava, who, acts);

        return row;

    }

    _section(label, count) {

        const head = this._el("div", "r sb");
        head.appendChild(this._el("span",
            "lb p3d-friends__section", label));

        if (count !== undefined) {
            head.appendChild(this._el("span", "bdg p3d-friends__count", String(count)));
        }

        return head;

    }

    _restoreWriteFocus() {
        const key = this._writeFocusKey;
        if (!key) return;
        this._writeFocusKey = null;
        const active = this.doc?.activeElement;
        if (active && active !== this.doc.body &&
                !active.disabled &&
                active.isConnected !== false) return;
        const keyOf = (n) =>
            n.getAttribute?.("aria-label") ||
            (n.textContent || "").trim();
        const scopes = [this.paneEls?.requests,
            this.resultsEl, this.paneEls?.friends]
            .filter((s) => s?.querySelectorAll);
        let target = null;
        for (const scope of scopes) {
            target = [...scope.querySelectorAll("button")]
                .find((n) => !n.disabled &&
                    keyOf(n) === key) || null;
            if (target) break;
        }
        if (!target && this.statusEl &&
                (this.statusEl.textContent || "").trim()) {
            target = this.statusEl;
            target.setAttribute?.("tabindex", "-1");
        }
        if (!target && this.input &&
                (!this.input.getClientRects ||
                    this.input.getClientRects().length)) {
            // ADD became SENT/disabled: back to search.
            target = this.input;
        }
        if (target && typeof target.focus === "function") {
            try { target.focus({ preventScroll: true }); }
            catch { target.focus(); }
        }
    }

    _renderResults() {

        if (!this.resultsEl) return;
        this._clear(this.resultsEl);

        if (!this.results || !this.results.length) {
            // Step506 defect5: "Suggested" always carries an
            // honest empty state, never a bare heading.
            this.resultsEl.appendChild(this._el("div",
                "p3d-friends__empty p3d-friends__suggested-empty",
                Array.isArray(this.results)
                    ? "No players found for that search. " +
                        "Try a different name or UID."
                    : "No suggestions yet. Search by name " +
                        "or UID (XXXX-XXXX) to add a friend."));
            return;
        }

        this.resultsEl.appendChild(this._section("PLAYERS"));

        for (const p of this.results) {

            const actions = [];

            if (p.relation === "NONE") {
                actions.push(this._button("ADD", () => this.add(p)));
            } else if (p.relation === "INCOMING") {
                actions.push(this._button("ACCEPT", () => this.accept(p)));
            } else {
                const tag = this._button(
                    p.relation === "FRIEND" ? "FRIENDS" : "SENT", () => {}, true);
                tag.disabled = true;
                actions.push(tag);
            }

            this.resultsEl.appendChild(this._row(p, { actions }));

        }

    }

    _renderBody() {

        if (!this.bodyEl) {
            return;
        }

        const el = (t, c, x) => this._el(t, c, x);
        const friendsEl = this.paneEls.friends;
        const requestsEl = this.paneEls.requests;
        const recentEl = this.paneEls.recent;
        // Step453C: rebuild must not clamp pane scroll.
        const scrolls = [friendsEl, requestsEl, recentEl]
            .map((n) => n.scrollTop || 0);
        this._restorePaneScrolls = () => {
            [friendsEl, requestsEl, recentEl]
                .forEach((n, i) => {
                    if (scrolls[i] > 0 &&
                            n.scrollTop !== scrolls[i]) {
                        n.scrollTop = scrolls[i];
                    }
                });
        };
        this._clear(friendsEl);
        this._clear(requestsEl);
        this._clear(recentEl);
        this.bodyEl = friendsEl;

        if (this.state === "loading" || this.state === "idle") {
            friendsEl.appendChild(
                buildSkeleton(this.doc, { rows: 4 }));
            return;
        }

        if (this.state === "error") {
            const box = el("div", "emp p3d-friends__empty",
                "Couldn't load your friends. ");
            // Step450C cycle18: RETRY focus restored on
            // re-fail (loading render drops it to BODY),
            // like Clubs Step449C.
            this.retryButton = this._button(
                "RETRY", () => {
                    this._retryFocus = true;
                    this.refresh();
                }, true);
            box.appendChild(this.retryButton);
            friendsEl.appendChild(box);
            if (this._retryFocus) {
                this._retryFocus = false;
                this.retryButton.focus?.();
            }
            return;
        }

        const { friends, incoming, outgoing } = this.data;
        const recent = Array.isArray(this.data.recent)
            ? this.data.recent : [];

        this._renderFacebook(friendsEl);

        // ---- Requests tab: incoming + sent ----
        requestsEl.appendChild(
            this._section("REQUESTS"));
        if (!incoming.length) {
            const emp = el("div", "emp");
            emp.append(emptyArtEl(this.doc, "friends", 56), el("div", "h", "No requests"),
                el("div", "t m p3d-friends__empty",
                    "When someone adds you, it shows up here."));
            requestsEl.appendChild(emp);
        }
        for (const p of incoming) {
            requestsEl.appendChild(this._row(p, {
                sub: "WANTS TO BE FRIENDS",
                actions: [
                    this._button("ACCEPT", () => this.accept(p)),
                    this._button("DECLINE",
                        () => this.remove(p, "decline"), true)
                ]
            }));
        }
        if (outgoing.length) {
            requestsEl.appendChild(
                this._section("SENT"));
            for (const p of outgoing) {
                requestsEl.appendChild(this._row(p, {
                    sub: "WAITING FOR AN ANSWER",
                    actions: [this._button("CANCEL",
                        () => this.remove(p, "cancel"), true)]
                }));
            }
        }

        // ---- Friends tab (FinalFriends) ----
        // Step353 batch4: three columns in landscape
        // (invite | live+friends | your games), one column
        // portrait; live friends are not duplicated in the
        // friends list; no counter chips / summary line.
        const live = friends.filter((f) => f.playing === true);
        const listed = friends.filter(
            (f) => f.playing !== true);
        const onlineListed = listed.filter(
            (f) => f.online).length;
        const cols = el("div", "p3d-friends__cols");
        const colInvite = el("div", "p3d-friends__col");
        const colFriends = el("div", "p3d-friends__col");
        const colGames = el("div", "p3d-friends__col");
        cols.append(colInvite, colFriends, colGames);
        friendsEl.appendChild(cols);

        // INVITE A FRIEND: link field only when the real
        // affiliate payload carried one; SHARE opens the
        // invite page (or Find when unwired).
        const invite = el("div", "p3d-friends__invite");
        const inviteWords = el("span",
            "p3d-friends__invite-words");
        inviteWords.append(
            el("span", "lb", "Invite a friend"),
            el("span", "t sm m",
                "Your link brings friends straight into the app \u2014 joins count for you."));
        // Step432C (FinalFriendsP/L): crossed-cues + 8-ball
        // art top-right of the invite card (was missing).
        const inviteArt = el("span", "p3d-friends__invite-art");
        inviteArt.setAttribute?.("aria-hidden", "true");
        {
            const ns = "http://www.w3.org/2000/svg";
            const mk = (tag, attrs, text) => {
                const node = this.doc.createElementNS
                    ? this.doc.createElementNS(ns, tag)
                    : el(tag, null, text);
                for (const [k, v] of Object.entries(attrs)) {
                    node.setAttribute?.(k, v);
                }
                if (text) node.textContent = text;
                return node;
            };
            const svg = mk("svg", { viewBox: "0 0 64 64",
                width: "52", height: "52", fill: "none" });
            svg.append(
                mk("path", { d: "M8 8 L52 52 M56 8 L12 52",
                    stroke: "#C9A86A", "stroke-width": "3",
                    "stroke-linecap": "round" }),
                mk("circle", { cx: "32", cy: "32", r: "13",
                    fill: "#101410", stroke: "#3A4A38",
                    "stroke-width": "2" }),
                mk("circle", { cx: "32", cy: "32", r: "7.5",
                    fill: "#EEF1E8" }),
                mk("text", { x: "32", y: "36",
                    "text-anchor": "middle", "font-size": "10",
                    "font-weight": "800", fill: "#101410" }, "8"));
            inviteArt.appendChild(svg);
        }
        invite.append(inviteWords, inviteArt);
        const linkRow = el("div",
            "p3d-friends__invite-linkrow");
        {
            const field = el("input",
                "p3d-friends__invite-link");
            field.type = "text";
            field.readOnly = true;
            field.disabled = !this.inviteLink;
            field.value = this.inviteLink
                ? this.inviteLink.replace(
                    /^https?:\/\//, "")
                : (this.state === "ready"
                    ? "Invite link unavailable"
                    : "Loading your invite link\u2026");
            field.setAttribute?.("aria-label",
                "Your invite link");
            field.addEventListener("click", () => {
                if (typeof field.select === "function") {
                    field.select();
                }
            });
            linkRow.appendChild(field);
            const copy = el("button",
                "p3d-friends__copy", "\u29C9");
            copy.type = "button";
            copy.disabled = !this.inviteLink;
            copy.setAttribute?.("aria-label", "Copy link");
            copy.addEventListener("click", async () => {
                try {
                    await navigator.clipboard.writeText(
                        this.inviteLink);
                    copy.textContent = "\u2713";
                    this._status("Invite link copied.",
                        "good");
                } catch {
                    if (typeof field.select === "function") {
                        field.select();
                    }
                    this._status(
                        "Copy the link from the field.");
                }
            });
            linkRow.appendChild(copy);
        }
        linkRow.appendChild(this._button(
            typeof this.onInvite === "function"
                ? "SHARE" : "FIND A PLAYER",
            () => {
                if (typeof this.onInvite === "function") {
                    this.onInvite();
                } else {
                    this.tab = "find";
                    this._paintTabs();
                }
            }));
        invite.appendChild(linkRow);
        colInvite.appendChild(invite);

        // LIVE NOW: only friends the server says are seated
        // at a match. No venue/watcher count exists in the
        // friends payload, so none is shown.
        colFriends.appendChild(this._section("LIVE NOW"));
        if (!live.length) {
            colFriends.appendChild(el("div",
                "t sm m p3d-friends__empty",
                "No friends are in a match right now."));
        }
        for (const f of live) {
            colFriends.appendChild(this._row(f, {
                online: true,
                live: true,
                sub: "In a match now",
                actions: typeof this.onWatch === "function"
                    ? [this._button("WATCH",
                        () => this.onWatch(f), true,
                        "p3d-friends__live")]
                    : []
            }));
        }

        colFriends.appendChild(this._section(
            `FRIENDS \u00b7 ${onlineListed} IN THE APP`));
        if (!listed.length) {
            const emp = el("div", "emp");
            emp.append(emptyArtEl(this.doc, "friends", 56),
                el("div", "h",
                    friends.length
                        ? "Everyone is in a match"
                        : "No friends yet"),
                el("div", "t m p3d-friends__empty",
                    friends.length
                        ? "Your friends are playing above."
                        : "Find a player by name in Find and " +
                            "send a request."));
            colFriends.appendChild(emp);
        }
        const ordered = [...listed].sort((a, b) =>
            (b.online === true) - (a.online === true));
        for (const f of ordered) {
            const tier = tierOf(f);
            const rating =
                Number(f.rating || 0).toLocaleString("en-US");
            const canChallenge =
                typeof this.onChallenge === "function";
            const expanded = canChallenge &&
                (this._expandedId === f.id ||
                 (this._expandedId === null &&
                  f.online === true &&
                  ordered.find((x) => x.online)?.id ===
                      f.id));
            colFriends.appendChild(this._row(f, {
                online: f.online === true,
                // Step460O: INVITE first - trailing it
                // truncated to "INV..." in the row.
                sub: (f.fromInvite ? "INVITE \u00b7 " : "") +
                    (f.online
                    ? `In the app now \u00b7 ${rating}`
                    : `LV ${f.level ?? 1} \u00b7 ${tier.name} ` +
                      `\u00b7 ${rating}`) +
                    (f.fromFacebook ? " \u00b7 FACEBOOK" : ""),
                actions: canChallenge
                    ? [this._button("CHALLENGE", () => {
                        this._expandedId = expanded
                            ? "__none__" : f.id;
                        this._renderBody();
                    }, true)]
                    : [
                        ...(typeof this.onMessage === "function"
                            ? [this._button("MESSAGE",
                                () => this.onMessage(f), true)]
                            : []),
                        this._button("REMOVE",
                            () => this._confirmRemove(f), true)
                    ]
            }));
            if (expanded) {
                // FRIENDLY = private PRACTICE challenge
                // (free, unranked - real server category);
                // FOR USDT is money-OFF disabled (SOON).
                // Nothing posts from here.
                const split = el("div",
                    "p3d-friends__split");
                const friendly = el("button",
                    "p3d-friends__split-btn " +
                    "p3d-friends__split-friendly");
                friendly.type = "button";
                friendly.append(
                    el("span", null, "FRIENDLY"),
                    el("small", null, "free, unranked"));
                friendly.addEventListener("click", () =>
                    this.onChallenge(f,
                        { category: "PRACTICE" }));
                const usdt = el("button",
                    "p3d-friends__split-btn " +
                    "p3d-friends__split-usdt");
                usdt.type = "button";
                usdt.append(
                    el("span", null, "FOR USDT"),
                    el("small", null, "USDT \u00b7 SOON"));
                // Money OFF: no USDT challenge can be
                // composed or charged, so the button is
                // honestly disabled - FRIENDLY is the
                // playable path.
                usdt.disabled = true;
                usdt.setAttribute?.("aria-disabled",
                    "true");
                split.append(friendly, usdt);
                colFriends.appendChild(split);
                const quiet = el("div",
                    "p3d-friends__quiet");
                if (typeof this.onMessage === "function") {
                    const msg = el("button", null, "MESSAGE");
                    msg.type = "button";
                    msg.addEventListener("click",
                        () => this.onMessage(f));
                    quiet.appendChild(msg);
                }
                const rem = el("button", null, "REMOVE");
                rem.type = "button";
                rem.addEventListener("click",
                    () => this._confirmRemove(f));
                quiet.appendChild(rem);
                colFriends.appendChild(quiet);
            }
        }

        // YOUR GAMES WITH FRIENDS: server history rows the
        // server left unmasked (accepted friends only).
        colGames.appendChild(this._section(
            "YOUR GAMES WITH FRIENDS"));
        if (!this.games || !this.games.length) {
            const emp = el("div", "emp");
            emp.append(emptyArtEl(this.doc, "matches", 56),
                el("div", "h",
                    "No games with friends yet"),
                el("div", "t m p3d-friends__empty",
                    "Play a friend and the result will " +
                    "show here."));
            colGames.appendChild(emp);
        }
        for (const g of (this.games || []).slice(0, 5)) {
            const when = g.playedAt
                ? new Date(g.playedAt) : null;
            const whenText = when &&
                    !Number.isNaN(when.getTime())
                ? when.toLocaleDateString([], {
                    weekday: "short", day: "numeric",
                    month: "short" })
                : "";
            const entryText = Number.isSafeInteger(
                    g.entryFeeUnits) && g.entryFeeUnits > 0
                ? `${formatUsdt(g.entryFeeUnits)} entry`
                : "friendly";
            const row = this._row(
                { username: g.opponent,
                    rating: 0, level: 1 },
                {
                    sub: [whenText, entryText]
                        .filter(Boolean).join(" \u00b7 "),
                    actions:
                        typeof this.onChallenge === "function"
                        ? [this._button(
                            g.won === true
                                ? "REMATCH"
                                : "CHALLENGE BACK",
                            () => this.onChallenge({
                                id: g.opponentId,
                                username: g.opponent
                            }), g.won === true)]
                        : []
                });
            const nameEl = row.children &&
                row.children[1] && row.children[1].children &&
                row.children[1].children[0];
            if (nameEl) {
                nameEl.textContent =
                    `${g.won === true ? "Beat" : "Lost to"} ` +
                    `${g.opponent}`;
            }
            colGames.appendChild(row);
        }

        // ---- Recent tab: server recent opponents if sent,
        // honest empty state until then ----
        recentEl.appendChild(el("span", "lb",
            "Players you met recently"));
        if (!recent.length) {
            const emp = el("div", "emp");
            emp.append(emptyArtEl(this.doc, "matches", 56), el("div", "h", "No recent players"),
                el("div", "t m p3d-friends__empty",
                    "Players you meet at a table will show " +
                    "up here."));
            recentEl.appendChild(emp);
        }
        for (const p of recent) {
            recentEl.appendChild(this._row(p, {
                online: p.online === true,
                sub: p.recentNote || undefined,
                actions: [
                    ...(typeof this.onChallenge === "function"
                        ? [this._button("REMATCH",
                            () => this.onChallenge(p))]
                        : []),
                    ...(p.relation === "NONE" || !p.relation
                        ? [this._button("ADD",
                            () => this.add(p), true)]
                        : [])
                ]
            }));
        }

        this._restorePaneScrolls?.();
    }

    /**
     * The Facebook line above the lists: a way to connect it, or a
     * note that it is connected. Nothing when sign-in is off.
     */
    _renderFacebook(target = this.bodyEl) {

        const el = (t, c, x) => this._el(t, c, x);

        this.facebookButton = null;

        if (this.data.facebookLinked) {
            target.appendChild(el("div", "p3d-friends__fbline",
                "Facebook connected · friends of yours who play are added here automatically"));
            return;
        }

        if (!this.facebookEnabled) {
            return;
        }

        const card = el("div", "p3d-friends__fb");
        const text = el("div", "p3d-friends__fb-text");

        text.append(
            el("div", "p3d-friends__fb-title", "Find your Facebook friends"),
            el("div", "p3d-friends__fb-sub",
                "Connect Facebook and anyone you know there who plays is added here automatically.")
        );

        this.facebookButton = el("button", "p3d-friends__fb-btn", "CONNECT FACEBOOK");
        this.facebookButton.type = "button";
        this.facebookButton.addEventListener("click", () => {
            if (typeof this.client.facebookConnectUrl === "function") {
                this.navigate(this.client.facebookConnectUrl());
            }
        });

        card.append(text, this.facebookButton);
        target.appendChild(card);

    }

    /** Unfriending takes a second tap, on the same button. */
    _confirmRemove(friend) {

        if (this._armed === friend.id) {
            this._armed = null;
            return this.remove(friend, "unfriend");
        }

        this._armed = friend.id;
        this._status(`Tap REMOVE again to remove ${friend.username}.`);

        return null;

    }

}

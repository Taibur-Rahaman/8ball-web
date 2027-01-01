// ============================================================
// PROTO VENUES + MATCHMAKING (Wave 26 B2 + B3)
// ============================================================
//
// The prototype's Venues page and Finding-opponent screen as
// standalone components, because LobbyView home wiring is
// Group 1's and main3d's searching screen is the coordinator's
// to swap. Both are presentation + callbacks only:
//
//   ProtoVenues      onPlay(entryFeeUnits, tier, modeSize)
//                    onShortfall({shortfallUnits, tier, modeSize})
//                    setBalance(units|null), setActivity(rows),
//                    setMode(size), setBalances({usdt, coins})
//   ProtoMatchmaking mirrors main3d's searchingView shape:
//                    element, onCancel, setStatus(text),
//                    setStake(tier, modeSize),
//                    setOpponent(name, rating, myRating),
//                    setFound(bool), setMe({username, avatar,
//                    level, rating}), setActivity(count)
//
// Figures are real: STAKE_TIERS fees, modePrizeUnits prizes at
// the displayed fee, server activity counts when handed in
// (dash otherwise - never an invented crowd).

//
// Step 265 (backlog A11 phase 7): the ProtoVenues page moved
// verbatim to ProtoVenuesLazy.js and loads through
// ui/lazyView.js on first entry (idle-prefetched from the
// lobby). ProtoMatchmaking stays EAGER here: it is the
// searching screen, shown the moment a queue joins with the
// entry already held, and its Cancel button is the way out -
// it must never wait on a chunk. The shared helpers it uses
// (titleCase, fkUnits, amountEl, venueArtEl) stay here too;
// the lazy page imports titleCase/fkUnits from this module.

import { formatUsdt } from "../../shared/money.js";
import {
    LOBBY_MODES, modePrizeUnits,
    platformFeePercentText
} from "../../match/StakeConfig.js";
import { venueArt } from "./venueArt.js";
import { slotUrl, guardBrandImage } from "./branding.js";
import {
    pel, setVar, protoRoot, protoIcon, svgIcon,
    protoAvatar, clearNode, fmtNum
} from "./protoPage.js";

export const titleCase = (text) => String(text || "")
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());

/** Prototype fk(): 32,768 USDT reads 32.8K on a card. */
export function fkUnits(units) {
    const usdt = units / 1_000_000;
    if (usdt >= 10000) {
        return `${(usdt / 1000).toFixed(1).replace(/\.0$/, "")}K`;
    }
    return formatUsdt(units, { group: true })
        .replace(/\s*USDT$/, "");
}

function amountEl(doc, units, sizeEm = 1.7) {
    const am = pel(doc, "span", "am u");
    // Step 239 (backlog A10): same Number() hardening as the
    // icon/glyph helpers; literal callers are unchanged.
    const n = Number(sizeEm);
    const size = Number.isFinite(n) && n > 0
        ? Math.min(n, 16) : 1.7;
    setVar(am, "--z", `${size}em`);
    am.append(pel(doc, "span", null, fkUnits(units)));
    return am;
}

const VENUE_SLOT = {
    london: "venue-london-downtown",
    sydney: "venue-sydney-harbour-lounge",
    lisbon: "venue-lisbon-summer-club",
    tokyo: "venue-tokyo-lantern-hall",
    "las-vegas": "venue-las-vegas-neon-room",
    jakarta: "venue-jakarta-ring-of-fire",
    toronto: "venue-toronto-lakeshore-suite",
    cairo: "venue-cairo-nile-lounge",
    dubai: "venue-dubai-sky-lounge",
    shanghai: "venue-shanghai-bund-club",
    paris: "venue-paris-rooftop-club",
    rio: "venue-rio-carnival-club",
    istanbul: "venue-istanbul-bosphorus-hall",
    venice: "venue-venice-masquerade-hall",
    monaco: "venue-monaco-riviera-club",
    manhattan: "venue-manhattan-penthouse"
};

function venueArtEl(doc, tier, sizeEm = null) {
    const vn = pel(doc, "i", "vn");
    const n = Number(sizeEm);
    if (Number.isFinite(n) && n > 0) {
        setVar(vn, "--s", `${Math.min(n, 16)}em`);
    }
    vn.setAttribute("aria-hidden", "true");
    // Final All-venues card: full-bleed design venue art
    // across the card top (matchmaking keeps its thumb).
    const slot = !sizeEm && VENUE_SLOT[tier.id];
    if (slot && slotUrl(slot)) {
        vn.style.left = "0";
        vn.style.top = "0";
        vn.style.width = "100%";
        vn.style.height = "11em";
        vn.style.transform = "none";
        vn.style.overflow = "hidden";
        const img = pel(doc, "img", null);
        img.setAttribute("src", slotUrl(slot));
        img.setAttribute("alt", "");
        img.setAttribute("loading", "lazy");
        img.setAttribute("decoding", "async");
        img.setAttribute("data-brand-slot", slot);
        guardBrandImage(img, slot, doc);
        img.style.width = "100%";
        img.style.height = "100%";
        img.style.objectFit = "cover";
        img.style.display = "block";
        // Guard reverts an override to the shipped art first;
        // only a default that also fails hides the frame.
        img.addEventListener?.("error", () => {
            if (img.getAttribute("src") ===
                    slotUrl(slot) || !slotUrl(slot)) {
                vn.style.display = "none";
            }
        });
        vn.appendChild(img);
        return vn;
    }
    const art = venueArt(tier.environment || tier.id);
    if (art) vn.innerHTML = art.svg;
    return vn;
}

// ---- Wave 27 B: matchmaking animation states ----
// searching -> opponent found -> entries into the pot -> into
// the table (merged prototype §1), driven by the REAL events
// AppShell already delivers: setStake (queue joined, entry
// escrowed by the server at join - MatchmakingService locks
// the wallet in the join transaction, so the prototype's
// "nothing is charged until found" line is NOT used) and
// setFound(true) (matchmaking:update JOINED / BOT_FILLED /
// resume-full). The pot stage counts the real pot
// (tier entry x mode size); the table itself still opens on
// the server's paidGame:started, never on this animation.
// FOUND_STALL (main3d) re-enables cancelButton and sets the
// status after 15s: the button stays in the header at every
// stage and an external status set after found is never
// overwritten by stage copy.
const MM_STYLE_ID = "p3d-matchmaking-style";
const MM_CSS = `
.p3d-mm-steps { display:flex; gap:.5em; justify-content:center; }
.p3d-mm-steps span { width:3.2em; height:.55em;
    background:rgba(237,239,232,.16);
    clip-path:polygon(.3em 0,100% 0,calc(100% - .3em) 100%,0 100%); }
.p3d-mm-steps span.on { background:var(--li,#C6FF5A); }
.p3d-mm-mid { position:relative; display:flex;
    flex-direction:column; align-items:center; gap:.8em; }
.p3d-mm-pot { display:flex; flex-direction:column;
    align-items:center; gap:.3em; }
.p3d-mm-fly { position:absolute; top:38%; width:2em; height:2em;
    border-radius:50%; pointer-events:none;
    background:radial-gradient(circle at 35% 30%,#fff3b0,
        #F7D250 55%,#b8860b);
    box-shadow:0 .2em .5em rgba(0,0,0,.6);
    animation:p3d-mm-fly .9s ease-in both; }
.p3d-mm-fly.l { left:-3.4em; }
.p3d-mm-fly.r { right:-3.4em; animation-name:p3d-mm-flyr; }
.p3d-mm .pt { flex-wrap:wrap; }
.p3d-mm .pt .h { white-space:nowrap; }
/* Step 328 batch D: Search/Vs centred max-width column at
   landscape/wide instead of full-bleed stretch, rounded
   green cards, floored cancel type. */
@media (orientation:landscape) and (max-height:560px),
       (min-width:1000px){
 .px.p3d-mm .pbd{width:min(980px,100%);margin:0 auto;
  padding:14px 18px 84px}
 .px.p3d-mm .pt{width:min(980px,100%);margin:0 auto}
 .px.p3d-mm .cut{clip-path:none;border-radius:18px;
  background:linear-gradient(180deg,#20291a,#0d120d)}
 .px.p3d-mm .b{border-radius:14px;clip-path:none;
  font-size:max(14px,1.6em);min-height:48px}
 .px.p3d-mm .t{font-size:max(13px,1.3em)}
}
@keyframes p3d-mm-fly {
    from { transform:translate(0,1.6em) scale(.7); opacity:0; }
    35% { opacity:1; }
    to { transform:translate(3.4em,-.6em) scale(.45); opacity:0; } }
@keyframes p3d-mm-flyr {
    from { transform:translate(0,1.6em) scale(.7); opacity:0; }
    35% { opacity:1; }
    to { transform:translate(-3.4em,-.6em) scale(.45); opacity:0; } }
@media (prefers-reduced-motion:reduce) {
    .p3d-mm-fly { display:none; } }

/* Step 339 Social (FinalSearchP/L, FinalVsP/L): round
   player discs + rounded money strip; rating-range copy
   deliberately NOT adopted (server seats FIFO, HANDOFF
   delta) - honest seated-in-order line kept. */
.px.p3d-mm .avw{border-radius:50%!important;clip-path:none!important;overflow:visible}
.px.p3d-mm .avw::before{display:none}
.px.p3d-mm .cut{border-radius:16px;clip-path:none}
.px.p3d-mm .b{border-radius:14px;clip-path:none}
@media (prefers-reduced-motion:reduce){.px.p3d-mm *{animation:none!important;transition:none!important}}

/* Step353 batch3 (FinalSearchP/L, FinalVsP/L): radar hero,
   stacked Vs cards, money strip, preset-hello, BREAKING
   IN, cancel pinned; labels 10-11px, money two decimals. */
.px.p3d-mm .pbd{gap:12px;padding:14px 16px 18px;justify-content:flex-start!important;overflow-y:auto}
.px.p3d-mm .pt .h{font-size:28px}
.px.p3d-mm .bk{width:46px;height:46px;padding:0;justify-content:center}
.px.p3d-mm .bk span:last-child{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
.p3d-mm-sub{font:800 11px var(--fc);letter-spacing:.1em;color:#a9b2a2;text-align:center}
.p3d-mm-hero{display:flex;flex-direction:column;align-items:center;gap:4px}
.p3d-mm-radar{width:200px;height:200px}
.p3d-mm-name{font:800 22px var(--fc);text-transform:uppercase}
.p3d-mm-rating,.p3d-mm-searching{font-size:13px;color:#a9b2a2}
.p3d-mm-pill{align-self:center;border:1px solid rgba(198,255,90,.45);border-radius:999px;padding:5px 12px;font:800 11px var(--fc);letter-spacing:.08em;color:#c6ff5a}
.p3d-mm-fair{gap:8px}
.p3d-mm-fair .lb{font-size:11px}
.p3d-mm-check{display:flex;gap:8px;margin:0;font-size:12.5px;line-height:1.4;color:#d8dcd2}
.p3d-mm-tick{color:#c6ff5a;font-weight:800}
.p3d-mm-strip{display:grid;grid-template-columns:1fr 1fr 1.3fr;gap:10px}
.p3d-mm-col{gap:2px}
.p3d-mm-col .lb{font-size:11px}
.p3d-mm-amt{font:800 21px/1.1 var(--fc);color:#f7d250;white-space:nowrap}
.p3d-mm-sub2{font-size:11px;color:#a9b2a2}
.p3d-mm-status{text-align:center;margin:0}
.p3d-mm-wait{display:flex;gap:8px;justify-content:center;align-items:baseline}
.p3d-mm-wait .lb{font-size:11px}
.p3d-mm-clock{font:800 18px var(--fc);font-variant-numeric:tabular-nums}
.p3d-mm-cancel{position:sticky;bottom:12px;width:100%;min-height:48px;font-size:16px}
.p3d-mm-player{display:flex;align-items:center;gap:16px;padding:16px}
.p3d-mm-player .avw{border-radius:50%}
.p3d-mm-pwords{gap:8px;min-width:0}
.p3d-mm-pname{font:800 32px/1 var(--fc);text-transform:uppercase;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.p3d-mm-chips{gap:8px;flex-wrap:wrap}
.p3d-mm-chip{border:1px solid rgba(237,239,232,.2);border-radius:999px;padding:4px 10px;font:800 11px var(--fc);letter-spacing:.06em}
.p3d-mm-vs{text-align:center;color:#f7d250;font-size:58px;line-height:1}
.p3d-mm-hello{gap:8px}
.p3d-mm-hello .lb{font-size:11px}
.p3d-mm-hellochips{gap:8px;flex-wrap:wrap}
.p3d-mm-hellochip{min-height:36px;padding:0 14px;border-radius:999px;border:1px solid rgba(237,239,232,.25);background:#161f16;color:#eef1e8;font-size:13px;cursor:pointer}
.p3d-mm-hellochip.on{background:#c6ff5a;color:#0b0f05;border-color:#c6ff5a}
.p3d-mm-breaking{position:sticky;bottom:12px;text-align:center;background:linear-gradient(180deg,#d8ff8a,#9be22d);color:#0b0f05;border-radius:14px;padding:14px;font:800 21px var(--fc);letter-spacing:.05em}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-mm .pbd{padding:10px 16px 12px;gap:8px}
 .p3d-mm-radar{width:130px;height:130px}
 .p3d-mm-pname{font-size:26px}
 .p3d-mm-vs{font-size:42px}
 .p3d-mm-player{padding:10px 14px}
 .p3d-mm-breaking{padding:10px}
}

/* Step355A playflow round2 (FinalSearch/FinalVs): venue
   pill title on Vs, cards at design pitch, money strip
   columns 95/84/137, SAY HELLO + BREAKING IN pinned to
   the foot full-width, Search cancel pinned at y780.
   Matched-within/head-to-head/rating-range stay absent
   (FIFO honesty, no such data). */
.px.p3d-mm .pt{padding:14px 16px 0;align-items:center;gap:10px}
.px.p3d-mm .pt .h{flex:1;text-align:center}
.p3d-mm[data-found="1"] .pt{justify-content:center;padding-top:16px}
.p3d-mm[data-found="1"] .pt .h{flex:none;text-transform:none;background:#C6FF5A;color:#0B0F05;
 font:italic 800 14px/1.2 var(--fc);letter-spacing:.04em;
 padding:3px 14px;clip-path:polygon(7px 0,100% 0,calc(100% - 7px) 100%,0 100%)}
.p3d-mm[data-found="1"] .tg,.p3d-mm[data-found="1"] .pt .r{display:none}
.px.p3d-mm .pbd{gap:10px;padding:10px 16px 16px;min-height:0;flex:1}
.p3d-mm-sub{margin-top:2px}
.p3d-mm-hero{gap:2px}
.p3d-mm-name{font-size:20px;line-height:1.15}
.p3d-mm-rating,.p3d-mm-searching{line-height:1.2}
.p3d-mm-pill{margin-top:2px}
.p3d-mm-fair{padding:13px;gap:6px}
.p3d-mm-check{line-height:1.35}
.p3d-mm-strip{grid-template-columns:95px 84px 1fr;gap:8px;padding:13px}
.p3d-mm-player{padding:14px 16px;min-height:118px;box-sizing:border-box}
.p3d-mm-vs{margin:0}
.p3d-mm-hello{margin-top:auto}
.p3d-mm-hellochips{justify-content:flex-start}
.p3d-mm-breaking{width:100%;box-sizing:border-box;min-height:50px;
 display:grid;place-items:center;padding:10px;position:static}
.p3d-mm-wait{margin-top:auto}
.p3d-mm-cancel{position:static;margin-top:2px}
/* Step355A round2b */
.p3d-mm-hellochip{padding:0 16px;font-size:13px;white-space:nowrap}

@media (orientation:landscape) and (max-height:560px){
 .px.p3d-mm .pt{padding:10px 16px 0}
 .px.p3d-mm .pbd{display:grid;gap:8px 14px;padding:8px 16px 12px;
  align-content:start}
 /* Search L: radar left, fairness centre, money right. */
 .p3d-mm[data-found="0"] .pbd{grid-template-columns:200px 1fr 270px}
 .p3d-mm[data-found="0"] .p3d-mm-sub{grid-column:1/-1}
 .p3d-mm[data-found="0"] .p3d-mm-hero{grid-column:1;grid-row:2/5}
 .p3d-mm[data-found="0"] .p3d-mm-radar{width:150px;height:150px}
 .p3d-mm[data-found="0"] .p3d-mm-pill{grid-column:1;grid-row:5}
 .p3d-mm[data-found="0"] .p3d-mm-fair{grid-column:2;grid-row:2/5}
 .p3d-mm[data-found="0"] .p3d-mm-strip{grid-column:3;grid-row:2;
  grid-template-columns:1fr 1fr 1.2fr;padding:11px}
 .p3d-mm[data-found="0"] .p3d-mm-status{grid-column:3;grid-row:3}
 .p3d-mm[data-found="0"] .p3d-mm-wait{grid-column:3;grid-row:4;margin-top:0}
 .p3d-mm[data-found="0"] .p3d-mm-cancel{grid-column:3;grid-row:5}
 /* Vs L: side player cards, centre column (FinalVsL). */
 .p3d-mm[data-found="1"] .pbd{grid-template-columns:220px 1fr 220px}
 .p3d-mm[data-found="1"] .p3d-mm-player{flex-direction:column;
  justify-content:center;text-align:center;min-height:300px}
 .p3d-mm[data-found="1"] .p3d-mm-pwords{align-items:center}
 .p3d-mm[data-found="1"] .p3d-mm-chips{justify-content:center}
 .p3d-mm[data-found="1"] .p3d-mm-player:first-child{grid-column:3;grid-row:1/7}
 .p3d-mm[data-found="1"] .p3d-mm-player:nth-child(3){grid-column:1;grid-row:1/7}
 .p3d-mm[data-found="1"] .p3d-mm-vs{grid-column:2;grid-row:1;font-size:54px}
 .p3d-mm[data-found="1"] .p3d-mm-strip{grid-column:2;grid-row:2;
  grid-template-columns:1fr 1fr 1.2fr;padding:11px}
 .p3d-mm[data-found="1"] .p3d-mm-status{grid-column:2;grid-row:3}
 .p3d-mm[data-found="1"] .p3d-mm-fairline{grid-column:2;grid-row:4;text-align:center;margin:0}
 .p3d-mm[data-found="1"] .p3d-mm-hello{grid-column:2;grid-row:5;margin-top:0;align-items:center}
 .p3d-mm[data-found="1"] .p3d-mm-breaking{grid-column:2;grid-row:6}
}

/* Step357 pixel round3 (FinalVsP/L): player/money cards
   full width (were centred narrow), money left-aligned
   design columns, hello chips pill+left, fairline with
   shield tick, stage status sr-only on Vs (design has
   no status line; aria-live kept). */
.px.p3d-mm[data-found="1"] .pbd{align-items:stretch}
.px.p3d-mm .p3d-mm-player{width:100%;box-sizing:border-box}
.px.p3d-mm .p3d-mm-strip{width:100%;box-sizing:border-box;text-align:left}
.px.p3d-mm .p3d-mm-col{align-items:flex-start;text-align:left}
.px.p3d-mm .p3d-mm-amt{color:var(--tx)}
.px.p3d-mm .p3d-mm-col:last-child .p3d-mm-amt{color:#f7d250}
.px.p3d-mm[data-found="1"] .p3d-mm-status{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.px.p3d-mm .p3d-mm-fairline{text-align:left;padding-left:26px;position:relative}
.px.p3d-mm .p3d-mm-fairline::before{content:"✓";position:absolute;left:2px;color:#c6ff5a;font-weight:800}
.px.p3d-mm .p3d-mm-hello{align-items:flex-start;text-align:left}
.px.p3d-mm .p3d-mm-hellochips{justify-content:flex-start}
.px.p3d-mm .p3d-mm-hellochip{border:1px solid rgba(237,239,232,.3);background:#161f16;flex:none}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-mm[data-found="1"] .p3d-mm-hello{align-items:center}
 .px.p3d-mm[data-found="1"] .p3d-mm-hellochips{justify-content:center}
}


/* Step358 pixel round4 (FinalSearch/FinalVs): radar rings
   around Search disc, status+cancel pinned to foot,
   fairness pitch; Vs cards compact to design pitch,
   money trimmed in JS (1/2/1.80). FIFO honesty kept:
   no rating range / matched-within claim. */
.px.p3d-mm[data-found="0"] .p3d-mm-hero .avw{box-shadow:0 0 0 18px rgba(198,255,90,.05),0 0 0 19px rgba(198,255,90,.22),0 0 0 42px rgba(198,255,90,.04),0 0 0 43px rgba(198,255,90,.16),0 0 0 68px rgba(198,255,90,.03),0 0 0 69px rgba(198,255,90,.1)}
.px.p3d-mm[data-found="0"] .p3d-mm-hero{margin-top:34px}
.px.p3d-mm[data-found="0"] .p3d-mm-pill{margin-top:44px}
.px.p3d-mm[data-found="0"] .p3d-mm-status{margin-top:auto;text-align:left}
.px.p3d-mm[data-found="0"] .p3d-mm-wait{margin-top:0}
.px.p3d-mm .p3d-mm-player{min-height:104px;padding:12px 16px}
.px.p3d-mm .p3d-mm-vs{font-size:50px}
.px.p3d-mm[data-found="1"] .p3d-mm-strip{margin-top:16px}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-mm[data-found="0"] .p3d-mm-hero{margin-top:0}
 .px.p3d-mm[data-found="0"] .p3d-mm-pill{margin-top:8px}
 .px.p3d-mm[data-found="0"] .p3d-mm-cancel{min-height:44px}
 .px.p3d-mm[data-found="0"] .p3d-mm-fair{gap:5px;padding:11px 13px}
 .px.p3d-mm[data-found="1"] .p3d-mm-player{justify-content:flex-start;padding-top:34px;min-height:0}
 .px.p3d-mm[data-found="1"] .p3d-mm-strip{margin-top:26px}
 .px.p3d-mm[data-found="1"] .p3d-mm-vs{font-size:48px}
}


.px.p3d-mm[data-found="0"] .p3d-mm-hero .avw{box-shadow:0 0 0 18px rgba(198,255,90,.03),0 0 0 19px rgba(198,255,90,.2),0 0 0 42px rgba(198,255,90,.02),0 0 0 43px rgba(198,255,90,.13),0 0 0 68px rgba(198,255,90,.015),0 0 0 69px rgba(198,255,90,.08)}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-mm[data-found="1"] .p3d-mm-strip{margin-top:8px}
 .px.p3d-mm[data-found="1"] .p3d-mm-hello .lb{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
 .px.p3d-mm[data-found="1"] .p3d-mm-hellochip{min-height:32px;padding:0 12px}
 .px.p3d-mm[data-found="1"] .p3d-mm-breaking{min-height:44px}
 .px.p3d-mm[data-found="0"] .pbd{gap:6px}
 .px.p3d-mm[data-found="0"] .p3d-mm-strip{padding:9px 11px}
 .px.p3d-mm[data-found="0"] .p3d-mm-status{font-size:12px;line-height:1.35}
 .px.p3d-mm[data-found="0"] .p3d-mm-check{line-height:1.25}
 .px.p3d-mm[data-found="0"] .p3d-mm-cancel{min-height:42px}
}


@media (orientation:landscape) and (max-height:560px){
 .px.p3d-mm[data-found="0"] .p3d-mm-wait{display:none}
}


@media (orientation:landscape) and (max-height:560px){
 .px.p3d-mm[data-found="0"] .p3d-mm-wait{display:flex;grid-column:2;grid-row:3;justify-self:end;align-self:end}
 .px.p3d-mm[data-found="0"] .p3d-mm-cancel{grid-row:4}
}

/* Step359 round5: Search L radar rings clipped left. */
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-mm[data-found="0"] .p3d-mm-hero{margin-left:72px}
}

/* Step385A play-flow (FinalVs/Search vs tokens/motion):
   VS gold 58/800 (was lime 50/900), rating chips r12
   gold/lime/muted, preset chips 13/700 Barlow r18
   (were 11.3/400 Arial-ish r999), BREAKING lime token
   shadow r13, Search back at left (was centred X),
   SAME label lime, checks ink, cancel ink-on-dark
   (was red), playing chip muted r12. FIFO honesty,
   preset chat, money strip unchanged. */
.px.p3d-mm .p3d-mm-vs{color:#F7D250;font-size:58px;font-weight:800}
.px.p3d-mm .p3d-mm-pname{font-weight:800}
.px.p3d-mm .p3d-mm-chip{border-radius:12px;min-height:26px;display:inline-flex;align-items:center;background:#0D120D;color:#C6FF5A;font:700 11px Barlow,sans-serif;letter-spacing:normal}
.px.p3d-mm .p3d-mm-player:first-child .p3d-mm-chip:first-child{color:#F7D250}
.px.p3d-mm .p3d-mm-chip:last-child{background:#161f16;color:#A9B2A2}
.px.p3d-mm .p3d-mm-hellochip{font:700 13px Barlow,sans-serif;border-radius:18px;background:#101810;border:1px solid #2F3F2F;min-height:36px;padding:0 18px;transition:transform .16s cubic-bezier(.3,1.6,.5,1)}
.px.p3d-mm .p3d-mm-hellochip:active{transform:scale(.96);transition-duration:.06s}
.px.p3d-mm .p3d-mm-breaking{background:linear-gradient(180deg,#D9FF8C 0%,#C6FF5A 45%,#A6E23A 100%);box-shadow:inset 0 1px 0 rgba(255,255,255,.6),0 4px 0 #5E8A1C,0 12px 20px rgba(198,255,90,.14);border-radius:13px;font-weight:800;letter-spacing:.06em}
.px.p3d-mm .p3d-mm-player,.px.p3d-mm .p3d-mm-strip,.px.p3d-mm .p3d-mm-fair{background:linear-gradient(180deg,#161F16 0%,#0D120D 100%);box-shadow:inset 0 1px 0 rgba(255,255,255,.06),0 10px 22px rgba(0,0,0,.42);border-radius:18px}
.px.p3d-mm[data-found="0"] .pt{position:relative}
.px.p3d-mm[data-found="0"] .bk{position:absolute;left:16px;top:14px;border-radius:12px}
.px.p3d-mm .p3d-mm-sub{color:#D7DDD0;font-weight:700}
.px.p3d-mm .p3d-mm-fair .lb{color:#C6FF5A}
.px.p3d-mm .p3d-mm-check{color:#EEF1E8}
.px.p3d-mm .p3d-mm-cancel{color:#EEF1E8;background:linear-gradient(180deg,#182118 0%,#0E140E 100%);border:1px solid #2F3F2F;box-shadow:inset 0 1px 0 rgba(255,255,255,.07),0 3px 0 #040604;border-radius:13px;font-weight:800;transition:transform .16s cubic-bezier(.3,1.6,.5,1)}
.px.p3d-mm .p3d-mm-cancel:active{transform:scale(.96);transition-duration:.06s}
.px.p3d-mm .p3d-mm-pill{color:#A9B2A2;border-color:#283528;background:#161f16;border-radius:12px;font:700 11px Barlow,sans-serif;letter-spacing:normal}
.px.p3d-mm .p3d-mm-fairline{font-size:12px;font-weight:400;color:#D7DDD0}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-mm[data-found="1"] .p3d-mm-vs{font-size:54px}
 .px.p3d-mm[data-found="0"] .bk{left:14px;top:12px;width:42px;height:42px}
}
/* Step421B1 (FinalSearch/Vs): hall art behind the hero -
   venue branding slot (lounge hall fallback), darkened so
   type stays readable; content rides above it. */
.px.p3d-mm{position:relative}
.p3d-mm-hall{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:0}
.p3d-mm-hall img{width:100%;height:46%;object-fit:cover;object-position:center 30%;display:block;opacity:.55;mask-image:linear-gradient(180deg,#000 55%,transparent);-webkit-mask-image:linear-gradient(180deg,#000 55%,transparent)}
.px.p3d-mm .pt,.px.p3d-mm .pbd{position:relative;z-index:1}
.p3d-mm-games{text-align:center;font-size:13px;color:#a9b2a2;margin:2px 0 0;font-family:Barlow,sans-serif;letter-spacing:normal}
.p3d-mm-games b{color:#f7d250}

`;
function ensureMmStyle(doc) {
    if (!doc || !doc.head ||
            (typeof doc.getElementById === "function" &&
                doc.getElementById(MM_STYLE_ID))) {
        return;
    }
    const style = doc.createElement("style");
    style.id = MM_STYLE_ID;
    style.textContent = MM_CSS;
    doc.head.appendChild(style);
}

export const MATCHMAKING_STAGES = Object.freeze([
    "Finding a player", "Opponent found", "Into the pot",
    "Into the table"
]);

export class ProtoMatchmaking {

    constructor(options = {}) {
        const {
            document: doc =
                (typeof document !== "undefined" ? document : null),
            setInterval: setTimer = null,
            clearInterval: clearTimer = null,
            setTimeout: setDelay = null,
            clearTimeout: clearDelay = null,
            reducedMotion = null
        } = options;
        this.doc = doc;
        this.onCancel = options.onCancel || null;
        this.onPresetHello = options.onPresetHello || null;
        this._presetHello = null;
        this._setTimer = setTimer ||
            (typeof setInterval === "function"
                ? (fn, ms) => setInterval(fn, ms) : null);
        this._clearTimer = clearTimer ||
            (typeof clearInterval === "function"
                ? (id) => clearInterval(id) : null);
        this._setDelay = setDelay ||
            (typeof setTimeout === "function"
                ? (fn, ms) => setTimeout(fn, ms) : null);
        this._clearDelay = clearDelay ||
            (typeof clearTimeout === "function"
                ? (id) => clearTimeout(id) : null);
        this._reducedMotionOption = reducedMotion;
        this._timer = null;
        this._stageTimers = [];
        this._seconds = 0;
        this.found = false;
        this.stage = 0;
        this._statusOverride = null;
        this.tier = null;
        this.modeSize = 2;
        this.me = null;
        this.opponent = null;
        this.houseBotOffer = null;
        this.status = "";
        this.playing = null;
        this.element = null;
        if (doc) this._build();
    }

    mount(parent) {
        if (parent && this.element) parent.appendChild(this.element);
        return this.element;
    }

    _build() {
        const doc = this.doc;
        const el = (t, c, x) => pel(doc, t, c, x);
        ensureMmStyle(doc);
        this.element = el("div", "ly pg bgx p3d-mm");
        protoRoot(doc, this.element);

        const head = el("header", "pt");
        this.cancelButton = el("button", "bk cut");
        this.cancelButton.type = "button";
        this.cancelButton.append(svgIcon(doc, "x"),
            el("span", null, "Cancel"));
        this.cancelButton.addEventListener("click", () => {
            this.cancelButton.disabled = true;
            this._stopClock();
            this._clearStageTimers();
            if (typeof this.onCancel === "function") {
                this.onCancel();
            }
        });
        this.titleEl = el("h1", "h", "Finding a player");
        // Prototype "Entry held" tag, shown once found. The
        // Cancel button itself stays mounted (disabled) so
        // main3d's FOUND_STALL escape can re-enable it.
        this.heldTagEl = el("span", "tg k", "Entry held");
        this.heldTagEl.style.display = "none";
        this.crowdEl = el("span", "r t sm");
        setVar(this.crowdEl, "--g", ".4em");
        head.append(this.cancelButton, this.titleEl,
            this.heldTagEl,
            el("span", "f1"), this.crowdEl);
        this.element.appendChild(head);

        this.bodyEl = el("div", "pbd ce");
        this.bodyEl.style.justifyContent = "center";
        setVar(this.bodyEl, "--g", "1.5em");
        this.element.appendChild(this.bodyEl);
        this._render();
    }

    setMe(me) {
        this.me = me && typeof me === "object" ? me : null;
        this._render();
    }

    setActivity(count) {
        // Step457D: negative is not a crowd - dash, not "-5".
        this.playing = Number.isInteger(count) && count >= 0
            ? count : null;
        this._renderCrowd();
    }

    _renderCrowd() {
        if (!this.crowdEl) return;
        clearNode(this.crowdEl);
        this.crowdEl.append(
            pel(this.doc, "span",
                `dot${this.playing ? " on" : ""}`),
            pel(this.doc, "span", null, this.playing === null
                ? "— playing"
                : `${fmtNum(this.playing)} playing`));
    }

    setStatus(text) {
        this.status = text || "";
        // A status set AFTER found (FOUND_STALL's "opponent
        // has not connected", a cancelling note) outranks the
        // stage copy and is never overwritten by it. AppShell
        // sets its found status BEFORE setFound, and setFound
        // clears this, so the sequence copy still shows.
        if (this.found && this.status) {
            this._statusOverride = this.status;
        }
        if (this.statusEl) this.statusEl.textContent = this.status;
    }

    setStake(tier, modeSize = 2) {
        this.tier = tier || null;
        this.modeSize = [2, 4, 8, 16].includes(modeSize)
            ? modeSize : 2;
        this.found = false;
        this.stage = 0;
        this._statusOverride = null;
        this._clearStageTimers();
        this.opponent = null;
        this.houseBotOffer = null;
        this._seconds = 0;
        if (this.cancelButton) this.cancelButton.disabled = false;
        this._render();
        if (tier) this._startClock();
        else this._stopClock();
    }

    _reducedMotion() {
        if (typeof this._reducedMotionOption === "boolean") {
            return this._reducedMotionOption;
        }
        try {
            return typeof matchMedia === "function" &&
                matchMedia("(prefers-reduced-motion: reduce)")
                    .matches;
        } catch {
            return false;
        }
    }

    _clearStageTimers() {
        for (const id of this._stageTimers) {
            if (this._clearDelay) this._clearDelay(id);
        }
        this._stageTimers = [];
        this._potToken = null;
    }

    /** Real pot for the queued room, or null when unknown/free. */
    _potUnits() {
        if (!this.tier ||
                !Number.isSafeInteger(this.tier.entryFeeUnits) ||
                this.tier.entryFeeUnits <= 0) {
            return null;
        }
        return this.tier.entryFeeUnits * this.modeSize;
    }

    _advance(stage) {
        if (!this.found || stage <= this.stage) return;
        this.stage = stage;
        this._render();
        if (stage === 2) this._countPot();
    }

    /** Counts the pot figure up to the real pot (stage 2). */
    _countPot() {
        const pot = this._potUnits();
        if (!this.potEl || pot === null) return;
        const final = formatUsdt(pot, pot % 1000000 ? { group: true, fixed2: true } : { group: true });
        const raf = typeof requestAnimationFrame === "function"
            ? requestAnimationFrame : null;
        if (!raf || this._reducedMotion()) {
            this.potEl.textContent = final;
            return;
        }
        const token = {};
        this._potToken = token;
        const target = this.potEl;
        let start = null;
        const frame = (now) => {
            if (this._potToken !== token || this.potEl !== target) {
                return;
            }
            if (start === null) start = now;
            const t = Math.min(1, (now - start) / 1200);
            if (t >= 1) {
                target.textContent = final;
                return;
            }
            const eased = 1 - Math.pow(1 - t, 3);
            target.textContent = formatUsdt(
                Math.floor(pot * eased / 10_000) * 10_000,
                { group: true });
            raf(frame);
        };
        target.textContent = formatUsdt(0, { group: true });
        raf(frame);
    }

    /** Disclosed House Computer offer payload, or null to hide it. */
    setHouseBotOffer(offer) {
        this.houseBotOffer = offer && typeof offer === "object"
            ? { ...offer } : null;
        if (this.houseBotOffer && this.found) {
            this.houseBotOffer = null;
        }
        this._render();
    }

    clearHouseBotOffer() {
        if (this.houseBotOffer === null) return;
        this.houseBotOffer = null;
        this._render();
    }

    setOpponent(name, rating = null, myRating = null,
        level = null, extra = null) {
        this.opponent = {
            name: name || null,
            rating: Number.isInteger(rating) ? rating : null,
            level: Number.isInteger(level) ? level : null,
            houseBot: Boolean(extra && extra.houseBot === true),
            // Step421B1: real avatar id + real head-to-head
            // when the server sent them; absent = omitted,
            // never invented.
            avatar: extra && typeof extra.avatar === "string"
                ? extra.avatar : null,
            games: extra && extra.games &&
                Number.isInteger(extra.games.played) &&
                Number.isInteger(extra.games.myWins) &&
                Number.isInteger(extra.games.theirWins)
                ? extra.games : null
        };
        if (Number.isInteger(myRating)) {
            this.me = { ...(this.me || {}), rating: myRating };
        }
        if (extra && (Number.isInteger(extra.myLevel) ||
                typeof extra.myAvatar === "string")) {
            this.me = { ...(this.me || {}),
                ...(Number.isInteger(extra.myLevel)
                    ? { level: extra.myLevel } : {}),
                ...(typeof extra.myAvatar === "string"
                    ? { avatar: extra.myAvatar } : {}) };
        }
        this._render();
    }

    setFound(found) {
        const next = found === true;
        // Duplicate matchmaking:update events are expected;
        // a second found must not restart the sequence.
        if (next && this.found) return;
        this.found = next;
        this._clearStageTimers();
        this._statusOverride = null;
        if (this.found) {
            this._stopClock();
            this.houseBotOffer = null;
            this.stage = 1;
            if (this._setDelay) {
                // Reduced motion: stages still step (the state
                // change is information) but without the dwell
                // or the coin flight.
                const dwell = this._reducedMotion() ? 250 : 1400;
                const potDwell = this._reducedMotion() ? 250 : 1800;
                this._stageTimers.push(
                    this._setDelay(() => this._advance(2), dwell),
                    this._setDelay(
                        () => this._advance(3), dwell + potDwell));
            } else {
                this.stage = 3;
            }
        } else {
            this.stage = 0;
        }
        if (this.cancelButton) {
            this.cancelButton.disabled = this.found;
        }
        this._render();
    }

    _startClock() {
        this._stopClock();
        if (!this._setTimer) return;
        this._timer = this._setTimer(() => {
            this._seconds += 1;
            if (this.clockEl) {
                this.clockEl.textContent = this._clockText();
            }
        }, 1000);
    }

    _stopClock() {
        if (this._timer !== null && this._clearTimer) {
            this._clearTimer(this._timer);
        }
        this._timer = null;
    }

    _clockText() {
        const s = Math.max(0, this._seconds);
        return `${String(Math.floor(s / 60)).padStart(2, "0")}:` +
            String(s % 60).padStart(2, "0");
    }

    destroy() {
        this._stopClock();
        this._clearStageTimers();
        if (this.element && this.element.parentNode) {
            this.element.parentNode.removeChild(this.element);
        }
        this.element = null;
    }

    _render() {
        if (!this.bodyEl) return;
        const doc = this.doc;
        const el = (t, c, x) => pel(doc, t, c, x);
        clearNode(this.bodyEl);
        this._renderCrowd();
        const tier = this.tier;
        const n = this.modeSize;
        const me = this.me || {};
        const opp = this.opponent;
        const paid = tier && tier.entryFeeUnits > 0;
        const f2 = (u) => formatUsdt(u, u % 1000000 ? { fixed2: true } : {});
        if (this.titleEl) {
            this.titleEl.textContent = this.found
                ? (tier ? `${String(tier.name || "").toUpperCase()} · ${n === 2 ? "1v1" : `${n} PLAYERS`}` : "Opponent found")
                : "FINDING A PLAYER";
        }
        if (this.heldTagEl) {
            this.heldTagEl.style.display = this.found ? "" : "none";
        }
        // Step353 batch3: Vs has no CANCEL in design and the
        // match is already found - hide it (FOUND_STALL's
        // status override brings the escape back).
        if (this.cancelButton) {
            this.cancelButton.style.display =
                this.found && !this._statusOverride ? "none" : "";
        }
        if (this.element) {
            this.element.setAttribute?.(
                "data-stage", String(this.stage));
            this.element.setAttribute?.(
                "data-found", this.found ? "1" : "0");
        }

        // Step421B1: hall art (venue slot, lounge-hall
        // fallback) behind Search/Vs hero.
        if (this.element && this.doc.createElement) {
            const slot = (tier && VENUE_SLOT[tier.id]) ||
                "background-lounge-hall";
            const url = slotUrl(slot) ||
                slotUrl("background-lounge-hall");
            let hall = null;
            for (const child of this.element.children || []) {
                if (child.className === "p3d-mm-hall") {
                    hall = child;
                }
            }
            if (url && (!hall ||
                    hall.getAttribute?.("data-slot") !== slot)) {
                if (hall) hall.remove?.();
                hall = el("div", "p3d-mm-hall");
                hall.setAttribute?.("aria-hidden", "true");
                hall.setAttribute?.("data-slot", slot);
                const img = el("img", null);
                img.setAttribute?.("src", url);
                img.setAttribute?.("alt", "");
                img.setAttribute?.("data-brand-slot", slot);
                guardBrandImage(img, slot, doc);
                hall.appendChild(img);
                this.element.insertBefore?.(
                    hall, this.element.firstChild);
            }
        }
        if (!this.found) {
            // ---- Search (FinalSearchP/L): centred avatar +
            // radar rings, playing pill (real count only -
            // no waiting figure is invented), fairness card,
            // money strip, cancel pinned. FIFO honesty kept:
            // no rating-range claim, rating plays no part.
            if (tier) {
                this.bodyEl.appendChild(el("div",
                    "p3d-mm-sub",
                    `${String(tier.name || "").toUpperCase()} · ` +
                    `${n === 2 ? "1v1" : `${n} PLAYERS`} · ` +
                    (paid ? `ENTRY ${f2(tier.entryFeeUnits)}`
                        : "FREE PRACTICE")));
            }
            const hero = el("div", "p3d-mm-hero");
            const radar = el("div", "radar p3d-mm-radar");
            radar.append(el("i", "rg"),
                protoAvatar(doc, me.avatar, me.username, 8.6,
                    me.level ?? null,
                    { slot: "avatar-player-you" }));
            hero.appendChild(radar);
            hero.appendChild(el("div", "p3d-mm-name",
                me.username || "You"));
            hero.appendChild(el("div", "p3d-mm-rating",
                Number.isInteger(me.rating)
                    ? `Rating ${fmtNum(me.rating)}` : "Rating —"));
            hero.appendChild(el("div", "p3d-mm-searching dots",
                "Searching"));
            this.bodyEl.appendChild(hero);
            // Disclosed House Computer offer (paid 1v1 after 10s).
            // The player decides: play the labelled computer, or
            // decline and keep waiting for a real player.
            if (this.houseBotOffer) {
                const offer = this.houseBotOffer;
                const box = el("div", "cut pad c p3d-mm-fair p3d-mm-house");
                box.appendChild(el("span", "lb",
                    "NO REAL PLAYER FOUND YET"));
                if (offer.label) {
                    box.appendChild(el("div", "p3d-mm-name",
                        String(offer.label)));
                }
                box.appendChild(el("p", "p3d-mm-sub",
                    "The House Computer is a computer opponent, not " +
                    "a human player. Same stake, same rules and the " +
                    "same server-run play."));
                const accept = el("button", "bk cut");
                accept.type = "button";
                accept.textContent = "Play the house computer";
                accept.addEventListener("click", () => {
                    if (typeof this.onHouseBotAccept === "function") {
                        this.onHouseBotAccept();
                    }
                });
                const decline = el("button", "bk cut");
                decline.type = "button";
                decline.textContent = "Keep waiting for a human";
                decline.addEventListener("click", () => {
                    if (typeof this.onHouseBotDecline === "function") {
                        this.onHouseBotDecline();
                    }
                });
                const actions = el("div", "r p3d-mm-house-actions");
                actions.append(accept, decline);
                box.appendChild(actions);
                this.bodyEl.appendChild(box);
            }
            if (this.playing !== null) {
                const pill = el("div", "p3d-mm-pill",
                    `${fmtNum(this.playing)} PLAYING HERE`);
                this.bodyEl.appendChild(pill);
            }
            const fair = el("div", "cut pad c p3d-mm-fair");
            fair.appendChild(el("span", "lb",
                "SAME FOR BOTH PLAYERS"));
            for (const line of [
                "Every cue plays the same. Cues only change the look.",
                "Same table and the same 30 s shot clock.",
                "The server runs every shot.",
                "Seated in the order players arrive at this " +
                "venue. Rating plays no part."
            ]) {
                const row = el("p", "p3d-mm-check");
                row.append(el("span", "p3d-mm-tick", "✓"),
                    el("span", null, line));
                fair.appendChild(row);
            }
            this.bodyEl.appendChild(fair);
        } else {
            // ---- Vs (FinalVsP/L): stacked player cards,
            // gold VS, money strip, preset-hello chips,
            // BREAKING IN countdown. No matched-within /
            // head-to-head claim (FIFO, no such data).
            const card = (who, name, rating, level, isMe) => {
                const box = el("div", "cut pad p3d-mm-player");
                box.appendChild(protoAvatar(doc,
                    who && who.avatar, name, 8.6, null,
                    isMe ? { slot: "avatar-player-you" }
                        : { emblem: "crown" }));
                const words = el("div", "c p3d-mm-pwords");
                words.appendChild(el("span", "p3d-mm-pname",
                    name || "—"));
                const chips = el("span", "r p3d-mm-chips");
                chips.appendChild(el("span", "p3d-mm-chip",
                    Number.isInteger(rating)
                        ? `RATING ${fmtNum(rating)}` : "RATING —"));
                if (level !== null && level !== undefined) {
                    chips.appendChild(el("span", "p3d-mm-chip",
                        `LEVEL ${level}`));
                }
                words.appendChild(chips);
                box.appendChild(words);
                return box;
            };
            this.bodyEl.appendChild(card(opp,
                opp && opp.name, opp && opp.rating,
                opp && opp.level !== undefined ? opp.level : null,
                false));
            const vs = el("div", "vs p3d-mm-vs", "VS");
            this.bodyEl.appendChild(vs);
            // Step421B1: games-together line ONLY from real
            // server head-to-head; no matched-within claim
            // (FIFO seating), omitted when unknown.
            if (opp && opp.games && opp.games.played > 0) {
                const games = el("p", "p3d-mm-games");
                games.append(
                    el("span", null, "Your games together: "),
                    el("b", null,
                        `you ${opp.games.myWins} · ` +
                        `${opp.name || "them"} ` +
                        `${opp.games.theirWins}`));
                vs.appendChild(games);
            }
            this.bodyEl.appendChild(card(me,
                me.username || "You", me.rating,
                me.level ?? null, true));
            if (paid) {
                const pot = this._potUnits();
                if (pot !== null && this.stage === 2 &&
                        !this._reducedMotion()) {
                    for (const side of ["l", "r"]) {
                        const coin = el("span",
                            `p3d-mm-fly ${side}`);
                        coin.setAttribute?.("aria-hidden", "true");
                        this.bodyEl.appendChild(coin);
                    }
                }
            }
        }

        if (n > 2 && !this.found) {
            const seats = el("div", "r");
            setVar(seats, "--g", ".4em");
            seats.style.justifyContent = "center";
            for (let i = 0; i < n; i += 1) {
                const seat = el("span", "cut");
                setVar(seat, "--c", ".3em");
                seat.style.width = "2.4em";
                seat.style.height = "2.4em";
                if (i === 0) {
                    setVar(seat, "--k", "var(--li)");
                    setVar(seat, "--f", "var(--l4)");
                }
                seats.appendChild(seat);
            }
            seats.appendChild(el("span", "t sm m",
                `1 of ${n} seats`));
            this.bodyEl.appendChild(seats);
        }

        if (tier && paid) {
            const strip = el("div", "cut pad p3d-mm-strip");
            const col = (label, value, sub) => {
                const box = el("div", "c p3d-mm-col");
                box.append(el("span", "lb", label),
                    el("span", "p3d-mm-amt", value));
                if (sub) {
                    box.appendChild(
                        el("span", "p3d-mm-sub2", sub));
                }
                return box;
            };
            strip.appendChild(col("ENTRY",
                f2(tier.entryFeeUnits), "each"));
            const potCol = col("POT",
                f2(tier.entryFeeUnits * n), null);
            this.potEl = potCol.children[1];
            strip.appendChild(potCol);
            strip.appendChild(col("WINNER GETS",
                f2(modePrizeUnits(tier.entryFeeUnits, n)),
                `after the ${platformFeePercentText()} fee`));
            this.bodyEl.appendChild(strip);
        } else {
            this.potEl = null;
        }

        const stageCopy = [
            paid
                ? `Your ${formatUsdt(tier.entryFeeUnits)} is held ` +
                  "while you wait. Cancel any time before an " +
                  "opponent is found and it comes back in full."
                : "Free practice — no entry, no prize. " +
                  "Cancel any time.",
            paid
                ? "Opponent found. Both entries are held now — " +
                  "leaving from here forfeits yours."
                : "Opponent found. Opening your table…",
            paid
                ? "Both entries are in the pot. The winner " +
                  "gets the pot minus the " +
                  `${platformFeePercentText()} fee.`
                : "Opening your table…",
            "Into the table — opening your match…"
        ][this.stage];
        this.statusEl = el("p", "t sm m p3d-mm-status",
            this._statusOverride || stageCopy);
        this.statusEl.setAttribute?.("aria-live", "polite");
        this.bodyEl.appendChild(this.statusEl);
        if (!this.found) {
            this.clockEl = el("span", "p3d-mm-clock",
                this._clockText());
            const wait = el("div", "p3d-mm-wait");
            wait.append(el("span", "lb", "WAITING"), this.clockEl);
            this.bodyEl.appendChild(wait);
            const cancel = el("button", "b d p3d-mm-cancel",
                paid
                    ? `CANCEL AND GET ${formatUsdt(tier.entryFeeUnits)} BACK`
                    : "CANCEL SEARCH");
            cancel.type = "button";
            cancel.addEventListener("click", () => {
                cancel.disabled = true;
                this._stopClock();
                if (typeof this.onCancel === "function") {
                    this.onCancel();
                }
            });
            this.bodyEl.appendChild(cancel);
        } else {
            this.bodyEl.appendChild(el("p", "t sm m p3d-mm-fairline",
                "Same table, same clock and the same cue " +
                "physics for both. Cues only change the look."));
            const hello = el("div", "c p3d-mm-hello");
            hello.appendChild(el("span", "lb",
                "SAY HELLO · PRESET MESSAGES ONLY"));
            const chips = el("div", "r p3d-mm-hellochips");
            for (const text of ["Good luck", "Have fun", "Hello"]) {
                const chip = el("button",
                    "p3d-mm-hellochip" +
                    (this._presetHello === text ? " on" : ""),
                    text);
                chip.type = "button";
                chip.setAttribute?.("aria-pressed",
                    this._presetHello === text ? "true" : "false");
                chip.addEventListener("click", () => {
                    this._presetHello = text;
                    if (typeof this.onPresetHello === "function") {
                        this.onPresetHello(text);
                    }
                    this._render();
                });
                chips.appendChild(chip);
            }
            hello.appendChild(chips);
            if (this._presetHello) {
                hello.appendChild(el("span", "t sm m",
                    `"${this._presetHello}" is ready to send ` +
                    "in the match chat."));
            }
            this.bodyEl.appendChild(hello);
            const breaking = el("div", "p3d-mm-breaking",
                `BREAKING IN ${Math.max(1, 4 - this.stage)}`);
            breaking.setAttribute?.("role", "status");
            this.bodyEl.appendChild(breaking);
        }
    }

}

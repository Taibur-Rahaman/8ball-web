// The look of the Shop's redesigned pages. Only the game's own colours, type and shapes:
// dark green cards, lime for what you can do, gold for money. Every rule starts with .shopx,
// so nothing outside the Shop is touched.
//
//   .P                                    an upright phone (the app sets this class itself)
//   landscape and at most 560 px high     a phone on its side
//   everything else                       computers and tablets

const PHONE_SIDEWAYS = "(orientation: landscape) and (max-height: 560px)";

export const SHOP_PAGES_CSS = `
.shopx {
    --sx-card: linear-gradient(180deg, #161f16 0%, #0d120d 100%);
    --sx-raised: #0f150f;
    --sx-well: #070a07;
    --sx-prize: #1a1608;
    --sx-prize-line: #5a4c16;
    --sx-shadow: inset 0 1px 0 rgba(255, 255, 255, .06), 0 10px 22px rgba(0, 0, 0, .42);
    --sx-spring: cubic-bezier(.3, 1.6, .5, 1);
    --sx-pad: 14px;
    --sx-gap: 10px;
    --sx-wide: 1840px;
}
.shopx [hidden] { display: none !important; }

/* ------------------------------------------------ header and tab bar: the app's own */
.px.b328-shop.shop474.shopx > .pt { display: flex !important; }
.px.P.b328-shop.shop474.shopx > .pst { display: block !important; }
.px.b328-shop.shop474.shopx {
    background: radial-gradient(90% 34% at 50% -4%, rgba(198, 255, 90, .13), rgba(198, 255, 90, 0) 70%),
        radial-gradient(140% 60% at 50% 112%, rgba(18, 70, 46, .38), rgba(18, 70, 46, 0) 70%), var(--bg);
}
.px.shopx > .pt { padding: 0; }
.px.shopx .ptop, .px.shopx .ptitle { padding-left: max(var(--sx-pad), calc((100% - var(--sx-wide)) / 2)); padding-right: max(var(--sx-pad), calc((100% - var(--sx-wide)) / 2)); }
.px.shopx .ptitle > .h { text-transform: uppercase; font-style: italic; }
.px.shopx .bk svg { width: 22px !important; height: 22px !important; }
.px.shopx .shopx-soon {
    flex: none; padding: 5px 10px 4px; border: 1px dashed var(--sx-prize-line); border-radius: 999px;
    background: var(--sx-prize); color: var(--go); font: 700 12px/1.1 var(--fc); letter-spacing: .08em; white-space: nowrap;
}
#app .px.shopx .tb .tb__label { font: 800 15px/1 var(--fc) !important; letter-spacing: .05em; }
.px.shopx .tb { gap: 4px; padding: 4px; border: 1px solid var(--ln); border-radius: 14px; background: rgba(237, 239, 232, .04); }
.px.shopx .tb button { border-radius: 10px; color: var(--mu); }
.px.shopx .tb button.on { background: var(--li); color: #0a1205; }
.px.shopx .tb__indicator, .px.shopx .tb__icon { display: none; }
.px.P.shopx > .pt { border-bottom: 0; background: none; }
.px.P.shopx .ptop { min-height: 60px; padding-top: 9px; padding-bottom: 5px; }
.px.P.shopx .ptitle { min-height: 50px; padding-top: 4px; padding-bottom: 8px; }
.px.P.shopx .bk { width: 40px; height: 40px; min-height: 40px; }
.px.P.shopx .shopx-soon { margin-left: auto; }
.px.P.shopx .pst { padding: 0 10px; border-bottom: 0; background: none; }
.px.P.shopx .pst .tb { gap: 2px; padding: 3px; overflow-x: auto; scrollbar-width: none; }
.px.P.shopx .pst .tb::-webkit-scrollbar { display: none; }
.px.P.shopx .pst .tb button { flex: 1 0 auto; height: 40px; padding: 0 clamp(3px, 1.5vw, 12px); }
#app .px.P.shopx .tb .tb__label { font-size: clamp(12.5px, 3.7vw, 15.5px) !important; letter-spacing: .03em; }
.px.shopx .pst .tb__label { overflow: visible; }

/* Cues and Balls are not redesigned; their buttons only get room for their words. BUY · DEMO ran out of the card on
   narrow phones: smaller there, and if price and button still do not fit side by side, the button goes below. */
.px.b328-shop.shopx .s475-foot { flex-wrap: wrap; justify-content: center; gap: 6px 8px; }
.px.b328-shop.shopx .s475-foot .s475-price { flex: 1 1 auto; text-align: left; }
.px.b328-shop.shopx .s475-act { flex: 0 1 auto; margin: 0; padding: 0 8px; font: 800 14px/1 var(--fc); letter-spacing: .04em; text-align: center; white-space: nowrap; }
@media (max-width: 379px), (min-width: 700px) and (max-width: 1080px), ${PHONE_SIDEWAYS} {
    .px.b328-shop.shopx .s475-foot { gap: 6px; }
    .px.b328-shop.shopx .s475-price { font-size: 15px; }
    .px.b328-shop.shopx .s475-act { padding: 0 7px; font-size: 12.5px; letter-spacing: .02em; }
}
/* sideways the button lay behind the bottom menu: the picture gives up the height it needs */
@media ${PHONE_SIDEWAYS} {
    .px.b328-shop.shopx .s475-stage { min-height: 0; height: clamp(62px, calc(100dvh - 292px), 118px); }
    .px.b328-shop.shopx .s475-stage img { max-height: 92%; }
}

/* ------------------------------------------------ the page */
.px.ly.pg.b328-shop.shop474.shopx > .pbd {
    max-width: none; gap: 0; animation: none; scroll-padding: 12px;
    padding: 12px var(--sx-pad) 60px;
}
.px.b328-shop.shopx .pn.on { width: 100%; max-width: var(--sx-wide); margin-inline: auto; }
.shopx .shopx-page { display: grid; gap: var(--sx-gap); min-width: 0; color: var(--tx); font-family: var(--fb); }
.shopx .shopx-page h2, .shopx .shopx-page h3, .shopx .shopx-page p, .shopx .shopx-sheet p, .shopx .shopx-sheet h2 { margin: 0; }
.shopx .shopx-i { display: inline-flex; flex: none; width: 16px; height: 16px; }
.shopx .shopx-i svg { width: 100%; height: 100%; display: block; }

.shopx .shopx-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 26px; }
.shopx .shopx-head h3 { font: 700 12px/1.2 var(--fb); letter-spacing: .16em; text-transform: uppercase; color: var(--mu); }
.shopx .shopx-head__hint { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 500 12.5px/1.2 var(--fb); color: #8b9686; }
.shopx .shopx-count { font: 600 12.5px/1 var(--fb); color: var(--mu); font-variant-numeric: tabular-nums; }
.px.shopx .shopx-link {
    display: inline-flex; align-items: center; gap: 2px; min-height: 44px; margin: -9px -6px -9px 0; padding: 0 6px;
    color: var(--li); font: 700 13.5px/1 var(--fb);
}

/* buttons */
.px.shopx .shopx-btn {
    display: inline-flex; align-items: center; justify-content: center; min-height: 46px; padding: 0 18px; border-radius: 14px;
    font: 800 17px/1 var(--fc); letter-spacing: .05em; text-align: center; white-space: nowrap; transition: transform .16s var(--sx-spring), filter .16s;
}
.px.shopx .shopx-btn:active:not([disabled]) { transform: scale(.96); transition-duration: .06s; }
.px.shopx .shopx-btn--lime { background: linear-gradient(180deg, #d9ff8c 0%, #c6ff5a 45%, #a6e23a 100%); color: #0a1205; box-shadow: inset 0 1px 0 rgba(255, 255, 255, .6), 0 4px 0 #5e8a1c, 0 12px 20px rgba(198, 255, 90, .14); }
.px.shopx .shopx-btn--gold { background: linear-gradient(180deg, #fbe69f 0%, #f7d250 45%, #d9a92b 100%); color: #1a1404; box-shadow: inset 0 1px 0 rgba(255, 255, 255, .55), 0 4px 0 #7a5a10; }
.px.shopx .shopx-btn--dark { background: linear-gradient(180deg, #182118 0%, #0e140e 100%); color: var(--tx); border: 1px solid #2f3f2f; box-shadow: inset 0 1px 0 rgba(255, 255, 255, .07), 0 3px 0 #040604; }
.px.shopx .shopx-btn[disabled] { cursor: default; }
.px.shopx .shopx-btn--gold[disabled] { background: var(--sx-prize); color: var(--go); border: 1px dashed #8a7428; box-shadow: none; }

/* states */
.shopx .shopx-state { display: inline-flex; align-items: center; justify-content: center; gap: 4px; min-height: 26px; padding: 0 10px; border-radius: 9px; font: 800 13.5px/1 var(--fc); letter-spacing: .06em; white-space: nowrap; }
.shopx .shopx-state .shopx-i { width: 14px; height: 14px; }
.shopx .shopx-state .shopx-i svg { stroke-width: 3; }
.shopx .shopx-state--soon { border: 1px dashed var(--sx-prize-line); background: var(--sx-prize); color: var(--go); }
.shopx .shopx-state--use { background: rgba(198, 255, 90, .14); border: 1px solid rgba(198, 255, 90, .55); color: var(--li); }

/* rarity: more diamonds, rarer item. Shape and colour both say it */
.shopx .shopx-rarity { display: inline-flex; align-items: center; gap: 4px; color: var(--sx-r, var(--mu)); font: 700 11px/1 var(--fb); letter-spacing: .1em; text-transform: uppercase; }
.shopx .shopx-rarity i { width: 6px; height: 6px; border-radius: 1px; background: currentColor; transform: rotate(45deg); }
.shopx .shopx-rarity i + span, .shopx .shopx-rarity span { margin-left: 4px; }
.shopx .r-common { --sx-r: #a9b2a2; --sx-edge: #2c382c; --sx-glow: rgba(238, 241, 232, .12); }
.shopx .r-rare { --sx-r: #9be22d; --sx-edge: rgba(155, 226, 45, .38); --sx-glow: rgba(155, 226, 45, .2); }
.shopx .r-epic { --sx-r: #c6ff5a; --sx-edge: rgba(198, 255, 90, .6); --sx-glow: rgba(198, 255, 90, .27); }
.shopx .r-legendary { --sx-r: #f7d250; --sx-edge: rgba(247, 210, 80, .62); --sx-glow: rgba(247, 210, 80, .27); }

/* pictures and the places kept for them */
.shopx .shopx-pic { position: relative; display: grid; place-items: center; min-width: 0; min-height: 0; }
.shopx .shopx-pic > * { max-width: 100%; max-height: 100%; }
.shopx .shopx-pic > img, .shopx .shopx-pic > canvas { width: 100%; height: 100%; object-fit: contain; display: block; }
.shopx .shopx-pic > i.av { width: 100%; height: 100%; display: grid; place-items: center; border-radius: 50%; }
.shopx .shopx-pic--avatar > img { border-radius: 50%; }
.shopx .shopx-pic > span[data-badge] { width: 100% !important; height: 100% !important; display: block; }
.shopx .shopx-pic--cue > canvas { border-radius: 14px; }
.shopx .shopx-hole { display: grid; place-items: center; width: auto; height: min(100%, 104px); aspect-ratio: 1; border: 1.5px dashed rgba(198, 255, 90, .34); border-radius: 50%; background: radial-gradient(circle at 50% 38%, rgba(198, 255, 90, .12), rgba(198, 255, 90, .02) 70%); color: rgba(198, 255, 90, .78); }
.shopx .shopx-hole svg { width: 50%; height: 50%; display: block; }

/* ------------------------------------------------ Featured */
.shopx .shopx-hero {
    position: relative; display: grid; overflow: hidden; border: 1px solid var(--sx-prize-line); border-radius: 18px;
    background: radial-gradient(70% 120% at 78% 50%, rgba(247, 210, 80, .16), rgba(247, 210, 80, 0) 70%), linear-gradient(180deg, #18210f 0%, #0d120d 100%); box-shadow: var(--sx-shadow);
}
.shopx .shopx-hero__words { position: relative; z-index: 1; display: grid; justify-items: start; align-content: center; gap: 4px; padding: 14px 16px 18px; }
.shopx .shopx-kicker { font: 700 12px/1.2 var(--fb); letter-spacing: .1em; text-transform: uppercase; color: var(--go); }
.shopx .shopx-hero h2 { font: italic 800 34px/1 var(--fc); letter-spacing: .01em; text-transform: uppercase; }
.shopx .shopx-hero p { max-width: 34ch; font-size: 14px; line-height: 1.35; color: #d9ded2; }
.shopx .shopx-hero__actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
.shopx .shopx-pic--hero { place-items: stretch; }
/* a new picture melts into the card on the side of the words, so its own background doesn't matter */
.shopx .shopx-pic--hero > img { position: absolute; inset: 0; object-fit: cover; -webkit-mask-image: linear-gradient(0deg, transparent, #000 30%); mask-image: linear-gradient(0deg, transparent, #000 30%); }
.shopx .shopx-hero__own { position: relative; display: block; width: 100%; height: 100%; }
.shopx .shopx-hero__avatar { position: absolute; top: 50%; left: 50%; height: 92%; width: auto; transform: translate(-50%, -50%); filter: drop-shadow(0 12px 20px rgba(0, 0, 0, .55)); }
.shopx .shopx-hero__cue { position: absolute; left: 50%; top: 50%; width: 150%; aspect-ratio: 1020 / 132; transform: translate(-50%, -50%) rotate(-24deg); background: url("/assets/design/cue-sprite-sheet-large.webp") 0 100% / 100% 1000% no-repeat; }

.shopx .shopx-shelves { display: grid; gap: 14px; min-width: 0; }
.shopx .shopx-shelf { display: grid; grid-template-rows: auto minmax(0, 1fr); gap: 6px; min-width: 0; }
.px.shopx .shopx-card {
    position: relative; display: grid; grid-template-rows: minmax(0, 1fr) auto auto auto; justify-items: center; gap: 5px; min-width: 0; padding: 8px 8px 10px; overflow: hidden;
    border: 1px solid var(--sx-edge, var(--ln)); border-radius: 16px; background: var(--sx-card); box-shadow: var(--sx-shadow); text-align: center; transition: transform .16s var(--sx-spring), border-color .16s;
}
.px.shopx .shopx-card:active { transform: scale(.97); transition-duration: .06s; }
.shopx .shopx-card .shopx-pic {
    width: 100%; height: 100%; min-height: 92px; padding: 8px; border-radius: 11px;
    background: radial-gradient(56% 44% at 50% 92%, var(--sx-glow, rgba(198, 255, 90, .12)), transparent 72%), radial-gradient(90% 70% at 50% 0%, rgba(238, 241, 232, .09), transparent 62%), #0a0f0a;
}
.shopx .shopx-card .shopx-pic > img { position: absolute; inset: 8px; width: calc(100% - 16px); height: calc(100% - 16px); filter: drop-shadow(0 8px 10px rgba(0, 0, 0, .55)); }
.shopx .shopx-card .shopx-hole { position: absolute; inset: 0; margin: auto; height: min(82%, 104px); }
.shopx .shopx-card__name { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: italic 800 20px/1.1 var(--fc); }
.shopx .shopx-card__line { font-size: 12.5px; line-height: 1.2; color: var(--mu); }
.shopx .shopx-card .shopx-state { width: 100%; min-height: 32px; margin-top: 3px; }
.shopx .shopx-shelf--effects .shopx-card { border-style: dashed; border-color: #34452f; }
.shopx .shopx-print { display: flex; align-items: center; gap: 8px; font-size: 12.5px; line-height: 1.4; color: var(--mu); }
.shopx .shopx-print .shopx-i { color: var(--li); }

/* ------------------------------------------------ tiles: Inventory, badges, avatars */
.shopx .shopx-tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(100px, 1fr)); gap: 8px; min-width: 0; }
.px.shopx .shopx-tile {
    position: relative; display: grid; grid-template-rows: 64px auto auto; align-content: start; justify-items: center; gap: 4px; min-width: 0; padding: 11px 5px 10px;
    border: 1px solid var(--ln); border-radius: 14px; background: var(--sx-card); box-shadow: inset 0 1px 0 rgba(255, 255, 255, .05); text-align: center; transition: transform .16s var(--sx-spring), border-color .16s;
}
.px.shopx .shopx-tile:active { transform: scale(.96); transition-duration: .06s; }
.shopx .shopx-tile .shopx-pic { width: 64px; height: 64px; }
.shopx .shopx-tile__name { max-width: 100%; font: 700 13px/1.15 var(--fb); overflow-wrap: anywhere; }
.shopx .shopx-tile__sub { max-width: 100%; font: 500 12px/1.22 var(--fb); color: var(--mu); text-wrap: balance; }
.shopx .shopx-tile__sub::first-letter { text-transform: uppercase; }
.shopx .shopx-tile__mark { position: absolute; top: 7px; right: 7px; width: 20px; height: 20px; padding: 3px; border-radius: 50%; }
.shopx .is-locked .shopx-tile__mark { top: 6px; right: 6px; width: 17px; height: 17px; padding: 1px; color: #8b9686; }
.shopx .is-use .shopx-tile__mark { background: var(--li); color: #0a1205; }
.shopx .is-use .shopx-tile__mark svg { stroke-width: 3.4; }
.px.shopx .shopx-tile.is-use { border-color: rgba(198, 255, 90, .62); background: linear-gradient(180deg, #1b2612 0%, #101a0c 100%); }
.px.shopx .shopx-tile.is-picked { border-color: var(--li); box-shadow: 0 0 0 1px var(--li), 0 8px 18px rgba(120, 200, 40, .16); }
.shopx .is-locked .shopx-pic { filter: grayscale(.5) brightness(.66); }
.shopx .is-locked .shopx-tile__name { color: #cfd6c8; }

/* category buttons */
.px.shopx .shopx-cat {
    display: inline-flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 44px; padding: 0 14px; border: 1px solid var(--ln); border-radius: 13px;
    background: var(--sx-raised); color: var(--tx); font: 700 14.5px/1 var(--fb); white-space: nowrap; transition: transform .12s, background-color .16s;
}
.px.shopx .shopx-cat:active { transform: scale(.97); }
.shopx .shopx-cat b { font: 700 12.5px/1 var(--fb); color: var(--mu); font-variant-numeric: tabular-nums; }
.px.shopx .shopx-cat.is-on { border-color: var(--li); background: var(--li); color: #0a1205; }
.shopx .shopx-cat.is-on b { color: rgba(10, 18, 5, .72); }

.shopx .shopx-trouble { grid-column: 1 / -1; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; border: 1px solid #5a2f2a; border-radius: 14px; background: #1a0f0d; }
.shopx .shopx-trouble p { font-size: 14px; line-height: 1.35; color: #ff9b8c; }
.px.shopx .shopx-trouble .shopx-btn { flex: none; min-height: 44px; font-size: 15px; }

/* ------------------------------------------------ Inventory */
.shopx .shopx-now {
    display: grid; align-items: center; gap: 14px; padding: 12px; border: 1px solid rgba(198, 255, 90, .34); border-radius: 18px;
    background: radial-gradient(70% 90% at 20% 40%, rgba(198, 255, 90, .12), rgba(198, 255, 90, 0) 70%), var(--sx-card); box-shadow: var(--sx-shadow);
}
.shopx .shopx-now .shopx-pic { width: 112px; height: 112px; }
.shopx .shopx-now__words { display: grid; justify-items: start; gap: 5px; min-width: 0; }
.shopx .shopx-now h2 { font: italic 800 25px/1.05 var(--fc); overflow-wrap: anywhere; }
.shopx .shopx-now p { font-size: 13.5px; line-height: 1.35; color: var(--mu); }
.shopx .shopx-now p::first-letter { text-transform: uppercase; }
.shopx .shopx-now .shopx-btn { margin: 4px 0 4px; }
.shopx .shopx-now .shopx-now__about { font-size: 12.5px; color: #8b9686; }
.shopx .shopx-now.is-empty .shopx-pic { width: 84px; height: 84px; }
.shopx .shopx-now.is-empty { border-color: var(--ln); border-style: dashed; }
.shopx .shopx-own { display: grid; align-content: start; gap: 8px; min-width: 0; }
.shopx .shopx-own .shopx-head { margin-top: 8px; }

/* ------------------------------------------------ Badges & Avatars */
.shopx .shopx-panel { display: grid; align-content: start; gap: 12px; min-width: 0; }
.shopx .shopx-panel__head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
.shopx .shopx-panel__head h2 { font: italic 800 24px/1 var(--fc); text-transform: uppercase; }
.shopx .shopx-panel__head span { font-size: 13px; color: var(--mu); font-variant-numeric: tabular-nums; }
.shopx .shopx-top { display: grid; align-items: center; gap: 10px 14px; padding: 12px; border: 1px solid var(--ln); border-radius: 16px; background: var(--sx-card); box-shadow: var(--sx-shadow); }
.shopx .shopx-top__words { display: grid; gap: 3px; min-width: 0; }
.shopx .shopx-top h3 { font: 700 12.5px/1.2 var(--fb); letter-spacing: .1em; text-transform: uppercase; color: var(--mu); }
.shopx .shopx-top p { font-size: 13px; line-height: 1.35; color: var(--mu); }
.shopx .shopx-top .shopx-top__name { font: italic 800 24px/1.05 var(--fc); color: var(--tx); }
.shopx .shopx-top > .shopx-pic { width: 76px; height: 76px; border-radius: 50%; box-shadow: 0 0 0 3px #0d120d, 0 0 0 5px var(--li), 0 10px 20px rgba(0, 0, 0, .5); margin: 5px; }
.shopx .shopx-slots { display: flex; gap: 8px; }
.px.shopx .shopx-slot { display: grid; place-items: center; width: 60px; height: 66px; padding: 5px; border: 1.5px dashed #3a4a3a; border-radius: 13px; background: var(--sx-well); }
.px.shopx .shopx-slot.is-full { border: 1px solid rgba(198, 255, 90, .55); background: #101a0c; }
.shopx .shopx-slot .shopx-pic { width: 100%; height: 100%; }
.shopx .shopx-goal { grid-column: 1 / -1; padding-top: 10px; border-top: 1px solid #1e2a1e; }
.shopx .shopx-bar { display: grid; gap: 6px; }
.shopx .shopx-bar__words { display: flex; justify-content: space-between; gap: 10px; font-size: 13px; color: var(--mu); }
.shopx .shopx-bar__words span:first-child { font-weight: 700; color: var(--tx); }
.shopx .shopx-bar__line { display: block; height: 7px; overflow: hidden; border-radius: 4px; background: #1e2a1e; }
.shopx .shopx-bar__line i { display: block; height: 100%; min-width: 7px; border-radius: 4px; background: linear-gradient(90deg, #a6e23a, #d9ff8c); }
.shopx .shopx-groups { display: grid; gap: 12px; min-width: 0; }
.shopx .shopx-group { display: grid; align-content: start; gap: 6px; min-width: 0; }
/* Step495: head/tiles are grid items - min-width:auto let the
   heading (title + hint + count) outgrow the group, pushing
   the count outside the box (Boxes portrait, Seasons/Boxes PC). */
.shopx .shopx-group > * { min-width: 0; }
.shopx .shopx-head h3, .shopx .shopx-count { flex: none; }

/* ------------------------------------------------ the sheet and the short message */
.shopx .shopx-scrim { position: fixed; inset: 0; z-index: 230; display: grid; place-items: center; padding: 14px; background: rgba(4, 7, 4, .78); animation: shopx-in .16s ease-out; }
.shopx .shopx-sheet { display: grid; gap: 14px; width: min(440px, 100%); max-height: 100%; overflow: auto; padding: 18px; border: 1px solid var(--ln); border-radius: 22px; background: linear-gradient(180deg, #161f16, #0d120d); box-shadow: 0 18px 50px rgba(0, 0, 0, .65); color: var(--tx); font-family: var(--fb); animation: shopx-up .22s cubic-bezier(.2, .8, .2, 1); }
.shopx .shopx-sheet__grip { display: none; justify-self: center; width: 44px; height: 5px; border-radius: 3px; background: var(--ln); }
.shopx .shopx-sheet__head { display: flex; align-items: center; gap: 14px; min-width: 0; }
.shopx .shopx-sheet__head .shopx-pic { flex: none; width: 104px; height: 104px; }
.shopx .shopx-sheet__head .shopx-pic--cue { width: 132px; }
.shopx .shopx-sheet__words { display: grid; gap: 4px; min-width: 0; }
.shopx .shopx-sheet h2 { font: italic 800 30px/1 var(--fc); overflow-wrap: anywhere; }
.shopx .shopx-sheet__words p { font-size: 14px; line-height: 1.3; color: var(--mu); }
.shopx .shopx-sheet__words p::first-letter { text-transform: uppercase; }
.shopx .shopx-sheet__info { display: grid; gap: 12px; }
.shopx .shopx-well { margin: 0; padding: 2px 13px; border: 1px solid var(--ln); border-radius: 14px; background: var(--sx-well); }
.shopx .shopx-well div { display: flex; justify-content: space-between; gap: 14px; padding: 10px 0; font-size: 14px; line-height: 1.3; }
.shopx .shopx-well div + div { border-top: 1px solid #1a241a; }
.shopx .shopx-well dt { flex: none; color: var(--mu); }
.shopx .shopx-well dd { margin: 0; font-weight: 700; text-align: right; }
.shopx .shopx-well dd.is-gold { color: var(--go); }
.shopx .shopx-sheet__note { font-size: 13px; line-height: 1.45; color: var(--mu); }
.shopx .shopx-sheet__actions { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 10px; padding-bottom: 4px; }
.px.shopx .shopx-sheet .shopx-btn { min-height: 52px; font-size: 18px; }
.px.P.shopx .shopx-scrim { place-items: end stretch; padding: 0; }
.px.P.shopx .shopx-sheet { width: 100%; padding: 10px 18px calc(20px + env(safe-area-inset-bottom, 0px)); border-width: 1px 0 0; border-radius: 26px 26px 0 0; animation-name: shopx-rise; }
.px.P.shopx .shopx-sheet__grip { display: block; }
.shopx .shopx-toast { position: fixed; left: 50%; bottom: calc(104px + env(safe-area-inset-bottom, 0px)); z-index: 240; max-width: min(440px, calc(100vw - 28px)); padding: 11px 16px; border: 1px solid rgba(198, 255, 90, .5); border-radius: 14px; background: #101a0c; box-shadow: 0 12px 30px rgba(0, 0, 0, .6); color: var(--tx); font: 600 14px/1.35 var(--fb); text-align: center; opacity: 0; visibility: hidden; transform: translate(-50%, 8px); transition: opacity .18s, transform .18s, visibility 0s .18s; pointer-events: none; }
.shopx .shopx-toast.shopx-toast--on { opacity: 1; visibility: visible; transform: translate(-50%, 0); transition-delay: 0s; }
@keyframes shopx-in { from { opacity: 0; } }
@keyframes shopx-up { from { opacity: 0; transform: translateY(14px); } }
@keyframes shopx-rise { from { transform: translateY(60%); } }

/* ================================================ upright phone */
.px.P.shopx .shopx-hero { min-height: 172px; grid-template-columns: minmax(0, 1fr) 40%; }
.px.P.shopx .shopx-hero .shopx-pic--hero { grid-area: 1 / 2; }
.px.P.shopx .shopx-pic--hero > img { -webkit-mask-image: linear-gradient(90deg, transparent, #000 45%); mask-image: linear-gradient(90deg, transparent, #000 45%); }
.px.P.shopx .shopx-hero__words { grid-area: 1 / 1 / 2 / 3; }
.px.P.shopx .shopx-hero p { max-width: 24ch; }
.px.P.shopx .shopx-hero .shopx-btn { min-height: 44px; padding: 0 14px; font-size: 16px; }
.px.P.shopx .shopx-row { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(138px, 39%); gap: 8px; margin: 0 calc(-1 * var(--sx-pad)); padding: 2px var(--sx-pad) 10px; overflow-x: auto; scroll-snap-type: x proximity; scroll-padding: 0 var(--sx-pad); scrollbar-width: none; }
.px.P.shopx .shopx-row::-webkit-scrollbar { display: none; }
.px.P.shopx .shopx-card { scroll-snap-align: start; }
.px.P.shopx .shopx-card .shopx-pic { height: 116px; }
.px.P.shopx .shopx-cats { display: flex; gap: 7px; margin: 0 calc(-1 * var(--sx-pad)); padding: 0 var(--sx-pad); overflow-x: auto; scrollbar-width: none; }
.px.P.shopx .shopx-cats::-webkit-scrollbar { display: none; }
.px.P.shopx .shopx-cats .shopx-cat { flex: none; min-height: 42px; padding: 0 13px; }
.px.P.shopx .shopx-now { grid-template-columns: 112px minmax(0, 1fr); }
.px.P.shopx .shopx-tiles { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.px.P.shopx .shopx-group--yours .shopx-tiles { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.px.P.shopx .shopx-group--yours .shopx-tile { grid-template-rows: 54px auto; padding: 10px 3px 9px; }
.px.P.shopx .shopx-group--yours .shopx-pic { width: 54px; height: 54px; }
.px.P.shopx .shopx-group--yours .shopx-tile__name { font-size: 12px; }
.px.P.shopx .shopx-switch { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.px.P.shopx .shopx-switch .shopx-cat { justify-content: center; }
.px.P.shopx .shopx-panel__head { display: none; }
.px.P.shopx .shopx-top { grid-template-columns: auto minmax(0, 1fr); }
.px.P.shopx .shopx-slot { width: 52px; height: 58px; }
.px.P.shopx .shopx-slots { gap: 6px; }

@media (max-width: 350px) {
    .px.P.shopx .ptop { gap: 6px; }
    .px.P.shopx .pt .wm { padding: 0 6px 0 9px; }
    .px.P.shopx .pbrand { font-size: 20px !important; }
    #app .px.P.shopx .tb .tb__label { font-size: 12px !important; letter-spacing: 0; }
    .px.P.shopx .shopx-group--yours .shopx-tiles { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}

/* phones show badges or avatars, never both */
.px.P.shopx [data-side="badges"] .shopx-panel--avatars, .px.P.shopx [data-side="avatars"] .shopx-panel--badges { display: none; }

/* ================================================ phone on its side */
@media ${PHONE_SIDEWAYS} {
    .px.shopx:not(.P) { --sx-gap: 10px; }
    .px.b328-shop.shop474.shopx:not(.P) > .pt { flex-direction: row; align-items: center; gap: 8px; min-height: 54px; padding: 4px 14px; }
    #app .px.shopx:not(.P) .tb .tb__label { font-size: 14px !important; letter-spacing: .04em; }
    .px.shopx:not(.P) .ptop, .px.shopx:not(.P) .ptitle { display: contents; }
    .px.shopx:not(.P) .pbrand, .px.shopx:not(.P) .ptop > .f1, .px.shopx:not(.P) .shopx-soon { display: none; }
    .px.shopx:not(.P) .bk { order: 1; width: 42px; height: 42px; min-height: 42px; }
    .px.shopx:not(.P) .ptitle > .h { order: 2; flex: none; font-size: 24px; }
    .px.shopx:not(.P) .ptitle .tb { order: 3; flex: 1 1 auto; justify-content: space-between; min-width: 0; margin: 0 2px; padding: 3px; gap: 2px; overflow-x: auto; scrollbar-width: none; }
    .px.shopx:not(.P) .ptitle .tb::-webkit-scrollbar { display: none; }
    .px.shopx:not(.P) .ptitle .tb button { flex: 1 0 auto; height: 38px; min-height: 38px; padding: 0 6px; }
    .px.shopx:not(.P) .pt .wm { order: 4; height: 42px; min-height: 42px; }
    .px.shopx:not(.P) .pbell { order: 5; width: 42px; height: 42px; }
    .px.ly.pg.b328-shop.shop474.shopx:not(.P) > .pbd { padding-top: 8px; padding-bottom: 0; overflow: hidden; }
    .px.b328-shop.shopx:not(.P) .pn.on { height: 100%; min-height: 0; }
    .px.b328-shop.shopx:not(.P) .pn.on:not(:has(> .shopx-page)) { overflow-y: auto; padding-bottom: 52px; }

    /* a still column on the left, the list scrolls on the right */
    .px.shopx:not(.P) .shopx-page { height: 100%; min-height: 0; grid-template-rows: minmax(0, 1fr); }
    .px.shopx:not(.P) .shopx-shelves, .px.shopx:not(.P) .shopx-own, .px.shopx:not(.P) .shopx-groups { min-height: 0; padding: 0 2px 52px 0; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: none; }

    .px.shopx:not(.P) .shopx-featured { grid-template-columns: minmax(214px, 27%) minmax(0, 1fr); }
    .px.shopx:not(.P) .shopx-hero { grid-template-rows: minmax(0, 1fr) auto; margin-bottom: 8px; }
    .px.shopx:not(.P) .shopx-hero__words { padding: 0 12px 14px 14px; gap: 3px; }
    .px.shopx:not(.P) .shopx-hero h2 { font-size: 28px; }
    .px.shopx:not(.P) .shopx-hero p { font-size: 13px; }
    .px.shopx:not(.P) .shopx-hero__actions { flex-wrap: nowrap; width: 100%; margin-top: 5px; }
    .px.shopx:not(.P) .shopx-hero .shopx-btn { flex: 1 1 auto; min-height: 42px; padding: 0 8px; font-size: 14.5px; letter-spacing: .02em; }
    .px.shopx:not(.P) .shopx-row { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(136px, 1fr); gap: 8px; margin-right: -2px; padding: 0 2px 2px 0; overflow-x: auto; scrollbar-width: none; }
    .px.shopx:not(.P) .shopx-row::-webkit-scrollbar { display: none; }
    .px.shopx:not(.P) .shopx-card .shopx-pic { height: 88px; min-height: 0; }
    .px.shopx:not(.P) .shopx-card__name { font-size: 18px; }

    .px.shopx:not(.P) .shopx-inventory { grid-template-columns: minmax(214px, 27%) minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); gap: 8px 10px; }
    .px.shopx:not(.P) .shopx-now .shopx-now__about { display: none; }
    .px.shopx:not(.P) .shopx-now { grid-row: 1 / 3; grid-column: 1; align-content: center; justify-items: center; gap: 6px; padding: 10px; margin-bottom: 8px; text-align: center; }
    .px.shopx:not(.P) .shopx-now .shopx-pic { width: 88px; height: 88px; }
    .px.shopx:not(.P) .shopx-now__words { justify-items: center; }
    .px.shopx:not(.P) .shopx-cats { grid-column: 2; grid-row: 1; display: flex; gap: 6px; min-width: 0; overflow-x: auto; scrollbar-width: none; }
    .px.shopx:not(.P) .shopx-cats .shopx-cat { flex: 1 0 auto; justify-content: center; min-height: 40px; padding: 0 9px; font-size: 13.5px; }
    .px.shopx:not(.P) .shopx-own { grid-column: 2; grid-row: 2; }
    .px.shopx:not(.P) .shopx-tiles { grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); }

    .px.shopx:not(.P) .shopx-collection { grid-template-columns: minmax(214px, 27%) minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); gap: 8px 10px; }
    .px.shopx:not(.P) .shopx-switch { grid-column: 1; grid-row: 1; display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
    .px.shopx:not(.P) .shopx-switch .shopx-cat { min-height: 40px; padding: 0 9px; justify-content: center; font-size: 13.5px; }
    .px.shopx:not(.P) .shopx-panel { display: contents; }
    .px.shopx:not(.P) .shopx-panel__head { display: none; }
    .px.shopx:not(.P) .shopx-top { grid-column: 1; grid-row: 2; align-content: center; justify-items: center; gap: 8px; margin-bottom: 8px; padding: 10px 12px; text-align: center; }
    .px.shopx:not(.P) .shopx-top .shopx-goal, .px.shopx:not(.P) .shopx-top .shopx-bar { width: 100%; }
    .px.shopx:not(.P) .shopx-top .shopx-goal { padding-top: 7px; }
    .px.shopx:not(.P) .shopx-top .shopx-bar__words { font-size: 12px; }
    .px.shopx:not(.P) .shopx-slot { width: 50px; height: 56px; }
    .px.shopx:not(.P) .shopx-groups { grid-column: 2; grid-row: 1 / 3; align-content: start; }
    .px.shopx:not(.P) [data-side="badges"] .shopx-panel--avatars, .px.shopx:not(.P) [data-side="avatars"] .shopx-panel--badges { display: none; }

    .px.shopx:not(.P) .shopx-sheet { grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr); grid-template-rows: 1fr auto; align-items: center; gap: 12px 20px; width: min(660px, 100%); padding: 16px 18px; }
    .px.shopx:not(.P) .shopx-sheet__head { grid-row: 1 / 3; flex-direction: column; justify-content: center; text-align: center; }
    .px.shopx:not(.P) .shopx-sheet__words { justify-items: center; }
    .px.shopx:not(.P) .shopx-toast { bottom: 88px; }
}
@media ${PHONE_SIDEWAYS} and (max-width: 770px) {
    .px.shopx:not(.P) .ptitle > .h { display: none; }
    .px.shopx:not(.P) .ptitle .tb button { padding: 0 5px; }
    #app .px.shopx:not(.P) .tb .tb__label { font-size: 13.5px !important; letter-spacing: .02em; }
}
/* the lowest phones: the words that only explain give way */
@media (orientation: landscape) and (max-height: 380px) {
    .px.shopx:not(.P) .shopx-panel--avatars .shopx-top p:last-child, .px.shopx:not(.P) .shopx-panel--badges .shopx-top p { display: none; }
    .px.shopx:not(.P) .shopx-top > .shopx-pic { width: 64px; height: 64px; }
    .px.shopx:not(.P) .shopx-now .shopx-pic { width: 70px; height: 70px; }
    .px.shopx:not(.P) .shopx-hero p { display: none; }
}
@media (orientation: landscape) and (max-height: 335px) {
    .px.shopx:not(.P) .shopx-top h3 { display: none; }
}

/* ================================================ computers and tablets */
@media not all and ${PHONE_SIDEWAYS} {
    .px.shopx:not(.P) { --sx-pad: clamp(16px, 3vw, 48px); --sx-gap: 14px; }
    .px.shopx:not(.P) .ptop { min-height: 58px; padding-top: 8px; padding-bottom: 4px; }
    .px.shopx:not(.P) .ptitle { min-height: 56px; padding-top: 4px; padding-bottom: 8px; }
    .px.shopx:not(.P) .ptitle .tb button { height: 40px; padding: 0 18px; font-size: 16px !important; }
    .px.b328-shop.shopx:not(.P) .pn.on { flex: 1 0 auto; }
    .px.shopx:not(.P) .shopx-page { flex: 1 0 auto; }

    .px.shopx:not(.P) .shopx-featured { grid-template-columns: minmax(270px, 23%) minmax(0, 1fr); gap: 20px; }
    .px.shopx:not(.P) .shopx-hero { position: sticky; top: 0; grid-template-rows: minmax(150px, 1fr) auto; align-self: start; height: 100%; max-height: min(760px, calc(100vh - 214px)); }
    .px.shopx:not(.P) .shopx-hero__words { padding: 0 20px 22px; gap: 6px; }
    .px.shopx:not(.P) .shopx-hero h2 { font-size: 42px; }
    .px.shopx:not(.P) .shopx-hero__actions { width: 100%; margin-top: 10px; }
    .px.shopx:not(.P) .shopx-hero .shopx-btn { flex: 1 1 100px; padding: 0 10px; }
    .px.shopx:not(.P) .shopx-shelves { grid-template-columns: repeat(3, minmax(0, 1fr)); grid-template-rows: minmax(0, 1fr) auto; gap: 12px 20px; max-height: 860px; }
    .px.shopx:not(.P) .shopx-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); grid-auto-rows: minmax(200px, 1fr); gap: 10px; min-height: 0; }
    .px.shopx:not(.P) .shopx-shelves .shopx-print { grid-column: 1 / -1; }

    .px.shopx:not(.P) .shopx-inventory { grid-template-columns: 190px minmax(0, 1fr) 300px; align-items: start; gap: 18px; }
    .px.shopx:not(.P) .shopx-cats { display: grid; gap: 8px; position: sticky; top: 0; }
    .px.shopx:not(.P) .shopx-cats .shopx-cat { min-height: 50px; padding: 0 16px; font-size: 15.5px; }
    .px.shopx:not(.P) .shopx-now { grid-column: 3; grid-row: 1; position: sticky; top: 0; justify-items: center; gap: 12px; padding: 22px 20px 20px; text-align: center; }
    .px.shopx:not(.P) .shopx-now .shopx-pic { width: 190px; height: 190px; }
    .px.shopx:not(.P) .shopx-now__words { justify-items: center; width: 100%; }
    .px.shopx:not(.P) .shopx-now h2 { font-size: 30px; }
    .px.shopx:not(.P) .shopx-now .shopx-btn { width: 100%; min-height: 50px; }
    .px.shopx:not(.P) .shopx-own { grid-column: 2; grid-row: 1; }
    .px.shopx:not(.P) .shopx-tiles { grid-template-columns: repeat(auto-fill, minmax(124px, 1fr)); gap: 10px; }
    .px.shopx:not(.P) .shopx-tile { grid-template-rows: 76px auto auto; padding: 13px 8px 12px; }
    .px.shopx:not(.P) .shopx-tile .shopx-pic { width: 76px; height: 76px; }
    .px.shopx:not(.P) .shopx-tile__name { font-size: 14px; }
    .px.shopx:not(.P) .shopx-tile__sub { font-size: 12.5px; }

    .px.shopx:not(.P) .shopx-switch { display: none; }
    .px.shopx:not(.P) .shopx-collection { grid-template-columns: minmax(0, 1.12fr) minmax(0, 1fr); align-items: start; gap: 26px; }
    .px.shopx:not(.P) .shopx-top { grid-template-columns: auto minmax(0, 1fr); min-height: 88px; padding: 9px 12px; }
    .px.shopx:not(.P) .shopx-top > .shopx-pic { width: 60px; height: 60px; }
    .px.shopx:not(.P) .shopx-panel--badges .shopx-top { grid-template-columns: auto minmax(0, 1fr) minmax(0, 1fr); }
    .px.shopx:not(.P) .shopx-panel--badges .shopx-goal { grid-column: auto; padding: 0 0 0 14px; border: 0; border-left: 1px solid #1e2a1e; }
    .px.shopx:not(.P) .shopx-collection .shopx-tiles { gap: 8px; }
    .px.shopx:not(.P) .shopx-collection .shopx-tile { grid-template-rows: 60px auto auto; padding: 10px 5px 9px; }
    .px.shopx:not(.P) .shopx-collection .shopx-tile .shopx-pic { width: 60px; height: 60px; }
    .px.shopx:not(.P) .shopx-collection .shopx-tile__name { font-size: 13.5px; }
    .px.shopx:not(.P) .shopx-collection .shopx-tile__sub { font-size: 12px; }
    .px.shopx:not(.P) .shopx-panel--badges .shopx-groups { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 18px; }
    .px.shopx:not(.P) .shopx-group--levels { grid-column: 1 / -1; }
    .px.shopx:not(.P) .shopx-group--levels .shopx-tiles { grid-template-columns: repeat(5, minmax(0, 1fr)); }
    .px.shopx:not(.P) .shopx-group--seasons .shopx-tiles, .px.shopx:not(.P) .shopx-group--boxes .shopx-tiles { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .px.shopx:not(.P) .shopx-group--seasons .shopx-pic, .px.shopx:not(.P) .shopx-group--boxes .shopx-pic { width: 54px; height: 54px; }
    .px.shopx:not(.P) .shopx-group--seasons .is-locked .shopx-tile__mark, .px.shopx:not(.P) .shopx-group--boxes .is-locked .shopx-tile__mark { top: 4px; right: 4px; width: 15px; height: 15px; }
    .px.shopx:not(.P) .shopx-panel--avatars .shopx-groups { grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 12px 8px; }
    .px.shopx:not(.P) .shopx-group--yours { grid-column: 1 / -1; }
    .px.shopx:not(.P) .shopx-group--yours .shopx-tiles { grid-template-columns: repeat(6, minmax(0, 1fr)); }
    .px.shopx:not(.P) .shopx-group--earn { grid-column: span 5; }
    .px.shopx:not(.P) .shopx-group--earn .shopx-tiles { grid-template-columns: repeat(5, minmax(0, 1fr)); }
    .px.shopx:not(.P) .shopx-group--soon .shopx-tiles { grid-template-columns: minmax(0, 1fr); }

    .px.shopx:not(.P) .shopx-sheet { width: min(480px, 100%); padding: 22px; }
}

/* smaller windows and tablets on their side: one shelf under the other */
@media (max-width: 1239px) and (min-height: 561px) {
    .px.shopx:not(.P) .shopx-featured { grid-template-columns: 260px minmax(0, 1fr); }
    .px.shopx:not(.P) .shopx-hero { grid-template-rows: minmax(150px, 230px) auto; height: auto; }
    .px.shopx:not(.P) .shopx-shelves { grid-template-columns: minmax(0, 1fr); grid-template-rows: none; max-height: none; }
    .px.shopx:not(.P) .shopx-row { grid-template-columns: repeat(4, minmax(0, 1fr)); grid-auto-rows: 228px; }
    .px.shopx:not(.P) .shopx-panel--badges .shopx-top { grid-template-columns: auto minmax(0, 1fr); }
    .px.shopx:not(.P) .shopx-panel--badges .shopx-goal { grid-column: 1 / -1; padding: 10px 0 0; border: 0; border-top: 1px solid #1e2a1e; }
    .px.shopx:not(.P) .shopx-panel--badges .shopx-groups, .px.shopx:not(.P) .shopx-panel--avatars .shopx-groups { grid-template-columns: minmax(0, 1fr); }
    .px.shopx:not(.P) .shopx-collection .shopx-group { grid-column: auto; }
    .px.shopx:not(.P) .shopx-collection .shopx-group .shopx-tiles { grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); }
}
@media (max-width: 1080px) and (min-height: 561px) {
    .px.shopx:not(.P) .shopx-inventory { grid-template-columns: minmax(0, 1fr) 260px; }
    .px.shopx:not(.P) .shopx-cats { grid-column: 1 / 3; display: flex; position: static; }
    .px.shopx:not(.P) .shopx-cats .shopx-cat { flex: 1 1 0; justify-content: center; padding: 0 8px; }
    .px.shopx:not(.P) .shopx-now { grid-column: 2; grid-row: 2; }
    .px.shopx:not(.P) .shopx-own { grid-column: 1; grid-row: 2; }
}
/* tablets held upright */
@media (max-width: 899px) and (min-height: 561px) {
    .px.shopx:not(.P) .shopx-featured, .px.shopx:not(.P) .shopx-collection { grid-template-columns: minmax(0, 1fr); }
    .px.shopx:not(.P) .shopx-hero { position: relative; max-height: none; grid-template: minmax(190px, auto) / minmax(0, 1fr) 42%; }
    .px.shopx:not(.P) .shopx-hero .shopx-pic--hero { grid-area: 1 / 2; }
    .px.shopx:not(.P) .shopx-pic--hero > img { -webkit-mask-image: linear-gradient(90deg, transparent, #000 45%); mask-image: linear-gradient(90deg, transparent, #000 45%); }
    .px.shopx:not(.P) .shopx-hero__words { grid-area: 1 / 1; padding: 18px 22px 22px; }
    .px.shopx:not(.P) .shopx-hero .shopx-btn { flex: 0 0 auto; padding: 0 18px; }
    .px.shopx:not(.P) .ptitle .tb button { padding: 0 10px; }
    /* no room for the note beside five tabs: it lay on the word SHOP */
    .px.shopx:not(.P) .ptitle > .h { flex: none; }
    .px.shopx:not(.P) .shopx-soon { display: none; }
}

@media (hover: hover) {
    .px.shopx .shopx-card:hover { transform: translateY(-3px); border-color: var(--sx-r, #4a5f42); }
    .px.shopx .shopx-tile:hover { transform: translateY(-2px); border-color: #4a5f42; }
    .px.shopx .shopx-tile.is-use:hover, .px.shopx .shopx-tile.is-picked:hover { border-color: var(--li); }
    .px.shopx .shopx-cat:not(.is-on):hover { background: #182118; }
    .px.shopx .shopx-btn:not([disabled]):hover { filter: brightness(1.05); }
    .px.shopx .shopx-link:hover { text-decoration: underline; text-underline-offset: 3px; }
}
`;

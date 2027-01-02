// The look of the Shop: the Royal Crest colours (the owner's choice C, 31 December 2026: violet
// night, gold for money and for what you can press) in the calmer shapes of 2 January 2027.
// One thin edge per card, coloured by rarity; no laurel frames, so nothing lies over a price.
//
// The bar, the title and the tabs are pageKit.js; this sheet only gives them the Shop's colours.
// Every rule starts with .shopx, so nothing outside the Shop is touched.
//
//   .P                                    an upright phone (the app sets this class itself)
//   landscape and at most 560 px high     a phone on its side
//   everything else                       computers and tablets

const PHONE_SIDEWAYS = "(orientation: landscape) and (max-height: 560px)";
const GOLD_BUTTON = "linear-gradient(180deg, #FFE07A, #E8B93A)";
const CUE_SHEET = "url('/assets/design/cue-sprite-sheet-large.webp') 0 100% / 100% 1000% no-repeat";

export const SHOP_PAGES_CSS = `
#app .np.shopx, .shopx {
    --np-text: #F4EEFF; --np-muted: #C3B8E0; --np-line: #54437F; --np-hair: #2C2148; --np-lime: #F7D250;
    --np-card: linear-gradient(180deg, #1B1338, #0D0822);
    --sx-gold: #F7D250; --sx-gold-line: #8A7430; --sx-deep: #120A26; --sx-soft: rgba(247, 210, 80, .1);
    --rc-asset-shop-bg-portrait: none; --rc-asset-shop-bg-landscape: none;
}
.shopx [hidden] { display: none !important; }

/* ------------------------------------------------ the page: velvet, darker where you read */
#app .px.np.shopx {
    background: linear-gradient(180deg, rgba(8, 4, 22, .55), rgba(8, 4, 22, .86) 40%, rgba(8, 4, 22, .93)),
        var(--rc-asset-shop-bg-landscape) center top / cover no-repeat, #120824;
}
#app .px.np.P.shopx {
    background: linear-gradient(180deg, rgba(8, 4, 22, .55), rgba(8, 4, 22, .86) 40%, rgba(8, 4, 22, .93)),
        var(--rc-asset-shop-bg-portrait) center top / cover no-repeat, #120824;
}

/* ------------------------------------------------ title and tabs in the Shop's colours */
/* ShopView hides the common header to make room for one of its own; this Shop keeps the common one */
#app .px.np.shopx > .pt { display: flex !important; }
#app .px.np.P.shopx > .pst { display: block !important; }
#app .px.np.shopx .ptitle > .h { color: var(--sx-gold); }
#app .px.np.shopx:not(.P) .ptitle > .h { border-left-color: #6D5A2A; }
#app .px.np.shopx .tb { border-color: #6D5A2A; background: rgba(18, 10, 38, .86); scrollbar-width: none; }
#app .px.np.shopx .tb::-webkit-scrollbar { display: none; }
#app .px.np.shopx .tb button { color: #E4DAF7; }
#app .px.np.shopx .tb button.on { background: ${GOLD_BUTTON}; color: #1A0F2E; }
#app .px.np.P.shopx .tb { overflow-x: auto; }
#app .px.np.P.shopx .tb button { flex: 1 0 auto; padding: 0 clamp(4px, 1.6vw, 8px); }
#app .px.np.P.shopx .tb .tb__label { font-size: clamp(12px, 3.6vw, 14.3px) !important; letter-spacing: .01em !important; }
#app .px.np.shopx .shopx-soon {
    flex: none; margin-left: auto; padding: 6px 12px; border: 1px dashed var(--sx-gold-line); border-radius: 20px;
    background: rgba(18, 10, 38, .6); color: var(--sx-gold); font: 700 12px/1.3 var(--np-t); letter-spacing: 0; text-transform: lowercase; white-space: nowrap;
}
#app .px.np.shopx .shopx-soon::first-letter { text-transform: uppercase; }
#app .px.np.shopx:not(.P) .shopx-soon { display: none; }
@media (min-width: 1080px) and (min-height: 561px) {
    #app .px.np.shopx:not(.P) .shopx-soon { display: inline-block; order: 6; margin: 0; }
}

/* ------------------------------------------------ the page inside */
#app .px.np.shopx .pn.on { width: 100%; max-width: none; margin: 0; gap: 10px; }
#app .shopx .shopx-page { display: grid; gap: 12px; min-width: 0; color: var(--np-text); font-family: var(--np-t); }
#app .shopx .shopx-page h2, #app .shopx .shopx-page h3, #app .shopx .shopx-page p, #app .shopx .shopx-sheet p, #app .shopx .shopx-sheet h2 { margin: 0; }
#app .shopx .shopx-head { display: flex; align-items: center; gap: 10px; min-height: 26px; }
#app .shopx .shopx-head h3 { flex: none; margin: 0; font: italic 800 20.4px/1.25 var(--np-d) !important; letter-spacing: 0; text-transform: none; color: var(--sx-gold); }
#app .shopx .shopx-head__hint { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 500 12.5px/1.3 var(--np-t); color: var(--np-muted); }
#app .shopx .shopx-count { flex: none; margin-left: auto; font: 600 12.5px/1.3 var(--np-t); color: var(--np-muted); font-variant-numeric: tabular-nums; }
#app .shopx .shopx-link { color: #FFE9A8; }
#app .shopx .shopx-link .np-i { color: var(--sx-gold); }
#app .shopx .shopx-later { flex: none; margin-left: auto; font: 600 13px/1.3 var(--np-t); color: #D9BE62; }

/* buttons: gold for the one thing to do, an outline for the rest */
#app .shopx .shopx-btn {
    display: inline-flex; align-items: center; justify-content: center; min-height: 46px; padding: 0 18px; box-sizing: border-box; border: 0; border-radius: 12px; cursor: pointer;
    font: italic 800 17.3px/1.1 var(--np-d); letter-spacing: 0; text-align: center; white-space: nowrap; transition: transform .16s cubic-bezier(.3, 1.6, .5, 1), filter .16s;
}
#app .shopx .shopx-btn:active:not([disabled]) { transform: scale(.97); transition-duration: .06s; }
#app .shopx .shopx-btn--lime { background: ${GOLD_BUTTON}; color: #1A0F2E; box-shadow: inset 0 1px 0 rgba(255, 255, 255, .55); }
#app .shopx .shopx-btn--dark { border: 1px solid #6D5A2A; background: rgba(18, 10, 38, .86); color: var(--sx-gold); }
#app .shopx .shopx-btn--gold { border: 1px solid var(--sx-gold-line); background: var(--sx-soft); color: var(--sx-gold); }
#app .shopx .shopx-btn[disabled] { cursor: default; }

/* states */
#app .shopx .shopx-state { display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-height: 28px; padding: 0 10px; border: 1px solid var(--sx-gold-line); border-radius: 9px; background: var(--sx-soft); color: var(--sx-gold); font: 700 13px/1.2 var(--np-t); white-space: nowrap; }
#app .shopx .shopx-state--use { border-color: #6C8F36; background: rgba(198, 255, 90, .1); color: #C6FF5A; }

/* rarity: the word and the colour of the edge say the same */
#app .shopx .r-common { --sx-r: #D5D9E2; --sx-edge: rgba(213, 217, 226, .5); --sx-glow: rgba(213, 217, 226, .15); }
#app .shopx .r-rare { --sx-r: #7CC4FF; --sx-edge: rgba(124, 196, 255, .53); --sx-glow: rgba(124, 196, 255, .15); }
#app .shopx .r-epic { --sx-r: #D58BFF; --sx-edge: rgba(213, 139, 255, .53); --sx-glow: rgba(213, 139, 255, .15); }
#app .shopx .r-legendary { --sx-r: #F7D250; --sx-edge: #F7D250; --sx-glow: rgba(247, 210, 80, .15); }

/* pictures and the places kept for them */
#app .shopx .shopx-pic { position: relative; display: grid; place-items: center; min-width: 0; min-height: 0; }
#app .shopx .shopx-pic > * { max-width: 100%; max-height: 100%; }
#app .shopx .shopx-pic > img, #app .shopx .shopx-pic > canvas { width: 100%; height: 100%; object-fit: contain; display: block; }
#app .shopx .shopx-pic > i.av { width: 100%; height: 100%; display: grid; place-items: center; border-radius: 50%; }
#app .shopx .shopx-pic--avatar > img { border-radius: 50%; }
#app .shopx .shopx-pic > span[data-badge] { width: 100% !important; height: 100% !important; display: block; }
#app .shopx .shopx-hole { display: grid; place-items: center; width: auto; height: min(100%, 104px); aspect-ratio: 1; box-sizing: border-box; border: 1.5px dashed var(--sx-gold-line); border-radius: 50%; color: var(--sx-gold); }
#app .shopx .shopx-hole svg { width: 50%; height: 50%; display: block; }

/* ------------------------------------------------ the banner: the Doomsday cue itself */
#app .shopx .shopx-banner {
    position: relative; display: block; width: 100%; height: 108px; padding: 0; box-sizing: border-box; overflow: hidden; cursor: pointer; text-align: left;
    border: 1px solid #8A5A2A; border-radius: 16px; color: var(--np-text);
    background: radial-gradient(70% 90% at 76% 50%, rgba(255, 110, 20, .38), rgba(255, 110, 20, 0) 72%), linear-gradient(120deg, #1C0B12, #0C0712);
}
#app .shopx .shopx-banner__cue { position: absolute; right: -152px; top: 36px; width: 560px; aspect-ratio: 1020 / 132; transform: rotate(-15deg); background: ${CUE_SHEET}; }
#app .shopx .shopx-banner::after { content: ""; position: absolute; inset: 0; background: linear-gradient(90deg, rgba(12, 7, 18, .97) 30%, rgba(12, 7, 18, .1) 72%); }
#app .shopx .shopx-banner__words { position: absolute; z-index: 1; left: 16px; right: 60px; top: 50%; transform: translateY(-50%); display: block; }
#app .shopx .shopx-banner__words > * { display: block; }
#app .shopx .shopx-banner__when { margin-bottom: 3px; font: 700 12px/1.3 var(--np-t); color: #FFB27A; }
#app .shopx .shopx-banner__big { font: italic 800 29.6px/1.1 var(--np-d); text-transform: uppercase; color: var(--sx-gold); }
#app .shopx .shopx-banner__line { margin-top: 4px; font: 500 13px/1.3 var(--np-t); color: #E9DCCB; }
#app .shopx .shopx-banner__go { position: absolute; z-index: 1; right: 12px; bottom: 12px; width: 34px; height: 34px; box-sizing: border-box; display: grid; place-items: center; border: 1px solid var(--sx-gold); border-radius: 10px; background: rgba(12, 7, 18, .75); color: var(--sx-gold); }
#app .shopx .shopx-banner:active .shopx-banner__go { background: var(--sx-gold); color: #1A0F2E; }
#app .shopx .shopx-both { display: flex; align-items: center; gap: 14px; }
#app .shopx .shopx-both__cue { flex: 1 1 auto; width: 190px; aspect-ratio: 1020 / 132; background: ${CUE_SHEET}; }

/* ------------------------------------------------ item cards: Featured, Cues, Balls */
#app .shopx .shopx-shelves { display: grid; gap: 12px; min-width: 0; }
#app .shopx .shopx-shelf { display: grid; gap: 10px; min-width: 0; }
#app .shopx .shopx-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; min-width: 0; }
#app .shopx .shopx-card {
    display: flex; flex-direction: column; gap: 7px; min-width: 0; padding: 8px; box-sizing: border-box; cursor: pointer; text-align: left; color: var(--np-text);
    border: 1px solid var(--sx-edge, var(--np-line)); border-radius: 14px;
    background: radial-gradient(90% 60% at 50% 30%, var(--sx-glow, rgba(213, 217, 226, .12)), transparent 70%), var(--np-card);
    transition: transform .16s cubic-bezier(.3, 1.6, .5, 1);
}
#app .shopx .shopx-card.r-legendary { padding: 7px; border-width: 2px; }
#app .shopx .shopx-card:active { transform: scale(.98); transition-duration: .06s; }
#app .shopx .shopx-card .shopx-pic { grid-template: minmax(0, 1fr) / minmax(0, 1fr); width: 100%; height: 84px; overflow: hidden; }
#app .shopx .shopx-card .shopx-hole { height: 76px; }
#app .shopx .shopx-card__line { display: flex; align-items: baseline; justify-content: space-between; gap: 6px; min-width: 0; padding: 0 3px; }
#app .shopx .shopx-card__who { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: italic 800 17.3px/1.15 var(--np-d); }
#app .shopx .shopx-card__rare { flex: none; font: 600 12px/1.3 var(--np-t); color: var(--sx-r, var(--np-muted)); }
#app .shopx .shopx-card__buy {
    display: flex; align-items: center; justify-content: center; gap: 6px; height: 44px; box-sizing: border-box; border: 1px solid var(--sx-gold-line); border-radius: 10px;
    background: var(--sx-soft); color: #D9BE62; font: 700 12px/1.3 var(--np-t); white-space: nowrap;
}
#app .shopx .shopx-card__usdt { font: 800 17.3px/1.1 var(--np-d); color: var(--sx-gold); font-variant-numeric: tabular-nums; }
#app .shopx .shopx-card__buy.is-use { border-color: #6C8F36; background: rgba(198, 255, 90, .1); color: #C6FF5A; font-size: 13px; }
#app .shopx .shopx-print { display: flex; align-items: center; gap: 9px; padding: 4px 0; font: 500 12.5px/1.45 var(--np-t); color: var(--np-muted); }
#app .shopx .shopx-print .np-i { color: var(--sx-gold); }

/* ------------------------------------------------ tiles: Inventory, badges, avatars */
#app .shopx .shopx-tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(100px, 1fr)); gap: 8px; min-width: 0; }
#app .shopx .shopx-tile {
    position: relative; display: grid; grid-template-rows: 64px auto auto; align-content: start; justify-items: center; gap: 5px; min-width: 0; padding: 11px 5px 10px; box-sizing: border-box; cursor: pointer;
    border: 1px solid var(--np-line); border-radius: 14px; background: var(--np-card); color: var(--np-text); text-align: center; transition: transform .16s cubic-bezier(.3, 1.6, .5, 1);
}
#app .shopx .shopx-tile:active { transform: scale(.97); transition-duration: .06s; }
#app .shopx .shopx-tile .shopx-pic { width: 64px; height: 64px; }
#app .shopx .shopx-tile__name { max-width: 100%; font: 600 13px/1.25 var(--np-t) !important; letter-spacing: 0; overflow-wrap: anywhere; }
#app .shopx .shopx-tile__sub { max-width: 100%; font: 500 12px/1.3 var(--np-t) !important; color: var(--np-muted); text-wrap: balance; }
#app .shopx .shopx-tile__sub::first-letter { text-transform: uppercase; }
#app .shopx .shopx-tile__mark { position: absolute; top: 7px; right: 7px; box-sizing: border-box; width: 20px !important; height: 20px !important; padding: 3px; border-radius: 50%; }
#app .shopx .is-locked .shopx-tile__mark { top: 6px; right: 6px; width: 17px !important; height: 17px !important; padding: 1px; color: #D9BE62; }
#app .shopx .is-use .shopx-tile__mark { background: var(--sx-gold); color: #1A0F2E; }
#app .shopx .is-use .shopx-tile__mark svg { stroke-width: 3.4; }
#app .shopx .shopx-tile.is-use { border-color: var(--sx-gold-line); background: linear-gradient(180deg, #2A1D52, #140C2F); }
#app .shopx .shopx-tile.is-picked { border-color: var(--sx-gold); box-shadow: 0 0 0 1px var(--sx-gold); }
#app .shopx .is-locked .shopx-pic { filter: grayscale(.5) brightness(.72); }
#app .shopx .is-locked .shopx-tile__name { color: #D8CFEE; }

/* category buttons */
#app .shopx .shopx-cat {
    display: inline-flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 44px; padding: 0 14px; box-sizing: border-box; cursor: pointer;
    border: 1px solid var(--np-line); border-radius: 11px; background: rgba(18, 10, 38, .86); color: #E4DAF7; font: 600 14px/1.2 var(--np-t); white-space: nowrap;
}
#app .shopx .shopx-cat b { font: 600 12.5px/1.2 var(--np-t); color: var(--np-muted); font-variant-numeric: tabular-nums; }
#app .shopx .shopx-cat.is-on { border-color: var(--sx-gold); background: #2A1D52; color: var(--sx-gold); }
#app .shopx .shopx-cat.is-on b { color: var(--sx-gold); }

#app .shopx .shopx-trouble { grid-column: 1 / -1; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; border: 1px solid #7A3A4A; border-radius: 14px; background: #2A0F1E; }
#app .shopx .shopx-trouble p { font: 500 14px/1.4 var(--np-t); color: #FFB3A6; }
#app .shopx .shopx-trouble .shopx-btn { flex: none; min-height: 44px; font-size: 15px; }

/* ------------------------------------------------ Inventory */
#app .shopx .shopx-now { display: grid; align-items: center; gap: 14px; padding: 12px 14px; box-sizing: border-box; border: 1px solid #6D5A2A; border-radius: 14px; background: radial-gradient(70% 90% at 20% 40%, rgba(247, 210, 80, .1), rgba(247, 210, 80, 0) 70%), var(--np-card); }
#app .shopx .shopx-now .shopx-pic { width: 104px; height: 104px; }
#app .shopx .shopx-now__words { display: grid; justify-items: start; gap: 5px; min-width: 0; }
#app .shopx .shopx-now h2 { font: italic 800 24px/1.1 var(--np-d) !important; color: var(--np-text); overflow-wrap: anywhere; }
#app .shopx .shopx-now p { font: 500 13.5px/1.4 var(--np-t); color: var(--np-muted); }
#app .shopx .shopx-now p::first-letter { text-transform: uppercase; }
#app .shopx .shopx-now .shopx-btn { margin: 4px 0; }
#app .shopx .shopx-now .shopx-now__about { font-size: 12.5px; }
#app .shopx .shopx-now.is-empty { border-style: dashed; border-color: var(--np-line); }
#app .shopx .shopx-now.is-empty .shopx-pic { width: 92px; height: 92px; overflow: hidden; border-radius: 14px; }
#app .shopx .shopx-now.is-empty .shopx-pic > img { object-fit: cover; }
#app .shopx .shopx-own { display: grid; align-content: start; gap: 8px; min-width: 0; }
#app .shopx .shopx-own .shopx-head { margin-top: 8px; }

/* ------------------------------------------------ Badges & Avatars */
#app .shopx .shopx-panel { display: grid; align-content: start; gap: 12px; min-width: 0; }
#app .shopx .shopx-panel__head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
#app .shopx .shopx-panel__head h2 { font: italic 800 20.4px/1.25 var(--np-d) !important; letter-spacing: 0; text-transform: none; color: var(--sx-gold); }
#app .shopx .shopx-panel__head span { font: 500 13px/1.3 var(--np-t); color: var(--np-muted); font-variant-numeric: tabular-nums; }
#app .shopx .shopx-top { display: grid; align-items: center; gap: 10px 14px; padding: 12px 14px; box-sizing: border-box; border: 1px solid #6D5A2A; border-radius: 14px; background: var(--np-card); }
#app .shopx .shopx-top__words { display: grid; gap: 3px; min-width: 0; }
#app .shopx .shopx-top h3 { font: 600 13px/1.3 var(--np-t) !important; letter-spacing: 0; text-transform: none; color: var(--np-muted); }
#app .shopx .shopx-top p { font: 500 13px/1.4 var(--np-t); color: var(--np-muted); }
#app .shopx .shopx-top .shopx-top__name { font: italic 800 23.5px/1.1 var(--np-d) !important; letter-spacing: 0; color: var(--np-text); }
#app .shopx .shopx-top > .shopx-pic { width: 72px; height: 72px; margin: 3px; border-radius: 50%; box-shadow: 0 0 0 2.5px var(--sx-gold); }
#app .shopx .shopx-slots { display: flex; gap: 6px; }
#app .shopx .shopx-slot { display: grid; place-items: center; width: 52px; height: 58px; padding: 5px; box-sizing: border-box; border: 1.5px dashed var(--np-line); border-radius: 12px; background: var(--sx-deep); }
#app .shopx .shopx-slot.is-full { border: 1px solid var(--sx-gold-line); background: #2A1D52; cursor: pointer; }
#app .shopx .shopx-slot .shopx-pic { width: 100%; height: 100%; }
#app .shopx .shopx-goal { grid-column: 1 / -1; padding-top: 10px; border-top: 1px solid var(--np-hair); }
#app .shopx .shopx-bar { display: grid; gap: 6px; }
#app .shopx .shopx-bar__words { display: flex; justify-content: space-between; gap: 10px; font: 500 13px/1.3 var(--np-t); color: var(--np-muted); }
#app .shopx .shopx-bar__words span:first-child { font-weight: 600; color: var(--np-text); }
#app .shopx .shopx-bar__line { display: block; height: 6px; overflow: hidden; border-radius: 6px; background: #33265A; }
#app .shopx .shopx-bar__line i { display: block; height: 100%; min-width: 6px; border-radius: 6px; background: var(--sx-gold); }
#app .shopx .shopx-groups { display: grid; gap: 14px; min-width: 0; }
#app .shopx .shopx-group { display: grid; align-content: start; gap: 8px; min-width: 0; }
/* a heading with a hint and a count must not grow wider than its group */
#app .shopx .shopx-group > * { min-width: 0; }

/* ------------------------------------------------ the sheet and the short message */
#app .shopx .shopx-scrim { position: fixed; inset: 0; z-index: 230; display: grid; place-items: center; padding: 14px; background: rgba(7, 4, 18, .82); animation: shopx-in .16s ease-out; }
#app .shopx .shopx-sheet { display: grid; gap: 14px; width: min(460px, 100%); max-height: 100%; overflow: auto; padding: 20px; box-sizing: border-box; border: 1px solid #6D5A2A; border-radius: 20px; background: linear-gradient(180deg, #20163F, #0D0822); box-shadow: 0 18px 50px rgba(0, 0, 0, .65); color: var(--np-text); font-family: var(--np-t); animation: shopx-up .22s cubic-bezier(.2, .8, .2, 1); }
#app .shopx .shopx-sheet__grip { display: none; justify-self: center; width: 44px; height: 5px; border-radius: 3px; background: var(--np-line); }
#app .shopx .shopx-sheet__head { display: flex; align-items: center; gap: 16px; min-width: 0; }
#app .shopx .shopx-sheet__head .shopx-pic { flex: none; width: 104px; height: 104px; }
#app .shopx .shopx-sheet__head .shopx-pic--cue { width: 140px; }
#app .shopx .shopx-sheet__head:has(.shopx-both) { flex-direction: column; align-items: stretch; }
#app .shopx .shopx-sheet__words { display: grid; gap: 4px; min-width: 0; }
#app .shopx .shopx-sheet h2 { font: italic 800 27.5px/1.1 var(--np-d) !important; color: var(--sx-gold); overflow-wrap: anywhere; }
#app .shopx .shopx-sheet__words p { font: 500 14px/1.4 var(--np-t); color: var(--np-muted); }
#app .shopx .shopx-sheet__words p::first-letter { text-transform: uppercase; }
#app .shopx .shopx-sheet__info { display: grid; gap: 12px; }
#app .shopx .shopx-well { margin: 0; padding: 2px 14px; border: 1px solid var(--np-line); border-radius: 12px; background: var(--sx-deep); }
#app .shopx .shopx-well div { display: flex; justify-content: space-between; gap: 14px; padding: 11px 0; font: 500 14px/1.35 var(--np-t); }
#app .shopx .shopx-well div + div { border-top: 1px solid var(--np-hair); }
#app .shopx .shopx-well dt { flex: none; color: var(--np-muted); }
#app .shopx .shopx-well dd { margin: 0; font-weight: 600; text-align: right; }
#app .shopx .shopx-well dd.is-gold { color: var(--sx-gold); }
#app .shopx .shopx-sheet p.shopx-sheet__note { font: 500 13px/1.5 var(--np-t) !important; color: var(--np-muted); }
#app .shopx .shopx-sheet__actions { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 10px; }
#app .shopx .shopx-sheet .shopx-btn { min-height: 50px; }
#app .P.shopx .shopx-scrim { place-items: end stretch; padding: 24px 0 0; }
#app .P.shopx .shopx-sheet { width: 100%; padding: 10px 18px calc(20px + env(safe-area-inset-bottom, 0px)); border-width: 1px 0 0; border-radius: 22px 22px 0 0; animation-name: shopx-rise; }
#app .P.shopx .shopx-sheet__grip { display: block; }
#app .shopx .shopx-toast { position: fixed; left: 50%; bottom: calc(104px + env(safe-area-inset-bottom, 0px)); z-index: 240; max-width: min(440px, calc(100vw - 28px)); padding: 11px 16px; box-sizing: border-box; border: 1px solid var(--sx-gold-line); border-radius: 12px; background: #20163F; box-shadow: 0 12px 30px rgba(0, 0, 0, .6); color: var(--np-text); font: 600 14px/1.35 var(--np-t); text-align: center; opacity: 0; visibility: hidden; transform: translate(-50%, 8px); transition: opacity .18s, transform .18s, visibility 0s .18s; pointer-events: none; }
#app .shopx .shopx-toast.shopx-toast--on { opacity: 1; visibility: visible; transform: translate(-50%, 0); transition-delay: 0s; }
@keyframes shopx-in { from { opacity: 0; } }
@keyframes shopx-up { from { opacity: 0; transform: translateY(14px); } }
@keyframes shopx-rise { from { transform: translateY(60%); } }

/* ------------------------------------------------ the cues of the game, under the cards on the Cues page: the same edges, headings and buttons */
#app .shopx .p3d-cues { animation: none; }
#app .shopx .p3d-cues .sec { margin: 4px 0 0; padding: 0; border: 0; }
#app .shopx .p3d-cues .sec::before, #app .shopx .p3d-cues .sec::after { content: none; }
#app .shopx .p3d-cues .sec .h { font: italic 800 20.4px/1.25 var(--np-d) !important; letter-spacing: 0; text-transform: lowercase; color: var(--sx-gold); }
#app .shopx .p3d-cues .sec .h::first-letter { text-transform: uppercase; }
#app .shopx .p3d-cues .p3d-cue { border-color: var(--np-line); border-radius: 14px; background: var(--np-card); box-shadow: none; }
#app .shopx .p3d-cues .p3d-cue.p3d-cue--equipped { border-color: #6C8F36; }
#app .shopx .p3d-cues .p3d-cue.p3d-cue--previewing { border-color: var(--sx-gold); outline-color: var(--sx-gold); }
#app .shopx .p3d-cues .p3d-cue__picture { background: var(--sx-deep); }
#app .shopx .p3d-cues .p3d-cue__name { font: italic 800 17.3px/1.2 var(--np-d) !important; letter-spacing: 0; }
#app .shopx .p3d-cues .p3d-cue__sub { font: 500 12.3px/1.3 var(--np-t) !important; opacity: 1; color: var(--np-muted); }
#app .shopx .p3d-cues .p3d-cue__action.p3d-btn {
    border: 1px solid #6D5A2A; border-radius: 10px; background: rgba(18, 10, 38, .86); box-shadow: none; color: var(--sx-gold); opacity: 1; filter: none;
    font: 800 15.3px/1.1 var(--np-d) !important; letter-spacing: 0; text-shadow: none;
}
#app .shopx .p3d-cues .p3d-cue__action.p3d-btn.p3d-cue__action--soon { border-color: var(--sx-gold-line); background: var(--sx-soft); }
#app .shopx .p3d-cues .b353-cue-hero, #app .shopx .p3d-cues .b353-cue-edition, #app .shopx .p3d-cues .b353-cue-matching { border-color: #8A5A2A; border-radius: 14px; background: linear-gradient(120deg, #1C0B12, #0C0712); box-shadow: none; }
#app .shopx .p3d-cues .b353-cue-hero-name { font: italic 800 27.5px/1.1 var(--np-d); color: var(--sx-gold); }
#app .shopx .p3d-cues .b353-cue-preview { font: 700 12px/1.3 var(--np-t); letter-spacing: 0; text-transform: lowercase; opacity: 1; color: #FFB27A; }
#app .shopx .p3d-cues .b353-cue-preview::first-letter { text-transform: uppercase; }

/* ================================================ upright phone */
/* Featured shows four of each, the tabs show all */
#app .P.shopx .shopx-shelves .shopx-grid > :nth-child(n + 5) { display: none; }
#app .P.shopx .shopx-cats { display: flex; gap: 6px; min-width: 0; overflow-x: auto; scrollbar-width: none; }
#app .P.shopx .shopx-cats .shopx-cat { flex: 1 1 auto; justify-content: center; gap: 4px; padding: 0 5px; font-size: 13px; }
#app .P.shopx .shopx-cats b { font-size: 12px; }
#app .P.shopx .shopx-now { grid-template-columns: 104px minmax(0, 1fr); }
#app .P.shopx .shopx-tiles { grid-template-columns: repeat(3, minmax(0, 1fr)); }
#app .P.shopx .shopx-group--yours .shopx-tiles { grid-template-columns: repeat(4, minmax(0, 1fr)); }
#app .P.shopx .shopx-group--yours .shopx-tile { grid-template-rows: 54px auto; padding: 10px 3px 9px; }
#app .P.shopx .shopx-group--yours .shopx-pic { width: 54px; height: 54px; }
#app .P.shopx .shopx-group--yours .shopx-tile__name { font-size: 12px !important; }
#app .P.shopx .shopx-collection { gap: 22px; }
#app .P.shopx .shopx-top { grid-template-columns: auto minmax(0, 1fr); }
@media (max-width: 374px) {
    #app .P.shopx .shopx-cats { gap: 5px; }
    #app .P.shopx .shopx-cat[data-key="show:effect"] b { display: none; }
}
@media (max-width: 350px) {
    #app .P.shopx .shopx-group--yours .shopx-tiles { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    #app .P.shopx .shopx-banner__line { max-width: 150px; }
}

/* ================================================ phone on its side: a still column, the list scrolls beside it */
@media ${PHONE_SIDEWAYS} {
    #app .px.np.shopx:not(.P) .tb { min-width: 0; flex: 0 1 auto; overflow-x: auto; }
    #app .px.np.shopx:not(.P) .ptitle > .h { flex: none; }
    #app .px.np.shopx:not(.P) .tb .tb__label { font-size: 14.3px !important; letter-spacing: .01em !important; }
    #app .px.np.shopx:not(.P) .ptitle .tb button { padding: 0 clamp(7px, 1.2vw, 12px); }
    #app .px.np.shopx:not(.P) > .pbd { padding: 2px 0 0 var(--np-side); overflow: hidden; }
    #app .px.np.shopx:not(.P) .pn.on { height: 100%; min-height: 0; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: none; }
    #app .px.np.shopx:not(.P) .pn.on:has(> .shopx-featured), #app .px.np.shopx:not(.P) .pn.on:has(> .shopx-inventory) { overflow: hidden; }
    #app .shopx:not(.P) .shopx-featured { grid-template-columns: 198px minmax(0, 1fr); gap: 14px; height: 100%; min-height: 0; grid-template-rows: minmax(0, 1fr); }
    #app .shopx:not(.P) .shopx-banner { height: auto; margin-bottom: 7px; background: radial-gradient(70% 90% at 60% 26%, rgba(255, 110, 20, .38), rgba(255, 110, 20, 0) 72%), linear-gradient(120deg, #1C0B12, #0C0712); }
    #app .shopx:not(.P) .shopx-banner__cue { left: -196px; right: auto; top: 44px; width: 520px; transform: rotate(-24deg); }
    #app .shopx:not(.P) .shopx-banner::after { background: linear-gradient(0deg, rgba(12, 7, 18, .96) 22%, rgba(12, 7, 18, 0) 62%); }
    #app .shopx:not(.P) .shopx-banner__words { top: auto; bottom: 14px; right: 16px; transform: none; }
    #app .shopx:not(.P) .shopx-banner__line { max-width: 112px; }
    #app .shopx:not(.P) .shopx-banner__go { bottom: 14px; }
    #app .shopx:not(.P) .shopx-shelves { min-height: 0; align-content: start; gap: 8px; padding-bottom: 10px; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: none; }
    #app .shopx:not(.P) .shopx-shelf { gap: 8px; }
    #app .shopx:not(.P) .shopx-shelves .shopx-head, #app .shopx:not(.P) .shopx-shelves .shopx-print { padding-right: 16px; }
    #app .shopx:not(.P) .shopx-shelves .shopx-grid { display: grid; grid-template-columns: none; grid-auto-flow: column; grid-auto-columns: 140px; padding-right: 16px; overflow-x: auto; scroll-snap-type: x proximity; scrollbar-width: none; }
    #app .shopx:not(.P) .shopx-shelves .shopx-grid::-webkit-scrollbar { display: none; }
    #app .shopx:not(.P) .shopx-shelves .shopx-card { scroll-snap-align: start; }
    #app .shopx:not(.P) .shopx-card .shopx-pic { height: 92px; }
    #app .shopx:not(.P) .shopx-card__who { font-size: 16.3px; }
    #app .shopx:not(.P) .shopx-card__line { gap: 4px; padding: 0 1px; }
    #app .shopx:not(.P) .shopx-all, #app .px.np.shopx:not(.P) .pn.on:not(:has(> .shopx-featured)) { padding-right: 16px; box-sizing: border-box; }
    #app .shopx:not(.P) .shopx-all { padding-right: 0; }
    #app .shopx:not(.P) .shopx-all .shopx-grid, #app .shopx:not(.P) .pn > .shopx-grid { grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); }
    #app .shopx:not(.P) .pn > * { flex: none; }

    #app .shopx:not(.P) .shopx-inventory { height: 100%; min-height: 0; grid-template-columns: 198px minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); gap: 8px 14px; }
    #app .shopx:not(.P) .shopx-now { grid-row: 1 / 3; grid-column: 1; align-content: center; justify-items: center; gap: 6px; margin-bottom: 7px; padding: 10px; text-align: center; }
    #app .shopx:not(.P) .shopx-now .shopx-now__about { display: none; }
    #app .shopx:not(.P) .shopx-now .shopx-pic { width: 84px; height: 84px; }
    #app .shopx:not(.P) .shopx-now__words { justify-items: center; }
    #app .shopx:not(.P) .shopx-now h2 { font-size: 21.5px !important; }
    #app .shopx:not(.P) .shopx-now .shopx-btn { padding: 0 12px; font-size: 15.3px; }
    #app .shopx:not(.P) .shopx-cats { grid-column: 2; display: flex; gap: 6px; min-width: 0; overflow-x: auto; scrollbar-width: none; }
    #app .shopx:not(.P) .shopx-cats .shopx-cat { flex: 1 0 auto; justify-content: center; padding: 0 10px; font-size: 13.5px; }
    #app .shopx:not(.P) .shopx-own { grid-column: 2; min-height: 0; padding-bottom: 10px; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: none; }
    #app .shopx:not(.P) .shopx-tiles { grid-template-columns: repeat(auto-fill, minmax(96px, 1fr)); }

    #app .shopx:not(.P) .shopx-collection { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; padding-bottom: 10px; }
    #app .shopx:not(.P) .shopx-top { grid-template-columns: auto minmax(0, 1fr); padding: 10px 12px; }
    #app .shopx:not(.P) .shopx-top > .shopx-pic { width: 60px; height: 60px; }
    #app .shopx:not(.P) .shopx-slot { width: 44px; height: 50px; padding: 4px; }
    #app .shopx:not(.P) .shopx-slots { gap: 5px; }
    #app .shopx:not(.P) .shopx-collection .shopx-tiles { grid-template-columns: repeat(auto-fill, minmax(82px, 1fr)); }

    #app .shopx:not(.P) .shopx-sheet { grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr); grid-template-rows: 1fr auto; align-items: center; gap: 12px 20px; width: min(660px, 100%); padding: 16px 18px; }
    #app .shopx:not(.P) .shopx-sheet__head { grid-row: 1 / 3; flex-direction: column; justify-content: center; text-align: center; }
    #app .shopx:not(.P) .shopx-sheet__words { justify-items: center; }
    #app .shopx:not(.P) .shopx-toast { bottom: 80px; }
}
/* narrow phones on their side: five tabs need the room of the logo and the title */
@media ${PHONE_SIDEWAYS} and (max-width: 799px) {
    #app .px.np.shopx:not(.P) .pbrand { display: none; }
    #app .px.np.shopx:not(.P) .ptitle > .h { padding-left: 0; border-left: 0; }
    #app .px.np.shopx:not(.P) .ptitle .tb button { padding: 0 6px; }
    #app .px.np.shopx:not(.P) .tb .tb__label { font-size: 13.5px !important; }
}
@media ${PHONE_SIDEWAYS} and (max-width: 699px) {
    #app .px.np.shopx:not(.P) .ptitle > .h { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
}
@media ${PHONE_SIDEWAYS} and (max-height: 359px) {
    #app .shopx:not(.P) .shopx-banner__cue { top: 26px; }
    #app .shopx:not(.P) .shopx-now .shopx-pic { width: 62px; height: 62px; }
}

/* ================================================ computers and tablets */
@media (min-height: 561px) and (min-width: 601px) {
    #app .px.np.shopx:not(.P) .ptitle .tb button { padding: 0 clamp(9px, 1.2vw, 16px); }
    #app .px.np.shopx:not(.P) .ptitle > .h { flex: none; }
    #app .shopx:not(.P) .shopx-page { gap: 16px; }
    #app .shopx:not(.P) .shopx-shelves { gap: 18px; }
    #app .shopx:not(.P) .shopx-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
    #app .shopx:not(.P) .shopx-card .shopx-pic { height: 96px; }
    #app .shopx:not(.P) .shopx-banner { height: 150px; }
    #app .shopx:not(.P) .shopx-banner__cue { right: -60px; top: 50px; width: 780px; transform: rotate(-9deg); }
    #app .shopx:not(.P) .shopx-banner__words { left: 24px; }
    #app .shopx:not(.P) .shopx-banner__big { font-size: 40px; }
    #app .shopx:not(.P) .shopx-banner__go { right: 18px; bottom: 18px; width: 44px; height: 44px; }

    #app .shopx:not(.P) .shopx-inventory { grid-template-columns: minmax(0, 1fr) 260px; align-items: start; gap: 16px; }
    #app .shopx:not(.P) .shopx-cats { grid-column: 1 / 3; display: flex; gap: 8px; }
    #app .shopx:not(.P) .shopx-cats .shopx-cat { flex: 1 1 0; justify-content: center; }
    #app .shopx:not(.P) .shopx-now { grid-column: 2; grid-row: 2; justify-items: center; gap: 12px; padding: 20px 18px; text-align: center; }
    #app .shopx:not(.P) .shopx-now .shopx-pic { width: 168px; height: 168px; }
    #app .shopx:not(.P) .shopx-now__words { justify-items: center; width: 100%; }
    #app .shopx:not(.P) .shopx-now .shopx-btn { width: 100%; min-height: 50px; }
    #app .shopx:not(.P) .shopx-own { grid-column: 1; grid-row: 2; }
    #app .shopx:not(.P) .shopx-tiles { grid-template-columns: repeat(auto-fill, minmax(112px, 1fr)); gap: 10px; }
    #app .shopx:not(.P) .shopx-tile { grid-template-rows: 72px auto auto; padding: 13px 8px 12px; }
    #app .shopx:not(.P) .shopx-tile .shopx-pic { width: 72px; height: 72px; }
    #app .shopx:not(.P) .shopx-tile__name { font-size: 14px !important; }

    #app .shopx:not(.P) .shopx-top { grid-template-columns: auto minmax(0, 1fr); min-height: 96px; }
    #app .shopx:not(.P) .shopx-collection { gap: 24px; }
    #app .shopx:not(.P) .shopx-collection .shopx-tiles { grid-template-columns: repeat(auto-fill, minmax(98px, 1fr)); gap: 8px; }
    #app .shopx:not(.P) .shopx-collection .shopx-tile { grid-template-rows: 60px auto auto; padding: 11px 5px 10px; }
    #app .shopx:not(.P) .shopx-collection .shopx-tile .shopx-pic { width: 60px; height: 60px; }
    #app .shopx:not(.P) .shopx-collection .shopx-tile__name { font-size: 13px !important; }
}
/* an upright tablet: five tabs need the room of the logo */
@media (min-height: 561px) and (min-width: 601px) and (max-width: 899px) {
    #app .px.np.shopx:not(.P) .pbrand { display: none; }
    #app .px.np.shopx:not(.P) .ptitle > .h { padding-left: 0; border-left: 0; }
}
/* room for the banner beside the shelves */
@media (min-width: 1080px) and (min-height: 561px) {
    #app .shopx:not(.P) .shopx-featured { grid-template-columns: 256px minmax(0, 1fr); gap: 20px; align-items: start; }
    #app .shopx:not(.P) .shopx-banner { position: sticky; top: 0; height: min(560px, calc(100vh - 176px)); background: radial-gradient(80% 60% at 60% 30%, rgba(255, 110, 20, .38), rgba(255, 110, 20, 0) 72%), linear-gradient(120deg, #1C0B12, #0C0712); }
    #app .shopx:not(.P) .shopx-banner__cue { left: -310px; right: auto; top: 24%; width: 800px; transform: rotate(-24deg); }
    #app .shopx:not(.P) .shopx-banner::after { background: linear-gradient(0deg, rgba(12, 7, 18, .96) 16%, rgba(12, 7, 18, 0) 50%); }
    #app .shopx:not(.P) .shopx-banner__words { left: 20px; top: auto; bottom: 20px; right: 70px; transform: none; }
    #app .shopx:not(.P) .shopx-banner__when { font-size: 13px; }
    #app .shopx:not(.P) .shopx-banner__line { font-size: 14px; max-width: 150px; }
    #app .shopx:not(.P) .shopx-inventory { grid-template-columns: minmax(0, 1fr) 300px; }
    #app .shopx:not(.P) .shopx-now { position: sticky; top: 0; }
    #app .shopx:not(.P) .shopx-collection { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); align-items: start; }
}
/* and for all six of a kind in one row */
@media (min-width: 1270px) and (min-height: 561px) {
    #app .shopx:not(.P) .shopx-grid { grid-template-columns: repeat(6, minmax(0, 1fr)); }
    #app .shopx:not(.P) .shopx-shelves .shopx-card__line { gap: 4px; padding: 0 1px; }
}

@media (hover: hover) {
    #app .shopx .shopx-card:hover { transform: translateY(-2px); border-color: var(--sx-r, var(--sx-gold)); }
    #app .shopx .shopx-card:hover .shopx-card__buy:not(.is-use) { background: rgba(247, 210, 80, .18); }
    #app .shopx .shopx-tile:hover { border-color: var(--sx-gold-line); }
    #app .shopx .shopx-cat:not(.is-on):hover { background: #20163F; }
    #app .shopx .shopx-btn:not([disabled]):hover { filter: brightness(1.06); }
}
@media (prefers-reduced-motion: reduce) {
    #app .shopx .shopx-scrim, #app .shopx .shopx-sheet { animation: none; }
    #app .shopx .shopx-card, #app .shopx .shopx-tile, #app .shopx .shopx-btn { transition: none; }
}
`;

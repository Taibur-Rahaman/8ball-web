// Royal Crest look (Sir's choice C) as a layer over shopPagesStyle.js.
// Deep purple / navy-black, gold crest + laurel frames, emerald Buy.
// Every rule is scoped to .royal-crest so nothing outside the Shop moves.
// Asset slots (royalCrestAssets.js) arrive as CSS variables; with no file
// present the gradients/pseudo-elements below are the fallback look.

const PHONE_SIDEWAYS = "(orientation: landscape) and (max-height: 560px)";

export const ROYAL_CREST_CSS = `
.shopx.royal-crest {
    --rc-bg: #070512;
    --rc-navy: #0a0e24;
    --rc-purple: #2a0a4a;
    --rc-violet: #6d28c9;
    --rc-gold: #f7d250;
    --rc-gold-deep: #b8860b;
    --rc-gold-line: rgba(247, 210, 80, .55);
    --rc-emerald: #0a9d3c;
    --rc-emerald-hi: #17c653;
    --rc-card: linear-gradient(180deg, #141033 0%, #0a0820 100%);
    --sx-card: var(--rc-card);
    --sx-raised: #120e2e;
    --sx-well: #070512;
    --sx-prize: #1c1030;
    --sx-prize-line: var(--rc-gold-line);
    --rc-asset-shop-bg-portrait: none;
    --rc-asset-shop-bg-landscape: none;
    --rc-asset-shop-bg-pc: none;
    --rc-asset-hero-stage: none;
    --rc-asset-card-frame-common: none;
    --rc-asset-card-frame-rare: none;
    --rc-asset-card-frame-epic: none;
    --rc-asset-card-frame-legendary: none;
    --rc-asset-detail-frame: none;
}
.px.b328-shop.shop474.shopx.royal-crest {
    background:
        var(--rc-asset-shop-bg-pc) center / cover no-repeat,
        radial-gradient(70% 42% at 50% -6%, rgba(109, 40, 201, .5), rgba(109, 40, 201, 0) 70%),
        radial-gradient(55% 40% at 0% 40%, rgba(42, 10, 74, .85), rgba(42, 10, 74, 0) 70%),
        radial-gradient(55% 40% at 100% 40%, rgba(42, 10, 74, .85), rgba(42, 10, 74, 0) 70%),
        linear-gradient(180deg, var(--rc-navy), var(--rc-bg) 60%);
}
.px.P.b328-shop.shop474.shopx.royal-crest {
    background:
        var(--rc-asset-shop-bg-portrait) center / cover no-repeat,
        radial-gradient(90% 30% at 50% -4%, rgba(109, 40, 201, .55), rgba(109, 40, 201, 0) 70%),
        linear-gradient(180deg, var(--rc-navy), var(--rc-bg) 60%);
}
@media ${PHONE_SIDEWAYS} {
    .px.b328-shop.shop474.shopx.royal-crest {
        background:
            var(--rc-asset-shop-bg-landscape) center / cover no-repeat,
            radial-gradient(60% 60% at 18% 0%, rgba(109, 40, 201, .5), rgba(109, 40, 201, 0) 70%),
            linear-gradient(180deg, var(--rc-navy), var(--rc-bg) 65%);
    }
}

/* one tab system only: gold underline on the active tab, no second nav */
.px.shopx.royal-crest .tb { border-color: var(--rc-gold-line); background: rgba(10, 8, 32, .72); border-radius: 4px; }
.px.shopx.royal-crest .tb button { border-radius: 2px; color: #cfc6ea; position: relative; }
.px.shopx.royal-crest .tb button.on { background: transparent; color: var(--rc-gold); box-shadow: inset 0 -3px 0 var(--rc-gold); }
.px.shopx.royal-crest .ptitle > .h { color: var(--rc-gold); letter-spacing: .06em; }
.px.shopx.royal-crest .shopx-soon { border-color: var(--rc-gold-line); background: var(--sx-prize); color: var(--rc-gold); }
.px.shopx.royal-crest .shopx-switch { display: none !important; }

/* emerald Buy / action buttons, gold-framed dark buttons */
.px.shopx.royal-crest .shopx-btn { border-radius: 8px; clip-path: polygon(10px 0, calc(100% - 10px) 0, 100% 50%, calc(100% - 10px) 100%, 10px 100%, 0 50%); }
.px.shopx.royal-crest .shopx-btn--lime,
.px.shopx.royal-crest .shopx-btn--gold {
    background: linear-gradient(180deg, var(--rc-emerald-hi), var(--rc-emerald) 55%, #066b28);
    color: #fff; text-shadow: 0 1px 2px rgba(0, 0, 0, .55);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, .45), inset 0 0 0 2px rgba(247, 210, 80, .65), 0 6px 16px rgba(10, 157, 60, .35);
}
.px.shopx.royal-crest .shopx-btn--gold[disabled] {
    background: linear-gradient(180deg, #0d7a33, #075c24); color: #eafff0;
    border: 0; box-shadow: inset 0 0 0 2px rgba(247, 210, 80, .5);
}
.px.shopx.royal-crest .shopx-btn--dark {
    background: linear-gradient(180deg, #1c1440, #0a0820); color: var(--rc-gold);
    border: 1px solid var(--rc-gold-line); box-shadow: inset 0 1px 0 rgba(255, 255, 255, .08);
}
.shopx.royal-crest .shopx-state--soon { border: 1px solid var(--rc-gold-line); background: linear-gradient(180deg, var(--rc-emerald-hi), var(--rc-emerald)); color: #fff; }
.shopx.royal-crest .shopx-state--use { background: rgba(247, 210, 80, .14); border: 1px solid var(--rc-gold-line); color: var(--rc-gold); }
.shopx.royal-crest .shopx-link { color: var(--rc-gold); }

/* section headings: gold, laurel sprigs both sides, rule lines */
.shopx.royal-crest .shopx-head h3,
.shopx.royal-crest .shopx-panel__head h2 {
    color: var(--rc-gold); font: italic 800 20px/1.1 var(--fc);
    letter-spacing: .04em; text-transform: none;
    display: inline-flex; align-items: center; gap: 8px;
}
.shopx.royal-crest .shopx-head h3::before, .shopx.royal-crest .shopx-head h3::after,
.shopx.royal-crest .shopx-panel__head h2::before, .shopx.royal-crest .shopx-panel__head h2::after {
    content: ""; width: 18px; height: 18px; flex: none;
    background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%23d9a92b'%3E%3Cpath d='M12 22c-5-1.5-8.5-6-9-12l3 1.5L4.5 6l3.5 2L7 3l3 2.6L11 2l1 4.6L13 2l1 3.6L17 3l-1 5 3.5-2L18 11.5 21 10c-.5 6-4 10.5-9 12z'/%3E%3C/svg%3E") center / contain no-repeat;
}
.shopx.royal-crest .shopx-head { border-bottom: 1px solid rgba(247, 210, 80, .28); padding-bottom: 6px; }
.shopx.royal-crest .shopx-panel__head { border-bottom: 1px solid rgba(247, 210, 80, .28); padding-bottom: 8px; }

/* cards + tiles: gold crest frames by rarity, violet stage glow */
.px.shopx.royal-crest .shopx-card,
.px.shopx.royal-crest .shopx-tile {
    background: var(--rc-card); border: 1px solid var(--rc-gold-line); border-radius: 10px;
    box-shadow: inset 0 0 0 3px rgba(7, 5, 18, .9), inset 0 0 0 4px rgba(247, 210, 80, .28), 0 10px 22px rgba(0, 0, 0, .5);
    color: #f2ecff;
}
.px.shopx.royal-crest .shopx-card.r-rare { border-color: rgba(247, 210, 80, .75); background-image: var(--rc-asset-card-frame-rare), var(--rc-card); background-size: 100% 100%, auto; }
.px.shopx.royal-crest .shopx-card.r-epic { border-color: var(--rc-gold); box-shadow: inset 0 0 0 3px rgba(7,5,18,.9), inset 0 0 0 4px rgba(247,210,80,.45), 0 0 18px rgba(109,40,201,.45); background-image: var(--rc-asset-card-frame-epic), var(--rc-card); background-size: 100% 100%, auto; }
.px.shopx.royal-crest .shopx-card.r-legendary { border-color: var(--rc-gold); box-shadow: inset 0 0 0 3px rgba(7,5,18,.9), inset 0 0 0 4px rgba(247,210,80,.6), 0 0 24px rgba(247,210,80,.35); background-image: var(--rc-asset-card-frame-legendary), var(--rc-card); background-size: 100% 100%, auto; }
.px.shopx.royal-crest .shopx-card.r-common { background-image: var(--rc-asset-card-frame-common), var(--rc-card); background-size: 100% 100%, auto; }
.shopx.royal-crest .shopx-card .shopx-pic,
.shopx.royal-crest .shopx-tile .shopx-pic {
    border-radius: 50%;
    background: radial-gradient(70% 70% at 50% 38%, rgba(109, 40, 201, .55), rgba(10, 8, 32, .2) 72%);
    box-shadow: 0 0 0 2px rgba(247, 210, 80, .8), 0 0 0 5px rgba(184, 134, 11, .35), 0 10px 20px rgba(0, 0, 0, .55);
}
.shopx.royal-crest .shopx-pic--cue { border-radius: 14px; }
.shopx.royal-crest .r-common { --sx-r: #cfc6ea; } .shopx.royal-crest .r-rare { --sx-r: #9fd8ff; }
.shopx.royal-crest .r-epic { --sx-r: #d8a7ff; } .shopx.royal-crest .r-legendary { --sx-r: var(--rc-gold); }
.px.shopx.royal-crest .shopx-tile.is-use { border-color: var(--rc-gold); background: linear-gradient(180deg, #241457, #120a30); }
.px.shopx.royal-crest .shopx-tile.is-picked { border-color: var(--rc-gold); box-shadow: 0 0 0 1px var(--rc-gold), 0 0 18px rgba(247, 210, 80, .3); }
.shopx.royal-crest .is-use .shopx-tile__mark { background: var(--rc-gold); color: #241a02; }
.shopx.royal-crest .shopx-cat { background: rgba(10, 8, 32, .8); border: 1px solid rgba(247, 210, 80, .35); color: #cfc6ea; border-radius: 8px; }
.shopx.royal-crest .shopx-cat.is-on { background: linear-gradient(180deg, #2a1a5e, #170f3d); color: var(--rc-gold); border-color: var(--rc-gold); box-shadow: inset 0 -3px 0 var(--rc-gold); }

/* hero: left pedestal stage (landscape/PC), stacked (portrait) */
.shopx.royal-crest .shopx-hero {
    background:
        var(--rc-asset-hero-stage) center 18% / contain no-repeat,
        radial-gradient(80% 55% at 50% 0%, rgba(147, 51, 234, .65), rgba(147, 51, 234, 0) 70%),
        linear-gradient(90deg, rgba(42, 10, 74, .9), rgba(7, 5, 18, .2) 18%, rgba(7, 5, 18, .2) 82%, rgba(42, 10, 74, .9)),
        linear-gradient(180deg, #1c0b3d, #070512 78%);
    border: 1px solid var(--rc-gold-line); border-radius: 12px;
    box-shadow: inset 0 0 0 3px rgba(7, 5, 18, .85), inset 0 0 0 4px rgba(247, 210, 80, .3), 0 14px 30px rgba(0, 0, 0, .55);
}
.shopx.royal-crest .shopx-hero h2 { color: var(--rc-gold); text-shadow: 0 2px 0 rgba(0,0,0,.6), 0 0 22px rgba(247,210,80,.35); }
.shopx.royal-crest .shopx-kicker { color: #d8a7ff; letter-spacing: .14em; text-transform: uppercase; font-weight: 800; font-size: 12px; }
.shopx.royal-crest .rc-pedestal {
    position: absolute; left: 50%; bottom: 6%; width: 72%; height: 13%;
    transform: translateX(-50%); border-radius: 50%;
    background: radial-gradient(50% 100% at 50% 0%, #3b1470 0%, #14102b 55%, #05030f 100%);
    box-shadow: 0 -3px 0 var(--rc-gold), 0 14px 24px rgba(0, 0, 0, .7), 0 0 34px rgba(147, 51, 234, .55);
}
.shopx.royal-crest .shopx-hero__own { position: relative; }
.px.P.shopx.royal-crest .shopx-featured { grid-template-columns: minmax(0, 1fr); }
.px.P.shopx.royal-crest .shopx-hero { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(190px, auto) auto; text-align: center; }
.px.P.shopx.royal-crest .shopx-hero .shopx-pic--hero { grid-area: 1 / 1; min-height: 190px; }
.px.P.shopx.royal-crest .shopx-hero__words { grid-area: 2 / 1; justify-items: center; }
.px.P.shopx.royal-crest .shopx-hero__actions { justify-content: center; }

/* Badges & Avatars: Featured Avatars + Rare Badges, both always shown */
.px.P.shopx.royal-crest .shopx-collection { grid-template-columns: minmax(0, 1fr); }
.px.P.shopx.royal-crest .shopx-panel__head { display: flex; }
.px.shopx.royal-crest [data-side] .shopx-panel--avatars,
.px.shopx.royal-crest [data-side] .shopx-panel--badges { display: grid !important; }
@media ${PHONE_SIDEWAYS} {
    .px.shopx.royal-crest:not(.P) .shopx-collection {
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
        grid-template-rows: minmax(0, 1fr); overflow-y: auto; padding-bottom: 52px;
    }
    .px.shopx.royal-crest:not(.P) .shopx-panel { display: grid; align-content: start; }
    .px.shopx.royal-crest:not(.P) .shopx-panel__head { display: flex; }
    .px.shopx.royal-crest:not(.P) .shopx-top,
    .px.shopx.royal-crest:not(.P) .shopx-groups { grid-column: auto; grid-row: auto; overflow: visible; padding-bottom: 0; }
}

/* inventory / detail sheet / Cues+Balls panes in the same crest dress */
.shopx.royal-crest .shopx-now, .shopx.royal-crest .shopx-top {
    background: var(--rc-card); border: 1px solid var(--rc-gold-line); border-radius: 12px;
}
.shopx.royal-crest .shopx-now .shopx-pic, .shopx.royal-crest .shopx-top > .shopx-pic {
    border-radius: 50%;
    box-shadow: 0 0 0 3px #0a0820, 0 0 0 5px var(--rc-gold), 0 0 24px rgba(147, 51, 234, .5);
}
.shopx.royal-crest .shopx-sheet {
    background: var(--rc-asset-detail-frame) center / contain no-repeat, linear-gradient(180deg, #1c1440, #0a0820);
    border: 1px solid var(--rc-gold); color: #f2ecff;
}
.shopx.royal-crest .shopx-well { background: #070512; border-color: rgba(247, 210, 80, .35); }
.shopx.royal-crest .shopx-well dd.is-gold { color: var(--rc-gold); }
.shopx.royal-crest .shopx-toast { background: #170f3d; border-color: var(--rc-gold-line); color: #f2ecff; }
.px.b328-shop.shopx.royal-crest .s475-card {
    background: var(--rc-card); border: 1px solid var(--rc-gold-line); border-radius: 10px;
}
.px.b328-shop.shopx.royal-crest .s475-act {
    background: linear-gradient(180deg, var(--rc-emerald-hi), var(--rc-emerald)); color: #fff;
    border: 1px solid rgba(247, 210, 80, .65);
}
.px.b328-shop.shopx.royal-crest .s475-price { color: var(--rc-gold); }
.px.b328-shop.shopx.royal-crest .s475-stage {
    background: radial-gradient(70% 80% at 50% 30%, rgba(109, 40, 201, .55), rgba(7, 5, 18, .4) 75%), linear-gradient(160deg, #1c1440, #070512 70%);
}
@media (hover: hover) {
    .px.shopx.royal-crest .shopx-card:hover, .px.shopx.royal-crest .shopx-tile:hover { border-color: var(--rc-gold); }
}

/* screenshot QA fixes: gold underline wins, round art stays round, tabs fit */
#app .px.shopx.royal-crest .tb button.on { background: transparent; color: var(--rc-gold); box-shadow: inset 0 -3px 0 var(--rc-gold); }
.shopx.royal-crest .shopx-card .shopx-pic { width: min(100%, 148px); aspect-ratio: 1; height: auto; margin-inline: auto; align-self: center; }
.shopx.royal-crest .shopx-hero__avatar { height: 76%; top: 44%; }
/* Step495: equal-flex tabs squeezed "Badges & Avatars" into
   two lines at 390px. Content-sized tabs, one line, the bar
   scrolls sideways instead of wrapping/truncating a label. */
.px.P.shopx.royal-crest .pst .tb { overflow-x: auto; scrollbar-width: none; }
.px.P.shopx.royal-crest .pst .tb::-webkit-scrollbar { display: none; }
.px.P.shopx.royal-crest .pst .tb button { flex: 1 0 auto; min-width: max-content; padding: 0 4px; }
#app .px.P.shopx.royal-crest .tb .tb__label { font-size: clamp(10.5px, 3.2vw, 14px) !important; white-space: nowrap; line-height: .95; text-align: center; }

/* Step494: same Royal Crest dress on every remaining page/element.
   Inventory first, then Cues/Balls cards, detail sheet, empty states. */
.px.P.shopx.royal-crest .shopx-cats { overflow-x: visible; flex-wrap: nowrap; gap: 5px; margin: 0; padding: 0; }
.px.P.shopx.royal-crest .shopx-cats .shopx-cat { flex: 1 1 0; min-width: 0; padding: 0 4px; gap: 3px; font-size: 12.5px; justify-content: center; }
.px.P.shopx.royal-crest .shopx-cat b { font-size: 11px; color: var(--rc-gold); }
.shopx.royal-crest .shopx-cat.is-on b { color: var(--rc-gold); }
.shopx.royal-crest .shopx-now h2, .shopx.royal-crest .shopx-sheet h2 { color: var(--rc-gold); text-shadow: 0 2px 0 rgba(0,0,0,.6), 0 0 18px rgba(247,210,80,.3); }
.shopx.royal-crest .shopx-now p, .shopx.royal-crest .shopx-tile__sub { color: #cfc6ea; }
.shopx.royal-crest .shopx-tile .shopx-pic { width: 64px; height: 64px; overflow: hidden; }
.shopx.royal-crest .shopx-tile .shopx-pic img, .shopx.royal-crest .shopx-now .shopx-pic img { width: 100%; height: 100%; object-fit: cover; filter: saturate(1.18) contrast(1.05) drop-shadow(0 8px 12px rgba(0,0,0,.55)); }
.shopx.royal-crest .shopx-tile__name { color: #fff8e1; }
.shopx.royal-crest .is-locked .shopx-pic { filter: saturate(.75) brightness(.82); }
.shopx.royal-crest .is-locked .shopx-tile__mark { color: var(--rc-gold); }
.shopx.royal-crest .shopx-hole { border-color: rgba(247,210,80,.55); background: radial-gradient(circle at 50% 38%, rgba(147,51,234,.4), rgba(10,8,32,.25) 72%); color: var(--rc-gold); }
.shopx.royal-crest .shopx-now.is-empty { border: 1.5px dashed var(--rc-gold-line); background: var(--rc-asset-hero-stage) center / cover no-repeat, var(--rc-card); }
.shopx.royal-crest .shopx-now.is-empty .shopx-pic { width: 104px; height: 104px; border-radius: 16px; box-shadow: 0 0 0 2px rgba(247,210,80,.7), 0 0 30px rgba(147,51,234,.55); overflow: hidden; }
.shopx.royal-crest .shopx-scrim { background: rgba(7,5,18,.82); backdrop-filter: blur(3px); }
.shopx.royal-crest .shopx-sheet__grip { background: var(--rc-gold); }
.shopx.royal-crest .shopx-sheet__head .shopx-pic { border-radius: 50%; overflow: hidden; box-shadow: 0 0 0 3px #0a0820, 0 0 0 5px var(--rc-gold), 0 0 28px rgba(147,51,234,.6); }
.shopx.royal-crest .shopx-sheet__head .shopx-pic img { width: 100%; height: 100%; object-fit: cover; }
.shopx.royal-crest .shopx-bar__line { background: #241457; }
.shopx.royal-crest .shopx-bar__line i { background: linear-gradient(90deg, var(--rc-violet), var(--rc-gold)); }
.shopx.royal-crest .shopx-slot { border-color: rgba(247,210,80,.4); background: radial-gradient(70% 70% at 50% 35%, rgba(109,40,201,.45), #0a0820 75%); }
.px.shopx.royal-crest .shopx-slot.is-full { border-color: var(--rc-gold); background: linear-gradient(180deg,#241457,#120a30); }
.px.b328-shop.shopx.royal-crest .s475-card { background-image: var(--rc-asset-card-frame-rare), var(--rc-card); background-size: 100% 100%, auto; box-shadow: inset 0 0 0 3px rgba(7,5,18,.9), inset 0 0 0 4px rgba(247,210,80,.3), 0 12px 24px rgba(0,0,0,.55); }
.px.b328-shop.shopx.royal-crest .s475-card.r-legendary { background-image: var(--rc-asset-card-frame-legendary), var(--rc-card); box-shadow: inset 0 0 0 4px rgba(247,210,80,.55), 0 0 26px rgba(247,210,80,.35); }
.px.b328-shop.shopx.royal-crest .s475-name { color: #fff8e1; text-shadow: 0 2px 0 rgba(0,0,0,.6); }
.px.b328-shop.shopx.royal-crest .s475-rar { color: #d8a7ff; }
.px.b328-shop.shopx.royal-crest .r-rare .s475-rar { color: #9fd8ff; }
.px.b328-shop.shopx.royal-crest .r-epic .s475-rar { color: #d8a7ff; }
.px.b328-shop.shopx.royal-crest .r-legendary .s475-rar { color: var(--rc-gold); }
.px.b328-shop.shopx.royal-crest .s475-stage { border: 1px solid rgba(247,210,80,.45); box-shadow: inset 0 0 0 2px rgba(7,5,18,.8), inset 0 -20px 30px rgba(0,0,0,.55), 0 0 22px rgba(109,40,201,.35); }
.px.b328-shop.shopx.royal-crest .s475-stage img { max-width: 96%; filter: saturate(1.2) contrast(1.06) drop-shadow(0 12px 14px rgba(0,0,0,.65)) drop-shadow(0 0 10px rgba(247,210,80,.25)); }
.px.b328-shop.shopx.royal-crest .s475-stage .art-ball { width: 112px; height: 112px; }
.px.b328-shop.shopx.royal-crest .s475-badge { background: linear-gradient(180deg,#ffe27a,var(--rc-gold)); color: #241a02; box-shadow: 0 4px 12px rgba(0,0,0,.5); }
.px.b328-shop.shopx.royal-crest .s475-price { flex: none; width: fit-content; background: rgba(247,210,80,.14); border: 1px solid rgba(247,210,80,.5); border-radius: 999px; padding: 5px 10px; }
.px.b328-shop.shopx.royal-crest .s475-act { clip-path: polygon(10px 0, calc(100% - 10px) 0, 100% 50%, calc(100% - 10px) 100%, 10px 100%, 0 50%); box-shadow: inset 0 1px 0 rgba(255,255,255,.45), 0 6px 16px rgba(10,157,60,.35); }

.shopx.royal-crest .shopx-sheet { background: linear-gradient(180deg,#1c1440,#0a0820); box-shadow: inset 0 0 0 3px rgba(7,5,18,.9), inset 0 0 0 4px rgba(247,210,80,.45), 0 18px 50px rgba(0,0,0,.65); }
.shopx.royal-crest .shopx-sheet__head, .shopx.royal-crest .shopx-sheet__info, .shopx.royal-crest .shopx-sheet__actions { position: relative; z-index: 1; }
`;

// Royal Crest (Sir's choice C, 31 Dec 2026) asset slots.
//
// Every slot below is a named place for a picture: a file named "<slot>.webp" (or .png/.jpg) in
// ./shop-pictures/ is found by its name when the app is built.
//
// Since the Shop's redesign of 2 January 2027 the Shop uses the two curtain backgrounds,
// royal-shop-bg-portrait and royal-shop-bg-landscape (computers too). The card frames, the stage,
// the tab icons and the other background are kept here with their files, but nothing draws them:
// the leaves of the frames lay over some prices. Without a file the plain violet of
// shopPagesStyle.js stands.
//
// ChatGPT request rules for every slot: transparent PNG (backgrounds
// excepted), NO text, NO numbers, NO buttons, NO logos, NO coins/gems,
// no player name/level/balance baked in. All words, prices (USDT/demo
// only, money OFF) and buttons are real DOM text in ShopPages.js.

export const ROYAL_CREST_SLOTS = Object.freeze([
    // slot, css variable, size, notes
    ["royal-shop-bg-portrait", "--rc-asset-shop-bg-portrait", "1080x1920",
        "Full background, deep purple/navy-black, purple curtains at the edges, empty centre"],
    ["royal-shop-bg-landscape", "--rc-asset-shop-bg-landscape", "1920x1080",
        "Same scene wide, curtains left/right, empty centre"],
    ["royal-shop-bg-pc", "--rc-asset-shop-bg-pc", "2560x1440",
        "Same scene, safe margins, empty centre"],
    ["royal-hero-stage", "--rc-asset-hero-stage", "1600x900 transparent",
        "Gold crest/laurel ring + black marble pedestal + purple glow, empty centre for the item"],
    ["royal-card-frame-common", "--rc-asset-card-frame-common", "800x1000 transparent",
        "Thin gold frame, hollow centre"],
    ["royal-card-frame-rare", "--rc-asset-card-frame-rare", "800x1000 transparent",
        "Gold laurel frame, hollow centre"],
    ["royal-card-frame-epic", "--rc-asset-card-frame-epic", "800x1000 transparent",
        "Gold laurel frame + violet jewel accents, hollow centre"],
    ["royal-card-frame-legendary", "--rc-asset-card-frame-legendary", "800x1000 transparent",
        "Full gold crest/laurel frame + crown, hollow centre"],
    ["royal-detail-frame", "--rc-asset-detail-frame", "1200x1200 transparent",
        "Large crest stage frame for the detail sheet, hollow centre"],
    ["royal-tab-featured", "--rc-asset-tab-featured", "256x256 transparent", "Tab icon, gold crest star"],
    ["royal-tab-cues", "--rc-asset-tab-cues", "256x256 transparent", "Tab icon, gold cue"],
    ["royal-tab-balls", "--rc-asset-tab-balls", "256x256 transparent", "Tab icon, glossy ball, number-free"],
    ["royal-tab-badges-avatars", "--rc-asset-tab-badges-avatars", "256x256 transparent",
        "Tab icon, gold shield/laurel (one icon for the single Badges & Avatars tab)"],
    ["royal-tab-inventory", "--rc-asset-tab-inventory", "256x256 transparent", "Tab icon, gold chest/locker"],
    ["royal-empty-state", "--rc-asset-empty-state", "800x800 transparent",
        "Empty royal shelf/locker, no text"]
].map(([slot, cssVar, size, notes]) => Object.freeze({ slot, cssVar, size, notes })));

// Per-item art reuses the existing shopPictures slot names, Royal Crest style:
//   badge-<id>   512x512 transparent, gold laurel crest badge, no text
//   avatar-<id>  not used by the Shop: an avatar shows the game's own picture everywhere
//   cue-<id>     1600x400 transparent, horizontal cue, tip left
//   ball-<slug>  512x512 transparent, glossy sphere, number-free
//   featured-hero 1024x1024 transparent, rotating featured item art
export const ROYAL_CREST_ITEM_SLOTS = Object.freeze([
    ["badge-<id>", "512x512 transparent", "Each catalogue badge, consistent gold laurel set"],
    ["avatar-<id>", "512x512 transparent", "Each catalogue avatar, portrait in gold laurel ring"],
    ["cue-<id>", "1600x400 transparent", "Each cue, horizontal, tip left"],
    ["ball-<slug>", "512x512 transparent", "Each ball skin, glossy, number-free"],
    ["featured-hero", "1024x1024 transparent", "Featured hero item art"]
].map(([slot, size, notes]) => Object.freeze({ slot, size, notes })));

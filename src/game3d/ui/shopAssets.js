// Step474 cycle42: ChatGPT Shop UI resource pack
// (8BallX_Shop_UI_Resource_Pack.zip, 85 PNGs, all RGBA
// straight alpha verified, transparent corners). Shipped
// optimised WebP via design-b64 route; preview mockup and
// horizontal cue originals not shipped (display variants
// used). Money OFF: every price/button is DEMO-labelled,
// balances fictional, nothing buyable.
const D = "/assets/design/shop474-";
export const shopArt = (name) => `${D}${name}.webp`;
export const SHOP_TABS = Object.freeze([
    "Featured", "Cues", "Balls", "Tables", "Effects"]);
// Featured grid = mockup order exactly (README layers).
export const SHOP_FEATURED = Object.freeze([
    { name: "Onyx", slug: "onyx", rarity: "common",
      art: "ball_item_01", kind: "ball", action: "equipped" },
    { name: "High Tide", slug: "high_tide", rarity: "rare",
      art: "ball_item_02", kind: "ball", badge: "badge_new",
      coin: "icon_coin", amount: "amount_1200",
      action: "buy" },
    { name: "Stardust", slug: "stardust", rarity: "epic",
      art: "ball_item_03", kind: "ball", badge: "badge_hot",
      coin: "icon_gem", amount: "amount_85", action: "buy" },
    { name: "Imperial", slug: "imperial",
      rarity: "legendary", art: "ball_item_04", kind: "ball",
      coin: "icon_gem", amount: "amount_240", action: "buy" },
    { name: "Maple", slug: "maple", rarity: "common",
      art: "cue_display_01", kind: "cue",
      badge: "badge_off_demo", coin: "icon_coin",
      amount: "amount_900", action: "buy" },
    { name: "Polar Lance", slug: "polar_lance",
      rarity: "rare", art: "cue_display_05", kind: "cue",
      action: "locked" },
    { name: "Nightfall", slug: "nightfall", rarity: "epic",
      art: "cue_display_03", kind: "cue", coin: "icon_gem",
      amount: "amount_120", action: "claim" },
    { name: "Jade Viper", slug: "jade_viper",
      rarity: "legendary", art: "cue_display_06",
      kind: "cue", badge: "badge_limited_demo",
      coin: "icon_gem", amount: "amount_2500", action: "buy" }
].map(Object.freeze));
export const SHOP_BALLS = Object.freeze([
    ["Onyx", "onyx", "common", "ball_item_01", "equipped"],
    ["High Tide", "high_tide", "rare", "ball_item_02", "buy"],
    ["Stardust", "stardust", "epic", "ball_item_03", "buy"],
    ["Imperial", "imperial", "legendary", "ball_item_04",
        "buy"],
    ["Glacier", "glacier", "rare", "ball_item_05", "buy"],
    ["Verdant", "verdant", "epic", "ball_item_06", "buy"]
].map(([name, slug, rarity, art, action]) => Object.freeze(
    { name, slug, rarity, art, kind: "ball", action,
      coin: "icon_coin", amount: "amount_900" })));
export const SHOP_CUES = Object.freeze([
    ["Maple", "maple", "common", "cue_display_01"],
    ["Tidal Fang", "tidal_fang", "rare", "cue_display_02"],
    ["Nightfall", "nightfall", "epic", "cue_display_03"],
    ["Firebrand", "firebrand", "legendary",
        "cue_display_04"],
    ["Polar Lance", "polar_lance", "rare", "cue_display_05"],
    ["Jade Viper", "jade_viper", "legendary",
        "cue_display_06"]
].map(([name, slug, rarity, art]) => Object.freeze(
    { name, slug, rarity, art, kind: "cue", action: "buy",
      coin: "icon_coin", amount: "amount_1200" })));

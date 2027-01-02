import { withBase } from "../../basePath.js";
// Step474 cycle42: ChatGPT Shop UI resource pack
// (8BallX_Shop_UI_Resource_Pack.zip, 85 PNGs, all RGBA
// straight alpha verified, transparent corners). Shipped
// optimised WebP via design-b64 route; preview mockup and
// horizontal cue originals not shipped (display variants
// used). Money OFF: every price/button is DEMO-labelled,
// USDT direct (Sir 29 Dec: no coins/gems), nothing buyable.
const D = withBase("/assets/design/shop474-");
export const shopArt = (name) => `${D}${name}.webp`;
export const SHOP_TABS = Object.freeze([
    "Featured", "Cues", "Balls", "Badges & Avatars", "Inventory"]);
// Featured grid = mockup order exactly (README layers).
export const SHOP_FEATURED = Object.freeze([
    { name: "Onyx", slug: "onyx", rarity: "common",
      art: "ball_item_01", kind: "ball", action: "equipped" },
    { name: "High Tide", slug: "high_tide", rarity: "rare",
      art: "ball_item_02", kind: "ball", badge: "badge_new",
      usdt: "12",
      action: "buy" },
    { name: "Stardust", slug: "stardust", rarity: "epic",
      art: "ball_item_03", kind: "ball", badge: "badge_hot",
      usdt: "0.85", action: "buy" },
    { name: "Imperial", slug: "imperial",
      rarity: "legendary", art: "ball_item_04", kind: "ball",
      usdt: "2.4", action: "buy" },
    { name: "Maple", slug: "maple", rarity: "common",
      art: "cue_display_01", kind: "cue",
      badge: "badge_off_demo", usdt: "9", action: "buy" },
    { name: "Polar Lance", slug: "polar_lance",
      rarity: "rare", art: "cue_display_05", kind: "cue",
      action: "locked" },
    { name: "Nightfall", slug: "nightfall", rarity: "epic",
      art: "cue_display_03", kind: "cue", usdt: "1.2", action: "claim" },
    { name: "Jade Viper", slug: "jade_viper",
      rarity: "legendary", art: "cue_display_06",
      kind: "cue", badge: "badge_limited_demo",
      usdt: "25", action: "buy" }
].map(Object.freeze));
// Step506 defect7: one price/action per item everywhere.
// Balls/Cues tabs derive from Featured for shared items
// (was: every ball 9 / every cue 12, so High Tide read
// 12 on Featured and 9 on Balls, Polar Lance locked on
// Featured but buyable on Cues, etc.). Tab-only items keep
// their existing tab price.
const featuredBySlug = new Map(
    SHOP_FEATURED.map((item) => [item.slug, item]));
const consistent = (item, fallbackUsdt) => {
    const featured = featuredBySlug.get(item.slug);
    if (!featured) {
        return Object.freeze({ ...item, usdt: fallbackUsdt });
    }
    const { usdt, action } = featured;
    return Object.freeze({ ...item, action,
        ...(usdt ? { usdt } : {}) });
};
export const SHOP_BALLS = Object.freeze([
    ["Onyx", "onyx", "common", "ball_item_01", "equipped"],
    ["High Tide", "high_tide", "rare", "ball_item_02", "buy"],
    ["Stardust", "stardust", "epic", "ball_item_03", "buy"],
    ["Imperial", "imperial", "legendary", "ball_item_04",
        "buy"],
    ["Glacier", "glacier", "rare", "ball_item_05", "buy"],
    ["Verdant", "verdant", "epic", "ball_item_06", "buy"]
].map(([name, slug, rarity, art, action]) =>
    consistent({ name, slug, rarity, art, kind: "ball", action },
        "9")));
export const SHOP_CUES = Object.freeze([
    ["Maple", "maple", "common", "cue_display_01"],
    ["Tidal Fang", "tidal_fang", "rare", "cue_display_02"],
    ["Nightfall", "nightfall", "epic", "cue_display_03"],
    ["Firebrand", "firebrand", "legendary",
        "cue_display_04"],
    ["Polar Lance", "polar_lance", "rare", "cue_display_05"],
    ["Jade Viper", "jade_viper", "legendary",
        "cue_display_06"]
].map(([name, slug, rarity, art]) =>
    consistent({ name, slug, rarity, art, kind: "cue",
        action: "buy" }, "12")));

/** Step506 defect7: shop prices always read two decimals. */
export function formatShopPrice(usdt) {
    const value = Number(usdt);
    return Number.isFinite(value)
        ? `${value.toFixed(2)} USDT` : "Price not set yet";
}

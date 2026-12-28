// ============================================================
// SEASON ASSETS (Step460K cycle28 batch K, 2026-12-29)
// ============================================================
//
// ChatGPT asset packs QA'd + optimised for the Season Pass:
//   Season-Pass-Icons.zip  16 icons 314x314 RGBA PNG
//   Season-Collection.zip  12 badges + 12 avatars 512x512
//                          RGBA PNG (+ 2 opaque 2048x1536
//                          contact sheets, rejected as
//                          duplicates of the individuals)
// All 40 individuals decoded clean, transparent ground, no
// duplicates, no text/watermark. Shipped here as WebP
// (icons 192px, badges/avatars 256px, q80) via the repo's
// design-b64 route: public/assets/design-b64/season-*.webp.b64
// decodes at build/dev to /assets/design/season-*.webp.
//
// REJECTED, not in the repo:
//   - 11-weapon-skin-crate (rifle art - off-theme for pool;
//     Sir can override, the source zip keeps it)
//   - Season-Avatars.png / Season-Badges.png contact sheets
//     (13.5MB opaque duplicates of the 24 individuals)
//
// HONESTY: none of this art is a reward, currency or product
// yet. The Season Pass shows it as a SOON preview only -
// not earnable, not buyable, money off. The avatar/badge
// shop surface is batch H (ShopView/CueShop); this module is
// the staged mapping H can consume after merge - it does not
// add catalogue ids, ownership or prices anywhere.

const DESIGN = "/assets/design";

/** Season Pass icon art (15 of 16; weapon crate rejected). */
export const SEASON_ICONS = Object.freeze([
    ["gold-coins", "Gold coins"],
    ["blue-diamonds", "Blue diamonds"],
    ["season-token", "Season token"],
    ["xp-boost", "XP boost"],
    ["energy-refill", "Energy refill"],
    ["golden-key", "Golden key"],
    ["rare-chest", "Rare chest"],
    ["epic-chest", "Epic chest"],
    ["legendary-chest", "Legendary chest"],
    ["character-skin-crate", "Character crate"],
    ["avatar-frame", "Avatar frame"],
    ["nameplate", "Nameplate"],
    ["emote-stickers", "Emote stickers"],
    ["companion-egg", "Companion egg"],
    ["premium-crown", "Premium crown"]
].map(([id, label]) => Object.freeze({
    id,
    label,
    src: `${DESIGN}/season-icon-${id}.webp`
})));

/** Hero medallion art: the season token, free track. */
export const SEASON_TOKEN_SRC =
    `${DESIGN}/season-icon-season-token.webp`;

/**
 * The 12 season themes, badge + avatar paired by theme.
 * Staged mapping for the H-owned shop/avatar surface; the
 * Season Pass preview below is display-only.
 */
export const SEASON_COLLECTION = Object.freeze([
    ["neon-cyber", "Neon Cyber"],
    ["dragon-fire", "Dragon Fire"],
    ["ocean-abyss", "Ocean Abyss"],
    ["frost-kingdom", "Frost Kingdom"],
    ["desert-empire", "Desert Empire"],
    ["jungle-ruins", "Jungle Ruins"],
    ["void-dark-matter", "Void Dark Matter"],
    ["royal-gold", "Royal Gold"],
    ["sakura-blossom", "Sakura Blossom"],
    ["steampunk", "Steampunk"],
    ["galaxy-cosmic", "Galaxy Cosmic"],
    ["shadow-assassin", "Shadow Assassin"]
].map(([id, label]) => Object.freeze({
    id,
    label,
    badge: `${DESIGN}/season-badge-${id}.webp`,
    avatar: `${DESIGN}/season-avatar-${id}.webp`
})));

// Step460K cycle28 batch K: ChatGPT season assets QA +
// integrate. 15 icons + 12 badges + 12 avatars optimised
// WebP via design-b64; weapon crate + contact sheets
// rejected. Honest SOON preview, money OFF, H shop files
// untouched (mapping staged in seasonAssets.js).
// Run: node src/game3d/ui/tests/Step460KTest.js
import fs from "node:fs";
let passed = 0, failed = 0;
const check = (n, c) => { c ? passed++ : failed++;
    console.log(`  ${c ? "PASS" : "FAIL"}  ${n}`); };
const read = (r) => fs.readFileSync(new URL(r, import.meta.url), "utf8");
const seasons = read("../SeasonsView.js");
const assets = read("../seasonAssets.js");
const root = new URL("../../../../", import.meta.url);

const ICONS = ["gold-coins", "blue-diamonds", "season-token",
    "xp-boost", "energy-refill", "golden-key", "rare-chest",
    "epic-chest", "legendary-chest", "character-skin-crate",
    "avatar-frame", "nameplate", "emote-stickers",
    "companion-egg", "premium-crown"];
const THEMES = ["neon-cyber", "dragon-fire", "ocean-abyss",
    "frost-kingdom", "desert-empire", "jungle-ruins",
    "void-dark-matter", "royal-gold", "sakura-blossom",
    "steampunk", "galaxy-cosmic", "shadow-assassin"];
const files = [
    ...ICONS.map((id) => `season-icon-${id}.webp`),
    ...THEMES.flatMap((id) => [`season-badge-${id}.webp`,
        `season-avatar-${id}.webp`])
];

console.log("\nSTEP460K SEASON ASSETS\n");
check("A1 mapping: 15 icons + 12 themes, design URLs",
    ICONS.every((id) => assets.includes(`"${id}"`)) &&
    THEMES.every((id) => assets.includes(`"${id}"`)) &&
    assets.includes("season-icon-${id}.webp") &&
    assets.includes("season-badge-${id}.webp") &&
    assets.includes("season-avatar-${id}.webp"));
check("A2 rejected art named, not shipped",
    assets.includes("11-weapon-skin-crate") &&
    !assets.includes("weapon-skin-crate\"") &&
    !fs.existsSync(new URL(
        "public/assets/design-b64/" +
        "season-icon-weapon-skin-crate.webp.b64", root)));

let total = 0, present = 0, webp = 0, sane = 0;
for (const f of files) {
    const b64Path = new URL(
        `public/assets/design-b64/${f}.b64`, root);
    if (!fs.existsSync(b64Path)) continue;
    present++;
    const bytes = Buffer.from(
        fs.readFileSync(b64Path, "utf8").trim(), "base64");
    total += bytes.length;
    if (bytes.subarray(0, 4).toString() === "RIFF" &&
        bytes.subarray(8, 12).toString() === "WEBP") webp++;
    if (bytes.length > 2000 && bytes.length < 45000) sane++;
}
check("B1 all 39 assets present as design-b64 sources",
    present === 39 && files.length === 39);
check("B2 every asset is real WebP bytes", webp === 39);
check("B3 optimised: each 2-45KB, total under 750KB",
    sane === 39 && total > 0 && total < 750000);

check("C1 hero medallion + earn rows use season art",
    seasons.includes("SEASON_TOKEN_SRC") &&
    seasons.includes("sp-medallion-art") &&
    seasons.includes("season-icon-xp-boost") &&
    seasons.includes("season-icon-premium-crown"));
check("C2 collection preview renders themes + icon strip",
    seasons.includes("SEASON_COLLECTION") &&
    seasons.includes("SEASON_ICONS") &&
    seasons.includes("sp-themes") &&
    seasons.includes("sp-icon-strip") &&
    seasons.includes('"Season collection"'));
check("C3 honest preview copy, no earn/buy/claim",
    seasons.includes("Collection preview · SOON") &&
    seasons.includes("cannot be earned or bought") &&
    seasons.includes("no payment is taken here") &&
    !/Unlock pass|Buy now|Claim now/i.test(seasons));
check("C4 F honest pass banner kept verbatim",
    seasons.includes("Season Pass · SOON — no pass to buy. ") &&
    seasons.includes("Money is off — no payment is taken here."));
check("D1 lazy art, own mapping only (no server URL)",
    seasons.includes('img.loading = "lazy"') &&
    !seasons.includes("season.icon") &&
    assets.includes('const DESIGN = "/assets/design"'));
check("D2 no catalogue/ownership/price added for H",
    !/\b(price|owned|equip|buy)\s*:/i.test(assets));

console.log(`\n${passed} passed, ${failed} failed` +
    ` (asset total ${total} bytes)`);
process.exit(failed ? 1 : 0);

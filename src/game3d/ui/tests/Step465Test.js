// Step465 pins: audit top fixes.
import assert from "node:assert";
import fs from "node:fs";
import { humanIdLabel, tabIconName, glyphIconSvg }
    from "../resourceArt.js";
import { seasonLabel } from "../seasonAssets.js";
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const read = (f) => fs.readFileSync(
    new URL("../" + f, import.meta.url), "utf8");

// raw ids never reach screen
ok(humanIdLabel("royal-gold") === "Royal Gold", "royal gold");
ok(humanIdLabel("streak-7") === "Seven Day", "seven day");
ok(humanIdLabel("future-skin_x") === "Future Skin X", "humanise");
ok(humanIdLabel("") === "Item", "fallback");
ok(!read("ShopView.js").includes('el("span", "f1 nm", skin.skinId)'),
    "shop temporary skin label");
ok(!read("ShopView.js").includes("design.name || design.id"),
    "board name label");
ok(!read("ProtoPopupScreens.js").includes("skin.name || skin.id"),
    "popup cue label");

// literal u00b7 / checkmark escapes in CSS content gone
ok(!read("venueSwipe.js").includes("JOIN KNOCKOUT \\u00b7"),
    "venue css dot literal char");
ok(read("venueSwipe.js").includes("JOIN KNOCKOUT · SOON"),
    "venue soon dot");
ok(!read("trustShared.js").includes('content:"\\u2713'),
    "trust css check literal char");

// native tabs/icons
ok(tabIconName("Cues") === "cue", "cues icon");
ok(tabIconName("Skins") === "layers", "skins icon");
ok(tabIconName("Badges") === "badge", "badges icon");
ok(tabIconName("Avatars") === "avatar", "avatars icon");
ok(tabIconName("Friends 0") === "users", "friends icon");
ok(tabIconName("This week") === "trophy", "league icon");
ok(glyphIconSvg("cue").includes("<svg"), "cue glyph");
ok(read("protoPage.js").includes("tb__icon"), "page tab icons");
ok(read("HomeView.js").includes("tb__icon"), "popup tab icons");

// empty modals: art + honest states, money OFF kept
ok(read("HomeView.js").includes("emptyArtEl(doc, EMPTY_KIND"),
    "popup empty art");
ok(read("protoPage.js").includes("emptyArtEl(doc,"),
    "page empty art");
ok(!read("HomeView.js").includes('lock: "wallet"'),
    "lock never wallet");
const pop = read("ProtoPopupScreens.js");
ok(pop.includes('"Loading mail…"'), "mail loading only");
ok(pop.includes('"No event listed"'), "event empty honest");
ok(pop.includes("disabled: true"), "event cta disabled");

// clipped surfaces CSS
const typo = read("arenaTypography.js");
ok(typo.includes("Step465 cycle33"), "step465 css");
ok(typo.includes(".mp-bonus{flex-wrap:wrap"), "daily wrap");
ok(typo.includes(".px.ly.ov .dlg .emp"), "modal empty height");
ok(seasonLabel("season-2026-12") === "December 2026", "season label");
ok(seasonLabel(null) === "This season", "season fallback");
console.log(`Step465Test ${n}/${n} PASS`);

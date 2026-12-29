// Step461 cycle29 live defects (Sir Chrome 1915x1080):
// Chat back clipped, Ranks weekly truncated, Practice
// HUD overlap, Settings toggles clipped.
// Run: node src/game3d/ui/tests/Step461Test.js
import { readFileSync } from "node:fs";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}
const read = (f) => readFileSync(
    new URL(`../${f}`, import.meta.url), "utf8");
const arena = read("arenaTheme.js");
const clubs = read("ClubsView.js");
const ranks = read("LeaderboardView.js");
const settings = read("SettingsView.js");
const drawer = read("ChatDrawer.js");
const gchat = read("GlobalChatView.js");

console.log("\nSTEP461 LIVE DEFECTS\n");

// 1. Chat back: drawn border chevron, centred, safe inset.
check("461-1 back chevron is drawn, not tiny text glyph",
    /\.pt \.bk::before,\.px \.pt button\.bk\.cut::before\{[\s\S]{0,300}border-left:3px solid #EEF1E8/.test(arena) &&
    arena.includes("transform:rotate(45deg)"));
check("461-2 header keeps safe left/right inset",
    arena.includes(
        "padding-left:max(16px,env(safe-area-inset-left,0px))"));
check("461-3 clubs + settings back use same drawn chevron",
    clubs.includes("border-left:3px solid #EEF1E8") &&
    settings.includes("border-left:3px solid #eef1e8"));

// 2. Ranks weekly: column fits header, PC capped/inset.
check("461-4 landscape weekly column widened past header",
    ranks.includes("grid-template-columns:34px minmax(0,1fr) 62px 108px"));
check("461-5 PC ranks capped centred with right inset",
    ranks.includes("width:min(1440px,100%)") &&
    ranks.includes("padding-right:18px"));

// 3. Practice HUD: group word ellipsises, count clear slot.
check("461-6 PC group word cannot collide with count",
    /pc-landscape[\s\S]{0,900}p3d-player__group\{\n min-width:0;overflow:hidden;text-overflow:ellipsis/.test(arena));
check("461-7 PC group/chips opposite ends, chips nowrap",
    arena.includes("justify-content:flex-start!important") &&
    arena.includes("justify-content:flex-end!important") &&
    arena.includes("flex-wrap:nowrap;min-width:0"));

// 4. Settings: capped PC, knob inset, segment minimum.
check("461-8 switch track widened, knob inset both ways",
    settings.includes(".px.p3d-settings .p3d-settings__switch{width:58px") &&
    settings.includes(
        'left:28px;transform:translateY(-50%)}'));
check("461-9 segment minimum, buttons never squeeze",
    settings.includes("min-width:min(216px,100%)") &&
    settings.includes("min-width:64px;padding:0 14px"));
check("461-10 PC settings capped centred, not edge-to-edge",
    settings.includes("width:min(1280px,100%)"));

check("461-11 drawer back text box fits, chat head one row",
    drawer.includes("min-width:84px") &&
    gchat.includes(".px.p3d-chat .p3d-chat__head{flex-direction:row"));
check("461-12 ranks tab label-sized, UID hidden small",
    ranks.includes("min-width:max-content") &&
    ranks.includes(".p3d-board__uid{display:none}"));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

// Step445B solve-all lane B: entry tiers 1/5/25/100 kept
// everywhere + Rewards/Seasons polish (no artboard, token
// match). Harness step445B-qa P420x912+L912x420. Money OFF.
// Run: node src/game3d/ui/tests/Step445BTest.js
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const rewards = read("../RewardsView.js");
const seasons = read("../SeasonsView.js");
const screens = read("../ProtoPopupScreens.js");
const popups = read("../ProtoPopups.js");
const board = read("../ChallengesBoard.js");
const doc = read("../../../../docs/ENTRY_TIERS_DECISION.md");

console.log("\nSTEP445B\n");
// Tiers: chips keep 1/5/25/100, design 1/2/4/8/16 named
// as not adopted in the decision doc.
check("1 challenge chips 1/5/25/100 kept",
    screens.includes('["Bronze", "crestB", 1]') &&
    screens.includes('["Silver", "crestS", 5]') &&
    screens.includes('["Gold", "crest", 25]') &&
    screens.includes('["Diamond", "crestD", 100]'));
check("2 decision doc names design delta + bands",
    doc.includes("1 / 2 / 4 / 8 /\n16") &&
    doc.includes("not adopted") &&
    doc.includes("Bronze 1–5, Silver 6–20, Gold 21–100, Diamond 101+") &&
    doc.includes("Money is OFF"));
// Venue line only when venue entry equals chip entry.
check("3 venue line entry-matched, no ladder index",
    screens.includes("v.entryUnits === entryUnits") &&
    !screens.includes("venues[local.tier - 1]"));
// Board form defaults to lowest preset, presets offered,
// custom whole-USDT untouched.
check("4 board fee default 1 + preset datalist",
    board.includes('this.feeInput.value = "1";') &&
    board.includes("for (const preset of [1, 5, 25, 100])") &&
    board.includes('"p3d-chal-entry-tiers"'));
// Rewards: title 28P italic 800 (24L kept), SOON grid,
// chips wrap not scroll-clip, no 900.
check("5 rewards title 28 italic 800, L 24",
    /p3d-rewards__title\{font:italic 800 28px/.test(rewards) &&
    /\.p3d-rewards__title\{font-size:24px\}/.test(rewards));
check("6 rewards SOON grid + chips wrap",
    /\.p3d-rewards__soon\{display:grid;grid-template-columns:minmax\(0,1fr\) auto/.test(rewards) &&
    /\.p3d-rewards__balance\{display:flex;flex-wrap:wrap\}/.test(rewards) &&
    !rewards.includes("flex-wrap:nowrap;overflow-x:auto"));
// Seasons: equal tier cards, L pitch + 40px back.
check("7 seasons equal tier cards + L dock pitch",
    /\.px\.p3d-seasons \.tier \.rw\{flex:1\}/.test(seasons) &&
    /\.px\.p3d-seasons__card\{padding:4px 14px\}/.test(seasons) &&
    /\.px\.p3d-seasons \.rw \.h\{font-size:14px\}/.test(seasons));
// New-challenge back target 40 in landscape (was 38).
check("8 nc back 40 landscape",
    !popups.includes(".p3d-nc-back{width:38px") &&
    popups.includes(".p3d-nc-back{width:40px;height:40px}"));
// Font rule in touched views: no weight 900.
check("9 no 900 in touched views",
    !/font-weight:\s*900|font:[^;]*\b900\b/.test(
        rewards + seasons + board));
console.log(`\nStep445B: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

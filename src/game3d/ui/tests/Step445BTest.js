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
const newChallenge = read("../NewChallengePage.js");
const board = read("../ChallengesBoard.js");
const doc = read("../../../../docs/ENTRY_TIERS_DECISION.md");

console.log("\nSTEP445B\n");
// Re-based 2 Jan 2027: the owner asked for venue selection in
// Challenge, so the sixteen tables replace the 1/5/25/100 chips.
check("1 the tables are the entries, no chips of their own",
    newChallenge.includes("findStake(local.venue).entryFeeUnits") &&
    !screens.includes('"crestD", 100]') &&
    !newChallenge.includes("crestD"));
check("2 decision doc: the new decision, the old one kept as history",
    doc.includes("the table sets the entry") &&
    doc.includes("2 January 2027") &&
    doc.includes("FREE / 1 / 5 / 25 / 100") &&
    doc.includes("Bronze 1–5, Silver 6–20, Gold 21–100, Diamond 101+"));
// A challenge can't name one table and cost another.
check("3 what is sent is the table and that table's entry",
    newChallenge.includes("entryFeeUnits: units,") &&
    newChallenge.includes("venueId: local.venue"));
// The board's form offers the same sixteen.
check("4 board form: a list of tables, London first",
    board.includes("this.venueSelect.value = DEFAULT_STAKE_ID;") &&
    board.includes("for (const venue of STAKE_TIERS) {") &&
    !board.includes("feeInput"));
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
// New-challenge back target 44 everywhere (was 38, then 40).
check("8 nc back 44",
    newChallenge.includes("flex: none; width: 44px; height: 44px; padding: 0;"));
// Font rule in touched views: no weight 900.
check("9 no 900 in touched views",
    !/font-weight:\s*900|font:[^;]*\b900\b/.test(
        rewards + seasons + board));
console.log(`\nStep445B: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

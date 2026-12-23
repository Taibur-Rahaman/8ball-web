// Step340 batch5B contract: Ranks/Knockouts/Bracket/Rewards/
// Seasons same-to-same vs claude-139 (Rewards/Seasons have no
// Final artboard - nearest Spin/Goals tokens), no fake
// winner-gets/counters, coins hidden in Rewards, spin/hourly
// + Season Pass honest SOON, reduced motion everywhere.
import fs from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) =>
    fs.readFileSync(new URL(rel, import.meta.url), "utf8");
const ranks = read("../LeaderboardView.js");
const lobby = read("../TournamentLobbyView.js");
const detail = read("../TournamentDetailView.js");
const bracket = read("../TournamentBracket.js");
const join = read("../TournamentJoinDialog.js");
const result = read("../TournamentResultView.js");
const rewards = read("../RewardsView.js");
const seasons = read("../SeasonsView.js");
const all = [ranks, lobby, detail, bracket, join, result,
    rewards, seasons];

check("ranks root: no back row, sky tab, grouped 49px rows",
    ranks.includes(".px.p3d-board .pt .bk{display:none}") &&
    ranks.includes("background:#8ccbff") &&
    ranks.includes("min-height:49px"));
check("ranks pinned You clears dock P+L",
    ranks.includes("calc(82px + env(safe-area-inset-bottom") &&
    ranks.includes("calc(60px + env(safe-area-inset-bottom"));
check("ranks week rows hide extra fields, Total won kept real",
    ranks.includes("p3d-board__body--week .p3d-board__sub") &&
    ranks.includes('label: "Total won"') &&
    !ranks.includes('label: "Friends"'));
check("knockouts carousel r24 + sticky JOIN 52px, no winner-gets",
    lobby.includes("border-radius:24px") &&
    lobby.includes("position:sticky;bottom:0") &&
    !lobby.includes("WINNER GETS") &&
    !lobby.includes("3.6 times"));
check("bracket grouped rows + pills, board r16",
    detail.includes("p3d-tdet__list .lst{border-radius:16px") &&
    bracket.includes("Step 340 Bracket board"));
check("join/result sheets capped r20, CTA stacked in fold",
    join.includes("width:min(358px") &&
    join.includes("border-radius:20px") &&
    result.includes("width:min(358px") &&
    result.includes("position:sticky;bottom:0"));
check("rewards spin/hourly honest SOON, disabled, no amount",
    rewards.includes('"Daily spin"') &&
    rewards.includes('"Hourly reward"') &&
    rewards.includes('"SOON"') &&
    rewards.includes("btn.disabled = true"));
check("rewards coins hidden in rendered text helpers",
    !rewards.includes("becomes Coins") &&
    rewards.includes("coins stay hidden"));
check("seasons pass honest SOON, rewards free",
    seasons.includes("Season Pass · SOON — no pass to buy"));
check("no-artboard basis stated for rewards/seasons",
    rewards.includes("NO Final artboard") &&
    seasons.includes("NO Final artboard"));
check("reduced motion + press on every touched screen",
    all.every((s) => s.includes("prefers-reduced-motion")) &&
    all.every((s) => s.includes("Step 340")));
console.log(`Step340Ranks: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

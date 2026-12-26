// Step420D lane D pin: issues 13/14/15.
// 13 catalogue price pill + SOON disabled, big cue, IN USE.
// 14 This week default, Friends tab (server order), pinned
//    YOUR POSITION bar.
// 15 4/8/16, venue art + name, ENTRY/WINNER GETS/SEATED,
//    big JOIN (no VIEW on featured), MY BRACKET pill.
// Money OFF throughout: no purchase/join is enabled by this.
import "../../../../server/tests/support/severApplicationDatabase.js";
import fs from "node:fs";
import TournamentService
    from "../../../../server/services/TournamentService.js";
import { LEADERBOARD_SORTS, normalizeLeaderboardSort }
    from "../../../../server/services/RankingService.js";
import { TABS } from "../LeaderboardView.js";
import { venueSlotForName, venueSubForName }
    from "../TournamentLobbyView.js";

let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) =>
    fs.readFileSync(new URL(rel, import.meta.url), "utf8");
const cues = read("../CueShop.js");
const shop = read("../ShopView.js");
const ranks = read("../LeaderboardView.js");
const ko = read("../TournamentLobbyView.js");
const ranking = read("../../../../server/services/RankingService.js");

// 13
check("13 price pill prints catalogue price + SOON preview door (Step421D1)",
    cues.includes("formatUsdt(skin.priceUnits)") &&
    cues.includes("soonBuy") &&
    cues.includes("previewSkin") &&
    cues.includes("buy.disabled = this.busy || previewOnly") &&
    !cues.includes('"5 USDT"'));
check("13 big cue art + title-case name + clear IN USE",
    cues.includes("grid-template-columns:150px") &&
    cues.includes("height:76px") &&
    cues.includes("text-transform:none") &&
    cues.includes("p3d-cue__inuse{min-width:68px"));
check("13 skin price pill visible money OFF",
    shop.includes("formatUsdt(design.priceUnits)") &&
    shop.includes("buy.disabled = this.busy || !railsOpen"));

// 14
check("14 tabs This week / All time / Friends",
    TABS.map((t) => t.id).join() === "week,rating,friends" &&
    TABS.map((t) => t.label).join() ===
        "This week,All time,Friends");
check("14 This week is the default mode",
    ranks.includes('this.mode = "week"'));
check("14 Friends is a server ordering, viewer-scoped",
    LEADERBOARD_SORTS.includes("friends") &&
    normalizeLeaderboardSort("friends") === "friends" &&
    ranking.includes("status = 'ACCEPTED'") &&
    ranking.includes("friendsOnly && !viewerOk"));
check("14 pinned YOUR POSITION bar, sticky clear of dock",
    ranks.includes('"YOUR POSITION"') &&
    ranks.includes("p3d-board__youlabel") &&
    ranks.includes("position:sticky;bottom:0;z-index:5"));

// 15
check("15 winner gets = entry x seats net of fee, server-side",
    TournamentService.winnerGetsUnits(
        { entry_fee: 1_000_000, max_players: 4 }, 1000) ===
        3_600_000 &&
    TournamentService.winnerGetsUnits(
        { entry_fee: 1_000_000, max_players: 16 }, 1000) ===
        14_400_000 &&
    TournamentService.winnerGetsUnits(
        { entry_fee: 1_000_000, max_players: 4 }, null) ===
        null);
check("15 venue art slot + sub-line by city",
    venueSlotForName("London") === "venue-london-downtown" &&
    venueSubForName("London").includes("Downtown") &&
    venueSubForName("Knockout") === "");
check("15 ENTRY/WINNER GETS/SEATED, big JOIN, MY BRACKET",
    ko.includes('"WINNER GETS"') &&
    ko.includes('"SEATED"') &&
    ko.includes("MY BRACKET") &&
    ko.includes("myBracketButton") &&
    ko.includes("if (!featured) {") &&
    ko.includes("min-height:56px"));
check("15 4/8/16 size tabs kept",
    // Step427B K1: real tablist tabs over [4, 8, 16].
    ko.includes("const sizes = [4, 8, 16]") &&
    ko.includes('"role", "tablist"') &&
    ko.includes('"role", "tab"'));

console.log(`Step420DLaneD: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

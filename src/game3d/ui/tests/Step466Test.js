// Step466 pins: Profile SILVER vs Season BRONZE inconsistency.
// Rating 1000 = Rank SILVER (8-rank ladder, Silver 1000-1199)
// AND Season BRONZE (4 season tiers, Bronze <1200). Both are
// true on different ladders; the bug was Profile's Season Pass
// card painting the RANK ladder (SILVER, TIER 2/8, to GOLD).
import assert from "node:assert";
import fs from "node:fs";
import { seasonTierState, seasonStage, toNextStage, TIER_ORDER }
    from "../seasonAssets.js";
import RankManager, { RANKS }
    from "../../../ranking/RankManager.js";
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const read = (f) => fs.readFileSync(
    new URL("../" + f, import.meta.url), "utf8");

// the two ladders at the reported rating
ok(RankManager.rankFor(1000).name === "SILVER", "rank silver");
ok(RANKS.length === 8, "rank ladder 8");
let s = seasonTierState("SILVER", 1000);
ok(s.tier === "BRONZE" && s.index === 0 &&
    s.nextTier === "SILVER" && s.toNext === 200,
    "season bronze, stale tier string ignored");
ok(TIER_ORDER.length === 4, "season tiers 4");
s = seasonTierState(null, 1200);
ok(s.tier === "SILVER" && s.index === 1, "1200 season silver");
s = seasonTierState(null, 1700);
ok(s.tier === "DIAMOND" && s.nextTier === null, "1700 diamond");

// Profile Season Pass card = season truth, not rank ladder
const profile = read("ProfileView.js");
ok(profile.includes("seasonTierState("), "profile derives season");
// On screen a season tier is a numbered stage: the ranks carry
// the same names (2 Jan 2027).
ok(profile.includes("seasonStage(season.tier)") &&
    seasonStage("GOLD") === "Stage 3 of 4" && seasonStage("x") === "",
    "stage x of 4 label");
ok(toNextStage(seasonTierState(null, 1462)) === "238 to the last stage" &&
    toNextStage(seasonTierState(null, 1000)) === "200 to stage 2" &&
    toNextStage(seasonTierState(null, 1800)) === "",
    "the way to the next stage");
ok(!profile.includes("TIER ${band0 + 1} / ${ladder0.length}"),
    "no tier 2/8 on season card");
ok(!profile.includes("{ RANKS }"), "RANKS import gone");
ok(read("LeaderboardView.js").includes("And the Season pass?"),
    "rank and stage explained together");
ok(profile.includes("_buildRank(rank)"), "rank section kept");

// Home/Lobby season label derives from rating too
const lobby = read("LobbyView.js");
ok(lobby.includes("seasonTierState(this._season.tier"),
    "home tier derived");
ok(lobby.includes("seasonTierState(\n            season.tier, season.rating)"),
    "lobby tier derived");
console.log(`Step466Test ${n}/${n} PASS`);

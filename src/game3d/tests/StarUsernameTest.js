// ============================================================
// USERNAME STARRING - leaderboard total-won board (plan §1)
// ============================================================
//
// Strangers on the public leaderboard are "Rah***s42" (first 3
// + stars + last 3); short names fall back to first 1 + stars
// + last 1. The server applies it (RankingService) so the full
// name never crosses the wire; this suite pins the pure
// function in shared/identity/, sibling of maskUsername.
//
// Run: node src/game3d/tests/StarUsernameTest.js

import { readFileSync } from "node:fs";

import { starUsername } from "../../../shared/identity/starUsername.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

console.log("\nUSERNAME STARRING\n");

section("A. the format");

{
    check("A1 long name: first 3 + stars + last 3",
        starUsername("RahimRocks42") === "Rah***s42",
        starUsername("RahimRocks42"));

    check("A2 seven characters is already long",
        starUsername("abcdefg") === "abc***efg",
        starUsername("abcdefg"));

    check("A3 the star count is fixed - length never leaks",
        starUsername("abcdefghijklmnop") === "abc***nop" &&
        starUsername("abcdefghijklmnop").length ===
            starUsername("abcdefg").length);

    check("A4 underscores and digits star like letters",
        starUsername("cue_master99") === "cue***r99",
        starUsername("cue_master99"));
}

section("B. short names");

{
    check("B1 six characters: first 1 + stars + last 1",
        starUsername("Rahman") === "R***n", starUsername("Rahman"));

    check("B2 five characters the same",
        starUsername("Rahim") === "R***m", starUsername("Rahim"));

    check("B3 three characters (the username minimum)",
        starUsername("Rah") === "R***h", starUsername("Rah"));

    check("B4 two characters reveal only the first",
        starUsername("Al") === "A***", starUsername("Al"));

    check("B5 one character",
        starUsername("Z") === "Z***", starUsername("Z"));

    check("B6 the middle of a short name never shows",
        !starUsername("Rahman").includes("ahma"));
}

section("C. empty, non-string, whitespace");

{
    check("C1 empty and blank are empty",
        starUsername("") === "" && starUsername("   ") === "");

    check("C2 null and undefined are empty",
        starUsername(null) === "" &&
        starUsername(undefined) === "");

    check("C3 non-strings are empty, never stringified",
        starUsername(42) === "" && starUsername({}) === "" &&
        starUsername(["Rahim"]) === "");

    check("C4 padding is trimmed before starring",
        starUsername("  RahimRocks42  ") === "Rah***s42");
}

section("D. unicode graphemes");

{
    check("D1 emoji count as one character each",
        starUsername("😀😀😀😀😀😀😀") === "😀😀😀***😀😀😀",
        starUsername("😀😀😀😀😀😀😀"));

    check("D2 combining marks are never sliced off",
        starUsername("e\u0301e\u0301e\u0301e\u0301e\u0301e\u0301e\u0301") ===
            "e\u0301e\u0301e\u0301***e\u0301e\u0301e\u0301");

    check("D3 a Bangla name stars without breaking clusters",
        starUsername("রহিমউদ্দিন").includes("***") &&
        !starUsername("রহিমউদ্দিন").includes("মউদ্"),
        starUsername("রহিমউদ্দিন"));
}

section("E. idempotent, and distinct from the in-match mask");

{
    check("E1 an already-starred name is returned unchanged",
        starUsername("Rah***s42") === "Rah***s42" &&
        starUsername(starUsername("RahimRocks42")) === "Rah***s42" &&
        starUsername(starUsername("Rahim")) === "R***m");

    check("E2 starring is not masking: no ### anywhere",
        !starUsername("RahimRocks42").includes("#"));
}

section("F. applied server-side, not in the view");

{
    const ranking = readFileSync(new URL(
        "../../../server/services/RankingService.js",
        import.meta.url), "utf8");

    const view = readFileSync(new URL(
        "../ui/LeaderboardView.js", import.meta.url), "utf8");

    check("F1 RankingService stars leaderboard rows",
        /starUsername\(profile\.username\)/.test(ranking));

    check("F2 the view never stars - names arrive starred",
        !/starUsername/.test(view));
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);

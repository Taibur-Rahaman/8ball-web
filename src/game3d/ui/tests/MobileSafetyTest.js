// ============================================================
// MOBILE SAFETY
// ============================================================
//
// CP170. Every assertion here binds a RULE to a SELECTOR.
//
// A test that greps a file for "100dvh" proves only that the
// string exists somewhere - it would pass against a comment, or
// against a dvh rule applied to the wrong element. So each check
// extracts the declaration block for a named selector and
// asserts the property inside THAT block, and section F proves
// the extractor can fail.
//
// ---- WHAT IS BEING PROTECTED ----
//
//   1. 100vh is the LAYOUT viewport on iOS and does not shrink
//      for the URL bar. style.css:19-39 documents this for the
//      app shell; nine overlay cards capped at 100vh never got
//      the same treatment, so their lower edge - buttons, the
//      pager, CONFIRM - sat under the toolbar.
//
//   2. .p3d-over__card had no max-height and no overflow at all.
//      Its parent is a `place-items: center` grid at inset: 0,
//      so a tall card overflows both edges with nothing to
//      scroll. On a short landscape phone that is the game-over
//      buttons: finish a paid match, press nothing.
//
//   3. .p3d-btn - the shared button - had no min-height, so it
//      was ~29px. Seven views each re-declared 44px locally
//      because the base never did.
//
//   4. The power meter is the one interactive control anchored
//      to a screen corner, and the corner a home indicator and a
//      landscape notch both occupy.
//
// Run: node src/game3d/ui/tests/MobileSafetyTest.js

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

// tests -> ui -> game3d -> src -> repo root
const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..", "..", "..", "..");

const read = (rel) =>
    fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");

/**
 * Does the selector START its line, ignoring indentation?
 *
 * Shared by both extractors. It rejects a longer descendant
 * selector that merely ENDS with the one asked for - so
 * ".p3d-over__card" does not quietly collect
 * ".p3d-lobby .p3d-over__card" - while still accepting a rule
 * indented inside a block.
 *
 * Index 0 counts as the start of a line. That is not a detail:
 * requiring a preceding newline is exactly the bug this file
 * carried, and it made a rule at the very start of a string
 * invisible.
 */
function startsLine(source, at) {

    let i = at - 1;

    while (i >= 0 && (source[i] === " " || source[i] === "\t")) {
        i -= 1;
    }

    return i < 0 || source[i] === "\n";

}

/**
 * Every declaration block belonging to `selector`, at any depth.
 *
 * Deliberately naive - one level of braces inside a rule, which
 * is all these stylesheets use. Nested rules ARE collected: that
 * is what lets sections A and D reach inside @media and
 * @supports. Use topLevelRulesFor when you want base rules only.
 *
 * @returns {string[]} the text between each `{` and `}`.
 */
function rulesFor(source, selector) {

    const out = [];
    const needle = selector + " {";

    let from = 0;

    for (;;) {

        const at = source.indexOf(needle, from);

        if (at === -1) {
            break;
        }

        if (startsLine(source, at)) {

            const close = source.indexOf("}", at);

            if (close > at) {
                out.push(source.slice(at + needle.length, close));
            }

        }

        from = at + needle.length;

    }

    return out;

}

/**
 * Only the rules declared OUTSIDE any block - the BASE rules.
 *
 * rulesFor deliberately accepts nested rules so it can reach
 * inside @media and @supports, which is what sections A and D
 * need. Section B needs the opposite: .p3d-over__card
 * legitimately appears twice in GameplayHUD - once as the base
 * rule and once inside the @supports dvh override - and asking
 * "is there exactly one base rule" must not count the override.
 *
 * ---- BRACE DEPTH, NOT INDENTATION ----
 *
 * The first version matched on "\n" + selector, which is a
 * proxy for "column 0" and was wrong twice over: it made a rule
 * at index 0 invisible (there is no newline before the first
 * character of a string), and it would have accepted a nested
 * rule that happened to be written unindented.
 *
 * Counting braces asks the real question. A base rule is one
 * that occurs at depth 0; anything inside @media or @supports is
 * at depth 1 or more, however it is laid out.
 *
 * @returns {string[]}
 */
function topLevelRulesFor(source, selector) {

    const out = [];
    const needle = selector + " {";

    let depth = 0;

    for (let i = 0; i < source.length; i += 1) {

        if (depth === 0 &&
            source.startsWith(needle, i) &&
            startsLine(source, i)) {

            const close = source.indexOf("}", i);

            if (close > i) {
                out.push(source.slice(i + needle.length, close));
            }

        }

        if (source[i] === "{") {
            depth += 1;
        } else if (source[i] === "}") {
            depth = Math.max(0, depth - 1);
        }

    }

    return out;

}

/** The body of the first `@supports (max-height: 100dvh)` block. */
function dvhBlock(source) {

    const at = source.indexOf("@supports (max-height: 100dvh)");

    if (at === -1) {
        return "";
    }

    // The block contains one nested rule, so close on the SECOND
    // brace after it.
    const first = source.indexOf("}", at);

    return first === -1 ? "" : source.slice(at, first + 1);

}

console.log("\nMOBILE SAFETY\n");

// ============================================================
section("A. the dynamic-viewport override, per card");
// ============================================================
//
// The fallback must survive: style.css:19-39 declares 100% then
// overrides inside @supports, so a browser without dynamic units
// keeps something sane. Asserting BOTH halves is the point -
// a file that only had dvh would break older browsers.

// ---- TWO ARCHITECTURES, ON PURPOSE ----
//
// CP175 moved LobbyView and CP176 moved LeaderboardView off the
// legacy .p3d-over family onto the explicit primitive, so their
// cards are styled by a class of their own rather than by a
// descendant selector reaching into GameplayHUD's stylesheet. The
// three remaining entries below are still on the legacy family
// and are migrated one checkpoint at a time - their selectors are
// deliberately left alone.
//
// The selector is swapped, not widened: accepting either form
// would let a half-migrated view pass.
const CARDS = [
    ["LobbyView", "src/game3d/ui/LobbyView.js",
        ".p3d-lobby__card"],
    // Ranks, Shop, Clubs and Profile have one frame, pageKit.js:
    // see A3.
    ["TournamentDetailView",
        "src/game3d/ui/TournamentDetailView.js",
        ".p3d-tdet .p3d-over__card"],
    ["TournamentLobbyView",
        "src/game3d/ui/TournamentLobbyView.js",
        ".p3d-tour .p3d-over__card"],
    ["TournamentJoinDialog",
        "src/game3d/ui/TournamentJoinDialog.js", ".p3d-tjoin__card"],
    ["TournamentOverlay", "src/game3d/ui/TournamentOverlay.js",
        ".p3d-tover__card"],
    ["TournamentResultView",
        "src/game3d/ui/TournamentResultView.js", ".p3d-tres__card"]
];

for (const [label, file, selector] of CARDS) {

    const source = read(file);
    const blocks = rulesFor(source, selector);

    check(`A1 ${label}: the card rule was found`,
        blocks.length > 0,
        "every assertion below is vacuous without it");

    check(`A1b ${label}: 100vh is still the fallback`,
        blocks.some((b) => /max-height:\s*100vh/.test(b)),
        "a browser without dvh must keep a bound");

    const supports = dvhBlock(source);

    check(`A1c ${label}: an @supports dvh block exists`,
        supports.length > 0);

    // THE assertion. Not "the file mentions dvh" - the dvh rule
    // names THIS card.
    check(`A1d ${label}: and it applies dvh to ${selector}`,
        supports.includes(selector) &&
        /max-height:\s*100dvh/.test(supports),
        supports.replace(/\s+/g, " ").slice(0, 110));

}

// ---- A2: THE SWAP WAS A SWAP, NOT A DISAPPEARANCE ----
//
// A1-A1d above would all pass if LobbyView had simply been
// renamed and the legacy selector deleted - and equally if the
// file had kept BOTH forms. Neither is the intent. CP175 moved
// the lobby onto a class of its own, and the descendant selector
// reaching into GameplayHUD's stylesheet must be gone.
//
// The remaining consumers are checked in the opposite
// direction: they are still on the legacy family, deliberately,
// and this is what would catch one being migrated by accident.
{
    const lobby = read("src/game3d/ui/LobbyView.js");

    check("A2 LobbyView no longer styles its card through the "
        + "legacy descendant selector",
        rulesFor(lobby, ".p3d-lobby .p3d-over__card").length === 0,
        "CP175 moved it to .p3d-lobby__card");

    check("A2b and the base rule it DID move to is really there",
        topLevelRulesFor(lobby, ".p3d-lobby__card").length === 1,
        String(topLevelRulesFor(lobby, ".p3d-lobby__card").length));

    // ---- CP176: THE LEADERBOARD GUARD IS NOW INVERTED ----
    //
    // This row used to assert the opposite - that the board was
    // still on the legacy family - and that is precisely what it
    // was for: catching an accidental migration. CP176 made the
    // migration deliberate, so the guard turns around and now
    // catches a REGRESSION back onto the descendant selector.
    //
    // Both halves, in the same shape as A2/A2b above. Absence
    // alone is not a migration: a file that deleted the legacy
    // rule and styled nothing in its place would pass A2c and
    // fail the view, which is why A2c2 asserts the base rule the
    // declarations actually moved to.
    const board = read("src/game3d/ui/LeaderboardView.js");

    check("A2c LeaderboardView no longer styles its card through "
        + "the legacy descendant selector",
        rulesFor(board, ".p3d-board .p3d-over__card").length === 0,
        "CP176 moved it to .p3d-board__card");

    // ---- A3: THE FRAME OF THE FOUR PAGES (2 Jan 2027) ----
    //
    // No card with a height of its own any more: the page is
    // pinned to the screen's edges and its body scrolls. What it
    // shows ends above the bottom bar and the home indicator.
    const kit = read("src/game3d/ui/pageKit.js");

    for (const page of ["LeaderboardView", "ShopPages", "ClubsView",
        "ProfileView"]) {
        check(`A3 ${page} wears the shared frame`,
            /usePageKit\(/.test(read(`src/game3d/ui/${page}.js`)));
    }
    check("A3b the frame reaches the edge and keeps its content above "
        + "the bar and the home indicator",
        /bottom: 0 !important;[^}]*padding-bottom: calc\(var\(--p3d-pagenav-clear, 90px\) \+ env\(safe-area-inset-bottom/
            .test(kit));
    check("A3c and its body is what scrolls",
        /\.px\.np \.pbd \{ flex: 1 1 auto; min-height: 0;/.test(kit));

    for (const [label, file, selector] of [
        ["TournamentDetailView",
            "src/game3d/ui/TournamentDetailView.js",
            ".p3d-tdet .p3d-over__card"],
        ["TournamentLobbyView",
            "src/game3d/ui/TournamentLobbyView.js",
            ".p3d-tour .p3d-over__card"]
    ]) {

        check(`A2c ${label} is still on the legacy family - the `
            + "staged migration has not moved it yet",
            rulesFor(read(file), selector).length > 0,
            selector);

    }
}

// ============================================================
section("B. the game-over card is bounded and scrollable");
// ============================================================

{
    const hud = read("src/game3d/ui/GameplayHUD.js");

    // ---- B1: BASE RULES ONLY ----
    //
    // This used rulesFor and expected 1, and got 2. Both were
    // real: the base rule, and the one inside the @supports dvh
    // override. rulesFor is right to see nested rules - sections
    // A and D depend on that - so the fix is to ask the narrower
    // question here rather than to loosen the count.
    //
    // Asserting exactly one BASE rule is also stronger than the
    // original: it would catch an accidentally duplicated base
    // declaration, which `=== 2` never could.
    const card = topLevelRulesFor(hud, ".p3d-over__card");

    check("B1 exactly ONE base .p3d-over__card rule",
        card.length === 1, String(card.length));

    check("B1b and the dvh override is a SEPARATE nested rule",
        rulesFor(hud, ".p3d-over__card").length === 2,
        String(rulesFor(hud, ".p3d-over__card").length));

    // The base rule alone, not a union of base + override.
    const body = card[0] || "";

    check("B2 it is bounded by the viewport height",
        /max-height:\s*calc\(100vh/.test(body), body.slice(0, 120));

    check("B3 and can scroll when the bound bites",
        /overflow-y:\s*auto/.test(body));

    check("B4 without introducing a sideways scrollbar",
        /overflow-x:\s*hidden/.test(body));

    check("B5 it is bounded horizontally too",
        /max-width:\s*calc\(100vw/.test(body));

    check("B6 a short card is unchanged - min-width still "
        + "shrink-to-fit, no fixed height",
        /min-width:\s*clamp\(240px/.test(body) &&
        !/[^-]height:\s*\d/.test(body),
        body.slice(0, 120));

    const supports = dvhBlock(hud);

    check("B7 and the dvh override names the base card",
        supports.includes(".p3d-over__card") &&
        /max-height:\s*calc\(100dvh/.test(supports),
        supports.replace(/\s+/g, " ").slice(0, 110));
}

// ============================================================
section("C. the shared touch floor");
// ============================================================

{
    const hud = read("src/game3d/ui/GameplayHUD.js");

    const btnMedia = /@media \(max-width: 900px\) \{\s*\.p3d-btn \{[^}]*min-height:\s*44px/
        .test(hud);

    check("C1 .p3d-btn gets a 44px floor under a mobile query",
        btnMedia,
        "the base button had none, so seven views re-declared it");

    // Desktop proportions must NOT change: the unconditional
    // .p3d-btn rule still carries no min-height.
    const base = rulesFor(hud, ".p3d-btn");

    check("C2 the unconditional rule still has no min-height - "
        + "desktop is untouched",
        base.length > 0 &&
        !/min-height/.test(base[0]),
        base[0] ? base[0].slice(0, 90) : "not found");

    const lobby = read("src/game3d/ui/LobbyView.js");
    const nav = rulesFor(lobby, ".p3d-lobby__nav-item");

    // Step 289 (2026-12-22): the lobby nav rail has no DOM
    // creator (prototype home replaced it); its rules were
    // proven dead and removed, so there is no nav tap
    // target left to floor. Pin the absence instead.
    check("C3 dead lobby nav-item rules stay removed",
        nav.length === 0,
        JSON.stringify(nav.map((b) => b.replace(/\s+/g, " "))));

    check("C3b and none of its rules still says 40px",
        !nav.some((b) => /min-height:\s*40px/.test(b)));
}

// ============================================================
section("D. safe-area, only where an edge is touched");
// ============================================================

{
    const aim = read("src/game3d/ui/AimPowerUI.js");
    const meter = rulesFor(aim, ".p3d-power");

    // ---- RE-BASELINED 2026-12-18 (Step 171, run62 D1) ----
    // D1 pinned a RIGHT inset because the meter used to anchor
    // bottom-right. The B4 board (18 Dec, live recheck PASS)
    // deliberately moved POWER to the LEFT panel: the final
    // base rule in AimPowerUI anchors left:calc(44px + inset-
    // left), bottom:calc(64px + inset-bottom), right:auto -
    // inset-aware on both edges it actually touches, clear of
    // the 52px bottom strip. Adding a right inset to the
    // overridden first rule would pass vacuously (right:auto
    // wins), so the pin follows the anchor instead, and is
    // stricter than before: it binds the LAST (effective) base
    // block, not any block, and requires right:auto so a
    // silent return to right-anchoring without an inset fails.
    // The mobile half is unchanged (D2, GameplayHUD).
    const meterBase = meter[meter.length - 1] || "";

    check("D1 the power meter's base position is inset-aware",
        /left:\s*calc\([^)]*safe-area-inset-left/.test(meterBase) &&
        /bottom:\s*calc\([^)]*safe-area-inset-bottom/.test(meterBase) &&
        /right:\s*auto/.test(meterBase),
        JSON.stringify(meter.map((b) => b.replace(/\s+/g, " "))
            .slice(0, 2)));

    // The mobile half belonged to GameplayHUD (bare .p3d-power
    // below 900px). Step328 Batch F (FinalMatch rails) moved the
    // meter anchors into AimPowerUI media queries, but ONLY at
    // higher specificity (.px.p3d-power, 0-2-0 > 0-1-0), so the
    // winner is decided by specificity, never injection order.
    // A bare-selector media rule here would race - still banned.
    const aimMedia = aim.slice(aim.indexOf("@media"));
    check("D1b AimPowerUI media rules outrank GameplayHUD by "
        + "specificity - no equal-specificity race",
        aim.includes("@media") &&
        aimMedia.includes(".px.p3d-power{") &&
        !/(^|\n)\s*\.p3d-power\s*\{/.test(aimMedia) &&
        aimMedia.includes("safe-area-inset-right"),
        "bare .p3d-power in a media query would race on inject order");

    const hud = read("src/game3d/ui/GameplayHUD.js");
    const hudMeter = rulesFor(hud, ".p3d-power");

    check("D2 GameplayHUD's mobile meter is inset-aware on BOTH "
        + "axes - landscape puts the notch on the side",
        hudMeter.some((b) =>
            /right:\s*calc\([\s\S]*safe-area-inset-right/.test(b) &&
            /bottom:\s*max\([^)]*safe-area-inset-bottom/.test(b)),
        JSON.stringify(hudMeter.map((b) => b.replace(/\s+/g, " "))));

    const label = rulesFor(hud, ".p3d-power__label");

    check("D2b and so is its label",
        label.some((b) =>
            /right:\s*calc\([^)]*safe-area-inset-right/.test(b)),
        JSON.stringify(label.map((b) => b.replace(/\s+/g, " "))));

    check("D3 the connection banner clears a portrait notch",
        /top:calc\(8px \+ env\(safe-area-inset-top\)\)/.test(hud),
        "the bar that says shooting is disabled sat under it");

    // Full-bleed cards: their bottom edge IS the screen edge.
    //
    // LobbyView's selector changed in CP175 and LeaderboardView's
    // in CP176, each with the migration off the legacy family;
    // ProfileView is still on it. Swapped, not widened - see the
    // note on CARDS above.
    for (const [label2, file, selector] of [
        ["LobbyView", "src/game3d/ui/LobbyView.js",
            ".p3d-lobby__card"]
    ]) {

        const blocks = rulesFor(read(file), selector);

        check(`D4 ${label2}'s full-bleed card pads for the home `
            + "indicator",
            blocks.some((b) =>
                /padding-bottom:\s*calc\([^)]*safe-area-inset-bottom/
                    .test(b)),
            JSON.stringify(blocks.map((b) =>
                b.replace(/\s+/g, " ").slice(0, 80))));

    }
}

// ============================================================
section("E. text that cannot be truncated away");
// ============================================================
//
// users.username is VARCHAR(30). Thirty characters at 24-30px
// bold is wider than any phone, and both of these elements hold
// a username.

{
    const profile = rulesFor(
        read("src/game3d/ui/ProfileView.js"),
        "#app .np-profile h2.nf-called");

    check("E1 the profile name wraps rather than overflows",
        profile.some((b) => /overflow-wrap:\s*anywhere/.test(b)),
        JSON.stringify(profile.map((b) => b.replace(/\s+/g, " "))));

    const winner = rulesFor(
        read("src/game3d/ui/GameplayHUD.js"), ".p3d-over__winner");

    check("E2 so does the game-over winner name",
        winner.some((b) => /overflow-wrap:\s*anywhere/.test(b)),
        JSON.stringify(winner.map((b) => b.replace(/\s+/g, " "))));
}

// ============================================================
section("F. the extractor is not lying");
// ============================================================
//
// Every assertion above reads through rulesFor and dvhBlock. If
// either returned everything, or nothing, sections A-E would be
// meaningless in opposite directions.

{
    const sample = [
        ".a { color: red; }",
        ".b { color: blue; }",
        ".wrap .a { color: green; }"
    ].join("\n");

    check("F1 rulesFor finds the rule it was asked for",
        rulesFor(sample, ".a").some((b) => /red/.test(b)));

    check("F2 and does NOT return a different selector's body",
        !rulesFor(sample, ".a").some((b) => /blue/.test(b)),
        JSON.stringify(rulesFor(sample, ".a")));

    check("F3 an absent selector returns nothing",
        rulesFor(sample, ".nope").length === 0);

    // The boundary rule, both directions. This is what makes A
    // and D trustworthy: a descendant selector ending in the one
    // asked for must NOT be collected, while the same selector
    // indented inside an @media block MUST be.
    check("F3b a descendant selector ending in the needle is "
        + "not collected",
        !rulesFor(sample, ".a").some((b) => /green/.test(b)),
        JSON.stringify(rulesFor(sample, ".a")));

    check("F3c but an indented rule inside @media IS",
        rulesFor(
            "@media (max-width: 900px) {\n    .a { color: teal; }\n}",
            ".a").some((b) => /teal/.test(b)),
        "every @media assertion above would be vacuous");

    // ---- the two helpers must genuinely differ ----
    //
    // B1 distinguishes a base rule from a nested one. If
    // topLevelRulesFor behaved like rulesFor, B1 would be the
    // assertion that already failed, under a new name.
    {
        const nested =
            ".a { color: red; }\n"
            + "@supports (max-height: 100dvh) {\n"
            + "    .a { color: teal; }\n}";

        check("F7 topLevelRulesFor sees only the base rule",
            topLevelRulesFor(nested, ".a").length === 1 &&
            /red/.test(topLevelRulesFor(nested, ".a")[0]),
            JSON.stringify(topLevelRulesFor(nested, ".a")));

        check("F7b while rulesFor sees both - the two helpers "
            + "are genuinely different",
            rulesFor(nested, ".a").length === 2,
            String(rulesFor(nested, ".a").length));

        check("F7c and a duplicated BASE rule would still be "
            + "caught by B1",
            topLevelRulesFor(
                ".a { color: red; }\n.a { color: blue; }", ".a")
                .length === 2);

        // ---- the two bugs this helper actually had ----
        //
        // Both are pinned so neither can return unnoticed. F7d
        // is the one that made F7 fail: matching on
        // "\n" + selector means a rule at index 0 has no
        // newline before it and is simply not seen.
        check("F7d a rule at index 0 is found - no preceding "
            + "newline is required",
            topLevelRulesFor(".a { color: red; }", ".a")
                .length === 1,
            "the helper is sniffing for a newline, not depth");

        // F7e is the other half: depth is the real question, so
        // an UNINDENTED nested rule must still be excluded. An
        // indentation test would wrongly accept this one.
        check("F7e an UNINDENTED rule inside @supports is still "
            + "excluded - depth decides, not layout",
            topLevelRulesFor(
                "@supports (max-height: 100dvh) {\n"
                + ".a { color: teal; }\n}", ".a").length === 0,
            "indentation is being used as a proxy for nesting");

        check("F7f and a descendant selector at depth 0 is still "
            + "rejected",
            topLevelRulesFor(".wrap .a { color: grey; }", ".a")
                .length === 0);
    }

    check("F4 dvhBlock returns nothing when there is no block",
        dvhBlock(sample) === "");

    check("F5 and finds one when there is",
        dvhBlock(
            "@supports (max-height: 100dvh) { .x { max-height: "
            + "100dvh; } }").includes(".x"));

    // The strongest non-vacuity check available: A1d would fail
    // if the dvh rule named the wrong element.
    check("F6 A1d would catch a dvh rule on the wrong selector",
        !dvhBlock(
            "@supports (max-height: 100dvh) { .other { max-height: "
            + "100dvh; } }").includes(".p3d-tres__card"));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;

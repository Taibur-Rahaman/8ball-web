// ============================================================
// WAVE 26 ROUND 2 GROUP A: home visual batch
// Run: node src/game3d/ui/tests/Wave26Round2GroupATest.js
//
// Pins the 2026-12-17 live-QA fixes: hero title margin,
// league empty wrap + prize line, wallet buy-coins fit,
// clubs compose safe-area, portrait dock grid, collect
// spin on the server-reported ready state, event empty
// copy. Geometry itself is verified by headless
// screenshots (wave26-round2-qa-a); these checks pin the
// DOM/CSS contract those screenshots rely on.
// ============================================================

import { readFileSync } from "node:fs";
import {
    buildProtoHome, leaguePrizeLabel, rewardCollectState
} from "../HomeView.js";
import { makeDocument, allText, findByClass }
    from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

const read = (rel) => readFileSync(
    new URL(rel, import.meta.url), "utf8");
const protoTheme = read("../protoTheme.js");
const homeView = read("../HomeView.js");
const clubsView = read("../ClubsView.js");
const walletPanel = read("../WalletPanel.js");

console.log("\nWAVE 26 ROUND 2 GROUP A\n");

// ---- #3 hero title / centre column margins ----
check("A1 heading UA margins reset (hero title vs CTA)",
    protoTheme.includes(".px h1,.px h2,.px h3{margin:0}"));
check("A2 hero glass wraps inside the hero",
    protoTheme.includes(".px .hero .glass{flex-wrap:wrap") &&
    protoTheme.includes(".px .hero .tl{max-width:"));

// ---- #4/#19 tile + league empty wrap, event copy ----
check("B1 tile words wrap instead of ellipsising",
    protoTheme.includes(
        ".px .tile .h,.px .tile .t{white-space:normal;"));
check("B2 week caption wraps in full (Final Home)",
    homeView.includes(".fh .fh-caption{") &&
    homeView.includes('"fh-caption"'));
check("B3 promo sub is honest shop copy, not a dash",
    homeView.includes(
        '"Equip a cue that fits your game"'));

// ---- #13 league prize from the server reward ----
check("C1 prize label is the server reward verbatim",
    leaguePrizeLabel({ name: "League Medal", top: 3,
        minMatches: 5 }) ===
        "Top 3: League Medal · 5+ matches");
check("C2 no reward name -> no invented prize",
    leaguePrizeLabel(null) === null &&
    leaguePrizeLabel({ top: 3 }) === null &&
    leaguePrizeLabel({ name: "  " }) === null);
check("C3 partial reward still renders its real parts",
    leaguePrizeLabel({ name: "League Medal" }) ===
        "League Medal");

// ---- DOM behaviour: prize row, collect spin, event ----
const doc = makeDocument();
const home = buildProtoHome(doc, {
    icons: {},
    venues: [{ id: "london", name: "London", short: "London",
        entryText: "1", winText: "1.8", artSvg: "" }],
    actions: {}
});
check("D1 prize row hidden until a reward is reported",
    home.refs.leaguePrizeRowEl.style.display === "none");
home.update({
    league: { division: "#2 this week",
        resetText: "Resets in 3d left", rows: [],
        emptyText: "No league entries yet this week",
        reward: { name: "League Medal", top: 3,
            minMatches: 5 } },
    collect: { label: "Collect", sub: "Daily spin",
        state: rewardCollectState(
            { claimedToday: false }).state },
    eventSub: "—"
});
check("D2 prize row shows Top 3 League Medal",
    home.refs.leaguePrizeRowEl.style.display === "" &&
    home.refs.leaguePrizeEl.textContent ===
        "Top 3: League Medal · 5+ matches",
    home.refs.leaguePrizeEl.textContent);
check("D3 empty league caption kept whole in the DOM",
    allText(home.element).includes(
        "No league entries yet this week"));
check("D4 collect spins only when ready",
    home.refs.collectWrapEl.className.includes(
        "px-collect-ready"));
home.update({ collect: { label: "Claimed",
    sub: "Daily spin", state: "claimed" } });
check("D5 claimed collect does not spin",
    !home.refs.collectWrapEl.className.includes(
        "px-collect-ready"));
home.update({ collect: { label: "Collect",
    sub: "Daily spin", state: "unknown" } });
check("D6 unknown collect does not claim readiness",
    !home.refs.collectWrapEl.className.includes(
        "px-collect-ready"));
check("D7 promo dash keeps honest shop copy",
    home.refs.eventSubEl.textContent ===
        "Equip a cue that fits your game");
home.update({ eventSub: "Starts Friday" });
check("D8 real promo sub passes through",
    home.refs.eventSubEl.textContent === "Starts Friday");
check("D9 spin animation respects reduced motion",
    protoTheme.includes("@keyframes px-collect-spin") &&
    protoTheme.includes(
        ".px .colw.px-collect-ready>.px-ic{animation:none}"));

// ---- #5 wallet buy-coins fit ----
check("E1 buy-coins button carries its fit class",
    walletPanel.includes('"b w off p3d-wallet__buy-coins"') &&
    walletPanel.includes(".px .b.p3d-wallet__buy-coins"));

// ---- #6 clubs compose safe-area ----
check("F1 compose row is sticky with safe-area padding",
    clubsView.includes("p3d-clubs__compose") &&
    clubsView.includes("position:sticky") &&
    clubsView.includes("env(safe-area-inset-bottom"));
check("F2 compose input is root-em height",
    clubsView.includes("height:2.86em"));

// ---- #7 portrait dock grid + dock chat bar box ----
check("G1 portrait dock is a 4-column grid",
    protoTheme.includes(".px.P .dock{display:grid;") &&
    protoTheme.includes(
        "grid-template-columns:repeat(4,minmax(0,1fr))"));
check("G2 chat bar box is root-em, not font-inflated",
    homeView.includes("font:600 1em/1.25 var(--fb)") &&
    !homeView.includes("font:600 1.25em/1.25 var(--fb)"));
check("G3 Final tab bar raised PLAY present",
    homeView.includes(".fh .fh-tab-play{") &&
    findByClass(home.element, "fh-tab-play").length === 1);

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);

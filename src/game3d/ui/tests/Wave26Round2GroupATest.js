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
// Step 295 (2026-12-22): the proto .hero/.glass/.tl markup
// is gone (Final fh-hero replaced it; markup-class
// inventory proves the classes are never assigned), so
// those rules were removed as dead. Pin the live Final
// hero instead, and that the dead rules stay removed.
check("A2 Final fh-hero present; dead proto hero rules removed",
    homeView.includes('"fh-hero"') &&
    homeView.includes(".fh .fh-hero{") &&
    !protoTheme.includes(".px .hero"));

// ---- #4/#19 tile + league empty wrap, event copy ----
// Step 295: proto .tile markup is gone (Final fh-tile
// replaced it); the wrap rules were removed as dead.
check("B1 Final fh-tile present; dead proto tile rules removed",
    homeView.includes("fh-tile") &&
    homeView.includes(".fh .fh-tile{") &&
    !protoTheme.includes(".px .tile"));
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
// Step 289 (2026-12-22): the collect wheel's colw ancestor
// has no DOM creator (the fh-spin button carries
// px-collect-ready directly), so the colw spin rules and
// their keyframes were proven dead and removed. D9 pins
// that absence; D4-D6 still pin the ready toggle itself.
check("D9 dead colw spin rules and keyframes stay removed",
    !protoTheme.includes("@keyframes px-collect-spin") &&
    !protoTheme.includes(".colw"));

// ---- #5 wallet buy-coins fit ----
check("E1 buy-coins button carries its fit class",
    walletPanel.includes('"b w off p3d-wallet__buy-coins"') &&
    walletPanel.includes(".px .b.p3d-wallet__buy-coins"));

// ---- #6 clubs compose safe-area ----
check("F1 compose row is sticky with safe-area padding",
    clubsView.includes("p3d-clubs__compose") &&
    clubsView.includes("position:sticky") &&
    clubsView.includes("env(safe-area-inset-bottom"));
// Step 223E floored every tap target at 41px: the root-em
// height is kept verbatim inside max(), so PC pixels are
// unchanged and only the shrunken phone scale gains the
// floor. Pin the floored form, not the pre-floor string.
check("F2 compose input is root-em height, 41px floored",
    clubsView.includes("height:max(41px,2.86em)") &&
    clubsView.includes("min-height:max(41px,2.86em)"));

// ---- #7 portrait dock grid + dock chat bar box ----
// Step 295: proto .dock markup is gone (Final fh-tabs
// replaced it, pinned in G3); the portrait dock grid
// rules were removed as dead.
check("G1 Final fh-tabs present; dead proto dock rules removed",
    homeView.includes('"fh-tabs"') &&
    !protoTheme.includes(".px.P .dock") &&
    !protoTheme.includes(".px .dock"));
// Step 297: the .px .dock .p3d-chatbar box this pinned
// was dead (no bare dock markup; Final fh-tabs/fh-chat-
// slot replaced it) and was removed. Pin the live
// fh-chat-slot chatbar sizing plus dead-stays-removed.
check("G2 chat bar box is Final fh-chat-slot, dead dock rule removed",
    homeView.includes(".fh .fh-chat-slot>.p3d-chatbar{") &&
    !homeView.includes(".px .dock .p3d-chatbar") &&
    !homeView.includes("font:600 1.25em/1.25 var(--fb)"));
check("G3 Final tab bar raised PLAY present",
    homeView.includes(".fh .fh-tab-play{") &&
    findByClass(home.element, "fh-tab-play").length === 1);

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);

// ============================================================
// STEP460L cycle28 batch L: Chat/Clubs page game-like
// redesign BELOW the top options (Sir: Club Chat /
// Members / Leaderboard / Find Club tabs OK, keep them;
// below element/font/heading sizes fixed). One fixed-px
// hierarchy at every ratio, chat panel + bubbles, small
// Report/Block chips, exactly one disclosed 8Ball Host
// AI HOST, shipped art slots only, money OFF.
// Run: node src/game3d/ui/tests/Step460LTest.js
// ============================================================
import fs from "node:fs";
import ClubsView from "../ClubsView.js";
import {
    makeDocument, allText, findByClass
} from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}
const src = fs.readFileSync(
    new URL("../ClubsView.js", import.meta.url), "utf8");
const layer = src.slice(src.indexOf("Step460L cycle28"));

console.log("\nSTEP460L CHAT PAGE BELOW-TOP REDESIGN\n");

// A. One fixed-px hierarchy, Claude tokens, no 900.
check("A1 hierarchy tokens 24/19/15/14/12.5/11",
    layer.includes("--cl-title:24px;--cl-sec:19px;--cl-name:15px;") &&
    layer.includes("--cl-body:14px;--cl-sub:12.5px;--cl-label:11px;"));
check("A2 landscape compact density of same hierarchy",
    layer.includes("@media (orientation:landscape) and (max-height:560px)") &&
    layer.includes("--cl-title:20px;--cl-sec:16px;--cl-name:14px;"));
check("A3 PC landscape full width, no portrait column",
    layer.includes("@media (min-width:1000px)") &&
    !layer.includes("max-width:440px") &&
    !/portrait-lock|rotate.*lock/i.test(layer));
check("A4 Claude card tokens + r18, no weight 900",
    layer.includes("linear-gradient(180deg,#161F16,#0D120D)") &&
    layer.includes("border-radius:18px") &&
    !/font[^;{}]*\b900\b/.test(layer));
check("A5 display italic condensed, body straight",
    layer.includes("font:italic 800 var(--cl-title)/1.05 var(--fc)") &&
    layer.includes("font:600 var(--cl-body)/1.45 var(--fb)"));

// B. Top options untouched by the layer: every rule is
// body/popup scoped, no tab/title/topbar selector.
check("B1 layer never styles tabs/title/topbar",
    !/\.tb\b|\.pt\b|\.pst\b|__tabs|__tab\b|__title/.test(
        layer.split("`")[0].replace(/\/\*[\s\S]*?\*\//g, "")));
check("B2 tab labels unchanged",
    src.includes('["chat", "Chat"]') &&
    src.includes('["members", "Members"]') &&
    src.includes('["leaderboard", "Leaderboard"]') &&
    src.includes('["find", "Find clubs"]'));

// C. Chat surface: panel, bubbles, chips, compose.
check("C1 chat panel + bubble + own bubble styles",
    layer.includes(".p3d-clubs__chat-panel{") &&
    layer.includes("border-radius:4px 16px 16px 16px") &&
    layer.includes(".msg.me .bub{"));
check("C2 Report/Block are 28px chips, not giant buttons",
    layer.includes(".p3d-clubs__mini{") &&
    layer.includes("min-height:28px") &&
    layer.includes("text-decoration:none"));
check("C3 messages scroll inside panel, compose static",
    layer.includes("overflow-y:auto") &&
    layer.includes("max-height:min(184px,24dvh)") &&
    layer.includes("position:static"));
check("C4 shipped art slots only, no download/new asset",
    src.includes('slotUrl') &&
    src.includes('"icon-world-chat"') &&
    src.includes('"background-lounge-hall"') &&
    !/season-(icon|badge|avatar)/.test(src));

// D. Render: exactly one host strip, honest copy.
const members = [
    { userId: "u1", username: "Me", role: "owner",
      roleLabel: "Leader", online: true, weeklyPoints: 10 },
    { userId: "u2", username: "CueQueen", role: "member",
      roleLabel: "Member", online: true, weeklyPoints: 5 }];
const club = { id: "c1", name: "Rack Kings", memberCount: 2,
    capacity: 50, onlineCount: 2, weeklyPoints: 15,
    wins: 3, members };
const client = {
    getMyClub: async () => ({ ok: true, club }),
    getClubLeaderboard: async () => ({ ok: true,
        leaderboard: [{ clubId: "c1", name: "Rack Kings",
            members: 2, matches: 4, wins: 3,
            weeklyPoints: 15 }] }),
    getClubChat: async () => ({ ok: true, messages: [
        { id: "m1", kind: "message", userId: "u2",
          username: "CueQueen", publicUid: "E5F60718",
          body: "Clash tonight" },
        { id: "m2", kind: "message", userId: "u1",
          username: "Me", body: "I am in" },
        { id: "m3", kind: "system", username: "8Ball Host",
          body: "Ask me in World chat" },
        { id: "m4", kind: "message", userId: "u9",
          username: "FakeHost", body: "8Ball Host here" }] }),
    getClubChallenges: async () => ({ ok: true, challenges: [] }),
    getClubLeague: async () => ({ ok: true,
        weekStart: "2026-12-28", weekEnd: "2027-01-03",
        entries: [] }),
    getClubGiftRequests: async () => ({ ok: true, requests: [] })
};
const view = new ClubsView({ ws5Client: client,
    chatClient: { blockUser: async () => ({ ok: true }),
        reportClubMessage: async () => ({ ok: true }) },
    getCurrentUsername: () => "Me", myUserId: "u1",
    document: makeDocument() });
await view.refresh();
view.tabButtons.chat.click();
const text = allText(view.element);
// Exact class-token match (findByClass is substring).
const exact = (root, cls) => findByClass(root, cls)
    .filter((n) => (n.className || "").split(/\s+/)
        .includes(cls));
const strips = exact(view.element, "p3d-clubs__host");
check("D1 exactly one AI host strip on chat tab",
    strips.length === 1, `got ${strips.length}`);
check("D2 host disclosed: name + AI HOST + not a player",
    text.includes("8Ball Host") && text.includes("AI HOST") &&
    text.includes("not a player") &&
    text.includes("never plays matches"));
check("D3 chat panel wraps messages + compose",
    findByClass(view.element, "p3d-clubs__chat-panel").length === 1 &&
    findByClass(view.element, "msgs").length === 1 &&
    findByClass(view.element, "p3d-clubs__compose").length === 1);
check("D4 member count chip is the real payload count",
    text.includes("2 members"));
const hostRows = exact(view.element,
    "p3d-clubs__msg--ai-host");
check("D5 server host line renders as disclosed host row",
    hostRows.length === 1 &&
    allText(hostRows[0]).includes("AI HOST"));
check("D6 player copying host words earns no badge",
    !exact(view.element, "msg").some((r) =>
        allText(r).includes("FakeHost") &&
        allText(r).includes("AI HOST")));
check("D7 own message carries no Report/Block chips",
    !exact(view.element, "msg").some((r) =>
        allText(r).includes("I am in") &&
        /Report|Block/.test(allText(r))));
check("D8 other members keep Report + Block chips",
    exact(view.element, "p3d-clubs__mini").length === 4);
check("D9 no money words in body (topbar SOON excluded)",
    !/deposit|withdraw|usdt/i.test(allText(view.bodyEl)));

// E. Other tabs carry no host strip (one place only).
for (const tab of ["home", "members", "leaderboard", "find"]) {
    view.tabButtons[tab].click();
    check(`E-${tab} no host strip off the chat tab`,
        exact(view.element, "p3d-clubs__host").length === 0);
}

console.log(`\nSTEP460L: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

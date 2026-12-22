// Step 249 (backlog A6 / 223a #2, tab row untouched):
// Clubs landing member CHALLENGE/WATCH actions, rounded
// (un-chamfered) buttons, crest icon instead of star.
// Run: node src/game3d/ui/tests/Step249ClubsPixelTest.js
import fs from "node:fs";
import ClubsView from "../ClubsView.js";
import { makeDocument, allText, findByClass }
    from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed++; console.log(`  PASS  ${name}`); }
    else { failed++; console.log(`  FAIL  ${name}`); }
};
const buttons = (root, text) => {
    const out = [];
    const walk = (n) => {
        if (n.tagName === "BUTTON" &&
            String(n.textContent).trim() === text) out.push(n);
        for (const c of n.children || []) walk(c);
    };
    walk(root); return out;
};
const club = {
    id: "club-a", name: "Rack Kings", memberCount: 3,
    wins: 4, matches: 6,
    members: [
        { userId: "me-1", username: "Me", role: "owner" },
        { userId: "u-2", username: "PlayerTwo", role: "member" },
        { userId: "u-3", role: "member" }
    ]
};
const client = {
    async getMyClub() { return { ok: true, club }; },
    async getClubLeaderboard() {
        return { ok: true, leaderboard: [
            { clubId: "club-a", name: "Rack Kings",
              wins: 4, matches: 6, members: 3 }] };
    },
    async getClubChat() { return { ok: true, messages: [] }; },
    async getClubChallenges() {
        return { ok: true, challenges: [] };
    }
};

// Wired callbacks: actions on other named members only.
{
    const seen = [];
    const view = new ClubsView({
        ws5Client: client, document: makeDocument(),
        myUserId: "me-1",
        onChallengeMember: (m) => seen.push(`ch:${m.userId}`),
        onWatchMember: (m) => seen.push(`wa:${m.userId}`)
    });
    await view.refresh();
    check("landing tab is home, tab row kept (5 tabs)",
        view.tab === "home" &&
        Object.keys(view.tabButtons).length === 5);
    const ch = buttons(view.element, "CHALLENGE");
    const wa = buttons(view.element, "WATCH");
    check("one CHALLENGE + one WATCH (not self, not unnamed)",
        ch.length === 1 && wa.length === 1);
    check("aria labels name the member",
        ch[0].getAttribute?.("aria-label") ===
            "Challenge PlayerTwo" &&
        wa[0].getAttribute?.("aria-label") ===
            "Watch PlayerTwo's match");
    ch[0].click(); wa[0].click();
    check("clicks pass the member to the callbacks",
        seen.join(",") === "ch:u-2,wa:u-2");
    const text = allText(view.element);
    check("no online/presence claim, no star placeholder",
        !/online/i.test(text) && !text.includes("★"));
    check("crest icon rendered",
        findByClass(view.element,
            "p3d-clubs__crest").length === 1);
}

// Unwired: no dead buttons.
{
    const view = new ClubsView({
        ws5Client: client, document: makeDocument(),
        myUserId: "me-1" });
    await view.refresh();
    check("no callbacks -> no CHALLENGE/WATCH buttons",
        buttons(view.element, "CHALLENGE").length === 0 &&
        buttons(view.element, "WATCH").length === 0);
}

// Source pins: rounded design buttons; main3d wiring.
{
    const src = fs.readFileSync(
        new URL("../ClubsView.js", import.meta.url), "utf8");
    const rule = src.match(/\.px \.p3d-btn \{[^}]*\}/)?.[0] || "";
    check("p3d-btn un-chamfered: clip-path none, radius 1.2em",
        rule.includes("clip-path:none") &&
        rule.includes("border-radius:1.2em") &&
        !rule.includes("polygon"));
    const main = fs.readFileSync(
        new URL("../../main3d.js", import.meta.url), "utf8");
    check("main3d wires challenge compose + server watch",
        main.includes("onChallengeMember:") &&
        main.includes("onWatchMember:") &&
        main.includes("requestWatch(target)"));
}

console.log(`\nStep249ClubsPixelTest: ${passed} passed, ` +
    `${failed} failed`);
process.exit(failed ? 1 : 0);

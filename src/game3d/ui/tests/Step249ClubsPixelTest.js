// Step 249 (backlog A6 / 223a #2, tab row untouched):
// Clubs landing member CHALLENGE/WATCH actions, rounded
// (un-chamfered) buttons, crest icon instead of star.
// Run: node src/game3d/ui/tests/Step249ClubsPixelTest.js
import fs from "node:fs";
import ClubsView from "../ClubsView.js";
import { makeDocument, allText }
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
            allText(n).trim() === text) out.push(n);
        for (const c of n.children || []) walk(c);
    };
    walk(root); return out;
};
const club = {
    id: "club-a", name: "Rack Kings", memberCount: 4,
    wins: 4, matches: 6, weeklyPoints: 120,
    onlineCount: 3, capacity: 50,
    members: [
        { userId: "me-1", username: "Me", role: "owner",
          online: true, presence: "available" },
        { userId: "u-2", username: "PlayerTwo",
          role: "member", online: true,
          presence: "available" },
        { userId: "u-4", username: "PlayerFour",
          role: "member", online: true, playing: true,
          presence: "in a match" },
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
    // The Club tab shows the members short; what one can do with
    // them is on the Members tab.
    view.tabButtons.members.click();
    const ch = buttons(view.element, "CHALLENGE");
    const wa = buttons(view.element, "WATCH");
    check("CHALLENGE available + WATCH in-match only",
        ch.length === 1 && wa.length === 1);
    check("aria labels name the member",
        ch[0].getAttribute?.("aria-label") ===
            "Challenge PlayerTwo" &&
        wa[0].getAttribute?.("aria-label") ===
            "Watch PlayerFour's match");
    ch[0].click(); wa[0].click();
    check("clicks pass the member to the callbacks",
        seen.join(",") === "ch:u-2,wa:u-4");
    const text = allText(view.element);
    check("real online/presence shown, no star placeholder",
        text.includes("Online") && text.includes("In a match") &&
        text.includes("Offline") && !text.includes("\u2605"));
    view.tabButtons.home.click();
    check("the Club tab counts who is really online",
        allText(view.element).includes("3 online, 4 in all"));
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

// Source pins: main3d wiring.
{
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

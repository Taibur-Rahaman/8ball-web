// Step339 Social batch contract: Friends/Chat/Clubs/
// Challenges/Search/Vs/Incoming same-to-same vs claude-139,
// preset-only in-match kept (server), typed outside kept,
// no fake rating range / creator name, reduced motion.
import fs from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) =>
    fs.readFileSync(new URL(rel, import.meta.url), "utf8");
const main = read("../../main3d.js");
const friends = read("../FriendsView.js");
const chat = read("../GlobalChatView.js");
const drawer = read("../ChatDrawer.js");
const clubs = read("../ClubsView.js");
const chal = read("../ChallengesBoard.js");
const venues = read("../ProtoVenues.js");
const shared = read("../missingPages223Shared.js");

check("incoming overlay no tab bar (chrome.json)",
    main.includes("[VIEW.INCOMING_CHALLENGE]: null"));
check("friends/clubs/challenges keep tab bar",
    main.includes('[VIEW.FRIENDS]: "none"') &&
    main.includes('[VIEW.CLUBS]: "clubs"') &&
    main.includes('[VIEW.CHALLENGES]: "none"'));
check("friends round discs + rounded rows portrait",
    friends.includes("Step 339") &&
    friends.includes(".px.p3d-friends .p3d-friends__ava{border-radius:50%"));
check("chat flat rows, report/block kept",
    chat.includes(".px.p3d-chat .bub{border-radius:0") &&
    chat.includes("REPORT") || chat.includes("Report"));
check("drawer four tabs kept (club/challenges product)",
    drawer.includes('id: "club"') &&
    drawer.includes('id: "challenges"'));
check("clubs tab row scrolls, equal actions",
    clubs.includes(".px.p3d-clubs .tb{overflow-x:auto") &&
    clubs.includes("p3d-clubs__actions .p3d-btn{flex:1 1 0}"));
check("challenge creator only if payload carries it",
    chal.includes("challenge.creatorUsername") &&
    chal.includes("creator ? `${creator} · ` : \"\""));
check("no fake rating range on search/vs",
    !venues.includes("Rated 1,") &&
    venues.includes("Rating plays no"));
check("incoming decline/accept one row",
    shared.includes(".mp-incoming-actions{flex-direction:row}"));
check("reduced motion on every touched screen",
    [friends, chat, drawer, clubs, chal, venues, shared]
        .every((s) => s.includes("prefers-reduced-motion")));
console.log(`Step339Social: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

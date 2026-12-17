// Wave24-A: chat drawer + lobby bar + profile card + duel cards.
// Run: node src/game3d/ui/tests/ChatDrawerTest.js
import ChatDrawer, {
    CHAT_TABS, normalizeTab, previewLine, openDuelCards,
    profileCardActions
} from "../ChatDrawer.js";
import { makeDocument, findByClass, allText } from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`); }
}
console.log("\nCHAT DRAWER (Wave24-A)\n");

// A tabs logic
check("A1 four tabs in Sir's order",
    CHAT_TABS.map((t) => t.id).join() === "world,club,friends,challenges");
check("A2 unknown tab falls back to world",
    normalizeTab("nope") === "world" && normalizeTab("club") === "club");

// B preview
check("B1 preview is last message with name",
    previewLine([{ kind: "message", username: "Rafi", body: "hi" },
        { kind: "message", username: "Mina", body: "duel?" }]) ===
        "World: Mina: duel?");
check("B2 empty preview invites, never blank",
    previewLine([]).includes("tap to chat"));
check("B3 long preview truncated",
    previewLine([{ kind: "message", username: "A", body: "x".repeat(200) }]).length <= 90);

// C duel card filter
{
    const cards = openDuelCards([
        { id: "1", status: "OPEN", category: "DUEL", canJoin: true },
        { id: "2", status: "OPEN", category: "BRACKET" },
        { id: "3", status: "FILLED", category: "DUEL" },
        { id: "4", status: "OPEN", category: "DUEL", isPrivate: true },
        { id: "5", status: "OPEN", category: "DUEL", canJoin: false },
        { id: "6", status: "OPEN", category: "PRACTICE" }
    ]);
    check("C1 only open joinable public duels",
        cards.map((c) => c.id).join() === "1,6", cards.map((c) => c.id).join());
}

// D drawer behaviour with fake clients
const calls = [];
const doc = makeDocument();
const drawer = new ChatDrawer({
    document: doc,
    chatClient: {
        getHistory: async () => ({ ok: true, messages: [
            { id: "m1", kind: "message", username: "Rafi", body: "hello" }
        ], slowMode: false, canPost: false, minLevel: 3 }),
        blockUser: async (u) => { calls.push(["block", u]); return { ok: true, username: u }; }
    },
    getSocket: () => null,
    clubClient: {
        getMyClub: async () => ({ ok: true, club: { id: "c1", name: "Kings" } }),
        getClubChat: async () => ({ ok: true, messages: [
            { username: "Mina", body: "club hi" }] }),
        postClubChat: async (id, text) => { calls.push(["club", id, text]); return { ok: true }; }
    },
    friendsClient: {
        getFriends: async () => ({ ok: true,
            friends: [{ id: "f1", username: "Mina" }], online: ["f1"] }),
        request: async (u) => { calls.push(["add", u]); return { ok: true }; }
    },
    challengeClient: {
        list: async () => ({ ok: true, challenges: [
            { id: "d1", status: "OPEN", category: "DUEL", tier: "BRONZE",
              entryFeeUnits: 1000000, slotsFilled: 1, size: 2, canJoin: true }] }),
        join: async (id) => { calls.push(["join", id]); return { ok: true, started: false }; }
    },
    onChallengePlayer: (p) => calls.push(["challenge", p.username]),
    onWatchPlayer: (p) => calls.push(["watch", p.username])
});
const host = doc.createElement("div");
drawer.mount(host);

check("D1 bar hidden until lobby", !drawer.barElement.className.includes("--show"));
drawer.setLobbyVisible(true);
await new Promise((r) => setTimeout(r, 0));
check("D2 bar shows on lobby with preview",
    drawer.barElement.className.includes("--show") &&
    drawer.previewEl.textContent.includes("Rafi: hello"),
    drawer.previewEl.textContent);
check("D3 level gate mirrors server (input disabled)",
    drawer.worldView.canPost === false && drawer.worldView.input.disabled === true);

drawer.barElement.click();
check("D4 tap bar opens drawer, bar hides, lobby untouched",
    drawer.isOpen && drawer.element.className.includes("--open") &&
    !drawer.barElement.className.includes("--show"));

drawer.selectTab("club");
await new Promise((r) => setTimeout(r, 0));
check("D5 club tab loads club chat",
    allText(drawer.panes.club).includes("club hi"));
await drawer.sendClub("gg club");
check("D6 club send posts to my club",
    calls.some((c) => c[0] === "club" && c[1] === "c1" && c[2] === "gg club"));

drawer.selectTab("friends");
await new Promise((r) => setTimeout(r, 0));
check("D7 friends tab lists friend + honest DM note",
    allText(drawer.panes.friends).includes("Mina") &&
    allText(drawer.panes.friends).includes("Private messages are not available yet"));

drawer.selectTab("challenges");
await new Promise((r) => setTimeout(r, 0));
check("D8 challenges tab shows duel card with JOIN",
    allText(drawer.panes.challenges).includes("1v1 Duel") &&
    findByClass(drawer.panes.challenges, "p3d-btn").length >= 1);
await drawer.joinChallenge(drawer.challenges[0]);
check("D9 tap-to-join calls join once",
    calls.filter((c) => c[0] === "join").length === 1);

// E profile card actions
check("E1 actions are CHALLENGE/ADD/WATCH/BLOCK",
    profileCardActions({ username: "Rafi" }).join() === "challenge,add,watch,block");
drawer.open("world");
check("E2 name tap opens card",
    drawer.openProfileCard({ username: "Rafi" }) &&
    drawer.profileCard.className.includes("--open") &&
    drawer.profileName.textContent === "Rafi");
await drawer.profileAction("add");
await drawer.profileAction("watch");
await drawer.profileAction("block");
check("E3 ADD/WATCH/BLOCK wired by username",
    calls.some((c) => c[0] === "add" && c[1] === "Rafi") &&
    calls.some((c) => c[0] === "watch" && c[1] === "Rafi") &&
    calls.some((c) => c[0] === "block" && c[1] === "Rafi"));
await drawer.profileAction("challenge");
check("E4 CHALLENGE wired and closes drawer",
    calls.some((c) => c[0] === "challenge" && c[1] === "Rafi") && !drawer.isOpen);

drawer.setLobbyVisible(false);
check("E5 leaving lobby hides bar + drawer",
    !drawer.barElement.className.includes("--show") && !drawer.isOpen);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

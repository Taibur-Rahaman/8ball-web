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
            friends: [{ id: "f1", username: "Mina", online: true }],
            online: 1 }),
        request: async (u) => { calls.push(["add", u]); return { ok: true }; }
    },
    // Friend DMs (2026-12-17, migration 078): conversation
    // with one unread, a thread, send + mark-read + report.
    dmClient: {
        listConversations: async () => ({ ok: true, unreadCount: 1,
            conversations: [{ username: "Mina", unreadCount: 1,
                lastMessage: { from: "Mina", mine: false,
                    body: "dm hello" } }] }),
        getThread: async (u) => { calls.push(["dm-open", u]);
            return { ok: true, username: u, messages: [
                { id: "dm1", from: "Mina", mine: false,
                    body: "dm hello" }] }; },
        send: async (u, text) => { calls.push(["dm-send", u, text]);
            return { ok: true, message: { id: "dm2", from: "Me",
                mine: true, body: text } }; },
        markRead: async (u) => { calls.push(["dm-read", u]);
            return { ok: true, marked: 1 }; },
        reportMessage: async (id) => { calls.push(["dm-report", id]);
            return { ok: true, reportCount: 1 }; }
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
check("D7 friends tab lists friend + DM preview/unread, no not-available note",
    allText(drawer.panes.friends).includes("Mina") &&
    allText(drawer.panes.friends).includes("dm hello") &&
    allText(drawer.panes.friends).includes("MESSAGE") &&
    !allText(drawer.panes.friends)
        .includes("Private messages are not available yet"));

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

// F friend DM thread (2026-12-17, migration 078)
drawer.open("friends");
await new Promise((r) => setTimeout(r, 0));
await drawer.openDm("Mina");
check("F1 opening a thread renders it + marks read",
    allText(drawer.panes.friends).includes("Mina:") &&
    allText(drawer.panes.friends).includes("dm hello") &&
    calls.some((c) => c[0] === "dm-open" && c[1] === "Mina") &&
    calls.some((c) => c[0] === "dm-read" && c[1] === "Mina") &&
    drawer.dmUnread === 0);
await drawer.sendDm("hi back");
check("F2 send posts to the open friend + renders mine",
    calls.some((c) => c[0] === "dm-send" && c[1] === "Mina" &&
        c[2] === "hi back") &&
    allText(drawer.panes.friends).includes("You:") &&
    allText(drawer.panes.friends).includes("hi back"));
await drawer.reportDm("dm1");
check("F3 report wires the received message id",
    calls.some((c) => c[0] === "dm-report" && c[1] === "dm1") &&
    drawer.friendsStatus.textContent.includes("Reported"));
drawer.closeDm();
await new Promise((r) => setTimeout(r, 0));
check("F4 back returns to the friend list",
    drawer.activeDm === null &&
    allText(drawer.panes.friends).includes("MESSAGE"));

// G visibility regression: protoTheme .px .drw/.chatbar
// (display:flex) outranked the plain display:none rules, so
// the drawer was open on load and ✕ never visibly closed it.
{
    const doc2 = makeDocument();
    const docListeners = {};
    doc2.addEventListener = (ev, fn, opts) => {
        (docListeners[ev] ||= []).push({ fn, opts });
    };
    const fireDoc = (ev, event) => {
        for (const { fn } of docListeners[ev] || []) fn(event);
    };
    const drawer2 = new ChatDrawer({
        document: doc2,
        chatClient: { getHistory: async () => ({
            ok: true, messages: [], canPost: true }) },
        getSocket: () => null
    });
    const css = doc2.head.children
        .map((n) => n.textContent).join("\n");
    check("G1 closed-state CSS outranks protoTheme .px .drw",
        css.includes(
            ".px.p3d-drawer:not(.p3d-drawer--open) { display:none; }") &&
        css.includes(
            ".px.p3d-drawer.p3d-drawer--open { display:flex;"));
    check("G2 chatbar show/hide CSS outranks .px .chatbar",
        css.includes(
            ".px.p3d-chatbar:not(.p3d-chatbar--show) { display:none; }") &&
        css.includes(
            ".px.p3d-chatbar.p3d-chatbar--show { display:flex; }"));
    check("G3 closed by default (class + aria + inert)",
        !drawer2.isOpen &&
        !drawer2.element.className.includes("--open") &&
        drawer2.element.getAttribute("aria-hidden") === "true" &&
        drawer2.element.inert === true &&
        !drawer2.barElement.className.includes("--show"));

    drawer2.setLobbyVisible(true);
    await new Promise((r) => setTimeout(r, 0));
    check("G4 bar shows on lobby, drawer stays closed",
        drawer2.barElement.className.includes("--show") &&
        !drawer2.isOpen);
    // Capture phase: the opening click reaches the document
    // listener while still closed, then the bar opens it.
    check("G5 outside-click listener is capture-phase",
        (docListeners.click || []).some((l) => l.opts === true));
    fireDoc("click", { target: drawer2.barElement });
    drawer2.barElement.click();
    check("G6 opening bar click opens and is not re-closed",
        drawer2.isOpen &&
        drawer2.element.className.includes("--open") &&
        drawer2.element.getAttribute("aria-hidden") === "false" &&
        drawer2.element.inert === false &&
        !drawer2.barElement.className.includes("--show"));
    fireDoc("click", { target: drawer2.closeButton });
    check("G7 click inside drawer does not dismiss it",
        drawer2.isOpen);
    fireDoc("keydown", { key: "Escape" });
    check("G8 Escape closes, bar returns",
        !drawer2.isOpen &&
        !drawer2.element.className.includes("--open") &&
        drawer2.element.inert === true &&
        drawer2.barElement.className.includes("--show"));

    drawer2.barElement.click();
    const outside = doc2.createElement("div");
    fireDoc("click", { target: outside });
    check("G9 outside click closes",
        !drawer2.isOpen &&
        drawer2.barElement.className.includes("--show"));

    drawer2.barElement.click();
    drawer2.closeButton.click();
    check("G10 ✕ closes; repeated open/close works",
        !drawer2.isOpen &&
        drawer2.barElement.className.includes("--show"));
    drawer2.open("world");
    drawer2.close();
    check("G11 programmatic open/close still toggles cleanly",
        !drawer2.isOpen &&
        !drawer2.element.className.includes("--open"));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

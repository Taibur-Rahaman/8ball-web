// ============================================================
// CLUB ROOM REFCOUNT (Step 199)
// ============================================================
//
// ClubsView and the ChatDrawer club tab share one socket,
// so server-side they share one membership of the per-club
// room (club-chat:<id>). Before Step 199 each surface
// emitted clubChat:leave unconditionally on close, leaving
// the room for both: the still-open surface silently
// stopped receiving live clubChat:message /
// clubChat:messageHidden until its next refresh re-joined.
//
// This suite proves the client-side refcount
// (clubRoomMembership.js): the room is left only when the
// LAST surface holding that club on that socket closes or
// moves away; the other surface keeps receiving live
// announces exactly once; re-open re-joins; club switches
// and different-club closes never leak or cross-leave.
//
// Run: node src/game3d/ui/tests/ClubRoomRefcountTest.js

import fs from "node:fs";

import ClubsView from "../ClubsView.js";
import ChatDrawer from "../ChatDrawer.js";
import {
    acquireClubRoom,
    releaseClubRoom,
    holdClubRoom,
    clubRoomRefCount
} from "../clubRoomMembership.js";
import {
    makeDocument, allText
} from "./ProgressionUiTestSupport.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}` +
            (detail ? `  ${detail}` : ""));
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const read = (rel) =>
    fs.readFileSync(new URL(rel, import.meta.url), "utf8");
const tick = () => new Promise((r) => setTimeout(r, 0));

function makeSocket() {
    const socket = {
        handlers: new Map(),
        emitted: [],
        on(event, fn) {
            const list = socket.handlers.get(event) || [];
            list.push(fn);
            socket.handlers.set(event, list);
        },
        off(event, fn) {
            const list = (socket.handlers.get(event) || [])
                .filter((f) => f !== fn);
            socket.handlers.set(event, list);
        },
        emit(event, payload) {
            socket.emitted.push({ event, payload });
        },
        fire(event, payload) {
            for (const fn of
                    socket.handlers.get(event) || []) {
                fn(payload);
            }
        },
        handlerCount(event) {
            return (socket.handlers.get(event) || []).length;
        },
        sent(event) {
            return socket.emitted.filter(
                (e) => e.event === event);
        },
        roomEvents() {
            return socket.emitted
                .filter((e) => e.event.startsWith("clubChat:"))
                .map((e) => `${e.event}:${e.payload.clubId}`)
                .join("|");
        }
    };
    return socket;
}

const HISTORY = [
    { id: "club-a-1", username: "MePlayer",
      body: "my own line", kind: "message" },
    { id: "club-a-2", username: "PlayerTwo",
      body: "hide me live", kind: "message" },
    { id: "club-a-3", username: "PlayerTwo",
      body: "keep me live", kind: "message" }
];

const liveMsg = (clubId, id, body) => ({
    clubId,
    message: {
        id, username: "PlayerTwo", body,
        kind: "message",
        createdAt: "2026-12-19T10:00:00.000Z",
        featuredBadge: null
    }
});

const countId = (list, id) =>
    list.filter((m) => m.id === id).length;

/**
 * A ClubsView + ChatDrawer pair on one shared socket, each
 * with its own mutable "my club" so switches can be driven
 * per surface. History is the same three lines for both.
 */
function makePair(socket, viewClub, drawerClub) {
    const state = { viewClub, drawerClub };
    const view = new ClubsView({
        ws5Client: {
            getMyClub: async () => ({
                ok: true, club: state.viewClub }),
            getClubLeaderboard: async () => ({
                ok: true, leaderboard: [] }),
            getClubChat: async () => ({
                ok: true, messages: HISTORY, slowMode: false }),
            getClubChallenges: async () => ({
                ok: true, challenges: [] })
        },
        getCurrentUsername: () => "MePlayer",
        getSocket: () => socket,
        document: makeDocument()
    });
    const drawer = new ChatDrawer({
        document: makeDocument(),
        chatClient: { getHistory: async () => ({
            ok: true, messages: [], canPost: true }) },
        getSocket: () => socket,
        clubClient: {
            getMyClub: async () => ({
                ok: true, club: state.drawerClub }),
            getClubChat: async () => ({
                ok: true, messages: HISTORY }),
            postClubChat: async () => ({ ok: true })
        }
    });
    return { view, drawer, state };
}

async function openBoth(pair) {
    await pair.view.refresh();
    // Final Clubs landing is first; the chat surface
    // opens on its tab.
    pair.view.tabButtons.chat.click();
    pair.drawer.open("club");
    await tick(); await tick();
}

console.log("\nCLUB ROOM REFCOUNT (Step 199)\n");

// ============================================================
section("A. refcount helper");
// ============================================================

{
    const socket = makeSocket();
    check("A1 acquire counts holders and joins",
        acquireClubRoom(socket, "club-a") === 1 &&
        acquireClubRoom(socket, "club-a") === 2 &&
        clubRoomRefCount(socket, "club-a") === 2 &&
        socket.sent("clubChat:join").length === 2 &&
        socket.sent("clubChat:leave").length === 0);
    check("A2 join payload is exactly { clubId }",
        socket.sent("clubChat:join").every((e) =>
            Object.keys(e.payload).join() === "clubId"));
    check("A3 releasing one of two holders emits no leave",
        releaseClubRoom(socket, "club-a") === 1 &&
        socket.sent("clubChat:leave").length === 0);
    check("A4 releasing the last holder leaves exactly once",
        releaseClubRoom(socket, "club-a") === 0 &&
        socket.sent("clubChat:leave").length === 1 &&
        socket.sent("clubChat:leave")[0].payload.clubId ===
            "club-a" &&
        Object.keys(socket.sent("clubChat:leave")[0].payload)
            .join() === "clubId");
    check("A5 an extra release is a no-op, never a " +
        "second leave",
        releaseClubRoom(socket, "club-a") === 0 &&
        releaseClubRoom(socket, "club-never-held") === 0 &&
        socket.sent("clubChat:leave").length === 1);

    // Different clubs and different sockets are independent.
    acquireClubRoom(socket, "club-a");
    acquireClubRoom(socket, "club-b");
    const other = makeSocket();
    acquireClubRoom(other, "club-a");
    releaseClubRoom(socket, "club-a");
    check("A6 clubs and sockets do not cross-leave",
        clubRoomRefCount(socket, "club-a") === 0 &&
        clubRoomRefCount(socket, "club-b") === 1 &&
        clubRoomRefCount(other, "club-a") === 1 &&
        other.sent("clubChat:leave").length === 0 &&
        socket.sent("clubChat:leave").at(-1)
            .payload.clubId === "club-a");
    releaseClubRoom(socket, "club-b");
    releaseClubRoom(other, "club-a");

    // holdClubRoom: same-club sync re-joins idempotently
    // without inflating the count; a switch releases the
    // old room before acquiring the new; null releases.
    const s2 = makeSocket();
    check("A7 hold acquires, same-club hold only re-joins",
        holdClubRoom(s2, null, "club-a") === "club-a" &&
        holdClubRoom(s2, "club-a", "club-a") === "club-a" &&
        clubRoomRefCount(s2, "club-a") === 1 &&
        s2.sent("clubChat:join").length === 2 &&
        s2.sent("clubChat:leave").length === 0);
    check("A8 hold switch leaves old first, then joins new",
        holdClubRoom(s2, "club-a", "club-b") === "club-b" &&
        s2.roomEvents().endsWith(
            "clubChat:leave:club-a|clubChat:join:club-b") &&
        clubRoomRefCount(s2, "club-a") === 0 &&
        clubRoomRefCount(s2, "club-b") === 1);
    check("A9 hold to no club releases the room",
        holdClubRoom(s2, "club-b", null) === null &&
        clubRoomRefCount(s2, "club-b") === 0 &&
        s2.sent("clubChat:leave").at(-1).payload.clubId ===
            "club-b");
    check("A10 junk inputs hold nothing and emit nothing",
        holdClubRoom(s2, null, null) === null &&
        acquireClubRoom(s2, null) === 0 &&
        releaseClubRoom(s2, null) === 0 &&
        clubRoomRefCount(null, "club-a") === 0);
}

// ============================================================
section("B. two surfaces, close one, other stays live");
// ============================================================

{
    const socket = makeSocket();
    const pair = makePair(socket,
        { id: "club-a", name: "Kings" },
        { id: "club-a", name: "Kings" });
    await openBoth(pair);
    check("B1 both surfaces hold the room, one handler " +
        "each per event",
        clubRoomRefCount(socket, "club-a") === 2 &&
        socket.handlerCount("clubChat:message") === 2 &&
        socket.handlerCount("clubChat:messageHidden") === 2 &&
        socket.sent("clubChat:leave").length === 0,
        socket.roomEvents());

    socket.fire("clubChat:message",
        liveMsg("club-a", "live-1", "live for both"));
    check("B2 a live line appends exactly once per surface",
        countId(pair.view.chatMessages, "live-1") === 1 &&
        countId(pair.drawer.clubMessages, "live-1") === 1 &&
        allText(pair.view.element)
            .split("live for both").length === 2 &&
        allText(pair.drawer.panes.club)
            .split("live for both").length === 2);

    // Close the drawer: no leave, ClubsView untouched.
    pair.drawer.close();
    check("B3 closing one surface emits no leave and " +
        "drops only its handlers",
        socket.sent("clubChat:leave").length === 0 &&
        clubRoomRefCount(socket, "club-a") === 1 &&
        socket.handlerCount("clubChat:message") === 1 &&
        socket.handlerCount("clubChat:messageHidden") === 1);

    socket.fire("clubChat:message",
        liveMsg("club-a", "live-2", "still live after close"));
    socket.fire("clubChat:messageHidden",
        { clubId: "club-a", id: "club-a-2" });
    check("B4 the still-open surface keeps receiving " +
        "message + hide live, exactly once",
        countId(pair.view.chatMessages, "live-2") === 1 &&
        !allText(pair.view.element).includes("hide me live") &&
        allText(pair.view.element).includes("keep me live") &&
        countId(pair.drawer.clubMessages, "live-2") === 0);

    // Close the last surface: leave once, handlers gone.
    pair.view.close();
    check("B5 closing the last surface leaves exactly once",
        socket.sent("clubChat:leave").length === 1 &&
        socket.sent("clubChat:leave")[0].payload.clubId ===
            "club-a" &&
        clubRoomRefCount(socket, "club-a") === 0 &&
        socket.handlerCount("clubChat:message") === 0 &&
        socket.handlerCount("clubChat:messageHidden") === 0);
    socket.fire("clubChat:message",
        liveMsg("club-a", "live-3", "nobody listening"));
    check("B6 after the last close, events append nowhere",
        countId(pair.view.chatMessages, "live-3") === 0 &&
        countId(pair.drawer.clubMessages, "live-3") === 0);

    // Double close of either surface stays a no-op.
    pair.view.close();
    pair.drawer.close();
    check("B7 double close emits no second leave",
        socket.sent("clubChat:leave").length === 1);

    // ========================================================
    section("C. re-open re-joins; reverse close order");
    // ========================================================

    const joinsBefore = socket.sent("clubChat:join").length;
    await openBoth(pair);
    check("C1 re-opening both re-joins and rebinds once each",
        socket.sent("clubChat:join").length > joinsBefore &&
        clubRoomRefCount(socket, "club-a") === 2 &&
        socket.handlerCount("clubChat:message") === 2 &&
        socket.handlerCount("clubChat:messageHidden") === 2);
    socket.fire("clubChat:message",
        liveMsg("club-a", "live-4", "live after re-open"));
    check("C2 live append works again, once per surface",
        countId(pair.view.chatMessages, "live-4") === 1 &&
        countId(pair.drawer.clubMessages, "live-4") === 1);

    // This time ClubsView closes first; the drawer must
    // stay live (the mirror of section B).
    const leavesBefore = socket.sent("clubChat:leave").length;
    pair.view.close();
    socket.fire("clubChat:message",
        liveMsg("club-a", "live-5", "drawer still live"));
    socket.fire("clubChat:messageHidden",
        { clubId: "club-a", id: "club-a-3" });
    check("C3 closing ClubsView first leaves the drawer live",
        socket.sent("clubChat:leave").length === leavesBefore &&
        clubRoomRefCount(socket, "club-a") === 1 &&
        countId(pair.drawer.clubMessages, "live-5") === 1 &&
        !allText(pair.drawer.panes.club)
            .includes("keep me live") &&
        countId(pair.view.chatMessages, "live-5") === 0);
    pair.drawer.close();
    check("C4 closing the drawer last leaves exactly once",
        socket.sent("clubChat:leave").length ===
            leavesBefore + 1 &&
        clubRoomRefCount(socket, "club-a") === 0 &&
        socket.handlerCount("clubChat:message") === 0);
}

// ============================================================
section("D. club switches never leak or cross-leave");
// ============================================================

{
    const socket = makeSocket();
    const pair = makePair(socket,
        { id: "club-a", name: "Kings" },
        { id: "club-a", name: "Kings" });
    await openBoth(pair);

    // Drawer moves to club-b while ClubsView stays club-a:
    // club-a must NOT be left (the view still holds it).
    pair.state.drawerClub = { id: "club-b", name: "Sharks" };
    await pair.drawer.refreshClub();
    check("D1 one surface switching clubs does not leave " +
        "the club the other still holds",
        socket.sent("clubChat:leave").length === 0 &&
        clubRoomRefCount(socket, "club-a") === 1 &&
        clubRoomRefCount(socket, "club-b") === 1 &&
        socket.sent("clubChat:join").at(-1).payload.clubId ===
            "club-b",
        socket.roomEvents());
    socket.fire("clubChat:message",
        liveMsg("club-a", "live-a1", "for club a view"));
    socket.fire("clubChat:message",
        liveMsg("club-b", "live-b1", "for club b drawer"));
    check("D2 each surface receives only its own club live",
        countId(pair.view.chatMessages, "live-a1") === 1 &&
        countId(pair.view.chatMessages, "live-b1") === 0 &&
        countId(pair.drawer.clubMessages, "live-b1") === 1 &&
        countId(pair.drawer.clubMessages, "live-a1") === 0);

    // ClubsView follows to club-b: now club-a's last holder
    // releases (leave club-a) before joining club-b.
    pair.state.viewClub = { id: "club-b", name: "Sharks" };
    await pair.view.refresh();
    check("D3 the last holder switching leaves the old " +
        "room first, then joins the new",
        socket.roomEvents().endsWith(
            "clubChat:leave:club-a|clubChat:join:club-b") &&
        clubRoomRefCount(socket, "club-a") === 0 &&
        clubRoomRefCount(socket, "club-b") === 2,
        socket.roomEvents());

    pair.drawer.close();
    socket.fire("clubChat:message",
        liveMsg("club-b", "live-b2", "view still in club b"));
    check("D4 closing one club-b holder keeps the other live",
        socket.sent("clubChat:leave").length === 1 &&
        countId(pair.view.chatMessages, "live-b2") === 1);
    pair.view.close();
    check("D5 last close leaves club-b once; nothing leaked",
        socket.sent("clubChat:leave").length === 2 &&
        socket.sent("clubChat:leave").at(-1).payload.clubId ===
            "club-b" &&
        clubRoomRefCount(socket, "club-a") === 0 &&
        clubRoomRefCount(socket, "club-b") === 0);
}

{
    // Surfaces in DIFFERENT clubs from the start: closing
    // one leaves only its own club.
    const socket = makeSocket();
    const pair = makePair(socket,
        { id: "club-a", name: "Kings" },
        { id: "club-b", name: "Sharks" });
    await openBoth(pair);
    check("D6 different clubs hold independently",
        clubRoomRefCount(socket, "club-a") === 1 &&
        clubRoomRefCount(socket, "club-b") === 1);
    pair.view.close();
    socket.fire("clubChat:message",
        liveMsg("club-b", "live-b3", "drawer unaffected"));
    check("D7 closing the club-a surface leaves only " +
        "club-a; club-b stays live",
        socket.sent("clubChat:leave").length === 1 &&
        socket.sent("clubChat:leave")[0].payload.clubId ===
            "club-a" &&
        clubRoomRefCount(socket, "club-b") === 1 &&
        countId(pair.drawer.clubMessages, "live-b3") === 1);
    pair.drawer.close();
    check("D8 closing the club-b surface then leaves club-b",
        socket.sent("clubChat:leave").length === 2 &&
        socket.sent("clubChat:leave").at(-1).payload.clubId ===
            "club-b" &&
        clubRoomRefCount(socket, "club-b") === 0);
}

// ============================================================
section("E. repeated refresh never inflates the count");
// ============================================================

{
    const socket = makeSocket();
    const pair = makePair(socket,
        { id: "club-a", name: "Kings" },
        { id: "club-a", name: "Kings" });
    await openBoth(pair);
    await pair.view.refresh();
    await pair.view.refresh();
    await pair.drawer.refreshClub();
    await pair.drawer.refreshClub();
    check("E1 refreshes stack no handler and no hold",
        clubRoomRefCount(socket, "club-a") === 2 &&
        socket.handlerCount("clubChat:message") === 2 &&
        socket.handlerCount("clubChat:messageHidden") === 2);
    socket.fire("clubChat:message",
        liveMsg("club-a", "live-e1", "once despite refreshes"));
    check("E2 live append still exactly once per surface",
        countId(pair.view.chatMessages, "live-e1") === 1 &&
        countId(pair.drawer.clubMessages, "live-e1") === 1);
    pair.view.close();
    pair.drawer.close();
    check("E3 one close each still balances to one leave",
        socket.sent("clubChat:leave").length === 1 &&
        clubRoomRefCount(socket, "club-a") === 0 &&
        socket.handlerCount("clubChat:message") === 0);
}

// ============================================================
section("F. source pins");
// ============================================================

{
    const helper = read("../clubRoomMembership.js");
    const clubsView = read("../ClubsView.js");
    // Step 277: the drawer's club body (and its helper
    // import) moved verbatim to lazy ChatDrawerTabs.js
    // behind the eager shell; the pin reads the body
    // file. Assertion unchanged.
    const drawer = read("../ChatDrawerTabs.js");
    check("F1 both surfaces hold/release through the helper",
        clubsView.includes('from "./clubRoomMembership.js"') &&
        drawer.includes('from "./clubRoomMembership.js"') &&
        clubsView.includes("holdClubRoom(socket,") &&
        drawer.includes("holdClubRoom(socket,") &&
        clubsView.includes("releaseClubRoom(socket,") &&
        drawer.includes("releaseClubRoom(socket,"));
    check("F2 neither surface emits join/leave directly",
        !clubsView.includes('emit("clubChat:leave"') &&
        !clubsView.includes('emit("clubChat:join"') &&
        !drawer.includes('emit("clubChat:leave"') &&
        !drawer.includes('emit("clubChat:join"'));
    check("F3 helper sends only { clubId }, text-only world",
        helper.includes('emit("clubChat:join", { clubId })') &&
        helper.includes('emit("clubChat:leave", { clubId })') &&
        !helper.includes("innerHTML") &&
        !helper.includes("userId") &&
        !helper.includes("hiddenPoint"));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

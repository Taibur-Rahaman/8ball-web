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
// Step 311: World loads lazily behind the shell; preload
// (tabs + World) settles the chunk + wanted-open replay
// before the preview/gate checks below.
await drawer.preload();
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
check("E1 actions are CHALLENGE/ADD/MUTE/WATCH/BLOCK/REPORT",
    profileCardActions({ username: "Rafi" }).join() ===
        "challenge,add,mute,watch,block,report");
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

// Step214 shared wiring: a World name tap carries the
// message's real rating + body into the profile card meta.
drawer.open("world");
{
    const node = drawer.worldView._messageNode({
        id: "m-tap", kind: "message", username: "Rafi",
        body: "good game", rating: 1450,
        createdAt: "2026-12-20T10:00:00Z"
    });
    const nameBtn = findByClass(node, "p3d-chat__name")[0];
    nameBtn.click();
    check("E6 name tap passes rating + tapped message to card",
        drawer.profileName.textContent === "Rafi" &&
        drawer.profileMeta.textContent.includes("Rating 1,450") &&
        drawer.profileQuoteBody.textContent.includes("good game") &&
        drawer.profileReport.style.display !== "none");
}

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

// H club tab live auto-hide (Step 193): the drawer club
// tab listens for clubChat:messageHidden on my club's
// room and removes the line live, mirroring ClubsView
// (Step 191). Cleanup on close, exactly one handler on
// re-entry, other clubs / unknown ids ignored.
{
    const makeSocket = () => {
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
            }
        };
        return socket;
    };
    const tick = () => new Promise((r) => setTimeout(r, 0));
    const socket = makeSocket();
    let myClub = { id: "club-a", name: "Kings" };
    let chatFetches = 0;
    const clubMessages = [
        { id: "club-club-a-1", username: "MePlayer",
          body: "my own line", kind: "message" },
        { id: "club-club-a-2", username: "PlayerTwo",
          body: "hide me live", kind: "message" },
        { id: "club-club-a-3", username: "PlayerTwo",
          body: "keep me live", kind: "message" }
    ];
    const drawer3 = new ChatDrawer({
        document: makeDocument(),
        chatClient: { getHistory: async () => ({
            ok: true, messages: [], canPost: true }) },
        getSocket: () => socket,
        clubClient: {
            getMyClub: async () => ({ ok: true, club: myClub }),
            getClubChat: async () => {
                chatFetches += 1;
                return { ok: true, messages: clubMessages };
            },
            postClubChat: async () => ({ ok: true })
        }
    });
    drawer3.open("club");
    await tick(); await tick();
    check("H1 club tab binds one hide handler and joins " +
        "my club's room",
        socket.handlerCount("clubChat:messageHidden") === 1 &&
        socket.sent("clubChat:join").length >= 1 &&
        socket.sent("clubChat:join").at(-1).payload.clubId ===
            "club-a" &&
        allText(drawer3.panes.club).includes("hide me live"),
        JSON.stringify(socket.emitted));

    // Re-entry refresh while open: no stacked handler.
    await drawer3.refreshClub();
    check("H2 a second refresh stacks no handler",
        socket.handlerCount("clubChat:messageHidden") === 1);

    // Another club, an unknown id, and junk are all ignored.
    socket.fire("clubChat:messageHidden",
        { clubId: "club-b", id: "club-club-a-2" });
    socket.fire("clubChat:messageHidden",
        { clubId: "club-a", id: "club-club-a-999" });
    socket.fire("clubChat:messageHidden", {});
    socket.fire("clubChat:messageHidden", null);
    check("H3 other club / unknown id / junk removes nothing",
        allText(drawer3.panes.club).includes("hide me live") &&
        drawer3.clubMessages.length === 3);

    // My club's event removes the line live: no refetch, no
    // re-render - draft, compose node and scroll survive.
    const inputBefore = drawer3.clubInput;
    drawer3.clubInput.value = "draft not sent";
    drawer3.clubScroll.scrollTop = 42;
    const fetchesBefore = chatFetches;
    socket.fire("clubChat:messageHidden",
        { clubId: "club-a", id: "club-club-a-2" });
    const afterHide = allText(drawer3.panes.club);
    check("H4 the live event removes the line at once, " +
        "keeps the rest",
        !afterHide.includes("hide me live") &&
        afterHide.includes("keep me live") &&
        afterHide.includes("my own line") &&
        drawer3.clubMessages.length === 2);
    check("H5 removal is node-level: no refetch, draft, " +
        "compose node and scroll untouched",
        chatFetches === fetchesBefore &&
        drawer3.clubInput === inputBefore &&
        drawer3.clubInput.value === "draft not sent" &&
        drawer3.clubScroll.scrollTop === 42);

    socket.fire("clubChat:messageHidden",
        { clubId: "club-a", id: "club-club-a-2" });
    check("H6 a repeat event changes nothing",
        drawer3.clubMessages.length === 2 &&
        allText(drawer3.panes.club).includes("keep me live"));

    // close(): handler removed, room left, later events
    // remove nothing - no handler is left to fire.
    drawer3.close();
    check("H7 close removes the handler and leaves the room",
        socket.handlerCount("clubChat:messageHidden") === 0 &&
        socket.sent("clubChat:leave").length === 1 &&
        socket.sent("clubChat:leave")[0].payload.clubId ===
            "club-a");
    socket.fire("clubChat:messageHidden",
        { clubId: "club-a", id: "club-club-a-3" });
    check("H8 after close, a hide event removes nothing",
        allText(drawer3.panes.club).includes("keep me live") &&
        drawer3.clubMessages.length === 2);

    // Re-entry: exactly one handler again, room rejoined,
    // live removal works again.
    const joinsBefore = socket.sent("clubChat:join").length;
    drawer3.open("club");
    await tick(); await tick();
    check("H9 re-entry rebinds once and rejoins the room",
        socket.handlerCount("clubChat:messageHidden") === 1 &&
        socket.sent("clubChat:join").length > joinsBefore);
    // History refetch on re-entry restores all three lines
    // (the fake still serves them); hide one live again.
    socket.fire("clubChat:messageHidden",
        { clubId: "club-a", id: "club-club-a-3" });
    check("H10 live removal works after re-entry",
        !allText(drawer3.panes.club).includes("keep me live") &&
        drawer3.clubMessages.length === 2);

    // Club change: leave the old room before joining the
    // new one; the old club's events no longer count.
    myClub = { id: "club-b", name: "Sharks" };
    await drawer3.refreshClub();
    const roomEvents = socket.emitted
        .filter((e) => e.event.startsWith("clubChat:"))
        .map((e) => `${e.event}:${e.payload.clubId}`)
        .join("|");
    check("H11 a club change leaves the old room first",
        roomEvents.endsWith(
            "clubChat:leave:club-a|clubChat:join:club-b"),
        roomEvents);
    socket.fire("clubChat:messageHidden",
        { clubId: "club-a", id: "club-club-a-1" });
    check("H12 the old club's event is ignored after " +
        "the change",
        allText(drawer3.panes.club).includes("my own line"));

    // Removing the last lines shows the empty state.
    socket.fire("clubChat:messageHidden",
        { clubId: "club-b", id: "club-club-a-1" });
    socket.fire("clubChat:messageHidden",
        { clubId: "club-b", id: "club-club-a-2" });
    socket.fire("clubChat:messageHidden",
        { clubId: "club-b", id: "club-club-a-3" });
    check("H13 removing the last line shows the empty state",
        drawer3.clubMessages.length === 0 &&
        allText(drawer3.panes.club)
            .includes("No messages yet"));
    drawer3.close();

    // No socket / throwing getter: club tab still loads,
    // history fetch remains the delivery path.
    const noSocket = new ChatDrawer({
        document: makeDocument(),
        chatClient: { getHistory: async () => ({
            ok: true, messages: [], canPost: true }) },
        clubClient: {
            getMyClub: async () =>
                ({ ok: true, club: { id: "club-a" } }),
            getClubChat: async () =>
                ({ ok: true, messages: clubMessages })
        }
    });
    noSocket.open("club");
    await tick(); await tick();
    const throwingSocket = new ChatDrawer({
        document: makeDocument(),
        chatClient: { getHistory: async () => ({
            ok: true, messages: [], canPost: true }) },
        getSocket: () => { throw new Error("boom"); },
        clubClient: {
            getMyClub: async () =>
                ({ ok: true, club: { id: "club-a" } }),
            getClubChat: async () =>
                ({ ok: true, messages: clubMessages })
        }
    });
    throwingSocket.open("club");
    await tick(); await tick();
    check("H14 no socket (or a throwing getter) still " +
        "renders club history",
        allText(noSocket.panes.club).includes("hide me live") &&
        allText(throwingSocket.panes.club)
            .includes("hide me live"));
}

// I club tab live new message (Step 195): the drawer club
// tab listens for clubChat:message on my club's room and
// appends node-level, deduped by id, mirroring ClubsView.
// Cleanup on close, exactly one handler on re-entry,
// other clubs / junk ignored.
{
    const makeSocket = () => {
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
            }
        };
        return socket;
    };
    const tick = () => new Promise((r) => setTimeout(r, 0));
    const socket = makeSocket();
    let chatFetches = 0;
    let history = [
        { id: "club-club-a-1", username: "MePlayer",
          body: "my own line", kind: "message" },
        { id: "club-club-a-2", username: "PlayerTwo",
          body: "history line", kind: "message" }
    ];
    const liveMsg = (id, body, extra = {}) => ({
        clubId: "club-a",
        message: {
            id, username: "PlayerTwo", body,
            kind: "message",
            createdAt: "2026-12-19T10:00:00.000Z",
            featuredBadge: null, ...extra
        }
    });
    const drawer4 = new ChatDrawer({
        document: makeDocument(),
        chatClient: { getHistory: async () => ({
            ok: true, messages: [], canPost: true }) },
        getSocket: () => socket,
        clubClient: {
            getMyClub: async () => ({
                ok: true, club: { id: "club-a", name: "Kings" } }),
            getClubChat: async () => {
                chatFetches += 1;
                return { ok: true, messages: history };
            },
            postClubChat: async () => ({ ok: true })
        }
    });
    drawer4.open("club");
    await tick(); await tick();
    await drawer4.refreshClub();
    check("I1 club tab binds exactly one message handler",
        socket.handlerCount("clubChat:message") === 1 &&
        socket.handlerCount("clubChat:messageHidden") === 1);

    socket.fire("clubChat:message",
        { ...liveMsg("club-club-a-9", "other club"),
          clubId: "club-b" });
    socket.fire("clubChat:message", {});
    socket.fire("clubChat:message", null);
    socket.fire("clubChat:message",
        { clubId: "club-a", message: { body: "no id" } });
    check("I2 another club / junk appends nothing",
        drawer4.clubMessages.length === 2 &&
        !allText(drawer4.panes.club).includes("other club"));

    const inputBefore = drawer4.clubInput;
    drawer4.clubInput.value = "draft not sent";
    drawer4.clubScroll.scrollTop = 42;
    drawer4.clubScroll.clientHeight = 100;
    drawer4.clubScroll.scrollHeight = 1000;
    const fetchesBefore = chatFetches;
    socket.fire("clubChat:message",
        liveMsg("club-club-a-3", "<b>live hello</b>", {
            userId: "u-secret", balance: "WALLET-999" }));
    const afterLive = allText(drawer4.panes.club);
    check("I3 the live line appends at once, as text",
        afterLive.includes("<b>live hello</b>") &&
        drawer4.clubMessages.length === 3);
    check("I4 only public fields are stored or rendered",
        Object.keys(drawer4.clubMessages.at(-1))
            .sort().join() ===
            "body,createdAt,featuredBadge,id,kind,publicUid,username" &&
        !afterLive.includes("WALLET-999") &&
        !afterLive.includes("u-secret"));
    check("I5 append is node-level: no refetch, draft, " +
        "compose node and scroll untouched",
        chatFetches === fetchesBefore &&
        drawer4.clubInput === inputBefore &&
        drawer4.clubInput.value === "draft not sent" &&
        drawer4.clubScroll.scrollTop === 42);

    socket.fire("clubChat:message",
        liveMsg("club-club-a-3", "<b>live hello</b>"));
    socket.fire("clubChat:message",
        liveMsg("club-club-a-2", "history line"));
    check("I6 repeat / already-fetched ids never double",
        drawer4.clubMessages.length === 3);

    // Author race: live first, refetch second, one copy.
    socket.fire("clubChat:message", {
        clubId: "club-a",
        message: { id: "club-club-a-4", username: "MePlayer",
            body: "mine live", kind: "message",
            createdAt: null, featuredBadge: null }
    });
    history = [...history,
        { id: "club-club-a-3", username: "PlayerTwo",
          body: "<b>live hello</b>", kind: "message" },
        { id: "club-club-a-4", username: "MePlayer",
          body: "mine live", kind: "message" }];
    await drawer4.refreshClub();
    check("I7 live-then-refetch keeps one copy of each",
        drawer4.clubMessages.filter(
            (m) => m.id === "club-club-a-4").length === 1 &&
        drawer4.clubMessages.filter(
            (m) => m.id === "club-club-a-3").length === 1 &&
        socket.handlerCount("clubChat:message") === 1);

    drawer4.close();
    check("I8 close removes the message handler",
        socket.handlerCount("clubChat:message") === 0 &&
        socket.handlerCount("clubChat:messageHidden") === 0);
    socket.fire("clubChat:message",
        liveMsg("club-club-a-5", "after close"));
    check("I9 after close, a live event appends nothing",
        !drawer4.clubMessages.some(
            (m) => m.id === "club-club-a-5"));
    drawer4.open("club");
    await tick(); await tick();
    socket.fire("clubChat:message",
        liveMsg("club-club-a-5", "after close"));
    check("I10 re-entry rebinds once, live append works",
        socket.handlerCount("clubChat:message") === 1 &&
        drawer4.clubMessages.some(
            (m) => m.id === "club-club-a-5") &&
        allText(drawer4.panes.club).includes("after close"));

    // Empty state: first live line replaces the placeholder.
    history = [];
    await drawer4.refreshClub();
    socket.fire("clubChat:message",
        liveMsg("club-club-a-6", "first live"));
    check("I11 first live line replaces the empty state",
        allText(drawer4.panes.club).includes("first live") &&
        !allText(drawer4.panes.club)
            .includes("No messages yet"));
    drawer4.close();
}


console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

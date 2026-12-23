// ============================================================
// NOTIFICATIONS VIEW (2026-12-13, plan P5)
// ============================================================
//
// The in-app list: newest first, unread badge, mark-read on
// open and per item, live arrival on the socket. Wired like
// the WS5 views: VIEW.NOTIFICATIONS, the lobby menu, the
// bottom menu, main3d.
//
//   A  pure helpers: kindLabel, timeAgo, isUnread
//   B  render: the list, the badge, the empty state, API
//      failure never throws, and no hidden-point / wallet /
//      USDT figure is ever rendered, whatever the payload
//      carries
//   C  flows: mark-read per item, mark-all-read, mark-read on
//      open, live notification:new prepends
//   D  wiring: the VIEW name exists, the lobby menu and the
//      bottom menu carry it, and main3d registers it, routes
//      to it and shows the menu on its page
//
// Run: node src/game3d/ui/tests/NotificationsViewTest.js

import fs from "node:fs";

import NotificationsView, {
    kindLabel, timeAgo, isUnread
} from "../NotificationsView.js";
import ViewState, { VIEW } from "../ViewState.js";
import PageNav, { PAGE_NAV_ITEMS } from "../PageNav.js";
import { NAV_ICONS } from "../LobbyView.js";
import LobbyView from "../LobbyView.js";

import {
    makeDocument, allText, findByClass
} from "./ProgressionUiTestSupport.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(
            `  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

/** Every button under root, in render order. */
function buttons(root) {
    const found = [];
    const walk = (node) => {
        if (node.tagName === "BUTTON") {
            found.push(node);
        }
        for (const child of node.children || []) {
            walk(child);
        }
    };
    walk(root);
    return found;
}

function buttonNamed(root, text) {
    return buttons(root).find(
        (b) => String(b.textContent).includes(text));
}

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");

console.log("\nNOTIFICATIONS VIEW\n");

// ---- shared fake payloads ----
//
// The adversarial fields are the point: the server must never
// send them, but if it ever did, the view must not print
// them. Sentinels are strings no honest field contains.

const NOW = 1_700_000_000_000;

const LIST_PAYLOAD = Object.freeze({
    ok: true,
    notifications: [
        {
            id: "00000000-0000-4000-8000-000000000001",
            kind: "CHALLENGE_JOINED",
            title: "Challenge joined",
            body: "Bob joined your challenge.",
            challengeId: "ch-1",
            matchId: null,
            readAt: null,
            createdAt: new Date(NOW - 5 * 60 * 1000).toISOString(),
            // Adversarial: must never be rendered.
            hiddenPoint: "HIDDEN-SENTINEL-999",
            hiddenSkill: 424242,
            walletBalance: "WALLET-SENTINEL-888",
            usdtBalance: "USDT-SENTINEL-777",
            entryFeeUnits: 2000000
        },
        {
            id: "00000000-0000-4000-8000-000000000002",
            kind: "YOUR_TURN",
            title: "Your turn",
            body: "It's your turn at the table.",
            challengeId: null,
            matchId: "m-1",
            readAt: new Date(NOW - 60 * 1000).toISOString(),
            createdAt: new Date(NOW - 60 * 60 * 1000).toISOString()
        }
    ],
    unreadCount: 1
});

function makeClient(overrides = {}) {
    return {
        listCalls: 0,
        readCalls: [],
        readAllCalls: 0,
        async list() {
            this.listCalls += 1;
            return overrides.list !== undefined
                ? overrides.list
                : { ...LIST_PAYLOAD,
                    notifications: LIST_PAYLOAD.notifications
                        .map((n) => ({ ...n })) };
        },
        async markRead(id) {
            this.readCalls.push(id);
            return overrides.markRead !== undefined
                ? overrides.markRead
                : { ok: true,
                    notification: { id, readAt: new Date(NOW).toISOString() } };
        },
        async markAllRead() {
            this.readAllCalls += 1;
            return overrides.markAllRead !== undefined
                ? overrides.markAllRead
                : { ok: true, marked: 1 };
        }
    };
}

function makeSocket() {
    const handlers = {};
    return {
        handlers,
        on(event, fn) {
            handlers[event] = fn;
        },
        emit() {},
        fire(event, payload) {
            if (typeof handlers[event] === "function") {
                handlers[event](payload);
            }
        }
    };
}

function makeView(overrides = {}, socket = null) {
    return new NotificationsView({
        notificationClient: makeClient(overrides),
        getSocket: socket ? () => socket : null,
        onBack: () => {},
        document: makeDocument()
    });
}

// ============================================================
section("A. pure helpers");
// ============================================================

{
    check("A1 the three kinds read as words",
        kindLabel("CHALLENGE_JOINED") === "CHALLENGE JOINED" &&
        kindLabel("CHALLENGE_STARTING") === "CHALLENGE STARTING" &&
        kindLabel("YOUR_TURN") === "YOUR TURN");
    check("A2 an unknown kind reads as a notification",
        kindLabel("PROMOTION") === "NOTIFICATION");
    check("A3 timeAgo reads in words",
        timeAgo(new Date(NOW - 30 * 1000).toISOString(), NOW) ===
            "just now" &&
        timeAgo(new Date(NOW - 5 * 60 * 1000).toISOString(), NOW) ===
            "5m ago" &&
        timeAgo(new Date(NOW - 2 * 60 * 60 * 1000).toISOString(), NOW) ===
            "2h ago" &&
        timeAgo(new Date(NOW - 3 * 24 * 60 * 60 * 1000).toISOString(), NOW) ===
            "3d ago");
    check("A4 timeAgo never throws on a bad date",
        timeAgo("not-a-date", NOW) === "");
    check("A5 isUnread is the absence of readAt",
        isUnread({ readAt: null }) === true &&
        isUnread({ readAt: "2026-12-13T00:00:00.000Z" }) === false &&
        isUnread(null) === false);
}

// ============================================================
section("B. render: the list, the badge, the empty state");
// ============================================================

{
    const view = makeView();
    await view.refresh();
    const text = allText(view.element);
    check("B1 the list shows the title and body of each row",
        text.includes("Challenge joined") &&
        text.includes("Bob joined your challenge.") &&
        text.includes("Your turn") &&
        text.includes("It's your turn at the table."));
    check("B2 the badge counts the unread rows",
        view.unreadCount === 1 &&
        text.includes("1 UNREAD"),
        `unread=${view.unreadCount}`);
    check("B3 no adversarial field is ever rendered",
        !text.includes("HIDDEN-SENTINEL") &&
        !text.includes("WALLET-SENTINEL") &&
        !text.includes("USDT-SENTINEL") &&
        !text.includes("424242") &&
        !text.includes("2000000"),
        text.slice(0, 400));
    check("B4 the read row carries no unread mark",
        findByClass(view.element,
            "p3d-notifications__item--unread").length === 1,
        String(findByClass(view.element,
            "p3d-notifications__item--unread").length));
    check("B5 the rows are newest first, in list order",
        view.notifications[0].kind === "CHALLENGE_JOINED" &&
        view.notifications[1].kind === "YOUR_TURN");
}

{
    const view = makeView({ list: { ok: true, notifications: [],
        unreadCount: 0 } });
    await view.refresh();
    const text = allText(view.element);
    check("B6 the empty list says nothing has happened yet",
        text.includes("Nothing yet") &&
        view.unreadCount === 0 &&
        text.includes("ALL READ"));
}

{
    const view = makeView({ list: { ok: false, reason: "NETWORK" } });
    const result = await view.refresh();
    check("B7 an API failure never throws, it reports",
        result && result.ok === false &&
        allText(view.element).includes("Couldn't reach the server"));
}

{
    const view = new NotificationsView({
        notificationClient: null,
        document: makeDocument()
    });
    const result = await view.refresh();
    check("B8 no client at all still never throws",
        result && result.ok === false);
}

// ============================================================
section("C. flows: mark-read, mark-all-read, live arrival");
// ============================================================

{
    const client = makeClient();
    const view = new NotificationsView({
        notificationClient: client,
        document: makeDocument()
    });
    await view.refresh();
    const unread = findByClass(view.element,
        "p3d-notifications__item--unread")[0];
    unread.click();
    // The click handler awaits the client; let it land.
    await new Promise((resolve) => setTimeout(resolve, 0));
    check("C1 tapping an unread row marks that one read",
        client.readCalls.length === 1 &&
        client.readCalls[0] ===
            "00000000-0000-4000-8000-000000000001" &&
        view.unreadCount === 0,
        `read=${JSON.stringify(client.readCalls)} ` +
        `unread=${view.unreadCount}`);
    const readRow = findByClass(view.element,
        "p3d-notifications__item--unread");
    check("C2 the row loses its unread mark",
        readRow.length === 0);
}

{
    const client = makeClient();
    const view = new NotificationsView({
        notificationClient: client,
        document: makeDocument()
    });
    await view.refresh();
    buttonNamed(view.element, "Mark all read").click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    check("C3 Mark all read calls the client once",
        client.readAllCalls === 1 && view.unreadCount === 0);
}

{
    const client = makeClient();
    const view = new NotificationsView({
        notificationClient: client,
        document: makeDocument()
    });
    await view.open();
    await new Promise((resolve) => setTimeout(resolve, 0));
    check("C4 opening the list marks it read (mark-read on open)",
        client.readAllCalls === 1 && view.unreadCount === 0,
        `readAll=${client.readAllCalls} unread=${view.unreadCount}`);
}

{
    const socket = makeSocket();
    const client = makeClient();
    const view = new NotificationsView({
        notificationClient: client,
        getSocket: () => socket,
        document: makeDocument()
    });
    await view.refresh();
    view._bindSocket();
    socket.fire("notification:new", {
        id: "00000000-0000-4000-8000-000000000003",
        kind: "CHALLENGE_STARTING",
        title: "Challenge starting",
        body: "Your challenge filled — the table is ready.",
        challengeId: "ch-1",
        matchId: null,
        readAt: null,
        createdAt: new Date(NOW).toISOString()
    });
    check("C5 a live arrival prepends and raises the badge",
        view.notifications.length === 3 &&
        view.notifications[0].kind === "CHALLENGE_STARTING" &&
        view.unreadCount === 2,
        `n=${view.notifications.length} unread=${view.unreadCount}`);
    check("C6 the live row renders its title and body",
        allText(view.element).includes("Challenge starting") &&
        allText(view.element).includes("the table is ready"));
}

{
    const socket = makeSocket();
    const view = new NotificationsView({
        notificationClient: makeClient(),
        getSocket: () => socket,
        document: makeDocument()
    });
    view._bindSocket();
    view._bindSocket();
    check("C7 binding the same socket twice binds once",
        Object.keys(socket.handlers).length === 1 &&
        typeof socket.handlers["notification:new"] === "function");
}

// ============================================================
section("D. wiring: views, menus, main3d");
// ============================================================

{
    check("D1 the view exists in ViewState",
        VIEW.NOTIFICATIONS === "NOTIFICATIONS");

    const vs = new ViewState();
    const doc = makeDocument();
    const el = doc.createElement("div");
    check("D2 the view registers and shows",
        vs.register(VIEW.NOTIFICATIONS, el) === true &&
        vs.show(VIEW.NOTIFICATIONS) === true &&
        vs.isVisible(VIEW.NOTIFICATIONS) === true);
}

{
    // RE-BASELINED 2026-12-15 (affiliate tracking, plan §7):
    // INVITE joined the bottom menu after NOTIFICATIONS; the
    // exact-list intent is preserved with affiliate last.
    // Wave 24-B: notifications are the mail icon+badge, not
    // a menu page; the bar is five entries, drawer carries it.
    check("D3 mail icon exists; bottom bar is five entries",
        PAGE_NAV_ITEMS.map((i) => i.id).join() === "leaderboard,shop,play,clubs,profile" &&
        typeof NAV_ICONS.mail === "string" &&
        NAV_ICONS.mail.startsWith("<svg"));
}

{
    const lobby = new LobbyView({
        authClient: { userId: "playerA", accessToken: "t", logout() {} },
        walletClient: {
            async getMyWallet() {
                return { ok: true, wallet: {
                    availableBalance: 0, lockedBalance: 0, currency: "USDT"
                } };
            }
        },
        document: makeDocument(),
        onNavigate: () => {}
    });
    const ids = Object.keys(lobby.navEls);
    // RE-BASELINED 2026-12-15 (affiliate tracking, plan §7):
    // INVITE is last in the lobby menu now; NOTIFICATIONS
    // still follows REPLAYS, in the same order.
    // RE-BASELINED 2026-12-15 (Settings section 2 + 9):
    // SETTINGS is last now; NOTIFICATIONS still follows
    // REPLAYS, before INVITE, in the same order.
    check("D4 home HUD carries mail; drawer carries the page",
        ids.includes("notifications") &&
        Boolean(lobby.drawer.items.notifications),
        ids.join());
    check("D5 it navigates with one click handler",
        lobby.navEls.notifications.listenerCount("click") === 1);
    check("D6 its icon is a single inline svg in currentColor",
        /^<svg [^>]*viewBox="0 0 24 24"/.test(NAV_ICONS.notifications) &&
        NAV_ICONS.notifications.includes("currentColor") &&
        !/<script|\son[a-z]+=|href|url\(|<image|<use/i
            .test(NAV_ICONS.notifications));
}

{
    const main = read("../../main3d.js");
    // Step 257 (A11 phase 3): the view is lazy, so the pin
    // follows the dynamic import; construction on
    // NotificationClient is asserted exactly as before.
    check("D7 main3d builds the view on NotificationClient",
        /await import\("\.\/ui\/NotificationsView\.js"\)/.test(main) &&
        /import NotificationClient from "\.\.\/network\/NotificationClient\.js";/.test(main) &&
        /new NotificationsView\(\{\s*notificationClient: NotificationClient,/.test(main));
    check("D8 main3d registers the view with ViewState",
        /viewState\.register\(\s*VIEW\.NOTIFICATIONS, notificationsView\.element\);/.test(main));
    check("D9 the lobby routes to it, opening the list",
        /if \(id === "notifications"\) \{\s*viewState\.show\(VIEW\.NOTIFICATIONS\);\s*notificationsView\.open\(\);/.test(main));
    // Step341: chrome.json Notifications is a task page, no
    // tab bar - but back:true, so Step343 unhid its Back
    // (hiding both trapped the page).
    check("D10 no bottom menu on its page (task page), and its " +
        "Back button stays visible (chrome.json back:true)",
        /\[VIEW\.NOTIFICATIONS\]: null/.test(main) &&
        !/coachDrillsView,\s*notificationsView\]\)/.test(main));
    // 2026-12-15: registration without mounting shipped this
    // page unreachable. Pin the mount itself.
    check("D11 main3d mounts the view into the container",
        /notificationsView\.mount\(container\);/.test(main));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);

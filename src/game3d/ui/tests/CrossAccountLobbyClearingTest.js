// ============================================================
// CROSS-ACCOUNT LOBBY / PREFERENCE CLEARING
// ============================================================
//
// Logout (and server-side session expiry, which reaches the
// sign-in screen without logout() running) must leave nothing
// of the previous account on the lobby: identity/UID DOM,
// balance, coins, season, streak, league, rewards, friends,
// watch list, unread badge, online count or the admin entry.
// Account-scoped refreshes still in flight at logout must
// drop their answers instead of landing on the next account,
// and must not block that account's own reads through the
// de-dupe slots. The account preference copy in main3d is
// bound to its owner the same way (source assertions: main3d
// cannot be imported without the canvas stack).
//
// Run: node src/game3d/ui/tests/CrossAccountLobbyClearingTest.js

import { readFileSync } from "node:fs";
import LobbyView, { BALANCE_UNAVAILABLE } from "../LobbyView.js";
import AppShell from "../AppShell.js";
import ViewState, { VIEW } from "../ViewState.js";

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}
function section(t) { console.log(`\n  -- ${t} --`); }

function makeNode(tag) {
    return {
        tagName: String(tag).toUpperCase(),
        className: "", textContent: "", children: [],
        listeners: {}, style: {}, value: "",
        disabled: false, type: "",
        appendChild(c) { this.children.push(c); return c; },
        append(...c) { this.children.push(...c); },
        addEventListener(ev, fn) {
            (this.listeners[ev] ||= []).push(fn);
        },
        removeEventListener(ev, fn) {
            this.listeners[ev] =
                (this.listeners[ev] || []).filter((f) => f !== fn);
        },
        listenerCount(ev) {
            return (this.listeners[ev] || []).length;
        },
        click() {
            for (const fn of this.listeners.click || []) fn();
        }
    };
}
function makeDocument() {
    return {
        head: makeNode("head"),
        byId: new Map(),
        createElement: (tag) => makeNode(tag),
        getElementById(id) { return this.byId.get(id) || null; }
    };
}
function allText(root) {
    const parts = [];
    const walk = (n) => {
        if (n.textContent) parts.push(n.textContent);
        for (const c of n.children || []) walk(c);
    };
    walk(root);
    return parts.join(" | ");
}
const deferred = () => {
    let release;
    const promise = new Promise((r) => { release = r; });
    return { promise, release };
};

console.log("\nCROSS-ACCOUNT LOBBY CLEARING\n");

// ------------------------------------------------------------
section("1. logout clears state and DOM");
// ------------------------------------------------------------
{
    const auth = {
        userId: "playerA", logoutCalls: 0,
        logout() { this.logoutCalls += 1; this.userId = null; }
    };
    const lobby = new LobbyView({
        authClient: auth,
        walletClient: {
            async getMyWallet() {
                return { ok: true, wallet: {
                    availableBalance: 17777777 } };
            }
        },
        document: makeDocument()
    });

    await lobby.refreshBalance();
    lobby.setIdentity({ username: "AliceA", level: 7,
        xp: 10, xpNext: 100, uid: "ABCDEF12" });
    lobby.setCoins(123);
    lobby.setSeasonProgress({ tier: "gold", rating: 500 });
    lobby.setStreak({ day: "DAY 3", note: "keep going" });
    lobby.setLeague({
        entries: [{ id: "a", username: "AliceA",
            position: 1, points: 9 }],
        me: { id: "a", position: 1, points: 9 },
        weekEnd: "2027-01-04"
    });
    lobby.setRewardsState({ claimedToday: false, coins: 123 });
    lobby.setNotificationUnread(5);
    lobby.setAdminReportsVisible(true);
    lobby.setWatchMatches([{
        matchId: "m1", entryFeeUnits: 100_000_000,
        players: [{ username: "SeatA" }, { username: "SeatB" }]
    }]);
    lobby._friends = {
        friends: [{ username: "FriendA", online: true }],
        incoming: [{ username: "RequestA" }]
    };
    lobby._renderFriends();
    lobby._activity = new Map([["2:1000000",
        { playing: 3, waiting: 1 }]]);
    lobby._online = 42;
    lobby._renderActivity();

    check("1a fixture populated",
        lobby.identityNameEl.textContent === "AliceA" &&
        lobby._notificationUnread === 5 &&
        lobby._adminReportsVisible === true);

    lobby.logout();

    check("1b identity fields and DOM reset",
        lobby._identity === null && lobby._uid === null &&
        lobby.identityNameEl.textContent === "8BALLX" &&
        lobby.avatarEl.textContent === "8" &&
        lobby.identityLevelEl.textContent === "PLAYER" &&
        lobby.uidEl.textContent === "UID —" &&
        lobby.userEl.textContent === "Player");
    check("1c drawer identity reset",
        lobby.drawer._identity.username === null &&
        lobby.drawer._identity.uid === null);
    check("1d balance, coins, season, streak cleared",
        lobby.balanceEl.textContent === BALANCE_UNAVAILABLE &&
        lobby._balanceUnits === null &&
        lobby._coins === null && lobby._season === null &&
        lobby._streakWords === null);
    check("1e league and rewards cleared",
        lobby._homeLeague === null &&
        lobby._homeRewards === null);
    check("1f badge and admin entry cleared",
        lobby._notificationUnread === null &&
        lobby._adminReportsVisible === false &&
        lobby.drawer._adminSection.className
            .includes("--hidden"));
    check("1g friends, watch, counts cleared",
        lobby._friends === null &&
        lobby._watchMatches === null &&
        lobby._activity === null && lobby._online === null);
    const text = allText(lobby.element);
    check("1h no previous-account words left in the DOM",
        !text.includes("AliceA") && !text.includes("ABCDEF12") &&
        !text.includes("FriendA") && !text.includes("SeatA"),
        text.slice(0, 200));
}

// ------------------------------------------------------------
section("2. in-flight answers never land on the next account");
// ------------------------------------------------------------
{
    const walletGate = deferred();
    const friendsGate = deferred();
    const mailGate = deferred();
    const activityGate = deferred();
    let walletCalls = 0;
    const auth = {
        userId: "playerA",
        logout() { this.userId = null; }
    };
    const lobby = new LobbyView({
        authClient: auth,
        walletClient: {
            async getMyWallet() {
                walletCalls += 1;
                if (walletCalls === 1) {
                    await walletGate.promise;
                    return { ok: true, wallet: {
                        availableBalance: 17777777 } };
                }
                return { ok: true, wallet: {
                    availableBalance: 5000000 } };
            }
        },
        friendsClient: {
            async getFriends() {
                await friendsGate.promise;
                return { ok: true,
                    friends: [{ username: "FriendA" }],
                    incoming: [] };
            }
        },
        notificationsClient: {
            async list() {
                await mailGate.promise;
                return { ok: true, unreadCount: 9 };
            }
        },
        activityClient: {
            async getActivity() {
                await activityGate.promise;
                return { ok: true, online: 42, tables: [
                    { size: 2, entryFeeUnits: 1000000,
                        playing: 3, waiting: 1 }] };
            }
        },
        document: makeDocument()
    });

    const pending = [
        lobby.refreshBalance(),
        lobby.refreshFriends(),
        lobby.refreshNotificationUnread(),
        lobby.refreshActivity()
    ];

    lobby.logout();
    // The next account signs in before A's answers arrive.
    auth.userId = "playerB";
    walletGate.release();
    friendsGate.release();
    mailGate.release();
    activityGate.release();
    await Promise.all(pending);

    check("2a stale balance dropped",
        lobby._balanceUnits === null &&
        lobby.balanceEl.textContent === BALANCE_UNAVAILABLE);
    check("2b stale friends dropped", lobby._friends === null);
    check("2c stale badge dropped",
        lobby._notificationUnread === null);
    check("2d stale counts dropped",
        lobby._activity === null && lobby._online === null);

    // The de-dupe slot was freed at logout: B's own read runs
    // instead of joining A's promise.
    await lobby.refreshBalance();
    check("2e next account's balance read runs fresh",
        walletCalls === 2 && lobby._balanceUnits === 5000000,
        `calls=${walletCalls} units=${lobby._balanceUnits}`);
}

// ------------------------------------------------------------
section("3. session expiry clears the lobby too");
// ------------------------------------------------------------
{
    const viewState = new ViewState();
    for (const name of Object.values(VIEW)) {
        viewState.register(name,
            { style: { display: "" }, remove() {} });
    }
    let cleared = 0;
    const shell = new AppShell({
        viewState,
        authClient: {
            accessToken: "tok", userId: "playerA",
            logout() { this.accessToken = null; }
        },
        networkManager: {
            socket: null, matchId: "m", matchPlayers: [1]
        },
        loginView: { onSuccess: null, reset() {} },
        lobbyView: {
            onLogout: null,
            clearAccountState() { cleared += 1; },
            refreshBalance() { return Promise.resolve(null); }
        }
    });

    shell._onAuthExpired(new Error("revoked elsewhere"));
    check("3a expiry clears lobby account state",
        cleared === 1 &&
        viewState.getCurrentView() === VIEW.LOGIN);

    shell._afterLogout();
    check("3b after-logout clears defensively too",
        cleared === 2);
}

// ------------------------------------------------------------
section("4. account preferences are owner-bound (main3d)");
// ------------------------------------------------------------
{
    const main = readFileSync(
        new URL("../../main3d.js", import.meta.url), "utf8");
    check("4a account copy carries its owner",
        main.includes("accountPreferencesUserId"));
    check("4b apply only uses the signed-in owner's copy",
        main.includes("account: currentAccountPreferences()"));
    check("4c refresh drops answers after a switch",
        main.includes("AuthClient.userId !== refreshUserId"));
    check("4d patch drops answers after a switch",
        main.includes("AuthClient.userId !== patchUserId"));
    check("4e signed-out refresh forgets the account copy",
        /if \(!AuthClient\.accessToken\) \{\s*\/\/ Signed out/.test(main));
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);

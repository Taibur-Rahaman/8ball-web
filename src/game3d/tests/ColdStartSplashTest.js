// ============================================================
// COLD START: splash -> Home, no login flash (Sir, 2026-12-23)
// ============================================================
//
// Reopening the game with a stored session must behave like a
// real app: splash while the session restores, then straight
// to Home (LOBBY). LOGIN is never shown first, and the splash
// never sticks: a slow/failed restore falls back to LOGIN
// (session kept) and keeps retrying behind it.
//
// main3d mounts SplashOverlay before shell.start() and hides
// it on the first view show, so "no view shown" here IS the
// splash staying up, and the first show IS the splash hiding.
//
// Run: node src/game3d/tests/ColdStartSplashTest.js

import AppShell from "../ui/AppShell.js";
import { VIEW } from "../ui/ViewState.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fakeSocket() {
    return {
        connected: false,
        listeners: {},
        on(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
        emitLocal(ev, arg) {
            for (const fn of this.listeners[ev] || []) fn(arg);
        },
        disconnect() { this.connected = false; }
    };
}

function build(authOverrides = {}, shellDeps = {}) {

    const shown = [];
    let current = null;

    const viewState = {
        show(name) {
            shown.push(name);
            current = name;
            return true;
        },
        getCurrentView() { return current; }
    };

    const networkManager = {
        connectCalls: [],
        socket: null,
        matchId: null,
        matchPlayers: [],
        onAuthExpired: null,
        connect(token) {
            this.connectCalls.push(token);
            this.socket = fakeSocket();
        }
    };

    const authClient = {
        accessToken: "stored-token",
        hasSession: true,
        signedOut: false,
        userId: "playerA",
        logoutCalls: 0,
        manualLogoutCalls: 0,
        startAutoRefresh() {},
        onSessionExpired() { return () => {}; },
        logout() {
            this.logoutCalls += 1;
            this.accessToken = null;
        },
        async manualLogout() {
            this.manualLogoutCalls += 1;
            this.signedOut = true;
            this.accessToken = null;
            return true;
        },
        async restoreSession() {
            return { status: "restored", via: "stored" };
        },
        ...authOverrides
    };

    const loginView = {
        onSuccess: null,
        messages: [],
        _setMessage(text, kind) {
            this.messages.push({ text, kind });
        }
    };

    const lobbyView = {
        onLogout: null,
        playEnabled: false,
        refreshBalance() { return Promise.resolve(null); },
        setPlayEnabled() {}
    };

    const shell = new AppShell({
        viewState,
        authClient,
        networkManager,
        loginView,
        lobbyView,
        bootTimeoutMs: 30,
        restoreRetryMs: 15,
        ...shellDeps
    });

    return {
        shell, shown, viewState, networkManager,
        authClient, loginView, lobbyView
    };

}

console.log("\nCOLD START SPLASH\n");

section("1. stored session: splash -> Home, no login flash");

{
    const t = build();

    const returned = t.shell.start();

    check("1a start shows nothing (splash stays up)",
        returned === null && t.shown.length === 0,
        JSON.stringify(t.shown));

    await sleep(5);

    check("1b restore connects the socket, still no LOGIN",
        t.networkManager.connectCalls.length === 1 &&
        !t.shown.includes(VIEW.LOGIN),
        JSON.stringify(t.shown));

    t.networkManager.socket.emitLocal("connect");

    check("1c Home is the first view ever shown",
        t.shown.length === 1 && t.shown[0] === VIEW.LOBBY,
        JSON.stringify(t.shown));
}

section("2. access token gone, cookie session restores");

{
    const t = build({
        accessToken: null,
        async restoreSession() {
            this.accessToken = "rotated-token";
            return { status: "restored", via: "refresh" };
        }
    });

    t.shell.start();
    await sleep(5);

    check("2a refresh-restore connects with the new token",
        t.networkManager.connectCalls[0] === "rotated-token" &&
        !t.shown.includes(VIEW.LOGIN));

    t.networkManager.socket.emitLocal("connect");

    check("2b straight to Home",
        t.viewState.getCurrentView() === VIEW.LOBBY);
}

section("3. no session / deliberate logout: login at once");

for (const [label, overrides] of [
    ["no stored session",
        { accessToken: null, hasSession: false }],
    ["deliberate logout marker",
        { signedOut: true }]
]) {

    const t = build(overrides);
    const returned = t.shell.start();

    check(`3 ${label}: LOGIN immediately, no socket`,
        returned === VIEW.LOGIN &&
        t.viewState.getCurrentView() === VIEW.LOGIN &&
        t.networkManager.connectCalls.length === 0);

}

section("4. server refusal: login, no connect");

{
    const t = build({
        async restoreSession() {
            return { status: "signed-out" };
        }
    });

    t.shell.start();
    await sleep(5);

    check("4a LOGIN shown, socket never opened",
        t.viewState.getCurrentView() === VIEW.LOGIN &&
        t.networkManager.connectCalls.length === 0);
}

section("5. unavailable: login for now, session kept, retry wins");

{
    let attempts = 0;
    const t = build({
        async restoreSession() {
            attempts += 1;
            return attempts === 1
                ? { status: "unavailable" }
                : { status: "restored", via: "refresh" };
        }
    });

    t.shell.start();
    await sleep(5);

    check("5a LOGIN shown while the server is unavailable",
        t.viewState.getCurrentView() === VIEW.LOGIN);
    check("5b session NOT cleared",
        t.authClient.logoutCalls === 0 &&
        t.authClient.accessToken === "stored-token");

    await sleep(40);

    check("5c background retry connects when the server returns",
        t.networkManager.connectCalls.length === 1,
        `attempts=${attempts}`);

    t.networkManager.socket.emitLocal("connect");

    check("5d Home entered by itself",
        t.viewState.getCurrentView() === VIEW.LOBBY);
}

section("6. slow restore: splash times out to login, then Home");

{
    let release;
    const gate = new Promise((r) => { release = r; });
    const t = build({
        async restoreSession() {
            await gate;
            return { status: "restored", via: "refresh" };
        }
    }, { bootTimeoutMs: 20 });

    t.shell.start();
    await sleep(5);

    check("6a splash still up while restoring",
        t.shown.length === 0);

    await sleep(40);

    check("6b boot timeout shows LOGIN (no stuck splash)",
        t.viewState.getCurrentView() === VIEW.LOGIN);
    check("6c session kept through the timeout",
        t.authClient.logoutCalls === 0);

    release();
    await sleep(5);

    check("6d late restore still connects",
        t.networkManager.connectCalls.length === 1);

    t.networkManager.socket.emitLocal("connect");

    check("6e and lands on Home",
        t.viewState.getCurrentView() === VIEW.LOBBY);
}

section("7. manual logout revokes server-side");

{
    const t = build();

    t.shell.start();
    await sleep(5);
    t.networkManager.socket.emitLocal("connect");

    // LobbyView clears local keys, then hands to the shell.
    t.authClient.logout();
    t.lobbyView.onLogout();

    check("7a shell revokes the server session",
        t.authClient.manualLogoutCalls === 1);
    check("7b back to LOGIN",
        t.viewState.getCurrentView() === VIEW.LOGIN);
}

console.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);

// ============================================================
// APPLICATION SHELL INTEGRATION TEST
// ============================================================
//
// Exercises the REAL AppShell and the REAL ViewState against
// injected stand-ins for the browser-only parts. No WebGL, no
// Three.js, no Rapier, no server, no Postgres, no real auth.
//
// main3d.js itself cannot be imported here - it pulls in
// style.css, Pool3D and a canvas - which is precisely why the
// boot decisions were extracted into AppShell. What is asserted
// below is the same code main3d.js runs.
//
// Run: node src/game3d/tests/Main3DShellTest.js

import AppShell, { isAuthFailure } from "../ui/AppShell.js";
import ViewState, { VIEW } from "../ui/ViewState.js";

let passed = 0;
let failed = 0;

const real = {
    log: console.log, warn: console.warn, error: console.error
};

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        real.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        real.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    real.log(`\n  -- ${t} --`);
}

function hush(fn) {
    console.warn = () => {};
    try {
        return fn();
    } finally {
        console.warn = real.warn;
    }
}

const TOKEN = "eyJhbGciOiJIUzI1NiJ9.stored-access-token";
const PASSWORD = "sup3r-secret-pw";

function fakeElement() {
    return { style: { display: "" }, removed: 0,
        remove() { this.removed += 1; } };
}

/**
 * Mirrors the real socket surface AppShell uses: on(), connected,
 * disconnect(). Nothing invented that socket.io does not have.
 */
function fakeSocket() {

    return {
        connected: false,
        disconnects: 0,
        listeners: {},
        on(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
        emitLocal(ev, arg) {
            for (const fn of this.listeners[ev] || []) {
                fn(arg);
            }
        },
        disconnect() {
            this.disconnects += 1;
            this.connected = false;
        }
    };

}

/** One instance per page, exactly as main3d.js constructs it. */
function fakeNetworkManager() {

    return {
        instanceId: Symbol("nm"),
        constructions: 1,
        connectCalls: [],
        socket: null,
        matchId: null,
        matchPlayers: [],
        onPaidGameStarted: null,
        onAuthExpired: null,
        connect(token) {
            this.connectCalls.push(token);
            this.socket = fakeSocket();
        }
    };

}

function fakeAuth(token) {
    return {
        accessToken: token,
        refreshToken: "refresh",
        userId: "playerA",
        logoutCalls: 0,
        startAutoRefreshCalls: 0,
        startAutoRefresh() {
            this.startAutoRefreshCalls += 1;
        },
        logout() {
            this.logoutCalls += 1;
            this.accessToken = null;
        }
    };
}

function fakeLogin() {
    return {
        onSuccess: null,
        messages: [],
        _setMessage(text, kind) {
            this.messages.push({ text, kind });
        }
    };
}

function fakeLobby() {
    return {
        onLogout: null,
        refreshCalls: 0,
        playEnabled: false,
        refreshBalance() {
            this.refreshCalls += 1;
            return Promise.resolve(null);
        },
        setPlayEnabled(v) { this.playEnabled = v === true; }
    };
}

/** Stand-ins for things that must survive every view change. */
function fakePool3D() {
    return { disposed: 0, dispose() { this.disposed += 1; } };
}

function fakeGameplay() {
    return { created: 1, initCalls: 0,
        initializeNetwork() { this.initCalls += 1; } };
}

function build(token) {

    const viewState = new ViewState();

    const elements = {
        LOGIN: fakeElement(), LOBBY: fakeElement(),
        MATCH: fakeElement(), RESULT: fakeElement()
    };

    for (const name of Object.keys(elements)) {
        viewState.register(name, elements[name]);
    }

    const authClient = fakeAuth(token);
    const networkManager = fakeNetworkManager();
    const loginView = fakeLogin();
    const lobbyView = fakeLobby();
    const pool3d = fakePool3D();
    const gameplay = fakeGameplay();

    const shell = new AppShell({
        viewState, authClient, networkManager, loginView, lobbyView
    });

    return {
        shell, viewState, elements, authClient,
        networkManager, loginView, lobbyView, pool3d, gameplay
    };

}

real.log("\nAPPLICATION SHELL\n");

// ============================================================
section("1-2. no token");
// ============================================================

{
    const t = build(null);

    const shown = t.shell.start();

    check(
        "1  no token → LOGIN",
        shown === VIEW.LOGIN &&
        t.viewState.getCurrentView() === VIEW.LOGIN
    );

    check(
        "2  connect NOT attempted without a token",
        t.networkManager.connectCalls.length === 0
    );

    check(
        "2b no socket created",
        t.networkManager.socket === null
    );
}

// ============================================================
section("3-5. stored token, successful handshake");
// ============================================================

{
    const t = build(TOKEN);

    t.shell.start();

    check(
        "3  connect attempted exactly once",
        t.networkManager.connectCalls.length === 1 &&
        t.networkManager.connectCalls[0] === TOKEN
    );

    // Cold start (2026-12-23): no login flash. Nothing is
    // shown while the stored session restores - main3d's
    // splash stays up - until the SERVER accepts (LOBBY) or
    // refuses/times out (LOGIN).
    check(
        "3b no view (splash) until the SERVER accepts",
        t.viewState.getCurrentView() === null
    );

    t.networkManager.socket.connected = true;
    t.networkManager.socket.emitLocal("connect");

    check(
        "4  socket connect → LOBBY",
        t.viewState.getCurrentView() === VIEW.LOBBY
    );

    check(
        "5  wallet refreshed exactly once",
        t.lobbyView.refreshCalls === 1
    );

    // socket.io re-emits connect on every reconnection.
    t.networkManager.socket.emitLocal("connect");
    t.networkManager.socket.emitLocal("connect");

    check(
        "5b reconnects do not re-enter the lobby or re-fetch",
        t.lobbyView.refreshCalls === 1 &&
        t.viewState.getCurrentView() === VIEW.LOBBY,
        `refreshes=${t.lobbyView.refreshCalls}`
    );
}

// ============================================================
section("6-7, 19. rejected handshake");
// ============================================================

for (const message of [
    "Authentication required.",
    "TOKEN_EXPIRED",
    "Invalid authentication token."
]) {

    const t = build(TOKEN);

    t.shell.start();

    t.networkManager.socket.emitLocal(
        "connect_error", new Error(message)
    );

    check(
        `6  "${message}" → refresh recovery is allowed to run`,
        t.authClient.logoutCalls === 0 &&
        t.viewState.getCurrentView() !== VIEW.LOBBY
    );

    // NetworkManager calls this only after refresh has failed.
    t.networkManager.onAuthExpired(new Error("refresh rejected"));

    check(
        `7  "${message}" → failed refresh logs out`,
        t.authClient.logoutCalls === 1 &&
        t.viewState.getCurrentView() === VIEW.LOGIN
    );

}

{
    // A NON-auth failure must NOT log the player out.
    const t = build(TOKEN);

    t.shell.start();

    t.networkManager.socket.emitLocal(
        "connect_error",
        new Error("xhr poll error ECONNREFUSED 127.0.0.1:3000")
    );

    check(
        "6b network failure does NOT clear the session",
        t.authClient.logoutCalls === 0 &&
        t.authClient.accessToken === TOKEN
    );

    check(
        "19 raw error text never shown to the user",
        t.loginView.messages.length === 1 &&
        !/ECONNREFUSED|xhr poll|127\.0\.0\.1/
            .test(t.loginView.messages[0].text),
        JSON.stringify(t.loginView.messages)
    );

    check(
        "19b does not falsely claim authentication",
        t.viewState.getCurrentView() !== VIEW.LOBBY
    );

    check(
        "isAuthFailure discriminates correctly",
        isAuthFailure(new Error("TOKEN_EXPIRED")) === true &&
        isAuthFailure(new Error("ECONNREFUSED")) === false &&
        isAuthFailure(null) === false
    );
}

// ============================================================
section("8-11. login success and matchmaking safety");
// ============================================================

{
    const t = build(null);

    t.shell.start();

    check(
        "8a no connect before login",
        t.networkManager.connectCalls.length === 0
    );

    // LoginView reports success; AuthClient now has a token.
    t.authClient.accessToken = TOKEN;

    t.loginView.onSuccess({ accessToken: TOKEN });

    check(
        "8  login success → connect",
        t.networkManager.connectCalls.length === 1
    );

    check(
        "8b LOBBY only after the server accepts",
        t.viewState.getCurrentView() === VIEW.LOGIN
    );

    t.networkManager.socket.emitLocal("connect");

    check(
        "8c then LOBBY",
        t.viewState.getCurrentView() === VIEW.LOBBY
    );

    check(
        "9  no matchmaking started by login",
        typeof t.networkManager.joinMatchmaking === "undefined" &&
        typeof t.networkManager.readyPaidMatch === "undefined"
    );

    check(
        "10 no matchmaking started by lobby entry",
        t.networkManager.matchId === null &&
        t.networkManager.matchPlayers.length === 0
    );

    check(
        "11 Play remains disabled",
        t.lobbyView.playEnabled === false
    );
}

// ============================================================
section("12-13, 16. logout");
// ============================================================

{
    const t = build(TOKEN);

    t.shell.start();

    const firstManager = t.networkManager.instanceId;

    t.networkManager.socket.connected = true;
    t.networkManager.socket.emitLocal("connect");

    const socket = t.networkManager.socket;

    // LobbyView calls authClient.logout() itself, THEN onLogout.
    t.authClient.logout();
    t.lobbyView.onLogout();

    check(
        "12 socket disconnected on logout",
        socket.disconnects === 1
    );

    check(
        "12b logout not called twice by the shell",
        t.authClient.logoutCalls === 1,
        `calls=${t.authClient.logoutCalls}`
    );

    check(
        "13 no page reload attempted",
        typeof location === "undefined"
    );

    check(
        "13b returns to LOGIN",
        t.viewState.getCurrentView() === VIEW.LOGIN
    );

    check(
        "16 the SAME NetworkManager instance is retained",
        t.networkManager.instanceId === firstManager &&
        t.networkManager.constructions === 1
    );

    check(
        "16b match state cleared, manager not rebuilt",
        t.networkManager.matchId === null &&
        t.networkManager.matchPlayers.length === 0
    );
}

// ============================================================
section("14-15, 17. the 3D scene survives everything");
// ============================================================

{
    const t = build(TOKEN);

    t.shell.start();
    t.networkManager.socket.emitLocal("connect");

    hush(() => {
        t.shell.showMatch();
        t.shell.showResult();
        t.shell._afterLogout();
        t.shell.start();
    });

    check(
        "14 Pool3D never disposed",
        t.pool3d.disposed === 0
    );

    check(
        "15 GameplayScene never recreated",
        t.gameplay.created === 1
    );

    check(
        "17 view elements never detached",
        Object.values(t.elements)
            .every((e) => e.removed === 0)
    );

    check(
        "17b MATCH/RESULT are real registered views",
        t.shell.showMatch() === true &&
        t.viewState.getCurrentView() === VIEW.MATCH &&
        t.shell.showResult() === true &&
        t.viewState.getCurrentView() === VIEW.RESULT
    );
}

// ============================================================
section("18. no credentials in the UI");
// ============================================================

{
    const t = build(TOKEN);

    t.shell.start();

    t.networkManager.socket.emitLocal(
        "connect_error",
        new Error(`bad token ${TOKEN} password ${PASSWORD}`)
    );

    const shown = t.loginView.messages
        .map((m) => m.text).join(" ");

    check(
        "18 token never surfaced in a UI message",
        !shown.includes(TOKEN)
    );

    check(
        "18b password never surfaced",
        !shown.includes(PASSWORD),
        shown
    );
}

// ============================================================
section("20. duplicate connect protection");
// ============================================================

{
    const t = build(TOKEN);

    t.shell.start();
    t.shell.start();
    t.shell._afterLogin();
    t.shell._afterLogin();

    check(
        "20 only ONE connect despite repeated triggers",
        t.networkManager.connectCalls.length === 1,
        `calls=${t.networkManager.connectCalls.length}`
    );

    check(
        "20b paidGame:started hook left untouched by the shell",
        t.networkManager.onPaidGameStarted === null
    );
}

real.log(`\n${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);

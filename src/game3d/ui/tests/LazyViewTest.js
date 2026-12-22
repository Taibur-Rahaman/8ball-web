// ============================================================
// LAZY VIEW (Wave 8 perf, 2026-12-15)
// ============================================================
//
// Run: node src/game3d/ui/tests/LazyViewTest.js

import { createLazyView } from "../lazyView.js";
import ViewState, { VIEW } from "../ViewState.js";
import { makeDocument, makeNode } from "./ProgressionUiTestSupport.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

console.log("\nLAZY VIEW\n");

const doc = makeDocument();

// A. placeholder first, real element swapped in on entry,
//    re-registered + re-shown, refresh delegated.
{
    const viewState = new ViewState();
    const container = makeNode("div");
    let loads = 0;
    const calls = [];
    const realElement = makeNode("div");
    realElement.className = "p3d-scrim p3d-seasons";
    const backButton = makeNode("button");

    const lazy = createLazyView({
        doc, viewState, viewName: VIEW.SEASONS,
        load: async () => {
            loads += 1;
            return {
                element: realElement,
                backButton,
                refresh: (...a) => calls.push(["refresh", ...a])
            };
        }
    });

    lazy.mount(container);
    viewState.register(VIEW.SEASONS, lazy.element);
    viewState.show(VIEW.SEASONS);

    check("A1 placeholder is what boot registers/mounts",
        container.children.includes(lazy.element) &&
        viewState.views.get(VIEW.SEASONS) === lazy.element &&
        loads === 0);

    await lazy.refresh();

    check("A2 first entry loads once and delegates refresh",
        loads === 1 && calls.length === 1 &&
        calls[0][0] === "refresh");
    check("A3 real element swapped in, placeholder gone",
        container.children.includes(realElement) &&
        !container.children.includes(lazy.element));
    check("A4 real element re-registered and visible as current",
        viewState.views.get(VIEW.SEASONS) === realElement &&
        viewState.getCurrentView() === VIEW.SEASONS &&
        realElement.style.display !== "none");
    check("A5 back button hidden like the eager pages",
        backButton.style.display === "none");

    await lazy.refresh();
    check("A6 second entry reuses the loaded view",
        loads === 1 && calls.length === 2);
}

// B. preload loads without delegating; load()/open() delegate.
{
    const calls = [];
    const lazy = createLazyView({
        doc,
        load: async () => ({
            element: makeNode("div"),
            load: () => calls.push("load"),
            open: () => calls.push("open")
        })
    });
    const host = makeNode("div");
    lazy.mount(host);
    await lazy.preload();
    check("B1 preload swaps in without calling entry methods",
        calls.length === 0 &&
        host.children.length === 1 &&
        host.children[0] !== lazy.element);
    await lazy.load();
    await lazy.open();
    check("B2 load/open delegate after preload",
        calls.join() === "load,open");
}

// C. a failed load is retried on next entry, not cached.
{
    let attempts = 0;
    const lazy = createLazyView({
        doc,
        load: async () => {
            attempts += 1;
            if (attempts === 1) {
                throw new Error("chunk gone");
            }
            return {
                element: makeNode("div"),
                refresh: () => "ok"
            };
        }
    });
    lazy.mount(makeNode("div"));
    const first = await lazy.refresh();
    const second = await lazy.refresh();
    check("C1 failure resolves null, retry succeeds",
        first === null && second === "ok" && attempts === 2);
}

// D. hideBackButton:false keeps a visible Back button
//    (AdminReportsView, Step 253); the default still hides.
{
    const backButton = makeNode("button");
    const lazy = createLazyView({
        doc, hideBackButton: false,
        load: async () => ({
            element: makeNode("div"),
            backButton,
            refresh: () => "ok"
        })
    });
    lazy.mount(makeNode("div"));
    await lazy.refresh();
    check("D1 hideBackButton:false leaves Back visible",
        backButton.style.display !== "none");
}


// E. setBalances queues + merges before load without
//    triggering it, replays before the entry refresh, and
//    calls through directly after load (Step 255:
//    LeaderboardView pill must not be stale on first open,
//    and refreshHud must not download the chunk).
{
    let loads = 0;
    const calls = [];
    const lazy = createLazyView({
        doc,
        load: async () => {
            loads += 1;
            return {
                element: makeNode("div"),
                setBalances: (b) =>
                    calls.push(["setBalances", b]),
                refresh: () => calls.push(["refresh"])
            };
        }
    });
    lazy.mount(makeNode("div"));
    lazy.setBalances({ usdt: "1.00" });
    lazy.setBalances({ coins: 42 });
    lazy.setBalances({ usdt: "2.50" });
    check("E1 setBalances before load does not load",
        loads === 0 && calls.length === 0);
    await lazy.refresh(1);
    check("E2 merged balances replay once, latest per key, before refresh",
        calls.length === 2 &&
        calls[0][0] === "setBalances" &&
        calls[0][1].usdt === "2.50" &&
        calls[0][1].coins === 42 &&
        calls[1][0] === "refresh");
    lazy.setBalances({ coins: 43 });
    check("E3 setBalances after load calls through",
        calls.length === 3 &&
        calls[2][1].coins === 43 &&
        !("usdt" in calls[2][1]));
}

// F. _status / showChallengeHint queue latest-wins before
//    load without triggering it (Step 255: FriendsView
//    watch/result paths must not drop or download).
{
    let loads = 0;
    const calls = [];
    const make = () => createLazyView({
        doc,
        load: async () => {
            loads += 1;
            return {
                element: makeNode("div"),
                _status: (t, tone) =>
                    calls.push(["_status", t, tone]),
                showChallengeHint: () =>
                    calls.push(["showChallengeHint"]),
                refresh: () => calls.push(["refresh"])
            };
        }
    });
    const a = make();
    a.mount(makeNode("div"));
    a.showChallengeHint();
    a._status("Watch unavailable", "bad");
    check("F1 status calls before load do not load",
        loads === 0 && calls.length === 0);
    await a.refresh();
    check("F2 latest status wins over earlier hint, before refresh",
        calls.length === 2 &&
        calls[0].join() === "_status,Watch unavailable,bad" &&
        calls[1][0] === "refresh");
    a._status("after", "good");
    check("F3 _status after load calls through",
        calls.length === 3 && calls[2][1] === "after");

    calls.length = 0;
    const b = make();
    b.mount(makeNode("div"));
    b._status("stale", "bad");
    b.showChallengeHint();
    await b.refresh();
    check("F4 hint wins over earlier status",
        calls.length === 2 &&
        calls[0][0] === "showChallengeHint");

    calls.length = 0;
    const c = make();
    c.mount(makeNode("div"));
    c._status("stale", "bad");
    c._status("");
    await c.refresh();
    check("F5 queued empty status still replays (clears)",
        calls.length === 2 &&
        calls[0][0] === "_status" && calls[0][1] === "");
}

// G. a failed load keeps the queue for the retry.
{
    let attempts = 0;
    const calls = [];
    const lazy = createLazyView({
        doc,
        load: async () => {
            attempts += 1;
            if (attempts === 1) {
                throw new Error("chunk gone");
            }
            return {
                element: makeNode("div"),
                setBalances: (b) =>
                    calls.push(["setBalances", b.usdt]),
                _status: (t) => calls.push(["_status", t]),
                refresh: () => "ok"
            };
        }
    });
    lazy.mount(makeNode("div"));
    lazy.setBalances({ usdt: "9.99" });
    lazy._status("queued", "good");
    const first = await lazy.refresh();
    check("G1 failed load drops nothing and replays nothing",
        first === null && calls.length === 0);
    const second = await lazy.refresh();
    check("G2 retry replays the kept queue",
        second === "ok" && attempts === 2 &&
        calls.length === 2 &&
        calls[0].join() === "setBalances,9.99" &&
        calls[1].join() === "_status,queued");
}

// H. setPreferences / setStatus queue before load without
//    triggering it, replay preferences-then-status before
//    the entry refresh, latest wins, and call through after
//    load (Step 257: SettingsView preference persistence
//    runs from boot and must neither drop state nor
//    download the chunk).
{
    let loads = 0;
    const calls = [];
    const lazy = createLazyView({
        doc,
        load: async () => {
            loads += 1;
            return {
                element: makeNode("div"),
                setPreferences: (p) =>
                    calls.push(["setPreferences", p]),
                setStatus: (t) =>
                    calls.push(["setStatus", t]),
                refresh: () => calls.push(["refresh"])
            };
        }
    });
    lazy.mount(makeNode("div"));
    lazy.setPreferences({ sound: true, haptics: true });
    lazy.setPreferences({ sound: false });
    lazy.setStatus("Saved on this device.");
    lazy.setStatus("Saved to your account.");
    check("H1 settings state before load does not load",
        loads === 0 && calls.length === 0);
    await lazy.refresh();
    check("H2 merged preferences replay once, latest per key, before status and refresh",
        calls.length === 3 &&
        calls[0][0] === "setPreferences" &&
        calls[0][1].sound === false &&
        calls[0][1].haptics === true &&
        calls[1].join() ===
            "setStatus,Saved to your account." &&
        calls[2][0] === "refresh");
    lazy.setPreferences({ haptics: false });
    lazy.setStatus("");
    check("H3 settings state after load calls through",
        calls.length === 5 &&
        calls[3][1].haptics === false &&
        !("sound" in calls[3][1]) &&
        calls[4][0] === "setStatus" && calls[4][1] === "");
}

// I. a queued empty settings status still replays, and a
//    failed load keeps the settings queue for the retry.
{
    let attempts = 0;
    const calls = [];
    const lazy = createLazyView({
        doc,
        load: async () => {
            attempts += 1;
            if (attempts === 1) {
                throw new Error("chunk gone");
            }
            return {
                element: makeNode("div"),
                setPreferences: (p) =>
                    calls.push(["setPreferences", p.sound]),
                setStatus: (t) =>
                    calls.push(["setStatus", t]),
                refresh: () => "ok"
            };
        }
    });
    lazy.mount(makeNode("div"));
    lazy.setPreferences({ sound: false });
    lazy.setStatus("stale");
    lazy.setStatus("");
    const first = await lazy.refresh();
    check("I1 failed load keeps the settings queue",
        first === null && calls.length === 0);
    const second = await lazy.refresh();
    check("I2 retry replays preferences and the empty status",
        second === "ok" && attempts === 2 &&
        calls.length === 2 &&
        calls[0].join() === "setPreferences,false" &&
        calls[1][0] === "setStatus" && calls[1][1] === "");
}

// J. setMoneyRails / setTab / openForFriend queue
//    latest-wins before load without triggering it, replay
//    before the entry refresh, and call through after load
//    (Step 259: ShopView rails/tab and ChallengesBoard
//    friend compose must not drop or download).
{
    let loads = 0;
    const calls = [];
    const lazy = createLazyView({
        doc,
        load: async () => {
            loads += 1;
            return {
                element: makeNode("div"),
                setMoneyRails: (r) =>
                    calls.push(["setMoneyRails", r]),
                setTab: (i) => calls.push(["setTab", i]),
                openForFriend: (u, id) =>
                    calls.push(["openForFriend", u, id]),
                refresh: () => calls.push(["refresh"])
            };
        }
    });
    lazy.mount(makeNode("div"));
    lazy.setMoneyRails({ depositsEnabled: true });
    lazy.setMoneyRails({ depositsEnabled: false });
    lazy.setTab(1);
    lazy.setTab(2);
    lazy.openForFriend("First", "first-id");
    lazy.openForFriend("Second", null);
    check("J1 shop/challenges state before load does not load",
        loads === 0 && calls.length === 0);
    await lazy.refresh();
    check("J2 latest rails/tab/friend replay once, before refresh",
        calls.length === 4 &&
        calls[0][0] === "setMoneyRails" &&
        calls[0][1].depositsEnabled === false &&
        calls[1].join() === "setTab,2" &&
        calls[2].join() === "openForFriend,Second," &&
        calls[3][0] === "refresh");
    lazy.setTab(0);
    lazy.openForFriend("Third", "third-id");
    check("J3 tab/friend after load call through (tab 0 kept)",
        calls.length === 6 &&
        calls[4].join() === "setTab,0" &&
        calls[5].join() === "openForFriend,Third,third-id");
}

// K. openSection queues before load, replays after the
//    real element is swapped in and re-shown (its scroll
//    needs the document), before the entry refresh; a
//    failed load keeps the whole Step 259 queue.
{
    const viewState = new ViewState();
    const container = makeNode("div");
    const calls = [];
    const realElement = makeNode("div");
    let attempts = 0;
    const lazy = createLazyView({
        doc, viewState, viewName: VIEW.PROFILE,
        load: async () => {
            attempts += 1;
            if (attempts === 1) {
                throw new Error("chunk gone");
            }
            return {
                element: realElement,
                setMoneyRails: (r) =>
                    calls.push(["setMoneyRails", r]),
                openSection: (name) => calls.push([
                    "openSection", name,
                    container.children.includes(realElement),
                    viewState.getCurrentView() ===
                        VIEW.PROFILE &&
                        realElement.style.display !== "none"
                ]),
                refresh: () => calls.push(["refresh"])
            };
        }
    });
    lazy.mount(container);
    viewState.register(VIEW.PROFILE, lazy.element);
    viewState.show(VIEW.PROFILE);
    lazy.openSection("cues");
    lazy.openSection("rewards");
    lazy.setMoneyRails({ depositsEnabled: false });
    const first = await lazy.refresh();
    check("K1 failed load keeps the Step 259 queue",
        first === null && calls.length === 0);
    const second = await lazy.refresh();
    check("K2 retry replays latest section, swapped+shown, before refresh",
        attempts === 2 && calls.length === 3 &&
        calls[0][0] === "setMoneyRails" &&
        calls[1].join() ===
            "openSection,rewards,true,true" &&
        calls[2][0] === "refresh");
    lazy.openSection("cues");
    check("K3 openSection after load calls through",
        calls.length === 4 &&
        calls[3][0] === "openSection" &&
        calls[3][1] === "cues");
}

// L. setMatchContext / setInstallPrompt queue latest-wins
//    before load without triggering it, replay before the
//    entry refresh, and call through after load (Step 261:
//    the history Report door and the boot install-prompt
//    adoption must not drop or download).
{
    let loads = 0;
    const calls = [];
    const lazy = createLazyView({
        doc,
        load: async () => {
            loads += 1;
            return {
                element: makeNode("div"),
                setMatchContext: (m) =>
                    calls.push(["setMatchContext", m]),
                setInstallPrompt: (p) =>
                    calls.push(["setInstallPrompt", p]),
                refresh: () => calls.push(["refresh"])
            };
        }
    });
    lazy.mount(makeNode("div"));
    const prompt = { mode: "prompt" };
    lazy.setMatchContext({ matchId: "first" });
    lazy.setMatchContext({ matchId: "second" });
    lazy.setInstallPrompt(null);
    lazy.setInstallPrompt(prompt);
    check("L1 trust state before load does not load",
        loads === 0 && calls.length === 0);
    await lazy.refresh();
    check("L2 latest context/prompt replay once, before refresh",
        calls.length === 3 &&
        calls[0][0] === "setMatchContext" &&
        calls[0][1].matchId === "second" &&
        calls[1][0] === "setInstallPrompt" &&
        calls[1][1] === prompt &&
        calls[2][0] === "refresh");
    lazy.setMatchContext(null);
    lazy.setInstallPrompt(null);
    check("L3 trust state after load calls through (null kept)",
        calls.length === 5 &&
        calls[3][0] === "setMatchContext" &&
        calls[3][1] === null &&
        calls[4][0] === "setInstallPrompt" &&
        calls[4][1] === null);
}

// M. a queued null match context / install prompt still
//    replays, and a failed load keeps the trust queue.
{
    let attempts = 0;
    const calls = [];
    const lazy = createLazyView({
        doc,
        load: async () => {
            attempts += 1;
            if (attempts === 1) {
                throw new Error("chunk gone");
            }
            return {
                element: makeNode("div"),
                setMatchContext: (m) =>
                    calls.push(["setMatchContext", m]),
                setInstallPrompt: (p) =>
                    calls.push(["setInstallPrompt", p]),
                refresh: () => "ok"
            };
        }
    });
    lazy.mount(makeNode("div"));
    lazy.setMatchContext({ matchId: "stale" });
    lazy.setMatchContext(null);
    lazy.setInstallPrompt({ mode: "ios" });
    lazy.setInstallPrompt(null);
    const first = await lazy.refresh();
    check("M1 failed load keeps the trust queue",
        first === null && calls.length === 0);
    const second = await lazy.refresh();
    check("M2 retry replays the queued nulls",
        second === "ok" && attempts === 2 &&
        calls.length === 2 &&
        calls[0][0] === "setMatchContext" &&
        calls[0][1] === null &&
        calls[1][0] === "setInstallPrompt" &&
        calls[1][1] === null);
}


// N. Step 263 entry delegates: show / showAvatar /
//    showChallenge trigger the load and run on the real
//    view; stop() never triggers it (no timer pre-load).
{
    let loads = 0;
    const calls = [];
    const lazy = createLazyView({
        doc,
        load: async () => {
            loads += 1;
            return {
                element: makeNode("div"),
                show: () => calls.push(["show"]),
                showAvatar: (id) =>
                    calls.push(["showAvatar", id]),
                showChallenge: (c, name) =>
                    calls.push(["showChallenge", c, name]),
                stop: () => calls.push(["stop"])
            };
        }
    });
    lazy.mount(makeNode("div"));
    lazy.stop();
    check("N1 stop before load is a no-op, no download",
        loads === 0 && calls.length === 0);
    await lazy.showAvatar("avatar-7");
    check("N2 showAvatar triggers load, runs on real view",
        loads === 1 && calls.length === 1 &&
        calls[0][0] === "showAvatar" &&
        calls[0][1] === "avatar-7");
    await lazy.showChallenge({ id: "c1" }, "Rafi");
    await lazy.show();
    lazy.stop();
    check("N3 showChallenge/show call through, stop reaches view",
        loads === 1 && calls.length === 4 &&
        calls[1][0] === "showChallenge" &&
        calls[1][2] === "Rafi" &&
        calls[2][0] === "show" &&
        calls[3][0] === "stop");
}


// O. Step 265 ProtoVenues delegates: setMode/selectTier are
//    entry calls (queue latest-wins + start the load, replay
//    before the swap); setActivity/setBalance only queue
//    (refreshHud / async activity read must not download).
{
    let loads = 0;
    const calls = [];
    const lazy = createLazyView({
        doc,
        load: async () => {
            loads += 1;
            return {
                element: makeNode("div"),
                setBalances: (b) =>
                    calls.push(["setBalances", b]),
                setMode: (n) => calls.push(["setMode", n]),
                selectTier: (id) =>
                    calls.push(["selectTier", id]),
                setActivity: (rows) =>
                    calls.push(["setActivity", rows]),
                setBalance: (units) =>
                    calls.push(["setBalance", units])
            };
        }
    });
    lazy.mount(makeNode("div"));
    lazy.setBalances({ usdt: "9.00" });
    lazy.setActivity([{ size: 4 }]);
    lazy.setBalance(9_000_000);
    lazy.setBalance(null);
    check("O1 shell state before load does not load",
        loads === 0 && calls.length === 0);
    lazy.setMode(2);
    lazy.setMode(4);
    await lazy.preload();
    check("O2 setMode triggers, latest state replays in order",
        loads === 1 && calls.length === 4 &&
        calls[0][0] === "setBalances" &&
        calls[1][0] === "setMode" && calls[1][1] === 4 &&
        calls[2][0] === "setActivity" &&
        calls[3][0] === "setBalance" && calls[3][1] === null);
    lazy.setMode(8);
    lazy.selectTier("gold");
    lazy.setActivity(null);
    lazy.setBalance(5);
    check("O3 venues calls after load call through",
        calls.length === 8 &&
        calls[4][0] === "setMode" && calls[4][1] === 8 &&
        calls[5][0] === "selectTier" &&
        calls[6][0] === "setActivity" &&
        calls[7][0] === "setBalance" && calls[7][1] === 5);
}

// P. selectTier is an entry delegate too, and a failed load
//    keeps the whole venues queue for the retry.
{
    let attempts = 0;
    const calls = [];
    const lazy = createLazyView({
        doc,
        load: async () => {
            attempts += 1;
            if (attempts === 1) {
                throw new Error("chunk gone");
            }
            return {
                element: makeNode("div"),
                selectTier: (id) =>
                    calls.push(["selectTier", id]),
                setBalance: (units) =>
                    calls.push(["setBalance", units])
            };
        }
    });
    lazy.mount(makeNode("div"));
    lazy.setBalance(7_000_000);
    lazy.selectTier("silver");
    lazy.selectTier("gold");
    const first = await lazy.preload();
    check("P1 failed load keeps the venues queue",
        first === null && calls.length === 0);
    await lazy.preload();
    check("P2 retry replays latest tier + balance",
        attempts === 2 && calls.length === 2 &&
        calls[0][0] === "selectTier" && calls[0][1] === "gold" &&
        calls[1][0] === "setBalance" &&
        calls[1][1] === 7_000_000);
}


// Q. Step 267 tournament delegates: the join dialog's
//    show(tournament) is an entry delegate (exact server
//    row, in call order); handleKeydown never triggers
//    the download (nothing open before load, answers
//    false like the closed eager dialog) and calls
//    through with its answer after load.
{
    let loads = 0;
    const calls = [];
    const lazy = createLazyView({
        doc, hideBackButton: false,
        load: async () => {
            loads += 1;
            return {
                element: makeNode("div"),
                show: (t) => calls.push(["show", t.id]),
                handleKeydown: (e) => {
                    calls.push(["handleKeydown", e.key]);
                    return e.key === "Escape";
                }
            };
        }
    });
    lazy.mount(makeNode("div"));
    const esc = { key: "Escape" };
    check("Q1 Escape before load: false, no download",
        lazy.handleKeydown(esc) === false &&
        loads === 0 && calls.length === 0);
    await lazy.show({ id: "t-1" });
    await lazy.show({ id: "t-2" });
    check("Q2 show triggers load, rows replay in order",
        loads === 1 && calls.length === 2 &&
        calls[0][0] === "show" && calls[0][1] === "t-1" &&
        calls[1][0] === "show" && calls[1][1] === "t-2");
    check("Q3 Escape after load calls through, answer kept",
        lazy.handleKeydown(esc) === true &&
        lazy.handleKeydown({ key: "a" }) === false &&
        calls.length === 4);
}

// R. Step 309 wallet delegates: setMoneyRails +
// setEmailVerified + the assigned onVerifyEmail /
// onPreviewTimeCheck callbacks queue before load without
// starting the download and replay before the entry
// load() renders; openDeposit/openLimits are entry
// delegates that run after that load, in call order; a
// failed chunk keeps every queue for the retry and no
// money body opens.
{
    let loads = 0;
    const calls = [];
    const panel = {
        element: makeNode("div"),
        backButton: makeNode("button"),
        onVerifyEmail: null,
        onPreviewTimeCheck: null,
        setMoneyRails: (r) => calls.push(["rails", r]),
        setEmailVerified: (v) => calls.push(["email", v]),
        load: async () => { calls.push(["load"]); },
        openDeposit: (o) => calls.push(["deposit", o]),
        openLimits: () => calls.push(["limits"])
    };
    const lazy = createLazyView({
        doc,
        load: async () => { loads += 1; return panel; }
    });
    lazy.mount(makeNode("div"));
    const rails = { depositsEnabled: false,
        payoutsEnabled: false, demoTopupEnabled: true };
    lazy.setMoneyRails(rails);
    lazy.setEmailVerified(false);
    lazy.setEmailVerified(true);
    const verify = () => {};
    const preview = () => {};
    lazy.onVerifyEmail = verify;
    lazy.onPreviewTimeCheck = preview;
    check("R1 wallet state queues, no download",
        loads === 0 && calls.length === 0 &&
        lazy.onVerifyEmail === verify &&
        lazy.onPreviewTimeCheck === preview);
    await lazy.load();
    lazy.openDeposit({ suggestedUnits: 5 });
    lazy.openLimits();
    await Promise.resolve();
    check("R2 replay (latest email) before load, then bodies",
        loads === 1 && calls.length === 5 &&
        calls[0][0] === "rails" && calls[0][1] === rails &&
        calls[1][0] === "email" && calls[1][1] === true &&
        calls[2][0] === "load" &&
        calls[3][0] === "deposit" &&
        calls[3][1].suggestedUnits === 5 &&
        calls[4][0] === "limits" &&
        panel.onVerifyEmail === verify &&
        panel.onPreviewTimeCheck === preview &&
        panel.backButton.style.display === "none");
    const verify2 = () => {};
    lazy.onVerifyEmail = verify2;
    lazy.setEmailVerified(false);
    check("R3 after load, assignment + email call through",
        panel.onVerifyEmail === verify2 &&
        calls.length === 6 && calls[5][0] === "email" &&
        calls[5][1] === false);
}
{
    let attempts = 0;
    const calls = [];
    let panel = null;
    const lazy = createLazyView({
        doc,
        load: async () => {
            attempts += 1;
            if (attempts === 1) {
                throw new Error("chunk gone");
            }
            panel = {
                element: makeNode("div"),
                setMoneyRails: (r) =>
                    calls.push(["rails", r]),
                setEmailVerified: (v) =>
                    calls.push(["email", v]),
                load: async () => { calls.push(["load"]); },
                openDeposit: () => calls.push(["deposit"])
            };
            return panel;
        }
    });
    lazy.mount(makeNode("div"));
    lazy.setMoneyRails({ depositsEnabled: false });
    lazy.setEmailVerified(false);
    const verify = () => {};
    lazy.onVerifyEmail = verify;
    const first = await lazy.load();
    check("R4 failed chunk: load resolves null, queue kept",
        first === null && calls.length === 0);
    await lazy.load();
    lazy.openDeposit({});
    await Promise.resolve();
    check("R5 retry replays rails/email/callback, then opens",
        attempts === 2 && calls.length === 4 &&
        calls[0][0] === "rails" && calls[1][0] === "email" &&
        calls[2][0] === "load" &&
        calls[3][0] === "deposit" &&
        panel.onVerifyEmail === verify);
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);

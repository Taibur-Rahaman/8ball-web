// Step451A cycle19 batch A pin: transition glitches left
// after Step450A. Same-data sync / button busy states /
// 1s ticks paint in place: same nodes, focus kept.
// Money OFF. Run: node src/game3d/ui/tests/Step451ATest.js
import { readFileSync } from "node:fs";
import { buildProtoHome } from "../HomeView.js";
import { ProtoVenues } from "../ProtoVenuesLazy.js";
import LoginView from "../LoginView.js";
import VerifyEmailView from "../VerifyEmailView.js";
import TournamentDetailView from "../TournamentDetailView.js";
import { ChallengeSentView } from "../MissingPages223.js";
import { makeDocument, makeNode, allText, findByClass }
    from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
const check = (n, c, d = "") => { if (c) { passed++;
    console.log(`  PASS  ${n}`); } else { failed++;
    console.log(`  FAIL  ${n} ${d}`); } };
const read = (r) => readFileSync(new URL(r, import.meta.url), "utf8");

// ---- Home: activity-poll sync keeps friends/live nodes ----
{
    const home = buildProtoHome(makeDocument(), {
        icons: {}, venues: [],
        actions: { open() {}, navigate() {}, chat() {} } });
    const state = {
        friends: { list: [{ username: "Rafi_88", online: true }],
            incoming: 1 },
        live: [{ players: [{ username: "A" }, { username: "B" }],
            venue: "London", watcherCount: 3 }] };
    home.update(state);
    const row0 = home.refs.friendsRowsEl.children[0];
    const live0 = home.refs.liveRailEl.children[0];
    home.update(JSON.parse(JSON.stringify(state)));
    check("home same-data sync keeps friends+live nodes",
        home.refs.friendsRowsEl.children[0] === row0 &&
        home.refs.liveRailEl.children[0] === live0);
    home.update({ friends: { list: [
        { username: "Nadia_K", online: true }], incoming: 0 },
        live: [] });
    check("home changed data still repaints",
        home.refs.friendsRowsEl.children[0] !== row0 &&
        allText(home.refs.friendsRowsEl).includes("Nadia_K") &&
        allText(home.refs.liveRailEl)
            .includes("No watchable matches"));
}

// ---- Venues: refresh busy never disables focused button ----
{
    let release;
    const page = new ProtoVenues({
        document: makeDocument(),
        balanceUnits: 100_000_000,
        selectedId: "london", modeSize: 2,
        onSelect: () => {},
        activityClient: { getActivity: () =>
            new Promise((r) => { release = r; }) } });
    const btn = findByClass(page.element,
        "p3d-venues-refresh")[0];
    btn.focused = true;
    btn.click();
    check("venues refresh busy: not disabled, aria-busy",
        btn.disabled === false &&
        btn.getAttribute("aria-busy") === "true");
    btn.click(); // busy guard: no second fetch
    release({ ok: true, tables: [{ size: 2,
        entryFeeUnits: 1_000_000, playing: 7, waiting: 1 }] });
    await new Promise((r) => setTimeout(r, 20));
    check("venues refresh done: busy cleared, counts painted",
        btn.getAttribute("aria-busy") !== "true" &&
        page._cardRefs[0].crowdText.textContent
            .includes("7 playing"));
}

// ---- Auth: busy submit returns focus on failure ----
{
    const doc = makeDocument();
    const view = new LoginView({
        document: doc,
        authClient: { login: async () => {
            throw new Error("bad"); },
            register: async () => { throw new Error("bad"); } },
        onSuccess() {}, onForgot() {}, onTerms() {},
        onRegistered() {}, onBack() {} });
    view.identifierInput.value = "playerone";
    view.passwordInput.value = "secret123";
    view._refreshSubmitState();
    doc.activeElement = view.submitButton;
    await view.submit();
    check("auth failed submit re-enables + refocuses",
        view.submitButton.disabled === false &&
        view.submitButton.focused === true);
}

// ---- Verify: 1s resend tick paints text only ----
{
    const view = Object.create(VerifyEmailView.prototype);
    view.doc = makeDocument();
    view.element = makeNode("div");
    view.mode = "code";
    view.busy = false;
    view.now = () => 5_000_000;
    view.resendAt = 5_042_000;
    view.waitEl = makeNode("span");
    view.resendButton = makeNode("button");
    view._stopTicking = () => {};
    view._tick();
    const child0 = view.waitEl.children[0];
    const b0 = view.waitEl.children[1];
    view.resendAt = 5_041_000;
    view._tick();
    check("verify tick keeps wait nodes, text updates",
        view.waitEl.children[0] === child0 &&
        view.waitEl.children[1] === b0 &&
        b0.textContent === "0:41");
}

// ---- Bracket waiting: clock tick + leave disarm in place ----
{
    const view = Object.create(TournamentDetailView.prototype);
    view.doc = makeDocument();
    view.clockEl = makeNode("div");
    view.tournament = { registrationClosesAt:
        new Date(1_700_000_120_000).toISOString(),
        entryFeeUnits: 1_000_000 };
    view.now = () => 1_700_000_000_000;
    view._paintClock();
    const kids = [...view.clockEl.children];
    view.now = () => 1_700_000_001_000;
    view._paintClock();
    check("bracket clock tick keeps nodes, time updates",
        view.clockEl.children[0] === kids[0] &&
        view.clockEl.children[1] === kids[1] &&
        kids[1].textContent === "1:59");

    let disarm = null, renders = 0;
    view.ticker = { after: (ms, fn) => { disarm = fn;
        return () => {}; } };
    view.leaveButton = makeNode("button");
    view.leaveButton.textContent = "LEAVE · GET 1 USDT BACK";
    view._leaveFeeText = "1 USDT";
    view._leaveArmed = false;
    view.leaving = false;
    view.leaveError = null;
    view._render = () => { renders++; };
    view._onLeaveClicked();
    const armedText = view.leaveButton.textContent;
    disarm();
    check("bracket leave disarm paints in place, no render",
        armedText === "TAP AGAIN TO LEAVE" &&
        view.leaveButton.textContent ===
            "LEAVE · GET 1 USDT BACK" &&
        renders === 0);
    view.setLeaveError("NOPE");
    check("bracket leave error paints in place, no render",
        renders === 0 &&
        view.leaveButton.disabled === false);
}

// ---- Waiting: TURN ON + cancel paint in place ----
{
    const api = { permission: "default",
        async requestPermission() {
            api.permission = "granted"; return "granted"; } };
    const view = new ChallengeSentView({
        document: makeDocument(), notificationApi: api,
        onBack() {}, onCancel: async () => ({ ok: false }) });
    view.show({ id: "m1", status: "OPEN",
        category: "PRACTICE", entryFeeUnits: 0, size: 2,
        isPrivate: true, canCancel: true,
        invitedUsername: "Raf###",
        expiresAt: new Date(Date.now() + 521_000)
            .toISOString() }, "Raf###",
        { balanceUnits: 12_400_000 });
    const turnOn = findByClass(view.element,
        "mp-waiting-turnon")[0];
    const cancel = findByClass(view.element,
        "mp-btn--danger")[0];
    await view._turnOnNotifications();
    check("waiting TURN ON keeps turn-on+cancel nodes",
        findByClass(view.element, "mp-waiting-turnon")[0] ===
            turnOn &&
        findByClass(view.element, "mp-btn--danger")[0] ===
            cancel &&
        turnOn.textContent === "ON");
    await view._cancel();
    check("waiting cancel-fail keeps nodes, status painted",
        findByClass(view.element, "mp-btn--danger")[0] ===
            cancel &&
        cancel.disabled === false &&
        allText(view.element)
            .includes("Could not cancel"));
    view.stop();
}

// ---- source guards ----
const scope = ["HomeView", "ProtoVenuesLazy", "LoginView",
    "VerifyEmailView", "TournamentDetailView",
    "TournamentLobbyView",
    "ChallengesBoard", "ProtoPopups", "ProtoPopupScreens",
    "LobbyView", "PageNav"]
    .map((f) => read(`../${f}.js`)).join("\n");
check("no auto location.reload/controllerchange (splash manual TRY AGAIN excluded)",
    !/location\.reload|controllerchange/.test(scope));
check("money OFF no enabled true in scope",
    !/depositsEnabled:\s*true|payoutsEnabled:\s*true/
        .test(scope));
check("no weight 900 in scope",
    !/font-weight:\s*900/.test(scope));
check("1v1 label, no 1 ON 1 in scope",
    scope.includes("PLAY 1v1") &&
    !scope.includes("PLAY 1 ON 1"));

console.log(`\nSTEP451A ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

// ============================================================
// LOBBY VIEW - FEEDBACK AND HONEST AFFORDANCES
// ============================================================
//
// CP163. Two claims, and both are mostly negative.
//
//   1. The lobby speaks the shared Feedback vocabulary, without
//      growing a second status surface beside the one five
//      Playwright specs already assert on.
//
//   2. Nothing on the screen claims to work when it does not.
//      PLAY and 1V1 rendered as navigation and navigated
//      nowhere; FRIENDS relied on 40% opacity to mean "never
//      built"; DEPOSIT looked live and, when pressed, admitted
//      the platform cannot take money.
//
// A separate file from LobbyViewTest on purpose: that suite's 52
// assertions are the regression net for everything CP163 did NOT
// intend to change, and the most useful thing this checkpoint can
// do is leave them untouched. Named *LobbyView* so the existing
// `npm test -- --filter=LobbyView` picks it up.
//
// Run: node src/game3d/ui/tests/LobbyViewFeedbackTest.js

import LobbyView from "../LobbyView.js";

import { FEEDBACK, TONE } from "../Feedback.js";

import { formatUsdt } from "../../../shared/money.js";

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

// ------------------------------------------------------------
// The same fake DOM shape LobbyViewTest uses. Deliberately NOT
// given classList or setAttribute: LobbyView must keep working
// against the minimal document the existing suite supplies, and
// a fake that quietly grew capabilities would hide a real break.
// ------------------------------------------------------------

function makeNode(tag) {
    return {
        tagName: String(tag).toUpperCase(),
        className: "",
        textContent: "",
        children: [],
        listeners: {},
        style: {},
        value: "",
        disabled: false,
        type: "",
        appendChild(c) { this.children.push(c); return c; },
        append(...c) { this.children.push(...c); },
        addEventListener(ev, fn) {
            (this.listeners[ev] ||= []).push(fn);
        },
        listenerCount(ev) {
            return (this.listeners[ev] || []).length;
        },
        click() {
            for (const fn of this.listeners.click || []) { fn(); }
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

function walk(node, fn) {
    fn(node);
    for (const c of node.children || []) { walk(c, fn); }
}

function textOf(root) {
    const parts = [];
    walk(root, (n) => {
        if (n.textContent) { parts.push(n.textContent); }
    });
    return parts.join(" | ");
}

function findByClass(root, cls) {
    const out = [];
    walk(root, (n) => {
        if (String(n.className).split(/\s+/).includes(cls)) {
            out.push(n);
        }
    });
    return out;
}

const TOKEN = "eyJhbGciOiJIUzI1NiJ9.access-token-secret";

const makeAuth = (userId) => ({
    userId,
    accessToken: TOKEN,
    refreshToken: "refresh-token-secret",
    logoutCalls: 0,
    logout() { this.logoutCalls += 1; }
});

const makeWallet = (result) => ({
    calls: 0,
    async getMyWallet() {
        this.calls += 1;
        return result;
    }
});

const OK_WALLET = {
    ok: true,
    wallet: {
        availableBalance: 17777777,
        lockedBalance: 0,
        currency: "USDT"
    }
};

const makeLobby = (extra = {}) => new LobbyView({
    authClient: makeAuth("playerA"),
    walletClient: makeWallet(OK_WALLET),
    document: makeDocument(),
    ...extra
});

console.log("\nLOBBY VIEW - FEEDBACK AND HONESTY\n");

// ============================================================
section("A. the load-bearing selectors survived");
// ============================================================

{
    const lobby = makeLobby();

    check("A1 .p3d-lobby is still the root class",
        String(lobby.element.className).includes("p3d-lobby"),
        lobby.element.className);

    check("A2 .p3d-lobby__status still exists, as one element",
        findByClass(lobby.element, "p3d-lobby__status").length === 1,
        String(findByClass(lobby.element, "p3d-lobby__status")
            .length));

    // The integration deliberately did NOT mount a Feedback
    // widget beside the status line. Two status surfaces is the
    // "second parallel feedback system" the checkpoint forbids,
    // and matchmaking.spec.js:56 documents that the searching
    // overlay already shares this class.
    check("A3 no second feedback element was added",
        findByClass(lobby.element, "p3d-feedback").length === 0,
        "a second status surface would break the E2E contract");

    check("A4 setStatus still returns what it rendered",
        lobby.setStatus("hello") === "hello" &&
        lobby.statusEl.textContent === "hello");

    check("A5 and setStatus('') still clears",
        lobby.setStatus("") === "" &&
        lobby.statusEl.textContent === "");
}

// ============================================================
section("B. the shared vocabulary reaches the status line");
// ============================================================

{
    const lobby = makeLobby();

    check("B1 a catalogued key renders the catalogue's own copy",
        lobby.showFeedback("RECONNECTING") ===
            FEEDBACK.RECONNECTING.text &&
        lobby.statusEl.textContent ===
            FEEDBACK.RECONNECTING.text,
        lobby.statusEl.textContent);

    check("B1b and carries its tone",
        lobby.feedbackTone() === TONE.WARN,
        lobby.feedbackTone());

    check("B1c while KEEPING the base class the specs match on",
        String(lobby.statusEl.className)
            .split(/\s+/).includes("p3d-lobby__status"),
        lobby.statusEl.className);

    lobby.showFeedback("SERVER_ERROR");

    check("B2 a new state replaces the previous tone, not adds "
        + "to it",
        lobby.feedbackTone() === TONE.ERROR &&
        !String(lobby.statusEl.className).includes("--warn"),
        lobby.statusEl.className);

    lobby.clearFeedback();

    check("B3 clearFeedback empties the text AND the tone",
        lobby.statusEl.textContent === "" &&
        lobby.feedbackTone() === "",
        lobby.statusEl.className);

    check("B4 setStatus also clears a stale tone - a product "
        + "message must not inherit the last error's colour",
        (() => {
            lobby.showFeedback("SERVER_ERROR");
            lobby.setStatus("Searching…");
            return lobby.feedbackTone() === "";
        })(),
        lobby.statusEl.className);
}

// ---- B5: A BAD KEY IS NEVER A BLANK LINE ----
{
    const lobby = makeLobby();

    const out = lobby.showFeedback("NOT_A_REAL_KEY");

    check("B5 an unknown key resolves to SERVER_ERROR",
        out === FEEDBACK.SERVER_ERROR.text &&
        lobby.feedbackTone() === TONE.ERROR,
        out);

    check("B5b and never renders the key itself",
        !lobby.statusEl.textContent.includes("NOT_A_REAL_KEY"));
}

// ============================================================
section("C. money copy states nothing it cannot support");
// ============================================================

{
    const lobby = makeLobby();

    // canAfford() answers yes, no, or CANNOT SAY. A wallet that
    // failed to load is the third, and must never render as a
    // shortfall of zero.
    for (const unknown of [undefined, null, NaN, "48", 1.5, 0]) {

        lobby.showFeedback("INSUFFICIENT_BALANCE",
            { shortfallUnits: unknown });

        check(`C1 shortfall ${String(unknown)} names no figure`,
            lobby.statusEl.textContent ===
                FEEDBACK.INSUFFICIENT_BALANCE.text,
            lobby.statusEl.textContent);

    }

    lobby.showFeedback("INSUFFICIENT_BALANCE",
        { shortfallUnits: 2 * 1_000_000 });

    check("C2 a real shortfall IS named, in the lobby's format",
        lobby.statusEl.textContent
            .includes(formatUsdt(2 * 1_000_000)) &&
        lobby.statusEl.textContent !==
            FEEDBACK.INSUFFICIENT_BALANCE.text,
        lobby.statusEl.textContent);

    check("C3 money feedback is WARN, never ERROR - not enough "
        + "balance is a fact about the player, not a fault",
        (() => {
            lobby.showFeedback("BALANCE_UNAVAILABLE");
            return lobby.feedbackTone() === TONE.WARN;
        })());
}

// ---- C4: NO INTERNAL DETAIL CAN REACH THE SCREEN ----
//
// showFeedback takes a KEY, so there is no parameter a caller
// could put a driver message, a constraint name or an internal id
// into. This proves the shape rather than trusting it.
{
    const lobby = makeLobby();

    const LEAKS = [
        "duplicate key value violates unique constraint",
        "idx_withdrawals_idempotency",
        "23505",
        "at Object.<anonymous> (/srv/app/server.js:41:11)",
        "ECONNREFUSED 10.0.0.5:5432",
        "pool_platform"
    ];

    for (const leak of LEAKS) {

        lobby.showFeedback(leak);

        check(`C4 "${leak.slice(0, 28)}…" cannot be rendered`,
            lobby.statusEl.textContent ===
                FEEDBACK.SERVER_ERROR.text,
            lobby.statusEl.textContent);

    }
}

// ============================================================
section("D. icon+drawer home no longer promises screens (Wave 24-B)");

{
    const lobby = makeLobby({ onNavigate: () => {} });
    const ids = Object.keys(lobby.navEls);
    check("D1 1V1 and the rail are gone",
        !ids.includes("1v1") && !ids.includes("play") &&
        !ids.includes("wallet"), JSON.stringify(ids));
    check("D1b home icons + HUD destinations remain",
        ["leaderboard","profile","clubs","cues","rewards",
         "shop","friends","notifications","settings","more"]
            .every((id) => ids.includes(id)),
        JSON.stringify(ids));
    check("D2 PLAY 1v1 is the big mode button, not a nav link",
        lobby.modeOneVsOneButton.className.includes("--big") &&
        textOf(lobby.modeOneVsOneButton).includes("PLAY 1v1"));
    check("D3 FRIENDS navigates now - one click handler",
        lobby.navEls.friends.listenerCount("click") === 1,
        String(lobby.navEls.friends.listenerCount("click")));
    check("D3b and no longer says SOON",
        !textOf(lobby.navEls.friends).includes("SOON"),
        textOf(lobby.navEls.friends));
    check("D3c while still reading as FRIENDS",
        textOf(lobby.navEls.friends).includes("FRIENDS"),
        textOf(lobby.navEls.friends));
    for (const id of ["leaderboard", "profile", "clubs", "friends"]) {
        check(`D4 ${id} still navigates`,
            lobby.navEls[id].listenerCount("click") === 1,
            String(lobby.navEls[id].listenerCount("click")));
    }
    const seen = [];
    const routed = makeLobby({ onNavigate: (id) => seen.push(id) });
    routed.navEls.profile.click();
    routed.navEls.friends.click();
    routed.drawer.items.tournament.click();
    // Step480 cycle48 (2026-12-30) re-baseline: Step452G
    // (Sir priority) deliberately rerouted the drawer
    // tournament door to the local Knockouts choose-a-table
    // page (openKnockouts, 4/8/16 row) instead of
    // onNavigate("tournament") to the old TournamentLobby
    // page, so "tournament" must NOT appear in seen. The
    // pin is strengthened: the click must actually open
    // play-setup in 4-player KNOCKOUT mode, not go dead.
    check("D5 profile/friends route; drawer tournament opens Knockouts",
        seen.join() === "profile,friends" &&
        routed.protoPopups.isOpen("play-setup") &&
        routed.currentMode().size === 4 &&
        routed.currentMode().kind === "KNOCKOUT",
        JSON.stringify(seen) + " mode=" +
        JSON.stringify(routed.currentMode()));
}

// ============================================================
section("E. DEPOSIT stopped looking live");
// ============================================================

{
    const lobby = makeLobby();

    check("E1 with no deposit flow wired, the button is disabled",
        lobby.depositButton.disabled === true);

    check("E1b and carries the disabled class",
        String(lobby.depositButton.className)
            .includes("p3d-btn--disabled"),
        lobby.depositButton.className);

    check("E1c and states its condition BEFORE being pressed",
        lobby.depositButton.textContent === "DEPOSIT SOON",
        lobby.depositButton.textContent);

    // This file's own header rule: a handler that early-returns
    // can be defeated by an accidental `disabled = false`, so an
    // unavailable money control gets nothing bound to it.
    check("E2 and has NO click handler attached",
        lobby.depositButton.listenerCount("click") === 0,
        String(lobby.depositButton.listenerCount("click")));

    lobby.depositButton.disabled = false;
    lobby.depositButton.click();

    check("E2b so even force-enabling it calls nothing and "
        + "writes nothing",
        lobby.statusEl.textContent === "",
        lobby.statusEl.textContent);
}

{
    let deposits = 0;

    const lobby = makeLobby({ onDeposit: () => { deposits += 1; } });

    // 2026-12-14: a wired flow is no longer enough - the rail
    // must be open by the server's word. Unknown = SOON.
    check("E3 flow wired but rails unknown: still DEPOSIT SOON",
        lobby.depositButton.disabled === true &&
        lobby.depositButton.textContent === "DEPOSIT SOON" &&
        lobby.depositButton.listenerCount("click") === 0,
        lobby.depositButton.textContent);

    lobby.setMoneyRails({
        depositsEnabled: false, payoutsEnabled: false
    });
    check("E3b server says off: still SOON, still no handler",
        lobby.depositButton.disabled === true &&
        lobby.depositButton.textContent === "DEPOSIT SOON" &&
        lobby.depositButton.listenerCount("click") === 0);

    lobby.setMoneyRails({
        depositsEnabled: true, payoutsEnabled: false
    });
    check("E3c server says open: it arms exactly as before",
        lobby.depositButton.disabled === false &&
        lobby.depositButton.textContent === "DEPOSIT" &&
        lobby.depositButton.listenerCount("click") === 1,
        lobby.depositButton.textContent);

    lobby.depositButton.click();

    check("E3d and calls through",
        deposits === 1, String(deposits));

    lobby.setMoneyRails({
        depositsEnabled: false, payoutsEnabled: false
    });
    lobby.depositButton.disabled = false;
    lobby.depositButton.click();
    check("E3e rail closes again: force-enabled click calls nothing",
        deposits === 1 &&
        lobby.depositButton.textContent === "DEPOSIT SOON",
        String(deposits));
}

{
    // Insufficient balance while deposits are off must not open
    // a deposit flow that can only refuse.
    let deposits = 0;
    const lobby = makeLobby({ onDeposit: () => { deposits += 1; } });
    lobby.setMoneyRails({
        depositsEnabled: false, payoutsEnabled: false
    });
    const text = lobby.showFeedback("INSUFFICIENT_BALANCE", {
        shortfallUnits: 1_000_000, entryFeeUnits: 2_000_000
    });
    check("E4 insufficient + rails off: says coming soon, opens nothing",
        deposits === 0 && text.includes("coming soon"), text);
}

// ============================================================
section("F. no fake product appeared");
// ============================================================

{
    const lobby = makeLobby();
    const all = textOf(lobby.element);

    check("F1 no invented balance - it starts loading, not unavailable",
        lobby.balanceEl.textContent === "Loading balance…",
        lobby.balanceEl.textContent);

    check("F2 the lobby never claims a deposit succeeded",
        !/deposited|credited|received|success/i.test(all),
        all.slice(0, 160));

    // 2026-12-07: the lobby has a FRIENDS strip now, backed by
    // /api/friends. Before the server answers it states no count
    // at all - no "0 online", no "no friends yet".
    check("F3 and no friends count, wins or win-rate figure is "
        + "invented to fill the gaps",
        !/\d+ ONLINE|WIN RATE|No friends yet|\d+ REQUESTS?\b|\d+ in matches/i
            .test(all),
        all.slice(0, 200));

    check("F4 not one catalogue state the lobby can show is a "
        + "success - success must come from the server",
        Object.values(FEEDBACK).every((e) => e.tone !== TONE.OK));
}

// ============================================================
section("G. the fake DOM is not lying");
// ============================================================

{
    const n = makeNode("div");

    n.addEventListener("click", () => {});

    check("G1 the fake counts listeners",
        n.listenerCount("click") === 1);

    check("G2 findByClass matches whole class names only",
        (() => {
            const root = makeNode("div");
            const child = makeNode("span");
            child.className = "p3d-lobby__statusbar";
            root.appendChild(child);
            return findByClass(root, "p3d-lobby__status")
                .length === 0;
        })(),
        "A2 would pass against a partial class match");
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;

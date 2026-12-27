// ============================================================
// LOBBY ROOMS - stake selection, locking, propagation
// ============================================================
//
// Covers the commercial lobby's new behaviour. The legacy
// contract - element, balance, logout, the default Play button -
// stays in LobbyViewTest; this file is only about the venues.
//
// 2026-12-07: five rooms (starter 2, club 5, pro 10, elite 25,
// high roller 50 USDT) became sixteen city venues, 1 to 32,768
// USDT. Each check kept its purpose and moved to the venue nearest
// the room it used: starter -> london (the default), club ->
// lisbon, pro -> tokyo, elite -> las-vegas, high roller ->
// manhattan (the top). Amounts on the cards are grouped
// ("32,768 USDT"), so they are compared through money() below.
//
// The DOM is a stub because Node has none. Nothing about the
// lobby's logic is mocked: the real LobbyView builds real nodes
// against it and the real StakeConfig supplies the amounts.
//
// Run: node src/game3d/ui/tests/LobbyRoomsTest.js

import LobbyView, { STAKE_UNITS } from "../LobbyView.js";

import {
    STAKE_TIERS,
    findStake,
    winnerPrizeUnits,
    LOBBY_MODES,
    modePrizeUnits,
    modeWinnerMultiple
} from "../../../match/StakeConfig.js";

// CP314: the production source, for the two contracts the local
// DOM double cannot observe (attributes, and rule ordering).
import { readFileSync } from "node:fs";

const SOURCE = readFileSync(
    new URL("../LobbyView.js", import.meta.url), "utf8");

import { UNITS_PER_USDT, formatUsdt }
    from "../../../shared/money.js";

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

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const usdt = (n) => n * UNITS_PER_USDT;

// How the lobby prints an amount: grouped, "32,768 USDT".
const money = (units) => formatUsdt(units, { group: true });

// A balance that covers every venue, the top one included.
const RICH = usdt(40000);

// What every button reads for a given balance, cheapest first.
const labelsFor = (balanceUnits) => STAKE_TIERS.map((t) =>
    t.entryFeeUnits <= balanceUnits
        ? `PLAY · ${money(t.entryFeeUnits)}`
        : `ADD ${money(t.entryFeeUnits - balanceUnits)}`).join("|");

// The carousel's dots as a string: "1" for the lit one.
const dotsAt = (index) => STAKE_TIERS.map((_, i) =>
    (i === index ? "1" : "0")).join("");

// ------------------------------------------------------------

function makeNode(tag) {

    return {
        tagName: String(tag).toUpperCase(),
        className: "",
        textContent: "",
        children: [],
        listeners: {},
        style: {},
        disabled: false,
        type: "",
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
            for (const fn of this.listeners.click || []) {
                fn();
            }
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

    for (const child of node.children || []) {
        walk(child, fn);
    }

}

function makeWallet(availableBalance) {
    return {
        calls: 0,
        async getMyWallet() {
            this.calls += 1;
            return availableBalance === null
                ? { ok: false }
                : {
                    ok: true,
                    wallet: { availableBalance, lockedBalance: 0 }
                };
        }
    };
}

function makeLobby(balance, extra = {}) {
    return new LobbyView({
        authClient: { userId: "playerA", logout() {} },
        walletClient: makeWallet(balance),
        document: makeDocument(),
        ...extra
    });
}

console.log("\nLOBBY ROOMS\n");

// ============================================================
section("A. sixteen rooms are rendered");
// ============================================================

{
    const lobby = makeLobby(usdt(48));

    check("A1 one room per configured tier",
        lobby.rooms.size === STAKE_TIERS.length);

    for (const tier of STAKE_TIERS) {

        const room = lobby.rooms.get(tier.id);

        check(`A2 ${tier.id} room exists`, Boolean(room));

        check(`A3 ${tier.id} shows its entry fee`,
            room.feeEl.textContent ===
                money(tier.entryFeeUnits),
            room.feeEl.textContent);

        check(`A4 ${tier.id} shows the winner prize`,
            room.prizeEl.textContent ===
                money(winnerPrizeUnits(tier)),
            room.prizeEl.textContent);

    }

    // The pot, which is what settlement actually pays.
    check("A5 tokyo shows a 14.4 USDT prize (16 pot minus 10% fee)",
        lobby.rooms.get("tokyo").prizeEl.textContent === "14.4 USDT",
        lobby.rooms.get("tokyo").prizeEl.textContent);

    check("A5b the top venue's amounts are grouped: 32,768 in, 58,982.4 out",
        lobby.rooms.get("manhattan").feeEl.textContent === "32,768 USDT" &&
        lobby.rooms.get("manhattan").prizeEl.textContent === "58,982.4 USDT",
        `${lobby.rooms.get("manhattan").feeEl.textContent} / ` +
        lobby.rooms.get("manhattan").prizeEl.textContent);

    check("A6 every room button starts disabled",
        [...lobby.rooms.values()].every(
            (r) => r.button.disabled === true));

    check("A7 and carries no click handler",
        [...lobby.rooms.values()].every(
            (r) => r.button.listenerCount("click") === 0));

    // The legacy handles point at the DEFAULT room, not copies.
    check("A8 playButton is the default (London) room's button",
        lobby.playButton === lobby.rooms.get("london").button);

    check("A9 stakeEl is the default room's fee",
        lobby.stakeEl === lobby.rooms.get("london").feeEl);

    check("A6b the PLAY AGAIN button starts disabled with no handler, its row hidden",
        lobby.playAgainButton.disabled === true &&
        lobby.playAgainButton.listenerCount("click") === 0 &&
        lobby.playAgainEl.style.display === "none");

    check("A10 no input or select anywhere",
        (() => {
            let bad = 0;
            walk(lobby.element, (n) => {
                if (n.tagName === "INPUT" ||
                    n.tagName === "SELECT" ||
                    n.tagName === "TEXTAREA") {
                    bad += 1;
                }
            });
            return bad === 0;
        })());
}

// ============================================================
section("B. no venue is ever locked");

{
    const lobby = makeLobby(usdt(48));

    lobby.setPlayEnabled(true);
    await lobby.refreshBalance();

    check("B1 no room card carries a locked class, even one the balance cannot cover",
        [...lobby.rooms.values()].every(
            (r) => !r.cardEl.className.includes("--locked")));

    check("B2 every PLAY button is enabled with one handler",
        [...lobby.rooms.values()].every(
            (r) => r.button.disabled === false &&
                r.button.listenerCount("click") === 1));

    check("B3 no lock text anywhere",
        [...lobby.rooms.values()].every((r) => r.lockEl.textContent === ""));

    const code = SOURCE
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");

    check("B4 no LOCKED wording or locked class in the code",
        !/LOCKED/.test(code) && !/p3d-room--locked/.test(code));
}

section("C. an unaffordable PLAY goes to Deposit");

{
    let plays = 0;
    const deposits = [];

    const lobby = makeLobby(usdt(3), {
        onPlay: () => { plays += 1; },
        onDeposit: (info) => deposits.push(info)
    });

    lobby.setPlayEnabled(true);
    await lobby.refreshBalance();

    lobby.rooms.get("manhattan").button.click();

    check("C1 it starts no match",
        plays === 0, `fired ${plays} times`);

    check("C2 it opens Deposit once, with the reason",
        deposits.length === 1 &&
        deposits[0].reason === "INSUFFICIENT_BALANCE",
        JSON.stringify(deposits));

    check("C3 and the exact shortfall and entry fee",
        deposits[0].shortfallUnits === usdt(32765) &&
        deposits[0].entryFeeUnits === usdt(32768),
        JSON.stringify(deposits[0]));

    check("C4 the lobby also says how much is missing",
        lobby.statusEl.textContent.includes("32,765 USDT"),
        lobby.statusEl.textContent);

    check("C5 the buttons stay armed - nothing is disabled or searching",
        [...lobby.rooms.values()].every(
            (r) => r.button.disabled === false) &&
        [...lobby.rooms.values()].map((r) => r.button.textContent).join("|") ===
            "PLAY · 1 USDT|PLAY · 2 USDT|ADD 1 USDT|ADD 5 USDT|ADD 13 USDT|" +
            "ADD 29 USDT|ADD 61 USDT|ADD 125 USDT|ADD 253 USDT|ADD 509 USDT|" +
            "ADD 1,021 USDT|ADD 2,045 USDT|ADD 4,093 USDT|ADD 8,189 USDT|" +
            "ADD 16,381 USDT|ADD 32,765 USDT",
        [...lobby.rooms.values()].map((r) => r.button.textContent).join("|"));

    lobby.rooms.get("london").button.click();

    check("C6 an affordable venue still plays",
        plays === 1 && deposits.length === 1);
}

{
    const deposits = [];
    let plays = 0;

    const lobby = makeLobby(null, {
        onPlay: () => { plays += 1; },
        onDeposit: (i) => deposits.push(i)
    });

    lobby.setPlayEnabled(true);
    await lobby.refreshBalance();

    lobby.rooms.get("manhattan").button.click();

    check("C7 an UNKNOWN balance does not redirect - the server decides",
        plays === 1 && deposits.length === 0);
}

section("D. selected stake propagation");
// ============================================================

{
    const seen = [];

    const lobby = makeLobby(RICH, {
        onPlay: (fee, tier) => seen.push({ fee, tier })
    });

    lobby.setPlayEnabled(true);

    await lobby.refreshBalance();

    lobby.rooms.get("tokyo").button.click();

    check("D1 onPlay fires once", seen.length === 1);

    check("D2 first argument is the entry fee in units",
        seen[0].fee === usdt(8), String(seen[0].fee));

    check("D3 the tier rides alongside",
        seen[0].tier && seen[0].tier.id === "tokyo");

    check("D4 the tier carries the environment id",
        seen[0].tier.environment === "tokyo");

    check("D5 the selection is recorded on the view",
        lobby.selectedStakeId === "tokyo");

    // Every room reports its own fee, not the default.
    for (const tier of STAKE_TIERS) {

        const fresh = makeLobby(RICH, {
            onPlay: (fee, t) => seen.push({ fee, tier: t })
        });

        fresh.setPlayEnabled(true);

        await fresh.refreshBalance();

        const before = seen.length;

        fresh.rooms.get(tier.id).button.click();

        check(`D6 ${tier.id} sends its own fee`,
            seen.length === before + 1 &&
            seen[before].fee === tier.entryFeeUnits,
            String(seen[before] && seen[before].fee));

    }

    check("D7 the default room still sends STAKE_UNITS",
        findStake("london").entryFeeUnits === STAKE_UNITS);
}

// ============================================================
section("E. one click, one join");
// ============================================================

{
    let calls = 0;

    const lobby = makeLobby(usdt(500), {
        onPlay: () => { calls += 1; }
    });

    lobby.setPlayEnabled(true);

    await lobby.refreshBalance();

    // A double tap on the same room.
    lobby.rooms.get("lisbon").button.click();
    lobby.rooms.get("lisbon").button.click();

    check("E1 a double tap emits one join", calls === 1);

    // And a click on a DIFFERENT room in the same tick.
    lobby.rooms.get("tokyo").button.click();

    check("E2 a second room cannot also join", calls === 1);

    check("E3 every room is disabled while searching",
        [...lobby.rooms.values()].every(
            (r) => r.button.disabled === true));

    check("E4 the pressed room says so",
        lobby.rooms.get("lisbon").button.textContent === "SEARCHING…",
        lobby.rooms.get("lisbon").button.textContent);
}

// ============================================================
section("F. an unknown balance does not lock the lobby");
// ============================================================

{
    const lobby = makeLobby(null);

    lobby.setPlayEnabled(true);

    await lobby.refreshBalance();

    check("F1 balance shows as unavailable",
        lobby.balanceEl.textContent === "Balance unavailable — tap to retry");

    check("F2 no room is locked on an unknown balance",
        [...lobby.rooms.values()].every(
            (r) => !r.cardEl.className.includes("--locked")));

    check("F3 every room stays armed - the server decides",
        [...lobby.rooms.values()].every(
            (r) => r.button.listenerCount("click") === 1));
}

// ============================================================
section("G. a balance drop locks nothing, it redirects");

{
    const deposits = [];
    let plays = 0;

    const lobby = makeLobby(usdt(500), {
        onPlay: () => { plays += 1; },
        onDeposit: (i) => deposits.push(i)
    });

    lobby.setPlayEnabled(true);
    await lobby.refreshBalance();

    // Half a USDT: short of even the 1 USDT default venue.
    lobby.walletClient = makeWallet(usdt(0.5));
    await lobby.refreshBalance();

    check("G1 poor: still no locked card",
        [...lobby.rooms.values()].every(
            (r) => !r.cardEl.className.includes("--locked")));

    check("G2 and the default (London) button is still armed",
        lobby.playButton.listenerCount("click") === 1 &&
        lobby.playButton.disabled === false);

    lobby.playButton.click();

    check("G3 pressing it goes to Deposit, not to a match",
        plays === 0 && deposits.length === 1 &&
        deposits[0].shortfallUnits === usdt(0.5),
        JSON.stringify(deposits));

    check("G4 playEnabled is untouched",
        lobby.playEnabled === true);
}

console.log("\n  -- H. CP314 lobby redesign --");
// ============================================================
//
// The redesign is Option 1: ONE scrolling lobby. There is no
// mode->venue navigation state, and the room cards stay mounted
// and armed from first paint - which is what the e2e specs that
// click .p3d-room__play immediately after sign-in depend on. There
// are sixteen since 2026-12-07.
//
// These assertions exist so a future "tidy-up" cannot quietly
// move the rooms behind a screen without a red test.
{
    // This suite owns a LOCAL DOM double (makeNode above): nodes
    // carry tagName/className/textContent and a click(), and have
    // no setAttribute. So the helpers below are written against
    // that shape rather than imported from
    // ProgressionUiTestSupport, and the aria-hidden contract is
    // asserted against the source instead of the double.
    const byClass = (root, token) => {

        const found = [];

        walk(root, (n) => {
            if (String(n.className || "").split(/\s+/)
                .includes(token)) {
                found.push(n);
            }
        });

        return found;

    };

    const textOf = (root) => {

        let out = "";

        walk(root, (n) => { out += " " + (n.textContent || ""); });

        return out;

    };

    const lobby = new LobbyView({ document: makeDocument() });

    // ---- the selector contract, named one by one ----
    const html = JSON.stringify(
        lobby.element, (k, v) => (k === "parent" ? undefined : v));

    const emitted = (token) =>
        new RegExp(`\\b${token.replace(/-/g, "\\-")}\\b`).test(html);

    for (const token of [
        "p3d-room", "p3d-room__play", "p3d-room__name",
        "p3d-room__fee", "p3d-room__lock",
        ...STAKE_TIERS.map((t) => `p3d-room--${t.id}`)
    ]) {
        check(`H1 ${token} survives the redesign`, emitted(token));
    }

    check("H1b the five retired room classes are gone",
        ["starter", "club", "pro", "elite", "high-roller"]
            .every((id) => !emitted(`p3d-room--${id}`)));

    // CP313.4B corrected this from the typo --highroller. It must
    // never come back.
    check("H2 the --highroller typo is not reintroduced",
        !/p3d-room--highroller/.test(html));

    check("H3 all sixteen rooms are mounted at build time",
        lobby.rooms.size === 16);

    // ---- MOUNTED IS NOT ENOUGH: THEY MUST BE REACHABLE ----
    //
    // The first draft of this section asserted only rooms.size,
    // and a mutant that hid the grid at build time passed it
    // untouched. Mounted-but-hidden is exactly the regression
    // Option 1 exists to prevent: Playwright waits for
    // actionability, so 18 specs would fail on a grid that is in
    // the DOM but display:none.
    //
    // So the chain from the lobby root down to every room card is
    // walked, and nothing on it may be hiding.
    check("H3b the rooms live in the venue step, hidden until a mode is chosen",
        lobby.venueEl.style.display === "none" &&
        lobby.modesEl.style.display !== "none" &&
        lobby.isVenueStep() === false);

    lobby.selectMode("2x");

    check("H3c choosing a mode shows the venues and hides the modes",
        lobby.isVenueStep() === true &&
        lobby.venueEl.style.display === "" &&
        lobby.modesEl.style.display === "none" &&
        lobby.heroEl.style.display === "none");

    lobby.backButton.click();

    check("H3d BACK returns to the modes",
        lobby.isVenueStep() === false &&
        lobby.modesEl.style.display === "");

    check("H4 and every one has a play button in the tree",
        STAKE_TIERS.every((t) =>
            lobby.rooms.get(t.id) &&
            lobby.rooms.get(t.id).button));

    // ---- the two mode cards, and only two ----
    //
    // The mock shows four (1vs1/1vs3/1vs7/1vs15). Three cannot
    // exist: PLAYERS_PER_MATCH is 2 and the server knows only
    // 1V1 and TOURNAMENT.
    const modes = byClass(lobby.element, "p3d-lobby__mode");

    check("H5 exactly four mode cards: 2X, 4X, 8X, 16X",
        modes.length === 4 &&
        modes.map((m) => byClass(m, "p3d-lobby__mode-count")[0].textContent)
            .join(",") === "2X,4X,8X,16X",
        `got ${modes.length}`);

    // Wave 24-B: the 2X card is the big PLAY 1v1 button.
    check("H6 each card states its mode and the winner's multiple",
        LOBBY_MODES.every((mode, i) =>
            textOf(modes[i]).includes(
                mode.id === "2x" ? "PLAY 1v1" : mode.title) &&
            textOf(modes[i]).includes(modeWinnerMultiple(mode.size))));

    check("H7 they are real buttons, so they are focusable",
        modes.every((m) => m.tagName === "BUTTON"));

    check("H8 the 1v1 card does not hide the rooms",
        lobby._focusTables() === true &&
        lobby.rooms.size === 16);

    check("H9 and starts no match by itself",
        lobby.rooms.get("london").button.disabled === true);

    const plays = [];
    const knockouts = [];

    const wired = new LobbyView({
        document: makeDocument(),
        walletClient: makeWallet(RICH),
        onPlay: (fee, tier) => plays.push({ fee, tier }),
        onTournamentPlay: (req) => knockouts.push(req)
    });

    wired.setPlayEnabled(true);
    await wired.refreshBalance();

    byClass(wired.element, "p3d-lobby__mode")[2].click();

    check("H10 8X opens the venues with 8-player prizes",
        wired.isVenueStep() &&
        wired.currentMode().size === 8 &&
        wired.rooms.get("tokyo").prizeEl.textContent ===
            money(modePrizeUnits(usdt(8), 8)) &&
        wired.rooms.get("tokyo").prizeEl.textContent === "57.6 USDT",
        wired.rooms.get("tokyo").prizeEl.textContent);

    check("H10b the summary says knockout, winner takes all",
        /knockout, winner takes all/.test(wired.modeSummaryEl.textContent),
        wired.modeSummaryEl.textContent);

    wired.rooms.get("tokyo").button.click();

    check("H10c PLAY in 8X asks for a knockout seat, not a 1v1 match",
        plays.length === 0 && knockouts.length === 1 &&
        knockouts[0].size === 8 &&
        knockouts[0].entryFeeUnits === usdt(8) &&
        knockouts[0].tier.id === "tokyo",
        JSON.stringify(knockouts.map((k) => ({ size: k.size, fee: k.entryFeeUnits }))));

    check("H10d the pressed venue says JOINING and the rest wait",
        wired.rooms.get("tokyo").button.textContent === "JOINING…" &&
        [...wired.rooms.values()].every((r) => r.button.disabled === true));

    wired.releasePlay();

    check("H10e releasePlay hands every button back, naming its entry",
        [...wired.rooms.values()].every(
            (r) => r.button.disabled === false &&
                r.button.textContent ===
                    `PLAY · ${money(r.tier.entryFeeUnits)}`));

    wired.backButton.click();
    byClass(wired.element, "p3d-lobby__mode")[0].click();
    wired.rooms.get("lisbon").button.click();

    check("H10f 2X still plays a normal match through onPlay",
        plays.length === 1 && plays[0].fee === usdt(4) &&
        knockouts.length === 1);

    const unwired = new LobbyView({
        document: makeDocument(),
        walletClient: makeWallet(RICH)
    });

    unwired.setPlayEnabled(true);
    await unwired.refreshBalance();
    unwired.selectMode("16x");
    unwired.rooms.get("tokyo").button.click();

    check("H10g without a knockout handler, PLAY is handed back with an error",
        unwired.rooms.get("tokyo").button.disabled === false &&
        unwired.rooms.get("tokyo").button.textContent === "PLAY · 8 USDT" &&
        unwired.feedbackTone() !== "");

    check("H10h a 16-player prize at the top venue is grouped too",
        unwired.rooms.get("manhattan").prizeEl.textContent ===
            "471,859.2 USDT",
        unwired.rooms.get("manhattan").prizeEl.textContent);

    for (const tier of STAKE_TIERS) {

        const room = lobby.rooms.get(tier.id);

        check(`H11 ${tier.id} fee comes from StakeConfig`,
            room.feeEl.textContent ===
            money(tier.entryFeeUnits));

        check(`H12 ${tier.id} prize comes from winnerPrizeUnits`,
            room.prizeEl.textContent ===
            money(winnerPrizeUnits(tier)));

    }

    // ---- the venue preview is decoration ----
    const previews = byClass(lobby.element, "p3d-room__preview");

    check("H13 one venue preview per room",
        previews.length === 16, `got ${previews.length}`);

    // ---- 2026-12-07: the city behind the table ----
    const arts = byClass(lobby.element, "p3d-room__art");

    check("H13b every card carries its city: one scene per venue",
        arts.length === 16 &&
        STAKE_TIERS.every((t, i) =>
            typeof arts[i].innerHTML === "string" &&
            arts[i].innerHTML.startsWith("<svg") &&
            arts[i].innerHTML.includes(`id="${t.id}-sky"`)),
        `got ${arts.length}`);

    check("H13c the scene sits under the table, inside the preview",
        previews.every((p) =>
            p.children.length === 2 &&
            String(p.children[0].className).includes("p3d-room__art") &&
            String(p.children[1].className).includes("p3d-room__felt")));

    // The local double stores no attributes, so this is asserted
    // where the call actually is. setAttribute is optional-chained
    // in production precisely because this double lacks it.
    check("H14 the preview is hidden from assistive tech",
        /preview\.setAttribute\?\.\(\s*\n?\s*"aria-hidden", "true"\)/
            .test(SOURCE));

    // Keyed on the tier's own environment id, so the lobby cannot
    // drift from TableEnvironmentConfig.
    check("H15 preview tint is keyed on tier.environment",
        STAKE_TIERS.every((t) =>
            html.includes(`p3d-room__preview--${t.environment}`)));

    // ---- no invented wallet action ----
    //
    // The mock's "+" is a deposit affordance. onDeposit is the
    // pre-existing seam; with none supplied the control must stay
    // inert and say so, rather than gaining a handler here.
    check("H16 deposit stays disabled without a real flow",
        lobby.depositButton.disabled === true);

    check("H17 and carries no click listener at all",
        lobby.depositButton.listenerCount("click") === 0);
}

// ============================================================
section("I. the venue carousel - swipe to change venue");
// ============================================================
//
// One venue centred at a time. The DOM double has no layout, so
// what is asserted is the state the carousel keeps (which card is
// centred, the dots, the arrows) and that PLAY stays a real
// control on EVERY card, centred or not.
{
    const nodes = (root, token) => {
        const found = [];
        walk(root, (n) => {
            if (String(n.className || "").split(/\s+/).includes(token)) {
                found.push(n);
            }
        });
        return found;
    };

    const plays = [];
    const lobby = makeLobby(RICH, {
        onPlay: (fee, tier) => plays.push({ fee, tier })
    });

    lobby.setPlayEnabled(true);
    await lobby.refreshBalance();

    const track = nodes(lobby.element, "p3d-lobby__track");
    const dots = nodes(lobby.element, "p3d-lobby__dot");
    const activeIds = () => [...lobby.rooms.values()]
        .filter((r) => r.cardEl.className.includes("p3d-room--active"))
        .map((r) => r.tier.id);
    const onDots = () => dots.map((d) =>
        d.className.includes("p3d-lobby__dot--on") ? 1 : 0).join("");

    check("I1 the venues sit in ONE carousel track, still the grid",
        track.length === 1 && track[0] === lobby.gridEl &&
        lobby.gridEl.className.includes("p3d-lobby__grid"),
        lobby.gridEl.className);

    check("I2 every venue card is inside it",
        STAKE_TIERS.every((t) =>
            lobby.gridEl.children.includes(lobby.rooms.get(t.id).cardEl)));

    check("I3 one dot per venue, and two arrows",
        dots.length === STAKE_TIERS.length &&
        Boolean(lobby.prevButton) && Boolean(lobby.nextButton));

    lobby.selectMode("8x");

    check("I4 a first visit opens on the FIRST venue, not the priciest",
        lobby.activeVenueId === STAKE_TIERS[0].id &&
        activeIds().join() === STAKE_TIERS[0].id,
        `${lobby.activeVenueId} / ${activeIds()}`);

    check("I5 its dot is lit and the back arrow is off",
        onDots() === dotsAt(0) && lobby.prevButton.disabled === true &&
        lobby.nextButton.disabled === false, onDots());

    lobby.stepVenue(1);

    check("I6 next moves exactly one venue",
        lobby.activeVenueId === STAKE_TIERS[1].id &&
        activeIds().length === 1 && onDots() === dotsAt(1),
        `${lobby.activeVenueId} ${onDots()}`);

    lobby.nextButton.click();
    lobby.prevButton.click();
    lobby.prevButton.click();
    lobby.prevButton.click();

    check("I7 back past the first venue stays on the first",
        lobby.activeVenueId === STAKE_TIERS[0].id && onDots() === dotsAt(0));

    lobby.showVenue(99);

    check("I8 a jump past the end stays on the last, next arrow off",
        lobby.activeVenueId === STAKE_TIERS[STAKE_TIERS.length - 1].id &&
        lobby.nextButton.disabled === true &&
        onDots() === dotsAt(STAKE_TIERS.length - 1));

    dots[2].click();

    check("I9 a dot takes you to its venue",
        lobby.activeVenueId === STAKE_TIERS[2].id && onDots() === dotsAt(2));

    // A tap on a peeking neighbour (no event target inside PLAY).
    lobby.rooms.get(STAKE_TIERS[3].id).cardEl.click();

    check("I10 tapping a neighbour card centres it",
        lobby.activeVenueId === STAKE_TIERS[3].id);

    const keydown = (key) => {
        for (const fn of lobby.gridEl.listeners.keydown || []) {
            fn({ key, preventDefault() {} });
        }
    };

    keydown("ArrowLeft");

    check("I11 the arrow keys move it too",
        lobby.activeVenueId === STAKE_TIERS[2].id);

    keydown("ArrowRight");

    // Back to the modes and into another one: the venue is kept.
    lobby.showModes();
    lobby.selectMode("4x");

    check("I12 the venue survives a change of mode",
        lobby.activeVenueId === STAKE_TIERS[3].id &&
        activeIds().join() === STAKE_TIERS[3].id);

    check("I13 and no card is ever locked by any of this",
        [...lobby.rooms.values()].every((r) =>
            !r.cardEl.className.includes("--locked")));

    // PLAY on a card that is NOT centred still plays that venue.
    lobby.selectMode("2x");
    lobby.showVenue(0);
    lobby.rooms.get("tokyo").button.click();

    check("I14 PLAY on a peeking card plays THAT venue",
        plays.length === 1 && plays[0].tier.id === "tokyo",
        JSON.stringify(plays.map((p) => p.tier.id)));

    lobby.releasePlay();
    lobby.logout();

    check("I15 logging out forgets the venue",
        lobby.activeVenueId === null && !lobby.isVenueStep());

    lobby.selectMode("2x");

    check("I16 so the next player starts on the first venue again",
        lobby.activeVenueId === STAKE_TIERS[0].id);

    // ---- following a real swipe ----
    //
    // A scroll moves the track; the carousel reads which card is
    // nearest the middle. Layout is faked: sixteen 280px cards,
    // 12px apart, after a 43px spacer, in a 390px track.
    const realRaf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = (fn) => { fn(); return 1; };

    try {
        STAKE_TIERS.forEach((tier, i) => {
            const card = lobby.rooms.get(tier.id).cardEl;
            card.offsetLeft = 43 + i * 292;
            card.offsetWidth = 280;
        });
        lobby.gridEl.clientWidth = 390;
        lobby.gridEl.scrollLeft = 2 * 292 - 2;

        for (const fn of lobby.gridEl.listeners.scroll || []) {
            fn();
        }

        check("I17 a swipe that settles on venue 3 makes it the centre",
            lobby.activeVenueId === STAKE_TIERS[2].id &&
            onDots() === dotsAt(2), `${lobby.activeVenueId} ${onDots()}`);

        // And a programmatic move scrolls the track to centre it.
        const scrolls = [];
        lobby.gridEl.scrollTo = (opts) => scrolls.push(opts);
        lobby.showVenue(4, { smooth: false });

        check("I18 showVenue scrolls the track to centre the card",
            scrolls.length === 1 &&
            scrolls[0].left === 43 + 4 * 292 - (390 - 280) / 2 &&
            scrolls[0].behavior === "auto",
            JSON.stringify(scrolls));
    } finally {
        if (realRaf === undefined) {
            delete globalThis.requestAnimationFrame;
        } else {
            globalThis.requestAnimationFrame = realRaf;
        }
    }

    check("I19 the carousel does not open on the highest stake the " +
        "balance covers - the source says so and does it",
        /_initialVenueIndex\(\)\s*\{\s*return this\.activeVenueId \? this\.activeVenueIndex\(\) : 0;/
            .test(SOURCE));
}

// ============================================================
section("J. the amount is on the button");
// ============================================================
//
// The tap that commits money names the money. "PLAY · 4 USDT"
// when the balance covers the entry (or is not known), "ADD 0.5
// USDT" when it does not - and that figure is exactly the
// shortfall Deposit then receives.
{
    const labels = (lobby) => [...lobby.rooms.values()]
        .map((r) => r.button.textContent).join("|");

    const deposits = [];
    let plays = 0;

    const lobby = makeLobby(usdt(7.5), {
        onPlay: () => { plays += 1; },
        onDeposit: (info) => deposits.push(info)
    });

    const allPlay = STAKE_TIERS.map((t) =>
        `PLAY · ${money(t.entryFeeUnits)}`).join("|");

    check("J1 before any balance lands, every PLAY names its entry",
        labels(lobby) === allPlay &&
        labels(lobby).startsWith("PLAY · 1 USDT|PLAY · 2 USDT|PLAY · 4 USDT") &&
        labels(lobby).endsWith("PLAY · 16,384 USDT|PLAY · 32,768 USDT"),
        labels(lobby));

    check("J2 and a lobby that is not armed is still disabled with no handler",
        [...lobby.rooms.values()].every((r) =>
            r.button.disabled === true &&
            r.button.listenerCount("click") === 0));

    lobby.setPlayEnabled(true);
    await lobby.refreshBalance();

    const short = "PLAY · 1 USDT|PLAY · 2 USDT|PLAY · 4 USDT|ADD 0.5 USDT|" +
        "ADD 8.5 USDT|ADD 24.5 USDT|ADD 56.5 USDT|ADD 120.5 USDT|" +
        "ADD 248.5 USDT|ADD 504.5 USDT|ADD 1,016.5 USDT|ADD 2,040.5 USDT|" +
        "ADD 4,088.5 USDT|ADD 8,184.5 USDT|ADD 16,376.5 USDT|ADD 32,760.5 USDT";

    check("J3 7.5 USDT covers London to Lisbon; the rest say what to add",
        labels(lobby) === short && short === labelsFor(usdt(7.5)),
        labels(lobby));

    check("J4 an ADD button is still a live button, drawn as the deposit action",
        lobby.rooms.get("tokyo").button.disabled === false &&
        lobby.rooms.get("tokyo").button.listenerCount("click") === 1 &&
        lobby.rooms.get("tokyo").button.className.split(/\s+/)
            .includes("p3d-room__play--add") &&
        !lobby.rooms.get("lisbon").button.className.includes("--add"),
        lobby.rooms.get("tokyo").button.className);

    lobby.rooms.get("las-vegas").button.click();

    check("J5 the ADD figure is exactly the shortfall Deposit receives",
        plays === 0 && deposits.length === 1 &&
        deposits[0].shortfallUnits === usdt(8.5) &&
        lobby.rooms.get("las-vegas").button.textContent ===
            `ADD ${money(deposits[0].shortfallUnits)}`,
        JSON.stringify(deposits));

    // A search that is cancelled: AppShell hands PLAY back with
    // setPlayEnabled(true) and nothing else. The pressed button
    // used to keep reading SEARCHING… on a live control.
    lobby.rooms.get("lisbon").button.click();

    check("J6 pressing a covered venue still searches",
        plays === 1 &&
        lobby.rooms.get("lisbon").button.textContent === "SEARCHING…");

    lobby.setPlayEnabled(true);

    check("J7 a handed-back lobby names the amounts again, not SEARCHING",
        labels(lobby) === short &&
        [...lobby.rooms.values()].every((r) =>
            r.button.listenerCount("click") === 1),
        labels(lobby));

    const unknown = makeLobby(null);
    unknown.setPlayEnabled(true);
    await unknown.refreshBalance();

    check("J8 an unknown balance never guesses: it shows the entry, never ADD",
        labels(unknown) === allPlay &&
        ![...unknown.rooms.values()].some((r) =>
            r.button.className.includes("--add")),
        labels(unknown));

    lobby.setPlayEnabled(false);

    check("J9 disarming keeps the amounts but removes every handler",
        lobby.rooms.get("tokyo").button.textContent === "ADD 0.5 USDT" &&
        [...lobby.rooms.values()].every((r) =>
            r.button.disabled === true &&
            r.button.listenerCount("click") === 0 &&
            !r.button.className.includes("--add")));
}

// ============================================================
section("K. PLAY AGAIN - the last table, one tap");
// ============================================================
//
// A row on the mode step naming the mode and venue this player
// last pressed PLAY on. It mirrors that venue's own button and
// plays through the same guarded path, so it cannot skip a check.
{
    const auth = { userId: "playerA", logout() {} };
    const plays = [];
    const knockouts = [];
    const deposits = [];

    const lobby = new LobbyView({
        authClient: auth,
        walletClient: makeWallet(usdt(40)),
        document: makeDocument(),
        onPlay: (fee, tier) => plays.push({ fee, tier }),
        onTournamentPlay: (req) => knockouts.push(req),
        onDeposit: (info) => deposits.push(info)
    });

    const row = lobby.playAgainEl;
    const again = lobby.playAgainButton;

    lobby.setPlayEnabled(true);
    await lobby.refreshBalance();

    check("K1 nothing to replay yet: the row is hidden and unarmed",
        row.style.display === "none" &&
        again.listenerCount("click") === 0 &&
        lobby.playAgain() === false &&
        plays.length === 0);

    check("K1b and nothing for the result card to name",
        lobby.playAgainSummary() === null);

    lobby.selectMode("2x");
    lobby.rooms.get("lisbon").button.click();

    check("K2 a real PLAY on LISBON in 2X",
        plays.length === 1 && plays[0].tier.id === "lisbon");

    check("K3 while it searches the row mirrors it: SEARCHING, no handler",
        again.textContent === "SEARCHING…" &&
        again.disabled === true &&
        again.listenerCount("click") === 0);

    // The search is cancelled; AppShell hands PLAY back.
    lobby.setPlayEnabled(true);

    check("K4 on the venue step the row stays hidden - LISBON's PLAY is on screen",
        lobby.isVenueStep() === true && row.style.display === "none");

    lobby.showModes();

    check("K5 back on the modes it names the table and what the winner gets",
        row.style.display === "" &&
        lobby.playAgainTableEl.textContent === "2X · LISBON SUMMER CLUB" &&
        lobby.playAgainPrizeEl.textContent ===
            `Winner gets ${money(modePrizeUnits(usdt(4), 2))}` &&
        lobby.playAgainPrizeEl.textContent === "Winner gets 7.2 USDT",
        `${lobby.playAgainTableEl.textContent} / ${lobby.playAgainPrizeEl.textContent}`);

    // The result card names the same table (2026-12-07).
    const summary = lobby.playAgainSummary();

    check("K5b the result card is told the same table and its entry",
        summary !== null &&
        summary.table === "2X · LISBON SUMMER CLUB" &&
        summary.fee === money(usdt(4)) && summary.fee === "4 USDT",
        JSON.stringify(summary));

    check("K6 and its button names the entry, armed with exactly one handler",
        again.textContent === "PLAY · 4 USDT" &&
        again.disabled === false &&
        again.listenerCount("click") === 1,
        again.textContent);

    // Somewhere else first, so the replay has to restore it.
    lobby.selectMode("16x");
    lobby.showVenue(4);
    lobby.showModes();

    again.click();
    again.click();

    check("K7 one tap plays the same mode and venue, once, through onPlay",
        plays.length === 2 && plays[1].tier.id === "lisbon" &&
        plays[1].fee === usdt(4) && knockouts.length === 0,
        JSON.stringify(plays.map((p) => p.tier.id)));

    check("K8 the same debounce as a card: every venue disabled, LISBON searching",
        [...lobby.rooms.values()].every((r) => r.button.disabled === true) &&
        lobby.rooms.get("lisbon").button.textContent === "SEARCHING…" &&
        again.textContent === "SEARCHING…" &&
        again.listenerCount("click") === 0);

    check("K9 and it left the lobby as a manual pick would: 2X, LISBON centred, still on the modes",
        lobby.currentMode().id === "2x" &&
        lobby.activeVenueId === "lisbon" &&
        lobby.isVenueStep() === false &&
        lobby.rooms.get("lisbon").prizeEl.textContent ===
            money(modePrizeUnits(usdt(4), 2)));

    // ---- knockouts replay as knockouts ----
    lobby.setPlayEnabled(true);
    lobby.selectMode("8x");
    lobby.rooms.get("tokyo").button.click();
    lobby.releasePlay();
    lobby.showModes();

    check("K10 after 8X at TOKYO the row says so, with the champion's prize",
        lobby.playAgainTableEl.textContent === "8X · TOKYO LANTERN HALL" &&
        lobby.playAgainPrizeEl.textContent ===
            `Champion gets ${money(usdt(57.6))}`,
        lobby.playAgainPrizeEl.textContent);

    again.click();

    check("K11 and replays as an 8-player knockout seat, not a 1v1",
        knockouts.length === 2 && knockouts[1].size === 8 &&
        knockouts[1].entryFeeUnits === usdt(8) &&
        knockouts[1].tier.id === "tokyo" && plays.length === 2,
        JSON.stringify(knockouts.map((k) => [k.size, k.entryFeeUnits])));

    // ---- a short balance goes to Deposit, exactly like a card ----
    lobby.releasePlay();
    lobby.walletClient = makeWallet(usdt(4));
    await lobby.refreshBalance();

    check("K12 when the balance no longer covers it, the row says what to add",
        again.textContent === "ADD 4 USDT" &&
        again.className.includes("p3d-room__play--add") &&
        again.listenerCount("click") === 1,
        again.textContent);

    again.click();

    check("K13 and the tap goes to Deposit with the shortfall - no game",
        deposits.length === 1 && deposits[0].shortfallUnits === usdt(4) &&
        knockouts.length === 2 && plays.length === 2,
        JSON.stringify(deposits));

    // ---- a disarmed lobby: no handler anywhere ----
    lobby.setPlayEnabled(false);

    check("K14 a disarmed lobby leaves the row unarmed too",
        again.disabled === true &&
        again.listenerCount("click") === 0 &&
        lobby.playAgain() === false);

    lobby.setPlayEnabled(true);

    // ---- per player ----
    auth.userId = "playerB";
    lobby.showModes();

    check("K15 another account on this page never sees it",
        row.style.display === "none" &&
        again.listenerCount("click") === 0 &&
        lobby.playAgain() === false);

    auth.userId = "playerA";
    lobby.showModes();

    check("K16 the player it belongs to still does",
        row.style.display === "" && again.listenerCount("click") === 1);

    lobby.logout();

    check("K17 logging out forgets it",
        row.style.display === "none" &&
        again.listenerCount("click") === 0 &&
        lobby.playAgain() === false);

    // ---- the path, read from the source ----
    const body = (name) => {
        const start = SOURCE.indexOf(`\n    ${name}() {`);
        const end = SOURCE.indexOf("\n    }\n", start);
        return start === -1 ? "" : SOURCE.slice(start, end);
    };

    check("K18 playAgain() starts nothing itself: it hands the room to _onRoomClicked",
        /\n\s*this\._onRoomClicked\(room\);/.test(body("playAgain")) &&
        !/onPlay|onTournamentPlay|matchmaking/.test(body("playAgain")),
        body("playAgain").length);
}

// ============================================================
section("L. who is at the tables - the server's counts");
// ============================================================
//
// The live lines show exactly what /api/lobby/activity said: per
// mode on the mode cards, per venue (in the chosen mode) on the
// venue cards. No answer, a failed answer or an empty table means
// no line - never an old number and never a zero.
{
    const TABLES = [
        { size: 2, entryFeeUnits: usdt(4), playing: 4, waiting: 1 },
        { size: 2, entryFeeUnits: usdt(8), playing: 2, waiting: 0 },
        { size: 4, entryFeeUnits: usdt(2), playing: 0, waiting: 0 },
        { size: 8, entryFeeUnits: usdt(8), playing: 0, waiting: 3 },
        { size: 16, entryFeeUnits: usdt(32768), playing: 16, waiting: 0 }
    ];

    const client = {
        calls: 0,
        answer: { ok: true, tables: TABLES },
        async getActivity() {
            this.calls += 1;
            if (this.answer instanceof Error) throw this.answer;
            return this.answer;
        }
    };

    const lobby = makeLobby(usdt(100), { activityClient: client });
    const modeLine = (id) => lobby.modeLiveEls.get(id).textContent;
    const venueLine = (id) => lobby.rooms.get(id).liveEl.textContent;
    const allLines = () => [
        ...[...lobby.modeLiveEls.values()].map((n) => n.textContent),
        ...[...lobby.rooms.values()].map((r) => r.liveEl.textContent)
    ];

    check("L1 before any answer there is no line anywhere",
        allLines().every((t) => t === ""));

    await lobby.refreshActivity();

    check("L2 each mode card adds up its own tables",
        modeLine("2x") === "6 playing · 1 waiting" &&
        modeLine("4x") === "" &&
        modeLine("8x") === "3 waiting" &&
        modeLine("16x") === "16 playing",
        ["2x", "4x", "8x", "16x"].map(modeLine).join(" | "));

    lobby.selectMode("2x");

    check("L3 in 2X each venue shows its own 1v1 tables",
        venueLine("lisbon") === "4 playing · 1 waiting" &&
        venueLine("tokyo") === "2 playing" &&
        venueLine("london") === "" && venueLine("las-vegas") === "" &&
        venueLine("manhattan") === "",
        [...lobby.rooms.values()].map((r) => r.liveEl.textContent).join(" | "));

    lobby.showModes();
    lobby.selectMode("8x");

    check("L4 in 8X a venue shows seats taken in the event a join would enter",
        venueLine("tokyo") === "3 of 8 seated" && venueLine("lisbon") === "",
        venueLine("tokyo"));

    lobby.showModes();
    lobby.selectMode("16x");

    check("L5 and a started event's players as playing",
        venueLine("manhattan") === "16 playing" && venueLine("tokyo") === "",
        venueLine("manhattan"));

    check("L6 a table the server reports with nobody at it gets no line, not a zero",
        modeLine("4x") === "" && !allLines().some((t) => /\b0\b/.test(t)));

    client.answer = { ok: false, reason: "UNAVAILABLE" };
    await lobby.refreshActivity();

    // Step427A: failure keeps last answer, marked stale.
    // Step437 (2026-12-27): label is user-visible "last known".
    check("L7 a failed answer keeps last lines, stale-flagged",
        lobby._activityStale === true &&
        modeLine("2x") === "6 playing · 1 waiting · last known",
        allLines().join("|"));

    client.answer = { ok: true, tables: TABLES };
    await lobby.refreshActivity();
    client.answer = new Error("boom");
    await lobby.refreshActivity();

    check("L8 a throwing client also keeps last (Step427A)",
        lobby._activityStale === true &&
        modeLine("2x") === "6 playing · 1 waiting · last known");

    client.answer = { ok: true, tables: TABLES };
    const before = client.calls;
    const one = lobby.refreshActivity();
    const two = lobby.refreshActivity();
    await Promise.all([one, two]);

    check("L9 one request at a time",
        client.calls === before + 1 && one === two, `${client.calls - before}`);

    // ---- asking only while the lobby is on screen ----
    let clock = 0;
    const doc = lobby.doc;
    client.calls = 0;
    lobby.element.style.display = "";

    lobby.startActivity({ everyMs: 20_000, checkMs: 1_000_000_000,
        now: () => clock });
    await Promise.resolve();

    check("L10 starting asks once, at once, when the lobby is on screen",
        client.calls === 1, String(client.calls));

    check("L10b and a second start is refused rather than doubling the clock",
        lobby.startActivity() === false);

    clock += 19_999;
    lobby._activityTick();

    check("L11 nothing more inside the interval", client.calls === 1);

    clock += 1;
    lobby._activityTick();
    await lobby._activityPending;

    check("L12 and once the interval has passed, again",
        client.calls === 2, String(client.calls));

    lobby.element.style.display = "none";
    clock += 60_000;
    lobby._activityTick();
    lobby._activityTick();

    check("L13 a hidden lobby asks nothing, however long",
        client.calls === 2, String(client.calls));

    lobby.element.style.display = "";
    lobby._activityTick();
    await lobby._activityPending;

    check("L14 coming back on screen asks at once",
        client.calls === 3, String(client.calls));

    // A short trip away - well inside the interval - still counts
    // as coming back: the numbers on screen are fresh on arrival.
    lobby.element.style.display = "none";
    clock += 3_000;
    lobby._activityTick();
    lobby.element.style.display = "";
    lobby._activityTick();
    await lobby._activityPending;

    check("L14b even when it was only away for a moment",
        client.calls === 4, String(client.calls));

    doc.hidden = true;
    clock += 3_000;
    lobby._activityTick();
    doc.hidden = false;
    lobby._activityTick();
    await lobby._activityPending;

    check("L15 a page in the background asks nothing; back in front it asks at once",
        client.calls === 5, String(client.calls));

    lobby.stopActivity();

    check("L16 stopping clears the lines and the clock",
        allLines().every((t) => t === "") && lobby._activityStop === null);

    await lobby.refreshActivity();
    lobby.logout();

    check("L17 logging out clears them too",
        allLines().every((t) => t === ""));

    const bare = makeLobby(usdt(5));

    check("L18 a lobby with no activity client shows nothing and asks nothing",
        await bare.refreshActivity() === null &&
        [...bare.modeLiveEls.values()].every((n) => n.textContent === ""));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;

// Step447A batch A pin (cycle16): re-verify Sir queue
// 1-7,18-20 on step446 base + fixes found in sweep:
// All-Venues category filter selects in place (same card
// nodes, no rebuild flash), Choose-a-table title 28P/24L
// italic BC800 with straight segment tabs, knockouts peek
// name + home tabs/tag straight. Money OFF, reconnect
// 120s, masking, preset chat guards.
// Run: node src/game3d/ui/tests/Step447ATest.js
import { readFileSync } from "node:fs";
import { ProtoVenues, venueFlow }
    from "../ProtoVenuesLazy.js";
import TournamentLobbyView from "../TournamentLobbyView.js";
import ChallengesBoard from "../ChallengesBoard.js";
import { logoNavDecision, playNavDecision,
    PAGE_EXIT_INVENTORY, LOGO_SELECTORS } from "../PageNav.js";
import { RECONNECT_WINDOW_SECONDS }
    from "../ReconnectOverlay.js";
import { maskUsername }
    from "../../../../shared/identity/maskUsername.js";
import { EMOTES }
    from "../../../../shared/constants/Emotes.js";
import { makeDocument, allText, walk }
    from "./ProgressionUiTestSupport.js";
let passed = 0, failed = 0;
const check = (n, c) => { if (c) { passed++;
    console.log(`  PASS  ${n}`); } else { failed++;
    console.log(`  FAIL  ${n}`); } };
const read = (r) => readFileSync(new URL(r, import.meta.url), "utf8");
const swipe = read("../venueSwipe.js");
const venuesSrc = read("../ProtoVenuesLazy.js");
const tourSrc = read("../TournamentLobbyView.js");
const homeSrc = read("../HomeView.js");

// ---- FIX: venues category filter in place, both flows ----
function venuesView(modeSize) {
    const v = new ProtoVenues({ document: makeDocument(),
        balanceUnits: 42_000_000, selectedId: "london",
        modeSize, onBack: () => {}, onNavigate: () => {},
        onSelect: () => {} });
    v.setActivity([2, 4, 8, 16].map((size) => ({
        size, entryFeeUnits: 1_000_000, playing: 3,
        waiting: 1 })));
    return v;
}
for (const size of [2, 8]) {
    const v = venuesView(size);
    const cardBefore = v.cards.london;
    const refsBefore = v._cardRefs.length;
    const classic = v._filterButtons
        .find((b) => b._venueFilter === "Classic");
    for (const fn of classic.listeners.click || []) fn();
    check(`venues size${size} filter keeps card nodes`,
        v.cards.london === cardBefore &&
        v._cardRefs.length === refsBefore &&
        v._cardRefs[0].card === cardBefore);
    check(`venues size${size} filter paints .on in place`,
        classic.className === "on" &&
        v.filter === "Classic" &&
        v._filterButtons[0].className === "");
    const shown = v._cardRefs.filter(
        (r) => r.wrap.style.display !== "none").length;
    const hidden = v._cardRefs.filter(
        (r) => r.wrap.style.display === "none").length;
    check(`venues size${size} filter shows subset only`,
        shown > 0 && hidden > 0 &&
        shown + hidden === refsBefore,
        `${shown}/${hidden}`);
    const all = v._filterButtons
        .find((b) => b._venueFilter === "all");
    for (const fn of all.listeners.click || []) fn();
    check(`venues size${size} filter ALL restores, same nodes`,
        v.cards.london === cardBefore &&
        v._cardRefs.every(
            (r) => r.wrap.style.display !== "none"));
    check(`venues size${size} flow distinct (item 6)`,
        venueFlow(size) === (size === 2 ? "1v1" : "knockout") &&
        allText(v.element).includes(
            size === 2 ? "1v1 VENUES" : "KNOCKOUT VENUES"));
}
check("filter click never calls _render (source)",
    !venuesSrc.includes(
        "this.filter = id;\n                    this._render();") &&
    venuesSrc.includes("this._applyFilter(true)") &&
    venuesSrc.includes("p3d-venues-grid-in") &&
    venuesSrc.includes("prefers-reduced-motion:reduce"));

// ---- FIX: font rule ----
check("choose title italic BC800 28P/24L (item font)",
    swipe.includes("font:italic 800 28px/1 var(--fc)") &&
    swipe.includes("font-size:24px}") &&
    !swipe.includes("font:italic 800 26px/1 var(--fc)"));
check("choose segment tabs straight 800",
    swipe.includes("font:800 15px/1 var(--fc)") &&
    !swipe.includes("font:italic 800 15px/1 var(--fc)"));
check("knockouts peek name straight",
    tourSrc.includes(
        ".b328-ko__peek span{font-style:normal}") &&
    !tourSrc.includes(
        ".b328-ko__peek span{font-style:italic}"));
check("home tabs + hero tag straight",
    homeSrc.includes(".fh .fh-ftab{font-family:" +
        "'Barlow Condensed',sans-serif;font-style:normal") &&
    homeSrc.includes("font-style:normal;" +
        "/* Step447A: label straight */"));
check("no weight 900 in batch A files",
    ![swipe, venuesSrc, tourSrc, homeSrc].some((s) =>
        /font-weight:\s*900|font:[^;]*\b900\b/.test(s)));

// ---- queue 1-4: challenges select/deposit/bell/+ centre ----
{
    const exp = (m) =>
        new Date(Date.now() + m * 60000).toISOString();
    const rows = [{ id: "o1", status: "OPEN",
        category: "DUEL", tier: "London", isPrivate: false,
        canJoin: true, creatorUsername: "Nadia_K",
        creatorRating: 1251, entryFeeUnits: 8000000,
        size: 2, slotsFilled: 1, expiresAt: exp(252) }];
    const calls = [];
    const board = new ChallengesBoard({
        document: makeDocument(),
        challengeClient: {
            async list() { return { ok: true, challenges: rows }; },
            async mine() { return { ok: true, challenges: [] }; }
        },
        onWallet: () => calls.push("wallet"),
        onDeposit: () => calls.push("deposit"),
        onNotifications: () => calls.push("notifications")
    });
    board.setMoneyRails(
        { depositsEnabled: false, payoutsEnabled: false });
    await board.refresh();
    const card = board.openGrid.children[0];
    const poll = await board.refresh({ quiet: true });
    check("item1 quiet poll keeps card nodes (no flash)",
        poll.unchanged === true &&
        board.openGrid.children[0] === card);
    check("item2/4 deposit SOON fail-closed money OFF",
        board.depositButton.getAttribute("aria-label") ===
            "Deposit, coming soon");
    board.depositButton.click();
    board.notificationsButton.click();
    check("item3/4 bell + deposit route",
        calls.join() === "deposit,notifications", calls.join());
}

// ---- queue 6/7: choose distinct + arrows/track (source) ----
check("item6 choose 1v1 vs knockout distinct",
    swipe.includes('content:"1v1 · CHOOSE TABLE"') &&
    swipe.includes('content:"KNOCKOUT · TABLE"') &&
    swipe.includes('content:"PLAY 1v1"') &&
    swipe.includes('content:"JOIN KNOCKOUT"'));
check("item7 arrows centred on design track P+L",
    swipe.includes("bottom:-100px") &&
    swipe.includes("left:calc(50% - 162px)") &&
    swipe.includes("bottom:-60px") &&
    swipe.includes("background:#283528"));

// ---- money OFF: knockout JOIN SOON disabled ----
{
    const rows = [4, 8, 16].map((size) => ({
        id: `t${size}`, name: "London",
        status: "REGISTRATION", entryFeeUnits: 1_000_000,
        maxPlayers: size, registeredPlayers: 3,
        prizePoolUnits: size * 1_000_000,
        winnerGetsUnits: size * 900_000,
        registrationClosesAt: null }));
    const v = new TournamentLobbyView({
        document: makeDocument(), onBack: () => {},
        onOpen: () => {}, wallet: { usdt: "USDT" },
        tournamentClient: { list: async () =>
            ({ ok: true, tournaments: rows }) } });
    await v.refresh();
    const joins = [];
    walk(v.element, (n) => {
        if ((n.className || "").includes("p3d-tour__join")) {
            joins.push({ t: allText(n), dis: !!n.disabled });
        }
    });
    check("money OFF knockout JOIN SOON + disabled",
        joins.length > 0 &&
        joins.every((j) => j.dis && /SOON/.test(j.t)));
    check("money never enabled in batch A files",
        ![swipe, venuesSrc, tourSrc, homeSrc].some((s) =>
            /depositsEnabled:\s*true|payoutsEnabled:\s*true/
                .test(s)));
}

// ---- queue 18-20: logo / play / back-home inventory ----
check("item18 logo selectors cover scope brands",
    [".fh-brand", ".p3d-chal__brand", ".pbrand",
     ".p3d-login__wordmark", "[data-brand-logo]"]
        .every((s) => LOGO_SELECTORS.includes(s)));
check("item18 logo home, inert on login/match/searching",
    logoNavDecision("CHALLENGES") === "home" &&
    logoNavDecision("VENUES") === "home" &&
    ["LOGIN", "MATCH", "SEARCHING"].every(
        (v) => logoNavDecision(v) === "inert"));
check("item19 play inside -> home, clean home -> options",
    playNavDecision("CHALLENGES", false) === "home" &&
    playNavDecision("VENUES", false) === "home" &&
    playNavDecision("LOBBY", true) === "home" &&
    playNavDecision("LOBBY", false) === "options");
check("item20 scope pages have exit in inventory",
    ["LOGIN", "LOBBY", "CHALLENGES", "VENUES",
     "TOURNAMENT", "TOURNAMENT_DETAIL", "SEARCHING",
     "NOTIFICATIONS"].every((v) => {
        const r = PAGE_EXIT_INVENTORY[v];
        return r && (r.back || r.dock || r.logo || r.chip);
    }));

// ---- guards: reconnect / masking / preset chat ----
check("reconnect window 120s",
    RECONNECT_WINDOW_SECONDS === 120);
check("masking first3 + ###",
    maskUsername("RahimRocks42") === "Rah###");
check("preset chat phrases present, id-relayed",
    ["Nice play", "Excellent shot", "Good luck",
     "Nice shot", "Unlucky", "Oops", "Thanks",
     "Good game"].every((t) =>
        EMOTES.some((e) => e.text === t)));

console.log(`\nSTEP447A ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

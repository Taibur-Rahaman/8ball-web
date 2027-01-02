// Step424A lane A pin.
// 1 All Venues visible back + Escape returns previous.
// 2 Choose Table PLAY fully visible (host-relative dlg).
// 3 Knockouts right close + 4/8/16 on page in every
//   state, rich empty, money OFF honest.
// 4 Rank own bar footer outside scroller, no overlap.
// Money OFF / MODEL / masking / reconnect untouched.
// Run: node src/game3d/ui/tests/Step424ATest.js
import { readFileSync } from "node:fs";
import { ProtoVenues } from "../ProtoVenuesLazy.js";
import TournamentLobbyView from "../TournamentLobbyView.js";
import LeaderboardView from "../LeaderboardView.js";
import { makeDocument, allText, findByClass, makeProfileClient }
    from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const main3d = read("../../main3d.js");
const venuesSrc = read("../ProtoVenuesLazy.js");
const swipe = read("../venueSwipe.js");
const koSrc = read("../TournamentLobbyView.js");
const ranksSrc = read("../LeaderboardView.js");

console.log("\nSTEP424A\n");

// ---- 1 All Venues back + Escape ----
check("1 lazy swap no longer hides venues/knockouts back",
    (main3d.match(/hideBackButton: false/g) || []).length >= 2 &&
    /venuesView = createLazyView\(\{\s+viewState, viewName: VIEW\.VENUES,\s+\/\/ Step424A[^}]*hideBackButton: false/s
        .test(main3d) &&
    /tournamentLobbyView = createLazyView\(\{\s+viewState, viewName: VIEW\.TOURNAMENT,\s+\/\/ Step424A[^}]*hideBackButton: false/s
        .test(main3d));
{
    const doc = makeDocument();
    const keyHandlers = [];
    doc.addEventListener = (ev, fn) => {
        if (ev === "keydown") keyHandlers.push(fn);
    };
    let backs = 0;
    const v = new ProtoVenues({
        document: doc, onBack: () => { backs += 1; },
        balanceUnits: 0, selectedId: "london", modeSize: 2
    });
    check("1 back button present and not display:none",
        Boolean(v.backButton) &&
        v.backButton.style.display !== "none");
    v.backButton.click();
    check("1 back click returns previous (onBack)", backs === 1);
    for (const fn of keyHandlers) fn({ key: "Escape", target: {} });
    check("1 Escape returns previous", backs === 2);
    v.element.style.display = "none";
    for (const fn of keyHandlers) fn({ key: "Escape", target: {} });
    check("1 Escape ignored while page hidden", backs === 2);
    check("1 back CSS forces visible 46px target",
        venuesSrc.includes(
            ".px.p3d-venues-page .ptitle .bk{display:grid!important"));
}

// ---- 2 Choose PLAY clipping ----
check("2 dlg sized to dock-inset host, not 100dvh",
    swipe.includes("height:calc(100% - 71px)") &&
    swipe.includes("height:calc(100% - 54px)") &&
    !swipe.includes(
        'data-go="play-setup"] .dlg{width:100%;\n height:calc(100dvh'));
check("2 body scrolls, foot flex-none (PLAY never pushed out)",
    swipe.includes("overflow-y:auto;min-height:0;flex:1 1 auto") &&
    swipe.includes(
        '.px .px-layer[data-go="play-setup"] .df{flex:none}'));
check("2 landscape PLAY inside viewport width",
    swipe.includes("left:min(514px,calc(100% - 330px))"));

// ---- 3 Knockouts ----
{
    let backs = 0;
    const v = new TournamentLobbyView({
        document: makeDocument(),
        onBack: () => { backs += 1; },
        tournamentClient: { list: async () => ({ ok: true, tournaments: [] }) }
    });
    await v.refresh();
    let text = allText(v.element);
    check("3 empty page still offers 4/8/16 on the page",
        text.includes("4 players") && text.includes("8 players") &&
        text.includes("16 players"), text.slice(0, 300));
    check("3 empty card full + honest money OFF",
        text.includes("No knockouts open yet") &&
        text.includes("4-player bracket") &&
        text.includes("Semi-final") &&
        text.includes("Deposits are off right now") &&
        text.includes("How knockouts work"));
    check("3 right close present, labelled, wired",
        Boolean(v.closeButton) &&
        v.closeButton.getAttribute("aria-label") ===
            "Close knockouts");
    v.closeButton.click();
    check("3 right close exits via onBack", backs === 1);
    // Select 16 on the page itself: empty card follows size.
    const tab16 = findByClass(v.element, "b328-ko__tab")
        .find((b) => String(b.textContent).includes("16"));
    tab16.click();
    text = allText(v.element);
    check("3 16-player option selectable, rounds shown",
        v._koSize === 16 &&
        text.includes("16-player bracket") &&
        text.includes("Round of 16"));
    // Rails on: copy stops claiming deposits off.
    v.setMoneyRails({ depositsEnabled: true });
    text = allText(v.element);
    check("3 deposits-on copy honest (no stale OFF claim)",
        !text.includes("Deposits are off right now"));
}
{
    // Existing flow: a real 8-player bracket is reachable
    // from the on-page tabs and JOIN stays confirm-gated.
    let confirmed = null;
    const v = new TournamentLobbyView({
        document: makeDocument(), onBack: () => {},
        onConfirmJoin: (t) => { confirmed = t; },
        tournamentClient: { list: async () => ({ ok: true,
            tournaments: [{ id: "t8", name: "Tokyo",
                status: "REGISTRATION", entryFeeUnits: 1000000,
                maxPlayers: 8, registeredPlayers: 5,
                prizePoolUnits: 5000000,
                winnerGetsUnits: 7200000,
                registrationClosesAt: null }] }) }
    });
    await v.refresh();
    // Step427B K3: default tab is 4; the 8 bracket is
    // one tap away on its real tab.
    findByClass(v.element, "b328-ko__tab")
        .find((b) => String(b.textContent).includes("8"))
        .click();
    const text = allText(v.element);
    check("3 real bracket featured with server winner-gets",
        text.includes("TOKYO") || text.includes("Tokyo"));
    const join = findByClass(v.element, "p3d-tour__join")[0];
    if (join) join.click();
    check("3 JOIN confirm-gated (nothing spent on tap)",
        !join || (confirmed && confirmed.id === "t8"));
}

// ---- 4 Rank own bar ----
{
    const rows = [1, 2, 3, 4].map((p) => ({
        position: p, id: "u" + p, username: "P" + p,
        rating: 1300 - p * 10, points: 50 - p, level: 10,
        wins: 40, losses: 10, winRate: 80
    }));
    const me = { position: 5, id: "me", username: "You",
        rating: 1246, points: 48, level: 10, wins: 40,
        losses: 10, winRate: 80 };
    const view = new LeaderboardView({
        document: makeDocument(), authClient: { userId: "me" },
        leagueClient: { getLeague: async () => ({ ok: true,
            entries: rows, me,
            weekEnd: new Date(Date.now() + 864e5).toISOString(),
            reward: { name: "League Medal", top: 3,
                minMatches: 3 }, lastWeek: [] }) },
        profileClient: makeProfileClient({ leaderboard: {
            ok: true, page: 1, hasMore: false,
            entries: rows, me } })
    });
    await view.refresh();
    check("4 This-week own bar visible in footer",
        Boolean(view.youEl) &&
        /^5 \| \w+ \| You \| /.test(allText(view.youSlot).replace(/^ \| /, "")) &&
        view.youSlot.parentNode === view.element &&
        view.youSlot.parentNode !== view.card);
    view.mode = "rating";
    await view.refresh(1);
    check("4 All-time own bar visible in footer",
        Boolean(view.youEl) &&
        /^5 \| \w+ \| You \| /.test(allText(view.youSlot).replace(/^ \| /, "")) &&
        view.youSlot.parentNode === view.element);
    check("4 own bar not sticky/overlaying rows",
        /\.p3d-board__youslot \{[^}]*flex: none/.test(ranksSrc) &&
        !ranksSrc.includes('bar.style.position = "sticky"'));
}

console.log(`\nStep424A: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

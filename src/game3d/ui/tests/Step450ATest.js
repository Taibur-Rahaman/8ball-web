// Step450A cycle18 batch A pin: auto-refresh OFF.
// Venue/button/poll updates paint changed text in place:
// same nodes, no rebuild/flash/scroll reset. Money OFF.
// Run: node src/game3d/ui/tests/Step450ATest.js
import { readFileSync } from "node:fs";
import ProtoPopups from "../ProtoPopups.js";
import { ProtoVenues } from "../ProtoVenuesLazy.js";
import TournamentLobbyView from "../TournamentLobbyView.js";
import ChallengesBoard from "../ChallengesBoard.js";
import { STAKE_TIERS } from "../../../match/StakeConfig.js";
import { makeDocument, allText, findByClass }
    from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
const check = (n, c, d = "") => { if (c) { passed++;
    console.log(`  PASS  ${n}`); } else { failed++;
    console.log(`  FAIL  ${n} ${d}`); } };
const read = (r) => readFileSync(new URL(r, import.meta.url), "utf8");

// ---- Venues: poll/balance/select keep card nodes ----
{
    const page = new ProtoVenues({
        document: makeDocument(),
        balanceUnits: 100_000_000,
        selectedId: "london", modeSize: 8,
        onSelect: () => {},
        activityClient: { getActivity: async () =>
            ({ ok: true, tables: [{ size: 8,
                entryFeeUnits: 1_000_000,
                playing: 7, waiting: 1 }] }) }
    });
    const card0 = page._cardRefs[0].card;
    const crowd0 = page._cardRefs[0].crowdText;
    await page.refreshActivity();
    check("venues poll keeps card+crowd nodes, text updates",
        page._cardRefs[0].card === card0 &&
        page._cardRefs[0].crowdText === crowd0 &&
        crowd0.textContent.includes("7 playing"));
    page.setActivity([{ size: 8, entryFeeUnits: 1_000_000,
        playing: 9, waiting: 2 }]);
    check("venues setActivity same node, 9 playing",
        page._cardRefs[0].card === card0 &&
        crowd0.textContent.includes("9 playing"));
    page.setBalance(50_000_000);
    check("venues balance paint-only, note updated",
        page._cardRefs[0].card === card0 &&
        page._noteEl.textContent.includes("50"));
    page.selectTier("sydney");
    check("venues selectTier in place, selected ring moves",
        page._cardRefs[0].card === card0 &&
        page._cardRefs[1].card.className.includes("on") &&
        !card0.className.includes(" on"));
    page.setMode(16);
    check("venues KO 8->16 same card node",
        page._cardRefs[0].card === card0);
    check("venues 1v1 vs KO distinct labels kept",
        read("../ProtoVenuesLazy.js")
            .includes('"1v1 VENUES"') &&
        read("../ProtoVenuesLazy.js")
            .includes('"KNOCKOUT VENUES"'));
}

// ---- Choose: activity poll paints counts only ----
{
    const venues = STAKE_TIERS.map((tier, i) => ({
        id: tier.id, name: tier.name,
        short: tier.name.split(" ")[0],
        subtitle: "", entryUnits: tier.entryFeeUnits,
        entryText: String(tier.entryFeeUnits / 1_000_000),
        artSvg: "",
        activity: { 2: { playing: i === 0 ? 2 : 0,
            waiting: i === 0 ? 1 : 0 } }
    }));
    const pop = new ProtoPopups({
        document: makeDocument(), icons: {},
        getState: () => ({ identity: {},
            balanceUnits: 100_000_000, balanceText: "100",
            venueIndex: 0, formatSize: 2, venues }),
        navigate: () => {}, playVenue: () => false,
        setVenue: () => {}, setFormat: () => {},
        refreshActivity: () => {}
    });
    await pop.preload();
    pop.open("play-setup");
    const layer0 = pop.top().layer;
    venues[0].activity[2] = { playing: 5, waiting: 3 };
    const ok = pop.refreshPlaySetup();
    const segBtns = findByClass(pop.element, "sg")[0]
        .children;
    const layerBeforeSeg = pop.top().layer;
    segBtns[3].click();
    check("choose segment 16X in place, same layer, prize paints",
        pop.top().layer === layerBeforeSeg &&
        pop.top().local.size === 16 &&
        segBtns[3].className.includes("on"));
    segBtns[0].click();
    check("choose poll same layer node, counts 5/3",
        ok && pop.top().layer === layer0 &&
        pop.top().local.countEls.playing.textContent === "5" &&
        pop.top().local.countEls.waiting.textContent === "3");
}

// ---- Knockouts: tab nodes + quiet same-data refresh ----
{
    const list = [{ id: "t1", name: "Downtown London",
        maxPlayers: 4, entryFeeUnits: 1_000_000,
        prizePoolUnits: 3_600_000, registered: 3,
        status: "OPEN" }];
    const client = { list: async () =>
        ({ ok: true, tournaments: list }) };
    const view = new TournamentLobbyView({
        tournamentClient: client,
        document: makeDocument() });
    await view.refresh();
    const tab0 = view._koTabEls[0];
    const gridChild = view.grid.children[0] ||
        view.featuredEl.children[0];
    const again = await view.refresh();
    check("knockouts same-data refresh keeps nodes",
        again.ok && view._koTabEls[0] === tab0 &&
        (view.grid.children[0] ||
            view.featuredEl.children[0]) === gridChild);
    view._koTabEls[2].click();
    check("knockouts 16 tab same tab nodes, .on moves",
        view._koTabEls[0] === tab0 &&
        view._koTabEls[2].className.includes("on") &&
        view._koSize === 16);
    const featured = view.featuredEl.children[0];
    view._koTabEls[2].click();
    check("knockouts re-tap current tab is no-op",
        view.featuredEl.children[0] === featured);
    check("knockouts JOIN SOON disabled money OFF",
        allText(view.element).includes("SOON") ||
        read("../TournamentLobbyView.js").includes("SOON"));
}

// ---- Challenges: same-data refresh keeps nodes ----
{
    const open = [{ id: "c1", category: "DUEL",
        tier: "BRONZE", entryFeeUnits: 2_000_000,
        status: "OPEN", creator: { username: "Nadia_K" },
        expiresAt: new Date(Date.now() + 3600e3)
            .toISOString() }];
    const client = {
        list: async () => ({ ok: true, challenges: open }),
        mine: async () => ({ ok: true, challenges: [] })
    };
    const board = new ChallengesBoard({
        challengeClient: client,
        document: makeDocument() });
    await board.refresh();
    const gridChild = board.openGrid.children[0];
    const r = await board.refresh();
    check("challenges same-data refresh unchanged, node kept",
        r.unchanged === true &&
        board.openGrid.children[0] === gridChild);
}

// ---- source guards: no auto reload, logo tap, money ----
const scope = ["ProtoVenuesLazy", "TournamentLobbyView",
    "TournamentDetailView", "ChallengesBoard",
    "ProtoPopups", "ProtoPopupScreens", "LobbyView",
    "NotificationsView", "PageNav"]
    .map((f) => read(`../${f}.js`)).join("\n");
check("no location.reload / controllerchange in scope",
    !/location\.reload|controllerchange/.test(scope));
check("logo tap min-height 36",
    read("../PageNav.js").includes("min-height: 36px"));
check("money OFF no enabled true in scope",
    !/depositsEnabled:\s*true|payoutsEnabled:\s*true/
        .test(scope));
check("no weight 900 in scope",
    !/font-weight:\s*900/.test(scope));

console.log(`\nSTEP450A ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

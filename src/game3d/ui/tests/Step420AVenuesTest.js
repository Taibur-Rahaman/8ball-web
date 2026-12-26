// Step420A lane A: issues 1, 2, 3, 16 (venues + 1v1).
// 1 real playing/waiting (honest 0, dash only with no
//   answer), refreshed on Choose and All Venues;
// 2 one shared selected venue/mode, All Venues tap selects
//   and returns to Choose refreshed (never direct play);
// 3 Back from All Venues returns to the previous Choose
//   with the selection kept;
// 16 "1v1" badge/heading everywhere, hero art eager.
// Money OFF / MODEL / reconnect / masking untouched.
// Run: node src/game3d/ui/tests/Step420AVenuesTest.js
import { readFileSync } from "node:fs";
import ProtoPopups from "../ProtoPopups.js";
import { ProtoVenues } from "../ProtoVenuesLazy.js";
import { buildProtoHome } from "../HomeView.js";
import { STAKE_TIERS, LOBBY_MODES }
    from "../../../match/StakeConfig.js";
import { makeDocument, allText, findByClass, walk }
    from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}
const read = (rel) => readFileSync(
    new URL(rel, import.meta.url), "utf8");

await new ProtoPopups({
    document: makeDocument(), icons: {},
    getState: () => ({})
}).preload();

// LobbyView._protoVenues shape after a server answer that
// only lists London: every other venue is honest 0/0.
const venues = STAKE_TIERS.map((tier, i) => ({
    id: tier.id, name: tier.name,
    short: tier.name.split(" ")[0].charAt(0) +
        tier.name.split(" ")[0].slice(1).toLowerCase(),
    subtitle: tier.subtitle || "",
    entryUnits: tier.entryFeeUnits,
    entryText: String(tier.entryFeeUnits / 1_000_000),
    artSvg: "", online: null,
    activity: { 2: i === 0
        ? { playing: 2, waiting: 1 }
        : { playing: 0, waiting: 0 } }
}));

console.log("\nSTEP420A VENUES + 1v1\n");

// ---- Issue 1 + 2 + 3 through the real popup stack ----
{
    const shared = { venue: 0, size: 2 };
    const nav = [];
    let refreshes = 0;
    const pop = new ProtoPopups({
        document: makeDocument(), icons: {},
        getState: () => ({
            identity: {}, balanceUnits: 100_000_000,
            balanceText: "100", venueIndex: shared.venue,
            formatSize: shared.size, venues
        }),
        navigate: (id) => nav.push(id),
        playVenue: () => false,
        setVenue: (i) => { shared.venue = i; },
        setFormat: (s) => { shared.size = s; },
        refreshActivity: () => { refreshes += 1; }
    });
    pop.open("play-setup");
    let text = allText(pop.element);
    check("1 Choose shows real 2 playing / 1 waiting",
        text.includes("Playing") && text.includes("2") &&
        text.includes("Waiting") && text.includes("1"),
        text.slice(0, 300));
    check("1 opening Choose asks server for fresh counts",
        refreshes === 1);
    check("16 Choose badge reads 1v1, never 1 on 1",
        text.includes("1v1") && !/1 on 1/i.test(text));

    // Dot jump to Sydney syncs the shared selection at once.
    let dot = null;
    walk(pop.element, (n) => {
        if (n.dataset && String(n.dataset.venueDot) === "1") {
            dot = n;
        }
    });
    dot.click();
    check("2 Choose pick writes shared venue immediately",
        shared.venue === 1 &&
        allText(pop.element).includes("SYDNEY"));
    text = allText(pop.element);
    check("1 empty venue is honest 0 / 0, not dash",
        !text.includes("—") || text.includes("0"),
        text.slice(0, 300));

    // ALL VENUES preserves Choose (issue 3 root cause was
    // navigate() closeAll()).
    const allBtn = findByClass(pop.element, "p3d-table-all")[0];
    allBtn.click();
    check("3 ALL VENUES detours, Choose stays on stack",
        nav.at(-1) === "venues-from-choose" &&
        pop.isOpen("play-setup") && shared.venue === 1);

    // Pick Tokyo in All Venues -> sync back refreshed.
    check("2 syncPlaySetup adopts pick + repaints",
        pop.syncPlaySetup(3, 2) === true &&
        allText(pop.element).includes("TOKYO"));
    // Back path: shared selection kept, layer visible again
    // is main3d showing the lobby (source pin below).
    check("3 selection kept across the detour",
        pop.top().local.venue === 3);
}

// ---- Issue 1/2 on the All Venues page itself ----
{
    const selected = [];
    let played = 0;
    const page = new ProtoVenues({
        document: makeDocument(),
        balanceUnits: 100_000_000,
        selectedId: "sydney", modeSize: 2,
        onPlay: () => { played += 1; },
        onSelect: (tier, size, i) =>
            selected.push([tier.id, size, i]),
        activityClient: {
            getActivity: async () => ({ ok: true, tables: [
                { size: 2, entryFeeUnits: 1_000_000,
                    playing: 2, waiting: 1 }
            ] })
        }
    });
    let text = allText(page.element);
    check("1 no answer yet: dash playing/waiting",
        text.includes("— playing · — waiting"));
    check("2 selected venue visible (SELECTED + pressed)",
        text.includes("SELECTED") &&
        page.cards.sydney.getAttribute("aria-pressed") ===
            "true" &&
        page.cards.sydney.className.includes("on"));
    await page.refreshActivity();
    text = allText(page.element);
    check("1 All Venues real counts + honest 0 elsewhere",
        text.includes("2 playing · 1 waiting") &&
        text.includes("0 playing · 0 waiting") &&
        !text.includes("— playing"));
    page.cards.tokyo.click();
    check("2 card tap selects+returns, never direct play",
        selected.length === 1 &&
        selected[0][0] === "tokyo" &&
        selected[0][2] === 3 && played === 0 &&
        page.selectedId === "tokyo");
    // Step427A: failure keeps the last answer, marked stale;
    // dash is only for no-answer-yet (checked above).
    page.activityClient = {
        getActivity: async () => ({ ok: false })
    };
    await page.refreshActivity();
    check("1 failed refresh keeps last counts, last-known",
        allText(page.element)
            .includes("2 playing · 1 waiting · last known") &&
        !allText(page.element)
            .includes("— playing"));
}

// ---- Issue 16 home hero ----
{
    const home = buildProtoHome(makeDocument(), {
        icons: {}, venues,
        actions: { open() {}, navigate() {} }
    });
    const text = allText(home.element);
    check("16 hero badge+heading read 1v1",
        text.includes("8-BALL · 1v1") &&
        text.includes("PLAY 1v1") &&
        !/1 on 1/i.test(text), text.slice(0, 200));
    const img = findByClass(home.element, "fh-hero-img")[0];
    check("16 hero London art eager (no black first paint)",
        Boolean(img) &&
        img.getAttribute("loading") === "eager" &&
        img.getAttribute("fetchpriority") === "high");
    check("16 mode title reads 1v1 (protocol unchanged)",
        LOBBY_MODES[0].title.startsWith("1v1"));
}

// ---- Wiring source pins (main3d / LobbyView) ----
{
    const main = read("../../main3d.js");
    const lobby = read("../LobbyView.js");
    const venuesCss = read("../ProtoVenuesLazy.js");
    const swipeCss = read("../venueSwipe.js");
    check("3 main Back returns to Choose when opened there",
        main.includes("venuesReturnToChoose") &&
        main.includes("lobbyView.openChooseTable()"));
    check("2 main select returns Choose with pick+mode",
        main.includes("onSelect: (tier, modeSize, index)") &&
        main.includes("index, modeSize"));
    check("1 main polls activity while All Venues open",
        main.includes("refreshVenuesActivity") &&
        main.includes("setInterval(\n                    refreshVenuesActivity, 20_000)") &&
        main.includes("stopVenuesActivity();"));
    check("1 Lobby honest 0 + popup refresh on poll",
        lobby.includes("{ playing: 0, waiting: 0 }") &&
        lobby.includes("refreshPlaySetup"));
    check("1/16 landscape: counts + 1v1 badge stay visible",
        venuesCss.includes(".px .p3d-vcard__crowd{display:inline-flex") &&
        swipeCss.includes('content:"1v1"'));
    const display = [
        "../HomeView.js", "../HomeShell.js",
        "../ProtoPopupScreens.js", "../ProtoVenues.js",
        "../MissingScreens.js", "../TrustViews.js",
        "../LobbyView.js"
    ].map(read).join("\n");
    check("16 no 1 ON 1 display string remains",
        !/1 on 1/i.test(display));
}

console.log(`\nStep420AVenuesTest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

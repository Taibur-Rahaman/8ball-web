// Step446B lane B pin (queue items 5-7): 1v1 and Knockout
// are distinct flows (no shared 2/4/8/16 page), select
// animates in place (same card nodes on KO tab switch),
// Choose-a-table arrows centred on the design progress
// track, knockout JOIN SOON+disabled money OFF, font rule.
import { readFileSync } from "node:fs";
import { ProtoVenues, venueFlow, venueFlowModes,
    venueFlowLabel } from "../ProtoVenuesLazy.js";
import TournamentLobbyView from "../TournamentLobbyView.js";
import { makeDocument, allText, walk }
    from "./ProgressionUiTestSupport.js";
let passed = 0, failed = 0;
const check = (n, c) => { if (c) { passed++;
    console.log(`  PASS  ${n}`); } else { failed++;
    console.log(`  FAIL  ${n}`); } };
const read = (r) => readFileSync(new URL(r, import.meta.url), "utf8");
const venues = read("../ProtoVenuesLazy.js");
const swipe = read("../venueSwipe.js");
const tour = read("../TournamentLobbyView.js");

// ---- flow derivation ----
check("size2 is 1v1 flow", venueFlow(2) === "1v1");
check("4/8/16 knockout flow",
    [4, 8, 16].every((s) => venueFlow(s) === "knockout"));
check("1v1 flow modes only size2",
    venueFlowModes(2).map((m) => m.size).join() === "2");
check("knockout flow modes 4,8,16 only",
    venueFlowModes(8).map((m) => m.size).join() === "4,8,16");
check("labels say 1v1 / players",
    venueFlowLabel(2).includes("1v1") &&
    venueFlowLabel(16) === "16 PLAYERS");

// ---- All Venues page, both flows (behavioural) ----
function venuesView(modeSize) {
    const v = new ProtoVenues({ document: makeDocument(),
        balanceUnits: 42_000_000, selectedId: "london",
        modeSize, onBack: () => {}, onNavigate: () => {},
        onSelect: () => {} });
    v.setActivity([2, 4, 8, 16].map((size) => ({
        size, entryFeeUnits: 1_000_000, playing: 3, waiting: 1 })));
    return v;
}
{
    const v = venuesView(2);
    const text = allText(v.element);
    check("1v1 venues title says 1v1",
        text.includes("1v1 VENUES"));
    check("1v1 venues only 1v1 option, no 4/8/16 players",
        text.includes("1v1") &&
        !/4 PLAYERS|8 PLAYERS|16 PLAYERS/.test(text));
    check("1v1 venues root flow state",
        v.element.getAttribute("data-flow") === "1v1" &&
        v.element.getAttribute("data-mode-size") === "2");
    check("1v1 card chip PLAY 1v1 or SELECTED",
        /PLAY 1v1/.test(text));
    // state survives selection + re-render (back/refresh)
    v.selectTier("sydney");
    check("1v1 state survives venue selection",
        v.modeSize === 2 &&
        v.element.getAttribute("data-flow") === "1v1" &&
        allText(v.element).includes("1v1 VENUES"));
}
{
    const v = venuesView(8);
    const text = allText(v.element);
    check("knockout venues title says Knockout",
        text.includes("KNOCKOUT VENUES"));
    check("knockout venues tabs 4/8/16 players, no 1v1 option",
        /4 PLAYERS/.test(text) && /8 PLAYERS/.test(text) &&
        /16 PLAYERS/.test(text) &&
        !/1v1 · 2 PLAYERS/.test(text));
    check("knockout root flow state",
        v.element.getAttribute("data-flow") === "knockout" &&
        v.element.getAttribute("data-mode-size") === "8");
    // item 5: tab switch in place - same card node objects
    const before = v.cards.london;
    const winBefore = v._cardRefs[0].winText.textContent;
    v.setMode(16);
    check("KO tab switch keeps same card nodes (in place)",
        v.cards.london === before &&
        v._cardRefs[0].card === before);
    check("KO tab switch updates winner in place",
        v._cardRefs[0].winText.textContent !== winBefore &&
        v.modeSize === 16);
    check("KO state survives refresh render",
        (v._render(), v.modeSize === 16 &&
        v.element.getAttribute("data-mode-size") === "16" &&
        allText(v.element).includes("KNOCKOUT VENUES")));
    // flow change re-renders distinct page
    v.setMode(2);
    check("entry to 1v1 flow renders 1v1 page",
        allText(v.element).includes("1v1 VENUES") &&
        !/16 PLAYERS/.test(allText(v.element)));
}

// ---- Choose-a-table (venueSwipe CSS keyed on state) ----
check("choose 1v1 hides 4/8/16 segment options",
    swipe.includes('[data-format-size="2"] .sg ' +
        'button:nth-child(n+2)') &&
    swipe.includes('content:"1v1 · 2 PLAYERS"'));
check("choose knockout hides 1v1, labels players",
    swipe.includes(':not([data-format-size="2"]) .sg ' +
        'button:first-child') &&
    swipe.includes('content:"4 PLAYERS"') &&
    swipe.includes('content:"16 PLAYERS"'));
check("choose title + CTA say 1v1 / knockout",
    swipe.includes('content:"1v1 · CHOOSE TABLE"') &&
    swipe.includes('content:"KNOCKOUT · TABLE"') &&
    swipe.includes('content:"PLAY 1v1"') &&
    swipe.includes('content:"JOIN KNOCKOUT"'));
check("select animation in place (seg pop; Step452G panel ease removed, refresh OFF)",
    swipe.includes("@keyframes vs-seg-pop") &&
    !swipe.includes("@keyframes vs-flow-in") &&
    venues.includes("@keyframes p3d-venues-seg-pop") &&
    tour.includes("@keyframes b328-ko-tab-pop"));
check("design progress track + scrollbar",
    swipe.includes(".vs-dots::before") &&
    swipe.includes("background:#283528") &&
    swipe.includes("::-webkit-scrollbar-thumb") &&
    swipe.includes("scrollbar-color:#5E8A1C #10160f"));
check("arrows centred on track P (bottom -100, 8px gaps)",
    swipe.includes("bottom:-100px") &&
    swipe.includes("left:calc(50% - 162px)") &&
    swipe.includes("left:calc(50% + 118px)"));
check("arrows centred on track L (bottom -60)",
    swipe.includes("bottom:-60px") &&
    swipe.includes("left:calc(50% - 158px)"));

// ---- Knockout lobby: tabs + money OFF (behavioural) ----
{
    const rows = [4, 8, 16].map((size) => ({
        id: `t${size}`, name: "London", status: "REGISTRATION",
        entryFeeUnits: 1_000_000, maxPlayers: size,
        registeredPlayers: 3, prizePoolUnits: size * 1_000_000,
        winnerGetsUnits: size * 900_000,
        registrationClosesAt: null }));
    const v = new TournamentLobbyView({ document: makeDocument(),
        onBack: () => {}, onOpen: () => {},
        wallet: { usdt: "USDT" },
        tournamentClient: { list: async () =>
            ({ ok: true, tournaments: rows }) } });
    await v.refresh();
    const text = allText(v.element);
    check("knockout lobby tabs 4/8/16 players",
        /4 players/.test(text) && /8 players/.test(text) &&
        /16 players/.test(text));
    check("knockout lobby flow state explicit",
        v.element.getAttribute("data-flow") === "knockout");
    const joins = [];
    walk(v.element, (n) => {
        if ((n.className || "").includes("p3d-tour__join")) {
            joins.push({ t: allText(n), dis: !!n.disabled });
        }
    });
    check("money OFF JOIN SOON + disabled (444A kept)",
        joins.length > 0 &&
        joins.every((j) => j.dis && /SOON/.test(j.t)));
    // tab state survives refresh (back/return, no reload)
    v._koSize = 16;
    await v.refresh();
    check("knockout size survives refresh",
        v._koSize === 16 &&
        v.element.getAttribute("data-ko-size") === "16");
}

// ---- font rule: no 900 in lane files ----
check("no weight 900 in lane files",
    ![venues, swipe, tour].some((s) =>
        /font-weight:\s*900|font:\s*900/.test(s)));
console.log(`\nSTEP446B ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

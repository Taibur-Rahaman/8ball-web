// Step452G cycle20 batch G pin (Sir priority):
// 1) Choose-a-table slide/venue change NEVER refreshes:
//    track transitions, same nodes repaint in place.
// 2) Knockouts = same Choose-a-table page as 1v1, only
//    the top option differs (4/8/16, no 2); money OFF
//    JOIN SOON disabled while deposits are not ready.
// Run: node src/game3d/ui/tests/Step452GTest.js
import { readFileSync } from "node:fs";
import ProtoPopups from "../ProtoPopups.js";
import { VENUE_SWIPE_CSS } from "../venueSwipe.js";
import { STAKE_TIERS } from "../../../match/StakeConfig.js";
import { makeDocument, allText, walk, findByClass }
    from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
const check = (n, c, d = "") => { if (c) { passed++;
    console.log(`  PASS  ${n}`); } else { failed++;
    console.log(`  FAIL  ${n} ${d}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (r) => readFileSync(new URL(r, import.meta.url), "utf8");

await new ProtoPopups({
    document: makeDocument(), icons: {},
    getState: () => ({})
}).preload();

const venues = STAKE_TIERS.map((tier) => ({
    id: tier.id, name: tier.name,
    short: tier.id === "las-vegas" ? "Las Vegas"
        : tier.name.split(" ")[0].charAt(0) +
            tier.name.split(" ")[0].slice(1).toLowerCase(),
    subtitle: tier.subtitle || "",
    entryUnits: tier.entryFeeUnits,
    entryText: String(tier.entryFeeUnits / 1_000_000),
    activity: { 2: { playing: 3, waiting: 1 },
        4: { playing: 5, waiting: 2 },
        8: { playing: 7, waiting: 1 },
        16: { playing: 9, waiting: 4 } }
}));
function openSetup({ formatSize = 2, depositReady = false,
    balanceUnits = 100_000_000_000_000, played = [] } = {}) {
    const pop = new ProtoPopups({
        document: makeDocument(), icons: {},
        storage: { getItem: () => "1", setItem() {} },
        getState: () => ({
            identity: {}, balanceUnits,
            balanceText: "100000", venueIndex: 0,
            formatSize, depositReady, demo: !depositReady,
            venues
        }),
        navigate() {},
        playVenue: (index, size) => {
            played.push([index, size]); return false;
        }
    });
    pop.open("play-setup");
    return pop;
}
const byDataset = (root, key, value) => {
    const found = [];
    walk(root, (n) => {
        if (n.dataset && String(n.dataset[key]) ===
                String(value)) found.push(n);
    });
    return found;
};
const segBtn = (pop, label) => {
    let found = null;
    walk(pop.element, (n) => {
        if (n.tagName === "BUTTON" &&
                allText(n).trim() === label) found = n;
    });
    return found;
};

// ---- 1. Slide next: same layer/nodes, data paints ----
{
    const pop = openSetup();
    const layer = pop.top().layer;
    const track = findByClass(pop.element, "vs-track")[0];
    const cards = [...track.children];
    const dots = findByClass(pop.element, "vs-dot")
        .filter((n) => n.dataset?.venueDot !== undefined);
    const foot = pop.top().local.footBtn;
    const entryEl = pop.top().local.entryEl;
    byDataset(pop.element, "venueNav", "next")[0].click();
    await sleep(360);
    check("slide next: layer+track+cards+dots+foot same nodes",
        pop.top().layer === layer &&
        findByClass(pop.element, "vs-track")[0] === track &&
        cards.every((c, i) => track.children[i] === c) &&
        dots.every((d, i) =>
            findByClass(pop.element, "vs-dot")
                .filter((n) =>
                    n.dataset?.venueDot !== undefined)[i] === d) &&
        pop.top().local.footBtn === foot &&
        pop.top().local.entryEl === entryEl);
    check("slide next: venue 1 painted (name/entry/dot)",
        pop.top().local.venue === 1 &&
        allText(byDataset(pop.element,
            "venueKind", "current")[0]).includes("SYDNEY") &&
        entryEl.textContent.includes("2") &&
        dots[1].className.includes("vs-dot--on") &&
        !dots[0].className.includes("vs-dot--on") &&
        track.style.transform === "");
    // Dot jump: transition only, still same nodes.
    dots[5].click();
    await sleep(360);
    check("dot jump: same nodes, venue 5 painted",
        pop.top().layer === layer &&
        pop.top().local.venue === 5 &&
        cards.every((c, i) => track.children[i] === c) &&
        dots[5].className.includes("vs-dot--on"));
    // Rapid double-next mid-slide lands +2, same nodes.
    const next = byDataset(pop.element, "venueNav", "next")[0];
    next.click(); next.click();
    await sleep(420);
    check("rapid double slide: venue 7, same nodes",
        pop.top().local.venue === 7 &&
        pop.top().layer === layer &&
        cards.every((c, i) => track.children[i] === c),
        `venue=${pop.top().local.venue}`);
    // Prev + peek click also in place.
    byDataset(pop.element, "venueKind", "prev")[0].click();
    await sleep(360);
    check("peek prev: venue 6, same layer",
        pop.top().local.venue === 6 &&
        pop.top().layer === layer);
}

// ---- 2. Knockout flow: 4/8/16 only, JOIN SOON money OFF ----
{
    const played = [];
    const pop = openSetup({ formatSize: 4, played });
    const foot = pop.top().local.footBtn;
    check("knockout money OFF: JOIN SOON disabled",
        foot.disabled === true &&
        foot.className.includes("vs-soon") &&
        foot.textContent.includes("soon") &&
        pop.top().local.footAction === "soon");
    foot.click();
    check("knockout JOIN SOON click plays nothing",
        played.length === 0);
    segBtn(pop, "8X").click();
    check("knockout 8: prize paints in place, still SOON",
        pop.top().local.size === 8 &&
        pop.top().local.prizeEl.textContent
            .includes("7.20") &&
        foot.disabled === true &&
        pop.top().local.footBtn === foot);
    segBtn(pop, "16X").click();
    check("knockout 16: prize 14.40, counts paint",
        pop.top().local.prizeEl.textContent
            .includes("14.40") &&
        pop.top().local.countEls.playing.textContent === "9");
    check("CSS: knockout hides 2, 1v1 hides 4/8/16",
        VENUE_SWIPE_CSS.includes(
            '[data-format-size="2"] .sg button:nth-child(n+2)') &&
        VENUE_SWIPE_CSS.includes(
            ':not([data-format-size="2"]) .sg button:first-child') &&
        VENUE_SWIPE_CSS.includes('content:"4 PLAYERS"') &&
        VENUE_SWIPE_CSS.includes('content:"8 PLAYERS"') &&
        VENUE_SWIPE_CSS.includes('content:"16 PLAYERS"') &&
        VENUE_SWIPE_CSS.includes("JOIN KNOCKOUT · SOON"));
    check("CSS: no panel/mode refresh fade left",
        !VENUE_SWIPE_CSS.includes("vs-flow-in"));
}

// ---- 3. Deposits ready: JOIN enabled, picked size plays ----
{
    const played = [];
    const pop = openSetup({ formatSize: 4,
        depositReady: true, played });
    const foot = pop.top().local.footBtn;
    check("knockout deposits ready: JOIN enabled",
        foot.disabled === false &&
        foot.textContent === "Join knockout");
    segBtn(pop, "8X").click();
    foot.click();
    check("JOIN plays picked size 8 (no stale closure size)",
        played.length === 1 && played[0][1] === 8,
        JSON.stringify(played));
}

// ---- 4. Shortfall slide paints foot/note in place ----
{
    const pop = openSetup({ balanceUnits: 1_500_000 });
    const foot = pop.top().local.footBtn;
    const note = pop.top().local.noteEl;
    check("affordable venue: PLAY, note hidden",
        foot.textContent === "Play" &&
        note.style.display === "none");
    byDataset(pop.element, "venueNav", "next")[0].click();
    await sleep(360);
    check("slide to short venue: same foot paints Add, note shows",
        pop.top().local.footBtn === foot &&
        foot.textContent.startsWith("Add") &&
        note.style.display === "" &&
        note.textContent.includes("short for this table"));
    byDataset(pop.element, "venueNav", "prev")[0].click();
    await sleep(360);
    check("slide back: same foot paints PLAY again",
        foot.textContent === "Play" &&
        note.style.display === "none");
}

// ---- 5. syncPlaySetup (All Venues return) in place ----
{
    const pop = openSetup();
    const layer = pop.top().layer;
    pop.syncPlaySetup(3, 8);
    check("syncPlaySetup: same layer, venue/size painted",
        pop.top().layer === layer &&
        pop.top().local.venue === 3 &&
        pop.top().local.size === 8 &&
        pop.top().local.playersStepEl
            .getAttribute("data-format-size") === "8" &&
        allText(byDataset(pop.element,
            "venueKind", "current")[0]).includes("TOKYO"));
}

// ---- 6. Knockouts door wiring (source) ----
{
    const lobby = read("../LobbyView.js");
    const screens = read("../ProtoPopupScreens.js");
    const goTo = screens.slice(
        screens.indexOf("const goTo ="),
        screens.indexOf("const venueCard ="));
    check("Lobby: tournament door opens Knockouts choose-table",
        lobby.includes("openKnockouts()") &&
        lobby.includes('id === "tournament"') &&
        lobby.includes("cur > 2 ? cur : 4"));
    check("goTo: no layer refresh on venue change",
        !goTo.includes("this.refresh()") ||
            goTo.includes("entry.local.paintVenue"),
        goTo.slice(0, 200));
    check("goTo: paintVenue is the landing path",
        goTo.includes("finishSlide()") &&
        screens.includes("entry.local.paintVenue ="));
}

console.log(`\nStep452G: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

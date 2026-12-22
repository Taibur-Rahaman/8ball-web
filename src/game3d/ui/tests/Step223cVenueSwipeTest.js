// Step 223c: venue swipe UX (Sir: venue change option
// not understandable - highlight it). Pins the peek cards,
// dots + arrows, one-time hint animation, drag/wheel/
// keyboard, and that flow order, the 16 doubling venues
// and branding slotUrl art are unchanged.
// Run: node src/game3d/ui/tests/Step223cVenueSwipeTest.js
import { readFileSync } from "node:fs";
import ProtoPopups from "../ProtoPopups.js";
import {
    VENUE_SWIPE_CSS, VENUE_SWIPE_HINT_KEY,
    wrapVenueIndex, venueDragStep, venueWheelStep,
    venueTrackTransform, venueHintSeen, markVenueHintSeen,
    venueReducedMotion
} from "../venueSwipe.js";
import { STAKE_TIERS } from "../../../match/StakeConfig.js";
import { makeDocument, allText, walk, findByClass }
    from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (rel) => readFileSync(
    new URL(rel, import.meta.url), "utf8");

// Step 275: popup bodies load lazily behind the shell;
// preload once so the sync openSetup() below renders the
// real play-setup body exactly as before.
await new ProtoPopups({
    document: makeDocument(), icons: {},
    getState: () => ({})
}).preload();

// 16 real venues, LobbyView._protoVenues shape.
const venues = STAKE_TIERS.map((tier) => ({
    id: tier.id,
    name: tier.name,
    // LobbyView._protoVenues short-name rule.
    short: tier.id === "las-vegas" ? "Las Vegas"
        : tier.name.split(" ").at(-1) === "LONDON"
            ? "London"
            : tier.name.split(" ")[0].charAt(0) +
                tier.name.split(" ")[0].slice(1)
                    .toLowerCase(),
    subtitle: tier.subtitle || "",
    entryUnits: tier.entryFeeUnits,
    entryText: String(tier.entryFeeUnits / 1_000_000),
    artSvg: "",
    online: null
}));

function makeStorage() {
    const map = new Map();
    return {
        getItem: (k) => map.get(k) ?? null,
        setItem: (k, v) => map.set(k, String(v)),
        map
    };
}
function openSetup({ storage = makeStorage(),
    venueIndex = 0, rows = venues, played = [] } = {}) {
    const pop = new ProtoPopups({
        document: makeDocument(), icons: {}, storage,
        getState: () => ({
            identity: {}, balanceUnits: 100_000_000_000_000,
            balanceText: "100000", venueIndex, formatSize: 2,
            venues: rows
        }),
        navigate() {},
        playVenue: (index, size) => {
            played.push([index, size]);
            return false;
        }
    });
    pop.open("play-setup");
    return pop;
}
function byDataset(root, key, value) {
    const found = [];
    walk(root, (n) => {
        if (n.dataset && String(n.dataset[key]) ===
                String(value)) found.push(n);
    });
    return found;
}
function dispatch(node, type, event = {}) {
    for (const fn of node?.listeners?.[type] || []) {
        fn({ preventDefault() {}, ...event });
    }
}
const currentCard = (pop) =>
    byDataset(pop.element, "venueKind", "current")[0];
const viewportOf = (pop) =>
    findByClass(pop.element, "vs-viewport")[0];

console.log("\nSTEP 223c VENUE SWIPE\n");

// A. Pure logic + Final tokens in the sheet.
{
    check("A1 wrap index both ends",
        wrapVenueIndex(-1, 16) === 15 &&
        wrapVenueIndex(16, 16) === 0 &&
        wrapVenueIndex(3, 16) === 3 &&
        wrapVenueIndex(5, 1) === 0);
    check("A2 drag step: left next, right prev, short snap",
        venueDragStep(-80) === 1 &&
        venueDragStep(80) === -1 &&
        venueDragStep(-20) === 0 &&
        venueDragStep(Number.NaN) === 0);
    let folded = venueWheelStep(0, 20);
    const small = folded.step === 0 &&
        folded.accumulated === 20;
    folded = venueWheelStep(folded.accumulated, 40);
    check("A3 wheel accumulates, then one step + reset",
        small && folded.step === 1 &&
        folded.accumulated === 0 &&
        venueWheelStep(0, -60).step === -1);
    check("A4 track transform centres current, drag offset",
        venueTrackTransform(0) ===
            "translateX(calc(-130% - 1.6em))" &&
        venueTrackTransform(-50).includes("- 50px") ||
        venueTrackTransform(-50).includes("+ -50px"));
    const storage = makeStorage();
    check("A5 hint seen round-trips, broken storage safe",
        !venueHintSeen(storage) &&
        (markVenueHintSeen(storage),
            venueHintSeen(storage) &&
            storage.map.has(VENUE_SWIPE_HINT_KEY)) &&
        !venueHintSeen(null) &&
        venueHintSeen({ getItem() { throw new Error(); } }) ===
            false);
    check("A6 reduced-motion guard",
        venueReducedMotion({ matchMedia: () =>
            ({ matches: true }) }) === true &&
        venueReducedMotion({}) === false &&
        venueReducedMotion(null) === false);
    check("A7 CSS: Final tokens, peek, dots, hint, motion",
        VENUE_SWIPE_CSS.includes("#C6FF5A") &&
        VENUE_SWIPE_CSS.includes("#070A07") &&
        VENUE_SWIPE_CSS.includes("#EEF1E8") &&
        VENUE_SWIPE_CSS.includes("#2A362A") &&
        VENUE_SWIPE_CSS.includes("#283528") &&
        VENUE_SWIPE_CSS.includes("#F7D250") &&
        VENUE_SWIPE_CSS.includes(".vs-card--peek") &&
        VENUE_SWIPE_CSS.includes(".vs-dot--on") &&
        VENUE_SWIPE_CSS.includes("@keyframes vs-nudge") &&
        VENUE_SWIPE_CSS.includes(
            "@media (prefers-reduced-motion:reduce)") &&
        VENUE_SWIPE_CSS.includes("touch-action:pan-y"));
    check("A7b dots 40px both orientations, peek focus ring",
        VENUE_SWIPE_CSS.includes(".vs-dot{flex:1 1 0;min-width:0;height:40px") &&
        !VENUE_SWIPE_CSS.includes("height:32px") &&
        !VENUE_SWIPE_CSS.includes(".vs-dot{height:26px}") &&
        VENUE_SWIPE_CSS.includes(
            ".vs-card--peek:focus-visible") &&
        VENUE_SWIPE_CSS.includes("outline-offset:-4px"));
    check("A8 16 venues, entry doubles each one",
        venues.length === 16 &&
        venues.every((v, i) => i === 0 ||
            v.entryUnits === venues[i - 1].entryUnits * 2) &&
        venues[0].entryUnits === 1_000_000 &&
        venues[15].entryUnits === 32_768_000_000);
}

// B. First render: peek + arrows + dots + hint, flow kept.
{
    const storage = makeStorage();
    const pop = openSetup({ storage });
    const text = allText(pop.element);
    const prev = byDataset(pop.element, "venueKind", "prev")[0];
    const next = byDataset(pop.element, "venueKind", "next")[0];
    const dots = findByClass(pop.element, "vs-dot")
        .filter((n) => n.dataset?.venueDot !== undefined);
    const hint = findByClass(pop.element, "vs-hint")[0];
    const track = findByClass(pop.element, "vs-track")[0];
    const slots = [];
    walk(pop.element, (n) => {
        const slot = n.getAttribute?.("data-brand-slot");
        if (slot) slots.push(slot);
    });
    check("B1 flow mode->players->venue order kept",
        text.indexOf("1 · Players") > -1 &&
        text.indexOf("1 · Players") <
            text.indexOf("2 · Venue / table") &&
        text.indexOf("2 · Venue / table") <
            text.indexOf("Swipe to change venue"));
    check("B2 peek cards: Manhattan prev, Sydney next",
        allText(prev).includes("MANHATTAN") &&
        allText(prev).includes("32768") &&
        allText(next).includes("SYDNEY") &&
        allText(next).includes("Entry 2 USDT") &&
        allText(currentCard(pop)).includes("LONDON") &&
        allText(currentCard(pop)).includes("Table 1 of 16") &&
        allText(currentCard(pop)).includes("Entry 1 USDT"),
        `${allText(prev)} || ${allText(next)}`);
    check("B3 far cards render for a continuous slide",
        byDataset(pop.element, "venueKind", "far-prev")
            .length === 1 &&
        byDataset(pop.element, "venueKind", "far-next")
            .length === 1);
    check("B4 big Prev/Next arrows labelled",
        byDataset(pop.element, "venueNav", "prev")[0]
            ?.getAttribute("aria-label") ===
            "Previous venue" &&
        byDataset(pop.element, "venueNav", "next")[0]
            ?.getAttribute("aria-label") === "Next venue" &&
        text.includes("Prev") && text.includes("Next"));
    check("B5 16 dots, first active with aria-current",
        dots.length === 16 &&
        dots[0].className.includes("vs-dot--on") &&
        dots[0].getAttribute("aria-current") === "true" &&
        dots[15].getAttribute("aria-label")
            .includes("MANHATTAN"));
    check("B6 hint pill + one-time nudge, marked seen",
        hint && allText(hint).includes(
            "Swipe to change venue") &&
        hint.className.includes("vs-hint--anim") &&
        track.className.includes("vs-nudge") &&
        venueHintSeen(storage));
    check("B7 branding slotUrl art on current + peeks",
        slots.includes("venue-london-downtown") &&
        slots.includes("venue-sydney-harbour-lounge") &&
        slots.includes("venue-manhattan-penthouse"),
        slots.join());
    check("B8 carousel labelled for keyboard/wheel/swipe",
        viewportOf(pop).getAttribute("tabindex") === "0" &&
        viewportOf(pop).getAttribute("aria-label")
            .includes("Swipe to change venue") &&
        viewportOf(pop).getAttribute("aria-label")
            .includes("arrow keys"));

    // Second open, same storage: pill stays, animation gone.
    const pop2 = openSetup({ storage });
    const hint2 = findByClass(pop2.element, "vs-hint")[0];
    const track2 = findByClass(pop2.element, "vs-track")[0];
    check("B9 hint animation is one-time, pill remains",
        allText(hint2).includes("Swipe to change venue") &&
        !hint2.className.includes("vs-hint--anim") &&
        !track2.className.includes("vs-nudge"));
}

// C. Reduced motion: no animation, hint not consumed.
{
    const storage = makeStorage();
    globalThis.matchMedia = () => ({ matches: true });
    try {
        const pop = openSetup({ storage });
        const track = findByClass(pop.element, "vs-track")[0];
        check("C1 reduced motion: static pill, no nudge",
            allText(pop.element).includes(
                "Swipe to change venue") &&
            !track.className.includes("vs-nudge") &&
            !venueHintSeen(storage));
    } finally {
        delete globalThis.matchMedia;
    }
}

// D. Interactions: arrows, dots, keyboard, wheel, drag,
// peek click - venue + dots + foot stay in sync.
{
    const storage = makeStorage();
    markVenueHintSeen(storage);
    const played = [];
    const pop = openSetup({ storage, played });
    const local = () => pop.top().local;

    byDataset(pop.element, "venueNav", "next")[0].click();
    check("D1 Next arrow steps immediately (mid-slide)",
        local().venue === 1);
    await sleep(340);
    check("D2 slide lands on Sydney, dot 2 active",
        allText(currentCard(pop)).includes("SYDNEY") &&
        byDataset(pop.element, "venueDot", 1)[0]
            .className.includes("vs-dot--on") &&
        allText(pop.element).includes("Table 2 of 16"));

    byDataset(pop.element, "venueNav", "prev")[0].click();
    await sleep(340);
    check("D3 Prev arrow returns to London",
        local().venue === 0 &&
        allText(currentCard(pop)).includes("LONDON"));

    byDataset(pop.element, "venueDot", 5)[0].click();
    check("D4 dot jump to Jakarta (entry 32)",
        local().venue === 5 &&
        allText(currentCard(pop)).includes("JAKARTA") &&
        allText(currentCard(pop)).includes("Entry 32 USDT"));

    dispatch(viewportOf(pop), "keydown",
        { key: "ArrowRight" });
    await sleep(340);
    const afterRight = local().venue === 6;
    dispatch(viewportOf(pop), "keydown",
        { key: "ArrowLeft" });
    await sleep(340);
    check("D5 keyboard arrows step both ways",
        afterRight && local().venue === 5);
    dispatch(viewportOf(pop), "keydown", { key: "End" });
    const atEnd = local().venue === 15;
    dispatch(viewportOf(pop), "keydown", { key: "Home" });
    check("D6 Home/End jump to first/last venue",
        atEnd && local().venue === 0);

    dispatch(viewportOf(pop), "wheel",
        { deltaX: 0, deltaY: 20, deltaMode: 0 });
    const wheelSmall = local().venue === 0;
    dispatch(viewportOf(pop), "wheel",
        { deltaX: 0, deltaY: 60, deltaMode: 0 });
    check("D7 wheel: small delta holds, flick steps",
        wheelSmall && local().venue === 1);
    dispatch(viewportOf(pop), "wheel",
        { deltaX: 0, deltaY: 120, deltaMode: 0 });
    check("D8 wheel cooldown: one flick, one venue",
        local().venue === 1);
    await sleep(340);

    const vp = viewportOf(pop);
    dispatch(vp, "pointerdown",
        { pointerId: 1, clientX: 300, button: 0 });
    dispatch(vp, "pointermove",
        { pointerId: 1, clientX: 210 });
    const track = findByClass(pop.element, "vs-track")[0];
    const followed = String(track.style.transform || "")
        .includes("-90px") ||
        String(track.style.transform || "").includes("+ -90px");
    dispatch(vp, "pointerup",
        { pointerId: 1, clientX: 210 });
    check("D9 drag left follows finger, release = next",
        followed && local().venue === 2);
    await sleep(340);

    const vp2 = viewportOf(pop);
    dispatch(vp2, "pointerdown",
        { pointerId: 2, clientX: 100, button: 0 });
    dispatch(vp2, "pointermove",
        { pointerId: 2, clientX: 118 });
    dispatch(vp2, "pointerup",
        { pointerId: 2, clientX: 118 });
    check("D10 short drag snaps back, venue unchanged",
        local().venue === 2);
    await sleep(380); // clear click suppression

    pop.top().local.suppressClickUntil = Date.now() + 5000;
    byDataset(pop.element, "venueNav", "next")[0].click();
    check("D10b drag release does not also click the arrow",
        local().venue === 2);
    pop.top().local.suppressClickUntil = 0;
    byDataset(pop.element, "venueKind", "next")[0].click();
    check("D11 tapping the next peek card steps to it",
        local().venue === 3);
    await sleep(340);

    // Players step still first-class: 4X then confirm
    // plays the swiped-to venue at that size.
    let seg = null;
    walk(pop.element, (n) => {
        if (n.tagName === "BUTTON" &&
            allText(n).trim() === "4X") seg = n;
    });
    seg.click();
    let foot = null;
    walk(pop.element, (n) => {
        if (n.tagName === "BUTTON" &&
            allText(n).includes("Join knockout")) foot = n;
    });
    foot.click();
    check("D12 confirm plays swiped venue at picked size",
        played.length === 1 && played[0][0] === 3 &&
        played[0][1] === 4, JSON.stringify(played));
}

// E. Solo venue: no swipe furniture pretending to work.
{
    const pop = openSetup({ rows: [venues[0]] });
    check("E1 single venue: no hint/dots/arrows",
        !allText(pop.element).includes(
            "Swipe to change venue") &&
        byDataset(pop.element, "venueNav", "next")
            .length === 0 &&
        findByClass(pop.element, "vs-dot")
            .filter((n) => n.dataset?.venueDot !== undefined)
            .length === 0 &&
        byDataset(pop.element, "venueKind", "solo")
            .length === 1);
}

// F. Source pins: slotUrl + flow strings survive.
{
    const src = read("../ProtoPopupScreens.js"); // Step 275: bodies moved
    check("F1 play-setup still players-then-venue, slotUrl",
        src.indexOf('"1 · Players"') <
            src.indexOf('"2 · Venue / table"') &&
        // Step 235 (F1): img() gained a defer flag for far
        // cards; pin the call shape, not the old exact text.
        src.includes("this.img(slot, {}, deferArt)") &&
        src.includes('"Swipe to change venue"') &&
        src.includes("venueDragStep") &&
        src.includes("venueWheelStep"));
}

// G. Step 235 (F1): far-card art deferred until interaction.
{
    const storage = makeStorage();
    markVenueHintSeen(storage);
    const pop = openSetup({ storage });
    const cardImg = (kind) => {
        let img = null;
        walk(byDataset(pop.element, "venueKind", kind)[0],
            (n) => { if (n.tagName === "IMG") img = n; });
        return img;
    };
    const farPrev = cardImg("far-prev");
    const farNext = cardImg("far-next");
    // Step 328 Batch H: far cards carry a transparent
    // placeholder (no broken <img>), still deferred so no
    // venue art fetches until first interaction.
    check("G1 far cards placeholder + deferred on first open",
        farPrev && farNext &&
        String(farPrev.getAttribute("src"))
            .startsWith("data:image/gif") &&
        String(farNext.getAttribute("src"))
            .startsWith("data:image/gif") &&
        farPrev.getAttribute("data-brand-deferred") === "1" &&
        farNext.getAttribute("data-brand-deferred") === "1" &&
        farPrev.getAttribute("data-brand-slot") &&
        farNext.getAttribute("data-brand-slot"));
    check("G2 current + peek art loads immediately",
        Boolean(cardImg("current").getAttribute("src")) &&
        Boolean(cardImg("prev").getAttribute("src")) &&
        Boolean(cardImg("next").getAttribute("src")));
    // First interaction (drag start) hydrates in place.
    dispatch(viewportOf(pop), "pointerdown",
        { pointerId: 9, clientX: 200, button: 0 });
    check("G3 first interaction hydrates far art",
        (farPrev.getAttribute("src") || "")
            .includes("/assets/design/venue-") &&
        (farNext.getAttribute("src") || "")
            .includes("/assets/design/venue-") &&
        !farPrev.getAttribute("data-brand-deferred") &&
        !farNext.getAttribute("data-brand-deferred"));
    dispatch(viewportOf(pop), "pointerup",
        { pointerId: 9, clientX: 200 });
    // After a step + refresh, new far cards render with src.
    byDataset(pop.element, "venueNav", "next")[0].click();
    await sleep(340);
    check("G4 post-interaction refresh renders far art",
        Boolean(cardImg("far-prev").getAttribute("src")) &&
        Boolean(cardImg("far-next").getAttribute("src")) &&
        !cardImg("far-next")
            .getAttribute("data-brand-deferred"));
    // A fresh popup defers again (per-open saving).
    const pop2 = openSetup({ storage });
    let far2 = null;
    walk(byDataset(pop2.element, "venueKind", "far-next")[0],
        (n) => { if (n.tagName === "IMG") far2 = n; });
    check("G5 fresh open defers far art again",
        far2 && String(far2.getAttribute("src"))
            .startsWith("data:image/gif") &&
        far2.getAttribute("data-brand-deferred") === "1");
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);

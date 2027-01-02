// ============================================================
// VENUE SELECTION IN PRACTICE AND CHALLENGE (2 Jan 2027, owner)
// ============================================================
//
// What the player was promised:
//
//   A  the same sixteen square cards on both pages, going round
//   B  Practice: every table free, remembered, and played there
//   C  Challenge: for USDT the table sets the entry, free opens all
//   D  every page that shows a challenge names its table
//
// What the server does with the choice is ChallengeVenueTest.
//
// Run: node src/game3d/ui/tests/VenueChoiceTest.js

import { existsSync, readFileSync } from "node:fs";

import { STAKE_TIERS } from "../../../match/StakeConfig.js";
import { UNITS_PER_USDT as U } from "../../../shared/money.js";
import { challengeVenueName } from "../ChallengesBoard.js";
import { slotUrl } from "../branding.js";
import { incomingModel, waitingModel } from "../MissingPages223.js";
import { PracticeView } from "../MissingPages223Lazy.js";
import { loungeModel } from "../MissingScreensLazy.js";
import { pickPracticeVenue, practiceVenue } from "../practiceVenue.js";
import ProtoPopups from "../ProtoPopups.js";
import { venueCards, venueSlot } from "../venueCards.js";
import { allText, findByClass, makeDocument, walk } from "./ProgressionUiTestSupport.js";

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

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
const main = read("../../main3d.js");

const cardsIn = (root) => findByClass(root, "tcard").filter((node) => node.getAttribute("data-venue"));
/** The cards that count: each venue once, not its copies. */
const options = (root) => cardsIn(root).filter((card) => card.getAttribute("role") === "option");
const option = (root, id) => options(root).find((card) => card.getAttribute("data-venue") === id);
const chosen = (root) => options(root).filter((card) => card.className.includes("is-on"))
    .map((card) => card.getAttribute("data-venue")).join();
const button = (root, text) => {
    let found = null;
    walk(root, (node) => {
        if (!found && node.tagName === "BUTTON" && allText(node).trim() === text) {
            found = node;
        }
    });
    return found;
};

console.log("\nVENUE SELECTION IN PRACTICE AND CHALLENGE\n");

// ------------------------------------------------------------
console.log("  -- A. the cards --");

{
    const picks = [];
    let word = "one";
    const cards = venueCards(makeDocument(), {
        chosen: "london",
        under: (venue) => ({ text: `${word} ${venue.id}`, shut: venue.id === "cairo" }),
        onPick: (venue) => picks.push(venue.id)
    });
    const all = cardsIn(cards.element);
    const [back, , next] = cards.steps.children;

    check("A1 sixteen to choose from; the copies that make it go round are silent",
        options(cards.element).length === 16 &&
        all.filter((card) => card.getAttribute("aria-hidden") === "true").length === 32);
    // Pictures are committed as text; the build turns them back.
    check("A2 every venue has its picture", STAKE_TIERS.every((venue) => {
        const url = slotUrl(venueSlot(venue));
        return url && existsSync(new URL(
            `../../../../public${url.replace("/design/", "/design-b64/")}.b64`, import.meta.url));
    }));

    const loaded = () => new Set(all.filter((card) => card.children[0].getAttribute("src"))
        .map((card) => card.getAttribute("data-venue"))).size;
    check("A3 five pictures are fetched at first, not sixteen", loaded() === 5, String(loaded()));

    back.click();
    check("A4 left of London is Manhattan, as in 1v1", chosen(cards.element) === "manhattan");
    next.click();
    next.click();
    check("A5 and right of it Sydney", chosen(cards.element) === "sydney" && allText(cards.steps).includes("2 / 16"));
    option(cards.element, "tokyo").click();
    check("A6 a tap on a card picks it", chosen(cards.element) === "tokyo");
    check("A7 the page hears of every pick, once", picks.join() === "manhattan,london,sydney,tokyo", picks.join());

    cards.show("rio");
    check("A8 the page can move it without hearing of it", chosen(cards.element) === "rio" && picks.length === 4);
    word = "two";
    cards.repaint();
    check("A9 the small lines follow, and a shut table shows a lock",
        allText(option(cards.element, "rio")).includes("two rio") &&
        option(cards.element, "cairo").className.includes("is-shut") &&
        !option(cards.element, "dubai").className.includes("is-shut"));
}

// ------------------------------------------------------------
console.log("  -- B. Practice --");

{
    const kept = new Map([["arena.practiceVenue", "atlantis"]]);
    globalThis.localStorage = {
        getItem: (key) => kept.get(key) ?? null,
        setItem: (key, value) => kept.set(key, value)
    };
    check("B1 something unknown in the browser's memory: London", practiceVenue() === "london");

    const started = [];
    const view = new PracticeView({ document: makeDocument(), onStart: (level) => started.push([level, practiceVenue()]) });
    view.show();
    option(view.element, "tokyo").click();
    view.select("MODEL_HARD");
    button(view.element, "Start practice").click();

    check("B2 START plays the picked level at the picked table",
        JSON.stringify(started) === '[["MODEL_HARD","tokyo"]]', JSON.stringify(started));
    check("B3 remembered for the next visit", kept.get("arena.practiceVenue") === "tokyo");
    view.show();
    check("B4 back on the page: the same table, the usual level",
        chosen(view.element) === "tokyo" && view.levelId === "MODEL_MEDIUM");
    check("B5 each card names its room, none a price",
        allText(option(view.element, "las-vegas")).includes("Neon Room") &&
        !/USDT|Entry/.test(cardsIn(view.element).map(allText).join(" ")));

    pickPracticeVenue("atlantis");
    globalThis.localStorage.setItem = () => { throw new Error("storage is full"); };
    pickPracticeVenue("venice");
    check("B6 not a venue: ignored. A browser that stores nothing: kept for this visit", practiceVenue() === "venice");
    delete globalThis.localStorage;
}
check("B7 both kinds of practice show it on the table",
    (main.match(/showVenue\(practiceVenue\(\)\);/g) || []).length === 2);
check("B8 the free queue says who you meet there", !/against real players/i.test(
    read("../MissingPages223Lazy.js") + read("../ProtoPopupScreens.js")));

// ------------------------------------------------------------
console.log("  -- C. Challenge --");

/** The New challenge page, open. `answer` is what the server says to a challenge. */
async function openPage({ rating = 1250, balance = 100 * U, live = false, answer = { ok: true, challenge: { id: "c1" } } } = {}) {

    const sent = [];
    const went = [];
    const popups = new ProtoPopups({
        document: makeDocument(),
        icons: {},
        getState: () => ({
            balanceUnits: balance, balanceText: "100", season: { rating },
            moneyRails: { depositsEnabled: live, payoutsEnabled: live }
        }),
        navigate: (id, payload) => went.push([id, payload]),
        clients: {
            friends: { getFriends: async () => ({ ok: true, friends: [{ id: "f1", username: "Rafi" }] }) },
            challenge: { create: async (challenge) => { sent.push(challenge); return answer; } }
        }
    });

    await popups.preload();
    popups.open("challenge-create");
    await tick();

    const page = () => popups.top().layer;

    return {
        sent, went, page,
        tap: (text) => button(page(), text).click(),
        table: (id) => option(page(), id).click(),
        friend: () => findByClass(page(), "p3d-nc-friend")[0].click(),
        send: () => findByClass(page(), "df")[0].children.find((node) => node.tagName === "BUTTON"),
        said: () => allText(popups.element)
    };

}

{
    const p = await openPage();
    check("C1 free leads while deposits are closed", p.send().textContent === "SEND · FREE" && p.send().disabled === true);
    p.table("manhattan");
    p.friend();
    p.send().click();
    await tick();
    check("C2 free at Manhattan, for one friend",
        JSON.stringify(p.sent) === JSON.stringify([{ category: "PRACTICE", entryFeeUnits: 0, size: null, invitedUserId: "f1", venueId: "manhattan" }]),
        JSON.stringify(p.sent));
    check("C3 then the waiting page, with the server's challenge", p.went[0][0] === "challenge-sent" && p.went[0][1].challenge.id === "c1");
}
{
    const p = await openPage();
    p.tap("For USDT");
    p.table("tokyo");
    p.friend();
    const text = allText(p.page());
    check("C4 Tokyo costs 8 USDT each, and says what comes of it",
        p.send().textContent === "SEND · HOLD 8 USDT" &&
        ["8.00 USDT", "16.00 USDT", "1.60 USDT", "14.40 USDT"].every((sum) => text.includes(sum)), text.slice(-400));
    p.send().click();
    p.send().click();
    await tick();
    check("C5 the table and its own entry are sent, once for two taps",
        p.sent.length === 1 && p.sent[0].category === "DUEL" && p.sent[0].entryFeeUnits === 8 * U && p.sent[0].venueId === "tokyo",
        JSON.stringify(p.sent));
}
{
    const p = await openPage();
    p.tap("For USDT");
    p.table("cairo");
    p.friend();
    check("C6 above the player's rating: says when it opens, and can't be sent",
        p.send().disabled === true && p.send().textContent === "OPENS AT 1,500 RATING" &&
        allText(p.page()).includes("This table opens at a rating of 1,500."));
    p.tap("Free");
    check("C7 free it's open, and stays picked", chosen(p.page()) === "cairo" && p.send().disabled === false);
    p.tap("For USDT");
    check("C8 back to USDT: the table the player can sit at", chosen(p.page()) === "london" && p.send().textContent === "SEND · HOLD 1 USDT");
}
{
    const p = await openPage({ balance: 10 * U });
    p.tap("For USDT");
    p.table("las-vegas");
    check("C9 not enough: how much is missing", p.send().textContent === "Add 6 USDT" && p.send().className.includes("y"));
}
{
    const p = await openPage({ live: true });
    check("C10 both money rails open: USDT leads", p.send().textContent === "SEND · HOLD 1 USDT");
    p.table("sydney");
    p.tap("Bracket 4");
    p.send().click();
    await tick();
    check("C11 a bracket goes to anyone, at the picked table",
        p.sent[0].category === "BRACKET" && p.sent[0].size === 4 && p.sent[0].invitedUserId === null && p.sent[0].venueId === "sydney",
        JSON.stringify(p.sent));
}
{
    const p = await openPage({ answer: { ok: false, reason: "BAD_VENUE" } });
    p.friend();
    p.send().click();
    await tick();
    check("C12 refused: said in words, and SEND works again",
        p.said().includes("That table isn't open for this entry. Pick another one.") && p.went.length === 0 && p.send().disabled === false);
}
check("C13 a rule of its own for every size: upright, on its side, a computer", ["(orientation: landscape), (min-width: 900px)",
    "(orientation: portrait) and (max-height: 700px)", "(min-width: 900px) and (min-height: 561px)"]
    .every((size) => read("../NewChallengePage.js").includes(`@media ${size} {`)));

// ------------------------------------------------------------
console.log("  -- D. everyone is told --");

{
    const free = { category: "PRACTICE", entryFeeUnits: 0, venueId: "tokyo", size: 2 };
    check("D1 the board, the invitation, the waiting page and the lounge name the table",
        challengeVenueName(free) === "Tokyo Lantern Hall" &&
        incomingModel(free).venueName === "Tokyo Lantern Hall" &&
        waitingModel(free).venueName === "Tokyo Lantern Hall" &&
        loungeModel(free).format.includes("Tokyo Lantern Hall"));
    check("D2 a challenge from before: the table its entry buys",
        incomingModel({ entryFeeUnits: 5 * U }).venueName === "Lisbon Summer Club");
}
check("D3 the match keeps the table the server names",
    read("../../../network/NetworkManager.js").includes("this.matchVenue = (data && data.venue) || null;"));
check("D4 players, a reconnect and a watcher see that table",
    main.includes("showVenue(network.matchVenue, network.matchEntryFee);") &&
    main.includes("showVenue(payload.venue, payload.entryFeeUnits);"));

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);

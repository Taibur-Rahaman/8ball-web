// ============================================================
// STEP 328 BATCH C - density/shop/knockouts layout contract
// ============================================================
//
// Pins the Batch C screen structure: Knockouts size tabs +
// venue carousel over the server list (display filtering only,
// every tournament still listed, JOIN carries the server fee
// and still goes through confirmation), venue art slot naming,
// and the density CSS hooks the other Batch C screens rely on.
//
// Run: node src/game3d/ui/tests/Step328BatchCTest.js

import fs from "node:fs";

import TournamentLobbyView, {
    venueSlotForName
} from "../TournamentLobbyView.js";
import {
    makeDocument, allText, findByClass
} from "./ProgressionUiTestSupport.js";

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

const read = (rel) =>
    fs.readFileSync(new URL(rel, import.meta.url), "utf8");

console.log("\nSTEP 328 BATCH C\n");

check("A1 venue slot by city word",
    venueSlotForName("Tokyo Lantern Hall") ===
        "venue-tokyo-lantern-hall" &&
    venueSlotForName("Downtown London") ===
        "venue-london-downtown" &&
    venueSlotForName("Sydney Harbour") ===
        "venue-sydney-harbour-lounge");
check("A2 unknown venue falls back to shipped hero art",
    venueSlotForName("Sunday Open") === "hero-london-table" &&
    venueSlotForName(null) === "hero-london-table" &&
    venueSlotForName(7) === "hero-london-table");

const row = (overrides = {}) => ({
    id: "t-8a", name: "Tokyo Lantern Hall",
    status: "REGISTRATION", entryFeeUnits: 8_000_000,
    maxPlayers: 8, registeredPlayers: 5,
    prizePoolUnits: 40_000_000, registrationClosesAt: null,
    ...overrides
});

{
    const asked = [];
    const view = new TournamentLobbyView({
        document: makeDocument(),
        onConfirmJoin: (t) => asked.push(t),
        onOpen: () => {},
        tournamentClient: {
            async list() {
                return { ok: true, tournaments: [
                    row(),
                    row({ id: "t-8b", name: "Sydney Harbour",
                        entryFeeUnits: 4_000_000 }),
                    row({ id: "t-4", name: "Sunday Open",
                        maxPlayers: 4,
                        entryFeeUnits: 2_000_000 }),
                    row({ id: "t-16", name: "Downtown London",
                        maxPlayers: 16,
                        entryFeeUnits: 1_000_000,
                        you: { registered: true } })
                ] };
            }
        }
    });
    await view.refresh();
    const text = allText(view.element);
    // Step358: tabs are sentence case ("4 players").
    check("B1 size tabs render 4/8/16",
        ["4 players", "8 players", "16 players"]
            .every((t) => text.includes(t)));
    // Step438 (2026-12-27): Step427B K2 made the size tab
    // filter the WHOLE panel (default 4), superseding the
    // display-only list. Only the 4-player card shows first;
    // other sizes appear on their tab (B7/B9 below).
    check("B2 size tab filters whole panel (Step427B K2)",
        text.includes("Sunday Open") &&
        !text.includes("Tokyo Lantern Hall") &&
        !text.includes("Downtown London"));
    check("B3 MY BRACKET pill for an entered tournament",
        text.includes("MY BRACKET"));
    check("B4 featured JOIN carries the server entry fee",
        findByClass(view.element, "p3d-tour__join")
            .some((b) => b.textContent === "JOIN · 2 USDT"));
    check("B5 venue art carries its branding slot",
        findByClass(view.element, "b328-ko__img").length === 1);
    // One 4-player knockout: no carousel arrows yet; the
    // 8-player tab (two same-size) must show both arrows.
    check("B6 carousel arrows for two same-size knockouts",
        findByClass(view.element, "b328-ko__arrow").length === 0);
    findByClass(view.element, "b328-ko__tab")
        .find((b) => b.textContent === "8 players").click();
    check("B6b 8-player tab: both 8s listed, arrows shown",
        allText(view.element).includes("Tokyo Lantern Hall") &&
        allText(view.element).includes("Sydney Harbour") &&
        findByClass(view.element, "b328-ko__arrow").length === 2 &&
        findByClass(view.element, "p3d-tour__join")
            .some((b) => b.textContent === "JOIN · 8 USDT"));

    // Switch to 4 players: featured becomes Sunday Open, the
    // rest stay listed, and JOIN still asks for confirmation.
    const tab4 = findByClass(view.element, "b328-ko__tab")
        .find((b) => b.textContent === "4 players");
    tab4.click();
    const joins = findByClass(view.element, "p3d-tour__join");
    check("B7 size tab re-features that size",
        joins[0].textContent === "JOIN · 2 USDT" &&
        allText(view.element).includes("Sunday Open") &&
        !allText(view.element).includes("Tokyo Lantern Hall"));
    joins[0].click();
    check("B8 JOIN still goes through confirmation only",
        asked.length === 1 && asked[0].id === "t-4");

    const tab16 = findByClass(view.element, "b328-ko__tab")
        .find((b) => b.textContent === "16 players");
    tab16.click();
    check("B9 entered featured reads YOU'RE IN, never JOIN",
        findByClass(view.element, "p3d-tour__join")[0]
            .textContent === "YOU'RE IN · OPEN BRACKET");
}

{
    const view = new TournamentLobbyView({
        document: makeDocument(),
        tournamentClient: {
            async list() {
                return { ok: true, tournaments: [row()] };
            }
        }
    });
    await view.refresh();
    const tab4 = findByClass(view.element, "b328-ko__tab")
        .find((b) => b.textContent === "4 players");
    tab4.click();
    // Step424A empty card (re-baselined Step438): honest
    // no-knockouts card for the chosen size, deposits-off
    // copy kept; the 8-player card is filtered out (K2).
    check("C1 empty size says so honestly (Step424A card)",
        allText(view.element).includes("No knockouts open yet") &&
        allText(view.element)
            .includes("Deposits are off right now") &&
        !allText(view.element).includes("Tokyo Lantern Hall"));
}

// Density hooks: the CSS each Batch C screen scopes to.
const hooks = [
    ["../NotificationsView.js", "min-height:84px"],
    ["../CueShop.js", "min-height:52px"],
    ["../ShopView.js", "height:106px"],
    ["../ChallengesBoard.js", "b328-chal"],
    ["../TournamentBracket.js", "p3d-tdet__list-row"],
    ["../TournamentDetailView.js", "p3d-tdet__list-row"]
];
for (const [file, needle] of hooks) {
    check(`D ${file} carries ${needle}`,
        read(file).includes(needle) ||
        // bracket list rows are styled from the detail sheet
        (file.includes("Bracket") &&
            read("../TournamentDetailView.js")
                .includes(needle)));
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);

// Step426A cycle3 batch A pin (auth/home/playflow vs
// claude-139 + Sir list 1/2/4/5/16).
// 1 venues counts real: server activity feed, dash only
//   with no answer, honest 0/0 for omitted tables.
// 2 venue refresh: on open + 20s poll while open, stops
//   on leave; Choose refreshes counts on open/activity.
// 4 fonts: ms/mp titles italic Barlow Condensed.
// 5 subheadings: Choose "Downtown · Where every legend
//   starts"; Challenges full venue names + win 1.80.
// 16 1v1 kept everywhere (never "1 ON 1"), Vs chip not
//   uppercased to 1V1. Money OFF demo pills on
//   Challenges/Bracket. Lounge back chevron-only.
// Run: node src/game3d/ui/tests/Step426ATest.js
import { readFileSync } from "node:fs";
import ChallengesBoard, { challengeVenueName }
    from "../ChallengesBoard.js";
import TournamentDetailView from "../TournamentDetailView.js";
import { ProtoVenues } from "../ProtoVenuesLazy.js";
import { makeDocument, allText }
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
const lobby = read("../LobbyView.js");
const popupScreens = read("../ProtoPopupScreens.js");
const msShared = read("../missingScreensShared.js");
const mpShared = read("../missingPages223Shared.js");
const protoVenues = read("../ProtoVenues.js");
const venuesLazy = read("../ProtoVenuesLazy.js");

console.log("\nSTEP426A\n");

// ---- 1/2 venues counts real + refresh ----
check("1 venues poll 20s + refresh on open",
    /refreshVenuesActivity\(\);[\s\S]{0,120}venuesActivityTimer = setInterval\(\s*refreshVenuesActivity, 20_000\)/.test(main3d));
check("2 venues poll stops on leave/select",
    (main3d.match(/stopVenuesActivity\(\)/g) || []).length >= 3);
check("1 choose refreshes activity on open",
    /openChooseTable\(index[\s\S]{0,700}this\.refreshActivity\(\)/.test(lobby));
check("1 choose counts refresh on activity answer",
    /protoPopups\?\.refreshPlaySetup\?\.\(\)/.test(lobby));
{
    const doc = makeDocument();
    const v = new ProtoVenues({ document: doc,
        balanceUnits: 42_000_000, selectedId: "london",
        modeSize: 2, onBack() {}, onNavigate() {},
        onPlay() {}, onShortfall() {} });
    v.mount(doc.body || doc.documentElement);
    check("1 venues dash before any answer",
        allText(v.element).includes("— playing"));
    v.setActivity([{ size: 2, entryFeeUnits: 1_000_000,
        playing: 7, waiting: 1 }]);
    const text = allText(v.element);
    check("1 venues real counts shown",
        text.includes("7 playing") && text.includes("1 waiting"));
    check("1 omitted venue honest 0/0",
        text.includes("0 playing · 0 waiting"));
    v.setActivity(null);
    check("1 failed refresh clears to dash, no remembered crowd",
        allText(v.element).includes("— playing"));
}

// ---- 5 subheadings ----
check("5 lobby venues carry room subheading",
    /room: tier\.id === "london" \? "Downtown"/.test(lobby));
check("5 choose card sub is room + tagline",
    /v\.room \|\| \(v\.id === \"london\"/.test(popupScreens));
check("5 challenge venue full names",
    challengeVenueName({ entryFeeUnits: 1_000_000, tier: "London" })
        === "Downtown London" &&
    challengeVenueName({ entryFeeUnits: 8_000_000, tier: "Tokyo" })
        === "Tokyo Lantern Hall" &&
    challengeVenueName({ entryFeeUnits: 2_000_000, tier: "Sydney" })
        === "Sydney Harbour Lounge" &&
    // 2 Jan 2027: a challenge is played at the table that was
    // picked; without one, where every challenge used to be.
    challengeVenueName({ entryFeeUnits: 0, venueId: "rio" })
        === "Rio Carnival Club" &&
    challengeVenueName({ entryFeeUnits: 0, tier: "PRACTICE" })
        === "Downtown London");
{
    const doc = makeDocument();
    const board = new ChallengesBoard({ document: doc,
        challengeClient: { async list() { return { ok: true,
            challenges: [{ id: "o1", status: "OPEN",
                category: "DUEL", tier: "Tokyo",
                isPrivate: false, canJoin: true,
                creatorUsername: "Nadia_K", creatorRating: 1251,
                entryFeeUnits: 8_000_000, size: 2,
                slotsFilled: 1,
                expiresAt: new Date(Date.now() + 3600e3)
                    .toISOString() }] }; },
            async mine() { return { ok: true,
                stats: { played: 0, won: 0 }, challenges: [] }; } },
        onBack() {}, onWallet() {}, myUserId: "me",
        getCurrentUsername: () => "PlayerOne",
        wallet: { usdt: "12.40 USDT" } });
    board.mount(doc.body || doc.documentElement);
    await board.refresh();
    const text = allText(board.element);
    check("5 open board full venue + win 14.40",
        text.includes("Tokyo Lantern Hall") &&
        text.includes("win 14.40"), text.slice(0, 200));
    check("demo pill challenges default",
        text.includes("Demo 12.40 USDT"));
    board.setMoneyRails({ depositsEnabled: true,
        payoutsEnabled: true });
    check("demo pill challenges flips when both open",
        !allText(board.element).includes("Demo 12.40") &&
        allText(board.element).includes("12.40 USDT"));
}
{
    const doc = makeDocument();
    const view = new TournamentDetailView({ document: doc,
        tournamentClient: { async list() { return { ok: true,
            tournaments: [] }; } },
        authClient: { user: { id: "u1" }, userId: "u1" },
        onBack() {}, wallet: { usdt: "12.40 USDT" },
        onWallet() {}, onPlayMatch() {} });
    view.mount(doc.body || doc.documentElement);
    check("demo pill bracket default",
        allText(view.element).includes("Demo 12.40 USDT"));
    view.setMoneyRails({ depositsEnabled: true,
        payoutsEnabled: false });
    check("demo pill bracket still demo one rail",
        allText(view.element).includes("Demo 12.40 USDT"));
    view.setMoneyRails({ depositsEnabled: true,
        payoutsEnabled: true });
    check("demo pill bracket flips both open",
        !allText(view.element).includes("Demo 12.40"));
}
check("rails wired to challenges + bracket",
    /challengesBoard\.setMoneyRails\?\.\(result\)/.test(main3d) &&
    /tournamentDetailView\s*\n?\s*\.setMoneyRails\?\.\(result\)/.test(main3d));

// ---- 4 fonts / 16 1v1 / lounge back ----
check("4 ms title italic condensed",
    /\.ms-title\{font:italic 800/.test(msShared));
check("4 mp title italic condensed",
    /\.mp-title\{font:italic 800/.test(mpShared));
check("16 vs chip 1v1 not uppercased",
    /\.p3d-mm\[data-found="1"\] \.pt \.h\{flex:none;text-transform:none/.test(protoVenues));
check("16 no 1 ON 1 in batch-A surfaces",
    !/1 ON 1/.test(popupScreens + protoVenues + venuesLazy));
check("lounge back chevron-only",
    /\.ms-screen-lounge \.ms-head \.ms-back span\{display:none\}/.test(msShared));
check("venues crowd pill readable in landscape",
    /\.p3d-vcard__crowd\{display:inline-flex;flex:none;\s*\n\s*font-size:10\.5px/.test(venuesLazy));

console.log(`\nSTEP426A ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);

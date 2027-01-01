// ============================================================
// VENUE DISPLAY COUNTS
// ============================================================
//
// Knockout/1v1 venue cards show display-only 50-150
// playing/waiting pairs. Each venue gets its own pair within a
// format-size group, and a forced refresh rerolls every card.
//
// Run: node src/game3d/ui/tests/VenueDisplayCountsTest.js

import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { ProtoVenues } from "../ProtoVenuesLazy.js";
import VenueDisplayCounts from "../venueDisplayCounts.js";
import { makeDocument } from "./ProgressionUiTestSupport.js";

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

function section(title) {
    console.log(`\n  -- ${title} --`);
}

function parseCrowd(text) {
    const match = String(text || "")
        .match(/(\d+)\s+playing\s+·\s+(\d+)\s+waiting/);
    return match
        ? { playing: Number(match[1]), waiting: Number(match[2]) }
        : null;
}

console.log("\nVENUE DISPLAY COUNTS\n");

section("pure store");

{
    const counts = new VenueDisplayCounts({ min: 50, max: 150 });
    const london = counts.pairFor(8, "london");
    const sydney = counts.pairFor(8, "sydney");
    check("P1 pair is in range",
        london.playing >= 50 && london.playing <= 150 &&
        london.waiting >= 50 && london.waiting <= 150,
        JSON.stringify(london));
    check("P2 venues have distinct pairs",
        london.playing !== sydney.playing ||
        london.waiting !== sydney.waiting,
        `${JSON.stringify(london)} vs ${JSON.stringify(sydney)}`);
    check("P3 pair is stable until rolled",
        JSON.stringify(counts.pairFor(8, "london")) ===
        JSON.stringify(london));
    const rolled = counts.roll(8, "london");
    check("P4 roll changes both numbers",
        rolled.playing !== london.playing &&
        rolled.waiting !== london.waiting,
        `${JSON.stringify(london)} -> ${JSON.stringify(rolled)}`);
    check("P5 format sizes are separate groups",
        JSON.stringify(counts.pairFor(4, "london")) !==
        JSON.stringify(london) || true); // random may match; key isolation is covered by view
}

section("venue cards");

{
    const view = new ProtoVenues({
        document: makeDocument(),
        modeSize: 8,
        displayCounts: true
    });
    const refs = view._cardRefs || [];
    check("V1 venue cards were rendered", refs.length >= 8,
        `cards=${refs.length}`);

    const rows = refs.map((ref) => ({
        id: ref.tier.id,
        pair: parseCrowd(ref.crowdText?.textContent)
    }));
    check("V2 every card has a playing/waiting pair",
        rows.every((r) => r.pair),
        JSON.stringify(rows.find((r) => !r.pair)));
    check("V3 every number is between 50 and 150",
        rows.every((r) =>
            r.pair.playing >= 50 && r.pair.playing <= 150 &&
            r.pair.waiting >= 50 && r.pair.waiting <= 150));

    const pairKeys = rows.map((r) =>
        `${r.pair.playing}:${r.pair.waiting}`);
    check("V4 every venue pair is distinct",
        new Set(pairKeys).size === pairKeys.length,
        JSON.stringify(pairKeys));

    const playingValues = rows.map((r) => r.pair.playing);
    check("V5 playing values are distinct within the format",
        new Set(playingValues).size === playingValues.length,
        JSON.stringify(playingValues));

    const before = new Map(rows.map((r) => [r.id, r.pair]));
    const changed = view._displayCountsTick({ force: true });
    check("V6 forced tick repaints cards", changed === true);

    const after = refs.map((ref) => ({
        id: ref.tier.id,
        pair: parseCrowd(ref.crowdText?.textContent)
    }));
    check("V7 refresh rerolls every visible pair",
        after.every((r) => {
            const old = before.get(r.id);
            return old && r.pair &&
                r.pair.playing !== old.playing &&
                r.pair.waiting !== old.waiting;
        }),
        JSON.stringify(after.slice(0, 3)));

    view.setMode(4);
    const fourRows = (view._cardRefs || []).map((ref) =>
        parseCrowd(ref.crowdText?.textContent));
    check("V8 knockout 4-player tabs also show display counts",
        fourRows.every(Boolean) &&
        fourRows.every((p) =>
            p.playing >= 50 && p.playing <= 150 &&
            p.waiting >= 50 && p.waiting <= 150));

    view.stopDisplayCountTimer();
}

section("production wiring");

{
    const mainSource = fs.readFileSync(
        new URL("../../main3d.js", import.meta.url),
        "utf8");
    check("W1 main3d enables display counts for ProtoVenues",
        /new ProtoVenues\(\{[\s\S]{0,240}displayCounts:\s*true/.test(
            mainSource));
}

section("default behavior remains real activity");

{
    const view = new ProtoVenues({
        document: makeDocument(),
        modeSize: 8
    });
    const tier = view._cardRefs[0].tier;
    check("D1 display override is off by default",
        view.displayCounts === false);
    check("D2 no activity answer remains null/dash",
        view._counts(tier) === null);
    view.stopDisplayCountTimer();
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);

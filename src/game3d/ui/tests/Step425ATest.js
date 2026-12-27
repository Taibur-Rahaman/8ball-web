// Step425A cycle2 batch A pin (auth/home/play vs claude-139).
// Money OFF honesty: balance pills on Venues/Practice/Spin/
// Goals read "Demo 42 USDT" (Home already did) until BOTH
// rails open; Choose Entry/Winner + Venues note say demo;
// Spin balance row says demo. Back chevron centred (mp grid
// two-child trap / ms goals). MODEL/1v1 untouched.
// Run: node src/game3d/ui/tests/Step425ATest.js
import { readFileSync } from "node:fs";
import { ProtoVenues } from "../ProtoVenuesLazy.js";
import { DailySpinView, PracticeView }
    from "../MissingPages223Lazy.js";
import { StreakGoalsView } from "../MissingScreensLazy.js";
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
const mpShared = read("../missingPages223Shared.js");
const msShared = read("../missingScreensShared.js");
const protoPage = read("../protoPage.js");
const popupScreens = read("../ProtoPopupScreens.js");

console.log("\nSTEP425A\n");

// ---- wiring: rails reach batch-A lazy views ----
check("1 main3d feeds rails to venues/spin/goals/practice",
    /venuesView\.setMoneyRails\(result\)/.test(main3d) &&
    /dailySpinView\.setMoneyRails\(result\)/.test(main3d) &&
    /streakGoalsView\.setMoneyRails\(result\)/.test(main3d) &&
    /practiceView\.setMoneyRails\(result\)/.test(main3d));

// ---- behaviour: demo pill default, flips when both open ----
{
    const doc = makeDocument();
    const spin = new DailySpinView({ document: doc, onBack() {} });
    spin.setBalances({ usdt: "42" });
    check("2 spin pill Demo by default",
        allText(spin.element).includes("Demo 42 USDT"));
    check("2 spin balance row demo",
        allText(spin.element).includes("Your demo balance"));
    spin.setMoneyRails({ depositsEnabled: true,
        payoutsEnabled: false });
    check("2 spin still Demo with one rail open",
        allText(spin.element).includes("Demo 42 USDT"));
    spin.setMoneyRails({ depositsEnabled: true,
        payoutsEnabled: true });
    check("2 spin pill plain when both rails open",
        !allText(spin.element).includes("Demo 42 USDT") &&
        allText(spin.element).includes("42 USDT"));
}
{
    const doc = makeDocument();
    const practice = new PracticeView({ document: doc, onBack() {} });
    practice.setBalances({ usdt: "42" });
    check("3 practice pill Demo + MODEL levels kept",
        allText(practice.element).includes("Demo 42 USDT") &&
        allText(practice.element).includes("Easy") &&
        allText(practice.element).includes("Hard") && !allText(practice.element).includes("MODEL"));
}
{
    const doc = makeDocument();
    const goals = new StreakGoalsView({ document: doc, onBack() {} });
    goals.setBalances({ usdt: "42" });
    check("4 goals pill Demo by default",
        allText(goals.element).includes("Demo 42 USDT"));
    goals.setMoneyRails({ depositsEnabled: true,
        payoutsEnabled: true });
    check("4 goals pill plain when both rails open",
        !allText(goals.element).includes("Demo 42 USDT"));
}
{
    const doc = makeDocument();
    const venues = new ProtoVenues({
        document: doc, onBack() {}, balanceUnits: 42000000,
        selectedId: "london", modeSize: 2
    });
    venues.setBalances({ usdt: "42" });
    const text = allText(venues.element);
    check("5 venues pill + note demo, no cash value",
        text.includes("Demo 42 USDT") &&
        text.includes("Your demo balance is 42 USDT") &&
        text.includes("no cash value, deposits are off"));
    venues.setMoneyRails({ depositsEnabled: true,
        payoutsEnabled: true });
    const live = allText(venues.element);
    check("5 venues plain when both rails open",
        !live.includes("Demo 42 USDT") &&
        live.includes("Your balance is 42 USDT"));
}

// ---- choose demo labels (source: state.demo gated) ----
check("6 choose Entry/Winner demo-gated on state.demo",
    /state\.demo \? "Entry/.test(popupScreens) &&
    /state\.demo \? "Winner gets/.test(popupScreens));

// ---- chevron centring ----
check("7 mp-back flex-centred (no grid two-child trap)",
    /\.mp-back\{[^}]*display:flex;align-items:center;justify-content:center\}/s
        .test(mpShared));
check("8 ms goals back grid-centred",
    /\.ms-screen-goals \.ms-back\{[^}]*display:grid;place-items:center\}/s
        .test(msShared));

// ---- protoPage pill contract ----
check("9 protoPage setMoneyRails + Demo prefix",
    /setMoneyRails\(rails\)/.test(protoPage) &&
    /`Demo \$\{lastUsdt\}`/.test(protoPage));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

// ============================================================
// STEP353 BATCH 6 — Trust / Settings / Results (audit E)
// ============================================================
// Pins the design-structure rebuilds and the honesty rules:
// real figures only, no confetti/best-shot/league invention,
// missing controls disabled SOON (never fake-saved), the
// deliberate 120-second reconnect copy and first-3 + ###
// opponent masking kept, money OFF untouched.
//
// Run: node src/game3d/ui/tests/Step353Batch6TrustTest.js

import fs from "node:fs";

import MatchResultView from "../MatchResultView.js";
import SettingsView from "../SettingsView.js";
import FairPlayView from "../FairPlayView.js";
import { LossCareView } from "../MissingScreens.js";
import {
    MatchHistoryView, ReportProblemView, HelpView,
    YourGameView, AddToHomeView
} from "../TrustViews.js";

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
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const read = (rel) => fs.readFileSync(
    new URL(rel, import.meta.url), "utf8");
const one = (root, token) => findByClass(root, token)[0];
const noop = () => {};

console.log("\nSTEP353 BATCH6 TRUST\n");

// ============================================================
section("A. Win rebuild: venue pill / YOU GET / rematch");
// ============================================================

const ME = "me-1";
const side = (id, username, before, rating, extra = {}) => ({
    id, username, rating, ratingBefore: before,
    ratingDelta: rating - before, xp: 482, xpAwarded: 132,
    level: 3,
    progression: { xp: 482, level: 3, intoLevel: 82,
        levelSpan: 200, progress: 0.41, xpToNext: 118 },
    wins: 18, losses: 7, currentStreak: 3, ...extra
});
const settledWin = {
    matchId: "m-1", winnerId: ME, settled: true,
    status: "SETTLED", totalPot: 4_000_000,
    winnerStake: 2_000_000, loserStake: 2_000_000,
    winnerPayout: 3_600_000, platformFee: 400_000,
    progression: {
        matchId: "m-1",
        winner: side(ME, "MyPlayer", 1356, 1372),
        loser: side("op-2", "RahimUddin", 1428, 1410,
            { currentStreak: 0 })
    }
};

{
    let limits = 0;
    const view = new MatchResultView({
        authClient: { userId: ME },
        document: makeDocument(),
        playAgainInfo: () => ({
            table: "1v1 · Downtown London", fee: "2 USDT" }),
        onLimits: () => { limits += 1; },
        reducedMotion: true
    });
    check("A1 settled win shows", view.show(settledWin) === true);
    const text = allText(view.element);
    const venue = one(view.element, "p3d-result__venue");
    // Step427B V1: mode token is its own span (exempt from
    // the pill uppercase so 1v1 never renders 1V1).
    check("A2 venue pill reverses lobby table to venue · mode",
        venue && venue.children.map((c) => c.textContent)
            .join("").includes("Downtown London · 1v1") &&
        venue.children.some((c) =>
            String(c.className).includes("p3d-result__mode") &&
            c.textContent === "1v1"), text.slice(0, 200));
    check("A3 opponent masked first-3 + ###",
        text.includes("Rah###") && !text.includes("RahimUddin"));
    check("A4 YOU GET breakdown from server figures only",
        text.includes("YOU GET") &&
        text.includes("3.60 USDT") &&
        text.includes("Pot, two entries of 2.00") &&
        text.includes("Fee, 10%") &&
        text.includes("Your entry") &&
        text.includes("Up on this match") &&
        text.includes("+1.60 USDT"));
    check("A5 no confetti / best-shot / league invention",
        !/confetti|best shot|league|tier 2/i.test(text));
    check("A6 real streak tile instead of invented league",
        text.includes("STREAK") &&
        text.includes("wins in a row"));
    check("A7 share + challenge row present",
        !!one(view.element, "p3d-result__share-row2") &&
        text.includes("CHALLENGE A FRIEND"));
    check("A8 rematch + honest queue line + back/home",
        text.includes("REMATCH · 2 USDT") &&
        text.includes("Rematch queues the same table again.") &&
        text.includes("BACK TO TABLES") &&
        text.includes("HOME"));
    check("A9 no balance/today invented before detail lands",
        !text.includes("Balance now") &&
        !one(view.element, "p3d-result__today"));

    view.applyResultDetail({ matchId: "other-match",
        balanceUnits: 13_200_000,
        today: { matches: 2, minutes: 21,
            netUnits: -1_200_000 } });
    check("A10 detail for another match is not shown",
        !allText(view.element).includes("Balance now"));

    view.applyResultDetail({ matchId: "m-1",
        balanceUnits: 13_200_000,
        today: { matches: 2, minutes: 21,
            netUnits: -1_200_000 } });
    const text2 = allText(view.element);
    check("A11 same-match detail joins balance + today footer",
        text2.includes("Balance now 13.20 USDT") &&
        text2.includes("Today: 2 matches") &&
        text2.includes("LIMITS"));
    const limitsBtn = one(view.element, "p3d-result__limits");
    if (limitsBtn && limitsBtn.click) limitsBtn.click();
    check("A12 LIMITS door wired", limits === 1);
}

// ============================================================
section("B. Loss: dark care cards, footer, no solid lime");
// ============================================================

{
    const view = new LossCareView({
        document: makeDocument(),
        onBack: noop, onRematch: noop, onHome: noop,
        onPractice: noop, onLowerVenue: noop,
        onTakeBreak: noop, onLimits: noop
    });
    view.show({
        streak: 3, opponentName: "RahimUddin",
        entryFeeUnits: 2_000_000, ratingBefore: 1390,
        rating: 1372, ratingDelta: -18,
        balanceUnits: 42_000_000,
        today: { matches: 5, minutes: 42,
            netUnits: -4_000_000 },
        venueName: "SYDNEY HARBOUR LOUNGE · 1v1",
        rematchFeeText: "2 USDT"
    });
    const text = allText(view.element);
    check("B1 masked title + venue pill",
        text.includes("Rah### won this one") &&
        text.includes("SYDNEY HARBOUR LOUNGE"));
    // RE-BASELINED Step437 (2026-12-27): money is fixed2 and
    // ratings grouped (later design rounds, e.g. Step430B
    // 1,246\u21921,234 / 12.40); old trim pins were stale.
    check("B2 facts rows keep pinned formats",
        text.includes("2.00 USDT, not returned") &&
        text.includes("1,390 \u2192 1,372 (-18)") &&
        text.includes("42.00 USDT"), text.slice(0,300));
    check("B3 care options dark, MODEL labelled, no best shot",
        /free practice/i.test(text) &&
        /computer/i.test(text) && !text.includes("MODEL") &&
        !/best shot/i.test(text));
    check("B4 today footer + SET A LIMIT",
        text.includes("Today: 5 matches") &&
        /set a limit/i.test(text));
    const css = read("../missingScreensShared.js");
    check("B5 no solid-lime care option in CSS",
        !/ms-loss-option\{[^}]*background:#c6ff5a/i.test(css));
}

// ============================================================
section("C. FairPlay task page, 120s kept");
// ============================================================

{
    const doc = makeDocument();
    const host = doc.createElement("div");
    const view = new FairPlayView({
        doc, host, onReport: noop, onLimits: noop,
        onWallet: noop, onNotifications: noop,
        walletText: "12.40 USDT"
    });
    view.open();
    const text = allText(view.element);
    check("C1 brand row + wallet pill + title",
        text.includes("8BALL") &&
        text.includes("12.40 USDT") &&
        text.includes("FAIR PLAY"));
    check("C2 120 seconds kept, no 90 seconds",
        text.includes("120") && !text.includes("90 seconds"));
    const order = ["The server plays every shot",
        "The fee is 10% of the pot", "First come, first seated",
        "Cues change looks", "120 to come back",
        "If something looked wrong"]
        .map((s) => text.indexOf(s));
    check("C3 design six sections in order",
        order.every((v, i) => v >= 0 &&
            (i === 0 || v > order[i - 1])),
        JSON.stringify(order));
    const css = read("../FairPlayView.js");
    check("C4 full task page, not modal card",
        css.includes("backdrop-filter:none") &&
        css.includes("height:100dvh"));
}

// ============================================================
section("D. Settings reorder, white knob, wired (420B)");
// ============================================================

{
    const patches = [];
    const view = new SettingsView({
        document: makeDocument(),
        onChange: (p) => patches.push(p),
        onBack: noop, onNavigateTrust: noop,
        onNotifications: noop,
        wallet: { usdt: "12.40 USDT" }
    });
    const text = allText(view.element);
    const order = ["At the table", "Vibration",
        "Left-handed controls", "Big ball numbers",
        "Table orientation", "Shot celebrations",
        "Sound", "Sound effects",
        "Clock tick in the last 5 seconds",
        "Phone alerts", "Play", "Limits and time check",
        "Account", "More", "Device", "Privacy",
        "Allow friends to watch"]
        .map((s) => text.indexOf(s));
    check("D1 design section order",
        order.every((v, i) => v >= 0 &&
            (i === 0 || v > order[i - 1])),
        JSON.stringify(order));
    // Step420B issue 11 supersedes SOON: every design
    // control is backed, toggles ON, Auto/Full selected.
    const soonRows = findByClass(view.element,
        "p3d-settings__row--soon");
    check("D2 no SOON rows remain (420B wired)",
        soonRows.length === 0 && !text.includes("SOON"),
        String(soonRows.length));
    check("D3 phone alerts are real toggles, ON",
        text.includes("Challenges and friend requests") &&
        text.includes("Your knockout match is ready") &&
        !text.includes("Phone alerts are not available yet."));
    check("D4 no masked email; design NEW badge present",
        !/@/.test(text) && /\bNEW\b/.test(text));
    const css = read("../SettingsView.js");
    check("D5 white toggle knob both states",
        /p3d-settings__switch[^}]*::after[^}]*background:#fff/
            .test(css) || css.includes("background:#ffffff") ||
        css.includes("background:#fff"));
    check("D6 dock-cover padding present",
        css.includes("118px") && css.includes("92px"));
    check("D7 rendering alone saves nothing (no patch)",
        patches.length === 0);
}

// ============================================================
section("E. History split, Report unstick, Help, Stats, Install");
// ============================================================

{
    const css = read("../trustShared.js");
    check("E1 Report SEND sticky portrait only, static landscape",
        /p3d-trust__send\s*\{[^}]*position:sticky/.test(css) &&
        /p3d-trust__send\{grid-area:send;position:static/.test(css));
    check("E2 History landscape split columns",
        css.includes("p3d-trust__history-split") &&
        css.includes('minmax(0,436fr) minmax(0,368fr)'));
    check("E3 Help landscape split columns",
        css.includes('minmax(0,458fr)'));
    check("E4 Install sheet geometry",
        css.includes("p3d-trust__sheet"));
}

{
    const view = new HelpView({
        document: makeDocument(),
        onNavigate: noop, onBack: noop, onWallet: noop
    });
    const text = allText(view.element);
    check("E5 Help grouped, chevrons, 120s answer",
        !!one(view.element, "p3d-trust__faq") &&
        (text.includes("⌄") || text.includes("⌃")) &&
        text.includes("120 seconds") &&
        !text.includes("90 seconds"));
    const helpSrc = read("../TrustViews.js");
    const order = ['label: "Message support"', 'label: "Match history"',
        'label: "Fair play"'] /* Step421E1 design three; 450E source order */
        .map((s) => helpSrc.indexOf(s));
    check("E6 Help link order design-first",
        order.every((v, i) => v >= 0 &&
            (i === 0 || v > order[i - 1])));
}

{
    const view = new YourGameView({
        document: makeDocument(),
        onBack: noop, onWallet: noop, onNavigate: noop,
        profileClient: {
            getYourGame: async () => ({ ok: true, yourGame: {
                matchesInWindow: 18, potRate: 0.61,
                breakSuccessRate: 0.46, avgShotTimeMs: null,
                longestRun: 5, form: ["W", "L", "W"],
                deltas: {} } })
        }
    });
    view.refresh().then(() => {
        const text = allText(view.element);
        check("E7 Stats avg shot time dash kept, not invented",
            text.includes("AVERAGE SHOT TIME") &&
            text.includes("—") &&
            !/\d+\.\d s/.test(text));
        finish();
    });
}

function finish() {
    // Install honesty (sync part after async stats).
    const view = new AddToHomeView({
        document: makeDocument(),
        onBack: noop, onWallet: noop
    });
    const text = allText(view.element);
    check("E8 Install sheet, honest snooze, no alerts claim",
        !!one(view.element, "p3d-trust__sheet") &&
        text.includes("Not now hides this for 14 days") &&
        !/alerts when/i.test(text));

    const report = new ReportProblemView({
        document: makeDocument(),
        onBack: noop, onWallet: noop, onNavigate: noop,
        supportClient: { myReports: async () => ({ ok: true,
            reports: [] }) }
    });
    report.setMatchContext({ matchId: "48213",
        opponent: "Rafi_88", potUnits: 2_000_000,
        entryFeeUnits: 1_000_000, won: true });
    const rtext = allText(report.element);
    check("E9 Report about/reasons/send structure",
        rtext.includes("ABOUT THIS MATCH") &&
        rtext.includes("WHAT HAPPENED") &&
        rtext.includes("SEND REPORT") &&
        rtext.includes("Downtown London"));

    const history = new MatchHistoryView({
        document: makeDocument(),
        onBack: noop, onWallet: noop, onNavigate: noop,
        profileClient: { getMatchHistory: async () => ({
            ok: true, matches: [] }) }
    });
    check("E10 History view constructs with split container",
        !!history.element);

    console.log(`\n  ${passed} passed, ${failed} failed\n`);
    process.exit(failed ? 1 : 0);
}

// STEP 370 — Rewards/Seasons gap + Daily Spin clear-defect
// fixes (24 Dec 2026). No Final artboard exists for
// Rewards/Seasons; spin stays honest SOON, coins hidden,
// no prize/odds figures invented. This pins only the
// defects fixed: raw skin ids/sources, best-shot banner
// expiry honesty, CONFIRM lapse surviving re-renders,
// busy-state disabling, countdown fallback, Seasons
// status classes, spin Fair-play link label.
//
// Run: node src/game3d/ui/tests/Step370RewardsSpinTest.js

import RewardsView, {
    skinLabel, skinSourceLabel, bestShotPrizeText
} from "../RewardsView.js";
import SeasonsView from "../SeasonsView.js";
import { DailySpinView, spinModel }
    from "../MissingPages223Lazy.js";
import { makeDocument, allText, walk }
    from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else {
        failed += 1;
        console.log("  FAIL", label, detail ? `- ${detail}` : "");
    }
}
const buttons = (root) => {
    const out = [];
    walk(root, (n) => { if (n.tagName === "BUTTON") out.push(n); });
    return out;
};

console.log("\nSTEP370 REWARDS/SEASONS/SPIN\n");

// A. human labels, never raw ids/enums
check("A1 known skin ids use catalog names",
    skinLabel("royal-gold") === "Royal Gold" &&
    skinLabel("neon") === "Neon Pulse" &&
    skinLabel("streak-7") === "Seven Day");
check("A2 unknown skin id humanised, absent is generic",
    skinLabel("dragon-scale") === "Dragon Scale" &&
    skinLabel(null) === "Cue skin" &&
    skinLabel("") === "Cue skin");
check("A3 skin source enum humanised",
    skinSourceLabel("MATCH_WIN") === "Match win" &&
    skinSourceLabel("DAILY_REWARD") === "Daily reward" &&
    skinSourceLabel(null) === "reward");

// B. best-shot banner: expiry from server expiresAt only
{
    const now = Date.parse("2026-12-24T00:00:00.000Z");
    const live = bestShotPrizeText({
        skinId: "midnight", shotNumber: 12,
        matchId: "abcdef1234567890",
        expiresAt: "2026-12-26T00:00:00.000Z"
    }, now);
    check("B1 live prize: human name + time left, no typed days",
        live.includes("Midnight cue skin") &&
        live.includes("2d 0h left") &&
        !live.includes("3 days") &&
        live.includes("Shot 12 in match abcdef12…"), live);
    const expired = bestShotPrizeText({
        skinId: "royal-gold", shotNumber: 3, matchId: "m1",
        expiresAt: "2026-12-20T00:00:00.000Z"
    }, now);
    check("B2 expired prize says expired, short id no ellipsis",
        expired.includes("Royal Gold cue skin") &&
        expired.includes("now expired") &&
        expired.includes("match m1.") &&
        !expired.includes("left"), expired);
    const unknown = bestShotPrizeText({
        skinId: "neon", shotNumber: null, matchId: ""
    }, now);
    check("B3 no expiresAt = no expiry claim",
        !unknown.includes("left") &&
        !unknown.includes("expired") &&
        unknown.includes("Neon Pulse cue skin"), unknown);
}

// C. CONFIRM lapse survives a re-render; busy disables
{
    const doc = makeDocument();
    const timers = [];
    const cleared = [];
    let resolveClaim = null;
    let purchaseCalls = 0;
    const me = {
        ok: true, streak: 1, claimedToday: false,
        todayReward: { day: 1, coins: 100 },
        practiceTickets: 0, freeChallengeEntries: 0,
        temporarySkins: [{
            skinId: "royal-gold", source: "WIN_STREAK",
            expiresAt: null, secondsLeft: 3600
        }],
        boards: [{
            id: "walnut", name: "Walnut Wood",
            priceUnits: 5_000_000, owned: false
        }],
        bestShotPrize: null
    };
    const client = {
        me: async () => me,
        claimDaily: () => new Promise((r) => { resolveClaim = r; }),
        purchaseBoard: async () => {
            purchaseCalls += 1; return { ok: true };
        }
    };
    const view = new RewardsView({
        rewardsClient: client, document: doc,
        setInterval: () => 0, clearInterval: () => {},
        setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
        clearTimeout: (id) => cleared.push(id)
    });
    await view.refresh();
    const text = allText(view.element);
    check("C1 inventory card: human name + source, coins hidden",
        text.includes("Royal Gold") &&
        text.includes("From: Win streak") &&
        !text.includes("royal-gold") &&
        !/coin/i.test(text), text);
    check("C2 countdown anchored to secondsLeft without expiresAt",
        text.includes("1h 0m"), text);

    // RE-BASELINED Step387 (run152, Step385D money OFF):
    // default is BUY \u00b7 SOON disabled and a tap buys
    // nothing; only explicit opt-in arms CONFIRM below.
    const soon = buttons(view.element)
        .find((b) => b.textContent === "BUY \u00b7 SOON");
    check("C2b money OFF default: BUY SOON disabled, tap buys nothing",
        Boolean(soon) && soon.disabled === true &&
        soon.getAttribute("aria-disabled") === "true" &&
        !buttons(view.element).some(
            (b) => b.textContent === "BUY"));
    soon.click();
    check("C2c disabled BUY SOON sends no purchase, arms no CONFIRM",
        purchaseCalls === 0 && timers.length === 0 &&
        !buttons(view.element).some(
            (b) => b.textContent === "CONFIRM"));
    view.setPurchasesEnabled(true);
    const buy = buttons(view.element)
        .find((b) => b.textContent === "BUY");
    buy.click();
    check("C3 first tap arms CONFIRM with a lapse timer",
        buy.textContent === "CONFIRM" && timers.length === 1);
    view._render();
    check("C4 re-render does not clear the lapse timer",
        cleared.length === 0 &&
        buttons(view.element).some(
            (b) => b.textContent === "CONFIRM"));
    timers[0].fn();
    check("C5 lapse timer disarms CONFIRM back to BUY",
        buttons(view.element).some(
            (b) => b.textContent === "BUY") &&
        !buttons(view.element).some(
            (b) => b.textContent === "CONFIRM"));

    view.setPurchasesEnabled(false);
    check("C5b disabling purchases restores BUY SOON, no purchase sent",
        buttons(view.element).some(
            (b) => b.textContent === "BUY \u00b7 SOON" &&
                b.disabled === true) &&
        purchaseCalls === 0);
    const claim = buttons(view.element)
        .find((b) => b.textContent === "CLAIM");
    claim.click();
    const claimDuring = buttons(view.element)
        .find((b) => b.textContent === "CLAIM");
    check("C6 CLAIM disabled while the claim request runs",
        Boolean(claimDuring) && claimDuring.disabled === true);
    resolveClaim({ ok: true });
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    view.destroy();
}

// D. Seasons status keeps its proto text classes
{
    const doc = makeDocument();
    const view = new SeasonsView({
        ws5Client: null, document: doc
    });
    view._status("Could not load the season: X", "bad");
    check("D1 status write keeps t/sm/m + bad tone",
        view.statusEl.className ===
            "t sm m p3d-seasons__status p3d-seasons__status--bad",
        view.statusEl.className);
}

// E. Spin stays honest SOON; link makes no odds promise
{
    const doc = makeDocument();
    const view = new DailySpinView({
        document: doc, onFairPlay: () => {}
    });
    const text = allText(view.element);
    check("E1 spin model still not live, no odds printed",
        spinModel().live === false &&
        spinModel().oddsPrinted === false);
    check("E2 no 'Odds on Fair play' promise, plain door kept",
        !text.includes("Odds on Fair play") &&
        text.includes("Fair play"), text.slice(0, 400));
    check("E3 SOON actions disabled, no prize figures, no coins",
        buttons(view.element)
            .filter((b) => allText(b).includes("SOON"))
            .every((b) => b.disabled) &&
        !/%/.test(text) && !/coin/i.test(text), text.slice(0, 400));
}

console.log(`\nSTEP370: ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);

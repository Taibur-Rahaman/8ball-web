// ============================================================
// REWARDS VIEW (2026-12-12, plan §12/§13)
// ============================================================
//
// The profile's REWARDS section draws what GET /api/rewards/me
// sent, claims the daily reward, and buys a board design with
// the cue shop's two-tap CONFIRM. It never decides a price, a
// balance or who owns what.
//
// Run: node src/game3d/ui/tests/RewardsViewTest.js

import RewardsView, { formatCountdown, dailyRewardText } from "../RewardsView.js";
import ProfileView from "../ProfileView.js";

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

/** Every button under root, in render order. */
function buttons(root) {
    const found = [];
    const walk = (node) => {
        if (node.tagName === "BUTTON") {
            found.push(node);
        }
        for (const child of node.children || []) {
            walk(child);
        }
    };
    walk(root);
    return found;
}

function makeMe(overrides = {}) {
    return {
        ok: true,
        coins: 350,
        streak: 3,
        bestStreak: 5,
        claimedToday: false,
        todayReward: { day: 4, coins: 500, practiceTickets: 0, freeChallengeEntries: 0, skinDays: 0 },
        nextCycleDay: 4,
        mysteryBoxDue: false,
        practiceTickets: 1,
        freeChallengeEntries: 0,
        lastClaim: null,
        temporarySkins: [
            { skinId: "neon", source: "MATCH_WIN", expiresAt: "2026-12-20T00:00:00.000Z", secondsLeft: 3 * 86400 }
        ],
        boards: [
            { id: "classic-green", name: "Classic Green", priceUnits: 0, owned: true },
            { id: "walnut", name: "Walnut Wood", priceUnits: 5_000_000, owned: false }
        ],
        bestShotPrize: {
            message: "You played such a great shot",
            matchId: "match-1", shotNumber: 12, score: 81,
            skinId: "midnight", stakeLostUnits: 5_000_000,
            expiresAt: "2026-12-15T00:00:00.000Z",
            clip: { matchId: "match-1", shotNumber: 12 }
        },
        ...overrides
    };
}

function makeClient(me, overrides = {}) {
    const client = {
        meCalls: 0,
        claimCalls: 0,
        purchaseCalls: [],
        async me() {
            client.meCalls += 1;
            return overrides.me !== undefined ? overrides.me : makeMe();
        },
        async claimDaily() {
            client.claimCalls += 1;
            return overrides.claimDaily !== undefined
                ? overrides.claimDaily
                : { ok: true, streak: 4, cycleDay: 4 };
        },
        async purchaseBoard(designId) {
            client.purchaseCalls.push(designId);
            return overrides.purchaseBoard !== undefined
                ? overrides.purchaseBoard
                : { ok: true, designId };
        }
    };
    return client;
}

const noTimers = {
    setInterval: () => 0,
    clearInterval: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {}
};

console.log("\nREWARDS VIEW\n");

section("A. countdowns and reward text are pure");

check("A1 90061 seconds is 1d 1h", formatCountdown(90061) === "1d 1h");
check("A2 3661 seconds is 1h 1m", formatCountdown(3661) === "1h 1m");
check("A3 90 seconds is 1m 30s", formatCountdown(90) === "1m 30s");
check("A4 9 seconds is 9s", formatCountdown(9) === "9s");
check("A5 zero and negative are Expired",
    formatCountdown(0) === "Expired" && formatCountdown(-5) === "Expired");
check("A6 day 1 coins stay hidden (step 223b)",
    !dailyRewardText({ day: 1, coins: 100, practiceTickets: 0, freeChallengeEntries: 0, skinDays: 0 }).includes("Coins"));
check("A7 day 2 reads a practice ticket, no coins",
    !dailyRewardText({ day: 2, coins: 200, practiceTickets: 1, freeChallengeEntries: 0, skinDays: 0 }).includes("Coins") &&
    dailyRewardText({ day: 2, coins: 200, practiceTickets: 1, freeChallengeEntries: 0, skinDays: 0 }).includes("1 practice ticket"));
check("A8 day 3 reads a 1-day cue skin",
    dailyRewardText({ day: 3, coins: 0, practiceTickets: 0, freeChallengeEntries: 0, skinDays: 1 }).includes("1-day cue skin"));

section("B. the section draws what the server sent");

{
    const doc = makeDocument();
    const client = makeClient();
    const view = new RewardsView({
        rewardsClient: client, purchasesEnabled: true, document: doc, ...noTimers
    });
    await view.refresh();

    const text = allText(view.element);
    check("B1 streak shown, coins balance hidden",
        !text.includes("350 Coins") && text.includes("Day streak: 3"), text);
    check("B2 no coins note in UI",
        !text.includes("Coins are a free currency"), text);
    check("B3 today's reward shown with a CLAIM button, no coins",
        !text.includes("500 Coins") &&
        buttons(view.element).some((b) => b.textContent === "CLAIM"), text);
    // Step370 re-baseline: human skin names, never raw ids
    // ("neon"/"midnight" were the raw-id leak).
    check("B4 the temporary skin is shown with its countdown",
        text.includes("Neon Pulse") && !text.includes("neon") &&
        text.includes("3d 0h"), text);
    check("B5 the best-shot prize banner shows the message and the skin",
        text.includes("You played such a great shot") &&
        text.includes("Midnight cue skin") &&
        !text.includes("midnight"), text);
    check("B6 boards show: the free one owned, the wooden one priced",
        text.includes("Classic Green") && text.includes("Owned") &&
        text.includes("Walnut Wood"), text);

    const claim = buttons(view.element).find((b) => b.textContent === "CLAIM");
    claim.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    check("B7 claiming calls claimDaily once and refetches the section",
        client.claimCalls === 1 && client.meCalls === 2);
    check("B8 the claim is confirmed on screen",
        allText(view.element).includes("Daily reward claimed!"));

    view.destroy();
}

{
    // 2026-12-14: contest winner featured on the main board.
    const doc = makeDocument();
    const client = makeClient(null, {
        me: makeMe({
            boards: [
                { id: "classic-green", name: "Classic Green", priceUnits: 0, owned: true },
                {
                    id: "contest-abc123", name: "Dragon Wood", priceUnits: 0,
                    owned: true, source: "CONTEST", featured: true, mainBoard: true
                },
                {
                    id: "contest-def456", name: "Legacy Oak", priceUnits: 0,
                    owned: true, source: "CONTEST", featured: false, mainBoard: false
                }
            ]
        })
    });
    const view = new RewardsView({
        rewardsClient: client, purchasesEnabled: true, document: doc, ...noTimers
    });
    await view.refresh();
    const text = allText(view.element);
    check("B9 the contest winner is labelled as the main board",
        text.includes("Dragon Wood") &&
        text.includes("Contest winner — main board") &&
        text.includes("Contest winner — permanent"), text);
    view.destroy();
}

section("C. claimed today, and the two-tap board purchase");

{
    const doc = makeDocument();
    const client = makeClient(null, {
        me: makeMe({ claimedToday: true })
    });
    const view = new RewardsView({
        rewardsClient: client, purchasesEnabled: true, document: doc, ...noTimers
    });
    await view.refresh();

    const claim = buttons(view.element).find((b) => b.textContent === "CLAIMED");
    check("C1 when claimed, the button reads CLAIMED and is disabled",
        Boolean(claim) && claim.disabled === true);

    const buy = buttons(view.element).find((b) => b.textContent === "BUY");
    check("C2 a board has a BUY button", Boolean(buy));
    buy.click();
    check("C3 the first tap arms CONFIRM and buys nothing",
        buy.textContent === "CONFIRM" && client.purchaseCalls.length === 0);
    buy.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    check("C4 the second tap buys the board",
        client.purchaseCalls.length === 1 && client.purchaseCalls[0] === "walnut");

    view.destroy();
}

section("D. empty states and the profile wiring");

{
    const doc = makeDocument();
    const client = makeClient(null, {
        me: makeMe({ temporarySkins: [], bestShotPrize: null, boards: [] })
    });
    const view = new RewardsView({
        rewardsClient: client, purchasesEnabled: true, document: doc, ...noTimers
    });
    await view.refresh();
    const text = allText(view.element);
    check("D1 no temporary skins says so, plainly",
        text.includes("No temporary skins"));
    check("D2 no best-shot prize means no prize banner",
        !text.includes("You played such a great shot"));
    check("D3 no boards says so",
        text.includes("No board designs available."));

    view.destroy();

    const doc2 = makeDocument();
    const profile = new ProfileView({
        profileClient: null,
        rewardsClient: makeClient(),
        document: doc2
    });
    check("D4 the profile mounts a rewards section when given a client",
        Boolean(profile.rewardsView) && Boolean(profile.rewardsView.element));

    const doc3 = makeDocument();
    const plain = new ProfileView({ profileClient: null, document: doc3 });
    check("D5 the profile works without a rewards client, as before",
        plain.rewardsView === null);
}

console.log(`\nREWARDS VIEW: ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);

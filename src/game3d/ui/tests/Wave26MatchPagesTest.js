// ============================================================
// WAVE 26 GROUP 4 - match HUD pages B4/B5/B18-B22
// ============================================================
//
//   A  Result B5: Win/Lose/Share tabs, amount show/hide
//      switch synced with the card model, settlement rows,
//      pending card carries no figures and no share.
//   B  Coach B18: lesson panes + drills pane, honest
//      no-score state, passed header from the real feed.
//   C  Replays B19: honest empty, timeline markers seek,
//      speed segmented sets the 3D speed.
//   D  Invite B20: real link/stats, no reward promised.
//   E  Admin B22: fee example, AI cap round-trip through
//      the band rules, deposits/payouts disabled OFF.
//   F  Spectate/reconnect surfaces carry px + no money.
//
// Run: node src/game3d/ui/tests/Wave26MatchPagesTest.js

import MatchResultView from "../MatchResultView.js";
import CoachDrillsView from "../CoachDrillsView.js";
import ReplaysView from "../ReplaysView.js";
import AffiliateView from "../AffiliateView.js";
import SpectatorResultView from "../SpectatorResultView.js";
import LiveMatchCard from "../LiveMatchCard.js";
import ProtoAdminView, {
    aiCapPercent, bandsWithAiCap, feeExample
} from "../ProtoAdminView.js";
import { buildWinningCardModel } from "../winningCard.js";

import { makeDocument, allText } from
    "./ProgressionUiTestSupport.js";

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
function findAll(root, pred, out = []) {
    if (!root || typeof root !== "object") {
        return out;
    }
    if (pred(root)) {
        out.push(root);
    }
    for (const child of root.children || []) {
        findAll(child, pred, out);
    }
    return out;
}
const byClass = (root, token) => findAll(root, (n) =>
    String(n.className || "").split(/\s+/).includes(token));
const buttonNamed = (root, text) => findAll(root, (n) =>
    n.tagName === "BUTTON" &&
    String(n.textContent).includes(text))[0];

console.log("\nWAVE 26 MATCH PAGES (GROUP 4)\n");

const ME = "me-1";
function side(id, username) {
    return {
        id, username, rating: 1372, ratingBefore: 1356,
        ratingDelta: 16, xp: 482, xpAwarded: 132, level: 4,
        progression: { xp: 482, level: 4, intoLevel: 82,
            levelSpan: 200, progress: 0.41, xpToNext: 118 },
        wins: 19, losses: 7, currentStreak: 4
    };
}
function settled(winnerId, over = {}) {
    return {
        matchId: "m-1", winnerId, settled: true,
        status: "SETTLED", totalPot: 20_000_000,
        winnerStake: 10_000_000, loserStake: 10_000_000,
        winnerPayout: 18_000_000, platformFee: 2_000_000,
        progression: {
            matchId: "m-1",
            winner: side(winnerId,
                winnerId === ME ? "MyPlayer" : "PlayerTwo"),
            loser: side(winnerId === ME ? "op-2" : ME,
                winnerId === ME ? "PlayerTwo" : "MyPlayer")
        },
        ...over
    };
}

// ============================================================
section("A. result B5 tabs + amount show/hide");
// ============================================================
{
    const view = new MatchResultView({
        authClient: { userId: ME }, document: makeDocument()
    });
    view.show(settled(ME));
    const text = allText(view.element);
    check("A1 root is px scoped",
        view.element.className.includes("px"));
    check("A2 Win card + Share card tabs",
        text.includes("Win card") &&
        text.includes("Share card") &&
        !text.includes("Lose card"));
    // RE-BASELINED Step357b: YOU GET card with exact
    // server arithmetic - pot 20.00 (2x10.00), fee -2.00,
    // entry -10.00, payout 18.00, up +8.00.
    check("A3 settlement rows carry server figures",
        text.includes("YOU GET") &&
        text.includes("18.00 USDT") &&
        text.includes("Pot, two entries of 10.00") &&
        text.includes("20.00") &&
        text.includes("Fee, 10%") && text.includes("-2.00") &&
        text.includes("Your entry") &&
        text.includes("-10.00") &&
        text.includes("+8.00 USDT"));
    check("A4 share preview shows the won amount",
        view.shareAmountEl.textContent.includes("18"));
    view.showAmountSwitch.click();
    check("A5 amount switch hides preview + card amount",
        view.shareAmountEl.textContent === "Won the table" &&
        view.hideAmountInput.checked === true &&
        (await view._cardModel()).amountUnits === null);
    view.showAmountSwitch.click();
    check("A6 amount switch back on",
        view.shareAmountEl.textContent.includes("18") &&
        view.hideAmountInput.checked === false);
    view.showNameSwitch.click();
    check("A7 name switch hides name on preview + model",
        view.shareNameEl.textContent === "Winner" &&
        (await view._cardModel()).winnerName === "Winner");
    check("A8 share tab selects",
        view._selectTab(1) === true &&
        view.sharePaneEl.className.includes("on"));

    const lose = new MatchResultView({
        authClient: { userId: ME }, document: makeDocument()
    });
    lose.show(settled("op-2"));
    const loseText = allText(lose.element);
    check("A9 loser gets Lose card, share tab disabled",
        loseText.includes("Lose card") &&
        lose.tabButtons[1].disabled === true &&
        lose._selectTab(1) === false);
    check("A10 loser amount line is the signed stake",
        lose.amountEl.textContent.startsWith("-"));

    const pending = new MatchResultView({
        authClient: { userId: ME }, document: makeDocument()
    });
    pending.show({ matchId: "m-2", winnerId: ME,
        settled: false, settlementPending: true });
    const pendingText = allText(pending.element);
    check("A11 pending: no figures, no share",
        pendingText.includes("SETTLEMENT PENDING") &&
        !pendingText.includes("Winner gets") &&
        pending.tabButtons[1].disabled === true);
}

// ============================================================
section("B. coach B18 lessons + drills");
// ============================================================
{
    const view = new CoachDrillsView({
        ws5Client: {
            async getDrills() {
                return { ok: true, drills: [
                    { kind: "long-pot",
                        description: "Long pots only.",
                        durationMs: 120000, passScore: 60,
                        passRewardCoins: 50 },
                    { kind: "break",
                        description: "Break the rack.",
                        durationMs: 120000, passScore: 60,
                        passRewardCoins: 50 }
                ] };
            },
            async getDrillFeed() {
                return { ok: true, feed: [
                    { kind: "long-pot", score: 75,
                        passed: true }
                ] };
            },
            async getMyReplays() {
                return { ok: true, replays: [] };
            }
        },
        document: makeDocument()
    });
    await view.load();
    const text = allText(view.element);
    check("B1 root is px scoped",
        view.element.className.includes("px"));
    check("B2 cut + bank lessons present",
        text.includes("Ghost ball: aim here") &&
        text.includes("Bank point") &&
        text.includes("Drill for this lesson"));
    check("B3 drills header counts real passes",
        text.includes("1 of 2 drills passed"));
    check("B4 unscored drill is honest",
        text.includes("No score yet"));
    check("B5 best score shown from feed",
        text.includes("Your best: 75 / 100"));
    view._selectPane("drills");
    check("B6 drills pane selects",
        view._panes.drills.className.includes("on") &&
        !view._panes.cut.className.includes("on"));
}

// ============================================================
section("C. replays B19 timeline + speed");
// ============================================================
{
    const empty = new ReplaysView({
        ws5Client: { async getMyReplays() {
            return { ok: true, replays: [] };
        } },
        document: makeDocument()
    });
    await empty.refresh();
    check("C1 honest empty state",
        allText(empty.element).includes("No replays yet") &&
        empty.element.className.includes("px"));

    const view = new ReplaysView({
        ws5Client: { async getMyReplays() {
            return { ok: true, replays: [] };
        } },
        document: makeDocument()
    });
    view.replay = {
        matchId: "m-9",
        players: [{ userId: "u1", username: "A" },
            { userId: "u2", username: "B" }],
        shots: [
            { n: 1, userId: "u1", potted: [], foul: false },
            { n: 2, userId: "u2", potted: [3], foul: false },
            { n: 3, userId: "u1", potted: [], foul: true }
        ]
    };
    view.state = "ready";
    view.currentShot = 0;
    view._render();
    const markers = byClass(view.element,
        "p3d-replays__marker");
    check("C2 one timeline marker per shot",
        markers.length === 3);
    markers[2].click();
    check("C3 marker seeks to its shot",
        view.currentShot === 2);
    check("C4 speed set needs a session",
        view.setSpeed3D(0.5).ok === false);
    view.play3d = { speed: 1, playing: false,
        mode: "match", lastNow: 0 };
    check("C5 speed segmented sets 3D speed",
        view.setSpeed3D(0.25).ok === true &&
        view.play3d.speed === 0.25 &&
        view.setSpeed3D(3).ok === false);
}

// ============================================================
section("D. invite B20 honest copy");
// ============================================================
{
    const view = new AffiliateView({
        affiliateClient: { async getStats() {
            return {
                ok: true, code: "ABC234",
                invitePath: "/?ref=ABC234",
                invitesJoined: 2, activeReferred: 1,
                totalsByKind: {
                    signup: { count: 2, amountUnits: 0 },
                    wager: { count: 3, amountUnits: 0 }
                },
                referred: [{ name: "Rah***man",
                    hasPlayed: true }]
            };
        } },
        document: makeDocument(),
        origin: "https://example.test"
    });
    await view.load();
    const text = allText(view.element);
    check("D1 root px + link box + how it works",
        view.element.className.includes("px") &&
        text.includes("Your invite link") &&
        text.includes("How it works"));
    check("D2 no reward promised",
        text.includes("nothing is earned from invites") &&
        !text.includes("500 coins") &&
        !text.includes("Claim"));
    check("D3 referral status from real data",
        text.includes("Rah***man") &&
        text.includes("Played a match"));

    const none = new AffiliateView({
        affiliateClient: { async getStats() {
            return { ok: true, code: "ABC234",
                invitePath: "/?ref=ABC234", referred: [] };
        } },
        document: makeDocument(), origin: ""
    });
    await none.load();
    check("D4 honest empty referrals",
        allText(none.element).includes("No referrals yet"));
}

// ============================================================
section("E. admin B22");
// ============================================================
{
    check("E1 fee example at 10%",
        feeExample(10).includes("18 USDT"));
    const bands = {
        PRACTICE: { min: 0.4, max: 0.5 },
        BRONZE: { min: 0.3, max: 0.4 },
        SILVER: { min: 0.25, max: 0.35 },
        GOLD: { min: 0.15, max: 0.25 },
        DIAMOND: { min: 0.1, max: 0.2 }
    };
    check("E2 default bands cap at 90%",
        aiCapPercent(bands) === 90);
    const capped = bandsWithAiCap(bands, 85);
    check("E3 cap round-trips through band rules",
        capped !== null && aiCapPercent(capped) === 85 &&
        capped.DIAMOND.min === 0.15 &&
        capped.DIAMOND.max > capped.DIAMOND.min);
    check("E4 inverting cap refused",
        bandsWithAiCap(bands, 50) === null &&
        bandsWithAiCap(bands, 100) === null &&
        bandsWithAiCap(null, 90) === null);

    const saved = [];
    const view = new ProtoAdminView({
        adminClient: {
            async getConfig() {
                return { ok: true, config: {
                    platformFeeBps: 1000,
                    aiWinTargetBands: bands
                } };
            },
            async getOverview() {
                return { ok: true,
                    players: { online: 7 },
                    matches: { live: 2, finished24h: 9 },
                    fees: { settled: 4 } };
            },
            async getAudit() {
                return { ok: true, audit: [] };
            },
            async putConfig(change) {
                saved.push(change);
                return { ok: true, config: {
                    platformFeeBps:
                        change.platformFeeBps ?? 1000,
                    aiWinTargetBands:
                        change.aiWinTargetBands || bands
                } };
            }
        },
        document: makeDocument()
    });
    await view.load();
    const text = allText(view.element);
    check("E5 tiles + fee + cap from the API",
        text.includes("Online now") &&
        text.includes("Platform fee") &&
        text.includes("AI win-target cap") &&
        text.includes("90%"));
    const switches = byClass(view.element, "sw");
    check("E6 deposits/payouts switches disabled OFF",
        switches.length >= 3 &&
        switches.every((s) => s.disabled === true &&
            !s.className.includes("on")));
    view.feeSlider.value = "12";
    buttonNamed(view.element, "Save fee").click();
    await new Promise((r) => setTimeout(r, 0));
    check("E7 fee saves as basis points",
        saved.length === 1 &&
        saved[0].platformFeeBps === 1200);
    check("E8 change log honest empty",
        text.includes("No config changes recorded yet"));
}

// ============================================================
section("F. spectate + reconnect surfaces");
// ============================================================
{
    const spec = new SpectatorResultView({
        document: makeDocument(), onClose() {}
    });
    spec.show({
        winnerUsername: "RahimRocks42",
        seats: [{ username: "RahimRocks42" },
            { username: "KarimTheGreat" }]
    });
    const text = allText(spec.element);
    check("F1 spectator result px, masked, no money",
        spec.element.className.includes("px") &&
        !text.includes("RahimRocks42") &&
        !text.includes("USDT"));

    const card = new LiveMatchCard({
        doc: makeDocument(),
        now: () => 1_000_000,
        ticker: { every: () => () => {} },
        onRejoin() {}, onExpire() {}
    });
    card.show({
        matchId: "m-1", opponentUsername: "Rahim",
        reconnectDeadline:
            new Date(1_000_000 + 90_000).toISOString(),
        reconnectWindowMs: 120_000, serverNow: 1_000_000
    });
    check("F2 live match card px + countdown",
        card.element.className.includes("px") &&
        card.clockEl.textContent === "1:30");
    card.hide();
}

// Winning card model unchanged by default.
{
    const model = buildWinningCardModel(settled(ME), {});
    check("G1 winning card model defaults intact",
        model !== null && model.winnerName === "MyPlayer" &&
        model.amountUnits !== null);
}

console.log(`\nWave26MatchPages: ${passed} passed, ` +
    `${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);

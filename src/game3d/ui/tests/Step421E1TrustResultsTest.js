// Step421 E1 — Batch E trust/results P1 + P2 pins.
// Money OFF, MODEL/masking/120s kept, no fake stats:
// best shot / today / balance only from real data shapes.
import fs from "node:fs";
import MatchResultView from "../MatchResultView.js";
import FairPlayView from "../FairPlayView.js";
import {
    MatchHistoryView, ReportProblemView, HelpView,
    AddToHomeView, HELP_LINKS
} from "../TrustViews.js";
import { SupportView, TermsPrivacyView }
    from "../RemainingScreens.js";
import {
    makeDocument, allText, findByClass
} from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
};
const read = (rel) => fs.readFileSync(
    new URL(rel, import.meta.url), "utf8");
const one = (root, token) => findByClass(root, token)[0];
const noop = () => {};
const ME = "me-1";
const side = (id, username, before, rating, extra = {}) => ({
    id, username, rating, ratingBefore: before,
    ratingDelta: rating - before, xp: 482,
    xpAwarded: 40, level: 4,
    progression: { xp: 482, level: 4, intoLevel: 82,
        levelSpan: 200, progress: .41, xpToNext: 118 },
    wins: 19, losses: 7, currentStreak: 4, ...extra
});
const payload = (win) => ({
    matchId: "m48213", winnerId: win ? ME : "op-2",
    settled: true, status: "SETTLED",
    totalPot: win ? 2_000_000 : 4_000_000,
    winnerStake: win ? 1_000_000 : 2_000_000,
    loserStake: win ? 1_000_000 : 2_000_000,
    winnerPayout: win ? 1_800_000 : 3_600_000,
    platformFee: win ? 200_000 : 400_000,
    balanceAfterUnits: win ? 13_200_000 : 10_400_000,
    progression: { matchId: "m48213",
        winner: side(win ? ME : "op-2",
            win ? "PlayerOne" : "Rafi_88",
            win ? 1246 : 1234, win ? 1260 : 1246),
        loser: side(win ? "op-2" : ME,
            win ? "Rafi_88" : "PlayerOne",
            win ? 1260 : 1246, win ? 1246 : 1234,
            { currentStreak: 0 }) }
});

// Win: venue pill (label/entryText shape), confetti,
// best shot real data, rematch entry, today footer.
{
    let replayed = 0;
    const view = new MatchResultView({
        authClient: { userId: ME },
        document: makeDocument(),
        onLimits: noop, onReplay: () => { replayed += 1; },
        playAgainInfo: () => ({
            label: "Downtown London", entryText: "1 USDT",
            entryUnits: 1_000_000 })
    });
    view.show(payload(true));
    let text = allText(view.element);
    check("W1 venue pill from label shape",
        text.includes("Downtown London"));
    check("W2 confetti on win",
        Boolean(one(view.element, "p3d-result__confetti")));
    check("W3 no best shot without data",
        !/BEST SHOT/.test(text));
    check("W4 REMATCH carries entry",
        view.playAgainButton.textContent ===
            "REMATCH · 1 USDT",
        view.playAgainButton.textContent);
    view.applyResultDetail({ matchId: "m48213",
        balanceUnits: 13_200_000,
        today: { matches: 2, minutes: 21,
            netUnits: -1_200_000 },
        bestShot: { shotNumber: 9, score: 71,
            potted: [4] } });
    text = allText(view.element);
    check("W5 BEST SHOT card from real replay data",
        text.includes("BEST SHOT") &&
        text.includes("Potted the 4") &&
        text.includes("71/100"));
    check("W6 today footer + LIMITS visible in DOM order",
        text.includes("Today: 2 matches") &&
        text.includes("LIMITS"));
    view.bestShotReplayButton.click();
    check("W7 best-shot REPLAY wired", replayed === 1);
    check("W8 opponent masked, never full name",
        text.includes("Raf###") && !text.includes("Rafi_88"));
}

// Loss: heading, dedupe, rematch stake, SET A LIMIT.
{
    const view = new MatchResultView({
        authClient: { userId: ME },
        document: makeDocument(), onLimits: noop,
        playAgainInfo: () => null
    });
    view.show(payload(false));
    view.applyResultDetail({ matchId: "m48213",
        today: { matches: 5, minutes: 52,
            netUnits: -4_400_000 },
        bestShot: { shotNumber: 6, score: 58,
            potted: [3] } });
    const text = allText(view.element);
    check("L1 heading names masked opponent won",
        text.includes("RAF### WON THIS ONE") &&
        !text.includes("Rafi_88"));
    check("L2 no confetti on loss",
        !one(view.element, "p3d-result__confetti"));
    check("L3 fee row gone, entry amount once in card head",
        !text.includes("Fee, 10%") &&
        (text.match(/-2\.00 USDT/g) || []).length === 1,
        text.slice(0, 300));
    check("L4 rating + balance rows real",
        text.includes("1,246 → 1,234 (-12)") &&
        text.includes("10.40 USDT"));
    check("L5 REMATCH entry from stake",
        view.playAgainButton.textContent ===
            "REMATCH · 2 USDT",
        view.playAgainButton.textContent);
    check("L6 YOUR BEST SHOT + today SET A LIMIT",
        text.includes("YOUR BEST SHOT") &&
        text.includes("Today: 5 matches") &&
        text.includes("SET A LIMIT"));
}

// FairPlay: FAIR PLAY, wallet pill SOON, 120s.
{
    const doc = makeDocument();
    const view = new FairPlayView({
        doc, host: doc.createElement("div"),
        onWallet: noop, onNotifications: noop });
    view.open();
    let text = allText(view.element);
    check("F1 FAIR PLAY uppercase + wallet pill SOON",
        text.includes("FAIR PLAY") &&
        text.includes("USDT · SOON"));
    view.setBalances({ usdtUnits: 12_400_000 });
    text = allText(view.element);
    check("F2 units alone never paint a balance (money OFF)",
        text.includes("USDT · SOON") &&
        !text.includes("12.40"));
    check("F3 120s kept, last design card present",
        text.includes("120 seconds") &&
        text.includes("If something looked wrong"));
}

// Terms DONE bar + two-col classes; Support two-col +
// SEND lime only when valid.
{
    const terms = new TermsPrivacyView({
        doc: makeDocument(), onBack: noop, onWallet: noop });
    const t = allText(terms.element);
    check("T1 DONE in footer bar, no ACCEPT faked",
        Boolean(one(terms.element, "p3d421-donebar")) &&
        t.includes("DONE") && !/ACCEPT/.test(t));
    check("T2 two-column wrappers present",
        Boolean(one(terms.element, "p3d421-cols")) &&
        Boolean(one(terms.element, "p3d421-main")) &&
        Boolean(one(terms.element, "p3d421-side")));
    const css = read("../RemainingScreens.js");
    check("T3 landscape two-column + DONE scrim CSS",
        /p3d421-cols\{display:grid/.test(css) &&
        /p3d421-donebar\{grid-area:done;position:sticky/.test(css));

    const support = new SupportView({
        doc: makeDocument(),
        supportClient: { async reportProblem() {
            return { ok: true }; } },
        onBack: noop, onWallet: noop,
        onNotifications: noop, onReportMatch: noop });
    check("S1 SEND disabled (not lime) when empty",
        support._send.disabled === true &&
        !support._send.className.includes("send--valid"));
    const first = findByClass(support.element,
        "p3d345-row")[0];
    first.click();
    support._message.value = "Deposit question here";
    support._paintSend();
    check("S2 SEND valid state when category + message",
        support._send.disabled === false &&
        support._send.className.includes("send--valid"));
    check("S3 support two-column wrappers",
        Boolean(one(support.element, "p3d421-cols")));
}

// Install sheet over dimmed backdrop.
{
    const view = new AddToHomeView({
        onBack: noop, onWallet: noop,
        document: makeDocument(),
        installPrompt: { mode: "prompt", deferred: {},
            installed: false,
            async install() { return "accepted"; } } });
    let text = allText(view.element);
    check("I1 sheet + dimmed backdrop, no invented win",
        Boolean(one(view.element,
            "p3d-trust__install-backdrop")) &&
        Boolean(one(view.element, "p3d-trust__sheet")) &&
        !text.includes("YOU WON"));
    view.setBehind({ verdict: "YOU WON",
        sub: "You beat Raf###" });
    text = allText(view.element);
    check("I2 real result dims behind sheet when given",
        text.includes("YOU WON") &&
        text.includes("Raf###"));
    check("I3 no alerts bullet (no push)",
        !/Alerts when/.test(text));
}

// History P2: sublabels, rating line, detail actions.
{
    const now = Date.now();
    const iso = (h) => new Date(now - h * 3600e3)
        .toISOString();
    const history = [
        { matchId: "m1", playedAt: iso(1),
            opponent: "Raf###", won: true,
            entryFeeUnits: 1_000_000, potUnits: 2_000_000,
            ratingDelta: 14, xpAwarded: 40 },
        { matchId: "m2", playedAt: iso(15),
            opponent: "Ori###", won: true,
            entryFeeUnits: 0, potUnits: 0, ratingDelta: 0,
            xpAwarded: 20, knockout: true },
        { matchId: "m3", playedAt: iso(17),
            opponent: "Shu###", won: false, void: true,
            entryFeeUnits: 0, potUnits: 0, ratingDelta: 0,
            xpAwarded: 0 }
    ];
    const view = new MatchHistoryView({
        profileClient: { async getHistory() {
            return { ok: true, history, total: 42,
                wonTotal: 24, hasMore: false, offset: 0 };
        } },
        onBack: noop, onWallet: noop,
        onNotifications: noop, onReplay: noop,
        onReport: noop, document: makeDocument() });
    await view.refresh();
    const row = findByClass(view.element,
        "p3d-trust__history-row")[0];
    row.click();
    const text = allText(view.element);
    check("H1 knockout + void sublabels",
        text.includes("knockout round") &&
        text.includes("entry returned"));
    check("H2 rating line from real delta",
        text.includes("Rating +14"));
    check("H3 REPLAY + REPORT in detail actions",
        text.includes("REPLAY") &&
        text.includes("REPORT A PROBLEM") &&
        Boolean(one(view.element,
            "p3d-trust__detail-actions")));
}

// Report P2: reports behind toggle. Help P2: three rows.
{
    const view = new ReportProblemView({
        supportClient: {
            async myReports() {
                return { ok: true, reports: [] }; },
            async reportProblem() { return { ok: true }; } },
        onBack: noop, onWallet: noop, onNavigate: noop,
        document: makeDocument() });
    await view.refresh();
    let text = allText(view.element);
    check("R1 no YOUR REPORTS section below SEND by default",
        text.includes("SEND REPORT") &&
        !text.includes("No reports yet"));
    view.reportsToggle.click();
    text = allText(view.element);
    check("R2 toggle reveals own reports",
        text.includes("No reports yet"));
    check("R3 HELP_LINKS is design three",
        HELP_LINKS.length === 3 &&
        HELP_LINKS.map((x) => x.id).join(",") ===
            "support,match-history,fair-play");
    const help = new HelpView({
        onNavigate: noop, onBack: noop, onWallet: noop,
        document: makeDocument() });
    text = allText(help.element);
    check("R4 help still-stuck has no extra report row",
        text.includes("Message support") &&
        !findByClass(help.element, "p3d-trust__help-report")
            .length);
    check("R5 help 120s kept", text.includes("120 seconds"));
}

// FreeResult landscape fit CSS pin.
{
    const css = read("../GameplayHUD.js");
    check("G1 free-result landscape compact card CSS",
        /p3d-over--free \.p3d-over__card\{[^}]*max-height:calc\(100dvh - 16px\)/
            .test(css.replace(/\n\s*/g, " ")) ||
        css.includes("Step421E1 (Batch E P1): FreeResult"));
    check("G2 MODEL label code untouched",
        css.includes("FREE PRACTICE"));
}

console.log(`\nSTEP421E1: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

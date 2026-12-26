// Step353 batch 3: Play-flow (audit B). Ranks badge/week,
// Incoming pinned CTA, Waiting dedicated page, NewChallenge
// who-picker, Knockouts carousel, Search/Vs, Challenges
// density, Bracket diet, Lounge hero/chips, money 2-dec.
// Geometry measured in step353-qa-batch3 (before/after).
// Deliberate kept: money OFF, masking, preset chat, FIFO
// no rating claim, server prize pool (no invented
// winner-gets), tier values 1/5/25/100 unchanged.
// Run: node src/game3d/ui/tests/Step353Batch3PlayflowTest.js
import { readFileSync } from "node:fs";
import { formatUsdt } from "../../../shared/money.js";
import { waitingModel, incomingModel }
    from "../MissingPages223.js";
import { countdownText, timeLeftText }
    from "../ChallengesBoard.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`); }
}
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
console.log("\nSTEP 353 BATCH 3 PLAY-FLOW\n");

// A. Money two decimals opt-in, default unchanged.
check("A1 fixed2 1.80 / 12.40 / 1.00",
    formatUsdt(1_800_000, { fixed2: true }) === "1.80 USDT" &&
    formatUsdt(12_400_000, { fixed2: true }) === "12.40 USDT" &&
    formatUsdt(1_000_000, { fixed2: true }) === "1.00 USDT");
check("A2 default trim unchanged (read-back callers)",
    formatUsdt(2_000_000) === "2 USDT" &&
    formatUsdt(2_500_000) === "2.5 USDT");

// B. Ranks badge overlap + week compaction.
{
    const r = read("../LeaderboardView.js");
    check("B1 row avatar no level badge, single letter",
        r.includes("sizeEm, null") &&
        r.includes(".p3d-board__ava .lv{display:none}"));
    check("B2 week grid three columns (points right edge)",
        r.includes("grid-template-columns:30px minmax(0,1fr) 54px"));
    check("B3 week card triple Monday line removed",
        !r.includes('"Resets in"') &&
        r.includes("week card compaction"));
    check("B4 weekEnd ISO datetime parses",
        r.includes("/T/.test(league.weekEnd)"));
}

// C. Countdown mm:ss.
{
    const at = new Date(Date.now() + 521_000).toISOString();
    check("C1 countdown 08:41 shape",
        /^08:4\d$/.test(countdownText(at)));
    check("C2 expiry mm:ss left, not 251m",
        /^(\d{2}:\d{2}|\d+:\d{2}:\d{2}) left$/.test(
            timeLeftText(new Date(
                Date.now() + 252 * 60_000).toISOString())));
}

// D. Incoming pinned CTA + trust lines.
{
    const m = read("../MissingPages223.js");
    const css = read("../missingPages223Shared.js");
    check("D1 countdown single line + left-to-answer below",
        m.includes('"mp-count-sub"') &&
        !m.includes("left to answer`"));
    check("D2 trust check-lines, balance only when known",
        m.includes("mp-trust-line") &&
        m.includes("Your balance is"));
    check("D3 CTA sticky, DECLINE 116 / ACCEPT 232 ratio",
        css.includes(".mp-incoming-actions{position:sticky") &&
        css.includes("flex:116 1 0") &&
        css.includes("flex:232 1 0"));
    const model = incomingModel({ entryFeeUnits: 1_000_000,
        size: 2, creatorUsername: "Rafi_88",
        expiresAt: new Date(Date.now() + 521_000).toISOString() });
    check("D4 incoming model money/countdown real",
        model.winnerUnits === 1_800_000 &&
        /^08:4\d$/.test(model.countdown));
}

// E. Waiting dedicated page, honest notifications.
{
    const m = read("../MissingPages223.js");
    const main = read("../../main3d.js");
    const model = waitingModel({ entryFeeUnits: 1_000_000,
        size: 2, isPrivate: true, invitedUsername: "Rafi_88",
        canCancel: true,
        expiresAt: new Date(Date.now() + 521_000).toISOString() });
    check("E1 waiting model held/win/cancel label",
        model.who === "Rafi_88" &&
        model.winnerUnits === 1_800_000 &&
        model.cancelLabel === "CANCEL AND GET 1 USDT BACK");
    // Step421P0 re-baseline: TURN ON now requests the
    // real browser permission; copy stays honest that
    // push is not open yet (no fake hear-back promise).
    check("E2 TURN ON real permission, honest push line",
        m.includes('"TURN ON"') &&
        m.includes("api.requestPermission()") &&
        m.includes("Push is not ") &&
        !m.includes("Hear back when the app is closed"));
    check("E3 wired view + board Open + existing cancel",
        main.includes("VIEW.CHALLENGE_SENT") &&
        main.includes("onOpenWaiting") &&
        read("../ChallengesBoard.js").includes("onOpenWaiting"));
    check("E4 open challenge never claims notified",
        m.includes("Open on the board"));
}

// F. NewChallenge who-picker, tiers unchanged.
{
    const s = read("../ProtoPopupScreens.js");
    // Step427A subheading sweep removed the "1 · Who" label.
    check("F1 WHO friend/anyone + real friends/search, no step label",
        !s.includes('"1 · Who"') &&
        s.includes("clients.friends.search") &&
        s.includes('"challenge-create": () => this._fetchFriends()'));
    check("F2 entry tiers stay 1/5/25/100 (Sir decision)",
        s.includes('["Bronze", "crestB", 1]') &&
        s.includes('["Diamond", "crestD", 100]') &&
        s.includes("money-tier"));
    check("F3 SEND HOLD + held/pot/fee/winner fixed2",
        s.includes("SEND · HOLD") &&
        s.includes('"Held from you now"'));
}

// G. Knockouts carousel + MY BRACKET, server prize pool.
{
    const k = read("../TournamentLobbyView.js");
    check("G1 carousel peek + arrows/progress dots",
        k.includes("b328-ko__peek") &&
        k.includes("b328-ko__dots"));
    // Step420D issue 15: WINNER GETS is server-computed
    // (winnerGetsUnits, net of fee); PRIZE POOL remains
    // the fallback when the server sends no figure.
    check("G2 MY BRACKET pill, server winner-gets + pool fallback",
        k.includes("MY BRACKET") &&
        k.includes("PRIZE POOL") &&
        k.includes("WINNER GETS") &&
        k.includes("winnerGetsUnits"));
}

// H. Search/Vs geometry, preset hello, BREAKING IN, FIFO.
{
    const v = read("../ProtoVenues.js");
    check("H1 search radar hero + same-for-both card",
        v.includes("p3d-mm-radar") &&
        v.includes("SAME FOR BOTH PLAYERS"));
    check("H2 vs stacked cards, preset hello, breaking in",
        v.includes("p3d-mm-player") &&
        v.includes("SAY HELLO · PRESET MESSAGES ONLY") &&
        v.includes("BREAKING IN"));
    check("H3 no rating-range / matched-within claim",
        !v.includes("MATCHED WITHIN") &&
        v.includes("Rating plays no part"));
    check("H4 vs cancel hidden when found",
        v.includes("this.found && !this._statusOverride"));
}

// I. Challenges density.
{
    const c = read("../ChallengesBoard.js");
    check("I1 FOR YOU / SENT labels",
        c.includes("FOR YOU ·") && c.includes("SENT ·"));
    check("I2 PLAY rows, disc+rating+win, NEW CHALLENGE pinned",
        c.includes('"PLAY"') &&
        c.includes("p3d-chal__disc") &&
        c.includes("NEW CHALLENGE") &&
        c.includes("p3d-chal__new{position:sticky"));
}

// J. Bracket diet + Lounge.
{
    const b = read("../TournamentDetailView.js");
    const l = read("../MissingScreensLazy.js");
    check("J1 bracket subtitle, stats hidden, PLAY right",
        b.includes("p3d-tdet__subtitle") &&
        b.includes('this.statsEl.style.display = "none"') &&
        b.includes('"PLAY"'));
    check("J2 lounge hero/ribbon/preset chips, masking kept",
        l.includes('"PRIVATE LOUNGE"') &&
        l.includes("FRIENDLY · FREE · UNRANKED") &&
        l.includes("Ready when you are") &&
        l.includes("maskUsername(who)"));
    check("J3 no SEND AGAIN invented",
        !l.includes('"Send again"') && !l.includes('"SEND AGAIN"'));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

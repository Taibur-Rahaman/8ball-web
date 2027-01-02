// ============================================================
// THE RESULT CARD AFTER A CHALLENGE (2 Jan 2027)
// ============================================================
//
// The card named the lobby's last 1v1 table, showed 0.00 for every amount,
// and its REMATCH queued for that 1v1 table: a free game with a friend
// could end in a USDT queue. Now it says where the challenge was played and
// what it moved, and repeats that challenge.
//
// What the server sends is server/tests/ChallengeResultTest.
//
// Run: node src/game3d/ui/tests/ChallengeResultTest.js

import { readFileSync } from "node:fs";

import { UNITS_PER_USDT as U } from "../../../shared/money.js";
import { challengeResult } from "../challengeResult.js";
import { historyAmountUnits, venueNameOf } from "../matchFigures.js";
import { matchInfoFor } from "../matchInfo.js";
import MatchResultView from "../MatchResultView.js";
import { LossCareView } from "../MissingScreens.js";
import { allText, findByClass, makeDocument } from "./ProgressionUiTestSupport.js";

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

const main = readFileSync(new URL("../../main3d.js", import.meta.url), "utf8");

console.log("\nTHE RESULT CARD AFTER A CHALLENGE\n");

/** The card after a challenge's match, as the server reports it. */
function card({ won = true, kind = "DUEL", status = "COMPLETED", venueId = "tokyo", entry = 0, seats = 2, prize = null, fee = null }) {

    const pressed = [];
    const payout = prize ?? entry * seats * 0.9;
    const view = new MatchResultView({
        authClient: { userId: "me" },
        document: makeDocument(),
        playAgainInfo: () => ({ table: "1v1 · DOWNTOWN LONDON", fee: "1 USDT" }),
        onPlayAgain: (payload) => pressed.push(payload)
    });
    const payload = {
        matchId: "m1", winnerId: won ? "me" : "other", settled: true, status: "SETTLED",
        totalPot: entry * seats, winnerStake: entry, loserStake: entry,
        winnerPayout: payout, platformFee: fee ?? entry * seats - payout,
        progression: null,
        challenge: { id: "c1", category: kind, venueId, status }
    };

    view.show(payload);

    const text = (name) => {
        const node = findByClass(view.element, name).find((n) => n.className.split(" ").includes(name));
        return node ? allText(node).replace(/[\s|]+/g, " ").trim() : "";
    };
    const again = findByClass(view.element, "p3d-result__again")[0];

    return {
        payload, pressed, again,
        where: text("p3d-result__venue"),
        money: text("p3d-result__youget"),
        details: text("p3d-result__grid"),
        under: text("p3d-result__consent")
    };

}

{
    const c = card({ entry: 8 * U });
    check("1 the table it was played at, not the lobby's last one",
        /TOKYO/i.test(c.where) && !/LONDON/i.test(c.where + c.again.textContent), c.where);
    check("2 what it paid: 16 in the pot, 1.60 fee, 14.40 for the winner",
        ["14.40 USDT", "Pot, two entries of 8.00", "16.00", "-1.60", "-8.00", "+6.40 USDT"].every((x) => c.money.includes(x)), c.money);
    check("3 REMATCH names this entry, and says what it does",
        c.again.textContent === "REMATCH · 8 USDT" && c.under === "Sends the same challenge again: same table, same entry.");
    c.again.click();
    check("4 and hands this challenge on", c.pressed.length === 1 && c.pressed[0].challenge.id === "c1");
}
{
    const c = card({ entry: 8 * U, won: false });
    check("5 lost: the entry, and where it went", c.money.includes("-8.00 USDT") && c.money.includes("Your entry went to the winner, not returned."), c.money);
}
for (const won of [true, false]) {
    const c = card({ kind: "PRACTICE", venueId: "manhattan", won });
    check(`6 free, ${won ? "won" : "lost"}: one sentence instead of 0.00 four times`,
        c.money === "FREE MATCH Nothing was held, so nothing is paid." && !/STAKE|PRIZE/.test(c.details) &&
        c.again.textContent === "REMATCH · FREE" && /MANHATTAN/i.test(c.where), c.money);
}
{
    const through = card({ kind: "BRACKET", status: "PLAYING", venueId: "sydney", entry: 2 * U, prize: 0, fee: 0 });
    const out = card({ kind: "BRACKET", status: "PLAYING", venueId: "sydney", entry: 2 * U, prize: 0, fee: 0, won: false });
    check("7 a bracket goes on: no prize yet, and the way to the next table",
        through.money === "THROUGH TO THE NEXT ROUND Your entry stays in the pot for the champion." &&
        through.again.textContent === "GO TO CHALLENGES" && through.under === "Your next table opens there.", through.money);
    check("8 out of it: the entry stays in the pot",
        out.money.includes("-2.00 USDT") && out.money.includes("It isn't returned.") && out.under === "You can follow the bracket there.", out.money);
    const champion = card({ kind: "BRACKET", venueId: "sydney", entry: 2 * U, seats: 4 });
    check("9 the champion: four entries", champion.money.includes("Pot, four entries of 2.00") && champion.money.includes("7.20 USDT") &&
        champion.again.textContent === "REMATCH · 2 USDT", champion.money);
}
{
    const king = card({ kind: "KING", status: "OPEN", venueId: "lisbon", entry: 4 * U });
    const beaten = card({ kind: "KING", status: "OPEN", venueId: "lisbon", entry: 4 * U, won: false });
    check("10 King: the winner stays, and is told the entry is held again",
        king.under === "You keep the table. Your entry is held again for the next player." && king.again.textContent === "GO TO CHALLENGES");
    check("11 the other one can come back for it", beaten.under === "The winner keeps the table. Challenge them for it there.");
}
{
    const unknown = challengeResult({ winnerStake: null, challenge: { id: "c", category: "DUEL", venueId: "rio", status: "COMPLETED" } }, true);
    check("12 an amount that isn't known is not free", unknown.fee === "" && unknown.quiet === null);
    check("13 every other match: as before", challengeResult({ winnerStake: U }, true) === null && challengeResult(null, true) === null);
}

check("14 REMATCH asks the server for the same challenge, once at a time",
    /const challengeAgain = async \(challenge\) => \{\s*if \(askingAgain\) return;/.test(main) &&
    main.includes("await ChallengeClient.rematch(challenge.id)") &&
    (main.match(/challengeAgain\((?:result|loss)\.challenge\);/g) || []).length === 2);

{
    const free = matchInfoFor({ entryFeeUnits: 0, free: true });
    check("15 a free table says so, without a prize and without a rating at stake",
        free.tag === "FREE MATCH" && free.prizeText === null && free.rated === false &&
        matchInfoFor({ entryFeeUnits: 0 }) === null);
    check("16 and only a challenge's entry of 0 is called free", /free: network\.matchMode === "CHALLENGE" &&\s*network\.matchEntryFee === 0,/.test(main));
}
check("17 the history names the picked table, else the entry's",
    venueNameOf({ venueId: "tokyo", entryFeeUnits: 0 }) === "Tokyo Lantern Hall" &&
    venueNameOf({ venueId: null, entryFeeUnits: 2 * U }) === "Sydney Harbour Lounge" &&
    venueNameOf({ entryFeeUnits: 0 }) === "" && venueNameOf(null) === "");
check("18 and an unknown amount is a dash, not 0.00",
    historyAmountUnits({ won: true, entryFeeUnits: null, potUnits: null }) === null &&
    historyAmountUnits({ won: false, entryFeeUnits: null }) === null);

{
    const asked = [];
    const page = new LossCareView({ document: makeDocument(), onRematch: (loss) => asked.push(loss) });
    page.show({ streak: 3, entryFeeUnits: 0, challenge: { id: "c1" } });
    page.rematchButton.click();
    check("19 the page after three losses: a free one cost nothing, and its rematch is that challenge",
        allText(page.element).includes("Free, nothing was held") && asked.length === 1 && asked[0].challenge.id === "c1",
        allText(page.element).slice(0, 300));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);

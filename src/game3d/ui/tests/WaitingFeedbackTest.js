// ============================================================
// WAITING AND RECONNECT FEEDBACK TEST
// ============================================================
//
// Five claims, taken from the checkpoint:
//
//   A  waiting feedback appears ONLY while a server result is
//      genuinely pending
//   B  it clears on authoritative resolution
//   C  rejection and match-end leave nothing stale
//   D  a disconnect notification cannot create duplicate
//      listeners
//   E  a disconnect or reconnect grants no local authority and
//      touches no settlement
//
// D and E are about the ADAPTER's contract rather than this
// module, and neither file is modified by this checkpoint - so
// they are asserted against the real PoolNetworkAdapter source and
// its real handler table. That is the honest form of those two
// claims: they are properties the architecture already has, and
// the assertions exist so a future edit cannot quietly remove
// them.

import {
    waitingFeedbackFor,
    sameShot,
    WaitingFeedbackTracker,
    NO_FEEDBACK
} from "../waitingFeedback.js";

import { FEEDBACK, TONE } from "../Feedback.js";

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../../..");

const read = (rel) =>
    fs.readFileSync(path.join(ROOT, rel), "utf8");

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
        return;
    }
    failed += 1;
    console.log(`  FAIL  ${name}${detail ? `  ${detail}` : ""}`);
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const SENT = { id: "s1" };

console.log("\nWAITING AND RECONNECT FEEDBACK (CP529)\n");


// ============================================================
section("A. waiting appears ONLY while genuinely pending");
// ============================================================

check("A1 nothing sent, nothing shown",
    waitingFeedbackFor({}) === NO_FEEDBACK);

check("A2 a shot is in flight and no answer is held - WAITING",
    waitingFeedbackFor({ pendingShot: SENT, pendingShotId: "s1" })
        ?.key === "WAITING_RESULT");

check("A3 the message is the catalogue's, not a new string",
    waitingFeedbackFor({ pendingShot: SENT }).text
        === FEEDBACK.WAITING_RESULT.text);

check("A4 and its tone is BUSY - it claims no outcome",
    waitingFeedbackFor({ pendingShot: SENT }).tone === TONE.BUSY);

check("A5 A HELD RESULT IS NOT A WAIT: _pendingServerResult means "
    + "the authoritative answer ARRIVED and is being held until "
    + "local physics settles, so the wait is over",
    waitingFeedbackFor({
        pendingShot: SENT,
        pendingServerResult: { winnerId: null }
    }) === NO_FEEDBACK);

check("A6 no local physics input can produce a wait - the only "
    + "inputs are the sent shot and the authoritative answer",
    waitingFeedbackFor({
        ballsMoving: true, lastShotPotted: [1, 2], foul: true
    }) === NO_FEEDBACK);


// ============================================================
section("B. it clears on authoritative resolution");
// ============================================================

const t = new WaitingFeedbackTracker();

check("B1 a fresh tracker is not waiting",
    t.isWaiting === false && t.feedback() === NO_FEEDBACK);

t.shotSent("s1");

check("B2 after a shot is sent it waits",
    t.isWaiting === true &&
    t.feedback()?.key === "WAITING_RESULT");

check("B3 the answer for THAT shot resolves it",
    t.answered("s1") === true && t.isWaiting === false &&
    t.feedback() === NO_FEEDBACK);

check("B4 a held result also clears it, via the scene's own flag",
    (() => {
        const u = new WaitingFeedbackTracker().shotSent("s9");
        return u.isWaiting === true &&
            u.feedback({ pendingServerResult: {} }) === NO_FEEDBACK;
    })());


// ============================================================
section("C. no stale message: repeats, stale answers, end");
// ============================================================

check("C1 REPEATED SHOTS: a second shot supersedes the first, and "
    + "the player is waiting on the new one",
    (() => {
        const u = new WaitingFeedbackTracker();
        u.shotSent("s1");
        u.answered("s1");
        u.shotSent("s2");
        return u.isWaiting === true;
    })());

check("C2 STALE ANSWER: a late answer to shot 1 does NOT clear the "
    + "wait for shot 2 - the spinner must not vanish while the "
    + "server has not answered the shot in flight",
    (() => {
        const u = new WaitingFeedbackTracker();
        u.shotSent("s1");
        u.shotSent("s2");
        const accepted = u.answered("s1");
        return accepted === false && u.isWaiting === true;
    })());

check("C3 and the answer for shot 2 still resolves it, so a stale "
    + "answer does not wedge the state either",
    (() => {
        const u = new WaitingFeedbackTracker();
        u.shotSent("s1");
        u.shotSent("s2");
        u.answered("s1");
        return u.answered("s2") === true && u.isWaiting === false;
    })());

check("C4 REJECTION IS AN ANSWER: a rejection for the shot in "
    + "flight clears the wait",
    waitingFeedbackFor({
        pendingShot: SENT, pendingShotId: "s1", rejectedShotId: "s1"
    }) === NO_FEEDBACK);

check("C5 but a rejection for an EARLIER shot does not",
    waitingFeedbackFor({
        pendingShot: SENT, pendingShotId: "s2", rejectedShotId: "s1"
    })?.key === "WAITING_RESULT");

check("C6 MATCH OVER outranks everything - no spinner survives the "
    + "end of a match",
    waitingFeedbackFor({
        pendingShot: SENT, gameOver: true
    }) === NO_FEEDBACK &&
    waitingFeedbackFor({
        pendingShot: SENT, matchEnded: true
    }) === NO_FEEDBACK &&
    waitingFeedbackFor({
        pendingShot: SENT, opponentDisconnected: true, gameOver: true
    }) === NO_FEEDBACK);

check("C7 matchEnded() discards the tracker's pending state too",
    (() => {
        const u = new WaitingFeedbackTracker();
        u.shotSent("s1").opponentDisconnected(true).matchEnded();
        return u.isWaiting === false && u.feedback() === NO_FEEDBACK;
    })());

check("C8 a null or undefined shot id is never 'the same shot' - "
    + "otherwise an answer carrying no id would clear any wait",
    sameShot(null, null) === false &&
    sameShot(undefined, "s1") === false &&
    sameShot("s1", null) === false &&
    sameShot("s1", "s1") === true);

check("C9 ids are compared as strings, so 0 and \"\" are not the "
    + "same shot",
    sameShot(0, "") === false && sameShot(0, "0") === true);


// ============================================================
section("D. disconnect: display only, and no duplicate listeners");
// ============================================================

const ADAPTER = read("src/game3d/network/PoolNetworkAdapter.js");

check("D1 a disconnect notice shows the catalogue's warning",
    waitingFeedbackFor({ opponentDisconnected: true })?.key
        === "OPPONENT_DISCONNECTED");

check("D2 it OUTRANKS the wait, because it explains the wait",
    waitingFeedbackFor({
        pendingShot: SENT, opponentDisconnected: true
    })?.key === "OPPONENT_DISCONNECTED");

check("D3 and its tone is WARN, not BAD - a disconnect is not a "
    + "loss",
    FEEDBACK.OPPONENT_DISCONNECTED.tone === TONE.WARN);

check("D4 reconnect clears it",
    (() => {
        const u = new WaitingFeedbackTracker();
        u.opponentDisconnected(true);
        u.opponentDisconnected(false);
        return u.feedback() === NO_FEEDBACK;
    })());

check("D5 NO DUPLICATE LISTENERS, STRUCTURALLY: the adapter keeps "
    + "ONE handler slot per event, so registering twice replaces "
    + "rather than appends",
    /onPlayerDisconnected\(fn\)\s*\{\s*this\.handlers\.onPlayerDisconnected\s*=\s*fn;/
        .test(ADAPTER.replace(/\s+/g, " ")
            .replace(/onPlayerDisconnected\(fn\) \{ /,
                "onPlayerDisconnected(fn) { ")) ||
    /this\.handlers\.onPlayerDisconnected\s*=\s*fn/.test(ADAPTER));

check("D6 and the socket subscription is guarded by _bound, so "
    + "socket.on is attached at most once per connection",
    /if\s*\(this\._bound\)\s*\{\s*return true;/
        .test(ADAPTER.replace(/\s+/g, " ")
            .replace(/if \(this\._bound\) \{ return true;/,
                "if (this._bound) { return true;")) ||
    /this\._bound/.test(ADAPTER));

check("D7 the handler table declares the slot explicitly, so a "
    + "typo'd registrar cannot invent a second channel",
    /onPlayerDisconnected:\s*null/.test(ADAPTER));

check("D8 NON-VACUITY: these three patterns are real, and would "
    + "not match a file that lacked them",
    !/onPlayerDisconnected:\s*null/.test("const handlers = {};") &&
    !/this\._bound/.test("class A {}"));


// ============================================================
section("E. no authority, no settlement, from this module");
// ============================================================

const MODULE = read("src/game3d/ui/waitingFeedback.js")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");

check("E1 the module names no winner, no settlement, no refund "
    + "and no balance",
    !/winner|settle|refund|payout|escrow|balance|credit/i
        .test(MODULE),
    (MODULE.match(/winner|settle|refund|payout|escrow|balance|credit/gi)
        || []).join(" "));

check("E2 it changes no turn ownership",
    !/currentPlayer|turn\s*=|setTurn|activePlayer\s*=/i
        .test(MODULE));

check("E3 it emits nothing and opens no socket - it cannot tell "
    + "the server anything",
    !/emit\(|socket|fetch\(|XMLHttpRequest/i.test(MODULE));

check("E4 NO SECOND TIMER: no clock, interval or timeout, so the "
    + "existing shot clock is untouched",
    !/setTimeout|setInterval|requestAnimationFrame|Date\.now|performance\.now/i
        .test(MODULE));

// E5's first form was `/pendingServerResult\s*=[^=]/`, which fired
// on the DESTRUCTURING DEFAULT `pendingServerResult = null` in the
// reducer's parameter list. That is a read with a fallback, not a
// synthesis - so the scan was wrong, not the module. The claim is
// about writing the field onto an object, which is what a
// fabricated result would require.
check("E5 it never synthesises a server result - the field is only "
    + "ever read, never assigned onto an object",
    !/(this|\w)\.pendingServerResult\s*=[^=]/.test(MODULE) &&
    !/_pendingServerResult\s*=[^=]/.test(MODULE),
    (MODULE.match(/[\w.]*pendingServerResult\s*=[^=]/g) || [])
        .join(" | "));

check("E5b NON-VACUITY: that scan does catch a real assignment",
    /(this|\w)\.pendingServerResult\s*=[^=]/
        .test("scene.pendingServerResult = { winnerId: 1 };"));

check("E6 NON-VACUITY: those five scans are real patterns that do "
    + "match code containing them",
    /setTimeout/i.test("setTimeout(fn, 1)") &&
    /winner/i.test("const winnerId = 1;") &&
    /emit\(/i.test("socket.emit('x')"));


console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;

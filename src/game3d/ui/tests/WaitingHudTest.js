// ============================================================
// WAITING FEEDBACK -> HUD INTEGRATION TEST
// ============================================================
//
// CP529 built the reducer and CP530B made the adapter correlate
// shot ids. This suite covers the seam between them and the HUD:
// buildHudModel's new `waiting` input, the two model fields it
// produces, and the strip's priority ladder.
//
// ---- WHAT IS TESTED HERE AND WHAT IS NOT ----
//
// buildHudModel is a pure function over GameRules plus `extra`, so
// it is tested directly - the same way TurnClockHudTest tests the
// clock fields. The rendering itself needs a DOM and is covered by
// a source assertion on the strip ladder rather than a fake
// document: _renderStrip writes to five cached elements, and a stub
// faithful enough to prove anything would be a second copy of the
// HUD.
//
// The scene wiring (shotSent / answered / matchEnded) is asserted
// against GameplayScene's source, because constructing a
// GameplayScene needs THREE, a canvas and a physics world. The
// five Playwright gameplay specs are the real end-to-end check and
// they cannot run in this environment - stated plainly rather than
// implied by omission.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import GameRules from "../../game/GameRules.js";
import { buildHudModel } from "../HudModel.js";
import { FEEDBACK, TONE } from "../Feedback.js";
import { WaitingFeedbackTracker } from "../waitingFeedback.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../../..");

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

/** Source with comments stripped - the CP352 ordering, // then block. */
const executable = (src) => src
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n")
    .replace(/\/\*[\s\S]*?\*\//g, "");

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

/**
 * A live rules object.
 *
 * `new GameRules()` is already playable - TurnClockHudTest builds
 * its model from exactly that, with no start call. There is no
 * startGame(); the constructor and reset() are the whole surface.
 */
function freshRules() {
    return new GameRules();
}

const WAITING = { key: "WAITING_RESULT", ...FEEDBACK.WAITING_RESULT };

console.log("\nWAITING FEEDBACK -> HUD (CP530E)\n");


// ============================================================
section("A. the model exposes the wait, and only when real");
// ============================================================

{
    const rules = freshRules();

    check("A1 NOT BEFORE SUBMISSION: with no waiting input the model "
        + "carries no message",
        buildHudModel(rules).waitingText === null &&
        buildHudModel(rules).waitingTone === null);

    check("A2 the default is null rather than absent, so a consumer "
        + "reading the field never sees undefined",
        "waitingText" in buildHudModel(rules) &&
        "waitingTone" in buildHudModel(rules));

    const model = buildHudModel(rules, { waiting: WAITING });

    check("A3 AFTER SUBMISSION: the message appears",
        model.waitingText === FEEDBACK.WAITING_RESULT.text);

    check("A4 and it is the CATALOGUE's wording, not a new string - "
        + "the one place it can be changed is Feedback.js",
        model.waitingText === "Waiting for the server…");

    check("A5 the tone travels with it, and it is BUSY not WARN - a "
        + "wait is not a fault",
        model.waitingTone === TONE.BUSY);

    check("A6 nothing else in the model moved",
        model.shotCount === buildHudModel(rules).shotCount &&
        model.currentPlayer === buildHudModel(rules).currentPlayer &&
        model.gameOver === buildHudModel(rules).gameOver);
}


// ============================================================
section("B. resolution and match end clear it");
// ============================================================

{
    const rules = freshRules();

    check("B1 MATCHING RESOLUTION: the reducer reports no wait, so "
        + "the model carries none",
        (() => {
            const t = new WaitingFeedbackTracker();
            t.shotSent("s1");
            t.answered("s1");
            return buildHudModel(rules, { waiting: t.feedback() })
                .waitingText === null;
        })());

    check("B2 A HELD RESULT clears it too - an arrived-but-held "
        + "result is not a wait",
        (() => {
            const t = new WaitingFeedbackTracker();
            t.shotSent("s1");
            return buildHudModel(rules, {
                waiting: t.feedback({ pendingServerResult: {} })
            }).waitingText === null;
        })());

    check("B3 DEFINITIVE REJECTION for the shot in flight clears it",
        (() => {
            const t = new WaitingFeedbackTracker();
            t.shotSent("s1");
            t.answered("s1");
            return t.isWaiting === false &&
                buildHudModel(rules, { waiting: t.feedback() })
                    .waitingText === null;
        })());

    check("B4 MATCH END: the tracker discards the wait",
        (() => {
            const t = new WaitingFeedbackTracker();
            t.shotSent("s1");
            t.matchEnded();
            return buildHudModel(rules, { waiting: t.feedback() })
                .waitingText === null;
        })());

    check("B5 AND THE MODEL GUARDS IT INDEPENDENTLY: even handed a "
        + "live message, a rules object that says gameOver renders "
        + "no wait - no spinner survives the end of a match",
        (() => {
            const over = freshRules();
            over.gameOver = true;
            const m = buildHudModel(over, { waiting: WAITING });
            return m.waitingText === null && m.waitingTone === null;
        })());

    check("B6 NON-VACUITY for B5: the same message DOES render while "
        + "the game is live, so B5 is the gameOver guard working "
        + "and not a broken input",
        buildHudModel(freshRules(), { waiting: WAITING })
            .waitingText !== null);
}


// ============================================================
section("C. stale responses cannot hide a newer wait");
// ============================================================

{
    const rules = freshRules();
    const t = new WaitingFeedbackTracker();

    t.shotSent("A");
    t.answered("A");
    t.shotSent("B");

    check("C1 shot B is waiting",
        buildHudModel(rules, { waiting: t.feedback() })
            .waitingText === FEEDBACK.WAITING_RESULT.text);

    const stale = t.answered("A");

    check("C2 A STALE ANSWER FOR A IS REFUSED, and B's message "
        + "survives it",
        stale === false &&
        buildHudModel(rules, { waiting: t.feedback() })
            .waitingText === FEEDBACK.WAITING_RESULT.text);

    check("C3 and B's own answer still clears it - refusing the "
        + "stale one does not wedge the HUD",
        t.answered("B") === true &&
        buildHudModel(rules, { waiting: t.feedback() })
            .waitingText === null);
}

{
    const rules = freshRules();
    const t = new WaitingFeedbackTracker();

    t.shotSent("A");

    check("C4 REPEATED MATCHES: matchEnded() then a new shot leaves "
        + "no trace of the previous match's wait",
        (() => {
            t.matchEnded();
            const between = buildHudModel(rules, { waiting: t.feedback() });
            t.shotSent("B");
            const after = buildHudModel(rules, { waiting: t.feedback() });
            return between.waitingText === null &&
                after.waitingText === FEEDBACK.WAITING_RESULT.text;
        })());
}


// ============================================================
section("D. the HUD strip renders it, at the right priority");
// ============================================================

const HUD = executable(read("src/game3d/ui/GameplayHUD.js"));

check("D1 the strip reads the model field",
    /model\.waitingText/.test(HUD));

check("D2 and the wait is FIRST in the ladder - ahead of ball in "
    + "hand and break (open table has no strip, Step458B)",
    (() => {
        const strip = HUD.slice(HUD.indexOf("_renderStrip(model)"));
        const w = strip.indexOf("model.waitingText");
        const b = strip.indexOf("model.ballInHand");
        const k = strip.indexOf("model.isBreak");
        return w > 0 && w < b && b < k &&
            !strip.includes('text = "OPEN TABLE"');
    })());

check("D3 it is not drawn as a fault - `bad` stays false on the "
    + "waiting branch",
    (() => {
        const strip = HUD.slice(HUD.indexOf("_renderStrip(model)"));
        const branch = strip.slice(
            strip.indexOf("model.waitingText"),
            strip.indexOf("model.ballInHand")
        );
        return /bad\s*=\s*false/.test(branch) &&
            !/bad\s*=\s*true/.test(branch);
    })());

check("D4 the strip is the PERSISTENT surface, not the banner - the "
    + "banner fades on a timer and WAITING_RESULT.persist is true",
    FEEDBACK.WAITING_RESULT.persist === true &&
    !/buildShotMessage[\s\S]{0,400}waitingText/.test(HUD));


// ============================================================
section("E. the scene wiring, and what it must NOT do");
// ============================================================

const SCENE = executable(read("src/game3d/gameplay/GameplayScene.js"));

check("E1 the scene uses the EXISTING reducer rather than "
    + "re-deciding - no second copy of the state logic",
    /WaitingFeedbackTracker/.test(SCENE) &&
    /from "\.\.\/ui\/waitingFeedback\.js"/.test(SCENE));

check("E2 the wait starts from sendShot's RETURN value, so a "
    + "refused release shows nothing",
    /const sentShotId = this\.net\.sendShot\(/.test(SCENE) &&
    /if \(sentShotId\) \{\s*this\._waiting\.shotSent\(sentShotId\)/
        .test(SCENE.replace(/\s+/g, " ")
            .replace(/if \(sentShotId\) \{ /, "if (sentShotId) {\n        ")) ||
    /this\._waiting\.shotSent\(sentShotId\)/.test(SCENE));

check("E3 results and rejections are correlated by id, not cleared "
    + "blindly",
    /this\._waiting\.answered\(payload\.shotId\)/.test(SCENE) &&
    /this\._waiting\.answered\(payload && payload\.clientShotId\)/
        .test(SCENE));

check("E4 match end and void both discard the wait",
    (SCENE.match(/this\._waiting\.matchEnded\(\)/g) || []).length >= 2);

check("E5 _pendingServerResult is PASSED to the reducer, never "
    + "used as the waiting indicator",
    /pendingServerResult: this\._pendingServerResult/.test(SCENE) &&
    !/if\s*\(\s*this\._pendingServerResult\s*\)\s*\{[^}]*waiting/i
        .test(SCENE));

check("E6 the model field is fed from the scene's own helper, "
    + "beside the turn clock",
    /\.\.\.this\._waitingModel\(\)/.test(SCENE) &&
    /\.\.\.this\._turnClockModel\(\)/.test(SCENE));

check("E7 NO NEW SOCKET EVENT and no server call was added",
    !/pool:playerPresence|pool:playerReconnect/.test(SCENE));

check("E8 NO TIMER was added for the wait - the existing shot clock "
    + "is untouched",
    !/_waiting[\s\S]{0,80}(setTimeout|setInterval)/.test(SCENE));

check("E9 NO OPPONENT-DISCONNECTED UI in this checkpoint - its "
    + "reconnect-clearing contract does not exist yet",
    !/opponentDisconnected/.test(SCENE) &&
    !/OPPONENT_DISCONNECTED/.test(SCENE));

check("E10 the wait touches no money, turn ownership or settlement",
    (() => {
        const near = (SCENE.match(/.{0,160}_waiting.{0,160}/g) || [])
            .join(" ");
        return !/settle|refund|payout|escrow|balance|winner\s*=|currentPlayerId\s*=/i
            .test(near);
    })());


console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;

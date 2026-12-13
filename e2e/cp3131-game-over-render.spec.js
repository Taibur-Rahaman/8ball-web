import { test, expect } from "@playwright/test";

// ============================================================
// CP313.1 - GAME-OVER RENDER PATH PROOF (OFFLINE)
// ============================================================
//
// CP313 established that the NETWORKED authoritative game-over
// cannot be reached deterministically without a new server seam,
// and that building one was out of scope. This spec proves the
// half that needs no seam: the render path itself.
//
// ---- WHY AN OFFLINE GAME PROVES THE RIGHT THING ----
//
// The networked path ends at exactly the same three steps:
//
//   pool:shotResult -> GameplayScene._reconcileRules (:1156)
//                      rules.gameOver / rules.winner
//                            |
//                            v
//   ................... buildHudModel (HudModel.js:217-222)
//                            |
//                            v
//                      GameplayHUD._renderGameOver (:1595-1623)
//                            |
//                            v
//                      .p3d-over--show
//
// Nothing below the dotted line is network-aware: HudModel reads
// `rules`, and _renderGameOver reads the model. An offline win
// writes the same two fields on the same GameRules instance that
// _updateVisuals feeds to buildHudModel every frame
// (GameplayScene.js:3093-3098). So the three steps this spec
// exercises are the three steps the server result feeds.
//
// What it does NOT prove, and is not claimed: that a real
// server payload arrives, or that winnerId maps to a seat
// (GameplayScene.js:1167-1184). Those need the CP313 seam.
//
// ---- HOW THE GAME IS ACTUALLY WON ----
//
// Entirely through existing public gameplay methods. Nothing
// assigns rules.gameOver, nothing touches .p3d-over--show,
// nothing calls _renderGameOver, nothing fakes DOM:
//
//   applyAuthoritativeState()  stage the board  (:3574)
//   aim.aimAtPoint()           aim              (AimController3D:185)
//   takeShotInstant(power)     real strike      (:2792)
//     -> shot.executeShot() -> rules.beginShot()
//     -> real Rapier physics runs
//     -> pockets.onPocket -> rules.recordPocketed(8) (:2095-2107)
//     -> balls stop -> rules.evaluate()         (:2210-2220)
//     -> GameRules._resolveEightBall()          (GameRules.js:844-877)
//     -> gameOver = true, winner = <opponent seat>
//
// The 8 goes down while the shooter's group is uncleared, so
// GameRules scores it as an early 8: the SHOOTER LOSES and the
// opponent is the winner. That also means no pocket call is
// required - _refuseUncalledEight (:2705) defers to
// isEightBallAvailable, which is false with the group uncleared.
//
// ---- THE TWO BOOTSTRAP CALLS, DECLARED ----
//
// The engine is built at boot for every visitor
// (main3d.js:765), but the rAF loop is stopped outside
// VIEW.MATCH (main3d.js:654) and the HUD root ships
// .p3d-hud--inactive (GameplayHUD.js:901). So this spec calls
// two PUBLIC methods that main3d itself calls:
//
//   window.pool3d.start()              (Pool3D.js:690)
//   window.poolGame.hud.setActive(true) (GameplayHUD.js:1281)
//
// Neither forces game-over; they put the engine in the state a
// match would. Everything about the result comes from GameRules.

const VIEWPORTS = Object.freeze([
    { label: "375x667", width: 375, height: 667 },
    { label: "390x844", width: 390, height: 844 },
    { label: "430x932", width: 430, height: 932 }
]);

/** PoolTable.js:50-51, 76 - used only to place the staged balls. */
const PLAY_WIDTH = 4.8;

function log(title, value) {
    console.log(`\n[CP313.1] ${title}\n`
        + JSON.stringify(value, null, 2) + "\n");
}

/** Read-only view of rules + model + DOM, in one pass. */
function inspect(page) {

    return page.evaluate(() => {

        const scene = window.poolGame || null;
        const pool = window.pool3d || null;
        const rules = scene ? scene.rules : null;

        // ---- CP313.1A: SCOPE EVERYTHING TO THE HUD ----
        //
        // `p3d-over` is NOT the game-over card's private class. It
        // is the shared modal/scrim base, used by LoginView:153,
        // MatchResultView:226, ProfileView:328,
        // TournamentDetailView:409, TournamentLobbyView:368 and
        // WalletPanel:531 - and every one of those bakes in
        // `p3d-over--show` at construction, because their
        // visibility is managed by attachment rather than by that
        // class.
        //
        // So a bare document.querySelector(".p3d-over") can return
        // the LOGIN card, and ".p3d-over .p3d-btn" sweeps in the
        // BACK TO LOBBY buttons of panels that have nothing to do
        // with game over. That is what the first CP313.1 run hit:
        // a 0x0 BACK TO LOBBY, correctly pointer-events: auto
        // because its container legitimately carries
        // `p3d-over--show`.
        //
        // The game-over card is the only `.p3d-over` inside the
        // HUD root (GameplayHUD.js:1192 appends it to this.root).
        // Scoping to `.p3d-hud` targets it exactly, using only
        // classes that already exist. No production markup added.
        const hud = document.querySelector(".p3d-hud");

        const over = hud
            ? hud.querySelector(".p3d-over") : null;

        const cs = over ? getComputedStyle(over) : null;
        const r = over ? over.getBoundingClientRect() : null;

        const card = over
            ? over.querySelector(".p3d-over__card") : null;
        const cardRect = card
            ? card.getBoundingClientRect() : null;

        const winnerEl = over
            ? over.querySelector(".p3d-over__winner") : null;
        const reasonEl = over
            ? over.querySelector(".p3d-over__reason") : null;

        // REMATCH and RESET are the only buttons the game-over
        // card builds (GameplayHUD.js:1201-1202).
        const buttons = (over
            ? [...over.querySelectorAll(".p3d-btn")]
            : []).map((b) => {

            const br = b.getBoundingClientRect();

            const hit = (br.width > 0 && br.height > 0)
                ? document.elementFromPoint(
                    Math.round(br.x + br.width / 2),
                    Math.round(br.y + br.height / 2))
                : null;

            return {
                text: (b.textContent || "").trim(),
                x: br.x, y: br.y,
                width: br.width, height: br.height,
                right: br.right, bottom: br.bottom,
                pointerEvents: getComputedStyle(b).pointerEvents,
                reachable: Boolean(
                    hit && (hit === b || b.contains(hit)))
            };

        });

        const de = document.documentElement;
        const cv = document.querySelector("canvas");
        const cvr = cv ? cv.getBoundingClientRect() : null;

        return {

            // ---- the authoritative-equivalent state ----
            rulesGameOver: rules ? rules.gameOver : null,
            rulesWinner: rules ? rules.winner : null,
            rulesState: rules && rules.state ? rules.state : null,
            rulesCurrentPlayerId: rules
                ? rules.currentPlayerId : null,
            pottedBalls: rules && rules.pottedBalls
                ? [...rules.pottedBalls] : null,

            // ---- CP313.1E: THE CANONICAL TURN STATE ----
            //
            // This probe returned 19 fields and turnState was not
            // one of them, so the break poll read `undefined` off
            // the result and timed out after 30 s reporting
            // "the break never settled". The break had settled
            // perfectly well; the test was asking a question this
            // function never answered.
            //
            // Canonical source: TurnController3D.getState()
            // returns this.state (TurnController3D.js:86-88), one
            // of SHOT_STATE = WAITING | AIMING | POWERING |
            // SHOOTING | BALLS_MOVING | SHOT_COMPLETE (:21-29).
            // GameRules.state is the separate GAME_STATE
            // (BREAK/...), already exposed above as rulesState.
            // The two are different vocabularies and both matter.
            turnState: scene && scene.turn
                ? scene.turn.getState() : null,

            shotInProgress: scene && scene.net
                ? scene.net.shotInProgress : null,

            ballInHandActive: scene && scene.ballInHand
                ? scene.ballInHand.active : null,

            activeObjectBalls: scene && scene.pockets
                && typeof scene.pockets.activeObjectBalls
                    === "function"
                ? scene.pockets.activeObjectBalls().length
                : null,

            lastShotRerack: scene && scene.lastShotResult
                ? scene.lastShotResult.rerack === true : null,

            lastShotFoul: scene && scene.lastShotResult
                ? scene.lastShotResult.foul === true : null,

            poolRunning: pool ? pool.running : null,

            // ---- the DOM the production render produced ----
            overClasses: over ? over.className : null,
            overShown: over
                ? over.classList.contains("p3d-over--show") : null,
            overOpacity: cs ? cs.opacity : null,
            overPointerEvents: cs ? cs.pointerEvents : null,
            overDisplay: cs ? cs.display : null,
            overRect: r
                ? { x: r.x, y: r.y, width: r.width,
                    height: r.height, right: r.right,
                    bottom: r.bottom }
                : null,

            cardRect: cardRect
                ? { x: cardRect.x, y: cardRect.y,
                    width: cardRect.width, height: cardRect.height,
                    right: cardRect.right, bottom: cardRect.bottom }
                : null,

            hudInactive: hud
                ? hud.classList.contains("p3d-hud--inactive") : null,

            winnerText: winnerEl
                ? (winnerEl.textContent || "").trim() : null,
            reasonText: reasonEl
                ? (reasonEl.textContent || "").trim() : null,

            buttons,

            canvasRect: cvr
                ? { x: cvr.x, y: cvr.y, width: cvr.width,
                    height: cvr.height }
                : null,

            overflow: {
                scrollWidth: de.scrollWidth,
                clientWidth: de.clientWidth,
                scrollHeight: de.scrollHeight,
                clientHeight: de.clientHeight
            },

            viewport: {
                w: window.innerWidth, h: window.innerHeight
            }

        };

    });

}

/**
 * The HudModel the HUD is actually rendering from.
 *
 * buildHudModel is a pure function of `rules`; reading it here
 * is a READ, not a render - it does not touch the DOM and does
 * not call any HUD method.
 */
function hudModel(page) {

    return page.evaluate(async () => {

        const mod = await import("/src/game3d/ui/HudModel.js");
        const scene = window.poolGame;

        const m = mod.buildHudModel(scene.rules, {
            placementValid: scene.ballInHand.lastCheck.valid,
            localSeat: scene.localSeat
        });

        return {
            gameOver: m.gameOver,
            winner: m.winner,
            winnerName: m.winnerName,
            foul: m.foul,
            foulLabel: m.foulLabel
        };

    });

}

test.describe("CP313.1 game-over render path", () => {

    for (const viewport of VIEWPORTS) {

        test(`an early 8-ball ends the game and renders the card `
            + `at ${viewport.label}`, async ({ browser }) => {

            test.slow();

            const context = await browser.newContext({
                baseURL: "http://127.0.0.1:5173",
                viewport: {
                    width: viewport.width, height: viewport.height
                }
            });

            const page = await context.newPage();

            const pageErrors = [];
            page.on("pageerror", (e) => pageErrors.push(e.message));

            try {

                await page.goto("/", {
                    waitUntil: "domcontentloaded"
                });

                // The engine is built for every visitor at boot,
                // before any login (main3d.js:765).
                await page.waitForFunction(
                    () => Boolean(window.poolGame && window.pool3d
                        && window.poolGame.rules),
                    null, { timeout: 30_000 });

                // ---- D3D11 GATE ----
                const gl = await page.evaluate(() => {

                    const cv = document.querySelector("canvas");

                    if (!cv) { return null; }

                    const ctx = cv.getContext("webgl2")
                        || cv.getContext("webgl");

                    if (!ctx) { return null; }

                    const dbg = ctx.getExtension(
                        "WEBGL_debug_renderer_info");

                    return {
                        version: ctx.getParameter(ctx.VERSION),
                        unmaskedRenderer: dbg
                            ? ctx.getParameter(
                                dbg.UNMASKED_RENDERER_WEBGL)
                            : null,
                        isWebGL2:
                            typeof WebGL2RenderingContext
                                !== "undefined"
                            && ctx instanceof WebGL2RenderingContext
                    };

                });

                log(`${viewport.label} WEBGL`, gl);

                expect(gl, "no live WebGL context").toBeTruthy();
                expect(gl.isWebGL2).toBe(true);
                expect(String(gl.unmaskedRenderer || ""),
                    "not running on D3D11: "
                    + String(gl.unmaskedRenderer)).toContain("D3D11");
                expect(String(gl.unmaskedRenderer || ""))
                    .not.toContain("SwiftShader");

                // ---- BOOTSTRAP: two public calls, declared ----
                await page.evaluate(() => {
                    window.pool3d.start();
                    window.poolGame.hud.setActive(true);
                    window.poolGame.resetGame();
                });

                const before = await inspect(page);

                log(`${viewport.label} BEFORE`, {
                    rulesGameOver: before.rulesGameOver,
                    rulesWinner: before.rulesWinner,
                    overShown: before.overShown,
                    overPointerEvents: before.overPointerEvents,
                    hudInactive: before.hudInactive,
                    poolRunning: before.poolRunning,
                    buttons: before.buttons
                });

                expect(before.poolRunning,
                    "the render loop is not running").toBe(true);

                expect(before.hudInactive,
                    "the HUD root is still inactive").toBe(false);

                expect(before.rulesGameOver,
                    "the game is already over before we start")
                    .toBe(false);

                expect(before.overShown,
                    "the game-over card is already shown")
                    .toBe(false);

                // ---- CP310 POINTER SAFETY, BEFORE ----
                //
                // CP313.1A: the contract under test is that the
                // GAME-OVER controls are inert while the card is
                // hidden - not that every hidden button anywhere
                // in the app is. The selector is now scoped to the
                // HUD's own .p3d-over, so these are REMATCH and
                // RESET and nothing else.
                const labels = before.buttons
                    .map((b) => b.text).sort();

                expect(labels,
                    "the game-over container should hold exactly "
                    + "REMATCH and RESET (GameplayHUD.js:1201-1202)"
                    + ` - got ${JSON.stringify(labels)}. A longer `
                    + "list means the selector has drifted back to "
                    + "other .p3d-over modals.")
                    .toEqual(["REMATCH", "RESET"]);

                for (const b of before.buttons) {

                    expect(b.pointerEvents,
                        `CP310 regression: ${b.text} is pointer-`
                        + "interactive while the card is hidden")
                        .toBe("none");

                    expect(b.reachable,
                        `CP310 regression: ${b.text} is hit-`
                        + "testable while the card is hidden")
                        .toBe(false);

                }

                // ---- CP313.1C: CONSUME THE BREAK FIRST ----
                //
                // The CP313.1B run did everything right and still
                // ended with gameOver false. It was not a failed
                // shot - the 8 DID drop. GameRules classified it
                // as an 8 potted on the BREAK, and that branch
                // (GameRules.js:776-795) sets result.rerack and
                // returns BEFORE anything terminal:
                //
                //   "Nothing terminal is touched: gameOver,
                //    winner, the onGameWon/onGameLost events and
                //    _applyTurnTransition are all below this
                //    return, so a re-rack cannot settle money,
                //    cannot end the match..."
                //
                // GameplayScene then ran _applyRerack()
                // (:3465) -> rack.reset() + pockets.reset(),
                // which is exactly the state the diagnostic
                // caught: cue back on HEAD_SPOT (0, 2.4), the 8
                // back at its rack position (0, -2.789),
                // pottedBalls [] and activeObjectBalls 15.
                //
                // isBreak is `this.state === GAME_STATE.BREAK`
                // (GameRules.js:306), and resetGame() puts the
                // rules in BREAK (:97, :181) - so the FIRST shot
                // after a reset is always the break. The winning
                // shot has to be the second one.
                //
                // Bounded retry: a break that pots the 8 re-racks
                // and stays in BREAK, so it is simply broken
                // again. Polled on state, never slept on.
                let breaks = 0;

                while (breaks < 4) {

                    breaks += 1;

                    const broke = await page.evaluate(
                        () => window.poolGame.breakRack(0.95));

                    expect(broke,
                        `breakRack refused on attempt ${breaks}`)
                        .not.toBeNull();

                    // Settled = the turn machine is back to AIMING.
                    //
                    // CP313.1E: on timeout, dump the WHOLE state
                    // object rather than a bare expected/received.
                    // The previous failure said only
                    // `Expected "AIMING", Received: undefined`,
                    // which looked like a physics problem and was
                    // actually a missing property.
                    try {

                        await expect
                            .poll(async () =>
                                (await inspect(page)).turnState, {
                                message: "the break never settled",
                                timeout: 30_000,
                                intervals: [250, 500, 1000]
                            })
                            .toBe("AIMING");

                    } catch (err) {

                        const stuck = await inspect(page);

                        log(`${viewport.label} BREAK ${breaks} `
                            + "DID NOT SETTLE - full state", {
                            turnState: stuck.turnState,
                            rulesState: stuck.rulesState,
                            rulesCurrentPlayerId:
                                stuck.rulesCurrentPlayerId,
                            gameOver: stuck.rulesGameOver,
                            winner: stuck.rulesWinner,
                            pottedBalls: stuck.pottedBalls,
                            activeObjectBalls:
                                stuck.activeObjectBalls,
                            ballInHandActive: stuck.ballInHandActive,
                            shotInProgress: stuck.shotInProgress,
                            lastShotRerack: stuck.lastShotRerack,
                            lastShotFoul: stuck.lastShotFoul,
                            poolRunning: stuck.poolRunning,
                            hudInactive: stuck.hudInactive
                        });

                        throw err;

                    }

                    const s = await inspect(page);

                    log(`${viewport.label} BREAK ${breaks}`, {
                        rulesState: s.rulesState,
                        turnState: s.turnState,
                        gameOver: s.rulesGameOver,
                        potted: s.pottedBalls
                    });

                    if (s.rulesState !== "BREAK") {
                        break;
                    }

                }

                const afterBreak = await inspect(page);

                expect(afterBreak.rulesState,
                    "still in BREAK after four attempts - the "
                    + "winning shot would re-rack again instead of "
                    + "ending the game")
                    .not.toBe("BREAK");

                expect(afterBreak.rulesGameOver,
                    "the break itself ended the game").toBe(false);

                // A foul on the break hands over ball-in-hand, and
                // takeShotInstant refuses while it is active
                // (GameplayScene.js:2793). Cleared through the
                // production placement API, not by mutating state.
                const placed = await page.evaluate((half) => {

                    const scene = window.poolGame;

                    if (!scene.ballInHand.active) {
                        return { needed: false };
                    }

                    const result = scene.ballInHand.place({
                        x: half - 1.10,
                        z: 0
                    });

                    return {
                        needed: true,
                        result,
                        stillActive: scene.ballInHand.active
                    };

                }, PLAY_WIDTH / 2);

                log(`${viewport.label} BALL IN HAND`, placed);

                expect(placed.stillActive === true,
                    "ball-in-hand is still active, so the winning "
                    + "shot would be refused").toBe(false);

                // ---- STAGE THE BOARD ----
                //
                // applyAuthoritativeState is the production method
                // the network path uses to accept a board
                // (GameplayScene.js:3574). Offline it is the same
                // call. It moves balls; it does NOT touch
                // rules.gameOver, rules.winner or rules.pottedBalls
                // - which is exactly why the 8 still counts as
                // EARLY: GameRules still believes the group is
                // uncleared.
                //
                // Geometry: the right-hand SIDE pocket sits at
                // (x = PLAY_WIDTH/2, z = 0) (PoolTable.js:182-196).
                // The 8 is parked just short of its mouth and the
                // cue ball directly behind it on the same z, so
                // the shot is a straight push along +x - the most
                // deterministic geometry the table offers.
                const staged = await page.evaluate((half) => {

                    const scene = window.poolGame;

                    // ---- CP313.1B: `y` IS NOT OPTIONAL ----
                    //
                    // applyAuthoritativeState measures the error as
                    // Math.hypot(p.x - server.x, p.y - server.y,
                    // p.z - server.z) (GameplayScene.js:3696-3700).
                    // A staged ball with no `y` makes that term
                    // NaN, the whole hypot NaN, and the correction
                    // gate `positionError > threshold` FALSE - so
                    // nothing moves and the call reports success.
                    //
                    // That is exactly what the CP313.1A run hit:
                    // maxPositionError came back null (JSON for
                    // NaN), corrected counted only the 12 REMOVED
                    // balls, and the cue ball stayed on the head
                    // spot - which is why the aim vector was the
                    // 45-degree {0.707, -0.707} instead of the
                    // straight {1, 0} this shot intends.
                    //
                    // Read from the live ball rather than
                    // hard-coding BALL_RADIUS, so the test cannot
                    // drift from the physics constant.
                    const y = scene.rack.cueBall.getPosition().y;

                    // ---- GEOMETRY ----
                    //
                    // Right-hand SIDE pocket at (half, 0). A
                    // straight push along +x:
                    //
                    //   cue (half-1.10, 0) -> 8 (half-0.30, 0)
                    //                      -> pocket (half, 0)
                    //
                    // 0.80 m of run-up, 0.30 m from the 8 to the
                    // mouth, both balls on z = 0, and the only
                    // other balls parked at the far end. Nothing
                    // is within a metre of the line.
                    const cue = { x: half - 1.10, y, z: 0 };
                    const eight = { id: 8, x: half - 0.30, y, z: 0 };

                    const result = scene.applyAuthoritativeState({
                        cueBall: cue,
                        balls: [
                            eight,
                            // Two group balls kept ON the table so
                            // the group is provably uncleared, well
                            // away from the shot line.
                            { id: 1, x: -half + 0.60, y, z: -3.2 },
                            { id: 9, x: -half + 0.60, y, z: 3.2 }
                        ]
                    });

                    // Read the board BACK. The whole point of this
                    // checkpoint is that a staging call can report
                    // success while moving nothing.
                    const cuePos = scene.cueBall.getPosition();

                    const eightBall = scene.rack.balls.find(
                        (b) => b.number === 8);

                    const eightPos = eightBall && eightBall.body
                        ? eightBall.getPosition() : null;

                    return {
                        result,
                        requested: { cue, eight },
                        actual: {
                            cue: { x: cuePos.x, y: cuePos.y,
                                z: cuePos.z },
                            eight: eightPos
                                ? { x: eightPos.x, y: eightPos.y,
                                    z: eightPos.z }
                                : null
                        },
                        pocket: { x: half, z: 0 },
                        ballY: y,
                        physics: scene.physicsState()
                    };

                }, PLAY_WIDTH / 2);

                log(`${viewport.label} STAGED`, {
                    result: staged.result,
                    requested: staged.requested,
                    actual: staged.actual,
                    pocket: staged.pocket,
                    ballY: staged.ballY
                });

                // ---- THE STAGING MUST HAVE ACTUALLY HAPPENED ----
                expect(Number.isFinite(staged.result.maxPositionError),
                    "applyAuthoritativeState reported a non-finite "
                    + "maxPositionError "
                    + `(${staged.result.maxPositionError}). That is `
                    + "the NaN signature of a staged ball missing "
                    + "its `y`, and it means NOTHING was moved.")
                    .toBe(true);

                expect(staged.actual.eight,
                    "the 8 ball is not on the table after staging")
                    .not.toBeNull();

                expect(staged.actual.cue.x,
                    "the cue ball did not move to the staged x")
                    .toBeCloseTo(staged.requested.cue.x, 2);

                expect(staged.actual.cue.z,
                    "the cue ball did not move to the staged z")
                    .toBeCloseTo(staged.requested.cue.z, 2);

                expect(staged.actual.eight.x,
                    "the 8 did not move to the staged x")
                    .toBeCloseTo(staged.requested.eight.x, 2);

                expect(staged.actual.eight.z,
                    "the 8 did not move to the staged z")
                    .toBeCloseTo(staged.requested.eight.z, 2);

                // ---- CP313.1D: THE CORRIDOR MUST BE EMPTY ----
                //
                // applyAuthoritativeState removes every ball
                // absent from the staged list, so the board is
                // already reduced to the 8 plus the two parked
                // group balls - but after a REAL break that is a
                // claim worth checking rather than assuming. Any
                // active object ball sitting between the cue and
                // the pocket on the z = 0 line would block the
                // shot, and the failure would look like a physics
                // problem instead of an obstruction.
                const corridor = await page.evaluate((half) => {

                    const scene = window.poolGame;

                    const X_MIN = half - 1.10;   // cue
                    const X_MAX = half;          // pocket
                    const Z_TOL = 0.25;

                    const blocking = [];
                    const active = [];

                    for (const b of scene.rack.balls) {

                        if (b.number === 0 || !b.body) {
                            continue;
                        }

                        if (scene.pockets.isPocketed(b)) {
                            continue;
                        }

                        const p = b.getPosition();

                        active.push({
                            number: b.number,
                            x: p.x, z: p.z
                        });

                        if (
                            b.number !== 8 &&
                            p.x >= X_MIN && p.x <= X_MAX &&
                            Math.abs(p.z) <= Z_TOL
                        ) {
                            blocking.push({
                                number: b.number, x: p.x, z: p.z
                            });
                        }

                    }

                    return {
                        corridor: { X_MIN, X_MAX, Z_TOL },
                        active,
                        blocking
                    };

                }, PLAY_WIDTH / 2);

                log(`${viewport.label} CORRIDOR`, corridor);

                expect(corridor.blocking,
                    "an object ball is sitting in the cue -> 8 -> "
                    + "pocket corridor and would block the shot: "
                    + JSON.stringify(corridor.blocking))
                    .toEqual([]);

                // ---- BEFORE THE WINNING SHOT ----
                const preShot = await page.evaluate(() => {

                    const scene = window.poolGame;

                    const read = (n) => {

                        const b = scene.rack.balls.find(
                            (x) => x.number === n);

                        if (!b || !b.body) {
                            return { number: n, present: false };
                        }

                        const p = b.getPosition();
                        const v = b.body.linvel();

                        return {
                            number: n,
                            x: p.x, y: p.y, z: p.z,
                            vx: v.x, vy: v.y, vz: v.z,
                            speed: Math.hypot(v.x, v.y, v.z)
                        };

                    };

                    return {
                        cue: read(0),
                        eight: read(8),
                        rulesState: scene.rules.state,
                        turnState: scene.turn
                            ? scene.turn.getState() : null,
                        gameOver: scene.rules.gameOver,
                        winner: scene.rules.winner,

                        // ---- CP313.1F: THE SHOOTER'S SEAT ----
                        //
                        // GameRules.currentPlayerId is the
                        // canonical "whose turn is it" field:
                        // initialised to 1 (GameRules.js:99),
                        // reassigned on every turn transition
                        // (:900), and the value getCurrentPlayer()
                        // (:222-223) and getOpponent() (:228-230)
                        // are built on. HudModel consumes the same
                        // field (HudModel.js:135, :191).
                        //
                        // inspect() already exposed it as
                        // rulesCurrentPlayerId - but THIS block is
                        // a separate page.evaluate and never
                        // returned it, so `preShot.
                        // rulesCurrentPlayerId` read undefined and
                        // the seat assertion failed on a game that
                        // had otherwise completed correctly.
                        //
                        // Captured BEFORE the shot on purpose: it
                        // must not be derived from rules.winner
                        // afterwards, or the assertion would be
                        // circular.
                        shooterSeat: scene.rules.currentPlayerId,
                        rulesCurrentPlayerId:
                            scene.rules.currentPlayerId,
                        pottedBalls: scene.rules.pottedBalls
                            ? [...scene.rules.pottedBalls] : null,
                        activeObjectBalls:
                            typeof scene.pockets.activeObjectBalls
                                === "function"
                                ? scene.pockets
                                    .activeObjectBalls().length
                                : null,
                        ballInHandActive: scene.ballInHand
                            ? scene.ballInHand.active : null
                    };

                });

                log(`${viewport.label} BEFORE WINNING SHOT`,
                    preShot);

                // The winning shot must not be the break, and must
                // not be refused.
                expect(preShot.rulesState,
                    "the winning shot would be the break and would "
                    + "re-rack instead of ending the game")
                    .not.toBe("BREAK");

                expect(preShot.gameOver,
                    "the game is already over").toBe(false);

                expect(preShot.ballInHandActive,
                    "ball-in-hand would refuse takeShotInstant")
                    .toBe(false);

                expect(preShot.cue.speed,
                    "the cue ball has not come to rest")
                    .toBeLessThan(0.01);

                expect(preShot.eight.speed,
                    "the 8 has not come to rest")
                    .toBeLessThan(0.01);

                // ---- CP313.1F: INSTRUMENTATION SANITY ----
                //
                // Checked HERE, before the shot, so a broken probe
                // fails immediately and obviously instead of
                // surfacing as a confusing seat assertion after a
                // game that actually completed correctly.
                log(`${viewport.label} SHOOTER SEAT`, {
                    shooterSeat: preShot.shooterSeat,
                    rulesCurrentPlayerId:
                        preShot.rulesCurrentPlayerId,
                    turnState: preShot.turnState,
                    rulesState: preShot.rulesState,
                    source: "GameRules.currentPlayerId "
                        + "(GameRules.js:99, :900)"
                });

                expect([1, 2],
                    "the shooter's seat probe returned "
                    + `${preShot.shooterSeat}. GameRules`
                    + ".currentPlayerId must be 1 or 2 immediately "
                    + "before the winning shot.")
                    .toContain(preShot.shooterSeat);

                // ---- AIM AND STRIKE, THROUGH THE PUBLIC API ----
                const shot = await page.evaluate((half) => {

                    const scene = window.poolGame;

                    scene.aim.aimAtPoint(
                        scene.cueBall.getPosition(),
                        { x: half, y: 0, z: 0 });

                    // takeShotInstant is the offline strike
                    // (GameplayScene.js:2792). It runs
                    // shot.executeShot() and rules.beginShot().
                    const record = scene.takeShotInstant(0.55);

                    return {
                        record: record
                            ? {
                                power: record.power,
                                calledPocket: record.calledPocket
                            }
                            : null,
                        aim: scene.aim.direction
                            ? { x: scene.aim.direction.x,
                                z: scene.aim.direction.z }
                            : null
                    };

                }, PLAY_WIDTH / 2);

                log(`${viewport.label} SHOT`, shot);

                expect(shot.record,
                    "takeShotInstant refused the shot - the strike "
                    + "never happened").not.toBeNull();

                // ---- CP313.1B: THE AIM MUST BE THE STRAIGHT
                //      PUSH THIS SHOT IS BUILT ON ----
                //
                // cue and 8 are both on z = 0 and the pocket is
                // straight ahead, so the direction must be +x.
                // CP313.1A logged {0.707, -0.707} here - the
                // diagonal from an unmoved cue ball on the head
                // spot - and only discovered it 30 seconds later
                // when the poll timed out. This fails immediately.
                expect(shot.aim, "no aim direction").not.toBeNull();

                expect(shot.aim.x,
                    `aim.x ${shot.aim.x} is not the straight +x `
                    + "push - the cue ball is probably not where "
                    + "the staging asked for")
                    .toBeCloseTo(1, 2);

                expect(shot.aim.z,
                    `aim.z ${shot.aim.z} should be 0 for a shot `
                    + "along the z = 0 line")
                    .toBeCloseTo(0, 2);

                // ---- LET GameRules DECIDE ----
                //
                // Polled on real state, not slept on. evaluate()
                // runs when every ball has stopped
                // (GameplayScene.js:2210-2220), and only then can
                // _resolveEightBall set gameOver.
                try {

                    await expect
                        .poll(async () =>
                            (await inspect(page)).rulesGameOver, {
                            message:
                                "GameRules never reached game over "
                                + "- the 8 did not drop.",
                            timeout: 30_000,
                            intervals: [250, 500, 1000]
                        })
                        .toBe(true);

                } catch (err) {

                    // CP313.1B step 13: evidence, not a bare
                    // timeout. NOTHING about physics is changed
                    // here - this only reads positions.
                    const post = await page.evaluate((half) => {

                        const scene = window.poolGame;

                        const ballAt = (n) => {

                            const b = scene.rack.balls.find(
                                (x) => x.number === n);

                            if (!b) { return { number: n,
                                present: false }; }

                            const potted =
                                scene.pockets.isPocketed(b);

                            if (!b.body) {
                                return { number: n, potted,
                                    body: false };
                            }

                            const p = b.getPosition();
                            const v = b.body.linvel();

                            return {
                                number: n,
                                potted,
                                x: p.x, y: p.y, z: p.z,
                                vx: v.x, vy: v.y, vz: v.z,
                                speed: Math.hypot(v.x, v.y, v.z),
                                distanceToSidePocket:
                                    Math.hypot(p.x - half, p.z - 0)
                            };

                        };

                        return {
                            cue: ballAt(0),
                            eight: ballAt(8),
                            pottedBalls: scene.rules.pottedBalls
                                ? [...scene.rules.pottedBalls] : null,
                            turnState: scene.turn
                                ? scene.turn.getState() : null,
                            gameOver: scene.rules.gameOver,
                            activeObjectBalls:
                                typeof scene.pockets
                                    .activeObjectBalls === "function"
                                    ? scene.pockets
                                        .activeObjectBalls().length
                                    : null
                        };

                    }, PLAY_WIDTH / 2);

                    log(`${viewport.label} POST-SHOT DIAGNOSTIC`,
                        post);

                    throw err;

                }

                // ---- THE DOM TRANSITION, VIA THE RENDER LOOP ----
                //
                // Nothing here calls _renderGameOver. The class is
                // applied by the per-frame
                // _updateVisuals -> buildHudModel -> render chain.
                await expect
                    .poll(async () =>
                        (await inspect(page)).overShown, {
                        message:
                            "rules.gameOver is true but the "
                            + "production render never applied "
                            + ".p3d-over--show",
                        timeout: 10_000
                    })
                    .toBe(true);

                // ---- AFTER POCKET ----
                const afterPocket = await page.evaluate(() => {

                    const scene = window.poolGame;

                    const eight = scene.rack.balls.find(
                        (b) => b.number === 8);

                    return {
                        pottedBalls: scene.rules.pottedBalls
                            ? [...scene.rules.pottedBalls] : null,
                        eightPotted: eight
                            ? scene.pockets.isPocketed(eight) : null,
                        eightHasBody: eight
                            ? Boolean(eight.body) : null,
                        gameOver: scene.rules.gameOver,
                        winner: scene.rules.winner,
                        rulesState: scene.rules.state,
                        turnState: scene.turn
                            ? scene.turn.getState() : null
                    };

                });

                log(`${viewport.label} AFTER POCKET`, afterPocket);

                expect(afterPocket.pottedBalls,
                    "the 8 is not in rules.pottedBalls, so the pot "
                    + "did not reach GameRules").toContain(8);

                const after = await inspect(page);
                const model = await hudModel(page);

                // Evidence of the rendered card, per viewport.
                // Playwright creates the parent directory.
                await page.screenshot({
                    path: `test-results/cp313-1d/`
                        + `${viewport.label}-game-over.png`
                });

                console.log("[CP313.1D] screenshot "
                    + `test-results/cp313-1d/`
                    + `${viewport.label}-game-over.png`);

                log(`${viewport.label} AFTER`, {
                    rules: {
                        gameOver: after.rulesGameOver,
                        winner: after.rulesWinner,
                        currentPlayerId: after.rulesCurrentPlayerId,
                        potted: after.pottedBalls
                    },
                    hudModel: model,
                    dom: {
                        overClasses: after.overClasses,
                        overShown: after.overShown,
                        overOpacity: after.overOpacity,
                        overPointerEvents: after.overPointerEvents,
                        winnerText: after.winnerText,
                        reasonText: after.reasonText
                    },
                    cardRect: after.cardRect,
                    buttons: after.buttons,
                    overflow: after.overflow
                });

                // ---- STEP 5: NOT A MEMOISATION ACCIDENT ----
                //
                // rules -> model -> DOM, each layer agreeing with
                // the one below it.
                expect(after.rulesGameOver).toBe(true);
                expect(model.gameOver,
                    "HudModel disagrees with GameRules").toBe(true);

                expect(after.rulesWinner,
                    "GameRules named no winner").not.toBeNull();

                expect(model.winner,
                    "the model's winner does not match the rules")
                    .toBe(after.rulesWinner);

                // ---- CP313.1E: WINNER = OPPONENT OF THE ACTUAL
                //      SHOOTER, NOT A HARD-CODED SEAT ----
                //
                // The 8 was potted early, so the SHOOTER loses.
                // Which seat that is depends on the break: a foul
                // on the break passes the turn, so seat 2 may well
                // be the one taking the winning shot. Asserting
                // seat 2 unconditionally would have failed on a
                // correct game. The shooter is read from
                // rules.currentPlayerId immediately before the
                // shot (preShot), and the winner must be the other
                // seat.
                // Captured before the shot (see the SHOOTER SEAT
                // log above) and already validated as 1 or 2.
                const shooterSeat = preShot.shooterSeat;

                const expectedWinner = shooterSeat === 1 ? 2 : 1;

                expect(after.rulesWinner,
                    `seat ${shooterSeat} potted the 8 early, so the `
                    + `win belongs to seat ${expectedWinner}`)
                    .toBe(expectedWinner);

                expect(after.pottedBalls,
                    "the 8 is not recorded as potted")
                    .toContain(8);

                // ---- THE RENDERED LABEL ----
                //
                // GameplayHUD.js:1607-1611 renders
                // `${winnerName.toUpperCase()} WINS`. The wording
                // is NOT changed by this checkpoint.
                expect(after.winnerText,
                    "the card shows no winner line").toBeTruthy();

                expect(after.winnerText,
                    `the rendered label "${after.winnerText}" does `
                    + `not match the model winnerName `
                    + `"${model.winnerName}"`)
                    .toBe(model.winnerName
                        ? `${String(model.winnerName).toUpperCase()}`
                            + " WINS"
                        : "GAME OVER");

                expect(after.reasonText,
                    "the card shows no reason line").toBeTruthy();

                // ---- VISIBILITY ----
                expect(after.overShown).toBe(true);
                expect(Number(after.overOpacity),
                    "the card is shown but transparent")
                    .toBeGreaterThan(0);
                expect(after.overDisplay).not.toBe("none");
                expect(after.hudInactive,
                    "the HUD root went inactive").toBe(false);

                // ---- STEP 6: THE CARD STAYS IN THE VIEWPORT ----
                expect(after.cardRect,
                    "the card has no box").toBeTruthy();

                expect(after.cardRect.x,
                    "the card starts left of the viewport")
                    .toBeGreaterThanOrEqual(0);

                expect(after.cardRect.y,
                    "the card starts above the viewport")
                    .toBeGreaterThanOrEqual(0);

                expect(after.cardRect.right,
                    "the card runs past the right edge")
                    .toBeLessThanOrEqual(viewport.width);

                expect(after.cardRect.bottom,
                    "the card runs past the bottom edge")
                    .toBeLessThanOrEqual(viewport.height);

                expect(after.overflow.scrollWidth,
                    "horizontal overflow at game over")
                    .toBe(after.overflow.clientWidth);

                expect(after.overflow.scrollHeight,
                    "vertical overflow at game over")
                    .toBe(after.overflow.clientHeight);

                // ---- STEP 7: BUTTONS BECOME INTERACTIVE ----
                expect(after.buttons.length,
                    "no game-over buttons rendered")
                    .toBeGreaterThanOrEqual(2);

                for (const b of after.buttons) {

                    expect(b.pointerEvents,
                        `${b.text} is not interactive at game over`)
                        .toBe("auto");

                    expect(b.reachable,
                        `${b.text} is not reachable by hit test`)
                        .toBe(true);

                    expect(b.right,
                        `${b.text} runs past the right edge`)
                        .toBeLessThanOrEqual(viewport.width);

                    expect(b.bottom,
                        `${b.text} runs past the bottom edge`)
                        .toBeLessThanOrEqual(viewport.height);

                }

                expect(pageErrors,
                    "uncaught page errors:\n  "
                    + pageErrors.join("\n  ")).toEqual([]);

            } finally {

                await context.close().catch(() => {});

            }

        });

    }

});

import { test, expect } from "@playwright/test";

import { CP3134_PAIR, CP309_STAKE }
    from "./support/testEnvironment.js";

import { scratchPool }
    from "../server/tests/support/scratchDatabase.js";

// ============================================================
// AUTHORITATIVE NETWORKED GAME-OVER  (CP313.4B)
// ============================================================
//
// Two real browsers, two real accounts, one real match, one real
// shot, and the terminal verdict produced by the server's own
// Rapier simulation and GameRules.
//
// ---- WHAT IS AND IS NOT SIMULATED ----
//
// The ONLY artificial operation in this file is the CP313.4A
// rack-staging seam, pool:testStageRack, which moves balls and
// nothing else. Everything after it is production:
//
//   pool:cueBallPlaced   if authoritative state says so
//   pool:shot            the real shot event
//   pool:shotResult      the server's terminal result
//   pool:gameOver        the production terminal event(s)
//   main3d.js handlers   view transition and result surface
//
// This test never assigns winnerId, never sets gameOver, never
// touches rules state, never calls _reconcileRules, never calls
// _onGameOver, and never calls a result-view method. Every
// page.evaluate below either READS published globals or emits a
// real socket event through window.poolNetwork.socket - which is
// the same socket production uses, not an internal function.
//
// ---- THE RULE PATH BEING PROVEN ----
//
// GameRules:838-870. The 8 is potted before the shooter has
// cleared their group, so `tooEarly` is true, `lost` is true,
// foulReason is EIGHT_BALL_EARLY, and
// `result.winner = opponent.id`. PoolMatchState:987 then maps
// that seat through userIdForSeat() to a real UUID.
//
// GameRules:776-795 is why the break must already be consumed:
// on the break an 8 down is a RE-RACK and the function returns
// before anything terminal. CP313.4A refuses to stage over a
// live break (BREAK_NOT_CONSUMED), so this spec takes a real
// break shot first.
//
// ---- WHY THE SHOOTER IS NOT FORCED ----
//
// After the break, whether A or B shoots depends on whether the
// break potted anything. Forcing the turn would mean adding a
// turn mutator to the seam, which CP313.4A deliberately does not
// have. So the invariant proven here is the CP313.1F one:
//
//     expectedWinnerId = the NON-SHOOTER
//
// computed from authoritative state BEFORE the shot, and
// asserted against the authoritative winnerId after it. Which
// browser wins is derived, never assumed.
//
// ---- SETTLEMENT ----
//
// This spec proves authoritative GAME-OVER. It does NOT claim
// settlement correctness. Settlement payloads are captured and
// reported if they arrive, and the only assertions made about
// them are structural (matchId, winnerId). No balance, pot,
// stake or payout figure is asserted anywhere in this file.

const BASE_URL = "http://127.0.0.1:5173";

/**
 * The JAKARTA room, matching CP3134_PAIR's funding.
 *
 * The modifier was `high-roller` (hyphenated) until the sixteen city
 * venues (2026-12-07); the shared 32 USDT queue key is now
 * `.p3d-room--jakarta`, and CP309, CP311 and
 * gameplay-timeout all select it that way. The first draft of
 * this file wrote `--highroller`, which matched nothing and
 * failed before matchmaking on two real runs.
 */
const ROOM = ".p3d-room--jakarta .p3d-room__play";

/** main3d.js uses this class exactly once (:652). */
const SEARCH = ".p3d-overlay";

/**
 * Shot power. Comfortably above MIN_SHOT_POWER (0.02) and hard
 * enough to carry the 8 the staged distance into the pocket,
 * without being so hard that a rebound is likely if it misses.
 */
const SHOT_POWER = 0.65;

function watch(page, label) {

    const state = {
        label,
        consoleErrors: [],
        pageErrors: [],
        crashed: false
    };

    page.on("console", (m) => {
        if (m.type() === "error") {
            state.consoleErrors.push(m.text());
        }
    });

    page.on("pageerror", (e) => state.pageErrors.push(e.message));
    page.on("crash", () => { state.crashed = true; });

    return state;

}

function report(state) {
    return `[${state.label}] crashed=${state.crashed} ` +
        `pageerrors=${state.pageErrors.length} ` +
        `consoleErrors=${state.consoleErrors.length}` +
        (state.pageErrors.length
            ? "\n  " + state.pageErrors.join("\n  ") : "");
}

/** Signs in through the REAL login form. */
async function signIn(page, user, state) {

    await page.goto("/", { waitUntil: "domcontentloaded" });

    const identifier = page.getByPlaceholder("Username or email");
    const password = page.getByPlaceholder("Password");

    await expect(identifier, report(state)).toBeVisible();

    await identifier.fill(user.username);
    await password.fill(user.password);

    const [response] = await Promise.all([
        page.waitForResponse((r) =>
            r.url().includes("/api/auth/login") &&
            r.request().method() === "POST"),
        page.getByRole("button", { name: "SIGN IN" }).click()
    ]);

    expect(
        response.status(),
        `[${state.label}] login returned ${response.status()}`
    ).toBe(200);

    await expect(page.locator(".p3d-lobby"), report(state))
        .toBeVisible();

    // The lobby opens on its modes (2X/4X/8X/16X); choosing 2X
    // shows the venue carousel and its PLAY buttons.
    await page.locator(".p3d-lobby__mode--2x").click();

}

// ============================================================
// EVENT INSTRUMENTATION - INSTALLED BEFORE THE TERMINAL SHOT
// ============================================================
//
// This is the part the brief calls critical. main3d.js's own
// pool:gameOver handler runs backToLobby() and swaps the view,
// so by the time anything is visible the live state has already
// been torn down. The payloads have to be captured as they
// arrive, on the socket, before any of that.
//
// socket.onAny is a socket.io LISTENER. It observes; it does not
// intercept, reorder, suppress or modify. Production's own
// handlers are untouched and still run.
async function installEventTap(page) {

    await page.evaluate(() => {

        const net = window.poolNetwork;

        if (!net || !net.socket) {
            throw new Error("no socket to tap");
        }

        if (window.__cp3134) {
            return;
        }

        const tap = {
            shotResult: [],
            gameOver: [],
            turnChanged: [],
            matchVoided: [],
            order: []
        };

        window.__cp3134 = tap;

        net.socket.onAny((event, payload) => {

            if (event === "pool:shotResult") {
                tap.shotResult.push(payload);
                tap.order.push(event);
            } else if (event === "pool:gameOver") {
                tap.gameOver.push(payload);
                tap.order.push(event);
            } else if (event === "pool:turnChanged") {
                tap.turnChanged.push(payload);
                tap.order.push(event);
            } else if (event === "pool:matchVoided") {
                tap.matchVoided.push(payload);
                tap.order.push(event);
            }

        });

    });

}

/** Reads the captured payloads back out. */
function readTap(page) {

    return page.evaluate(() => {

        const tap = window.__cp3134;

        if (!tap) {
            return null;
        }

        const pick = (p) => p && typeof p === "object"
            ? {
                matchId: p.matchId,
                winnerId: p.winnerId,
                gameOver: p.gameOver,
                settled: p.settled,
                settlementPending: p.settlementPending,
                status: p.status,
                foul: p.foul,
                foulReason: p.foulReason,
                legal: p.legal,
                rerack: p.rerack,
                pocketedBalls: Array.isArray(p.pocketedBalls)
                    ? [...p.pocketedBalls] : null,
                nextPlayerId: p.nextPlayerId,

                // Presence only. No figure from these is ever
                // asserted - see the settlement note in the
                // header.
                hasTotalPot: Object.hasOwn(p, "totalPot"),
                hasProgression: Object.hasOwn(p, "progression")
            }
            : null;

        return {
            shotResult: tap.shotResult.map(pick),
            gameOver: tap.gameOver.map(pick),
            turnChanged: tap.turnChanged.map(pick),
            matchVoided: tap.matchVoided.map(pick),
            order: [...tap.order]
        };

    });

}

/**
 * Everything this spec asserts about a client, in one read.
 *
 * Strictly read-only: it calls nothing that mutates and assigns
 * nothing. getComputedStyle and textContent only.
 */
function snapshot(page) {

    return page.evaluate(() => {

        const scene = window.poolGame || null;
        const net = window.poolNetwork || null;
        const adapter = scene ? scene.net : null;
        const rules = scene ? scene.rules : null;

        const shown = (selector) => {
            const el = document.querySelector(selector);
            if (!el) {
                return null;
            }
            return getComputedStyle(el).display;
        };

        // The HUD root. CP313.3C established that
        // .p3d-hud--inactive is display:none and is what removes
        // the in-match controls on a terminal transition.
        const hud = document.querySelector(".p3d-hud");

        // The result surface. MatchResultView builds
        // .p3d-over.p3d-over--show.p3d-result (MatchResultView
        // :225-236) and mounts it into the app container.
        const result = document.querySelector(".p3d-result");

        return {
            // ---- identity + match ----
            localPlayerId: adapter ? adapter.localPlayerId : null,
            adapterMatchId: adapter ? adapter.matchId : null,
            netMatchId: net ? net.matchId : null,
            currentPlayerId: adapter
                ? adapter.currentPlayerId : null,
            isMyTurn: adapter ? adapter.isMyTurn : null,

            // ---- terminal shooting state ----
            shotInProgress: adapter
                ? adapter.shotInProgress : null,
            pendingShot: adapter ? adapter.pendingShot : null,
            pendingServerResult: scene
                ? Boolean(scene._pendingServerResult) : null,
            isNetworkMatch: scene ? scene.isNetworkMatch : null,
            canPlayerShoot: scene &&
                typeof scene.canPlayerShoot === "function"
                ? scene.canPlayerShoot() : null,

            // ---- rules, reconciled by the event handler ----
            rulesGameOver: rules ? rules.gameOver : null,
            rulesWinnerSeat: rules ? rules.winner : null,
            rulesState: rules ? rules.state : null,

            // CP313.1E/1F cost two sub-checkpoints each by
            // polling a property the probe never returned. This
            // one is read by the ball-in-hand wait below, so it
            // is returned here rather than assumed.
            rulesBallInHand: rules ? rules.ballInHand : null,
            rulesOpenTable: rules ? rules.openTable : null,
            rulesPottedBalls: rules &&
                Array.isArray(rules.pottedBalls)
                ? [...rules.pottedBalls] : null,
            rulesPlayers: rules && Array.isArray(rules.players)
                ? rules.players.map((p) => ({
                    id: p.id, group: p.group
                }))
                : null,

            // ---- the client's own record of the outcome ----
            matchResult: scene && scene.matchResult
                ? {
                    winnerId: scene.matchResult.winnerId,
                    won: scene.matchResult.won,
                    settled: scene.matchResult.settled,
                    settlementPending:
                        scene.matchResult.settlementPending
                }
                : null,

            // ---- view / surfaces ----
            hudClass: hud ? hud.className : null,
            hudDisplay: hud ? getComputedStyle(hud).display : null,
            lobbyDisplay: shown(".p3d-lobby"),
            searchDisplay: shown(".p3d-overlay"),
            resultDisplay: result
                ? getComputedStyle(result).display : null,
            resultText: result ? result.textContent : null,

            // ---- THE HUD'S OWN GAME-OVER OVERLAY ----
            //
            // Scoped to .p3d-hud so it cannot pick up one of the
            // six other modals that legitimately carry
            // p3d-over--show (CP313.1A).
            //
            // CP313.4D: this used to be a single boolean built
            // from `querySelector(".p3d-hud .p3d-over--show")` -
            // i.e. CLASS PRESENCE. That is not visibility, and
            // conflating the two made the assertion below wrong;
            // see the note there. What is reported now is what
            // the browser actually renders:
            //
            //   rects === 0   the element generates no box at
            //                 all, because an ancestor is
            //                 display:none. Nothing can be seen
            //                 or clicked, whatever its own
            //                 opacity and pointer-events say.
            //
            // The class is still reported, because after
            // CP313.4C it is a useful positive signal that rules
            // reconciliation reached the render.
            hudOver: (() => {

                const el = document.querySelector(
                    ".p3d-hud .p3d-over");

                if (!el) {
                    return null;
                }

                const cs = getComputedStyle(el);

                return {
                    hasShowClass:
                        el.classList.contains("p3d-over--show"),
                    rects: el.getClientRects().length,
                    opacity: cs.opacity,
                    pointerEvents: cs.pointerEvents
                };

            })(),

            // Turn clock. Must not still be counting down.
            clockText: (() => {
                const el = document.querySelector(
                    ".p3d-hud .p3d-clock, .p3d-hud__clock");
                return el ? el.textContent : null;
            })()
        };

    });

}

/** Polls a read-only predicate. No sleeps, no fixed waits. */
async function until(page, predicate, timeoutMs, label) {

    const deadline = Date.now() + timeoutMs;
    let last = null;

    while (Date.now() < deadline) {

        last = await snapshot(page);

        if (predicate(last)) {
            return last;
        }

        await page.waitForTimeout(200);

    }

    throw new Error(
        `${label} never became true within ${timeoutMs}ms\n` +
        JSON.stringify(last, null, 2)
    );

}

let contextA = null;
let contextB = null;
let db = null;

test.afterAll(async () => {

    if (contextA) { await contextA.close(); }
    if (contextB) { await contextB.close(); }
    if (db) { await db.end(); }

});

test.describe("CP313.4B authoritative networked game-over", () => {

    test("two clients observe the same authoritative winner",
        async ({ browser }) => {

            // Two real browsers, a real break shot, a staged
            // terminal shot, server simulation for both, and the
            // full terminal transition on each client. The
            // budget follows gameplay-sync.spec.js, which
            // measured ~185s for two shots under one worker.
            test.setTimeout(240_000);

            const scratchName = process.env.E2E_SCRATCH_DB;

            expect(
                scratchName,
                "globalSetup did not publish E2E_SCRATCH_DB"
            ).toBeTruthy();

            db = scratchPool(scratchName);

            // ====================================
            // 2. TWO INDEPENDENT IDENTITIES
            // ====================================
            contextA = await browser.newContext({
                baseURL: BASE_URL });

            contextB = await browser.newContext({
                baseURL: BASE_URL });

            const pageA = await contextA.newPage();
            const pageB = await contextB.newPage();

            const stateA = watch(pageA, "A");
            const stateB = watch(pageB, "B");

            await Promise.all([
                signIn(pageA, CP3134_PAIR.a, stateA),
                signIn(pageB, CP3134_PAIR.b, stateB)
            ]);

            const roomA = pageA.locator(ROOM);
            const roomB = pageB.locator(ROOM);

            await Promise.all([
                expect(roomA, report(stateA))
                    .toBeEnabled({ timeout: 15_000 }),
                expect(roomB, report(stateB))
                    .toBeEnabled({ timeout: 15_000 })
            ]);

            // The queue key must be ours, or we could be matched
            // against another spec's waiting player. Read-only.
            const conflicting = await db.query(
                `SELECT m.id FROM matches m
                 WHERE m.mode = '1V1'
                 AND m.status = 'WAITING'
                 AND m.entry_fee = $1
                 AND m.created_at > NOW() - INTERVAL '10 minutes'
                 AND (
                     SELECT COUNT(*) FROM match_players mp
                     WHERE mp.match_id = m.id
                 ) < 2`,
                [CP309_STAKE]
            );

            expect(
                conflicting.rows,
                `another test owns the 1V1 queue key at ` +
                `entry_fee ${CP309_STAKE}`
            ).toEqual([]);

            // ---- A joins, and waits for the COMMIT barrier ----
            await roomA.click();

            await expect(
                pageA.locator(`${SEARCH} .p3d-lobby__status`),
                `A never received a committed acknowledgement` +
                `\n${report(stateA)}`
            ).toHaveText("Waiting for an opponent…",
                { timeout: 20_000 });

            await roomB.click();

            // ---- both must hold authoritative match state ----
            // currentPlayerId arrives after the match id, so
            // without it isMyTurn reads false on both clients.
            const live = (s) =>
                Boolean(s.adapterMatchId) &&
                Boolean(s.localPlayerId) &&
                Boolean(s.currentPlayerId) &&
                s.isNetworkMatch === true;

            const preA = await until(
                pageA, live, 60_000, "A never entered a live match");

            const preB = await until(
                pageB, live, 60_000, "B never entered a live match");

            // ---- THE SAME MATCH ----
            expect(
                preA.adapterMatchId,
                `A=${preA.adapterMatchId} B=${preB.adapterMatchId}`
            ).toBe(preB.adapterMatchId);

            const matchId = preA.adapterMatchId;

            // ---- TWO GENUINELY DIFFERENT IDENTITIES ----
            expect(preA.localPlayerId).toBeTruthy();
            expect(preB.localPlayerId).toBeTruthy();

            expect(
                preA.localPlayerId,
                "both browsers are the same user - the fixture " +
                "is not two clients"
            ).not.toBe(preB.localPlayerId);

            const roster = [preA.localPlayerId, preB.localPlayerId];

            // ====================================
            // CONSUME THE BREAK
            // ====================================
            //
            // Required by GameRules:776-795 and enforced by the
            // seam. A REAL shot through the real socket - this is
            // not part of the staging seam.
            const breakShooter =
                preA.isMyTurn ? pageA
                    : (preB.isMyTurn ? pageB : null);

            expect(
                breakShooter,
                "neither client holds the break"
            ).not.toBeNull();

            await installEventTap(pageA);
            await installEventTap(pageB);

            await sendShot(breakShooter, matchId, { x: 0, z: 1 });

            // The break has landed when a shot result carrying a
            // turn decision has been observed and the table is
            // idle again on BOTH clients.
            const idle = (s) =>
                s.shotInProgress === false &&
                s.pendingShot === null &&
                s.pendingServerResult === false;

            await until(pageA, idle, 90_000, "A never settled the break");
            await until(pageB, idle, 90_000, "B never settled the break");

            const afterBreakA = await snapshot(pageA);

            expect(
                afterBreakA.rulesState,
                "the break was not consumed - staging will be " +
                "refused with BREAK_NOT_CONSUMED"
            ).not.toBe("BREAK");

            expect(
                afterBreakA.rulesGameOver,
                "the break itself ended the game; this fixture " +
                "cannot continue"
            ).toBe(false);

            // ====================================
            // 3. STAGE THROUGH THE REAL SEAM
            // ====================================
            //
            // Emitted on the real socket, with an ack. Not an
            // internal function call.
            const stage = await pageA.evaluate(
                ({ id }) => new Promise((resolve, reject) => {

                    const socket = window.poolNetwork.socket;

                    const timer = setTimeout(
                        () => reject(new Error("stage ack timeout")),
                        15_000);

                    socket.emit(
                        "pool:testStageRack",
                        { matchId: id },
                        (ack) => {
                            clearTimeout(timer);
                            resolve(ack);
                        }
                    );

                }),
                { id: matchId }
            );

            expect(
                stage && stage.ok,
                `staging refused: ${JSON.stringify(stage)}`
            ).toBe(true);

            expect(stage.matchId).toBe(matchId);

            // ---- the seam declared nothing ----
            expect(stage.rules.gameOver).toBe(false);
            expect(stage.rules.winner).toBeNull();

            // ---- the prediction ----
            expect(stage.shooterId).toBeTruthy();
            expect(stage.expectedWinnerId).toBeTruthy();

            expect(
                stage.expectedWinnerId,
                "expectedWinnerId must be the NON-shooter"
            ).not.toBe(stage.shooterId);

            expect(
                roster,
                "the shooter is not one of the two clients"
            ).toContain(stage.shooterId);

            expect(
                roster,
                "the expected winner is not one of the two clients"
            ).toContain(stage.expectedWinnerId);

            // ---- geometry comes from the server ----
            expect(stage.direction).toBeTruthy();
            expect(Number.isFinite(stage.direction.x)).toBe(true);
            expect(Number.isFinite(stage.direction.z)).toBe(true);
            expect(stage.cue).toBeTruthy();
            expect(stage.eight).toBeTruthy();

            const shooterPage =
                stage.shooterId === preA.localPlayerId
                    ? pageA : pageB;

            const winnerPage =
                stage.expectedWinnerId === preA.localPlayerId
                    ? pageA : pageB;

            // ====================================
            // 4. BALL-IN-HAND, THROUGH THE REAL EVENT
            // ====================================
            //
            // CP313.4A deliberately leaves this alone, so if the
            // authoritative state says the cue ball must be
            // placed, it is placed with the production event at
            // the coordinates the seam reported.
            if (stage.ballInHandActive === true) {

                await shooterPage.evaluate(
                    ({ id, x, z }) => {

                        window.poolNetwork.socket.emit(
                            "pool:cueBallPlaced",
                            { matchId: id, x, z }
                        );

                    },
                    { id: matchId, x: stage.cue.x, z: stage.cue.z }
                );

                await until(
                    shooterPage,
                    (s) => s.rulesBallInHand !== true,
                    30_000,
                    "ball-in-hand was never resolved"
                );

            }

            // ====================================
            // 5. THE REAL TERMINAL SHOT
            // ====================================
            await sendShot(
                shooterPage, matchId, stage.direction);

            // ====================================
            // 6-7. AUTHORITATIVE EVENTS
            // ====================================
            const terminal = (s) => s.rulesGameOver === true;

            await until(pageA, terminal, 120_000,
                "A never reconciled a terminal result");

            await until(pageB, terminal, 120_000,
                "B never reconciled a terminal result");

            const tapA = await readTap(pageA);
            const tapB = await readTap(pageB);

            // ---- A) the terminal pool:shotResult ----
            const terminalResultA = tapA.shotResult.find(
                (p) => p && p.gameOver === true);

            const terminalResultB = tapB.shotResult.find(
                (p) => p && p.gameOver === true);

            expect(
                terminalResultA,
                `A saw no terminal shotResult: ` +
                `${JSON.stringify(tapA.order)}`
            ).toBeTruthy();

            expect(terminalResultB).toBeTruthy();

            expect(terminalResultA.matchId).toBe(matchId);
            expect(terminalResultA.gameOver).toBe(true);
            expect(terminalResultA.winnerId)
                .toBe(stage.expectedWinnerId);

            // The rule path actually taken. Not required to be
            // this reason for the winner proof to hold, but it
            // is what this fixture is engineered to produce, and
            // a different reason means the fixture drifted.
            expect(
                terminalResultA.rerack,
                "a re-rack means the break was not consumed"
            ).not.toBe(true);

            expect(
                terminalResultA.pocketedBalls,
                "the 8 was not potted on the terminal shot"
            ).toContain(8);

            // ---- B) the bare pool:gameOver ----
            //
            // server.js:2675 emits {matchId, winnerId} with
            // neither settled nor settlementPending. CP313.3B
            // established that main3d ignores it, which is
            // correct - but it IS on the wire and is asserted
            // here as its own thing.
            const bareA = tapA.gameOver.filter(
                (p) => p.settled === undefined &&
                       p.settlementPending === undefined);

            expect(
                bareA.length,
                `expected the bare announce: ` +
                `${JSON.stringify(tapA.gameOver)}`
            ).toBeGreaterThanOrEqual(1);

            expect(bareA[0].matchId).toBe(matchId);
            expect(bareA[0].winnerId).toBe(stage.expectedWinnerId);

            // ---- C) settled / pending pool:gameOver ----
            //
            // Captured and reported. NOT required: settlement is
            // a separate concern and may legitimately fail or
            // lag in a scratch database. No figure is asserted.
            const settledA = tapA.gameOver.filter(
                (p) => p.settled === true);

            const pendingA = tapA.gameOver.filter(
                (p) => p.settled === false &&
                       p.settlementPending === true);

            for (const payload of [...settledA, ...pendingA]) {
                expect(payload.matchId).toBe(matchId);
                expect(payload.winnerId)
                    .toBe(stage.expectedWinnerId);
            }

            // ---- pool:turnChanged, terminal form ----
            expect(
                tapA.turnChanged.length
            ).toBeGreaterThanOrEqual(1);

            // ---- no void on a decided game ----
            expect(tapA.matchVoided).toEqual([]);
            expect(tapB.matchVoided).toEqual([]);

            // ====================================
            // 8. BOTH CLIENTS, SAME WINNER
            // ====================================
            const winnerFromA = terminalResultA.winnerId;
            const winnerFromB = terminalResultB.winnerId;

            expect(winnerFromA).toBe(winnerFromB);
            expect(winnerFromA).toBe(stage.expectedWinnerId);
            expect(winnerFromB).toBe(stage.expectedWinnerId);
            expect(winnerFromA).not.toBe(stage.shooterId);

            // ====================================
            // 9. CLIENT RULE RECONCILIATION
            // ====================================
            //
            // Set by the event handler alone. Nothing in this
            // file calls _reconcileRules or assigns rules state.
            const postA = await snapshot(pageA);
            const postB = await snapshot(pageB);

            expect(postA.rulesGameOver).toBe(true);
            expect(postB.rulesGameOver).toBe(true);

            // rules.winner is a SEAT id in the client's own
            // vocabulary, so it is checked for presence and
            // consistency rather than equated with a UUID.
            expect(postA.rulesWinnerSeat).not.toBeNull();
            expect(postB.rulesWinnerSeat).not.toBeNull();

            expect(
                postA.rulesWinnerSeat,
                "the two clients disagree about the winning seat"
            ).toBe(postB.rulesWinnerSeat);

            // ====================================
            // 10. TERMINAL VIEW TRANSITION
            // ====================================
            //
            // CP313.3C: the HUD goes away because
            // syncEngineToView() calls hud.setActive(false) when
            // the view leaves VIEW.MATCH, and .p3d-hud--inactive
            // is display:none.
            const leftMatch = (s) =>
                s.hudDisplay === "none" ||
                (s.hudClass || "").includes("p3d-hud--inactive");

            const finalA = await until(
                pageA, leftMatch, 60_000,
                "A never left VIEW.MATCH");

            const finalB = await until(
                pageB, leftMatch, 60_000,
                "B never left VIEW.MATCH");

            // ---- NO STALE IN-MATCH CONTROLS (CP313.4D) ----
            //
            // This previously asserted that the HUD's game-over
            // overlay did NOT carry `p3d-over--show`. That was
            // wrong on two counts, and it is corrected here
            // rather than relaxed.
            //
            // 1. It measured a CLASS, not visibility. The
            //    overlay is built into the HUD root
            //    (GameplayHUD:1218, this.root.appendChild), and
            //    CP313.3C hides that root with
            //    `.p3d-hud.p3d-hud--inactive { display: none }`
            //    (:472). A descendant of a display:none element
            //    generates no box, so its own opacity:1 and
            //    pointer-events:auto are inert. Nothing was ever
            //    on screen; only a class name was set.
            //
            // 2. The class is CORRECT, and required elsewhere.
            //    model.gameOver comes straight from
            //    rules.gameOver (HudModel:217), and CP313.1
            //    asserts `overShown === true` for an OFFLINE
            //    game over - that overlay is the intended
            //    offline terminal surface. Demanding its absence
            //    here would have meant demanding that rules
            //    reconciliation NOT reach the render, which is
            //    the exact opposite of what CP313.4C fixed.
            //
            // The old assertion only ever passed because
            // reconciliation was broken: rules.gameOver stayed
            // false, so the class was never applied. It was
            // green for the wrong reason, sitting on top of a
            // real defect.
            //
            // What is asserted now is the invariant the comment
            // always claimed: the overlay is not REACHABLE. That
            // is strictly stronger - a genuinely visible stale
            // overlay fails this, and a harmless class does not.
            for (const [s, label] of
                [[finalA, "A"], [finalB, "B"]]) {

                expect(s.hudOver, `${label} has no HUD overlay`)
                    .not.toBeNull();

                expect(
                    s.hudOver.rects,
                    `${label}: the HUD game-over overlay is still ` +
                    `rendered after the terminal transition - ` +
                    JSON.stringify(s.hudOver)
                ).toBe(0);

            }

            // ---- AND THE RECONCILIATION DID REACH THE RENDER ----
            //
            // The positive half of the same fact, and a direct
            // DOM witness for CP313.4C: rules.gameOver became
            // true, so buildHudModel/render applied the class.
            // Before CP313.4C this was false, which is what made
            // the old assertion pass.
            for (const [s, label] of
                [[finalA, "A"], [finalB, "B"]]) {

                expect(
                    s.hudOver.hasShowClass,
                    `${label}: rules reconciled terminal but the ` +
                    `HUD never rendered it`
                ).toBe(true);

            }

            // ====================================
            // 11. LOCAL WINNER / LOSER PRESENTATION
            // ====================================
            //
            // Derived from localUserId === authoritativeWinnerId.
            // Which browser wins is NOT assumed.
            //
            // CP313.3B: MatchResultView only renders when
            // accepts() passes, which needs settled===true or
            // settlementPending===true. If neither payload
            // arrived, there is legitimately no result surface,
            // and asserting one would be asserting a settlement
            // this spec does not claim.
            const resultExpected =
                settledA.length > 0 || pendingA.length > 0;

            if (resultExpected) {

                for (const [page, label] of
                    [[pageA, "A"], [pageB, "B"]]) {

                    const s = await until(
                        page,
                        (v) => v.resultDisplay !== null &&
                               v.resultDisplay !== "none",
                        30_000,
                        `${label} never showed the result surface`);

                    const isWinner =
                        s.localPlayerId === stage.expectedWinnerId;

                    if (isWinner) {

                        expect(
                            s.resultText,
                            `${label} is the winner but was not ` +
                            `shown a victory`
                        ).toContain("VICTORY");

                    } else {

                        expect(
                            s.resultText,
                            `${label} is the loser but was not ` +
                            `shown a defeat`
                        ).toContain("DEFEAT");

                    }

                }

            }

            // Whatever the surface, the two clients must not
            // both claim to have won.
            const aWon = finalA.localPlayerId ===
                stage.expectedWinnerId;

            const bWon = finalB.localPlayerId ===
                stage.expectedWinnerId;

            expect(
                aWon !== bWon,
                "exactly one client must be the winner"
            ).toBe(true);

            // ====================================
            // 12. TERMINAL SHOOTING STATE
            // ====================================
            //
            // The same properties GameOverSettlement 6a/7a/7c and
            // MatchVoided 5c/5d assert offline, now observed in
            // two real browsers.
            for (const [s, label] of
                [[finalA, "A"], [finalB, "B"]]) {

                expect(s.pendingShot, `${label} pendingShot`)
                    .toBeNull();

                expect(s.shotInProgress, `${label} shotInProgress`)
                    .toBe(false);

                expect(
                    s.pendingServerResult,
                    `${label} pendingServerResult`
                ).toBe(false);

            }

            // ====================================
            // CLEAN RUN
            // ====================================
            expect(stateA.crashed, report(stateA)).toBe(false);
            expect(stateB.crashed, report(stateB)).toBe(false);
            expect(stateA.pageErrors, report(stateA)).toEqual([]);
            expect(stateB.pageErrors, report(stateB)).toEqual([]);

            // ---- the evidence, for the report ----
            console.log("[CP313.4B] " + JSON.stringify({
                matchId,
                clientA: preA.localPlayerId,
                clientB: preB.localPlayerId,
                shooterId: stage.shooterId,
                shooterSeat: stage.shooterSeat,
                expectedWinnerId: stage.expectedWinnerId,
                observedWinnerId: winnerFromA,
                parked: stage.parked,
                ballInHandActive: stage.ballInHandActive,
                foulReason: terminalResultA.foulReason,
                events: {
                    shotResultA: tapA.shotResult.length,
                    gameOverA: tapA.gameOver.length,
                    bareA: bareA.length,
                    settledA: settledA.length,
                    pendingA: pendingA.length,
                    turnChangedA: tapA.turnChanged.length
                }
            }, null, 2));

        });

});

/**
 * Sends a REAL pool:shot on the production socket.
 *
 * Deliberately the network event and not a UI gesture: this spec
 * is about the authoritative terminal path, and the staged
 * geometry comes from the server as a direction vector rather
 * than as a screen coordinate. CP311 already covers the pointer
 * path; duplicating it here would add a second failure mode
 * without adding proof.
 *
 * clientShotId is a fresh uuid because validateShot requires a
 * non-empty string id and refuses duplicates.
 */
async function sendShot(page, matchId, direction) {

    return page.evaluate(
        ({ id, dir, power }) => {

            const socket = window.poolNetwork.socket;

            socket.emit("pool:shot", {
                matchId: id,
                clientShotId:
                    (crypto.randomUUID
                        ? crypto.randomUUID()
                        : `cp3134-${Date.now()}-${Math.random()}`),
                direction: { x: dir.x, z: dir.z },
                power,
                englishX: 0,
                englishY: 0,
                calledPocket: null
            });

        },
        { id: matchId, dir: direction, power: SHOT_POWER }
    );

}

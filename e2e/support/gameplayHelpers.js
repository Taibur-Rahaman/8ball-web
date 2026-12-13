// ============================================================
// SHARED GAMEPLAY E2E HELPERS
// ============================================================
//
// ---- WHY THIS MODULE EXISTS ----
//
// gameplay-shot.spec.js:1700 says it plainly:
//
//   "Copied rather than imported: gameplay-sync.spec.js is a
//    SPEC, and importing across specs would make one suite's
//    helpers load the other's test registrations. Lifting them to
//    a shared support module is the right long-term home, and is
//    a separate change from making this test correct."
//
// This is that shared support module. It holds no `test()` and no
// `test.describe()`, so importing it registers nothing - which is
// the property a spec cannot offer.
//
// ---- WHAT IT IS, EXACTLY ----
//
// A VERBATIM copy of the helpers as they stand in
// gameplay-shot.spec.js. Not a reimplementation, not a
// "cleaned-up" version: the bodies are byte-identical, because
// these helpers encode several checkpoints of hard-won behaviour
// (CP64 diagnostics, CP66 authoritative capture, CP67's single
// round trip, CP75 ball-in-hand through the real UI, CP83's
// refusal detection) and paraphrasing them would quietly discard
// it.
//
// ---- THE DUPLICATION, STATED HONESTLY ----
//
// gameplay-shot.spec.js was deliberately NOT modified, so these
// bodies now exist twice: there and here. That is a real cost and
// it is temporary by intent. The finishing move is to delete the
// copies from gameplay-shot.spec.js and have it import from here
// too - a mechanical change, but one that must be made by someone
// who can RUN the suite, because the only way to prove that
// refactor is green is to execute it.
//
// Until then, treat gameplay-shot.spec.js as the source of truth:
// if a helper changes there, mirror it here.
//
// Source: e2e/gameplay-shot.spec.js

//   UNITS_PER_USDT  (lines 50-51)
//   STAKE  (lines 53-61)
//   ROOM  (lines 63-63)
//   BASE_URL  (lines 65-72)
//   SEARCH  (lines 74-80)
//   POWER_DRAG_PX  (lines 82-83)
//   EXPECTED_POWER  (lines 85-91)
//   watch  (lines 93-114)
//   report  (lines 116-124)
//   signIn  (lines 126-158)
//   gameplaySnapshot  (lines 160-245)
//   canvasGeometry  (lines 247-345)
//   ENGLISH  (lines 355-356)
//   ENGLISH_TIP  (lines 357-357)
//   englishSnapshot  (lines 359-422)
//   selectEnglish  (lines 1579-1691)
//   placementCandidates  (lines 1693-1881)
//   readBallInHand  (lines 1883-1928)
//   placeCueBallIfNeeded  (lines 1961-2315)
//   takeShotFrom  (lines 2317-2367)
//   newServerResult  (lines 2369-2448)
//   shotSettled  (lines 2484-2532)
//   FORBIDDEN_SPIN  (lines 2534-2536)
//   enteredGameplay  (lines 2538-2566)

import { expect } from "@playwright/test";

/** Mirrors src/shared/money.js. */
export const UNITS_PER_USDT = 1_000_000;

/**
 * The TOKYO entry fee (src/match/StakeConfig.js,
 * server/config/stakes.js allowlist).
 *
 * One tier per spec, because the matchmaking queue is keyed on
 * (mode, entry_fee): SYDNEY belongs to matchmaking.spec.js,
 * LISBON to two-player-match.spec.js, TOKYO to this file.
 */
export const STAKE = 8 * UNITS_PER_USDT;

export const ROOM = ".p3d-room--tokyo .p3d-room__play";

/**
 * Manually created contexts do NOT inherit the config's `use`
 * block - Playwright's own `context` fixture passes those
 * options in, and browser.newContext() on its own receives
 * none - so baseURL has to be stated. It matches
 * playwright.config.js.
 */
export const BASE_URL = "http://127.0.0.1:5173";

/**
 * The searching overlay's root class. `p3d-lobby__status` is
 * used by BOTH the searching view and LobbyView, so searching
 * selectors are scoped to `.p3d-overlay`, which main3d.js uses
 * exactly once (:652).
 */
export const SEARCH = ".p3d-overlay";

/** Drag length in pixels. power = distance / FULL_POWER_PIXELS. */
export const POWER_DRAG_PX = 50;

/**
 * FULL_POWER_PIXELS is 220 in InputController3D, so a 50px drag
 * is ~0.227 - comfortably above MIN_SHOT_POWER (0.02, both
 * client and server) and soft enough that a pot, a scratch or a
 * potted 8 are all off the table.
 */
export const EXPECTED_POWER = POWER_DRAG_PX / 220;

/** Collects everything that would make a page result a lie. */
export function watch(page, label) {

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

export function report(state) {
    return `[${state.label}] crashed=${state.crashed} ` +
        `pageerrors=${state.pageErrors.length} ` +
        `consoleErrors=${state.consoleErrors.length}` +
        (state.pageErrors.length
            ? "\n  " + state.pageErrors.join("\n  ") : "") +
        (state.consoleErrors.length
            ? "\n  " + state.consoleErrors.join("\n  ") : "");
}

/** Signs in through the REAL login form and waits for the lobby. */
export async function signIn(page, user, state) {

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
        `[${state.label}] POST /api/auth/login returned ` +
        `${response.status()}`
    ).toBe(200);

    await expect(page.locator(".p3d-lobby"), report(state))
        .toBeVisible();

    await expect(page.locator(".p3d-room"), report(state))
        .toHaveCount(16);

    // The lobby opens on its four modes (2X, 4X, 8X, 16X); the
    // venue carousel and its PLAY buttons appear once one is
    // chosen. Every spec that signs in here plays a 1v1: 2X.
    await page.locator(".p3d-lobby__mode--2x").click();

    await expect(page.locator(".p3d-lobby__venue"), report(state))
        .toBeVisible();

}

/**
 * READ-ONLY view of the gameplay handoff and the shot lifecycle.
 *
 * Every field is either rendered DOM or a global the application
 * publishes itself. Nothing is called, set or triggered.
 */
export function gameplaySnapshot(page) {

    return page.evaluate((scope) => {

        const overlay = document.querySelector(scope);
        const lobby = document.querySelector(".p3d-lobby");

        const net = window.poolNetwork || null;
        const scene = window.poolGame || null;
        const adapter = scene ? scene.net : null;

        const r = adapter ? adapter.lastServerResult : null;

        return {
            overlayDisplay: overlay
                ? getComputedStyle(overlay).display : null,
            lobbyDisplay: lobby
                ? getComputedStyle(lobby).display : null,

            netMatchId: net ? net.matchId : null,

            adapterMatchId: adapter ? adapter.matchId : null,
            localPlayerId: adapter ? adapter.localPlayerId : null,
            currentPlayerId: adapter
                ? adapter.currentPlayerId : null,
            isMyTurn: adapter ? adapter.isMyTurn : null,
            shotInProgress: adapter
                ? adapter.shotInProgress : null,
            pendingShot: adapter ? adapter.pendingShot : null,
            lastShotId: adapter ? adapter.lastShotId : null,

            // The authoritative outcome, as the SERVER reported
            // it to THIS browser. Read independently on each
            // page - never copied from the other.
            serverShotId: r ? r.serverShotId : null,
            nextPlayerId: r ? r.nextPlayerId : null,
            gameOver: r ? r.gameOver : null,
            pocketedBalls: r ? r.pocketedBalls : null,
            foul: r ? r.foul : null,
            legal: r ? r.legal : null,

            // ---- CP64: WHY THE SHOT FOULED ----
            //
            // Names taken from the wire payload
            // (PoolMatchState.resolveShot :699-724), NOT from the
            // rules object: the field is `scratch` there, while
            // GameRules calls the same thing cueBallScratch. The
            // server log prints only first/potted/foul, so these
            // four are the difference between naming the foul and
            // guessing between SCRATCH, CUE_BALL_OFF_TABLE,
            // OBJECT_BALL_OFF_TABLE and OTHER.
            //
            // railContact is here because OTHER is defined as
            // "nothing potted AND no rail contact" - without it
            // that branch cannot be confirmed or excluded.
            //
            // cueBallOffTable has no wire field of its own; it is
            // reported through foulReason, as the note at :704-710
            // states.
            //
            // Same evaluate, same round trip. Nothing added.
            foulReason: r ? r.foulReason : null,
            scratch: r ? r.scratch : null,

            // CP66: the server's own ball-in-hand verdict, not the
            // local controller flag. PoolMatchState:729.
            resultBallInHand: r ? r.ballInHand : null,
            railContact: r ? r.railContact : null,
            offTableBalls: r ? r.offTableBalls : null,
            firstContactBall: r ? r.firstContactBall : null,
            resultCueBall: r && r.cueBall
                ? { x: r.cueBall.x, z: r.cueBall.z }
                : null,
            resultBallCount: r && Array.isArray(r.balls)
                ? r.balls.length : null
        };

    }, SEARCH);

}

/**
 * Canvas geometry plus the cue ball, projected to screen space.
 *
 * ---- HOW, AND WHY IT IS NOT CHEATING ----
 * The application already exposes window.pool3d (Pool3D) and
 * window.poolGame (GameplayScene). pool3d.camera is the camera
 * the renderer actually draws with - GameplayCamera is handed
 * that same object in main3d.js and mutates it in place - so
 * projecting through it gives the pixel the player would have to
 * point at.
 *
 * A THREE.Vector3 is obtained by CLONING one the page already
 * owns (camera.position.clone()), because Rapier's
 * body.translation() returns a plain {x,y,z} with no project().
 * The clone is scratch arithmetic; the camera and the scene are
 * only read.
 *
 * Nothing here decides the shot. It converts a world position
 * into the screen coordinate a human would aim at, and the mouse
 * does the rest through the real input controller.
 */
export function canvasGeometry(page) {

    return page.evaluate(() => {

        const pool = window.pool3d;
        const game = window.poolGame;

        if (!pool || !game || !pool.renderer || !game.rack) {
            return { ok: false, reason: "engine not exposed" };
        }

        const canvas = pool.renderer.domElement;

        if (!canvas) {
            return { ok: false, reason: "no canvas" };
        }

        const rect = canvas.getBoundingClientRect();
        const cam = pool.camera;

        const cue = game.cueBall.getPosition();

        if (!cue || !Number.isFinite(cue.x)) {
            return { ok: false, reason: "no cue ball position" };
        }

        // Borrowed, then owned: clone() returns a fresh vector.
        const v = cam.position.clone();

        const project = (x, y, z) => {
            v.set(x, y, z).project(cam);
            return {
                x: rect.left + ((v.x + 1) / 2) * rect.width,
                y: rect.top + ((1 - v.y) / 2) * rect.height
            };
        };

        // The rack centroid, computed from the live object balls.
        // Aiming at it rather than at a hard-coded axis means the
        // test does not assume which end of the table the rack
        // is on.
        const objectBalls = game.rack.balls
            .filter((b) => b !== game.rack.cueBall && b.body);

        let sx = 0;
        let sz = 0;

        for (const b of objectBalls) {
            const p = b.getPosition();
            sx += p.x;
            sz += p.z;
        }

        const n = objectBalls.length || 1;
        const rack = { x: sx / n, y: cue.y, z: sz / n };

        return {
            ok: true,
            rect: {
                left: rect.left,
                top: rect.top,
                width: rect.width,
                height: rect.height
            },
            viewport: {
                width: window.innerWidth,
                height: window.innerHeight
            },
            cueWorld: { x: cue.x, y: cue.y, z: cue.z },
            rackWorld: rack,
            objectBallCount: objectBalls.length,
            cueScreen: project(cue.x, cue.y, cue.z),
            rackScreen: project(rack.x, rack.y, rack.z)
        };

    });

}

/** The english widget's root and its indicator dot. */
export const ENGLISH = ".p3d-english";

export const ENGLISH_TIP = ".p3d-english__tip";

/**
 * READ-ONLY view of the english pipeline, at the three points
 * where it can be observed from a browser.
 *
 * The three are NOT equivalent, and the difference is the whole
 * point of this section:
 *
 *   controller  what THIS client selected - proves nothing about
 *               the server, and is only ever corroboration
 *   pending     what THIS client put on the wire, readable while
 *               the shot is in flight
 *   broadcast   what the SERVER validated and sent back. On the
 *               OPPONENT's page this is the strong one: that
 *               browser sent nothing, so its copy can only have
 *               come from the server.
 */
export function englishSnapshot(page) {

    return page.evaluate(() => {

        const scene = window.poolGame || null;
        const adapter = scene ? scene.net : null;
        const ui = scene ? scene.englishUI : null;
        const p = scene ? scene.lastShotPayload : null;
        const pending = adapter ? adapter.pendingShot : null;

        const tip = document.querySelector(".p3d-english__tip");
        const root = document.querySelector(".p3d-english");

        return {
            present: Boolean(root),

            controller: scene && scene.shot
                ? { x: scene.shot.englishX, y: scene.shot.englishY }
                : null,

            widget: ui ? { x: ui.x, y: ui.y } : null,

            tipTransform: tip ? tip.style.transform : null,

            classes: root ? root.className : null,

            pending: pending
                ? {
                    englishX: pending.englishX,
                    englishY: pending.englishY,
                    keys: Object.keys(pending).sort()
                }
                : null,

            broadcast: p
                ? {
                    shotId: p.shotId,
                    serverShotId: p.serverShotId,
                    englishX: p.englishX,
                    englishY: p.englishY,
                    keys: Object.keys(p).sort()
                }
                : null
        };

    });

}

/**
 * Puts a tip offset on the ball with a REAL mouse press.
 *
 * The widget's geometry is measured, never assumed: it is 96px on
 * desktop and 78px below the mobile breakpoint, and hard-coding
 * either would make this test a description of one stylesheet
 * rather than of the control.
 *
 * The screen point is derived with the SAME inversion the widget
 * applies - screen y grows downward, englishY grows upward toward
 * follow - so this helper states the mapping independently rather
 * than trusting it.
 *
 * @param {number} ux -1..1, lateral
 * @param {number} uy -1..1, vertical; +1 is FOLLOW, -1 is DRAW
 */
export async function selectEnglish(page, ux, uy, state) {

    // ---- CP67: ONE ROUND TRIP, NOT TWO ----
    //
    // This used to be `expect(locator).toBeVisible()` followed by
    // `locator.boundingBox()` - two separate browser round trips
    // asking two questions about the SAME element at two different
    // instants. At the measured cost of a live-scene round trip
    // that was ~4.7s spent to learn something one call answers.
    //
    // Both facts now come from one poll over one evaluate, so they
    // also describe the same moment - which removes a real (if
    // unlikely) race where the widget was visible on the first
    // call and re-laid-out before the second.
    //
    // The wait is still a POLL on observable state with the same
    // 15s ceiling, not a sleep: the widget is created when the HUD
    // mounts and may genuinely not be there on the first look.
    //
    // Nothing about the gesture below changed. Still a real mouse.
    let box = null;

    await expect
        .poll(async () => {

            box = await page.evaluate((sel) => {

                const el = document.querySelector(sel);

                if (!el) {
                    return null;
                }

                const r = el.getBoundingClientRect();

                // Visible means laid out AND not display:none -
                // the same two things toBeVisible() checks.
                if (r.width <= 0 || r.height <= 0) {
                    return null;
                }

                if (el.offsetParent === null &&
                    getComputedStyle(el).position !== "fixed") {
                    return null;
                }

                return {
                    x: r.left, y: r.top,
                    width: r.width, height: r.height
                };

            }, ENGLISH);

            return box !== null;

        }, {
            message:
                `${state.label}: the english widget never appeared ` +
                `laid out and visible\n${report(state)}`,
            timeout: 15_000
        })
        .toBe(true);

    expect(
        box,
        `${state.label}: the english widget has no bounding box - ` +
        `it is attached but not laid out\n${report(state)}`
    ).not.toBeNull();

    expect(
        Math.min(box.width, box.height),
        `${state.label}: the english widget has no size: ` +
        JSON.stringify(box)
    ).toBeGreaterThan(0);

    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    const r = Math.min(box.width, box.height) / 2;

    // Inset from the rim. On the boundary the disc clamp is
    // active and sub-pixel rounding decides whether it fires, so
    // the assertion would be about float noise rather than about
    // the control. 0.9 is unambiguously inside.
    const INSET = 0.9;

    const point = {
        x: cx + ux * INSET * r,
        y: cy - uy * INSET * r
    };

    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    await page.mouse.up();

    return { box, point, centre: { x: cx, y: cy }, radius: r };

}

/**
 * ============================================================
 * CP75 - BALL IN HAND, THROUGH THE REAL UI
 * ============================================================
 *
 * Ported from gameplay-sync.spec.js (placementCandidates,
 * readBallInHand, placeCueBallIfNeeded) with the behaviour
 * unchanged. That spec has been playing fouled tables with these
 * for several checkpoints; this one never adopted them, which is
 * the whole of the CP74 failure.
 *
 * Copied rather than imported: gameplay-sync.spec.js is a SPEC,
 * and importing across specs would make one suite's helpers load
 * the other's test registrations. Lifting them to a shared
 * support module is the right long-term home, and is a separate
 * change from making this test correct.
 *
 * ---- WHY CANDIDATES AND NOT ONE COMPUTED SPOT ----
 *
 * This test does not know the placement rules and must not
 * reimplement them - that would be a second, divergent copy of
 * something GameRules already owns. So it offers points and lets
 * the APPLICATION judge them, exactly as a human does: move the
 * ghost until it stops reading as invalid.
 *
 * The first candidate is where the cue ball already is. After a
 * non-scratch foul it is still on the table, so that spot is by
 * definition occupiable. The ring candidates exist for a scratch,
 * where there is no current position to reuse.
 */
export function placementCandidates(page) {

    return page.evaluate(() => {

        const scene = window.poolGame || null;
        const pool = window.pool3d;

        if (!pool || !pool.renderer || !scene || !scene.rack) {
            return { ok: false, reason: "engine not exposed" };
        }

        const canvas = pool.renderer.domElement;

        if (!canvas) {
            return { ok: false, reason: "no canvas" };
        }

        const rect = canvas.getBoundingClientRect();
        const cam = pool.camera;
        const v = cam.position.clone();

        const project = (x, y, z) => {
            v.set(x, y, z).project(cam);
            return {
                x: rect.left + ((v.x + 1) / 2) * rect.width,
                y: rect.top + ((1 - v.y) / 2) * rect.height
            };
        };

        const live = scene.rack.balls.filter(
            (b) => b !== scene.rack.cueBall && b.body &&
                !(scene.pockets && scene.pockets.isPocketed(b)));

        if (live.length === 0) {
            return { ok: false, reason: "no object balls" };
        }

        const sample = live[0].getPosition();

        let sx = 0;
        let sz = 0;

        for (const b of live) {
            const q = b.getPosition();
            sx += q.x;
            sz += q.z;
        }

        const cx = sx / live.length;
        const cz = sz / live.length;

        // ---- CP82: ASK THE APPLICATION, IN ONE ROUND TRIP ----
        //
        // CP81 proved the cost. The helper used to project every
        // candidate to screen, then hover each one with a real
        // mouse.move plus a readBallInHand evaluate to learn
        // whether it was legal. On the CP79 run the first NINE
        // were BALL_OVERLAP - the break barely disturbed the rack,
        // so the centroid sits inside the pack and every short
        // radius lands on a ball - and those eighteen round trips
        // consumed B's entire legitimate 30s turn. The server
        // forfeited B between candidate 5 and candidate 6, which
        // is the whole of the CP79/CP80 "overlay" mystery.
        //
        // The candidates are built from WORLD coordinates and only
        // then projected, so legality can be decided here, before
        // anything is projected and before the pointer moves at
        // all. No screen->world conversion is needed or invented.
        //
        // ---- WHY THIS IS SAFE TO CALL IN A LOOP ----
        //
        // canPlaceCueBall() (BallInHandController:127-229) is a
        // pure predicate: it reads the position, the table
        // constants, pocketPositions() and the live object balls,
        // and returns a fresh {valid, reason}. It assigns nothing
        // to `this`, moves no mesh, touches no physics, sends no
        // message and does not write previewPosition or lastCheck
        // - updatePreview() does that (:269), and this does not
        // call it.
        //
        // The test still does not decide what is legal. It asks
        // the application, using the application's own method, and
        // then performs a REAL mouse gesture at a point the
        // application has already accepted.
        const bih = scene.ballInHand;

        if (!bih || typeof bih.canPlaceCueBall !== "function") {
            return { ok: false, reason: "no ball-in-hand controller" };
        }

        const world = [];

        const cue = scene.rack.cueBall;

        const cuePotted =
            scene.pockets && scene.pockets.isPocketed(cue);

        if (cue && cue.body && !cuePotted) {
            const p = cue.getPosition();
            if (p && Number.isFinite(p.x)) {
                world.push({ x: p.x, y: p.y, z: p.z });
            }
        }

        for (const r of [0.30, 0.50, 0.70]) {
            for (const [dx, dz] of [
                [0, -1], [0, 1], [-1, 0], [1, 0],
                [-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7], [0.7, 0.7]
            ]) {
                world.push({
                    x: cx + dx * r,
                    y: sample.y,
                    z: cz + dz * r
                });
            }
        }

        // ---- THE REST OF THE BED ----
        //
        // After a break foul ball-in-hand is restricted to the
        // kitchen, behind the head string (BallInHandController
        // HEAD_STRING_Z = PLAY_LENGTH / 4, toward +z), and every
        // point above sits around the rack at the other end. With
        // the balls 15% larger a soft break is often ILLEGAL_BREAK,
        // so a coarse grid over the whole bed follows, nearest the
        // head spot first. canPlaceCueBall still decides each one.
        // Bed: PLAY_WIDTH 4.8 x PLAY_LENGTH 9.6 (PoolTable.js).
        const grid = [];
        for (let gx = -2.0; gx <= 2.0001; gx += 0.5) {
            for (let gz = -4.2; gz <= 4.2001; gz += 0.6) {
                grid.push({ x: gx, z: gz });
            }
        }
        grid.sort((a, b) =>
            Math.hypot(a.x, a.z - 2.7) - Math.hypot(b.x, b.z - 2.7));
        for (const g of grid) {
            world.push({ x: g.x, y: sample.y, z: g.z });
        }

        // Only x and z are passed, exactly as updatePreview does
        // (:269-272), so canPlaceCueBall applies its own cloth
        // height default rather than a height this test chose.
        const points = [];

        let examined = 0;

        for (const w of world) {

            examined += 1;

            const check = bih.canPlaceCueBall({ x: w.x, z: w.z });

            if (!check.valid) {
                continue;
            }

            const screen = project(w.x, w.y, w.z);

            points.push({
                x: screen.x,
                y: screen.y,
                world: { x: w.x, z: w.z },
                reason: check.reason
            });

        }

        return {
            ok: true,
            rect: {
                left: rect.left, top: rect.top,
                width: rect.width, height: rect.height
            },
            offered: world.length,
            examined,
            points
        };

    });

}

/** Whether THIS page is currently holding the cue ball. */
export function readBallInHand(page) {

    return page.evaluate(() => {

        const scene = window.poolGame || null;

        const bih = scene ? scene.ballInHand : null;

        return {
            active: Boolean(bih && bih.active),

            // The application's OWN verdict on the hovered spot.
            // The test never decides what is legal.
            hoverValid: Boolean(
                bih && bih.lastCheck && bih.lastCheck.valid),

            rulesBallInHand: Boolean(
                scene && scene.rules && scene.rules.ballInHand),

            // ---- CP77: THE TWO FIELDS THAT SEPARATE A FROM B ----
            //
            // place() re-runs canPlaceCueBall against
            // previewPosition and returns {placed:false} WITHOUT
            // calling end() when it refuses. The helper never saw
            // that verdict, so a refusal and a server re-arm
            // looked identical from outside.
            //
            // lastCheck.reason is a PLACEMENT.* code the
            // application already maintains; previewPosition is
            // the point place() would actually use. Same evaluate,
            // no extra round trip.
            reason: bih && bih.lastCheck
                ? bih.lastCheck.reason : null,

            previewPosition: bih && bih.previewPosition
                ? {
                    x: bih.previewPosition.x,
                    z: bih.previewPosition.z
                }
                : null
        };

    });

}

/** CP280 diagnostic: line separator for the timeline print. */
const EOL280 = "\n";

export async function placeCueBallIfNeeded(page, state, label) {

    // ---- CP280: DIAGNOSTIC TIMESTAMPS ONLY ----
    //
    // CP279 measured this whole function at 19,086ms with only
    // ONE interval timed inside it - searchEvaluateMs, 2,574ms -
    // leaving ~16,512ms unattributed. Nothing in the candidate
    // loop below was timestamped, so source inspection alone
    // cannot say whether that time is one slow await, twelve
    // rejected candidates, or the final clear poll.
    //
    // These marks are performance.now() reads in the TEST
    // process. They add no page.evaluate, no round trip, no
    // sleep, no branch and no assertion; every mark is taken
    // immediately before or after an await that was already
    // there. Control flow, coordinates, timeouts, poll intervals
    // and the selected candidate are byte-for-byte unchanged.
    //
    // DELETE THIS ONCE THE PLACEMENT BUDGET IS UNDERSTOOD.
    const t0 = performance.now();
    const marks280 = [];
    const mark280 = (label280) => {
        marks280.push([label280, performance.now() - t0]);
    };

    mark280("START");

    const before = await readBallInHand(page);

    mark280("BALL_IN_HAND_READ");

    if (!before.active) {
        return false;
    }

    console.log(
        `[CP75 PLACE] ${label}: ball-in-hand active; placing`);

    const searchStarted = performance.now();

    mark280("SEARCH_START");

    const spots = await placementCandidates(page);

    const searchMs = Math.round(performance.now() - searchStarted);

    mark280("SEARCH_DONE");

    expect(
        spots.ok,
        `${label}: cannot derive a placement point: ` +
        `${spots.reason}\n${report(state)}`
    ).toBe(true);

    console.log(
        `[CP82 PLACE SEARCH] ${label} ` +
        `candidates=${spots.offered} ` +
        `examined=${spots.examined} ` +
        `validCandidates=${spots.points.length} ` +
        `selected=${spots.points.length > 0
            ? `(${Math.round(spots.points[0].x)},` +
              `${Math.round(spots.points[0].y)})`
            : "none"} ` +
        `searchEvaluateMs=${searchMs}`
    );

    // No legal spot exists. Fail by name rather than hovering a
    // position the application has already refused.
    expect(
        spots.points.length,
        `${label}: no legal ball-in-hand placement candidate ` +
        `found - the application refused all ${spots.offered} ` +
        `offered positions\n${report(state)}`
    ).toBeGreaterThan(0);

    let tried = 0;

    for (const point of spots.points) {

        tried += 1;

        // Off-canvas candidates are skipped rather than clicked -
        // a click outside the canvas is not a placement gesture.
        const onCanvas =
            point.x >= spots.rect.left &&
            point.x <= spots.rect.left + spots.rect.width &&
            point.y >= spots.rect.top &&
            point.y <= spots.rect.top + spots.rect.height;

        if (!onCanvas) {
            continue;
        }

        console.log(
            `[CP82 PLACEMENT] ${label} ` +
            `selected=(${Math.round(point.x)},` +
            `${Math.round(point.y)}) ` +
            `world=${JSON.stringify(point.world)} ` +
            `appVerdict=${JSON.stringify(point.reason)}`
        );

        mark280(`C${tried}_HOVER_START`);

        // Hover. This is what drives the application's own
        // placement preview, and it is what place() will read as
        // previewPosition. Still a real mouse move.
        await page.mouse.move(point.x, point.y);

        mark280(`C${tried}_HOVER_DONE`);

        // ---- CP82: ONE CONFIRMATION, NOT A SEARCH ----
        //
        // The batch filter already had the application accept this
        // world position, so this is not a probe - it confirms the
        // hover landed where the filter expected, which is the one
        // thing the projection could get wrong. On the happy path
        // this is a single round trip for a single candidate,
        // against eighteen for nine rejections in CP79.
        const hovered = await readBallInHand(page);

        mark280(`C${tried}_VALIDATE_DONE`);

        console.log(
            `[CP77 CANDIDATE ${tried}] ${label} ` +
            `point=(${Math.round(point.x)},${Math.round(point.y)}) ` +
            `hoverValid=${hovered.hoverValid} ` +
            `reason=${JSON.stringify(hovered.reason)} ` +
            `preview=${JSON.stringify(hovered.previewPosition)} ` +
            `active=${hovered.active}`
        );

        if (!hovered.hoverValid) {
            mark280(`C${tried}_REJECTED`);
            continue;
        }

        await page.mouse.down();

        mark280(`C${tried}_MOUSEDOWN`);

        // ---- CP78: DID THE CANVAS RECEIVE THE PRESS? ----
        //
        // THE decisive read, and it must happen between down and
        // up because isPowering only exists in that interval.
        //
        // InputController3D binds pointerdown to the RENDERER'S
        // CANVAS (:106-108) but pointermove and pointerup to
        // WINDOW (:110-116). That asymmetry is why CP77's evidence
        // is self-consistent and still inconclusive:
        //
        //   hoverValid=true proves the MOVE was processed - but a
        //   window listener fires whatever is stacked above the
        //   canvas, so it says nothing about the PRESS.
        //
        // _onPointerUp returns at `if (!this.isPowering)` (:319)
        // having done nothing and said nothing. onCancel never
        // fires, placeCueBall() is never called, place() is never
        // reached, and lastCheck stays exactly as the hover left
        // it - VALID - which is precisely what CP77 saw.
        //
        // So:
        //   isPowering true   the canvas took the press; onCancel
        //                     WILL fire on mouse-up -> B or C
        //   isPowering false  the press went elsewhere, and
        //                     elementAtAim names what took it -> A
        //
        // inputSnapshot already reads isPowering, inputEnabled,
        // touchAiming, isOrbiting and elementFromPoint. Existing
        // helper, existing fields, no production change and no
        // method invoked.
        //
        // A page.evaluate does not move the pointer or change
        // button state, and _onPointerMove is not fired, so power
        // stays 0 however long the button is held. The gesture is
        // unchanged.
        const midPress = await inputSnapshot(page, point);

        mark280(`C${tried}_MIDPRESS_READ`);

        console.log(
            `[CP78 MID-PRESS] ${label} ` +
            `isPowering=${midPress.isPowering} ` +
            `inputEnabled=${midPress.inputEnabled} ` +
            `touchAiming=${midPress.touchAiming} ` +
            `isOrbiting=${midPress.isOrbiting} ` +
            `elementAtAim=${JSON.stringify(midPress.elementAtAim)} ` +
            `aimHitsCanvas=${midPress.aimHitsCanvas} ` +
            `ballInHandActive=${midPress.ballInHandActive} ` +
            `turnState=${JSON.stringify(midPress.turnState)}`
        );

        await page.mouse.up();

        mark280(`C${tried}_MOUSEUP`);

        // ---- CP77: THE PRESS IS NOT ASSUMED TO HAVE WORKED ----
        //
        // place() refuses silently - {placed:false}, no end(), no
        // throw - so the only way to know is to look immediately
        // afterwards. If `active` is still true here, place()
        // rejected previewPosition and `reason` says why. Nothing
        // is called into the application; this reads state it
        // already maintains.
        const afterPress = await readBallInHand(page);

        mark280(`C${tried}_AFTERPRESS_READ`);

        console.log(
            `[CP77 AFTER PRESS] ${label} ` +
            `active=${afterPress.active} ` +
            `rulesBallInHand=${afterPress.rulesBallInHand} ` +
            `hoverValid=${afterPress.hoverValid} ` +
            `reason=${JSON.stringify(afterPress.reason)} ` +
            `preview=${JSON.stringify(afterPress.previewPosition)}`
        );

        // Observable completion, from state the application
        // already maintains - no sleep, no fixed delay.
        //
        // ---- CP77: DISTINGUISHING A FROM B ----
        //
        // sawCleared records whether `active` was EVER observed
        // false during the poll. That is the whole discrimination:
        //
        //   never false      place() refused          -> A
        //   false then true  cleared, then re-armed   -> B
        //
        // GameplayScene:1515-1518 calls ballInHand.begin() again
        // whenever an authoritative state arrives with
        // ballInHand=true for this player, so B is a real path and
        // a poll that only reports its final value cannot see it.
        let sawCleared = false;
        let last = afterPress;

        try {

            await expect
                .poll(async () => {

                    const s = await readBallInHand(page);

                    last = s;

                    if (s.active === false) {
                        sawCleared = true;
                    }

                    return s.active === false &&
                        s.rulesBallInHand === false;

                }, {
                    message:
                        `${label}: the cue ball was placed but ` +
                        `ball-in-hand never cleared\n${report(state)}`,
                    timeout: 10_000
                })
                .toBe(true);

        } catch (error) {

            error.message +=
                `\n[CP78 VERDICT] ${
                    sawCleared
                        ? "D - ball-in-hand CLEARED and then came " +
                          "back. place() succeeded and an " +
                          "authoritative state re-armed it via " +
                          "GameplayScene:1515-1518."
                        : midPress.isPowering === false
                            ? "A - THE CANVAS NEVER RECEIVED THE " +
                              "PRESS. isPowering was false while " +
                              "the button was down, so " +
                              "_onPointerUp returned at :319, " +
                              "onCancel never fired and " +
                              "placeCueBall() was never called. " +
                              "elementAtAim=" +
                              JSON.stringify(midPress.elementAtAim) +
                              " is what took the pointerdown " +
                              "instead. lastCheck stayed VALID " +
                              "because nothing ever re-checked it."
                            : "B or C - the canvas DID take the " +
                              "press (isPowering=true), so onCancel " +
                              "fired and placeCueBall() ran. Either " +
                              "ballInHand.active was false at the " +
                              "guard (:3323) or place() re-checked " +
                              "previewPosition and refused it."
                }` +
                `\n[CP78 MID-PRESS] isPowering=${
                    midPress.isPowering} ` +
                `elementAtAim=${
                    JSON.stringify(midPress.elementAtAim)} ` +
                `aimHitsCanvas=${midPress.aimHitsCanvas}` +
                `\n[CP77 FINAL] active=${last.active} ` +
                `rulesBallInHand=${last.rulesBallInHand} ` +
                `hoverValid=${last.hoverValid} ` +
                `reason=${JSON.stringify(last.reason)} ` +
                `preview=${JSON.stringify(last.previewPosition)} ` +
                `candidate=(${Math.round(point.x)},` +
                `${Math.round(point.y)}) ` +
                `afterPressActive=${afterPress.active}`;

            throw error;

        }

        mark280(`C${tried}_CLEAR_POLL_DONE`);

        console.log(`[CP75 PLACE] ${label}: cue ball placed`);

        // ---- CP280: THE TIMELINE, DIAGNOSTIC ONLY ----
        //
        // Printed after the placement has already completed,
        // so nothing here can change the outcome it reports.
        // Absolute ms from function entry, and the delta from
        // the previous mark - the delta column is the one that
        // names the expensive await.
        console.log(
            `${EOL280}[CP280 PLACEMENT] ${label}` +
            `  (searchEvaluateMs=${searchMs}, ` +
            `candidatesTried=${tried})${EOL280}` +
            marks280.map(([m, at], i) => {
                const prev = i === 0 ? 0 : marks280[i - 1][1];
                return `  ${String(Math.round(at))
                    .padStart(7)}ms  +${String(
                    Math.round(at - prev)).padStart(6)}ms  ${m}`;
            }).join(EOL280) + EOL280
        );

        return true;

    }

    // Every candidate was refused. Failing loudly beats shooting
    // into a state the application has said is illegal.
    //
    // CP77: the final read says WHY - hoverValid was false on
    // every candidate, and `reason` carries the PLACEMENT.* code
    // the application rejected them with.
    const exhausted = await readBallInHand(page);

    expect(
        false,
        `${label}: no candidate placement was accepted by the ` +
        `application (${spots.points.length} offered, ` +
        `${tried} on-canvas)\n` +
        `[CP77 EXHAUSTED] active=${exhausted.active} ` +
        `rulesBallInHand=${exhausted.rulesBallInHand} ` +
        `hoverValid=${exhausted.hoverValid} ` +
        `reason=${JSON.stringify(exhausted.reason)} ` +
        `preview=${JSON.stringify(exhausted.previewPosition)}\n` +
        report(state)
    ).toBe(true);

    return false;

}

/**
 * One real shot, aimed the way the break above is aimed.
 *
 * A separate helper rather than a refactor of the inline break:
 * that block is the checkpoint-7 subject and is left byte-for-byte
 * alone, so a failure here can never be confused with a
 * regression in it.
 */
export async function takeShotFrom(page, state, label) {

    // ---- SHOT CLOCK (2026-12-06) ----
    //
    // A networked break is refused until BOTH tables are up - the
    // server starts the match clock then (server/net/ShotClock.js)
    // and the turn clock begins to run. Waiting for it here keeps
    // a fast first browser from shooting into a refusal while the
    // second is still booting. Offline (no adapter) there is no
    // clock and nothing to wait for.
    await expect.poll(
        () => page.evaluate(() => {
            const net = window.pool3d && window.pool3d.physics &&
                window.pool3d.physics.net;
            return !net || !net.turnClock ||
                net.turnClock.isRunning() === true;
        }),
        {
            message: `${label}: the match clock never started - is ` +
                "the second table up?\n" + report(state),
            timeout: 45_000
        }
    ).toBe(true);

    const geo = await canvasGeometry(page);

    expect(
        geo.ok,
        `${label}: canvas geometry unavailable: ${geo.reason}\n` +
        report(state)
    ).toBe(true);

    expect(
        geo.objectBallCount,
        `${label}: no object balls left to aim at`
    ).toBeGreaterThan(0);

    const aim = geo.rackScreen;

    const onCanvas =
        aim.x >= geo.rect.left &&
        aim.x <= geo.rect.left + geo.rect.width &&
        aim.y >= geo.rect.top &&
        aim.y <= geo.rect.top + geo.rect.height;

    expect(
        onCanvas,
        `${label}: the aim target does not project onto the ` +
        `canvas: ${JSON.stringify(geo.rect)}`
    ).toBe(true);

    const midY = geo.rect.top + geo.rect.height / 2;

    const dragY = aim.y > midY
        ? aim.y - POWER_DRAG_PX
        : aim.y + POWER_DRAG_PX;

    await page.mouse.move(aim.x, aim.y);
    await page.mouse.down();
    await page.mouse.move(aim.x, dragY);
    await page.mouse.up();

    return geo;

}

/**
 * Waits for an authoritative result NEWER than the one this page
 * already had. Event/state polling, never a sleep.
 */
export async function newServerResult(page, state, label, previousId) {

    // ---- CP64 DIAGNOSTIC ----
    //
    // The poll already fetches a FULL snapshot on every iteration
    // and then discards everything except serverShotId. This keeps
    // the last one so a failure can say WHAT the client was
    // holding, rather than only that it was not newer.
    //
    // No extra page.evaluate, no extra round trip, and the
    // predicate below is byte-for-byte unchanged.
    //
    // The field that matters is pendingShot. sendShot() sets it
    // BEFORE it emits and only a server reply clears it, so:
    //
    //   null      the press never reached the shot path - nothing
    //             was ever sent
    //   non-null  a shot WAS sent and no reply came back
    //
    // Those are different failures with different fixes, and the
    // message alone cannot tell them apart.
    let last = null;

    try {

        await expect
            .poll(
                async () => {

                    const s = await gameplaySnapshot(page);

                    last = s;

                    return s.serverShotId !== previousId &&
                        s.serverShotId !== null;

                },
                {
                    message:
                        `${label} never received an authoritative ` +
                        `result newer than ${previousId}\n` +
                        report(state),
                    intervals: [250, 500, 1000],
                    timeout: 45_000
                }
            )
            .toBe(true);

    } catch (error) {

        // Appended, never replaced: the original assertion text and
        // its call site stay exactly as they were.
        error.message +=
            `\n[${label} last snapshot] ` +
            `serverShotId=${JSON.stringify(
                last ? last.serverShotId : null)} ` +
            `currentPlayerId=${JSON.stringify(
                last ? last.currentPlayerId : null)} ` +
            `isMyTurn=${JSON.stringify(
                last ? last.isMyTurn : null)} ` +
            `pendingShot=${JSON.stringify(
                last ? last.pendingShot : null)} ` +
            `shotInProgress=${JSON.stringify(
                last ? last.shotInProgress : null)} ` +
            `gameOver=${JSON.stringify(
                last ? last.gameOver : null)} ` +
            `lastShotId=${JSON.stringify(
                last ? last.lastShotId : null)} ` +
            `adapterMatchId=${JSON.stringify(
                last ? last.adapterMatchId : null)}`;

        throw error;

    }

}

/**
 * Waits for the shot lifecycle to close on this page - server
 * answer AND local replay.
 *
 * ---- WHY THE TURN STATE IS PART OF IT ----
 * The visual replay advances at most MAX_STEPS_PER_FRAME *
 * FIXED_TIMESTEP = 33.3ms of simulated time per RENDERED frame,
 * so below ~30fps it runs slower than real time. Under a software
 * WebGL renderer with a trace screencast attached that is easily
 * the case, and the previous predicate - adapter fields only -
 * declared the shot settled while the browser was still
 * animating. The next gesture then landed on a saturated main
 * thread and its input acknowledgement was starved.
 *
 * ---- THE WATCHDOG PATH COUNTS AS SETTLED ----
 * Deliberately expressed as "no longer SHOOTING or BALLS_MOVING"
 * rather than "reached SHOT_COMPLETE". A replay that finishes
 * normally passes through SHOT_COMPLETE; one the 30s watchdog
 * abandons goes turn.reset() -> WAITING -> turn.ready() ->
 * AIMING and never visits it. Both are legitimate ends of a shot
 * and this must accept either, or it would hang on exactly the
 * fallback production provides.
 */
export function shotSettled(page, state, label) {

    return expect
        .poll(
            async () => {

                const s = await replaySnapshot(page);

                return s.shotInProgress === false &&
                    s.pendingShot === null &&
                    s.turnState !== "SHOOTING" &&
                    s.turnState !== "BALLS_MOVING";

            },
            {
                message:
                    `${label}'s shot lifecycle never closed - the ` +
                    "server answer and the local replay must both " +
                    `be done\n${report(state)}`,
                intervals: [250, 500, 1000],
                timeout: 30_000
            }
        )
        .toBe(true);

}

/** No client may ever put a raw angular velocity on the wire. */
export const FORBIDDEN_SPIN =
    /\b(omega|angularVelocity|angVel|spinX|spinY|spinZ)\b/i;

/** Waits for the handoff into gameplay to be COMPLETE. */
export function enteredGameplay(page, state) {

    return expect
        .poll(async () => {

            const s = await gameplaySnapshot(page);

            // adapterMatchId is set only by
            // GameplayScene.initializeNetwork(), reached only
            // from paidGame:started; currentPlayerId only from
            // pool:syncState. Neither can be true without the
            // server.
            return Boolean(
                s.overlayDisplay === "none" &&
                s.lobbyDisplay === "none" &&
                s.adapterMatchId &&
                s.currentPlayerId
            );

        }, {
            message:
                `${state.label} never completed the gameplay ` +
                `handoff.\n${report(state)}`,
            timeout: 30_000
        })
        .toBe(true);

}

/**
 * ============================================================
 * CP64 DIAGNOSTIC ONLY - READ-ONLY, NO ASSERTIONS
 * ============================================================
 *
 * Every gate on the real-mouse shot path, read in ONE evaluate so
 * they all describe the same instant. Nothing here is asserted;
 * this exists to tell four failures apart that today all look
 * identical from outside the browser:
 *
 *   A  the pointer never reaches _onPointerUp at all
 *   B  _onPointerUp reaches one of its silent early returns
 *   C  net.sendShot() ran and pendingShot exists
 *   D  the server got the shot and rejected or dropped it
 *
 * ---- WHAT MAKES THIS READ-ONLY ----
 * Five methods are CALLED: canPlayerShoot(), canShoot(),
 * isAuthoritative(), turn.getState() and turn.canAim(). All five
 * are pure predicates over state this snapshot is already
 * reading - none of them sets a field, emits an event or touches
 * the socket. Everything else is a plain property read.
 *
 * ---- elementFromPoint IS THE ONE THAT SETTLES A ----
 * _onPointerDown is bound to the RENDERER'S CANVAS, while
 * pointermove and pointerup are bound to window. So a press that
 * lands on any element stacked above the canvas never sets
 * isPowering, and the later window-level pointerup then returns
 * at `if (!this.isPowering)` having done nothing and said
 * nothing. Asking the DOM what is actually under the aim pixel is
 * the only way to see that from here.
 *
 * @param {object|null} aimPoint - the pixel the stroke will use
 */
// eslint-disable-next-line no-unused-vars
// ---- CP67: RETAINED, NOT CALLED ----
//
// Every caller was removed once the gates it exists to prove were
// proven. It is kept because it is the tool that ended a six-phase
// investigation into a silent input path, and re-deriving it the
// next time a gesture goes missing would cost far more than the
// lines it occupies. Call it at the point of failure.
function inputSnapshot(page, aimPoint = null) {

    return page.evaluate((aim) => {

        const scene = window.poolGame || null;
        const pool = window.pool3d || null;
        const adapter = scene ? scene.net : null;
        const input = scene ? scene.input : null;
        const ui = scene ? scene.englishUI : null;
        const root = document.querySelector(".p3d-english");

        const canvas = pool && pool.renderer
            ? pool.renderer.domElement
            : null;

        let elementAtAim = null;
        let aimHitsCanvas = null;

        if (
            aim &&
            typeof document.elementFromPoint === "function"
        ) {

            const el = document.elementFromPoint(aim.x, aim.y);

            elementAtAim = el
                ? el.tagName + (
                    el.className
                        ? "." + String(el.className)
                            .trim().split(/\s+/).join(".")
                        : ""
                )
                : null;

            aimHitsCanvas = Boolean(el && canvas && el === canvas);

        }

        const r = adapter ? adapter.lastServerResult : null;

        return {

            // ---- adapter / authority ----
            adapterMatchId: adapter ? adapter.matchId : null,
            localPlayerId: adapter ? adapter.localPlayerId : null,
            currentPlayerId: adapter
                ? adapter.currentPlayerId : null,
            isMyTurn: adapter ? adapter.isMyTurn : null,
            connected: adapter ? adapter.connected : null,
            isAuthoritative: adapter
                ? adapter.isAuthoritative() : null,
            adapterCanShoot: adapter ? adapter.canShoot() : null,
            shotInProgress: adapter
                ? adapter.shotInProgress : null,
            pendingShot: adapter ? adapter.pendingShot : null,
            lastShotId: adapter ? adapter.lastShotId : null,

            // ---- the authoritative result, if any ----
            serverShotId: r ? r.serverShotId : null,
            gameOver: r ? r.gameOver : null,
            resultBallInHand: r ? r.ballInHand : null,

            // ---- scene-level gates, in the order onRelease
            //      asks them ----
            ballInHandActive: scene && scene.ballInHand
                ? scene.ballInHand.active : null,
            isNetworkMatch: scene ? scene.isNetworkMatch : null,
            canPlayerShoot: scene ? scene.canPlayerShoot() : null,

            turnState: scene && scene.turn
                ? scene.turn.getState() : null,
            turnCanAim: scene && scene.turn
                ? scene.turn.canAim() : null,

            // The vector sendShot() would snapshot. A zero or
            // stale direction here means onAim never fired, which
            // is a DIFFERENT failure from the shot not being sent.
            aimDirection: scene && scene.aim && scene.aim.direction
                ? {
                    x: scene.aim.direction.x,
                    z: scene.aim.direction.z
                }
                : null,

            // ---- CP83: DID THE SERVER REFUSE IT? ----
            //
            // GameplayScene:326 keeps the last pool:shotRejected
            // payload. If B's stroke reached the wire and the
            // server said no - NOT_BALL_IN_HAND, NOT_YOUR_TURN,
            // INVALID_POWER, INVALID_DIRECTION - this is the only
            // place that says so. Nothing has ever read it, which
            // is why a refused shot and a shot that was never sent
            // have looked identical all checkpoint.
            //
            // pendingShot separates them further: sendShot() sets
            // it BEFORE emitting, and only a server reply clears
            // it. null with no rejection means nothing was sent.
            lastRejection: scene && scene.lastRejection
                ? {
                    reason: scene.lastRejection.reason ?? null,
                    shotId: scene.lastRejection.shotId ?? null
                }
                : null,

            // ---- shot controller ----
            englishX: scene && scene.shot
                ? scene.shot.englishX : null,
            englishY: scene && scene.shot
                ? scene.shot.englishY : null,
            calledPocket: scene && scene.shot
                ? scene.shot.calledPocket : null,
            shotPower: scene && scene.shot
                ? scene.shot.power : null,

            // ---- raw input controller: the early-return flags ----
            inputEnabled: input ? input.enabled : null,
            isPowering: input ? input.isPowering : null,
            inputPower: input ? input.power : null,
            powerOrigin: input && input.powerOrigin
                ? { x: input.powerOrigin.x, y: input.powerOrigin.y }
                : null,
            touchAiming: input ? input.touchAiming : null,
            touchMode: input ? input.touchMode : null,
            isOrbiting: input ? input.isOrbiting : null,

            // ---- the english widget's own pointer state ----
            //
            // dragging or a non-null pointerId here AFTER the
            // widget gesture would mean the widget still owns the
            // pointer, and its setPointerCapture(root) would be
            // retargeting the canvas press away from the canvas.
            englishDragging: ui ? ui.dragging : null,
            englishPointerId: ui ? ui.pointerId : null,
            englishClasses: root ? root.className : null,

            // ---- what the aim pixel would ACTUALLY hit ----
            elementAtAim,
            aimHitsCanvas

        };

    }, aimPoint);

}

/**
 * The two halves of "this shot is over", read together.
 *
 * They are NOT the same thing, and the difference is what made
 * the first run of this section time out:
 *
 *   adapter   shotInProgress / pendingShot, cleared the instant
 *             pool:shotResult arrives - i.e. THE SERVER ANSWERED
 *   turn      the local state machine, still SHOOTING or
 *             BALLS_MOVING while THIS BROWSER replays the stroke
 *
 * A browser can be adapter-clear and still be several seconds of
 * replay behind. Both are read in one evaluate so they describe
 * the same moment.
 */
function replaySnapshot(page) {

    return page.evaluate(() => {

        const scene = window.poolGame || null;
        const adapter = scene ? scene.net : null;

        return {
            shotInProgress: adapter
                ? adapter.shotInProgress : null,
            pendingShot: adapter ? adapter.pendingShot : null,
            turnState: scene && scene.turn
                ? scene.turn.getState() : null
        };

    });

}

import { test, expect } from "@playwright/test";

import { CP342_PAIR } from "./support/testEnvironment.js";

import {
    BASE_URL,
    ROOM,
    SEARCH,
    watch,
    report,
    signIn,
    gameplaySnapshot,
    enteredGameplay,
    englishSnapshot,
    selectEnglish,
    takeShotFrom,
    newServerResult,
    placeCueBallIfNeeded,
    shotSettled
} from "./support/gameplayHelpers.js";

// ============================================================
// CP342 - FOUR-SHOT ENGLISH ISOLATION
// ============================================================
//
// ---- WHAT THIS PROVES ----
//
// One shot proves english reaches the server. It does NOT prove
// english is ISOLATED: a client that leaked the previous
// shooter's spin into its own next shot would pass a one-shot
// test every time. Isolation is a property of the SECOND shot
// onwards, and of the handover between them.
//
// So this plays four real authoritative shots, A -> B -> A -> B,
// each with a deliberately different non-zero english, and checks
// two things at every handover:
//
//   the incoming shooter's live english starts at exactly {0,0}
//   the outgoing shooter's authoritative english did not become
//   the incoming shooter's
//
// ---- WHY THE OPPONENT'S COPY IS THE STRONG EVIDENCE ----
//
// englishSnapshot() reads three points, and they are not
// equivalent (see its own doc in support/gameplayHelpers.js). On
// the SHOOTER's page `broadcast` could in principle be echoed
// from local state. On the OPPONENT's page it cannot: that
// browser sent nothing, so its copy of englishX/englishY can only
// have come from the server. Every shot below asserts the
// opponent's copy, not just the shooter's.
//
// ---- HELPERS ARE IMPORTED, NOT COPIED ----
//
// gameplay-shot.spec.js:1700 explains why specs must not import
// each other: it would load the other suite's test registrations.
// support/gameplayHelpers.js exists to break that trade-off - it
// holds the same helper bodies and registers no tests. This spec
// therefore reuses the REAL, checkpoint-hardened mechanics
// (CP67's english gesture, CP75's ball-in-hand, CP64/CP66's
// authoritative capture) rather than a second implementation of
// them.
//
// ---- THE SHOTS DO NOT NEED TO BE LEGAL ----
//
// Nothing here scores. takeShotFrom aims at the rack with a fixed
// power drag and whatever happens, happens: a miss, a foul, a
// pot. placeCueBallIfNeeded handles ball-in-hand through the real
// UI when the previous shot fouled, exactly as gameplay-shot does.
// No server result is faked and the network is never bypassed.

const LABEL = "CP342 four-shot English isolation — A to B to A to B";

/**
 * The four english selections, in unit-disc coordinates.
 *
 * selectEnglish's own contract (gameplayHelpers, the doc above
 * it): ux is -1..1 horizontal, uy is -1..1 vertical, +1 is
 * FOLLOW and -1 is DRAW.
 *
 * They are deliberately far apart and in four different
 * directions, so "the next shooter inherited the last one" cannot
 * hide inside a small numeric difference: draw vs follow differ in
 * the SIGN of y, side has y = 0 and a non-zero x, and the
 * diagonal is non-zero in both with x negative.
 */
const SHOTS = Object.freeze([
    Object.freeze({
        n: 1, who: "A", name: "DRAW",
        ux: 0.0, uy: -0.6,
        expect: (e) => e.y < -0.1 && Math.abs(e.x) < 0.1
    }),
    Object.freeze({
        n: 2, who: "B", name: "FOLLOW",
        ux: 0.0, uy: 0.6,
        expect: (e) => e.y > 0.1 && Math.abs(e.x) < 0.1
    }),
    Object.freeze({
        n: 3, who: "A", name: "SIDE",
        ux: 0.6, uy: 0.0,
        expect: (e) => e.x > 0.1 && Math.abs(e.y) < 0.1
    }),
    Object.freeze({
        n: 4, who: "B", name: "DIAGONAL",
        ux: -0.45, uy: -0.45,
        expect: (e) => e.x < -0.1 && e.y < -0.1
    })
]);

// The wire is JSON, so a value that survives untouched arrives
// bit-identical. The tolerance is here for a server that
// legitimately clamps or rounds - it is far tighter than the
// distance between any two of the four selections above, so it
// can never let an inherited value pass as a fresh one.
const EPS = 1e-6;

/** Every english reading this spec compares, in one place. */
function vec(source) {

    if (!source) {
        return null;
    }

    const x = source.x !== undefined ? source.x : source.englishX;
    const y = source.y !== undefined ? source.y : source.englishY;

    return {
        x: typeof x === "number" ? x : null,
        y: typeof y === "number" ? y : null
    };

}

const show = (v) => v === null
    ? "null"
    : `{x:${v.x}, y:${v.y}}`;

const isZero = (v) =>
    v !== null && Math.abs(v.x) < EPS && Math.abs(v.y) < EPS;

const same = (a, b) =>
    a !== null && b !== null &&
    Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS;

/** Polls until this page believes it is the shooter. */
async function waitForTurn(client, timeout = 30_000) {

    let last = null;

    await expect
        .poll(async () => {

            last = await gameplaySnapshot(client.page);

            return last.isMyTurn === true;

        }, {
            message:
                `${client.label}: never became the shooter\n` +
                `last snapshot: ${JSON.stringify(last)}\n` +
                report(client.state),
            timeout
        })
        .toBe(true);

    return last;

}

async function isShooter(client) {

    const s = await gameplaySnapshot(client.page);

    return s.isMyTurn === true;

}

/**
 * Settles the table so the incoming shooter can actually AIM:
 * ball-in-hand is resolved here, before any english is selected.
 *
 * ---- CP342-D: WHY THIS IS SEPARATE, AND WHY IT COMES FIRST ----
 *
 * The first real run failed with "B: selecting FOLLOW left english
 * at zero". The cause was ordering, not the gesture.
 *
 * A's break fouls, so B receives ball-in-hand. While that is
 * pending, GameplayScene._syncEnglishGate() (:2853-2870, called
 * every frame from the step loop at :3029) calls
 * englishUI.setEnabled(false), and CueBallEnglishUI adds
 * `.p3d-english--disabled`, whose rule is
 *
 *     opacity: 0.34; pointer-events: none;      (:124-127)
 *
 * That is correct production behaviour - spin entry is meaningless
 * while the cue ball has not been placed yet. The bug was that
 * CP342 called selectEnglish() first and clicked a control the app
 * had deliberately switched off. selectEnglish's own visibility
 * poll cannot see this: it checks the bounding box, zero size and
 * display/offsetParent, none of which pointer-events affects.
 *
 * So placement now happens BEFORE selection, and the gate releases
 * on the next frame.
 *
 * ---- CP513: AND THE SHOOTER'S OWN REPLAY MUST HAVE ENDED ----
 *
 * Placement may happen while the shooter is still replaying the
 * previous shot. The held result is applied when that replay ends,
 * and applying it re-arms the stroke (shot.reset(),
 * _rearmEnglishUI()) - english selected before then is wiped, and
 * the server receives zero. So after placing, wait for the table
 * to settle and for the english gate to be open before selecting.
 */
async function settleForAiming(shooter) {

    const placed = await placeCueBallIfNeeded(
        shooter.page, shooter.state, shooter.label);

    await shotSettled(shooter.page, shooter.state, shooter.label);

    await expect
        .poll(
            () => shooter.page.evaluate(() => {
                const root = document.querySelector(".p3d-english");
                return Boolean(root) && !root.classList
                    .contains("p3d-english--disabled");
            }),
            {
                message:
                    `${shooter.label}: the english gate never ` +
                    `opened after the table settled\n` +
                    report(shooter.state),
                intervals: [100, 250, 500],
                timeout: 10_000
            }
        )
        .toBe(true);

    return placed;

}

/**
 * Refuses to gesture at an english widget that cannot receive the
 * gesture.
 *
 * ---- WHY THIS EXISTS RATHER THAN A HELPER CHANGE ----
 *
 * support/gameplayHelpers.js is a byte-verbatim copy of the
 * gameplay-shot helpers, and that fidelity is exactly what makes
 * it safe to trust; editing selectEnglish there would break it.
 * So the check lives here, in CP342's own code.
 *
 * Without it a disabled widget fails silently and surfaces three
 * assertions later as "english is zero", which is what cost CP342-C
 * a whole diagnostic round trip. With it, the failure names itself.
 */
async function assertEnglishAcceptsInput(client) {

    const gate = await client.page.evaluate(() => {

        const root = document.querySelector(".p3d-english");

        if (!root) {
            return { present: false };
        }

        const cs = getComputedStyle(root);

        return {
            present: true,
            classes: root.className,
            pointerEvents: cs.pointerEvents,
            opacity: cs.opacity,
            disabled: root.classList
                .contains("p3d-english--disabled")
        };

    });

    expect(
        gate.present,
        `${client.label}: the english widget is not in the DOM`
    ).toBe(true);

    expect(
        gate.disabled,
        `${client.label}: the english widget is DISABLED ` +
        `(classes="${gate.classes}", pointer-events=` +
        `${gate.pointerEvents}, opacity=${gate.opacity}). ` +
        `GameplayScene gates it on ball-in-hand - the table was ` +
        `not settled before selecting english.\n` +
        report(client.state)
    ).toBe(false);

    expect(
        gate.pointerEvents,
        `${client.label}: the english widget has ` +
        `pointer-events=${gate.pointerEvents}, so a real mouse ` +
        `gesture cannot reach it (classes="${gate.classes}")\n` +
        report(client.state)
    ).not.toBe("none");

    return gate;

}

/**
 * One real shot: the real mouse stroke, then the authoritative
 * echo on BOTH pages.
 *
 * CP342-D moved ball-in-hand OUT of here and into
 * settleForAiming(), which every caller now runs BEFORE selecting
 * english. See that function for why.
 *
 * Returns the two independently-read broadcasts.
 */
async function playShot(shooter, other, previousServerShotId) {

    await takeShotFrom(shooter.page, shooter.state, shooter.label);

    await newServerResult(
        shooter.page, shooter.state, shooter.label,
        previousServerShotId);

    await newServerResult(
        other.page, other.state, other.label,
        previousServerShotId);

    await shotSettled(shooter.page, shooter.state, shooter.label);

    const [shooterSnap, otherSnap] = await Promise.all([
        englishSnapshot(shooter.page),
        englishSnapshot(other.page)
    ]);

    return { shooterSnap, otherSnap };

}

/**
 * Hands the turn over, re-shooting with the SAME english if the
 * shooter kept it.
 *
 * ---- WHY A RETRY, AND WHY IT REUSES THE SAME ENGLISH ----
 *
 * takeShotFrom aims at the rack. Usually that misses or fouls and
 * the turn passes, which is what the A->B->A->B sequence assumes.
 * But potting is legal gameplay and keeps the turn, and a test
 * that failed on a lucky pot would be flaky through no fault of
 * the code under test.
 *
 * The extra shot deliberately carries the SAME english rather
 * than none. A zero-english filler would leave the "previous
 * authoritative english" at {0,0}, and the isolation invariant
 * below only bites when the previous value was NON-zero - so a
 * filler would quietly defuse the very check this spec exists
 * for. Re-selecting the same value keeps it armed.
 */
async function handOver(from, to, english, serverShotId, maxExtra = 3) {

    let id = serverShotId;
    let extra = 0;

    for (let i = 0; i <= maxExtra; i += 1) {

        if (await isShooter(to)) {
            return { serverShotId: id, extra };
        }

        expect(
            await isShooter(from),
            `neither ${from.label} nor ${to.label} holds the turn ` +
            `after shot ${id}\n${report(from.state)}`
        ).toBe(true);

        console.log(
            `[CP342 HANDOVER] ${from.label} kept the turn after ` +
            `shot ${id} (likely a pot); re-shooting with the same ` +
            `english to pass it (extra ${extra + 1}/${maxExtra})`);

        // CP342-D: settle first. A retry shot can equally follow a
        // foul, so the same english gate applies here as in the
        // main flow.
        await settleForAiming(from);

        await assertEnglishAcceptsInput(from);

        await selectEnglish(
            from.page, english.ux, english.uy, from.state);

        const result = await playShot(from, to, id);

        id = result.shooterSnap.broadcast.serverShotId;
        extra += 1;

    }

    expect(
        await isShooter(to),
        `${to.label} never received the turn after ${maxExtra} ` +
        `extra shots\n${report(from.state)}`
    ).toBe(true);

    return { serverShotId: id, extra };

}

/** No console errors, no page errors, on either client. */
function assertClean(clients, when) {

    for (const c of clients) {

        expect(
            c.state.crashed,
            `${c.label} crashed ${when}`
        ).toBe(false);

        expect(
            c.state.pageErrors,
            `${c.label} page errors ${when}: ` +
            c.state.pageErrors.join("; ")
        ).toEqual([]);

        expect(
            c.state.consoleErrors || [],
            `${c.label} console errors ${when}: ` +
            (c.state.consoleErrors || []).join("; ")
        ).toEqual([]);

    }

}

test.describe("CP342 english isolation", () => {

    test(LABEL, async ({ browser }) => {

        // Four authoritative shots and two engine boots.
        test.slow();

        let contextA = null;
        let contextB = null;

        try {

            contextA = await browser.newContext({ baseURL: BASE_URL });
            contextB = await browser.newContext({ baseURL: BASE_URL });

            const pageA = await contextA.newPage();
            const pageB = await contextB.newPage();

            const stateA = watch(pageA, "A");
            const stateB = watch(pageB, "B");

            const A = { page: pageA, state: stateA, label: "A" };
            const B = { page: pageB, state: stateB, label: "B" };

            const clients = [A, B];

            // Independent contexts, independent cookie jars,
            // different accounts - only the matchmaking clicks are
            // ordered.
            await Promise.all([
                signIn(pageA, CP342_PAIR.a, stateA),
                signIn(pageB, CP342_PAIR.b, stateB)
            ]);

            const proA = pageA.locator(ROOM);
            const proB = pageB.locator(ROOM);

            // LobbyView arms its rooms only once GET
            // /api/wallet/me has landed.
            await Promise.all([
                expect(proA, report(stateA))
                    .toBeEnabled({ timeout: 15_000 }),
                expect(proB, report(stateB))
                    .toBeEnabled({ timeout: 15_000 })
            ]);

            await proA.click();

            // "Looking for an opponent…" is optimistic and set
            // BEFORE the emit. "Waiting for an opponent…" is set
            // by AppShell._onJoined, which the server emits only
            // after join1v1 COMMITs - so only the second means the
            // queue row actually exists.
            await expect(
                pageA.locator(`${SEARCH} .p3d-lobby__status`),
                `A never received a committed acknowledgement\n` +
                report(stateA)
            ).toHaveText("Waiting for an opponent…",
                { timeout: 20_000 });

            await proB.click();

            await enteredGameplay(pageA, stateA);
            await enteredGameplay(pageB, stateB);

            assertClean(clients, "after the gameplay handoff");

            // ====================================================
            // The run
            // ====================================================

            const openingA = await waitForTurn(A);

            expect(
                openingA.isMyTurn,
                "A is not the opening shooter; this spec is " +
                "written A -> B -> A -> B and the seat order came " +
                "out the other way\n" + report(stateA)
            ).toBe(true);

            let serverShotId = null;
            let previousAuthoritative = null;
            let previousShooterLabel = null;

            const observed = [];
            let extraShots = 0;

            for (const shot of SHOTS) {

                const shooter = shot.who === "A" ? A : B;
                const other = shot.who === "A" ? B : A;

                // ---- THE HANDOVER CHECKS ----
                //
                // Read BEFORE this shooter selects anything, so
                // they describe what the client was holding when
                // the turn arrived.
                const live = await englishSnapshot(shooter.page);

                const liveController = vec(live.controller);
                const liveWidget = vec(live.widget);

                if (shot.n > 1) {

                    console.log(
                        `\n[CP342 TURN${shot.n} START]\n` +
                        `${shooter.label} live=` +
                        `${show(liveController)} ` +
                        `widget=${show(liveWidget)}`);

                    expect(
                        isZero(liveController),
                        `${shooter.label} did not start its turn at ` +
                        `zero english: controller=` +
                        `${show(liveController)}\n` +
                        report(shooter.state)
                    ).toBe(true);

                    expect(
                        isZero(liveWidget),
                        `${shooter.label}'s english WIDGET did not ` +
                        `reset: ${show(liveWidget)}\n` +
                        report(shooter.state)
                    ).toBe(true);

                    // The invariant, stated exactly as the brief
                    // does: it applies only when the previous
                    // authoritative english was non-zero, because
                    // {0,0} == {0,0} is not evidence of a leak.
                    if (!isZero(previousAuthoritative)) {

                        expect(
                            same(previousAuthoritative,
                                liveController),
                            `${shooter.label} INHERITED ` +
                            `${previousShooterLabel}'s ` +
                            `authoritative english ` +
                            `${show(previousAuthoritative)} as its ` +
                            `own live value\n` +
                            report(shooter.state)
                        ).toBe(false);

                    }

                }

                // ---- SETTLE, THEN SELECT (CP342-D) ----
                //
                // Ball-in-hand is resolved BEFORE any english is
                // chosen. The handover reads above deliberately
                // still happen first: they describe what the
                // client was holding when the turn ARRIVED, which
                // is the stale-english question, and placing the
                // cue ball must not be allowed to mask it.
                const placed = await settleForAiming(shooter);

                if (placed) {

                    console.log(
                        `[CP342 TURN${shot.n} PLACEMENT] ` +
                        `${shooter.label} had ball-in-hand and ` +
                        `placed the cue ball before selecting ` +
                        `english`);

                }

                // Now the widget must be able to receive a real
                // gesture. If it cannot, say so here rather than
                // three assertions later.
                await assertEnglishAcceptsInput(shooter);

                // ---- SELECT ----
                await selectEnglish(
                    shooter.page, shot.ux, shot.uy, shooter.state);

                const selectedSnap =
                    await englishSnapshot(shooter.page);

                const selected = vec(selectedSnap.controller);

                expect(
                    selected,
                    `${shooter.label}: no controller english after ` +
                    `selecting ${shot.name}\n${report(shooter.state)}`
                ).not.toBeNull();

                expect(
                    isZero(selected),
                    `${shooter.label}: selecting ${shot.name} left ` +
                    `english at zero - the gesture did not take\n` +
                    report(shooter.state)
                ).toBe(false);

                // The selection is in the intended direction, not
                // merely non-zero. Without this a widget that
                // always produced the same vector would pass.
                expect(
                    shot.expect(selected),
                    `${shooter.label}: ${shot.name} produced ` +
                    `${show(selected)}, which is not in the ` +
                    `expected direction`
                ).toBe(true);

                // ---- SHOOT ----
                const { shooterSnap, otherSnap } =
                    await playShot(shooter, other, serverShotId);

                const shooterBroadcast = shooterSnap.broadcast;
                const otherBroadcast = otherSnap.broadcast;

                expect(
                    shooterBroadcast,
                    `${shooter.label}: no authoritative broadcast`
                ).not.toBeNull();

                expect(
                    otherBroadcast,
                    `${other.label}: no authoritative broadcast - ` +
                    `the opponent never received the shot`
                ).not.toBeNull();

                const authShooter = vec(shooterBroadcast);
                const authOther = vec(otherBroadcast);

                console.log(
                    `\n[CP342 SHOT${shot.n}]\n` +
                    `selected=${show(selected)} (${shot.name})\n` +
                    `authoritative=${show(authShooter)}\n` +
                    `A=${show(shot.who === "A"
                        ? authShooter : authOther)}\n` +
                    `B=${show(shot.who === "B"
                        ? authShooter : authOther)}\n` +
                    `serverShotId=${shooterBroadcast.serverShotId}`);

                // ---- THE AUTHORITATIVE ASSERTIONS ----

                expect(
                    same(authShooter, selected),
                    `${shooter.label}: the server's english ` +
                    `${show(authShooter)} does not match what ` +
                    `${shooter.label} selected ${show(selected)}`
                ).toBe(true);

                // The strong one: this browser sent nothing, so
                // its copy can only have come from the server.
                expect(
                    same(authOther, selected),
                    `${other.label} received english ` +
                    `${show(authOther)} but ${shooter.label} sent ` +
                    `${show(selected)} - the two clients do not ` +
                    `agree on the authoritative value`
                ).toBe(true);

                // ---- ID MONOTONICITY, BOTH CLIENTS ----

                expect(
                    otherBroadcast.serverShotId,
                    `the clients disagree on serverShotId: ` +
                    `${shooter.label}=` +
                    `${shooterBroadcast.serverShotId} ` +
                    `${other.label}=${otherBroadcast.serverShotId}`
                ).toBe(shooterBroadcast.serverShotId);

                expect(
                    typeof shooterBroadcast.serverShotId
                ).toBe("number");

                if (serverShotId !== null) {

                    expect(
                        shooterBroadcast.serverShotId,
                        `serverShotId did not advance: was ` +
                        `${serverShotId}, now ` +
                        `${shooterBroadcast.serverShotId}`
                    ).toBeGreaterThan(serverShotId);

                }

                expect(
                    typeof shooterBroadcast.shotId
                ).not.toBe("undefined");

                assertClean(clients, `after shot ${shot.n}`);

                // ---- NO LOCAL AUTHORITY ----
                //
                // The authoritative result must have come from the
                // server, and the proof is that the OPPONENT holds
                // the same serverShotId - a locally-simulated shot
                // cannot produce one on a browser that never sent
                // anything. Asserted above; recorded here so the
                // requirement is not merely implied.
                const afterShooter =
                    await gameplaySnapshot(shooter.page);

                expect(
                    afterShooter.pendingShot,
                    `${shooter.label}: pendingShot was not cleared ` +
                    `by the server reply - the shot may not have ` +
                    `been authoritative`
                ).toBeNull();

                observed.push({
                    n: shot.n,
                    who: shot.who,
                    name: shot.name,
                    selected,
                    authoritative: authShooter,
                    serverShotId: shooterBroadcast.serverShotId
                });

                serverShotId = shooterBroadcast.serverShotId;
                previousAuthoritative = authShooter;
                previousShooterLabel = shooter.label;

                // ---- HAND OVER ----
                if (shot.n < SHOTS.length) {

                    const nextShot = SHOTS[shot.n];

                    const nextShooter =
                        nextShot.who === "A" ? A : B;

                    const handover = await handOver(
                        shooter, nextShooter, shot,
                        serverShotId);

                    serverShotId = handover.serverShotId;
                    extraShots += handover.extra;

                    await waitForTurn(nextShooter);

                }

            }

            // ====================================================
            // Closing evidence
            // ====================================================

            const ids = observed.map((o) => o.serverShotId);

            for (let i = 1; i < ids.length; i += 1) {

                expect(
                    ids[i],
                    `serverShotId is not monotonic: ` +
                    `${JSON.stringify(ids)}`
                ).toBeGreaterThan(ids[i - 1]);

            }

            // Every one of the four authoritative values is
            // distinct. This is what "isolation" finally means: if
            // any shooter had inherited its predecessor's spin,
            // two of these would be equal.
            for (let i = 0; i < observed.length; i += 1) {

                for (let j = i + 1; j < observed.length; j += 1) {

                    expect(
                        same(observed[i].authoritative,
                            observed[j].authoritative),
                        `shots ${observed[i].n} (` +
                        `${observed[i].name}) and ${observed[j].n} ` +
                        `(${observed[j].name}) produced the SAME ` +
                        `authoritative english ` +
                        `${show(observed[i].authoritative)}`
                    ).toBe(false);

                }

            }

            console.log(
                `\n[CP342 FINAL]\n` +
                `shotIds=${ids.join(",")}\n` +
                `extraHandoverShots=${extraShots}\n` +
                `englishIsolation=PASS`);

            assertClean(clients, "at the end of the run");

        } finally {

            if (contextA) {
                await contextA.close().catch(() => {});
            }

            if (contextB) {
                await contextB.close().catch(() => {});
            }

        }

    });

});

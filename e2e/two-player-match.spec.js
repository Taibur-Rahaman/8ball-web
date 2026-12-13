import { test, expect } from "@playwright/test";

import { MATCH_USER_A, MATCH_USER_B }
    from "./support/testEnvironment.js";

// The scratch-only pool factory. It re-runs assertNotProduction()
// on the database name before handing back a connection, so this
// import cannot reach pool_platform even if E2E_SCRATCH_DB were
// wrong.
import { scratchPool }
    from "../server/tests/support/scratchDatabase.js";

// ============================================================
// TWO-PLAYER MATCH -> GAMEPLAY HANDOFF - CHECKPOINT 5
// ============================================================
//
// Two real Chromium contexts, two funded players, one match.
//
//   A: login -> LISBON click -> WAITING match, seat 1
//   B: login -> LISBON click -> joins A's match, seat 2
//   both: paidMatch:ready -> paidGame:started
//         -> leave SEARCHING -> enter the live table
//         -> authoritative state arrives -> A breaks
//
// ---- WHAT THIS DELIBERATELY DOES NOT RE-PROVE ----
// The server-side two-player flow is already proven, in Node,
// over real Socket.IO, by PlaySocketIntegrationTest sections D
// (one match for the pair, second player JOINED not CREATED,
// both escrows LOCKED, both MATCH_ENTRY rows) and E (both
// clients receive paidGame:started exactly once, match PLAYING,
// escrows still LOCKED, wallets unchanged by READY). The join
// race is proven by ConcurrentJoinTest D1-D13.
//
// None of that involves a browser. This checkpoint adds the one
// thing those cannot: that two REAL browsers, driven by ordinary
// user gestures, complete the handoff into gameplay with correct
// and opposite turn ownership.
//
// ---- NOTHING IS SIMULATED ----
// No mocks, no route interception, no synthetic events, no force
// clicks, no direct calls into AppShell or NetworkManager, no
// injected auth, no money endpoint. page.evaluate appears only
// to READ state the application has already put on the page or
// on window.
//
// ---- WHY test.slow() ----
// Two contexts each boot three.js, Rapier and a WebGL renderer
// before either can click anything. That is genuinely twice the
// work of Checkpoint 4, not a hang, and the default 60s budget
// was written for one browser. test.slow() triples it. No
// config file is touched and no sleep is introduced - every
// wait below is still an assertion on real application state.

/** Mirrors src/shared/money.js. */
const UNITS_PER_USDT = 1_000_000;

/**
 * The LISBON entry fee (src/match/StakeConfig.js:91-96,
 * server/config/stakes.js allowlist).
 *
 * ---- WHY LISBON AND NOT SYDNEY ----
 * Queue isolation. See MATCH_USER_A in testEnvironment.js: the
 * matchmaking queue is keyed on (mode, entry_fee), and
 * matchmaking.spec.js legitimately leaves a WAITING match at
 * 2 000 000. Queuing here at the same fee made Player A join
 * THAT match as seat 2 instead of creating one, which silently
 * destroyed the commit barrier below.
 */
const STAKE = 4 * UNITS_PER_USDT;

/**
 * ---- WHY THIS IS SPELLED OUT ----
 * Manually created contexts do NOT inherit the config's `use`
 * block. Playwright's built-in `context` fixture calls
 * browser.newContext({ ...videoOptions, ...options }) with the
 * options from `use`; browser.newContext() on its own receives
 * none of them, so baseURL would be undefined and page.goto("/")
 * would fail on a relative URL. It matches playwright.config.js.
 */
const BASE_URL = "http://127.0.0.1:5173";

/**
 * The searching overlay's root class.
 *
 * main3d.js gives the searching status element the class
 * `p3d-lobby__status`, and LobbyView gives its own status line
 * the SAME class, so an unscoped selector matches two elements.
 * `.p3d-overlay` is used exactly once in the application
 * (main3d.js:652), so it disambiguates.
 */
const SEARCH = ".p3d-overlay";

/** Collects everything that would make a page result a lie. */
function watch(page, label) {

    const state = {
        label,
        consoleErrors: [],
        pageErrors: [],
        crashed: false
    };

    // Attached before goto(), so nothing during boot is missed.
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
            ? "\n  " + state.pageErrors.join("\n  ") : "") +
        (state.consoleErrors.length
            ? "\n  " + state.consoleErrors.join("\n  ") : "");
}

/**
 * Signs in through the REAL login form and waits for the lobby.
 *
 * The same flow authenticated-lobby.spec.js proved. No API
 * shortcut, no injected cookie, no localStorage write.
 */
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
        `[${state.label}] POST /api/auth/login returned ` +
        `${response.status()}`
    ).toBe(200);

    await expect(page.locator(".p3d-lobby"), report(state))
        .toBeVisible();

    await expect(page.locator(".p3d-room"), report(state))
        .toHaveCount(16);

    // The lobby opens on its modes (2X, 4X, 8X, 16X); the venue
    // carousel and its PLAY buttons appear once one is chosen. This
    // spec plays a 1v1: 2X. Same step as signIn() in
    // support/gameplayHelpers.js.
    await page.locator(".p3d-lobby__mode--2x").click();

    await expect(page.locator(".p3d-lobby__venue"), report(state))
        .toBeVisible();

}

// ---- THE FIVE-ROOM AFFORDABILITY SNAPSHOT IS GONE ----
//
// It used to read all five cards on BOTH pages and assert
//   locked       === [false, true, true, true, true]
//   playDisabled === [false, true, true, true, true]
//
// Two reasons it does not belong here.
//
// 1. It is Checkpoint 4's subject, not Checkpoint 5's.
//    matchmaking.spec.js already proves exactly this for a
//    2 USDT wallet, against the same LobbyView, in the same
//    browser. Repeating it here proved nothing new.
//
// 2. It cost this test 26.7 seconds of a 180 second budget -
//    13.0s on page A and 13.7s on page B, measured from the
//    trace of the timed-out run. With two WebGL/Rapier loops
//    competing for one CPU, a $$eval over five cards is not
//    cheap, and this test ran out of clock 0.8s before page B
//    finished its handoff.
//
// What is NOT removed is the LISBON gate below. That one is
// load-bearing twice over: it waits for GET /api/wallet/me to
// land (LobbyView constructs with _balanceUnits = 0 and arms
// rooms only afterwards), and a button that never becomes
// enabled means the funded player cannot start - which is the
// premise of everything after it.

/** Everything the searching overlay is currently saying. */
function searchSnapshot(page) {

    return page.evaluate((scope) => {

        const root = document.querySelector(scope);

        const text = (sel) => {
            const el = root ? root.querySelector(sel) : null;
            return el ? el.textContent : null;
        };

        const vs = root
            ? root.querySelector(".p3d-search__vs") : null;

        return {
            title: text(".p3d-search__title"),
            status: text(".p3d-lobby__status"),
            vsClass: vs ? vs.className : null,
            vsText: vs ? vs.textContent : null
        };

    }, SEARCH);

}

/**
 * READ-ONLY view of the gameplay handoff.
 *
 * Everything here is either rendered DOM or a global the
 * application itself publishes (main3d.js:501, 522). Nothing is
 * called, set or triggered.
 */
function gameplaySnapshot(page) {

    return page.evaluate((scope) => {

        const overlay = document.querySelector(scope);
        const lobby = document.querySelector(".p3d-lobby");

        const net = window.poolNetwork || null;
        const scene = window.poolGame || null;
        const adapter = scene ? scene.net : null;

        return {
            overlayDisplay: overlay
                ? getComputedStyle(overlay).display : null,

            lobbyDisplay: lobby
                ? getComputedStyle(lobby).display : null,

            // activePanels is not collected. It was removed
            // rather than demoted to a diagnostic, so that
            // nothing tempts a future reader to assert on it
            // again: .p3d-player--active is present from offline
            // boot and says nothing about a match.

            hudPresent: Boolean(
                document.querySelector(".p3d-hud")),

            // NetworkManager, set from paidGame:started only.
            netMatchId: net ? net.matchId : null,
            netPlayers: net
                ? (net.matchPlayers || []).map((p) => ({
                    userId: p.userId,
                    seatNumber: p.seatNumber
                }))
                : null,

            // PoolNetworkAdapter, bound by
            // GameplayScene.initializeNetwork().
            adapterMatchId: adapter ? adapter.matchId : null,
            localPlayerId: adapter ? adapter.localPlayerId : null,
            currentPlayerId: adapter
                ? adapter.currentPlayerId : null,
            isMyTurn: adapter ? adapter.isMyTurn : null,
            hasGameState: Boolean(adapter && adapter.gameState)
        };

    }, SEARCH);

}

/**
 * Waits for the handoff to be COMPLETE on one page.
 *
 * ---- WHY currentPlayerId IS PART OF THE CONDITION ----
 * paidGame:started alone only opens the table. Turn ownership
 * arrives separately: PoolNetworkAdapter sets currentPlayerId
 * from pool:syncState (:195-198), which is requested when the
 * adapter joins the match. Polling until it is non-null is what
 * makes "authoritative state has arrived" true rather than
 * hoped for - and it is why isMyTurn can be asserted below
 * without a race.
 *
 * expect.poll re-reads real application state. It is not a
 * sleep: nothing here advances unless the server answers.
 */
function enteredGameplay(page, state) {

    return expect
        .poll(async () => {

            const s = await gameplaySnapshot(page);

            // ---- activePanels IS NOT IN THIS CONDITION ----
            //
            // It used to be, justified as a guard against a HUD
            // repaint race. The trace disproved that: the
            // p3d-player--active class is present in page A's DOM
            // from 8.1s and page B's from 42.7s - during boot,
            // before either player clicked anything. GameplayScene
            // runs a local offline game with player 1 active from
            // construction, so the class is true before the match
            // exists and guards nothing.
            //
            // The two real discriminators are kept. Neither can
            // be true without the server:
            //
            //   adapterMatchId    set by
            //                     GameplayScene.initializeNetwork(),
            //                     reached only from paidGame:started
            //   currentPlayerId   set by PoolNetworkAdapter from
            //                     pool:syncState - the
            //                     authoritative turn state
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

test.describe("two-player match", () => {

    test("two funded players are matched and both enter gameplay",
        async ({ browser }) => {

            // Two full engine boots, not one. See the header.
            test.slow();

            const scratchName = process.env.E2E_SCRATCH_DB;

            expect(
                scratchName,
                "globalSetup did not publish E2E_SCRATCH_DB - " +
                "without it the database assertions below would " +
                "have nothing to connect to"
            ).toBeTruthy();

            const db = scratchPool(scratchName);

            let contextA = null;
            let contextB = null;

            try {

                // ====================================
                // BEFORE
                // ====================================
                const walletOf = async (username) => {

                    const { rows } = await db.query(
                        `SELECT w.user_id,
                                w.available_balance AS available,
                                w.locked_balance    AS locked
                         FROM wallets w
                         JOIN users u ON u.id = w.user_id
                         WHERE u.username = $1`,
                        [username]
                    );

                    return rows[0];

                };

                const beforeA = await walletOf(MATCH_USER_A.username);
                const beforeB =
                    await walletOf(MATCH_USER_B.username);

                expect(beforeA, "player A was not seeded")
                    .toBeTruthy();

                expect(beforeB, "player B was not seeded")
                    .toBeTruthy();

                // node-postgres returns BIGINT as a string.
                // Compared as strings, then as BigInt - never as
                // Number, because the whole money design exists
                // to keep floats out.
                for (const [who, w] of
                    [["A", beforeA], ["B", beforeB]]) {

                    expect(
                        String(w.available),
                        `player ${who} starting balance`
                    ).toBe(String(STAKE));

                    expect(String(w.locked)).toBe("0");

                }

                const userIdA = beforeA.user_id;
                const userIdB = beforeB.user_id;

                expect(
                    userIdA,
                    "A and B must be distinct users - a 1v1 " +
                    "cannot be played against yourself"
                ).not.toBe(userIdB);

                const pair = [userIdA, userIdB];

                /**
                 * Row counts for THESE TWO PLAYERS only.
                 *
                 * ---- WHY NOT GLOBAL COUNT(*) ----
                 * Because the scratch database is shared. Every
                 * spec runs against one database and one backend,
                 * alphabetically, in one worker:
                 *
                 *   authenticated-lobby -> matchmaking -> smoke
                 *       -> two-player-match
                 *
                 * matchmaking.spec.js legitimately leaves one
                 * match, one escrow and one MATCH_ENTRY behind
                 * for ITS player. A global emptiness assertion
                 * therefore asserts something false about a full
                 * run, and would fail for a correct application.
                 *
                 * Scoping by user_id is also the STRONGER claim:
                 * a global count says "two rows exist somewhere",
                 * while this says "these two players have exactly
                 * these rows" - which is what the test is
                 * actually about.
                 */
                const counts = async () => {

                    const { rows } = await db.query(
                        `SELECT
                             (SELECT COUNT(*)::int
                              FROM match_players
                              WHERE user_id = ANY($1::uuid[]))
                                 AS match_players,
                             (SELECT COUNT(*)::int
                              FROM escrows
                              WHERE user_id = ANY($1::uuid[]))
                                 AS escrows,
                             (SELECT COUNT(*)::int
                              FROM wallet_transactions
                              WHERE user_id = ANY($1::uuid[]))
                                 AS wallet_transactions`,
                        [pair]
                    );

                    return rows[0];

                };

                // Neither player has played anything yet, so
                // every row counted later belongs to this test.
                expect(
                    await counts(),
                    "the two match players already had money rows " +
                    "before this test ran - another spec is using " +
                    "these accounts"
                ).toEqual({
                    match_players: 0,
                    escrows: 0,
                    wallet_transactions: 0
                });

                // ====================================
                // TWO REAL CONTEXTS
                // ====================================
                //
                // Separate contexts, not two tabs: authentication
                // is cookie-based, and two pages in one context
                // would share a cookie jar and therefore a single
                // session. Two players need two jars.
                contextA = await browser.newContext({
                    baseURL: BASE_URL });

                contextB = await browser.newContext({
                    baseURL: BASE_URL });

                const pageA = await contextA.newPage();
                const pageB = await contextB.newPage();

                const stateA = watch(pageA, "A");
                const stateB = watch(pageB, "B");

                // ====================================
                // 1 + 2. BOTH SIGN IN
                // ====================================
                // ---- CONCURRENT, AND SAFE TO BE ----
                //
                // Two independent contexts, two independent
                // cookie jars, two different accounts, two
                // different sockets. Nothing in signIn() touches
                // shared state, and neither login can affect the
                // other's outcome.
                //
                // Serial logins cost 17.1s + 36.2s in the
                // timed-out run, because A's engine was already
                // running flat out while B booted: the SAME
                // login round trip took A 6.1s (with B's page
                // still blank) and B 34.4s. Overlapping them
                // pays that contention once instead of twice.
                //
                // This is NOT the matchmaking phase. The two
                // LISBON clicks below stay strictly ordered -
                // see the commit barrier.
                await Promise.all([
                    signIn(pageA, MATCH_USER_A, stateA),
                    signIn(pageB, MATCH_USER_B, stateB)
                ]);

                // ---- both lobbies armed ----
                //
                // toBeEnabled() waits for GET /api/wallet/me to
                // land: LobbyView constructs with _balanceUnits
                // = 0 and arms rooms only afterwards, so a read
                // before that would see a zero-balance lobby.
                //
                // It is therefore both the synchronisation point
                // and a real assertion: a funded lobby arms
                // LISBON, and if it never does, this test's
                // premise is false and it stops here.
                const clubA = pageA.locator(
                    ".p3d-room--lisbon .p3d-room__play");

                const clubB = pageB.locator(
                    ".p3d-room--lisbon .p3d-room__play");

                await Promise.all([
                    expect(clubA, report(stateA))
                        .toBeEnabled({ timeout: 15_000 }),
                    expect(clubB, report(stateB))
                        .toBeEnabled({ timeout: 15_000 })
                ]);

                // ====================================
                // 3 + 4. PLAYER A JOINS - THE BARRIER
                // ====================================

                // ---- THE QUEUE KEY MUST BE OURS ----
                //
                // A is about to click, expecting to CREATE a
                // match. That only happens if no joinable match
                // already exists at this exact queue key - so the
                // premise is checked rather than assumed.
                //
                // The predicates below mirror
                // MatchmakingService.join1v1's candidate query
                // (MatchmakingService.js:110-131) as closely as a
                // read-only check can:
                //
                //   mode = '1V1'            same
                //   status = 'WAITING'      same
                //   entry_fee = $1          same
                //   created_at > NOW() - 10 minutes
                //                           same MATCH_STALE_AFTER
                //                           eligibility window
                //   (player count) < 2      same capacity filter
                //
                // The one production predicate NOT reproduced is
                // `NOT EXISTS (mp.user_id = $2)`, which excludes a
                // match the requester is already in. Omitting it
                // makes this check STRICTER, not weaker: a row A
                // would be excluded from still fails here, and
                // that is the right outcome, because such a row
                // means something else already owns this key.
                //
                // ---- READ-ONLY ----
                // A single SELECT. Nothing is deleted, updated,
                // cancelled, refunded, truncated or dropped. If a
                // conflicting match exists this test STOPS and
                // says so; it never consumes or clears another
                // owner's queue entry.
                const conflicting = await db.query(
                    `SELECT m.id, m.created_at,
                            (SELECT COUNT(*)::int
                             FROM match_players mp
                             WHERE mp.match_id = m.id) AS players
                     FROM matches m
                     WHERE m.mode = '1V1'
                     AND m.status = 'WAITING'
                     AND m.entry_fee = $1
                     AND m.created_at > NOW() - INTERVAL '10 minutes'
                     AND (
                         SELECT COUNT(*)
                         FROM match_players mp2
                         WHERE mp2.match_id = m.id
                     ) < 2`,
                    [STAKE]
                );

                expect(
                    conflicting.rows,
                    "another test or process already owns the " +
                    `1V1 queue key at entry_fee ${STAKE}: a ` +
                    "joinable WAITING match exists, so Player A " +
                    "would JOIN it as seat 2 instead of creating " +
                    "its own, and the commit barrier below would " +
                    "never be reached.\nThis test is NOT consuming " +
                    "or cancelling that match - it belongs to " +
                    "whoever made it. Give this spec a queue key " +
                    "of its own instead.\nconflicting rows: " +
                    JSON.stringify(conflicting.rows)
                ).toEqual([]);

                // An ordinary trusted click on an ENABLED button.
                await clubA.click();

                // ---- THE COMMIT BARRIER ----
                //
                // Two strings can appear here and only one means
                // the join committed:
                //
                //   "Looking for an opponent…"  set OPTIMISTICALLY
                //       by AppShell.startMatchmaking BEFORE the
                //       emit. It says nothing about the database.
                //
                //   "Waiting for an opponent…"  set by
                //       AppShell._onJoined, which runs on
                //       matchmaking:joined, which server.js emits
                //       only after MatchmakingService.join1v1
                //       resolves - that is, after COMMIT.
                //
                // ---- WHY B MUST NOT CLICK BEFORE THIS ----
                // This is not politeness, it is determinism.
                // join1v1 selects a candidate with
                //   ... FOR UPDATE SKIP LOCKED
                // If B's candidate SELECT ran before A's
                // transaction committed, B would find NO waiting
                // match and create a SECOND one - two matches,
                // two lonely players, and every assertion below
                // wrong. SKIP LOCKED protects the data, not the
                // scenario. Real players are seconds apart; this
                // barrier reproduces that deterministically
                // without a sleep.
                await expect(
                    pageA.locator(`${SEARCH} .p3d-lobby__status`),
                    "A never received a committed matchmaking " +
                    `acknowledgement\n${report(stateA)}`
                ).toHaveText("Waiting for an opponent…",
                    { timeout: 20_000 });

                // Proof the barrier is real, from the database
                // rather than from the UI: across the pair there
                // is exactly ONE seat, ONE escrow and ONE ledger
                // row, and they are all A's. B has not moved.
                expect(
                    await counts(),
                    "after A's acknowledgement exactly one seat, " +
                    "one escrow and one ledger row must exist " +
                    "across the pair"
                ).toEqual({
                    match_players: 1,
                    escrows: 1,
                    wallet_transactions: 1
                });

                const seatedNow = await db.query(
                    `SELECT user_id FROM match_players
                     WHERE user_id = ANY($1::uuid[])`,
                    [pair]
                );

                expect(
                    seatedNow.rows.map((r) => r.user_id),
                    "the one seat taken so far must be A's - if it " +
                    "is B's, the two clicks were not ordered"
                ).toEqual([userIdA]);

                // ====================================
                // 5. PLAYER B JOINS
                // ====================================
                await clubB.click();

                // ====================================
                // 6 + 7. OPPONENT FOUND, BOTH SIDES
                // ====================================
                //
                // AppShell._sendReadyOnce calls
                // searchingView.setFound(true) on BOTH clients -
                // A reaches it through matchmaking:update (the
                // room broadcast), B through its own
                // matchmaking:joined with action "JOINED". The
                // title is set to "OPPONENT FOUND" and is never
                // reset afterwards: onMatchStarted only clears
                // the status line, so this assertion is durable
                // and cannot race the table opening.
                for (const [page, state] of
                    [[pageA, stateA], [pageB, stateB]]) {

                    await expect
                        .poll(
                            async () =>
                                (await searchSnapshot(page)).title,
                            {
                                message:
                                    `${state.label} never saw the ` +
                                    `opponent arrive\n` +
                                    report(state),
                                timeout: 30_000
                            }
                        )
                        .toBe("OPPONENT FOUND");

                }

                // ====================================
                // 8 + 9 + 10. THE HANDOFF
                // ====================================
                await enteredGameplay(pageA, stateA);
                await enteredGameplay(pageB, stateB);

                const gameA = await gameplaySnapshot(pageA);
                const gameB = await gameplaySnapshot(pageB);

                const describe = (who, g, state) =>
                    `player ${who}\n` +
                    `game: ${JSON.stringify(g)}\n` +
                    report(state);

                // ---- the VS panel opened ----
                //
                // setFound(true) drops the p3d-hidden token and
                // writes the text. Asserted on the CLASS, not on
                // computed display: p3d-hidden is opacity-based,
                // and the whole overlay is display:none by now
                // anyway, so a visibility check would be
                // meaningless here.
                for (const [who, page, state] of
                    [["A", pageA, stateA], ["B", pageB, stateB]]) {

                    const s = await searchSnapshot(page);

                    expect(
                        s.vsClass,
                        `player ${who}: the VS panel should have ` +
                        `been revealed\n${report(state)}`
                    ).toBe("p3d-search__vs");

                    expect(s.vsText).toContain("VS");

                }

                // ---- both overlays gone on both pages ----
                //
                // ViewState toggles element.style.display and
                // never detaches, so "is the searching view in
                // the DOM" is meaningless - it always is. Which
                // element is DISPLAYED is what separates
                // SEARCHING from MATCH.
                for (const [who, g, state] of
                    [["A", gameA, stateA], ["B", gameB, stateB]]) {

                    expect(
                        g.overlayDisplay,
                        describe(who, g, state)
                    ).toBe("none");

                    expect(
                        g.lobbyDisplay,
                        describe(who, g, state)
                    ).toBe("none");

                    // The HUD is built in the GameplayScene
                    // constructor, so this proves the ENGINE
                    // BOOTED and nothing more. It is kept at
                    // that reading only - the claim it once
                    // carried, that a match had started, was
                    // moved to hasGameState below.
                    //
                    // The p3d-player--active assertion that used
                    // to sit here is deleted, not relocated. The
                    // trace showed that class present from 8.1s
                    // (A) and 42.7s (B) - during offline boot,
                    // before either player clicked - so it was
                    // true no matter what the application did.
                    expect(
                        g.hudPresent, describe(who, g, state)
                    ).toBe(true);

                    expect(
                        g.hasGameState,
                        `player ${who}: no authoritative game ` +
                        `state\n${describe(who, g, state)}`
                    ).toBe(true);

                }

                // ====================================
                // 11. IDENTITY AND TURN OWNERSHIP
                // ====================================
                // ---- THE PAIR'S OWN MATCH ----
                //
                // Reached through match_players rather than by
                // reading the whole matches table: earlier specs
                // share this database and leave their own rows
                // behind, so "the only match" is not true in a
                // full run. DISTINCT collapses the two seats to
                // the one match they must share - and if the
                // commit barrier had failed and each player had
                // created their own, this returns 2 rows and the
                // assertion below says exactly that.
                const matchRows = await db.query(
                    `SELECT DISTINCT
                            m.id, m.mode, m.entry_fee,
                            m.pot_amount, m.status, m.started_at
                     FROM matches m
                     JOIN match_players mp ON mp.match_id = m.id
                     WHERE mp.user_id = ANY($1::uuid[])`,
                    [pair]
                );

                expect(
                    matchRows.rows.length,
                    "A and B must share exactly ONE match - if " +
                    "this is 2, the commit barrier failed and each " +
                    "player created their own"
                ).toBe(1);

                const match = matchRows.rows[0];

                // Correlation, never a literal: the id is a
                // generated UUID and asserting its value would be
                // asserting nothing.
                expect(
                    gameA.netMatchId,
                    describe("A", gameA, stateA)
                ).toBe(match.id);

                expect(
                    gameB.netMatchId,
                    describe("B", gameB, stateB)
                ).toBe(match.id);

                expect(
                    gameA.netMatchId,
                    "both browsers must be in the SAME match"
                ).toBe(gameB.netMatchId);

                expect(gameA.adapterMatchId).toBe(match.id);
                expect(gameB.adapterMatchId).toBe(match.id);

                // Each browser knows who IT is, and they differ.
                expect(gameA.localPlayerId).toBe(userIdA);
                expect(gameB.localPlayerId).toBe(userIdB);

                // Both received the same two-player roster.
                for (const [who, g] of
                    [["A", gameA], ["B", gameB]]) {

                    expect(
                        g.netPlayers.length,
                        `player ${who}: roster size`
                    ).toBe(2);

                    expect(
                        g.netPlayers
                            .map((p) => p.seatNumber)
                            .sort(),
                        `player ${who}: seats must be 1 and 2`
                    ).toEqual([1, 2]);

                    expect(
                        g.netPlayers
                            .map((p) => p.userId)
                            .sort(),
                        `player ${who}: roster identities`
                    ).toEqual([userIdA, userIdB].sort());

                }

                // ---- A BREAKS ----
                //
                // Not a convention this test invents. The server
                // sets currentTurn to the seat-1 player when it
                // builds the session (server.js:922-925), and A
                // holds seat 1 because A arrived first - which
                // the commit barrier above guaranteed.
                expect(
                    gameA.currentPlayerId,
                    "the server must have named A as the breaker"
                ).toBe(userIdA);

                expect(
                    gameB.currentPlayerId,
                    "both clients must agree on whose turn it is"
                ).toBe(userIdA);

                expect(
                    gameA.isMyTurn,
                    `A holds seat 1 and must be to break\n` +
                    describe("A", gameA, stateA)
                ).toBe(true);

                expect(
                    gameB.isMyTurn,
                    `B holds seat 2 and must NOT be to break\n` +
                    describe("B", gameB, stateB)
                ).toBe(false);

                // ---- THE TABLE NAMES BOTH PLAYERS ----
                //
                // Each seat card shows that player's username from
                // the paidGame:started roster - not "Player 1" and
                // "Player 2" - and both screens agree on the order.
                for (const [who, page] of [["A", pageA], ["B", pageB]]) {
                    await expect(
                        page.locator(".p3d-player__name:visible"),
                        `player ${who}: the seat cards must name the players`
                    ).toHaveText(
                        [MATCH_USER_A.username, MATCH_USER_B.username],
                        { timeout: 10_000 }
                    );
                }

                // ====================================
                // 12. DATABASE FINAL STATE
                // ====================================
                expect(match.mode).toBe("1V1");

                expect(String(match.entry_fee))
                    .toBe(String(STAKE));

                // Both stakes are in the pot: createMatch inserts
                // 0 and joinPaidMatch raises it once per player.
                expect(
                    String(match.pot_amount),
                    "the pot must hold both stakes"
                ).toBe(String(2 * STAKE));

                // PLAYING, not READY. readyAndCheckMatch moves
                // matches.status straight from WAITING to
                // PLAYING; the schema permits 'READY' but no code
                // path writes it for a 1v1.
                expect(match.status).toBe("PLAYING");

                expect(
                    match.started_at,
                    "started_at is written in the same statement " +
                    "as the PLAYING transition"
                ).not.toBeNull();

                const players = await db.query(
                    `SELECT match_id, user_id, seat_number, status
                     FROM match_players
                     WHERE match_id = $1
                     ORDER BY seat_number ASC`,
                    [match.id]
                );

                expect(players.rows.length).toBe(2);

                expect(
                    players.rows.map((r) => r.match_id)
                ).toEqual([match.id, match.id]);

                expect(
                    players.rows.map((r) => r.seat_number),
                    "unique seats, in arrival order"
                ).toEqual([1, 2]);

                expect(
                    players.rows.map((r) => r.user_id),
                    "A took seat 1 because A queued first"
                ).toEqual([userIdA, userIdB]);

                // match_players goes JOINED -> READY -> PLAYING;
                // the last transition happens in the same
                // transaction that starts the match.
                expect(
                    players.rows.map((r) => r.status)
                ).toEqual(["PLAYING", "PLAYING"]);

                const escrows = await db.query(
                    `SELECT match_id, user_id, amount, status
                     FROM escrows
                     WHERE match_id = $1`,
                    [match.id]
                );

                expect(escrows.rows.length).toBe(2);

                for (const row of escrows.rows) {

                    expect(row.match_id).toBe(match.id);
                    expect(String(row.amount)).toBe(String(STAKE));

                    // Still LOCKED. Starting a match moves no
                    // money - settlement does, and that has not
                    // happened.
                    expect(row.status).toBe("LOCKED");

                }

                expect(
                    escrows.rows.map((r) => r.user_id).sort(),
                    "one escrow per player"
                ).toEqual([userIdA, userIdB].sort());

                // Scoped to the pair, not to the match: a row
                // that named the WRONG match would then still be
                // counted here, and the reference_id assertion
                // below is what catches it. Filtering by match_id
                // would hide exactly that defect.
                const ledger = await db.query(
                    `SELECT type, amount, balance_before,
                            balance_after, reference_id, user_id
                     FROM wallet_transactions
                     WHERE user_id = ANY($1::uuid[])`,
                    [pair]
                );

                // Exactly two. The READY transition writes none:
                // it moves no money, so it has nothing to record.
                expect(
                    ledger.rows.length,
                    "the two joins must write exactly two ledger " +
                    "rows, and READY must write none"
                ).toBe(2);

                for (const row of ledger.rows) {

                    expect(row.type).toBe("MATCH_ENTRY");

                    // Positive. joinPaidMatch records the fee as
                    // a positive MATCH_ENTRY and encodes the
                    // direction in balance_before/after; only
                    // WalletService.lockFunds - a dev-only path
                    // that did not write these - records it
                    // negative.
                    expect(String(row.amount))
                        .toBe(String(STAKE));

                    expect(String(row.balance_before))
                        .toBe(String(STAKE));

                    expect(String(row.balance_after)).toBe("0");

                    expect(row.reference_id).toBe(match.id);

                }

                expect(
                    ledger.rows.map((r) => r.user_id).sort(),
                    "one entry per player"
                ).toEqual([userIdA, userIdB].sort());

                // description is deliberately not asserted: it is
                // prose, and freezing it would make a copy edit a
                // test failure.

                // ====================================
                // 13. MONEY INVARIANTS - BigInt ONLY
                // ====================================
                const afterA = await walletOf(MATCH_USER_A.username);
                const afterB =
                    await walletOf(MATCH_USER_B.username);

                const availA = BigInt(afterA.available);
                const lockA = BigInt(afterA.locked);
                const availB = BigInt(afterB.available);
                const lockB = BigInt(afterB.locked);

                const stake = BigInt(STAKE);

                // Each player: the stake moved sideways, it was
                // neither created nor destroyed.
                expect(
                    availA + lockA,
                    "player A's money changed total"
                ).toBe(stake);

                expect(
                    availB + lockB,
                    "player B's money changed total"
                ).toBe(stake);

                expect(availA).toBe(0n);
                expect(availB).toBe(0n);
                expect(lockA).toBe(stake);
                expect(lockB).toBe(stake);

                // Combined, against the combined starting total.
                const startingTotal =
                    BigInt(beforeA.available) +
                    BigInt(beforeA.locked) +
                    BigInt(beforeB.available) +
                    BigInt(beforeB.locked);

                expect(
                    availA + lockA + availB + lockB,
                    "money was created or destroyed across the pair"
                ).toBe(startingTotal);

                expect(startingTotal).toBe(2n * stake);

                expect(lockA + lockB).toBe(2n * stake);

                // Locked funds, escrow and the pot are three
                // records of the same money and must agree.
                const escrowTotal = escrows.rows.reduce(
                    (sum, r) => sum + BigInt(r.amount), 0n);

                expect(
                    escrowTotal,
                    "escrow disagrees with locked funds"
                ).toBe(lockA + lockB);

                expect(
                    BigInt(match.pot_amount),
                    "the pot disagrees with the escrow held"
                ).toBe(escrowTotal);

                expect(escrowTotal).toBe(2n * stake);

                // ====================================
                // NOTHING BROKE ON EITHER PAGE
                // ====================================
                for (const state of [stateA, stateB]) {

                    expect(
                        state.crashed,
                        `${state.label}: the renderer crashed`
                    ).toBe(false);

                    expect(
                        state.pageErrors,
                        `${state.label}: uncaught exception(s):` +
                        "\n  " + state.pageErrors.join("\n  ")
                    ).toEqual([]);

                    expect(
                        state.consoleErrors,
                        `${state.label}: console error(s):\n  ` +
                        state.consoleErrors.join("\n  ")
                    ).toEqual([]);

                }

            } finally {

                // The scratch database is dropped by
                // globalTeardown, which removes the match, both
                // escrows and both ledger rows regardless of how
                // this test exits - so no cancel or refund is
                // needed here, and none is attempted.
                await db.end().catch(() => {});

                if (contextA) {
                    await contextA.close().catch(() => {});
                }

                if (contextB) {
                    await contextB.close().catch(() => {});
                }

            }

        });

});

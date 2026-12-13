import { test, expect } from "@playwright/test";

import { FUNDED_USER } from "./support/testEnvironment.js";

// The scratch-only pool factory. It re-runs assertNotProduction()
// on the database name before handing back a connection, so this
// import cannot reach pool_platform even if E2E_SCRATCH_DB were
// wrong.
import { scratchPool }
    from "../server/tests/support/scratchDatabase.js";

// ============================================================
// FUNDED MATCHMAKING - CHECKPOINT 4
// ============================================================
//
// The first browser test in which real money moves.
//
//   real Chromium -> real login -> real lobby
//   -> real click on an ENABLED Play button
//   -> real Socket.IO matchmaking:join
//   -> real MatchmakingService.join1v1
//   -> real MatchService.joinPaidMatch
//   -> wallet moved, escrow created, ledger written, match WAITING
//
// Nothing is mocked. No handler is invoked directly, no disabled
// attribute is mutated, no event is synthesised, and no
// money-moving HTTP endpoint is called. The player is funded by
// an INSERT at seed time, in a scratch database that teardown
// drops.
//
// ---- SCOPE: ONE SUCCESSFUL SYDNEY JOIN ----
// No second player, no gameplay, no settlement, no cancel, no
// duplicate-click case. The client already refuses a second join
// (AppShell.startMatchmaking returns false while searchingMatchId
// or _joinRequested is set) and the server refuses it again, and
// both are covered in Node by PlaySocketIntegrationTest.
//
// ---- WHY 2 USDT EXACTLY ----
// One SYDNEY entry fee to the unit (the 2 USDT venue since the
// sixteen city venues of 2026-12-07; it was STARTER). It covers
// LONDON and SYDNEY and nothing dearer, so this run also shows the
// other fourteen offering ADD instead of PLAY - a property a larger
// balance would hide - and it leaves the wallet at exactly zero
// afterwards, which makes the ledger arithmetic unambiguous.

/** Mirrors src/shared/money.js. */
const UNITS_PER_USDT = 1_000_000;

/** The SYDNEY entry fee (src/match/StakeConfig.js). */
const STAKE = 2 * UNITS_PER_USDT;

/**
 * The searching overlay's root class.
 *
 * ---- WHY EVERY SEARCHING SELECTOR IS SCOPED TO IT ----
 * main3d.js gives the searching status element the class
 * `p3d-lobby__status`, and LobbyView gives its own status line
 * the SAME class. An unscoped `.p3d-lobby__status` matches two
 * elements and would silently read whichever comes first in
 * document order. `.p3d-overlay` is used exactly once in the
 * application (main3d.js:652), so it disambiguates.
 */
const SEARCH = ".p3d-overlay";

test.describe("funded matchmaking", () => {

    test("a funded player joins a SYDNEY match and the stake locks",
        async ({ page }) => {

            const consoleErrors = [];
            const pageErrors = [];
            let crashed = false;

            // Attached before goto(), so nothing that happens
            // during boot is missed.
            page.on("console", (m) => {
                if (m.type() === "error") {
                    consoleErrors.push(m.text());
                }
            });

            page.on("pageerror", (e) => pageErrors.push(e.message));
            page.on("crash", () => { crashed = true; });

            const scratchName = process.env.E2E_SCRATCH_DB;

            expect(
                scratchName,
                "globalSetup did not publish E2E_SCRATCH_DB - " +
                "without it the database assertions below would " +
                "have nothing to connect to, and a test that " +
                "cannot see the ledger cannot claim money moved"
            ).toBeTruthy();

            const db = scratchPool(scratchName);

            try {

                // ============================================
                // BEFORE: the seeded starting position
                // ============================================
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

                const before = await walletOf(FUNDED_USER.username);

                expect(
                    before,
                    "the funded player was not seeded"
                ).toBeTruthy();

                // String comparison throughout: node-postgres
                // returns BIGINT as a string, and coercing to
                // Number would quietly reintroduce floats into a
                // test whose subject is exact money.
                expect(String(before.available))
                    .toBe(String(STAKE));

                expect(String(before.locked)).toBe("0");

                const fundedUserId = before.user_id;

                /**
                 * Row counts for THIS PLAYER only.
                 *
                 * ---- WHY NOT GLOBAL COUNT(*) ----
                 * Because the scratch database is shared. One
                 * database is created per RUN, in globalSetup, and
                 * every spec uses it; Playwright sorts spec files
                 * by path and runs them in one worker:
                 *
                 *   authenticated-lobby -> gameplay-shot
                 *       -> matchmaking -> smoke -> two-player-match
                 *
                 * gameplay-shot.spec.js sorts BEFORE this file and
                 * deliberately leaves its completed TOKYO match on
                 * the table - a live PLAYING match is the thing it
                 * exists to prove, so cleaning up would destroy
                 * its own evidence. It therefore leaves exactly
                 * one match, two seats, two escrows and two ledger
                 * rows behind.
                 *
                 * A global emptiness assertion is consequently
                 * FALSE in a full run, for a completely correct
                 * application. It used to hold only because this
                 * spec happened to run before anything that spends
                 * money, and adding one spec whose name sorts
                 * earlier broke that accident.
                 *
                 * Scoping by user is also the STRONGER claim: a
                 * global count says "one match exists somewhere",
                 * while this says "this player has exactly these
                 * rows" - which is what the test is actually
                 * about, and is true regardless of run order or
                 * which specs are selected.
                 */
                const counts = async () => {

                    const { rows } = await db.query(
                        `SELECT
                             (SELECT COUNT(*)::int
                              FROM match_players
                              WHERE user_id = $1) AS match_players,
                             (SELECT COUNT(*)::int
                              FROM escrows
                              WHERE user_id = $1) AS escrows,
                             (SELECT COUNT(*)::int
                              FROM wallet_transactions
                              WHERE user_id = $1)
                                 AS wallet_transactions`,
                        [fundedUserId]
                    );

                    return rows[0];

                };

                // This player has never queued, so every row
                // counted afterwards was created by THIS click.
                // Without it the "exactly one match" assertions
                // below would assume what they claim to prove.
                expect(
                    await counts(),
                    "the funded player already had matchmaking " +
                    "rows before this test ran - another spec is " +
                    "using this account"
                ).toEqual({
                    match_players: 0,
                    escrows: 0,
                    wallet_transactions: 0
                });

                // ============================================
                // BROWSER: sign in as the funded player
                // ============================================
                await page.goto("/", {
                    waitUntil: "domcontentloaded" });

                const identifier =
                    page.getByPlaceholder("Username or email");

                const password = page.getByPlaceholder("Password");

                await expect(identifier).toBeVisible();

                await identifier.fill(FUNDED_USER.username);
                await password.fill(FUNDED_USER.password);

                const [loginResponse] = await Promise.all([
                    page.waitForResponse((r) =>
                        r.url().includes("/api/auth/login") &&
                        r.request().method() === "POST"),
                    page.getByRole("button", { name: "SIGN IN" })
                        .click()
                ]);

                expect(
                    loginResponse.status(),
                    `POST /api/auth/login returned ` +
                    `${loginResponse.status()}`
                ).toBe(200);

                await expect(page.locator(".p3d-lobby"))
                    .toBeVisible();

                await expect(page.locator(".p3d-room"))
                    .toHaveCount(16);

                // ---- WAIT FOR THE BALANCE, NOT FOR A DURATION ----
                //
                // LobbyView constructs with _balanceUnits = 0 and
                // arms rooms only after GET /api/wallet/me
                // answers. Snapshotting before that lands would
                // read the zero-balance lobby and report SYDNEY
                // as unaffordable. toBeEnabled() waits for the
                // state the funded wallet produces, so it is both
                // the synchronisation point and a real assertion:
                // a funded lobby arms SYDNEY.
                // Since the lobby redesign (2026-12) the venues
                // appear after a mode is chosen, and no venue is
                // ever locked - so an armed button no longer proves
                // the balance landed. The balance text does.
                await page.locator(".p3d-lobby__mode--2x").click();

                const starterPlay = page.locator(
                    ".p3d-room--sydney .p3d-room__play");

                await expect(
                    starterPlay,
                    "SYDNEY never armed"
                ).toBeEnabled({ timeout: 15_000 });

                await expect(
                    page.locator(".p3d-lobby__wallet .p3d-lobby__value"),
                    "the lobby did not receive the funded balance"
                ).toHaveText(/^\s*2 USDT\s*$/, { timeout: 15_000 });

                // ============================================
                // ONE SNAPSHOT: what 2 USDT affords
                // ============================================
                //
                // A single round trip, deliberately. Checkpoint 2
                // established that repeated CDP locator reads
                // against a page running an unthrottled rAF loop
                // with WebGL and Rapier die partway through, at a
                // different index each run. One $$eval observes
                // all sixteen cards in the SAME state and cannot
                // suffer that.
                //
                // Non-secret by construction: class names and
                // disabled flags only. No cookies, no tokens, no
                // balances.
                const lobby = await page.$$eval(".p3d-room",
                    (cards) => cards.map((card) => {

                        const play =
                            card.querySelector(".p3d-room__play");

                        return {
                            className: card.className,
                            locked: card.className
                                .includes("p3d-room--locked"),
                            playDisabled: play
                                ? play.disabled
                                : null
                        };

                    }));

                const diagnose = (what) =>
                    `${what}\n` +
                    `renderer crashed: ${crashed}\n` +
                    `pageerrors: ${pageErrors.length}` +
                    (pageErrors.length
                        ? "\n  " + pageErrors.join("\n  ")
                        : "") +
                    `\nconsole errors: ${consoleErrors.length}` +
                    (consoleErrors.length
                        ? "\n  " + consoleErrors.join("\n  ")
                        : "") +
                    `\nlobby: ${JSON.stringify(lobby)}`;

                // LONDON (1) and SYDNEY (2) are affordable; the
                // fourteen dearer venues (4 to 32,768) are not - and
                // still none is locked: pressing one of those opens
                // Deposit instead (authenticated-lobby.spec.js).
                expect(
                    lobby.map((c) => c.locked),
                    diagnose("no venue may be locked")
                ).toEqual(new Array(16).fill(false));

                expect(
                    lobby.map((c) => c.playDisabled),
                    diagnose("every venue's PLAY is pressable")
                ).toEqual(new Array(16).fill(false));

                // ============================================
                // THE CLICK
                // ============================================
                //
                // An ordinary trusted click on an ENABLED button.
                // No force, no dispatchEvent, no direct call into
                // onPlay or startMatchmaking. Playwright's own
                // actionability check applies, which is the point:
                // if the button were disabled this would time out
                // rather than pretend.
                await starterPlay.click();

                // ---- SYNCHRONISED ON THE SERVER'S ANSWER ----
                //
                // Two different strings can appear here, and only
                // one of them means the join committed:
                //
                //   "Looking for an opponent…"  set OPTIMISTICALLY
                //       by AppShell.startMatchmaking, BEFORE the
                //       emit. It says nothing about the database.
                //
                //   "Waiting for an opponent…"  set by
                //       AppShell._onJoined, which runs on
                //       matchmaking:joined, which server.js emits
                //       only AFTER MatchmakingService.join1v1
                //       resolves - that is, after COMMIT.
                //
                // So waiting for the SECOND string is a real
                // happens-after edge for the wallet, escrow,
                // ledger and match rows read below. Asserting the
                // database before it would be a race.
                //
                // Not a websocket-frame wait: NetworkManager
                // connects with transports ["polling",
                // "websocket"] and lets Socket.IO upgrade, so the
                // acknowledgement may legitimately arrive over
                // HTTP polling and never appear in a websocket
                // frame at all. Not waitForTimeout either - that
                // would be a guess about how fast PostgreSQL is.
                await expect(
                    page.locator(`${SEARCH} .p3d-lobby__status`),
                    diagnose(
                        "the server never acknowledged the join")
                ).toHaveText("Waiting for an opponent…",
                    { timeout: 20_000 });

                // ============================================
                // BROWSER: the real SEARCHING state
                // ============================================
                //
                // One evaluate, same reasoning as the snapshot
                // above.
                const searching = await page.evaluate((scope) => {

                    const root = document.querySelector(scope);

                    const text = (sel) => {
                        const el = root
                            ? root.querySelector(sel)
                            : null;
                        return el ? el.textContent : null;
                    };

                    const lobbyEl =
                        document.querySelector(".p3d-lobby");

                    const buttons = root
                        ? [...root.querySelectorAll("button")]
                            .map((b) => b.textContent)
                        : [];

                    return {
                        title: text(".p3d-search__title"),
                        room: text(".p3d-search__room"),
                        fee: text(".p3d-search__fee"),
                        status: text(".p3d-lobby__status"),
                        buttons,
                        overlayDisplay: root
                            ? getComputedStyle(root).display
                            : null,
                        lobbyDisplay: lobbyEl
                            ? getComputedStyle(lobbyEl).display
                            : null,
                        // AppShell._onJoined stores the id the
                        // SERVER named (main3d.js:1413 exposes the
                        // shell). Read ONLY to correlate the
                        // browser's view with the database row -
                        // never asserted as a literal, because it
                        // is a generated UUID.
                        shellMatchId: window.poolShell
                            ? window.poolShell.searchingMatchId
                            : null
                    };

                }, SEARCH);

                const describe = (what) =>
                    `${what}\n` +
                    `searching: ${JSON.stringify(searching)}\n` +
                    `renderer crashed: ${crashed}`;

                expect(
                    searching.title,
                    describe("the searching view must be showing")
                ).toBe("FINDING OPPONENT");

                // setStake() renders the venue's name and
                // `Entry: ${formatUsdt(units)}`. Substring, not
                // equality: the exact wording is presentation, and
                // this test is not the place to freeze it.
                expect(
                    searching.room,
                    describe("the queued room must be named")
                ).toContain("SYDNEY HARBOUR LOUNGE");

                expect(
                    searching.fee,
                    describe("the stake at risk must be shown")
                ).toContain("2");

                // Only one player is in the match, so this is the
                // CREATED wording, not the JOINED one.
                expect(searching.status)
                    .toBe("Waiting for an opponent…");

                // The way out. Between the join and
                // paidGame:started the stake is LOCKED, and
                // without this button the only exit is the reaper.
                expect(
                    searching.buttons,
                    describe("a locked stake must be cancellable")
                ).toContain("CANCEL");

                // ---- WHICH VIEW IS DISPLAYED ----
                //
                // ViewState toggles element.style.display and
                // never detaches, so presence in the DOM proves
                // nothing - both overlays are always there. What
                // separates LOBBY from SEARCHING is which one is
                // displayed, so that is what is read.
                expect(
                    searching.lobbyDisplay,
                    describe("the lobby must be hidden while " +
                        "searching")
                ).toBe("none");

                expect(
                    searching.overlayDisplay,
                    describe("the searching overlay must be shown")
                ).not.toBe("none");

                // ============================================
                // AFTER: what the click actually wrote
                // ============================================
                // ---- THIS PLAYER'S OWN MATCH ----
                //
                // Reached through match_players, not by reading
                // the whole matches table and not by taking the
                // newest row: earlier specs share this database
                // and leave their own matches behind, so "the
                // only match" and "the latest match" are both
                // wrong in a full run. Ownership is the only
                // identification that cannot pick up someone
                // else's row.
                const matchRows = await db.query(
                    `SELECT m.id, m.mode, m.entry_fee,
                            m.pot_amount, m.status
                     FROM matches m
                     JOIN match_players mp ON mp.match_id = m.id
                     WHERE mp.user_id = $1`,
                    [fundedUserId]
                );

                expect(
                    matchRows.rows.length,
                    "the funded player must be in exactly one match"
                ).toBe(1);

                const match = matchRows.rows[0];

                expect(match.mode).toBe("1V1");

                expect(String(match.entry_fee))
                    .toBe(String(STAKE));

                // pot_amount is NOT zero: createMatch inserts 0,
                // then joinPaidMatch raises it by the entry fee
                // for each player who joins. With one seat filled
                // the pot holds one stake.
                expect(
                    String(match.pot_amount),
                    "the pot must hold exactly the one stake paid " +
                    "in so far"
                ).toBe(String(STAKE));

                // WAITING, not READY or PLAYING: a second player
                // has not arrived and this checkpoint creates none.
                expect(match.status).toBe("WAITING");

                // Correlation, not a literal: the browser must be
                // holding the id of the row the server created.
                expect(
                    searching.shellMatchId,
                    describe("the browser did not record the " +
                        "server's match id")
                ).toBe(match.id);

                const players = await db.query(
                    `SELECT match_id, user_id, seat_number, status
                     FROM match_players
                     WHERE match_id = $1`,
                    [match.id]
                );

                expect(players.rows.length).toBe(1);
                expect(players.rows[0].match_id).toBe(match.id);
                expect(players.rows[0].user_id).toBe(fundedUserId);
                expect(players.rows[0].seat_number).toBe(1);
                expect(players.rows[0].status).toBe("JOINED");

                const escrows = await db.query(
                    `SELECT match_id, user_id, amount, status
                     FROM escrows
                     WHERE match_id = $1`,
                    [match.id]
                );

                expect(
                    escrows.rows.length,
                    "one player, one escrow"
                ).toBe(1);

                expect(escrows.rows[0].match_id).toBe(match.id);
                expect(escrows.rows[0].user_id).toBe(fundedUserId);

                expect(String(escrows.rows[0].amount))
                    .toBe(String(STAKE));

                expect(escrows.rows[0].status).toBe("LOCKED");

                // Scoped to the PLAYER, not to the match: a row
                // that named the wrong match would then still be
                // counted here, and the reference_id assertion
                // below is what catches it. Filtering by match_id
                // would hide exactly that defect.
                const ledger = await db.query(
                    `SELECT type, amount, balance_before,
                            balance_after, reference_id, user_id
                     FROM wallet_transactions
                     WHERE user_id = $1`,
                    [fundedUserId]
                );

                expect(
                    ledger.rows.length,
                    "the join must write exactly one ledger row"
                ).toBe(1);

                const entry = ledger.rows[0];

                expect(entry.type).toBe("MATCH_ENTRY");
                expect(entry.user_id).toBe(fundedUserId);

                // POSITIVE. MatchService.joinPaidMatch records the
                // entry fee as a positive MATCH_ENTRY and encodes
                // the direction in balance_before/balance_after;
                // only WalletService.lockFunds - a dev-only path
                // that did NOT write this row - records it
                // negative. The two before/after fields below are
                // what actually pin the direction down.
                expect(String(entry.amount)).toBe(String(STAKE));

                expect(String(entry.balance_before))
                    .toBe(String(STAKE));

                expect(String(entry.balance_after)).toBe("0");

                // The ledger row points at the match it paid for.
                expect(entry.reference_id).toBe(match.id);

                // description is deliberately not asserted: it is
                // prose, and freezing it would make a copy edit a
                // test failure.

                // ============================================
                // THE MONEY INVARIANT
                // ============================================
                //
                // The stake MOVED. It was not created and it was
                // not destroyed.
                const after = await walletOf(FUNDED_USER.username);

                expect(String(after.available)).toBe("0");
                expect(String(after.locked)).toBe(String(STAKE));

                // BigInt, not Number: these are BIGINT columns and
                // the point of the money design is that no float
                // ever touches them.
                const totalBefore =
                    BigInt(before.available) + BigInt(before.locked);

                const totalAfter =
                    BigInt(after.available) + BigInt(after.locked);

                expect(
                    totalAfter,
                    "money was created or destroyed by the join"
                ).toBe(totalBefore);

                expect(
                    BigInt(before.available) -
                        BigInt(after.available),
                    "the fall in available must equal the rise in " +
                    "locked"
                ).toBe(
                    BigInt(after.locked) - BigInt(before.locked)
                );

                // And what is locked is exactly what the escrow
                // now holds.
                expect(
                    BigInt(after.locked),
                    "locked funds and escrow disagree"
                ).toBe(BigInt(escrows.rows[0].amount));

                // ============================================
                // NOTHING BROKE ON THE WAY
                // ============================================
                expect(crashed, "the renderer crashed")
                    .toBe(false);

                expect(
                    pageErrors,
                    "uncaught exception(s) during the money path:" +
                    "\n  " + pageErrors.join("\n  ")
                ).toEqual([]);

                expect(
                    consoleErrors,
                    "console error(s) during the money path:\n  " +
                    consoleErrors.join("\n  ")
                ).toEqual([]);

            } finally {

                // The scratch database is dropped by
                // globalTeardown; this only releases the pool so
                // the worker can exit.
                await db.end().catch(() => {});

            }

        });

});

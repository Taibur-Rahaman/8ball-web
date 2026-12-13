import { test, expect } from "@playwright/test";

import { TEST_USER } from "./support/testEnvironment.js";

// The scratch-only pool factory. It re-runs
// assertNotProduction() on the database name before returning a
// connection, so this import cannot be used to reach
// pool_platform.
import { scratchPool }
    from "../server/tests/support/scratchDatabase.js";

// ============================================================
// AUTHENTICATED LOBBY - CHECKPOINT 2
// ============================================================
//
// The chain this proves, end to end, with nothing simulated:
//
//   real browser -> real login form -> real HTTP POST
//   -> real Express route -> real AuthService -> real bcrypt
//   -> real PostgreSQL (scratch) -> real Set-Cookie
//   -> real authenticated lobby -> real stake tiers
//
// ---- NOTHING HERE IS MOCKED ----
// No route interception, no fetch stub, no fake AuthClient, no
// injected cookie, no seeded localStorage, no fake DOM. The only
// import from the repository is TEST_USER - the credentials the
// scratch database was seeded with - and importing them is the
// point: hard-coding the same strings in two files is how a test
// starts passing against the wrong account.
//
// ---- WHERE THE DATABASE COMES FROM ----
// e2e/support/testEnvironment.js creates a scratch database,
// migrates it, seeds exactly one player, and starts the real
// backend against it. See that file for why the backend is
// spawned there rather than by Playwright's webServer.
//
// ---- SCOPE ----
// It ends at the venues being VISIBLE. It does not click one,
// does not join a room, does not check a balance and does not
// enter a match. Those need matchmaking, which is a later
// checkpoint.

/**
 * The sixteen city venues, as LobbyView renders them (2026-12-07;
 * five tiers from POOL HALL to HIGH ROLLER before that). Fees are
 * the card's text, grouped as a player reads it.
 */
const EXPECTED_TIERS = [
    { id: "london", name: "DOWNTOWN LONDON", fee: "1" },
    { id: "sydney", name: "SYDNEY HARBOUR LOUNGE", fee: "2" },
    { id: "lisbon", name: "LISBON SUMMER CLUB", fee: "4" },
    { id: "tokyo", name: "TOKYO LANTERN HALL", fee: "8" },
    { id: "las-vegas", name: "LAS VEGAS NEON ROOM", fee: "16" },
    { id: "jakarta", name: "JAKARTA RING OF FIRE", fee: "32" },
    { id: "toronto", name: "TORONTO LAKESHORE SUITE", fee: "64" },
    { id: "cairo", name: "CAIRO NILE LOUNGE", fee: "128" },
    { id: "dubai", name: "DUBAI SKY LOUNGE", fee: "256" },
    { id: "shanghai", name: "SHANGHAI BUND CLUB", fee: "512" },
    { id: "paris", name: "PARIS ROOFTOP CLUB", fee: "1,024" },
    { id: "rio", name: "RIO CARNIVAL CLUB", fee: "2,048" },
    { id: "istanbul", name: "ISTANBUL BOSPHORUS HALL", fee: "4,096" },
    { id: "venice", name: "VENICE MASQUERADE HALL", fee: "8,192" },
    { id: "monaco", name: "MONACO RIVIERA CLUB", fee: "16,384" },
    { id: "manhattan", name: "MANHATTAN PENTHOUSE", fee: "32,768" }
];

test.describe("authenticated lobby", () => {

    test("signs in through the real UI and reaches the lobby",
        async ({ page }) => {

            const consoleErrors = [];
            const pageErrors = [];
            let crashed = false;

            page.on("console", (m) => {
                if (m.type() === "error") {
                    consoleErrors.push(m.text());
                }
            });

            page.on("pageerror", (e) => pageErrors.push(e.message));

            // ---- RENDERER CRASH DETECTOR ----
            //
            // A dead renderer makes every subsequent text read
            // return "", so an assertion fails with an empty
            // Received value and then retries until the test
            // budget expires - which is indistinguishable from a
            // genuinely empty element unless the crash is
            // recorded. Playwright surfaces the underlying cause
            // only afterwards, as
            //   Protocol error (Runtime.callFunctionOn):
            //   Internal server error, session closed
            // by which point the failure has already been
            // attributed to the wrong thing.
            page.on("crash", () => { crashed = true; });

            // Timestamps, so a future failure says WHERE in the
            // sequence the session became unusable rather than
            // only that it did.
            const startedAt = Date.now();

            // ---- 1. the real application ----
            await page.goto("/", { waitUntil: "domcontentloaded" });

            // ---- 2. the login form is the initial state ----
            //
            // Asserted BEFORE signing in, so "the lobby appeared"
            // later cannot be satisfied by a page that was never
            // on the login view.
            const identifier =
                page.getByPlaceholder("Username or email");

            const password = page.getByPlaceholder("Password");

            await expect(identifier).toBeVisible();
            await expect(password).toBeVisible();

            // ---- 3. credentials, typed into the real fields ----
            await identifier.fill(TEST_USER.username);
            await password.fill(TEST_USER.password);

            await expect(identifier).toHaveValue(TEST_USER.username);

            // ---- 4. submit, and capture the REAL response ----
            //
            // Waiting on the response rather than on a timeout is
            // what makes this an authentication test: it asserts
            // the backend answered 200 to POST /api/auth/login,
            // not merely that the screen changed.
            const [loginResponse] = await Promise.all([
                page.waitForResponse((response) =>
                    response.url().includes("/api/auth/login") &&
                    response.request().method() === "POST"),
                page.getByRole("button", { name: "SIGN IN" }).click()
            ]);

            expect(
                loginResponse.status(),
                `POST /api/auth/login returned ` +
                `${loginResponse.status()}`
            ).toBe(200);

            // ---- 5. the session actually exists in the browser ----
            //
            // The server sets two cookies. csrfToken is the one
            // the client reads to decide it has a session
            // (AuthClient.hasSession), and refreshToken is the
            // httpOnly credential. Both are asserted because
            // either alone would be a half-established session.
            const cookies = await page.context().cookies();

            const names = cookies.map((c) => c.name);

            expect(
                names,
                `cookies after login: ${JSON.stringify(names)}`
            ).toContain("csrfToken");

            expect(names).toContain("refreshToken");

            const refresh = cookies.find(
                (c) => c.name === "refreshToken");

            expect(
                refresh.httpOnly,
                "the refresh token must be httpOnly - a readable " +
                "one is the XSS exposure the cookie migration removed"
            ).toBe(true);

            // ---- 6. the login view is gone ----
            await expect(identifier).toBeHidden();
            await expect(password).toBeHidden();

            // ---- 7. the real lobby is showing ----
            //
            // ViewState toggles display, so the lobby element
            // existing is not enough - it must be visible.
            const lobby = page.locator(".p3d-lobby");

            await expect(lobby).toBeVisible();

            // ---- 8. all sixteen venues rendered ----
            //
            // Asserted against the DOM LobbyView actually builds:
            // a .p3d-room card per tier, carrying a
            // .p3d-room--<id> modifier and a .p3d-room__name.
            // StakeConfig is deliberately NOT imported - this
            // checks what a player sees, and duplicating the
            // config would let both drift together.
            await expect(page.locator(".p3d-room")).toHaveCount(16);

            // ---- ONE SNAPSHOT, BEFORE THE PER-TIER LOOP ----
            //
            // Read in a single round trip so the sixteen cards are
            // observed in the SAME state. Looping with separate
            // assertions cannot distinguish "this tier is wrong"
            // from "the page died between tier one and tier two",
            // and the first Windows run hit exactly that
            // ambiguity: starter passed, club reported "".
            //
            // Non-secret by construction - class names and the
            // rendered fee/name text only. No cookies, no tokens,
            // no balances, no environment.
            const snapshot = await page.$$eval(".p3d-room", (cards) =>
                cards.map((card) => {

                    const play =
                        card.querySelector(".p3d-room__play");

                    return {
                        className: card.className,
                        children: card.childElementCount,
                        name: (card.querySelector(".p3d-room__name")
                            || {}).textContent ?? null,
                        fee: (card.querySelector(".p3d-room__fee")
                            || {}).textContent ?? null,

                        // ---- added by Checkpoint 3A ----
                        // Read in the SAME round trip as the rest,
                        // deliberately: the previous session
                        // instability appeared under repeated CDP
                        // locator calls, so the lock state is
                        // gathered here rather than by five more
                        // locator assertions.
                        locked: card.className
                            .includes("p3d-room--locked"),
                        lock: (card.querySelector(".p3d-room__lock")
                            || {}).textContent ?? null,
                        playDisabled: play ? play.disabled : null,
                        playLabel: play ? play.textContent : null
                    };

                }));

            const snapshotAt = Date.now();

            const rendered = JSON.stringify(snapshot, null, 1);

            /**
             * Attached to EVERY assertion below.
             *
             * The previous run failed on
             * `.p3d-room--elite .p3d-room__name` with a bare
             * Received "" - because that assertion carried no
             * message at all. Crash state, console errors and the
             * captured DOM are read at the moment the assertion
             * fails, so whichever one fails explains itself.
             */
            const diagnose = (what) =>
                `${what}\n` +
                `renderer crashed: ${crashed}\n` +
                `pageerror events: ${pageErrors.length}` +
                (pageErrors.length
                    ? "\n  " + pageErrors.join("\n  ") : "") +
                `\nconsole errors: ${consoleErrors.length}` +
                (consoleErrors.length
                    ? "\n  " + consoleErrors.join("\n  ") : "") +
                `\nDOM at snapshot:\n${rendered}`;

            expect(
                crashed,
                diagnose(
                    "the renderer crashed before the stake tiers " +
                    "could be read - an empty text value is the " +
                    "dead page, not the lobby.")
            ).toBe(false);

            // ---- 8a. THE SNAPSHOT ITSELF MUST BE CORRECT ----
            //
            // Asserted against the single round trip above, so
            // this cannot be affected by anything that happens to
            // the page afterwards.
            //
            // This is the decisive split. If these five pass and
            // the live locators below then read "", the DOM was
            // provably correct and the browser stopped answering -
            // which is a renderer/session fault, not a LobbyView
            // one. If these fail, the application really did
            // render the wrong thing.
            expect(
                snapshot.map((c) => c.name),
                diagnose("the sixteen venue names, as rendered")
            ).toEqual(EXPECTED_TIERS.map((t) => t.name));

            for (const [i, tier] of EXPECTED_TIERS.entries()) {
                expect(
                    snapshot[i].fee,
                    diagnose(`${tier.id} fee, as rendered`)
                ).toContain(tier.fee);
            }

            // ---- 8b. the per-tier LIVE locator loop is GONE ----
            //
            // It used to run fifteen more locator assertions here,
            // re-reading text the snapshot had already returned.
            // Three Windows runs failed inside that loop at three
            // DIFFERENT points - club fee, elite name, elite fee -
            // each time with Received "" and then
            //   Protocol error (Runtime.callFunctionOn):
            //   Internal server error, session closed
            // while the snapshot taken moments earlier held the
            // correct value for every card, with
            // renderer crashed: false, 0 pageerrors, 0 console
            // errors.
            //
            // ---- WHY REMOVING IT IS NOT WEAKENING ----
            // Every value it checked is still asserted, from the
            // same real browser DOM, immediately above: five card
            // classNames, five names, five fees. The snapshot is
            // the STRONGER assertion of the two - it observes all
            // five cards in ONE consistent state, where the loop
            // sampled fifteen separate states and could not tell a
            // wrong value from a stale read.
            //
            // ---- WHAT THE LOOP WAS ACTUALLY ADDING ----
            // Auto-waiting, which the snapshot no longer needs -
            // toHaveCount(5) above has already waited for the grid
            // to settle - and liveness, which .p3d-lobby's
            // toBeVisible() already covers.
            //
            // The nine live locator operations before this point
            // all pass consistently, so locators as such are fine.
            // What is not fine is fifteen rapid text reads against
            // a page running an unthrottled requestAnimationFrame
            // loop with WebGL and Rapier: the CDP evaluation dies
            // partway, at a different index each run. That is a
            // browser/harness resource limit, not something the
            // application renders wrongly, and the fix is to stop
            // asking the same question fifteen times.
            const readyAt = Date.now();

            console.log(
                `[e2e] lobby verified in ${readyAt - startedAt}ms ` +
                `(snapshot at ${snapshotAt - startedAt}ms)`
            );

            // ============================================
            // CHECKPOINT 3A - A ZERO-BALANCE USER CANNOT
            // ENTER PAID MATCHMAKING
            // ============================================
            //
            // The seeded player has available_balance = 0, so
            // every tier is unaffordable. This proves the guard
            // in the REAL browser, against the REAL LobbyView,
            // with the REAL backend running - which no existing
            // test does: LobbyRoomsTest exercises the same logic
            // against a hand-built fake document, and
            // PlaySocketIntegrationTest drives sockets from Node
            // without a browser at all.
            //
            // ---- NOTHING IS BYPASSED ----
            // No button is force-enabled, no synthetic event is
            // dispatched, no handler is invoked directly.
            //
            // ---- SINCE THE LOBBY REDESIGN (2026-12) ----
            // No venue is locked any more. The guard moved from a
            // disabled button to the click: an unaffordable PLAY
            // opens Deposit with the shortfall filled in, and the
            // money path is never reached. The database counts in
            // 11 are still the decisive assertion.

            // ---- 10a. the database starts empty ----
            //
            // Established BEFORE the UI assertions so the "after"
            // counts below mean something. scratchPool() re-runs
            // assertNotProduction() on the name, so this cannot
            // open a connection to pool_platform even if the
            // environment were wrong.
            const scratchName = process.env.E2E_SCRATCH_DB;

            expect(
                scratchName,
                "globalSetup did not publish E2E_SCRATCH_DB - the " +
                "database assertions below would silently test " +
                "nothing"
            ).toBeTruthy();

            const db = scratchPool(scratchName);

            const countAll = async () => {

                const { rows } = await db.query(
                    `SELECT
                         (SELECT COUNT(*)::int FROM matches)
                             AS matches,
                         (SELECT COUNT(*)::int FROM match_players)
                             AS match_players,
                         (SELECT COUNT(*)::int FROM escrows)
                             AS escrows,
                         (SELECT COUNT(*)::int
                          FROM wallet_transactions)
                             AS wallet_transactions`
                );

                return rows[0];

            };

            try {

                const before = await countAll();

                expect(
                    before,
                    "the scratch database was not empty before the " +
                    "UI was touched"
                ).toEqual({
                    matches: 0,
                    match_players: 0,
                    escrows: 0,
                    wallet_transactions: 0
                });

                // ---- 10b. NO tier is locked, even at zero ----
                //
                // Asserted from the single snapshot taken above:
                // no lock marker and no lock text on any card.
                expect(
                    snapshot.map((c) => c.locked),
                    diagnose("no tier may be locked")
                ).toEqual(new Array(16).fill(false));

                expect(
                    snapshot.map((c) => c.lock),
                    diagnose("no lock text may be rendered")
                ).toEqual(new Array(16).fill(""));

                // ---- 10c. choose 2X, then wait for the real state ----
                //
                // The venue carousel appears once a mode is chosen.
                // Two synchronisation points, both real assertions:
                // the lobby is armed (LONDON's PLAY is enabled) and
                // the server's zero balance has landed - so the
                // click below is judged on the fetched balance, not
                // on "unknown".
                await page.locator(".p3d-lobby__mode--2x").click();

                const starterPlay = page.locator(
                    ".p3d-room--london .p3d-room__play");

                await expect(
                    starterPlay,
                    diagnose("LONDON's PLAY never armed")
                ).toBeEnabled({ timeout: 15_000 });

                await expect(
                    page.locator(".p3d-lobby__wallet .p3d-lobby__value"),
                    diagnose("the zero balance never arrived")
                ).toHaveText(/^\s*0 USDT\s*$/, { timeout: 15_000 });

                // ---- 10d. a real click goes to Deposit ----
                //
                // An ordinary trusted click on an ENABLED button:
                // no force, no synthetic event. The lobby sends an
                // unaffordable PLAY to Deposit with the shortfall
                // filled in, instead of to matchmaking.
                await starterPlay.click();

                // Deposit has two notes now (the shortfall, then the
                // network and minimum), so pick the shortfall one by
                // its text rather than by position.
                await expect(
                    page.locator(".p3d-deposit__note")
                        .filter({ hasText: "more to play that venue" }),
                    diagnose("an unaffordable PLAY must open " +
                        "Deposit with the shortfall")
                ).toHaveText(/You need 1 USDT more to play that venue/,
                    { timeout: 15_000 });

                // ---- 12. and nothing started searching ----
                //
                // ViewState hides views with style.display and
                // never detaches them, so the room labels are still
                // readable here: none may read SEARCHING…. At a
                // zero balance every venue's button names what is
                // missing - its whole entry fee - and leads to
                // Deposit, which is what step 10d just proved for
                // DOWNTOWN LONDON.
                const after = await page.$$eval(".p3d-room", (c) =>
                    c.map((card) => (
                        card.querySelector(".p3d-room__play")
                        || {}).textContent ?? null));

                expect(
                    after,
                    diagnose("a room that began searching would " +
                        "read SEARCHING…")
                ).toEqual(EXPECTED_TIERS.map((t) => `ADD ${t.fee} USDT`));

                // ---- 11. and the database is untouched ----
                //
                // The decisive assertion. If any part of the guard
                // had failed, matchmaking:join would have created
                // a match, a match_players row, a LOCKED escrow
                // and a MATCH_ENTRY ledger row - all four in one
                // transaction. Zero across all four proves no
                // money moved.
                expect(
                    await countAll(),
                    "a zero-balance click reached the money path"
                ).toEqual({
                    matches: 0,
                    match_players: 0,
                    escrows: 0,
                    wallet_transactions: 0
                });

            } finally {

                await db.end().catch(() => {});

            }

            // ---- 9. nothing broke on the way ----
            expect(
                pageErrors,
                "uncaught exception(s):\n  " + pageErrors.join("\n  ")
            ).toEqual([]);

            expect(
                consoleErrors,
                "console error(s):\n  " + consoleErrors.join("\n  ")
            ).toEqual([]);

        });

});

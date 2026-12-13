import { test, expect } from "@playwright/test";

// ============================================================
// BROWSER BOOT SMOKE - CHECKPOINT 1
// ============================================================
//
// The narrowest possible claim: the application starts in a real
// Chromium and reaches a usable initial state.
//
// ---- WHAT THIS DELIBERATELY DOES NOT TEST ----
// No login, no matchmaking, no wallet, no tournament, no shot,
// no physics, no settlement, no environment comparison. Each of
// those is a later checkpoint with its own prerequisites - and
// several of them need a backend and a database, which this one
// pointedly does not.
//
// ---- WHAT MAKES IT A REAL TEST ----
// It imports NOTHING from src/ or server/. It cannot: the whole
// value of this file is that it observes the application the way
// a player does - through a browser, over HTTP, from the built
// entry point. A test that reached into application modules
// would be another unit test wearing a browser costume, and the
// 95 Node suites already cover that ground properly.
//
// Nothing here fakes a document, stubs WebGL, or mocks the
// shell.

/**
 * Console and page-error collector.
 *
 * Attached before the first navigation so nothing that happens
 * during boot is missed.
 *
 * `pageerror` is an UNCAUGHT exception reaching the window -
 * always a genuine defect. `console.error` is softer: the
 * application logs deliberate diagnostics through it, so the
 * assertions below treat the two differently and say which is
 * which when they fail.
 */
function collectProblems(page) {

    const consoleErrors = [];
    const pageErrors = [];

    page.on("console", (message) => {
        if (message.type() === "error") {
            consoleErrors.push(message.text());
        }
    });

    page.on("pageerror", (error) => {
        pageErrors.push(error.message);
    });

    return { consoleErrors, pageErrors };
}

test.describe("application boot", () => {

    test("boots in a real browser and renders the shell", async ({ page }) => {

        const { consoleErrors, pageErrors } = collectProblems(page);

        const response = await page.goto("/", {
            waitUntil: "domcontentloaded"
        });

        // ---- 1. the document was actually served ----
        expect(
            response,
            "no response for / - is the dev server running?"
        ).not.toBeNull();

        expect(
            response.status(),
            `GET / returned ${response && response.status()}`
        ).toBe(200);

        // ---- 2. the entry point is the real application ----
        //
        // Guards against a stale or placeholder index.html being
        // served: this is the module the browser must fetch for
        // any of the rest to mean anything.
        await expect(
            page.locator('script[src="/src/game3d/main3d.js"]')
        ).toHaveCount(1);

        // ---- 3. the mount point exists and gets FILLED ----
        //
        // #app is empty in index.html. boot() builds the shell
        // into it, so a non-empty #app is the first evidence that
        // application JavaScript ran at all - not merely that a
        // file was served.
        const app = page.locator("#app");

        await expect(app).toHaveCount(1);

        await expect
            .poll(
                async () => app.evaluate((el) => el.childElementCount),
                {
                    message:
                        "#app never received any children - boot() " +
                        "did not build the UI shell",
                    timeout: 20_000
                }
            )
            .toBeGreaterThan(0);

        // ---- 4. the page is not blank ----
        //
        // Children alone could be invisible scaffolding. This
        // asserts the rendered document has real visible text,
        // which is what "not a blank page" means to a player.
        const visibleText = (
            await page.locator("body").innerText()
        ).trim();

        expect(
            visibleText.length,
            "the page rendered no visible text - blank page"
        ).toBeGreaterThan(0);

        // ---- 5. a valid INITIAL state ----
        //
        // With no session the app must land on the sign-in view.
        // AuthClient.hasSession reads a cookie synchronously, so
        // a fresh context has none and this is deterministic - no
        // backend is consulted to decide it.
        //
        // Matched on the input placeholders rather than on copy
        // or CSS class names, because those are the most stable
        // user-visible contract the login view exposes.
        await expect(
            page.getByPlaceholder("Username or email")
        ).toBeVisible();

        await expect(
            page.getByPlaceholder("Password")
        ).toBeVisible();

        // ---- 6. nothing threw ----
        //
        // An uncaught exception during boot is always a defect,
        // and is reported before console noise because it is the
        // more serious of the two.
        expect(
            pageErrors,
            "uncaught exception(s) during boot:\n  " +
            pageErrors.join("\n  ")
        ).toEqual([]);

        // ---- 7. and nothing was logged as an error ----
        //
        // No allowlist. If this fails, read the names: the
        // application's own diagnostics are specific, so the
        // message identifies the subsystem. In particular
        // "Gameplay engine failed to initialise:" means Chromium
        // gave the renderer no WebGL context - an environment
        // problem with a documented one-line fix in
        // playwright.config.js, not an application bug.
        //
        // It is asserted rather than tolerated on purpose. A
        // harness that quietly forgives console errors on its
        // first day forgives them forever.
        expect(
            consoleErrors,
            "console error(s) during boot:\n  " +
            consoleErrors.join("\n  ")
        ).toEqual([]);

    });

});

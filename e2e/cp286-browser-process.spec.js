import { test, expect, chromium } from "@playwright/test";

// ============================================================
// CP286 - BROWSER PROCESS MICRO-EXPERIMENT
// ============================================================
//
// One narrow question, and nothing else:
//
//   does sharing ONE Chromium browser process correlate with the
//   ~2.4-2.6 second wall-clock stalls CP284 measured?
//
// ---- WHY THIS IS A SEPARATE FILE ----
//
// CP285 established that the literal comparison cannot be done
// inside gameplay-shot.spec.js: that test receives one `browser`
// fixture, both its contexts come from it, and a second Chromium
// process would mean a second login, a second matchmaking join
// and a second escrowed match on accounts the run asserts are
// unseated. Duplicating a real-money match to time a browser was
// the wrong trade.
//
// Nothing here authenticates, joins matchmaking, creates a match,
// touches a wallet, an escrow or the pool simulation, or imports
// a single application module. Four pages sit on the login shell
// and are asked to add up the integers below 20,000.
//
// ---- WHY THE LOGIN SHELL IS THE RIGHT STATE ----
//
// main3d.js gates the render loop to VIEW.MATCH, so an
// unauthenticated page is NOT rendering. Every page in this
// experiment is therefore equally idle, and any stall one of them
// shows comes from outside itself - which is the hypothesis.
//
// ---- THE ONLY INTENTIONAL DIFFERENCE ----
//
//   CONTROL    two BrowserContexts inside ONE Browser
//   ISOLATED   two separate Browser instances
//
// Same URL, same launch arguments, same (inherited) viewport,
// same unauthenticated state, same measurement. If the stall
// tracks the process boundary it will separate these two; if it
// does not, the cause is above Chromium.
//
// Run: npx playwright test e2e/cp286-browser-process.spec.js \
//        --workers=1 --trace off

const BASE_URL = "http://127.0.0.1:5173";

const ROUNDS = 8;

/** The three flags CP68 established, as the effective set. */
const EXPECTED_ARGS = [
    "--use-gl=swiftshader",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows"
];

/**
 * Reads the launch arguments from the real Playwright config
 * rather than restating them.
 *
 * Retyping them here would let the two conditions drift apart
 * silently, and a comparison between processes launched with
 * different flags measures nothing. If the config does not expose
 * exactly the expected set, the caller stops.
 */
async function resolveConfiguredArgs() {

    const cfg = (await import("../playwright.config.js")).default;

    const project = Array.isArray(cfg.projects)
        ? cfg.projects.find((p) => p.name === "chromium")
        : null;

    const args = project && project.use && project.use.launchOptions
        ? project.use.launchOptions.args
        : null;

    const ok = Array.isArray(args) &&
        args.length === EXPECTED_ARGS.length &&
        EXPECTED_ARGS.every((f) => args.includes(f));

    return { args, ok };

}

/**
 * ONE bounded page.evaluate. No rAF, no setTimeout, no
 * setInterval, no listeners, no poll, no retry, no timer, no
 * mouse.
 *
 * Two clocks: the page times its own synchronous work between two
 * adjacent performance.now() reads, and Node times the whole
 * await around it.
 *
 *   wall large, pageWork ~0     the page ran instantly once it was
 *                               reached - the delay is elsewhere
 *   wall large, pageWork large  the main thread was blocked while
 *                               executing
 *
 * 20,000 integer additions allocate nothing, touch no application
 * object and cost microseconds on an unobstructed thread.
 */
async function measurePage(page) {

    const nodeStart = performance.now();

    const result = await page.evaluate(() => {

        const pageStart = performance.now();

        let checksum = 0;

        for (let i = 0; i < 20000; i += 1) {
            checksum += i;
        }

        const pageEnd = performance.now();

        return {
            pageWorkMs: pageEnd - pageStart,
            pageNow: pageEnd,
            checksum,
            hidden: document.hidden,
            visibilityState: document.visibilityState,
            hasFocus: document.hasFocus(),
            readyState: document.readyState
        };

    });

    const nodeEnd = performance.now();

    return {
        wallMs: Math.round(nodeEnd - nodeStart),
        pageWorkMs: Math.round(result.pageWorkMs * 1000) / 1000,
        pageNow: Math.round(result.pageNow),
        checksum: result.checksum,
        hidden: result.hidden,
        visibilityState: result.visibilityState,
        hasFocus: result.hasFocus,
        readyState: result.readyState
    };

}

/** One observation, as a line. */
function line(round, label, m) {
    return `round=${round} ${label} ` +
        `wall=${m.wallMs}ms ` +
        `pageWork=${m.pageWorkMs}ms ` +
        `hidden=${m.hidden} ` +
        `visibility=${m.visibilityState} ` +
        `focus=${m.hasFocus} ` +
        `readyState=${m.readyState}`;
}

/**
 * A real process identifier if a documented accessor yields one,
 * and the honest absence of one otherwise.
 *
 * No private channel is opened to manufacture a pid. The
 * structural distinction - distinct Browser objects - is the
 * evidence this experiment actually relies on.
 */
function pidOf(browser) {
    try {
        const proc = typeof browser.process === "function"
            ? browser.process()
            : null;
        return proc && typeof proc.pid === "number"
            ? String(proc.pid)
            : "not-exposed";
    } catch {
        return "not-exposed";
    }
}

/** Numeric summary of one condition's wall times. */
function summarise(label, samples) {
    const walls = samples.map((s) => s.wallMs).sort((a, b) => a - b);
    const work = samples.map((s) => s.pageWorkMs)
        .sort((a, b) => a - b);
    return `  ${label}: n=${walls.length} ` +
        `wall min=${walls[0]}ms ` +
        `median=${walls[Math.floor(walls.length / 2)]}ms ` +
        `max=${walls[walls.length - 1]}ms | ` +
        `pageWork min=${work[0]}ms ` +
        `max=${work[work.length - 1]}ms | ` +
        `wall>1000ms=${walls.filter((w) => w > 1000).length} ` +
        `wall>2000ms=${walls.filter((w) => w > 2000).length}`;
}

test.describe("CP286 browser process micro-experiment", () => {

    // Four page loads and 32 measurements. Generous, and not a
    // timing assertion: the default per-test budget was written
    // for a single page.
    test.slow();

    test("shared vs isolated Chromium process wall-clock latency",
        async ({ browser }) => {

            const { args, ok } = await resolveConfiguredArgs();

            console.log(
                `\n[CP286 ARGS] configured = ${JSON.stringify(args)}`);

            if (!ok) {
                console.log(
                    "[CP286 ARGS] DISCREPANCY - expected exactly " +
                    `${JSON.stringify(EXPECTED_ARGS)}.\n` +
                    "  Launching a second process with a different " +
                    "flag set would make the comparison\n" +
                    "  meaningless, so the experiment stops here " +
                    "rather than producing a number\n" +
                    "  nobody should trust."
                );
            }

            expect(
                ok,
                "playwright.config.js must expose exactly the three " +
                "CP68 launch flags for this experiment to be valid; " +
                `it exposed ${JSON.stringify(args)}`
            ).toBe(true);

            let controlA = null;
            let controlB = null;
            let isolatedBrowserA = null;
            let isolatedBrowserB = null;
            let isoCtxA = null;
            let isoCtxB = null;

            try {

                // ====================================
                // CONTROL - one Browser, two contexts
                // ====================================
                //
                // The fixture browser, which is the arrangement
                // gameplay-shot.spec.js actually uses. Contexts
                // are created with baseURL alone, exactly as that
                // spec does, so viewport and device scale factor
                // fall back to the same defaults on all four
                // pages.
                controlA = await browser.newContext({
                    baseURL: BASE_URL });

                controlB = await browser.newContext({
                    baseURL: BASE_URL });

                const pageCA = await controlA.newPage();
                const pageCB = await controlB.newPage();

                await pageCA.goto("/", {
                    waitUntil: "domcontentloaded" });

                await pageCB.goto("/", {
                    waitUntil: "domcontentloaded" });

                // ====================================
                // ISOLATED - two Browsers
                // ====================================
                isolatedBrowserA = await chromium.launch({ args });
                isolatedBrowserB = await chromium.launch({ args });

                isoCtxA = await isolatedBrowserA.newContext({
                    baseURL: BASE_URL });

                isoCtxB = await isolatedBrowserB.newContext({
                    baseURL: BASE_URL });

                const pageIA = await isoCtxA.newPage();
                const pageIB = await isoCtxB.newPage();

                await pageIA.goto("/", {
                    waitUntil: "domcontentloaded" });

                await pageIB.goto("/", {
                    waitUntil: "domcontentloaded" });

                // ---- TASK 2/4: all four loaded, and the shape ----
                const shape = [
                    ["CONTROL  A", pageCA],
                    ["CONTROL  B", pageCB],
                    ["ISOLATED A", pageIA],
                    ["ISOLATED B", pageIB]
                ];

                console.log("\n[CP286 PROCESS]");
                console.log(
                    "CONTROL:\n" +
                    "  one Browser object, two BrowserContexts\n" +
                    `  browser version = ${browser.version()}\n` +
                    `  pid             = ${pidOf(browser)}`);
                console.log(
                    "ISOLATED:\n" +
                    "  two Browser objects, one BrowserContext each\n" +
                    `  browserA version = ${
                        isolatedBrowserA.version()}\n` +
                    `  browserA pid     = ${pidOf(isolatedBrowserA)}\n` +
                    `  browserB version = ${
                        isolatedBrowserB.version()}\n` +
                    `  browserB pid     = ${pidOf(isolatedBrowserB)}`);
                console.log(
                    "  distinct Browser objects = " +
                    `${browser !== isolatedBrowserA &&
                        browser !== isolatedBrowserB &&
                        isolatedBrowserA !== isolatedBrowserB}`);

                for (const [label, page] of shape) {

                    const state = await measurePage(page);

                    console.log(
                        `  ${label} loaded: ` +
                        `readyState=${state.readyState} ` +
                        `hidden=${state.hidden} ` +
                        `visibility=${state.visibilityState} ` +
                        `focus=${state.hasFocus}`);

                    expect(
                        state.readyState,
                        `${label} never reached a loaded readyState`
                    ).not.toBe("loading");

                }

                // ====================================
                // THE MATRIX
                // ====================================
                //
                // All four pages are sampled within the same
                // round, so the two conditions are observed at the
                // same moments. For an intermittent phenomenon,
                // sampling one condition for eight rounds and then
                // the other would confound the result with
                // whatever the machine was doing at the time.
                const control = [];
                const isolated = [];

                for (let round = 1; round <= ROUNDS; round += 1) {

                    const ca = await measurePage(pageCA);
                    const cb = await measurePage(pageCB);
                    const ia = await measurePage(pageIA);
                    const ib = await measurePage(pageIB);

                    control.push(
                        { round, label: "A", m: ca },
                        { round, label: "B", m: cb });

                    isolated.push(
                        { round, label: "A", m: ia },
                        { round, label: "B", m: ib });

                    // Printed as it goes, so a stall or a crash
                    // later still leaves the earlier rounds on
                    // stdout.
                    console.log(
                        `\n[CP286 ROUND ${round}]\n` +
                        "  CONTROL  " + line(round, "A", ca) + "\n" +
                        "  CONTROL  " + line(round, "B", cb) + "\n" +
                        "  ISOLATED " + line(round, "A", ia) + "\n" +
                        "  ISOLATED " + line(round, "B", ib));

                }

                // ---- the two grouped blocks, as requested ----
                console.log("\n[CP286 CONTROL]");
                for (const s of control) {
                    console.log(line(s.round, s.label, s.m));
                }

                console.log("\n[CP286 ISOLATED]");
                for (const s of isolated) {
                    console.log(line(s.round, s.label, s.m));
                }

                console.log("\n[CP286 SUMMARY]");
                console.log(summarise(
                    "CONTROL  (shared process)",
                    control.map((s) => s.m)));
                console.log(summarise(
                    "ISOLATED (separate processes)",
                    isolated.map((s) => s.m)));
                console.log(
                    "\n  Read it as: if CONTROL carries wall>2000ms " +
                    "samples and ISOLATED does not,\n" +
                    "  that supports shared-process contention. If " +
                    "both do, the cause is above\n" +
                    "  the Chromium process boundary. No timing " +
                    "assertion is made either way -\n" +
                    "  this test measures; it does not police.");

                // Deliberately NOT asserted: any wall-time bound.
                // A threshold here would turn a diagnostic into a
                // flaky gate on machine load.

            } finally {

                for (const c of [controlA, controlB, isoCtxA, isoCtxB]) {
                    if (c) {
                        await c.close().catch(() => {});
                    }
                }

                for (const b of [isolatedBrowserA, isolatedBrowserB]) {
                    if (b) {
                        await b.close().catch(() => {});
                    }
                }

            }

        });

});

import { test, expect } from "@playwright/test";

test("CP298 effective Playwright launch audit", async ({ browser, browserName }) => {
    console.log("\n========== CP298 EFFECTIVE PLAYWRIGHT LAUNCH ==========");

    console.log(`[CP298] browserName = ${browserName}`);
    console.log(`[CP298] browserType = ${browser.browserType().name()}`);

    const context = await browser.newContext();
    const page = await context.newPage();

    await page.goto("http://127.0.0.1:5173/", {
        waitUntil: "domcontentloaded",
        timeout: 30_000,
    });

    await page.waitForTimeout(1000);

    const browserInfo = await page.evaluate(() => {
        const canvas = document.querySelector("canvas");

        let gl = null;
        let contextType = null;

        if (canvas) {
            gl =
                canvas.getContext("webgl2") ||
                canvas.getContext("webgl") ||
                canvas.getContext("experimental-webgl");

            contextType = gl
                ? (gl instanceof WebGL2RenderingContext
                    ? "WebGL2"
                    : "WebGL")
                : null;
        }

        if (!gl) {
            return {
                canvas: !!canvas,
                contextType: null,
                vendor: null,
                renderer: null,
                unmaskedVendor: null,
                unmaskedRenderer: null,
                userAgent: navigator.userAgent,
            };
        }

        const debug =
            gl.getExtension("WEBGL_debug_renderer_info");

        return {
            canvas: true,
            contextType,
            vendor: gl.getParameter(gl.VENDOR),
            renderer: gl.getParameter(gl.RENDERER),
            unmaskedVendor: debug
                ? gl.getParameter(debug.UNMASKED_VENDOR_WEBGL)
                : null,
            unmaskedRenderer: debug
                ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)
                : null,
            userAgent: navigator.userAgent,
        };
    });

    console.log(
        "[CP298 PAGE WEBGL]\n" +
        JSON.stringify(browserInfo, null, 2)
    );

    /*
     * Playwright intentionally does not expose a public Browser PID or
     * complete Chromium argv through the Browser object. Do not inspect
     * private Playwright internals here.
     *
     * Instead, resolve the configured project exactly as Playwright sees
     * it at test startup.
     */
    const project = test.info().project;

    console.log("\n[CP298 PROJECT]");
    console.log(`project.name = ${project.name}`);
    console.log(
        `project.use.launchOptions = ${
            JSON.stringify(project.use?.launchOptions ?? null)
        }`
    );

    console.log(
        `project.use.channel = ${
            JSON.stringify(project.use?.channel ?? null)
        }`
    );

    console.log(
        `project.use.executablePath = ${
            JSON.stringify(project.use?.executablePath ?? null)
        }`
    );

    console.log(
        `project.use.browserName = ${
            JSON.stringify(project.use?.browserName ?? null)
        }`
    );

    console.log(
        `project.use.headless = ${
            JSON.stringify(project.use?.headless ?? null)
        }`
    );

    /*
     * Import the config directly as a second independent observation.
     * This does NOT mutate it.
     */
    const cfg = (await import("../playwright.config.js")).default;

    const chromiumProject = Array.isArray(cfg.projects)
        ? cfg.projects.find((p) => p.name === "chromium")
        : null;

    console.log("\n[CP298 CONFIG IMPORT]");
    console.log(
        `chromium project found = ${Boolean(chromiumProject)}`
    );

    console.log(
        `config.launchOptions = ${
            JSON.stringify(
                chromiumProject?.use?.launchOptions ?? null
            )
        }`
    );

    console.log(
        `config.channel = ${
            JSON.stringify(
                chromiumProject?.use?.channel ?? null
            )
        }`
    );

    console.log(
        `config.executablePath = ${
            JSON.stringify(
                chromiumProject?.use?.executablePath ?? null
            )
        }`
    );

    /*
     * Strong consistency checks.
     */
    expect(project.name).toBe("chromium");

    expect(
        Array.isArray(project.use?.launchOptions?.args)
    ).toBe(true);

    const effectiveArgs = project.use.launchOptions.args;

    console.log("\n[CP298 EFFECTIVE ARGS]");
    console.log(JSON.stringify(effectiveArgs, null, 2));

    const hasSwiftShader =
        effectiveArgs.some(
            (x) => x === "--use-gl=swiftshader"
        );

    const hasD3D11 =
        effectiveArgs.some(
            (x) => x === "--use-angle=d3d11"
        );

    const hasAntiBackgrounding =
        effectiveArgs.includes(
            "--disable-renderer-backgrounding"
        ) &&
        effectiveArgs.includes(
            "--disable-backgrounding-occluded-windows"
        );

    console.log("\n[CP298 ARG CLASSIFICATION]");
    console.log(`use-gl=swiftshader = ${hasSwiftShader}`);
    console.log(`use-angle=d3d11     = ${hasD3D11}`);
    console.log(
        `anti-backgrounding  = ${hasAntiBackgrounding}`
    );

    console.log("\n[CP298 RESULT]");
    console.log(
        `effective backend = ${
            browserInfo.unmaskedRenderer ||
            browserInfo.renderer ||
            "UNKNOWN"
        }`
    );

    await context.close();
});

import { test } from "@playwright/test";

// ============================================================
// CP301 - MINIMAL WEBSERVER / BROWSER LAUNCH PROBE
// ============================================================
//
// TEMPORARY. Delete after the run.
//
// NO application imports. No gameplay, no physics, no server, no
// helpers. If this file ever grows an import beyond
// @playwright/test it stops being the control it exists to be.

test("CP301 minimal browser launch", async ({ page }) => {

    console.log("[CP301] browser launched");

    await page.goto("/", {
        waitUntil: "domcontentloaded",
        timeout: 30000
    });

    console.log("[CP301] page loaded");

});

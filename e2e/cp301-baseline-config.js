import path from "node:path";
import { fileURLToPath } from "node:url";

import base from "../playwright.config.js";

// ============================================================
// CP301 CONFIG A - BASELINE, UNCHANGED
// ============================================================
//
// TEMPORARY. Delete after the run.
//
// webServer is NOT touched: not overridden, not respread. It is
// inherited whole through `...base`, so `cfg.webServer` is the
// same object as `base.webServer`. reuseExistingServer is not set
// here at all.
//
// launchOptions are NOT touched either - this config keeps the
// baseline's own args, including --use-gl=swiftshader. Config B is
// identical to this file except for that one array.
//
// ---- THE ONE DELIBERATE DIFFERENCE ----
//
// testDir / globalSetup / globalTeardown are re-anchored to
// absolute repository-root paths, because Playwright resolves a
// config's relative paths against THAT CONFIG FILE'S directory.
// The baseline holds "./e2e", "./e2e/support/testEnvironment.js"
// and "./e2e/support/globalTeardown.js"; this file lives inside
// e2e/, so inheriting those strings verbatim would point at
// e2e/e2e and find no tests at all. Re-anchoring keeps the
// EFFECTIVE targets identical to the baseline's - only the textual
// form changes. CP299's run confirmed the resolved values.
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");

const testDir = path.resolve(ROOT, base.testDir);
const globalSetup = path.resolve(ROOT, base.globalSetup);
const globalTeardown = path.resolve(ROOT, base.globalTeardown);

console.log(
    "\n========== [CP301 CONFIG A - BASELINE] ==========\n" +
    `configDir (this file's dir) = ${HERE}\n` +
    `repository root             = ${ROOT}\n` +
    `testDir                    = ${testDir}\n` +
    `globalSetup                = ${globalSetup}\n` +
    `globalTeardown             = ${globalTeardown}\n` +
    `webServer keys             = ${
        JSON.stringify(Object.keys(base.webServer))}\n` +
    `webServer.command          = ${base.webServer.command}\n` +
    `webServer.url              = ${base.webServer.url}\n` +
    `webServer.timeout          = ${base.webServer.timeout}\n` +
    `webServer.reuseExistingServer = ${
        JSON.stringify(base.webServer.reuseExistingServer)}\n` +
    `webServer.cwd set?         = ${
        Object.prototype.hasOwnProperty.call(base.webServer, "cwd")}\n` +
    `chromium args              = ${JSON.stringify(
        base.projects.find((p) => p.name === "chromium")
            .use.launchOptions.args)}\n` +
    "================================================\n");

export default {

    // webServer inherited here, untouched.
    ...base,

    testDir,
    globalSetup,
    globalTeardown

};

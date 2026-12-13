import path from "node:path";
import { fileURLToPath } from "node:url";

import base from "../playwright.config.js";

// ============================================================
// CP301 CONFIG B - IDENTICAL TO CONFIG A EXCEPT launchOptions.args
// ============================================================
//
// TEMPORARY. Delete after the run.
//
// Identical to e2e/cp301-baseline-config.js in every respect
// except the chromium project's launchOptions.args.
//
// webServer is NOT touched: not overridden, not respread,
// reuseExistingServer not set. It is inherited whole through
// `...base`, so `cfg.webServer` is the same object as
// `base.webServer` - byte-identical to Config A's.
//
// The path re-anchoring is the same as Config A's, for the same
// reason, so the two configs differ in exactly one array.
const D3D11_ARGS = Object.freeze([
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    "--use-angle=d3d11"
]);

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");

const testDir = path.resolve(ROOT, base.testDir);
const globalSetup = path.resolve(ROOT, base.globalSetup);
const globalTeardown = path.resolve(ROOT, base.globalTeardown);

console.log(
    "\n========== [CP301 CONFIG B - D3D11] ==========\n" +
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
    `baseline args (NOT used)   = ${JSON.stringify(
        base.projects.find((p) => p.name === "chromium")
            .use.launchOptions.args)}\n` +
    `chromium args (IN EFFECT)  = ${JSON.stringify(D3D11_ARGS)}\n` +
    "=============================================\n");

export default {

    // webServer inherited here, untouched.
    ...base,

    testDir,
    globalSetup,
    globalTeardown,

    projects: base.projects.map((project) => {

        if (project.name !== "chromium") {
            return project;
        }

        return {
            ...project,
            use: {
                ...project.use,
                launchOptions: {
                    ...project.use.launchOptions,
                    args: [...D3D11_ARGS]
                }
            }
        };

    })

};

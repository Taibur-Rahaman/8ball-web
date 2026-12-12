// ============================================================
// PRODUCTION ENTRY POINT
// ============================================================
//
// THE production start path. package.json maps it to:
//
//     npm start   ->   node server/start-production.js
//
// ---- why this file exists at all ----
// The obvious answer is `"start": "NODE_ENV=production node
// server/server.js"`, and it is wrong here for two reasons:
//
//   1. That syntax does not work in Windows cmd.exe or
//      PowerShell, which is where this project is developed. The
//      variable would silently not be set - the exact failure
//      being fixed.
//   2. The cross-platform fix is normally the `cross-env`
//      package, and adding a dependency to set one string is a
//      worse trade than four lines of JavaScript.
//
// Setting it in .env is also not an option, and is refused (CP534L).
// .env is applied by config/loadEnvFile.js, which never applies
// NODE_ENV; and a .env that declares anything other than
// "production" contradicts this entry point, so it stops here
// rather than quietly winning or quietly losing.
//
// ---- why the server import is dynamic ----
// ESM hoists every static import above every statement in the
// module body. If this file said
//
//     import { armProduction } from "./config/environment.js";
//     import "./server.js";              // <- WRONG
//     armProduction();
//
// then server.js - and through it both routers - would execute
// BEFORE armProduction() ran, and IS_PRODUCTION would be false
// with no visible sign of it. That is not hypothetical: it is
// precisely the bug WalletApiSecurityTest hit on its first run,
// where six assertions returned 401 instead of 404.
//
// `await import(...)` is evaluated in statement order, so the
// environment is armed before a single line of server code loads.
// environment.js is safe to import statically because arming is
// an exported FUNCTION there, not a module side effect.

import {
    PRODUCTION,
    armProduction,
    checkDeclaredNodeEnv,
    describeEnvironmentPosture,
    readDeclaredNodeEnv
} from "./config/environment.js";

const declared = checkDeclaredNodeEnv(PRODUCTION, readDeclaredNodeEnv());

if (!declared.ok) {

    console.error(`[boot] FATAL: ${declared.reason}.`);

    process.exit(1);

}

const armed = armProduction();

if (armed.overridden) {

    console.warn(
        `[boot] NODE_ENV was "${armed.previous}" and has been ` +
        "overridden to \"production\" by start-production.js."
    );

}

const posture = describeEnvironmentPosture();

// A belt-and-braces self-check. If this ever fails, the arming
// contract is broken and the process must not come up pretending
// to be secure - dev money endpoints would be live on a
// production host.
if (!posture.armed) {

    console.error(
        "[boot] FATAL: start-production.js failed to arm " +
        "NODE_ENV=production. Refusing to start."
    );

    process.exit(1);

}

console.log(
    "[boot] production mode armed - development money " +
    "endpoints are disabled."
);

await import("./server.js");

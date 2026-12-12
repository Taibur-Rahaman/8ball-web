// ============================================================
// DEVELOPMENT ENTRY POINT (CP532A)
// ============================================================
//
// THE local development start path. package.json maps it to:
//
//     npm run server   ->   node server/start-development.js
//
// ---- why this file exists at all ----
// Before CP532A, `npm run server` was `node server/server.js` with
// NODE_ENV unset, and "unset" MEANT development: the money routes
// gated on NODE_ENV !== "production", so /test-credit was live on
// any process nobody had armed. That fails open - a deployment
// started the wrong way minted money for any logged-in caller.
//
// Now development facilities answer only to an EXPLICIT
// NODE_ENV=development (or test), so the development path has to
// say so. It cannot say so in package.json - `NODE_ENV=development
// node ...` does not work in Windows cmd.exe or PowerShell, and
// cross-env is a dependency for one string - nor in .env, which
// never supplies NODE_ENV (CP534L, config/loadEnvFile.js). The
// same reasons start-production.js gives; this is its mirror.
//
// ---- what it checks before arming (CP534L) ----
// A .env that declares NODE_ENV as anything but "development" is
// REFUSED: "production" there means this is somebody's production
// configuration, and starting the development way on it is the
// mistake this file exists to stop.
//
// ---- where it listens (CP534L) ----
// 127.0.0.1 unless DEV_LISTEN_HOST names another address. The
// address is validated HERE, before the server loads, so a typo
// fails at the prompt instead of after the banner.
//
// ---- what it will NOT do ----
// It never downgrades production. An inherited NODE_ENV=production
// (or any value that is not unset, "development" or "test") is
// REFUSED, not overridden: overriding it would be the one way this
// file could open the mint endpoints on a production host. See
// armNonProduction() in config/environment.js. There is no flag
// that changes this.
//
// ---- why the server import is dynamic ----
// ESM hoists static imports above statements. A static
// `import "./server.js"` would load both routers BEFORE NODE_ENV
// was set, and they would snapshot it unset - closed - with no
// visible sign. `await import(...)` runs in statement order. Same
// trap, same fix, as start-production.js.

import {
    DEVELOPMENT,
    armNonProduction,
    checkDeclaredNodeEnv,
    describeEnvironmentPosture,
    readDeclaredNodeEnv,
    resolveListenHost
} from "./config/environment.js";
import { loadEnvFile } from "./config/loadEnvFile.js";

const declared = checkDeclaredNodeEnv(DEVELOPMENT, readDeclaredNodeEnv());

if (!declared.ok) {

    console.error(
        `[boot] FATAL: ${declared.reason}. For production use: ` +
        "npm start"
    );

    process.exit(1);

}

const armed = armNonProduction(DEVELOPMENT);

if (!armed.ok) {

    console.error(
        `[boot] FATAL: ${armed.reason}. start-development.js ` +
        "only arms development over an unset, \"development\" or " +
        "\"test\" NODE_ENV. For production use: npm start"
    );

    process.exit(1);

}

if (armed.overridden) {

    console.warn(
        `[boot] NODE_ENV was "${armed.previous}" and has been ` +
        "overridden to \"development\" by start-development.js."
    );

}

const posture = describeEnvironmentPosture();

// Belt and braces, mirroring start-production.js: if arming did
// not take, the process must not come up claiming to be something
// it is not.
if (posture.armed || posture.nodeEnv !== DEVELOPMENT) {

    console.error(
        "[boot] FATAL: start-development.js failed to arm " +
        "NODE_ENV=development. Refusing to start."
    );

    process.exit(1);

}

// The same .env the server will read, applied now (minus NODE_ENV)
// so DEV_LISTEN_HOST is validated whichever place it was set in.
loadEnvFile();

let listen;

try {
    listen = resolveListenHost();
} catch (error) {

    console.error(`[boot] FATAL: ${error.message}`);

    process.exit(1);

}

console.log(
    "[boot] development mode armed - development money endpoints " +
    `are LIVE, listening on ${listen.host}` +
    (listen.remote ? "." : " (loopback only).")
);

if (listen.remote) {

    console.warn(
        `[boot] WARNING: DEV_LISTEN_HOST=${listen.host} exposes ` +
        "this development server - and its money endpoints - to " +
        "every device that can reach that address. Use it only on " +
        "a network you trust, and unset it when you are done."
    );

}

await import("./server.js");

// ============================================================
// RAPIER - one import site, two packages (Wave 10, 2026-12-15)
// ============================================================
//
// The browser ships @dimforge/rapier3d: the WASM as a real
// binary asset (~2.02 MB raw, streamed compile, cached apart
// from the JS glue) instead of rapier3d-compat's base64 blob
// inside a 2.85 MB JS chunk that every phone had to download,
// parse and decode.
//
// The server and the headless tests stay on
// @dimforge/rapier3d-compat: Node cannot load the binary
// package (extensionless ESM imports + ESM WASM), and
// ServerPoolSimulation reaches Rapier through this same code.
//
// The split is the Vite alias in vite.config.js, which rewrites
// the specifier below to @dimforge/rapier3d for the client
// build ONLY. Node never sees vite.config.js, so the server
// resolves compat exactly as before. Nothing else in src/ may
// import either package directly - RapierVersionLockTest pins
// that, plus the version lock below.
//
// ---- VERSION LOCK ----
// Both packages are pinned EXACT (no ^) at the same version in
// package.json. At 0.20.0 their .wasm binaries are
// byte-identical (md5 6de8fef521c431cd61acc2892fcecc62), so
// client and server run the same physics by construction. The
// only determinism risk left is operational: bumping one
// package without the other. RapierVersionLockTest fails if
// the two versions ever differ, in package.json, the lockfile
// or node_modules. Bump both together, or neither.
//
// ---- INIT ----
// compat needs `await RAPIER.init()` before any class is
// constructed. The binary package has no init at all: the
// bundler instantiates the WASM as part of importing the
// module (init.js is an empty export), so by the time this
// module resolves, the engine is ready. initRapier() is the
// shim: it awaits init where one exists and is a no-op where
// the import already did the work. Callers keep the one
// `await initRapier()` they always had, in PhysicsWorld3D.

import RAPIER from "@dimforge/rapier3d-compat";

export async function initRapier() {

    if (typeof RAPIER.init === "function") {
        await RAPIER.init();
    }

}

export default RAPIER;

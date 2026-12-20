import { existsSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

import { defineConfig } from "vite";

// ============================================================
// VITE CONFIG
// ============================================================
//
// One application: index.html -> src/game3d/main3d.js, the 3D
// paid match.
//
// ---- WHY THIS FILE IS NOW ALMOST EMPTY ----
// It used to declare a two-entry rollupOptions.input because the
// repo held two independent apps: a PixiJS 2D game at index.html
// and the 3D game at pool3d.html. Vite's default build input is
// index.html alone, so without that config `npm run build` was
// silently shipping only the 2D game.
//
// Phase 19.5 removed the 2D application, and pool3d.html was
// renamed to index.html - which is exactly Vite's default entry.
// The explicit input list is therefore gone rather than rewritten
// to name one file: a config that restates the default is a
// second place for the entry point to drift.
//
// The filename "pool3d.html" was not worth preserving. Nothing
// referenced it except this file - no deployment config, no
// script, no link - and leaving the commercial product on a
// non-default page would mean `npm run dev` served a 404 at "/".
//
// defineConfig with an empty object is kept deliberately: this
// file is the obvious place for the build settings a deployment
// will need (base path, output dir, sourcemaps), and deleting it
// would only mean recreating it later.

// ============================================================
// CHUNKING
// ============================================================
//
// Before Phase 6J the whole application was ONE 3,675 kB chunk
// (1,309 kB gzip), and every byte of it blocked the login form -
// the UI shell used to be built inside main3d.js's
// `await GameplayScene.create(...)`, so a player looking at a
// sign-in box was waiting for a physics engine to download,
// parse and finish its WASM init.
//
// Measured composition of that chunk:
//
//   @dimforge/rapier3d-compat   2,852 kB   77.6%
//   three                         568 kB   15.4%
//   application                   213 kB    5.8%
//   socket.io-client               41 kB    1.1%
//
// main3d.js now loads Pool3D and GameplayScene through a dynamic
// import(), which moves three and Rapier out of the entry chunk
// entirely. The groups below then split the two big vendors
// apart from each other and from the game code.
//
// ---- WHY SPLIT VENDORS THAT ARE ALREADY LAZY ----
// Not for the first load - it fetches the same bytes either way.
// For every load after it:
//
//   - three and Rapier change only when a dependency is bumped,
//     so they stay in the browser cache across deploys. Left
//     merged with the game code, editing one shot-physics line
//     would invalidate 3.4 MB.
//   - separate chunks are fetched in parallel rather than as one
//     serial 3 MB body.
//
// ---- WHAT IS DELIBERATELY NOT DONE ----
// chunkSizeWarningLimit is NOT raised. Until Wave 10 the Rapier
// chunk was genuinely ~2.85 MB because rapier3d-compat embeds
// its WASM as base64 inside JavaScript. Wave 10 (2026-12-15)
// took the honest fix this comment used to defer: the client
// now builds against @dimforge/rapier3d, which ships the WASM
// as a real binary asset, via the resolve.alias below. The
// vendor-rapier chunk is now just the JS glue; the .wasm is a
// separate hashed asset under /assets/ (the service worker
// runtime-caches it, nginx must serve it as application/wasm -
// see deploy/nginx.conf.example). The warning stays unraised
// for whatever chunk earns it next.
// The API port, stated once. apiConfig.js holds the client
// half of the same fact.
const API_PORT = 3000;

// ============================================================
// ADMIN PANEL ROUTE
// ============================================================
//
// public/admin/index.html is a static page. Vite serves public
// files only by their exact path, so "/admin/" fell through to the
// SPA fallback and opened the GAME instead of the panel. This
// rewrites the two bare spellings to the file. Production is served
// by nginx (deploy/nginx.conf.example), whose `try_files $uri $uri/`
// already resolves /admin/ to admin/index.html.
function adminPanelRoute() {
    const rewrite = (req, _res, next) => {
        if (req.url === "/admin" || req.url === "/admin/" ||
            /^\/admin\/?\?/.test(req.url || "")) {
            req.url = "/admin/index.html" +
                (req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "");
        }
        next();
    };
    return {
        name: "admin-panel-route",
        configureServer(server) { server.middlewares.use(rewrite); },
        configurePreviewServer(server) { server.middlewares.use(rewrite); }
    };
}

// ============================================================
// DESIGN-B64 SOURCES MUST NOT SHIP (Step 222, 2026-12-20)
// ============================================================
//
// Design images are committed as base64 text under
// public/assets/design-b64/*.b64 (the push tooling is UTF-8
// only) and decoded at build/dev into public/assets/design/
// by scripts/decode-design-assets.mjs. Vite copies everything
// under public/ verbatim into dist/, so the .b64 sources were
// shipping too - 46 files, ~9.78 MB of dead weight duplicating
// the decoded images (Step 216 measurement).
//
// The sources stay where they are: moving them out of public/
// would need 46 file deletions to reach the remote, and the
// push tooling does not propagate deletions, so stale copies
// would persist on the remote/VM and re-enter dist/. Instead
// this build-only plugin removes the copied directory from
// the output after the bundle closes, and fails the build if
// it is still there - a silent no-op here is exactly the bug
// being fixed. The decode step and the shipped design/ assets
// are untouched. Dev still serves the .b64 files locally;
// nothing ships them.
function excludeDesignB64FromDist() {
    let outDir = null;
    return {
        name: "exclude-design-b64-from-dist",
        apply: "build",
        configResolved(config) {
            outDir = resolve(config.root, config.build.outDir);
        },
        closeBundle() {
            const target = join(outDir, "assets", "design-b64");
            rmSync(target, { recursive: true, force: true });
            if (existsSync(target)) {
                throw new Error(
                    `exclude-design-b64-from-dist: ${target} ` +
                    "still exists after removal; refusing to " +
                    "ship design-b64 sources in dist");
            }
        }
    };
}

export default defineConfig({

    plugins: [adminPanelRoute(), excludeDesignB64FromDist()],

    // ==========================================================
    // RAPIER: BINARY WASM IN THE BROWSER, COMPAT IN NODE (Wave 10)
    // ==========================================================
    //
    // src/game3d/physics/rapier.js is the ONE module that imports
    // @dimforge/rapier3d-compat. This alias rewrites that single
    // specifier to @dimforge/rapier3d for every Vite build/dev
    // serve, so the browser gets the binary .wasm asset and no
    // RAPIER.init() (the bundler instantiates at import; the
    // initRapier() shim no-ops). Node - the authoritative server
    // and every headless test - never reads this file and keeps
    // resolving compat, which is the only package Node can load.
    //
    // Both packages are pinned exact at the same version and
    // their .wasm binaries are byte-identical at 0.20.0, so this
    // changes delivery, not physics. RapierVersionLockTest pins
    // the lock and that no other src/ file imports either
    // package directly. Bump both packages together, or neither.
    resolve: {

        alias: [

            {
                find: /^@dimforge\/rapier3d-compat$/,
                replacement: "@dimforge/rapier3d"
            }

        ]

    },

    // Dev only, and load-bearing: if Vite pre-bundles the
    // aliased package into .vite/deps, the dep bundle carries
    // one copy of the wasm-bindgen glue while the .wasm import
    // helper loads rapier_wasm3d_bg.js as a second module -
    // __wbg_set_wasm lands on one instance, the classes run on
    // the other, and PhysicsWorld3D.create() dies inside
    // CushionCornerFilter with "Cannot set properties of
    // undefined" (measured Wave 10). Excluding it serves the
    // package modules directly, one glue instance, and dev
    // matches the production bundle. Production builds do not
    // read optimizeDeps.
    optimizeDeps: {

        exclude: ["@dimforge/rapier3d", "@dimforge/rapier3d-compat"]

    },

    // ============================================================
    // DEVELOPMENT PROXY (CP273)
    // ============================================================
    //
    // ---- THE PROBLEM THIS SOLVES ----
    //
    // The page is served from :5173 and the API listens on :3000.
    // That is two origins, so every API call from the browser is
    // cross-origin. In an ordinary desktop browser CORS handles
    // it; in the QA browser used for checkpoint inspection it does
    // not - CP272 measured `fetch` failing at the network layer
    // even with mode:"no-cors", while a direct tab to :3000
    // answered {"status":"ok"}. Authentication was therefore
    // unreachable from the page, and with it the lobby, the match,
    // and every gameplay behaviour gated behind VIEW.MATCH.
    //
    // ---- WHY A PROXY RATHER THAN LOOSENING THE SERVER ----
    //
    // Nothing here changes what Express does. CORS stays as it is,
    // authentication stays as it is, no route is added and no
    // origin is widened. This is a DEV-SERVER ROUTING rule and it
    // exists only while `vite` is running: `vite build` does not
    // read it, and a production deployment serves the API on its
    // own origin behind its own reverse proxy.
    //
    // ---- WHY /socket.io IS HERE TOO ----
    //
    // Easy to miss and fatal if missed: NetworkManager opens a
    // Socket.IO connection to the same origin the REST clients
    // use. REST alone would get a player as far as the lobby and
    // then strand them, because the match itself is carried on the
    // socket. `ws: true` is what lets the upgrade through.
    server: {

        proxy: {

            "/api": {
                target: `http://127.0.0.1:${API_PORT}`,
                changeOrigin: true
            },

            // Google sign-in (2026-12-11): the Console client
            // registers its redirect URI at /auth/google/callback,
            // NOT under /api, so the dev server must forward that
            // path to the API server too - otherwise a Google
            // sign-in tested in `vite dev` lands on the SPA
            // fallback instead of the callback. Production needs
            // the same rule in nginx (deploy/nginx.conf.example).
            "/auth": {
                target: `http://127.0.0.1:${API_PORT}`,
                changeOrigin: true
            },

            "/socket.io": {
                target: `http://127.0.0.1:${API_PORT}`,
                changeOrigin: true,
                ws: true
            }

        }

    },


    build: {

        rolldownOptions: {

            output: {

                // Rolldown 1.2.1 renamed `advancedChunks` to
                // `codeSplitting` and warns on the old name. The
                // group shape is unchanged - AdvancedChunksGroup
                // is declared in rolldown's own types as a
                // literal alias of CodeSplittingGroup - so this
                // is a rename of the option and nothing else.
                // The three groups below are byte-for-byte what
                // Phase 6J shipped.
                codeSplitting: {

                    groups: [

                        // The physics engine. Overwhelmingly the
                        // largest thing shipped, and the least
                        // frequently changed.
                        {
                            name: "vendor-rapier",
                            test: /[\\/]node_modules[\\/]@dimforge[\\/]/
                        },

                        // The renderer.
                        {
                            name: "vendor-three",
                            test: /[\\/]node_modules[\\/]three[\\/]/
                        },

                        // Needed by the SHELL, not by gameplay -
                        // matchmaking and the tournament room
                        // both run before a table exists - so
                        // this one stays in the initial load.
                        {
                            name: "vendor-socket",
                            test: /[\\/]node_modules[\\/](socket\.io-client|engine\.io-client|engine\.io-parser|socket\.io-parser)[\\/]/
                        }

                    ]

                }

            }

        }

    }

});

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
// chunkSizeWarningLimit is NOT raised. The Rapier chunk is
// genuinely ~2.85 MB because rapier3d-compat embeds its WASM as
// base64 inside JavaScript, and the warning is a true statement
// about it. Silencing it would hide the one remaining number
// worth acting on; the honest fix is the `@dimforge/rapier3d`
// package, which ships the WASM as a real binary - a physics
// loading change, not a bundling one, and out of scope here.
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

export default defineConfig({

    plugins: [adminPanelRoute()],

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

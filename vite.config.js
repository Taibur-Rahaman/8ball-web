import { existsSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

import { defineConfig } from "vite";
import { transform as transformCss } from "lightningcss";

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
        const url = req.url || "";
        const query = url.includes("?")
            ? url.slice(url.indexOf("?")) : "";
        if (url === "/admin" || url === "/admin/" ||
            /^\/admin\/?\?/.test(url)) {
            req.url = "/admin/index.html" + query;
        } else if (/^\/(privacy|terms)\/?(\?|$)/.test(url)) {
            // Step424B: /privacy and /terms are static pages
            // (public/privacy.html, public/terms.html). The bare
            // spellings match no file, so the SPA fallback
            // served the game shell and Home rendered under a
            // legal-page URL. Rewrite to the real file, exactly
            // as /admin above; production nginx carries the
            // same exact locations (deploy/nginx.conf.example)
            // and main3d keeps a client belt
            // (src/game3d/staticPageRoute.js).
            req.url = "/" + url.split(/[/?]/)[1] + ".html" + query;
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
// B64 SOURCES MUST NOT SHIP (Step 222; Step417 icons/social)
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
            // Step417: launch icons/social PNGs are also committed
            // as .b64 (public/icons-b64, public/social-b64) and
            // decoded to /icons/* + /social/*; sources must not ship.
            for (const rel of [["assets", "design-b64"],
                               ["icons-b64"], ["social-b64"]]) {
                const target = join(outDir, ...rel);
                rmSync(target, { recursive: true, force: true });
                if (existsSync(target)) {
                    throw new Error(
                        `exclude-design-b64-from-dist: ${target} ` +
                        "still exists after removal; refusing to " +
                        "ship b64 sources in dist");
                }
            }
        }
    };
}

// ============================================================
// DEAD FONT FALLBACKS + TEMPLATE ICONS MUST NOT SHIP (Step 271)
// ============================================================
//
// Bundle audit, 2026-12-21. Two lots of dist weight nothing can
// ever fetch:
//
//   - 29 .woff font files, 330,348 B. The @fontsource CSS lists
//     woff2 first in every @font-face src, so a browser only
//     downloads the .woff copy if it cannot do woff2 (pre-2014
//     Chrome/Firefox, pre-2016 Safari). Such a browser cannot
//     run this app at all - ES modules, WebGL and the Rapier
//     WASM all need far newer engines - and if one somehow
//     asked, font-display: swap falls back to a system font.
//     The woff2 files (374,460 B) ship untouched.
//   - public/icons.svg, 5,031 B: Vite-template social symbols
//     (bluesky/discord/github/x). Nothing in src, server,
//     public HTML/manifest or tests references it; the real
//     icons are inline SVG (NavIcons) and /favicon.svg.
//
// Same shape as excludeDesignB64FromDist above: the sources
// stay (push tooling does not propagate deletions), this
// build-only plugin removes the copies from the output and
// fails the build if any survive.
function excludeDeadWeightFromDist() {
    let outDir = null;
    return {
        name: "exclude-dead-weight-from-dist",
        apply: "build",
        configResolved(config) {
            outDir = resolve(config.root, config.build.outDir);
        },
        closeBundle() {
            const assetsDir = join(outDir, "assets");
            for (const name of readdirSync(assetsDir)) {
                if (name.endsWith(".woff")) {
                    rmSync(join(assetsDir, name), { force: true });
                }
            }
            rmSync(join(outDir, "icons.svg"), { force: true });
            const survivors = readdirSync(assetsDir)
                .filter((name) => name.endsWith(".woff"));
            if (survivors.length > 0 ||
                    existsSync(join(outDir, "icons.svg"))) {
                throw new Error(
                    "exclude-dead-weight-from-dist: " +
                    `${survivors.length} .woff file(s) / icons.svg ` +
                    "still in dist after removal; refusing to " +
                    "ship dead weight");
            }
        }
    };
}

// ============================================================
// CSS-IN-JS SHEETS MUST SHIP MINIFIED (Step 281 arena sheet;
// generalised Step 285, 2026-12-22)
// ============================================================
//
// Every view carries its sheet as a JS template literal
// (const CSS = `...`, HOME_CSS, FH_CSS, ...; 68 sheets,
// ~531 kB evaluated) because ensureStyle() injects it as a
// <style> in cascade order and Node tests import/read those
// modules directly - a .css import would break both. The
// cost: Vite minifies real CSS assets with Lightning CSS
// (build.cssMinify defaults to it), but a CSS string inside
// JS ships verbatim, comments and indentation included.
// Step 281 minified the Arena sheet alone (entry -26,012 B);
// the Step 285 audit found the rest still riding unminified:
// ~150 kB evaluated in the entry chunk (LobbyView 44,276,
// MatchResultView 12,058, TournamentBracket 8,208, ...),
// ~105 kB in initial preloads (HomeView FH/HOME/PROTO_EXTRA,
// ChatDrawer, GlobalChatView, protoTheme EXTRA, ...) and
// ~179 kB in lazy chunks (GameplayHUD 47,501, LeaderboardView
// 12,051, ...). Comments alone are a large share (GameplayHUD
// 17,849 B of its 47,501).
//
// This build-only plugin closes that gap for every sheet:
// it evaluates same-file string-token interpolations
// (${BODY}, ${VENUE_TRACK_TRANSFORM}, the Arena tokens),
// minifies with the same Lightning CSS engine (declared
// devDependency, same ^1.33.0 Vite itself uses), and
// replaces the template with the minified string. Targets
// are Vite's default build target (baseline-widely-available:
// Chrome/Edge 111, Firefox 114, Safari 16.4), so no syntax
// ships that the JS bundle does not already assume. Source,
// dev server and Node tests keep the readable sheets
// byte-identical; cascade order, specificity and selectors
// are the minifier's to preserve, exactly as for the shipped
// CSS asset. No sheet is split or lazy-loaded, so first
// paint and injection order are unchanged.
//
// The one sheet with interpolations that are not same-file
// tokens is LobbyView's CSS (${venueCardCss()} and
// ${VENUE_RULE_LABEL_CSS}, each on its own line between
// rules): the segments either side are minified separately
// and the interpolations are kept verbatim in a template
// literal, so the evaluated sheet is the same rules in the
// same order. An interpolation that is neither a same-file
// token nor on its own line stops the build.
//
// Step 285 carried ONE documented exclusion: WithdrawView's
// CSS did not parse (a chip rule that had lost its selector,
// dropped by browser error recovery). Step 287 (2026-12-22)
// restored that selector in source, so the exclusion is
// gone and the sheet minifies like every other. There are
// no exclusions now: a sheet that does not parse fails the
// build in minify() below instead of shipping as-is.
//
// Fail-loud, in the Step 222/271 shape: if a sheet, a token,
// or the minified output is not in the expected shape, the
// build stops instead of silently shipping the unminified
// sheet (or a broken one).
function minifyCssInJs() {
    return {
        name: "minify-css-in-js",
        apply: "build",
        transform(code, id) {
            const path = id.split("?")[0].replace(/\\/g, "/");
            if (!path.includes("/src/") ||
                    path.includes("/tests/") ||
                    !path.endsWith(".js")) {
                return null;
            }
            const fail = (why) => {
                throw new Error(
                    `minify-css-in-js: ${path}: ${why}; ` +
                    "refusing to ship CSS-in-JS unminified");
            };
            const targets = {
                chrome: 111 << 16,
                edge: 111 << 16,
                firefox: 114 << 16,
                safari: (16 << 16) | (4 << 8)
            };
            const minify = (css, label) => {
                let result;
                try {
                    result = transformCss({
                        filename: `${label}.css`,
                        code: Buffer.from(css),
                        minify: true,
                        targets
                    });
                } catch (error) {
                    fail(`${label} does not parse as CSS ` +
                        `(${error.message})`);
                }
                const out = result.code.toString();
                const keyframes = (s) =>
                    (s.match(/@keyframes/g) || []).length;
                if (result.warnings.length > 0 ||
                        out.length === 0 ||
                        out.length >= css.length ||
                        out.includes("/*") ||
                        keyframes(out) !== keyframes(css)) {
                    fail(`${label} minified sheet failed ` +
                        "its sanity checks");
                }
                return out;
            };
            // Same-file string tokens a sheet may interpolate:
            // const BODY = "..."; / export const X =\n "...";
            const tokens = {};
            for (const m of code.matchAll(
                    /^(?:export )?const (\w+) =\s*\n?\s*("(?:[^"\\]|\\.)*");$/gm)) {
                try {
                    tokens[m[1]] = JSON.parse(m[2]);
                } catch {
                    // Not a plain string literal; not a token.
                }
            }
            const replacements = [];
            for (const m of code.matchAll(
                    /(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*`/g)) {
                const name = m[1];
                const isSheet = name === "CSS" ||
                    name.endsWith("_CSS") ||
                    (path.endsWith("/protoTheme.js") &&
                        name === "EXTRA");
                if (!isSheet) {
                    continue;
                }
                const bodyStart = m.index + m[0].length;
                let end = bodyStart;
                while (end < code.length) {
                    if (code[end] === "\\") {
                        end += 2;
                        continue;
                    }
                    if (code[end] === "`") {
                        break;
                    }
                    end += 1;
                }
                if (end >= code.length) {
                    fail(`${name} template end not found`);
                }
                const body = code.slice(bodyStart, end);
                // Split on interpolations. A same-file token
                // is evaluated into the current segment; any
                // other interpolation must sit on its own
                // line between rules and is kept verbatim,
                // with the segments either side minified
                // separately.
                const segments = [];
                let segment = "";
                let last = 0;
                let keptInterpolation = false;
                for (const im of body.matchAll(
                        /\$\{([^}]*)\}/g)) {
                    const expr = im[1];
                    segment += body.slice(last, im.index);
                    last = im.index + im[0].length;
                    if (/^\w+$/.test(expr) &&
                            expr in tokens) {
                        segment += tokens[expr];
                        continue;
                    }
                    const lineStart =
                        body.lastIndexOf("\n", im.index) + 1;
                    const lineEnd = body.indexOf("\n", last);
                    const before = body.slice(
                        lineStart, im.index);
                    const after = body.slice(last,
                        lineEnd < 0 ? body.length : lineEnd);
                    if (before.trim() !== "" ||
                            after.trim() !== "") {
                        fail("unknown token interpolation " +
                            `\${${expr}} in ${name} is not ` +
                            "on its own line");
                    }
                    segments.push({ css: segment });
                    segments.push({ expr });
                    segment = "";
                    keptInterpolation = true;
                }
                segment += body.slice(last);
                segments.push({ css: segment });
                if (segment.includes("${")) {
                    fail(`unresolved interpolation left ` +
                        `in ${name}`);
                }
                const parts = segments.map((part) => {
                    if (part.expr) {
                        return `\${${part.expr}}`;
                    }
                    if (part.css.trim() === "") {
                        return "";
                    }
                    const out = minify(part.css, name);
                    if (name === "ARENA_THEME_CSS" &&
                            !out.includes(".p3d-btn{")) {
                        fail("ARENA_THEME_CSS minified " +
                            "sheet lost .p3d-btn");
                    }
                    if (keptInterpolation &&
                            (out.includes("`") ||
                                out.includes("${"))) {
                        fail(`${name} minified segment ` +
                            "cannot ride in a template");
                    }
                    return out;
                });
                replacements.push({
                    start: bodyStart - 1,
                    end: end + 1,
                    text: keptInterpolation
                        ? `\`${parts.join("")}\``
                        : JSON.stringify(parts.join(""))
                });
            }
            // A sheet carried as one quoted string instead of
            // a template (protoTheme's CSS, already compact
            // but not minified): same treatment.
            for (const m of code.matchAll(
                    /(?:export\s+)?const\s+(CSS|[A-Za-z_$][\w$]*_CSS)\s*=\s*("(?:[^"\\]|\\.)*");/g)) {
                let css;
                try {
                    css = JSON.parse(m[2]);
                } catch {
                    continue;
                }
                if (css.length < 1000 || !css.includes("{")) {
                    continue;
                }
                const start = m.index +
                    m[0].indexOf(m[2]);
                replacements.push({
                    start,
                    end: start + m[2].length,
                    text: JSON.stringify(minify(css, m[1]))
                });
            }
            if (replacements.length === 0) {
                return null;
            }
            replacements.sort((a, b) => b.start - a.start);
            let outCode = code;
            for (const r of replacements) {
                outCode = outCode.slice(0, r.start) +
                    r.text + outCode.slice(r.end);
            }
            return { code: outCode, map: null };
        }
    };
}

const BASE_PATH = (() => { const v = (process.env.VITE_BASE_PATH || "/").trim(); if (!v || v === "/") return "/"; return (v.startsWith("/") ? v : "/" + v).replace(/\/?$/, "/"); })();

export default defineConfig({

    base: BASE_PATH,

    plugins: [adminPanelRoute(), excludeDesignB64FromDist(),
        excludeDeadWeightFromDist(), minifyCssInJs()],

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

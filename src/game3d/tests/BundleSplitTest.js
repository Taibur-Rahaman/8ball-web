import { readFile } from "node:fs/promises";

// ============================================================
// BUNDLE SPLIT - the entry chunk must stay small
// ============================================================
//
// Phase 6J cut the entry chunk from 3,675 kB to 100 kB by moving
// three and @dimforge/rapier3d-compat behind a dynamic import().
//
// That win is one careless line from being undone. Re-adding
// `import Pool3D from "./core/Pool3D.js"` at the top of
// main3d.js would silently pull 3.4 MB back into the initial
// load, and nothing else in the suite would notice: the app
// would still work, still pass every behavioural test, and still
// deploy. Only the login screen would go back to waiting for a
// physics engine.
//
// So the split is asserted structurally, over the real sources.
//
// ---- WHAT THIS PROTECTS ----
//   1. main3d.js loads the engine dynamically, not statically.
//   2. Nothing the SHELL imports reaches three or Rapier - one
//      static import in a UI file would drag the whole graph
//      back into the entry chunk.
//   3. The boot does not start the engine at all (Wave 9:
//      lobby-idle / first need via engineGate.js), so sign-in
//      neither downloads nor parses it.
//   4. A match arriving mid-load is still started exactly once.
//   5. The chunk-size warning is not simply silenced.
//
// Run: node src/game3d/tests/BundleSplitTest.js

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const read = (relative) => readFile(
    new URL(relative, import.meta.url), "utf8");

/**
 * Source with comments stripped.
 *
 * Load-bearing here: this file's own subject matter is discussed
 * in prose in main3d.js and vite.config.js, so an unstripped
 * search for "rapier3d" matches a comment explaining why Rapier
 * is NOT imported - and the assertion would fail on the
 * explanation of its own success.
 */
function executable(source) {

    return source
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .split("\n")
        .filter((line) => !line.trim().startsWith("//"))
        .join("\n");

}

console.log("\nBUNDLE SPLIT\n");

const mainSrc = executable(await read("../main3d.js"));
const viteSrc = executable(await read("../../../vite.config.js"));

// ============================================================
section("A. the engine is loaded dynamically");
// ============================================================

{
    const staticImports = [...mainSrc.matchAll(
        /^import\s[^;]*?from\s+"([^"]+)";/gm)].map((m) => m[1]);

    check("A1 the entry point's static imports were found",
        staticImports.length > 5,
        JSON.stringify(staticImports.length));

    check("A2 Pool3D is NOT imported statically",
        !staticImports.some((s) => /Pool3D/.test(s)),
        JSON.stringify(staticImports.filter(
            (s) => /Pool3D/.test(s))));

    check("A3 GameplayScene is NOT imported statically",
        !staticImports.some((s) => /GameplayScene/.test(s)),
        JSON.stringify(staticImports.filter(
            (s) => /GameplayScene/.test(s))));

    check("A4 three is NOT imported statically",
        !staticImports.includes("three"));

    check("A5 Rapier is NOT imported statically",
        !staticImports.some((s) => /rapier/i.test(s)));

    check("A6 Pool3D IS imported dynamically",
        /import\(\s*"\.\/core\/Pool3D\.js"\s*\)/.test(mainSrc));

    check("A7 GameplayScene IS imported dynamically",
        /import\(\s*"\.\/gameplay\/GameplayScene\.js"\s*\)/
            .test(mainSrc));

    check("A8 both are fetched in parallel, not one after the other",
        /Promise\.all\(\s*\[\s*\n?\s*import\(/.test(mainSrc),
        "a serial await would add a round trip");
}

// ============================================================
section("B. nothing in the shell reaches the engine");
// ============================================================

{
    // Every module the ENTRY POINT still imports statically. If
    // any of them pulled in three or Rapier, the dynamic import
    // above would achieve nothing - the graph would already
    // contain them.
    const shellModules = [
        "../../network/NetworkManager.js",
        "../../network/AuthClient.js",
        "../../network/WalletClient.js",
        "../../network/ProfileClient.js",
        "../../network/TournamentClient.js",
        "../../tournament/TournamentSession.js",
        "../../shared/money.js",
        "../../match/StakeConfig.js",
        "../ui/ViewState.js",
        "../ui/LoginView.js",
        "../ui/LobbyView.js",
        "../ui/AppShell.js",
        "../ui/ProfileView.js",
        "../ui/LeaderboardView.js",
        "../ui/TournamentLobbyView.js",
        "../ui/TournamentDetailView.js",
        "../ui/MatchResultView.js",
        "../camera/CameraModes.js"
    ];

    for (const relative of shellModules) {

        const src = executable(await read(relative));

        const name = relative.split("/").pop();

        check(`B1 ${name} does not import three`,
            !/from\s+"three"/.test(src));

        check(`B2 ${name} does not import Rapier`,
            !/rapier3d/.test(src));

    }
}

// ============================================================
section("C. first paint does not wait for the engine");
// ============================================================

{
    check("C1 startEngine exists as its own step",
        /async function startEngine\(container\)/.test(mainSrc));

    // Wave 9 (2026-12-15): boot no longer starts the engine at
    // all - the gate starts it at lobby-idle or first need, so
    // sign-in neither downloads nor parses three/Rapier. The
    // timing rules themselves are pinned in EngineGateTest.
    const bootAt = mainSrc.indexOf("async function boot()");

    const shellAt = mainSrc.indexOf("viewState = new ViewState()");

    const bootSrc = mainSrc.slice(bootAt);

    check("C2 boot does NOT start the engine",
        !/startEngine\(container\)/.test(bootSrc),
        "starting it in boot puts ~1.3 MB gzip back on sign-in");

    check("C3 an engine failure cannot go unhandled",
        /start: \(\) => startEngine\(engineContainer\)/.test(mainSrc),
        "the gate catches the one shared start promise");

    check("C4 the shell is built inside boot",
        bootAt > -1 && shellAt > bootAt,
        `boot@${bootAt} shell@${shellAt}`);

    check("C5 the UI shell is no longer inside the engine's try",
        mainSrc.indexOf("async function startEngine") < bootAt &&
        shellAt > bootAt,
        "the shell must belong to boot(), not to startEngine()");
}

// ============================================================
section("D. a match arriving mid-load still starts, once");
// ============================================================

{
    check("D1 an early match is still parked",
        /pendingMatchId = matchId/.test(mainSrc));

    check("D2 there is ONE drain implementation",
        (mainSrc.match(/function drainPendingMatch\(\)/g) || [])
            .length === 1);

    check("D3 it refuses until BOTH halves are ready",
        /if \(!pendingMatchId \|\| !gameplay \|\| !shell\)/
            .test(mainSrc),
        "either half may finish first");

    check("D4 it clears the id before starting",
        /pendingMatchId = null;[\s\S]{0,80}startNetworkMatch\(\)/
            .test(mainSrc),
        "so a second call cannot start the same match twice");

    const drainCalls =
        (mainSrc.match(/\n\s*drainPendingMatch\(\);/g) || []).length;

    check("D5 it is called from both halves of the boot",
        drainCalls === 2, String(drainCalls));

    check("D6 the engine half calls it",
        /installDebugKeys\(gameplay\)[\s\S]{0,400}drainPendingMatch\(\)/
            .test(mainSrc));

    // 2026-12-08: a second, for WATCHING a friend's match. A player's
    // own match still has exactly one way onto the table
    // (startNetworkMatch); the other call sits in beginWatching and
    // runs only on the server's spectate:joined.
    check("D7 gameplay entry is unchanged - one initializeNetwork for a played match, one for a watched one",
        (mainSrc.match(/initializeNetwork\(/g) || []).length === 2 &&
        mainSrc.indexOf("initializeNetwork(") > mainSrc.indexOf("function beginWatching(payload) {") &&
        mainSrc.indexOf("initializeNetwork(") < mainSrc.indexOf("function stopWatching(") &&
        mainSrc.lastIndexOf("initializeNetwork(") > mainSrc.indexOf("function startNetworkMatch() {"));

    check("D8 the table still opens on the server's event",
        // Step 28 (decision #4): handler holds only a rejoinable
        // live match behind the lobby card; all other starts
        // still open the table on paidGame:started.
        /onPaidGameStarted = \(\) => \{[\s\S]{0,400}startNetworkMatch\(\);\s*\};/
            .test(mainSrc));
}

// ============================================================
section("E. the warning is answered, not silenced");
// ============================================================

{
    check("E1 the chunk size warning limit is NOT raised",
        !/chunkSizeWarningLimit/.test(viteSrc),
        "hiding the warning is not the same as splitting");

    check("E2 vendor chunk groups are declared",
        /codeSplitting:\s*\{/.test(viteSrc));

    // Rolldown 1.2.1 renamed advancedChunks -> codeSplitting and
    // warns on the old name. Both are still ACCEPTED, and if both
    // are present codeSplitting silently wins - so a stray
    // advancedChunks block would be dead config that looks live.
    check("E2a the deprecated advancedChunks name is not used",
        !/advancedChunks/.test(viteSrc),
        "renamed in rolldown 1.2.1; the group shape is identical");

    check("E2b the groups sit under output, where rolldown reads them",
        /output:\s*\{[\s\S]{0,400}codeSplitting:\s*\{[\s\S]{0,200}groups:\s*\[/
            .test(viteSrc));

    check("E3 Rapier gets its own cacheable chunk",
        /name: "vendor-rapier"/.test(viteSrc));

    check("E4 three gets its own cacheable chunk",
        /name: "vendor-three"/.test(viteSrc));

    check("E5 socket.io stays available to the shell",
        /name: "vendor-socket"/.test(viteSrc));

    check("E6 no chunk rule swallows all of node_modules",
        !/test: \/\[\\\\\/\]node_modules\[\\\\\/\]\/[,\s]/
            .test(viteSrc),
        "a catch-all group would re-merge the vendors");

    // Step 222 (2026-12-20): design images are committed as
    // base64 under public/assets/design-b64/ and decoded into
    // public/assets/design/ at build. Vite copies public/
    // verbatim, so without this plugin the .b64 sources ship
    // in dist/ too (~9.78 MB duplicating the decoded images).
    // Pin the plugin, its wiring, and its fail-loud removal so
    // the exclusion cannot silently regress.
    check("E7 design-b64 sources are excluded from dist",
        /name: "exclude-design-b64-from-dist"/.test(viteSrc) &&
        /excludeDesignB64FromDist\(\)/.test(viteSrc) &&
        /join\(outDir, "assets", "design-b64"\)/.test(viteSrc) &&
        /rmSync\(target, \{ recursive: true, force: true \}\)/
            .test(viteSrc) &&
        /still exists after removal/.test(viteSrc),
        "public/assets/design-b64 must not ship in dist/");
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;

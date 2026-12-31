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
        // Step 267: the tournament list went lazy; the
        // eager shared status map takes its place here.
        "../ui/tournamentStatus.js",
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
        // Step417: plugin loops the b64 source dirs
        // (design + icons + social), same fail-loud removal.
        /\["assets", "design-b64"\]/.test(viteSrc) &&
        /\["icons-b64"\], \["social-b64"\]/.test(viteSrc) &&
        /join\(outDir, \.\.\.rel\)/.test(viteSrc) &&
        /rmSync\(target, \{ recursive: true, force: true \}\)/
            .test(viteSrc) &&
        /still exists after removal/.test(viteSrc),
        "public/assets/design-b64 must not ship in dist/");
}

// ============================================================
section("F. rare pages stay out of the entry chunk (Step 253)");
// ============================================================

{
    const staticImports = [...mainSrc.matchAll(
        /^import\s[^;]*?from\s+"([^"]+)";/gm)].map((m) => m[1]);

    // Admin-only / rarely opened, self-contained: each loads
    // through createLazyView on first entry/open and is NOT
    // idle-prefetched. A static re-import would silently put
    // all three back on the sign-in download.
    for (const name of ["AdminReportsView", "FairPlayView",
        "MutedBlockedView"]) {

        check(`F1 ${name} is NOT imported statically`,
            !staticImports.some((s) => s.includes(name)),
            JSON.stringify(staticImports.filter(
                (s) => s.includes(name))));

        check(`F2 ${name} IS imported dynamically`,
            new RegExp(
                `import\\(\\s*"\\./ui/${name}\\.js"\\s*\\)`)
                .test(mainSrc));

    }
}


// ============================================================
section("G. leaderboard + friends stay lazy (Step 255)");
// ============================================================

{
    const staticImports = [...mainSrc.matchAll(
        /^import\s[^;]*?from\s+"([^"]+)";/gm)].map((m) => m[1]);

    // Primary nav pages, but display-only and refetched on
    // entry: each loads through createLazyView and idle-
    // prefetches from the lobby. A static re-import would
    // silently put both back on the sign-in download; the
    // synchronous shell calls (setBalances, _status,
    // showChallengeHint) must stay on the queue/replay
    // delegates, not loadedView probes that drop state.
    for (const name of ["LeaderboardView", "FriendsView"]) {

        check(`G1 ${name} is NOT imported statically`,
            !staticImports.some((s) => s.includes(name)),
            JSON.stringify(staticImports.filter(
                (s) => s.includes(name))));

        check(`G2 ${name} IS imported dynamically`,
            new RegExp(
                `import\\(\\s*"\\./ui/${name}\\.js"\\s*\\)`)
                .test(mainSrc));

    }

    check("G3 both idle-prefetch from the lobby",
        /lazyViewsToPrefetch\.push\([\s\S]{0,200}leaderboardView, friendsView\)/
            .test(mainSrc));

    check("G4 shell balances go through the delegate",
        /leaderboardView\.setBalances\(/.test(mainSrc) &&
        !/leaderboardView\.loadedView/.test(mainSrc));

    check("G5 friends status/hint go through delegates",
        /friendsView\.showChallengeHint\(\)/.test(mainSrc) &&
        /friendsView\._status\(/.test(mainSrc) &&
        !/friendsView\.loadedView/.test(mainSrc));
}

// ============================================================
section("H. notifications + settings stay lazy (Step 257)");
// ============================================================

{
    const staticImports = [...mainSrc.matchAll(
        /^import\s[^;]*?from\s+"([^"]+)";/gm)].map((m) => m[1]);

    // Notifications refetches on entry and binds its socket in
    // open(); Settings state arrives through the queue/replay
    // delegates. A static re-import would silently put both
    // back on the sign-in download.
    for (const name of ["NotificationsView", "SettingsView"]) {

        check(`H1 ${name} is NOT imported statically`,
            !staticImports.some((s) => s.includes(name)),
            JSON.stringify(staticImports.filter(
                (s) => s.includes(name))));

        check(`H2 ${name} IS imported dynamically`,
            new RegExp(
                `import\\(\\s*"\\./ui/${name}\\.js"\\s*\\)`)
                .test(mainSrc));

    }

    check("H3 both idle-prefetch from the lobby",
        /notificationsView,\s*\n?\s*leaderboardView/.test(mainSrc) &&
        /lazyViewsToPrefetch\.push\(settingsView\)/
            .test(mainSrc));

    check("H4 settings state goes through delegates, entry preloads",
        /settingsView\.setPreferences\(/.test(mainSrc) &&
        /settingsView\.setStatus\(/.test(mainSrc) &&
        /settingsView\.preload\(\)/.test(mainSrc) &&
        // Step422 connections: the one loadedView touch is
        // the guarded unread-badge push (3 mentions: guard,
        // typeof, call); state still goes via delegates.
        (mainSrc.match(/settingsView\.loadedView/g) || [])
            .length === 9 &&
        /settingsView\.loadedView\s*\n?\s*\.setNotificationUnread\(/.test(mainSrc));

    check("H5 unread callback assigned in the load closure",
        /view\.onUnreadCount = \(count\)/.test(mainSrc) &&
        !/notificationsView\.loadedView/.test(mainSrc));

    check("H6 settings Back stays visible after the swap",
        /settingsView = createLazyView\(\{[\s\S]{0,400}hideBackButton: false/
            .test(mainSrc));
}

// ============================================================
section("I. profile + challenges + shop stay lazy (Step 259)");
// ============================================================

{
    const staticImports = [...mainSrc.matchAll(
        /^import\s[^;]*?from\s+"([^"]+)";/gm)].map((m) => m[1]);

    // Primary nav pages, but refetched on entry: each loads
    // through createLazyView and idle-prefetches from the
    // lobby. A static re-import would silently put all three
    // (plus CueShop/RewardsView behind profile/shop) back on
    // the sign-in download; the synchronous shell calls must
    // stay on the queue/replay delegates, not loadedView
    // probes that drop state.
    // ShopPages (31 Dec) is ShopView with its new pages on top, so
    // it brings ShopView along in the same lazy chunk.
    check("I1 ShopView is NOT imported statically",
        !staticImports.some((s) => s.includes("ShopView")));
    for (const name of ["ProfileView", "ChallengesBoard",
        "ShopPages"]) {

        check(`I1 ${name} is NOT imported statically`,
            !staticImports.some((s) => s.includes(name)),
            JSON.stringify(staticImports.filter(
                (s) => s.includes(name))));

        check(`I2 ${name} IS imported dynamically`,
            new RegExp(
                `import\\(\\s*"\\./ui/${name}\\.js"\\s*\\)`)
                .test(mainSrc));

    }

    // Step 309: walletPanel joins the same push (section
    // U); the three Step 259 pages still idle-prefetch.
    check("I3 all three idle-prefetch from the lobby",
        /lazyViewsToPrefetch\.push\(profileView,\s*\n?\s*challengesBoard, shopView, walletPanel\)/
            .test(mainSrc));

    check("I4 profile/shop/challenges state goes through delegates",
        /profileView\.setBalances\(/.test(mainSrc) &&
        /profileView\.openSection\(/.test(mainSrc) &&
        /shopView\.setMoneyRails\(/.test(mainSrc) &&
        /shopView\.setBalances\(/.test(mainSrc) &&
        /shopView\.setTab\(/.test(mainSrc) &&
        /challengesBoard\.openForFriend\(/.test(mainSrc) &&
        /challengesBoard\.setStatus\(/.test(mainSrc) &&
        !/profileView\.loadedView/.test(mainSrc) &&
        !/shopView\.loadedView/.test(mainSrc) &&
        !/challengesBoard\.loadedView/.test(mainSrc));

    check("I5 shop Back stays visible after the swap",
        /shopView = createLazyView\(\{[\s\S]{0,400}hideBackButton: false/
            .test(mainSrc));
}

// ============================================================
section("J. trust pages lazy, reconnect overlay eager (Step 261)");
// ============================================================

{
    const staticImports = [...mainSrc.matchAll(
        /^import\s[^;]*?from\s+"([^"]+)";/gm)].map((m) => m[1]);

    // The five Trust pages refetch/rerender on entry, so they
    // load through createLazyView on first open (not idle-
    // prefetched: Profile/Settings doors, not primary nav).
    // The reconnect overlay is the opposite: it must paint
    // the instant a connection drops, so it (and its shared
    // style/formatter module) stays statically imported. A
    // static TrustViews re-import, or a dynamic overlay,
    // would silently undo either half.
    check("J1 TrustViews is NOT imported statically",
        !staticImports.some((s) => s.includes("TrustViews")),
        JSON.stringify(staticImports.filter(
            (s) => s.includes("TrustViews"))));

    check("J2 TrustViews IS imported dynamically (five pages)",
        (mainSrc.match(
            /import\(\s*"\.\/ui\/TrustViews\.js"\s*\)/g) ||
            []).length === 5);

    check("J3 ReconnectOverlay IS imported statically (eager)",
        staticImports.some(
            (s) => s.includes("ReconnectOverlay")) &&
        !/import\(\s*"\.\/ui\/ReconnectOverlay\.js"\s*\)/
            .test(mainSrc));

    check("J4 trust pages are not idle-prefetched",
        !/lazyViewsToPrefetch\.push\([^)]*(yourGameView|matchHistoryView|reportProblemView|helpView|addToHomeView)/
            .test(mainSrc));

    check("J5 trust state goes through delegates",
        /reportProblemView\.setMatchContext\(/.test(mainSrc) &&
        /addToHomeView\.setInstallPrompt\(/.test(mainSrc) &&
        !/yourGameView\.loadedView/.test(mainSrc) &&
        !/matchHistoryView\.loadedView/.test(mainSrc) &&
        !/reportProblemView\.loadedView/.test(mainSrc) &&
        !/helpView\.loadedView/.test(mainSrc) &&
        !/addToHomeView\.loadedView/.test(mainSrc));

    for (const name of ["yourGameView", "matchHistoryView",
        "reportProblemView", "helpView", "addToHomeView"]) {

        check(`J6 ${name} Back stays visible after the swap`,
            new RegExp(
                `${name} = createLazyView\\(\\{[\\s\\S]{0,400}hideBackButton: false`)
                .test(mainSrc));

    }
}


// ============================================================
section("K. missing door pages lazy, instant views eager (Step 263)");
// ============================================================

{
    const staticImports = [...mainSrc.matchAll(
        /^import\s[^;]*?from\s+"([^"]+)";/gm)].map((m) => m[1]);

    // StreakGoals/PrivateLounge/BuyAvatar/DailySpin/Practice
    // are door pages that refetch or re-render on entry, so
    // they load through createLazyView on first open (not
    // idle-prefetched: Settings/board/Shop/Home doors, not
    // primary nav). BallInHand/LossCare/FirstGame/Incoming/
    // Splash are the opposite - live table, settled result,
    // teach page, instant challenge, boot splash - so their
    // modules stay statically imported.
    check("K1 lazy missing modules are NOT imported statically",
        !staticImports.some((s) =>
            s.includes("MissingScreensLazy") ||
            s.includes("MissingPages223Lazy")),
        JSON.stringify(staticImports.filter((s) =>
            s.includes("Lazy"))));

    check("K2 MissingScreensLazy IS imported dynamically (3 pages)",
        (mainSrc.match(
            /import\(\s*"\.\/ui\/MissingScreensLazy\.js"\s*\)/g) ||
            []).length === 3);

    check("K3 MissingPages223Lazy IS imported dynamically (2 pages)",
        (mainSrc.match(
            /import\(\s*"\.\/ui\/MissingPages223Lazy\.js"\s*\)/g) ||
            []).length === 2);

    check("K4 instant missing modules stay statically imported",
        staticImports.some((s) => s.endsWith("MissingScreens.js")) &&
        staticImports.some((s) => s.endsWith("MissingPages223.js")));

    check("K5 missing door pages are not idle-prefetched",
        !/lazyViewsToPrefetch\.push\([^)]*(streakGoalsView|privateLoungeView|buyAvatarView|dailySpinView|practiceView)/
            .test(mainSrc));

    check("K6 entry calls go through delegates",
        /buyAvatarView\.showAvatar\(/.test(mainSrc) &&
        /privateLoungeView\.showChallenge\(/.test(mainSrc) &&
        /privateLoungeView\.stop\(\)/.test(mainSrc) &&
        /practiceView\.show\(\)/.test(mainSrc) &&
        !/streakGoalsView\.loadedView/.test(mainSrc) &&
        !/privateLoungeView\.loadedView/.test(mainSrc) &&
        !/buyAvatarView\.loadedView/.test(mainSrc) &&
        !/dailySpinView\.loadedView/.test(mainSrc) &&
        !/practiceView\.loadedView/.test(mainSrc));

    for (const name of ["streakGoalsView", "privateLoungeView",
        "buyAvatarView", "dailySpinView", "practiceView"]) {

        check(`K7 ${name} Back stays visible after the swap`,
            new RegExp(
                `${name} = createLazyView\\(\\{[\\s\\S]{0,400}hideBackButton: false`)
                .test(mainSrc));

    }
}


// ============================================================
section("L. venues page lazy, searching screen eager (Step 265)");
// ============================================================

{
    const staticImports = [...mainSrc.matchAll(
        /^import\s[^;]*?from\s+"([^"]+)";/gm)].map((m) => m[1]);

    // The all-venues page is a door page (nav setMode /
    // LossCare selectTier on entry; balances/activity queue
    // in lazyView), so it loads through createLazyView and
    // idle-prefetches from the lobby as a primary play
    // destination. ProtoMatchmaking is the opposite: the
    // searching screen appears the moment a queue joins
    // with the entry held, and its Cancel button is the
    // way out, so its module stays statically imported.
    check("L1 ProtoVenuesLazy is NOT imported statically",
        !staticImports.some((x) =>
            x.includes("ProtoVenuesLazy")),
        JSON.stringify(staticImports.filter((x) =>
            x.includes("Proto"))));

    check("L2 ProtoVenuesLazy IS imported dynamically (1 page)",
        (mainSrc.match(
            /import\(\s*"\.\/ui\/ProtoVenuesLazy\.js"\s*\)/g) ||
            []).length === 1);

    check("L3 searching screen module stays statically imported",
        staticImports.some((x) => x.endsWith("ProtoVenues.js")) &&
        /new ProtoMatchmaking\(\{\}\)/.test(mainSrc));

    check("L4 venues idle-prefetches from the lobby",
        /lazyViewsToPrefetch\.push\(venuesView\)/
            .test(mainSrc));

    check("L5 entry + shell calls go through delegates",
        /venuesView\.setMode\(/.test(mainSrc) &&
        /venuesView\.selectTier\(/.test(mainSrc) &&
        /venuesView\.setActivity\(/.test(mainSrc) &&
        /venuesView\.setBalance\(/.test(mainSrc) &&
        /venuesView\.setBalances\(/.test(mainSrc) &&
        !/venuesView\.loadedView/.test(mainSrc));

    // Venues is in the menu-replaces-back loop, so the lazy
    // swap hides its Back button like the eager build
    // (hideBackButton defaults true - no false override).
    check("L6 venues Back visible after swap (Step424A/450E)",
        /venuesView = createLazyView\(\{[\s\S]{0,200}viewName: VIEW\.VENUES/
            .test(mainSrc) &&
        /venuesView = createLazyView\(\{[\s\S]{0,400}hideBackButton: false/
            .test(mainSrc));
}


// ============================================================
section("M. tournament list + join dialog lazy, detail eager (Step 267)");
// ============================================================

{
    const staticImports = [...mainSrc.matchAll(
        /^import\s[^;]*?from\s+"([^"]+)";/gm)].map((m) => m[1]);

    // The tournament list is a door page (refresh on entry)
    // and the join-confirm dialog opens only on a join tap
    // (show entry delegate; no escrow before its Confirm),
    // so both load through createLazyView and idle-prefetch
    // from the lobby (home EVENT / KNOCKOUTS door). Detail /
    // Overlay / Result are the opposite: PLAY YOUR MATCH,
    // the waiting-room countdown/leave, the in-match
    // bracket and the advance card are instant server-event
    // surfaces, so their modules stay statically imported.
    check("M1 tournament list + dialog NOT imported statically",
        !staticImports.some((x) =>
            x.includes("TournamentLobbyView") ||
            x.includes("TournamentJoinDialog")),
        JSON.stringify(staticImports.filter(
            (x) => x.includes("Tournament"))));

    check("M2 both ARE imported dynamically (1 page each)",
        (mainSrc.match(
            /import\(\s*"\.\/ui\/TournamentLobbyView\.js"\s*\)/g) || [])
            .length === 1 &&
        (mainSrc.match(
            /import\(\s*"\.\/ui\/TournamentJoinDialog\.js"\s*\)/g) || [])
            .length === 1);

    check("M3 detail/overlay/result stay statically imported",
        staticImports.some(
            (x) => x.endsWith("TournamentDetailView.js")) &&
        staticImports.some(
            (x) => x.endsWith("TournamentOverlay.js")) &&
        staticImports.some(
            (x) => x.endsWith("TournamentResultView.js")) &&
        !/import\(\s*"\.\/ui\/TournamentDetailView\.js"\s*\)/
            .test(mainSrc));

    check("M4 list + dialog idle-prefetch from the lobby",
        /lazyViewsToPrefetch\.push\(tournamentLobbyView,\s*\n?\s*tournamentJoinDialog\)/
            .test(mainSrc));

    check("M5 entry + shell calls go through delegates",
        /tournamentLobbyView\.refresh\(\)/.test(mainSrc) &&
        /tournamentJoinDialog\.show\(tournament\)/
            .test(mainSrc) &&
        /tournamentJoinDialog\.handleKeydown\(event\)/
            .test(mainSrc) &&
        !/tournamentLobbyView\.loadedView/.test(mainSrc) &&
        !/tournamentJoinDialog\.loadedView/.test(mainSrc));

    // The list is in the menu-replaces-back loop, so the
    // lazy swap hides its Back button like the eager build
    // (hideBackButton defaults true); the dialog is a
    // layer with no Back button (explicit false).
    check("M6 list Back visible (Step424A/450E), dialog layer explicit",
        /tournamentLobbyView = createLazyView\(\{[\s\S]{0,200}viewName: VIEW\.TOURNAMENT/
            .test(mainSrc) &&
        /tournamentLobbyView = createLazyView\(\{[\s\S]{0,400}hideBackButton: false/
            .test(mainSrc) &&
        /tournamentJoinDialog = createLazyView\(\{[\s\S]{0,200}hideBackButton: false/
            .test(mainSrc));

    // The eager detail view must not import the lazy list
    // (that would drag it back into the entry chunk); the
    // shared status map lives in tournamentStatus.js.
    const detailSrc = executable(
        await read("../ui/TournamentDetailView.js"));

    check("M7 detail imports status map from shared module",
        /from "\.\/tournamentStatus\.js"/.test(detailSrc) &&
        !/from "\.\/TournamentLobbyView\.js"/.test(detailSrc));
}

// ============================================================
section("N. phase-9 audit: SupportClient lazy, instant eager (Step 269)");
// ============================================================

{
    const staticImports = [...mainSrc.matchAll(
        /^import\s[^;]*?from\s+"([^"]+)";/gm)].map((m) => m[1]);

    // Step 269 audited every remaining eager module. The
    // one safe split: SupportClient's sole shell use is
    // the lazy Report-a-problem page, so it loads in that
    // page's load closure. Everything else audited stays
    // eager for a concrete reason (first paint, boot
    // timers/listeners, live socket, instant server-event
    // surface, HUD/gameplay, money or auth adjacency) -
    // pinned here so a later split is a deliberate audit,
    // not a drive-by.
    check("N1 SupportClient NOT imported statically",
        !staticImports.some((x) =>
            x.includes("SupportClient")),
        JSON.stringify(staticImports.filter(
            (x) => x.includes("Support"))));

    // Step 347 (run138 re-baseline): Step 345's Support
    // page is a second deliberate lazy consumer, so the
    // count is exactly two - one in the Report-a-problem
    // load (paired with TrustViews), one in the Support
    // load (paired with RemainingScreens). A third dynamic
    // import, or either load losing its pairing, fails.
    check("N2 SupportClient IS imported dynamically (4 named loads, Step409 delete-account + self-exclusion)",
        (mainSrc.match(
            /import\(\s*"\.\.\/network\/SupportClient\.js"\s*\)/g) || [])
            .length === 4 &&
        /reportProblemView = createLazyView\(\{[\s\S]{0,600}import\("\.\/ui\/TrustViews\.js"\),\s*import\("\.\.\/network\/SupportClient\.js"\)/
            .test(mainSrc) &&
        /supportView = createLazyView\(\{[\s\S]{0,400}viewName: VIEW\.SUPPORT,[\s\S]{0,400}import\("\.\/ui\/RemainingScreens\.js"\),\s*import\("\.\.\/network\/SupportClient\.js"\)/
            .test(mainSrc));

    // Step 309 (2026-12-22): WalletPanel leaves this list
    // after its dedicated money-surface audit - it is a
    // refetch-on-entry page behind lazyView delegates
    // (section U pins the new shape). The rest stay.
    check("N3 money/auth/live/instant modules stay static",
        ["ChatDrawer.js",
            "LiveMatchCard.js", "MatchResultView.js",
            "SpectatorResultView.js", "EmoteBar.js",
            "ForgotPasswordView.js",
            "ResetPasswordView.js",
            "VerifyEmailView.js", "LoginView.js",
            "LobbyView.js", "AppShell.js",
            "ReconnectOverlay.js"]
            .every((name) => staticImports.some(
                (x) => x.endsWith(name))));

    check("N4 first-paint/boot modules stay static",
        ["arenaTheme.js", "PageNav.js",
            "CurrencyHud.js", "NavDrawer.js",
            "RealityCheck.js", "StreakChip.js",
            "InstallPrompt.js", "SoundEngine.js",
            "FineAim.js", "SoundToggle.js"]
            .every((name) => staticImports.some(
                (x) => x.endsWith(name))));
}

// ============================================================
section("O. bundle audit: tap-only card + dead weight (Step 271)");
// ============================================================

{
    // Step 271 audit: winningCard.js (16,376 B src) was the one
    // eager module whose every use sits inside an async
    // share/download tap handler in MatchResultView - the
    // result card itself (accepts/report/coins) stays eager
    // per N3, the PNG renderer loads on first tap and a
    // failed chunk retries on the next tap.
    const resultSrc = executable(
        await read("../ui/MatchResultView.js"));

    check("O1 winningCard NOT imported statically by result view",
        !/^import\s[^;]*?from\s+"\.\/winningCard\.js";/m
            .test(resultSrc));

    check("O2 winningCard IS imported dynamically (once, cached)",
        (resultSrc.match(
            /import\(\s*"\.\/winningCard\.js"\s*\)/g) || [])
            .length === 1 &&
        /_winningCardPromise = null/.test(resultSrc));

    // Dead dist weight: .woff fallbacks no woff2-capable
    // browser ever downloads (330,348 B) and the unreferenced
    // template public/icons.svg (5,031 B) are removed from
    // dist by a fail-loud build plugin, same shape as E7.
    check("O3 dead weight excluded from dist",
        /name: "exclude-dead-weight-from-dist"/.test(viteSrc) &&
        /excludeDeadWeightFromDist\(\)/.test(viteSrc) &&
        /endsWith\("\.woff"\)/.test(viteSrc) &&
        /join\(outDir, "icons\.svg"\)/.test(viteSrc) &&
        /still in dist after removal/.test(viteSrc),
        ".woff fallbacks + template icons.svg must not ship");
}

// ============================================================
section("P. qrcode loads on first deposit address (Step 273)");
// ============================================================

{
    // Step 273 audit: qrcode (~77,831 B src across 28 modules
    // incl. dijkstrajs) had exactly one static importer,
    // DepositView, and exactly one use - toCanvas for an
    // opened deposit address, inside async renderAddress().
    // It now loads on first address render; the address text
    // and copy button render before (and independently of)
    // the QR chunk, and a failed load retries next render.
    const depositSrc = executable(
        await read("../ui/DepositView.js"));

    check("P1 qrcode NOT imported statically by deposit view",
        !/^import\s[^;]*?from\s+"qrcode";/m.test(depositSrc));

    check("P2 qrcode IS imported dynamically (once, cached, retry)",
        (depositSrc.match(/import\(\s*"qrcode"\s*\)/g) || [])
            .length === 1 &&
        /_qrPromise = null/.test(depositSrc));

    check("P3 address renders before the QR paint starts",
        depositSrc.indexOf("p3d-deposit__addr") !== -1 &&
        depositSrc.indexOf("p3d-deposit__addr") <
            depositSrc.indexOf("this._qrPaint = this._paintQr") &&
        /QR unavailable/.test(depositSrc),
        "address/copy must never wait on the QR chunk");
}


// ============================================================
section("Q. ProtoPopups bodies lazy behind eager shell (Step 275)");
// ============================================================

{
    // Step 275 audit: ProtoPopups (147,944 B src, sole
    // importer LobbyView) blocked on sync isOpen/toast/
    // keydown/CSS. Those stay eager in the shell; the
    // _scr_* bodies + fetchers + default clients moved
    // verbatim to ProtoPopupScreens.js behind one dynamic
    // import (first open, idle-prefetched from the lobby).
    // No server event opens a popup, so a tap that beats
    // the chunk gets the live layer with a loading body
    // and no body buttons; a failed chunk retries.
    const shellSrc = executable(
        await read("../ui/ProtoPopups.js"));

    check("Q1 bodies NOT imported statically by the shell",
        !/^import\s[^;]*?from\s+"\.\/ProtoPopupScreens\.js";/m
            .test(shellSrc) &&
        !/from\s+"\.\.\/\.\.\/network\//.test(shellSrc));

    check("Q2 bodies imported dynamically (once, retry)",
        (shellSrc.match(
            /import\(\s*"\.\/ProtoPopupScreens\.js"\s*\)/g)
            || []).length === 1 &&
        /_screensPromise = null/.test(shellSrc));

    check("Q3 sync shell stays eager (keydown/isOpen/toast/CSS)",
        /addEventListener\("keydown"/.test(shellSrc) &&
        /isOpen\(id\)/.test(shellSrc) &&
        /toast\(message/.test(shellSrc) &&
        /closeAll\(\)/.test(shellSrc) &&
        /ensureProtoExtraCss/.test(shellSrc) &&
        /ensureProtoSupplement/.test(shellSrc) &&
        /ensureVenueSwipeCss/.test(shellSrc));

    check("Q4 lobby idle-prefetch wired in main3d",
        /lobbyView\.protoPopups\.preload\(\)/.test(mainSrc));

    const { default: ProtoPopups } =
        await import("../ui/ProtoPopups.js");
    const { makeDocument, allText } = await import(
        "../ui/tests/ProgressionUiTestSupport.js");
    const fakeScreens = {
        protoPopupScreens: {
            _load() {},
            // Step422: gift/buy-coins left the registry
            // (coins-gated, no door); "event" is a live
            // registered screen, same lazy-body contract.
            _scr_event() {
                return { body: this.el("div", null,
                    "event-body") };
            }
        },
        protoPopupClients: {}
    };

    // Hang: shell answers sync, placeholder body, close
    // before load is never resurrected.
    let release;
    const hanging = new ProtoPopups({
        document: makeDocument(), icons: {},
        getState: () => ({}),
        screensLoader: () =>
            new Promise((r) => { release = r; })
    });
    hanging.mount(makeDocument().createElement("div"));
    const layer = hanging.open("event");
    check("Q5 open before load: layer + isOpen sync, loading",
        Boolean(layer) && hanging.isOpen("event") &&
        allText(hanging.element).includes("Loading") &&
        !allText(hanging.element).includes("event-body"));
    hanging.toast("still here");
    check("Q6 toast works before load",
        allText(hanging.element).includes("still here"));
    hanging.closeAll();
    await Promise.resolve(); // loader starts on a microtask
    release(fakeScreens);
    await hanging.preload();
    check("Q7 closed-before-load entry not resurrected",
        !hanging.isOpen("event") &&
        !allText(hanging.element).includes("event-body"));

    // Fail: honest body, Close live, next open retries.
    let attempts = 0;
    const flaky = new ProtoPopups({
        document: makeDocument(), icons: {},
        getState: () => ({}),
        screensLoader: async () => {
            attempts += 1;
            if (attempts === 1) throw new Error("chunk");
            return fakeScreens;
        }
    });
    flaky.open("event");
    await flaky.preload();
    check("Q8 failed chunk: not-available body, still open",
        flaky.isOpen("event") &&
        allText(flaky.element).includes("could not load"));
    flaky.back();
    flaky.open("event");
    await flaky.preload();
    check("Q9 retry on next open renders the body",
        attempts === 2 &&
        allText(flaky.element).includes("event-body"));

    // Real module: preload then sync render as eager.
    const real = new ProtoPopups({
        document: makeDocument(), icons: {},
        getState: () => ({})
    });
    check("Q10 real bodies preload + render",
        await real.preload() === true &&
        Boolean(real.open("event")) &&
        allText(real.element).includes(
            "No event is listed right now."));
}


// ============================================================
section("R. ChatDrawer tab bodies lazy, bar eager (Step 277; World lazy Step 311)");
// ============================================================

{
    // Step 277 audit: ChatDrawer (64,329 B src) +
    // GlobalChatView (47,254 B). The lobby chat bar is
    // first-paint furniture, setLobbyVisible warms the
    // world socket/preview without opening, and
    // challenge-posted calls worldView.refresh() - so
    // the shell + World tab stay eager, byte-identical.
    // The Club / Friends+DM / Challenges bodies +
    // profile actions are entry-only: every tab
    // refetches on entry, club/DM socket handlers bind
    // only on entry, DM unread is refetched on entry.
    // They moved verbatim to ChatDrawerTabs.js behind
    // one dynamic import (first entry, idle-prefetched
    // from the lobby); a failed chunk retries.
    const shellSrc = executable(
        await read("../ui/ChatDrawer.js"));

    check("R1 tab bodies NOT imported statically by shell",
        !/^import\s[^;]*?from\s+"\.\/ChatDrawerTabs\.js";/m
            .test(shellSrc) &&
        !/clubRoomMembership/.test(shellSrc));

    check("R2 tab bodies imported dynamically (once, retry)",
        (shellSrc.match(
            /import\(\s*"\.\/ChatDrawerTabs\.js"\s*\)/g)
            || []).length === 1 &&
        /_tabsPromise = null/.test(shellSrc));

    // Step 311 re-baseline: World left the eager shell
    // after its state-adoption audit (section V); the
    // bar/preview/unread shell and sync entry calls stay.
    check("R3 bar/preview shell eager, World lazy (Step 311)",
        !/^import\s[^;]*?from\s+"\.\/GlobalChatView\.js";/m
            .test(shellSrc) &&
        (shellSrc.match(
            /import\(\s*"\.\/GlobalChatView\.js"\s*\)/g)
            || []).length === 1 &&
        /setLobbyVisible\(visible\)/.test(shellSrc) &&
        /this\.worldView\.open\(\)/.test(shellSrc) &&
        /openProfileCard\(player\)/.test(shellSrc) &&
        /open\(tab\)/.test(shellSrc));

    check("R4 lobby idle-prefetch wired in main3d",
        /chatDrawer\.preload\(\)/.test(mainSrc));

    const { default: ChatDrawer } =
        await import("../ui/ChatDrawer.js");
    const { makeDocument, allText } = await import(
        "../ui/tests/ProgressionUiTestSupport.js");
    const fakeTabs = {
        chatDrawerTabs: {
            async refreshClub() {
                this.club = { id: "c1", name: "Kings" };
                this.clubStatus.textContent = "club-body";
                return { ok: true };
            }
        }
    };
    const clients = {
        chatClient: { getHistory: async () => ({
            ok: true, canPost: true, messages: [{
                id: "m1", kind: "message",
                username: "Rafi", body: "hello" }] }) },
        getSocket: () => null,
        clubClient: {
            getMyClub: async () => ({
                ok: true, club: { id: "c1", name: "Kings" } }),
            getClubChat: async () => ({
                ok: true, messages: [{
                    username: "Mina", body: "club hi" }] })
        }
    };

    // Hang: bar/preview/World warming and sync entry
    // calls work while the tab chunk is in flight.
    let release;
    const hanging = new ChatDrawer({
        document: makeDocument(), ...clients,
        tabsLoader: () =>
            new Promise((r) => { release = r; })
    });
    hanging.setLobbyVisible(true);
    // Step 311: preview adoption waits on the World chunk
    // (real loader here), never on the hanging tab chunk.
    for (let i = 0; i < 200 &&
            !hanging.previewEl.textContent.includes("Rafi");
            i += 1) {
        await new Promise((r) => setTimeout(r, 10));
    }
    check("R5 preview warms before tab bodies load",
        hanging.previewEl.textContent.includes("Rafi: hello") &&
        hanging.barElement.className.includes("--show"));
    check("R6 open/openProfileCard/isOpen sync before load",
        hanging.open("club") === "club" && hanging.isOpen &&
        hanging.openProfileCard({ username: "Rafi" }) === true);
    hanging.close();
    await Promise.resolve(); // loader starts on a microtask
    release(fakeTabs);
    await hanging.preload();
    check("R7 closed-before-load drawer stays closed",
        !hanging.isOpen &&
        !hanging.element.className.includes("--open"));

    // Fail: honest status, next entry retries.
    let attempts = 0;
    const flaky = new ChatDrawer({
        document: makeDocument(), ...clients,
        tabsLoader: async () => {
            attempts += 1;
            if (attempts === 1) throw new Error("chunk");
            return fakeTabs;
        }
    });
    flaky.open("club");
    await new Promise((r) => setTimeout(r, 0));
    check("R8 failed chunk: could-not-load status, still open",
        flaky.isOpen &&
        flaky.clubStatus.textContent.includes("could not load"));
    flaky.selectTab("world");
    flaky.selectTab("club");
    await new Promise((r) => setTimeout(r, 0));
    check("R9 retry on next entry renders the body",
        attempts === 2 &&
        flaky.clubStatus.textContent.includes("club-body"));

    // Real module: preload then entry renders as eager.
    const real = new ChatDrawer({
        document: makeDocument(), ...clients
    });
    check("R10 real tab bodies preload + render club",
        await real.preload() === true &&
        (await real.refreshClub()).ok === true &&
        allText(real.panes.club).includes("club hi"));
}


// ============================================================
section("S. arena theme CSS minified at build (Step 281)");
// ============================================================

{
    // ARENA_THEME_CSS is a 97 kB template literal in the
    // entry chunk: Vite minifies CSS assets, not CSS
    // strings inside JS, so its comments/indentation
    // shipped verbatim to every sign-in. A build-only
    // plugin minifies it with Lightning CSS (the engine
    // build.cssMinify already uses) at Vite's default
    // baseline targets. Source/dev/Node keep the readable
    // sheet; only the shipped string changes.
    // Step 285 (2026-12-22): the plugin generalised from
    // the Arena sheet to every CSS-in-JS sheet and was
    // renamed minifyArenaThemeCss -> minifyCssInJs; S1
    // follows the rename, the guard is unchanged.
    check("S1 minify plugin wired, build-only, lightningcss",
        /minifyCssInJs\(\)/.test(viteSrc) &&
        /name: "minify-css-in-js"/.test(viteSrc) &&
        /apply: "build"/.test(viteSrc) &&
        /from "lightningcss"/.test(viteSrc));

    check("S2 targets are the baseline build target",
        /chrome: 111 << 16/.test(viteSrc) &&
        /firefox: 114 << 16/.test(viteSrc) &&
        /safari: \(16 << 16\) \| \(4 << 8\)/.test(viteSrc));

    check("S3 plugin fails loud on shape drift",
        /unknown token interpolation/.test(viteSrc) &&
        /refusing/.test(viteSrc) &&
        /keyframes\(out\) !== keyframes\(css\)/.test(viteSrc));

    const arenaSrc = await read("../ui/arenaTheme.js");
    check("S4 source sheet stays a readable template",
        arenaSrc.includes(
            "export const ARENA_THEME_CSS = `") &&
        arenaSrc.includes("export function ensureArenaTheme"));

    const { ARENA_THEME_CSS } = await import(
        "../ui/arenaTheme.js");
    // Step 283 (2026-12-22): the completeness proxy was
    // "@keyframes p3d-search-ping"; that keyframes went with
    // the dead legacy searching-card rules (no production
    // DOM creator), so the proxy is now the live lobby
    // toast keyframes. The >90000 floor is unchanged.
    // Step 291 (2026-12-22): the completeness floor drops
    // 90000 -> 85000 because the dead-class sweep removed
    // ~3 kB of provably selector-only arena rules (board/
    // friends/profile/wallet/tour headers, landscape
    // gate); evaluated sheet is now ~87 kB. The absence
    // guards below pin that removal, so the lower floor
    // is not a weaker completeness claim.
    // Step 315 (2026-12-22): floor 85000 -> 83000 because
    // 35 provably dead declarations were pruned from 12
    // partially-overridden arena rules (later same-selector
    // rules redeclare each); evaluated sheet 85266 -> 84090.
    // The added absence guards pin that prune.
    check("S5 Node/dev sheet unminified and complete",
        ARENA_THEME_CSS.length > 83000 &&
        !ARENA_THEME_CSS.includes("min-height: 118px") &&
        !ARENA_THEME_CSS.includes("height: calc(100% - 420px)") &&
        !ARENA_THEME_CSS.includes(".p3d-landscape-gate") &&
        !ARENA_THEME_CSS.includes(".p3d-board__head") &&
        !ARENA_THEME_CSS.includes(".p3d-wallet__head") &&
        ARENA_THEME_CSS.includes(".p3d-btn {") &&
        ARENA_THEME_CSS.includes("/*") &&
        ARENA_THEME_CSS.includes("@keyframes p3d-toast-in"));
}

// ============================================================
section("T. all CSS-in-JS sheets minified at build (Step 285)");
// ============================================================

{
    // Step 285 audit: 68 CSS-in-JS sheets (~531 kB
    // evaluated) rode unminified - ~150 kB in the entry
    // chunk (LobbyView, MatchResultView, ...), ~105 kB in
    // initial preloads (HomeView FH/HOME, ChatDrawer,
    // protoTheme, ...) and ~179 kB in lazy chunks
    // (GameplayHUD, LeaderboardView, ...). The Step 281
    // plugin now minifies every CSS-named template const
    // (plus protoTheme's EXTRA template and quoted CSS),
    // evaluating same-file token interpolations and
    // segment-minifying around LobbyView's two own-line
    // interpolations. Source/dev/Node sheets stay readable.
    check("T1 plugin covers CSS-named sheets + protoTheme",
        /name\.endsWith\("_CSS"\)/.test(viteSrc) &&
        /protoTheme\.js/.test(viteSrc) &&
        /name === "EXTRA"/.test(viteSrc));

    check("T2 non-token interpolation must be own-line",
        /is not " \+\s*"on its own line"/.test(viteSrc) ||
        /on its own line/.test(viteSrc));

    // Step 285's one exclusion was WithdrawView: stray
    // selector-less declarations after .p3d-withdraw__row >
    // span:first-child made its sheet unparseable. Step 287
    // (2026-12-22) proved from the markup that the stray
    // block is the amount-chip base rule (the --on rule
    // after it presupposes that border) and restored the
    // selector, so the exclusion is removed and the sheet
    // minifies like every other; a future unparseable sheet
    // fails the build in the plugin's minify() instead.
    check("T3 WithdrawView minify exclusion is gone",
        !/endsWith\("\/WithdrawView\.js"\)/.test(viteSrc) &&
        !/remove its minify exclusion/.test(viteSrc));

    const lobbySrc = await read("../ui/LobbyView.js");
    const hudSrc = await read("../ui/GameplayHUD.js");
    const homeSrc = await read("../ui/HomeView.js");
    check("T4 source sheets stay readable templates",
        lobbySrc.includes("const CSS = `") &&
        lobbySrc.includes("${venueCardCss()}") &&
        hudSrc.includes("const CSS = `") &&
        homeSrc.includes("const FH_CSS = `") &&
        homeSrc.includes("export const HOME_CSS = `"));

    const withdrawSrc = await read("../ui/WithdrawView.js");
    // Step 287 (2026-12-22): defect fixed in source - the
    // stray declarations carry their chip selector again
    // (double-class form, beating the .px button reset),
    // and --on takes the same form so it still wins.
    check("T5 WithdrawView defect fixed, chip selector restored",
        !withdrawSrc.includes(
            "{ padding-left:2px; } border:") &&
        withdrawSrc.includes(
            ".p3d-withdraw .p3d-withdraw__chip { border:") &&
        withdrawSrc.includes(
            ".p3d-withdraw .p3d-withdraw__chip--on {"));
}

// ============================================================
section("U. wallet family lazy behind delegates (Step 309)");
// ============================================================

{
    const staticImports = [...mainSrc.matchAll(
        /^import\s[^;]*?from\s+"([^"]+)";/gm)].map((m) => m[1]);

    // Dedicated money-surface audit (Step 309): the wallet
    // page refetches on every entry, its constructor is
    // pure field init, and Deposit/Withdraw/Limits are
    // only built inside its open* methods, so the family
    // loads as one lazy chunk through createLazyView.
    // The synchronous shell calls (setMoneyRails from the
    // boot rails read, setEmailVerified from session
    // answers, assigned onVerifyEmail/onPreviewTimeCheck)
    // queue/replay in lazyView; openDeposit/openLimits
    // are entry delegates behind the awaited load().
    // Money clients stay eager - the shell uses them
    // directly and no rail state moves into the chunk.
    check("U1 WalletPanel NOT imported statically",
        !staticImports.some((s) => s.includes("WalletPanel")),
        JSON.stringify(staticImports.filter(
            (s) => s.includes("Wallet"))));

    check("U2 WalletPanel IS imported dynamically (once)",
        (mainSrc.match(
            /import\(\s*"\.\/ui\/WalletPanel\.js"\s*\)/g) || [])
            .length === 1);

    check("U3 wallet idle-prefetches from the lobby",
        /lazyViewsToPrefetch\.push\([\s\S]{0,200}shopView, walletPanel\)/
            .test(mainSrc));

    check("U4 shell wallet calls go through delegates",
        /walletPanel\.setMoneyRails\(result\)/.test(mainSrc) &&
        /walletPanel\.setEmailVerified\(/.test(mainSrc) &&
        /walletPanel\.onVerifyEmail =/.test(mainSrc) &&
        /walletPanel\.onPreviewTimeCheck =/.test(mainSrc) &&
        !/walletPanel\.loadedView/.test(mainSrc));

    check("U5 deposit/limits open behind awaited load",
        (mainSrc.match(/await walletPanel\.load\(\);/g) || [])
            .length >= 4 &&
        /walletPanel\.openDeposit\(/.test(mainSrc) &&
        /walletPanel\.openLimits\(\)/.test(mainSrc));

    check("U6 money clients stay static in the shell",
        ["WalletClient.js", "ResponsibleClient.js"]
            .every((name) => staticImports.some(
                (x) => x.endsWith(name))));

    const walletSrc = executable(
        await read("../ui/WalletPanel.js"));

    check("U7 sub-views ride with the panel chunk",
        ["DepositView", "WithdrawView", "LimitsView"]
            .every((name) => new RegExp(
                `from "\\./${name}\\.js"`).test(walletSrc)));

    const lazySrc = executable(
        await read("../ui/lazyView.js"));

    check("U8 lazyView carries the wallet delegates",
        /setEmailVerified\(value\)/.test(lazySrc) &&
        /openDeposit: delegate\("openDeposit"\)/
            .test(lazySrc) &&
        /openLimits: delegate\("openLimits"\)/
            .test(lazySrc) &&
        /set onVerifyEmail\(/.test(lazySrc) &&
        /set onPreviewTimeCheck\(/.test(lazySrc));
}


// ============================================================
section("V. World (GlobalChatView) lazy, state adoption (Step 311)");
// ============================================================

{
    // Step 311 audit: embedded World renders no challenge
    // cards (accept lives in Challenges tab/board) and its
    // open() refetches viewer-filtered history + gate +
    // slow-mode, renders it (preview via onActivity(null)),
    // then binds socket + chat:join. So no eager socket
    // buffer/replay is needed: events before the bind are
    // adopted from history; only preview freshness and
    // unread increments degrade during the chunk flight.
    const shellSrc = executable(
        await read("../ui/ChatDrawer.js"));
    const tabsSrc = executable(
        await read("../ui/ChatDrawerTabs.js"));

    check("V1 World NOT static, dynamic once, retry clears",
        !/^import\s[^;]*?from\s+"\.\/GlobalChatView\.js";/m
            .test(shellSrc) &&
        (shellSrc.match(
            /import\(\s*"\.\/GlobalChatView\.js"\s*\)/g)
            || []).length === 1 &&
        /_worldPromise = null/.test(shellSrc));

    check("V2 refresh goes through refreshWorld delegate",
        /chatDrawer\.refreshWorld\(\)/.test(mainSrc) &&
        /this\.refreshWorld\?\.\(\)/.test(tabsSrc) &&
        !/worldView\?\.refresh\(\)/.test(mainSrc) &&
        !/worldView\?\.refresh\(\)/.test(tabsSrc));

    const { default: ChatDrawer } =
        await import("../ui/ChatDrawer.js");
    const { makeDocument, allText } = await import(
        "../ui/tests/ProgressionUiTestSupport.js");

    // Fake World view: records construction/options and
    // simulates history adoption through onActivity(null).
    function fakeWorldModule(record) {
        return { default: class FakeWorld {
            constructor(opts) {
                record.constructed += 1;
                record.opts = opts;
                this.element = opts.document
                    .createElement("div");
                this.element.className = "fake-world";
            }
            open() {
                record.opened += 1;
                record.opts.onActivity(null, [{
                    kind: "message", username: "Rafi",
                    body: "hello" }]);
            }
            refresh() { record.refreshed += 1; }
        } };
    }
    const freshRecord = () => ({ constructed: 0, opened: 0,
        refreshed: 0, opts: null });
    let historyCalls = 0;
    const clients = {
        chatClient: { getHistory: async () => {
            historyCalls += 1;
            return { ok: true, canPost: true, messages: [] };
        } },
        getSocket: () => null,
        getCurrentUsername: () => "Me"
    };

    // Hang: shell sync, no World, no history/socket yet.
    const rec = freshRecord();
    let releaseWorld;
    const hanging = new ChatDrawer({
        document: makeDocument(), ...clients,
        worldLoader: () =>
            new Promise((r) => { releaseWorld = r; })
    });
    hanging.setLobbyVisible(true);
    check("V3 hang: bar/open sync, preview default, no fetch",
        hanging.open("world") === "world" && hanging.isOpen &&
        hanging.worldView === null &&
        hanging.previewEl.textContent.includes("tap to chat") &&
        hanging.worldStatus.textContent.includes("Loading") &&
        hanging.unread === 0 && historyCalls === 0);
    hanging.close();
    await Promise.resolve(); // loader starts on a microtask
    releaseWorld(fakeWorldModule(rec));
    await hanging._ensureWorld();
    check("V4 install replays wanted open once, preview adopted",
        rec.constructed === 1 && rec.opened === 1 &&
        rec.opts.embedded === true &&
        rec.opts.getCurrentUsername() === "Me" &&
        hanging.previewEl.textContent.includes("Rafi: hello") &&
        allText(hanging.panes.world) !== undefined &&
        hanging.worldStatus.style.display === "none" &&
        !hanging.isOpen);
    rec.opts.onActivity(
        { kind: "message", username: "Mina", body: "yo" },
        [{ kind: "message", username: "Mina", body: "yo" }]);
    check("V5 live activity after load counts unread closed",
        hanging.unread === 1 &&
        hanging.previewEl.textContent.includes("Mina: yo"));

    // Queued refresh (challenge-posted before load):
    // refresh replays, open does not.
    const rec2 = freshRecord();
    let release2;
    const queued = new ChatDrawer({
        document: makeDocument(), ...clients,
        worldLoader: () =>
            new Promise((r) => { release2 = r; })
    });
    void queued.refreshWorld();
    await Promise.resolve();
    release2(fakeWorldModule(rec2));
    await queued._ensureWorld();
    check("V6 queued refresh replays without open",
        rec2.constructed === 1 && rec2.refreshed === 1 &&
        rec2.opened === 0);

    // Fail: honest status, intent kept, next entry retries.
    const rec3 = freshRecord();
    let attempts = 0;
    const flaky = new ChatDrawer({
        document: makeDocument(), ...clients,
        worldLoader: async () => {
            attempts += 1;
            if (attempts === 1) throw new Error("chunk");
            return fakeWorldModule(rec3);
        }
    });
    flaky.setLobbyVisible(true);
    await new Promise((r) => setTimeout(r, 0));
    check("V7 failed chunk: could-not-load, shell still sync",
        flaky.worldView === null &&
        flaky.worldStatus.textContent
            .includes("could not load") &&
        flaky.open("world") === "world" && flaky.isOpen);
    await new Promise((r) => setTimeout(r, 0));
    check("V8 retry on entry installs + replays wanted open",
        attempts === 2 && rec3.constructed === 1 &&
        rec3.opened >= 1 && flaky.worldView !== null);

    // Preload constructs without opening (no wanted open).
    const rec4 = freshRecord();
    const pre = new ChatDrawer({
        document: makeDocument(), ...clients,
        tabsLoader: async () => ({ chatDrawerTabs: {} }),
        worldLoader: async () => fakeWorldModule(rec4)
    });
    check("V9 preload constructs World, no open/refresh",
        await pre.preload() === true &&
        rec4.constructed === 1 && rec4.opened === 0 &&
        rec4.refreshed === 0);
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;

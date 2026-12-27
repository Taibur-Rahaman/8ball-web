// Step353 batch 2: Auth/Home/Play geometry (audit A).
// Venues pitch, Profile 2-col, Splash progress, Table
// full page, Spin/Goals/Practice/Home/Auth micro-deltas.
// Pins are source-level; geometry is measured in
// step353-qa-batch2 screenshots/metrics (before/after).
// Deliberate states kept: DEPOSIT SOON, MODEL+PRO,
// Facebook SOON, repeat-password/invite, 10-min verify,
// split Forgot/Reset, SOON spin/shield, no fake odds.
// Run: node src/game3d/ui/tests/Step353Batch2AuthHomeTest.js
import { readFileSync } from "node:fs";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`); }
}
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

console.log("\nSTEP 353 BATCH 2 AUTH/HOME/PLAY\n");

// A. Venues: card 152 + 10 gap = 162 pitch (P), 106/116 (L).
{
    const v = read("../ProtoVenuesLazy.js");
    check("A1 venues grid gap 10, card heights 152/106",
        v.includes("gap:10px") &&
        v.includes("height:152px") &&
        v.includes("height:106px"));
    check("A2 venues L four columns, compact money form",
        v.includes("repeat(4,minmax(0,1fr))") &&
        v.includes("p3d-vcard__unit") &&
        v.includes("· win "));
    check("A3 players row compact, tier buttons 40/36",
        v.includes("p3d-venues-controls") &&
        v.includes("height:40px"));
}

// B. Profile: no title row, season/tiles compression, L 2-col.
{
    const p = read("../ProfileView.js");
    check("B1 profile title row removed, identity first",
        p.includes(".ptitle{display:none}") ||
        p.includes("ptitle{display:none}"));
    check("B2 profile L identity rail + right column",
        p.includes("236px minmax(0,1fr)") &&
        p.includes("grid-row:1/4"));
    check("B3 season chips two-line state + name",
        p.includes("p3d-profile__chip-state") &&
        p.includes("p3d-profile__chip-name"));
    check("B4 trust buttons in history header",
        p.includes("p3d-profile__trust"));
}

// C. Splash: wordmark top, progress bar, design fonts.
{
    const shared = read("../missingPages223Shared.js");
    const splash = read("../MissingPages223.js");
    check("C1 splash wordmark 66px at top 96, tag 13px",
        shared.includes("top:96px") &&
        shared.includes("800 66px") &&
        shared.includes("700 13px"));
    check("C2 splash progress bar 220x6, no spinner element",
        shared.includes("width:220px") &&
        shared.includes("mp-splash__bar-fill") &&
        splash.includes("mp-splash__bar") &&
        !splash.includes('"mp-splash__spin"'));
    check("C3 splash reduced-motion bar static",
        shared.includes(".mp-splash__bar-fill{animation:none}"));
}

// D. Table/Choose full page within existing flow.
{
    const popups = read("../ProtoPopups.js");
    const screens = read("../ProtoPopupScreens.js");
    const swipe = read("../venueSwipe.js");
    check("D1 play-setup back + ALL VENUES wired to venues",
        popups.includes("p3d-table-all") &&
        // Step420A issue 3: ALL VENUES preserves Choose.
        popups.includes('navigate("venues-from-choose")') &&
        popups.includes('"back"'));
    check("D2 flow order kept, step labels gone (420B)",
        screens.indexOf("playersStep,") > -1 &&
        screens.indexOf("playersStep,") <
            screens.indexOf("carousel,"));
    check("D3 table card 304 P / 252 L, arrows progress row",
        swipe.includes("height:304px") &&
        swipe.includes("height:252px") &&
        swipe.includes("p3d-table-selected"));
    check("D4 venue Next mouse fix kept (buttons own click)",
        screens.includes('closest?.("button")'));
    check("D5 swipe hint + dots + sr status kept",
        screens.includes('"Swipe to change venue"') &&
        screens.includes("vs-sr"));
}

// E. Spin / Goals / Practice geometry, honesty kept.
{
    const shared = read("../missingPages223Shared.js");
    const lazy = read("../MissingPages223Lazy.js");
    check("E1 spin title 30, wheel 232, headline 26",
        shared.includes("mp-grid--spin") &&
        shared.includes("width:232px;height:232px") &&
        shared.includes(".mp-spin-headline{font-size:26px}"));
    check("E2 spin SOON kept, no invented odds/free spin",
        lazy.includes("Spin coming soon") &&
        lazy.includes("NOT LIVE YET") &&
        !lazy.includes("1 FREE SPIN"));
    check("E3 practice levels 62 P / 50 L, start 56/48",
        shared.includes(".mp-level{min-height:62px") &&
        shared.includes(".mp-level{min-height:50px") &&
        shared.includes(".mp-practice-start{min-height:56px"));
    check("E4 MODEL labelling kept in practice hero",
        lazy.includes('PRACTICE_CAPTION'));
    const goals = read("../missingScreensShared.js");
    const goalsLazy = read("../MissingScreensLazy.js");
    check("E5 goals day circles 34px, title 30",
        goals.includes("width:34px;height:34px") &&
        goals.includes("border-radius:50%") &&
        goals.includes(".ms-screen-goals .ms-title{font-size:30px"));
    check("E6 shield SOON kept, no reward labels invented",
        goalsLazy.includes("Streak shield · SOON") &&
        goalsLazy.includes("carry no promised reward"));
}

// F. Home + auth micro-deltas, deliberate fields kept.
{
    const home = read("../HomeView.js");
    check("F1 home hero 23.6u, entry amount 2u, sub 17u",
        home.includes("height:calc(var(--u)*23.6)") &&
        home.includes("font-size:calc(var(--u)*2);color:#F7D250") &&
        home.includes("max-width:calc(var(--u)*17)"));
    const login = read("../LoginView.js");
    check("F2 sign-in CTA design gap, register social 15px",
        login.includes("margin-top: -5px") &&
        login.includes("font-size: 15px;\n}"));
    check("F3 repeat-password + invite fields kept",
        login.includes("Repeat password") &&
        login.includes("Invite code (optional)"));
    check("F4 Facebook SOON kept",
        login.includes("p3d-login__soon"));
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);

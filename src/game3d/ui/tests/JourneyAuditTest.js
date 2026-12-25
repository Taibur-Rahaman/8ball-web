import { readFile } from "node:fs/promises";

import ViewState, { VIEW } from "../ViewState.js";

// ============================================================
// FIXES FROM THE SIGN-IN-TO-PLAY-AGAIN WALK-THROUGH (2026-12-07)
// ============================================================
//
// A player's whole journey on staging, phone and desktop, turned up
// a handful of things that no existing test looked at:
//
//   A. the FINDING OPPONENT screen was invisible - .p3d-over is
//      opacity 0 without --show, and the searching overlay never got
//      it - so a searching player saw a bare table, and CANCEL was
//      unreachable behind the canvas;
//   B. the lobby footer showed the account's internal id, a UUID
//      styled as a gold balance pill, on desktops;
//   C. "Create an account" / "Sign in" were 23px tall tap targets;
//   D. the browser tab still said "8Ball Pro".

const quiet = { log: console.log };

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        quiet.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        quiet.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    quiet.log(`\n  -- ${t} --`);
}

const read = (rel) => readFile(new URL(rel, import.meta.url), "utf8");

async function run() {

    quiet.log("\nJourneyAuditTest\n");

    const main = await read("../../main3d.js");
    const theme = await read("../arenaTheme.js");
    const hud = await read("../GameplayHUD.js");

    // ========================================================
    section("A. the searching screen can be seen and cancelled");
    // ========================================================

    {
        const line = (main.match(/searchingEl\.className\s*=\s*"([^"]*)"/) || [])[1] || "";

        check("A1 the overlay is built shown (p3d-over--show)",
            line.split(/\s+/).includes("p3d-over--show"), line);

        // Why A1 matters: both stylesheets hide .p3d-over without it.
        check("A2 the theme hides a .p3d-over that lacks --show",
            /\.p3d-over\s*\{[^}]*opacity:\s*0[^}]*pointer-events:\s*none/.test(theme) &&
            /\.p3d-over--show\s*\{\s*opacity:\s*1;\s*pointer-events:\s*auto/.test(theme));

        check("A3 and so does the HUD",
            /\.p3d-over\s*\{[^}]*opacity:\s*0;[^}]*pointer-events:\s*none/.test(hud));

        // Shown permanently, it is still hidden whenever another view
        // is current: ViewState uses display.
        const el = { style: { display: "" } };
        const lobby = { style: { display: "" } };
        const vs = new ViewState();
        vs.register(VIEW.SEARCHING, el);
        vs.register(VIEW.LOBBY, lobby);

        vs.show(VIEW.LOBBY);
        check("A4 off screen in the lobby", el.style.display === "none");

        vs.show(VIEW.SEARCHING);
        check("A5 on screen while searching",
            el.style.display === "" && lobby.style.display === "none");

        // Paired with a player who already closed the app, the table
        // never opens: CANCEL has to come back.
        const ms = Number((main.match(/const FOUND_STALL_MS = (\d+);/) || [])[1]);
        const setFound = main.slice(main.indexOf("setFound(found) {"),
            main.indexOf("protoMatchmaking.onCancel"));

        check("A6 OPPONENT FOUND gives CANCEL back after a short stall",
            ms >= 5000 && ms <= 30000 &&
            /if \(found === true\) \{\s*foundStallTimer = setTimeout\(/.test(setFound) &&
            /protoMatchmaking\.cancelButton\.disabled = false;/.test(setFound), `FOUND_STALL_MS=${ms}`);

        check("A7 and a new search or a start clears that timer",
            /clearTimeout\(foundStallTimer\);/.test(setFound));
    }

    // ========================================================
    section("B. no internal id in the lobby");
    // ========================================================

    {
        // A rule outside any @media block, so it holds on desktops
        // too. The theme's source with its ${...} values blanked
        // (their braces are not CSS), then every @media block cut
        // out by counting braces. Read as text rather than imported,
        // so this needs nothing the theme itself imports.
        const css = theme.replace(/\$\{[^}]*\}/g, "X");
        let outside = "";
        for (let i = 0; i < css.length; i += 1) {
            if (css.startsWith("@media", i)) {
                let depth = 0;
                for (; i < css.length; i += 1) {
                    if (css[i] === "{") depth += 1;
                    if (css[i] === "}") { depth -= 1; if (depth === 0) break; }
                }
                continue;
            }
            outside += css[i];
        }

        check("B1 the lobby footer is hidden at every size",
            /\.p3d-lobby__footer\s*\{\s*display:\s*none;\s*\}/.test(outside));
    }

    // ========================================================
    section("C. text buttons are big enough to tap");
    // ========================================================

    {
        const rule = (theme.match(/\.p3d-login__link::after,[^{]*\{([^}]*)\}/) || [])[1] || "";
        const inset = (rule.match(/inset:\s*-(\d+)px/) || [])[1];

        check("C1 the sign-up / sign-in link takes taps 12px above and below",
            Number(inset) >= 11, rule.trim());

        check("C2 FRIENDS and + ADD get the same",
            /\.p3d-lobby__friends-title::after/.test(theme) &&
            /\.p3d-lobby__friends-add::after/.test(theme));
    }

    // ========================================================
    section("D. the name in the browser tab");
    // ========================================================

    {
        const html = await read("../../../../index.html");

        check("D1 the tab says 8BALLX with honest demo label "
            + "while money is OFF (Step410)",
            /<title>8BALLX - 1v1 8-ball pool \(demo\)<\/title>/.test(html),
            (html.match(/<title>[^<]*<\/title>/) || [""])[0]);
    }

    quiet.log(`\n  ${passed} passed, ${failed} failed`);

    process.exit(failed > 0 ? 1 : 0);

}

run().catch((error) => {
    console.error(error);
    process.exit(1);
});

import GameRules from "../../game/GameRules.js";
import { GROUP } from "../../game/GameState.js";
import { buildHudModel } from "../HudModel.js";

let passed = 0;
let failed = 0;

function check(name, condition) {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.error(`  FAIL  ${name}`);
    }
}

console.log("\nMOBILE GAMEPLAY HUD\n");

const rules = new GameRules();
rules.players[0].name = "javed";
rules.players[1].name = "opponent";
rules.players[0].group = GROUP.SOLIDS;
rules.players[1].group = GROUP.STRIPES;
rules.openTable = false;
rules.pottedBalls = [1, 9, 10, 15];

let model = buildHudModel(rules);

check("M1 player 1 keeps SOLIDS", model.player1Group === GROUP.SOLIDS && model.player1GroupLabel === "SOLIDS");
check("M2 player 2 keeps STRIPES", model.player2Group === GROUP.STRIPES && model.player2GroupLabel === "STRIPES");
check("M3 player 1 ball list is 1-7", JSON.stringify(model.player1BallNumbers) === JSON.stringify([1,2,3,4,5,6,7]));
check("M4 player 2 ball list is 9-15", JSON.stringify(model.player2BallNumbers) === JSON.stringify([9,10,11,12,13,14,15]));
check("M5 potted balls are preserved", JSON.stringify(model.pottedBalls) === JSON.stringify([1,9,10,15]));
check("M6 player 1 has six remaining", model.player1Remaining === 6);
check("M7 player 2 has four remaining", model.player2Remaining === 4);
check("M8 both 8-balls remain locked", model.player1EightAvailable === false && model.player2EightAvailable === false);

rules.pottedBalls = [1,2,3,4,5,6,7,9,10,11,12,13,14,15];
model = buildHudModel(rules);

check("M9 player 1 reaches zero remaining", model.player1Remaining === 0);
check("M10 player 2 reaches zero remaining", model.player2Remaining === 0);
check("M11 both 8-balls unlock after clearance", model.player1EightAvailable === true && model.player2EightAvailable === true);

// ============================================================
// THE IN-MATCH TOURNAMENT BUTTON (G5)
// ============================================================
//
// Everything above is the ball-panel MODEL, which is pure and
// needs no DOM. The tournament button is markup and CSS, so it is
// checked against the HUD source instead - the existing scope is
// untouched, this is added beside it.
//
// The button sits over a live real-money game on a phone, which
// is the worst place in the product for a mis-tap: the cost of
// hitting the wrong thing is a shot, and possibly a match.

{
    const { readFile } = await import("node:fs/promises");

    const hud = await readFile(
        new URL("../GameplayHUD.js", import.meta.url), "utf8");

    check("M12 the tournament button exists",
        /p3d-hud__tournament/.test(hud));

    check("M13 it is a 44px target at any width",
        /\.p3d-hud__tournament \{[\s\S]{0,220}min-height: 44px/
            .test(hud) &&
        /\.p3d-hud__tournament \{[\s\S]{0,220}min-width: 44px/
            .test(hud));

    check("M14 and stays 44px at the mobile breakpoint",
        /@media \(max-width: 720px\) \{[\s\S]{0,400}\.p3d-hud__tournament \{[\s\S]{0,200}min-height: 44px/
            .test(hud));

    check("M15 it is hidden until a bracket match starts",
        /this\.tournamentBtn\.style\.display = "none"/.test(hud),
        "a 1v1 phone HUD gains nothing");

    check("M16 it does not sit on top of the mobile ball panel",
        /\.p3d-hud__tournament \{[\s\S]{0,220}top: var\(--pad\)/
            .test(hud) &&
        /\.p3d-mobile-balls \{[\s\S]{0,80}display: none/.test(hud),
        "the button is top-anchored; the panel is not");

    check("M17 the HUD root still ignores pointers",
        /\.p3d-hud \{[\s\S]{0,300}pointer-events: none/.test(hud),
        "a tap that misses the button reaches the table");

    check("M18 the button readies no match",
        !/readyPaidMatch|enterMatch/.test(hud),
        "it asks for a screen, not a game");
}

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);

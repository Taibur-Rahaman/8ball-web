// The shot clock's last five seconds are heard (2026-12-08): one
// tick a second, on the player's own clock only, through the game's
// sound engine so the mute button rules it.

import { readFileSync } from "node:fs";
import SoundEngine from "../../audio/SoundEngine.js";

const hud = readFileSync(new URL("../GameplayHUD.js", import.meta.url), "utf8");
const main = readFileSync(new URL("../../main3d.js", import.meta.url), "utf8");
const { CLOCK_TICK_FROM } = await import("../GameplayHUD.js").catch(() => ({ CLOCK_TICK_FROM: null }));

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else { failed += 1; console.log("  FAIL", label, detail ? `- ${detail}` : ""); }
}

console.log("A. when it ticks");
check("A1 from five seconds left", (CLOCK_TICK_FROM === null ? /export const CLOCK_TICK_FROM = 5;/.test(hud) : CLOCK_TICK_FROM === 5));
const block = hud.slice(hud.indexOf("THE LAST FIVE SECONDS ARE HEARD"), hud.indexOf("this._set(\"turnclock\""));
check("A2 only on the local player's own clock, never after the game is over",
    /model\.localIsCurrent === true/.test(block) && /!model\.gameOver/.test(block));
check("A3 never at zero and never above five", /seconds >= 1 && seconds <= CLOCK_TICK_FROM/.test(block));
check("A4 once per second, not once per frame", /if \(ticking && this\._lastTick !== seconds\)/.test(block) && /this\._lastTick = seconds;/.test(block));
check("A5 a new turn starts the count afresh", /else if \(!ticking\) \{\s*this\._lastTick = null;/.test(block));
check("A6 a failing sound cannot break the HUD", /try \{\s*this\.onClockTick\(seconds\);\s*\} catch/.test(block));

// the same logic, run: a clock counting down for me, then for the other player
{
    const fired = [];
    const view = { _lastTick: null, onClockTick: (s) => fired.push(s) };
    const step = new Function("model", "CLOCK_TICK_FROM", `
        const seconds = model.turnSecondsLeft;
        const running = model.turnPhase !== null && typeof seconds === "number";
        ${block.slice(block.indexOf("const ticking"))}
    `);
    const run = (m) => step.call(view, m, 5);
    for (const s of [8, 7, 6, 5, 5, 5, 4, 3, 3, 2, 1, 0]) { run({ turnSecondsLeft: s, turnPhase: "NORMAL_TURN", localIsCurrent: true, gameOver: false }); }
    check("A7 run: 5 4 3 2 1, each once", fired.join(",") === "5,4,3,2,1", fired.join(","));
    fired.length = 0;
    for (const s of [5, 4, 3]) { run({ turnSecondsLeft: s, turnPhase: "NORMAL_TURN", localIsCurrent: false, gameOver: false }); }
    check("A8 run: silent on the other player's clock", fired.length === 0);
    for (const s of [4, 3]) { run({ turnSecondsLeft: s, turnPhase: "NORMAL_TURN", localIsCurrent: true, gameOver: true }); }
    check("A9 run: silent once the game is over", fired.length === 0);
    run({ turnSecondsLeft: null, turnPhase: null, localIsCurrent: true, gameOver: false });
    run({ turnSecondsLeft: 4, turnPhase: "NORMAL_TURN", localIsCurrent: true, gameOver: false });
    check("A10 run: it ticks again on a later turn", fired.join(",") === "4");
}

console.log("B. the sound");
{
    const calls = [];
    const fake = { muted: false, ctx: { state: "running", currentTime: 3 }, _starts: [], random: () => 0.5,
        _tone: (t, o) => calls.push(["tone", t, o]), _noiseHit: (t, o) => calls.push(["noise", t, o]) };
    fake._start = SoundEngine.prototype._start.bind(fake);
    check("B1 a tick is one short tone and a click", SoundEngine.prototype.tick.call(fake, 5) === true && calls.length === 2 && calls[0][2].decay <= 0.05);
    const early = calls[0][2].freq;
    calls.length = 0;
    SoundEngine.prototype.tick.call(fake, 1);
    check("B2 the last two are higher and a little louder", calls[0][2].freq > early && calls[0][2].gain <= 0.2);
    calls.length = 0; fake.muted = true;
    check("B3 silent when muted", SoundEngine.prototype.tick.call(fake, 3) === false && calls.length === 0);
}
// Step420B: clock-tick preference gates the ticks (default
// ON); still the game's own sound engine, no new timer.
check("B4 the app plays it through the game's sound engine", /gameplay\.hud\.onClockTick = \(seconds\) => \{[\s\S]{0,300}effectivePreferences\.clockTick !==\s*\n?\s*false\)\) \{\s*gameSound\.tick\(seconds\);/.test(main));
// RE-BASELINED 2026-12-15 (Wave 3, section 2): main3d now
// holds exactly one interval - the presentation-switch
// recheck (presentationTimer, 250 ms, only while a switch
// is deferred). The clock tick still adds no timer of its
// own; any second interval fails here.
// RE-BASELINED 2026-12-20 (missing screens): second
// interval is the ball-in-hand overlay poll, not clock.
// Step420A (Sir: venues counts/refresh): third interval is
// the 20s venues-activity refresh, stopped on leaving
// Venues; the clock tick still adds none of its own.
check("B5 no timer was added for it",
    (main.match(/setInterval/g) || []).length === 3 &&
    /presentationTimer = setInterval/.test(main) &&
    /bihTimer = setInterval/.test(main) &&
    /venuesActivityTimer = setInterval\(\s*\n?\s*refreshVenuesActivity, 20_000\)/.test(main));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

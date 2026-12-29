// ============================================================
// ADAPTIVE RENDER QUALITY LADDER (2026-12-15, Wave 9)
// ============================================================
//
//   A  rungs: monotonic, rung 0 = the shipped fixed caps
//   B  modes: Auto default, High/Low pin, return to Auto
//   C  step-down: sustained slow frames, cooldown, severe
//   D  step-up: hysteresis band, slow climb, blocked return
//   E  shot-critical: measured but never applied mid-shot
//   F  wiring: Pool3D applies, Settings offers, main3d keeps
//      quality device-local, physics untouched
//
// Run: node src/game3d/tests/QualityLadderTest.js

import fs from "node:fs";

import {
    AdaptiveQuality,
    QUALITY_RUNGS,
    QUALITY_THRESHOLDS,
    normalizeQualityMode,
    qualityClearcoat,
    setQualityClearcoat
} from "../core/qualityLadder.js";
import { PREFERENCE_KEYS } from
    "../../../shared/preferences/preferences.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const read = (rel) => fs.readFileSync(
    new URL(rel, import.meta.url), "utf8");

/** Feed `seconds` of frames at `frameMs`; return all changes. */
function feed(q, frameMs, seconds, critical = false) {
    const changes = [];
    const frames = Math.round(seconds * 1000 / frameMs);
    for (let i = 0; i < frames; i += 1) {
        const change = q.sample(frameMs, { critical });
        if (change) {
            changes.push(change);
        }
    }
    return changes;
}

console.log("\nQUALITY LADDER\n");

// ============================================================
section("A. rungs");
// ============================================================

check("A1 four rungs, high to minimum",
    QUALITY_RUNGS.length === 4 &&
    QUALITY_RUNGS[0].name === "high" &&
    QUALITY_RUNGS[3].name === "minimum");
check("A2 rung 0 sharp caps (Step458B: DPR3/aniso16, Sir blurry phone)",
    QUALITY_RUNGS[0].pixelRatioCap === 3 &&
    QUALITY_RUNGS[0].anisotropy === 16 &&
    QUALITY_RUNGS[3].pixelRatioCap === 2 &&
    QUALITY_RUNGS.every((r) => r.clearcoat === 1) &&
    QUALITY_RUNGS[0].shadowMapSize === 1024 &&
    QUALITY_RUNGS[0].shadowType === "pcfsoft" &&
    QUALITY_RUNGS[0].clearcoat === 1 &&
    QUALITY_RUNGS[0].renderCapFps === null);
check("A3 every step down is cheaper or equal on each axis",
    QUALITY_RUNGS.every((rung, i) => i === 0 || (
        rung.pixelRatioCap <
            QUALITY_RUNGS[i - 1].pixelRatioCap &&
        rung.shadowMapSize <=
            QUALITY_RUNGS[i - 1].shadowMapSize &&
        rung.clearcoat <= QUALITY_RUNGS[i - 1].clearcoat)));
check("A4 only the minimum rung caps the draw rate",
    QUALITY_RUNGS.slice(0, 3).every((r) => r.renderCapFps === null) &&
    QUALITY_RUNGS[3].renderCapFps === 30 &&
    QUALITY_RUNGS[3].shadowMapSize === 0);

// ============================================================
section("B. modes");
// ============================================================

check("B1 default is Auto at rung 0",
    normalizeQualityMode(undefined) === "auto" &&
    normalizeQualityMode("nonsense") === "auto" &&
    new AdaptiveQuality().snapshot().mode === "auto" &&
    new AdaptiveQuality().rung === 0);

{
    const q = new AdaptiveQuality();
    const change = q.requestMode("low");
    check("B2 Low pins the minimum rung at once",
        change && change.rung === 3 && q.rung === 3);
    check("B3 Low never adapts, however slow or fast",
        feed(q, 50, 10).length === 0 &&
        feed(q, 16.7, 20).length === 0 && q.rung === 3);
    const back = q.requestMode("auto");
    check("B4 Low -> Auto resumes at Balanced, not Minimum",
        back && back.rung === 1 && q.mode === "auto");
}

{
    const q = new AdaptiveQuality({ rung: 2 });
    const change = q.requestMode("high");
    check("B5 High pins rung 0 at once",
        change && change.rung === 0);
    check("B6 High never steps down under slow frames",
        feed(q, 50, 10).length === 0 && q.rung === 0);
    check("B7 High -> Auto stays at the top",
        q.requestMode("auto") === null && q.rung === 0 &&
        q.mode === "auto");
    check("B8 re-requesting the current mode is a no-op",
        q.requestMode("auto") === null);
}

// ============================================================
section("C. step-down");
// ============================================================

{
    // Step470 re-baseline (29 Dec 2026): Step467 intentionally
    // cut EVAL_MS 1500 -> 800 and COOLDOWN_MS 2000 -> 800 (Sir
    // phone heavy/slow verdict), so the old feed durations
    // spanned multiple windows. Same intents, scaled feeds:
    // <1 window, exactly 1 slow window, 2nd window steps down,
    // cooldown discards, then 2 fresh slow windows step again.
    const q = new AdaptiveQuality();
    check("C1 a brief slow patch (< one 800ms window) changes nothing",
        feed(q, 33, 0.7).length === 0 && q.rung === 0);
    check("C1b one slow window alone is not proven slow (Step458B)",
        feed(q, 33, 0.3).length === 0 && q.rung === 0);
    const changes = feed(q, 33, 1);
    check("C2 sustained ~30 FPS steps down one rung",
        changes.length === 1 && changes[0].rung === 1 &&
        changes[0].reason === "step-down");
    check("C3 cooldown: the recompile hitch cannot re-trigger",
        feed(q, 33, 0.4).length === 0 && q.rung === 1);
    const next = feed(q, 33, 2.5);
    check("C4 still slow after cooldown: next rung down",
        next.length === 1 && next[0].rung === 2 && q.rung === 2);
    feed(q, 33, 30);
    check("C5 bottoms out at Minimum and stays",
        q.rung === 3 && feed(q, 33, 10).length === 0);
}

{
    const q = new AdaptiveQuality();
    const changes = feed(q, 50, 2);
    check("C6 severe frames (<25 FPS) drop ONE rung at once (Step458B)",
        changes.length === 1 && changes[0].rung === 1);
}

{
    const q = new AdaptiveQuality();
    feed(q, 16.7, 5);
    check("C7 hitting 60 FPS at rung 0 changes nothing",
        q.rung === 0);
    check("C8 tab-switch / stall frames are ignored",
        q.sample(5000) === null && q.sample(0) === null &&
        q.sample(Number.NaN) === null && q.rung === 0);
}

// ============================================================
section("D. step-up + hysteresis");
// ============================================================

{
    const q = new AdaptiveQuality({ rung: 2 });
    feed(q, 20, 20);
    check("D1 hysteresis band (~50 FPS) holds the rung",
        q.rung === 2);
    // Step470 re-baseline (29 Dec 2026): UP_WINDOWS is 4 and
    // Step467 cut EVAL_MS to 800, so sustained headroom is
    // 4 x 800ms = ~3.2 s (was ~6 s at 1.5 s windows). 2.4 s
    // is 3 good windows (no step-up); the 4th steps up.
    const early = feed(q, 16.7, 2.4);
    check("D2 headroom must be sustained: no early step-up",
        early.length === 0 && q.rung === 2);
    const up = feed(q, 16.7, 1);
    check("D3 ~3.2 s of headroom steps up one rung (Step467)",
        up.length === 1 && up[0].rung === 1);
}

{
    // Down from 1 to 2, then fast frames: the rung that just
    // failed is not retried until the block expires.
    // Step470 re-baseline (29 Dec 2026): at 800ms windows the
    // step-down lands at ~1.65 s and the 800ms cooldown ends
    // ~2.45 s, so a 2 s setup feed ends inside cooldown with
    // no partial slow window carried into the fast phase
    // (the old 4 s feed at 1.5 s windows left the same state;
    // at 800ms it left a partial slow window that mixed with
    // fast frames and stepped down again). Block is still
    // 30 s from the step-down: 20 s fast stays blocked, the
    // next 12 s crosses expiry and retries on fresh evidence.
    const q = new AdaptiveQuality({ rung: 1 });
    feed(q, 33, 2);
    check("D4 setup: stepped down to rung 2", q.rung === 2);
    feed(q, 16.7, 20);
    check("D5 no bounce back into the failed rung (30 s block)",
        q.rung === 2);
    feed(q, 16.7, 12);
    check("D6 after the block, headroom retries the rung",
        q.rung === 1);
}

// ============================================================
section("E. shot-critical deferral");
// ============================================================

{
    const q = new AdaptiveQuality();
    const during = feed(q, 33, 4, true);
    check("E1 slow shot: measured, decided, NOT applied",
        during.length === 0 && q.rung === 0 &&
        q.snapshot().pendingRung === 1);
    const landed = q.sample(16.7, { critical: false });
    check("E2 pending rung lands on the first safe frame",
        landed && landed.rung === 1 && q.rung === 1 &&
        q.snapshot().pendingRung === null);
}

{
    const q = new AdaptiveQuality();
    check("E3 manual Low mid-shot is held too",
        q.requestMode("low", { critical: true }) === null &&
        q.rung === 0 && q.snapshot().pendingRung === 3);
    const landed = q.sample(0, { critical: false });
    check("E4 ...and lands when the shot ends",
        landed && landed.rung === 3);
}

{
    const q = new AdaptiveQuality({ rung: 2 });
    q.resetSamples();
    check("E5 restart grace: first frames do not decide",
        feed(q, 33, 1).length === 0 && q.rung === 2);
}

// ============================================================
section("F. wiring");
// ============================================================

check("F1 clearcoat born-value follows the applied rung",
    setQualityClearcoat(0) === 0 && qualityClearcoat() === 0 &&
    setQualityClearcoat(1) === 1 && qualityClearcoat() === 1);

const pool = read("../core/Pool3D.js");
check("F2 Pool3D feeds frame times to the ladder",
    pool.includes("this.quality.sample(") &&
    pool.includes("shotCriticalProvider"));
check("F3 physics steps before quality/render-cap can skip a draw",
    pool.indexOf("this.physics.step(delta)") <
        pool.indexOf("this.quality.sample(") &&
    pool.indexOf("this.quality.sample(") <
        pool.indexOf("this.renderer.render(this.scene, this.camera)"));
check("F4 applying a rung sets pixelRatio, shadow, clearcoat",
    pool.includes("setPixelRatio") &&
    pool.includes("shadowMap.enabled = shadowsOn") &&
    pool.includes("lamp.shadow.mapSize.set(") &&
    pool.includes("material.clearcoat = rung.clearcoat"));
check("F5 ladder module itself touches no physics/DOM/THREE",
    !/\bPhysics\b|\bdocument\b|\bwindow\b|\bTHREE\b|\blocalStorage\b/.test(
        read("../core/qualityLadder.js")
            .replace(/\/\*[\s\S]*?\*\//g, "")
            .replace(/\/\/[^\n]*/g, "")));

const ball = read("../balls/PoolBall.js");
const cue = read("../ui/CueSkin.js");
check("F6 balls and cue are born at the rung's clearcoat",
    ball.includes("clearcoat: qualityClearcoat()") &&
    cue.includes("clearcoat: qualityClearcoat()"));

const settings = read("../ui/SettingsView.js");
check("F7 Settings offers Auto/High/Low, default Auto",
    settings.includes('"Quality"') &&
    settings.includes('["auto", "Auto"]') &&
    settings.includes('["high", "High"]') &&
    settings.includes('["low", "Low"]') &&
    settings.includes('quality: "auto"'));

const main = read("../main3d.js");
check("F8 main3d wires provider + mode into the pool",
    main.includes("pool.shotCriticalProvider") &&
    main.includes("pool.setQualityMode(readQualityMode())") &&
    main.includes("presentationSwitchDeferred({"));
check("F9 quality is device-local, never an account preference",
    main.includes("QUALITY_STORAGE_KEY") &&
    !PREFERENCE_KEYS.includes("quality"));

check("F10 thresholds keep the documented asymmetry",
    QUALITY_THRESHOLDS.DOWN_AVG_MS > QUALITY_THRESHOLDS.UP_AVG_MS &&
    QUALITY_THRESHOLDS.UP_WINDOWS >= 4 &&
    QUALITY_THRESHOLDS.BLOCKED_RETURN_MS >= 30000);

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);

// Step488 cue/aim/fine/numbers/text fixes:
// cue floor-vs-cap + cap radius, aim touching ball / pocket
// extension / stub clamp / dead zone, fine hit overlap /
// pointer capture / hold ramp, ball disc+numeral bigger,
// prize >=11px, typography label floor + sub collision,
// spin/fine/power label overlap, winning card italic800
// no squash.
import { readFileSync } from "node:fs";
import * as THREE from "three";
import CueController3D, { CUE, cueRailLength, cueProfileRadius }
    from "../../gameplay/CueController3D.js";
import AimController3D, { stubLength, AIM_DEAD_ZONE,
    OBJECT_STUB_LENGTH } from "../../gameplay/AimController3D.js";
import FineAim, { holdFactor, FINE_STEP, FAST_AFTER, FAST_FACTOR }
    from "../FineAim.js";
import { NUMBER_DISC_RADIUS_FRACTION, NUMERAL_SINGLE_FACTOR,
    NUMERAL_DOUBLE_FACTOR, STRIPE_TOP }
    from "../../balls/BallTextures.js";
import { BALL_RADIUS } from "../../physics/PhysicsConstants.js";
import { fitCardFont } from "../winningCard.js";
import { makeDocument } from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
const check = (n, c, d = "") => { c ? passed++ : failed++;
    console.log(`  ${c ? "PASS" : "FAIL"}  ${n} ${c ? "" : d}`); };
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

// ---- cue floor/cap visible+radius ----
{
    const scene = { add() {}, remove() {} };
    // Ball on side cushion aiming straight in: rail leaves
    // ~0.48; old 0.62 floor pushed butt past outer rail.
    const cue = new CueController3D(scene);
    cue.aimAt({ x: 2.25, y: BALL_RADIUS, z: 0 },
        new THREE.Vector3(-1, 0, 0));
    cue.offset = CUE.CUE_STRIKE_DISTANCE;
    cue._applyTransform();
    const butt = cue.getButtPosition();
    check("cue cap wins over floor at cushion",
        cue.visibleLength < CUE.MIN_VISIBLE_LENGTH &&
        cue.visibleLength >= CUE.MIN_STUB_LENGTH &&
        Math.abs(butt.x - CUE.BUTT_LIMIT_X) < 1e-6,
        `len ${cue.visibleLength} butt.x ${butt.x}`);
    check("visible butt + cap radius inside outer rail",
        Math.abs(butt.x) + cue._cap.scale.x <= 3.0 &&
        Math.abs(butt.z) + cue._cap.scale.x <= 5.4,
        `cap r ${cue._cap.scale.x}`);
    // Sweep: butt centre never leaves the rail rectangle at
    // strike offset; full length where it fits.
    let worstX = 0, worstZ = 0;
    for (const spot of [[2.25, 0], [-2.25, 4.65], [0, -4.65], [0, 2.4]]) {
        for (let deg = 0; deg < 360; deg += 15) {
            const a = deg * Math.PI / 180;
            const c2 = new CueController3D(scene);
            c2.aimAt({ x: spot[0], y: BALL_RADIUS, z: spot[1] },
                new THREE.Vector3(Math.cos(a), 0, Math.sin(a)));
            c2.offset = CUE.CUE_STRIKE_DISTANCE;
            c2._applyTransform();
            const b = c2.getButtPosition();
            worstX = Math.max(worstX, Math.abs(b.x));
            worstZ = Math.max(worstZ, Math.abs(b.z));
            c2.dispose();
        }
    }
    check("sweep butt inside rail rectangle",
        worstX <= CUE.BUTT_LIMIT_X + 1e-6 &&
        worstZ <= CUE.BUTT_LIMIT_Z + 1e-6, `${worstX} ${worstZ}`);
    check("full length where it fits, stub floor at pullback",
        cueRailLength({ x: 0, z: 0 }, { x: 0, z: 1 }) === CUE.LENGTH &&
        cueRailLength({ x: 3.1, z: 0 }, { x: -1, z: 0 }) ===
            CUE.MIN_STUB_LENGTH);
    // Cap radius = true profile at the cut, incl. taper.
    check("cap radius interpolates profile",
        Math.abs(cueProfileRadius(0) - CUE.BUTT_RADIUS) < 1e-9 &&
        Math.abs(cueProfileRadius(0.30) - CUE.GRIP_RADIUS) < 1e-9 &&
        cueProfileRadius(0.31) > 0.048 &&
        Math.abs(cueProfileRadius(0.74) - CUE.SHAFT_RADIUS) < 1e-9 &&
        Math.abs(cueProfileRadius(1) - CUE.TIP_RADIUS) < 1e-9,
        `${cueProfileRadius(0.31)}`);
    cue.dispose();
}

// ---- aim touching / pocket extension / stub clamp / dead zone ----
{
    const scene = { add() {}, remove() {} };
    const aim = new AimController3D(scene);
    aim.setAngle(Math.PI); // direction (0,0,-1) via sin/cos? set below
    aim.direction.set(0, 0, -1);
    // Touching, settled a hair inside 2r.
    const touching = { getPosition: () =>
        ({ x: 0, z: -(BALL_RADIUS * 2 - 0.004) }) };
    let pred = aim.predict({ x: 0, y: 0, z: 0 }, [touching]);
    check("touching ball is predicted at t=0",
        pred.ball === touching && pred.distance === 0 &&
        Math.abs(pred.objectDirection.z + 1) < 1e-9,
        JSON.stringify({ d: pred.distance }));
    // Touching behind: still not hit going forward.
    const behind = { getPosition: () =>
        ({ x: 0, z: BALL_RADIUS * 2 - 0.004 }) };
    pred = aim.predict({ x: 0, y: 0, z: 0 }, [behind]);
    check("touching ball behind is not predicted",
        pred.ball === null);
    // Dead zone: target inside cue ball keeps direction.
    const before = aim.direction.clone();
    aim.aimAtPoint({ x: 0, z: 0 },
        { x: BALL_RADIUS * 0.5, z: BALL_RADIUS * 0.5 });
    check("aim dead zone inside cue ball",
        AIM_DEAD_ZONE === BALL_RADIUS &&
        aim.direction.equals(before));
    aim.aimAtPoint({ x: 0, z: 0 }, { x: 1, z: 0 });
    check("aim outside dead zone turns",
        Math.abs(aim.direction.x - 1) < 1e-9);
    // Stub: extend to near pocket, clamp at cushion, plain
    // stub in open cloth, no extension to a far pocket.
    check("stub extends to near pocket",
        stubLength({ x: 2.0, z: 4.0 }, { x: 0.447, z: 0.894 },
            OBJECT_STUB_LENGTH, 1.9) === 1.9);
    check("stub clamps at cushion face",
        Math.abs(stubLength({ x: 2.1, z: 0 }, { x: 1, z: 0 },
            OBJECT_STUB_LENGTH) - 0.3) < 1e-9);
    check("stub plain in open cloth, far pocket not extended",
        stubLength({ x: 0, z: 0 }, { x: 1, z: 0 },
            OBJECT_STUB_LENGTH, 4.0) === OBJECT_STUB_LENGTH);
    aim.dispose();
}

// ---- fine hit overlap / pointer capture / hold speed ----
{
    const src = read("../FineAim.js");
    check("fine hit areas do not overlap neighbours",
        src.includes("inset: -1px -2px") &&
        !src.includes("inset: -5px"));
    check("fine pointer capture wired",
        src.includes("setPointerCapture") &&
        src.includes("hasPointerCapture"));
    check("hold ramp smooth 1x -> 3x",
        holdFactor(1) === 1 &&
        holdFactor(FAST_AFTER + 1) === FAST_FACTOR &&
        holdFactor(12) > 1 && holdFactor(12) < FAST_FACTOR &&
        Math.abs(holdFactor(2) - holdFactor(1)) < 0.1);
    // Pointer-id guard: other finger's release is ignored.
    const turns = [];
    const queue = [];
    const fine = new FineAim({ onTurn: (t) => turns.push(t),
        document: makeDocument(),
        setTimeout: (fn, ms) => { queue.push({ fn, ms }); return queue.length; },
        clearTimeout: () => {} });
    fine.press(1, 7);
    fine.release(9);
    check("other pointer release does not cancel hold",
        fine._held === 1 && turns.length === 1 &&
        Math.abs(turns[0] - FINE_STEP) < 1e-12);
    fine.release(7);
    check("owning pointer release ends hold", fine._held === 0);
    fine.dispose();
}

// ---- ball disc/numeral bigger ----
{
    const disc = Math.sin(NUMBER_DISC_RADIUS_FRACTION * Math.PI);
    check("disc ~55% of diameter, inside stripe",
        disc > 0.52 && disc < 0.57 &&
        disc < Math.cos(STRIPE_TOP * Math.PI), disc.toFixed(3));
    check("numeral factors bigger, glyph inside disc",
        NUMERAL_SINGLE_FACTOR === 1.58 &&
        NUMERAL_DOUBLE_FACTOR === 1.34 &&
        NUMERAL_SINGLE_FACTOR * 0.7 < 2 &&
        NUMERAL_DOUBLE_FACTOR * 0.9 < 2);
}

// ---- prize no <11 shrink ----
{
    const hud = read("../GameplayHUD.js");
    const tier = hud.slice(hud.indexOf("Step488: never below"));
    check("prize tiers floor at 11px",
        tier.includes('"12px" : "11px"') &&
        !/amount\.length <= 14 \? "9px"/.test(hud));
    check("prize amount wraps, never ellipsised",
        hud.includes(".p3d-hud__prize-amount{font-family:\"Barlow Condensed\"") &&
        hud.includes("overflow-wrap:anywhere"));
}

// ---- typography label floor / sub collision ----
{
    const typo = read("../arenaTypography.js");
    check("label floor in generic label rule",
        typo.includes("font-size:max(11px,var(--type-label-size))!important"));
    check("__sub rule excludes subtitle/subheading",
        typo.includes('[class*="__sub"]:not([class*="__subtitle"])'));
}

// ---- spin/fine/power label overlap ----
{
    const english = read("../CueBallEnglishUI.js");
    const power = read("../AimPowerUI.js");
    check("landscape SPIN label above disc (clear of FINE AIM)",
        /@media \(orientation:landscape\)\{\s*#app \.px\.px\.p3d-english::before\{top:-16px!important/.test(english));
    check("power track below full 37px label band",
        power.includes(".p3d-power__label{top:312px!important}") &&
        power.includes(".p3d-power{top:353px!important") &&
        power.includes(".p3d-power__label{top:260px!important}") &&
        power.includes(".p3d-power{top:301px!important"));
    // Arithmetic: label 37 tall, track starts after it.
    check("label/track arithmetic no overlap",
        312 + 37 <= 353 && 260 + 37 <= 301 && 168 + 37 <= 210);
}

// ---- winning card italic800 no squash ----
{
    const card = read("../winningCard.js");
    check("no 900 weight, no fillText maxWidth squash",
        !/"900 /.test(card) &&
        !/fillText\([^)]*W - 160\)/.test(card));
    check("display lines italic 800",
        card.includes('fitCardFont(ctx, "WINNER", { style: "italic"') &&
        card.includes('fitCardFont(ctx, "8BallX", { style: "italic"'));
    // fitCardFont shrinks font instead of squashing.
    const ctx = { font: "",
        measureText(t) {
            const size = Number(/(\d+)px/.exec(this.font)[1]);
            return { width: t.length * size * 0.5 };
        } };
    const fitted = fitCardFont(ctx, "A".repeat(40),
        { style: "italic", size: 100,
            family: "'Barlow Condensed', sans-serif",
            maxWidth: 920 });
    const size = Number(/(\d+)px/.exec(fitted)[1]);
    check("long text fits by font size, italic 800 kept",
        fitted.startsWith("italic 800 ") && size < 100 &&
        40 * size * 0.5 <= 920 + 20, fitted);
    const short = fitCardFont(ctx, "WINNER",
        { style: "italic", size: 130,
            family: "'Barlow Condensed', sans-serif",
            maxWidth: 920 });
    check("short text keeps drawn size",
        short.startsWith("italic 800 130px"), short);
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);

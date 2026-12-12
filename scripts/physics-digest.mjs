import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

// ============================================================
// PHYSICS VERIFICATION SCOPE
// ============================================================
//
//   node scripts/physics-digest.mjs            three digests
//   node scripts/physics-digest.mjs --json     machine readable
//   node scripts/physics-digest.mjs --files    list the text scope
//
// ---- WHY THIS FILE EXISTS ----
//
// The physics guard used to be one command:
//
//   find src/game3d/physics src/game3d/gameplay -name "*.js" \
//     | xargs sha256sum | sha256sum
//
// It was correct for a long time and then stopped being correct.
// CP269 added four lines of HUD plumbing to GameplayScene.js and
// that digest moved, which read as a physics regression and was
// not one.
//
// ---- WHY THE OBVIOUS FIX DOES NOT WORK ----
//
// The tempting fix is "exclude GameplayScene.js". That would be
// arbitrary unless the exclusion can be justified, so the import
// graph was traced instead. The result rules out every text-only
// scope:
//
//   server/game/ServerPoolSimulation.js
//       -> src/game3d/gameplay/GameplayScene.js
//
// The AUTHORITATIVE server simulation imports GameplayScene
// wholesale and runs it headlessly - deliberately, so that one
// strike implementation serves both sides and the server cannot
// silently disagree with the browser about what a draw shot does.
// GameplayScene is therefore genuinely inside the physics closure,
// not accidentally near it.
//
// And the closure does not stop there. Traced from
// PoolMatchState.js, ServerPoolSimulation.js and PhysicsWorld3D.js
// it reaches 38 modules including GameplayHUD.js, AimPowerUI.js,
// CueBallEnglishUI.js, PocketCallUI.js, HudModel.js,
// GameplayCamera.js and TableMaterials.js. A digest over the real
// closure would be BROADER than the one it replaced: every CSS
// string in the HUD would invalidate the physics guard.
//
// So a file-content digest cannot separate physics from
// presentation while GameplayScene remains one module. Splitting
// it is the real fix and is a refactor of the authoritative path -
// not something to attempt inside a visual checkpoint.
//
// ---- WHAT THIS DOES INSTEAD: TWO GUARDS, DIFFERENT KINDS ----
//
//   1. PHYSICS-TEXT   every physics module EXCEPT the one that
//                     mixes in presentation, with a self-check
//                     that the included set really is
//                     presentation-free
//
//   2. PHYSICS-SIM    the authoritative simulation actually run,
//                     over a fixed shot script, hashed on the
//                     ball state it produces
//
// The second is what covers GameplayScene. It does not care about
// comments, formatting, HUD markup, lighting or materials, and it
// cannot miss a change to a constant, a collider, the stepping
// loop, the rolling model or rest detection - because those change
// where the balls end up.
//
//   3. COLLIDER       the geometry contract PoolTable exports to
//                     PhysicsWorld3D, serialized exactly
//
// A UI edit moves none of the three. A physics edit moves at least
// one.

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");

const sha = (text) =>
    crypto.createHash("sha256").update(text).digest("hex");


// ============================================================
// 1. THE TEXT SCOPE
// ============================================================
//
// Derived by rule, not hand-listed: three directories, then one
// named exclusion that has to justify itself to the self-check
// below.

const TEXT_DIRS = Object.freeze([
    // Pure physics. Rapier world construction, colliders,
    // constants, the cloth contact model, the cue strike model.
    "src/game3d/physics",

    // The authoritative server side: shot validation and the
    // headless simulation wrapper.
    "server/game",

    // The gameplay modules that define physics behaviour -
    // rolling, rest detection, pocket capture, off-table
    // handling, the shot controller. Every one of these is
    // presentation-free, and the self-check proves it rather
    // than assuming it.
    "src/game3d/gameplay"
]);

/**
 * The one exclusion, and the reason it is allowed.
 *
 * GameplayScene.js owns the authoritative gameplay orchestration
 * AND the HUD render calls. It is the only module in the three
 * directories above that references the DOM or the ui/ package,
 * measured - not asserted - by `presentationRefs()` below.
 *
 * Its physics contribution is covered by PHYSICS-SIM, which runs
 * it. So excluding it from the TEXT digest loses nothing: a real
 * change to how it steps, strikes or settles moves the simulation
 * digest instead.
 */
const TEXT_EXCLUDE = Object.freeze([
    "src/game3d/gameplay/GameplayScene.js",

    // ---- FOUND BY THE SELF-CHECK, NOT BY GUESSWORK ----
    //
    // The first run of this script flagged InputController3D.js
    // for `addEventListener`, and the flag was right: it is the
    // browser input layer. It binds pointerdown/move/up, converts
    // screen pixels into a cloth-plane point through the camera,
    // and hands aim and power to callbacks. It computes no
    // physics, and the headless server simulation never drives a
    // shot through it - ServerPoolSimulation calls
    // gameplay.takeShotInstant(power) directly.
    //
    // It does export MIN_SHOT_POWER, which IS a real threshold,
    // so that constant is covered by PHYSICS-CONSTANTS below
    // rather than lost with the file.
    "src/game3d/gameplay/InputController3D.js"
]);

/** Anything that can only matter to a screen. */
const PRESENTATION = [
    /\bdocument\./,
    /\bclassList\b/,
    /ensureStyle/,
    /from\s+["'][^"']*\/ui\//,
    /appendChild/,
    /addEventListener/
];

function presentationRefs(source) {
    return PRESENTATION
        .filter((pattern) => pattern.test(source))
        .map((pattern) => String(pattern));
}

function textScopeFiles() {

    const files = [];

    for (const dir of TEXT_DIRS) {

        const abs = path.join(ROOT, dir);

        if (!fs.existsSync(abs)) {
            continue;
        }

        for (const name of fs.readdirSync(abs)) {

            if (!name.endsWith(".js")) {
                continue;
            }

            const rel = `${dir}/${name}`;

            if (TEXT_EXCLUDE.includes(rel)) {
                continue;
            }

            files.push(rel);

        }

    }

    // Sorted, so the digest does not depend on directory order.
    return files.sort();

}

function textDigest() {

    const files = textScopeFiles();
    const impure = [];

    // Per-file lines, then a digest of those - the same shape as
    // the command this replaces, so the value stays comparable in
    // kind even though the scope is narrower.
    const lines = files.map((rel) => {

        const source = fs.readFileSync(
            path.join(ROOT, rel), "utf8");

        const refs = presentationRefs(source);

        if (refs.length > 0) {
            impure.push({ file: rel, refs });
        }

        return `${sha(source)}  ${rel}`;

    });

    return {
        digest: sha(lines.join("\n") + "\n"),
        files,
        lines,
        // If this is ever non-empty the scope has rotted: a
        // presentation reference has appeared in a module the
        // digest claims is physics-only. That is a finding about
        // the ARCHITECTURE, and it is reported rather than
        // silently absorbed.
        impure
    };

}


// ============================================================
// 2. THE COLLIDER CONTRACT
// ============================================================
//
// PoolTable.js is a visual file that also exports the numbers
// PhysicsWorld3D builds every collider from, so it sits in
// neither scope cleanly. Serializing the exported values sidesteps
// the question: this digest moves if and only if a collider input
// moves, whatever file it lives in.

async function colliderDigest() {

    const table = await import(
        "../src/game3d/table/PoolTable.js");

    const round = (value) => typeof value === "number"
        ? Number(value.toFixed(12))
        : value;

    const deep = (value) =>
        JSON.parse(JSON.stringify(value, (k, v) => round(v)));

    const payload = {
        TABLE: deep(table.TABLE),
        FACING_MITRE: round(table.FACING_MITRE),

        // POCKET_MOUTH and SIDE_POCKET_EXTRA live in TABLE_VISUAL
        // but feed cushionSegments(), so they are physics inputs
        // despite the name. Included for exactly that reason.
        POCKET_MOUTH: round(table.TABLE_VISUAL.POCKET_MOUTH),
        SIDE_POCKET_EXTRA:
            round(table.TABLE_VISUAL.SIDE_POCKET_EXTRA),
        POCKET_MOUTH_RADIUS:
            round(table.TABLE_VISUAL.POCKET_MOUTH_RADIUS),

        pocketPositions: deep(table.pocketPositions()),
        cushionSegments: deep(table.cushionSegments()),
        cushionFacings: deep(table.cushionFacings()),
        pocketMouths: deep(table.pocketMouths())
    };

    const text = JSON.stringify(payload, null, 1);

    return { digest: sha(text), text, payload };

}


// ============================================================
// 2b. THE PHYSICS CONSTANTS
// ============================================================
//
// Constants are the one thing neither of the other digests
// reliably covers. A file digest would catch them, but the two
// files that hold the shot thresholds are excluded from the text
// scope for presentation reasons; and the scripted shots below all
// use powers well clear of the minimum, so moving MIN_SHOT_POWER
// would not move a single ball.
//
// So they are serialized by VALUE. Reading them through the module
// exports rather than re-listing the numbers here means this
// cannot drift from the source: a renamed export fails loudly.

async function constantsDigest() {

    const physics = await import(
        "../src/game3d/physics/PhysicsConstants.js");

    const shot = await import(
        "../src/game3d/gameplay/ShotController3D.js");

    const input = await import(
        "../src/game3d/gameplay/InputController3D.js");

    const cueStrike = await import(
        "../src/game3d/physics/CueStrike.js");

    // Every numeric export of PhysicsConstants, by name, sorted -
    // so adding one shows up and reordering the file does not.
    const constants = {};

    for (const key of Object.keys(physics).sort()) {

        const value = physics[key];

        if (typeof value === "number") {
            constants[key] = Number(value.toFixed(12));
        }

    }

    const payload = {
        PhysicsConstants: constants,
        SHOT: {
            MIN_SPEED: shot.SHOT.MIN_SPEED,
            MAX_SPEED: shot.SHOT.MAX_SPEED,
            MIN_POWER: shot.SHOT.MIN_POWER
        },
        MIN_SHOT_POWER: input.MIN_SHOT_POWER,

        // The tip-offset model: the disc clamp is what keeps a
        // hostile english payload from becoming angular velocity.
        MISCUE_LIMIT: typeof cueStrike.MISCUE_LIMIT === "number"
            ? cueStrike.MISCUE_LIMIT
            : null
    };

    const text = JSON.stringify(payload, null, 1);

    return { digest: sha(text), text, payload };

}


// ============================================================
// 3. THE SIMULATION
// ============================================================
//
// ---- WHY A FIXED SCRIPT AND NOT A RANDOM SWEEP ----
//
// A digest has to be reproducible, so the shots are a constant.
// They are chosen to exercise the paths a file digest used to
// cover: a full-power break (cluster collisions, cushions), a soft
// straight roll (rolling resistance and rest detection), a cut
// with side english (the strike model and spin), and a rail-first
// shot (cushion restitution and friction).
//
// Nothing here is random. Math.random appears nowhere in the
// authoritative closure except PoolNetworkAdapter's shot-id
// fallback and TableMaterials' procedural textures, neither of
// which touches a rigid body - checked, not assumed.

const SHOT_SCRIPT = Object.freeze([
    { direction: { x: 0, z: 1 }, power: 1.0, englishX: 0, englishY: 0 },
    { direction: { x: 0, z: -1 }, power: 0.18, englishX: 0, englishY: 0 },
    { direction: { x: 0.35, z: 0.94 }, power: 0.55, englishX: 0.6, englishY: 0 },
    { direction: { x: 1, z: 0.1 }, power: 0.75, englishX: 0, englishY: -0.5 }
]);

/** Positions and velocities, quantised so float noise cannot lie. */
function ballState(rack) {

    const rows = [];

    for (const ball of rack.balls) {

        const p = ball.mesh ? ball.mesh.position : null;

        const v = (ball.body && ball.body.linvel)
            ? ball.body.linvel()
            : null;

        rows.push([
            ball.number,
            p ? p.x.toFixed(6) : "-",
            p ? p.y.toFixed(6) : "-",
            p ? p.z.toFixed(6) : "-",
            v ? v.x.toFixed(6) : "-",
            v ? v.y.toFixed(6) : "-",
            v ? v.z.toFixed(6) : "-",
            ball.potted === true ? "POTTED" : "ON"
        ].join(" "));

    }

    return rows.sort().join("\n");

}

async function simulationDigest() {

    const { default: ServerPoolSimulation } =
        await import("../server/game/ServerPoolSimulation.js");

    const simulation = await ServerPoolSimulation.create();

    const frames = [];

    for (const [index, shot] of SHOT_SCRIPT.entries()) {

        const outcome = simulation.executeShot(
            shot.direction,
            shot.power,
            shot.englishX,
            shot.englishY,
            null
        );

        frames.push(
            `shot ${index} accepted=${outcome.accepted === true}`);

        frames.push(ballState(simulation.rack));

    }

    const text = frames.join("\n");

    return { digest: sha(text), text, shots: SHOT_SCRIPT.length };

}


// ============================================================
// REPORT
// ============================================================

const asJson = process.argv.includes("--json");
const listFiles = process.argv.includes("--files");

const text = textDigest();
const collider = await colliderDigest();
const constants = await constantsDigest();
const simulation = await simulationDigest();

if (asJson) {

    console.log(JSON.stringify({
        physicsText: text.digest,
        physicsTextFileCount: text.files.length,
        physicsConstants: constants.digest,
        physicsSim: simulation.digest,
        collider: collider.digest,
        impure: text.impure
    }, null, 2));

} else {

    console.log("");
    console.log(`PHYSICS-TEXT-DIGEST  ${text.digest}`);
    console.log(`  scope: ${text.files.length} files across `
        + `${TEXT_DIRS.length} directories, `
        + `${TEXT_EXCLUDE.length} documented exclusion`);
    console.log(`PHYSICS-CONST-DIGEST ${constants.digest}`);
    console.log("  scope: every numeric physics constant, the "
        + "shot speed range and both power thresholds, by VALUE");
    console.log(`PHYSICS-SIM-DIGEST   ${simulation.digest}`);
    console.log(`  scope: ${simulation.shots} scripted shots `
        + "through the authoritative simulation");
    console.log(`COLLIDER-DIGEST      ${collider.digest}`);
    console.log("");

    if (text.impure.length > 0) {

        console.log("  SCOPE WARNING: presentation references "
            + "found in modules the text digest treats as "
            + "physics-only:");

        for (const entry of text.impure) {
            console.log(`    ${entry.file}  ${entry.refs.join(", ")}`);
        }

        console.log("");

    }

    if (listFiles) {
        for (const line of text.lines) {
            console.log("  " + line);
        }
        console.log("");
    }

}

// The scope self-check is a hard failure, not a note: a physics
// digest that quietly covers UI code is worse than no digest.
process.exit(text.impure.length === 0 ? 0 : 1);

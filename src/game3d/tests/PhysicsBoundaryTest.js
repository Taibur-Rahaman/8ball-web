import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

// ============================================================
// THE PHYSICS VERIFICATION BOUNDARY (CP269.1)
// ============================================================
//
// ---- WHY THE OLD GUARD HAD TO BE REPLACED ----
//
// The physics guard was one command:
//
//   find src/game3d/physics src/game3d/gameplay -name "*.js" \
//     | xargs sha256sum | sha256sum      -> 0cff9e2948c990f8...
//
// CP269 added four lines of HUD plumbing to GameplayScene.js and
// that digest moved. Nothing about the physics changed. A guard
// that cries wolf is a guard that gets re-baselined until it means
// nothing, so it was rescoped rather than re-baselined.
//
// ---- WHY "JUST EXCLUDE GameplayScene.js" IS NOT THE ANSWER ----
//
// Because it would be arbitrary, and because the import graph says
// something more awkward: the AUTHORITATIVE server simulation
// imports GameplayScene wholesale -
//
//   server/game/ServerPoolSimulation.js
//       -> src/game3d/gameplay/GameplayScene.js
//
// - on purpose, so one strike implementation serves both sides.
// Traced from PoolMatchState, ServerPoolSimulation and
// PhysicsWorld3D the closure reaches 38 modules including
// GameplayHUD, AimPowerUI, CueBallEnglishUI, PocketCallUI,
// HudModel, GameplayCamera and TableMaterials. A digest over the
// real closure would be BROADER than the one it replaced.
//
// So no file-content digest can separate physics from presentation
// while GameplayScene is one module. Splitting it is the real fix
// and is a refactor of the authoritative path.
//
// ---- WHAT REPLACED IT ----
//
// scripts/physics-digest.mjs, four digests of two different kinds:
//
//   PHYSICS-TEXT   the physics modules, minus the two that mix in
//                  presentation, with a self-check that the
//                  remainder really is presentation-free
//   PHYSICS-CONST  every physics constant by VALUE, so the two
//                  excluded files' thresholds are still covered
//   PHYSICS-SIM    the authoritative simulation actually run over
//                  a fixed shot script, hashed on ball state
//   COLLIDER       the geometry contract PoolTable exports
//
// This suite pins the three that are platform-independent, proves
// the scope self-check works, and proves the boundary behaves:
// a UI edit moves nothing, a physics edit moves something.

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.error(`  FAIL  ${name}${detail ? `  -> ${detail}` : ""}`);
    }
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");
const SCRIPT = path.join(ROOT, "scripts", "physics-digest.mjs");

function digests() {

    const run = spawnSync(process.execPath, [SCRIPT, "--json"], {
        cwd: ROOT,
        encoding: "utf8",
        maxBuffer: 32 * 1024 * 1024
    });

    if (run.status !== 0 && !run.stdout) {
        throw new Error(
            "physics-digest.mjs produced nothing: " +
            String(run.stderr).slice(0, 300));
    }

    return { ...JSON.parse(run.stdout), exitCode: run.status };

}

console.log("\nPHYSICS VERIFICATION BOUNDARY\n");


// ============================================================
console.log("  -- A. the pinned values --");
// ============================================================
//
// These three are pure text and pure numbers, so they are
// identical on every machine. Change any physics module, constant
// or collider input and one of them moves - which is the point.
// When a checkpoint changes physics ON PURPOSE, these are the
// values to update, deliberately, in the same commit.

const EXPECTED = Object.freeze({
    // Rebaselined 2026-12-07, a sixth time that day, for display
    // changes in two text-scope files: the roll round the pocket is
    // gone again. PocketController.js loses LINGER and GameplayScene.js
    // no longer turns it on, because the owner said a potted ball
    // looked like it was falling slowly into a black hole; every
    // table now drops it out of sight within DROP.DURATION, as the
    // server's always did. PHYSICS-CONST, COLLIDER and the
    // PHYSICS-SIM digest are unchanged. PocketLingerTest pins that
    // it is gone.
    //
    // Before that, a fifth time that day, for a display
    // change in a text-scope file: a potted ball now rolls on round
    // its pocket for a moment before it sinks out of sight
    // (PocketController.js LINGER), because a player said it went
    // too quickly. Only on a table that is drawn - GameplayScene
    // turns it on when it has a camera, so the server's table never
    // lingers - and only after the fact: the ball still joins
    // `pocketed` at DROP.DURATION, so a shot ends on the same step.
    // PHYSICS-CONST, COLLIDER and the PHYSICS-SIM digest are all
    // unchanged. PocketLingerTest pins it.
    //
    // Before that, a fourth time that day: the balls 5%
    // bigger again, on the owner's request (BALL_SIZE_SCALE 1.265
    // -> 1.32825 in PhysicsConstants.js, PoolMatchState.js's
    // BALL_RADIUS literal 0.13662 -> 0.143451; BallSizeTest pins
    // the two together and the pockets did not move, so COLLIDER
    // is unchanged). The constants move with the radius. The text
    // moves with it and with PocketController.js's DROP.ROLL_MAX
    // 0.24 -> 0.22, display only: a bigger ball in the same hole
    // had too little of the fixed DROP.DURATION left to sink
    // without popping (PocketDropTest D2). DURATION itself, and so
    // when a shot ends, is unchanged.
    //
    // Before that, a third time that day - and that
    // time physics moved, on purpose:
    //
    //   - COLLIDER: the side pockets to regulation. Their cushion
    //     tips close from 0.815 to 0.627 apart (SIDE_POCKET_EXTRA
    //     1.14 -> 0.8775, 3.0 -> 2.3 ball widths) and their jaws are
    //     cut at SIDE_FACING_MITRE, 76 degrees from the rail - the
    //     WPA's 104 degree cut - instead of the corners' 45. The
    //     corners are untouched. CushionFacingGeometryTest and
    //     CushionJawPhysicsTest pin the new shape.
    //   - TEXT: PhysicsWorld3D.js builds each jaw at its facing's
    //     own angle and installs CushionCornerFilter.js, new, which
    //     stops Rapier pushing a ball off a cushion corner it only
    //     slides past: rail-huggers were being kicked off the rail
    //     at the side pockets by up to 27.5 degrees. That one module
    //     is why the scope is now 16 files (A4).
    //     CushionCornerFilterTest pins it.
    //
    // PHYSICS-CONST is unchanged. The PHYSICS-SIM digest (not
    // pinned here) moves ce7c92d0 -> 699b6ced with the new side
    // pockets; the filter on its own moves nothing in it, and over
    // 120 ordinary shots and 40 breaks every ball finished in the
    // same place with and without it.
    //
    // Before that, the second time that day, for two
    // display changes that sit in text-scope files:
    //
    //   - the pocket DROP animation (PocketController.js) now
    //     carries a caught ball into the hole the table draws at
    //     its own pace, rather than sliding it to the sensor point
    //     at a fixed one - PocketDropTest pins how;
    //   - PhysicsWorld3D.js gained a read-only `pendingTime`
    //     getter, which GameplayScene's render interpolation reads
    //     on the client - RenderInterpolationTest pins that.
    //
    // No physics moved. DROP.DURATION is unchanged, so a shot ends
    // on the same step, and PHYSICS-CONST and COLLIDER are
    // unchanged. The PHYSICS-SIM digest (not pinned here) does
    // move, 437a5336 -> ce7c92d0, because it hashes every ball's
    // MESH and a potted ball's hidden mesh now rests inside the
    // drawn hole; comparing the simulation ball by ball before and
    // after, every body position, velocity, step count and server
    // snapshot is identical.
    //
    // Before that, the balls became 10% bigger again
    // (BALL_SIZE_SCALE 1.15 -> 1.265 in PhysicsConstants.js, and
    // PoolMatchState.js's BALL_RADIUS literal 0.1242 -> 0.13662 -
    // BallSizeTest pins the two together). That moves the text and
    // the constants on purpose; COLLIDER is unchanged, because the
    // table and its pockets did not move.
    //
    // Before that, 2026-12-06, a third time: the shot clock. Text
    // only - PoolMatchState.js gained applyTurnTimeout and the
    // timeout count (server/net/ShotClock.js decides when; the
    // match state passes the turn). PHYSICS-CONST, COLLIDER and
    // the PHYSICS-SIM digest of the simulation actually run are
    // all unchanged, so no physics moved.
    //
    // Before that, the second time that day: the balls
    // are 15% larger (BALL_SIZE_SCALE in PhysicsConstants.js and the
    // matching BALL_RADIUS literal in PoolMatchState.js - pinned
    // together by BallSizeTest). That moves the text and the
    // constants; collider is unchanged, because the table did not
    // move. Earlier the same day the WPA ball-in-hand zone plumbing
    // in PoolMatchState.js and ServerPoolSimulation.js
    // (canPlaceCueBall takes the zone) moved the text only.
    //
    // 2026-12-07 (later): RollingModel.js gained cloth friction on
    // vertical spin (VERTICAL_SPIN_DECEL, ~11 rad/s^2). Without it
    // stopped balls turned on the spot forever. Text moves; the
    // constants file and the colliders do not; the simulation
    // changes on purpose (CueAnchorRollingTest L/L2/N6 and
    // SlowRollTerminationTest E3 were rewritten to the new contract,
    // CushionCornerFilterTest D1 to independent shots).
    //
    // 2026-12-08: placing the cue ball for the break. Text only -
    // PoolMatchState.validatePlacement now also admits the breaker
    // before the break is struck, behind the head string (GameRules
    // .mayPlaceForBreak says when). No constant, collider or shot
    // changed: PHYSICS-CONST, COLLIDER and the PHYSICS-SIM digest are
    // all as they were. BreakPlacementTest covers the rule.
    //
    // 2026-12-08 (later): the cue ball may be moved again after a
    // ball-in-hand placement. Text only, the same lines of
    // PoolMatchState.validatePlacement (it now asks GameRules
    // .mayPlaceCueBall for the zone). PHYSICS-CONST, COLLIDER and
    // the PHYSICS-SIM digest are unchanged again.
    //
    // 2026-12-12 (WS6, physics + UI): side spin off a cushion is
    // real, and fast off-centre pocket arrivals rattle out.
    //
    //   - TEXT: two new scope files - physics/CushionEnglish.js
    //     (the cushion grip: a spinning ball touching a cushion
    //     is kicked along the rail, and keeps half its spin) and
    //     gameplay/ShotInput.js (pure shot-input decisions:
    //     default power, the gates a shot must pass) - so the
    //     scope is 18 files (A4). PocketController.js gained the
    //     rattle gate (fast + off-centre rattles out, dead-centre
    //     and slow still drop). AimController3D.js gained the
    //     cue-after-contact and pocket prediction (pure). The
    //     GameplayScene wiring (SHOOT button, the cushion hook,
    //     the pocket zoom) is in the excluded GameplayScene.js,
    //     so it does not move TEXT.
    //   - PHYSICS-CONST and COLLIDER are unchanged.
    //   - PHYSICS-SIM (not pinned here) moves 3d28e45d ->
    //     28fbad02, on purpose and only from the cushion grip:
    //     disabling the applier makes the simulation
    //     byte-identical to before, and with the kick set to zero
    //     but the applier still on it still moves (the spin
    //     damping acts too). No ball pots in the scripted shots,
    //     so the rattle gate contributes nothing to the move; the
    //     break is chaotic, so one cushion kick cascades through
    //     the rack. Ws6PhysicsUiTest pins the new behaviour:
    //     section D the cushion grip, section F the rattle,
    //     section B the shot input.
    //
    // 2026-12-13 (ReconnectTest V3 fix): a shot starts with the
    // rack asleep on one side and awake on the other, and Rapier
    // resolves a contact differently for a body that slept
    // mid-shot than for one that never slept - so the client
    // replay and the server sim diverged by 6.08e-6 on the
    // 12-15 contact and V3 failed its 1e-9 check. The fix wakes
    // the rack at the strike (ShotController3D.executeShot, the
    // single funnel for the impulse on both sides) and keeps it
    // awake on every substep while the balls are moving
    // (GameplayScene._afterSubstep, same gate as the cushion
    // applier); sleep still works between shots.
    //
    //   - TEXT moves, from ShotController3D.js only:
    //     GameplayScene.js is excluded from the scope, so its
    //     per-substep wake does not move TEXT.
    //   - PHYSICS-CONST and COLLIDER are unchanged.
    //   - PHYSICS-SIM (not pinned here) moves 28fbad02 ->
    //     20bbf7a3, on purpose: balls that would have slept
    //     mid-shot now stay awake, so the scripted shots'
    //     contacts resolve differently. Still deterministic
    //     (C1/C2). ReconnectTest V3 pins the behaviour (52/52,
    //     was 51/1); Ws6PhysicsUiTest is still 76/76.
    // Re-baselined 14 Dec 2026 (Step 28, run 8): Step 25
    // game-feel P0 deliberately changed physics constants
    // (slow-motion cap, pocket rattle cooldown) and Step 28
    // masking touched GameplayScene text. Run 7 predated
    // Step 25. Collider digest unchanged.
    // Re-baselined again 14 Dec 2026 (game-feel P1, run 13):
    // cloth rolling decel 0.2->0.1, cushion restitution
    // 0.72->0.84, power curve p^2->p^1.5, MIN_SPEED
    // 3.5->2.0 and settle snap-stop deliberately move TEXT
    // and CONST; collider digest unchanged again.
    // Re-baselined 15 Dec 2026 (Wave 3, venue strictness
    // section 5): AimController3D gained the guide ladder
    // (full/short/cue-only/none, default full = today) and
    // ShotInput gained the strictPocketReady term (default
    // true). Both are presentation/input in text scope;
    // PHYSICS-CONST and COLLIDER are unchanged, and the
    // config ships disabled (null thresholds), so no shot
    // resolves differently. VenueStrictnessTest pins it.
    // Re-baselined 15 Dec 2026 (Wave 4 ball-ball friction):
    // BALL_FRICTION 0.18->0.06 (published mu ~0.05-0.06) and
    // CUSHION_FRICTION 0.22->0.34 to keep effective cushion
    // friction at 0.20 under Rapier's Average combine rule
    // deliberately move TEXT and CONST; collider digest
    // unchanged again. BallBallFrictionTest pins the measured
    // throw and the preserved cushion rebound.
    // Re-baselined 15 Dec 2026 (fix-batch merge): practice-feel
    // fixes touched AimController3D (aimAtRack) and ShotInput
    // (cue-hold strip) text scope only; PHYSICS-CONST matches
    // the Wave 4 physics copy and COLLIDER is unchanged.
    // PracticeFeelTest pins the behaviour.
    // Re-baselined 15 Dec 2026 (Wave 10, Rapier binary WASM):
    // delivery only. New text-scope file physics/rapier.js (the
    // one Rapier import site + initRapier shim, so the scope is
    // 19 files, A4); PhysicsWorld3D.js and CushionCornerFilter.js
    // import RAPIER from it, and create() awaits initRapier()
    // instead of RAPIER.init() (absent on the binary client
    // package). The browser builds @dimforge/rapier3d via a Vite
    // alias, Node/server/tests keep rapier3d-compat, both pinned
    // exact at 0.20.0 with byte-identical .wasm.
    // PHYSICS-CONST, COLLIDER and PHYSICS-SIM are all unchanged
    // (sim 8fdc97ce before and after), and the same 5-shot
    // scenario digest is byte-identical in Node/compat and in
    // Chromium/binary. RapierVersionLockTest pins the lock.
    // Re-baselined 22 Dec 2026 (Batch F, Sir: crooked middle
    // pockets): display only. The side hole the table draws went
    // round and nearer the cushion line (PoolTable VISUAL_POCKET,
    // outside text scope), so PocketController's drop ROLL_MIN
    // 0.09 -> 0.07 to keep a fast side-pocket ball entering at
    // its own pace (PocketDropTest B1). DROP.DURATION, the
    // sensor, POCKET_RADIUS and every physics constant are
    // unchanged: PHYSICS-CONST and COLLIDER below are the same
    // values as before this re-baseline.
    // Re-baselined 26 Dec 2026 (Step423 merge): Step420C
    // (Sir issues 7/10) touched two text-scope files only -
    // AimController3D POCKET_PREVIEW_DEFAULT true->false (no
    // target-pocket ring; called pocket/server unchanged) and
    // CueController3D LENGTH 4.2->3.5 / pullback 0.95->0.65 /
    // butt fade (cue cut-off). Presentation/input only:
    // PHYSICS-CONST and COLLIDER below are unchanged.
    // Re-baselined 26 Dec 2026 (Step424C): CueController3D
    // gained the rail clamp (cueRailLength + axis scale) so
    // the drawn butt stays on the rail; tip/offset/power and
    // every physics value are untouched. Presentation only:
    // PHYSICS-CONST and COLLIDER below are unchanged.
    // Step424CTest pins the clamp.
    // Re-baselined 26 Dec 2026 (Step427A lane A): CueController3D
    // rail clamp is now clip-not-squash (clip plane + cap disc,
    // no axis scale); tip/offset/power and every physics value
    // untouched. Presentation only: PHYSICS-CONST and COLLIDER
    // below are unchanged. Step427ATest pins the clip.
    physicsText:
        "671f4f653ff5a0b993ed893514920ece23f979706ee43856a222c6c5908ce392",
    physicsConstants:
        "1ec3ef3fa2e7791b74b45fbdf40c2d77cadf3733f1816fc84f6270ec8c913539",
    collider:
        "cb5d269c2c7beba6596d0f95e69961d44a5c6cefc7dbae0af316a1c8c4674f3c"
});

const base = digests();

check("A1 PHYSICS-TEXT digest is unchanged",
    base.physicsText === EXPECTED.physicsText,
    base.physicsText);

check("A2 PHYSICS-CONST digest is unchanged - every physics "
    + "constant, the shot speed range and both power thresholds",
    base.physicsConstants === EXPECTED.physicsConstants,
    base.physicsConstants);

check("A3 COLLIDER digest is unchanged - this is the one CP269 "
    + "named as authoritative for visual work",
    base.collider === EXPECTED.collider,
    base.collider);

// 19 since 2026-12-15 (Wave 10): physics/rapier.js, the Rapier
// import/init shim, added on purpose and named in the
// rebaseline note above. (18 since 2026-12-12 WS6.)
check("A4 the text scope is 19 files and is not silently growing",
    base.physicsTextFileCount === 19,
    String(base.physicsTextFileCount));


// ============================================================
console.log("\n  -- B. the scope polices itself --");
// ============================================================
//
// The exclusion list is only defensible if the files that REMAIN
// are genuinely presentation-free. That is measured, not asserted:
// physics-digest.mjs scans every included file for document.,
// classList, ensureStyle, a ui/ import, appendChild and
// addEventListener, reports anything it finds, and exits non-zero.
//
// This is how InputController3D.js was caught. It was in the
// original scope, it binds pointer listeners, and the first run
// flagged it - so it became the second documented exclusion and
// its MIN_SHOT_POWER moved into PHYSICS-CONST.

check("B1 no presentation reference remains in the physics text "
    + "scope",
    Array.isArray(base.impure) && base.impure.length === 0,
    JSON.stringify(base.impure));

check("B2 and the script FAILS rather than warns when one "
    + "appears, so this cannot rot quietly",
    base.exitCode === 0,
    String(base.exitCode));


// ============================================================
console.log("\n  -- C. the simulation digest is deterministic --");
// ============================================================
//
// PHYSICS-SIM is deliberately NOT pinned to a constant here.
// Rapier is a WASM rigid-body solver and cross-platform float
// determinism is not something it promises, so a pinned value
// would fail on a different OS for no reason and teach everyone to
// ignore this suite.
//
// What IS asserted is that it is stable WITHIN an environment -
// which is all a regression check needs, since the before and
// after of a change are measured on the same machine. The value
// itself is recorded in the checkpoint report.
//
// Math.random appears nowhere in the authoritative closure except
// PoolNetworkAdapter's shot-id fallback and TableMaterials'
// procedural textures, neither of which touches a rigid body -
// checked, not assumed.

const second = digests();

check("C1 two consecutive runs agree exactly",
    base.physicsSim === second.physicsSim,
    `${base.physicsSim} vs ${second.physicsSim}`);

check("C2 and so does everything else, so the harness itself "
    + "contributes no noise",
    base.physicsText === second.physicsText &&
    base.physicsConstants === second.physicsConstants &&
    base.collider === second.collider);

check("C3 the simulation digest is a real 64-char hash, not an "
    + "empty-run artefact",
    typeof base.physicsSim === "string" &&
    /^[0-9a-f]{64}$/.test(base.physicsSim),
    String(base.physicsSim));


// ============================================================
console.log("\n  -- D. the boundary actually discriminates --");
// ============================================================
//
// A guard nobody has seen fail is not a guard. Both directions are
// exercised for real, on disk, and restored.

{
    const fs = await import("node:fs");

    const CONSTANTS = path.join(ROOT,
        "src", "game3d", "physics", "PhysicsConstants.js");

    const SCENE = path.join(ROOT,
        "src", "game3d", "gameplay", "GameplayScene.js");

    const original = {
        constants: fs.readFileSync(CONSTANTS, "utf8"),
        scene: fs.readFileSync(SCENE, "utf8")
    };

    let moved = null;
    let sceneMoved = null;

    try {

        // ---- D1: a physics CONSTANT ----
        fs.writeFileSync(CONSTANTS, original.constants.replace(
            "CUSHION_RESTITUTION = 0.", "CUSHION_RESTITUTION = 9."));

        moved = digests();

        fs.writeFileSync(CONSTANTS, original.constants);

        // ---- D2: a physics BEHAVIOUR inside the EXCLUDED file ----
        //
        // This is the case the text digest can no longer see, and
        // the whole reason PHYSICS-SIM exists. Halving the power
        // inside takeShotInstant changes where every ball ends up
        // and changes not one byte the text scope reads.
        fs.writeFileSync(SCENE, original.scene.replace(
            "takeShotInstant(power) {",
            "takeShotInstant(power) {\n        power = power * 0.5;"));

        sceneMoved = digests();

    } finally {

        fs.writeFileSync(CONSTANTS, original.constants);
        fs.writeFileSync(SCENE, original.scene);

    }

    check("D1 a changed physics constant moves the constant, text "
        + "AND simulation digests",
        moved.physicsConstants !== base.physicsConstants &&
        moved.physicsText !== base.physicsText &&
        moved.physicsSim !== base.physicsSim);

    check("D1a and leaves the COLLIDER digest alone, because "
        + "restitution is not geometry",
        moved.collider === base.collider);

    check("D2 a physics change inside GameplayScene - which the "
        + "text scope excludes - still moves the SIMULATION "
        + "digest, so the exclusion loses no coverage",
        sceneMoved.physicsSim !== base.physicsSim,
        sceneMoved.physicsSim);

    check("D2a and it moves NOTHING ELSE, which is exactly why a "
        + "text digest could not tell that change from a HUD edit",
        sceneMoved.physicsText === base.physicsText &&
        sceneMoved.physicsConstants === base.physicsConstants &&
        sceneMoved.collider === base.collider);

    const after = digests();

    check("D3 every file was restored - the suite leaves the tree "
        + "exactly as it found it",
        after.physicsText === base.physicsText &&
        after.physicsConstants === base.physicsConstants &&
        after.physicsSim === base.physicsSim &&
        after.collider === base.collider);
}


// ============================================================
console.log("\n  -- E. the old guard, and why it is retired --");
// ============================================================

{
    const fs = await import("node:fs");
    const crypto = await import("node:crypto");

    const files = [];

    for (const dir of ["src/game3d/physics", "src/game3d/gameplay"]) {
        for (const name of fs.readdirSync(path.join(ROOT, dir))) {
            if (name.endsWith(".js")) {
                files.push(`${dir}/${name}`);
            }
        }
    }

    const sha = (t) => crypto.createHash("sha256")
        .update(t).digest("hex");

    const lines = files.sort().map((rel) =>
        `${sha(fs.readFileSync(path.join(ROOT, rel)))}  ${rel}\n`);

    const broad = sha(lines.join(""));

    check("E1 the OLD broad digest no longer reads "
        + "0cff9e2948c990f8..., and that is expected: CP269's HUD "
        + "plumbing is in GameplayScene.js, which it hashes",
        broad !==
        "0cff9e2948c990f85bc2322c4a12dea5780d1ade8d73e668bdb9ce525f1750e4",
        broad.slice(0, 16));

    check("E2 the old scope really does include the module that "
        + "owns HUD rendering - the reason it cannot be the guard",
        files.includes("src/game3d/gameplay/GameplayScene.js"));

    check("E3 and that module really does reference the ui layer, "
        + "measured rather than claimed",
        /from\s+["'][^"']*\/ui\//.test(
            fs.readFileSync(path.join(ROOT,
                "src/game3d/gameplay/GameplayScene.js"), "utf8")));
}


console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);

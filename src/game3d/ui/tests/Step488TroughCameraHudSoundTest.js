// Step488 (trough/camera/HUD-chip/sound lane):
// entry hood straight path (no teleport/clip) + bridge, seen-drop /
// pocketed-transition animation with silent restore, continuous
// close-up, per-frame advance cap, camera +0.90/shift 0.45, HUD
// count pill out + chips flex:none, single roll-sound owner in sync.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import BallReturn, { BALL_RETURN as C } from "../../balls/BallReturn.js";
import { BALL_RADIUS as R } from "../../physics/PhysicsConstants.js";
import { TABLE, TABLE_VISUAL } from "../../table/PoolTable.js";
import GameplayCamera from "../../camera/GameplayCamera.js";
import { RACK_ROOM } from "../../camera/phoneFit.js";
import SoundEngine from "../../audio/SoundEngine.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
let pass = 0, fail = 0;
const ok = (n, c, d = "") => c ? pass++ : (fail++, console.log("FAIL", n, d));
const DT = 1 / 60;
const geo = new THREE.SphereGeometry(R, 10, 8);
const makeBall = (number, z = -4.8) => {
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
    mesh.position.set(2.4, 0, z);
    return { number, isCueBall: number === 0, mesh };
};
function setup(extra = {}) {
    const scene = new THREE.Scene();
    const pockets = { pocketed: new Set(), animating: new Map() };
    const gameplay = { pockets, gameplayCamera: { isPortrait: false }, ...extra };
    const sounds = [];
    const sound = {
        rackRoll: (...a) => sounds.push(["roll", ...a]),
        rackEnd: (id) => sounds.push(["end", id]),
        rackClick: (...a) => sounds.push(["click", ...a])
    };
    const clock = { now: 0 };
    const rack = new BallReturn({ scene, gameplay, sound, hook: false, now: () => clock.now });
    const step = (dt = DT) => { clock.now += dt; rack.update(dt, clock.now); };
    const run = (secs) => { for (let t = 0; t < secs; t += DT) step(); };
    return { scene, pockets, gameplay, sounds, clock, rack, step, run };
}

// ---- hood / straight path / bridge ----
{
    const { rack } = setup();
    ok("path straight w=0 whole way",
        [0, 0.1, 0.3, 1, rack.slotU(0)].every((u) => rack.pathAt(u).w === 0));
    ok("start wholly under hood, no pop-in",
        rack.entryS - R >= rack.hoodMouthS - 1e-9 &&
        rack.entryS + R <= rack.hoodEndS - 0.015);
    ok("slot14 rests clear of hood mouth",
        rack.slotS(14) + R < rack.hoodMouthS);
    ok("hood roof clears ball top, walls outside channel",
        C.HOOD_ROOF_Y > C.FLOOR_Y + 2 * R &&
        rack.hoodMesh && rack.group.getObjectByName("BallReturnHoodRoof") &&
        rack.group.getObjectByName("BallReturnHoodBack"));
    const frameZ = -(TABLE.PLAY_LENGTH / 2 + TABLE.RAIL_WIDTH + TABLE_VISUAL.FRAME_WIDTH);
    const bridge = rack.bridgeMesh;
    const bridgeInnerZ = rack.z + bridge.position.z + 0.08;
    const bridgeOuterZ = rack.z + bridge.position.z - 0.08;
    ok("bridge overlaps trough ledge and table frame, clear of ball",
        bridge && bridgeInnerZ > frameZ &&
        bridgeOuterZ < rack.z + C.CHANNEL_HALF &&
        bridge.position.z - 0.08 > R,
        `${bridgeOuterZ} ${bridgeInnerZ} frame ${frameZ}`);
}

// ---- seen drop, missed transition, silent restore ----
{
    // Seen drop animates.
    let t = setup(); t.step();
    const b = makeBall(3);
    t.pockets.animating.set(b, {}); t.step();
    t.pockets.animating.delete(b); t.pockets.pocketed.add(b); t.step();
    ok("seen drop animates", t.rack.entries[0].state === "under");

    // Missed drop: pocketed transition observed in sync animates.
    t = setup(); t.step();
    t.pockets.pocketed.add(makeBall(4, 0)); t.step();
    ok("missed-drop transition animates", t.rack.entries[0].state === "under");

    // Initial sync: silent rest.
    t = setup();
    t.pockets.pocketed.add(makeBall(5)); t.step();
    ok("initial restore silent rest",
        t.rack.entries[0].state === "rest" && t.sounds.length === 0);

    // First authoritative snapshot after build: silent restore.
    t = setup({ _authoritativeSequence: null, _authoritativeMatchId: null });
    t.step();
    t.gameplay._authoritativeSequence = 7;
    t.gameplay._authoritativeMatchId = "m1";
    t.pockets.pocketed.add(makeBall(6)); t.pockets.pocketed.add(makeBall(7));
    t.step();
    ok("first-authoritative restore silent",
        t.rack.entries.every((e) => e.state === "rest") && t.sounds.length === 0);
    // ...but a later live transition in that match animates.
    t.pockets.pocketed.add(makeBall(8)); t.step();
    ok("live transition after restore animates",
        t.rack.entries[2].state === "under");

    // New authoritative match: silent.
    t = setup({ _authoritativeSequence: 3, _authoritativeMatchId: "m1" });
    t.step();
    t.gameplay._authoritativeMatchId = "m2";
    t.gameplay._authoritativeSequence = 1;
    t.pockets.pocketed.add(makeBall(9)); t.step();
    ok("new-match restore silent", t.rack.entries[0].state === "rest");

    // Explicit restoring flag: silent; seen drop still animates.
    t = setup({ restoring: true }); t.step();
    t.pockets.pocketed.add(makeBall(10)); t.step();
    ok("explicit restoring silent", t.rack.entries[0].state === "rest");
    const seen = makeBall(11);
    t.pockets.animating.set(seen, {}); t.step();
    t.pockets.animating.delete(seen); t.pockets.pocketed.add(seen); t.step();
    ok("seen drop animates even under restoring flag",
        t.rack.entries[1].state === "under");
}

// ---- per-frame cap + sound sync + collect ----
{
    const t = setup(); t.step();
    const b = makeBall(7, -4.8);
    t.pockets.pocketed.add(b); t.step(); // missed-drop transition
    t.run(C.UNDER_NEAR + 0.05); // emerge, start rolling
    const e = t.rack.entries[0];
    ok("emerges under hood on trough line",
        e.state === "rolling" && e.mesh.visible &&
        Math.abs(e.mesh.position.z - t.rack.z) < 1e-9 &&
        e.mesh.position.x <= t.rack.entryS + 1e-9);
    const u0 = e.u;
    t.clock.now += 3; t.rack.update(3, t.clock.now); // one slow frame
    ok("per-frame advance capped, no teleport",
        e.u - u0 <= C.SPEED * C.MAX_FRAME_DT + 1e-9 && e.state === "rolling",
        `moved ${e.u - u0}`);
    ok("roll sound started, not ended/clicked in slow frame",
        t.sounds.map((s) => s[0]).join(",") === "roll");
    t.run(5);
    ok("collects in trough after capped frames",
        e.state === "rest" && Math.abs(e.u - t.rack.slotU(0)) < 1e-9);
    ok("single roll/end/click in sync",
        t.sounds.map((s) => s[0]).join(",") === "roll,end,click");
}

// ---- continuous close-up ----
{
    const t = setup();
    for (const n of [1, 2, 3]) t.pockets.pocketed.add(makeBall(n));
    t.step(); // restored, at slots
    const before = t.rack.entries.map((e) => e.u);
    t.pockets.pocketed.delete([...t.pockets.pocketed][0]);
    t.step(); // removal frame: glide starts, no teleport
    const moved = t.rack.entries.map((e, i) => Math.abs(e.u - before[i + 1]));
    ok("close-up continuous in removal frame",
        moved.every((m) => m <= C.CLOSE_SPEED * DT + 1e-9) &&
        t.rack.entries.some((e, i) => Math.abs(e.u - t.rack.slotU(i)) > 0.1),
        moved.join(","));
    t.run(2);
    ok("close-up settles at new slots, silently",
        t.rack.entries.every((e, i) => Math.abs(e.u - t.rack.slotU(i)) < 1e-9) &&
        t.sounds.length === 0);
}

// ---- camera: room for the wire rack ----
// RE-BASELINED 31 Dec: +0.90/0.45 for the end trough became
// RACK_ROOM and half of it the other way (balls/RackUnderTable.js).
{
    for (const portrait of [false, true]) {
        const cam = new THREE.PerspectiveCamera(45, portrait ? 0.5 : 2, 1, 300);
        const gc = new GameplayCamera(cam);
        gc.setAspect(portrait ? 0.5 : 2);
        gc.setSafeArea({ top: 10, bottom: 10, left: 10, right: 10 }, 400, 800);
        const along = portrait ? gc._extents().vertical : gc._extents().horizontal;
        const expected = TABLE.PLAY_LENGTH + TABLE.RAIL_WIDTH * 2 + 0.2 + RACK_ROOM;
        ok(`camera extent + rack portrait=${portrait}`,
            Math.abs(along - expected) < 1e-9, `${along} vs ${expected}`);
    }
    ok("camera shifts by half the rack's room",
        /const rackShift = -RACK_ROOM \/ 2;/.test(read("src/game3d/camera/GameplayCamera.js")));
}

// ---- HUD chips: count pill out, flex none ----
{
    const hud = read("src/game3d/ui/GameplayHUD.js");
    ok("count pill element not created",
        !hud.includes('"p3d-player__count",'));
    ok("chips flex:none",
        hud.includes(".p3d-player__chips{flex:none!important}") &&
        hud.includes(".p3d-chip{flex:none!important}"));
}

// ---- sound single owner ----
{
    const made = [];
    const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {},
        exponentialRampToValueAtTime() {}, setTargetAtTime() { made.push({ fade: true }); },
        cancelScheduledValues() {}, cancelAndHoldAtTime() {} });
    const node = (extra = {}) => ({ connect() {}, ...extra });
    class Ctx {
        constructor() { this.state = "running"; this.currentTime = 1; this.sampleRate = 8000; this.destination = node(); }
        resume() { return Promise.resolve(); }
        createGain() { return node({ gain: param() }); }
        createDynamicsCompressor() {
            return node({ threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() });
        }
        createOscillator() { return node({ type: "", frequency: param(), start() {}, stop() {} }); }
        createBiquadFilter() { return node({ type: "", frequency: param(), Q: param() }); }
        createBufferSource() {
            return node({ buffer: null, loop: false, playbackRate: param(),
                start(t, offset, duration) { made.push({ t, offset, duration, loop: this.loop }); },
                stop(t) { made.push({ stop: t }); } });
        }
        createBuffer(ch, len) { const d = new Float32Array(len); return { getChannelData: () => d }; }
    }
    const sound = new SoundEngine({ AudioContextImpl: Ctx, storage: { getItem: () => null, setItem() {} } });
    sound.unlock();
    sound.pocket(8);
    ok("pocket() drop only, no roll (rack owns roll)",
        made.filter((m) => m.t !== undefined).length === 1);
    sound.ctx.currentTime += 1;
    sound.rackRoll(1.2, 2, 42);
    sound.rackRoll(1.2, 2, 42); // same id re-asked: replace, never double
    ok("rackRoll same id single roll owner",
        sound._rolls.size === 1 && made.some((m) => m.fade));
    ok("rackEnd ends the one roll",
        sound.rackEnd(42) === true && sound._rolls.size === 0);
}

console.log(`Step488TroughCameraHudSound ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);

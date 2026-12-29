// ============================================================
// BALL RETURN - the rack the potted balls roll into (2026-12-07)
// ============================================================
//
// The owner asked for a rack that keeps the potted balls: a ball
// that drops comes out into it, rolls along until it stops against
// the balls already there, and is heard rolling until it stops - and
// then for the rack to be under the table, not beside it.
//
//   A  the rack: along the foot of the table, lower than it and
//      tucked under its edge, in its shade; room for every object
//      ball; inside the table's width
//   B  one pot: under the table for a moment, out from under its
//      edge, rolling and turning, home at the far end - with the
//      roll sounding from the moment it comes out until it stops,
//      then the knock; the table's own ball is never touched
//   C  several pots: in order, never through each other, each knock
//      ball-on-ball after the first, the far pockets slower to come
//   D  what the table says goes: a restored ball is simply there,
//      a new rack empties it, a ball taken back leaves, the cue ball
//      never comes, fifteen at most
//   E  a phone held upright mirrors it along the table's end
//   F  the sound engine's rack sounds
//   G  the wiring: main3d builds it beside the sound, it moves on the
//      scene's own hook, and the server never builds one
//
// Run: node src/game3d/tests/BallReturnTest.js

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";

import BallReturn, { BALL_RETURN } from "../balls/BallReturn.js";
import { BALL_RADIUS } from "../physics/PhysicsConstants.js";
import { TABLE, TABLE_VISUAL } from "../table/PoolTable.js";
import SoundEngine, { ROLL_AWAY_SECONDS, TABLE_SPRITE_LOOPS } from "../audio/SoundEngine.js";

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

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const R = BALL_RADIUS;
const C = BALL_RETURN;
const DT = 1 / 60;
const FRAME_X = TABLE.PLAY_WIDTH / 2 + TABLE.RAIL_WIDTH + TABLE_VISUAL.FRAME_WIDTH;
const FRAME_Z = TABLE.PLAY_LENGTH / 2 + TABLE.RAIL_WIDTH + TABLE_VISUAL.FRAME_WIDTH;

const geometry = new THREE.SphereGeometry(R, 12, 8);

function makeBall(number) {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
    mesh.position.set(0, R, 0);
    return { number, isCueBall: number === 0, mesh };
}

/** A table as the rack sees it, and a sound engine that only listens. */
function setup({ portrait = false } = {}) {

    const scene = new THREE.Scene();
    const pockets = { pocketed: new Set(), animating: new Map() };
    const gameplay = { pockets, gameplayCamera: { isPortrait: portrait } };
    const calls = [];
    const sound = {
        rackRoll: (...a) => calls.push({ k: "roll", a, at: clock.now }),
        rackEnd: (...a) => calls.push({ k: "end", a, at: clock.now }),
        rackClick: (...a) => calls.push({ k: "click", a, at: clock.now })
    };
    const clock = { now: 0 };
    const rack = new BallReturn({ scene, gameplay, sound, hook: false, now: () => clock.now });

    const step = (seconds = DT) => {
        clock.now += seconds;
        rack.update(seconds, clock.now);
    };

    /** A ball dropping into the pocket at (x, z), then potted. */
    const pot = (ball, x, z) => {
        ball.mesh.position.set(x, 0, z);
        pockets.animating.set(ball, {});
        step();
        pockets.animating.delete(ball);
        pockets.pocketed.add(ball);
        step();
    };

    return { scene, pockets, gameplay, sound, calls, clock, rack, step, pot };

}

// ============================================================
section("A. the rack");
// ============================================================

{
    const { rack } = setup();

    check("A1 Step480: slider trough ON the long side rail (Claude " +
        "table strip), inside fitted extent, not under cards",
        Math.abs(rack.x - 2.4 - C.RAIL_INSET) < 1e-9 &&
        rack.x + R < FRAME_X && rack.x - R > 2.4 &&
        Math.abs(rack.group.rotation.y - Math.PI / 2) < 1e-9);

    check("A2 room for every object ball: the first inside the far end, " +
        "the fifteenth on the straight, clear of the curve out",
        C.SLOTS === 15 &&
        rack.slotS(0) - R >= -rack.innerHalf - 1e-9 &&
        rack.slotS(14) <= rack.straightS + 1e-9);

    const floor = rack.group.getObjectByName("BallReturnFloor");
    const shade = rack.group.getObjectByName("BallReturnShade");
    check("A3 Step480: trough sunk in side rail top, collected ball top " +
        "half above rail surface, no shade over it",
        floor.position.y === C.FLOOR_Y && C.FLOOR_Y > 0 &&
        C.LEDGE_TOP > 0.33 && C.FLOOR_Y + 2 * R > C.LEDGE_TOP &&
        C.SHADE_ALPHA === 0);

    const start = rack.pathAt(0);
    const joined = rack.pathAt(rack.arcLength);
    check("A4 a ball starts its way out wholly under the table's edge, and " +
        "joins the trough's line at the end of the curve",
        start.w > 0 && start.w - R < C.CHANNEL_HALF && Math.abs(joined.w) < 1e-9 &&
        Math.abs(joined.s - rack.straightS) < 1e-9);

    const ends = [rack.worldZ(-rack.ledgeHalfLength), rack.worldZ(rack.ledgeHalfLength)];
    check("A5 it stays inside the table's length, apron pod present",
        ends.every((z) => Math.abs(z) <= FRAME_Z) &&
        !!rack.group.getObjectByName("BallReturnApron"),
        ends.map((z) => z.toFixed(2)).join(" "));

    const materials = {
        cabinetWood: new THREE.MeshStandardMaterial(),
        pocketLeather: new THREE.MeshStandardMaterial()
    };
    const own = new BallReturn({ scene: new THREE.Scene(), gameplay: {}, materials, hook: false });
    check("A6 it is made of the table's own materials, so a venue's " +
        "colours reach it too",
        own.group.getObjectByName("BallReturnLedge").material === materials.cabinetWood &&
        own.group.getObjectByName("BallReturnFloor").material === materials.pocketLeather);
}

// ============================================================
section("B. one pot");
// ============================================================

{
    const t = setup();
    const ball = makeBall(5);
    const before = {
        p: ball.mesh.position.clone(),
        q: ball.mesh.quaternion.clone(),
        visible: ball.mesh.visible
    };

    t.pot(ball, 2.4, -4.8);
    const entry = t.rack.entries[0];

    // While it runs under the table.
    let hiddenFor = 0;
    while (entry.state === "under" && hiddenFor < 3) {
        if (entry.mesh.visible) break;
        t.step();
        hiddenFor += DT;
    }

    check("B1 under the table for a moment first (a foot pocket: UNDER_NEAR)",
        Math.abs(hiddenFor - C.UNDER_NEAR) <= 2 * DT + 1e-9, hiddenFor.toFixed(3));

    const roll = t.calls.find((c) => c.k === "roll");
    check("B2 it starts out under the table's edge, and the roll starts as it does",
        entry.state === "rolling" && entry.mesh.visible &&
        entry.mesh.position.x < t.rack.x &&
        entry.mesh.position.z < t.rack.z &&
        roll && roll.a[2] === entry.rollId);

    const q0 = entry.mesh.quaternion.clone();
    const u0 = entry.u;
    let speeds = [];
    let steps = 0;
    while (entry.state === "rolling" && steps < 600) {
        t.step();
        speeds.push(entry.v);
        steps += 1;
    }
    const stoppedAt = t.clock.now;

    check("B3 it rolls the length of the rack, slowing but never below MIN_SPEED",
        speeds.length > 30 &&
        speeds.slice(0, -1).every((v, i) => i === 0 || v <= speeds[i - 1] + 1e-12) &&
        speeds.slice(0, -1).every((v) => v >= C.MIN_SPEED - 1e-9));

    check("B4 home at the far end", Math.abs(entry.u - t.rack.slotU(0)) < 1e-9 &&
        (entry.state === "recoil" || entry.state === "rest"));

    const end = t.calls.find((c) => c.k === "end");
    const click = t.calls.find((c) => c.k === "click");
    const rolled = stoppedAt - roll.at;
    check("B5 the roll was asked for the time it took, and ended as it stopped",
        Math.abs(roll.a[0] - rolled) <= 2 * DT &&
        end && end.a[0] === entry.rollId && Math.abs(end.at - stoppedAt) < 1e-9,
        `asked ${roll.a[0].toFixed(3)} s, took ${rolled.toFixed(3)} s`);

    check("B6 then the knock - against the far end, not a ball",
        click && click.a[1] === false && click.a[0] >= C.MIN_SPEED &&
        t.calls.indexOf(click) > t.calls.indexOf(end));

    const turned = 2 * Math.acos(Math.min(1, Math.abs(q0.dot(entry.mesh.quaternion))));
    check("B7 it turned as it rolled",
        turned > 0.5, `${turned.toFixed(2)} rad over ${(entry.u - u0).toFixed(2)} u`);

    for (let i = 0; i < 30; i += 1) t.step();
    check("B8 the knock back settles it in its place",
        entry.state === "rest" && Math.abs(entry.u - t.rack.slotU(0)) < 1e-9);

    check("B9 the table's own ball is never touched: the rack draws a copy",
        ball.mesh.quaternion.equals(before.q) && entry.mesh !== ball.mesh &&
        ball.mesh.position.x === 2.4 && ball.mesh.position.z === -4.8 &&
        entry.mesh.geometry === ball.mesh.geometry && entry.mesh.material === ball.mesh.material);

}

// ============================================================
section("C. several pots");
// ============================================================

{
    const t = setup();
    const balls = [3, 11, 8, 14].map(makeBall);

    let closest = Infinity;
    const watch = () => {
        const e = t.rack.entries.filter((x) => x.state !== "under");
        for (let i = 1; i < e.length; i += 1) {
            closest = Math.min(closest, e[i - 1].u - e[i].u);
        }
    };

    const pottedAt = [];
    t.pot(balls[0], -2.4, -4.8);
    pottedAt.push(t.clock.now);
    for (let i = 0; i < 20; i += 1) { t.step(); watch(); }
    t.pot(balls[1], 2.4, 0);
    pottedAt.push(t.clock.now);
    // Two at once, from the two head pockets.
    balls[2].mesh.position.set(-2.4, 0, 4.8);
    balls[3].mesh.position.set(2.4, 0, 4.8);
    t.pockets.animating.set(balls[2], {});
    t.pockets.animating.set(balls[3], {});
    t.step();
    t.pockets.animating.clear();
    t.pockets.pocketed.add(balls[2]);
    t.pockets.pocketed.add(balls[3]);
    t.step();
    pottedAt.push(t.clock.now, t.clock.now);
    for (let i = 0; i < 60 * 8; i += 1) { t.step(); watch(); }

    check("C1 they stand in the order they were potted",
        JSON.stringify(t.rack.numbers) === "[3,11,8,14]" &&
        t.rack.entries.every((e, i) => e.state === "rest" && Math.abs(e.u - t.rack.slotU(i)) < 1e-9),
        JSON.stringify(t.rack.numbers));

    check("C2 never through each other on the way",
        closest >= 2 * R - 1e-9, `${(closest / (2 * R)).toFixed(4)} ball widths`);

    const clicks = t.calls.filter((c) => c.k === "click");
    check("C3 four knocks: the first on the far end, the rest ball on ball",
        clicks.length === 4 && clicks[0].a[1] === false && clicks.slice(1).every((c) => c.a[1] === true));

    const rolls = t.calls.filter((c) => c.k === "roll");
    const ends = t.calls.filter((c) => c.k === "end");
    check("C4 every roll that starts is ended",
        rolls.length === 4 && ends.length === 4 &&
        rolls.every((r) => ends.some((e) => e.a[0] === r.a[2])));

    const [foot, side, headA, headB] = t.rack.entries;
    const under = [foot, side, headA].map((e, i) => e.emergeAt - pottedAt[i]);
    check("C5 from further away it takes longer to come: foot, side, head",
        Math.abs(under[0] - C.UNDER_NEAR) < 1e-9 && under[1] > under[0] &&
        Math.abs(under[2] - C.UNDER_FAR) < 1e-9,
        under.map((u) => u.toFixed(3)).join(" "));

    check("C6 two potted together come out one after the other",
        headB.emergeAt - headA.emergeAt >= C.SPACING - 1e-9,
        (headB.emergeAt - headA.emergeAt).toFixed(3));
}

// ============================================================
section("D. what the table says goes");
// ============================================================

{
    const t = setup();
    const balls = [1, 2, 3, 4].map(makeBall);

    // Potted before the rack ever saw them drop: a restored match.
    t.pockets.pocketed.add(balls[0]);
    t.pockets.pocketed.add(balls[1]);
    t.step();

    check("D1 a ball potted without being seen to drop is simply there, " +
        "in its place, without a sound",
        t.rack.entries.length === 2 &&
        t.rack.entries.every((e, i) => e.state === "rest" && e.mesh.visible &&
            Math.abs(e.u - t.rack.slotU(i)) < 1e-9) &&
        t.calls.length === 0);

    t.pockets.pocketed.add(balls[2]);
    t.step();
    t.pockets.pocketed.delete(balls[0]);
    t.step();

    check("D2 a ball taken back out of the pocketed set leaves, and the rest close up",
        JSON.stringify(t.rack.numbers) === "[2,3]" &&
        t.rack.entries.every((e, i) => Math.abs(e.u - t.rack.slotU(i)) < 1e-9));

    t.pockets.pocketed.clear();
    t.step();
    const copies = t.scene.children.filter((o) => /^BallReturn_/.test(o.name));
    check("D3 a new rack empties it, copies and all",
        t.rack.entries.length === 0 && copies.length === 0);

    const cue = makeBall(0);
    t.pot(cue, 2.4, 4.8);
    for (let i = 0; i < 60; i += 1) t.step();
    check("D4 the cue ball never comes to the rack", t.rack.entries.length === 0);

    for (let n = 1; n <= 15; n += 1) t.pockets.pocketed.add(makeBall(n));
    t.pockets.pocketed.add(makeBall(16));
    t.step();
    check("D5 fifteen at most", t.rack.entries.length === 15);

    t.rack.dispose();
    check("D6 dispose takes it all out of the scene",
        t.scene.children.length === 0, t.scene.children.map((o) => o.name).join(","));
}

// ============================================================
section("E. a phone held upright");
// ============================================================

{
    const t = setup();
    const ball = makeBall(9);
    t.pockets.pocketed.add(ball);
    t.step();
    const x = t.rack.entries[0].mesh.position.x;
    const z = t.rack.entries[0].mesh.position.z;

    t.gameplay.gameplayCamera.isPortrait = true;
    t.step();
    const e = t.rack.entries[0];

    check("E1 Step480 portrait: trough stays on the right long " +
        "rail (no mirror), balls collect down the side",
        Math.abs(e.mesh.position.x - x) < 1e-9 && e.mesh.position.z === z &&
        Math.abs(t.rack.group.position.x - t.rack.x) < 1e-9);

    // Safari apron: trough rides outboard into fitted strip.
    t.gameplay.gameplayCamera.returnApron = 1.2;
    t.step();
    check("E2 portrait apron moves trough + pod outboard, balls with it",
        Math.abs(t.rack.x - (2.72 + 1.2)) < 1e-9 &&
        Math.abs(e.mesh.position.x - (x + 1.2)) < 1e-9 &&
        t.rack.apronMesh.visible === true);

    t.gameplay.gameplayCamera.isPortrait = false;
    t.step();
    check("E3 landscape back on the top long rail, pod hidden",
        Math.abs(t.rack.entries[0].mesh.position.x - x) < 1e-9 &&
        t.rack.apronMesh.visible === false);
}

// ============================================================
section("F. the rack's sounds");
// ============================================================

{
    const made = [];
    const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {},
        exponentialRampToValueAtTime() {}, setTargetAtTime() { made.push({ fade: true }); },
        cancelScheduledValues() {} });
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
                start(t, offset, duration) { made.push({ t, offset, duration, loop: this.loop, buffer: this.buffer, loopStart: this.loopStart }); },
                stop(t) { made.push({ stop: t }); } });
        }
        createBuffer(ch, len) { const d = new Float32Array(len); return { getChannelData: () => d }; }
    }

    const store = { value: null, getItem: () => store.value, setItem: (k, v) => { store.value = v; } };
    const sound = new SoundEngine({ AudioContextImpl: Ctx, storage: store });
    sound.unlock();

    const ok = sound.rackRoll(1.4, 3, 7);
    const loop = made.find((m) => m.loop === true);
    check("F1 rackRoll: a looped noise, from now, for the trip",
        ok === true && loop && Math.abs(loop.t - 1.005) < 1e-9 && sound._rolls.has(7));

    const before = made.length;
    check("F2 rackEnd stops that roll now, fading, and forgets it",
        sound.rackEnd(7) === true && !sound._rolls.has(7) &&
        made.slice(before).some((m) => m.fade) && sound.rackEnd(7) === false);

    check("F3 rackClick plays the knock (synthesised until the recordings load)",
        sound.rackClick(2, true) === true && sound.rackClick(2, false) === true);

    sound.setMuted(true);
    check("F4 muted, the rack is silent", sound.rackRoll(1, 3, 8) === false &&
        sound.rackClick(2, true) === false && !sound._rolls.has(8));

    check("F5 the run under the table is shorter now: the rack's roll takes over",
        ROLL_AWAY_SECONDS < C.UNDER_FAR + 0.3 && ROLL_AWAY_SECONDS >= C.UNDER_NEAR + 0.2);

    // The owner asked for a real rolling sound: once the recordings
    // have loaded, the roll is a recording of a ball rolling on wood.
    sound.setMuted(false);
    sound.ctx.currentTime += 1;
    const recording = { sampleRate: 8000, length: 8000 * 12, getChannelData: () => new Float32Array(8000 * 12) };
    sound.sprite = { buffer: recording, shift: 0 };
    const at = made.length;
    sound.rackRoll(1.4, 3, 9);
    const rolled = made.slice(at).filter((m) => m.t !== undefined);
    check("F6 with the recordings loaded, the rack's roll is the recorded loop, not noise",
        rolled.length === 1 && rolled[0].buffer === recording && rolled[0].loop === true &&
        rolled[0].loopStart === TABLE_SPRITE_LOOPS.roll[0] && sound._rolls.has(9) &&
        sound._rolls.get(9).lfo === null);
    const stopsBefore = made.filter((m) => m.stop !== undefined).length;
    check("F7 and the ball stopping ends it",
        sound.rackEnd(9) === true && made.filter((m) => m.stop !== undefined).length === stopsBefore + 1);
}

// ============================================================
section("G. the wiring");
// ============================================================

{
    const main = read("src/game3d/main3d.js");
    const at = main.indexOf("new BallReturn({");
    const around = main.slice(Math.max(0, at - 600), at + 600);

    check("G1 main3d builds the rack with the scene, the game, the table's " +
        "materials and the sound - in a try of its own",
        at > 0 &&
        /scene: pool\.scene/.test(around) && /gameplay,/.test(around) &&
        /materials: pool\.table && pool\.table\.materials/.test(around) &&
        /sound: gameSound/.test(around) &&
        /visual: true/.test(around) &&
        /try \{\s*new BallReturn/.test(around) && /\[rack\] setup failed/.test(around));

    const scene = new THREE.Scene();
    let earlier = 0;
    scene.onBeforeRender = () => { earlier += 1; };
    const rack = new BallReturn({ scene, gameplay: { pockets: { pocketed: new Set(), animating: new Map() } } });
    scene.onBeforeRender({}, scene, new THREE.PerspectiveCamera(), null);
    check("G2 it moves on the scene's onBeforeRender, after the hook already there",
        earlier === 1 && rack._last !== null);
    rack.dispose();
    scene.onBeforeRender({}, scene, new THREE.PerspectiveCamera(), null);
    check("G3 and lets go of it on dispose", earlier === 2 && rack._hook === null);

    const serverFiles = [];
    const walk = (dir) => {
        for (const name of fs.readdirSync(path.join(ROOT, dir))) {
            const rel = path.join(dir, name);
            const stat = fs.statSync(path.join(ROOT, rel));
            if (stat.isDirectory()) {
                if (name !== "node_modules") walk(rel);
            } else if (name.endsWith(".js")) {
                serverFiles.push(rel);
            }
        }
    };
    walk("server");
    check("G4 the server never builds one",
        serverFiles.every((f) => !/BallReturn/.test(read(f))));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);

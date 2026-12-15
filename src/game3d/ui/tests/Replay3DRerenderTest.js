// ============================================================
// REPLAY 3D RE-RENDER (2026-12-15, defect B)
// ============================================================
//   A. interpolateClipFrame: smooth between recorded frames,
//      pocket drop, clamping, malformed input.
//   B. replay3DPlan: table-less shots identified for skipping.
//   C. Replay3DPlayer over a fake THREE: scene builds, balls
//      placed/hidden, cue stick on aim, dispose releases.
//   D. ReplaysView full-match 3D: shots play in order, a
//      table-less shot is skipped honestly, finish reported.
//   E. Clip 3D + pause/resume/speed/stop; 3D failure keeps 2D.
//   F. Source pins: lazy import (no static Three in the view),
//      geometry literals match the live table/ball.
//
// Run: node src/game3d/ui/tests/Replay3DRerenderTest.js

import fs from "node:fs";

import ReplaysView, { replay3DCaption } from "../ReplaysView.js";
import Replay3DPlayer, {
    REPLAY_TABLE,
    interpolateClipFrame,
    replay3DPlan
} from "../Replay3DPlayer.js";
import {
    makeDocument, allText
} from "./ProgressionUiTestSupport.js";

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

const flush = async () => {
    for (let i = 0; i < 5; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
};

function buttons(root) {
    const found = [];
    const walk = (node) => {
        if (node.tagName === "BUTTON") {
            found.push(node);
        }
        for (const child of node.children || []) {
            walk(child);
        }
    };
    walk(root);
    return found;
}
const buttonNamed = (root, text) =>
    buttons(root).find((b) => String(b.textContent).includes(text));

const clipFor = (shotNumber, durationMs = 1000) => ({
    kind: "shot-clip",
    shotNumber,
    durationMs,
    fps: 12,
    fidelity: "recorded-next-table",
    frames: [
        { tMs: 0, phase: "aim",
            cue: { x: 0, z: 2, visible: true },
            balls: [{ number: 1, x: 0, z: 0, visible: true },
                { number: 8, x: 1, z: -1, visible: true }] },
        { tMs: durationMs, phase: "settle",
            cue: { x: 0, z: 0.4, visible: true },
            balls: [{ number: 1, x: 2.4, z: -4.8, visible: false },
                { number: 8, x: 1.2, z: -1, visible: true }] }
    ]
});

console.log("\nREPLAY 3D RE-RENDER\n");

section("A. interpolateClipFrame");
{
    const clip = clipFor(1);
    const mid = interpolateClipFrame(clip, 500);
    check("A1 midpoint interpolates cue + balls",
        Math.abs(mid.cue.z - 1.2) < 1e-9 &&
        Math.abs(mid.balls[0].x - 1.2) < 1e-9 &&
        mid.phase === "aim", JSON.stringify(mid));
    check("A2 potted ball drops over the final span",
        mid.balls[0].visible === true &&
        Math.abs(mid.balls[0].drop - 0.5) < 1e-9 &&
        interpolateClipFrame(clip, 1000).balls[0].drop === 1);
    const wild = interpolateClipFrame({
        durationMs: 10,
        frames: [{ tMs: 0, phase: "aim",
            cue: { x: 99, z: -99, visible: true }, balls: [] }]
    }, 99999);
    check("A3 stray coordinates clamp to the table, t clamps",
        wild.tMs === 10 && wild.cue.x <= 2.6 && wild.cue.z >= -5);
    check("A4 malformed clips yield an empty frame, no throw",
        interpolateClipFrame(null, 5).balls.length === 0 &&
        interpolateClipFrame({ frames: "x" }, NaN).cue === null);
}

section("B. replay3DPlan");
{
    const plan = replay3DPlan([
        { n: 1, table: { cue: { x: 0, z: 0 }, balls: [] } },
        { n: 2, table: null },
        { n: "x" },
        null
    ]);
    check("B1 plan keeps numbered shots, flags table-less",
        plan.length === 2 && plan[0].hasTable === true &&
        plan[1].hasTable === false && plan[1].shotNumber === 2);
}

section("C. Replay3DPlayer over fake THREE");
{
    class Vec {
        constructor(x = 0, y = 0, z = 0) {
            this.x = x; this.y = y; this.z = z;
        }
        set(x, y, z) { this.x = x; this.y = y; this.z = z; }
    }
    class Obj {
        constructor() {
            this.children = [];
            this.position = new Vec();
            this.scale = new Vec(1, 1, 1);
            this.rotation = { x: 0, y: 0, z: 0 };
            this.visible = true;
        }
        add(...kids) { this.children.push(...kids); }
        rotateOnWorldAxis(axis, angle) {
            this.rolled = (this.rolled || 0) + angle;
        }
        traverse(fn) {
            fn(this);
            for (const kid of this.children) {
                if (kid.traverse) {
                    kid.traverse(fn);
                } else {
                    fn(kid);
                }
            }
        }
    }
    class Mesh extends Obj {
        constructor(geometry, material) {
            super();
            this.geometry = geometry;
            this.material = material;
        }
    }
    const disposed = { geometry: 0, material: 0, renderer: 0 };
    const geo = () => ({ dispose() { disposed.geometry += 1; } });
    const fakeThree = {
        WebGLRenderer: class {
            constructor() {
                this.domElement = { style: {}, parentNode: null };
                this.shadowMap = {};
            }
            setPixelRatio() {}
            setSize(w, h) { this.size = [w, h]; }
            render(scene, camera) { this.rendered = [scene, camera]; }
            dispose() { disposed.renderer += 1; }
            forceContextLoss() { this.lost = true; }
        },
        Scene: class extends Obj {},
        Group: class extends Obj {},
        Mesh,
        Color: class { constructor(hex) { this.hex = hex; } },
        PerspectiveCamera: class extends Obj {
            constructor(fov, aspect) {
                super(); this.fov = fov; this.aspect = aspect;
            }
            lookAt() {}
            updateProjectionMatrix() {}
        },
        HemisphereLight: class extends Obj {},
        DirectionalLight: class extends Obj {
            constructor() {
                super();
                this.shadow = {
                    mapSize: { set() {} }, camera: {}
                };
            }
        },
        MeshStandardMaterial: class {
            constructor(opts) { Object.assign(this, opts); }
            dispose() { disposed.material += 1; }
        },
        BoxGeometry: class { constructor() { return geo(); } },
        CylinderGeometry: class { constructor() { return geo(); } },
        SphereGeometry: class { constructor() { return geo(); } },
        Vector3: Vec,
        PCFSoftShadowMap: 1
    };
    const host = {
        children: [], clientWidth: 600, clientHeight: 400,
        appendChild(node) {
            node.parentNode = this;
            this.children.push(node);
        },
        removeChild(node) {
            this.children = this.children.filter((c) => c !== node);
        }
    };
    const player = new Replay3DPlayer(host, {
        three: fakeThree,
        ballTexture: () => null,
        ballColor: () => 0x123456
    });
    check("C1 canvas mounted, renderer sized to host",
        host.children.length === 1 &&
        player.renderer.size.join() === "600,400");
    const frame = player.draw(clipFor(1), 0, { dir: [0, -1] });
    check("C2 aim frame places cue + balls, cue stick shown",
        frame.phase === "aim" &&
        player.balls.get(0).visible === true &&
        player.balls.get(0).position.z === 2 &&
        player.balls.get(1).visible === true &&
        player.balls.get(2).visible === false &&
        player.cueStick.visible === true &&
        Boolean(player.renderer.rendered));
    player.draw(clipFor(1), 1000, { dir: [0, -1] });
    check("C3 settle frame sinks the potted ball, stick gone",
        player.balls.get(1).position.y < 0 &&
        player.cueStick.visible === false &&
        player.balls.get(0).rolled > 0);
    player.dispose();
    check("C4 dispose releases renderer + resources, canvas out",
        disposed.renderer === 1 && disposed.geometry > 0 &&
        disposed.material > 0 && host.children.length === 0);
}

section("D. full-match 3D playback");
{
    let nowMs = 0;
    let queue = [];
    const draws = [];
    const clipCalls = [];
    const shots = [1, 2, 3].map((n) => ({
        n, userId: "u1", dir: [0, -1], power: 0.5,
        potted: n === 1 ? [1] : [], foul: false,
        table: n === 2 ? null
            : { cue: { x: 0, z: 2 }, balls: [] }
    }));
    const client = {
        async getMyReplays() { return { ok: true, replays: [] }; },
        async getReplay() {
            return { ok: true, replay: {
                matchId: "m-1",
                players: [{ userId: "u1", username: "Me" }],
                shots,
                entry_fee: 9999, pot_amount: 8888
            } };
        },
        async getShotClip(matchId, shotNumber) {
            clipCalls.push(shotNumber);
            if (shotNumber === 2) {
                return { ok: false, reason: "CLIP_TABLE_MISSING" };
            }
            return { ok: true, clip: clipFor(shotNumber) };
        }
    };
    const view = new ReplaysView({
        ws5Client: client,
        document: makeDocument(),
        now: () => nowMs,
        requestFrame: (fn) => { queue.push(fn); return queue.length; },
        cancelFrame: () => {},
        createReplay3DPlayer: async () => ({
            draw(clip, tMs) {
                draws.push(`${clip.shotNumber}@${Math.round(tMs)}`);
                return { phase: tMs < 500 ? "aim" : "settle" };
            },
            resize() {},
            dispose() {}
        })
    });
    await view.load("m-1");
    check("D1 full-match 3D button offered, no money rendered",
        Boolean(buttonNamed(view.element,
            "PLAY FULL MATCH IN 3D")) &&
        !allText(view.element).includes("9999") &&
        !allText(view.element).includes("8888"));

    const started = await view.playFullMatch3D();
    check("D2 playback starts at shot 1 on the stage",
        started.ok === true && view.play3d.shotNumber === 1 &&
        view.play3d.playing === true &&
        allText(view.element).includes("3D REPLAY") &&
        allText(view.element).includes("interpolated, not"));

    const pump = async (ms) => {
        nowMs += ms;
        const pending = queue;
        queue = [];
        for (const fn of pending) {
            fn(nowMs);
        }
        await flush();
    };
    await pump(400);
    check("D3 clock advances the shot, caption follows",
        view.play3d.tMs === 400 &&
        replay3DCaption(view.play3d, 3).includes("shot 1 of 3"));
    await pump(700);
    check("D4 shot 2 (no table) skipped, shot 3 plays",
        view.play3d.shotNumber === 3 &&
        view.currentShot === 2 &&
        clipCalls.join() === "1,2,3",
        clipCalls.join());
    await pump(1100);
    check("D5 finish reported with the skipped shot named",
        view.play3d === null &&
        allText(view.element).includes("3D replay finished") &&
        view.statusEl.textContent.includes("2") &&
        view.statusEl.textContent.includes("no recorded table"),
        view.statusEl.textContent);
    check("D6 draws covered both renderable shots",
        draws.some((d) => d.startsWith("1@")) &&
        draws.some((d) => d.startsWith("3@")), draws.join());
}

section("E. clip 3D controls + failure fallback");
{
    let nowMs = 0;
    let queue = [];
    const client = {
        async getMyReplays() { return { ok: true, replays: [] }; },
        async getReplay() {
            return { ok: true, replay: {
                matchId: "m-2",
                players: [{ userId: "u1", username: "Me" }],
                shots: [{ n: 1, userId: "u1", dir: [0, -1],
                    potted: [], table: { cue: { x: 0, z: 2 },
                        balls: [] } }]
            } };
        },
        async getShotClip() {
            return { ok: true, clip: clipFor(1) };
        }
    };
    const view = new ReplaysView({
        ws5Client: client,
        document: makeDocument(),
        now: () => nowMs,
        requestFrame: (fn) => { queue.push(fn); return queue.length; },
        cancelFrame: () => {},
        createReplay3DPlayer: async () => ({
            draw: () => ({ phase: "aim" }), resize() {}, dispose() {}
        })
    });
    await view.load("m-2");
    await view.loadClip();
    check("E1 clip section offers PLAY IN 3D beside 2D",
        Boolean(buttonNamed(view.element, "PLAY IN 3D")) &&
        Boolean(buttonNamed(view.element, "PLAY CLIP")));
    await view.playClip3D();
    nowMs += 300;
    const pending = queue; queue = [];
    pending.forEach((fn) => fn(nowMs));
    check("E2 clip plays in 3D", view.play3d.tMs === 300 &&
        view.play3d.mode === "clip");
    view.pause3D();
    check("E3 pause holds the frame",
        view.play3d.playing === false && view.play3d.tMs === 300);
    check("E4 speed cycles through slow-mo 0.25x",
        view.cycleSpeed3D().speed === 0.5 &&
        view.cycleSpeed3D().speed === 0.25);
    view.resume3D();
    check("E5 resume plays again", view.play3d.playing === true);
    view.stop3D();
    check("E6 stop closes the stage",
        view.play3d === null &&
        !allText(view.element).includes("3D REPLAY"));

    const failing = new ReplaysView({
        ws5Client: client,
        document: makeDocument(),
        createReplay3DPlayer: async () => {
            throw new Error("no webgl");
        }
    });
    await failing.load("m-2");
    const result = await failing.playFullMatch3D();
    check("E7 3D failure is honest, 2D path untouched",
        result.ok === false && result.reason === "NO_3D" &&
        failing.statusEl.textContent.includes("2D clip"));
}

section("F. source pins");
{
    const viewSrc = fs.readFileSync(
        new URL("../ReplaysView.js", import.meta.url), "utf8");
    const playerSrc = fs.readFileSync(
        new URL("../Replay3DPlayer.js", import.meta.url), "utf8");
    const serverSrc = fs.readFileSync(new URL(
        "../../../../server/game/PoolMatchState.js",
        import.meta.url), "utf8");
    check("F1 view lazy-imports the player, no static Three",
        viewSrc.includes('import("./Replay3DPlayer.js")') &&
        !/^import .* from "three"/m.test(viewSrc));
    const playerImports = playerSrc.split("\n")
        .filter((line) => line.startsWith("import") ||
            line.includes("from \""))
        .join("\n");
    check("F2 player has no physics/network/money imports",
        !/rapier|physics|network|wallet/i.test(playerImports) &&
        !/\bfetch\(|WebSocket|entry_fee|pot_amount/.test(playerSrc));
    const literal = serverSrc.match(
        /^const BALL_RADIUS = ([0-9.]+);$/m);
    check("F3 ball radius literal matches the server's",
        literal && Number(literal[1]) === REPLAY_TABLE.BALL_RADIUS,
        literal && literal[1]);
    check("F4 table literals match the live play area",
        REPLAY_TABLE.PLAY_WIDTH === 4.8 &&
        REPLAY_TABLE.PLAY_LENGTH === 9.6);
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);

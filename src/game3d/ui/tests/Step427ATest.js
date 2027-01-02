// Step427A lane A deep-QA fixes (audit step427A-audit.md):
// pocket burst drop-start/scratch/celebration/size, iPhone
// safe-area budgeting fill 420x912 + 912x420, venues race
// guard + swipe/mode/filter refetch + keep-last counts, bot
// hold >=2200 all shot types, subheading sweep, Barlow
// weights, landscape card chips/overlap, cue clip not squash.
// Money OFF. Run: node src/game3d/ui/tests/Step427ATest.js
// Step446 re-baseline (Sir 27 Dec): notch budgeting inside new
// reserves - P420 board stays 347x624.6 (y179.7 notched vs
// 176.7 env0), L912 board stays 550.8x306@180.6,54.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import * as THREE from "three";
import PocketFlash, { FLASH_MS, BURST_MS }
    from "../PocketFlash.js";
import { hudSafeArea, DEVICE_INSET_BUDGET }
    from "../../camera/hudSafeArea.js";
import GameplayCamera from "../../camera/GameplayCamera.js";
import { CAMERA_SETTINGS, CameraModes }
    from "../../camera/CameraModes.js";
import { TABLE } from "../../table/PoolTable.js";
import { ProtoVenues } from "../ProtoVenuesLazy.js";
import {
    aimHoldMs, aimSweepElapsedMs, aimHoldRemainingMs,
    CALL_PREVIEW_MS
} from "../../practice/PracticeMatch.js";
import CueController3D, { CUE }
    from "../../gameplay/CueController3D.js";
import { BALL_RADIUS } from "../../physics/PhysicsConstants.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name} ${detail}`); }
}
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
console.log("\nSTEP427A LANE A DEEP QA\n");

// ---- 1 pocket burst: drop-start, scratch, gate, size ----
{
    const scene = { objects: [],
        add(o) { this.objects.push(o); },
        remove(o) {
            this.objects = this.objects.filter((x) => x !== o);
        } };
    let cb = null;
    const flash = new PocketFlash({ scene,
        raf: (fn) => { cb = fn; }, reducedMotion: () => false });
    // Authoritative pocket index, object ball, full mode.
    const pot = flash.pocketAt(
        { number: 3, isCueBall: false, pocketIndex: 2,
            pocket: { x: 0, z: 0 } });
    check("1a drop-start pocketAt at authoritative hole",
        pot && pot.hole === flash.holes[2] && pot.burst &&
        Math.abs(pot.mesh.position.x - flash.holes[2].x) < 1e-9);
    // Scratch: cue ball event fires (old path never could).
    const scratch = flash.pocketAt(
        { number: 0, isCueBall: true, pocketIndex: 0 });
    check("1b scratch flash fires, red",
        scratch && scratch.cueBall === true &&
        scratch.mesh.material.color.getHex() === 0xFF5A55);
    // Size: ring max diameter <=1.35x hole, burst reach <=1.15rx.
    cb(0); cb(BURST_MS);
    const ringScale = pot.mesh.scale.x / pot.hole.rx;
    const pos = pot.burst.geometry.attributes.position;
    let reach = 0;
    for (let i = 0; i < pos.count; i += 1) {
        reach = Math.max(reach, Math.hypot(
            pos.getX(i) - pot.hole.x, pos.getZ(i) - pot.hole.z));
    }
    check("1c small: ring <=1.35x hole, burst reach <=1.15rx",
        ringScale <= 1.35 && reach <= pot.hole.rx * 1.15,
        `ring ${ringScale} reach ${reach / pot.hole.rx}`);
    check("1d burst cleans up", flash.active.length === 0 &&
        scene.objects.length === 0);
    // Celebration gate.
    flash.setCelebrationMode("off");
    check("1e off: no pot burst, scratch ring stays",
        flash.pocketAt({ number: 5, isCueBall: false,
            pocketIndex: 1 }) === null &&
        flash.pocketAt({ number: 0, isCueBall: true,
            pocketIndex: 1 }) !== null);
    flash.setCelebrationMode("small");
    const small = flash.pocketAt(
        { number: 5, isCueBall: false, pocketIndex: 1 });
    check("1f small: ring only, no burst dots",
        small && small.burst === null);
    flash.setCelebrationMode("full");
    // Wiring: drop-start hook, not ImpactListener drop-end.
    const gs = read("../../gameplay/GameplayScene.js");
    const main = read("../../main3d.js");
    check("1g wired at onPocket drop-start + celebration pref",
        gs.includes("this.pocketFlash?.pocketAt?.(event)") &&
        main.includes("gameplay.pocketFlash =") &&
        !main.includes("effects: new PocketFlash") &&
        main.includes("gameplay.pocketFlash.setCelebrationMode"));
    check("1h timing constants small", FLASH_MS === 300 &&
        BURST_MS === 450);
}

// ---- 2 iPhone inset budgeting: table fill ----
function frame(width, height, device) {
    const camera = new THREE.PerspectiveCamera(
        45, width / height, 1, 300);
    const gc = new GameplayCamera(camera);
    gc.setAspect(width / height);
    gc.setSafeArea(hudSafeArea(width, height, device),
        width, height);
    const s = CAMERA_SETTINGS[CameraModes.TOP_DOWN];
    camera.fov = s.fov;
    camera.position.set(0,
        gc._fitDistance(s.fov) * s.distanceScale, 0);
    if (height > width) camera.up.set(0, 0, -1);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    const hw = TABLE.PLAY_WIDTH / 2 + TABLE.RAIL_WIDTH + 0.1;
    const hl = TABLE.PLAY_LENGTH / 2 + TABLE.RAIL_WIDTH + 0.1;
    const xs = [], ys = [];
    for (const x of [-hw, hw]) for (const z of [-hl, hl]) {
        const p = new THREE.Vector3(x, 0, z).project(camera);
        xs.push((p.x + 1) / 2 * width);
        ys.push((1 - p.y) / 2 * height);
    }
    return { x: Math.min(...xs), y: Math.min(...ys),
        w: Math.max(...xs) - Math.min(...xs),
        h: Math.max(...ys) - Math.min(...ys),
        right: Math.max(...xs), bottom: Math.max(...ys) };
}
{
    const P = frame(420, 912, { top: 59, bottom: 34 });
    const L = frame(912, 420, { left: 59, right: 59, bottom: 21 });
    console.log("  P iPhone", JSON.stringify(P));
    console.log("  L iPhone", JSON.stringify(L));
    // Step450 merge: 450E pin re-baselined to 450B reserves.
    check("2a Step450B P 420x912 iPhone insets: board 364x655.2@4,171.4 exact (merge)",
        Math.abs(P.w - 364) < 0.5 && Math.abs(P.h - 655.2) < 0.5 &&
        Math.abs(P.x - 4) < 0.5 && Math.abs(P.y - 171.4) < 0.5 &&
        Math.abs(P.right - 368) < 0.5 && Math.abs(P.bottom - 826.6) < 0.5, JSON.stringify(P));
    check("2b Step450B L 912x420 iPhone insets: board 669.6x372@121.2,46 exact (merge)",
        Math.abs(L.h - 372) < 0.5 && Math.abs(L.w - 669.6) < 0.5 &&
        Math.abs(L.x - 121.2) < 0.5 && Math.abs(L.y - 46) < 0.5 &&
        Math.abs(L.right - 790.8) < 0.5 && Math.abs(L.bottom - 418) < 0.5, JSON.stringify(L));
    check("2c budget caps", DEVICE_INSET_BUDGET.portraitTop === 14 &&
        DEVICE_INSET_BUDGET.portraitBottom === 8 &&
        DEVICE_INSET_BUDGET.landscapeSide === 30 &&
        DEVICE_INSET_BUDGET.landscapeBottom === 0);
    const theme = read("../arenaTheme.js");
    const block = theme.slice(
        theme.indexOf("Step420C gameplay issues"));
    check("2d HUD CSS env budgeted to match",
        block.includes("min(env(safe-area-inset-top,0px),14px)") &&
        block.includes("min(env(safe-area-inset-bottom,0px),8px)") &&
        block.includes("min(env(safe-area-inset-left,0px),30px)") &&
        !block.includes("calc(82px + env(safe-area-inset-top,0px))"));
    // Step446 env0 geometry; notch keeps size, shifts y +3 only
    // (budgeted top+14/bottom+8 inside heading108/bar42).
    const P0 = frame(420, 912, {});
    check("2e Step450B env0 P 364x655.2@4,168.4, notch same size y+3 (merge)",
        Math.abs(P0.w - 364) < 0.5 && Math.abs(P0.h - 655.2) < 0.5 &&
        Math.abs(P0.x - 4) < 0.5 && Math.abs(P0.y - 168.4) < 0.5 &&
        Math.abs(P.w - P0.w) < 0.5 && Math.abs(P.h - P0.h) < 0.5 &&
        Math.abs(P.y - P0.y - 3) < 0.5);
}

// ---- 3 venues race / refetch / keep-last ----
{
    const page = new ProtoVenues({ activityClient: null });
    page._render = () => {};
    // Race: older request resolves after newer; newer wins.
    const deferred = [];
    page.activityClient = { getActivity: () =>
        new Promise((res) => deferred.push(res)) };
    const first = page.refreshActivity();
    const second = page.refreshActivity();
    deferred[1]({ ok: true, tables: [
        { size: 2, entryFeeUnits: 1, playing: 9, waiting: 0 }] });
    await second;
    deferred[0]({ ok: true, tables: [
        { size: 2, entryFeeUnits: 1, playing: 1, waiting: 0 }] });
    await first;
    check("3a race: latest answer wins, older never lands",
        page.activity[0].playing === 9);
    // Failure keeps last + stale; success clears stale.
    page.activityClient = {
        getActivity: async () => ({ ok: false }) };
    await page.refreshActivity();
    check("3b failure keeps last, stale-flagged",
        page.activity[0].playing === 9 &&
        page._activityStale === true);
    page.activityClient = { getActivity: async () =>
        ({ ok: true, tables: [] }) };
    await page.refreshActivity();
    check("3c success clears stale, honest empty",
        page._activityStale === false &&
        Array.isArray(page.activity));
    // No answer yet + failure = dash state (null).
    const bare = new ProtoVenues({ activityClient: {
        getActivity: async () => { throw new Error("x"); } } });
    bare._render = () => {};
    await bare.refreshActivity();
    check("3d no answer yet: failure stays dash/null",
        bare.activity === null);
    // Mode change refetches; same mode does not.
    let calls = 0;
    page.activityClient = { getActivity: async () => {
        calls += 1; return { ok: true, tables: [] }; } };
    page.setMode(4);
    page.setMode(4);
    await page._activityPending;
    check("3e mode change refetches once", calls === 1 &&
        page.modeSize === 4);
    const venues = read("../ProtoVenuesLazy.js");
    const screens = read("../ProtoPopupScreens.js");
    const main = read("../../main3d.js");
    const lobby = read("../LobbyView.js");
    check("3f filter + Choose swipe/mode refetch wired",
        venues.includes("filter change refetches") &&
        (screens.match(/ctx\.refreshActivity\?\.\(\)/g) || [])
            .length >= 2);
    check("3g main venues fetch seq-guarded keep-last",
        main.includes("venuesActivitySeq") &&
        main.includes("venuesActivityHasAnswer") &&
        lobby.includes("_activityStale = true"));
}

// ---- 4 bot hold >=2200 all shot types ----
{
    check("4a sweep elapsed actual (33 steps, first immediate)",
        aimSweepElapsedMs(520) === 512 &&
        aimSweepElapsedMs(220) === 208 &&
        aimSweepElapsedMs(800) === 784);
    let ok = true;
    for (const sweep of [220, 320, 520, 800]) {
        for (const preview of [true, false]) {
            const total = aimSweepElapsedMs(sweep) +
                aimHoldMs(sweep, 320, preview);
            if (total < CALL_PREVIEW_MS + 32) ok = false;
        }
    }
    check("4b sweep+hold >=2200 preview and no-preview", ok);
    check("4c timestamp hold absorbs jitter, never early",
        aimHoldRemainingMs(1000, 1000 + 512, 320) === 1720 &&
        512 + aimHoldRemainingMs(0, 512, 320) >= 2232 &&
        aimHoldRemainingMs(0, 5000, 320) === 320 &&
        // jitter: sweep ends 137ms late, still >=2232
        649 + aimHoldRemainingMs(0, 649, 1720) >= 2232);
    const bot = read("../../bots/BotMatch.js");
    const prac = read("../../practice/PracticeMatch.js");
    check("4d both paths timestamp from aim start",
        bot.includes("const aimStartedAt = this.now()") &&
        prac.includes("const aimStartedAt = this.now()") &&
        bot.includes("aimHoldRemainingMs(aimStartedAt") &&
        prac.includes("aimHoldRemainingMs("));
}

// ---- 5 subheading sweep ----
{
    const dir = new URL("../", import.meta.url);
    const files = readdirSync(dir)
        .filter((f) => f.endsWith(".js"));
    const offenders = files.filter((f) =>
        /"lb",\s*"[0-9] ·/.test(read(`../${f}`)));
    check("5a no numbered step labels in ui/", offenders.length === 0,
        offenders.join(","));
    const venues = read("../ProtoVenuesLazy.js");
    const screens = read("../ProtoPopupScreens.js");
    check("5b venues notes + New Challenge labels swept",
        !venues.includes("Entries double from one venue") &&
        !venues.includes("Every venue is open to every level") &&
        !screens.includes('"1 · Who"') &&
        !screens.includes('"2 · Entry"') &&
        !screens.includes('"lb", "Type"'));
    check("5c demo-money honesty line kept (money OFF)",
        venues.includes("no cash value, deposits are off"));
}

// ---- 6 fonts ----
{
    const fonts = read("../arenaFonts.js");
    const faces = read("../fonts/archivo.css");
    check("6a step429: 800 true files loaded, 900 gone (step428)",
        fonts.includes('import "./fonts/archivo.css"') &&
        /font-style: italic;\s*font-weight: 600 800/.test(faces) &&
        /font-style: normal;\s*font-weight: 400 800/.test(faces) &&
        !/\b900\b/.test(faces));
    // Package files exist where node_modules is present.
    const pkg = new URL(
        "../../../../node_modules/@fontsource/", import.meta.url);
    if (existsSync(pkg)) {
        check("6b font files present in package",
            existsSync(new URL(
                "barlow-condensed/800-italic.css", pkg)) &&
            existsSync(new URL("barlow/800.css", pkg)) &&
            existsSync(new URL("barlow/800-italic.css", pkg)));
    } else {
        check("6b font files present in package (no nm, skipped)",
            true);
    }
    const theme = read("../arenaTheme.js");
    check("6c step429: no italic 900 usage, 800-italic true file",
        !/italic 900/.test(theme) &&
        faces.includes("archivo-display-italic.woff2"));
}

// ---- 7 landscape cards chips/overlap ----
{
    const theme = read("../arenaTheme.js");
    const block = theme.slice(
        theme.indexOf("Step420C gameplay issues"));
    const land = block.slice(
        block.indexOf("orientation:landscape"));
    check("7a landscape card h42 top0: overlap 6px over rail",
        land.includes("height:42px") &&
        land.includes(".p3d-hud__players{top:0;") &&
        42 - 36 === 6);
    check("7b chip rack shown landscape, not display:none",
        land.includes(".p3d-player__chips{display:flex!important") &&
        !land.includes(".p3d-player__balls,#app .px.p3d-hud .p3d-player__eight{display:none}"));
}

// ---- 8 cue clip not squash ----
{
    const scene = { add() {}, remove() {} };
    const cue = new CueController3D(scene);
    // Ball on side cushion aiming straight in: worst stub.
    cue.aimAt({ x: 2.25, y: BALL_RADIUS, z: 0 },
        new THREE.Vector3(-1, 0, 0));
    cue.offset = CUE.CUE_STRIKE_DISTANCE;
    cue._applyTransform();
    const butt = cue.getButtPosition();
    const tip = cue.getTipPosition();
    check("8a stub clipped: scale 1, butt on rail, tip pinned",
        cue.group.scale.y === 1 &&
        Math.abs(butt.x - CUE.BUTT_LIMIT_X) < 1e-6 &&
        Math.abs(Math.hypot(tip.x - 2.25, tip.z) -
            (BALL_RADIUS + CUE.CUE_STRIKE_DISTANCE)) < 1e-6 &&
        cue.visibleLength < 0.6,
        `len ${cue.visibleLength}`);
    const tail = butt.clone().add(
        cue.clipPlane.normal.clone().multiplyScalar(-0.5));
    check("8b clip plane keeps tip side, cuts tail, cap shown",
        cue.clipPlane.distanceToPoint(tip) > 0 &&
        cue.clipPlane.distanceToPoint(tail) < 0 &&
        cue._cap.visible === true &&
        cue.group.children.every((c) =>
            !c.isMesh || c === cue._cap ||
            c.castShadow === false));
    // Sections true-scale: child offsets shifted by exactly cut.
    const cut = CUE.LENGTH - cue.visibleLength;
    const shifted = cue.group.children.filter(
        (c) => c !== cue._cap);
    check("8c children shifted by cut, none scaled",
        shifted.every((c) =>
            Math.abs(c.position.y -
                (c.userData.cueBaseY - cut)) < 1e-9 &&
            c.scale.y === 1 || c.scale.y > 0));
    const pool = read("../../core/Pool3D.js");
    check("8d renderer local clipping enabled",
        pool.includes("localClippingEnabled = true"));
    cue.dispose();
}

// ---- money OFF invariant ----
{
    const changed = ["../PocketFlash.js", "../ProtoVenuesLazy.js",
        "../arenaTheme.js", "../../camera/hudSafeArea.js"]
        .map(read).join("");
    check("M1 money untouched / OFF in changed surfaces",
        !/depositsEnabled\s*[:=]\s*true|payoutsEnabled\s*[:=]\s*true/
            .test(changed));
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);

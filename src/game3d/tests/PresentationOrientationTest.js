// ============================================================
// FORCED PRESENTATION ORIENTATION (2026-12-15, section 2)
// ============================================================
//
// Real values, not source text: the shared preference
// resolution, the camera branch under a forced orientation in
// both mismatch shapes, the safe-area letterbox rules, the
// mid-shot deferral, and the opportunistic device lock.
//
// Run: node src/game3d/tests/PresentationOrientationTest.js

import {
    normalizePreferences,
    validatePreferencePatch,
    mergePreferences,
    defaultOrientation,
    resolvePreferences,
    presentationLayout
} from "../../../shared/preferences/preferences.js";

import GameplayCamera from "../camera/GameplayCamera.js";
import { hudSafeArea } from "../camera/hudSafeArea.js";
import {
    applyPresentationClasses,
    attemptOrientationLock,
    presentationSwitchDeferred
} from "../camera/presentationOrientation.js";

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

console.log("\nFORCED PRESENTATION ORIENTATION\n");

// ============================================================
section("A. defaults: portrait on touch/phone, landscape on desktop");
// ============================================================

check("A1 phone portrait viewport defaults portrait",
    defaultOrientation({ touch: true, width: 390, height: 844 }) ===
        "portrait");
check("A2 phone held sideways still defaults portrait",
    defaultOrientation({ touch: true, width: 844, height: 390 }) ===
        "portrait");
check("A3 desktop defaults landscape",
    defaultOrientation({ touch: false, width: 1920, height: 1080 }) ===
        "landscape");
check("A4 large touch screen is a desktop here",
    defaultOrientation({ touch: true, width: 1920, height: 1080 }) ===
        "landscape");
check("A5 no measurement, touch assumed phone",
    defaultOrientation({ touch: true }) === "portrait");
check("A6 no measurement, no touch is landscape",
    defaultOrientation({}) === "landscape");

// ============================================================
section("B. read order: account, then local, then default");
// ============================================================

{
    const resolved = resolvePreferences({
        account: { orientation: "landscape", sound: null,
            haptics: null, allowWatch: false },
        local: { orientation: "portrait", sound: false,
            haptics: null, allowWatch: true },
        device: { touch: true, width: 390, height: 844 }
    });

    check("B1 account orientation wins over local",
        resolved.orientation === "landscape" &&
        resolved.sources.orientation === "account");
    check("B2 local sound fills the account gap",
        resolved.sound === false &&
        resolved.sources.sound === "local");
    check("B3 haptics falls to the default (on)",
        resolved.haptics === true &&
        resolved.sources.haptics === "default");
    check("B4 account allowWatch false is honoured",
        resolved.allowWatch === false &&
        resolved.sources.allowWatch === "account");
}

{
    const resolved = resolvePreferences({
        device: { touch: true, width: 390, height: 844 }
    });
    // Step420B issue 11: design default Auto (follows phone).
    check("B5 brand-new phone player: Auto, all on",
        resolved.orientation === "auto" &&
        resolved.sound === true && resolved.haptics === true &&
        resolved.allowWatch === true);
}

// ============================================================
section("C. normalisation and patch validation");
// ============================================================

check("C1 unknown keys dropped, bad values null",
    JSON.stringify(normalizePreferences({
        orientation: "diagonal", sound: "yes",
        allowWatch: false, balance: 999
    })) === JSON.stringify({
        orientation: null, sound: null, soundVolume: null,
        // leftHanded added Step214 missing-screens;
        // Step420B design Settings keys follow.
        haptics: null, allowWatch: false, leftHanded: null,
        bigBallNumbers: null, shotCelebrations: null,
        clockTick: null, alertChallenges: null,
        alertKnockout: null,
        // Step427: equipped board design id.
        boardDesign: null
    }));
check("C2 non-object normalises to all null",
    normalizePreferences("portrait").orientation === null);
check("C3 valid patch accepted",
    validatePreferencePatch({ orientation: "landscape" }).ok);
check("C4 null clears a field",
    validatePreferencePatch({ orientation: null }).ok &&
    mergePreferences({ orientation: "landscape" },
        { orientation: null }).orientation === null);
check("C5 unknown key refused by name",
    validatePreferencePatch({ balance: 1 }).errors
        .includes("UNKNOWN_KEY:balance"));
check("C6 wrong type refused by name",
    validatePreferencePatch({ sound: "off" }).errors
        .includes("INVALID_VALUE:sound"));
check("C7 empty patch refused",
    !validatePreferencePatch({}).ok);

// ============================================================
section("D. layout cases");
// ============================================================

check("D1 portrait in tall viewport is native",
    presentationLayout("portrait", 390, 844).mode === "native");
check("D2 landscape in wide viewport is native",
    presentationLayout("landscape", 1920, 1080).mode === "native");
// Step460A FINAL ratio: PC landscape, phone held shape.
check("D3 stored portrait in wide PC still landscape (460A final)",
    presentationLayout("portrait", 1920, 1080).mode === "native" &&
    presentationLayout("portrait", 1920, 1080).orientation === "landscape");
check("D4 phone portrait upright, landscape sideways (460A final)",
    presentationLayout("landscape", 390, 844).orientation === "portrait" &&
    presentationLayout("portrait", 844, 390).orientation === "landscape");

// ============================================================
section("E. camera branch is forced, fit letterboxes");
// ============================================================

function fakeCamera() {
    return {
        aspect: 1,
        fov: 50,
        upValue: null,
        position: { set() {}, copy() {} },
        up: {
            set(x, y, z) { this.value = [x, y, z]; }
        },
        updateProjectionMatrix() {},
        lookAt() {},
        setViewOffset() {},
        clearViewOffset() {}
    };
}

{
    // Wide desktop viewport, portrait forced.
    const cam = new GameplayCamera(fakeCamera());
    cam.setAspect(1920 / 1080);
    check("E1 wide viewport derives landscape before forcing",
        cam.isPortrait === false);
    check("E2 forcing portrait changes the branch",
        cam.setPresentationOrientation("portrait") === true &&
        cam.isPortrait === true);
    check("E3 yaw follows the forced branch",
        cam.viewYaw === -Math.PI / 2);
    const extents = cam._extents();
    check("E4 extents swap: length is vertical",
        extents.vertical > extents.horizontal,
        JSON.stringify(extents));
    check("E5 fit distance is finite and positive",
        Number.isFinite(cam._fitDistance(24)) &&
        cam._fitDistance(24) > 0);
    check("E6 clearing the force restores derivation",
        cam.setPresentationOrientation(null) === true &&
        cam.isPortrait === false);
    check("E7 re-setting the same value is a no-op",
        cam.setPresentationOrientation(null) === false);
    check("E8 a bad value clears rather than sticks",
        cam.setPresentationOrientation("diagonal") === false &&
        cam.presentationOrientation === null);
}

{
    // Tall phone viewport, landscape forced.
    const cam = new GameplayCamera(fakeCamera());
    cam.setAspect(390 / 844);
    check("E9 tall viewport derives portrait before forcing",
        cam.isPortrait === true);
    cam.setPresentationOrientation("landscape");
    check("E10 forcing landscape changes the branch",
        cam.isPortrait === false && cam.viewYaw === 0);
    const extents = cam._extents();
    check("E11 extents swap: length is horizontal",
        extents.horizontal > extents.vertical,
        JSON.stringify(extents));
}

// ============================================================
section("F. safe area letterbox rules");
// ============================================================

{
    const native = hudSafeArea(390, 844, {}, null);
    const forcedSame = hudSafeArea(390, 844, {}, "portrait");
    check("F1 forced matching the shape changes nothing",
        JSON.stringify(native) === JSON.stringify(forcedSame));

    const letterbox = hudSafeArea(390, 844, {}, "landscape");
    // Step446 (Sir 27 Dec): letterbox heading54 / panel60 / sides6.
    check("F2 letterbox reserves Step458A landscape top58 bottom3",
        letterbox.top === 58 && letterbox.bottom === 3,
        JSON.stringify(letterbox));
    check("F3 letterbox sides exactly 52 slim columns (Step450B)",
        letterbox.left === 52 && letterbox.right === 52);
    check("F4 letterbox centres the band",
        letterbox.alignY === 0.5 && letterbox.tight === true);

    const pillarbox = hudSafeArea(1920, 1080, {}, "portrait");
    // RE-BASELINED Step446 (Sir 27 Dec 2026): pillarbox portrait
    // insets top108 bottom42 left4, right rail reserve clamped
    // 64+6=70 at wide widths. All four sides pinned exactly.
    // Step460A FINAL ratio: PC stored portrait, landscape reserves.
    // RE-BASELINED 31 Dec (phoneFit.js): bigger table, 104/120/66/120.
    check("F5 PC stored portrait landscape reserves (460A final)",
        pillarbox.top === 104 && pillarbox.right === 120 &&
        pillarbox.bottom === 66 && pillarbox.left === 120,
        JSON.stringify(pillarbox));
    check("F6 PC landscape board centred",
        pillarbox.alignX === 0.5 || pillarbox.left === pillarbox.right);

    const desktop = hudSafeArea(1920, 1080, {}, null);
    const forcedDesktop = hudSafeArea(1920, 1080, {}, "landscape");
    check("F7 desktop landscape unchanged by forcing",
        JSON.stringify(desktop) === JSON.stringify(forcedDesktop));
}

// ============================================================
section("G. mid-shot deferral");
// ============================================================

check("G1 lobby switch applies at once",
    presentationSwitchDeferred(
        { view: "LOBBY", shotState: "BALLS_MOVING" }) === false);
check("G2 between turns applies at once",
    presentationSwitchDeferred(
        { view: "MATCH", shotState: "AIMING" }) === false);
check("G3 waiting applies at once",
    presentationSwitchDeferred(
        { view: "MATCH", shotState: "WAITING" }) === false);
check("G4 stroke in flight defers",
    presentationSwitchDeferred(
        { view: "MATCH", shotState: "SHOOTING" }) === true);
check("G5 balls moving defers",
    presentationSwitchDeferred(
        { view: "MATCH", shotState: "BALLS_MOVING" }) === true);
check("G6 powering defers",
    presentationSwitchDeferred(
        { view: "MATCH", shotState: "POWERING" }) === true);

// ============================================================
section("H. page classes and the opportunistic lock");
// ============================================================

{
    const classes = new Set();
    const app = {
        classList: {
            add: (c) => classes.add(c),
            remove: (c) => classes.delete(c)
        }
    };

    // Step460A FINAL ratio: phone upright = portrait.
    const layout = applyPresentationClasses(
        app, "landscape", 390, 844, null);
    check("H1 phone portrait classes land on the app",
        layout.mode === "native" &&
        classes.has("p3d-present-portrait") &&
        classes.has("p3d-present-native"));

    applyPresentationClasses(app, "portrait", 390, 844, null);
    check("H2 switching replaces, never stacks",
        classes.has("p3d-present-portrait") &&
        classes.has("p3d-present-native") &&
        !classes.has("p3d-present-letterbox") &&
        classes.size === 3); // + Step458A board class
}

{
    let locked = null;
    const nav = {
        screen: {
            orientation: {
                lock: async (value) => { locked = value; }
            }
        }
    };
    check("H3 lock attempted with the chosen orientation",
        await attemptOrientationLock("landscape", nav) === true &&
        locked === "landscape");

    const refusing = {
        screen: {
            orientation: {
                lock: async () => {
                    throw new Error("not fullscreen");
                }
            }
        }
    };
    check("H4 a refused lock resolves false, never throws",
        await attemptOrientationLock("portrait", refusing) ===
            false);
    check("H5 no lock API resolves false",
        await attemptOrientationLock("portrait", {}) === false);
    check("H6 a bad orientation is never locked",
        await attemptOrientationLock("diagonal", nav) === false);
}

{
    // Step 334: the FinalMatch board rotate button emits
    // p3d:rotate. Step424C: main3d must flip the APPLIED
    // presentation through changePreference (forced branch +
    // persistence + lock attempt inside it) - a lock-only
    // handler was a silent no-op wherever the lock refuses.
    const fs = await import("node:fs");
    const path = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const root = path.resolve(
        path.dirname(fileURLToPath(import.meta.url)), "../../..");
    const main = fs.readFileSync(
        path.join(root, "src/game3d/main3d.js"), "utf8");
    const rotateBlock = main.slice(
        main.indexOf('addEventListener("p3d:rotate"'));
    // Step460A FINAL ratio: no manual toggle target.
    check("H7 main3d rotate re-applies device ratio only",
        /addEventListener\("p3d:rotate"/.test(main) &&
        rotateBlock.slice(0, 1800).includes(
            "resolvedOrientation(") &&
        !rotateBlock.slice(0, 1800).includes(
            "changePreference({ orientation: target })"));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);

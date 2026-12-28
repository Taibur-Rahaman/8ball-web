// Step457C cycle25 batch C: transitions/board/Knockout.
// Self-found defect fixed: retargeting a moving element
// started from its inline TARGET, not its current visual
// frame - rapid dock taps teleported the pill 331px (P) /
// 678px (L) in one frame (harness before), a rotate
// mid-slide left the old WAAPI fill overriding the instant
// re-glue, and reversing a page push mid-flight restarted
// both pages at the pop endpoints. Fix: motion.currentVisual
// + cancelMotion; runMotion/slideIndicator retarget from the
// computed frame and cancel the old animation; ViewState
// carries in-flight frames into the reversed move.
// Money OFF. Run: node src/game3d/ui/tests/Step457CTest.js
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { slideIndicator, runMotion, currentVisual,
    cancelMotion, pageKeyframes, sheetIn, sheetOut }
    from "../motion.js";

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../../../..");
let passed = 0, failed = 0;
function check(label, cond, detail = "") {
    if (cond) { passed += 1; console.log("  PASS", label); }
    else { failed += 1;
        console.log("  FAIL", label, detail ? "-> " + detail : ""); }
}
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

// Fake element mid-animation: inline style = target (PROFILE),
// computed = where the eye is (near LEADERBOARD).
function fakeEl(computed) {
    const el = {
        style: { transform: "translate3d(337px, 0, 0) scaleX(0.2)",
            opacity: "1" },
        offsetWidth: 400,
        _anims: [{ cancelled: false,
            cancel() { this.cancelled = true; },
            finished: Promise.resolve() }],
        _computed: computed,
        animate(keyframes, options) {
            el._last = { keyframes, options };
            const anim = { cancelled: false,
                cancel() { this.cancelled = true; },
                finished: Promise.resolve() };
            el._anims = [anim];
            return anim;
        },
        getAnimations() { return el._anims; }
    };
    return el;
}
globalThis.matchMedia = () => ({ matches: false });
globalThis.getComputedStyle = (el) => el._computed;

// 1 rapid dock retarget starts at visual frame, cancels old
{
    const pill = fakeEl({ transform: "matrix(0.2, 0, 0, 1, 6, 0)",
        opacity: "1" });
    const old = pill._anims[0];
    slideIndicator(pill, { x: 240, width: 80 }, true);
    check("1 rapid retarget from visual, not inline target",
        pill._last.keyframes[0].transform ===
            "matrix(0.2, 0, 0, 1, 6, 0)" &&
        pill._last.keyframes[1].transform ===
            "translate3d(240px, 0, 0) scaleX(0.2)",
        JSON.stringify(pill._last.keyframes));
    check("2 old slide cancelled (no stacked animations)",
        old.cancelled === true);
    check("3 inline target updated for settle/watch",
        pill.style.transform ===
            "translate3d(240px, 0, 0) scaleX(0.2)");
}
// 4 rotate mid-slide: instant re-glue cancels fill override
{
    const pill = fakeEl({ transform: "matrix(0.2, 0, 0, 1, 100, 0)",
        opacity: "1" });
    const old = pill._anims[0];
    slideIndicator(pill, { x: 14, width: 153 }, false);
    check("4 instant re-glue cancels running fill",
        old.cancelled === true &&
        pill.style.transform ===
            "translate3d(14px, 0, 0) scaleX(0.3825)",
        pill.style.transform);
}
// 5 hide cancels too (PLAY/no-tab mid-slide)
{
    const pill = fakeEl({ transform: "matrix(1,0,0,1,9,0)",
        opacity: "1" });
    const old = pill._anims[0];
    check("5 hide cancels + opacity 0",
        slideIndicator(pill, null, false) === false &&
        old.cancelled === true && pill.style.opacity === "0");
}
// 6 runMotion sheet re-open mid-exit continues from visual
{
    const sheet = fakeEl({ transform: "matrix(0.98,0,0,0.98,0,8)",
        opacity: "0.4" });
    const old = sheet._anims[0];
    sheetIn(sheet);
    check("6 sheetIn mid-exit from visual frame",
        sheet._last.keyframes[0].transform ===
            "matrix(0.98,0,0,0.98,0,8)" &&
        sheet._last.keyframes[0].opacity === "0.4" &&
        old.cancelled === true,
        JSON.stringify(sheet._last.keyframes[0]));
}
// 7 at rest: keyframes untouched (no visual override)
{
    const sheet = fakeEl({ transform: "none", opacity: "1" });
    sheet._anims = [];
    sheetOut(sheet);
    check("7 at-rest exit keyframes unchanged",
        sheet._last.keyframes[0].transform ===
            "translate3d(0, 0, 0) scale(1)" &&
        sheet._last.keyframes[0].opacity === 1);
}
// 8 fromVisual carry (ViewState reverse) honoured at rest
{
    const page = fakeEl({ transform: "none", opacity: "1" });
    page._anims = [];
    runMotion(page, pageKeyframes("back").incoming,
        { fromVisual: { transform: "matrix(1,0,0,1,-40,0)",
            opacity: "0.8" } });
    check("8 carried frame becomes first keyframe",
        page._last.keyframes[0].transform ===
            "matrix(1,0,0,1,-40,0)" &&
        page._last.keyframes[0].opacity === "0.8" &&
        page._last.keyframes[1].transform ===
            "translate3d(0, 0, 0)");
}
// 9 reduced motion: still instant, no animate call
{
    globalThis.matchMedia = () => ({ matches: true });
    const pill = fakeEl({ transform: "matrix(1,0,0,1,6,0)",
        opacity: "1" });
    pill._last = null;
    slideIndicator(pill, { x: 240, width: 80 }, true);
    check("9 reduced motion instant placement, no animation",
        pill._last === null &&
        pill.style.transform ===
            "translate3d(240px, 0, 0) scaleX(0.2)");
    check("10 reduced runMotion null",
        runMotion(pill, [{ opacity: 0 }, { opacity: 1 }]) === null);
    globalThis.matchMedia = () => ({ matches: false });
}
// 11 fake DOM safety
check("11 currentVisual/cancelMotion fake-DOM safe",
    currentVisual(null) === null &&
    (cancelMotion(null), cancelMotion({}), true));

// 12 ViewState wiring: capture before finish, carry both
{
    const vs = read("src/game3d/ui/ViewState.js");
    const captureAt = vs.indexOf("const carry = new Map()");
    const finishAt = vs.indexOf("this._finishTransition();",
        captureAt);
    check("12 ViewState captures frames before finalize",
        captureAt > 0 && finishAt > captureAt &&
        vs.includes("fromVisual: carry.get(incoming)") &&
        vs.includes("fromVisual: carry.get(outgoing)"));
    check("13 push/pop reverse vocabulary intact",
        pageKeyframes("forward").incomingOnTop === true &&
        pageKeyframes("back").incomingOnTop === false);
}
// 14 Knockout direct Choose 4/8/16 same page, no 2/challenge
{
    const lobby = read("src/game3d/ui/LobbyView.js");
    check("14 knockouts direct Choose 4/8/16",
        /openKnockouts\(\) \{[^}]*cur > 2 \? cur : 4/s
            .test(lobby) &&
        lobby.includes("openChooseTable(") &&
        !/openKnockouts\(\) \{[^}]*challenge/is.test(lobby));
}
// 15 board cue above rail pin (renderOrder/depthTest source)
{
    const cue = read("src/game3d/gameplay/CueController3D.js");
    check("15 cue above rail (renderOrder 950, depthTest off)",
        cue.includes("950") && /depthTest\s*=\s*false/.test(cue));
}

console.log(`\nStep457C: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

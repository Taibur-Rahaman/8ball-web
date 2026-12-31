// Step460A cycle28 batch A pins: per-side pocketed trays
// (Sir 29 Dec 00:34, each player's own card, no centre-only
// tray), remaining per player, centre heading only, sound.
// Run: node src/game3d/ui/tests/Step460ATest.js
import fs from "node:fs";
import { sideBallsFor, buildHudModel } from "../HudModel.js";
import { resolvedOrientation, presentationLayout }
    from "../../../../shared/preferences/preferences.js";
import { boardLayoutClass, hudSafeArea }
    from "../../camera/hudSafeArea.js";
import { applyWholeAppRotation, rotateWholeScreen }
    from "../../camera/presentationOrientation.js";
import SoundEngine from "../../audio/SoundEngine.js";
import ImpactListener from "../../audio/ImpactListener.js";
let pass = 0, fail = 0;
const ok = (name, cond) => { cond ? pass++ : fail++;
    console.log(cond ? "PASS" : "FAIL", name); };
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");

// Assigned: pocketed on group owner's side, pot order kept,
// remaining numbered; opponent foul pot lands on owner side.
const tray = [1, 10, 3, 12, 5];
const s1 = sideBallsFor({ seat: 1, group: "SOLIDS", trayBalls: tray });
const s2 = sideBallsFor({ seat: 2, group: "STRIPES", trayBalls: tray });
ok("solids pocketed own side pot order", eq(s1.pocketed, [1, 3, 5]));
ok("solids remaining clear", eq(s1.remaining, [2, 4, 6, 7]));
ok("stripes pocketed own side pot order", eq(s2.pocketed, [10, 12]));
ok("stripes remaining clear", eq(s2.remaining, [9, 11, 13, 14, 15]));
ok("pocketed+remaining = 7 each",
    s1.pocketed.length + s1.remaining.length === 7 &&
    s2.pocketed.length + s2.remaining.length === 7);
ok("no ball on both sides",
    !s1.pocketed.some((n) => s2.pocketed.includes(n)));

// Open table: shooter attribution, unknown never guessed.
const shooter = new Map([[3, 1], [11, 2]]);
const o1 = sideBallsFor({ seat: 1, group: "NONE",
    trayBalls: [3, 11, 7], shooterByBall: shooter });
const o2 = sideBallsFor({ seat: 2, group: "NONE",
    trayBalls: [3, 11, 7], shooterByBall: shooter });
ok("open pocketed on shooter side", eq(o1.pocketed, [3]) &&
    eq(o2.pocketed, [11]));
ok("open unknown shooter on neither side",
    !o1.pocketed.includes(7) && !o2.pocketed.includes(7));
ok("open remaining not invented", eq(o1.remaining, []) &&
    o1.totalPocketed === 3);
// After groups assign, break ball moves to group owner.
const moved = sideBallsFor({ seat: 2, group: "SOLIDS",
    trayBalls: [3], shooterByBall: shooter });
ok("assigned overrides shooter note", eq(moved.pocketed, [3]));

// Edge inputs: dupes/invalid/cue/8 filtered honestly.
const edge = sideBallsFor({ seat: 1, group: "SOLIDS",
    trayBalls: [1, 1, 0, 16, "2", 8, null] });
ok("tray dedupe+range", eq(edge.pocketed, [1]) &&
    edge.eightPocketed === true && edge.totalPocketed === 2);
ok("empty tray", eq(sideBallsFor({ seat: 1, group: "STRIPES",
    trayBalls: [] }).remaining, [9, 10, 11, 12, 13, 14, 15]));
ok("missing input safe", sideBallsFor().assigned === false);

// Model fields feed both cards from rules+tray.
const rules = {
    players: [
        { id: 1, name: "You", group: "SOLIDS" },
        { id: 2, name: "COMPUTER", group: "STRIPES" }],
    currentPlayerId: 1, state: "PLAYER_TURN", openTable: false,
    pottedBalls: [1, 10], lastResult: null, ballInHand: false,
    gameOver: false, winner: null, shotCount: 3,
    getCurrentPlayer() { return this.players[0]; },
    isEightBallAvailable() { return false; }
};
const model = buildHudModel(rules, { trayBalls: [1, 10, 3] });
ok("model player1 pocketed/remaining",
    eq(model.player1Pocketed, [1, 3]) &&
    eq(model.player1RemainingNumbers, [2, 4, 5, 6, 7]));
ok("model player2 pocketed/remaining",
    eq(model.player2Pocketed, [10]) &&
    eq(model.player2RemainingNumbers, [9, 11, 12, 13, 14, 15]));

// Source pins: no centre tray anywhere in HUD/arena, per-card
// IN/LEFT chips + count, heading centre, strip slot rule.
const hud = read("../GameplayHUD.js");
const arena = read("../arenaTheme.js");
ok("no centre tray element/css in HUD", !hud.includes("p3d-tray") &&
    !hud.includes("_renderTray") && !hud.includes("_buildTray"));
ok("no centre tray css in arena", !arena.includes("p3d-tray"));
ok("Step488 count pill out, chips flex:none (aria-label carries count)",
    !hud.includes('"p3d-player__count",') &&
    hud.includes(".p3d-chip{flex:none!important}"));
ok("pocketed glossy ring + remaining dim classes",
    hud.includes("p3d-chip--in") && hud.includes("p3d-chip--left") &&
    hud.includes("box-shadow:0 0 0 1.5px #C6FF5A"));
ok("open-table shooter note + baseline guard",
    hud.includes("_noteTrayShooter") &&
    hud.includes("this._trayBefore === null"));
ok("aria pocketed+left per card",
    hud.includes("Pocketed: ${side.pocketed") &&
    hud.includes("left: "));
ok("pc heading centre slot, not hidden",
    arena.includes(".p3d-board--pc-landscape .px.px.p3d-hud " +
        ".p3d-hud__match-line{top:calc(var(--pcbt) - 78px)") &&
    !arena.includes(".p3d-board--pc-landscape .px.px.p3d-hud " +
        ".p3d-hud__match-line{display:none"));
ok("phoneL strip takes centre slot over heading",
    arena.includes(".p3d-board--phone-landscape .px.px.p3d-hud" +
        ".p3d-hud--strip-show .p3d-hud__match-line{display:none"));

// Sound verified: listener hears all four, engine resumes.
const heard = [];
const fakeSound = { strike: () => heard.push("strike"),
    clack: () => heard.push("clack"),
    cushion: () => heard.push("cushion"),
    pocket: () => heard.push("pocket") };
const ball = (number, x, z, vx, vz) => ({ number, body: {},
    getPosition: () => ({ x, z }),
    getVelocity: () => ({ x: vx, z: vz }) });
const il = new ImpactListener({ sound: fakeSound });
const cue = ball(0, 0, 3, 0, 0), obj = ball(1, 0, -2, 0, 0);
il.update({ rack: { balls: [cue, obj] },
    pockets: { pocketed: new Set() } });
cue.getVelocity = () => ({ x: 0, z: -20 });
il.update({ rack: { balls: [cue, obj] },
    pockets: { pocketed: new Set() } });
cue.getPosition = () => ({ x: 0, z: -1.94 });
cue.getVelocity = () => ({ x: 0, z: -2 });
obj.getVelocity = () => ({ x: 0, z: -18 });
il.update({ rack: { balls: [cue, obj] },
    pockets: { pocketed: new Set() } });
obj.getPosition = () => ({ x: 2.35, z: -2.6 });
obj.getVelocity = () => ({ x: -6, z: 0 });
il.update({ rack: { balls: [cue, obj] },
    pockets: { pocketed: new Set() } });
il.update({ rack: { balls: [cue, obj] },
    pockets: { pocketed: new Set([obj]) } });
ok("sound strike/clack/cushion/pocket heard",
    ["strike", "clack", "cushion", "pocket"]
        .every((k) => heard.includes(k)));
let resumes = 0;
class FakeCtx {
    constructor() { this.state = "suspended";
        this.currentTime = 0; this.destination = {};
        this.sampleRate = 44100; }
    createDynamicsCompressor() { return { threshold: {},
        knee: {}, ratio: {}, attack: {}, release: {},
        connect() {} }; }
    createGain() { return { gain: { value: 0,
        setValueAtTime() {}, linearRampToValueAtTime() {},
        exponentialRampToValueAtTime() {},
        cancelScheduledValues() {}, setTargetAtTime() {} },
        connect() {} }; }
    createBuffer(c, n) {
        return { getChannelData: () => new Float32Array(n) }; }
    createOscillator() { return { type: "",
        frequency: { setValueAtTime() {},
            exponentialRampToValueAtTime() {} },
        connect() {}, start() {}, stop() {} }; }
    createBiquadFilter() { return { type: "",
        frequency: { value: 0, setValueAtTime() {},
            exponentialRampToValueAtTime() {} },
        Q: { value: 0 }, connect() {} }; }
    createBufferSource() { return { buffer: null,
        playbackRate: { value: 1 }, connect() {},
        start() {}, stop() {} }; }
    resume() { resumes++; this.state = "running";
        return Promise.resolve(); }
}
const eng = new SoundEngine({ AudioContextImpl: FakeCtx,
    storage: null, spriteUrl: null });
ok("sound on by default", eng.muted === false);
eng.strike(0.8);
ok("context resumes on sound attempt",
    resumes >= 1 && eng.ctx.state === "running");
ok("strike/clack/cushion/pocket play",
    eng.strike(0.8) === true && eng.clack(18) === true &&
    eng.cushion(12) === true && eng.pocket(10) === true);

// FINAL ratio (Sir 29 Dec): PC all landscape; phone
// portrait all portrait; phone auto-rotate landscape all
// landscape; phone desktop-site landscape. Board same.
ok("final pc stored portrait still landscape", resolvedOrientation("portrait", 1366, 768) === "landscape" && resolvedOrientation("portrait", 900, 1200) === "landscape");
ok("final desktop-site landscape", resolvedOrientation("portrait", 980, 1400) === "landscape" && presentationLayout("portrait", 980, 1400).orientation === "landscape");
ok("final phone portrait upright", resolvedOrientation("landscape", 390, 844) === "portrait" && resolvedOrientation("auto", 390, 844) === "portrait");
ok("final phone auto-rotate landscape", resolvedOrientation("portrait", 844, 390) === "landscape" && resolvedOrientation("auto", 844, 390) === "landscape");
ok("final pc tall landscape letterbox", presentationLayout("portrait", 900, 1200).orientation === "landscape" && presentationLayout("portrait", 900, 1200).mode === "letterbox");
ok("final phone sideways landscape native", presentationLayout("portrait", 844, 390).orientation === "landscape" && presentationLayout("portrait", 844, 390).mode === "native");
ok("final pc class always landscape", boardLayoutClass(1366, 768, "portrait") === "p3d-board--pc-landscape" && boardLayoutClass(980, 1400) === "p3d-board--pc-landscape");
ok("final phone class follows hold", boardLayoutClass(390, 844) === "p3d-board--phone-portrait" && boardLayoutClass(844, 390) === "p3d-board--phone-landscape");
const pcRes = hudSafeArea(1366, 768, {}, "portrait");
ok("final pc stored portrait landscape reserves (phoneFit, 31 Dec)", pcRes.top === 104 && pcRes.bottom === 66 && pcRes.left === 120 && pcRes.right === 120);
const fakeApp = () => { const c = new Set(); return { classList: { add: (...n) => n.forEach(x => c.add(x)), remove: (...n) => n.forEach(x => c.delete(x)), contains: n => c.has(n) }, dataset: {}, style: { removeProperty() {}, setProperty() {} } }; };
ok("final pc no whole-screen rotation", applyWholeAppRotation(fakeApp(), presentationLayout("portrait", 900, 1200), 900, 1200) === false);
ok("final phone sideways native no rotation", applyWholeAppRotation(fakeApp(), presentationLayout("portrait", 844, 390), 844, 390) === false);
const rotPc = await rotateWholeScreen("landscape", { win: { innerWidth: 1366, innerHeight: 768 }, doc: null, nav: null });
ok("final pc no fullscreen lock", rotPc.fullscreen === false && rotPc.fallback === false);
const main = read("../../main3d.js");
ok("final rotate handler no toggle target", main.includes("FINAL ratio (Sir, 29 Dec)") && !main.includes("changePreference({ orientation: target })"));
ok("final rotate button hidden", read("../arenaTheme.js").includes(".p3d-hud__rotate{display:none!important}"));
// Chat send (Sir correction): online preset/emoji via onSend,
// no typed relay; practice preset/emoji/typed bubble locally.
ok("chat online wiring pool:emote", main.includes('network.socket.emit("pool:emote"') && main.includes("emoteBar.receive(payload"));
ok("chat practice local mode", main.includes("emoteBar.setLocalMode(true)"));
const arenaCss = read("../arenaTheme.js");
ok("chat pc list opens downward in viewport", arenaCss.includes("#app.p3d-board--pc-landscape .p3d-emote .p3d-emote__list{top:0!important;bottom:auto!important;left:56px!important"));
ok("chat bubble above strip slot", arenaCss.includes("#app .p3d-emote__bubble--on{z-index:80!important}") && arenaCss.includes(":has(.p3d-emote__bubble--on)"));
console.log(`Step460A ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);

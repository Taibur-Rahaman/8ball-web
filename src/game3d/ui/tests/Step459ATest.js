// Step459A cycle27 batch A pins: PC upright Claude landscape,
// tray slot, no PC rotation, ball sound resume.
import fs from "node:fs";
import { boardLayoutClass, hudSafeArea } from "../../camera/hudSafeArea.js";
import { resolvedOrientation, presentationLayout } from "../../../../shared/preferences/preferences.js";
import { applyWholeAppRotation, rotateWholeScreen } from "../../camera/presentationOrientation.js";
import SoundEngine from "../../audio/SoundEngine.js";
import ImpactListener from "../../audio/ImpactListener.js";
let pass = 0, fail = 0;
const ok = (name, cond) => { cond ? pass++ : fail++; console.log(cond ? "PASS" : "FAIL", name); };
// PC always landscape upright, any window shape / saved choice
ok("pc tall landscape class", boardLayoutClass(900, 1200) === "p3d-board--pc-landscape");
ok("pc wide landscape class", boardLayoutClass(1366, 768) === "p3d-board--pc-landscape");
ok("phone portrait kept", boardLayoutClass(390, 844) === "p3d-board--phone-portrait");
ok("phone auto-rotate landscape class (460A final)", boardLayoutClass(844, 390) === "p3d-board--phone-landscape");
// Step460A FINAL ratio: PC landscape, phone held shape.
ok("pc resolved stored portrait still landscape (460A final)", resolvedOrientation("portrait", 1366, 768) === "landscape");
ok("pc resolved auto wide->landscape", resolvedOrientation("auto", 1366, 768) === "landscape");
ok("pc resolved auto tall->landscape", resolvedOrientation("auto", 900, 1200) === "landscape");
ok("phone resolved portrait kept", resolvedOrientation("portrait", 390, 844) === "portrait");
ok("pc layout stored portrait landscape letterbox tall (460A final)", presentationLayout("portrait", 900, 1200).mode === "letterbox" && presentationLayout("portrait", 900, 1200).orientation === "landscape");
ok("pc layout auto tall landscape letterbox", presentationLayout("auto", 900, 1200).orientation === "landscape");
ok("phone portrait native, sideways landscape native (460A final)", presentationLayout("landscape", 390, 844).orientation === "portrait" && presentationLayout("portrait", 844, 390).orientation === "landscape");
const fakeApp = () => { const c = new Set(); return { classList: { add: (...n) => n.forEach(x => c.add(x)), remove: (...n) => n.forEach(x => c.delete(x)), contains: n => c.has(n) }, dataset: {}, style: { removeProperty() {}, setProperty() {} } }; };
ok("pc whole-app rotation refused", applyWholeAppRotation(fakeApp(), { mode: "pillarbox", orientation: "portrait" }, 1366, 768) === false);
ok("phone whole-app rotation kept", applyWholeAppRotation(fakeApp(), { mode: "letterbox", orientation: "landscape" }, 390, 844) === true);
const rot = await rotateWholeScreen("portrait", { win: { innerWidth: 1366, innerHeight: 768 }, doc: null, nav: null });
ok("pc rotateWholeScreen no-op", rot.fullscreen === false && rot.locked === false && rot.fallback === false);
// reserves: landscape board both PC shapes, exit/strip off board
// RE-BASELINED 31 Dec (camera/phoneFit.js). 600x700 is an opened
// folding phone's page now, checked on its own below.
for (const [w, h] of [[1366, 768], [900, 1200], [800, 600]]) {
  const a = hudSafeArea(w, h, {}, "landscape");
  ok(`pc ${w}x${h} landscape reserves`, a.top === 104 && a.bottom === 66 && a.left === 120 && a.right === 120);
  const p = hudSafeArea(w, h, {}, "portrait");
  ok(`pc ${w}x${h} stored portrait landscape reserves (460A final)`, p.top === 104 && p.bottom === 66 && p.left === 120 && p.right === 120);
}
ok("opened fold gets the upright phone board", boardLayoutClass(600, 700) === "p3d-board--phone-portrait" && resolvedOrientation("auto", 600, 700) === "portrait" && hudSafeArea(600, 700).right === 54);
const pp = hudSafeArea(390, 844); ok("phoneP room (phoneFit)", pp.top === 150 && pp.right === 54);
const pl = hudSafeArea(844, 390); ok("phoneL table takes the height (phoneFit)", pl.top === 2 && pl.bottom === 2);
// arena layer: tray visible centre PC, heading not under tray
const arena = fs.readFileSync(new URL("../arenaTheme.js", import.meta.url), "utf8");
const layer = arena.slice(arena.indexOf("Step459A"));
ok("459A layer present", layer.length > 500);
// Step460A deliberate: centre tray removed, pocketed balls
// on each player's own card; centre heading only.
ok("pc centre heading only, no tray", !layer.includes(".p3d-tray") && layer.includes(".p3d-board--pc-landscape .px.px.p3d-hud .p3d-hud__match-line{top:calc(var(--pcbt) - 78px)"));
ok("pc controls from board rect", layer.includes("--pcbt:calc(50% - var(--pcbh)/2)"));
ok("phoneL strip slot over heading, no tray", layer.includes(".p3d-board--phone-landscape .px.px.p3d-hud.p3d-hud--strip-show .p3d-hud__match-line{display:none!important}"));
ok("called capped to column", layer.includes("width:min(102px,calc((var(--bw)"));
// sound: impact listener hears cue/ball/cushion/pocket
const heard = [];
const fakeSound = { strike: () => heard.push("strike"), clack: () => heard.push("clack"), cushion: () => heard.push("cushion"), pocket: () => heard.push("pocket") };
const ball = (number, x, z, vx, vz) => ({ number, body: {}, getPosition: () => ({ x, z }), getVelocity: () => ({ x: vx, z: vz }) });
const il = new ImpactListener({ sound: fakeSound });
const cue = ball(0, 0, 3, 0, 0), obj = ball(1, 0, -2, 0, 0);
il.update({ rack: { balls: [cue, obj] }, pockets: { pocketed: new Set() } });
cue.getVelocity = () => ({ x: 0, z: -20 }); // cue strike from rest
il.update({ rack: { balls: [cue, obj] }, pockets: { pocketed: new Set() } });
cue.getPosition = () => ({ x: 0, z: -1.94 }); cue.getVelocity = () => ({ x: 0, z: -2 });
obj.getVelocity = () => ({ x: 0, z: -18 }); // ball on ball
il.update({ rack: { balls: [cue, obj] }, pockets: { pocketed: new Set() } });
obj.getPosition = () => ({ x: 2.35, z: -2.6 }); obj.getVelocity = () => ({ x: -6, z: 0 }); // cushion jolt at rail
il.update({ rack: { balls: [cue, obj] }, pockets: { pocketed: new Set() } });
il.update({ rack: { balls: [cue, obj] }, pockets: { pocketed: new Set([obj]) } }); // pocket
ok("sound cue strike heard", heard.includes("strike"));
ok("sound ball clack heard", heard.includes("clack"));
ok("sound cushion heard", heard.includes("cushion"));
ok("sound pocket heard", heard.includes("pocket"));
// engine: suspended context resumes on sound attempt, not silent forever
let resumes = 0;
class FakeCtx {
  constructor() { this.state = "suspended"; this.currentTime = 0; this.destination = {}; this.sampleRate = 44100; }
  createDynamicsCompressor() { return { threshold: {}, knee: {}, ratio: {}, attack: {}, release: {}, connect() {} }; }
  createGain() { return { gain: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} }, connect() {} }; }
  createBuffer(c, n) { return { getChannelData: () => new Float32Array(n) }; }
  createOscillator() { return { type: "", frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, start() {}, stop() {} }; }
  createBiquadFilter() { return { type: "", frequency: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, Q: { value: 0 }, connect() {} }; }
  createBufferSource() { return { buffer: null, playbackRate: { value: 1 }, connect() {}, start() {}, stop() {} }; }
  resume() { resumes++; this.state = "running"; return Promise.resolve(); }
}
const eng = new SoundEngine({ AudioContextImpl: FakeCtx, storage: null, spriteUrl: null });
ok("engine not muted by default", eng.muted === false);
eng.strike(0.8); // no prior gesture: creates + resumes
ok("sound attempt resumes context", resumes >= 1 && eng.ctx.state === "running");
ok("strike plays after resume", eng.strike(0.8) === true);
ok("clack plays", eng.clack(18) === true);
ok("cushion plays", eng.cushion(12) === true);
ok("pocket plays", eng.pocket(10) === true);
console.log("heard", heard.join(","));
console.log(`Step459A ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);

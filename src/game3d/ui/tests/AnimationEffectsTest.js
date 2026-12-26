// ============================================================
// ANIMATION EFFECTS (2026-12-07)
// ============================================================
//
// The motion pass, and the table taken out of every page but the
// match. Everything here is display only, so what these checks pin
// is that it stays that way:
//
//   A  PocketFlash: one ring at the pocket a ball went into, lime
//      (red for the cue ball), grown and faded and then taken out of
//      the scene; nothing at all under reduced motion. The game no
//      longer uses it: the owner took the ring off (G3)
//   B  ImpactListener tells it about each pot, and a visual that
//      throws cannot silence the next pot's sound
//   C  the HUD marks only a ball that has just gone in
//   D  the winner's prize counts up and LANDS ON the server's figure
//   E  the lobby balance rolls and lands on the server's figure
//   F  the theme: motion only without reduced motion; the table,
//      the spin control and the power meter hidden off the match
//   G  main3d.js: off the table from boot, toggled with the view;
//      no visual on a pot
//
// Run: node src/game3d/ui/tests/AnimationEffectsTest.js

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import PocketFlash, {
    FLASH_MS, BURST_MS, BURST_COUNT, FLASH_COLOR, nearestHole
} from "../PocketFlash.js";
import ImpactListener from "../../audio/ImpactListener.js";
import GameplayHUD, { freshlyPotted } from "../GameplayHUD.js";
import MatchResultView from "../MatchResultView.js";
import LobbyView from "../LobbyView.js";
import { visualPocketCircles } from "../../table/PoolTable.js";
import { formatUsdt } from "../../../shared/money.js";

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

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (rel) => fs.readFileSync(path.join(HERE, rel), "utf8");

/** requestAnimationFrame by hand: frames run when the test says. */
function manualFrames() {
    const queue = [];
    let now = 1000;
    return {
        raf: (fn) => { queue.push(fn); return queue.length; },
        pending: () => queue.length,
        step(ms) {
            now += ms;
            const due = queue.splice(0, queue.length);
            for (const fn of due) { fn(now); }
        }
    };
}

function makeNode(tag) {
    return {
        tagName: String(tag).toUpperCase(),
        className: "", textContent: "", children: [], listeners: {},
        style: {}, value: "", disabled: false, type: "", attributes: {},
        setAttribute(k, v) { this.attributes[k] = v; },
        appendChild(c) { this.children.push(c); return c; },
        append(...c) { this.children.push(...c); },
        replaceChildren(...c) { this.children = [...c]; },
        addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
        classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } }
    };
}

function makeDocument() {
    const byId = new Map();
    return {
        head: makeNode("head"),
        byId,
        createElement(tag) {
            const node = makeNode(tag);
            Object.defineProperty(node, "id", {
                get: () => node._id || "",
                set: (v) => { node._id = v; byId.set(v, node); }
            });
            return node;
        },
        getElementById(id) { return byId.get(id) || null; }
    };
}

console.log("\nANIMATION EFFECTS\n");

// ============================================================
section("A. the pocket flash");
// ============================================================

const holes = visualPocketCircles();

function fakeScene() {
    return {
        objects: [],
        add(o) { this.objects.push(o); },
        remove(o) { this.objects = this.objects.filter((x) => x !== o); }
    };
}

const ballAt = (number, hole) => ({
    number,
    mesh: { position: { x: hole.x * 0.98, y: 0.1, z: hole.z * 0.98 } }
});

{
    const scene = fakeScene();
    const frames = manualFrames();
    const flash = new PocketFlash({
        scene, raf: frames.raf, reducedMotion: () => true });

    check("A1 reduced motion: nothing is drawn",
        flash.pocket(ballAt(3, holes[0])) === null &&
        scene.objects.length === 0);
}

{
    const scene = fakeScene();
    const frames = manualFrames();
    const flash = new PocketFlash({
        scene, raf: frames.raf, reducedMotion: () => false });

    const corner = holes.find((h) => h.corner);
    const made = flash.pocket(ballAt(5, corner));
    const ring = made && made.mesh;

    check("A2 ring + small burst, at the pocket the ball went into",
        scene.objects.length === 2 && ring && made.burst &&
        made.burst.geometry.attributes.position.count === BURST_COUNT &&
        ring.position.x === corner.x && ring.position.z === corner.z &&
        nearestHole(holes, corner.x * 0.98, corner.z * 0.98) === corner);

    check("A3 lime for an object ball, drawn over the rail",
        ring.material.color.getHex() === FLASH_COLOR.BALL &&
        ring.material.depthTest === false && ring.renderOrder >= 999);

    let disposed = 0;
    const dispose = ring.material.dispose.bind(ring.material);
    ring.material.dispose = () => { disposed += 1; dispose(); };

    const startScale = ring.scale.x;
    const startOpacity = ring.material.opacity;

    frames.step(0);
    frames.step(FLASH_MS / 2);

    check("A4 halfway: wider and fainter",
        ring.scale.x > startScale && ring.material.opacity < startOpacity &&
        scene.objects.length === 2,
        `${startScale.toFixed(3)} -> ${ring.scale.x.toFixed(3)}, ` +
        `${startOpacity} -> ${ring.material.opacity.toFixed(3)}`);

    frames.step(BURST_MS);

    check("A5 done: out of the scene, its material freed, the loop stopped",
        scene.objects.length === 0 && disposed === 1 &&
        flash.active.length === 0 && frames.pending() === 0);

    const side = holes.find((h) => !h.corner);
    const oval = flash.pocket(ballAt(0, side));

    // Step328 Batch F: side pockets are ROUND now (the old
    // 0.25x0.30 ellipse read crooked); flash follows the hole.
    check("A6 the cue ball (a scratch) flashes red, round for a side pocket",
        oval.mesh.material.color.getHex() === FLASH_COLOR.CUE_BALL &&
        Math.abs(oval.mesh.scale.x / oval.mesh.scale.y - side.rx / side.rz) < 1e-9 &&
        side.rx === side.rz);

    flash.dispose();

    check("A7 dispose() takes every ring away",
        scene.objects.length === 0 && flash.active.length === 0);

    check("A8 no scene or no frames: nothing is drawn, nothing throws",
        new PocketFlash({ scene: null, raf: frames.raf }).pocket(ballAt(1, corner)) === null &&
        new PocketFlash({ scene: fakeScene(), raf: null }).pocket(ballAt(1, corner)) === null);
}

// ============================================================
section("B. ImpactListener tells it about each pot");
// ============================================================

{
    const heard = [];
    const sound = {
        strike() {}, clack() {}, cushion() {},
        pocket(speed) { heard.push(speed); }
    };

    const told = [];
    let throwNext = true;
    const effects = {
        pocket(ball) {
            told.push(ball.number);
            if (throwNext) {
                throwNext = false;
                throw new Error("a visual broke");
            }
        }
    };

    const listener = new ImpactListener({ sound, effects });

    const a = { number: 4, body: null };
    const b = { number: 11, body: null };
    const pocketed = new Set();
    const scene = { balls: [a, b], pockets: { pocketed } };

    pocketed.add(a);
    listener.update(scene);
    pocketed.add(b);
    listener.update(scene);
    listener.update(scene);

    check("B1 one call per pot, with the ball",
        JSON.stringify(told) === JSON.stringify([4, 11]), JSON.stringify(told));

    check("B2 a visual that throws does not silence the next pot",
        heard.length === 2, `${heard.length} pocket sounds`);
}

// ============================================================
section("C. the HUD marks only a ball that has just gone in");
// ============================================================

{
    check("C1 freshlyPotted: what this frame added, nothing else",
        JSON.stringify(freshlyPotted(new Set([1, 2]), new Set([1, 2, 9]))) === "[9]" &&
        freshlyPotted(new Set([3]), new Set([3])).length === 0);

    // No document in Node: the HUD builds nothing, but its pot
    // bookkeeping runs the same.
    const hud = new GameplayHUD(null);

    hud._notePotted({ pottedBalls: [] });
    hud._notePotted({ pottedBalls: [6] });

    check("C2 the ball just potted is marked",
        hud._isJustPotted(6) && !hud._isJustPotted(2));

    hud._notePotted({ pottedBalls: [6, 1, 2, 3] });

    check("C3 three at once (a re-sync catching up) are not animated",
        !hud._isJustPotted(1) && !hud._isJustPotted(2) && !hud._isJustPotted(3));

    const src = read("../GameplayHUD.js");
    const cards = src.slice(src.indexOf("_renderCardChips(model) {"));

    check("C4 the score bar's chip gets the class only when potted AND just potted",
        /potted\.has\(number\) && this\._isJustPotted\(number\)[\s\S]{0,40}p3d-chip--just-potted/
            .test(cards));
}

// ============================================================
section("D. the prize counts up and lands on the server's figure");
// ============================================================

const ME = "me-1";

const settled = (winnerId) => ({
    matchId: "m-1", winnerId, settled: true, status: "SETTLED",
    totalPot: 20_000_000, winnerStake: 10_000_000, loserStake: 10_000_000,
    winnerPayout: 18_000_000, platformFee: 2_000_000
});

{
    const frames = manualFrames();
    globalThis.requestAnimationFrame = frames.raf;
    globalThis.matchMedia = () => ({ matches: false });

    const view = new MatchResultView({
        authClient: { userId: ME }, document: makeDocument() });

    view.show(settled(ME));

    const value = view.prizeEl && view.prizeEl.valueEl;
    const seen = [value && value.textContent];

    for (let i = 0; i < 60 && frames.pending() > 0; i += 1) {
        frames.step(16);
        seen.push(value.textContent);
    }

    const units = seen.map((t) => Math.round(parseFloat(t.replace(/,/g, "")) * 1e6));

    check("D1 the winner's prize starts at 0",
        seen[0] === formatUsdt(0, { group: true }), seen[0]);

    check("D2 it only ever goes up",
        units.every((u, i) => i === 0 || u >= units[i - 1]),
        seen.slice(0, 8).join(" "));

    check("D3 and it lands exactly on the figure the server credited",
        value.textContent === formatUsdt(18_000_000, { group: true }) &&
        frames.pending() === 0,
        value.textContent);

    const loser = new MatchResultView({
        authClient: { userId: "op-2" }, document: makeDocument() });

    loser.show(settled(ME));

    check("D4 the loser's card shows a dash, and counts nothing",
        loser.prizeEl.valueEl.textContent === "—");

    globalThis.matchMedia = () => ({ matches: true });

    const still = new MatchResultView({
        authClient: { userId: ME }, document: makeDocument() });

    still.show(settled(ME));

    check("D5 reduced motion: the figure, at once",
        still.prizeEl.valueEl.textContent ===
            formatUsdt(18_000_000, { group: true }));

    delete globalThis.requestAnimationFrame;
    delete globalThis.matchMedia;

    const nodeOnly = new MatchResultView({
        authClient: { userId: ME }, document: makeDocument() });

    nodeOnly.show(settled(ME));

    check("D6 no animation frames at all: the figure, at once",
        nodeOnly.prizeEl.valueEl.textContent ===
            formatUsdt(18_000_000, { group: true }));
}

// ============================================================
section("E. the lobby balance rolls and lands on the server's figure");
// ============================================================

{
    const frames = manualFrames();
    globalThis.requestAnimationFrame = frames.raf;
    globalThis.matchMedia = () => ({ matches: false });

    const lobby = new LobbyView({
        authClient: { userId: "u1", accessToken: "t", logout() {} },
        walletClient: { async getMyWallet() { return { ok: false }; } },
        document: makeDocument()
    });

    lobby._showBalance(10_000_000);

    check("E1 the first figure is written at once (nothing to roll from)",
        lobby.balanceEl.textContent === formatUsdt(10_000_000, { group: true }) &&
        frames.pending() === 0);

    lobby._showBalance(10_800_000);

    check("E2 a rise glows lime",
        lobby.balanceEl.className.includes("p3d-lobby__value--up"),
        lobby.balanceEl.className);

    for (let i = 0; i < 60 && frames.pending() > 0; i += 1) {
        frames.step(16);
    }

    check("E3 and lands exactly on the server's new figure",
        lobby.balanceEl.textContent === formatUsdt(10_800_000, { group: true }),
        lobby.balanceEl.textContent);

    lobby._showBalance(6_800_000);
    frames.step(16);
    lobby._showBalance(7_000_000);

    for (let i = 0; i < 60 && frames.pending() > 0; i += 1) {
        frames.step(16);
    }

    check("E4 a newer figure takes over a roll in progress, and wins",
        lobby.balanceEl.textContent === formatUsdt(7_000_000, { group: true }),
        lobby.balanceEl.textContent);

    lobby._showUnavailable();

    check("E5 unavailable stays a word, not a number",
        lobby.balanceEl.textContent === "Balance unavailable — tap to retry");

    delete globalThis.requestAnimationFrame;
    delete globalThis.matchMedia;
}

// ============================================================
section("F. the theme");
// ============================================================

{
    // ${...} blanked first: a token's closing brace is not a rule's.
    const theme = read("../arenaTheme.js").replace(/\$\{[^}]*\}/g, "TOKEN");

    const block = (() => {
        const at = theme.indexOf("@media (prefers-reduced-motion: no-preference) {");
        if (at < 0) return "";
        let depth = 0;
        for (let i = theme.indexOf("{", at); i < theme.length; i += 1) {
            if (theme[i] === "{") depth += 1;
            if (theme[i] === "}") {
                depth -= 1;
                if (depth === 0) return theme.slice(at, i + 1);
            }
        }
        return "";
    })();

    const motion = [
        "p3d-card-in", "p3d-fade-in", "p3d-chip-sink",
        "p3d-balance-up", "p3d-balance-down", "p3d-verdict-in",
        "p3d-burst-glow", "p3d-burst-ring"
    ];

    check("F1 every new animation is used only inside the no-preference block",
        block.length > 0 && motion.every((name) =>
            block.includes(name) &&
            theme.replace(block, "").split(name).length - 1 ===
                (theme.replace(block, "").includes(`@keyframes ${name}`) ? 1 : 0)),
        motion.filter((name) => !block.includes(name)).join(","));

    // SHOOT+fineaim added 15 Dec 2026 (hidden SHOOT stayed in
    // the DOM over the lobby); a comment sits between selectors
    // in the rule, so each selector is pinned by name.
    check("F2 off the match, the table and its controls are hidden",
        ["#app.p3d-off-table > canvas",
         "#app.p3d-off-table .p3d-english",
         "#app.p3d-off-table .p3d-power",
         "#app.p3d-off-table .p3d-shoot",
         "#app.p3d-off-table .p3d-fineaim { visibility: hidden; }"]
            .every((sel) => theme.includes(sel)));

    check("F3 a pressed button sinks a little further",
        /\.p3d-btn:active \{ transform: translateY\(1px\) scale\(0\.97\); \}/.test(theme));

    check("F4 the lobby card only fades (its toast is position:fixed)",
        /\.p3d-lobby__card \{ animation: p3d-fade-in/.test(block) &&
        !/\.p3d-lobby__card \{[^}]*transform/.test(block));
}

// ============================================================
section("G. main3d.js: off the table from boot, then with the view");
// ============================================================

{
    const main = read("../../main3d.js");
    const boot = main.slice(main.indexOf("async function boot() {"));
    const sync = main.slice(main.indexOf("function syncEngineToView() {"),
        main.indexOf("if (!pool || !viewState) {",
            main.indexOf("function syncEngineToView() {")));

    // Wave 9: boot no longer starts the engine (engineGate
    // defers it to lobby-idle / first need), so the mark is
    // pinned against the shell construction instead - still
    // before anything that could paint the table.
    check("G1 boot marks #app off the table before anything is built",
        boot.indexOf("markOffTable(true);") > -1 &&
        boot.indexOf("markOffTable(true);") <
            boot.indexOf("viewState = new ViewState()") &&
        !boot.includes("startEngine(container)"));

    check("G2 every view change re-decides it, before the engine guard",
        /markOffTable\(viewState\.getCurrentView\(\) !== VIEW\.MATCH\)/.test(sync));

    // 2026-12-07: the owner asked for no ring round the pocket on a
    // pot, so the impact listener is built with sound and haptics
    // only. Comments may still name the module; code may not.
    const code = main.replace(/\/\/.*$/gm, "");
    // Step427A: burst moved to drop-start onPocket; impacts
    // (drop-end) must NOT carry it any more.
    check("G3 Step427A: pocket burst at drop-start, not impacts",
        /gameplay\.pocketFlash =\s*new PocketFlash\(\{ scene: pool\.scene \}\)/.test(code) &&
        !/effects: new PocketFlash/.test(code));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exit(failed === 0 ? 0 : 1);

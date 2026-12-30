// Step458B cycle26 batch B: sharp balls, clean tray, no extra text.
import fs from "node:fs";
import { AdaptiveQuality, QUALITY_RUNGS, QUALITY_THRESHOLDS }
    from "../../core/qualityLadder.js";
import { BALL_TEXTURE_WIDTH, BALL_TEXTURE_HEIGHT }
    from "../../balls/BallTextures.js";
let pass = 0, fail = 0;
const check = (n, c) => { c ? pass++ : fail++;
    console.log((c ? "PASS " : "FAIL ") + n); };
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const feed = (q, ms, s) => { const out = [];
    for (let i = 0; i < Math.round(s * 1000 / ms); i++) {
        const c = q.sample(ms); if (c) out.push(c); } return out; };

check("rungs sharp: DPR 3/2.5/2.25/2, aniso 16/8/8/4, gloss kept",
    QUALITY_RUNGS.map(r => r.pixelRatioCap).join() === "3,2.5,2.25,2" &&
    QUALITY_RUNGS.map(r => r.anisotropy).join() === "16,8,8,4" &&
    QUALITY_RUNGS.every(r => r.clearcoat === 1));
check("one slow window holds sharp rung; two proven step down one",
    (() => { const q = new AdaptiveQuality();
        return feed(q, 33, 2).length === 0 && q.rung === 0 &&
            feed(q, 33, 2.5).length === 1 && q.rung === 1; })());
check("severe window steps down one only, never two",
    (() => { const q = new AdaptiveQuality();
        const c = feed(q, 50, 2);
        return c.length === 1 && c[0].rung === 1; })());
check("slow then good resets proof (no accumulated blur)",
    (() => { const q = new AdaptiveQuality();
        feed(q, 33, 2); feed(q, 16.7, 2);
        return feed(q, 33, 2).length === 0 && q.rung === 0; })());
check("thresholds: DOWN_WINDOWS 2, grace 2500",
    QUALITY_THRESHOLDS.DOWN_WINDOWS === 2 &&
    QUALITY_THRESHOLDS.START_GRACE_MS === 2500);
const pool = read("../../core/Pool3D.js");
check("every device starts rung 0 (no phone Balanced start)",
    pool.includes("new AdaptiveQuality({ rung: 0 })") &&
    !pool.includes("phoneLike"));
check("ball texture 1280x640 aniso16, numeral 800, font redraw",
    BALL_TEXTURE_WIDTH === 1280 && BALL_TEXTURE_HEIGHT === 640 &&
    read("../../balls/BallTextures.js")
        .includes("texture.anisotropy = 16;") &&
    read("../../gameplay/GameplayScene.js")
        .includes("clearBallTextureCache()"));
const hud = read("../GameplayHUD.js");
// Step460A deliberate: centre tray superseded by per-side
// card trays (Sir 29 Dec, each player's own side).
check("per-side tray: pocketed+remaining on each card (Step488 count pill out)",
    !hud.includes("p3d-tray") &&
    hud.includes("sideBallsFor") &&
    !hud.includes('"p3d-player__count",') &&
    hud.includes("p3d-chip--in") &&
    hud.includes("p3d-chip--left"));
check("no WAITING inactive card, heading tag only",
    !hud.includes(': "WAITING";') &&
    hud.includes("this.matchTurn.textContent = \"\";"));
const scene = read("../../gameplay/GameplayScene.js");
check("no transition waiting / balls-moving / opponent-turn text",
    scene.includes("Step458B (Sir: remove extra text") &&
    !scene.includes('return "OPPONENT\'S TURN";') &&
    !scene.includes('return "BALLS MOVING";') &&
    !scene.includes('text = "Balls moving"'));
check("3D rack visual ON in live game (Step467 Sir pocket return), logic/sound kept",
    read("../../main3d.js").includes("visual: true") &&
    read("../../balls/BallReturn.js")
        .includes("this.group.visible = this.visual;"));
check("disclosed practice + Human Model preserved in HUD",
    hud.includes("COMPUTER") &&
    read("../../practice/practiceLevels.js")
        .includes("Human Model"));
console.log(`\nStep458B: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

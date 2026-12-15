// ============================================================
// COACH GHOST-BALL DIAGRAM (Wave 13-B, 2026-12-15)
// ============================================================
//
// The audit's Coach row: "Real solver, seated-only" but
// "Text + raw coordinates, no ghost-ball visual". Root
// cause: the coach payload carried only the ghost
// position, two direction vectors and the pocket INDEX -
// no cue ball, no target ball, no other balls, no pocket
// position - so the client could only print coordinates
// ("Ghost ball at (0.3, 0.4)", "into the 3 pocket").
//
//   A. Server: each coach line now carries the recorded
//      pre-shot table (cue + sanitised balls + target),
//      the pocket name/position, a ghost even on the
//      potCandidates fallback path, and cutDeg in degrees.
//      No solver state (targets/group/zone) leaks.
//   B. Client model/text: plain language, pocket named,
//      no raw coordinates; partial/legacy payloads degrade
//      to text alone, nothing invented; adversarial fields
//      never render.
//   C. Diagram DOM: table, six pockets (called one
//      ringed), balls, cue, dashed ghost, aim + object
//      lines, legend - in both coach surfaces
//      (CoachDrillsView and ReplaysView).
//   D. Seated-only guard untouched: the coach route still
//      authenticates and loads through loadSeatedReplay
//      (behaviour pinned by DurableReplayDetailTest).
//
// No database, no network.
// Run: node server/tests/CoachGhostBallDiagramTest.js

import fs from "node:fs";

import {
    coachForMatch, suggestLine, suggestionFrom,
    COACH_POCKET_NAMES
} from "../services/ShotCoachService.js";
import {
    buildCoachDiagram, coachDiagramModel, coachLineText,
    coachPocketName, tablePositionPercent
} from "../../src/game3d/ui/coachDiagram.js";
import CoachDrillsView from
    "../../src/game3d/ui/CoachDrillsView.js";
import ReplaysView, { coachLineText as replayCoachLineText } from
    "../../src/game3d/ui/ReplaysView.js";
import {
    makeDocument, allText, walk
} from "../../src/game3d/ui/tests/ProgressionUiTestSupport.js";

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
    if (condition) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

function section(title) {
    console.log(`\n  -- ${title} --`);
}

const TABLE = {
    cue: { x: -0.6708, z: 1.3416 },
    balls: [
        { number: 1, x: 0, z: 0 },
        { number: 2, x: -1.5, z: 2.0 },
        { number: 8, x: 1.8, z: -3.0 }
    ],
    targets: [1, 2],
    group: "NONE",
    isBreak: false,
    eightOn: false,
    ballInHand: false,
    zone: "ANYWHERE"
};

console.log("\nCOACH GHOST-BALL DIAGRAM\n");

section("A. server line carries the drawable table");
{
    const line = suggestLine(TABLE, () => 0.5);
    check("A1 suggestion exists with cue + balls + target",
        line && line.cue.x === TABLE.cue.x &&
        line.cue.z === TABLE.cue.z &&
        Array.isArray(line.balls) && line.balls.length === 3 &&
        line.target && line.target.number === line.targetBall &&
        TABLE.balls.some((b) => b.number === line.target.number &&
            b.x === line.target.x && b.z === line.target.z));
    check("A2 pocket is named and positioned, index kept",
        Number.isInteger(line.pocket) &&
        line.pocketName === COACH_POCKET_NAMES[line.pocket] &&
        line.pocketPos &&
        Math.abs(Math.abs(line.pocketPos.x) - 2.4) < 1e-9 &&
        [0, 4.8].includes(Math.abs(line.pocketPos.z)));
    check("A3 ghost present and on the cue->contact line",
        line.ghost && Number.isFinite(line.ghost.x) &&
        Number.isFinite(line.ghost.z));
    check("A4 cutDeg is degrees, not radians",
        Number.isFinite(line.cutDeg) &&
        line.cutDeg >= 0 && line.cutDeg <= 90);
    check("A5 no solver state leaks into the line",
        !("targets" in line) && !("group" in line) &&
        !("zone" in line) && !("eightOn" in line) &&
        line.balls.every((b) =>
            Object.keys(b).sort().join() === "number,x,z"));

    // Adversarial snapshot rows are sanitised, not echoed.
    const dirty = suggestLine({
        ...TABLE,
        balls: [
            ...TABLE.balls,
            { number: 1, x: 9, z: 9 },
            { number: 99, x: 0, z: 0 },
            { number: 3, x: NaN, z: 0 },
            { number: 4, x: 0.5, z: 0.5, hiddenPoint: "HIDDEN-1" }
        ]
    }, () => 0.5);
    check("A6 balls sanitised: dedupe, range, finite, named fields",
        dirty && dirty.balls.length === 4 &&
        dirty.balls.filter((b) => b.number === 1).length === 1 &&
        !JSON.stringify(dirty).includes("HIDDEN-1"));

    // The potCandidates fallback candidate has no ghost;
    // it is derived from the candidate's own direction/d1.
    const fallback = suggestionFrom({
        number: 1, pocket: 2, direction: { x: 0, z: -1 },
        objectDir: { x: -1, z: 0 }, d1: 1.3416,
        power: 0.5, chance: 0.5, cut: Math.PI / 6
    }, TABLE);
    check("A8 fallback ghost = cue + direction * d1, cut in deg",
        Math.abs(fallback.ghost.x - TABLE.cue.x) < 1e-9 &&
        Math.abs(fallback.ghost.z) < 1e-9 &&
        Math.abs(fallback.cutDeg - 30) < 1e-9 &&
        fallback.pocketName === "left side" &&
        fallback.pocketPos.x === -2.4 &&
        fallback.pocketPos.z === 0);

    const report = coachForMatch({
        shots: [{ n: 2, userId: "u1", potted: [], foul: false,
            table: TABLE }],
        userId: "u1",
        random: () => 0.5
    });
    check("A7 coachForMatch lines carry the diagram fields",
        report.shots.length === 1 &&
        report.shots[0].shotNumber === 2 &&
        report.shots[0].cue && report.shots[0].balls.length === 3 &&
        typeof report.shots[0].pocketName === "string");
}

section("B. client text + model");
{
    const line = {
        shotNumber: 4, targetBall: 3, pocket: 0,
        pocketName: "top-left corner",
        pocketPos: { x: -2.4, z: -4.8 },
        cue: { x: 0, z: 1 }, ghost: { x: 0, z: -0.28 },
        target: { number: 3, x: 0, z: 0 },
        balls: [{ number: 3, x: 0, z: 0 },
            { number: 9, x: 1, z: 2 }],
        direction: { x: 0, z: -1 },
        objectDir: { x: -0.45, z: -0.89 },
        power: 0.7, chance: 0.62, cutDeg: 12.4
    };
    check("B1 text names ball, pocket place, chance, power, cut",
        coachLineText(line) ===
            "Shot 4: pot ball 3 into the top-left corner " +
            "pocket — 62% chance, power 0.70, 12° cut. " +
            "Aim the cue ball at the dashed ghost ball " +
            "touching ball 3.");
    check("B2 no raw coordinates in the text",
        !/\(\s*-?\d/.test(coachLineText(line)) &&
        !coachLineText(line).includes("0.28"));
    check("B3 pocket index alone still reads as a place",
        coachPocketName({ pocket: 3 }) === "right side" &&
        coachLineText({ ...line, pocketName: undefined,
            pocket: 3 }).includes("the right side pocket") &&
        !coachLineText({ ...line, pocketName: undefined,
            pocket: 3 }).includes("the 3 pocket"));
    check("B4 legacy string pocket + no ghost degrades plainly",
        coachLineText({ shotNumber: 1, targetBall: 5,
            pocket: "side", power: 0.5, chance: 0.5 }) ===
            "Shot 1: pot ball 5 into the side pocket — " +
            "50% chance, power 0.50. Aim to send ball 5 " +
            "to that pocket.");
    check("B5 ReplaysView re-export is the same text",
        replayCoachLineText(line) === coachLineText(line));

    const model = coachDiagramModel(line);
    check("B6 model carries cue/ghost/target/pocket/balls",
        model && model.cue.z === 1 && model.ghost.z === -0.28 &&
        model.target.number === 3 &&
        model.pocketPos.x === -2.4 && model.balls.length === 2);
    check("B7 partial payloads have no model (text alone)",
        coachDiagramModel({ ghost: { x: 0, z: 0 } }) === null &&
        coachDiagramModel(null) === null &&
        coachDiagramModel({ ...line, cue: null }) === null &&
        buildCoachDiagram(makeDocument(),
            { ghost: { x: 0, z: 0 } }) === null);
    check("B8 pocket position falls back to known geometry",
        coachDiagramModel({ ...line, pocketPos: undefined })
            .pocketPos.z === -4.8);
    check("B9 percent mapping matches the clip table",
        tablePositionPercent(0, 0).left === 50 &&
        tablePositionPercent(0, 0).top === 50 &&
        tablePositionPercent(99, -99).left === 100 &&
        tablePositionPercent(99, -99).top === 0);
}

section("C. diagram DOM in both coach surfaces");
{
    const line = {
        shotNumber: 2, targetBall: 5, pocket: 5,
        pocketName: "bottom-right corner",
        pocketPos: { x: 2.4, z: 4.8 },
        cue: { x: -1, z: -1 }, ghost: { x: 0.8, z: 2.72 },
        target: { number: 5, x: 1, z: 3 },
        balls: [{ number: 5, x: 1, z: 3 },
            { number: 11, x: -1.5, z: 0.5 }],
        power: 0.7, chance: 0.62, cutDeg: 20,
        hiddenPoint: "HIDDEN-SENTINEL-999",
        walletAddress: "WALLET-SENTINEL-888"
    };

    const diagram = buildCoachDiagram(makeDocument(), line);
    const classes = [];
    walk(diagram, (node) => classes.push(node.className || ""));
    const count = (needle) =>
        classes.filter((c) => c.includes(needle)).length;
    check("C1 table + six pockets, called pocket ringed",
        count("p3d-coachdiag__pocket") === 6 &&
        count("p3d-coachdiag__pocket--called") === 1);
    check("C2 balls, cue, target ring and dashed ghost render",
        count("p3d-coachdiag__ball") === 3 &&
        count("p3d-coachdiag__ball--cue") === 1 &&
        count("p3d-coachdiag__ball--target") === 1 &&
        count("p3d-coachdiag__ghost") === 1);
    check("C3 aim + object lines and legend render",
        count("p3d-coachdiag__lines") === 1 &&
        allText(diagram).includes("dashed ring = ghost ball") &&
        allText(diagram).includes("bottom-right corner pocket"));
    check("C4 adversarial fields never render",
        !allText(diagram).includes("HIDDEN-SENTINEL-999") &&
        !allText(diagram).includes("WALLET-SENTINEL-888"));

    const coachClient = {
        async getDrills() {
            return { ok: true, drills: [] };
        },
        async getDrillFeed() {
            return { ok: true, feed: [] };
        },
        async getMyReplays() {
            return { ok: true, replays: [{ matchId: "m1",
                players: [{ userId: "u1", username: "A" }],
                shotCount: 3 }] };
        },
        async getCoach() {
            return { ok: true, missed: 1, skippedNoTable: 0,
                shots: [line] };
        }
    };
    const coachView = new CoachDrillsView({
        ws5Client: coachClient, document: makeDocument()
    });
    await coachView.load();
    await coachView.loadCoach("m1");
    const coachClasses = [];
    walk(coachView.element, (node) =>
        coachClasses.push(node.className || ""));
    check("C5 CoachDrillsView renders text + diagram",
        allText(coachView.element)
            .includes("Shot 2: pot ball 5 into the " +
                "bottom-right corner pocket") &&
        coachClasses.some((c) => c.includes("p3d-coachdiag__ghost")) &&
        !allText(coachView.element).includes("HIDDEN-SENTINEL-999"));

    const replayClient = {
        async getReplay() {
            return { ok: true, replay: {
                matchId: "m1",
                players: [{ userId: "u1", username: "A" },
                    { userId: "u2", username: "B" }],
                shots: [{ n: 2, userId: "u1", potted: [],
                    foul: false }],
                recordedAt: "2026-12-14T00:00:00Z"
            } };
        },
        async getCoach() {
            return { ok: true, missed: 1, skippedNoTable: 0,
                shots: [line] };
        }
    };
    const replayView = new ReplaysView({
        ws5Client: replayClient, document: makeDocument()
    });
    await replayView.load("m1");
    await replayView.loadCoach();
    const replayClasses = [];
    walk(replayView.element, (node) =>
        replayClasses.push(node.className || ""));
    check("C6 ReplaysView renders text + diagram",
        allText(replayView.element)
            .includes("Shot 2: pot ball 5 into the " +
                "bottom-right corner pocket") &&
        replayClasses.some((c) =>
            c.includes("p3d-coachdiag__ghost")) &&
        !allText(replayView.element)
            .includes("WALLET-SENTINEL-888"));
}

section("D. seated-only guard untouched");
{
    const routes = fs.readFileSync(new URL(
        "../routes/replays.routes.js", import.meta.url), "utf8");
    const coachRouter = routes.slice(
        routes.indexOf("export function createCoachRouter"));
    check("D1 coach route still authenticates + seated-only",
        coachRouter.includes("router.use(authenticate)") &&
        coachRouter.includes("loadSeatedReplay(") &&
        coachRouter.includes("coachForMatch({"));
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);

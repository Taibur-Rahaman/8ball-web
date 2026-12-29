// ============================================================
// COACH GHOST-BALL DIAGRAM (Wave 13-B, 2026-12-15)
// ============================================================
//
// The shot coach used to print raw solver coordinates -
// "Aim the cue ball towards (0.1, -0.2). Ghost ball at
// (0.3, 0.4)." and, because the pocket arrives as an index,
// "pot ball 3 into the 3 pocket". Coordinates are not
// coaching: a player cannot aim at a pair of numbers.
//
// This module draws the line instead, on the same 2D table
// geometry the best-shot clip player already uses (play
// area x in [-2.4, 2.4], z in [-4.8, 4.8], z = -4.8 at the
// top): the recorded pre-shot balls, the white cue ball,
// the dashed ghost ball where the cue ball must arrive,
// the aim line cue -> ghost, and the object line from the
// target ball to the named pocket. Both coach surfaces
// (CoachDrillsView and ReplaysView) render through here so
// the diagram cannot drift between them.
//
// ---- DISPLAY ONLY / NAMED FIELDS ONLY ----
// Only the named diagram fields are read (cue, balls,
// target, ghost, pocket/pocketName/pocketPos, targetBall,
// chance, power, cutDeg). Anything else on the payload -
// hidden point, wallet, stake - cannot render, and the
// tests pin that with adversarial payloads. A line without
// a drawable table (an older server, a partial payload)
// degrades to the plain-language text alone: still no raw
// coordinates, and nothing is invented to fill the gap.

const STYLE_ID = "pool3d-coach-diagram-style";

const CSS = `
.p3d-coachdiag {
    position: relative;
    width: min(220px, 72vw);
    aspect-ratio: 1 / 2;
    margin: 10px auto 4px;
    border: 0; border-radius: 0;
    clip-path: polygon(12px 0, 100% 0, 100% calc(100% - 12px),
        calc(100% - 12px) 100%, 0 100%, 0 12px);
    background: radial-gradient(90% 60% at 50% 40%,
        rgba(198,255,90,0.14), rgba(5,6,5,0) 70%),
        linear-gradient(180deg, #175c33, #0d3d21);
    box-shadow: inset 0 0 0 10px rgba(20,26,18,0.85),
        inset 0 0 0 11px rgba(198,255,90,0.35);
    overflow: hidden;
}
.p3d-coachdiag__lines {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
}
.p3d-coachdiag__pocket {
    position: absolute;
    width: 9%;
    aspect-ratio: 1;
    transform: translate(-50%, -50%);
    border-radius: 50%;
    background: #101210;
    box-shadow: inset 0 0 0 1px rgba(237, 239, 232, 0.25);
}
.p3d-coachdiag__pocket--called {
    border: 2px solid #C6FF5A; box-sizing: border-box;
    box-shadow: 0 0 14px rgba(198,255,90,0.8),
        inset 0 0 8px rgba(198,255,90,0.5);
}
.p3d-coachdiag__ball {
    position: absolute;
    width: 8.5%;
    aspect-ratio: 1;
    transform: translate(-50%, -50%);
    border-radius: 50%;
    background: var(--arena-gold, #F7D250);
    color: #141414;
    font-size: 11px;
    font-weight: 700;
    display: grid;
    place-items: center;
}
.p3d-coachdiag__ball--cue { background: #F5F2EA; }
.p3d-coachdiag__ball--target {
    box-shadow: 0 0 0 2px #F7D250, 0 3px 6px rgba(0,0,0,0.55);
}
.p3d-coachdiag__ghost {
    position: absolute;
    width: 8.5%;
    aspect-ratio: 1;
    transform: translate(-50%, -50%);
    border-radius: 50%;
    border: 2px dashed #F5F2EA;
    background: rgba(245, 242, 234, 0.14);
    box-sizing: border-box;
}
.p3d-coachdiag__legend {
    font-size: 12px;
    line-height: 1.45;
    color: #a9b2a2;
    text-align: center;
    margin: 2px 0 4px;
}
.p3d-coachdiag__ball { box-shadow: 0 3px 6px rgba(0,0,0,0.55); }
`;

function ensureDiagramStyle(doc) {
    if (!doc || typeof doc.getElementById !== "function" ||
        doc.getElementById(STYLE_ID)) {
        return;
    }
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    doc.head.appendChild(style);
}

/**
 * Pocket names in pocketPositions() index order, as drawn
 * (x left-to-right, z top-to-bottom). Mirrors the server's
 * COACH_POCKET_NAMES; kept client-side so an index-only
 * payload still reads as a place, not a number.
 */
export const COACH_POCKET_NAMES = Object.freeze([
    "top-left corner",
    "top-right corner",
    "left side",
    "right side",
    "bottom-left corner",
    "bottom-right corner"
]);

/** The six pocket positions, same index order. */
export const COACH_POCKET_POSITIONS = Object.freeze([
    { x: -2.4, z: -4.8 },
    { x: 2.4, z: -4.8 },
    { x: -2.4, z: 0 },
    { x: 2.4, z: 0 },
    { x: -2.4, z: 4.8 },
    { x: 2.4, z: 4.8 }
]);

/**
 * Table position -> percent offsets on the 2D table.
 * Play area x in [-2.4, 2.4], z in [-4.8, 4.8], clamped
 * so a stray coordinate can never paint outside the
 * cloth. Shared with the clip player (ReplaysView's
 * ballPositionPercent is this function). Pure.
 */
export function tablePositionPercent(x, z) {
    const clamp = (v) => Math.min(100, Math.max(0, v));
    return {
        left: clamp(((Number(x) || 0) + 2.4) / 4.8 * 100),
        top: clamp(((Number(z) || 0) + 4.8) / 9.6 * 100)
    };
}

/** A finite {x, z} copy, or null. Pure. */
function point(value) {
    return value && Number.isFinite(value.x) &&
        Number.isFinite(value.z)
        ? { x: value.x, z: value.z }
        : null;
}

/**
 * The pocket's plain-language name for one coach line:
 * the server's pocketName, else the index's name, else a
 * legacy string pocket ("corner"/"side"), else "pocket".
 * Never the bare index. Pure.
 */
export function coachPocketName(line) {
    if (line && typeof line.pocketName === "string" &&
        line.pocketName !== "") {
        return line.pocketName;
    }
    if (line && Number.isInteger(line.pocket) &&
        COACH_POCKET_NAMES[line.pocket]) {
        return COACH_POCKET_NAMES[line.pocket];
    }
    if (line && typeof line.pocket === "string" &&
        line.pocket !== "") {
        return line.pocket;
    }
    return "pocket";
}

/** "top-left corner" -> "the top-left corner pocket". Pure. */
function pocketPhrase(line) {
    const name = coachPocketName(line);
    return name.endsWith("pocket")
        ? `the ${name}`
        : `the ${name} pocket`;
}

/**
 * One plain-language line for a coach suggestion. Pure.
 *
 * "Shot 4: pot ball 3 into the top-left corner pocket -
 * 62% chance, power 0.70, 12° cut. Aim the cue ball at
 * the dashed ghost ball touching ball 3."
 *
 * No raw coordinates, ever: the diagram carries the
 * geometry, this carries the words.
 */
export function coachLineText(line) {
    const safe = line || {};
    const chance = Number.isFinite(safe.chance)
        ? `${Math.round(safe.chance * 100)}%`
        : "—";
    const power = Number.isFinite(safe.power)
        ? safe.power.toFixed(2)
        : "—";
    const cut = Number.isFinite(safe.cutDeg)
        ? `, ${Math.round(safe.cutDeg)}° cut`
        : "";
    const target = safe.targetBall ?? "—";
    let text = `Shot ${safe.shotNumber ?? "—"}: pot ball ` +
        `${target} into ${pocketPhrase(safe)} ` +
        `— ${chance} chance, power ${power}${cut}.`;
    text += point(safe.ghost)
        ? ` Aim the cue ball at the dashed ghost ball ` +
            `touching ball ${target}.`
        : ` Aim to send ball ${target} to that pocket.`;
    return text;
}

/**
 * The drawable model for one coach line, or null when the
 * payload does not carry a table to draw (older server /
 * partial line - the caller shows the text alone).
 *
 * Requires cue + ghost + target + pocket position; the
 * pocket position falls back to the known geometry for
 * the pocket index, and the target to the matching ball
 * in `balls`. Balls are sanitised to numbered balls at
 * finite positions - nothing else on the payload is read.
 * Pure.
 */
export function coachDiagramModel(line) {

    if (!line || typeof line !== "object") {
        return null;
    }

    const cue = point(line.cue);
    const ghost = point(line.ghost);
    const pocketPos = point(line.pocketPos) ||
        (Number.isInteger(line.pocket) &&
            COACH_POCKET_POSITIONS[line.pocket]
            ? { ...COACH_POCKET_POSITIONS[line.pocket] }
            : null);

    const seen = new Set();
    const balls = [];
    for (const ball of (Array.isArray(line.balls)
        ? line.balls : [])) {
        if (!ball || !Number.isInteger(ball.number) ||
            ball.number < 1 || ball.number > 15 ||
            seen.has(ball.number) || !point(ball)) {
            continue;
        }
        seen.add(ball.number);
        balls.push({ number: ball.number, x: ball.x, z: ball.z });
    }

    const targetBall = Number.isInteger(line.targetBall)
        ? line.targetBall
        : null;
    const target = point(line.target)
        ? { number: targetBall, ...point(line.target) }
        : balls.find((ball) => ball.number === targetBall) ||
            null;

    if (!cue || !ghost || !pocketPos || !target) {
        return null;
    }

    if (targetBall !== null &&
        !balls.some((ball) => ball.number === targetBall)) {
        balls.push({ number: targetBall, x: target.x, z: target.z });
    }

    return {
        cue,
        ghost,
        pocketPos,
        pocketIndex: Number.isInteger(line.pocket)
            ? line.pocket
            : null,
        targetBall,
        target,
        balls
    };

}

/** SVG coordinate pair in the 48x96 viewBox (table x10). */
function svgPoint(p) {
    return {
        x: (Math.min(2.4, Math.max(-2.4, p.x)) + 2.4) * 10,
        y: (Math.min(4.8, Math.max(-4.8, p.z)) + 4.8) * 10
    };
}

/**
 * The diagram node for one coach line, or null when the
 * line has no drawable table. `doc` is the view's
 * document (the test stub included).
 */
export function buildCoachDiagram(doc, line) {

    const model = coachDiagramModel(line);
    if (!doc || !model) {
        return null;
    }

    ensureDiagramStyle(doc);

    const el = (tag, className, text) => {
        const node = doc.createElement(tag);
        if (className) {
            node.className = className;
        }
        if (text !== undefined) {
            node.textContent = text;
        }
        return node;
    };
    const place = (parent, node, p) => {
        const pos = tablePositionPercent(p.x, p.z);
        node.style.left = `${pos.left}%`;
        node.style.top = `${pos.top}%`;
        parent.appendChild(node);
        return node;
    };

    const wrap = el("div");
    const table = el("div", "p3d-coachdiag");
    table.setAttribute?.("role", "img");
    table.setAttribute?.("aria-label", coachLineText(line));

    // Aim + object lines under the balls. Real SVG needs
    // the SVG namespace; the test stub has no
    // createElementNS and takes the plain element.
    const svg = typeof doc.createElementNS === "function"
        ? doc.createElementNS("http://www.w3.org/2000/svg", "svg")
        : doc.createElement("svg");
    svg.setAttribute?.("class", "p3d-coachdiag__lines");
    svg.setAttribute?.("viewBox", "0 0 48 96");
    svg.setAttribute?.("preserveAspectRatio", "none");
    svg.setAttribute?.("aria-hidden", "true");
    if (!svg.className) {
        svg.className = "p3d-coachdiag__lines";
    }

    const addLine = (from, to, stroke, dash) => {
        const a = svgPoint(from);
        const b = svgPoint(to);
        const node = typeof doc.createElementNS === "function"
            ? doc.createElementNS(
                "http://www.w3.org/2000/svg", "line")
            : doc.createElement("line");
        node.setAttribute?.("x1", String(a.x));
        node.setAttribute?.("y1", String(a.y));
        node.setAttribute?.("x2", String(b.x));
        node.setAttribute?.("y2", String(b.y));
        node.setAttribute?.("stroke", stroke);
        node.setAttribute?.("stroke-width", "0.7");
        if (dash) {
            node.setAttribute?.("stroke-dasharray", dash);
        }
        svg.appendChild(node);
    };

    addLine(model.cue, model.ghost, "#eef1e8", "2 1.4");
    addLine(model.target, model.pocketPos, "#C6FF5A", "2.4 1.2");
    table.appendChild(svg);

    COACH_POCKET_POSITIONS.forEach((pocket, index) => {
        place(table, el("div",
            "p3d-coachdiag__pocket" +
            (index === model.pocketIndex
                ? " p3d-coachdiag__pocket--called"
                : "")), pocket);
    });

    const BALL_COLOURS = ["", "#F7D250", "#2f74c0", "#d6362b",
        "#6b3fa0", "#e07b24", "#1e7a46", "#7a2e2e", "#141414"];
    for (const ball of model.balls) {
        const node = place(table, el("div",
            "p3d-coachdiag__ball" +
            (ball.number === model.targetBall
                ? " p3d-coachdiag__ball--target"
                : ""),
            String(ball.number)), ball);
        const colour = BALL_COLOURS[ball.number > 8
            ? ball.number - 8 : ball.number];
        if (node.style && colour) {
            node.style.background = ball.number > 8
                ? `linear-gradient(180deg, #f2efe4 0 28%, ` +
                    `${colour} 28% 72%, #f2efe4 72%)`
                : colour;
            if (ball.number === 8) {
                node.style.color = "#eef1e8";
            }
        }
    }

    place(table, el("div", "p3d-coachdiag__ghost"), model.ghost);
    place(table,
        el("div", "p3d-coachdiag__ball p3d-coachdiag__ball--cue"),
        model.cue);

    wrap.appendChild(table);
    wrap.appendChild(el("div", "p3d-coachdiag__legend",
        "Shot diagram. White: cue ball path. Lime: object " +
        "ball path. Gold ring: " +
        `ball ${model.targetBall ?? "—"} · dashed ring = ` +
        `ghost ball (aim here) · to ${pocketPhrase(line)}.`));

    return wrap;

}

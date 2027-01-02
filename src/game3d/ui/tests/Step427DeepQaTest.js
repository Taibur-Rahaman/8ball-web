// Step427 deep-QA detector pin (lane C spec, step427C-audit.md).
// Runs scripts/deep-qa.mjs against this tree and proves the
// detector catches seeded defects of yesterday's classes:
// a removed font weight, the bot firing under the popup, an
// unmapped view, a breakpoint the matrix does not bracket.
// On step425 patterns the tree run FAILS (19-20 checks); it
// passes only once the Step427 A/B fixes are in. That is the
// regression gate, not a flake: do not weaken it to go green.
// Run: node src/game3d/ui/tests/Step427DeepQaTest.js
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
    runDeepQa, parseFontImports, fontViolations, botFireMs,
    parseAimHold, VIEWPORT_MATRIX, EXPECTED_VIEWS,
    EXPECTED_POPUPS, DORMANT_POPUPS
} from "../../../../scripts/deep-qa.mjs";

let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
};
const ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../../../..");

console.log("\nSTEP427 DEEP QA\n");

// ---- seeded defect: font tuple with no imported file ----
{
    const imports = parseFontImports(
        'import "@fontsource/barlow/700.css";' +
        'import "@fontsource/barlow-condensed/800-italic.css";');
    const seeded = [{ rel: "seed.js", text:
        ".a{font:800 14px Barlow,sans-serif}" +
        ".b{font:italic 900 16px 'Barlow Condensed',sans-serif}" +
        ".c{font:italic 800 16px var(--fc)}" +
        ".px{--fc:'Barlow Condensed',sans-serif}" }];
    const { bad } = fontViolations(seeded, imports);
    const tuples = bad.map((b) => b.tuple).sort();
    // Our own sheet (fonts/archivo.css) carries ranges of weights.
    const own = parseFontImports("", '@font-face { font-family: "Barlow"; ' +
        "font-style: italic; font-weight: 600 800; }");
    check("own font file: every weight of its range, in its style only",
        [...own].join() === "Barlow|600|italic,Barlow|700|italic,Barlow|800|italic");
    check("seeded missing font weights caught (Barlow 800, Condensed 900 italic)",
        tuples.join(",") ===
        "Barlow Condensed|900|italic,Barlow|800|normal",
        tuples.join(","));
    const fixed = parseFontImports(
        'import "@fontsource/barlow/800.css";' +
        'import "@fontsource/barlow-condensed/900-italic.css";' +
        'import "@fontsource/barlow-condensed/800-italic.css";');
    check("same tuples pass once the files are imported",
        fontViolations(seeded, fixed).bad.length === 0);
}

// ---- seeded defect: bot fires under the popup ----
{
    // Step425 arithmetic through the real step loop.
    const fire = botFireMs({ sweepMs: 520, holdBaseMs: 320,
        previewMs: 2200, stepMs: 16 });
    check("step425 bot timing caught (fires before 2200ms popup ends)",
        fire < 2200, `fire=${fire}ms`);
    check("margin/timestamp hold passes",
        botFireMs({ sweepMs: 520, holdBaseMs: 320,
            previewMs: 2200, stepMs: 16, extraMs: 32 }) >= 2200 &&
        botFireMs({ sweepMs: 220, holdBaseMs: 120,
            previewMs: 2200, timestampBased: true }) >= 2200);
    const parsed = parseAimHold(
        "export const AIM_SWEEP_MS = 520;\n" +
        "export const AIM_HOLD_MS = 320;\n" +
        "export const CALL_PREVIEW_MS = 2200;\n" +
        "export function aimHoldMs(sweepMs, holdMs, previewShown) {\n" +
        "    if (!previewShown) return holdMs;\n" +
        "    return Math.max(holdMs, CALL_PREVIEW_MS - sweepMs);\n}\n" +
        "const AIM_STEP_MS = 16;", "");
    check("aimHold parser reads step425 constants",
        parsed.previewMs === 2200 && parsed.extraMs === 0 &&
        parsed.stepMs === 16 && parsed.marginMs === 0 &&
        parsed.elapsedFormula === false &&
        parsed.timestampBased === false);
    const parsedFixed = parseAimHold(
        "export const AIM_SWEEP_MS = 520;\n" +
        "export const AIM_HOLD_MS = 320;\n" +
        "export const CALL_PREVIEW_MS = 2200;\n" +
        "export const AIM_STEP_MS = 16;\n" +
        "export const BOT_FIRE_MARGIN_MS = 2 * AIM_STEP_MS;\n" +
        "export function aimHoldMs(sweepMs, holdMs, p) {\n" +
        "    return Math.max(holdMs, CALL_PREVIEW_MS + " +
        "BOT_FIRE_MARGIN_MS - aimSweepElapsedMs(sweepMs));\n}\n" +
        "export function aimHoldRemainingMs(s, n, holdMs) {\n" +
        "    const elapsed = Math.max(0, n - s);\n" +
        "    return Math.max(holdMs, CALL_PREVIEW_MS + " +
        "BOT_FIRE_MARGIN_MS - elapsed);\n}\n" +
        "const aimStartedAt = this.now();\n" +
        "aimHoldRemainingMs(aimStartedAt, this.now(), 320);",
        "const aimStartedAt = this.now();\n" +
        "aimHoldRemainingMs(aimStartedAt, this.now(), 320);");
    check("aimHold parser reads margin+elapsed+timestamp (both paths)",
        parsedFixed.marginMs === 32 &&
        parsedFixed.elapsedFormula === true &&
        parsedFixed.timestampBased === true &&
        botFireMs({ sweepMs: 520, holdBaseMs: 320,
            previewMs: 2200, stepMs: 16,
            marginMs: parsedFixed.marginMs,
            elapsedFormula: true,
            timestampBased: true }) === 2232 &&
        botFireMs({ sweepMs: 520, holdBaseMs: 320,
            previewMs: 2200, stepMs: 16, marginMs: 32,
            elapsedFormula: true, timestampBased: true,
            jitterMs: 137 }) >= 2232);
}

// ---- matrix + inventory shape ----
{
    const kinds = new Set(VIEWPORT_MATRIX.map((v) => v.kind));
    check("viewport matrix: P+L+tablet+wide+boundary+keyboard+safe-area",
        ["portrait", "landscape", "tablet", "wide", "boundary"]
            .every((k) => kinds.has(k)) &&
        VIEWPORT_MATRIX.some((v) => v.w === 420 && v.h === 912) &&
        VIEWPORT_MATRIX.some((v) => v.w === 912 && v.h === 420) &&
        VIEWPORT_MATRIX.some((v) => v.w >= 1440) &&
        VIEWPORT_MATRIX.some((v) => v.keyboardOpen) &&
        VIEWPORT_MATRIX.some((v) => v.safeArea));
    check("inventory constants: 40 views, live popups, dormant disjoint",
        EXPECTED_VIEWS.length === 40 &&
        !EXPECTED_VIEWS.includes("CHAT") &&
        EXPECTED_POPUPS.every((p) => !DORMANT_POPUPS.includes(p)));
}

// ---- the tree itself ----
const here = await runDeepQa(ROOT);
for (const c of here.checks) {
    check(`[${c.group}] ${c.id}`, c.status !== "fail", c.detail);
}
check("detector summary: zero fails on this tree",
    here.summary.fail === 0,
    `${here.summary.pass} pass ${here.summary.fail} fail ` +
    `${here.summary.warn} warn`);

// ---- seeded-defect proof on the pre-fix tree, when present --
// (hidden_files layout only; absent in a clean repo checkout,
// where the seeded unit checks above carry the proof.)
const step425 = path.resolve(ROOT, "../step425-work");
if (existsSync(path.join(step425, "src/game3d/ui/ViewState.js"))) {
    const before = await runDeepQa(step425);
    const failedIds = new Set(before.checks
        .filter((c) => c.status === "fail").map((c) => c.id));
    const mustCatch = ["font-tuples-vs-imports", "cue-hero-tap",
        "knockout-tablist", "no-capital-v-display",
        "uppercase-pill-exemption", "no-step-labels",
        "iphone-inset-budgeting", "bot-after-popup",
        "pocket-flash-at-drop-start", "scratch-flash-reachable",
        "pocket-celebration-gate", "venues-refresh-race-guard",
        "owned-board-skin-use", "settings-radiogroup"];
    check("detector FAILS on step425 patterns (seeded-defect proof)",
        before.summary.fail >= 15 &&
        mustCatch.every((id) => failedIds.has(id)),
        `${before.summary.fail} fails; missing: ` +
        mustCatch.filter((id) => !failedIds.has(id)).join(","));
} else {
    console.log("  SKIP  step425 sibling tree not present");
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

// How a called pocket is SHOWN (2026-12-08, three rounds with the
// owner): my own call gets a small card in the middle of the table
// for one second; the other player's call is a gold ring on the
// pocket they named and no message at all. Reads the widget and the
// scene; looks only.

import { readFileSync } from "node:fs";
import { PROMPT_MS } from "../ui/PocketCallUI.js";

const ui = readFileSync(new URL("../ui/PocketCallUI.js", import.meta.url), "utf8");
const scene = readFileSync(new URL("../gameplay/GameplayScene.js", import.meta.url), "utf8");

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else { failed += 1; console.log("  FAIL", label, detail ? `- ${detail}` : ""); }
}

check("1 the note stays one second", PROMPT_MS === 1000);
check("2 it is hidden unless it has just spoken",
    /\.p3d-call\.p3d-call--visible,\s*\.p3d-call\.p3d-call--dimmed \{\s*opacity: 0;/.test(ui) &&
    /\.p3d-call\.p3d-call--visible\.p3d-call--flash,[\s\S]{0,80}opacity: 1;/.test(ui));
check("3 it sits in the middle, as a card of fixed width", /top: 46%;\s*bottom: auto;/.test(ui) && /width: min\(88vw, 340px\);/.test(ui));
check("4 nothing anchors it to the foot of the table any more (that stretched it top to bottom)",
    !/\.p3d-call \{[^}]*bottom: max\(/.test(ui) && !/\.p3d-call \{[^}]*bottom: 26px;[^}]*\}[\s\S]*$/.test(ui.slice(ui.indexOf("THE PROMPT IS A ONE-SECOND NOTE"))));
check("5 it speaks when a call is wanted, named, or missing",
    /if \(this\.visible && !was\) \{\s*this\._prompt\(\);/.test(ui) && /"Called: \.\.\.", for a second\s*this\._flash\(\);/.test(ui) &&
    /"p3d-call-layer--warn", true\);\s*this\._flash\(\);/.test(ui));
check("6 the other player's call never raises the note", /if \(this\.previewing\) \{\s*return;\s*\}/.test(ui));
check("7 it shows only the ring on the pocket they named, in gold, untappable",
    /\.p3d-call-layer--preview \.p3d-call__pocket \{\s*opacity: 0;\s*pointer-events: none;/.test(ui) &&
    /\.p3d-call-layer--preview \.p3d-call__pocket\.p3d-call__pocket--selected \{\s*opacity: 1;\s*border: 4px solid #F7D250;/.test(ui));
check("8 the scene switches that on for their call and off after it",
    /this\.pocketCallUI\.setPreview\(Boolean\(preview\)\);/.test(scene));
check("9 and their ring is never left looking like my call",
    /this\._showedCallPreview = false;\s*this\.pocketCallUI\.setSelected\(this\.shot\.calledPocket\);/.test(scene));

check("9b the widget's own prompt gives way while GROUPS DECIDED holds that spot; what the player does is still said at once",
    /this\.pocketCallUI\.noteGate = \(\) => !\(\s*this\.hud && this\.hud\._groupCallUntil > Date\.now\(\)\);/.test(scene) &&
    /this\.noteGate\(\) !== false/.test(ui) && /"Called: \.\.\.", for a second\s*this\._flash\(\);/.test(ui));
const theme = (await import("../ui/arenaTheme.js")).ARENA_THEME_CSS;
check("10 off the table (lobby, profile, wallet) the rings and the note are hidden",
    /#app\.p3d-off-table \.p3d-call-layer,\s*#app\.p3d-off-table \.p3d-call,\s*#app\.p3d-off-table \.p3d-groupcall \{ visibility: hidden; \}/.test(theme));
const reset = scene.slice(scene.indexOf("    resetGame() {"), scene.indexOf("    resetGame() {") + 1600);
check("11 a new rack takes the rings down at once, not on the next drawn frame",
    /this\._callState = null;/.test(reset) && /this\.pocketCallUI\.setVisible\(false\);/.test(reset));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

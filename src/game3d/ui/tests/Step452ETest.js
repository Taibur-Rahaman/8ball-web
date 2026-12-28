// Step452E cycle20 batch E: settings/help/support/legal/
// admin/branding/affiliate/replays/coach/install recheck
// P+L + broad client suite sweep.
// Fixes pinned: Escape is Back on Coach + Affiliate (dead
// before, unlike every other task page); Coach back stops
// the drill countdown interval and re-entry restarts it;
// Coach re-render keeps keyboard focus (START DRILL ->
// COMPLETE DRILL, not BODY); Coach card fills the dock
// inset instead of 100vh under the dock; Coach title is
// a heading; Replays back pauses the 2D clip timer.
// Money OFF, no push/deploy. Harness only, not phone.
// Run: node src/game3d/ui/tests/Step452ETest.js
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../../../..");
let passed = 0, failed = 0;
function check(label, cond, detail = "") {
    if (cond) { passed += 1; console.log("  PASS", label); }
    else { failed += 1;
        console.log("  FAIL", label, detail ? "-> " + detail : ""); }
}
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const coach = read("src/game3d/ui/CoachDrillsView.js");
const affiliate = read("src/game3d/ui/AffiliateView.js");
const replays = read("src/game3d/ui/ReplaysView.js");

check("1 coach Escape is Back, guarded typing/on-screen",
    /Step452E: Escape is Back here too/.test(coach) &&
    /event\.key !== "Escape"/.test(coach) &&
    /isContentEditable/.test(coach) &&
    /getClientRects\(\)\.length === 0/.test(coach));
check("2 affiliate Escape is Back, guarded",
    /Step452E: Escape is Back here too/.test(affiliate) &&
    /event\.key !== "Escape"/.test(affiliate) &&
    /isContentEditable/.test(affiliate));
check("3 coach back stops countdown, re-entry restarts",
    /_goBack\(\) \{\s+this\._stopClock\(\);/.test(coach) &&
    /this\._timer === null &&\s+\(this\.activeDrill\.endsAt/.test(coach) &&
    /this\._startClock\(\);\s+\}/.test(coach));
check("4 coach re-render keeps focus by label",
    /_captureFocus\(\)/.test(coach) &&
    /_restoreFocus\(focusLabel\)/.test(coach) &&
    /label === "START DRILL"[\s\S]{0,80}COMPLETE DRILL/.test(coach));
check("5 coach card fills dock inset, not 100vh under dock",
    /\.p3d-coach\.p3d-pagenav-inset \.p3d-coach__card \{\s+height: 100%;\s+max-height: 100%;/.test(coach));
check("6 coach title is heading level 1",
    /coachTitle\.setAttribute\?\.\("role", "heading"\)/.test(coach) &&
    /coachTitle\.setAttribute\?\.\("aria-level", "1"\)/.test(coach));
check("7 replays back pauses clip timer + stops 3D",
    /_goBack\(\) \{[\s\S]{0,300}this\._stopClip\(\);\s+this\.stop3D\(\);/.test(replays));
check("8 scope guards: legal money OFF, manifest fullscreen",
    /Deposits are OFF/.test(read("public/terms.html")) &&
    !/\bMODEL\b/.test(read("public/terms.html")) &&
    /"display": "fullscreen"/.test(
        read("public/manifest.webmanifest")));
check("9 limits self-styled root kept (451E)",
    read("src/game3d/ui/LimitsView.js")
        .includes('this._el("section", "px p3d-limits")'));
check("10 affiliate back exit kept (449E)",
    /p3d-affiliate__back/.test(affiliate) &&
    /aria-label", "Back"/.test(affiliate));

console.log(`Step452E: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

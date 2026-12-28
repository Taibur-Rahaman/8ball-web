// Step453E cycle21 batch E: trust/settings/admin/misc
// recheck P+L. Fixes pinned: Limits Escape is Back (dead
// before, only its sheets heard it); Muted aria-modal
// holds Tab + outcome announced + unmute/unblock focus
// restored; Coach COMPLETE -> START focus; Support SEND
// focus reclaimed; Blocked UNBLOCK focus restored;
// Report success focus + REPORT SENT live region;
// Settings status live region; Branding invalid hex
// flagged on change (not only Save); admin nav initial
// aria-current + arrow focus. Money OFF, no push/deploy.
// Harness fixtures only, not Sir's phone, not live.
// Run: node src/game3d/ui/tests/Step453ETest.js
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
const limits = read("src/game3d/ui/LimitsView.js");
const muted = read("src/game3d/ui/MutedBlockedView.js");
const coach = read("src/game3d/ui/CoachDrillsView.js");
const remaining = read("src/game3d/ui/RemainingScreens.js");
const trust = read("src/game3d/ui/TrustViews.js");
const settings = read("src/game3d/ui/SettingsView.js");
const admin = read("public/admin/index.html");

check("1 limits Escape is Back, guarded sheet/typing/screen",
    /Step453E: Escape is Back here too/.test(limits) &&
    /event\.key !== "Escape" \|\|\s+this\._sheetEl/.test(limits) &&
    /isContentEditable/.test(limits) &&
    /getClientRects\(\)\.length ===\s+0/.test(limits));
check("2 muted aria-modal holds Tab",
    /Step453E: aria-modal="true" must hold Tab/.test(muted) &&
    /event\.key !== "Tab"/.test(muted) &&
    /aria-modal", "true"/.test(muted));
check("3 muted outcome announced + focus restored",
    /msg\.setAttribute\?\.\("aria-live", "polite"\)/.test(muted) &&
    /_restoreActionFocus\("muted"\)/.test(muted) &&
    /_restoreActionFocus\("blocked"\)/.test(muted));
check("4 coach COMPLETE -> START focus symmetric",
    /label === "COMPLETE DRILL"\s+\? byLabel\("START DRILL"\)/.test(coach) &&
    /label === "START DRILL"[\s\S]{0,60}COMPLETE DRILL/.test(coach));
check("5 support SEND focus reclaimed only if lost",
    /Step453E: disabling the focused SEND/.test(remaining) &&
    /active === this\.doc\.body/.test(remaining));
check("6 blocked UNBLOCK focus restored after reload",
    /_loadBlocks\(true\)/.test(remaining) &&
    /_restoreBlockFocus\(\)/.test(remaining));
check("7 report success focus + REPORT SENT live region",
    /Promise\.resolve\(settled\)\.then/.test(trust) &&
    /back\.focus\?\.\(\)/.test(trust) &&
    /p3d-trust__sent-title[\s\S]{0,200}aria-live/.test(trust));
check("8 settings status is a live region",
    /p3d-settings__status[\s\S]{0,200}aria-live", "polite"/.test(settings));
check("9 branding invalid hex flagged on change",
    /Step453E: an invalid hex sat silent until Save/.test(admin) &&
    /hex\.setAttribute\("aria-invalid", "true"\)/.test(admin));
check("10 admin nav aria-current initial + arrows",
    /data-tab="overview" class="on" aria-current="page"/.test(admin) &&
    /Step453E: 15 nav stops, arrows dead/.test(admin) &&
    /ArrowDown/.test(admin));
check("11 money OFF guards: legal + manifest + no MODEL",
    /Deposits are OFF/.test(read("public/terms.html")) &&
    !/\bMODEL\b/.test(read("public/terms.html")) &&
    /"display": "fullscreen"/.test(
        read("public/manifest.webmanifest")));
check("12 prior E fixes kept (452E coach/affiliate Escape)",
    /Step452E: Escape is Back here too/.test(coach) &&
    /Step452E: Escape is Back here too/.test(
        read("src/game3d/ui/AffiliateView.js")));

console.log(`Step453E: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

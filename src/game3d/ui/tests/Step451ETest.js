// Step451E cycle19 batch E: settings/account/help/support/
// terms/privacy/fair-play/admin/branding/install/affiliate/
// reality-check/legal/social artwork recheck P+L.
// Fixes pinned: LimitsView root carries px itself (SAVE and
// Remove-my-limit styled on any mount, not only inside a .px
// ancestor); season-badges social PNG internal harness text
// removed (artwork eyeballed step451E-qa). Money OFF.
// Run: node src/game3d/ui/tests/Step451ETest.js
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
check("1 limits root carries px (self-styled any mount)",
    limits.includes('this._el("section", "px p3d-limits")'));
check("2 limits root rules twinned .px.p3d-limits",
    limits.includes(".px .p3d-limits, .px.p3d-limits {") &&
    limits.includes(".px.p3d-limits > .p3d-limits__title"));
check("3 limits SAVE lime primary + remove link 44px kept",
    /\.p3d-limits \.p3d-limits__primary\{[^}]*#C6FF5A/
        .test(limits) &&
    /\.px \.p3d-limits__link \{[^}]*min-height:44px/
        .test(limits));
check("4 limits honest deposits-off copy, break SOON",
    /Deposits are off now/.test(limits) &&
    /START A \$\{label\} BREAK/.test(limits));

// Social artwork: season-badges b64 decodes at claimed size;
// internal harness wording was painted out (QA eyeball:
// step451E-qa/problem-social-badges-before-after.png).
const buf = Buffer.from(read(
    "public/social-b64/fb-ig-season-badges-1080x1350.png.b64")
    .trim(), "base64");
check("5 season-badges social b64 decodes 1080x1350",
    buf.toString("ascii", 12, 16) === "IHDR" &&
    buf.readUInt32BE(16) === 1080 &&
    buf.readUInt32BE(20) === 1350 && buf.length > 50000);
check("6 social.html no MODEL, no harness wording",
    !/\bMODEL\b/.test(read("public/social.html")) &&
    !/harness|Step395/.test(read("public/social.html")));

// Scope guards rechecked cycle19.
check("7 legal static pages money OFF, no MODEL",
    /Deposits are OFF/.test(read("public/terms.html")) &&
    !/\bMODEL\b/.test(read("public/terms.html")) &&
    !/\bMODEL\b/.test(read("public/privacy.html")));
check("8 manifest fullscreen install kept",
    /"display": "fullscreen"/.test(
        read("public/manifest.webmanifest")) &&
    /display_override/.test(read("public/manifest.webmanifest")));
check("9 gear shared outline icon exported",
    /export function settingsGearEl/.test(
        read("src/game3d/ui/glossyIcons.js")) &&
    /settings-gear/.test(read("src/game3d/ui/glossyIcons.js")));
check("10 settings footer honest quality device-local",
    /Quality is saved on this device/
        .test(read("src/game3d/ui/SettingsView.js")));

console.log(`Step451E: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

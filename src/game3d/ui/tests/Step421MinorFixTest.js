// Step421 minor flags (second verification of step420):
// 11 Settings title vs back button (portrait), 16 hero
// "PLAY 1v1" exact casing. Caption tofu is image-side
// (compose script), pinned by the recomposed recheck set.
import fs from "node:fs";

let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed++; console.log(`  PASS  ${name}`); }
    else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};
const read = (rel) => fs.readFileSync(
    new URL(rel, import.meta.url), "utf8");
console.log("\nSTEP421 MINOR FLAGS\n");

const settings = read("../SettingsView.js");
check("11a titlerow 16px gap, flex row",
    settings.includes(
        ".p3d-settings__titlerow{display:flex;" +
        "align-items:center;gap:16px}"));
check("11b back button fixed slot, cannot be overlapped",
    settings.includes(
        ".p3d-settings__titlerow " +
        ".p3d-settings__backbtn{flex:0 0 auto"));
check("11c title shrinks in own slot (min-width:0)",
    settings.includes(
        ".p3d-settings__titlerow " +
        ".p3d-settings__title{flex:1 1 auto;min-width:0}"));
check("11d title still Settings, back still wired",
    settings.includes('"h p3d-settings__title", "Settings"') &&
    settings.includes("this.backButton = back"));

const home = read("../HomeView.js");
check("16a hero copy exact PLAY 1v1, one text node",
    home.includes('el("h1", "fh-h1", "PLAY 1v1")'));
check("16b hero heading has no uppercase transform",
    /\.fh \.fh-h1\{[^}]*text-transform:none/.test(home));
check("16c other home headings stay uppercase",
    (home.match(/text-transform:uppercase/g) || [])
        .length >= 6);
check("16d no PLAY 1V1 / 1 ON 1 literal in HomeView",
    !home.includes("PLAY 1V1") &&
    !home.includes("1 ON 1"));
check("money OFF honesty kept (DEPOSIT SOON)",
    home.includes('"DEPOSIT SOON"'));

console.log(`\nSTEP421: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

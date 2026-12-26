// ============================================================
// SETTINGS VIEW (2026-12-15, client changes section 2 + 9)
// ============================================================
//
//   A  render: orientation segment, sound / vibration /
//      allow-friends-to-watch switches, honest words
//   B  flows: each control reports a one-field patch, the
//      touched control shows its new state at once, back
//   C  wiring: VIEW.SETTINGS exists, the lobby menu carries
//      it with an icon, main3d registers and routes it
//
// Run: node src/game3d/ui/tests/SettingsViewTest.js

import fs from "node:fs";

import SettingsView from "../SettingsView.js";
import { VIEW, isView } from "../ViewState.js";
import { NAV_ICONS } from "../LobbyView.js";

import {
    makeDocument, allText, findByClass
} from "./ProgressionUiTestSupport.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const read = (rel) => fs.readFileSync(
    new URL(rel, import.meta.url), "utf8");

const one = (root, token) => findByClass(root, token)[0];

console.log("\nSETTINGS VIEW\n");

// ============================================================
section("A. render");
// ============================================================

const patches = [];
let backed = 0;

const view = new SettingsView({
    document: makeDocument(),
    onChange: (patch) => patches.push(patch),
    onBack: () => { backed += 1; }
});

view.setPreferences({
    orientation: "portrait",
    sound: true,
    haptics: false,
    allowWatch: true
});

const text = allText(view.element);

check("A1 title and orientation words render",
    text.includes("Settings") && text.includes("Table orientation") /* Step353 batch6 design label */ &&
    text.includes("Portrait") && text.includes("Landscape"));
check("A2 sound, vibration and watch rows render",
    text.includes("Sound") && text.includes("Vibration") &&
    text.includes("Allow friends to watch"));
check("A3 watch hint says what off means",
    text.includes("Turn this off and they cannot"));
check("A4 portrait is the pressed segment",
    one(view.element,
        "p3d-settings__orientation-portrait")
        .getAttribute("aria-checked") === "true" &&
    one(view.element,
        "p3d-settings__orientation-landscape")
        .getAttribute("aria-checked") === "false");
check("A5 switches carry their state",
    one(view.element, "p3d-settings__toggle-sound")
        .getAttribute("aria-checked") === "true" &&
    one(view.element, "p3d-settings__toggle-haptics")
        .getAttribute("aria-checked") === "false" &&
    one(view.element, "p3d-settings__toggle-allowWatch")
        .getAttribute("aria-checked") === "true");
check("A6 switches are role=switch",
    one(view.element, "p3d-settings__toggle-sound")
        .getAttribute("role") === "switch");

// ============================================================
section("B. flows");
// ============================================================

one(view.element, "p3d-settings__orientation-landscape")
    .click();
check("B1 landscape tap reports the orientation patch",
    JSON.stringify(patches[patches.length - 1]) ===
        JSON.stringify({ orientation: "landscape" }));
check("B2 the segment shows the new choice at once",
    one(view.element,
        "p3d-settings__orientation-landscape")
        .getAttribute("aria-checked") === "true");

const before = patches.length;
one(view.element, "p3d-settings__orientation-landscape")
    .click();
check("B3 tapping the current choice reports nothing",
    patches.length === before);

one(view.element, "p3d-settings__toggle-sound").click();
check("B4 sound switch reports sound off",
    JSON.stringify(patches[patches.length - 1]) ===
        JSON.stringify({ sound: false }));

one(view.element, "p3d-settings__toggle-allowWatch")
    .click();
check("B5 watch switch reports the opt-out",
    JSON.stringify(patches[patches.length - 1]) ===
        JSON.stringify({ allowWatch: false }));
check("B6 watch switch shows off at once",
    one(view.element, "p3d-settings__toggle-allowWatch")
        .getAttribute("aria-checked") === "false");

view.setStatus("Saved to your account.");
check("B7 status line renders",
    allText(view.element).includes("Saved to your account."));

view.backButton.click();
check("B8 back reports once", backed === 1);

{
    const bare = new SettingsView({ document: null });
    check("B9 no document, no element, no throw",
        bare.element === null &&
        bare.setPreferences({ orientation: "landscape" })
            .orientation === "landscape");
}

// ============================================================
section("C. wiring");
// ============================================================

check("C1 VIEW.SETTINGS is a known view",
    VIEW.SETTINGS === "SETTINGS" && isView("SETTINGS"));
check("C2 lobby menu icon exists for settings",
    typeof NAV_ICONS.settings === "string" &&
    NAV_ICONS.settings.includes("<svg"));

const lobby = read("../LobbyView.js");
const homeShell = read("../HomeShell.js");
// 2026-12-17 run43 re-baseline: Wave24-B moved the settings
// entry out of the lobby rail into the HomeShell drawer
// (SETTINGS, group You) plus a HUD gear on the lobby itself
// (_goHome("settings")). Both routes are pinned reachable.
check("C3 drawer + lobby gear carry the settings entry",
    homeShell.includes('{ id: "settings", label: "SETTINGS", group: "You" }') &&
    lobby.includes('hudButton("settings", "settings"') &&
    lobby.includes('this._goHome("settings")'));

const main = read("../../main3d.js");
check("C4 main3d constructs and registers the settings page",
    main.includes("new SettingsView(") &&
    main.includes("viewState.register(VIEW.SETTINGS, settingsPage)"));
check("C5 main3d routes the settings menu id",
    main.includes('id === "settings"') &&
    main.includes("viewState.show(VIEW.SETTINGS)"));
// Quality segment (Wave 9): Auto default, one-field patch.
{
    const qv = new SettingsView({
        document: makeDocument(),
        onChange: (patch) => patches.push(patch)
    });
    check("C7 quality renders Auto/High/Low, Auto pressed",
        allText(qv.element).includes("Graphics quality") &&
        one(qv.element, "p3d-settings__quality-auto")
            .getAttribute("aria-checked") === "true" &&
        one(qv.element, "p3d-settings__quality-high")
            .getAttribute("aria-checked") === "false");
    one(qv.element, "p3d-settings__quality-low").click();
    check("C8 Low tap reports the quality patch at once",
        JSON.stringify(patches[patches.length - 1]) ===
            JSON.stringify({ quality: "low" }) &&
        one(qv.element, "p3d-settings__quality-low")
            .getAttribute("aria-checked") === "true");
    qv.setPreferences({ quality: "high" });
    check("C9 resolved quality re-renders pressed state",
        one(qv.element, "p3d-settings__quality-high")
            .getAttribute("aria-checked") === "true");
    qv.setPreferences({ quality: "bogus" });
    check("C10 invalid quality is ignored, not rendered",
        one(qv.element, "p3d-settings__quality-high")
            .getAttribute("aria-checked") === "true");
}

check("C6 main3d mounts the settings page",
    main.includes("container.appendChild(settingsPage)"));

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);

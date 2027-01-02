// Step420B lane B: issues 4 (fonts), 5 (subheadings),
// 11 (Settings), 12 (gear/bell/wallet). Design defaults are
// honest: every toggle is backed by a preference that
// main3d applies; money stays OFF (no rail touched).
import fs from "node:fs";
import SettingsView from "../SettingsView.js";
import {
    resolvePreferences, validatePreferencePatch,
    resolvedOrientation
} from "../../../../shared/preferences/preferences.js";
import {
    makeDocument, allText, findByClass
} from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
const check = (name, cond, detail = "") => {
    if (cond) { passed++; console.log(`  PASS  ${name}`); }
    else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};
const read = (rel) => fs.readFileSync(
    new URL(rel, import.meta.url), "utf8");
const one = (root, token) => findByClass(root, token)[0];
console.log("\nSTEP420B FONTS / SUBHEADINGS / SETTINGS / GEAR\n");

// 4: true italic files load; headings italic + uppercase.
const fonts = read("../arenaFonts.js");
const faces = read("../fonts/archivo.css");
check("4a headings 600-800 upright and italic, text 400-800 upright and italic",
    fonts.includes('import "./fonts/archivo.css"') &&
    ["normal", "italic"].every((style) =>
        new RegExp(`"Barlow Condensed";\\s*font-style: ${style};\\s*font-weight: 600 800`).test(faces) &&
        new RegExp(`"Barlow";\\s*font-style: ${style};\\s*font-weight: 400 800`).test(faces)));
const proto = read("../protoTheme.js");
check("4c proto headings italic uppercase",
    proto.includes(".px .h{font:italic 800") &&
    proto.includes("text-transform:uppercase"));
const home = read("../HomeView.js");
check("4d home headings uppercase",
    home.includes(".fh .fh-h1{") &&
    (home.match(/text-transform:uppercase/g) || []).length >= 6);

// 5: one small subheading, no step labels / pill / notes.
const screens = read("../ProtoPopupScreens.js");
check("5a step labels removed",
    !screens.includes("1 \u00b7 Players") &&
    !screens.includes("2 \u00b7 Venue / table"));
check("5b one design subheading",
    screens.includes("Mode picked. Now swipe to choose your"));
check("5c swipe pill + extra notes removed",
    !screens.includes('"vs-hint"') &&
    screens.includes("Every cue plays the same") &&
    !screens.includes("Mode and players picked"));

// 11: preferences vocabulary + design defaults.
const eff = resolvePreferences({});
check("11a defaults Auto/ON/Full",
    eff.orientation === "auto" && eff.bigBallNumbers === true &&
    eff.shotCelebrations === "full" && eff.clockTick === true &&
    eff.alertChallenges === true && eff.alertKnockout === true &&
    eff.haptics === true && eff.sound === true);
check("11b patch validates new keys, rejects bad values",
    validatePreferencePatch({ orientation: "auto",
        shotCelebrations: "small", clockTick: false }).ok &&
    !validatePreferencePatch(
        { shotCelebrations: "huge" }).ok);
// Step460A FINAL ratio: PC landscape, phone held shape.
check("11c final ratio both holds (460A)",
    resolvedOrientation("auto", 420, 912) === "portrait" &&
    resolvedOrientation("auto", 912, 420) === "landscape" &&
    resolvedOrientation("portrait", 912, 420) === "landscape" &&
    resolvedOrientation("portrait", 1366, 768) === "landscape");

// 11: Settings render + patches, no SOON anywhere.
const patches = [];
const view = new SettingsView({
    document: makeDocument(),
    onChange: (p) => patches.push(p),
    onBack: () => {}, onNavigateTrust: () => {},
    onNotifications: () => {}, onWallet: () => {},
    wallet: { usdt: "12.40" }
});
view.setNotificationUnread(2);
const text = allText(view.element);
check("11d no SOON pill/text in Settings",
    !text.includes("SOON") &&
    findByClass(view.element, "p3d-settings__row--soon")
        .length === 0);
check("11e design toggles ON by default",
    ["bigBallNumbers", "clockTick", "alertChallenges",
        "alertKnockout", "haptics", "sound"].every((k) =>
        one(view.element, `p3d-settings__toggle-${k}`)
            .getAttribute("aria-checked") === "true"));
check("11f Auto + Full pressed by default",
    one(view.element, "p3d-settings__orientation-auto")
        .getAttribute("aria-checked") === "true" &&
    one(view.element, "p3d-settings__shotCelebrations-full")
        .getAttribute("aria-checked") === "true");
check("11g NEW badge + design hints",
    text.includes("NEW") &&
    text.includes("Auto follows your phone") &&
    text.includes("Cue strike, cushions, pockets"));
one(view.element, "p3d-settings__toggle-bigBallNumbers")
    .click();
one(view.element, "p3d-settings__shotCelebrations-off")
    .click();
one(view.element, "p3d-settings__orientation-landscape")
    .click();
check("11h controls report one-field patches",
    JSON.stringify(patches) === JSON.stringify([
        { bigBallNumbers: false },
        { shotCelebrations: "off" },
        { orientation: "landscape" }]),
    JSON.stringify(patches));
check("11i wallet pill amount USDT + plus, bell dot",
    text.includes("12.40 USDT") &&
    findByClass(view.element, "p3d-settings__wallet-plus")
        .length === 1 &&
    findByClass(view.element, "p3d-settings__bell-dot")
        .length === 1);
const main = read("../../main3d.js");
check("11j bottom nav mapped for Settings + inset",
    main.includes('[VIEW.SETTINGS]: "none"') &&
    main.includes("applyPageNavInset(element)"));
check("11k wiring: tick gate, celebrations, balls, alerts",
    main.includes("effectivePreferences.clockTick") &&
    main.includes("setCelebrationMode") &&
    main.includes("setBigBallNumbers") &&
    main.includes("alertChallenges") &&
    main.includes("alertKnockout") &&
    main.includes("settingsView.setBalances"));

// 12: gear visible portrait, outline bell/gear, wallet pill.
check("12a gear visible in portrait",
    home.includes(".fh .fh-gear{display:flex}"));
check("12b outline bell + gear, no glossy header tiles",
    home.includes("fh-outline-ic") &&
    !home.includes('glossy("bell"') &&
    !home.includes('glossy("gear"') &&
    !home.includes('glossy("wallet"'));
check("12c unread dot + deposit-soon honesty kept",
    home.includes("fh-dot") &&
    home.includes('"DEPOSIT SOON"'));

console.log(`\nSTEP420B: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

// Step338 Home/play batch contract: chrome rules (Practice/
// Venues no tab bar, Spin/Profile/Home keep it), Choose a
// table title + PLAY CTA, MODEL labels, spin SOON honesty,
// profile 3-stat strip + extra stats kept, reduced motion.
import fs from "node:fs";
let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) =>
    fs.readFileSync(new URL(rel, import.meta.url), "utf8");
const main = read("../../main3d.js");
const popups = read("../ProtoPopups.js");
const screens = read("../ProtoPopupScreens.js");
const lazy = read("../MissingPages223Lazy.js");
const shared = read("../missingPages223Shared.js");
const profile = read("../ProfileView.js");
const home = read("../HomeView.js");
const venues = read("../ProtoVenuesLazy.js");

check("venues no tab bar; practice dock (Step421A1 design L)",
    main.includes("[VIEW.PRACTICE]: null") &&
    main.includes("[VIEW.VENUES]: null"));
check("spin/profile keep tab bar",
    main.includes('[VIEW.DAILY_SPIN]: "none"') &&
    main.includes('[VIEW.PROFILE]: "profile"'));
check("venues back not hidden with tab bar gone",
    !main.includes("notificationsView, venuesView]"));
check("choose a table title + Play CTA",
    popups.includes('"play-setup": "Choose a table"') &&
    screens.includes('size > 2 ? "Join knockout" : "Play"'));
check("venue flow kept, step labels removed (420B)",
    !screens.includes("1 · Players") &&
    !screens.includes("2 · Venue / table") &&
    screens.includes("Mode picked. Now swipe"));
check("spin honest SOON, no fake free spin",
    lazy.includes("Spin coming soon") &&
    lazy.includes('"SPIN · SOON"') &&
    !lazy.includes("1 FREE SPIN AVAILABLE"));
check("practice MODEL labelled, bars + sticky start",
    lazy.includes("PRACTICE_CAPTION") &&
    lazy.includes("mp-level-bars") &&
    shared.includes(".mp-practice-start{position:sticky"));
check("icon back with sr label",
    shared.includes("mp-back__sr") &&
    shared.includes('setAttribute?.("aria-label", "Back")'));
check("profile stat strip + extra stats + last matches",
    profile.includes('"extra-stats"') &&
    profile.includes('"LAST MATCHES"') &&
    profile.includes("cells.slice(0, 3)"));
check("season chips numbered",
    profile.includes('padStart(2, "0")'));
check("home entrance animation",
    home.includes("fh-rise"));
check("venues card motion",
    venues.includes("p3d-vcard-rise"));
check("reduced motion everywhere touched",
    [shared, profile, home, venues].every((src) =>
        src.includes("prefers-reduced-motion")));
console.log(`\nStep338HomePlay: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

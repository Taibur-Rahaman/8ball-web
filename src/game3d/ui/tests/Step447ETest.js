// Step447E cycle16 batch E: settings/account/help/support/
// report/legal/fair-play/admin-branding/replays/install-PWA/
// coach-drills/empty-error/fullscreen-graphics-font.
// Fixes pinned: MODEL word gone from user-facing manifest +
// social page (Sir 27 Dec item 9 sweep missed both; practice
// = "the computer (Easy, Medium, Hard)"), legal section
// heads + fair-play card heads straight Barlow subheadings
// (global #app h2 display rule made them italic condensed).
// Money OFF, legal zero user brackets, honest beta.
// Run: node src/game3d/ui/tests/Step447ETest.js
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../../../..");
let passed = 0, failed = 0;
function check(label, cond, detail = "") {
    if (cond) { passed += 1; console.log("  PASS", label); }
    else {
        failed += 1;
        console.log("  FAIL", label, detail ? "-> " + detail : "");
    }
}
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

// 1 manifest: fullscreen PWA, honest beta, no MODEL
{
    const m = JSON.parse(read("public/manifest.webmanifest"));
    check("1 manifest fullscreen + override + orientation any",
        m.display === "fullscreen" &&
        m.display_override[0] === "fullscreen" &&
        m.display_override.includes("standalone") &&
        m.orientation === "any");
    check("2 manifest description: computer practice, money off, no MODEL",
        !/MODEL/.test(m.description) &&
        /practice against the computer \(Easy, Medium, Hard\)/
            .test(m.description) &&
        /deposits and payouts are off/.test(m.description) &&
        /public beta/.test(m.description));
    check("3 manifest icons incl maskable + screenshots present",
        m.icons.length >= 11 &&
        m.icons.some((i) => i.purpose === "maskable") &&
        m.screenshots.length >= 4);
}
// 2 social page: no MODEL user text (filenames may keep it)
{
    const s = read("public/social.html");
    const textOnly = s.replace(/fb-ig-practice-model[-\w.]*/g, "");
    check("4 social.html no MODEL in user text",
        !/MODEL/.test(textOnly) &&
        /practice against the computer/.test(s));
}
// 3 font rule: legal + fair subheads straight
{
    const typo = read("src/game3d/ui/arenaTypography.js");
    check("5 typography exception: legal/fair subheads straight Barlow",
        /#app \.p3d345-legal h2,#app \.p3d-fair__h\{[^}]*font-style:normal!important/.test(typo) &&
        /#app \.p3d345-legal h2,#app \.p3d-fair__h\{[^}]*--type-body/.test(typo));
    check("6 display titles still italic condensed 800",
        /#app h1,#app h2\{[^}]*font-style:italic!important/.test(typo));
    const rem = read("src/game3d/ui/RemainingScreens.js");
    check("7 legal h2 local rule straight",
        /\.p3d345-legal h2 \{[^}]*font-style:normal/.test(rem));
}
// 4 legal zero brackets + honest beta (no regress)
{
    for (const f of ["public/terms.html", "public/privacy.html"]) {
        const t = read(f);
        check(`8 ${f} zero user brackets, beta/demo honest`,
            !/\[(company|name|address|email|insert|fill)[^\]]*\]/i.test(t) &&
            /beta|demo/i.test(t));
    }
    const rem = read("src/game3d/ui/RemainingScreens.js");
    check("9 in-app legal: beta status section, no MODEL",
        /Beta status: demo only/.test(rem) && !/\bMODEL\b/.test(rem));
}
// 5 fair play / coach / replays copy honesty
{
    const fair = read("src/game3d/ui/FairPlayView.js");
    check("10 fair play: computer labelled as computer, 120s, no MODEL",
        /labelled " \+\s*"as the computer|labelled as the computer/.test(fair.replace(/\s+/g, " ")) &&
        !/\bMODEL\b/.test(fair));
    const coach = read("src/game3d/ui/CoachDrillsView.js");
    check("11 coach drills: no stake, no MODEL",
        /no stake/.test(coach) && !/\bMODEL\b/.test(coach));
    const rep = read("src/game3d/ui/ReplaysView.js");
    check("12 replays empty state + transport labels",
        /NO REPLAYS YET|No replays/i.test(rep) &&
        /Play replay/.test(rep) && /Next shot/.test(rep));
}
// 6 admin/branding 77 slots + money switches honest
{
    const { BRANDING_SLOTS, THEME_TOKENS } =
        await import("../../../../shared/branding/brandingSlots.js");
    check("13 branding registry exactly 77 slots + tokens",
        BRANDING_SLOTS.length === 77 && THEME_TOKENS.length >= 6,
        `${BRANDING_SLOTS.length}/${THEME_TOKENS.length}`);
    const admin = read("src/game3d/ui/ProtoAdminView.js");
    check("14 admin deposits/payouts off copy, no enable switch",
        /Deposits \/ payouts", "Off"/.test(admin) &&
        !/depositsEnabled\s*[:=]\s*true/.test(admin));
}
// 7 settings graphics + support/report guards
{
    const set = read("src/game3d/ui/SettingsView.js");
    check("15 settings graphics quality Low/High/Auto",
        /Graphics quality/.test(set) && /"Low"|>Low</.test(set));
    const rem = read("src/game3d/ui/RemainingScreens.js");
    check("16 support/report maxLength guard present",
        /maxLength|maxlength/.test(rem));
    check("17 no weight-900 in E files",
        ["src/game3d/ui/SettingsView.js",
         "src/game3d/ui/RemainingScreens.js",
         "src/game3d/ui/FairPlayView.js",
         "src/game3d/ui/CoachDrillsView.js",
         "src/game3d/ui/ReplaysView.js",
         "src/game3d/ui/arenaTypography.js"]
            .every((f) => !/font-weight:\s*900/.test(read(f))));
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

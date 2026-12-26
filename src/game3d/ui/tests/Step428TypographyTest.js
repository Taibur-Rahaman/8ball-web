// Step428 font major fix pin: one typography system.
// Claude design-139 measured: italic only display headings/
// brand/hero/large CTA (Condensed 800), straight body/
// subheading/label/number/name/tab/secondary button,
// weights max 800, page title 28P/24L, brand 24P/23L.
// Run: node src/game3d/ui/tests/Step428TypographyTest.js
import { readFileSync, readdirSync } from "node:fs";
import { TYPE_TOKENS, TYPOGRAPHY_CSS } from "../arenaTypography.js";
import { ARENA_THEME_CSS } from "../arenaTheme.js";

let passed = 0, failed = 0;
const check = (name, cond) => {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}`); }
};
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

check("tokens title italic 800 28 / landscape 24",
    TYPE_TOKENS.title.includes("italic 800 28px") &&
    TYPE_TOKENS.titleLandscape.includes("italic 800 24px"));
check("tokens brand italic 800 24, subheading straight 800 18",
    TYPE_TOKENS.brand.includes("italic 800 24px") &&
    TYPE_TOKENS.subheading.startsWith("800 18px"));
check("tokens body Barlow 14/1.4, label 700 11",
    TYPE_TOKENS.bodyText.includes("14px/1.4") &&
    TYPE_TOKENS.label.includes("700 11px"));
check("tokens primary CTA italic, button straight",
    TYPE_TOKENS.buttonPrimary.startsWith("italic 800") &&
    TYPE_TOKENS.button.startsWith("800 15px"));
check("css headings italic condensed 800",
    /\[class\*="__title"\][\s\S]{0,300}font-style:italic!important/.test(TYPOGRAPHY_CSS));
check("css subheading/body/label straight",
    /__subheading[\s\S]{0,300}font-style:normal!important/.test(TYPOGRAPHY_CSS) &&
    /__label[\s\S]{0,300}font-style:normal!important/.test(TYPOGRAPHY_CSS));
check("css names/numbers straight tabular",
    /__amount[\s\S]{0,400}tabular-nums/.test(TYPOGRAPHY_CSS));
check("css page title size token + landscape 24",
    TYPOGRAPHY_CSS.includes("--type-title-size:28px") &&
    TYPOGRAPHY_CSS.includes("--type-title-size:24px"));
check("theme sheet carries typography last",
    ARENA_THEME_CSS.includes("--type-display") &&
    ARENA_THEME_CSS.indexOf("--type-display") >
        ARENA_THEME_CSS.indexOf(".p3d-btn"));
check("900 font file not loaded",
    !read("../arenaFonts.js").includes("barlow-condensed/900"));
// No weight 900 font declaration in any UI source.
const uiDir = new URL("../", import.meta.url);
let offenders = [];
for (const f of readdirSync(uiDir)) {
    if (!f.endsWith(".js")) continue;
    const s = readFileSync(new URL(f, uiDir), "utf8");
    if (/font\s*:\s*(italic\s+)?900\b/.test(s) ||
        /font-weight\s*:\s*900\b/.test(s)) offenders.push(f);
}
check("no 900 weight in UI sources", offenders.length === 0);
if (offenders.length) console.log("   offenders:", offenders.join(","));
console.log(`\nSTEP428 TYPOGRAPHY ${passed}/${passed + failed}`);
process.exit(failed ? 1 : 0);

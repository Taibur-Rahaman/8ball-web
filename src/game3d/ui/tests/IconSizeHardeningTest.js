// ============================================================
// ICON SIZE HARDENING (Step 239, backlog A10)
// ============================================================
//
// protoGlyph (HomeView) and svgIcon (protoPage) interpolated
// their size/width params straight into SVG markup, and the
// sibling protoIcon/protoAvatar helpers (both files) did the
// same into style strings. Every current caller passes a
// literal, so this was safe today; these checks pin the
// hardening: Number() coercion, fallback to the existing
// default for non-finite / non-positive values, and a clamp
// above every current call site - with byte-identical output
// for the literal values callers actually pass.
//
// Run: node src/game3d/ui/tests/IconSizeHardeningTest.js

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import {
    protoGlyph, protoIcon as homeProtoIcon,
    protoAvatar as homeProtoAvatar
} from "../HomeView.js";
import {
    svgIcon, protoIcon as pageProtoIcon,
    protoAvatar as pageProtoAvatar
} from "../protoPage.js";
import { makeDocument } from "./ProgressionUiTestSupport.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(HERE, "..", rel), "utf8");

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
    } else {
        failed += 1;
        console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
    }
}

function section(t) {
    console.log(`\n  -- ${t} --`);
}

const doc = makeDocument();
const ICONS = { gear: '<svg viewBox="0 0 24 24"></svg>' };

// Values that must never reach markup or a style string.
const ADVERSARIAL = [
    '1" onload="x',
    '"><script>alert(1)</script>',
    "16;animation-name:x",
    "2}body{display:none",
    NaN, Infinity, -Infinity, -5, 0, null, "", {}, []
];
const clean = (s) =>
    !/onload|<script|animation-name|display:none/.test(String(s));

console.log("\nICON SIZE HARDENING\n");

// ============================================================
section("A. normal literal callers render byte-identically");
// ============================================================

{
    const g = protoGlyph(doc, "plus", 16, 2.6);
    check("A1 protoGlyph(plus,16,2.6) markup unchanged",
        g.innerHTML ===
            '<svg aria-hidden="true" viewBox="0 0 24 24" ' +
            'fill="none" stroke="currentColor" ' +
            'stroke-width="2.6" stroke-linecap="round" ' +
            'stroke-linejoin="round">' +
            '<path d="M12 5v14M5 12h14"/></svg>',
        g.innerHTML);
    check("A2 protoGlyph(plus,16,2.6) box unchanged",
        g.style.width === "1.6em" && g.style.height === "1.6em",
        JSON.stringify(g.style));

    const d = protoGlyph(doc, "x");
    check("A3 protoGlyph defaults are 16px / stroke 2",
        d.style.width === "1.6em" &&
        d.innerHTML.includes('stroke-width="2"'), d.innerHTML);

    const s = svgIcon(doc, "lock", 14, 2.4);
    check("A4 svgIcon(lock,14,2.4) markup unchanged",
        s.innerHTML ===
            '<svg aria-hidden="true" viewBox="0 0 24 24" ' +
            'fill="none" stroke="currentColor" ' +
            'stroke-width="2.4" stroke-linecap="round" ' +
            'stroke-linejoin="round" style="width:1.4em;' +
            'height:1.4em;flex:none;display:block">' +
            '<rect x="5" y="11" width="14" height="9" rx="1"/>' +
            '<path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
        s.innerHTML);

    const sd = svgIcon(doc, "back");
    check("A5 svgIcon defaults are 16px / stroke 2",
        sd.innerHTML.includes('stroke-width="2"') &&
        sd.innerHTML.includes("width:1.6em;height:1.6em"),
        sd.innerHTML);

    const hi = homeProtoIcon(doc, ICONS, "gear", 3.2);
    check("A6 HomeView protoIcon 3.2em unchanged",
        hi.style.width === "3.2em" && hi.style.height === "3.2em",
        JSON.stringify(hi.style));
    check("A7 HomeView protoIcon default 3em unchanged",
        homeProtoIcon(doc, ICONS, "gear").style.width === "3em");

    const ha = homeProtoAvatar(doc, { name: "A", sizeEm: 8.4 });
    check("A8 HomeView protoAvatar 8.4em unchanged",
        ha.children[0].style["--s"] === "8.4em",
        JSON.stringify(ha.children[0].style));
    check("A9 HomeView protoAvatar default 4.4em unchanged",
        homeProtoAvatar(doc, { name: "A" })
            .children[0].style["--s"] === "4.4em");

    const pi = pageProtoIcon(doc, "coin", 5.4);
    check("A10 protoPage protoIcon 5.4em unchanged",
        pi.style["--s"] === "5.4em", JSON.stringify(pi.style));
    check("A11 protoPage protoIcon no size sets no --s",
        !("--s" in pageProtoIcon(doc, "coin").style));

    const pa = pageProtoAvatar(doc, null, "Player", 8.6);
    check("A12 protoPage protoAvatar 8.6em unchanged",
        pa.children[0].style["--s"] === "8.6em",
        JSON.stringify(pa.children[0].style));
    check("A13 protoPage protoAvatar default 4em unchanged",
        pageProtoAvatar(doc, null, "Player")
            .children[0].style["--s"] === "4em");

    // Numeric strings coerce to the same rendering.
    check("A14 numeric strings render as the number",
        protoGlyph(doc, "plus", "16", "2.6").innerHTML ===
            g.innerHTML &&
        svgIcon(doc, "lock", "14", "2.4").innerHTML ===
            s.innerHTML &&
        homeProtoIcon(doc, ICONS, "gear", "3.2")
            .style.width === "3.2em" &&
        pageProtoIcon(doc, "coin", "5.4").style["--s"] ===
            "5.4em");
}

// ============================================================
section("B. adversarial values fall back, never inject");
// ============================================================

for (const bad of ADVERSARIAL) {
    const label = JSON.stringify(String(bad));
    const g = protoGlyph(doc, "plus", bad, bad);
    check(`B protoGlyph(${label}) -> 16px / stroke 2, clean`,
        g.style.width === "1.6em" &&
        g.innerHTML.includes('stroke-width="2"') &&
        clean(g.innerHTML) && clean(g.style.width),
        g.innerHTML + " " + g.style.width);

    const s = svgIcon(doc, "lock", bad, bad);
    check(`B svgIcon(${label}) -> 16px / stroke 2, clean`,
        s.innerHTML.includes('stroke-width="2"') &&
        s.innerHTML.includes("width:1.6em;height:1.6em") &&
        clean(s.innerHTML),
        s.innerHTML);

    const hi = homeProtoIcon(doc, ICONS, "gear", bad);
    check(`B HomeView protoIcon(${label}) -> 3em, clean`,
        hi.style.width === "3em" && clean(hi.style.width),
        JSON.stringify(hi.style));

    const ha = homeProtoAvatar(doc, { name: "A", sizeEm: bad });
    check(`B HomeView protoAvatar(${label}) -> 4.4em, clean`,
        ha.children[0].style["--s"] === "4.4em" &&
        clean(ha.children[0].style["--s"]),
        JSON.stringify(ha.children[0].style));

    const pi = pageProtoIcon(doc, "coin", bad);
    check(`B protoPage protoIcon(${label}) -> no --s, clean`,
        !("--s" in pi.style), JSON.stringify(pi.style));

    const pa = pageProtoAvatar(doc, null, "Player", bad);
    check(`B protoPage protoAvatar(${label}) -> 4em, clean`,
        pa.children[0].style["--s"] === "4em" &&
        clean(pa.children[0].style["--s"]),
        JSON.stringify(pa.children[0].style));
}

// ============================================================
section("C. huge values clamp to the sane maximum");
// ============================================================

{
    const g = protoGlyph(doc, "plus", 1e9, 1e9);
    check("C1 protoGlyph clamps to 128px / stroke 10",
        g.style.width === "12.8em" &&
        g.innerHTML.includes('stroke-width="10"'),
        g.innerHTML + " " + g.style.width);

    const s = svgIcon(doc, "lock", "1e9", 999);
    check("C2 svgIcon clamps to 128px / stroke 10",
        s.innerHTML.includes('stroke-width="10"') &&
        s.innerHTML.includes("width:12.8em;height:12.8em"),
        s.innerHTML);

    check("C3 em helpers clamp to 16em",
        homeProtoIcon(doc, ICONS, "gear", 1e9)
            .style.width === "16em" &&
        homeProtoAvatar(doc, { name: "A", sizeEm: 1e9 })
            .children[0].style["--s"] === "16em" &&
        pageProtoIcon(doc, "coin", 1e9).style["--s"] ===
            "16em" &&
        pageProtoAvatar(doc, null, "Player", 1e9)
            .children[0].style["--s"] === "16em");

    check("C4 values at the clamp pass through untouched",
        protoGlyph(doc, "plus", 128, 10).style.width ===
            "12.8em" &&
        homeProtoIcon(doc, ICONS, "gear", 16)
            .style.width === "16em");
}

// ============================================================
section("D. no raw size/width interpolation remains");
// ============================================================

{
    // Step 265: ProtoVenuesLazy.js carries the moved page.
    for (const file of ["HomeView.js", "protoPage.js",
        "ProtoVenues.js", "ProtoVenuesLazy.js"]) {
        const src = read(file);
        check(`D ${file} has no raw size interpolation`,
            !src.includes("${sizeEm}em") &&
            !src.includes("${sizePx") &&
            !src.includes("${width}") &&
            !src.includes("${px") &&
            !src.includes("${em}"),
            file);
    }
    check("D2 both helper files coerce via safeIconSize",
        read("HomeView.js").includes("function safeIconSize") &&
        read("protoPage.js").includes("function safeIconSize"));
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);

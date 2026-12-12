// ============================================================
// VENUE ART - one drawn city per venue card
// ============================================================
//
// 2026-12-07: every venue card shows its city, drawn in code as an
// inline SVG (venueArt.js) and assigned to the card as innerHTML.
// innerHTML is only safe because the markup is ours and inert, so
// that is what most of this suite checks:
//
//   A  one scene per venue, no more, no fewer
//   B  each is a single well-formed <svg> with the card's framing
//   C  inert: no script, handler, style, link, image or foreign
//      content - presentation attributes only
//   D  ids are the venue's own: prefixed, unique across all
//      sixteen scenes (they share one document), and every url(#)
//      points at an id in the same scene
//   E  the same build draws the same city (seeded, not random)
//   F  the little table's cloth is the cloth the match is played on
//   G  small enough for a phone: a size and element budget
//   H  the per-venue CSS sets custom properties and nothing else
//
// Run: node src/game3d/ui/tests/VenueArtTest.js

import {
    VENUE_ART, venueArt, venueCardCss
} from "../venueArt.js";
import { STAKE_TIERS } from "../../../match/StakeConfig.js";
import { TABLE_ENVIRONMENTS } from "../../table/TableEnvironmentConfig.js";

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

const IDS = STAKE_TIERS.map((t) => t.environment);

/**
 * Well-formedness without a parser: every tag opened is closed, in
 * order, and nothing but whitespace-free markup sits between tags.
 * Returns null when fine, or a description of the first problem.
 */
function tagProblem(markup) {

    const stack = [];
    const tag = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b([^<>]*?)(\/?)>/g;
    let last = 0;
    let m;

    while ((m = tag.exec(markup)) !== null) {

        if (markup.slice(last, m.index).trim() !== "") {
            return `text between tags at ${last}`;
        }

        last = tag.lastIndex;

        const [, closing, name, , selfClosing] = m;

        if (closing) {
            const open = stack.pop();
            if (open !== name) return `</${name}> closes <${open}>`;
        } else if (!selfClosing) {
            stack.push(name);
        }

    }

    if (markup.slice(last).trim() !== "") return "trailing text";
    if (stack.length) return `unclosed <${stack.join("><")}>`;

    return null;

}

/** 0xRRGGBB or "#rrggbb" -> {h, s, l}, h in degrees. */
function hsl(color) {

    const v = typeof color === "number"
        ? color
        : parseInt(String(color).replace("#", ""), 16);

    const r = ((v >> 16) & 255) / 255;
    const g = ((v >> 8) & 255) / 255;
    const b = (v & 255) / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    const d = max - min;

    if (d === 0) return { h: 0, s: 0, l };

    const s = d / (1 - Math.abs(2 * l - 1));
    let h;
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;

    return { h: (h * 60 + 360) % 360, s, l };

}

console.log("\nVENUE ART\n");

// ============================================================
section("A. one scene per venue");
// ============================================================

check("A1 sixteen scenes, one for each venue, in no other order",
    Object.keys(VENUE_ART).join(",") === IDS.join(","),
    Object.keys(VENUE_ART).join(","));

check("A2 the table is frozen, and so is every entry",
    Object.isFrozen(VENUE_ART) &&
    Object.values(VENUE_ART).every((a) => Object.isFrozen(a)));

check("A3 venueArt() finds each one",
    IDS.every((id) => venueArt(id) === VENUE_ART[id]));

check("A4 and nothing else - not an unknown id, a prototype key or a non-string",
    venueArt("starter") === null && venueArt("constructor") === null &&
    venueArt("__proto__") === null && venueArt(null) === null &&
    venueArt(7) === null);

// ============================================================
section("B. a single well-formed <svg>, framed for the card");
// ============================================================

for (const id of IDS) {

    const svg = VENUE_ART[id].svg;

    check(`B1 ${id} is one <svg> element`,
        svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" ') &&
        svg.endsWith("</svg>") &&
        (svg.match(/<svg\b/g) || []).length === 1);

    check(`B2 ${id} is 320 x 180, cropped to fill the card`,
        /viewBox="0 0 320 180"/.test(svg) &&
        /preserveAspectRatio="xMidYMid slice"/.test(svg));

    check(`B3 ${id} is decoration: hidden from assistive tech, never focused`,
        /aria-hidden="true"/.test(svg) && /focusable="false"/.test(svg));

    const problem = tagProblem(svg);

    check(`B4 ${id} is well formed`, problem === null, problem || "");

    check(`B5 ${id} has no NaN or Infinity in any number`,
        !/NaN|Infinity|undefined/.test(svg));

}

// ============================================================
section("C. inert markup");
// ============================================================

for (const id of IDS) {

    const svg = VENUE_ART[id].svg;
    const tags = new Set([...svg.matchAll(/<([a-zA-Z]+)\b/g)].map((m) => m[1]));
    const allowed = new Set(["svg", "defs", "linearGradient",
        "radialGradient", "stop", "rect", "path", "circle", "ellipse",
        "polygon", "line"]);

    check(`C1 ${id} uses drawing elements only`,
        [...tags].every((t) => allowed.has(t)),
        [...tags].filter((t) => !allowed.has(t)).join(","));

    check(`C2 ${id} has no script, handler or javascript: URL`,
        !/<script|\son[a-z]+\s*=|javascript:/i.test(svg));

    check(`C3 ${id} has no style attribute or element - presentation ` +
        "attributes only",
        !/\sstyle\s*=|<style/i.test(svg));

    check(`C4 ${id} reaches nothing outside itself: no href, image, ` +
        "foreignObject or external url()",
        !/href|<image|<foreignObject|<use\b/i.test(svg) &&
        [...svg.matchAll(/url\(([^)]*)\)/g)].every((m) => /^#[\w-]+$/.test(m[1])));

}

// ============================================================
section("D. ids belong to their venue");
// ============================================================

{
    const owner = new Map();
    let clash = "";

    for (const id of IDS) {

        const svg = VENUE_ART[id].svg;
        const ids = [...svg.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
        const refs = [...svg.matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1]);

        check(`D1 ${id}: every id starts with "${id}-"`,
            ids.length > 0 && ids.every((x) => x.startsWith(`${id}-`)),
            ids.filter((x) => !x.startsWith(`${id}-`)).join(","));

        check(`D2 ${id}: no id twice inside the scene`,
            new Set(ids).size === ids.length);

        check(`D3 ${id}: every url(#) points at an id in this scene`,
            refs.every((r) => ids.includes(r)),
            refs.filter((r) => !ids.includes(r)).join(","));

        for (const x of ids) {
            if (owner.has(x)) clash += `${x} (${owner.get(x)}, ${id}) `;
            owner.set(x, id);
        }

    }

    check("D4 no id is shared between two scenes - all sixteen live " +
        "in one document", clash === "", clash);
}

// ============================================================
section("E. the same city every time");
// ============================================================

{
    const again = await import(
        new URL("../venueArt.js?again", import.meta.url).href);

    check("E1 a second import draws every scene byte for byte the same",
        IDS.every((id) => again.VENUE_ART[id].svg === VENUE_ART[id].svg));

    check("E2 and no two venues draw the same picture",
        new Set(IDS.map((id) => VENUE_ART[id].svg)).size === IDS.length);
}

// ============================================================
section("F. the card's cloth is the match's cloth");
// ============================================================

for (const id of IDS) {

    const art = VENUE_ART[id];
    const card = hsl(art.felt);
    const game = hsl(TABLE_ENVIRONMENTS[id].cloth.tint);

    const hueGap = Math.min(Math.abs(card.h - game.h),
        360 - Math.abs(card.h - game.h));

    // A grey or black cloth has no hue to compare; it must then be
    // grey on both.
    const sameFamily = card.s < 0.15 || game.s < 0.15
        ? card.s < 0.2 && game.s < 0.2
        : hueGap <= 20;

    check(`F1 ${id}: card ${art.felt} is the colour of the table's ` +
        `${"0x" + TABLE_ENVIRONMENTS[id].cloth.tint.toString(16).padStart(6, "0")}`,
        sameFamily,
        `hue gap ${hueGap.toFixed(1)}, s ${card.s.toFixed(2)}/${game.s.toFixed(2)}`);

    check(`F2 ${id}: and lighter, as the lamp makes it in the game`,
        card.l >= game.l - 0.02,
        `${card.l.toFixed(3)} vs ${game.l.toFixed(3)}`);

    check(`F3 ${id}: the cloth's edge and the rail are real colours`,
        [art.felt, art.feltDeep, art.rail].every((c) => /^#[0-9a-f]{6}$/.test(c)) &&
        /^rgba\(\d+, \d+, \d+, 0?\.\d+\)$/.test(art.glow));

}

// ============================================================
section("G. small enough for a phone");
// ============================================================

{
    let bytes = 0;
    let elements = 0;

    for (const id of IDS) {

        const svg = VENUE_ART[id].svg;
        const count = (svg.match(/<(rect|path|circle|ellipse|polygon|line)\b/g) || []).length;

        bytes += svg.length;
        elements += count;

        check(`G1 ${id}: under 24 KB of markup and 140 shapes`,
            svg.length < 24_000 && count < 140,
            `${svg.length} bytes, ${count} shapes`);

    }

    check("G2 all sixteen together under 240 KB and 1,400 shapes",
        bytes < 240_000 && elements < 1_400,
        `${bytes} bytes, ${elements} shapes`);
}

// ============================================================
section("H. the per-venue card CSS");
// ============================================================

{
    const css = venueCardCss();
    const rules = css.split("\n");

    check("H1 one rule per venue, keyed on the card's own class",
        rules.length === 16 &&
        IDS.every((id, i) => rules[i].startsWith(`.p3d-room--${id} {`)));

    check("H2 every rule sets the table's cloth, edge, rail and glow",
        rules.every((r) =>
            /--p3d-felt: #/.test(r) && /--p3d-felt-deep: #/.test(r) &&
            /--p3d-felt-rail: #/.test(r) && /--p3d-venue-glow: rgba\(/.test(r)));

    check("H3 custom properties and nothing else - no real property " +
        "is set here",
        rules.every((r) => r
            .replace(/^[^{]+\{/, "").replace(/\}\s*$/, "")
            .split(";").map((d) => d.trim()).filter(Boolean)
            .every((d) => d.startsWith("--p3d-"))));

    const gold = IDS.filter((id) => VENUE_ART[id].gold);

    check("H4 the gold frame belongs to the top four venues only",
        gold.join(",") === IDS.slice(-4).join(",") &&
        rules.filter((r) => /--p3d-room-frame/.test(r)).length === 4,
        gold.join(","));

    check("H5 safe to place in the lobby's CSS template: no backtick, " +
        "no url(), no comment",
        !/`|url\(|\/\*/.test(css));
}

console.log(`\n  ${passed} passed, ${failed} failed\n`);

process.exitCode = failed === 0 ? 0 : 1;

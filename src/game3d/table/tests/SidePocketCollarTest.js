// The side pockets' metal is a curved collar, not a square plate
// (2026-12-08). Looks only; this reads how it is built and checks
// that nothing about where a ball drops was touched to do it.

import { readFileSync } from "node:fs";
import { VISUAL_POCKET, visualPocketCircles } from "../PoolTable.js";

const src = readFileSync(new URL("../PoolTable.js", import.meta.url), "utf8");
const part = src.slice(src.indexOf("SIDE POCKET: A COLLAR"), src.indexOf("_buildCushionLines() {"));

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else { failed += 1; console.log("  FAIL", label, detail ? `- ${detail}` : ""); }
}

check("1 the collar follows the pocket's own rim, inside and out",
    /cut\.x \+ \(cut\.ex \+ band\) \* Math\.cos\(t\)/.test(part) && /cut\.x \+ cut\.ex \* Math\.cos\(t\)/.test(part));
check("2 it is one piece per side pocket", (part.match(/this\._plate\(plate, "ArenaSidePlate"\)/g) || []).length === 1 && !/for \(const s of \[-1, 1\]\)/.test(part));
check("3 it never passes the table's edge", /Math\.min\(Math\.abs\(x\), outerX\)/.test(part));
check("4 the square plate is gone", !/const half = 18 \* u;/.test(src) && !/const depth = 14 \* u;/.test(src));
check("5 the side hole is the size and place it was",
    VISUAL_POCKET.SIDE_OFFSET === 0.291 && VISUAL_POCKET.SIDE_RADIUS_X === 0.25 && VISUAL_POCKET.SIDE_RADIUS_Z === 0.30);
check("6 two side pockets, four corners", visualPocketCircles().filter((p) => !p.corner).length === 2 && visualPocketCircles().filter((p) => p.corner).length === 4);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

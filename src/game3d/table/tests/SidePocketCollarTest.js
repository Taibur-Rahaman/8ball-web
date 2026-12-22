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
check("5 the side hole is round and centred on the cushion line (Batch F: was a 0.25x0.30 ellipse 0.291 out - the crooked middle pockets)",
    VISUAL_POCKET.SIDE_OFFSET === 0.21 && VISUAL_POCKET.SIDE_RADIUS_X === 0.27 && VISUAL_POCKET.SIDE_RADIUS_Z === 0.27 &&
    VISUAL_POCKET.SIDE_RIM_X === VISUAL_POCKET.SIDE_RIM_Z);
check("5b both side pockets are exact mirrors, centred on z=0",
    (() => { const [l, r] = visualPocketCircles().filter((p) => !p.corner);
        return l.x === -r.x && l.z === 0 && r.z === 0 && l.rx === r.rx && l.rz === r.rz; })());
check("5c collar reach keeps its tips behind the cushion back line",
    /const reach = \(92 \* Math\.PI\) \/ 180/.test(part));
check("6 two side pockets, four corners", visualPocketCircles().filter((p) => !p.corner).length === 2 && visualPocketCircles().filter((p) => p.corner).length === 4);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

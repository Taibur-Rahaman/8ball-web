// Step458A cycle26 batch A pins: four board designs.
import fs from "node:fs";
import { boardLayoutClass, hudSafeArea, LANDSCAPE_TOP } from "../../camera/hudSafeArea.js";
let pass = 0, fail = 0;
const ok = (name, cond) => { cond ? pass++ : fail++; console.log(cond ? "PASS" : "FAIL", name); };
ok("phone portrait class", boardLayoutClass(390, 844) === "p3d-board--phone-portrait");
ok("phone auto-rotate landscape class (460A final)", boardLayoutClass(844, 390) === "p3d-board--phone-landscape");
ok("pc tall window landscape class (459A)", boardLayoutClass(900, 1200) === "p3d-board--pc-landscape");
ok("pc landscape class", boardLayoutClass(1366, 768) === "p3d-board--pc-landscape");
ok("phone holds follow shape (460A final)", boardLayoutClass(844, 390) !== boardLayoutClass(390, 844));
const pp = hudSafeArea(390, 844); ok("phoneP board top preserved 181", pp.top === 181 && pp.right === 54);
const pl = hudSafeArea(844, 390); ok("phoneL tray gap top 58", pl.top === 58 && LANDSCAPE_TOP === 58);
const pcp = hudSafeArea(900, 1200); ok("pc tall landscape reserves (459A)", pcp.left === 112 && pcp.right === 112 && pcp.top === 92 && pcp.bottom === 76 && pcp.alignX === 0.5);
const pcl = hudSafeArea(1366, 768); ok("pcL header+strip reserves", pcl.top === 92 && pcl.bottom === 76 && pcl.left === 112);
const arena = fs.readFileSync(new URL("../arenaTheme.js", import.meta.url), "utf8");
for (const c of ["phone-portrait", "phone-landscape", "pc-portrait", "pc-landscape"])
  ok(`arena design ${c}`, arena.includes(`p3d-board--${c}`));
ok("blocked shoot wraps in rail", arena.includes(".p3d-board--phone-portrait .px.px.p3d-shoot--blocked{width:46px"));
ok("phoneL strip in header row", arena.includes(".p3d-board--phone-landscape .px.px.p3d-hud .p3d-strip{top:4px"));
ok("no blocked expansion 96px in 458A layer", !arena.slice(arena.indexOf("Step458A")).includes("min-width:96px"));
const pres = fs.readFileSync(new URL("../../camera/presentationOrientation.js", import.meta.url), "utf8");
ok("class set from effective dims + orientation (460A)", pres.includes("boardLayoutClass(effW, effH, layout.orientation)"));
ok("rotated strip not over board", !pres.includes("p3d-strip--show{display:flex!important;top:48px"));
console.log(`Step458A ${pass}/${pass + fail}`);
process.exit(fail ? 1 : 0);

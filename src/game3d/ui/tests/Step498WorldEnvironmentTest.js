// Step498 world/environment (gameplay untouched): Claude
// FinalMatch trough slab + color.bg.base + screen gradients.
// Sir 2 Jan 2027: Claude last board, slab trough restored.
import { readFileSync } from "node:fs";
let passed = 0, failed = 0;
const check = (n, c) => { c ? passed++ : failed++;
    console.log(`  ${c ? "PASS" : "FAIL"}  ${n}`); };
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const rack = read("../../balls/RackUnderTable.js");
const pool3d = read("../../core/Pool3D.js");
const env = read("../../table/TableEnvironmentConfig.js");
const arena = read("../arenaTheme.js");
const replay = read("../Replay3DPlayer.js");

check("solid trough slab + groove + caps (Step507)",
    rack.includes("BallReturnSlab") && rack.includes("BallReturnGroove") &&
    rack.includes("BallReturnSlabCap") && rack.includes("0x332115"));
check("trough path/timing untouched markers",
    rack.includes("pathAt(u)") && rack.includes("RACK.LATER"));
check("venue ladder bg kept (D2 monotonic darkening)",
    env.includes("background: 0x0b0d11"));
check("scene bg/fog + replay bg Claude base",
    pool3d.includes("0x070a07") && !pool3d.includes("0x0b0d11") &&
    replay.includes("0x070a07"));
check("landscape screen gradient token",
    arena.includes("gradient.screenLandscape") &&
    arena.includes("radial-gradient(60% 50% at 50% -10%"));
check("portrait screen gradient kept",
    arena.includes("radial-gradient(90% 34% at 50% -4%"));

console.log(`\nSTEP498 WORLD ${passed}/${passed + failed}`);
process.exit(failed ? 1 : 0);

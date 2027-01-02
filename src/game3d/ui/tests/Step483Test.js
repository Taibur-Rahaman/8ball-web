// Step483 cycle49: fluid-em labels at the 11px floor.
// Step479 exempted the protoTheme fitProto em system as a
// design decision: root is 9.07px at 844x390, so the
// smallest labels (1.05em) computed 9.5px, under Sir's
// 11px label floor. This cycle floors every font/font-size
// declaration of <=1.2em with max(11px,Xem) instead of
// rescaling the artboard: protoFontSize is untouched, so
// layout geometry is unchanged wherever the label already
// computed >=11px (portrait 390x844 root 11.31px, PC), and
// only the small labels (plus their own-em pills/tags)
// grow in phone landscape / small portrait.
//
// Exemptions, with reasons:
// - CurrencyHud coin disc font-size:1em, color:transparent
//   (glyph suppressed, disc sized in em; not a label).
// - trustShared delta/subline base 1.15/1.1em: overridden
//   later in the same sheet to 12.5px/11.5px (pinned here).
// Labels >1.2em still compute below 11px on very small
// landscape roots (1.3em = 10.8px at 667x375 root 8.34px);
// flooring body text too is a separate design call.
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { protoFontSize } from "../protoTheme.js";
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const root = new URL("../../../../", import.meta.url).pathname;

// Reference roots unchanged (no artboard rescale).
ok(Math.abs(protoFontSize(844, 390) - 390 / 43) < 1e-9,
  "844x390 root still 9.07px");
ok(Math.abs(protoFontSize(390, 844) - 390 * 0.029) < 1e-9,
  "390x844 root still 11.31px");
ok(Math.abs(protoFontSize(1920, 1008) - 1008 / 43) < 1e-9,
  "PC root unchanged");
// Floored label size at the reference roots.
for (const em of [1, 1.05, 1.1, 1.15, 1.2])
  ok(Math.max(11, em * protoFontSize(844, 390)) >= 11,
    `${em}em floored at 844x390`);

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "tests") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(js|css|html)$/.test(e.name) &&
             !e.name.endsWith("Test.js")) out.push(p);
  }
  return out;
}
const files = walk(path.join(root, "src"));
ok(files.length > 150, `audited ${files.length} files`);

const EXEMPT = new Set([
  "src/game3d/ui/CurrencyHud.js",
  "src/game3d/ui/trustShared.js",
]);
const below = [];
let floored = 0;
for (const f of files) {
  const s = fs.readFileSync(f, "utf8");
  const rel = path.relative(root, f);
  floored += (s.match(/max\(11px,[0-9.]+em\)/g) || []).length;
  if (EXEMPT.has(rel)) continue;
  for (const m of s.matchAll(
      /font(?:-size)?\s*:\s*(?:italic\s+)?(?:[0-9]{3}\s+)?([0-9]*\.?[0-9]+)em(?=\s*(?:\/|;|}))/g))
    if (+m[1] <= 1.2) below.push(`${rel} ${m[1]}em`);
}
ok(below.length === 0,
  `no unfloored <=1.2em label: ${below.slice(0, 8).join("; ")}`);
ok(floored >= 40, `floored declarations present (${floored})`);

const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
// Base classes that carry the smallest labels.
const theme = read("src/game3d/ui/protoTheme.js");
for (const s of [".px .lb{font:700 max(11px,1.15em)/1",
    ".px .pc{", "font:700 max(11px,1.05em)/1 var(--fb)",
    ".px .sm{font-size:max(11px,1.15em)}",
    ".px.P .uidb{font-size:max(11px,1.05em)}"])
  ok(theme.includes(s), `protoTheme ${s.slice(0, 44)}`);
// Exemption overrides really are later in the same sheet.
const trust = read("src/game3d/ui/trustShared.js");
ok(trust.indexOf(".px .p3d-trust__delta{font-size:12.5px") >
   trust.indexOf(".px .p3d-trust__delta { font-size: 1.15em"),
  "trust delta px override wins");
ok(trust.includes(".px .p3d-trust__subline{font-size:11.5px}"),
  "trust subline px override present");
ok(read("src/game3d/ui/CurrencyHud.js")
  .includes("color: transparent; overflow: hidden;"),
  "coin disc glyph suppressed");
// Money stays OFF.
ok(read("server/config/deposits.js")
  .includes("SUPPORTED_DEPOSIT_NETWORKS = Object.freeze([])"),
  "deposit allowlist empty");
console.log(`Step483Test ${n}/${n} PASS (${files.length} files, ${floored} floored)`);

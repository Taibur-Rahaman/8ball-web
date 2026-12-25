// STEP417 — binary-asset push fix pin (2026-12-25).
// Step410 push failed: github push-files is UTF-8 only and
// rejected the launch PNGs. All 22 new PNGs (8 icons + 14
// social) are committed as base64 text and decoded at
// build/dev by scripts/decode-design-assets.mjs to the exact
// same URLs (/icons/*, /social/*). This pin proves: every
// .b64 source is UTF-8 text, decodes byte-identical to the
// original PNG (sha256 + size), PNG magic intact, manifest /
// OG URLs unchanged, decode+vites wiring present, money OFF.
// Run: node server/tests/Step417BinaryAssetsTest.js
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (r) => fs.readFileSync(path.join(ROOT, r), "utf8");
let passed = 0, failed = 0;
const check = (label, ok, detail = "") => {
  if (ok) { passed++; console.log("  PASS", label); }
  else { failed++; console.log("  FAIL", label, detail); }
};
console.log("\nSTEP417 BINARY ASSETS\n");
const EXPECTED = [
  ["public/icons/icon-128.png", 15619, "192bcfffaa7fa74d37ea4f93f2cda0c75c01cc50e51eac1ade65fabe3a6bc7d7"],
  ["public/icons/icon-144.png", 18412, "f9f28cb7b145bf09295e1629cf576b404df91ea6bbb7125504a972ddfa2f8004"],
  ["public/icons/icon-152.png", 19790, "4d5776b095e93a0e96b70edb02fa5f2ff48f4bacb71d584f1dc10f93d6dad5c7"],
  ["public/icons/icon-180.png", 24910, "c5bb32a241b7d22f1936a7c121358e665385a7d0606cb352f9434e68a3ce12cf"],
  ["public/icons/icon-256.png", 40587, "83da2cdf5cd2ab74c3232dbab0aea0ede0b7e0b243db8f27a8e9953652777d47"],
  ["public/icons/icon-384.png", 70885, "ac894cf3f907322981de2707470135797686dd2351ddac6240b456a924946c5e"],
  ["public/icons/icon-72.png", 6738, "1e218ac1511641e1106f4364720870d507b44377e6d4c2ad95821c5c420d5f2d"],
  ["public/icons/icon-96.png", 10344, "f2e34495ff21f44b62622f523a08373e2c8cd9dd49076267024079f3dfb1132c"],
  ["public/social/fb-ig-how-it-works-1080x1350.png", 63933, "6a29d9c247038b378b0a32c5ccb9cde542d56398d790dcfb0ccffda2d2a573f0"],
  ["public/social/fb-ig-how-it-works-bn-1080x1350.png", 146142, "e0a10b535493fe2c64756502dec6b6533b8eb34182224a4c7169c7d4466e00f8"],
  ["public/social/fb-ig-launch-1080x1080.png", 919742, "f485f4b3bbae0a83898681e83df9f491eabe9ef11ddd894f1a5d99ba8a26ea36"],
  ["public/social/fb-ig-launch-bn-1080x1080.png", 122037, "951a45b726b96b124ee163f5588ea7e70332464ee6a5a0d8f3d0f02f9bdd6743"],
  ["public/social/fb-ig-practice-model-1080x1080.png", 518056, "9fc29c447bf371391dfd65efb825616cfa09e3f2ecd156f48d8c610812fa9c72"],
  ["public/social/fb-ig-practice-model-bn-1080x1080.png", 134283, "943aa9244599e9839740e2489757dd44473e482333bd0b0bca28e04ea10693f6"],
  ["public/social/fb-ig-season-badges-1080x1350.png", 294596, "817d34a4e2c357538612800fca4b251a6ce42a67fa1b37b964b1eb6a778f0747"],
  ["public/social/logo-lockup-dark-900x220.png", 12254, "38535328afdd9467c9e61521bf0af0e9cde26fdc5ee2f5c6d9b4d6433639b456"],
  ["public/social/logo-lockup-light-900x220.png", 11947, "ba86ce9a6678247fb8f12ec03210b690032c9413da859bbc19519da1198f4fa0"],
  ["public/social/og-share-1200x630.png", 559050, "bd482e73b6fd5976b8e7a29ac001763fbfccbc7f6931bcfa4f96b2537d65e015"],
  ["public/social/press-kit-one-pager-1240x1754.png", 106503, "1f03d7ea08a2bf18f333b68e445f24051b33862a1e765e8c5eebb251215f63a5"],
  ["public/social/story-reel-cover-1080x1920.png", 994132, "5e4194a177422dc0566fce3bdac892f50d37d9b5a2a743d11d1f17f4a61584fa"],
  ["public/social/x-card-1600x900.png", 757146, "77954b08b931c7849c1b77acb0740dc1b2dad282e83049e56257f3faceb86729"],
  ["public/social/youtube-thumbnail-1280x720.png", 642510, "874b7493430a03bc02cbed4d26c543c65c36f70641b6141a26ff731c413c24e6"]
];
check("A1 22 launch PNGs converted (8 icons + 14 social)", EXPECTED.length === 22);
for (const [rel, bytes, sha] of EXPECTED) {
  const b64rel = rel.replace("/icons/", "/icons-b64/")
    .replace("/social/", "/social-b64/") + ".b64";
  const text = read(b64rel);
  let utf8 = true;
  try { new TextDecoder("utf-8", { fatal: true }).decode(fs.readFileSync(path.join(ROOT, b64rel))); }
  catch { utf8 = false; }
  const buf = Buffer.from(text.trim(), "base64");
  const digest = crypto.createHash("sha256").update(buf).digest("hex");
  check(`A2 ${rel} b64 UTF-8, byte-identical, PNG magic`,
    utf8 && buf.length === bytes && digest === sha &&
    buf.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])));
}
const manifest = JSON.parse(read("public/manifest.webmanifest"));
check("B1 manifest icon/screenshot URLs unchanged",
  manifest.icons.length === 11 &&
  manifest.icons.every((i) => i.src.startsWith("/icons/icon-") || i.src === "/icons/maskable-512.png") &&
  manifest.screenshots.every((s) => s.src.startsWith("/social/")));
const index = read("index.html");
check("B2 OG/Twitter URLs unchanged",
  index.includes("https://staging.8ballx.site/social/og-share-1200x630.png") &&
  index.includes("https://staging.8ballx.site/social/x-card-1600x900.png"));
const decode = read("scripts/decode-design-assets.mjs");
check("C1 decode script covers design+icons+social",
  decode.includes("public/icons-b64") && decode.includes("public/social-b64") &&
  decode.includes("public/assets/design-b64"));
const vite = read("vite.config.js");
check("C2 vite excludes all b64 sources from dist",
  vite.includes('"icons-b64"') && vite.includes('"social-b64"') &&
  vite.includes('"design-b64"'));
const gitignore = read(".gitignore");
check("C3 decoded launch PNGs gitignored",
  gitignore.includes("public/social/*.png") &&
  gitignore.includes("public/icons/icon-128.png"));
check("D1 money OFF both allowlists empty",
  read("server/config/deposits.js").includes("SUPPORTED_DEPOSIT_NETWORKS = Object.freeze([])") &&
  read("server/payments/PayoutProviderContract.js").includes("SUPPORTED_PAYOUT_NETWORKS = Object.freeze([])"));
console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);

// Binary images are committed as base64 text because the push
// tooling is UTF-8 only (Step417, 2026-12-25: github push-files
// rejected the Step410 launch PNGs). Decode them before vite
// build/dev so the shipped site serves the exact bytes at the
// exact URLs. Decoded launch PNGs are gitignored; pre-existing
// tracked icons have no .b64 source and are never overwritten.
//
//   public/assets/design-b64/*.b64 -> public/assets/design/*
//   public/icons-b64/*.png.b64     -> public/icons/*.png
//   public/social-b64/*.png.b64    -> public/social/*.png
//
// URLs are unchanged: /assets/design/*, /icons/*, /social/*
// (OG/Twitter meta, PWA manifest icons + screenshots).
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const JOBS = [
  ["public/assets/design-b64", "public/assets/design"],
  ["public/icons-b64", "public/icons"],
  ["public/social-b64", "public/social"],
  // Step492 Royal Crest shop pictures (ChatGPT assets)
  ["src/game3d/ui/shop-pictures-b64", "src/game3d/ui/shop-pictures"]
];

for (const [srcRel, outRel] of JOBS) {
  const srcDir = join(root, srcRel);
  const outDir = join(root, outRel);
  if (!existsSync(srcDir)) continue;
  mkdirSync(outDir, { recursive: true });
  let count = 0;
  for (const name of readdirSync(srcDir)) {
    if (!name.endsWith(".b64")) continue;
    const bytes = Buffer.from(readFileSync(join(srcDir, name), "utf8").trim(), "base64");
    writeFileSync(join(outDir, name.slice(0, -4)), bytes);
    count += 1;
  }
  console.log(`decode-design-assets: ${count} image(s) decoded to ${outRel}/`);
}

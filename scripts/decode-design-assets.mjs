// Design images are committed as base64 text (public/assets/design-b64/*.b64)
// because the push tooling is UTF-8 only. Decode them into
// public/assets/design/ before vite build/dev so the shipped site serves
// the exact design bytes. Decoded files are gitignored.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = join(root, "public", "assets", "design-b64");
const outDir = join(root, "public", "assets", "design");

mkdirSync(outDir, { recursive: true });
let count = 0;
for (const name of readdirSync(srcDir)) {
  if (!name.endsWith(".b64")) continue;
  const bytes = Buffer.from(readFileSync(join(srcDir, name), "utf8").trim(), "base64");
  writeFileSync(join(outDir, name.slice(0, -4)), bytes);
  count += 1;
}
console.log(`decode-design-assets: ${count} image(s) decoded to public/assets/design/`);

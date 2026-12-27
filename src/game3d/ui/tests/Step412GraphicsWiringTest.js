// STEP412 — launch graphics wiring (Lane7, 2026-12-25).
// OG/Twitter meta point at the graphics pack in public/social/,
// the PWA manifest carries the full icon set + labelled launch
// screenshots, public/social.html is the carousel/press landing
// (English + Bangla variants), and every public string stays
// honest while money is OFF: beta / waitlist / launching soon,
// practice vs the computer (Easy/Medium/Hard, Step450E
// social PNG text regen), no counters, no earn-now.
// Run: node src/game3d/ui/tests/Step412GraphicsWiringTest.js

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "../../../..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

function pngBytes(rel) {
    // Step417: launch PNGs are committed as base64 text
    // (public/icons-b64, public/social-b64; push tooling is
    // UTF-8 only) and decoded at build/dev. Read the decoded
    // file when present, else decode the .b64 source.
    const abs = path.join(ROOT, rel);
    if (fs.existsSync(abs)) return fs.readFileSync(abs);
    const b64 = abs.replace("/icons/", "/icons-b64/")
        .replace("/social/", "/social-b64/") + ".b64";
    return Buffer.from(fs.readFileSync(b64, "utf8").trim(), "base64");
}
const existsArt = (rel) => exists(rel) ||
    exists(rel.replace("public/icons/", "public/icons-b64/")
        .replace("public/social/", "public/social-b64/") + ".b64");

function pngSize(rel) {
    const buf = pngBytes(rel);
    if (buf.length < 24 || buf.toString("ascii", 12, 16) !== "IHDR") return null;
    return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else {
        failed += 1;
        console.log("  FAIL", label, detail ? `- ${detail}` : "");
    }
}

console.log("\nSTEP412 GRAPHICS WIRING\n");

const index = read("index.html");
const social = read("public/social.html");
const manifest = JSON.parse(read("public/manifest.webmanifest"));
const HOST = "https://staging.8ballx.site";

// A. OG / Twitter meta wired to real graphics files
{
    const og = index.match(/property="og:image" content="([^"]+)"/)?.[1] || "";
    const tw = index.match(/name="twitter:image" content="([^"]+)"/)?.[1] || "";
    check("A1 og:image absolute on public host, file exists 1200x630",
        og === `${HOST}/social/og-share-1200x630.png` &&
        JSON.stringify(pngSize("public/social/og-share-1200x630.png")) ===
            JSON.stringify({ w: 1200, h: 630 }) &&
        index.includes('property="og:image:width" content="1200"') &&
        index.includes('property="og:image:height" content="630"'), og);
    check("A2 twitter summary_large_image, file exists 1600x900",
        index.includes('name="twitter:card" content="summary_large_image"') &&
        tw === `${HOST}/social/x-card-1600x900.png` &&
        JSON.stringify(pngSize("public/social/x-card-1600x900.png")) ===
            JSON.stringify({ w: 1600, h: 900 }), tw);
    check("A3 og type/site/title/url/locale + bn alternate + alts",
        index.includes('property="og:type" content="website"') &&
        index.includes('property="og:site_name" content="8BALLX"') &&
        index.includes(`property="og:url" content="${HOST}/"`) &&
        index.includes('property="og:locale:alternate" content="bn_BD"') &&
        index.includes("og:image:alt") && index.includes("twitter:image:alt") &&
        index.includes(`<link rel="canonical" href="${HOST}/" />`));
    check("A4 social.html carries its own OG/Twitter to same art",
        social.includes(`${HOST}/social/og-share-1200x630.png`) &&
        social.includes(`${HOST}/social/x-card-1600x900.png`) &&
        social.includes('name="twitter:card" content="summary_large_image"'));
}

// B. Manifest icons + screenshots
{
    const iconsOk = manifest.icons.every((icon) => {
        const [w, h] = icon.sizes.split("x").map(Number);
        const size = existsArt(`public${icon.src}`) && pngSize(`public${icon.src}`);
        return size && size.w === w && size.h === h && icon.type === "image/png";
    });
    check("B1 every manifest icon exists at claimed size (11 icons)",
        manifest.icons.length === 11 && iconsOk);
    check("B2 192/512 any + 512 maskable still present",
        manifest.icons.some((i) => i.sizes === "192x192" && i.purpose === "any") &&
        manifest.icons.some((i) => i.sizes === "512x512" && i.purpose === "any") &&
        manifest.icons.some((i) => i.sizes === "512x512" && i.purpose === "maskable"));
    const shotsOk = (manifest.screenshots || []).every((shot) => {
        const [w, h] = shot.sizes.split("x").map(Number);
        const size = existsArt(`public${shot.src}`) && pngSize(`public${shot.src}`);
        return size && size.w === w && size.h === h &&
            ["narrow", "wide"].includes(shot.form_factor) &&
            /launch artwork/.test(shot.label);
    });
    check("B3 screenshots: 2 narrow + 2 wide, real files, labelled artwork",
        manifest.screenshots.length === 4 && shotsOk &&
        manifest.screenshots.filter((s) => s.form_factor === "narrow").length === 2 &&
        manifest.screenshots.filter((s) => s.form_factor === "wide").length === 2);
    check("B4 manifest description honest beta, no USDT entry claim",
        /public beta/i.test(manifest.description) &&
        /launching soon/i.test(manifest.description) &&
        !/USDT|earn|profit/i.test(manifest.description));
}

// C. Social landing: carousel order, Bangla, press, honesty
{
    const order = [
        "fb-ig-launch-1080x1080.png",
        "fb-ig-how-it-works-1080x1350.png",
        "fb-ig-practice-model-1080x1080.png",
        "fb-ig-season-badges-1080x1350.png"
    ].map((f) => social.indexOf(f));
    check("C1 carousel assets in launch order on social.html",
        order.every((v) => v >= 0) &&
        order.every((v, i) => i === 0 || v > order[i - 1]));
    const bn = [
        ["fb-ig-launch-bn-1080x1080.png", 1080, 1080],
        ["fb-ig-how-it-works-bn-1080x1350.png", 1080, 1350],
        ["fb-ig-practice-model-bn-1080x1080.png", 1080, 1080]
    ];
    check("C2 Bangla PNG variants exist at size + linked",
        bn.every(([f, w, h]) => {
            const s = pngSize(`public/social/${f}`);
            return s && s.w === w && s.h === h && social.includes(f);
        }));
    check("C3 Bangla SVG text sources exist with honest copy",
        exists("public/social/fb-ig-launch-bn-1080x1080.svg") &&
        exists("public/social/fb-ig-practice-model-bn-1080x1080.svg") &&
        read("public/social/fb-ig-launch-bn-1080x1080.svg").includes("waitlist") &&
        read("public/social/fb-ig-practice-model-bn-1080x1080.svg")
            .includes("Easy / Medium / Hard") &&
        !read("public/social/fb-ig-practice-model-bn-1080x1080.svg")
            .includes("MODEL"));
    check("C4 story/youtube/press/logos linked, all files present",
        ["story-reel-cover-1080x1920.png", "youtube-thumbnail-1280x720.png",
         "press-kit-one-pager-1240x1754.png", "logo-lockup-light-900x220.png",
         "logo-lockup-dark-900x220.png"]
            .every((f) => social.includes(f) && existsArt(`public/social/${f}`)));
    const publicText = index + social + manifest.description;
    check("C5 no earn-now / fake counters in public copy",
        !/earn now|earn money|guaranteed|players online|\d[\d,]*\+?\s*(players|users|winners)/i
            .test(publicText) &&
        /waitlist/i.test(index) &&
        /Practice vs the computer/.test(social) &&
        !/\bMODEL\b/.test(social));
}

// D. Service worker + money OFF
{
    check("D1 sw.js stale-while-revalidate covers /social/",
        read("public/sw.js").includes('path.startsWith("/social/")'));
    check("D2 money OFF: both allowlists still empty",
        read("server/config/deposits.js")
            .includes("SUPPORTED_DEPOSIT_NETWORKS = Object.freeze([])") &&
        read("server/payments/PayoutProviderContract.js")
            .includes("SUPPORTED_PAYOUT_NETWORKS = Object.freeze([])"));
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);

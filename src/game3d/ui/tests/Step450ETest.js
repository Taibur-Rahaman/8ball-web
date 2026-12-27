// Step450E cycle18 batch E: trust/settings/admin/legal/
// install/fullscreen/graphics + social PNG MODEL text regen
// (disclosed computer, Easy/Medium/Hard vs computer, b64
// pattern) + full client suite sweep stale-pin fixes.
// Money OFF untouched. Run:
// node src/game3d/ui/tests/Step450ETest.js
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "../../../..");
let passed = 0, failed = 0;
function check(label, cond, detail = "") {
    if (cond) { passed += 1; console.log("  PASS", label); }
    else { failed += 1;
        console.log("  FAIL", label, detail ? "-> " + detail : ""); }
}
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
function pngSize(rel) {
    const buf = Buffer.from(read(rel).trim(), "base64");
    if (buf.length < 24 || buf.toString("ascii", 12, 16) !== "IHDR")
        return null;
    return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20),
        bytes: buf.length };
}

// Social PNGs regenerated: disclosed computer wording is in
// the artwork (QA step450E-qa/social-after eyeballed); the
// b64 sources decode to the claimed sizes.
const social = [
    ["fb-ig-practice-model-1080x1080.png", 1080, 1080],
    ["fb-ig-practice-model-bn-1080x1080.png", 1080, 1080],
    ["press-kit-one-pager-1240x1754.png", 1240, 1754],
    ["x-card-1600x900.png", 1600, 900]
];
check("1 regenerated social b64 decode at claimed sizes",
    social.every(([f, w, h]) => {
        const s = pngSize(`public/social-b64/${f}.b64`);
        return s && s.w === w && s.h === h && s.bytes > 50000;
    }));
const socialHtml = read("public/social.html");
check("2 social.html computer wording, no MODEL word",
    /Practice vs the computer/.test(socialHtml) &&
    /Easy, Medium or Hard/.test(socialHtml) &&
    !/\bMODEL\b/.test(socialHtml));
check("3 Bangla SVG sources exist, computer wording, no MODEL",
    existsSync(path.join(root,
        "public/social/fb-ig-launch-bn-1080x1080.svg")) &&
    existsSync(path.join(root,
        "public/social/fb-ig-practice-model-bn-1080x1080.svg")) &&
    /waitlist/.test(read(
        "public/social/fb-ig-launch-bn-1080x1080.svg")) &&
    /Easy \/ Medium \/ Hard/.test(read(
        "public/social/fb-ig-practice-model-bn-1080x1080.svg")) &&
    !/MODEL/.test(read(
        "public/social/fb-ig-practice-model-bn-1080x1080.svg")));
check("4 manifest computer practice, fullscreen install",
    !/MODEL/.test(read("public/manifest.webmanifest")) &&
    /against the computer \(Easy, Medium, Hard\)/
        .test(read("public/manifest.webmanifest")) &&
    /"display": "fullscreen"/.test(
        read("public/manifest.webmanifest")) &&
    /"display_override": \["fullscreen", "standalone", "minimal-ui"\]/
        .test(read("public/manifest.webmanifest")));

// Settings: quality is device-local (qualityLadder), the
// footer must not claim it syncs to the account.
const set = read("src/game3d/ui/SettingsView.js");
check("5 settings footer honest about device-only quality",
    /Quality is saved on this device\./.test(set) &&
    /Other settings save to your account too\./.test(set) &&
    !/Saved on this device and to your account\./.test(set));
check("6 quality segment Low/High/Auto + graphics hint",
    /\["low", "Low"\],\s*\["high", "High"\],\s*\["auto", "Auto"\]/
        .test(set) &&
    /Graphics quality on this device/.test(set));

// Fullscreen: installed/desktop never armed, touch armed.
const fsx = await import("../fullscreenApp.js");
const fakeWin = (coarse) => ({
    matchMedia: (q) => ({ matches:
        q.includes("coarse") ? coarse : false }),
    addEventListener() {}, removeEventListener() {}
});
const fakeDoc = { documentElement: {
        requestFullscreen: async () => {} },
    fullscreenEnabled: true,
    addEventListener() {}, removeEventListener() {} };
const touch = fsx.armFirstTapFullscreen(
    { win: fakeWin(true), doc: fakeDoc, nav: {} });
check("7 fullscreen armed on touch, rearm/dispose safe",
    touch.isArmed() === true &&
    (touch.rearm(), touch.isArmed() === true) &&
    (touch.dispose(), true));
const desk = fsx.armFirstTapFullscreen(
    { win: fakeWin(false), doc: fakeDoc,
      nav: { maxTouchPoints: 5 } });
check("8 fullscreen never armed on desktop (fine pointer)",
    desk.isArmed() === false && (desk.rearm(), !desk.isArmed()));

// Legal/admin money OFF.
check("9 legal honest beta, deposits+payouts OFF, no brackets",
    /Deposits are OFF and payouts are OFF/
        .test(read("public/terms.html")) &&
    /deposits and payouts off/.test(read("public/privacy.html")) &&
    !/\[[A-Z][A-Za-z ]+\]/.test(read("public/terms.html")) &&
    !/\[[A-Z][A-Za-z ]+\]/.test(read("public/privacy.html")));
check("10 money allowlists still empty",
    read("server/config/deposits.js")
        .includes("SUPPORTED_DEPOSIT_NETWORKS = Object.freeze([])") &&
    read("server/payments/PayoutProviderContract.js")
        .includes("SUPPORTED_PAYOUT_NETWORKS = Object.freeze([])"));
const trust = read("src/game3d/ui/TrustViews.js");
check("11 install states installed/prompt/ios/webview/fallback",
    /return "installed"/.test(trust) &&
    /return "prompt"/.test(trust) &&
    /return "ios"/.test(trust) &&
    /return "webview"/.test(trust) &&
    /return "fallback"/.test(trust));
check("12 affiliate back + paid-play-paused kept (449E)",
    /p3d-affiliate__back/.test(read(
        "src/game3d/ui/AffiliateView.js")) &&
    /title: "Paid play paused"/.test(read(
        "src/game3d/ui/RemainingScreens.js")));

console.log(`\nStep450E: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);

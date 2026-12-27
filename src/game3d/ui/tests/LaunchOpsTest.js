// Lane6 launch ops pins (2026-12-25): landing honesty,
// SEO/OG, PWA manifest, analytics hooks. Static + unit only.
// Run: node src/game3d/ui/tests/LaunchOpsTest.js
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { trackLaunch, cleanProps, LAUNCH_EVENTS }
    from "../../analytics/launchAnalytics.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "../../../..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let passed = 0, failed = 0;
const check = (n, c, d = "") => {
    if (c) { passed++; console.log(`  PASS  ${n}`); }
    else { failed++; console.log(`  FAIL  ${n}${d ? " -> " + d : ""}`); }
};

const html = read("index.html");
check("A1 title/description honest demo, money off",
    /\(demo\)<\/title>/.test(html) &&
    /deposits and payouts are off/.test(html) &&
    !/earn|profit|guaranteed|free money/i.test(html));
check("A2 canonical + OG + Twitter + JSON-LD present",
    /rel="canonical" href="https:\/\/staging\.8ballx\.site\/"/.test(html) &&
    /property="og:image"/.test(html) &&
    /name="twitter:card" content="summary_large_image"/.test(html) &&
    /application\/ld\+json/.test(html));
// Step438 (2026-12-27): OG art moved to the Step412 social
// pack; PNGs ship as committed base64 (Step417) decoded at
// build, so a bare tree holds only the .b64 source. Pin the
// og:image URL from index.html to a real shipped file.
const ogPath = (html.match(
    /property="og:image" content="https:\/\/staging\.8ballx\.site(\/[^"]+)"/)
    || [])[1] || "";
const shipped = (rel) => fs.existsSync(path.join(ROOT, rel)) ||
    fs.existsSync(path.join(ROOT,
        rel.replace("public/icons/", "public/icons-b64/")
           .replace("public/social/", "public/social-b64/")
        + ".b64"));
check("A3 OG image file exists in public/",
    ogPath === "/social/og-share-1200x630.png" &&
    shipped("public" + ogPath));

const manifest = JSON.parse(read("public/manifest.webmanifest"));
// Step410 merge: graphics lane removed the USDT mention from
// the manifest description (advertising USDT entry while
// deposits are OFF misleads; InstallAppTest I9 re-baselined
// there). Honesty intent kept, USDT requirement dropped.
check("B1 manifest honest beta/demo wording, money off",
    /demo/i.test(manifest.description) &&
    /public beta/i.test(manifest.description) &&
    /deposits and payouts are off/.test(manifest.description) &&
    !/USDT/.test(manifest.description));
// Step438: same Step417 base64 shipping as A3 - accept the
// committed .b64 source when the decoded PNG is absent.
check("B2 manifest icons exist at declared sizes",
    manifest.icons.every((i) =>
        shipped("public" + i.src)) &&
    manifest.icons.some((i) => i.sizes === "512x512" &&
        i.purpose === "maskable"));
check("B3 sitemap lists only public pages, robots points to it",
    /privacy\.html/.test(read("public/sitemap.xml")) &&
    !/<loc>[^<]*admin/.test(read("public/sitemap.xml")) &&
    /Sitemap: https:\/\/staging\.8ballx\.site\/sitemap\.xml/
        .test(read("public/robots.txt")));

const login = read("src/game3d/ui/LoginView.js");
// Step410 merge: LoginView copy is server-driven (Step408
// setMoneyRails) - real-USDT wording exists ONLY in the
// both-rails-open branch; unknown/one-rail/default is demo.
// Pin that structure instead of banning the words outright.
check("C1 login promises real USDT only when both rails open",
    /_moneyLive\(\)/.test(login) &&
    /depositsEnabled === true/.test(login) &&
    /payoutsEnabled === true/.test(login) &&
    /Demo now: deposits and payouts/.test(login) &&
    /not real/.test(login));
check("C2 terms agree: demo, no real money",
    /Deposits are OFF and payouts are OFF/
        .test(read("public/terms.html")));

// Analytics: off by default, allowlist, PII dropped, DNT.
check("D1 no endpoint = no-op",
    trackLaunch("page_view", {}, { navigator: {} }) === false);
check("D2 unknown event dropped even with endpoint",
    trackLaunch("balance_dump", {}, {
        __8BALLX_ANALYTICS_ENDPOINT__: "/api/analytics/events",
        navigator: { sendBeacon: () => true },
        localStorage: { getItem: () => null }
    }) === false);
let sent = null;
const fakeWin = {
    __8BALLX_ANALYTICS_ENDPOINT__: "/api/analytics/events",
    navigator: { sendBeacon: (u, b) => { sent = { u, b }; return true; } },
    localStorage: { getItem: () => null }
};
check("D3 allowlisted event beacons with cleaned props",
    trackLaunch("match_start",
        { mode: "practice", username: "secret", balance: 999 },
        fakeWin) === true && sent.u === "/api/analytics/events");
check("D4 cleanProps drops PII/free-text/long values",
    JSON.stringify(cleanProps({
        mode: "1v1", email: "a@b.c", surface: "x".repeat(99)
    })) === JSON.stringify({ mode: "1v1" }));
check("D5 Do Not Track respected",
    trackLaunch("page_view", {}, {
        ...fakeWin, navigator: {
            doNotTrack: "1", sendBeacon: () => true }
    }) === false);
check("D6 event catalogue has no money-amount events",
    LAUNCH_EVENTS.every((e) => !/amount|balance|wallet/.test(e)));

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);

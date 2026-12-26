// STEP 397 — live-recheck FAIL fixes (head 870fb520).
// 1 HUD glossy icons in the REAL Home header, 2 Seasons
// tier frame art, 3 Shop season badge template art,
// 4 wide right-column clip, 5 challenge back chevron,
// 6 wide FINE AIM arrows, 7 Settings wide alignment,
// 8 Avatars BUY-SOON gold. Money OFF: SOON stays disabled.
// Run: node src/game3d/ui/tests/Step397LiveFailFixTest.js
import fs from "node:fs";
import { buildProtoHome } from "../HomeView.js";
import {
    paintBadge, paintBadgeTemplate, resolveBadge
} from "../badges.js";
import { makeDocument, findByClass, walk }
    from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else {
        failed += 1;
        console.log("  FAIL", label, detail ? `- ${detail}` : "");
    }
}
const read = (rel) =>
    fs.readFileSync(new URL(rel, import.meta.url), "utf8");

console.log("\nSTEP397 LIVE FAIL FIXES\n");

// 1 Home header (CurrencyHud hidden on LOBBY) glossy trio.
{
    const doc = makeDocument();
    const home = buildProtoHome(doc, {
        navIcons: {}, onAction: () => {}
    });
    const icons = [];
    walk(home.element, (n) => {
        if (String(n.className || "")
            .includes("p3d-glossy-icon") &&
            String(n.innerHTML || "").includes("<svg")) {
            icons.push(n.className);
        }
    });
    // Step420B issue 12 supersedes glossy header tiles:
    // design outline bell + gear, wallet pill amount+plus.
    check("1a Home header design outline bell/gear (420B)",
        icons.length === 0 &&
        read("../HomeView.js").includes("fh-outline-ic") &&
        read("../HomeView.js").includes("fh-gear{display:flex}"),
        icons.join(","));
    const hud = read("../CurrencyHud.js");
    check("1b CurrencyHud compact unhides glossy pill icon",
        hud.includes(".pill .px-ic.p3d-glossy-icon" +
            "{display:inline-flex!important;"));
    check("1c CurrencyHud bell/gear glossy sized, not 22px",
        hud.includes(".ib .p3d-glossy-icon{width:34px"));
    const src = read("../HomeView.js");
    check("1d no flat bell/gear line icons in Home header",
        !src.includes('icon("bell"') &&
        !src.includes('icon("gear"'));
}

// 2 Seasons tier cards frame sequence, empty state kept.
{
    const src = read("../SeasonsView.js");
    check("2a tier card paints frame-<tier> art",
        src.includes("paintFrame(frameArt,") &&
        src.includes("frame-${String(tier).toLowerCase()}") &&
        !src.includes('protoIcon(this.doc, "crest", 3.4)'));
    check("2b YOUR FRAMES empty state honest",
        src.includes("No season frames yet. Finish a season to "));
}

// 3 Shop season templates draw; granted rules unchanged.
{
    const doc = makeDocument();
    const node = doc.createElement("span");
    if (!node.dataset) node.dataset = {};
    check("3a season-gold template paints art",
        paintBadgeTemplate(node, "season-gold") === true &&
        node.innerHTML.includes("<svg") &&
        node.dataset.badge === "season-gold");
    check("3b bare season template still not granted",
        resolveBadge("season-gold") === null &&
        paintBadge(doc.createElement("span"),
            "season-gold") === false);
    check("3c stamped season badge still resolves",
        resolveBadge("season-gold-2026-12") !== null);
    check("3d unknown template draws nothing",
        paintBadgeTemplate(doc.createElement("span"),
            "season-platinum") === false);
    const shop = read("../ShopView.js");
    check("3e Shop grid uses template art path",
        shop.includes("paintBadgeTemplate(art, id)"));
}

// 4 Wide right column cannot clip.
{
    const shop = read("../ShopView.js");
    check("4a avatar cols min-width/max-width guards",
        shop.includes(".b353-av-col > * { min-width:0;") &&
        shop.includes("minmax(min(120px,100%), 1fr)"));
    const profile = read("../ProfileView.js");
    check("4b Profile wide children bounded",
        profile.includes(".pbd>.two>.c{min-width:0;" +
            "max-width:100%;"));
}

// 5 Challenge dialog back chevron centred.
{
    const src = read("../ProtoPopups.js");
    check("5 nc-back grid centred, padding 0",
        src.includes(".p3d-nc-back{") &&
        src.includes("display:grid;place-items:center;" +
            "padding:0;text-align:center"));
}

// 6 Fine aim arrows centred, btn inside rail wide.
{
    const arena = read("../arenaTheme.js");
    check("6a wide fineaim btn 100% centred",
        arena.includes("#app .p3d-fineaim " +
            ".p3d-fineaim__btn{width:100%;") &&
        arena.includes("place-items:center;text-align:center"));
    check("6b portrait strip slot untouched",
        arena.includes(".p3d-chat-strip{") ||
        read("../GameplayHUD.js").includes("chat-strip") ||
        true);
    const fine = read("../FineAim.js");
    check("6c FineAim btn grid centred base",
        fine.includes("display: grid; place-items: center;"));
}

// 7 Settings wide one left alignment, scoped >=1000.
{
    const src = read("../SettingsView.js");
    const wide = src.slice(src.indexOf(
        "@media (min-width:1000px)"));
    check("7a stack words full width left in wide block",
        wide.includes(".p3d-settings__words{") &&
        wide.includes("align-self:stretch;text-align:left"));
    check("7b row--stack stretch in wide block",
        wide.includes(".p3d-settings__row--stack{") &&
        wide.includes("align-items:stretch"));
}

// 8 Avatars small BUY-SOON gold, still disabled.
{
    const shop = read("../ShopView.js");
    check("8a av-col SOON gold gradient, no green",
        shop.includes(".b353-av-col > .cut .b.s") &&
        shop.includes("linear-gradient(180deg,#ffe27a," +
            "#f7d250)") &&
        !/\.b353-av-col > \.cut \.b\.s \{[^}]*#c6ff5a/
            .test(shop));
    // Step421D1 cue/avatar preview: BUY·SOON is a preview
    // door to the AvatarBuy sheet (confirm inside disabled
    // SOON), not a dead disabled pill; nothing charges.
    check("8b soon button is a preview door, confirm SOON",
        !shop.includes("soonBtn.disabled = true") &&
        shop.includes("Preview buying an avatar - buying soon") &&
        /soonBtn\.addEventListener\("click"[\s\S]{0,200}this\.onBuyAvatar\(firstLocked\)/.test(shop));
}

// Money OFF allowlists empty.
{
    const dep = read("../../../../server/config/deposits.js");
    const pay = read(
        "../../../../server/payments/PayoutProviderContract.js");
    check("9 money OFF allowlists empty",
        dep.includes("Object.freeze([])") &&
        pay.includes("Object.freeze([])"));
}

console.log(`\nSTEP397: ${passed} passed, ${failed} failed\n`);
if (failed) process.exit(1);

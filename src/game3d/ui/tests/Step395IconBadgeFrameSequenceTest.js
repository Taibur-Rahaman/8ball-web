// STEP 395 — image icon / badge / frame sequence into the app.
// Frames Bronze->Silver->Gold->Diamond art (was name-only),
// glossy badge rarity trim + milestone numbers, glossy icon
// set wallet/bell/gear/friends/clubs/ranks/shop/chat wired
// into CurrencyHud, badge shelf + owned-frame sequence order.
// Run: node src/game3d/ui/tests/Step395IconBadgeFrameSequenceTest.js

import fs from "node:fs";
import {
    paintFrame, isFrame, frameRank, FRAME_SEQUENCE
} from "../frames.js";
import {
    paintIcon, resolveGlossyIcon, GLOSSY_ICON_SEQUENCE
} from "../glossyIcons.js";
import { paintBadge, RARITY_RANK } from "../badges.js";
import { BADGE_IDS } from "../../../../shared/badges/badgeCatalogue.js";
import { makeDocument, allText, walk }
    from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
function check(label, ok, detail = "") {
    if (ok) { passed += 1; console.log("  PASS", label); }
    else {
        failed += 1;
        console.log("  FAIL", label, detail ? `- ${detail}` : "");
    }
}
const el = (doc) => {
    const node = doc.createElement("span");
    if (!node.dataset) node.dataset = {};
    return node;
};

console.log("\nSTEP395 ICON/BADGE/FRAME SEQUENCE\n");

// A. Frames: sequence, paint, unknown-safe, escalation
{
    check("A1 frame sequence bronze->diamond",
        FRAME_SEQUENCE.join(",") ===
        "frame-bronze,frame-silver,frame-gold,frame-diamond");
    check("A2 ranks escalate 0..3, unknown -1",
        FRAME_SEQUENCE.map(frameRank).join(",") === "0,1,2,3" &&
        frameRank("frame-platinum") === -1 &&
        !isFrame(null) && !isFrame(42));
    const doc = makeDocument();
    const svgs = FRAME_SEQUENCE.map((id) => {
        const node = el(doc);
        const ok = paintFrame(node, id);
        return { ok, html: node.innerHTML,
            tier: node.dataset?.frameTier };
    });
    check("A3 every frame paints svg, tier named",
        svgs.every((s) => s.ok && s.html.includes("<svg")) &&
        svgs.map((s) => s.tier).join(",") ===
            "bronze,silver,gold,diamond");
    check("A4 richness escalates (silver studs, gold laurel, " +
        "diamond crown)",
        !svgs[0].html.includes("<ellipse") &&
        svgs[1].html.includes("<circle") &&
        svgs[2].html.includes("<ellipse") &&
        svgs[3].html.includes("M33 14"));
    check("A5 centre transparent (no filled centre disc)",
        svgs.every((s) => !/r="3[0-9]" fill="#/.test(s.html)));
    const node = el(doc);
    paintFrame(node, "frame-gold");
    check("A6 unknown frame clears and refuses",
        paintFrame(node, "frame-platinum") === false &&
        node.innerHTML === "" &&
        paintFrame(null, "frame-gold") === false);
}

// B. Badges: sequence, rarity trim, milestone numbers
{
    check("B1 catalogue sequence level/season/box",
        BADGE_IDS.join(",") ===
        "level-10,level-20,level-30,level-40,level-50," +
        "level-60,level-70,level-80,level-90,level-100," +
        "season-bronze,season-silver,season-gold," +
        "season-diamond,box-rack,box-cue,box-crown,box-eight");
    check("B2 rarity rank common->legendary",
        [RARITY_RANK.common, RARITY_RANK.rare,
            RARITY_RANK.epic, RARITY_RANK.legendary]
            .join(",") === "0,1,2,3");
    const doc = makeDocument();
    const paint = (id) => {
        const node = el(doc);
        const ok = paintBadge(node, id);
        return { ok, html: node.innerHTML,
            rarity: node.dataset?.rarity };
    };
    const l10 = paint("level-10");
    const l100 = paint("level-100");
    check("B3 level badges show milestone number",
        l10.ok && l10.html.includes(">10</text>") &&
        l100.html.includes(">100</text>"));
    check("B4 legendary trim richer than common",
        paint("box-rack").rarity === "common" &&
        paint("box-eight").rarity === "legendary" &&
        paint("box-eight").html.includes("#f7d250") &&
        paint("season-gold-2026-12").ok);
    check("B5 unknown badge still refuses",
        paintBadge(el(doc), "nope") === false);
}

// C. Glossy icons: completeness, aliases, unknown-safe
{
    check("C1 icon sequence complete",
        GLOSSY_ICON_SEQUENCE.join(",") ===
        "wallet,bell,gear,friends,clubs,ranks,shop,chat");
    const doc = makeDocument();
    check("C2 every icon paints glossy tile svg",
        GLOSSY_ICON_SEQUENCE.every((name) => {
            const node = el(doc);
            return paintIcon(node, name) &&
                node.innerHTML.includes("<svg") &&
                node.innerHTML.includes("linearGradient") &&
                node.dataset?.icon === name;
        }));
    check("C3 aliases resolve",
        resolveGlossyIcon("notifications") === "bell" &&
        resolveGlossyIcon("settings") === "gear" &&
        resolveGlossyIcon("trophy") === "ranks" &&
        resolveGlossyIcon("nope") === null);
    const node = el(doc);
    paintIcon(node, "wallet");
    check("C4 unknown icon clears and refuses",
        paintIcon(node, "nope") === false &&
        node.innerHTML === "" &&
        paintIcon(null, "wallet") === false);
}

// D. Wiring pins (source-level, geometry boxes unchanged)
{
    const read = (f) => fs.readFileSync(
        new URL(`../${f}`, import.meta.url), "utf8");
    const seasons = read("SeasonsView.js");
    const hud = read("CurrencyHud.js");
    const profile = read("ProfileView.js");
    check("D1 seasons paints frame art, sorted by rank",
        seasons.includes("paintFrame(art, frame.frameId)") &&
        seasons.includes("frameRank(a.frame.frameId)"));
    // Step438 (2026-12-27): Step427B replaced the glossy
    // gear tile with the one shared outline gear (22px);
    // wallet/bell glossy boxes unchanged.
    check("D2 hud glossy wallet/bell + shared gear",
        hud.includes('glossyIconEl(doc, "bell", 3.2)') &&
        hud.includes("settingsGearEl(doc, 22)") &&
        !hud.includes('glossyIconEl(doc, "gear"') &&
        hud.includes('"USDT balance, open wallet", "wallet")') &&
        hud.includes("glossyIconEl(doc, glossy, 2.8)"));
    check("D3 profile shelf sorted by catalogue sequence",
        profile.includes("BADGE_IDS.indexOf(id)") &&
        profile.includes("rank(a) - rank(b)"));
    check("D4 money OFF untouched in touched files",
        ![seasons, hud, profile].some((s) =>
            s.includes("SUPPORTED_DEPOSIT_NETWORKS =") ||
            s.includes("SUPPORTED_PAYOUT_NETWORKS =")));
}

console.log(`\nStep395: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

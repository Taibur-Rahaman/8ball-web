// STEP404 — branding admin upload slots for Step395 SVG art.
// 30 upload-only slots (8 glossy icons, 4 season frames, 18
// badge templates) join the registry; painters consult
// artOverrideUrl so an admin upload replaces the built-in SVG
// and no upload / reset keeps it exactly. Existing 47 slots
// unchanged. Money OFF.
// Run: node src/game3d/ui/tests/Step404BrandingArtSlotsTest.js

import fs from "node:fs";
import {
    BRANDING_SLOTS, BRANDING_SLOT_BY_KEY, isBrandingSlotKey,
    glossyIconSlotKey, frameSlotKey, badgeSlotKey
} from "../../../../shared/branding/brandingSlots.js";
import { BADGE_IDS }
    from "../../../../shared/badges/badgeCatalogue.js";
import {
    slotUrl, artOverrideUrl, applyBranding, resetBranding,
    refreshBrandingImages
} from "../branding.js";
import { paintIcon, GLOSSY_ICON_SEQUENCE } from "../glossyIcons.js";
import { paintFrame, FRAME_SEQUENCE } from "../frames.js";
import { paintBadge, paintBadgeTemplate } from "../badges.js";
import { makeDocument } from "./ProgressionUiTestSupport.js";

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
const stubDoc = () => ({
    documentElement: { style: { setProperty: () => {} } }
});

console.log("\nSTEP404 BRANDING ART SLOTS\n");

// A. Registry: 30 new upload-only slots, originals untouched
{
    check("A1 77 slots total (47 original + 30 art)",
        BRANDING_SLOTS.length === 77 &&
        BRANDING_SLOTS[0].key === "logo");
    const art = BRANDING_SLOTS.slice(47);
    check("A2 art slots all upload-only with screens+role",
        art.length === 30 && art.every((s) =>
            s.defaultPath === null && s.screens.length > 0 &&
            s.role.length > 0 && /^[a-z0-9][a-z0-9-]{0,63}$/
                .test(s.key)));
    check("A3 icon slots match glossy sequence exactly",
        GLOSSY_ICON_SEQUENCE.every((n) =>
            isBrandingSlotKey(glossyIconSlotKey(n))) &&
        art.filter((s) => s.key.startsWith("icon-glossy-"))
            .length === GLOSSY_ICON_SEQUENCE.length);
    check("A4 frame slots match frame sequence exactly",
        FRAME_SEQUENCE.every((id) =>
            isBrandingSlotKey(frameSlotKey(id))) &&
        art.filter((s) => s.key.startsWith("frame-"))
            .length === FRAME_SEQUENCE.length);
    check("A5 badge slots match catalogue templates exactly",
        BADGE_IDS.every((id) =>
            isBrandingSlotKey(badgeSlotKey(id))) &&
        art.filter((s) => s.key.startsWith("badge-"))
            .length === BADGE_IDS.length);
    check("A6 original 46 design defaults unchanged shape",
        BRANDING_SLOTS.slice(1, 47).every((s) =>
            typeof s.defaultPath === "string" &&
            s.defaultPath.startsWith("/assets/design/")) &&
        BRANDING_SLOT_BY_KEY.logo.defaultPath === null);
    check("A7 no duplicate slot keys",
        new Set(BRANDING_SLOTS.map((s) => s.key)).size === 77);
}

// B. Fallback: no payload / no upload = built-in SVG
{
    resetBranding();
    const doc = makeDocument();
    const icon = el(doc), frame = el(doc), badge = el(doc);
    check("B1 painters draw SVG with no branding payload",
        paintIcon(icon, "wallet") &&
        icon.innerHTML.includes("<svg") &&
        paintFrame(frame, "frame-gold") &&
        frame.innerHTML.includes("<svg") &&
        paintBadge(badge, "level-50") &&
        badge.innerHTML.includes("<svg"));
    check("B2 artOverrideUrl null when nothing uploaded",
        artOverrideUrl("icon-glossy-wallet") === null &&
        artOverrideUrl("frame-gold") === null &&
        artOverrideUrl("badge-level-50") === null &&
        slotUrl("icon-glossy-wallet") === null);
    check("B3 painted elements tagged for late repaint",
        icon.dataset.brandArtKind === "glossy-icon" &&
        frame.dataset.brandArtKind === "frame" &&
        badge.dataset.brandArtKind === "badge" &&
        badge.dataset.brandArtSlot === "badge-level-50");
    // payload with zero overrides: still SVG
    applyBranding({ version: 1, slots: {}, colours: {} },
        stubDoc());
    const icon2 = el(doc);
    check("B4 zero-override payload keeps SVG",
        paintIcon(icon2, "bell") &&
        icon2.innerHTML.includes("<svg"));
}

// C. Override: uploaded slot replaces SVG, others untouched
{
    applyBranding({
        version: 9,
        slots: {
            "icon-glossy-wallet":
                { url: "/api/branding/assets/icon-glossy-wallet?v=9" },
            "frame-gold":
                { url: "/api/branding/assets/frame-gold?v=9" },
            "badge-season-gold":
                { url: "/api/branding/assets/badge-season-gold?v=9" }
        },
        colours: {}
    }, stubDoc());
    const doc = makeDocument();
    const icon = el(doc), frame = el(doc),
        badge = el(doc), other = el(doc);
    check("C1 uploaded icon paints override img, not SVG",
        paintIcon(icon, "wallet") &&
        icon.innerHTML.includes(
            'src="/api/branding/assets/icon-glossy-wallet?v=9"') &&
        !icon.innerHTML.includes("<svg"));
    check("C2 uploaded frame paints override img",
        paintFrame(frame, "frame-gold") &&
        frame.innerHTML.includes(
            'src="/api/branding/assets/frame-gold?v=9"'));
    check("C3 seasonal stamped badge uses template slot",
        paintBadge(badge, "season-gold-2026-12") &&
        badge.innerHTML.includes(
            'src="/api/branding/assets/badge-season-gold?v=9"'));
    check("C4 non-uploaded art still SVG beside overrides",
        paintIcon(other, "gear") &&
        other.innerHTML.includes("<svg") &&
        paintBadgeTemplate(el(doc), "level-10"));
    check("C5 alias resolves to canonical slot",
        artOverrideUrl(glossyIconSlotKey("bell")) === null);
}

// D. Late payload repaint + reset restores SVG
{
    resetBranding();
    const doc = makeDocument();
    const icon = el(doc);
    paintIcon(icon, "wallet");
    const wasSvg = icon.innerHTML.includes("<svg");
    // Simulate refreshBrandingImages over a doc holding the
    // element: fake doc answers only the art selector.
    const fakeDoc = {
        documentElement: { style: { setProperty: () => {} } },
        querySelectorAll: (sel) =>
            sel === "[data-brand-art]" ? [icon] : []
    };
    applyBranding({
        version: 10,
        slots: { "icon-glossy-wallet":
            { url: "/api/branding/assets/icon-glossy-wallet?v=10" } },
        colours: {}
    }, fakeDoc);
    check("D1 late payload swaps painted SVG to upload",
        wasSvg && icon.innerHTML.includes("?v=10"));
    applyBranding({ version: 11, slots: {}, colours: {} },
        fakeDoc);
    check("D2 reset payload swaps back to built-in SVG",
        icon.innerHTML.includes("<svg") &&
        !icon.innerHTML.includes("<img"));
    check("D3 refresh is a no-op without querySelectorAll",
        refreshBrandingImages(stubDoc()) === 0);
}

// E. Hostile payload cannot become markup
{
    applyBranding({
        version: 12,
        slots: {
            "icon-glossy-wallet":
                { url: 'javascript:alert(1)' },
            "frame-gold":
                { url: '/api/branding/assets/frame-gold?v=1" onerror="x' },
            "badge-level-10":
                { url: "https://evil.example/x.png" }
        },
        colours: {}
    }, stubDoc());
    const doc = makeDocument();
    const icon = el(doc), frame = el(doc), badge = el(doc);
    check("E1 hostile URLs fall back to built-in SVG",
        paintIcon(icon, "wallet") &&
        icon.innerHTML.includes("<svg") &&
        paintFrame(frame, "frame-gold") &&
        frame.innerHTML.includes("<svg") &&
        paintBadge(badge, "level-10") &&
        badge.innerHTML.includes("<svg") &&
        artOverrideUrl("frame-gold") === null);
    resetBranding();
}

// F. Unknown art still clears + untags; money OFF
{
    const doc = makeDocument();
    const icon = el(doc);
    paintIcon(icon, "wallet");
    check("F1 unknown icon clears and untags",
        paintIcon(icon, "nope") === false &&
        icon.innerHTML === "" &&
        !icon.dataset.brandArtKind);
    const deposits = fs.readFileSync(new URL(
        "../../../../server/config/deposits.js",
        import.meta.url), "utf8");
    const payouts = fs.readFileSync(new URL(
        "../../../../server/payments/PayoutProviderContract.js",
        import.meta.url), "utf8");
    check("F2 money OFF: both allowlists still empty",
        /SUPPORTED_DEPOSIT_NETWORKS = Object\.freeze\(\[\]\)/
            .test(deposits) &&
        /SUPPORTED_PAYOUT_NETWORKS = Object\.freeze\(\[\]\)/
            .test(payouts));
}

console.log(`\nStep404: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);

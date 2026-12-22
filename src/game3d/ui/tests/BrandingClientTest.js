// ============================================================
// BRANDING CLIENT TEST - Step 214B
// ============================================================
//
// ui/branding.js is the boot-time consumer of GET /api/branding.
// The assertions that matter:
//
//   * before any fetch (and after a failed one) slotUrl answers
//     the shipped defaults and logo is null (text wordmark) -
//     zero-upload renders unchanged;
//   * a payload with overrides moves slotUrl and sets exactly
//     the allowlisted CSS variables to the payload colours;
//   * a hostile/buggy payload cannot smuggle a javascript: URL,
//     an off-site image, an unknown token or a non-hex colour
//     into the page;
//   * loadBranding never throws, whatever the network does.

import {
    slotUrl,
    brandingColour,
    brandingVersion,
    applyBranding,
    loadBranding,
    refreshBrandingImages,
    resetBranding
} from "../branding.js";

let passed = 0;
let failed = 0;

function check(name, cond, detail = "") {
    if (cond) {
        passed += 1;
        console.log(`  PASS  ${name}`);
        return;
    }
    failed += 1;
    console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`);
}

function stubDoc() {
    const vars = new Map();
    return {
        vars,
        documentElement: {
            style: {
                setProperty: (k, v) => vars.set(k, v)
            }
        }
    };
}

const PAYLOAD = {
    success: true,
    version: 7,
    slots: {
        logo: { url: "/api/branding/assets/logo?v=7" },
        "hero-london-table": {
            url: "/api/branding/assets/hero-london-table?v=6"
        }
    },
    colours: {
        accent: { value: "#FF8800" },
        gold: { value: "#F7D250" },
        icon: { value: "#00FF00" }
    }
};

resetBranding();
check("defaults before fetch: design path, logo null, version 0",
    slotUrl("hero-london-table") ===
        "/assets/design/hero-london-table.webp" &&
    slotUrl("logo") === null &&
    brandingVersion() === 0);
check("default colour is the Arena accent",
    brandingColour("accent") === "#C6FF5A");
check("unknown slot/token answer null, never throw",
    slotUrl("nope") === null && brandingColour("nope") === null);

const doc = stubDoc();
check("applyBranding accepts a well-formed payload",
    applyBranding(PAYLOAD, doc) === true);
check("slotUrl resolves overrides after apply",
    slotUrl("logo") === "/api/branding/assets/logo?v=7" &&
    slotUrl("hero-london-table") ===
        "/api/branding/assets/hero-london-table?v=6" &&
    brandingVersion() === 7);
check("untouched slots keep their design default",
    slotUrl("splash-portrait") === "/assets/design/splash-portrait.webp");
check("colours set the allowlisted CSS variables",
    doc.vars.get("--arena-lime") === "#FF8800" &&
    doc.vars.get("--brand-accent") === "#FF8800" &&
    doc.vars.get("--brand-icon") === "#00FF00" &&
    brandingColour("accent") === "#FF8800");

const hostileDoc = stubDoc();
applyBranding({
    version: 8,
    slots: {
        logo: { url: "javascript:alert(1)" },
        "hero-london-table": { url: "https://evil.example/x.png" },
        "splash-portrait": { url: "/etc/passwd" }
    },
    colours: {
        accent: { value: "red; background:url(evil)" },
        sparkle: { value: "#FF0000" },
        bg: { value: "#101010" }
    }
}, hostileDoc);
check("hostile slot URLs fall back to defaults",
    slotUrl("logo") === null &&
    slotUrl("hero-london-table") ===
        "/assets/design/hero-london-table.webp" &&
    slotUrl("splash-portrait") === "/assets/design/splash-portrait.webp");
check("hostile colours are ignored, valid ones still apply",
    !hostileDoc.vars.has("--arena-lime") &&
    hostileDoc.vars.get("--arena-bg") === "#101010" &&
    brandingColour("accent") === "#C6FF5A");
check("malformed payload applies nothing",
    applyBranding(null, stubDoc()) === false &&
    applyBranding({ colours: {} }, stubDoc()) === false);

resetBranding();
check("loadBranding applies a fetched payload",
    await loadBranding({
        doc: stubDoc(),
        apiBase: "/api",
        fetchFn: async (url) => {
            check("fetch hits <apiBase>/branding", url === "/api/branding");
            return { ok: true, json: async () => PAYLOAD };
        }
    }) === true && slotUrl("logo") === "/api/branding/assets/logo?v=7");

resetBranding();
check("loadBranding survives HTTP failure with defaults intact",
    await loadBranding({
        doc: stubDoc(), apiBase: "/api",
        fetchFn: async () => ({ ok: false, status: 404 })
    }) === false && slotUrl("logo") === null);
check("loadBranding survives a thrown fetch",
    await loadBranding({
        doc: stubDoc(), apiBase: "/api",
        fetchFn: async () => { throw new Error("offline"); }
    }) === false && brandingVersion() === 0);
check("loadBranding survives bad JSON",
    await loadBranding({
        doc: stubDoc(), apiBase: "/api",
        fetchFn: async () => ({
            ok: true,
            json: async () => { throw new Error("not json"); }
        })
    }) === false);

// Step 235 (F1/F2): refresh must not fetch deferred far-card
// art, and must re-point the splash <source> srcset.
{
    resetBranding();
    const node = (tag, attrs) => {
        const n = {
            tagName: tag, style: {}, dataset: {},
            _attrs: { ...attrs },
            getAttribute(k) {
                return k in n._attrs ? n._attrs[k] : null;
            },
            setAttribute(k, v) { n._attrs[k] = String(v); },
            addEventListener() {}
        };
        return n;
    };
    const deferred = node("IMG", {
        "data-brand-slot": "venue-london-downtown",
        "data-brand-deferred": "1"
    });
    const source = node("SOURCE", {
        "data-brand-slot": "splash-landscape",
        srcset: "/stale.webp"
    });
    const normal = node("IMG", {
        "data-brand-slot": "venue-sydney-harbour-lounge",
        src: "/stale.webp"
    });
    const doc235 = {
        querySelectorAll: (sel) => sel === "[data-brand-slot]"
            ? [deferred, source, normal] : []
    };
    refreshBrandingImages(doc235);
    check("Step235 deferred img gets no src from refresh (F1)",
        deferred.getAttribute("src") === null);
    check("Step235 splash source srcset re-pointed (F2)",
        source.getAttribute("srcset") ===
            "/assets/design/splash-landscape.webp" &&
        source.getAttribute("src") === null);
    check("Step235 normal img still re-pointed",
        normal.getAttribute("src") ===
            "/assets/design/venue-sydney-harbour-lounge.webp");
}

console.log(`\nBrandingClientTest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

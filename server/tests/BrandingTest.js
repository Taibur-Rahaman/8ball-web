// BrandingTest - Step 214B admin branding without a database.
//
// A fake `db` holds the three branding tables in memory and
// answers the exact queries BrandingService issues, and uploads
// land in a temp directory, so this runs anywhere `npm test`
// runs. What it proves:
//   - public GET serves all 77 slots + 6 tokens at shipped
//     defaults with an ETag, and 304s on revalidation
//   - admin writes are 401 without a token, 403 without the
//     PLATFORM_ADMIN grant
//   - upload validation: SVG (scriptable), non-image bytes,
//     oversize and over-dimension images are all refused with
//     stable codes; PNG/JPG/WebP are sniffed by magic bytes,
//     not by the declared content type
//   - upload -> public payload points at the versioned override
//     URL -> bytes served immutable -> reset -> default again
//   - base64 JSON uploads work; unknown slots 404
//   - colours: hex validated, token allowlist enforced, one bad
//     entry rejects the whole save, null resets to default
//   - the registry covers the 46 imported design assets on disk
//     plus the text-default logo slot
//   - migration 080 carries the same caps the service enforces
import "./support/severApplicationDatabase.js";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import express from "express";
import AuthService from "../services/AuthService.js";
import {
    createBrandingRouter,
    createAdminBrandingRouter
} from "../routes/branding.routes.js";
import {
    sniffBrandingImage,
    resolveBrandingDataDir,
    BRANDING_MAX_BYTES
} from "../services/BrandingService.js";
import {
    BRANDING_SLOTS,
    THEME_TOKENS
} from "../../shared/branding/brandingSlots.js";

let passed = 0, failed = 0;
function check(name, condition, detail = "") {
    if (condition) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
}
function section(title) { console.log(`\n  -- ${title} --`); }

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

const ADMIN = "11111111-1111-4111-8111-111111111111";
const PLAYER = "22222222-2222-4222-8222-222222222222";

// In-memory branding tables + the platform-admin gate rows.
function fakeDb() {
    const state = { version: 1, overrides: new Map(), theme: new Map() };
    return {
        state,
        async query(sql, params = []) {
            const s = sql.replace(/\s+/g, " ").trim();
            if (/FROM user_authorities ua/.test(s)) {
                return { rows: params[0] === ADMIN ? [{ "?column?": 1 }] : [] };
            }
            if (/SELECT email, email_verified_at, status FROM users/.test(s)) {
                return { rows: [{ email: "pat@x.io",
                    email_verified_at: null, status: "ACTIVE" }] };
            }
            if (/^SELECT .* FROM branding_asset_overrides WHERE slot_key/.test(s)) {
                const row = state.overrides.get(params[0]);
                return { rows: row ? [row] : [] };
            }
            if (/^SELECT .* FROM branding_asset_overrides/.test(s)) {
                return { rows: [...state.overrides.values()] };
            }
            if (/^SELECT .* FROM branding_theme/.test(s)) {
                return { rows: [...state.theme.entries()]
                    .map(([token_key, colour]) => ({ token_key, colour })) };
            }
            if (/^SELECT .* FROM branding_state/.test(s)) {
                return { rows: [{ version: state.version }] };
            }
            if (/INSERT INTO branding_state/.test(s)) {
                state.version += 1;
                return { rows: [{ version: state.version }] };
            }
            if (/INSERT INTO branding_asset_overrides/.test(s)) {
                const [slot_key, file_name, content_type, byte_size,
                    width, height, sha256, version, updated_by] = params;
                state.overrides.set(slot_key, {
                    slot_key, file_name, content_type, byte_size,
                    width, height, sha256, version, updated_by,
                    updated_at: new Date()
                });
                return { rows: [] };
            }
            if (/DELETE FROM branding_asset_overrides/.test(s)) {
                const row = state.overrides.get(params[0]);
                state.overrides.delete(params[0]);
                return { rows: row ? [{ file_name: row.file_name }] : [] };
            }
            if (/INSERT INTO branding_theme/.test(s)) {
                state.theme.set(params[0], params[1]);
                return { rows: [] };
            }
            if (/DELETE FROM branding_theme/.test(s)) {
                state.theme.delete(params[0]);
                return { rows: [] };
            }
            throw new Error("unexpected query: " + s.slice(0, 120));
        }
    };
}

// --- image fixtures: real headers, sniffed dimensions ---
function pngFixture(width, height) {
    const buf = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
        .copy(buf, 0);
    buf.writeUInt32BE(13, 8);
    buf.write("IHDR", 12, "ascii");
    buf.writeUInt32BE(width, 16);
    buf.writeUInt32BE(height, 20);
    buf[24] = 8; buf[25] = 6;
    return buf;
}
function jpegFixture(width, height) {
    // SOI, APP0, SOF0 carrying the dimensions.
    const buf = Buffer.alloc(2 + 18 + 19);
    buf[0] = 0xff; buf[1] = 0xd8;
    buf[2] = 0xff; buf[3] = 0xe0;
    buf.writeUInt16BE(16, 4);
    buf.write("JFIF\0", 6, "ascii");
    const sof = 20;
    buf[sof] = 0xff; buf[sof + 1] = 0xc0;
    buf.writeUInt16BE(17, sof + 2);
    buf[sof + 4] = 8;
    buf.writeUInt16BE(height, sof + 5);
    buf.writeUInt16BE(width, sof + 7);
    buf[sof + 9] = 3;
    return buf;
}
function webpFixture(width, height) {
    const buf = Buffer.alloc(30);
    buf.write("RIFF", 0, "ascii");
    buf.writeUInt32LE(22, 4);
    buf.write("WEBP", 8, "ascii");
    buf.write("VP8X", 12, "ascii");
    buf.writeUInt32LE(10, 16);
    buf.writeUIntLE(width - 1, 24, 3);
    buf.writeUIntLE(height - 1, 27, 3);
    return buf;
}
const SVG_SCRIPT = Buffer.from(
    `<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg">` +
    `<script>alert(1)</script></svg>`, "utf8");

const db = fakeDb();
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "branding-test-"));
const app = express();
// Same mount order as server.js: branding before express.json().
app.use("/api/branding", createBrandingRouter({ db, dataDir }));
app.use("/api/admin/branding", createAdminBrandingRouter({ db, dataDir }));
app.use(express.json());
const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}`;
const adminToken = AuthService._signAccessToken({ id: ADMIN, username: "boss" });
const playerToken = AuthService._signAccessToken({ id: PLAYER, username: "pat" });

async function call(p, { token, method = "GET", body, headers = {} } = {}) {
    const r = await fetch(base + p, {
        method, body,
        headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...headers
        }
    });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* bytes */ }
    return { status: r.status, headers: r.headers, body: json, text };
}
const upload = (slot, bytes, token = adminToken, type = "image/png") =>
    call(`/api/admin/branding/slots/${slot}`, {
        token, method: "POST", body: bytes,
        headers: { "Content-Type": type }
    });

try {
    section("A. registry");
    // Re-baselined 2026-12-25 (Step404): 47 -> 77. The 30 new
    // slots are upload-only (defaultPath null) for the Step395
    // SVG-code art: 8 glossy icons + 4 season frames + 18 badge
    // templates. The original logo + 46 design slots are
    // unchanged and still first; A2 still pins design defaults
    // to the files on disk (upload-only slots carry no file).
    check("A1 77 slots: logo + 46 design assets + 30 art slots",
        BRANDING_SLOTS.length === 77 &&
        BRANDING_SLOTS[0].key === "logo" &&
        BRANDING_SLOTS[0].defaultPath === null);
    const onDisk = fs.readdirSync(path.join(ROOT, "public/assets/design"))
        .sort();
    const registryFiles = BRANDING_SLOTS
        .filter((s) => s.defaultPath)
        .map((s) => path.basename(s.defaultPath)).sort();
    check("A2 registry defaults are exactly the imported design files",
        JSON.stringify(onDisk) === JSON.stringify(registryFiles),
        `${onDisk.length} on disk vs ${registryFiles.length} in registry`);
    check("A3 every slot names its screens and role",
        BRANDING_SLOTS.every((s) => s.screens.length > 0 && s.role.length > 0));
    check("A4 six theme tokens with Arena defaults",
        THEME_TOKENS.length === 6 &&
        THEME_TOKENS.map((t) => t.key).join(",") ===
            "accent,gold,bg,card,text,icon");
    check("A5 data dir: env wins, production defaults outside release, dev under data/",
        resolveBrandingDataDir({ BRANDING_DATA_DIR: "/tmp/x" }) === "/tmp/x" &&
        resolveBrandingDataDir({ NODE_ENV: "production" }) ===
            "/var/www/8ball-web/branding-data" &&
        resolveBrandingDataDir({}).endsWith(path.join("data", "branding")));

    section("B. sniffing");
    check("B1 PNG/JPG/WebP sniffed with dimensions",
        sniffBrandingImage(pngFixture(640, 480)).width === 640 &&
        sniffBrandingImage(jpegFixture(800, 600)).height === 600 &&
        sniffBrandingImage(webpFixture(320, 200)).extension === "webp");
    const sniffCode = (buf) => {
        try { sniffBrandingImage(buf); return "OK"; }
        catch (e) { return e.code; }
    };
    check("B2 SVG with script refused as SVG_NOT_ALLOWED",
        sniffCode(SVG_SCRIPT) === "SVG_NOT_ALLOWED");
    check("B3 non-image bytes refused",
        sniffCode(Buffer.from("MZ....")) === "UNSUPPORTED_IMAGE_TYPE" &&
        sniffCode(Buffer.alloc(0)) === "EMPTY_UPLOAD");
    check("B4 oversize refused before type",
        sniffCode(Buffer.concat([pngFixture(4, 4),
            Buffer.alloc(BRANDING_MAX_BYTES)])) === "IMAGE_TOO_LARGE");
    check("B5 over-dimension refused",
        sniffCode(pngFixture(4097, 10)) === "DIMENSIONS_TOO_LARGE" &&
        sniffCode(pngFixture(4096, 4096)) === "OK");

    section("C. public payload at defaults");
    const pub = await call("/api/branding");
    check("C1 200 with 77 slots, 6 colours, version",
        pub.status === 200 && pub.body.success === true &&
        Object.keys(pub.body.slots).length === 77 &&
        Object.keys(pub.body.colours).length === 6 &&
        pub.body.version === 1);
    check("C2 zero overrides: design URLs, logo null, default colours",
        pub.body.slots["hero-london-table"].url ===
            "/assets/design/hero-london-table.webp" &&
        pub.body.slots.logo.url === null &&
        pub.body.colours.accent.value === "#C6FF5A" &&
        Object.values(pub.body.slots).every((s) => !s.overridden));
    const etag = pub.headers.get("etag");
    check("C3 ETag + short cache present",
        Boolean(etag) &&
        /max-age=60/.test(pub.headers.get("cache-control") || ""));
    const reval = await call("/api/branding",
        { headers: { "If-None-Match": etag } });
    check("C4 revalidation answers 304", reval.status === 304);
    const noOverride = await call("/api/branding/assets/logo");
    check("C5 asset with no override is 404 NO_OVERRIDE",
        noOverride.status === 404 && noOverride.body.error === "NO_OVERRIDE");

    section("D. admin gate");
    check("D1 no token -> 401",
        (await upload("logo", pngFixture(10, 10), null)).status === 401);
    check("D2 player without grant -> 403",
        (await upload("logo", pngFixture(10, 10), playerToken)).status === 403);
    check("D3 colours without grant -> 403",
        (await call("/api/admin/branding/colours", {
            token: playerToken, method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ colours: { accent: "#FF0000" } })
        })).status === 403);
    check("D4 reset without token -> 401",
        (await call("/api/admin/branding/slots/logo",
            { method: "DELETE" })).status === 401);

    section("E. upload validation over HTTP");
    const svg = await upload("logo", SVG_SCRIPT, adminToken, "image/svg+xml");
    check("E1 SVG upload refused 400 SVG_NOT_ALLOWED",
        svg.status === 400 && svg.body.error === "SVG_NOT_ALLOWED",
        JSON.stringify(svg.body));
    const junk = await upload("logo", Buffer.from("not an image"));
    check("E2 junk bytes refused 400 UNSUPPORTED_IMAGE_TYPE",
        junk.status === 400 && junk.body.error === "UNSUPPORTED_IMAGE_TYPE");
    const big = await upload("logo",
        Buffer.concat([pngFixture(4, 4), Buffer.alloc(BRANDING_MAX_BYTES)]));
    check("E3 oversize refused 413 IMAGE_TOO_LARGE",
        big.status === 413 && big.body.error === "IMAGE_TOO_LARGE",
        `${big.status} ${JSON.stringify(big.body)}`);
    const wide = await upload("logo", pngFixture(5000, 10));
    check("E4 over-dimension refused 400 DIMENSIONS_TOO_LARGE",
        wide.status === 400 && wide.body.error === "DIMENSIONS_TOO_LARGE");
    const unknown = await upload("no-such-slot", pngFixture(10, 10));
    check("E5 unknown slot 404 UNKNOWN_SLOT",
        unknown.status === 404 && unknown.body.error === "UNKNOWN_SLOT");
    const traversal = await upload("..%2F..%2Fetc", pngFixture(10, 10));
    check("E6 traversal-shaped slot never reaches the filesystem",
        traversal.status === 404 &&
        fs.readdirSync(dataDir).length === 0);

    section("F. upload -> public read -> reset");
    const logoPng = pngFixture(512, 128);
    // Declared type lies (jpeg); magic bytes decide.
    const up = await upload("logo", logoPng, adminToken, "image/jpeg");
    check("F1 upload 200, sniffed as PNG, versioned URL",
        up.status === 200 && up.body.contentType === "image/png" &&
        up.body.width === 512 &&
        /^\/api\/branding\/assets\/logo\?v=\d+$/.test(up.body.url),
        JSON.stringify(up.body));
    check("F2 bytes stored under the data dir as <slot>.png",
        fs.existsSync(path.join(dataDir, "logo.png")));
    const pub2 = await call("/api/branding");
    check("F3 public payload now points logo at the override",
        pub2.body.slots.logo.overridden === true &&
        pub2.body.slots.logo.url === up.body.url &&
        pub2.body.version > pub.body.version);
    const asset = await fetch(base + up.body.url);
    const assetBytes = Buffer.from(await asset.arrayBuffer());
    check("F4 override bytes served identical, immutable cache, nosniff",
        asset.status === 200 && assetBytes.equals(logoPng) &&
        /immutable/.test(asset.headers.get("cache-control") || "") &&
        asset.headers.get("x-content-type-options") === "nosniff" &&
        asset.headers.get("content-type") === "image/png");
    const b64 = await call("/api/admin/branding/slots/hero-london-table", {
        token: adminToken, method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            dataBase64: webpFixture(100, 50).toString("base64")
        })
    });
    check("F5 base64 JSON upload works (WebP sniffed)",
        b64.status === 200 && b64.body.contentType === "image/webp",
        JSON.stringify(b64.body));
    const reset = await call("/api/admin/branding/slots/logo",
        { token: adminToken, method: "DELETE" });
    check("F6 reset 200 and removes the stored file",
        reset.status === 200 && reset.body.reset === true &&
        !fs.existsSync(path.join(dataDir, "logo.png")));
    const pub3 = await call("/api/branding");
    check("F7 after reset the logo is the text default again",
        pub3.body.slots.logo.url === null &&
        pub3.body.slots.logo.overridden === false);
    check("F8 asset URL 404s after reset",
        (await call("/api/branding/assets/logo")).status === 404);
    const resetAgain = await call("/api/admin/branding/slots/logo",
        { token: adminToken, method: "DELETE" });
    check("F9 resetting a default slot is a harmless no-op",
        resetAgain.status === 200 && resetAgain.body.reset === false);

    section("G. colours");
    const put = (colours) => call("/api/admin/branding/colours", {
        token: adminToken, method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ colours })
    });
    const saved = await put({ accent: "#ff8800", icon: "#0f0" });
    check("G1 save normalises hex (#RGB expanded, uppercase)",
        saved.status === 200 &&
        saved.body.colours.accent.value === "#FF8800" &&
        saved.body.colours.icon.value === "#00FF00",
        JSON.stringify(saved.body).slice(0, 200));
    const pub4 = await call("/api/branding");
    check("G2 public payload carries the new colours + cssVars",
        pub4.body.colours.accent.value === "#FF8800" &&
        pub4.body.colours.accent.cssVars.includes("--arena-lime") &&
        pub4.body.colours.gold.value === "#F7D250");
    const badHex = await put({ accent: "red" });
    check("G3 non-hex refused 400 INVALID_COLOUR",
        badHex.status === 400 && badHex.body.error === "INVALID_COLOUR");
    const badToken = await put({ sparkle: "#FF0000" });
    check("G4 unknown token refused 400 UNKNOWN_TOKEN",
        badToken.status === 400 && badToken.body.error === "UNKNOWN_TOKEN");
    const mixed = await put({ gold: "#123456", bg: "url(evil)" });
    const pub5 = await call("/api/branding");
    check("G5 one bad entry rejects the whole save (gold unchanged)",
        mixed.status === 400 &&
        pub5.body.colours.gold.value === "#F7D250" &&
        pub5.body.colours.bg.value === "#050605");
    const cleared = await put({ accent: null });
    check("G6 null resets a token to the design default",
        cleared.status === 200 &&
        cleared.body.colours.accent.value === "#C6FF5A" &&
        cleared.body.colours.accent.overridden === false);

    section("H. migration + wiring");
    const migration = read("database/migrations/080_branding.sql");
    check("H1 migration 080 creates the three tables idempotently",
        /CREATE TABLE IF NOT EXISTS branding_asset_overrides/.test(migration) &&
        /CREATE TABLE IF NOT EXISTS branding_theme/.test(migration) &&
        /CREATE TABLE IF NOT EXISTS branding_state/.test(migration));
    check("H2 migration caps match the service (5 MB, 4096px, no SVG type)",
        migration.includes("5242880") && migration.includes("4096") &&
        !migration.includes("image/svg"));
    check("H3 server mounts branding before express.json()",
        read("server/server.js").indexOf('"/api/branding"') <
        read("server/server.js").indexOf("app.use(express.json(") /* Step407 limit */);
    check("H4 admin panel has the Branding tab wired to the API",
        read("public/admin/index.html").includes('data-tab="branding"') &&
        read("public/admin/index.html").includes("/admin/branding/slots/"));
    check("H5 dev upload dir is gitignored, env documented",
        read(".gitignore").includes("data/branding/") &&
        read(".env.example").includes("BRANDING_DATA_DIR"));
} finally {
    server.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
}

console.log(`\nBrandingTest: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

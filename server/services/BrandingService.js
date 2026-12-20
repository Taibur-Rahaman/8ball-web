import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

import pool from "../config/database.js";
import {
    BRANDING_SLOTS,
    BRANDING_SLOT_BY_KEY,
    THEME_TOKENS,
    THEME_TOKEN_BY_KEY,
    isBrandingSlotKey,
    normaliseHexColour
} from "../../shared/branding/brandingSlots.js";

// ============================================================
// BRANDING SERVICE - ADMIN-REPLACEABLE IMAGES + THEME COLOURS
// ============================================================
//
// Step 214B. The registry (shared/branding/brandingSlots.js)
// declares every slot and token with its shipped default; this
// service stores only the admin's overrides:
//
//   bytes   on disk, OUTSIDE the release directory. Deploys are
//           file copies of a release tree, so anything written
//           inside it dies on the next deploy. Production
//           default: /var/www/8ball-web/branding-data, override
//           with BRANDING_DATA_DIR. Local development (NODE_ENV
//           not production, no env) falls back to <repo>/data/
//           branding, which is gitignored. The deploy must create
//           the production directory once, writable by the
//           server user - see the step summary.
//   index   branding_asset_overrides / branding_theme /
//           branding_state (migration 080). The row is the truth
//           for "is this slot overridden"; a file with no row is
//           never served, and a row whose file vanished (disk
//           loss) degrades to the default image, not a 500.
//
// ---- UPLOAD SAFETY ----
//
// The declared Content-Type and the file name are never trusted.
// The bytes must sniff as PNG, JPEG or WebP by magic number, the
// dimensions are parsed out of the image header itself, and the
// caps are 5 MB / 4096px per side. SVG is rejected outright -
// an SVG is a scriptable document, and "sanitise it" is how
// stored XSS gets in; the admin exports a PNG instead. The
// stored file name is derived from the allowlisted slot key plus
// the sniffed extension, so no caller input reaches a path.
//
// Errors are BrandingError with a stable `code` and HTTP status;
// the routes serialise { success:false, error:code }.

export const BRANDING_MAX_BYTES = 5 * 1024 * 1024;
export const BRANDING_MAX_DIMENSION = 4096;
export const BRANDING_PRODUCTION_DATA_DIR =
    "/var/www/8ball-web/branding-data";

const REPO_ROOT = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export class BrandingError extends Error {
    constructor(code, status = 400, detail = null) {
        super(detail ? `${code}: ${detail}` : code);
        this.name = "BrandingError";
        this.code = code;
        this.status = status;
        this.detail = detail;
    }
}

/**
 * Where override bytes live. BRANDING_DATA_DIR wins; production
 * defaults outside the release tree; development falls back to
 * the gitignored data/ directory so a laptop never needs /var.
 */
export function resolveBrandingDataDir(env = process.env) {
    const configured = env && typeof env.BRANDING_DATA_DIR === "string"
        ? env.BRANDING_DATA_DIR.trim()
        : "";
    if (configured) {
        return path.resolve(configured);
    }
    if (env && env.NODE_ENV === "production") {
        return BRANDING_PRODUCTION_DATA_DIR;
    }
    return path.join(REPO_ROOT, "data", "branding");
}

// ------------------------------------------------------------
// Image sniffing. Magic bytes + header dimensions only; the
// image is never decoded, so a crafted file costs a few reads.
// ------------------------------------------------------------

function pngDimensions(buf) {
    // 8-byte signature, then IHDR: length(4) "IHDR" width(4) height(4)
    if (buf.length < 24 || buf.toString("ascii", 12, 16) !== "IHDR") {
        return null;
    }
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function jpegDimensions(buf) {
    // Walk markers to a Start-Of-Frame (C0/C1/C2, not C4/C8/CC).
    let offset = 2;
    while (offset + 9 < buf.length) {
        if (buf[offset] !== 0xff) return null;
        const marker = buf[offset + 1];
        if (marker === 0xd8 || marker === 0x01 ||
            (marker >= 0xd0 && marker <= 0xd7)) {
            offset += 2;
            continue;
        }
        const length = buf.readUInt16BE(offset + 2);
        if (length < 2) return null;
        if (marker >= 0xc0 && marker <= 0xc2) {
            return {
                height: buf.readUInt16BE(offset + 5),
                width: buf.readUInt16BE(offset + 7)
            };
        }
        offset += 2 + length;
    }
    return null;
}

function webpDimensions(buf) {
    if (buf.length < 30) return null;
    const kind = buf.toString("ascii", 12, 16);
    if (kind === "VP8X") {
        // Canvas size minus one, 24-bit little-endian.
        return {
            width: 1 + buf.readUIntLE(24, 3),
            height: 1 + buf.readUIntLE(27, 3)
        };
    }
    if (kind === "VP8L") {
        // 0x2f signature byte, then 14-bit width-1 and height-1.
        if (buf[20] !== 0x2f) return null;
        const bits = buf.readUInt32LE(21);
        return {
            width: 1 + (bits & 0x3fff),
            height: 1 + ((bits >> 14) & 0x3fff)
        };
    }
    if (kind === "VP8 ") {
        // Frame tag(3) + start code 9d 01 2a, then 14-bit sizes.
        if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) {
            return null;
        }
        return {
            width: buf.readUInt16LE(26) & 0x3fff,
            height: buf.readUInt16LE(28) & 0x3fff
        };
    }
    return null;
}

/**
 * Sniff an upload. Returns { contentType, extension, width,
 * height } or throws BrandingError. Order matters for the
 * admin's sake: SVG gets its own message, oversize is reported
 * before type so a 9 MB PNG says "too large", not "bad type".
 */
export function sniffBrandingImage(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
        throw new BrandingError("EMPTY_UPLOAD", 400,
            "No image bytes were received.");
    }
    if (buffer.length > BRANDING_MAX_BYTES) {
        throw new BrandingError("IMAGE_TOO_LARGE", 413,
            `Images are capped at ${BRANDING_MAX_BYTES} bytes (5 MB).`);
    }
    // SVG (and any XML/HTML) - scriptable, never stored.
    const head = buffer.subarray(0, 1024).toString("utf8")
        .replace(/^\uFEFF/, "").trimStart().toLowerCase();
    if (head.startsWith("<") &&
        (head.includes("<svg") || head.startsWith("<?xml") ||
         head.startsWith("<!doctype") || head.startsWith("<html"))) {
        throw new BrandingError("SVG_NOT_ALLOWED", 400,
            "SVG uploads are not accepted (they can carry scripts). " +
            "Export the image as PNG, JPG or WebP and upload that.");
    }

    let sniffed = null;
    if (buffer.length >= 8 &&
        buffer[0] === 0x89 && buffer[1] === 0x50 &&
        buffer[2] === 0x4e && buffer[3] === 0x47 &&
        buffer[4] === 0x0d && buffer[5] === 0x0a &&
        buffer[6] === 0x1a && buffer[7] === 0x0a) {
        const dims = pngDimensions(buffer);
        if (dims) {
            sniffed = { contentType: "image/png", extension: "png", ...dims };
        }
    } else if (buffer.length >= 3 &&
        buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
        const dims = jpegDimensions(buffer);
        if (dims) {
            sniffed = { contentType: "image/jpeg", extension: "jpg", ...dims };
        }
    } else if (buffer.length >= 16 &&
        buffer.toString("ascii", 0, 4) === "RIFF" &&
        buffer.toString("ascii", 8, 12) === "WEBP") {
        const dims = webpDimensions(buffer);
        if (dims) {
            sniffed = { contentType: "image/webp", extension: "webp", ...dims };
        }
    }

    if (!sniffed) {
        throw new BrandingError("UNSUPPORTED_IMAGE_TYPE", 400,
            "Only PNG, JPG and WebP images are accepted.");
    }
    if (!(sniffed.width >= 1 && sniffed.height >= 1)) {
        throw new BrandingError("UNSUPPORTED_IMAGE_TYPE", 400,
            "The image header carries no readable dimensions.");
    }
    if (sniffed.width > BRANDING_MAX_DIMENSION ||
        sniffed.height > BRANDING_MAX_DIMENSION) {
        throw new BrandingError("DIMENSIONS_TOO_LARGE", 400,
            `Images are capped at ${BRANDING_MAX_DIMENSION}px per side ` +
            `(this one is ${sniffed.width}x${sniffed.height}).`);
    }
    return sniffed;
}

// ------------------------------------------------------------
// Read model
// ------------------------------------------------------------

function isMissingTable(error) {
    return error && error.code === "42P01";
}

/**
 * The full public payload: every slot resolved to the URL a
 * screen should load, every token resolved to its effective
 * colour, plus the version. With zero overrides this is exactly
 * the shipped design. If migration 080 has not run yet the
 * defaults are served (version 0) rather than an error - branding
 * must never take the sign-in screen down.
 */
export async function getBranding({ db = pool } = {}) {
    let overrides = [];
    let theme = [];
    let version = 0;
    try {
        const [overrideRows, themeRows, stateRows] = await Promise.all([
            db.query(
                `SELECT slot_key, file_name, content_type, byte_size,
                        width, height, sha256, version, updated_at
                   FROM branding_asset_overrides`),
            db.query(`SELECT token_key, colour FROM branding_theme`),
            db.query(`SELECT version FROM branding_state WHERE id = 1`)
        ]);
        overrides = overrideRows.rows;
        theme = themeRows.rows;
        version = stateRows.rows.length
            ? Number(stateRows.rows[0].version) : 0;
    } catch (error) {
        if (!isMissingTable(error)) throw error;
    }

    const overrideBySlot = new Map(
        overrides.filter((r) => isBrandingSlotKey(r.slot_key))
            .map((r) => [r.slot_key, r]));
    const colourByToken = new Map(
        theme.filter((r) => THEME_TOKEN_BY_KEY[r.token_key])
            .map((r) => [r.token_key, normaliseHexColour(r.colour)])
            .filter(([, colour]) => colour));

    const slots = {};
    for (const slot of BRANDING_SLOTS) {
        const override = overrideBySlot.get(slot.key) || null;
        slots[slot.key] = {
            key: slot.key,
            label: slot.label,
            role: slot.role,
            screens: [...slot.screens],
            designDims: slot.designDims,
            defaultUrl: slot.defaultPath,
            overridden: Boolean(override),
            url: override
                ? `/api/branding/assets/${slot.key}` +
                  `?v=${Number(override.version)}`
                : slot.defaultPath,
            override: override ? {
                contentType: override.content_type,
                byteSize: Number(override.byte_size),
                width: Number(override.width),
                height: Number(override.height),
                sha256: override.sha256,
                version: Number(override.version),
                updatedAt: override.updated_at
            } : null
        };
    }

    const colours = {};
    for (const token of THEME_TOKENS) {
        const value = colourByToken.get(token.key) || token.defaultValue;
        colours[token.key] = {
            key: token.key,
            label: token.label,
            value,
            defaultValue: token.defaultValue,
            cssVars: [...token.cssVars],
            overridden: colourByToken.has(token.key)
        };
    }

    return { version, slots, colours };
}

async function bumpVersion(db) {
    const { rows } = await db.query(
        `INSERT INTO branding_state (id, version, updated_at)
         VALUES (1, 2, NOW())
         ON CONFLICT (id) DO UPDATE
             SET version = branding_state.version + 1,
                 updated_at = NOW()
         RETURNING version`);
    return Number(rows[0].version);
}

function requireSlot(slotKey) {
    if (!isBrandingSlotKey(slotKey)) {
        throw new BrandingError("UNKNOWN_SLOT", 404,
            `No branding slot named "${String(slotKey).slice(0, 64)}".`);
    }
    return BRANDING_SLOT_BY_KEY[slotKey];
}

function overrideFilePath(dataDir, fileName) {
    // file_name is service-generated (<slot>.<ext>) and CHECK-
    // constrained in the DB; basename() is belt and braces so a
    // hand-edited row still cannot escape the data directory.
    return path.join(dataDir, path.basename(String(fileName)));
}

/**
 * Replace one slot's image. Writes the bytes first (temp file +
 * rename, so a crash never leaves a torn image being served),
 * then the index row stamped with the new branding version.
 */
export async function putBrandingOverride(slotKey, buffer, {
    db = pool, dataDir = resolveBrandingDataDir(), updatedBy = null
} = {}) {
    requireSlot(slotKey);
    const sniffed = sniffBrandingImage(buffer);
    const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
    const fileName = `${slotKey}.${sniffed.extension}`;

    await fs.promises.mkdir(dataDir, { recursive: true });
    const finalPath = overrideFilePath(dataDir, fileName);
    const tempPath = `${finalPath}.tmp-${crypto.randomBytes(6).toString("hex")}`;
    await fs.promises.writeFile(tempPath, buffer);
    await fs.promises.rename(tempPath, finalPath);
    // A previous override in another format is now dead weight;
    // the row below points at the new file either way.
    for (const ext of ["png", "jpg", "webp"]) {
        if (ext !== sniffed.extension) {
            await fs.promises.unlink(
                overrideFilePath(dataDir, `${slotKey}.${ext}`))
                .catch(() => {});
        }
    }

    let version;
    try {
        version = await bumpVersion(db);
        await db.query(
            `INSERT INTO branding_asset_overrides
                 (slot_key, file_name, content_type, byte_size,
                  width, height, sha256, version, updated_by, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
             ON CONFLICT (slot_key) DO UPDATE SET
                 file_name = EXCLUDED.file_name,
                 content_type = EXCLUDED.content_type,
                 byte_size = EXCLUDED.byte_size,
                 width = EXCLUDED.width,
                 height = EXCLUDED.height,
                 sha256 = EXCLUDED.sha256,
                 version = EXCLUDED.version,
                 updated_by = EXCLUDED.updated_by,
                 updated_at = NOW()`,
            [slotKey, fileName, sniffed.contentType, buffer.length,
             sniffed.width, sniffed.height, sha256, version, updatedBy]);
    } catch (error) {
        if (isMissingTable(error)) {
            throw new BrandingError("BRANDING_NOT_MIGRATED", 503,
                "Migration 080_branding has not been applied yet.");
        }
        throw error;
    }
    return {
        slot: slotKey, version, fileName,
        contentType: sniffed.contentType, byteSize: buffer.length,
        width: sniffed.width, height: sniffed.height, sha256,
        url: `/api/branding/assets/${slotKey}?v=${version}`
    };
}

/** Reset one slot to its shipped default (or text, for logo). */
export async function deleteBrandingOverride(slotKey, {
    db = pool, dataDir = resolveBrandingDataDir()
} = {}) {
    requireSlot(slotKey);
    let removed;
    try {
        removed = await db.query(
            `DELETE FROM branding_asset_overrides
              WHERE slot_key = $1
              RETURNING file_name`,
            [slotKey]);
    } catch (error) {
        if (isMissingTable(error)) {
            throw new BrandingError("BRANDING_NOT_MIGRATED", 503,
                "Migration 080_branding has not been applied yet.");
        }
        throw error;
    }
    const existed = removed.rows.length > 0;
    if (existed) {
        await fs.promises.unlink(
            overrideFilePath(dataDir, removed.rows[0].file_name))
            .catch(() => {});
    }
    const version = existed ? await bumpVersion(db) : null;
    return { slot: slotKey, reset: existed, version };
}

/**
 * The stored bytes for one overridden slot, or null when the
 * slot has no override (or its file is gone - the caller then
 * answers 404 and screens fall back to the default URL they
 * already hold from a previous payload; a fresh payload after a
 * reset points at the default again).
 */
export async function readBrandingOverride(slotKey, {
    db = pool, dataDir = resolveBrandingDataDir()
} = {}) {
    if (!isBrandingSlotKey(slotKey)) return null;
    let rows;
    try {
        ({ rows } = await db.query(
            `SELECT file_name, content_type, sha256, version
               FROM branding_asset_overrides WHERE slot_key = $1`,
            [slotKey]));
    } catch (error) {
        if (isMissingTable(error)) return null;
        throw error;
    }
    if (!rows.length) return null;
    const row = rows[0];
    try {
        const bytes = await fs.promises.readFile(
            overrideFilePath(dataDir, row.file_name));
        return {
            bytes,
            contentType: row.content_type,
            sha256: row.sha256,
            version: Number(row.version)
        };
    } catch {
        return null;
    }
}

/**
 * Save theme colours. Input is a partial map token -> hex, with
 * null meaning "reset this token to its default". Unknown tokens
 * and non-hex values reject the WHOLE save (no half-applied
 * palette) with the offending key named.
 */
export async function putBrandingColours(colours, {
    db = pool, updatedBy = null
} = {}) {
    if (!colours || typeof colours !== "object" ||
        Array.isArray(colours)) {
        throw new BrandingError("INVALID_COLOURS", 400,
            "Expected an object of token -> hex colour.");
    }
    const entries = Object.entries(colours);
    if (entries.length === 0) {
        throw new BrandingError("INVALID_COLOURS", 400,
            "No colours were supplied.");
    }
    const normalised = entries.map(([key, value]) => {
        if (!THEME_TOKEN_BY_KEY[key]) {
            throw new BrandingError("UNKNOWN_TOKEN", 400,
                `No theme token named "${String(key).slice(0, 64)}". ` +
                `Allowed: ${THEME_TOKENS.map((t) => t.key).join(", ")}.`);
        }
        if (value === null) return [key, null];
        const hex = normaliseHexColour(value);
        if (!hex) {
            throw new BrandingError("INVALID_COLOUR", 400,
                `"${String(value).slice(0, 64)}" is not a hex colour ` +
                `for token "${key}" (use #RGB or #RRGGBB).`);
        }
        return [key, hex];
    });

    try {
        for (const [key, hex] of normalised) {
            if (hex === null) {
                await db.query(
                    `DELETE FROM branding_theme WHERE token_key = $1`,
                    [key]);
            } else {
                await db.query(
                    `INSERT INTO branding_theme
                         (token_key, colour, updated_by, updated_at)
                     VALUES ($1, $2, $3, NOW())
                     ON CONFLICT (token_key) DO UPDATE SET
                         colour = EXCLUDED.colour,
                         updated_by = EXCLUDED.updated_by,
                         updated_at = NOW()`,
                    [key, hex, updatedBy]);
            }
        }
    } catch (error) {
        if (isMissingTable(error)) {
            throw new BrandingError("BRANDING_NOT_MIGRATED", 503,
                "Migration 080_branding has not been applied yet.");
        }
        throw error;
    }
    const version = await bumpVersion(db);
    return { version, colours: Object.fromEntries(normalised) };
}

export default {
    getBranding,
    putBrandingOverride,
    deleteBrandingOverride,
    readBrandingOverride,
    putBrandingColours,
    sniffBrandingImage,
    resolveBrandingDataDir
};

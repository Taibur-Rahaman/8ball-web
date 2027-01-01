import crypto from "crypto";
import express from "express";

import pool from "../config/database.js";
import authenticate from "../middleware/authenticate.js";
import {
    requirePlatformAdmin,
    isPlatformAdmin
} from "../auth/PlatformAdminAuthority.js";
import { requireAdminTwoFactor } from "../services/AdminTwoFactorService.js";
import {
    BrandingError,
    BRANDING_MAX_BYTES,
    getBranding,
    putBrandingOverride,
    deleteBrandingOverride,
    readBrandingOverride,
    putBrandingColours,
    resolveBrandingDataDir
} from "../services/BrandingService.js";

// ============================================================
// BRANDING ROUTES - Step 214B
// ============================================================
//
//   GET    /api/branding                     public. Every slot
//          resolved to its effective URL, every theme token to
//          its effective colour, plus the branding version.
//          ETag + short cache; the client fetches it once at
//          boot and falls back to shipped defaults on any
//          failure, so this endpoint being down changes nothing.
//   GET    /api/branding/assets/:slot?v=N    public. The admin-
//          uploaded bytes for one slot. The ?v= is the branding
//          version at upload, so the URL is immutable and cached
//          for a year; a replace mints a new version and a new
//          URL. No override -> 404 (screens use the default URL
//          from the payload; there is nothing to serve here).
//   GET    /api/admin/branding               admin. Same payload
//          plus the storage directory, for the panel.
//   POST   /api/admin/branding/slots/:slot   admin. Replace one
//          slot's image. Body is either the raw image bytes
//          (what the panel sends - no multipart dependency, no
//          base64 bloat) or JSON { "dataBase64": "..." }.
//          PNG/JPG/WebP by magic bytes, 5 MB, 4096px; SVG is
//          rejected (scriptable). See BrandingService.
//   DELETE /api/admin/branding/slots/:slot   admin. Reset to
//          the shipped default (text wordmark for logo).
//   PUT    /api/admin/branding/colours       admin. Partial map
//          token -> #hex; null resets a token. Allowlisted
//          tokens only; one bad entry rejects the whole save.
//
// Admin routes sit behind the same authenticate +
// PLATFORM_ADMIN gate as the rest of /api/admin (allowlist
// recovery included, via isPlatformAdmin).
//
// ---- MOUNTING (server.js) ----
// Both routers mount BEFORE the global express.json(): its
// default 100 kB limit would 413 a base64 image long before the
// route saw it. The upload route therefore carries its own
// parsers, and they run AFTER the auth gate inside the admin
// router, so an unauthenticated caller never gets an 8 MB body
// parsed. GETs are unaffected by the early mount.

function sendError(res, error, context) {
    if (error instanceof BrandingError) {
        return res.status(error.status).json({
            success: false,
            error: error.code,
            ...(error.detail ? { detail: error.detail } : {})
        });
    }
    // Body-parser refusals (entity.too.large / parse failures)
    // carry a status and a type; surface them as client errors
    // with a stable code instead of a 500.
    if (error && error.type === "entity.too.large") {
        return res.status(413).json({
            success: false,
            error: "IMAGE_TOO_LARGE",
            detail: `Images are capped at ${BRANDING_MAX_BYTES} bytes (5 MB).`
        });
    }
    if (error && error.type === "entity.parse.failed") {
        return res.status(400).json({
            success: false, error: "INVALID_JSON"
        });
    }
    console.error(`[branding] ${context}:`, error);
    return res.status(500).json({
        success: false, error: "BRANDING_FAILED"
    });
}

function brandingEtag(payload) {
    const digest = crypto.createHash("sha256")
        .update(JSON.stringify(payload)).digest("hex").slice(0, 16);
    return `"branding-${payload.version}-${digest}"`;
}

export function createBrandingRouter({ db = pool, dataDir } = {}) {
    const router = express.Router();
    const dir = dataDir || resolveBrandingDataDir();

    router.get("/", async (req, res) => {
        try {
            const payload = await getBranding({ db });
            const etag = brandingEtag(payload);
            res.set("ETag", etag);
            // Short cache: an admin change should reach players
            // within a minute, and the ETag makes revalidation
            // a 304. stale-while-revalidate keeps boot fast.
            res.set("Cache-Control",
                "public, max-age=60, stale-while-revalidate=300");
            if (req.get("if-none-match") === etag) {
                return res.status(304).end();
            }
            return res.json({ success: true, ...payload });
        } catch (error) {
            return sendError(res, error, "GET /api/branding");
        }
    });

    router.get("/assets/:slot", async (req, res) => {
        try {
            const stored = await readBrandingOverride(req.params.slot, {
                db, dataDir: dir
            });
            if (!stored) {
                return res.status(404).json({
                    success: false, error: "NO_OVERRIDE"
                });
            }
            const etag = `"${stored.sha256}"`;
            res.set("ETag", etag);
            res.set("Content-Type", stored.contentType);
            res.set("X-Content-Type-Options", "nosniff");
            res.set("Content-Disposition", "inline");
            // Versioned URL = immutable bytes. An unversioned
            // request (hand-typed) revalidates instead, so it
            // can never pin a stale image for a year.
            res.set("Cache-Control", req.query.v
                ? "public, max-age=31536000, immutable"
                : "public, max-age=60, must-revalidate");
            if (req.get("if-none-match") === etag) {
                return res.status(304).end();
            }
            return res.send(stored.bytes);
        } catch (error) {
            return sendError(res, error, "GET /api/branding/assets");
        }
    });

    return router;
}

export function createAdminBrandingRouter({ db = pool, dataDir } = {}) {
    const router = express.Router();
    const dir = dataDir || resolveBrandingDataDir();

    router.use(authenticate, requirePlatformAdmin({
        check: (userId) => isPlatformAdmin(userId, { db })
    }));
    router.use(requireAdminTwoFactor({db}));

    router.get("/", async (req, res) => {
        try {
            const payload = await getBranding({ db });
            res.set("Cache-Control", "no-store");
            return res.json({
                success: true, ...payload, storageDir: dir
            });
        } catch (error) {
            return sendError(res, error, "GET /api/admin/branding");
        }
    });

    // Parsers scoped to this route, after the auth gate above.
    // JSON first (base64 form; 8 MB admits a 5 MB image encoded),
    // then raw bytes for any other content type. A JSON body
    // that is not { dataBase64 } falls through to the handler's
    // EMPTY_UPLOAD, never to a stored file.
    const jsonBody = express.json({ limit: "8mb" });
    const rawBody = express.raw({
        type: () => true,
        limit: BRANDING_MAX_BYTES + 1024
    });
    const parseUpload = (req, res, next) => {
        const type = String(req.get("content-type") || "");
        const parser = type.includes("application/json")
            ? jsonBody : rawBody;
        parser(req, res, (error) => {
            if (error) return sendError(res, error, "upload parse");
            return next();
        });
    };

    router.post("/slots/:slot", parseUpload, async (req, res) => {
        try {
            let buffer = null;
            if (Buffer.isBuffer(req.body)) {
                buffer = req.body;
            } else if (req.body &&
                typeof req.body.dataBase64 === "string") {
                // Tolerate a data: URL prefix; Buffer.from with
                // base64 silently skips junk, so strip the known
                // prefix and let the sniffer judge the bytes.
                const encoded = req.body.dataBase64
                    .replace(/^data:[^;]+;base64,/, "");
                buffer = Buffer.from(encoded, "base64");
            }
            const result = await putBrandingOverride(
                req.params.slot, buffer, {
                    db, dataDir: dir, updatedBy: req.userId
                });
            return res.json({ success: true, ...result });
        } catch (error) {
            return sendError(res, error, "POST branding slot");
        }
    });

    router.delete("/slots/:slot", async (req, res) => {
        try {
            const result = await deleteBrandingOverride(
                req.params.slot, { db, dataDir: dir });
            return res.json({ success: true, ...result });
        } catch (error) {
            return sendError(res, error, "DELETE branding slot");
        }
    });

    router.put("/colours", express.json({ limit: "16kb" }),
        async (req, res) => {
            try {
                const colours = req.body && req.body.colours
                    ? req.body.colours : req.body;
                const result = await putBrandingColours(colours, {
                    db, updatedBy: req.userId
                });
                const payload = await getBranding({ db });
                return res.json({
                    success: true, ...result, colours: payload.colours
                });
            } catch (error) {
                return sendError(res, error, "PUT branding colours");
            }
        });

    return router;
}

export default createBrandingRouter;

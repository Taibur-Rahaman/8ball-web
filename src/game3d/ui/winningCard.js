// ============================================================
// WINNING CARD + SHARE (client changes 14 Dec §6, 2026-12-15)
// ============================================================
//
// The picture a winner shares after a settled match: winner
// avatar + own FULL name, level, featured badge when the
// payload carries one (§3/§4 - degrades gracefully without),
// opponent ALWAYS masked Rah### (decision 12 - the loser never
// gets exposed on someone else's social post), score/balls
// when the payload carries them, amount won (the credited
// winnerPayout, labelled AMOUNT WON - never the pot, which
// would overstate it by the platform fee; hide-amount toggle
// per share, default SHOWN - flagged default), venue + date,
// best-shot still when one is referenced, 8BALLX branding and
// the sharer's affiliate invite link (§7 - the card is the
// invite funnel).
//
// Rendered client-side on a canvas to PNG: no server image
// infra, works offline of any CDN. The card is a picture of a
// result the server already settled, not proof of one.
//
// NO balance, NO wallet data, ever: the model builder reads
// only the named result fields below, so a payload that also
// carries totalWinningsUnits / balances cannot leak them onto
// the card.
//
// Share paths: Web Share API with the PNG file where the OS
// offers it; fallbacks download PNG, copy invite link, and
// WhatsApp / Facebook sharer URLs (flagged defaults for this
// market). Posting to Global Chat is a separate server call
// (ChatClient.postWinningCard) - the server re-derives winner,
// opponent (masked server-side) and amount from its own rows;
// nothing on this card is trusted there.

import { formatUsdt } from "../../shared/money.js";
import { maskUsername } from "../../../shared/identity/maskUsername.js";
import { AVATARS, isAvatar } from "./avatars.js";
import {
    partnerBadgeLabel
} from "../../../shared/identity/partnerBadge.js";
import { resolveBadge }
    from "../../../shared/badges/badgeCatalogue.js";

export const WINNING_CARD_WIDTH = 1080;
export const WINNING_CARD_HEIGHT = 1350;

const str = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
const num = (v) => (Number.isFinite(v) ? v : null);

/** Featured badge label from wherever §3/§4 puts it, or null. */
function featuredBadgeOf(payload, winner) {
    const candidates = [
        payload.featuredBadge,
        winner && winner.featuredBadge,
        winner && Array.isArray(winner.featuredBadges)
            ? winner.featuredBadges[0] : null,
        winner && Array.isArray(winner.badges) ? winner.badges[0] : null
    ];
    for (const c of candidates) {
        if (typeof c === "string" && c.trim()) {
            // Producers send the badge ID (the shape every
            // other featuredBadge payload uses); the card
            // prints the catalogue name, never the raw id.
            // A string the catalogue does not know is a
            // label already and prints as it came.
            const badge = resolveBadge(c.trim());
            return (badge ? badge.name : c.trim()).slice(0, 40);
        }
        if (c && typeof c === "object") {
            const label = str(c.name) || str(c.label) || str(c.id);
            if (label) {
                return label.slice(0, 40);
            }
        }
    }
    return null;
}

/**
 * The card model, from a settled pool:gameOver payload the
 * viewer WON. Pure and DOM-free so the suite can assert the
 * privacy rules directly: opponent masked here (never trust a
 * pre-masked field), amount omitted when hidden, and no other
 * payload field can reach the card.
 *
 * @param {object} payload - settled gameOver payload
 * @param {object} [opts]
 * @param {boolean} [opts.hideAmount] - default false (shown)
 * @param {string} [opts.inviteLink] - affiliate invite URL
 * @param {string} [opts.venue] - table/venue label if known
 * @param {Date} [opts.date] - defaults to payload date / now
 * @returns {object|null} null when there is no winner to card
 */
export function buildWinningCardModel(payload, opts = {}) {
    if (!payload || !payload.matchId || !payload.winnerId ||
        payload.settled !== true) {
        return null;
    }
    const progression = payload.progression || {};
    const winner = progression.winner || {};
    const loser = progression.loser || {};

    const winnerName = opts.hideName === true
        ? "Winner"
        : (str(winner.username) || "Winner");
    const opponentMasked =
        maskUsername(str(loser.username) || "") || "Opponent";

    const score = num(payload.score) ??
        num(payload.ballsPotted) ??
        num(winner.ballsPotted);
    const opponentScore = num(payload.opponentScore) ??
        num(loser.ballsPotted);

    const amountUnits = opts.hideAmount === true
        ? null
        : num(payload.winnerPayout);

    const when = opts.date instanceof Date ? opts.date
        : payload.finishedAt ? new Date(payload.finishedAt)
        : new Date();

    return Object.freeze({
        matchId: payload.matchId,
        winnerName,
        avatarId: isAvatar(winner.avatar) ? winner.avatar : null,
        level: num(winner.level),
        featuredBadge: featuredBadgeOf(payload, winner),
        // Partner mark (plan §8, Wave 4): the winner's own
        // accountType/partnerBadge from the settled payload
        // (progression winner carries both). Null - and no
        // chip on the card - while nobody is marked.
        partnerBadge: partnerBadgeLabel(winner) ||
            partnerBadgeLabel(payload),
        opponentMasked,
        score,
        opponentScore,
        amountUnits,
        amountText: amountUnits !== null && amountUnits > 0
            ? formatUsdt(amountUnits, { group: true })
            : null,
        venue: str(opts.venue) || str(payload.venue) ||
            str(payload.tableName) || null,
        dateText: Number.isNaN(when.getTime()) ? null
            : when.toLocaleDateString("en-GB", {
                day: "numeric", month: "short", year: "numeric"
            }),
        bestShotImageUrl: str(payload.bestShotImageUrl) ||
            str(payload.bestShotFrameUrl) || null,
        inviteLink: str(opts.inviteLink) || null,
        brand: "8BALLX"
    });
}

/** The text lines the card draws, in order (test surface). */
export function winningCardLines(model) {
    if (!model) {
        return [];
    }
    const lines = ["WINNER", model.winnerName];
    if (model.level !== null) {
        lines.push(`LEVEL ${model.level}`);
    }
    if (model.featuredBadge) {
        lines.push(model.featuredBadge);
    }
    if (model.partnerBadge) {
        lines.push(model.partnerBadge);
    }
    lines.push(`vs ${model.opponentMasked}`);
    if (model.score !== null) {
        lines.push(model.opponentScore !== null
            ? `${model.score} – ${model.opponentScore} balls`
            : `${model.score} balls potted`);
    }
    if (model.amountText) {
        lines.push("AMOUNT WON", model.amountText);
    }
    const foot = [model.venue, model.dateText].filter(Boolean).join(" · ");
    if (foot) {
        lines.push(foot);
    }
    lines.push(model.brand);
    if (model.inviteLink) {
        lines.push(model.inviteLink);
    }
    return lines;
}

/** Share-sheet / sharer text. Amount only when the card shows it. */
export function winningCardShareText(model) {
    if (!model) {
        return "";
    }
    const won = model.amountText
        ? `I just won ${model.amountText} on 8BALLX!`
        : "I just won a match on 8BALLX!";
    return model.inviteLink ? `${won} Play with me: ${model.inviteLink}`
        : won;
}

export function whatsAppShareUrl(model) {
    return "https://wa.me/?text=" +
        encodeURIComponent(winningCardShareText(model));
}

export function facebookShareUrl(model) {
    const link = (model && model.inviteLink) || "";
    return "https://www.facebook.com/sharer/sharer.php?u=" +
        encodeURIComponent(link) +
        "&quote=" + encodeURIComponent(winningCardShareText(model));
}

function initials(name) {
    return String(name || "?").trim().slice(0, 2).toUpperCase() || "?";
}

/**
 * Step488: fit text by shrinking the FONT, never by
 * fillText's maxWidth (which squashes glyphs horizontally
 * - long names/amounts rendered condensed-to-illegible).
 * Returns the font string at the largest size <= `size`
 * whose measured width fits `maxWidth`. Display lines are
 * italic 800 (typography token; was straight 900, a weight
 * the design never uses), names/numbers straight 800.
 */
export function fitCardFont(ctx, text, {
    style = "normal", weight = 800, size, family, maxWidth
}) {
    const font = (s) =>
        `${style} ${weight} ${Math.round(s)}px ${family}`;
    let fitted = size;
    if (ctx && typeof ctx.measureText === "function") {
        ctx.font = font(fitted);
        const width = ctx.measureText(String(text)).width;
        if (width > maxWidth && width > 0) {
            fitted = Math.max(20, size * maxWidth / width);
        }
    }
    return font(fitted);
}

const CONDENSED = "'Barlow Condensed', sans-serif";
const BODY = "'Barlow', system-ui, sans-serif";

/**
 * Draw the card onto a canvas (1080×1350, portrait share size).
 * `images` may carry pre-loaded {avatar, bestShot} drawables;
 * either missing degrades gracefully (initials disc / no still).
 */
export function renderWinningCard(canvas, model, images = {}) {
    if (!canvas || !model) {
        return false;
    }
    canvas.width = WINNING_CARD_WIDTH;
    canvas.height = WINNING_CARD_HEIGHT;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
        return false;
    }
    const W = WINNING_CARD_WIDTH;
    const H = WINNING_CARD_HEIGHT;

    // Wave 26 B5 prototype share card: near-black ground,
    // lime glow, cut-corner lime frame.
    const grad = typeof ctx.createRadialGradient === "function"
        ? ctx.createRadialGradient(
            W * 0.85, H * 0.12, 60, W * 0.85, H * 0.12, W)
        : ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, "#27391a");
    grad.addColorStop(0.55, "#070a07");
    grad.addColorStop(1, "#070a07");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    const cut = 44, inset = 36;
    ctx.strokeStyle = "#C6FF5A";
    ctx.lineWidth = 6;
    if (typeof ctx.moveTo === "function") {
        ctx.beginPath();
        ctx.moveTo(inset + cut, inset);
        ctx.lineTo(W - inset, inset);
        ctx.lineTo(W - inset, H - inset - cut);
        ctx.lineTo(W - inset - cut, H - inset);
        ctx.lineTo(inset, H - inset);
        ctx.lineTo(inset, inset + cut);
        ctx.closePath();
        ctx.stroke();
    } else {
        ctx.strokeRect(inset, inset, W - inset * 2,
            H - inset * 2);
    }

    ctx.textAlign = "center";
    let y = 170;

    ctx.fillStyle = "#eef1e8";
    ctx.font = fitCardFont(ctx, "8BallX", { style: "italic",
        size: 52, family: CONDENSED, maxWidth: W - 160 });
    ctx.fillText("8BallX", W / 2, y);
    y += 120;

    ctx.fillStyle = "#eef1e8";
    ctx.font = fitCardFont(ctx, "WINNER", { style: "italic",
        size: 130, family: CONDENSED, maxWidth: W - 160 });
    ctx.shadowColor = "#4F7D12";
    ctx.shadowOffsetY = 5;
    ctx.fillText("WINNER", W / 2, y);
    ctx.shadowOffsetY = 0;
    y += 70;

    // Avatar disc: the emblem image, else initials.
    const r = 130;
    const cy = y + r;
    ctx.save();
    ctx.beginPath();
    ctx.arc(W / 2, cy, r, 0, Math.PI * 2);
    ctx.clip();
    if (images.avatar) {
        ctx.drawImage(images.avatar, W / 2 - r, cy - r, r * 2, r * 2);
    } else {
        ctx.fillStyle = "#070a07";
        ctx.fillRect(W / 2 - r, cy - r, r * 2, r * 2);
        ctx.fillStyle = "#C6FF5A";
        ctx.font = fitCardFont(ctx, initials(model.winnerName),
            { size: 110, family: CONDENSED, maxWidth: r * 1.6 });
        ctx.fillText(initials(model.winnerName), W / 2, cy + 40);
    }
    ctx.restore();
    ctx.strokeStyle = "#C6FF5A";
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(W / 2, cy, r, 0, Math.PI * 2);
    ctx.stroke();
    y = cy + r + 90;

    ctx.fillStyle = "#eef1e8";
    ctx.font = fitCardFont(ctx, model.winnerName,
        { size: 84, family: CONDENSED, maxWidth: W - 160 });
    ctx.fillText(model.winnerName, W / 2, y);
    y += 62;

    const sub = [
        model.level !== null ? `LEVEL ${model.level}` : null,
        model.featuredBadge,
        model.partnerBadge
    ].filter(Boolean).join("  ·  ");
    if (sub) {
        ctx.fillStyle = "#F7D250";
        ctx.font = fitCardFont(ctx, sub, { weight: 700,
            size: 42, family: CONDENSED, maxWidth: W - 160 });
        ctx.fillText(sub, W / 2, y);
        y += 70;
    }

    ctx.fillStyle = "rgba(237,239,232,0.8)";
    ctx.font = fitCardFont(ctx, `vs ${model.opponentMasked}`,
        { weight: 600, size: 46, family: BODY, maxWidth: W - 160 });
    ctx.fillText(`vs ${model.opponentMasked}`, W / 2, y);
    y += 64;

    if (model.score !== null) {
        ctx.fillText(model.opponentScore !== null
            ? `${model.score} – ${model.opponentScore} balls`
            : `${model.score} balls potted`, W / 2, y);
        y += 64;
    }

    if (images.bestShot) {
        const bw = W - 240;
        const bh = 300;
        ctx.drawImage(images.bestShot, 120, y, bw, bh);
        y += bh + 40;
    }

    if (model.amountText) {
        ctx.fillStyle = "#a9b2a2";
        ctx.font = "700 38px 'Barlow Condensed', sans-serif";
        ctx.fillText("AMOUNT WON", W / 2, y);
        y += 96;
        ctx.fillStyle = "#F7D250";
        ctx.font = fitCardFont(ctx, model.amountText,
            { size: 110, family: CONDENSED, maxWidth: W - 160 });
        ctx.fillText(model.amountText, W / 2, y);
        y += 70;
    }

    const foot = [model.venue, model.dateText].filter(Boolean).join(" · ");
    if (foot) {
        ctx.fillStyle = "rgba(237,239,232,0.75)";
        ctx.font = fitCardFont(ctx, foot, { weight: 600,
            size: 38, family: BODY, maxWidth: W - 160 });
        ctx.fillText(foot, W / 2, y);
        y += 60;
    }

    if (model.inviteLink) {
        ctx.fillStyle = "#C6FF5A";
        ctx.font = fitCardFont(ctx, model.inviteLink,
            { weight: 600, size: 34, family: BODY,
                maxWidth: W - 160 });
        ctx.fillText(model.inviteLink, W / 2, H - 110);
    }
    return true;
}

function loadImage(src, ImageCtor) {
    return new Promise((resolve) => {
        if (!src || typeof ImageCtor !== "function") {
            resolve(null);
            return;
        }
        const img = new ImageCtor();
        img.crossOrigin = "anonymous";
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = src;
    });
}

/**
 * Render to a PNG Blob in the browser. Avatar emblem comes from
 * the local SVG table (data URI, no network); the best-shot
 * still loads only when the payload referenced one.
 */
export async function winningCardPngBlob(model, {
    doc = typeof document !== "undefined" ? document : null,
    ImageCtor = typeof Image !== "undefined" ? Image : null
} = {}) {
    if (!doc || !model) {
        return null;
    }
    const avatarSrc = model.avatarId && AVATARS[model.avatarId]
        ? "data:image/svg+xml;charset=utf-8," +
            encodeURIComponent(AVATARS[model.avatarId].svg)
        : null;
    const [avatar, bestShot] = await Promise.all([
        loadImage(avatarSrc, ImageCtor),
        loadImage(model.bestShotImageUrl, ImageCtor)
    ]);
    const canvas = doc.createElement("canvas");
    if (!renderWinningCard(canvas, model, { avatar, bestShot })) {
        return null;
    }
    return new Promise((resolve) => {
        if (typeof canvas.toBlob === "function") {
            canvas.toBlob((blob) => resolve(blob || null), "image/png");
        } else {
            resolve(null);
        }
    });
}

/**
 * One-tap share: Web Share API with the PNG file where
 * available, else text+link share, else {ok:false,
 * reason:"UNSUPPORTED"} so the caller shows the fallbacks.
 * A user cancelling the sheet is not an error.
 */
export async function shareWinningCard(model, blob, {
    nav = typeof navigator !== "undefined" ? navigator : null,
    FileCtor = typeof File !== "undefined" ? File : null
} = {}) {
    if (!nav || typeof nav.share !== "function") {
        return { ok: false, reason: "UNSUPPORTED" };
    }
    const text = winningCardShareText(model);
    try {
        if (blob && FileCtor) {
            const file = new FileCtor(
                [blob], "8ballx-winning-card.png", { type: "image/png" });
            if (typeof nav.canShare !== "function" ||
                nav.canShare({ files: [file] })) {
                await nav.share({ title: "8BALLX", text, files: [file] });
                return { ok: true, via: "file" };
            }
        }
        await nav.share({
            title: "8BALLX",
            text,
            url: model.inviteLink || undefined
        });
        return { ok: true, via: "link" };
    } catch (error) {
        if (error && error.name === "AbortError") {
            return { ok: false, reason: "CANCELLED" };
        }
        return { ok: false, reason: "SHARE_FAILED" };
    }
}

/** Download fallback: save the PNG through a temporary anchor. */
export function downloadWinningCard(blob, {
    doc = typeof document !== "undefined" ? document : null,
    urlApi = typeof URL !== "undefined" ? URL : null
} = {}) {
    if (!blob || !doc || !urlApi ||
        typeof urlApi.createObjectURL !== "function") {
        return false;
    }
    const url = urlApi.createObjectURL(blob);
    const a = doc.createElement("a");
    a.href = url;
    a.download = "8ballx-winning-card.png";
    doc.body.appendChild(a);
    a.click();
    a.remove();
    if (typeof urlApi.revokeObjectURL === "function") {
        urlApi.revokeObjectURL(url);
    }
    return true;
}

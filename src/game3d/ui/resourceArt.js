// Step463 cycle31: glossy resource art batch (Sir order).
// Club emblems (6 deterministic variants), empty-state art,
// and drawn glyph icons replacing emoji/text symbols.
// Original SVG only; no server markup, no uploaded-emblem claim.
let seq = 0;
const uid = (p) => `${p}-${++seq}`;

export const CLUB_EMBLEM_VARIANTS = Object.freeze([
    { id: "emerald", from: "#b6f09c", to: "#1d7a3a", accent: "#eaffd8", motif: "ball" },
    { id: "royal", from: "#ffe9a8", to: "#b8860b", accent: "#fff7d6", motif: "crown" },
    { id: "crimson", from: "#ffb3a7", to: "#b42318", accent: "#ffe9e5", motif: "flame" },
    { id: "ocean", from: "#a8e6ff", to: "#1464b4", accent: "#e6f7ff", motif: "wave" },
    { id: "violet", from: "#e3c8ff", to: "#6d3fc0", accent: "#f3eaff", motif: "star" },
    { id: "onyx", from: "#d7dee8", to: "#232a33", accent: "#ffffff", motif: "diamond" }
]);

export function clubEmblemVariant(seed) {
    const s = String(seed ?? "club");
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return CLUB_EMBLEM_VARIANTS[(h >>> 0) % CLUB_EMBLEM_VARIANTS.length];
}

function motif(m, accent) {
    switch (m) {
        case "crown": return `<path d="M22 40l4-16 8 8 6-12 6 12 8-8 4 16z" fill="${accent}"/><rect x="22" y="42" width="36" height="5" rx="2" fill="${accent}"/>`;
        case "flame": return `<path d="M40 16c8 12 14 18 14 28a14 14 0 1 1-28 0c0-7 4-11 8-17 1 5 3 7 6 9-1-8 0-14 0-20z" fill="${accent}"/>`;
        case "wave": return `<path d="M18 38c7-8 14-8 22 0s15 8 22 0v10c-7 8-14 8-22 0s-15-8-22 0z" fill="${accent}"/><circle cx="40" cy="26" r="7" fill="${accent}"/>`;
        case "star": return `<path d="m40 16 6 15 16 2-12 10 4 16-14-9-14 9 4-16-12-10 16-2z" fill="${accent}"/>`;
        case "diamond": return `<path d="M28 24h24l8 12-20 24L20 36z" fill="${accent}"/><path d="M20 36h40M28 24l12 12 12-12M40 36v24" stroke="#232a33" stroke-width="2" fill="none" opacity=".35"/>`;
        default: return `<circle cx="40" cy="40" r="17" fill="#10160f"/><circle cx="40" cy="40" r="9" fill="${accent}"/><text x="40" y="45" text-anchor="middle" font-family="Barlow Condensed,sans-serif" font-weight="800" font-size="13" fill="#10160f">8</text>`;
    }
}

export function clubEmblemSvg(seed, variantId) {
    const v = CLUB_EMBLEM_VARIANTS.find(x=>x.id===variantId) || clubEmblemVariant(seed); const g = uid("club");
    return `<svg viewBox="0 0 80 80" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">` +
        `<defs><linearGradient id="${g}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${v.from}"/><stop offset="1" stop-color="${v.to}"/></linearGradient></defs>` +
        `<path d="M40 4l26 8v24c0 20-11 32-26 40C25 68 14 56 14 36V12z" fill="url(#${g})" stroke="rgba(0,0,0,.35)" stroke-width="2"/>` +
        `<path d="M40 10l20 6v20c0 16-8 26-20 33C28 62 20 52 20 36V16z" fill="none" stroke="#ffffff" stroke-opacity=".45" stroke-width="2"/>` +
        `<ellipse cx="30" cy="20" rx="13" ry="6" fill="#ffffff" opacity=".35" transform="rotate(-24 30 20)"/>` +
        motif(v.motif, v.accent) + `</svg>`;
}

export function paintClubEmblem(el, seed) {
    if (!el) return false;
    el.innerHTML = clubEmblemSvg(seed);
    el.dataset && (el.dataset.clubEmblem = clubEmblemVariant(seed).id);
    el.setAttribute?.("aria-hidden", "true");
    return true;
}

export const EMPTY_ART_KINDS = Object.freeze(["friends", "club", "messages", "matches", "notifications", "replays"]);
export function emptyArtSvg(kind = "matches") {
    const k = EMPTY_ART_KINDS.includes(kind) ? kind : "matches"; const g = uid("empty");
    const inner = {
        friends: `<circle cx="34" cy="34" r="10" fill="#eaffd8"/><circle cx="52" cy="34" r="10" fill="#b6f09c"/><path d="M18 62c3-12 12-17 25-17s22 5 25 17z" fill="#eaffd8" opacity=".9"/>`,
        club: motif("ball", "#eaffd8"),
        messages: `<path d="M18 24h44a6 6 0 0 1 6 6v24a6 6 0 0 1-6 6H36l-14 12V60h-4a6 6 0 0 1-6-6V30a6 6 0 0 1 6-6z" fill="#eaffd8"/><circle cx="30" cy="42" r="4" fill="#1d7a3a"/><circle cx="43" cy="42" r="4" fill="#1d7a3a"/><circle cx="56" cy="42" r="4" fill="#1d7a3a"/>`,
        matches: `<path d="M18 66L58 18M62 66L22 18" stroke="#e8c39a" stroke-width="6" stroke-linecap="round"/><circle cx="40" cy="52" r="14" fill="#10160f"/><circle cx="40" cy="52" r="7.5" fill="#fff"/><text x="40" y="56" text-anchor="middle" font-family="Barlow Condensed,sans-serif" font-weight="800" font-size="11" fill="#10160f">8</text>`,
        notifications: `<path d="M40 14a18 18 0 0 1 18 18c0 14 5 18 8 22H14c3-4 8-8 8-22a18 18 0 0 1 18-18z" fill="#ffe9a8"/><circle cx="40" cy="62" r="6" fill="#ffe9a8"/>`,
        replays: `<circle cx="40" cy="40" r="26" fill="none" stroke="#eaffd8" stroke-width="5"/><path d="M34 28l18 12-18 12z" fill="#b6f09c"/>`
    }[k];
    return `<svg viewBox="0 0 80 80" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">` +
        `<defs><radialGradient id="${g}" cx=".35" cy=".25" r="1"><stop offset="0" stop-color="#2e5d33"/><stop offset="1" stop-color="#0b120c"/></radialGradient></defs>` +
        `<circle cx="40" cy="40" r="37" fill="url(#${g})" stroke="rgba(198,255,90,.45)" stroke-width="2"/>` +
        `<ellipse cx="28" cy="18" rx="16" ry="7" fill="#ffffff" opacity=".22" transform="rotate(-24 28 18)"/>` +
        inner + `</svg>`;
}
export function paintEmptyArt(el, kind) {
    if (!el) return false;
    el.innerHTML = emptyArtSvg(kind);
    el.dataset && (el.dataset.emptyArt = EMPTY_ART_KINDS.includes(kind) ? kind : "matches");
    el.setAttribute?.("aria-hidden", "true");
    return true;
}
export function emptyArtEl(doc, kind, sizePx = 64) {
    if (!doc?.createElement) return null;
    const s = doc.createElement("span");
    s.className = "p3d-empty-art";
    if (s.style) { s.style.display = "inline-flex"; s.style.width = `${sizePx}px`; s.style.height = `${sizePx}px`; s.style.flex = "none"; }
    paintEmptyArt(s, kind);
    return s;
}

const KNOWN_LABELS = Object.freeze({
    classic: "Arena Classic", "royal-gold": "Royal Gold",
    neon: "Neon Pulse", "streak-7": "Seven Day",
    "streak-30": "Thirty Day", "league-medal": "League Medal",
    "royal-gold-board": "Royal Gold"
});
/** Raw ids never reach the screen: "royal-gold" -> "Royal Gold". */
export function humanIdLabel(id, fallback = "Item") {
    if (typeof id !== "string" || !id.trim()) return fallback;
    if (KNOWN_LABELS[id]) return KNOWN_LABELS[id];
    return id.split(/[-_]+/).filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(" ") || fallback;
}
const TAB_ICONS = Object.freeze({
    cues: "cue", cue: "cue", skins: "layers", skin: "layers",
    badges: "badge", badge: "badge", avatars: "avatar",
    avatar: "avatar", friends: "users", requests: "mail",
    find: "search", recent: "clock", world: "chat",
    club: "shield", clubs: "shield", messages: "chat",
    challenges: "target", challenge: "target",
    weekly: "trophy", "this week": "trophy",
    "all time": "trophy", league: "trophy", all: "list",
    system: "shield", demo: "gift", deposit: "shield",
    withdraw: "shield", global: "chat", members: "users",
    leaderboard: "trophy", "shot coach": "target",
    ranks: "trophy", rewards: "gift", daily: "gift",
    drills: "target", coach: "target", cut: "target",
    bank: "target", matches: "list", history: "clock",
    notifications: "mail", wallet: "gift", shop: "gift"
});
export function tabIconName(label) {
    if (typeof label !== "string") return null;
    const key = label.trim().toLowerCase()
        .replace(/\s+\d+$/, "");
    return TAB_ICONS[key] || TAB_ICONS[key.split(" ")[0]] || null;
}

const GLYPHS = {
    shield: `<path d="M12 3l7 3v6c0 5-3 8-7 9-4-1-7-4-7-9V6z"/><path d="m9 12 2 2 4-4"/>`,
    mail: `<rect x="3" y="6" width="18" height="12" rx="2"/><path d="m4 7 8 6 8-6"/>`,
    flag: `<path d="M5 21V4"/><path d="M5 5h12l-2.5 3.5L17 12H5"/>`,
    list: `<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="5" cy="6" r="1" fill="currentColor"/><circle cx="5" cy="12" r="1" fill="currentColor"/><circle cx="5" cy="18" r="1" fill="currentColor"/>`,
    chat: `<path d="M4 5h16v11H9l-5 4z"/><circle cx="9" cy="10.5" r="1" fill="currentColor"/><circle cx="12.5" cy="10.5" r="1" fill="currentColor"/><circle cx="16" cy="10.5" r="1" fill="currentColor"/>`,
    star: `<path d="m12 3 2.7 5.8 6.3.7-4.7 4.3 1.3 6.2-5.6-3.2-5.6 3.2 1.3-6.2L3 9.5l6.3-.7z"/>`,
    pause: `<path d="M8 5v14M16 5v14" stroke-width="3"/>`,
    check: `<path d="m4 12.5 5 5L20 6.5"/>`,
    cross: `<path d="M6 6l12 12M18 6L6 18"/>`,
    scale: `<path d="M12 4v16M6 20h12M12 6H5m7 0h7"/><path d="m5 6-2.5 6a3.5 3.5 0 0 0 5 0zM19 6l-2.5 6a3.5 3.5 0 0 0 5 0z"/>`,
    cue: `<path d="M4 20L17 7"/><path d="m15 5 4-1-1 4"/><circle cx="7" cy="17" r="2.4"/>`,
    layers: `<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>`,
    badge: `<circle cx="12" cy="9" r="5.5"/><path d="m8.5 13.5-2 7 5.5-3 5.5 3-2-7"/><path d="m9.5 9 1.8 1.8L15 7"/>`,
    avatar: `<circle cx="12" cy="8" r="4"/><path d="M4.5 20c1.2-4 4-6 7.5-6s6.3 2 7.5 6"/>`,
    users: `<circle cx="9" cy="8.5" r="3.5"/><path d="M2.5 19c.8-3.6 3.2-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><circle cx="17" cy="9.5" r="2.8"/><path d="M16.5 13.7c2.6.2 4.3 1.9 5 4.8"/>`,
    search: `<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/>`,
    clock: `<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>`,
    trophy: `<path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 5H4a3 3 0 0 0 3.5 4M17 5h3a3 3 0 0 1-3.5 4M12 14v3M8.5 20h7M10 17h4l.7 3H9.3z"/>`,
    gift: `<rect x="4" y="10" width="16" height="10" rx="1.5"/><path d="M12 10v10M4 14h16"/><path d="M12 10a3 3 0 1 1 3-3c0 2-3 3-3 3zm0 0a3 3 0 1 0-3-3c0 2 3 3 3 3z"/>`,
    target: `<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>`
};
export function glyphIconSvg(name, size = 20) {
    const art = GLYPHS[name] || GLYPHS.shield;
    return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${art}</svg>`;
}
export function paintGlyphIcon(el, name, size = 20) {
    if (!el) return false;
    el.innerHTML = glyphIconSvg(name, size);
    el.dataset && (el.dataset.glyphIcon = name);
    el.setAttribute?.("aria-hidden", "true");
    return true;
}

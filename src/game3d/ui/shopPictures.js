// The Shop's pictures.
//
// Every item in the Shop has a picture slot with a fixed name, for example "effect-shot-trail".
// To give a slot its picture, save the file in the folder next to this one:
//
//     shop-pictures/effect-shot-trail.webp        (.png and .jpg work too)
//
// and build. Nothing else has to change. Until a slot has its own file, the Shop shows the
// picture the game already has for that item, and if there is none, a quiet placeholder.

let files = {};

try {
    files = import.meta.glob("./shop-pictures/*.{webp,png,jpg}", {
        eager: true,
        query: "?url",
        import: "default"
    });
} catch {
    // Plain Node, as in the unit tests: no files, so every slot falls back.
}

const ready = new Map(
    Object.entries(files).map(([path, url]) => [
        path.split("/").pop().replace(/\.\w+$/, ""),
        url
    ])
);

/** The address of the picture made for this slot, or null while there is none. */
export function pictureUrl(slot) {

    return ready.get(slot) || null;

}

/**
 * Effects are not in the game yet: the server does not know them, so they have no price and
 * cannot be bought or used. These four are the places kept for them. Change names here.
 */
export const EFFECTS = Object.freeze([
    { id: "shot-trail", name: "Shot Trail", line: "Follows your cue ball" },
    { id: "pocket-glow", name: "Pocket Glow", line: "When your ball drops" },
    { id: "break-burst", name: "Break Burst", line: "When you break" },
    { id: "win-shower", name: "Win Shower", line: "When you win" }
].map((effect) => Object.freeze({ ...effect, slot: `effect-${effect.id}` })));

const LINES = Object.freeze({
    "effect-shot-trail":
        `<circle cx="17.2" cy="8" r="3.6"/><path d="M13.6 9.8 4 16.4M14.4 12 7.2 18.4M12.6 6.8 5.4 11"/>`,
    "effect-pocket-glow":
        `<circle cx="12" cy="13" r="4.2"/><path d="M12 5.4V2.8M6.6 7.6 4.8 5.8M17.4 7.6l1.8-1.8M4.4 13H1.8M22.2 13h-2.6"/><path d="M7.4 19.4a8.4 8.4 0 0 0 9.2 0"/>`,
    "effect-break-burst":
        `<path d="M12 2.6l2 5.2 5.2-2-2 5.2 5.2 1.9-5.2 2 2 5.1-5.2-1.9-2 5.2-2-5.2-5.2 1.9 2-5.1-5.2-2 5.2-1.9-2-5.2 5.2 2z"/>`,
    "effect-win-shower":
        `<path d="M8 3.6h8v4.6a4 4 0 0 1-8 0zM8 5H5.2a2.8 2.8 0 0 0 2.9 3.1M16 5h2.8a2.8 2.8 0 0 1-2.9 3.1M12 12.2v3M9.4 15.4h5.2"/><path d="M4.4 13.2v1.6M6.6 18.2v1.6M12 18.8v1.8M17.4 18.2v1.6M19.6 13.2v1.6"/>`,
    ball: `<circle cx="12" cy="12" r="8.6"/><circle cx="12" cy="10.4" r="3.6"/><path d="M12 9.2v2.4"/>`,
    cue: `<path d="M4.4 19.6 19.4 4.6"/><path d="M4.4 19.6l5-5" stroke-width="3"/><circle cx="16.8" cy="16.8" r="2.8"/>`,
    badge: `<path d="M12 3l7 2.6v5.6c0 5-3 8-7 9.8-4-1.8-7-4.8-7-9.8V5.6z"/><path d="m9 11.8 2.1 2.1L15.2 9.6"/>`,
    avatar: `<circle cx="12" cy="9" r="3.8"/><path d="M4.8 20c.9-4 3.8-6 7.2-6s6.3 2 7.2 6"/>`
});

/** A quiet line drawing in a dashed ring: "a picture belongs here". */
export function placeholder(doc, slot, kind) {

    const holder = doc.createElement("span");

    holder.className = "shopx-hole";
    holder.setAttribute("aria-hidden", "true");
    holder.innerHTML =
        `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" ` +
        `stroke-linecap="round" stroke-linejoin="round">${LINES[slot] || LINES[kind] || LINES.ball}</svg>`;

    return holder;

}

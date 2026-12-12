// ============================================================
// LOADING PLACEHOLDERS (2026-12-08)
// ============================================================
//
// While a page waits for the server it used to show the word
// "Loading…" on an empty card. It now shows grey bars in the shape
// of what is coming, which reads as "nearly there" rather than
// "nothing here". The word is still in the page for screen readers
// (and for anything that reads the text), just not painted.
//
// The bars' look is in arenaTheme.js (.p3d-skel).

/**
 * @param {Document} doc
 * @param {object} [options]
 * @param {number} [options.rows] - how many bars
 * @param {string} [options.label] - what a screen reader hears
 * @returns {HTMLElement}
 */
export function buildSkeleton(doc, options = {}) {

    const { rows = 3, label = "Loading…" } = options;

    const box = doc.createElement("div");

    box.className = "p3d-skel";
    box.setAttribute?.("role", "status");
    box.setAttribute?.("aria-busy", "true");

    const words = doc.createElement("span");

    words.className = "p3d-skel__label";
    words.textContent = label;

    box.appendChild(words);

    const count = Math.max(1, Math.min(8, Math.floor(rows) || 1));

    for (let i = 0; i < count; i += 1) {

        const bar = doc.createElement("div");

        bar.className = "p3d-skel__bar" +
            (i % 3 === 2 ? " p3d-skel__bar--short" : "");
        bar.setAttribute?.("aria-hidden", "true");

        box.appendChild(bar);

    }

    return box;

}

export default buildSkeleton;

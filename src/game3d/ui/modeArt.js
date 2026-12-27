// ============================================================
// A DRAWING FOR EACH MATCH MODE (2026-12-08)
// ============================================================
//
// The lobby's four mode cards were identical dark boxes with a
// number on them. Each now carries a small drawing of what the
// mode is: two balls facing each other for a 1v1, and for a
// knockout a rack with as many balls as the mode has players (it
// was a bracket diagram until the owner asked for pool, not charts).
//
// Built from the player count alone - numbers in, SVG out. No text
// from a player or the server is ever part of the markup, and the
// drawings are plain shapes of our own.

/** A 1v1: the cue ball and the eight, facing each other. */
function duelArt() {

    return '<svg viewBox="0 0 132 64" xmlns="http://www.w3.org/2000/svg" fill="none">' +
        '<ellipse cx="34" cy="56" rx="20" ry="4" fill="#000" opacity="0.45"/>' +
        '<ellipse cx="98" cy="56" rx="20" ry="4" fill="#000" opacity="0.45"/>' +
        '<circle cx="34" cy="32" r="22" fill="#f6f2e6"/>' +
        '<circle cx="34" cy="32" r="3.6" fill="#d43a3a"/>' +
        '<ellipse cx="25" cy="20" rx="7" ry="3.6" fill="#fff" opacity="0.8" transform="rotate(-30 25 20)"/>' +
        '<circle cx="98" cy="32" r="22" fill="#111"/>' +
        '<circle cx="98" cy="32" r="10" fill="#f6f2e6"/>' +
        '<text x="98" y="37.5" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="800" font-size="15" fill="#111">8</text>' +
        '<ellipse cx="89" cy="20" rx="7" ry="3.6" fill="#fff" opacity="0.35" transform="rotate(-30 89 20)"/>' +
        '<text x="66" y="38" text-anchor="middle" font-family="Barlow Condensed,sans-serif" font-weight="800" font-style="italic" font-size="15" fill="currentColor">VS</text>' +
        "</svg>";

}

/** The fifteen object balls' colours, by number (our own flat palette). */
const BALL = [null, "#f2c21a", "#2456c4", "#d5303a", "#6a34a8", "#ef7d1a", "#1f8d4c", "#8a2f2a",
    "#111111", "#f2c21a", "#2456c4", "#d5303a", "#6a34a8", "#ef7d1a", "#1f8d4c", "#8a2f2a"];

/** One ball at (x, y), radius r: a solid, a stripe, the eight or the cue ball (0). */
function ball(n, x, y, r) {

    const f = (v) => Math.round(v * 10) / 10;
    const shade = `<ellipse cx="${f(x + r * 0.15)}" cy="${f(y + r * 0.95)}" rx="${f(r * 0.9)}" ry="${f(r * 0.28)}" fill="#000" opacity="0.4"/>`;
    const shine = `<ellipse cx="${f(x - r * 0.36)}" cy="${f(y - r * 0.42)}" rx="${f(r * 0.34)}" ry="${f(r * 0.18)}" fill="#fff" opacity="${n === 8 ? 0.4 : 0.75}" transform="rotate(-30 ${f(x - r * 0.36)} ${f(y - r * 0.42)})"/>`;
    let body;

    if (n === 0) {
        body = `<circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}" fill="#f6f2e6"/>` +
            `<circle cx="${f(x)}" cy="${f(y)}" r="${f(r * 0.18)}" fill="#d43a3a"/>`;
    } else if (n === 8) {
        body = `<circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}" fill="#111"/>` +
            `<circle cx="${f(x)}" cy="${f(y)}" r="${f(r * 0.5)}" fill="#f6f2e6"/>` +
            (r >= 7
                ? `<text x="${f(x)}" y="${f(y + r * 0.3)}" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="800" font-size="${f(r * 0.8)}" fill="#111">8</text>`
                : "");
    } else if (n > 8) {
        // a stripe: a white ball with a band of colour across it
        body = `<circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}" fill="#f6f2e6"/>` +
            `<ellipse cx="${f(x)}" cy="${f(y)}" rx="${f(r * 0.98)}" ry="${f(r * 0.5)}" fill="${BALL[n]}"/>`;
    } else {
        body = `<circle cx="${f(x)}" cy="${f(y)}" r="${f(r)}" fill="${BALL[n]}"/>`;
    }

    return `<g data-ball="${n}">${shade}${body}${shine}</g>`;

}

/**
 * ---- A BALL FOR EVERY PLAYER (2026-12-08) ----
 *
 * The owner asked for the 4x, 8x and 16x cards to carry "iconic
 * 8-ball pool" drawings in place of the bracket diagrams. Each card
 * now shows a rack with exactly as many balls as the knockout has
 * players, the eight in the middle of it:
 *
 *    4   a diamond of four
 *    8   a diamond of eight
 *   16   the full rack of fifteen, and the cue ball lined up on it
 *
 * So the picture still says the one thing the bracket said - how
 * many play - in the game's own objects. Our own shapes and colours,
 * numbers in and SVG out; nothing from a player or the server is in
 * the markup.
 */
function rackArt(size) {

    // columns of balls, left to right, as counts; and which number sits where
    const plan = {
        4: { cols: [1, 2, 1], r: 12.5, order: [1, 8, 11, 3] },
        8: { cols: [1, 2, 3, 2], r: 9.6, order: [1, 10, 2, 13, 8, 4, 6, 15] },
        16: { cols: [1, 2, 3, 4, 5], r: 5.9, order: [1, 9, 2, 3, 8, 10, 11, 7, 14, 4, 5, 13, 15, 6, 12] }
    }[size];

    const { cols, r, order } = plan;
    const step = r * 2 * 0.88;          // column to column
    const width = step * (cols.length - 1) + 2 * r;
    const cue = size === 16;
    const gap = cue ? r * 3.2 : 0;      // room for the cue ball in front of the rack
    const left = (132 - (width + gap)) / 2 + gap;
    const balls = [];
    let k = 0;
    let eight = "";

    cols.forEach((count, c) => {
        const x = left + r + c * step;
        for (let i = 0; i < count; i += 1) {
            const y = 32 + (i - (count - 1) / 2) * r * 2.02;
            const drawn = ball(order[k], x, y, r);
            // the eight goes on top of its neighbours, drawn last
            if (order[k] === 8) { eight = drawn; } else { balls.push(drawn); }
            k += 1;
        }
    });

    if (eight) {
        balls.push(eight);
    }

    if (cue) {
        // the sixteenth: the cue ball, and the line it will take
        const x = left - gap + r;
        balls.unshift(
            `<path d="M${Math.round(x + r)} 32H${Math.round(left)}" stroke="currentColor" stroke-width="1" stroke-dasharray="2 3" opacity="0.7"/>`);
        balls.push(ball(0, x, 32, r));
    }

    return '<svg viewBox="0 0 132 64" xmlns="http://www.w3.org/2000/svg" fill="none">' +
        '<ellipse cx="66" cy="32" rx="60" ry="27" fill="currentColor" opacity="0.07"/>' +
        balls.join("") + "</svg>";

}

/**
 * The drawing for a mode of `size` players, or "" for a size that
 * is not a 1v1 or a power-of-two knockout up to 16.
 *
 * @param {number} size
 * @returns {string} static SVG markup
 */
export function modeArtSvg(size) {

    if (size === 2) {
        return duelArt();
    }

    if (size === 4 || size === 8 || size === 16) {
        return rackArt(size);
    }

    return "";

}

export default modeArtSvg;

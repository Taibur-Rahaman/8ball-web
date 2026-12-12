// ============================================================
// COINS TO THE PRIZE (2026-12-08)
// ============================================================
//
// The owner asked for money to flow when a player wins: after a
// paid match ends, gold coins rain from the top of the screen and
// fly into the PRIZE figure on the result card, which then glows
// once.
//
// Decoration only. It reads no amount and writes none: the figure
// on the card is still the server's, written by MatchResultView.
// It is started only from the settled card and only for the
// winner of a match that paid something, so coins never appear
// for a result the server has not paid.
//
// Nothing here runs on the server, in a test DOM without
// element.animate, or on a device that asks for reduced motion.

const STYLE_ID = "p3d-coinflow-style";

export const COIN_COUNT = 26;

/** How long the whole shower lasts at most, in ms. */
export const COIN_FLOW_MS = 3000;

const CSS = `
.p3d-coinflow {
    position: fixed; inset: 0; z-index: 60;
    pointer-events: none; overflow: hidden;
}
/* One coin: a box that travels, and inside it a real disc that
 * tumbles - a front, a back and a milled edge five layers thick,
 * turned in 3D, so it thins to its edge and shows its other side
 * as it falls (2026-12-08: "more realistic, like 3D"). Each coin
 * has its own vanishing point so it looks the same anywhere. */
.p3d-coinflow__coin {
    position: absolute; left: 0; top: 0;
    width: 40px; height: 40px; margin: -20px 0 0 -20px;
    perspective: 420px;
    opacity: 0; will-change: transform, opacity;
}
.p3d-coinflow__coin--small { width: 30px; height: 30px; margin: -15px 0 0 -15px; }
.p3d-coinflow__spin {
    position: absolute; inset: 0;
    transform-style: preserve-3d; will-change: transform;
}
.p3d-coinflow__face, .p3d-coinflow__edge {
    position: absolute; inset: 0; border-radius: 50%;
}
.p3d-coinflow__edge {
    background: linear-gradient(90deg, #7A5606 0%, #E2B437 22%, #FFF0A8 48%, #C8951A 70%, #6E4C04 100%);
}
.p3d-coinflow__face {
    backface-visibility: hidden; -webkit-backface-visibility: hidden;
    background:
        radial-gradient(circle at 32% 26%, rgba(255,255,255,0.95) 0%, rgba(255,255,255,0) 26%),
        radial-gradient(circle at 50% 50%, #F9DC6B 0%, #F2C640 46%, #D69E1C 74%, #B27F0C 100%);
    box-shadow:
        inset 0 0 0 2px #FFE993,
        inset 0 0 0 3.5px #A9770B,
        inset 0 0 0 5px rgba(255, 236, 150, 0.85),
        inset 0 -3px 5px rgba(110, 72, 0, 0.55),
        inset 0 3px 4px rgba(255, 255, 255, 0.5);
}
.p3d-coinflow__face::before {
    position: absolute; inset: 0;
    display: flex; align-items: center; justify-content: center;
    font: 800 22px/1 var(--arena-font-display, "Barlow Condensed", system-ui, sans-serif);
    color: #B88711;
    text-shadow: 0 1px 0 rgba(255, 246, 196, 0.95), 0 -1px 0 rgba(96, 62, 0, 0.75);
}
.p3d-coinflow__face--front::before { content: "8"; }
.p3d-coinflow__face--back::before { content: "X"; }
.p3d-coinflow__coin--small .p3d-coinflow__face::before { font-size: 16px; }
.p3d-coinflow__face--back {
    background:
        radial-gradient(circle at 68% 26%, rgba(255,255,255,0.85) 0%, rgba(255,255,255,0) 24%),
        radial-gradient(circle at 50% 50%, #F4D055 0%, #E8B931 48%, #C88F15 76%, #A06F08 100%);
}
`;

/** The edge's layers, back to front, in px along the coin's axis. */
const EDGE_DEPTHS = [-2, -1, 0, 1, 2];

/** How far each face stands from the coin's middle, in px. */
const FACE_DEPTH = 2.6;

function ensureStyle(doc) {

    if (!doc || typeof doc.createElement !== "function" || !doc.head) {
        return;
    }

    if (typeof doc.getElementById === "function" && doc.getElementById(STYLE_ID)) {
        return;
    }

    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    doc.head.appendChild(style);

}

function reducedMotion(win) {

    try {
        return typeof win.matchMedia === "function" &&
            win.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch {
        return false;
    }

}

/**
 * Where each coin starts, when it leaves and how long it flies.
 * Pure, so it can be checked without a screen.
 *
 * @param {number} count
 * @param {number} width - the screen's width in px
 * @param {() => number} [random]
 */
export function planCoins(count, width, random = Math.random) {

    const coins = [];

    for (let i = 0; i < count; i += 1) {
        coins.push({
            // spread over the middle 84% of the screen
            startX: Math.round(width * (0.08 + 0.84 * random())),
            delay: Math.round(i * 45 + random() * 120),
            duration: Math.round(1100 + random() * 500),
            // how far the coin swings sideways on the way down
            sway: Math.round((random() - 0.5) * 120),
            // whole turns, so every coin lands face up
            turns: 2 + Math.floor(random() * 3),
            // which way the coin leans as it tumbles, in degrees
            lean: Math.round((random() - 0.5) * 70),
            small: i % 3 === 2
        });
    }

    return coins;

}

/**
 * Rains coins into `target`, then lets it glow once.
 *
 * @param {object} options
 * @param {Document} options.doc
 * @param {HTMLElement} options.host   - what the coin layer is added to
 * @param {HTMLElement} options.target - where the coins land (the prize)
 * @param {Window} [options.win]
 * @param {() => number} [options.random]
 * @returns {{ coins: number, cancel: () => void }}
 */
export function playCoinFlow(options = {}) {

    const none = { coins: 0, cancel() {} };

    const doc = options.doc || (typeof document !== "undefined" ? document : null);
    const win = options.win || (typeof window !== "undefined" ? window : null);
    const { host, target } = options;

    if (!doc || !win || !host || !target ||
        typeof target.getBoundingClientRect !== "function" ||
        typeof target.animate !== "function" ||
        typeof doc.createElement !== "function" ||
        reducedMotion(win)) {
        return none;
    }

    const rect = target.getBoundingClientRect();

    // not on screen (or not laid out yet): nothing to fly to
    if (!rect || !(rect.width > 0) || !(rect.height > 0)) {
        return none;
    }

    ensureStyle(doc);

    const width = win.innerWidth || rect.right + rect.left;
    const endX = rect.left + rect.width / 2;
    const endY = rect.top + rect.height / 2;

    const layer = doc.createElement("div");
    layer.className = "p3d-coinflow";
    layer.setAttribute("aria-hidden", "true");

    const plan = planCoins(options.count || COIN_COUNT, width, options.random);
    let last = 0;

    for (const coin of plan) {

        const el = doc.createElement("div");
        el.className = "p3d-coinflow__coin" +
            (coin.small ? " p3d-coinflow__coin--small" : "");

        const spin = doc.createElement("div");
        spin.className = "p3d-coinflow__spin";

        for (const z of EDGE_DEPTHS) {
            const edge = doc.createElement("div");
            edge.className = "p3d-coinflow__edge";
            edge.style.transform = `translateZ(${z}px)`;
            spin.appendChild(edge);
        }

        const front = doc.createElement("div");
        front.className = "p3d-coinflow__face p3d-coinflow__face--front";
        front.style.transform = `translateZ(${FACE_DEPTH}px)`;
        spin.appendChild(front);

        const back = doc.createElement("div");
        back.className = "p3d-coinflow__face p3d-coinflow__face--back";
        back.style.transform = `rotateY(180deg) translateZ(${FACE_DEPTH}px)`;
        spin.appendChild(back);

        el.appendChild(spin);

        const midX = (coin.startX + endX) / 2 + coin.sway;
        const midY = endY * 0.52;
        const timing = { duration: coin.duration, delay: coin.delay, fill: "both" };

        // the path: down from the top, across, into the prize
        el.animate([
            { transform: `translate(${coin.startX}px, -40px) scale(1.15)`, opacity: 0, offset: 0 },
            { transform: `translate(${coin.startX}px, 6px) scale(1.15)`, opacity: 1, offset: 0.1 },
            { transform: `translate(${midX}px, ${midY}px) scale(1)`, opacity: 1, offset: 0.58 },
            { transform: `translate(${endX}px, ${endY}px) scale(0.6)`, opacity: 1, offset: 0.94 },
            { transform: `translate(${endX}px, ${endY}px) scale(0.2)`, opacity: 0, offset: 1 }
        ], { ...timing, easing: "cubic-bezier(0.45, 0.05, 0.55, 0.95)" });

        // the tumble: leaning, turning about its own upright axis
        spin.animate([
            { transform: `rotateZ(${coin.lean}deg) rotateX(22deg) rotateY(0deg)` },
            { transform: `rotateZ(${coin.lean}deg) rotateX(22deg) rotateY(${coin.turns * 360}deg)` }
        ], { ...timing, easing: "linear" });

        last = Math.max(last, coin.delay + coin.duration);
        layer.appendChild(el);

    }

    host.appendChild(layer);

    // the prize answers the first coins landing
    target.animate([
        { transform: "scale(1)", filter: "brightness(1)" },
        { transform: "scale(1.07)", filter: "brightness(1.5)" },
        { transform: "scale(1)", filter: "brightness(1)" }
    ], { duration: 520, delay: 1100, iterations: 3, easing: "ease-out" });

    let gone = false;

    const cancel = () => {

        if (gone) {
            return;
        }

        gone = true;

        if (layer.parentNode) {
            layer.parentNode.removeChild(layer);
        }

    };

    // wrapped: a bare setTimeout reference loses its window
    const later = (fn, ms) => win.setTimeout(fn, ms);
    later(cancel, Math.min(COIN_FLOW_MS + 600, last + 200));

    return { coins: plan.length, cancel };

}

export default playCoinFlow;

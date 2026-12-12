// ============================================================
// THE CUE SKINS' COLOURS (2026-12-08)
// ============================================================
//
// One palette per cue skin in the shop. CueSkin.js paints the same
// cue - cap, sleeve, wrap, forearm with four points, joint, shaft,
// ferrule, tip - in whichever palette the player has chosen.
//
// Colours only. A skin changes nothing about the shot, and which
// skins exist, what they cost and who owns them is the server's
// (server/config/cueSkins.js; the ids must match, and
// server/tests/CueShopTest.js checks they do). No import, so both
// the browser and the server's test can read it.

export const DEFAULT_CUE_SKIN = "classic";

const classic = Object.freeze({
    cap: "#0b0b0c",
    // ring work
    ring: "#d9b24a",
    ringLight: "#fff2b8",
    ringShade: "#7a5a14",
    ringGap: "#17120f",
    ringInlay: "#f4f1ea",
    // butt sleeve
    sleeve: "#1a1310",
    sleeveGrain: "#3a2a20",
    diamondEdge: "#d9b24a",
    diamond: "#c6ff5a",
    // wrap
    wrap: "#101112",
    wrapFleck: "#4a4f56",
    wrapStitch: "#8a9099",
    // forearm and points
    forearm: "#e0b574",
    forearmGrain: "#b98a48",
    forearmLight: "#fff0c8",
    pointOuter: "#17120f",
    veneer: "#d9b24a",
    pointMid: "#c6ff5a",
    pointInner: "#17120f",
    // pearl inlays
    pearl: "#f8f6ef",
    pearlTint: "#bfe6ee",
    // joint
    jointLine: "#17120f",
    joint: "#cfd4d6",
    jointLight: "#ffffff",
    jointShade: "#6d7478",
    // shaft, ferrule, tip
    shaft: "#ecd2a0",
    shaftGrain: "#d2ae72",
    shaftLight: "#fff6dc",
    ferrule: "#f6f2e6",
    ferruleShade: "#b9b29c",
    tip: "#3d6fb0",
    tipBase: "#5a3a22"
});

export const CUE_PALETTES = Object.freeze({

    classic,

    // ebony, silver and ice blue
    midnight: Object.freeze({
        ...classic,
        cap: "#07080b",
        ring: "#cfd4d6",
        ringLight: "#ffffff",
        ringShade: "#59616b",
        ringGap: "#0c0e13",
        ringInlay: "#8fd3ff",
        sleeve: "#0f131b",
        sleeveGrain: "#232b3a",
        diamondEdge: "#cfd4d6",
        diamond: "#1c3a5e",
        wrap: "#121826",
        wrapFleck: "#3d4f70",
        wrapStitch: "#7f93b8",
        forearm: "#12151c",
        forearmGrain: "#2a3040",
        forearmLight: "#3a4560",
        pointOuter: "#cfd4d6",
        veneer: "#1c3a5e",
        pointMid: "#8fd3ff",
        pointInner: "#f8f6ef",
        pearlTint: "#9fd0ff",
        jointLine: "#0c0e13",
        shaft: "#efe0bf",
        shaftGrain: "#d3bd90",
        shaftLight: "#fffaf0"
    }),

    // red-stained curly maple with flames of gold and ivory
    crimson: Object.freeze({
        ...classic,
        ringInlay: "#8c1826",
        sleeve: "#6e101b",
        sleeveGrain: "#3f070e",
        diamondEdge: "#d9b24a",
        diamond: "#17120f",
        wrap: "#140d0f",
        wrapFleck: "#6a2c33",
        wrapStitch: "#b0545c",
        forearm: "#9a1a28",
        forearmGrain: "#5c0c15",
        forearmLight: "#e0566a",
        pointOuter: "#17120f",
        veneer: "#d9b24a",
        pointMid: "#f6f2e6",
        pointInner: "#e2752a",
        pearlTint: "#ffd9c2"
    }),

    // teal burl, pearl and aqua, steel rings
    ocean: Object.freeze({
        ...classic,
        cap: "#061720",
        ring: "#cfd4d6",
        ringLight: "#ffffff",
        ringShade: "#59616b",
        ringGap: "#0a1a26",
        ringInlay: "#5fe0d0",
        sleeve: "#0b3442",
        sleeveGrain: "#062029",
        diamondEdge: "#cfd4d6",
        diamond: "#0e5a78",
        wrap: "#0e2233",
        wrapFleck: "#2f6f8f",
        wrapStitch: "#7cc4dc",
        forearm: "#107082",
        forearmGrain: "#094653",
        forearmLight: "#58d4e0",
        pointOuter: "#f8f6ef",
        veneer: "#0a2a3a",
        pointMid: "#5fe0d0",
        pointInner: "#0e5a78",
        pearlTint: "#8ff0e6",
        jointLine: "#0a1a26"
    }),

    // ebony and gold, ivory leather, pearl throughout
    "royal-gold": Object.freeze({
        ...classic,
        cap: "#c79a2e",
        ring: "#f0cf6a",
        ringLight: "#fffbe0",
        ringShade: "#8f6f22",
        ringGap: "#17120f",
        ringInlay: "#f0cf6a",
        sleeve: "#17120f",
        sleeveGrain: "#3a2a20",
        diamondEdge: "#f0cf6a",
        diamond: "#7a1420",
        wrap: "#ece2cb",
        wrapFleck: "#c9b88d",
        wrapStitch: "#a8873a",
        forearm: "#17120f",
        forearmGrain: "#3a2a20",
        forearmLight: "#4a382c",
        pointOuter: "#f0cf6a",
        veneer: "#7a1420",
        pointMid: "#f8f6ef",
        pointInner: "#c79a2e",
        pearlTint: "#ffe9b0",
        joint: "#f0cf6a",
        jointLight: "#fffbe0",
        jointShade: "#8f6f22",
        jointLine: "#5c4410",
        shaft: "#e8cc96",
        shaftGrain: "#c9a660",
        ferrule: "#fbf7ea",
        tip: "#2a2f3a"
    }),

    // carbon fibre, lime and magenta lightning
    neon: Object.freeze({
        ...classic,
        cap: "#c6ff5a",
        ring: "#c6ff5a",
        ringLight: "#f4ffd6",
        ringShade: "#5f8a14",
        ringGap: "#0b0b0c",
        ringInlay: "#ff3df2",
        sleeve: "#0b0b0c",
        sleeveGrain: "#22242a",
        diamondEdge: "#ff3df2",
        diamond: "#1a1c20",
        wrap: "#0d0e10",
        wrapFleck: "#2c3038",
        wrapStitch: "#c6ff5a",
        forearm: "#101114",
        forearmGrain: "#2a2d34",
        forearmLight: "#30343c",
        pointOuter: "#ff3df2",
        veneer: "#0b0b0c",
        pointMid: "#c6ff5a",
        pointInner: "#0b0b0c",
        pearl: "#f4ffd6",
        pearlTint: "#c6ff5a",
        joint: "#c6ff5a",
        jointLight: "#f4ffd6",
        jointShade: "#5f8a14",
        jointLine: "#0b0b0c",
        shaft: "#17191d",
        shaftGrain: "#343944",
        shaftLight: "#3d434f"
    }),

    // ---- EARNED, NEVER SOLD (2026-12-08) ----
    // Three cues that have no price: two for days in a row, one for
    // a top-three week in the league. Looks only, like every cue.

    // seven days: copper and teal, warm walnut
    "streak-7": Object.freeze({
        ...classic,
        cap: "#2b1a12",
        ring: "#d98a52",
        ringLight: "#ffd9b8",
        ringShade: "#7d4520",
        ringGap: "#1a100b",
        ringInlay: "#5fd6c4",
        sleeve: "#3a2318",
        sleeveGrain: "#5a3a28",
        diamondEdge: "#d98a52",
        diamond: "#5fd6c4",
        wrap: "#123b3a",
        wrapFleck: "#2c6f6a",
        wrapStitch: "#d98a52",
        forearm: "#7a4a2c",
        forearmGrain: "#5a331c",
        forearmLight: "#a86c44",
        pointOuter: "#1a100b",
        veneer: "#d98a52",
        pointMid: "#5fd6c4",
        pointInner: "#1a100b",
        pearlTint: "#bff0e8",
        joint: "#d98a52",
        jointLight: "#ffd9b8",
        jointShade: "#7d4520",
        jointLine: "#1a100b"
    }),

    // thirty days: white ash and deep violet, silver rings
    "streak-30": Object.freeze({
        ...classic,
        cap: "#1b1230",
        ring: "#d7dbe6",
        ringLight: "#ffffff",
        ringShade: "#6d7390",
        ringGap: "#140d24",
        ringInlay: "#b58cff",
        sleeve: "#241640",
        sleeveGrain: "#3a2666",
        diamondEdge: "#d7dbe6",
        diamond: "#b58cff",
        wrap: "#f1eef7",
        wrapFleck: "#cfc6e4",
        wrapStitch: "#8a6fd0",
        forearm: "#2c1b52",
        forearmGrain: "#43297a",
        forearmLight: "#5a3aa0",
        pointOuter: "#d7dbe6",
        veneer: "#b58cff",
        pointMid: "#f8f6ef",
        pointInner: "#2c1b52",
        pearlTint: "#e2d4ff",
        joint: "#d7dbe6",
        jointLight: "#ffffff",
        jointShade: "#6d7390",
        jointLine: "#140d24",
        shaft: "#f2ead6",
        shaftGrain: "#d8ccaf",
        shaftLight: "#fffaf0"
    }),

    // the league medal: green felt and medal gold, black wrap
    "league-medal": Object.freeze({
        ...classic,
        cap: "#0c1f14",
        ring: "#f7d250",
        ringLight: "#fff6c8",
        ringShade: "#8a6a12",
        ringGap: "#08140d",
        ringInlay: "#f8f6ef",
        sleeve: "#0f3a22",
        sleeveGrain: "#1c5a36",
        diamondEdge: "#f7d250",
        diamond: "#f8f6ef",
        wrap: "#0b0d0c",
        wrapFleck: "#27302b",
        wrapStitch: "#f7d250",
        forearm: "#14522f",
        forearmGrain: "#0d3a20",
        forearmLight: "#2a7a4a",
        pointOuter: "#f7d250",
        veneer: "#0b0d0c",
        pointMid: "#f7d250",
        pointInner: "#f8f6ef",
        pearlTint: "#fff0b0",
        joint: "#f7d250",
        jointLight: "#fff6c8",
        jointShade: "#8a6a12",
        jointLine: "#08140d"
    })

});

/**
 * How each cue is built, beyond its colours: the wrap ("linen",
 * "leather", "carbon"), the shaft ("maple", "carbon") and the shape
 * of its points ("spear", "flame", "bolt").
 */
const SPEAR = Object.freeze({ wrap: "linen", shaft: "maple", points: "spear" });

export const CUE_STYLES = Object.freeze({
    classic: SPEAR,
    midnight: SPEAR,
    crimson: Object.freeze({ wrap: "linen", shaft: "maple", points: "flame" }),
    ocean: SPEAR,
    "royal-gold": Object.freeze({ wrap: "leather", shaft: "maple", points: "spear" }),
    neon: Object.freeze({ wrap: "carbon", shaft: "carbon", points: "bolt" }),
    "streak-7": Object.freeze({ wrap: "leather", shaft: "maple", points: "flame" }),
    "streak-30": Object.freeze({ wrap: "linen", shaft: "maple", points: "spear" }),
    "league-medal": Object.freeze({ wrap: "leather", shaft: "maple", points: "bolt" })
});

/** The style for a skin id; the free cue's for anything unknown. */
export function cueStyle(id) {

    return Object.prototype.hasOwnProperty.call(CUE_STYLES, id)
        ? CUE_STYLES[id]
        : CUE_STYLES[DEFAULT_CUE_SKIN];

}

/** The palette for a skin id; the free cue's for anything unknown. */
export function cuePalette(id) {

    return Object.prototype.hasOwnProperty.call(CUE_PALETTES, id)
        ? CUE_PALETTES[id]
        : CUE_PALETTES[DEFAULT_CUE_SKIN];

}

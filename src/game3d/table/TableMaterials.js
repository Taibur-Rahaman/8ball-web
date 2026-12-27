import * as THREE from "three";

// ============================================================
// TABLE MATERIALS - premium / ornate
// ============================================================
//
// Procedural materials for a luxury club table: dark mahogany
// timber, aged silver ornament, brass accents, leather pocket
// liners and tournament cloth. Nothing is downloaded - every
// texture is drawn to a canvas, which keeps the bundle small and
// avoids third-party texture licensing.
//
// IMPORTANT: all canvas work is guarded by `typeof document`.
// PoolTable.js is imported by PhysicsWorld3D.js for the TABLE
// constants, and the physics suite runs in Node where there is
// no DOM. Without the guard, importing physics crashes outside a
// browser. In Node the materials fall back to flat colours,
// which is fine - nothing is rendered there.
//
// Materials are created once and shared by every mesh that needs
// them, so the renderer can batch state changes.

const HAS_DOM = typeof document !== "undefined";

// ------------------------------------------------------------
// Cloth colour options
// ------------------------------------------------------------
// Default is deep tournament green. Alternates kept configurable
// as requested - pass a key to getTableMaterials().

export const CLOTH_COLORS = Object.freeze({
    tournamentGreen: {
        base: "#1d6b3a",
        light: "#2c8a4d",
        dark: "#11482a"
    },
    burgundy: {
        base: "#7a1f2b",
        light: "#9c2f3c",
        dark: "#4f1119"
    },
    blue: {
        base: "#1d5580",
        light: "#2a6f9e",
        dark: "#123a58"
    }
});

export const DEFAULT_CLOTH = "tournamentGreen";

function createCanvas(size) {

    if (!HAS_DOM) {
        return null;
    }

    const canvas = document.createElement("canvas");

    canvas.width = size;
    canvas.height = size;

    return canvas;

}

function finishTexture(canvas, repeat, srgb = true) {

    const texture = new THREE.CanvasTexture(canvas);

    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;

    texture.repeat.set(repeat, repeat);

    if (srgb) {
        texture.colorSpace = THREE.SRGBColorSpace;
    }

    texture.anisotropy = 16;

    return texture;

}

// ------------------------------------------------------------
// Cloth
// ------------------------------------------------------------
//
// Worsted billiard cloth. Two things sell it: a faint
// directional weave, and low-frequency blotching from the nap.
// Both stay very subtle - obvious noise reads as carpet.

function createClothTexture(palette) {

    const size = 1024;
    const canvas = createCanvas(size);

    if (!canvas) {
        return null;
    }

    const ctx = canvas.getContext("2d");

    // ---- NEUTRAL, NOT GREEN (CP271) ----
    //
    // This used to fill with `palette.base` - the cloth colour -
    // and the material then set `color: 0xffffff` because "the
    // texture carries the colour". That was self-consistent until
    // the venue system arrived: CP270's venues tint
    // `cloth.color` per venue, and a tint multiplies the map.
    // Colour was being applied TWICE, so a venue's tint could
    // only ever darken the green that was already baked in.
    //
    // Measured in the running game before this change: venue 3
    // is configured #2f6f9e (blue) and rendered rgb(44,65,52) -
    // greener than it was blue; venue 5 is configured #9c1f33
    // (deep red) and rendered rgb(53,46,42), a muddy brown. The
    // map's own average was rgb(37,107,62). Two of the five
    // venues could not show their colour at all.
    //
    // So the weave is now authored as LUMINANCE only, on white.
    // The texture still carries every bit of the nap and
    // crosshatch detail it did before - it just stops carrying
    // the hue. `material.color` becomes the single source of
    // cloth colour, which is what the venue system was always
    // assuming.
    //
    // White rather than mid-grey deliberately: the map multiplies
    // the colour, so a 0.5 grey would halve every venue's tint
    // and make the whole ladder darker than it was authored.
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, size, size);

    // Nap variation.
    for (let i = 0; i < 1100; i++) {

        ctx.fillStyle =
            Math.random() > 0.5
                ? "rgba(255,255,255,0.011)"
                : "rgba(0,0,0,0.015)";

        ctx.beginPath();
        ctx.arc(
            Math.random() * size,
            Math.random() * size,
            8 + Math.random() * 28,
            0,
            Math.PI * 2
        );
        ctx.fill();

    }

    // Weave crosshatch.
    ctx.globalAlpha = 0.045;

    for (let i = 0; i < size; i += 3) {

        // Neutral too, for the same reason as the fill above:
        // the weave is a luminance pattern, not a colour.
        ctx.strokeStyle =
            i % 6 === 0 ? "#ffffff" : "#000000";

        ctx.lineWidth = 1;

        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i, size);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(0, i);
        ctx.lineTo(size, i);
        ctx.stroke();

    }

    ctx.globalAlpha = 1;

    return finishTexture(canvas, 7);

}

function createClothRoughness() {

    const size = 256;
    const canvas = createCanvas(size);

    if (!canvas) {
        return null;
    }

    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#f6f6f6";
    ctx.fillRect(0, 0, size, size);

    for (let i = 0; i < 1400; i++) {

        // ARENA (2026-12): 225..255, was 205..252. Under the
        // overhead lamps and the overhead lens every bit of sheen
        // on the nap lands in the camera as a grey haze over the
        // cloth's colour.
        const v = 225 + Math.floor(Math.random() * 31);

        ctx.fillStyle = `rgb(${v},${v},${v})`;

        ctx.beginPath();
        ctx.arc(
            Math.random() * size,
            Math.random() * size,
            2 + Math.random() * 8,
            0,
            Math.PI * 2
        );
        ctx.fill();

    }

    return finishTexture(canvas, 7, false);

}

// ------------------------------------------------------------
// Mahogany
// ------------------------------------------------------------
//
// Grain runs vertically in texture space with a slight waver,
// plus ribbon figure - the broad light/dark banding that makes
// mahogany read as mahogany rather than generic brown.

function createWoodTexture(base, dark, light, figure) {

    const size = 1024;
    const canvas = createCanvas(size);

    if (!canvas) {
        return null;
    }

    const ctx = canvas.getContext("2d");

    ctx.fillStyle = base;
    ctx.fillRect(0, 0, size, size);

    // Ribbon figure: wide soft bands across the grain.
    if (figure) {

        for (let i = 0; i < 9; i++) {

            const x = (i / 9) * size + Math.random() * 20;

            const gradient = ctx.createLinearGradient(
                x - 26, 0, x + 26, 0
            );

            gradient.addColorStop(0, "rgba(0,0,0,0)");
            gradient.addColorStop(0.5, "rgba(255,255,255,0.05)");
            gradient.addColorStop(1, "rgba(0,0,0,0)");

            ctx.fillStyle = gradient;
            ctx.fillRect(x - 26, 0, 52, size);

        }

    }

    // Fine grain lines.
    for (let i = 0; i < 320; i++) {

        const x = Math.random() * size;

        ctx.strokeStyle =
            Math.random() > 0.5 ? dark : light;

        ctx.globalAlpha = 0.05 + Math.random() * 0.14;
        ctx.lineWidth = 0.4 + Math.random() * 2.0;

        ctx.beginPath();
        ctx.moveTo(x, 0);

        let cx = x;

        for (let y = 0; y <= size; y += 28) {

            cx += (Math.random() - 0.5) * 6;

            ctx.lineTo(cx, y);

        }

        ctx.stroke();

    }

    // Occasional pore flecks.
    ctx.globalAlpha = 0.14;
    ctx.fillStyle = dark;

    for (let i = 0; i < 500; i++) {

        ctx.fillRect(
            Math.random() * size,
            Math.random() * size,
            1 + Math.random() * 3,
            0.6
        );

    }

    ctx.globalAlpha = 1;

    return finishTexture(canvas, 2);

}

/**
 * Gloss variation for polished timber. French polish is never
 * perfectly even - a uniform roughness reads as plastic.
 */
function createWoodRoughness() {

    const size = 256;
    const canvas = createCanvas(size);

    if (!canvas) {
        return null;
    }

    const ctx = canvas.getContext("2d");

    // ARENA (2026-12): near-white. A roughness map MULTIPLIES the
    // material's roughness, and this one was #5c5c5c - 0.36 - so no
    // venue could ask for timber duller than a polished 0.36. Seen
    // from straight overhead, under lamps that are straight
    // overhead too, polished timber mirrors the lamps into the lens
    // and the whole rail washes out to grey. The grain still varies
    // the sheen; it just no longer forces a gloss.
    ctx.fillStyle = "#f2f2f2";
    ctx.fillRect(0, 0, size, size);

    for (let i = 0; i < 260; i++) {

        const v = 205 + Math.floor(Math.random() * 50);

        ctx.strokeStyle = `rgb(${v},${v},${v})`;
        ctx.globalAlpha = 0.4;
        ctx.lineWidth = 1 + Math.random() * 5;

        const x = Math.random() * size;

        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x + (Math.random() - 0.5) * 20, size);
        ctx.stroke();

    }

    ctx.globalAlpha = 1;

    return finishTexture(canvas, 2, false);

}

// ------------------------------------------------------------
// Aged metal
// ------------------------------------------------------------
//
// Mottled roughness so ornament catches the light unevenly, the
// way cast and polished metal does.

function createMetalRoughness() {

    const size = 256;
    const canvas = createCanvas(size);

    if (!canvas) {
        return null;
    }

    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#4a4a4a";
    ctx.fillRect(0, 0, size, size);

    for (let i = 0; i < 900; i++) {

        const v = 40 + Math.floor(Math.random() * 120);

        ctx.fillStyle = `rgb(${v},${v},${v})`;

        ctx.beginPath();
        ctx.arc(
            Math.random() * size,
            Math.random() * size,
            1 + Math.random() * 12,
            0,
            Math.PI * 2
        );
        ctx.fill();

    }

    return finishTexture(canvas, 3, false);

}

// ------------------------------------------------------------
// Leather
// ------------------------------------------------------------

function createLeatherTexture() {

    const size = 256;
    const canvas = createCanvas(size);

    if (!canvas) {
        return null;
    }

    const ctx = canvas.getContext("2d");

    // ARENA (2026-12): neutral, like the wood maps. This was a
    // near-black brown (#160f0b), and the venue's leather tint
    // multiplies the map, so every pocket rim rendered black
    // whatever the venue asked for. Now the tint is the hue.
    ctx.fillStyle = "#b4b0aa";
    ctx.fillRect(0, 0, size, size);

    // Pebble grain.
    for (let i = 0; i < 2600; i++) {

        const v = Math.random() > 0.5 ? 255 : 0;

        ctx.fillStyle = `rgba(${v},${v},${v},0.03)`;

        ctx.beginPath();
        ctx.arc(
            Math.random() * size,
            Math.random() * size,
            1 + Math.random() * 3.5,
            0,
            Math.PI * 2
        );
        ctx.fill();

    }

    return finishTexture(canvas, 4);

}

// ------------------------------------------------------------
// Material factory
// ------------------------------------------------------------

let cached = null;
let cachedCloth = null;

export function getTableMaterials(clothKey = DEFAULT_CLOTH) {

    if (cached && cachedCloth === clothKey) {
        return cached;
    }

    if (cached) {
        disposeTableMaterials();
    }

    const palette =
        CLOTH_COLORS[clothKey] ||
        CLOTH_COLORS[DEFAULT_CLOTH];

    const clothMap = createClothTexture(palette);
    const clothRough = createClothRoughness();

    const woodRough = createWoodRoughness();

    // ---- ARENA SKIN (2026-12): NEUTRAL GRAIN ----
    //
    // The maps used to be mahogany-red, and every venue tint was
    // MULTIPLIED into that red, so no venue could show the Arena
    // design's espresso timber (#3b2d24 to #5a4535). The grain is
    // now a warm grey; the venue's `wood` tint carries the hue, the
    // same rule the cloth already follows (CP271).
    //
    // Rail: the most visible timber, richest and most polished.
    // ARENA (2026-12): lifted by two thirds (in linear light) from
    // #b4aa9e and its neighbours. The venue wood tints were chosen
    // against a table that was half lost in fog on a phone; with
    // the fog anchored to the camera the same tints rendered a
    // quarter too dark. Calibrated so the pro room's rail lands on
    // the design board's espresso, #3a2d24.
    const railMap = createWoodTexture(
        "#e1d5c6", "#8b8075", "#fff8ee", true
    );
    const cabinetMap = createWoodTexture(
        "#d3c6b7", "#80766c", "#fbefe2", true
    );
    const frameMap = createWoodTexture(
        "#c6bbad", "#776e64", "#ede1d4", false
    );
    const insertMap = createWoodTexture(
        "#f2e6d7", "#9a8f83", "#fffaf2", true
    );
    const metalRough = createMetalRoughness();
    const leatherMap = createLeatherTexture();

    const woodDefaults = {
        roughnessMap: woodRough,
        roughness: 0.32,
        metalness: 0.05
    };

    cached = {

        cloth: new THREE.MeshStandardMaterial({
            // The map is neutral now, so THIS is the cloth
            // colour - at boot, and for any caller that never
            // applies a venue. applyEnvironment() overwrites it
            // per venue, which is exactly the point.
            color: palette.base,
            map: clothMap,
            roughnessMap: clothRough,
            roughness: 0.92,
            metalness: 0.0
        }),

        railWood: new THREE.MeshStandardMaterial({
            color: railMap ? 0xffffff : 0x5c2018,
            map: railMap,
            ...woodDefaults,
            roughness: 0.28
        }),

        cabinetWood: new THREE.MeshStandardMaterial({
            color: cabinetMap ? 0xffffff : 0x43160f,
            map: cabinetMap,
            ...woodDefaults,
            roughness: 0.38
        }),

        frameWood: new THREE.MeshStandardMaterial({
            color: frameMap ? 0xffffff : 0x33110c,
            map: frameMap,
            ...woodDefaults,
            roughness: 0.34
        }),

        insertWood: new THREE.MeshStandardMaterial({
            color: insertMap ? 0xffffff : 0x7a3520,
            map: insertMap,
            ...woodDefaults,
            roughness: 0.26
        }),

        // Aged silver: the main ornament metal.
        silver: new THREE.MeshStandardMaterial({
            color: 0xc9c6bd,
            roughnessMap: metalRough,
            roughness: 0.28,
            metalness: 0.92
        }),

        // Darkened silver for recesses, so ornament reads with
        // depth rather than as a flat plate.
        silverDark: new THREE.MeshStandardMaterial({
            color: 0x6e6b64,
            roughnessMap: metalRough,
            roughness: 0.34,
            metalness: 0.88
        }),

        // Brass accents, used sparingly.
        brass: new THREE.MeshStandardMaterial({
            color: 0xb08d46,
            roughnessMap: metalRough,
            roughness: 0.25,
            metalness: 0.9
        }),

        // Cushion rubber. Deliberately a distinct olive-green
        // rather than a shade of the cloth: if the rubber merely
        // reads as darker cloth the eye cannot separate the two
        // materials, which was a large part of why the rail and
        // cushion looked like one merged block. Rougher than the
        // timber, less rough than the nap.
        cushion: new THREE.MeshStandardMaterial({
            // Darkened and saturated from 0x2f4a2b. Seen from
            // directly overhead only the cushion's top face is
            // visible, and under the overhead lamps that lighter
            // olive washed out to a pale grey strip between the
            // cloth and the rail - the rubber read as no material
            // at all. This sits clearly darker than the cloth so
            // the boundary is legible from the top-down camera.
            color: 0x1a3018,
            roughness: 0.82,
            metalness: 0.0
        }),

        // Darker lip where cushion meets cloth.
        cushionShadow: new THREE.MeshStandardMaterial({
            color: 0x0b2f1b,
            roughness: 0.75,
            metalness: 0.0
        }),

        // Pocket throat. Very dark and, critically,
        // envMapIntensity 0: a MeshStandardMaterial still picks
        // up irradiance from scene.environment even at zero
        // metalness, which was lifting the inside of every pocket
        // to a visible brown and stopping it reading as a hole.
        pocketLeather: new THREE.MeshStandardMaterial({
            color: leatherMap ? 0x2a2a2a : 0x0a0705,
            map: leatherMap,
            roughness: 0.95,
            metalness: 0.0,
            envMapIntensity: 0.0,
            side: THREE.DoubleSide
        }),

        // The floor of the pocket. MeshBasic, not Standard: it
        // must not respond to the overhead lamps at all. Any
        // shading here reads as a lit surface at the bottom of
        // the pocket, which is exactly what stops it looking
        // bottomless.
        pocketVoid: new THREE.MeshBasicMaterial({
            color: 0x000000
        }),

        // ---- THE THROAT, SEPARATED FROM THE RIM (CP270) ----
        //
        // The shaft used to share `pocketLeather` with the rim. One
        // material for both meant the inside of the pocket was
        // exactly as bright as its lip, and a hole whose wall
        // matches its edge does not read as a hole - it reads as a
        // ring painted on the timber.
        //
        // Split so the two can differ, and started much darker:
        // 0x050403 against the rim's 0x2a2a2a, with no environment
        // contribution at all. `PoolTable.applyDecor()` scales this
        // colour per venue, which is how a premium table gets a
        // deeper pocket without a single extra triangle.
        //
        // DoubleSide because the shaft is an open cylinder seen
        // from inside.
        pocketShaft: new THREE.MeshStandardMaterial({
            color: 0x050403,
            roughness: 1.0,
            metalness: 0.0,
            envMapIntensity: 0.0,
            side: THREE.DoubleSide
        }),

        // Mother-of-pearl style sights.
        sight: new THREE.MeshStandardMaterial({
            color: 0xf2ecdc,
            roughness: 0.22,
            metalness: 0.18
        }),

        // ---- ARENA SKIN overlays (unlit, never in physics) ----
        //
        // The light line where cushion rubber meets the timber,
        // #6fe0a4 at 35% in the design boards.
        cushionLine: new THREE.MeshBasicMaterial({
            color: 0x6fe0a4,
            transparent: true,
            opacity: 0.35,
            depthWrite: false
        })

    };

    cachedCloth = clothKey;

    return cached;

}

// ------------------------------------------------------------
// Cloth art (ARENA SKIN, 2026-12)
// ------------------------------------------------------------
//
// The design boards' cloth, as an overlay drawn once: a soft light
// toward the rack end, a dark vignette at the edges and the faint
// 8 roundel in the middle. Values are the boards' own (light 17%,
// vignette 45% from 55% out, roundel 8%, numeral 7%), measured on
// the board's 286-unit cloth. White and black only, so it sits on
// any venue's cloth colour. Canvas top = the rack (foot) end.
export function createClothArtTexture() {

    if (!HAS_DOM) {
        return null;
    }

    const W = 1024;
    const H = 2048;
    const canvas = document.createElement("canvas");
    const ctx = canvas && typeof canvas.getContext === "function"
        ? canvas.getContext("2d")
        : null;

    if (!ctx) {
        return null;
    }

    canvas.width = W;
    canvas.height = H;

    // The board's base gradient, as shade: its cloth runs from
    // #1e9f62 at a point 40% down to #083d26 at the rim (radial,
    // r 72% of each side). The venue's cloth colour and the lamp
    // give the centre; this darkens outward by the same ratios -
    // 0.72 of the centre at half radius, 0.38 at the rim - less the
    // falloff the lamp already has.
    ctx.save();
    ctx.translate(W * 0.5, H * 0.4);
    ctx.scale(W * 0.72, H * 0.72);
    let shade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    shade.addColorStop(0, "rgba(0,0,0,0)");
    shade.addColorStop(0.5, "rgba(0,0,0,0.24)");
    shade.addColorStop(1, "rgba(0,0,0,0.56)");
    ctx.fillStyle = shade;
    ctx.fillRect(-2, -2, 4, 4);
    ctx.restore();

    // Light: an ellipse toward the rack end.
    ctx.save();
    ctx.translate(W * 0.5, H * 0.42);
    ctx.scale(W * 0.70, H * 0.47);
    let g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, "rgba(255,255,255,0.17)");
    g.addColorStop(0.6, "rgba(255,255,255,0.04)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Vignette: clear to 55%, 45% black at the rim.
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.scale(W * 0.6, H * 0.6);
    g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0.55, "rgba(0,0,0,0)");
    g.addColorStop(1, "rgba(0,0,0,0.45)");
    ctx.fillStyle = g;
    ctx.fillRect(-2, -2, 4, 4);
    ctx.restore();

    // The roundel: ring, two arcs and a big 8.
    // The overlay plane is the board's cloth rect, 286 units wide.
    const u = W / 286;
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.lineWidth = 3 * u;
    ctx.beginPath();
    ctx.arc(0, 0, 52 * u, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-65 * u, -40 * u);
    ctx.bezierCurveTo(-75 * u, -10 * u, -67 * u, 26 * u, -43 * u, 48 * u);
    ctx.moveTo(65 * u, -40 * u);
    ctx.bezierCurveTo(75 * u, -10 * u, 67 * u, 26 * u, 43 * u, 48 * u);
    ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.07)";
    ctx.font = `800 ${Math.round(56 * u)}px "Barlow Condensed", "Arial Narrow", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillText("8", 0, 18 * u);
    ctx.restore();

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 16;

    return texture;

}

// The inside of a pocket as the design boards draw it, for a unit
// disc: near-black, a soft inner circle that warms to brown at its
// edge (the far wall of the liner catching the lamp) shifted toward
// the table, and on a corner pocket a faint highlight arc on the far
// side. +x in the canvas is "toward the table"; PoolTable turns each
// hole so that holds. Drawn once per kind and shared.
export function createPocketHoleTexture(kind = "corner") {

    if (!HAS_DOM) {
        return null;
    }

    const S = 512;
    const R = S / 2;
    const canvas = document.createElement("canvas");
    const ctx = canvas && typeof canvas.getContext === "function"
        ? canvas.getContext("2d")
        : null;

    if (!ctx) {
        return null;
    }

    canvas.width = S;
    canvas.height = S;

    ctx.fillStyle = "#050403";
    ctx.fillRect(0, 0, S, S);

    // GameplayPortrait: corner r 14 at +2,+2 inside the r 18.5 hole.
    // Side (Batch F): the hole is round now and the inner core is
    // nearly centred - the old 3/14.5 shift inside a 0.7 core left
    // a wide brown crescent on the outer side, which with the
    // elongated ellipse read as a bent pocket.
    const corner = kind !== "side";
    const innerR = corner ? 14 / 18.5 : 0.8;
    const shift = corner ? (2 * Math.SQRT2) / 18.5 : 0.07;

    ctx.save();
    ctx.translate(R + shift * R, R);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, innerR * R);
    g.addColorStop(0, "#000000");
    g.addColorStop(0.72, "#030303");
    g.addColorStop(1, "#2a2019");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, innerR * R, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    if (corner) {
        // "M14 30a14 14 0 0 1 16-16": r 14 about a point 3,3 in
        // from the hole's centre, 53 degrees either side of the
        // direction away from the table.
        ctx.save();
        ctx.translate(R + ((3 * Math.SQRT2) / 18.5) * R, R);
        ctx.strokeStyle = "rgba(255,255,255,0.10)";
        ctx.lineWidth = (2 / 18.5) * R;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.arc(0, 0, (14 / 18.5) * R, Math.PI - 0.93, Math.PI + 0.93);
        ctx.stroke();
        ctx.restore();
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 16;

    return texture;

}

export function disposeTableMaterials() {

    if (!cached) {
        return;
    }

    const seen = new Set();

    for (const material of Object.values(cached)) {

        for (const key of ["map", "roughnessMap"]) {

            const texture = material[key];

            if (texture && !seen.has(texture)) {
                seen.add(texture);
                texture.dispose();
            }

        }

        material.dispose();

    }

    cached = null;
    cachedCloth = null;

}

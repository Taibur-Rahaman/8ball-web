// ============================================================
// TABLE ENVIRONMENT CONFIGURATION
// ============================================================
//
// One data table mapping a stake tier's environment id to the
// way its venue looks. Nothing else in the codebase may branch
// on a tier: if a visual needs to change with the stake, it gets
// a field here.
//
// ---- VISUAL ONLY ----
// Not one value below reaches money, matchmaking, physics or
// authority. The environment is chosen FROM the entry fee the
// SERVER reported, never the other way round - see
// environmentForEntryFee(). A client that edits this file
// repaints its own table and changes nothing else.
//
// ---- why tints and not new assets ----
// Every material and light already exists and is already tuned.
// These entries adjust colour, intensity and roughness on the
// objects Pool3D built once at boot. No new texture, no new
// geometry, no extra draw call, no post-processing - which is
// what keeps a sixteen-venue game the same weight as a one-venue
// game on a phone.
//
// ---- legibility floor ----
// A luxury room that hides the balls is a broken room. The
// LEGIBILITY limits below are enforced by
// TableEnvironmentConfigTest against every environment, so no
// future tier can be made dramatic enough to be unplayable.

import { STAKE_TIERS } from "../../match/StakeConfig.js";

/**
 * Hard limits every environment must satisfy. Asserted in the
 * test suite rather than clamped silently, so a bad value is a
 * failing build and not a quietly ignored one.
 */
export const LEGIBILITY = Object.freeze({
    // ---- CP319: RAISED 0.28 -> 0.46 ----
    //
    // Measured from the CP318 D3D11 renders, not guessed. The
    // rail and its inlay are lit almost entirely by this
    // hemisphere fill - the lamp is aimed at the cloth - so this
    // value, not the timber colour, is what decides whether the
    // rail reads at all.
    //
    // At high-roller (fill 0.34) the CP318 render measured:
    //
    //   rail top      8.6 / 255
    //   inlay line    6.8 / 255   -> 1.8 DARKER than the rail
    //   pocket-rail   1.5 separation
    //
    // The inlay was inverted: a decorative highlight rendering
    // darker than the wood it sits in. That is CP316 findings 3,
    // 4 and 6, and it is a lighting floor problem.
    //
    // Proof that colour is the wrong lever: CP317 raised the
    // high-roller rail albedo by +33/255 and the rendered rail
    // moved 8.07 -> 8.60. +0.5. The albedo is almost irrelevant
    // at this fill level.
    //
    // The room still goes dark across the ladder - background
    // and fog are untouched, and the fill still decreases
    // monotonically. It simply no longer decreases to the point
    // where the table stops being visible.
    minHemisphereIntensity: 0.46,
    minLampIntensity: 90,
    maxLampIntensity: 260,
    minAuxIntensity: 20,
    // The cloth must stay clearly darker than the balls, which
    // are near-white, and never approach black.
    minClothLuminance: 0.06,
    maxClothLuminance: 0.55
});

/**
 * What a venue's `decor` block is allowed to say (CP270).
 *
 * Same principle as LEGIBILITY above: a bad value is a failing
 * build, not something clamped quietly at runtime. PoolTable
 * clamps defensively as well, because a cosmetic lookup must never
 * throw on a paid table - but the clamp is the second line, and
 * this is the first.
 *
 * `materials` is the allowlist of material NAMES a venue may
 * reference. They are keys of the object TableMaterials returns,
 * so a typo here would silently fall back to a default instead of
 * showing the intended metal; the test checks every name resolves.
 */
export const DECOR_LIMITS = Object.freeze({
    styles: Object.freeze([
        "classic", "polished", "premium", "luxury", "elite"
    ]),
    materials: Object.freeze([
        "sight", "silver", "silverDark", "brass",
        "pocketLeather", "pocketShaft", "insertWood"
    ]),
    maxCornerOrnaments: 4,
    minDensity: 0,
    maxDensity: 1,
    minInteriorLevel: 0,
    maxInteriorLevel: 1
});

/** The environment used when nothing better is known. */
export const DEFAULT_ENVIRONMENT_ID = "london";

/**
 * The sixteen venues, in ascending premium order.
 *
 * `premium` is an explicit rank rather than something inferred
 * from array position, so the progression can be asserted
 * directly and a reordering cannot silently invert it.
 */
/**
 * Each venue's rail (2026-12-07): its material and its inlay, the
 * design RailSkins.js paints. One entry per venue, in ladder order.
 *
 *   base     the rail's material - grain, burl, lacquer, carbon,
 *            marble (RailSkins.RAIL_BASES)
 *   hue      the base's colour. Only its HUE is used: it is drawn
 *            at the luminance this venue's `wood.rail` gives the
 *            old grain, so the ladder below still holds
 *   grain    how strong the grain lines are, 0..1; figure: soft
 *            ribbon bands along the board
 *   finish   the base's roughness. Never glossy: the camera and the
 *            lamps are both straight overhead, so a shiny rail
 *            mirrors the lamps into the lens and washes out (see
 *            TableMaterials' createWoodRoughness). Lacquer gets a
 *            little sheen, timber stays satin; inlaid metal is the
 *            only thing that really shines.
 *   tone     how much darker than the venue's rail luminance the base
 *            is drawn (1 = the same): black lacquer, ebony, carbon
 *            and marble are meant to be dark. Never so dark the rail
 *            sinks into the room - RailSkinsTest holds the floor.
 *   motif    the inlay along the rail's inner field
 *            (RailSkins.RAIL_MOTIFS), in `colors`
 *   metal    the inlaid metal's colour, drawn as real metal - none
 *            below Tokyo's gold edging, gold from Cairo up
 *   glow     light the inlay gives off (neon, embers), or 0
 *
 * The ladder: wood and plain at the bottom, lacquer and painted
 * inlay in the middle, gold inlay from Cairo, precious materials -
 * burl, carbon, marble - at the top.
 */
export const RAIL_DESIGNS = Object.freeze({

    // 1: plain oak, nothing on it.
    london: Object.freeze({
        base: "grain", hue: 0x8a6f58, grain: 0.45, figure: false,
        finish: 0.92, motif: "none", colors: Object.freeze([]), glow: 0
    }),

    // 2: pale driftwood ash and one dark pinstripe.
    sydney: Object.freeze({
        base: "grain", hue: 0x9a9284, grain: 0.4, figure: false,
        finish: 0.9, motif: "pinstripe",
        colors: Object.freeze([0x2b2724]),
        lines: Object.freeze([Object.freeze({ at: 0.5, width: 0.12 })]),
        glow: 0
    }),

    // 4: honey teak, blue-and-white tiles between cobalt lines.
    lisbon: Object.freeze({
        base: "grain", hue: 0x9b6a3c, grain: 0.55, figure: true,
        finish: 0.88, motif: "azulejo",
        colors: Object.freeze([0x1d4ea3, 0xe9eef6]), glow: 0
    }),

    // 8: vermilion lacquer, waves edged in gold.
    tokyo: Object.freeze({
        base: "lacquer", hue: 0xa32a22, finish: 0.66, tone: 0.8, motif: "seigaiha",
        colors: Object.freeze([0x8a1d18, 0x5e120f]), metal: 0xd1a54c,
        glow: 0
    }),

    // 16: black lacquer and two neon tubes.
    "las-vegas": Object.freeze({
        base: "lacquer", hue: 0x2c2036, finish: 0.62, tone: 0.55, motif: "neon",
        colors: Object.freeze([0xff2fa8, 0x2fe6ff]), glow: 1.6
    }),

    // 32: dark teak cracked over embers.
    jakarta: Object.freeze({
        base: "grain", hue: 0x6e4a2e, grain: 0.65, figure: true,
        finish: 0.9, motif: "embers",
        colors: Object.freeze([0xff5a14, 0xffd480]), glow: 1.4
    }),

    // 64: maple with a herringbone parquet band.
    toronto: Object.freeze({
        base: "grain", hue: 0x9c7344, grain: 0.5, figure: false,
        finish: 0.86, motif: "herringbone",
        colors: Object.freeze([0xc99a62, 0x5a3820, 0x24160d]), glow: 0
    }),

    // 128: cedar and a gold stepped frieze - the first gold inlay.
    cairo: Object.freeze({
        base: "grain", hue: 0x8a5a36, grain: 0.55, figure: true,
        finish: 0.84, motif: "frieze",
        colors: Object.freeze([0x2aa79b, 0x23418f]), metal: 0xd4a84c,
        glow: 0
    }),

    // 256: ebony and a lattice of gold eight-point stars.
    dubai: Object.freeze({
        base: "grain", hue: 0x3e2e27, grain: 0.35, figure: false,
        finish: 0.8, tone: 0.8, motif: "khatam",
        colors: Object.freeze([0x182a52]), metal: 0xd9b45c, glow: 0
    }),

    // 512: rosewood, gold fretwork and jade.
    shanghai: Object.freeze({
        base: "grain", hue: 0x74302a, grain: 0.5, figure: true,
        finish: 0.8, tone: 0.9, motif: "fretwork",
        colors: Object.freeze([0x3aa881]), metal: 0xdcb45e, glow: 0
    }),

    // 1,024: burl walnut, gold quatrefoils with rose hearts.
    paris: Object.freeze({
        base: "burl", hue: 0x6e4630, finish: 0.76, tone: 0.95, motif: "quatrefoil",
        colors: Object.freeze([0xe39a9a]), metal: 0xe3c37f, glow: 0
    }),

    // 2,048: jacaranda and a carnival mosaic.
    rio: Object.freeze({
        base: "grain", hue: 0x5e3a50, grain: 0.5, figure: true,
        finish: 0.8, motif: "mosaic",
        colors: Object.freeze([0xff3d9a, 0x22c7b8, 0x8b4dff]),
        metal: 0xe2b650, glow: 0
    }),

    // 4,096: burl walnut and Iznik tiles set in gold.
    istanbul: Object.freeze({
        base: "burl", hue: 0x60402a, finish: 0.76, tone: 0.95, motif: "iznik",
        colors: Object.freeze([0xf3efe4, 0x1f3f9a, 0x2ab0b5, 0xd8423a]),
        metal: 0xd7af57, glow: 0
    }),

    // 8,192: black lacquer, gold damask, a crimson line.
    venice: Object.freeze({
        base: "lacquer", hue: 0x2a1214, finish: 0.6, tone: 0.68, motif: "damask",
        colors: Object.freeze([0xa3172b]), metal: 0xdab65f, glow: 0
    }),

    // 16,384: carbon fibre and platinum racing stripes.
    monaco: Object.freeze({
        base: "carbon", hue: 0x2c2c31, finish: 0.6, tone: 0.75, motif: "racing",
        colors: Object.freeze([0xe07a90]), metal: 0xdadde2, glow: 0
    }),

    // 32,768: gold-veined black marble, Art Deco in gold.
    manhattan: Object.freeze({
        base: "marble", hue: 0x1d1a17, finish: 0.56, tone: 0.68, motif: "deco",
        colors: Object.freeze([]), metal: 0xe6c46a, glow: 0
    })

});

// ---- 2026-12-07: SIXTEEN CITY VENUES ----
//
// The five rooms (POOL HALL to HIGH ROLLER) became sixteen venues,
// one per city, with entry from 1 USDT doubling to 32,768. Each one
// is its own table: its own cloth, timber, metal, room colour and
// light colour, chosen for the city.
//
// What did NOT change is the ladder the five rooms established and
// TableEnvironmentConfigTest enforces. Every number that climbs
// with the stake climbs from the old POOL HALL value to the old
// HIGH ROLLER value in fifteen even steps, so venue 1 is the old
// pool hall's table in brightness and finish and venue 16 the old
// high roller's:
//
//   lamp           168 -> 256        fill         0.62 -> 0.47
//   graze light   0.22 -> 0.52       trim metal   0.72 -> 0.96
//   trim rough    0.38 -> 0.125      cloth rough  1.00 -> 0.96
//   rail luminance 0.397 -> 0.241    room luminance 0.050 -> 0.012
//
// The colours are the city's; the luminance is the ladder's. Each
// rail, insert and room colour was picked as a hue first and then
// scaled to the exact luminance its rank needs, so the legibility
// limits above hold at every venue by construction - checked, not
// trusted, by the test.
//
// Decoration climbs in five steps of the existing styles: classic
// (venues 1-3), polished (4-6), premium (7-9: gold trim begins),
// luxury (10-12: studs, corner and side-pocket ornaments), elite
// (13-16: brass sights).
//
// Timber is still the design canvas's espresso family at the low
// end, and the cloth tints are darker than the card swatches for
// the reason the five rooms measured: the lamp lifts them, and the
// classic green's 0x006c3d renders as the card's #1d8a4e.
export const TABLE_ENVIRONMENTS = Object.freeze({

    // ---- 1 USDT : DOWNTOWN LONDON ----
    // Classic green and plain nickel under a warm pub lamp: the
    // baseline every venue departs from.
    london: Object.freeze({
        id: "london",
        name: "DOWNTOWN LONDON",
        premium: 1,

        // Its rail: material and inlay (RAIL_DESIGNS).
        railDesign: RAIL_DESIGNS.london,

        cloth: Object.freeze({
            key: "tournamentGreen",
            // CLASSIC GREEN #1d8a4e on the venue card.
            tint: 0x0a8a4c,
            roughness: 1
        }),

        wood: Object.freeze({
            rail: 0x6f635e,
            cabinet: 0x605651,
            frame: 0x6f635e,
            insert: 0x867670,
            roughness: 0.96,
            metalness: 0.04
        }),

        trim: Object.freeze({
            silver: 0x9aa0a6,
            silverDark: 0x5c6166,
            brass: 0x8c7a52,
            metalness: 0.72,
            roughness: 0.38
        }),

        pocket: Object.freeze({
            leather: 0x7a6652,
            rim: 0x6b4a2f
        }),

        cushion: Object.freeze({ tint: 0x147a46 }),

        lighting: Object.freeze({
            hemisphereSky: 0x8fa6c9,
            hemisphereGround: 0x2a1109,
            hemisphereIntensity: 0.62,
            lampColor: 0xffe9c4,
            lampIntensity: 168,
            auxColor: 0xffdfb0,
            auxIntensity: 78,
            rimColor: 0xa8c6ff,
            rimIntensity: 0.5,
            grazeColor: 0xffc98a,
            grazeIntensity: 0.22,
            exposure: 0.92
        }),

        background: 0x0b0d11,
        fog: Object.freeze({ color: 0x0b0d11, near: 19, far: 36 }),

        accents: Object.freeze({ gold: false, sight: 0xd8cdb4 }),

        decor: Object.freeze({
            style: "classic",
            // The band at the table's outer edge (RailInsert).
            edgeBand: Object.freeze({ material: "insertWood" }),
            inlay: Object.freeze({
                visible: true, material: "sight",
                sockets: false, density: 1
            }),
            studs: Object.freeze({ visible: false, material: "brass" }),
            ornaments: Object.freeze({
                corners: 0, sidePockets: false, material: "silver"
            }),
            railAccent: Object.freeze({
                visible: false, material: "silverDark"
            }),
            pocket: Object.freeze({
                interiorLevel: 0.55, rim: "pocketLeather"
            })
        })
    }),

    // ---- 2 USDT : SYDNEY HARBOUR LOUNGE ----
    // Harbour turquoise, pale driftwood and brushed steel, a cool
    // blue rim off the water.
    sydney: Object.freeze({
        id: "sydney",
        name: "SYDNEY HARBOUR LOUNGE",
        premium: 2,

        // Its rail: material and inlay (RAIL_DESIGNS).
        railDesign: RAIL_DESIGNS.sydney,

        cloth: Object.freeze({
            key: "tournamentGreen",
            // HARBOUR TURQUOISE #1592ad on the venue card.
            tint: 0x006a84,
            roughness: 0.9973
        }),

        wood: Object.freeze({
            rail: 0x66625f,
            cabinet: 0x595552,
            frame: 0x66625f,
            insert: 0x797470,
            roughness: 0.955,
            metalness: 0.052
        }),

        trim: Object.freeze({
            silver: 0xa6adb4,
            silverDark: 0x5e656c,
            brass: 0x94845c,
            metalness: 0.736,
            roughness: 0.363
        }),

        pocket: Object.freeze({
            leather: 0x776350,
            rim: 0x6b4a2f
        }),

        cushion: Object.freeze({ tint: 0x0a5c72 }),

        lighting: Object.freeze({
            hemisphereSky: 0x8eaed0,
            hemisphereGround: 0x1e1410,
            hemisphereIntensity: 0.61,
            lampColor: 0xf6f2ea,
            lampIntensity: 174,
            auxColor: 0xffe6c4,
            auxIntensity: 79,
            rimColor: 0x8fdcff,
            rimIntensity: 0.516,
            grazeColor: 0xffd2a0,
            grazeIntensity: 0.24,
            exposure: 0.925
        }),

        background: 0x060d16,
        fog: Object.freeze({ color: 0x060d16, near: 18.6, far: 35.4 }),

        accents: Object.freeze({ gold: false, sight: 0xdbcfb6 }),

        decor: Object.freeze({
            style: "classic",
            // The band at the table's outer edge (RailInsert).
            edgeBand: Object.freeze({ material: "insertWood" }),
            inlay: Object.freeze({
                visible: true, material: "sight",
                sockets: false, density: 1
            }),
            studs: Object.freeze({ visible: false, material: "brass" }),
            ornaments: Object.freeze({
                corners: 0, sidePockets: false, material: "silver"
            }),
            railAccent: Object.freeze({
                visible: false, material: "silverDark"
            }),
            pocket: Object.freeze({
                interiorLevel: 0.58, rim: "pocketLeather"
            })
        })
    }),

    // ---- 4 USDT : LISBON SUMMER CLUB ----
    // Azulejo blue cloth, cork-coloured timber, aged brass and a low
    // sunset glow.
    lisbon: Object.freeze({
        id: "lisbon",
        name: "LISBON SUMMER CLUB",
        premium: 3,

        // Its rail: material and inlay (RAIL_DESIGNS).
        railDesign: RAIL_DESIGNS.lisbon,

        cloth: Object.freeze({
            key: "tournamentGreen",
            // AZULEJO BLUE #2b62c2 on the venue card.
            tint: 0x0f3f96,
            roughness: 0.9946
        }),

        wood: Object.freeze({
            rail: 0x705d49,
            cabinet: 0x61503f,
            frame: 0x705d49,
            insert: 0x856e56,
            roughness: 0.949,
            metalness: 0.064
        }),

        trim: Object.freeze({
            silver: 0xb0a98f,
            silverDark: 0x6a6350,
            brass: 0xb08d4a,
            metalness: 0.752,
            roughness: 0.346
        }),

        pocket: Object.freeze({
            leather: 0x74614e,
            rim: 0x6b4a2f
        }),

        cushion: Object.freeze({ tint: 0x123a82 }),

        lighting: Object.freeze({
            hemisphereSky: 0x9ea8c4,
            hemisphereGround: 0x2e1408,
            hemisphereIntensity: 0.6,
            lampColor: 0xffe6c0,
            lampIntensity: 180,
            auxColor: 0xffd8a4,
            auxIntensity: 79,
            rimColor: 0xffc79a,
            rimIntensity: 0.532,
            grazeColor: 0xffb070,
            grazeIntensity: 0.26,
            exposure: 0.931
        }),

        background: 0x100a09,
        fog: Object.freeze({ color: 0x100a09, near: 18.2, far: 34.8 }),

        accents: Object.freeze({ gold: false, sight: 0xddd2b8 }),

        decor: Object.freeze({
            style: "classic",
            // The band at the table's outer edge (RailInsert).
            edgeBand: Object.freeze({ material: "insertWood" }),
            inlay: Object.freeze({
                visible: true, material: "sight",
                sockets: true, density: 1
            }),
            studs: Object.freeze({ visible: false, material: "brass" }),
            ornaments: Object.freeze({
                corners: 0, sidePockets: false, material: "silver"
            }),
            railAccent: Object.freeze({
                visible: false, material: "silverDark"
            }),
            pocket: Object.freeze({
                interiorLevel: 0.61, rim: "pocketLeather"
            })
        })
    }),

    // ---- 8 USDT : TOKYO LANTERN HALL ----
    // Lantern crimson, cherry-lacquer rails, dark bronze, an indigo
    // room and amber light.
    tokyo: Object.freeze({
        id: "tokyo",
        name: "TOKYO LANTERN HALL",
        premium: 4,

        // Its rail: material and inlay (RAIL_DESIGNS).
        railDesign: RAIL_DESIGNS.tokyo,

        cloth: Object.freeze({
            key: "tournamentGreen",
            // LANTERN CRIMSON #bf2232 on the venue card.
            tint: 0x9a0a18,
            roughness: 0.9919
        }),

        wood: Object.freeze({
            rail: 0x795650,
            cabinet: 0x684b45,
            frame: 0x795650,
            insert: 0x8f6760,
            roughness: 0.944,
            metalness: 0.076
        }),

        trim: Object.freeze({
            silver: 0xa8916c,
            silverDark: 0x5e4c34,
            brass: 0xb08a4e,
            metalness: 0.768,
            roughness: 0.329
        }),

        pocket: Object.freeze({
            leather: 0x705e4c,
            rim: 0x6b4a2f
        }),

        cushion: Object.freeze({ tint: 0x880c18 }),

        lighting: Object.freeze({
            hemisphereSky: 0x8c98c8,
            hemisphereGround: 0x26100c,
            hemisphereIntensity: 0.59,
            lampColor: 0xffe2bc,
            lampIntensity: 186,
            auxColor: 0xffd29c,
            auxIntensity: 80,
            rimColor: 0xff9f8a,
            rimIntensity: 0.548,
            grazeColor: 0xffa860,
            grazeIntensity: 0.28,
            exposure: 0.936
        }),

        background: 0x0a0a16,
        fog: Object.freeze({ color: 0x0a0a16, near: 17.8, far: 34.2 }),

        accents: Object.freeze({ gold: false, sight: 0xe0d5bb }),

        decor: Object.freeze({
            style: "polished",
            // The band at the table's outer edge (RailInsert).
            edgeBand: Object.freeze({ material: "insertWood" }),
            inlay: Object.freeze({
                visible: true, material: "sight",
                sockets: true, density: 1
            }),
            studs: Object.freeze({ visible: false, material: "brass" }),
            ornaments: Object.freeze({
                corners: 0, sidePockets: false, material: "silver"
            }),
            railAccent: Object.freeze({
                visible: true, material: "silverDark"
            }),
            pocket: Object.freeze({
                interiorLevel: 0.64, rim: "pocketLeather"
            })
        })
    }),

    // ---- 16 USDT : LAS VEGAS NEON ROOM ----
    // Neon magenta cloth, chrome trim and a pink rim light in a
    // purple-black room.
    "las-vegas": Object.freeze({
        id: "las-vegas",
        name: "LAS VEGAS NEON ROOM",
        premium: 5,

        // Its rail: material and inlay (RAIL_DESIGNS).
        railDesign: RAIL_DESIGNS["las-vegas"],

        cloth: Object.freeze({
            key: "tournamentGreen",
            // NEON MAGENTA #b8147a on the venue card.
            tint: 0x8c0858,
            roughness: 0.9892
        }),

        wood: Object.freeze({
            rail: 0x63585f,
            cabinet: 0x564c53,
            frame: 0x63585f,
            insert: 0x776972,
            roughness: 0.939,
            metalness: 0.088
        }),

        trim: Object.freeze({
            silver: 0xc8ccd4,
            silverDark: 0x6c7078,
            brass: 0xc0a060,
            metalness: 0.784,
            roughness: 0.312
        }),

        pocket: Object.freeze({
            leather: 0x6d5b49,
            rim: 0x6b4a2f
        }),

        cushion: Object.freeze({ tint: 0x7a0a4e }),

        lighting: Object.freeze({
            hemisphereSky: 0x9c90cc,
            hemisphereGround: 0x24081c,
            hemisphereIntensity: 0.58,
            lampColor: 0xf8f0ff,
            lampIntensity: 191,
            auxColor: 0xffe0f0,
            auxIntensity: 81,
            rimColor: 0xff7fd8,
            rimIntensity: 0.564,
            grazeColor: 0xff9ad0,
            grazeIntensity: 0.3,
            exposure: 0.941
        }),

        background: 0x100813,
        fog: Object.freeze({ color: 0x100813, near: 17.4, far: 33.6 }),

        accents: Object.freeze({ gold: false, sight: 0xe3d7bd }),

        decor: Object.freeze({
            style: "polished",
            // The band at the table's outer edge (RailInsert).
            edgeBand: Object.freeze({ material: "insertWood" }),
            inlay: Object.freeze({
                visible: true, material: "sight",
                sockets: true, density: 1
            }),
            studs: Object.freeze({ visible: false, material: "brass" }),
            ornaments: Object.freeze({
                corners: 0, sidePockets: false, material: "silver"
            }),
            railAccent: Object.freeze({
                visible: true, material: "silverDark"
            }),
            pocket: Object.freeze({
                interiorLevel: 0.67, rim: "pocketLeather"
            })
        })
    }),

    // ---- 32 USDT : JAKARTA RING OF FIRE ----
    // Volcanic ash cloth, teak rails, copper trim and an ember glow
    // along the rails.
    jakarta: Object.freeze({
        id: "jakarta",
        name: "JAKARTA RING OF FIRE",
        premium: 6,

        // Its rail: material and inlay (RAIL_DESIGNS).
        railDesign: RAIL_DESIGNS.jakarta,

        cloth: Object.freeze({
            key: "tournamentGreen",
            // VOLCANIC ASH #5b616b on the venue card.
            tint: 0x41454d,
            roughness: 0.9865
        }),

        wood: Object.freeze({
            rail: 0x6d543e,
            cabinet: 0x5e4935,
            frame: 0x6d543e,
            insert: 0x83654a,
            roughness: 0.933,
            metalness: 0.1
        }),

        trim: Object.freeze({
            silver: 0xc08a68,
            silverDark: 0x6e4632,
            brass: 0xc8875a,
            metalness: 0.8,
            roughness: 0.295
        }),

        pocket: Object.freeze({
            leather: 0x6a5947,
            rim: 0x6b4a2f
        }),

        cushion: Object.freeze({ tint: 0x3a3d44 }),

        lighting: Object.freeze({
            hemisphereSky: 0x9a96b4,
            hemisphereGround: 0x300c04,
            hemisphereIntensity: 0.57,
            lampColor: 0xffe0b4,
            lampIntensity: 197,
            auxColor: 0xffc890,
            auxIntensity: 81,
            rimColor: 0xff8c50,
            rimIntensity: 0.58,
            grazeColor: 0xff7a30,
            grazeIntensity: 0.32,
            exposure: 0.947
        }),

        background: 0x120706,
        fog: Object.freeze({ color: 0x120706, near: 17, far: 33 }),

        accents: Object.freeze({ gold: false, sight: 0xe5dabf }),

        decor: Object.freeze({
            style: "polished",
            // The band at the table's outer edge (RailInsert).
            edgeBand: Object.freeze({ material: "insertWood" }),
            inlay: Object.freeze({
                visible: true, material: "sight",
                sockets: true, density: 1
            }),
            studs: Object.freeze({ visible: false, material: "brass" }),
            ornaments: Object.freeze({
                corners: 0, sidePockets: false, material: "silver"
            }),
            railAccent: Object.freeze({
                visible: true, material: "silverDark"
            }),
            pocket: Object.freeze({
                interiorLevel: 0.7, rim: "pocketLeather"
            })
        })
    }),

    // ---- 64 USDT : TORONTO LAKESHORE SUITE ----
    // Pine green, maple timber and bright silver under cool lake
    // light.
    toronto: Object.freeze({
        id: "toronto",
        name: "TORONTO LAKESHORE SUITE",
        premium: 7,

        // Its rail: material and inlay (RAIL_DESIGNS).
        railDesign: RAIL_DESIGNS.toronto,

        cloth: Object.freeze({
            key: "tournamentGreen",
            // PINE GREEN #18694f on the venue card.
            tint: 0x0a4c38,
            roughness: 0.9838
        }),

        wood: Object.freeze({
            rail: 0x68523b,
            cabinet: 0x5a4733,
            frame: 0x68523b,
            insert: 0x7d6348,
            roughness: 0.928,
            metalness: 0.112
        }),

        trim: Object.freeze({
            silver: 0xc8cdd2,
            silverDark: 0x6e7378,
            brass: 0xc8a860,
            metalness: 0.816,
            roughness: 0.278
        }),

        pocket: Object.freeze({
            leather: 0x675645,
            rim: 0x7e6a3d
        }),

        cushion: Object.freeze({ tint: 0x0b4433 }),

        lighting: Object.freeze({
            hemisphereSky: 0x90acd4,
            hemisphereGround: 0x1c120c,
            hemisphereIntensity: 0.56,
            lampColor: 0xf2f4ff,
            lampIntensity: 203,
            auxColor: 0xffe4c4,
            auxIntensity: 82,
            rimColor: 0xb4d8ff,
            rimIntensity: 0.596,
            grazeColor: 0xffcf9a,
            grazeIntensity: 0.34,
            exposure: 0.952
        }),

        background: 0x06090c,
        fog: Object.freeze({ color: 0x06090c, near: 16.6, far: 32.4 }),

        accents: Object.freeze({ gold: true, sight: 0xe8dcc1 }),

        decor: Object.freeze({
            style: "premium",
            // The band at the table's outer edge (RailInsert).
            edgeBand: Object.freeze({ material: "insertWood" }),
            inlay: Object.freeze({
                visible: true, material: "sight",
                sockets: true, density: 1
            }),
            studs: Object.freeze({ visible: false, material: "brass" }),
            ornaments: Object.freeze({
                corners: 0, sidePockets: false, material: "silver"
            }),
            railAccent: Object.freeze({
                visible: true, material: "pocketShaft"
            }),
            pocket: Object.freeze({
                interiorLevel: 0.73, rim: "pocketLeather"
            })
        })
    }),

    // ---- 128 USDT : CAIRO NILE LOUNGE ----
    // Desert sand cloth, cedar rails and real brass, lit gold like
    // the river at dusk.
    cairo: Object.freeze({
        id: "cairo",
        name: "CAIRO NILE LOUNGE",
        premium: 8,

        // Its rail: material and inlay (RAIL_DESIGNS).
        railDesign: RAIL_DESIGNS.cairo,

        cloth: Object.freeze({
            key: "tournamentGreen",
            // DESERT SAND #ad8044 on the venue card.
            tint: 0x7c5622,
            roughness: 0.9811
        }),

        wood: Object.freeze({
            rail: 0x6c4d3e,
            cabinet: 0x5d4336,
            frame: 0x6c4d3e,
            insert: 0x835e4c,
            roughness: 0.923,
            metalness: 0.124
        }),

        trim: Object.freeze({
            silver: 0xd8c489,
            silverDark: 0x7d6a3c,
            brass: 0xd6a94e,
            metalness: 0.832,
            roughness: 0.261
        }),

        pocket: Object.freeze({
            leather: 0x645343,
            rim: 0x8c6f33
        }),

        cushion: Object.freeze({ tint: 0x6e4c1f }),

        lighting: Object.freeze({
            hemisphereSky: 0xa0a0bc,
            hemisphereGround: 0x2c1606,
            hemisphereIntensity: 0.55,
            lampColor: 0xffe4b6,
            lampIntensity: 209,
            auxColor: 0xffd49a,
            auxIntensity: 83,
            rimColor: 0xffd58c,
            rimIntensity: 0.612,
            grazeColor: 0xffbe5c,
            grazeIntensity: 0.36,
            exposure: 0.957
        }),

        background: 0x0b0804,
        fog: Object.freeze({ color: 0x0b0804, near: 16.2, far: 31.8 }),

        accents: Object.freeze({ gold: true, sight: 0xebdfc4 }),

        decor: Object.freeze({
            style: "premium",
            // The band at the table's outer edge (RailInsert).
            edgeBand: Object.freeze({ material: "brass" }),
            inlay: Object.freeze({
                visible: true, material: "sight",
                sockets: true, density: 1
            }),
            studs: Object.freeze({ visible: false, material: "brass" }),
            ornaments: Object.freeze({
                corners: 0, sidePockets: false, material: "silver"
            }),
            railAccent: Object.freeze({
                visible: true, material: "pocketShaft"
            }),
            pocket: Object.freeze({
                interiorLevel: 0.76, rim: "pocketLeather"
            })
        })
    }),

    // ---- 256 USDT : DUBAI SKY LOUNGE ----
    // Midnight blue cloth, dark walnut and gold throughout, a table
    // above the clouds.
    dubai: Object.freeze({
        id: "dubai",
        name: "DUBAI SKY LOUNGE",
        premium: 9,

        // Its rail: material and inlay (RAIL_DESIGNS).
        railDesign: RAIL_DESIGNS.dubai,

        cloth: Object.freeze({
            key: "tournamentGreen",
            // MIDNIGHT BLUE #24407a on the venue card.
            tint: 0x0a3060,
            roughness: 0.9784
        }),

        wood: Object.freeze({
            rail: 0x584e49,
            cabinet: 0x4c433f,
            frame: 0x584e49,
            insert: 0x6c5f59,
            roughness: 0.917,
            metalness: 0.136
        }),

        trim: Object.freeze({
            silver: 0xe6cf95,
            silverDark: 0x8a7440,
            brass: 0xe2b75a,
            metalness: 0.848,
            roughness: 0.244
        }),

        pocket: Object.freeze({
            leather: 0x615141,
            rim: 0x907539
        }),

        cushion: Object.freeze({ tint: 0x0e2c56 }),

        lighting: Object.freeze({
            hemisphereSky: 0x8098c4,
            hemisphereGround: 0x1d0f0c,
            hemisphereIntensity: 0.54,
            lampColor: 0xfff0d8,
            lampIntensity: 215,
            auxColor: 0xffdca6,
            auxIntensity: 83,
            rimColor: 0xffe1a0,
            rimIntensity: 0.628,
            grazeColor: 0xffc860,
            grazeIntensity: 0.38,
            exposure: 0.963
        }),

        background: 0x05080f,
        fog: Object.freeze({ color: 0x05080f, near: 15.8, far: 31.2 }),

        accents: Object.freeze({ gold: true, sight: 0xede1c6 }),

        decor: Object.freeze({
            style: "premium",
            // The band at the table's outer edge (RailInsert).
            edgeBand: Object.freeze({ material: "brass" }),
            inlay: Object.freeze({
                visible: true, material: "sight",
                sockets: true, density: 1
            }),
            studs: Object.freeze({ visible: true, material: "brass" }),
            ornaments: Object.freeze({
                corners: 0, sidePockets: false, material: "silver"
            }),
            railAccent: Object.freeze({
                visible: true, material: "pocketShaft"
            }),
            pocket: Object.freeze({
                interiorLevel: 0.79, rim: "pocketLeather"
            })
        })
    }),

    // ---- 512 USDT : SHANGHAI BUND CLUB ----
    // Jade cloth, rosewood rails and gold, with teal light off the
    // river.
    shanghai: Object.freeze({
        id: "shanghai",
        name: "SHANGHAI BUND CLUB",
        premium: 10,

        // Its rail: material and inlay (RAIL_DESIGNS).
        railDesign: RAIL_DESIGNS.shanghai,

        cloth: Object.freeze({
            key: "tournamentGreen",
            // JADE #2fa383 on the venue card.
            tint: 0x0b7458,
            roughness: 0.9757
        }),

        wood: Object.freeze({
            rail: 0x674742,
            cabinet: 0x593d39,
            frame: 0x674742,
            insert: 0x7f5751,
            roughness: 0.912,
            metalness: 0.148
        }),

        trim: Object.freeze({
            silver: 0xe2cc90,
            silverDark: 0x86703e,
            brass: 0xe0b45a,
            metalness: 0.864,
            roughness: 0.227
        }),

        pocket: Object.freeze({
            leather: 0x5d4e3f,
            rim: 0x987a3d
        }),

        cushion: Object.freeze({ tint: 0x0c664e }),

        lighting: Object.freeze({
            hemisphereSky: 0x84a8c0,
            hemisphereGround: 0x1c0c0c,
            hemisphereIntensity: 0.53,
            lampColor: 0xf6f6ee,
            lampIntensity: 221,
            auxColor: 0xffe0c0,
            auxIntensity: 84,
            rimColor: 0x7ff2d8,
            rimIntensity: 0.644,
            grazeColor: 0xffb0a0,
            grazeIntensity: 0.4,
            exposure: 0.968
        }),

        background: 0x030808,
        fog: Object.freeze({ color: 0x030808, near: 15.4, far: 30.6 }),

        accents: Object.freeze({ gold: true, sight: 0xf0e4c8 }),

        decor: Object.freeze({
            style: "luxury",
            // The band at the table's outer edge (RailInsert).
            edgeBand: Object.freeze({ material: "brass" }),
            inlay: Object.freeze({
                visible: true, material: "sight",
                sockets: true, density: 1
            }),
            studs: Object.freeze({ visible: true, material: "brass" }),
            ornaments: Object.freeze({
                corners: 4, sidePockets: false, material: "brass"
            }),
            railAccent: Object.freeze({
                visible: true, material: "brass"
            }),
            pocket: Object.freeze({
                interiorLevel: 0.82, rim: "pocketLeather"
            })
        })
    }),

    // ---- 1,024 USDT : PARIS ROOFTOP CLUB ----
    // Bordeaux cloth, chestnut timber and rose gold in a violet
    // dusk.
    paris: Object.freeze({
        id: "paris",
        name: "PARIS ROOFTOP CLUB",
        premium: 11,

        // Its rail: material and inlay (RAIL_DESIGNS).
        railDesign: RAIL_DESIGNS.paris,

        cloth: Object.freeze({
            key: "tournamentGreen",
            // BORDEAUX #84203c on the venue card.
            tint: 0x620c26,
            roughness: 0.973
        }),

        wood: Object.freeze({
            rail: 0x5a483a,
            cabinet: 0x4e3e33,
            frame: 0x5a483a,
            insert: 0x6f5948,
            roughness: 0.907,
            metalness: 0.16
        }),

        trim: Object.freeze({
            silver: 0xe8c0a8,
            silverDark: 0x8a6650,
            brass: 0xe0a882,
            metalness: 0.88,
            roughness: 0.21
        }),

        pocket: Object.freeze({
            leather: 0x5a4b3d,
            rim: 0xa47b5f
        }),

        cushion: Object.freeze({ tint: 0x560d22 }),

        lighting: Object.freeze({
            hemisphereSky: 0x9894c8,
            hemisphereGround: 0x200c12,
            hemisphereIntensity: 0.52,
            lampColor: 0xfff0e0,
            lampIntensity: 227,
            auxColor: 0xffdcc4,
            auxIntensity: 85,
            rimColor: 0xc9b0ff,
            rimIntensity: 0.66,
            grazeColor: 0xffb89a,
            grazeIntensity: 0.42,
            exposure: 0.973
        }),

        background: 0x08050b,
        fog: Object.freeze({ color: 0x08050b, near: 15, far: 30 }),

        accents: Object.freeze({ gold: true, sight: 0xf3e6ca }),

        decor: Object.freeze({
            style: "luxury",
            // The band at the table's outer edge (RailInsert).
            edgeBand: Object.freeze({ material: "brass" }),
            inlay: Object.freeze({
                visible: true, material: "sight",
                sockets: true, density: 1
            }),
            studs: Object.freeze({ visible: true, material: "brass" }),
            ornaments: Object.freeze({
                corners: 4, sidePockets: true, material: "brass"
            }),
            railAccent: Object.freeze({
                visible: true, material: "brass"
            }),
            pocket: Object.freeze({
                interiorLevel: 0.85, rim: "pocketLeather"
            })
        })
    }),

    // ---- 2,048 USDT : RIO CARNIVAL CLUB ----
    // Carnival violet cloth, jacaranda rails, gold and hot pink
    // light.
    rio: Object.freeze({
        id: "rio",
        name: "RIO CARNIVAL CLUB",
        premium: 12,

        // Its rail: material and inlay (RAIL_DESIGNS).
        railDesign: RAIL_DESIGNS.rio,

        cloth: Object.freeze({
            key: "tournamentGreen",
            // CARNIVAL VIOLET #7438cc on the venue card.
            tint: 0x4a1aa0,
            roughness: 0.9703
        }),

        wood: Object.freeze({
            rail: 0x554447,
            cabinet: 0x4a3b3d,
            frame: 0x554447,
            insert: 0x6a5559,
            roughness: 0.901,
            metalness: 0.172
        }),

        trim: Object.freeze({
            silver: 0xecd498,
            silverDark: 0x8e7842,
            brass: 0xe8bc5c,
            metalness: 0.896,
            roughness: 0.193
        }),

        pocket: Object.freeze({
            leather: 0x57493a,
            rim: 0xa58641
        }),

        cushion: Object.freeze({ tint: 0x42188e }),

        lighting: Object.freeze({
            hemisphereSky: 0x9a8cc8,
            hemisphereGround: 0x260a16,
            hemisphereIntensity: 0.51,
            lampColor: 0xfff2e6,
            lampIntensity: 233,
            auxColor: 0xffd8c0,
            auxIntensity: 85,
            rimColor: 0xff70c8,
            rimIntensity: 0.676,
            grazeColor: 0xffa040,
            grazeIntensity: 0.44,
            exposure: 0.979
        }),

        background: 0x0a0409,
        fog: Object.freeze({ color: 0x0a0409, near: 14.6, far: 29.4 }),

        accents: Object.freeze({ gold: true, sight: 0xf5e9cc }),

        decor: Object.freeze({
            style: "luxury",
            // The band at the table's outer edge (RailInsert).
            edgeBand: Object.freeze({ material: "brass" }),
            inlay: Object.freeze({
                visible: true, material: "sight",
                sockets: true, density: 1
            }),
            studs: Object.freeze({ visible: true, material: "brass" }),
            ornaments: Object.freeze({
                corners: 4, sidePockets: true, material: "brass"
            }),
            railAccent: Object.freeze({
                visible: true, material: "brass"
            }),
            pocket: Object.freeze({
                interiorLevel: 0.88, rim: "pocketLeather"
            })
        })
    }),

    // ---- 4,096 USDT : ISTANBUL BOSPHORUS HALL ----
    // Pistachio cloth, warm walnut and antique gold, turquoise light
    // off the strait.
    istanbul: Object.freeze({
        id: "istanbul",
        name: "ISTANBUL BOSPHORUS HALL",
        premium: 13,

        // Its rail: material and inlay (RAIL_DESIGNS).
        railDesign: RAIL_DESIGNS.istanbul,

        cloth: Object.freeze({
            key: "tournamentGreen",
            // PISTACHIO #75923a on the venue card.
            tint: 0x506a1c,
            roughness: 0.9676
        }),

        wood: Object.freeze({
            rail: 0x524339,
            cabinet: 0x473a31,
            frame: 0x524339,
            insert: 0x685448,
            roughness: 0.896,
            metalness: 0.184
        }),

        trim: Object.freeze({
            silver: 0xe0c88c,
            silverDark: 0x86703c,
            brass: 0xdcb055,
            metalness: 0.912,
            roughness: 0.176
        }),

        pocket: Object.freeze({
            leather: 0x544638,
            rim: 0xae8b43
        }),

        cushion: Object.freeze({ tint: 0x475e1a }),

        lighting: Object.freeze({
            hemisphereSky: 0x86a4c4,
            hemisphereGround: 0x1c1008,
            hemisphereIntensity: 0.5,
            lampColor: 0xffecd0,
            lampIntensity: 238,
            auxColor: 0xffdcb0,
            auxIntensity: 86,
            rimColor: 0x80e6e6,
            rimIntensity: 0.692,
            grazeColor: 0xffb860,
            grazeIntensity: 0.46,
            exposure: 0.984
        }),

        background: 0x020607,
        fog: Object.freeze({ color: 0x020607, near: 14.2, far: 28.8 }),

        accents: Object.freeze({ gold: true, sight: 0xf8ebcf }),

        decor: Object.freeze({
            style: "elite",
            // The band at the table's outer edge (RailInsert).
            edgeBand: Object.freeze({ material: "brass" }),
            inlay: Object.freeze({
                visible: true, material: "brass",
                sockets: true, density: 1
            }),
            studs: Object.freeze({ visible: true, material: "brass" }),
            ornaments: Object.freeze({
                corners: 4, sidePockets: true, material: "brass"
            }),
            railAccent: Object.freeze({
                visible: true, material: "brass"
            }),
            pocket: Object.freeze({
                interiorLevel: 0.91, rim: "pocketLeather"
            })
        })
    }),

    // ---- 8,192 USDT : VENICE MASQUERADE HALL ----
    // Plum cloth, mahogany and gold by candlelight.
    venice: Object.freeze({
        id: "venice",
        name: "VENICE MASQUERADE HALL",
        premium: 14,

        // Its rail: material and inlay (RAIL_DESIGNS).
        railDesign: RAIL_DESIGNS.venice,

        cloth: Object.freeze({
            key: "tournamentGreen",
            // MASQUERADE PLUM #64256a on the venue card.
            tint: 0x44104c,
            roughness: 0.9649
        }),

        wood: Object.freeze({
            rail: 0x5c3d35,
            cabinet: 0x50352e,
            frame: 0x5c3d35,
            insert: 0x754d44,
            roughness: 0.891,
            metalness: 0.196
        }),

        trim: Object.freeze({
            silver: 0xf0d79c,
            silverDark: 0x947c42,
            brass: 0xecc05e,
            metalness: 0.928,
            roughness: 0.159
        }),

        pocket: Object.freeze({
            leather: 0x514336,
            rim: 0xb29147
        }),

        cushion: Object.freeze({ tint: 0x3c1044 }),

        lighting: Object.freeze({
            hemisphereSky: 0x8e8cbc,
            hemisphereGround: 0x200a10,
            hemisphereIntensity: 0.49,
            lampColor: 0xffe6c8,
            lampIntensity: 244,
            auxColor: 0xffd0a0,
            auxIntensity: 87,
            rimColor: 0xffc48c,
            rimIntensity: 0.708,
            grazeColor: 0xffa858,
            grazeIntensity: 0.48,
            exposure: 0.989
        }),

        background: 0x070307,
        fog: Object.freeze({ color: 0x070307, near: 13.8, far: 28.2 }),

        accents: Object.freeze({ gold: true, sight: 0xfbeed1 }),

        decor: Object.freeze({
            style: "elite",
            // The band at the table's outer edge (RailInsert).
            edgeBand: Object.freeze({ material: "brass" }),
            inlay: Object.freeze({
                visible: true, material: "brass",
                sockets: true, density: 1
            }),
            studs: Object.freeze({ visible: true, material: "brass" }),
            ornaments: Object.freeze({
                corners: 4, sidePockets: true, material: "brass"
            }),
            railAccent: Object.freeze({
                visible: true, material: "brass"
            }),
            pocket: Object.freeze({
                interiorLevel: 0.94, rim: "pocketLeather"
            })
        })
    }),

    // ---- 16,384 USDT : MONACO RIVIERA CLUB ----
    // Riviera rose cloth, cool ebony rails and platinum, bright as a
    // harbour afternoon.
    monaco: Object.freeze({
        id: "monaco",
        name: "MONACO RIVIERA CLUB",
        premium: 15,

        // Its rail: material and inlay (RAIL_DESIGNS).
        railDesign: RAIL_DESIGNS.monaco,

        cloth: Object.freeze({
            key: "tournamentGreen",
            // RIVIERA ROSE #c46e80 on the venue card.
            tint: 0x94404f,
            roughness: 0.9622
        }),

        wood: Object.freeze({
            rail: 0x424040,
            cabinet: 0x3a3737,
            frame: 0x424040,
            insert: 0x555252,
            roughness: 0.885,
            metalness: 0.208
        }),

        trim: Object.freeze({
            silver: 0xe8ecf0,
            silverDark: 0x8a9096,
            brass: 0xe8d8a8,
            metalness: 0.944,
            roughness: 0.142
        }),

        pocket: Object.freeze({
            leather: 0x4d4134,
            rim: 0xa49877
        }),

        cushion: Object.freeze({ tint: 0x833947 }),

        lighting: Object.freeze({
            hemisphereSky: 0x88a2cc,
            hemisphereGround: 0x180c0c,
            hemisphereIntensity: 0.48,
            lampColor: 0xf8f8ff,
            lampIntensity: 250,
            auxColor: 0xffe8d8,
            auxIntensity: 87,
            rimColor: 0x9fd2ff,
            rimIntensity: 0.724,
            grazeColor: 0xffd0a8,
            grazeIntensity: 0.5,
            exposure: 0.995
        }),

        background: 0x020406,
        fog: Object.freeze({ color: 0x020406, near: 13.4, far: 27.6 }),

        accents: Object.freeze({ gold: true, sight: 0xfdf1d3 }),

        decor: Object.freeze({
            style: "elite",
            // The band at the table's outer edge (RailInsert).
            edgeBand: Object.freeze({ material: "silver" }),
            inlay: Object.freeze({
                visible: true, material: "brass",
                sockets: true, density: 1
            }),
            studs: Object.freeze({ visible: true, material: "brass" }),
            ornaments: Object.freeze({
                corners: 4, sidePockets: true, material: "brass"
            }),
            railAccent: Object.freeze({
                visible: true, material: "brass"
            }),
            pocket: Object.freeze({
                interiorLevel: 0.97, rim: "pocketLeather"
            })
        })
    }),

    // ---- 32,768 USDT : MANHATTAN PENTHOUSE ----
    // Black and gold: charcoal cloth, black timber, heavy gold, a
    // table in a spotlight in a private room.
    manhattan: Object.freeze({
        id: "manhattan",
        name: "MANHATTAN PENTHOUSE",
        premium: 16,

        // Its rail: material and inlay (RAIL_DESIGNS).
        railDesign: RAIL_DESIGNS.manhattan,

        cloth: Object.freeze({
            key: "tournamentGreen",
            // BLACK & GOLD #2a2a2a on the venue card.
            tint: 0x2e2e30,
            roughness: 0.9595
        }),

        wood: Object.freeze({
            rail: 0x443c39,
            cabinet: 0x38322f,
            frame: 0x443c39,
            insert: 0x564d49,
            roughness: 0.88,
            metalness: 0.22
        }),

        trim: Object.freeze({
            silver: 0xf5dda0,
            silverDark: 0x9c8342,
            brass: 0xf0c65c,
            metalness: 0.96,
            roughness: 0.125
        }),

        pocket: Object.freeze({
            leather: 0x4a3e32,
            rim: 0xbe9d49
        }),

        cushion: Object.freeze({ tint: 0x262628 }),

        lighting: Object.freeze({
            hemisphereSky: 0x7c94c6,
            hemisphereGround: 0x18100a,
            hemisphereIntensity: 0.47,
            lampColor: 0xfff8ea,
            lampIntensity: 256,
            auxColor: 0xffd899,
            auxIntensity: 88,
            rimColor: 0xc0d4ff,
            rimIntensity: 0.74,
            grazeColor: 0xffae44,
            grazeIntensity: 0.52,
            exposure: 1
        }),

        background: 0x020305,
        fog: Object.freeze({ color: 0x020305, near: 13, far: 27 }),

        accents: Object.freeze({ gold: true, sight: 0xfff3d5 }),

        decor: Object.freeze({
            style: "elite",
            // The band at the table's outer edge (RailInsert).
            edgeBand: Object.freeze({ material: "brass" }),
            inlay: Object.freeze({
                visible: true, material: "brass",
                sockets: true, density: 1
            }),
            studs: Object.freeze({ visible: true, material: "brass" }),
            ornaments: Object.freeze({
                corners: 4, sidePockets: true, material: "brass"
            }),
            railAccent: Object.freeze({
                visible: true, material: "brass"
            }),
            pocket: Object.freeze({
                interiorLevel: 1, rim: "pocketLeather"
            })
        })
    })

});

/** Every environment id, in ascending premium order. */
export function environmentIds() {

    return Object.values(TABLE_ENVIRONMENTS)
        .sort((a, b) => a.premium - b.premium)
        .map((e) => e.id);

}

/**
 * @param {string} id
 * @returns {object} the environment, or the default. Never null:
 *   an unknown id must still produce a playable table, and a
 *   missing venue is a cosmetic problem, not a reason to fail a
 *   paid match.
 */
export function findEnvironment(id) {

    if (typeof id === "string" &&
        Object.prototype.hasOwnProperty.call(
            TABLE_ENVIRONMENTS, id)) {

        return TABLE_ENVIRONMENTS[id];

    }

    return TABLE_ENVIRONMENTS[DEFAULT_ENVIRONMENT_ID];

}

/**
 * The venue for a stake, chosen from the entry fee the SERVER
 * reported.
 *
 * This is the only function the gameplay path calls. Deriving
 * the look from the authoritative amount - rather than from the
 * tier the client happened to click - is what guarantees both
 * players in a match see the same room, including one who
 * reconnects into a match they did not queue for in this tab.
 *
 * @param {number} entryFeeUnits - smallest units, from the
 *   server's paidGame:started payload.
 * @returns {object} an environment, always.
 */
export function environmentForEntryFee(entryFeeUnits) {

    if (!Number.isInteger(entryFeeUnits)) {
        return findEnvironment(DEFAULT_ENVIRONMENT_ID);
    }

    const tier = STAKE_TIERS.find(
        (t) => t.entryFeeUnits === entryFeeUnits);

    return findEnvironment(
        tier ? tier.environment : DEFAULT_ENVIRONMENT_ID);

}

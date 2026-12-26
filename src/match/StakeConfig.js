import { UNITS_PER_USDT } from "../shared/money.js";

// ============================================================
// STAKE CONFIGURATION - PRESENTATION ONLY
// ============================================================
//
// The stake tiers the lobby offers, what each one costs, and
// what it looks like.
//
// ---- READ THIS BEFORE USING ANY NUMBER HERE ----
//
// Nothing in this file decides money. It decides what a player
// is SHOWN. The server is the only authority for:
//
//   * whether a stake exists at all
//       server/config/stakes.js -> isAllowedEntryFee()
//   * whether the player can afford it
//       the wallet row, under FOR UPDATE
//   * how much is escrowed, and to whom it settles
//       MatchmakingService / MatchSettlementService
//
// A client that edits these constants gets a lobby showing a
// stake the server refuses. It does not get a cheap match. Every
// entryFeeUnits below MUST also appear in the server allowlist,
// or the tier is unplayable - that pairing is asserted by
// StakeConfigTest.
//
// ---- units ----
// Smallest units, integer only. 1 USDT = 1,000,000. Never a
// float: money is BIGINT end to end and a float would silently
// lose precision. Every calculation below is integer arithmetic
// for the same reason.

/**
 * Platform fee in basis points.
 *
 * ---- 1000 (10%), DECIDED 2026-12-06 (Javed) ----
 *
 * The platform keeps 10% of the pot in 1v1 and in tournaments.
 * The fee is taken server-side (MatchSettlementService /
 * TournamentService via shared/constants/PlatformFee.js) and
 * recorded in the `platform_fees` table (migration 037); the
 * winner of a 1v1 at 2 USDT each therefore receives 3.60 USDT,
 * and the lobby advertises exactly that.
 *
 * NOTE (corrected 2026-12-13): this comment previously claimed
 * the fee was ZERO, that settlement paid the FULL pot and that
 * no house wallet existed. That was stale — the fee was decided
 * on 2026-12-06 and the constant stayed 1000 throughout. The
 * stale comment misled the settlement test pins into asserting
 * whole-pot payouts; do not "fix" this constant back to zero
 * without a new product decision and a matching change to the
 * server settlement code, the fee ledger and StakeConfigTest.
 */
export const PLATFORM_FEE_BPS = 1000;

const BPS_DIVISOR = 10_000;

// ---- THE DISPLAYED FEE (2026-12-14) ----
//
// Since migration 056 the fee settlement charges is
// admin-configurable (PlatformConfigService, default 1000,
// bounds 0-5000). The figures in this file are DISPLAY only,
// so they must follow the configured value or the lobby
// advertises a prize settlement will not pay. main3d fetches
// the public fee (GET /api/lobby/fee, fee bps only - the
// win-target bands never leave the server, decision #9) once
// at startup and hands it to setDisplayFeeBps(); every helper
// below then works at that fee. Until the fetch lands - and
// forever if it fails - the display fee is the 1000 default,
// and nothing blocks on the fetch.
export const DISPLAY_FEE_BPS_MIN = 0;
export const DISPLAY_FEE_BPS_MAX = 5000;

let displayFeeBps = PLATFORM_FEE_BPS;

/** The fee every display figure below is worked out at. */
export function getDisplayFeeBps() {
    return displayFeeBps;
}

/**
 * Adopt the server's configured fee for display. Only an
 * integer inside the admin bounds (0-5000, the same bounds
 * PlatformConfigService enforces) is accepted; anything else
 * leaves the current display fee untouched.
 *
 * @returns {boolean} whether the value was adopted
 */
export function setDisplayFeeBps(bps) {
    if (!Number.isInteger(bps) ||
        bps < DISPLAY_FEE_BPS_MIN || bps > DISPLAY_FEE_BPS_MAX) {
        return false;
    }
    displayFeeBps = bps;
    return true;
}

/** Back to the 1000 default (tests, and a fresh page). */
export function resetDisplayFeeBps() {
    displayFeeBps = PLATFORM_FEE_BPS;
}

/** A caller-supplied fee, or the display fee when unusable. */
function feeOrDisplay(bps) {
    return Number.isInteger(bps) &&
        bps >= DISPLAY_FEE_BPS_MIN && bps <= DISPLAY_FEE_BPS_MAX
        ? bps
        : displayFeeBps;
}

/**
 * Two players, one pot.
 *
 * A 1v1 match is exactly two entry fees. Kept named rather than
 * inline so the assumption is visible if a 4-player mode ever
 * arrives.
 */
export const PLAYERS_PER_MATCH = 2;

/**
 * The venues, cheapest first.
 *
 * ---- 2026-12-07: SIXTEEN CITY VENUES ----
 *
 * The five tiers (POOL HALL 2 USDT up to HIGH ROLLER 50 USDT)
 * became sixteen venues named after cities. The owner named eleven
 * and asked for more in the same style; the names are our own, not
 * another game's. Entry starts at 1 USDT and doubles at every venue,
 * so venue n costs 2^(n-1) USDT and the last, MANHATTAN PENTHOUSE,
 * is 32,768 USDT.
 *
 * `id` and `environment` are the same slug. `id` names the lobby
 * card (.p3d-room--<id>) and `environment` names the table the
 * match is played on (TableEnvironmentConfig), the art on the card
 * (venueArt.js) and nothing else. The lobby never reads money from
 * either - the server decides the fee from its own allowlist.
 */
const usdt = (n) => n * UNITS_PER_USDT;

export const STAKE_TIERS = Object.freeze([
    Object.freeze({
        id: "london",
        name: "DOWNTOWN LONDON",
        subtitle: "Where every legend starts",
        entryFeeUnits: usdt(1),
        environment: "london",
        tier: 1
    }),
    Object.freeze({
        id: "sydney",
        name: "SYDNEY HARBOUR LOUNGE",
        subtitle: "Harbour lights, fast cloth",
        entryFeeUnits: usdt(2),
        environment: "sydney",
        tier: 2
    }),
    Object.freeze({
        id: "lisbon",
        name: "LISBON SUMMER CLUB",
        subtitle: "Sunset over the river",
        entryFeeUnits: usdt(4),
        environment: "lisbon",
        tier: 3
    }),
    Object.freeze({
        id: "tokyo",
        name: "TOKYO LANTERN HALL",
        subtitle: "Paper lanterns, quiet focus",
        entryFeeUnits: usdt(8),
        environment: "tokyo",
        tier: 4
    }),
    Object.freeze({
        id: "las-vegas",
        name: "LAS VEGAS NEON ROOM",
        subtitle: "The Strip never sleeps",
        entryFeeUnits: usdt(16),
        environment: "las-vegas",
        tier: 5
    }),
    Object.freeze({
        id: "jakarta",
        name: "JAKARTA RING OF FIRE",
        subtitle: "Volcano glow on the skyline",
        entryFeeUnits: usdt(32),
        environment: "jakarta",
        tier: 6
    }),
    Object.freeze({
        id: "toronto",
        name: "TORONTO LAKESHORE SUITE",
        subtitle: "Lake views, sharp angles",
        entryFeeUnits: usdt(64),
        environment: "toronto",
        tier: 7
    }),
    Object.freeze({
        id: "cairo",
        name: "CAIRO NILE LOUNGE",
        subtitle: "Pyramids by moonlight",
        entryFeeUnits: usdt(128),
        environment: "cairo",
        tier: 8
    }),
    Object.freeze({
        id: "dubai",
        name: "DUBAI SKY LOUNGE",
        subtitle: "A table above the clouds",
        entryFeeUnits: usdt(256),
        environment: "dubai",
        tier: 9
    }),
    Object.freeze({
        id: "shanghai",
        name: "SHANGHAI BUND CLUB",
        subtitle: "Riverfront neon, old money",
        entryFeeUnits: usdt(512),
        environment: "shanghai",
        tier: 10
    }),
    Object.freeze({
        id: "paris",
        name: "PARIS ROOFTOP CLUB",
        subtitle: "Rooftops and the iron tower",
        entryFeeUnits: usdt(1024),
        environment: "paris",
        tier: 11
    }),
    Object.freeze({
        id: "rio",
        name: "RIO CARNIVAL CLUB",
        subtitle: "The carnival never stops",
        entryFeeUnits: usdt(2048),
        environment: "rio",
        tier: 12
    }),
    Object.freeze({
        id: "istanbul",
        name: "ISTANBUL BOSPHORUS HALL",
        subtitle: "Where two continents meet",
        entryFeeUnits: usdt(4096),
        environment: "istanbul",
        tier: 13
    }),
    Object.freeze({
        id: "venice",
        name: "VENICE MASQUERADE HALL",
        subtitle: "Masks on, cues out",
        entryFeeUnits: usdt(8192),
        environment: "venice",
        tier: 14
    }),
    Object.freeze({
        id: "monaco",
        name: "MONACO RIVIERA CLUB",
        subtitle: "Yachts, cliffs and nerve",
        entryFeeUnits: usdt(16384),
        environment: "monaco",
        tier: 15
    }),
    Object.freeze({
        id: "manhattan",
        name: "MANHATTAN PENTHOUSE",
        subtitle: "The top of the city",
        entryFeeUnits: usdt(32768),
        environment: "manhattan",
        tier: 16
    })
]);

/** The tier a lobby opens on, and the one legacy callers get. */
export const DEFAULT_STAKE_ID = "london";

/**
 * @param {string} id
 * @returns {object|null} the tier, or null - never a default.
 *   A caller asking for a stake that does not exist has a bug,
 *   and silently substituting a different price would be the
 *   worst possible way to report it.
 */
export function findStake(id) {

    if (typeof id !== "string") {
        return null;
    }

    return STAKE_TIERS.find((t) => t.id === id) || null;

}

/**
 * Reverse lookup, for rendering a match the server named by
 * amount rather than by tier id.
 *
 * @param {number} units
 * @returns {object|null}
 */
export function findStakeByEntryFee(units) {

    if (!Number.isInteger(units)) {
        return null;
    }

    return STAKE_TIERS.find((t) => t.entryFeeUnits === units)
        || null;

}

/** The default tier object. */
export function defaultStake() {
    return findStake(DEFAULT_STAKE_ID);
}

/**
 * Total pot for a tier: every player's entry fee.
 *
 * @param {object} tier
 * @returns {number} smallest units
 */
export function potUnits(tier) {

    if (!tier || !Number.isInteger(tier.entryFeeUnits)) {
        return 0;
    }

    return tier.entryFeeUnits * PLAYERS_PER_MATCH;

}

/**
 * The platform's cut of the pot.
 *
 * Integer division, so the fee is always a whole number of units
 * and the house never takes a fraction it cannot represent. The
 * remainder stays with the winner rather than vanishing.
 *
 * @param {object} tier
 * @returns {number} smallest units
 */
export function platformFeeUnits(tier, feeBps) {

    const pot = potUnits(tier);

    return Math.floor((pot * feeOrDisplay(feeBps)) / BPS_DIVISOR);

}

/**
 * What the winner is shown before the match.
 *
 * Indicative only. The authoritative payout is whatever
 * MatchSettlementService writes to the wallet.
 *
 * @param {object} tier
 * @returns {number} smallest units
 */
export function winnerPrizeUnits(tier, feeBps) {
    return potUnits(tier) - platformFeeUnits(tier, feeBps);
}

// ============================================================
// LOBBY MODES - 2X / 4X / 8X / 16X
// ============================================================
//
// A mode is how many players put in the same entry fee. 2X is a
// normal one-on-one match; 4X, 8X and 16X are knockouts of that
// many players (server: TournamentService.quickJoin), winner takes
// all. The multiplier is the POT, so the winner gets the pot minus
// the 10% platform fee: 1.8x, 3.6x, 7.2x, 14.4x the entry.
export const LOBBY_MODES = Object.freeze([
    Object.freeze({ id: "2x", size: 2, label: "2X", kind: "MATCH",
        title: "1v1 · 2 PLAYERS" }),
    Object.freeze({ id: "4x", size: 4, label: "4X", kind: "KNOCKOUT",
        title: "1v3 · 4 PLAYERS" }),
    Object.freeze({ id: "8x", size: 8, label: "8X", kind: "KNOCKOUT",
        title: "1v7 · 8 PLAYERS" }),
    Object.freeze({ id: "16x", size: 16, label: "16X", kind: "KNOCKOUT",
        title: "1v15 · 16 PLAYERS" })
]);

export const DEFAULT_MODE_ID = "2x";

export function findMode(id) {
    return LOBBY_MODES.find((m) => m.id === id) || null;
}

/**
 * What the winner receives for one entry fee in a mode of `size`
 * players: the pot minus the platform fee, floored the way the
 * server floors it (MatchSettlementService / netPoolUnits).
 * Display only - the server computes the real payout.
 */
export function modePrizeUnits(entryFeeUnits, size, feeBps) {
    if (!Number.isInteger(entryFeeUnits) || !Number.isInteger(size)) {
        return 0;
    }
    const pot = entryFeeUnits * size;
    return pot - Math.floor((pot * feeOrDisplay(feeBps)) / BPS_DIVISOR);
}

/**
 * The platform fee as a player reads it: "10%". From the same
 * PLATFORM_FEE_BPS every prize figure here is worked out with, so
 * the words and the numbers cannot disagree (2026-12-08).
 */
export function platformFeePercentText(feeBps) {
    const percent = feeOrDisplay(feeBps) / 100;
    const text = Number.isInteger(percent)
        ? String(percent)
        : percent.toFixed(2).replace(/0$/, "");
    return `${text}%`;
}

/** "1.8×", "3.6×" ... the winner's multiple of the entry. */
export function modeWinnerMultiple(size, feeBps) {
    const multiple =
        (size * (BPS_DIVISOR - feeOrDisplay(feeBps))) / BPS_DIVISOR;
    // Exact to 4dp (size x bps); trailing zeros trimmed so the
    // default still reads "1.8x" and a 250 bps fee reads "1.95x",
    // never a rounded "2.0x" the pot does not pay.
    const text = Number.isInteger(multiple)
        ? String(multiple)
        : multiple.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
    return `${text}×`;
}

/**
 * Can this balance cover the entry fee?
 *
 * A balance that is not a finite integer - unknown, unfetched,
 * malformed - is NOT treated as zero. It returns null meaning
 * "cannot say", so the caller can choose to leave the room open
 * and let the server decide, rather than locking a player out
 * because a request failed.
 *
 * @param {object} tier
 * @param {number} balanceUnits
 * @returns {boolean|null}
 */
export function canAfford(tier, balanceUnits) {

    if (!tier || !Number.isInteger(tier.entryFeeUnits)) {
        return false;
    }

    if (!Number.isInteger(balanceUnits)) {
        return null;
    }

    return balanceUnits >= tier.entryFeeUnits;

}

/**
 * How much more is needed, for the "Need X more" line.
 *
 * @param {object} tier
 * @param {number} balanceUnits
 * @returns {number} 0 when affordable or unknown
 */
export function shortfallUnits(tier, balanceUnits) {

    if (canAfford(tier, balanceUnits) !== false) {
        return 0;
    }

    return tier.entryFeeUnits - balanceUnits;

}

/**
 * Every tier decorated with its prize and affordability, in the
 * order the lobby renders them.
 *
 * @param {number} balanceUnits - may be non-integer/unknown.
 * @returns {Array<object>}
 */
export function describeStakes(balanceUnits, feeBps) {

    return STAKE_TIERS.map((tier) => {

        const affordable = canAfford(tier, balanceUnits);

        return {
            tier,
            id: tier.id,
            entryFeeUnits: tier.entryFeeUnits,
            potUnits: potUnits(tier),
            prizeUnits: winnerPrizeUnits(tier, feeBps),
            environment: tier.environment,

            // null means "balance unknown" - render it playable
            // and let the server refuse if it must.
            affordable,
            locked: affordable === false,
            shortfallUnits: shortfallUnits(tier, balanceUnits)
        };

    });

}

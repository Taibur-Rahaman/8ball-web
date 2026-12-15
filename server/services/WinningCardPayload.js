// ============================================================
// WINNING-CARD FIELDS FOR pool:gameOver (Wave 4, 2026-12-15)
// ============================================================
//
// Wave 2's card (src/game3d/ui/winningCard.js) renders a
// score and a best-shot still only when the settled payload
// carries `score` / `opponentScore` / `bestShotImageUrl` -
// and the settled payload carried none of them, so both
// lines silently never appeared. This module is the server
// derivation settlePaidMatch (and the durable-sweep /
// terminal-outcome emits) spread into the settled payload.
//
// ---- SCORE ----
// Group balls down, the classic 8-ball score: the winner's
// group count (0-7) against the opponent's, from the live
// rules state when the caller still holds the game, else
// reconstructed from the recorded shots (each shot's table
// carries the shooter's group; the union of potted balls is
// the table's history). The 8 itself is not counted - a
// cleared group reads 7, as the card's own example does.
//
// When no group was ever assigned (an early forfeit, a
// first-shot 8), there is no group score to report, so the
// fallback is balls potted BY each player from the shot
// feed - still the server's own record, never a client's.
// When the match has no recorded shots at all, both scores
// are null and the card omits the line, exactly as before.
//
// ---- BEST-SHOT STILL ----
// There is no server image infra and no stored frame to
// point at (the replay clip is a frame spec, not a picture),
// so the still is a small SVG table diagram of the winner's
// best-rated potting shot - pre-shot ball positions, cue,
// first-contact ball ringed, called pocket ringed - as a
// data: URI the card's image loader draws like any other
// still. Every value in it is a validated number from the
// server's shot record; no name or client string reaches
// the SVG. A winner whose best shot potted nothing (or who
// took no rateable shot) gets null, not a picture of a miss
// labelled "best".
//
// ---- FEATURED BADGE ----
// The card also renders payload.featuredBadge (the winner's
// slot-1 badge, plan §3), but no producer ever sent it: the
// settlement progression rows do not join user_badges (that
// join inside the settlement transaction would defeat the
// savepoint guard that keeps a missing badge table from
// aborting a payout), and this builder did not add the
// field. Callers now pass the winner's slot-1 badge id,
// read best-effort AFTER commit via
// BadgeService.featuredBadgeForUsers (which itself reads a
// pre-061 database as "nobody features anything"), or the
// builder lifts it from progression.winner when a caller
// already carries it there. The id is validated to the same
// shape every other featuredBadge payload uses; anything
// else is null, never a string the card would print raw
// from an untrusted source.
//
// Nothing here decides money, a winner or a rule. It reports
// a match the settlement already committed, and it never
// throws into that settlement: any malformed input degrades
// to nulls.

import { summarizeMatchShots, POCKETS } from "./ShotStatsFeed.js";
import { bestShotIn } from "./BestShotService.js";

const SOLIDS = Object.freeze([1, 2, 3, 4, 5, 6, 7]);
const STRIPES = Object.freeze([9, 10, 11, 12, 13, 14, 15]);

const groupBalls = (group) =>
    group === "SOLIDS" ? SOLIDS
        : group === "STRIPES" ? STRIPES : null;

const opposingGroup = (group) =>
    group === "SOLIDS" ? "STRIPES"
        : group === "STRIPES" ? "SOLIDS" : null;

const isGroup = (group) => group === "SOLIDS" || group === "STRIPES";

/** Groups by user id: live rules first, recorded tables else. */
function groupsByUserId(game, recordedShots) {
    const groups = {};

    const userIds = game && Array.isArray(game.userIds)
        ? game.userIds : [];
    const players = game && game.rules &&
        Array.isArray(game.rules.players)
        ? game.rules.players : [];

    userIds.forEach((userId, index) => {
        const group = players[index] && players[index].group;
        if (typeof userId === "string" && isGroup(group)) {
            groups[userId] = group;
        }
    });

    // A recorded shot's table.group is the SHOOTER's group at
    // that shot; the last word per shooter is their group.
    for (const shot of recordedShots) {
        const group = shot && shot.table && shot.table.group;
        if (shot && typeof shot.userId === "string" &&
            isGroup(group)) {
            groups[shot.userId] = group;
        }
    }

    return groups;
}

/** Every ball that went down: live rules, else shot union. */
function pottedUnion(game, recordedShots) {
    const live = game && game.rules &&
        Array.isArray(game.rules.pottedBalls)
        ? game.rules.pottedBalls : null;

    if (live) {
        return new Set(
            live.filter((n) => Number.isInteger(n)));
    }

    const down = new Set();
    for (const shot of recordedShots) {
        const potted = shot && Array.isArray(shot.potted)
            ? shot.potted : [];
        for (const n of potted) {
            if (Number.isInteger(n)) {
                down.add(n);
            }
        }
    }
    return down;
}

function scoreFields({ winnerId, opponentId, game,
    recordedShots, shotFeed }) {

    const groups = groupsByUserId(game, recordedShots);
    const winnerGroup = groups[winnerId] || null;
    const opponentGroup = (opponentId && groups[opponentId]) ||
        opposingGroup(winnerGroup);

    if (winnerGroup) {
        const down = pottedUnion(game, recordedShots);
        const count = (group) => groupBalls(group)
            .filter((n) => down.has(n)).length;
        return {
            score: count(winnerGroup),
            opponentScore: opponentGroup
                ? count(opponentGroup) : null
        };
    }

    // No group was assigned: balls potted by each shooter.
    // An absent stats entry with shots on record means that
    // player took no shot - 0 is the truth, not a gap.
    const stats = shotFeed && shotFeed.statsByUserId;
    if (stats && Number(shotFeed.shotCount) > 0 &&
        Object.keys(stats).length > 0) {
        const pots = (userId) => {
            const entry = userId && stats[userId];
            return entry && Number.isFinite(entry.pots)
                ? entry.pots : 0;
        };
        return {
            score: pots(winnerId),
            opponentScore: opponentId ? pots(opponentId) : null
        };
    }

    return { score: null, opponentScore: null };
}

// Ball colours by number, the standard set. Stripes draw as
// a white ball with a coloured band (a thick ring here).
const BALL_COLOURS = Object.freeze({
    1: "#f6c90e", 2: "#2456c8", 3: "#d42a2a", 4: "#6b2fa0",
    5: "#e67e22", 6: "#1e8449", 7: "#7b241c", 8: "#111111",
    9: "#f6c90e", 10: "#2456c8", 11: "#d42a2a", 12: "#6b2fa0",
    13: "#e67e22", 14: "#1e8449", 15: "#7b241c"
});

/**
 * The best-shot still: an SVG table diagram as a data: URI,
 * or null. Pure. `shot` is one ShotRecorder entry (pre-shot
 * table, first contact, called pocket); only its validated
 * numbers are drawn.
 */
export function bestShotStillDataUri(shot) {

    const table = shot && shot.table;
    if (!table || !table.cue ||
        !Number.isFinite(table.cue.x) ||
        !Number.isFinite(table.cue.z) ||
        !Array.isArray(table.balls)) {
        return null;
    }

    // Play area x [-2.4, 2.4], z [-4.8, 4.8] (ShotStatsFeed
    // TABLE_PLAY_WIDTH / LENGTH) onto a 480x880 portrait
    // table at one uniform scale, margin 40 all round.
    const scale = 400 / 4.8;
    const px = (x) => (240 + x * scale).toFixed(1);
    const pz = (z) => (440 + z * scale).toFixed(1);
    const r = 12;

    const parts = [
        `<svg xmlns="http://www.w3.org/2000/svg" ` +
            `width="480" height="880" viewBox="0 0 480 880">`,
        `<rect width="480" height="880" fill="#5b3a1e"/>`,
        `<rect x="40" y="40" width="400" height="800" ` +
            `fill="#14663a"/>`
    ];

    POCKETS.forEach((pocket, index) => {
        const called = shot.called === index;
        parts.push(
            `<circle cx="${px(pocket.x)}" cy="${pz(pocket.z)}" ` +
            `r="17" fill="#0a0a0a"` +
            (called
                ? ` stroke="#e9c877" stroke-width="4"` : "") +
            `/>`);
    });

    // Aim line: cue -> first contact -> called pocket, when
    // both are known. Dashed gold, under the balls.
    const first = table.balls.find(
        (b) => b && b.number === shot.first &&
            Number.isFinite(b.x) && Number.isFinite(b.z));
    if (first) {
        let points =
            `${px(table.cue.x)},${pz(table.cue.z)} ` +
            `${px(first.x)},${pz(first.z)}`;
        if (Number.isInteger(shot.called) &&
            POCKETS[shot.called]) {
            const pocket = POCKETS[shot.called];
            points += ` ${px(pocket.x)},${pz(pocket.z)}`;
        }
        parts.push(
            `<polyline points="${points}" fill="none" ` +
            `stroke="#e9c877" stroke-width="3" ` +
            `stroke-dasharray="8 6" opacity="0.85"/>`);
    }

    for (const ball of table.balls) {
        if (!ball || !Number.isInteger(ball.number) ||
            ball.number < 1 || ball.number > 15 ||
            !Number.isFinite(ball.x) ||
            !Number.isFinite(ball.z)) {
            continue;
        }
        const colour = BALL_COLOURS[ball.number];
        const stripe = ball.number > 8;
        parts.push(
            `<circle cx="${px(ball.x)}" cy="${pz(ball.z)}" ` +
            `r="${r}" fill="${stripe ? "#f5f5f5" : colour}"` +
            (stripe
                ? ` stroke="${colour}" stroke-width="7"` : "") +
            `/>`);
        if (first && ball.number === first.number) {
            parts.push(
                `<circle cx="${px(ball.x)}" cy="${pz(ball.z)}" ` +
                `r="${r + 5}" fill="none" stroke="#e9c877" ` +
                `stroke-width="3"/>`);
        }
        parts.push(
            `<text x="${px(ball.x)}" y="${pz(ball.z)}" ` +
            `font-family="sans-serif" font-size="11" ` +
            `font-weight="700" text-anchor="middle" ` +
            `dominant-baseline="central" ` +
            `fill="${stripe || ball.number === 1
                ? "#111111" : "#ffffff"}">` +
            `${ball.number}</text>`);
    }

    parts.push(
        `<circle cx="${px(table.cue.x)}" ` +
        `cy="${pz(table.cue.z)}" r="${r}" fill="#ffffff"/>`,
        `<text x="240" y="868" font-family="sans-serif" ` +
        `font-size="22" font-weight="800" letter-spacing="4" ` +
        `text-anchor="middle" fill="#e9c877">BEST SHOT</text>`,
        `</svg>`
    );

    return "data:image/svg+xml;charset=utf-8," +
        encodeURIComponent(parts.join(""));
}

function bestShotImageUrl({ winnerId, recordedShots, shotFeed }) {

    const rated = shotFeed && shotFeed.ratedShotsByUserId &&
        Array.isArray(shotFeed.ratedShotsByUserId[winnerId])
        ? shotFeed.ratedShotsByUserId[winnerId] : [];

    const best = bestShotIn(rated);

    // A still of a miss is not a best shot: the rated shot
    // must have potted and scored (a foul rates 0).
    if (!best || !(best.score > 0) ||
        !(Number(best.pottedCount) >= 1)) {
        return null;
    }

    const shot = recordedShots.find(
        (entry) => entry && entry.n === best.n &&
            entry.userId === winnerId);

    return shot ? bestShotStillDataUri(shot) : null;
}

/** A slot-1 badge id in the shape every payload uses, or null. */
function featuredBadgeField(featuredBadge, progression) {

    const winner = progression && progression.winner;
    const candidates = [
        featuredBadge,
        winner && winner.featuredBadge,
        winner && Array.isArray(winner.featuredBadges)
            ? winner.featuredBadges[0] : null
    ];

    for (const candidate of candidates) {
        if (typeof candidate === "string" &&
            /^[a-z0-9-]{1,64}$/.test(candidate)) {
            return candidate;
        }
    }

    return null;

}

/**
 * The winning-card fields for one settled match. Pure and
 * never throws: malformed or missing evidence degrades to
 * nulls the card already omits.
 *
 * @param {object} args
 * @param {string} args.winnerId
 * @param {string[]} [args.seatedUserIds]
 * @param {object} [args.game] - live PoolMatchState-like
 *   { userIds, rules: { players, pottedBalls } }
 * @param {object[]} [args.recordedShots] - ShotRecorder entries
 * @param {object} [args.shotFeed] - summarizeMatchShots output;
 *   derived from recordedShots when not supplied
 * @param {string} [args.featuredBadge] - the winner's slot-1
 *   badge id, read by the caller after commit (see header)
 * @param {object} [args.progression] - settlement progression;
 *   progression.winner.featuredBadge is honoured when present
 * @returns {{score: number|null, opponentScore: number|null,
 *   bestShotImageUrl: string|null, featuredBadge: string|null}}
 */
export function buildWinningCardFields({
    winnerId,
    seatedUserIds = [],
    game = null,
    recordedShots = [],
    shotFeed = null,
    featuredBadge = null,
    progression = null
} = {}) {

    const empty = {
        score: null, opponentScore: null, bestShotImageUrl: null,
        featuredBadge: null
    };

    try {
        if (typeof winnerId !== "string" || winnerId === "") {
            return empty;
        }

        const shots = Array.isArray(recordedShots)
            ? recordedShots : [];
        const feed = shotFeed ||
            (shots.length > 0
                ? summarizeMatchShots(shots, {
                    winnerUserId: winnerId
                })
                : null);

        const seated = Array.isArray(seatedUserIds)
            ? seatedUserIds : [];
        const opponentId =
            seated.find((id) =>
                typeof id === "string" && id !== winnerId) ||
            shots.map((shot) => shot && shot.userId)
                .find((id) =>
                    typeof id === "string" && id !== winnerId) ||
            null;

        return {
            ...scoreFields({
                winnerId, opponentId, game,
                recordedShots: shots, shotFeed: feed
            }),
            bestShotImageUrl: bestShotImageUrl({
                winnerId, recordedShots: shots, shotFeed: feed
            }),
            featuredBadge: featuredBadgeField(
                featuredBadge, progression)
        };
    } catch {
        return empty;
    }
}

export default buildWinningCardFields;

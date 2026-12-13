// ============================================================
// PRE-SHOT TABLE SNAPSHOT (WS5, 2026-12-12)
// ============================================================
//
// Builds the table description the PRO solver reads
// (the describeTable shape) from the server's own sync
// state - without importing the client solver into the
// match path.
//
//   { cue: { x, z },
//     balls: [{ number, x, z }],
//     targets: [numbers the shooter may hit first],
//     group: "SOLIDS" | "STRIPES" | "NONE",
//     isBreak, eightOn, ballInHand, zone }
//
// ---- WHERE IT IS TAKEN ----
// server.js takes it inside the pool:shot setImmediate, AFTER
// beginShot and BEFORE resolveShot - so it is the table the
// shooter actually aimed at. It is attached to the
// ShotRecorder entry for that shot, which is what ReplayService
// keeps and ShotCoachService reads. A snapshot that cannot be
// built degrades to null; a null table means that shot has no
// coach line, not a failed shot.
//
// ---- TARGETS ----
// The same rule GameRules.getValidTargets applies, re-derived
// here from the sync state's groups + cumulative potted list
// (the server's rules object is not reachable from a plain
// sync state, and this module takes no game object on purpose
// so it runs in a test with a hand-written state):
//   open table  -> every ball still on it
//   SOLIDS      -> 1-7 still on it, plus the 8 when 1-7 are gone
//   STRIPES     -> 9-15 still on it, plus the 8 when 9-15 are gone

const SOLIDS = [1, 2, 3, 4, 5, 6, 7];
const STRIPES = [9, 10, 11, 12, 13, 14, 15];

/**
 * @param {object} syncState - PoolMatchState.toSyncState().
 * @returns {object|null} the describeTable-shaped snapshot.
 */
export function tableSnapshotForSyncState(syncState) {

    try {

        if (!syncState || typeof syncState !== "object") {
            return null;
        }

        const cueBall = syncState.cueBall;

        if (!cueBall || !Number.isFinite(cueBall.x) ||
            !Number.isFinite(cueBall.z)) {
            return null;
        }

        const balls = Array.isArray(syncState.balls)
            ? syncState.balls
                .filter((b) => b && Number.isInteger(b.id) &&
                    b.id >= 1 && b.id <= 15 &&
                    Number.isFinite(b.x) && Number.isFinite(b.z))
                .map((b) => ({ number: b.id, x: b.x, z: b.z }))
            : [];

        const onTable = new Set(balls.map((b) => b.number));

        const current = Array.isArray(syncState.players)
            ? syncState.players.find(
                (p) => p && p.userId === syncState.currentPlayerId)
            : null;

        const group = current && (current.group === "SOLIDS" ||
            current.group === "STRIPES") ? current.group : "NONE";

        let targets;

        if (group === "SOLIDS") {
            targets = SOLIDS.filter((n) => onTable.has(n));
            if (targets.length === 0 && onTable.has(8)) {
                targets = [8];
            }
        } else if (group === "STRIPES") {
            targets = STRIPES.filter((n) => onTable.has(n));
            if (targets.length === 0 && onTable.has(8)) {
                targets = [8];
            }
        } else {
            // Open table: anything still on it (never the 8
            // before groups are decided - it is not a legal
            // first target while the table is open).
            targets = [...onTable].filter((n) => n !== 8);
        }

        // The 8 joins the targets once its group is cleared.
        // (Covered above by the empty-group branch; kept here
        // so a group with one ball left plus the 8 still reads
        // eightOn correctly when the last group ball falls
        // mid-rack - targets stay the group until it is gone.)
        const eightOn = targets.includes(8);

        return {
            cue: { x: cueBall.x, z: cueBall.z },
            balls,
            targets,
            group,
            isBreak: syncState.gameState === "BREAK",
            eightOn,
            ballInHand: Boolean(syncState.ballInHand),
            zone: typeof syncState.ballInHandZone === "string"
                ? syncState.ballInHandZone
                : "ANYWHERE"
        };

    } catch {
        return null;
    }

}

/**
 * Convenience wrapper for the live game object: the snapshot
 * for the table as it stands right now. Pure read - takes no
 * lock, moves nothing, never throws.
 */
export function tableSnapshotForGame(game) {

    try {

        if (!game || typeof game.toSyncState !== "function") {
            return null;
        }

        return tableSnapshotForSyncState(game.toSyncState());

    } catch {
        return null;
    }

}

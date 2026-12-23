// ============================================================
// SPECTATE BROADCAST DELAY - the watcher room and its buffer
// (Wave 5, 2026-12-15; §9 anti-ghosting)
// ============================================================
//
// Until now a watcher joined the match's own room and heard
// every resolved shot the instant the players did - and, on
// the settled pool:gameOver, the pot, stakes, payout and fee
// that ride that payload for the seated clients (the result
// card never printed them, but they crossed the wire). A
// watcher relaying the table to a seated player ("ghosting")
// therefore had live information, and money nobody watching
// should ever be sent.
//
// This module is the fix, built so that OFF is today:
//
//   * Watchers NEVER join `match:<id>` again. They join
//     `watch:<id>`, and every match-room broadcast server.js
//     makes is ALSO published here (emitToMatch), sanitized
//     for a watcher and re-emitted to the watcher room.
//   * Delay 0 (the shipped default): the re-emit is
//     SYNCHRONOUS, in the same order, with the same payload
//     minus money/identity fields a watcher must not get.
//     Timing and content a watcher can act on are today's.
//   * Delay N > 0: the sanitized event is queued and
//     re-emitted N seconds after the players heard it.
//     Shots, turns, clock, watcher count, emotes and the
//     terminal result all ride the SAME queue, so nothing
//     leaks the present through a side channel: the count
//     cannot drop before the result it follows, an emote
//     cannot answer a shot the watcher has not seen yet.
//   * A watcher who joins mid-match is NOT handed the live
//     board. Board snapshots are recorded as the match runs
//     (recordSnapshot) and a joiner is served the newest
//     snapshot at or before now-minus-delay - the board as
//     the delayed broadcast had it - or, in the first delay
//     window of a match, told to wait for the first snapshot
//     to cross the delay (nextSnapshotAt). The queued events
//     after that snapshot then arrive on schedule and the
//     table plays forward from exactly where it was handed
//     over. No event is ever delivered early, and a terminal
//     event is never dropped or reordered: the queue is a
//     plain FIFO with one timer on its head.
//   * The shot clock needs no shifting: serverNow and
//     turnDeadline travel as a pair, so a payload delivered
//     N seconds late still describes the countdown AS OF
//     the delayed moment, and it ticks to zero N seconds
//     after the real deadline - when the delayed timeout
//     sync arrives. Shifting either field would break that.
//
// The delay is per match, fixed when the match is first
// seen (register, at session creation), from the
// platform_config value `spectate_broadcast_delay`:
//   { seconds, practiceSeconds, friendlySeconds }
// `seconds` is the PAID-match delay (entryFee > 0, not a
// friends/challenge table); practice (entryFee 0) and
// friendlies (mode FRIENDS/CHALLENGE with a fee) have their
// own, defaulting to 0 = live. All zero is OFF, and OFF is
// the shipped state until Sir decides otherwise: no row
// exists, the default below stands, and storing a row needs
// the CHECK-widening migration noted in
// PlatformConfigService (deliberately not added here -
// Wave 5 ships the mechanism inert, like venue strictness).
// Changing the config therefore applies to matches that
// start after the change, never retroactively to a table
// already being watched: a broadcast cannot un-delay, and
// suddenly delaying one would freeze watchers mid-rack.
//
// Memory is bounded per match and in total: the queue and
// the snapshot ring are capped by event count AND bytes,
// snapshots older than the delay window are pruned (the
// newest pre-window one is kept - it is the join board),
// terminal entries are forgotten once their queue has
// drained and a grace has passed, and entries idle past an
// hour are pruned opportunistically. Overflow drops the
// oldest expendable events first (counts, emotes, shot
// admissions) and NEVER a terminal event; a joiner after an
// overflow resyncs from the snapshot ring.
//
// No sockets, no database: emit/now/timers are injected, so
// the whole buffer runs in a test with a fake clock.

/** The room watchers join. Never the match room. */
export function watcherRoom(matchId) {
    return `watch:${matchId}`;
}

/**
 * The shipped default: OFF. Paid, practice and friendly
 * tables are all live (0) until an admin stores a delay
 * through the audited platform-config write - Sir's call,
 * not a number invented here.
 */
export const DEFAULT_SPECTATE_BROADCAST_DELAY = Object.freeze({
    seconds: 0,
    practiceSeconds: 0,
    friendlySeconds: 0
});

/** Ten minutes: past any sane anti-ghosting delay, and the
 *  bound that keeps the queue's worst case honest. */
export const MAX_BROADCAST_DELAY_SECONDS = 600;

const DELAY_FIELDS = Object.freeze(
    ["seconds", "practiceSeconds", "friendlySeconds"]);

/**
 * Validate a stored / admin-supplied delay config.
 * null/undefined is valid and means OFF (all zero). An
 * object may set any subset of the three fields; each is an
 * integer 0..MAX_BROADCAST_DELAY_SECONDS. Unknown keys are
 * refused - a typo'd key must not silently store a config
 * that does nothing while looking applied.
 *
 * @returns {{ok:true, value:{seconds:number,
 *   practiceSeconds:number, friendlySeconds:number}} |
 *   {ok:false, error:string, detail:string}}
 */
export function validateSpectateBroadcastDelay(value) {

    const bad = (detail) => ({
        ok: false,
        error: "INVALID_SPECTATE_BROADCAST_DELAY",
        detail
    });

    if (value === null || value === undefined) {
        return { ok: true, value: { ...DEFAULT_SPECTATE_BROADCAST_DELAY } };
    }

    if (typeof value !== "object" || Array.isArray(value)) {
        return bad(
            "spectateBroadcastDelay must be null (off) or an " +
            "object of delay seconds.");
    }

    for (const key of Object.keys(value)) {
        if (!DELAY_FIELDS.includes(key)) {
            return bad(`Unknown spectateBroadcastDelay field: ${key}.`);
        }
    }

    const config = { ...DEFAULT_SPECTATE_BROADCAST_DELAY };
    for (const field of DELAY_FIELDS) {
        const raw = value[field] ?? 0;
        if (!Number.isInteger(raw) || raw < 0 ||
            raw > MAX_BROADCAST_DELAY_SECONDS) {
            return bad(
                `${field} must be an integer ` +
                `0-${MAX_BROADCAST_DELAY_SECONDS} (seconds).`);
        }
        config[field] = raw;
    }

    return { ok: true, value: config };

}

/**
 * Which delay a session's watchers are under, in seconds.
 * Practice is the 0-fee table (bot-filled queue, free
 * challenge); a friendly is a FRIENDS/CHALLENGE table with
 * a fee; everything else with a fee is paid. A session
 * whose fee cannot be read is treated as PAID - when in
 * doubt the anti-ghosting delay applies, never the live
 * path.
 */
export function delaySecondsForSession(config, session) {

    const checked = validateSpectateBroadcastDelay(config);
    const delay = checked.ok
        ? checked.value
        : DEFAULT_SPECTATE_BROADCAST_DELAY;

    if (session && session.entryFee === 0) {
        return delay.practiceSeconds;
    }

    if (session &&
        (session.mode === "FRIENDS" || session.mode === "CHALLENGE")) {
        return delay.friendlySeconds;
    }

    return delay.seconds;

}

// ---- what a watcher may be sent ----

/**
 * The ONLY match events a watcher room ever hears. Anything
 * else broadcast to a match room (paidGame:started with its
 * full usernames and entry fee, paidMatch:update,
 * matchmaking:update, and whatever a future handler adds)
 * is dropped for watchers by construction, not by someone
 * remembering to exclude it.
 */
export const WATCHER_EVENTS = Object.freeze(new Set([
    "pool:turnChanged",
    "pool:syncState",
    "pool:shotAccepted",
    "pool:shotRejected",
    "pool:shotResult",
    "pool:ballInHand",
    "pool:cueBallPlaced",
    "pool:gameOver",
    "pool:matchVoided",
    "pool:matchCancelled",
    "pool:playerForfeited",
    "pool:playerDisconnected",
    "pool:emote",
    "spectate:watchers"
]));

/** Terminal events: never dropped, never reordered past. */
const TERMINAL_EVENTS = new Set([
    "pool:gameOver",
    "pool:matchVoided",
    "pool:matchCancelled"
]);

/**
 * Fields that must never cross to a watcher, at any depth:
 * money (pot, stakes, payout, fee, balances), progression
 * (the seated players' rating/XP write), the winning-card
 * still, and identity a watcher has no right to (full
 * usernames - seats arrive masked via publicSeat - socket
 * ids, emails, tournament ids).
 */
const STRIPPED_KEYS = new Set([
    "totalPot", "winnerStake", "loserStake", "winnerPayout",
    "platformFee", "entryFee", "entryFeeUnits", "potAmount",
    "pot", "balance", "payout", "progression",
    "bestShotImageUrl", "username", "socketId", "email",
    "tournamentId",
    // Step 349 void figures: private per-player detail only
    // (pool:matchVoidedDetail, never a watcher event); stripped
    // here too so no future room payload can leak them.
    "entryReturnedUnits", "balanceUnits"
]);

function stripDeep(value) {

    if (Array.isArray(value)) {
        return value.map(stripDeep);
    }

    if (value && typeof value === "object") {
        const out = {};
        for (const [key, inner] of Object.entries(value)) {
            if (STRIPPED_KEYS.has(key)) continue;
            out[key] = stripDeep(inner);
        }
        return out;
    }

    return value;

}

/**
 * One match event as a watcher is told it, or null when a
 * watcher must not hear it at all. The settled gameOver is
 * rebuilt from named fields only - match, winner, and the
 * settled/status words the spectator result card keys on -
 * so a money field added to that payload tomorrow cannot
 * leak by being forgotten here. A watcher's own emote is
 * relayed with NO user id: the count says how many watch,
 * never who, and an emote must not undo that.
 */
export function sanitizeWatcherPayload(event, payload) {

    if (!WATCHER_EVENTS.has(event) ||
        !payload || typeof payload !== "object") {
        return null;
    }

    if (event === "pool:gameOver") {
        const out = { matchId: payload.matchId ?? null };
        if (payload.winnerId !== undefined) {
            out.winnerId = payload.winnerId;
        }
        if (typeof payload.settled === "boolean") {
            out.settled = payload.settled;
        }
        if (typeof payload.status === "string") {
            out.status = payload.status;
        }
        if (payload.settlementPending === true) {
            out.settlementPending = true;
        }
        return out;
    }

    const out = stripDeep(payload);

    if (event === "pool:emote" && out.watcher === true) {
        out.userId = null;
    }

    return out;

}

function payloadBytes(payload) {
    try {
        return JSON.stringify(payload).length;
    } catch {
        return 1024;
    }
}

const EXPENDABLE = new Set([
    "spectate:watchers", "pool:emote", "pool:shotAccepted"
]);

export class SpectateBroadcastBuffer {

    /**
     * @param {object} deps
     * @param {(room:string, event:string, payload:object)=>void}
     *   deps.emit - re-emit to a watcher room
     * @param {()=>number} [deps.now]
     * @param {Function} [deps.setTimer]
     * @param {Function} [deps.clearTimer]
     * @param {number} [deps.maxQueueEvents] per match
     * @param {number} [deps.maxQueueBytes] per match
     * @param {number} [deps.maxSnapshots] per match
     * @param {number} [deps.terminalGraceMs] how long a
     *   drained terminal entry is kept so late count/emote
     *   traffic stays on the same delay
     * @param {(matchId:string, dropped:number)=>void}
     *   [deps.onOverflow]
     */
    constructor({
        emit,
        now = () => Date.now(),
        setTimer = (fn, ms) => setTimeout(fn, ms),
        clearTimer = (timer) => clearTimeout(timer),
        maxQueueEvents = 1024,
        maxQueueBytes = 4 * 1024 * 1024,
        maxSnapshots = 128,
        terminalGraceMs = 120_000,
        onOverflow = null
    } = {}) {

        if (typeof emit !== "function") {
            throw new Error("SpectateBroadcastBuffer needs an emit");
        }

        this.emit = emit;
        this.now = now;
        this.setTimer = setTimer;
        this.clearTimer = clearTimer;
        this.maxQueueEvents = maxQueueEvents;
        this.maxQueueBytes = maxQueueBytes;
        this.maxSnapshots = maxSnapshots;
        this.terminalGraceMs = terminalGraceMs;
        this.onOverflow = onOverflow;
        this.matches = new Map();
        this.lastPruneAt = 0;

    }

    /**
     * Fix a match's delay. First registration wins: the
     * delay a broadcast started under is the delay it ends
     * under. Returns the effective delay seconds.
     */
    register(matchId, delaySeconds) {

        const entry = this._entry(matchId, delaySeconds);
        return entry ? entry.delayMs / 1000 : 0;

    }

    /** The delay this match's watchers are under (0 if none). */
    delaySeconds(matchId) {
        const entry = this.matches.get(matchId);
        return entry ? entry.delayMs / 1000 : 0;
    }

    _entry(matchId, delaySeconds = 0) {

        if (typeof matchId !== "string" || matchId === "") {
            return null;
        }

        let entry = this.matches.get(matchId);

        if (!entry) {
            const seconds = Number.isInteger(delaySeconds) &&
                delaySeconds > 0
                ? Math.min(delaySeconds, MAX_BROADCAST_DELAY_SECONDS)
                : 0;
            entry = {
                matchId,
                delayMs: seconds * 1000,
                queue: [],
                queueBytes: 0,
                snapshots: [],
                snapshotBytes: 0,
                // Newest watcher count / turn the DELAYED
                // stream has reached, for an honest join
                // payload; updated as events are delivered
                // (or immediately, at delay 0).
                deliveredCount: 0,
                deliveredTurn: null,
                timer: null,
                terminalAt: null,
                forgetTimer: null,
                lastPublishAt: this.now(),
                dropped: 0
            };
            this.matches.set(matchId, entry);
        }

        return entry;

    }

    /**
     * Publish one match-room broadcast to the watchers.
     * Sanitizes, then delivers now (delay 0, synchronously -
     * today) or queues for now+delay. Returns true when the
     * event is watcher-visible at all.
     */
    publish(matchId, event, payload) {

        const clean = sanitizeWatcherPayload(event, payload);
        if (clean === null) {
            return false;
        }

        const entry = this._entry(matchId);
        if (!entry) {
            return false;
        }

        const at = this.now();
        entry.lastPublishAt = at;
        this._pruneIdle(at);

        if (TERMINAL_EVENTS.has(event) &&
            (event !== "pool:gameOver" || clean.settled === true)) {
            entry.terminalAt = at;
        }

        if (entry.delayMs === 0) {
            this._deliver(entry, event, clean);
            this._maybeForget(entry);
            return true;
        }

        const item = {
            dueAt: at + entry.delayMs,
            event,
            payload: clean,
            bytes: payloadBytes(clean)
        };
        entry.queue.push(item);
        entry.queueBytes += item.bytes;
        this._boundQueue(entry);
        this._arm(entry);
        return true;

    }

    /**
     * Record the board as it stands NOW, for a future
     * joiner to be handed at its delayed moment. Snapshots
     * are never emitted to the room (existing watchers are
     * already following the event stream); they exist only
     * so a joiner starts from the delayed board instead of
     * the live one. Sanitized like any watcher payload.
     */
    recordSnapshot(matchId, payload) {

        const clean = sanitizeWatcherPayload("pool:syncState", payload);
        if (clean === null) {
            return false;
        }

        const entry = this._entry(matchId);
        if (!entry) {
            return false;
        }

        const at = this.now();
        entry.lastPublishAt = at;

        const item = { at, payload: clean, bytes: payloadBytes(clean) };
        entry.snapshots.push(item);
        entry.snapshotBytes += item.bytes;

        // Prune: keep everything inside the delay window
        // plus the newest snapshot at or before its edge -
        // that one is the join board until a newer snapshot
        // crosses. At delay 0 only the newest is ever read.
        const edge = at - entry.delayMs;
        let keepFrom = entry.snapshots.length - 1;
        for (let i = entry.snapshots.length - 1; i >= 0; i -= 1) {
            if (entry.snapshots[i].at <= edge) {
                keepFrom = i;
                break;
            }
            keepFrom = i;
        }
        while (keepFrom > 0 &&
            entry.snapshots.length > 1) {
            const dropped = entry.snapshots.shift();
            entry.snapshotBytes -= dropped.bytes;
            keepFrom -= 1;
        }
        while (entry.snapshots.length > this.maxSnapshots ||
            entry.snapshotBytes > this.maxQueueBytes) {
            if (entry.snapshots.length <= 1) break;
            const dropped = entry.snapshots.shift();
            entry.snapshotBytes -= dropped.bytes;
        }

        return true;

    }

    /**
     * The board a joiner may be handed right now: the newest
     * snapshot at or before now-minus-delay, or null when
     * the match is younger than its delay (the caller then
     * waits for nextSnapshotAt). At delay 0 this is simply
     * the newest snapshot - today's live board.
     */
    snapshotFor(matchId) {

        const entry = this.matches.get(matchId);
        if (!entry) {
            return null;
        }

        const cutoff = this.now() - entry.delayMs;
        let best = null;
        for (const snap of entry.snapshots) {
            if (snap.at <= cutoff) {
                best = snap;
            } else {
                break;
            }
        }
        return best ? best.payload : null;

    }

    /**
     * When the first snapshot crosses the delay (epoch ms),
     * for a joiner inside the match's first delay window.
     * Null when a snapshot is already available or none has
     * been recorded yet.
     */
    nextSnapshotAt(matchId) {

        const entry = this.matches.get(matchId);
        if (!entry || entry.snapshots.length === 0 ||
            this.snapshotFor(matchId) !== null) {
            return null;
        }
        return entry.snapshots[0].at + entry.delayMs;

    }

    /**
     * The watcher count / current turn as the DELAYED stream
     * has reached them - what spectate:joined may honestly
     * state. At delay 0 these track the live values as they
     * are published.
     */
    deliveredState(matchId) {

        const entry = this.matches.get(matchId);
        if (!entry) {
            return { watcherCount: 0, currentTurn: null };
        }
        return {
            watcherCount: entry.deliveredCount,
            currentTurn: entry.deliveredTurn
        };

    }

    /** Drop a match entirely (timers cleared, queue gone). */
    forget(matchId) {

        const entry = this.matches.get(matchId);
        if (!entry) {
            return;
        }
        if (entry.timer !== null) this.clearTimer(entry.timer);
        if (entry.forgetTimer !== null) {
            this.clearTimer(entry.forgetTimer);
        }
        this.matches.delete(matchId);

    }

    /** Stop every timer (shutdown). Queued events are lost -
     *  the process is going away and the sockets with it. */
    stop() {
        for (const matchId of [...this.matches.keys()]) {
            this.forget(matchId);
        }
    }

    /** Bounded-memory accounting, for tests and logs. */
    stats() {

        let queued = 0;
        let bytes = 0;
        for (const entry of this.matches.values()) {
            queued += entry.queue.length;
            bytes += entry.queueBytes + entry.snapshotBytes;
        }
        return { matches: this.matches.size, queued, bytes };

    }

    _deliver(entry, event, payload) {

        if (event === "spectate:watchers" &&
            Number.isInteger(payload.count)) {
            entry.deliveredCount = payload.count;
        }
        if (event === "pool:turnChanged" &&
            typeof payload.currentPlayerId === "string") {
            entry.deliveredTurn = payload.currentPlayerId;
        }
        if (event === "pool:syncState" &&
            typeof payload.currentPlayerId === "string") {
            entry.deliveredTurn = payload.currentPlayerId;
        }

        this.emit(watcherRoom(entry.matchId), event, payload);

    }

    _arm(entry) {

        if (entry.timer !== null || entry.queue.length === 0) {
            return;
        }

        const wait = Math.max(
            0, entry.queue[0].dueAt - this.now());

        entry.timer = this.setTimer(() => {
            entry.timer = null;
            this._flush(entry);
        }, wait);
        if (entry.timer && typeof entry.timer.unref === "function") {
            entry.timer.unref();
        }

    }

    _flush(entry) {

        const at = this.now();
        while (entry.queue.length > 0 &&
            entry.queue[0].dueAt <= at) {
            const item = entry.queue.shift();
            entry.queueBytes -= item.bytes;
            this._deliver(entry, item.event, item.payload);
        }

        if (entry.queue.length > 0) {
            this._arm(entry);
        } else {
            this._maybeForget(entry);
        }

    }

    _boundQueue(entry) {

        let dropped = 0;
        const over = () =>
            entry.queue.length > this.maxQueueEvents ||
            entry.queueBytes > this.maxQueueBytes;

        // Expendable first, oldest first; then oldest
        // non-terminal; a terminal event is never dropped -
        // if the queue is somehow all terminal, it stands
        // over the cap rather than lose a result.
        for (const expendableOnly of [true, false]) {
            let i = 0;
            while (over() && i < entry.queue.length) {
                const item = entry.queue[i];
                const droppable = expendableOnly
                    ? EXPENDABLE.has(item.event)
                    : !TERMINAL_EVENTS.has(item.event);
                if (droppable) {
                    entry.queue.splice(i, 1);
                    entry.queueBytes -= item.bytes;
                    dropped += 1;
                } else {
                    i += 1;
                }
            }
            if (!over()) break;
        }

        if (dropped > 0) {
            entry.dropped += dropped;
            if (typeof this.onOverflow === "function") {
                try {
                    this.onOverflow(entry.matchId, dropped);
                } catch {
                    // A log hook must never break the broadcast.
                }
            }
        }

    }

    _maybeForget(entry) {

        if (entry.terminalAt === null ||
            entry.queue.length > 0 ||
            entry.forgetTimer !== null) {
            return;
        }

        // Keep the entry a grace past the drained terminal
        // event so count/emote traffic from watchers still
        // looking at the result card stays on the same delay
        // instead of recreating a live entry.
        entry.forgetTimer = this.setTimer(() => {
            this.forget(entry.matchId);
        }, this.terminalGraceMs);
        if (entry.forgetTimer &&
            typeof entry.forgetTimer.unref === "function") {
            entry.forgetTimer.unref();
        }

    }

    _pruneIdle(at) {

        if (at - this.lastPruneAt < 60_000) {
            return;
        }
        this.lastPruneAt = at;

        for (const entry of [...this.matches.values()]) {
            if (entry.queue.length === 0 &&
                at - entry.lastPublishAt > 60 * 60_000) {
                this.forget(entry.matchId);
            }
        }

    }

}

export default SpectateBroadcastBuffer;

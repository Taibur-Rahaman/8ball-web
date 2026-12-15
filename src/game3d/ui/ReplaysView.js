import { ensureOverlayStyles } from "./overlayPrimitive.js";

// ============================================================
// REPLAYS VIEW (2026-12-13, WS5 UI)
// ============================================================
//
// The replay screen (plan §9 + §11, WS5 ReplayService /
// ShotCoachService): your own recorded matches are listed on
// entry (GET /api/replays/mine - no match id to type; the id
// entry stays as a fallback), fetch a finished match's
// replay, step through it shot by shot, slow-mo the last
// shot, play your best-shot clip (GET
// /api/replays/:matchId/best-clip, the existing clip frames),
// share it with a token link, and read the shot-coach lines
// for that match.
//
// ---- DISPLAY ONLY ----
// Everything shown comes from GET /api/replays/:matchId,
// GET /api/replays/:matchId/slowmo, POST
// /api/replays/:matchId/share and GET /api/coach/:matchId,
// drawn as sent. A tap sends only the match id (or nothing
// at all): the server decides who may see a replay - only a
// player seated in the match - and what a coach line says.
//
// ---- NO RE-SIMULATION ----
// A replay restores what the server recorded: the ordered
// shot list, each shot's direction, power, spin, potted balls
// and foul. Stepping through shots walks that record; it does
// not re-run physics and does not re-render the 3D table.
// Slow-mo stretches the last recorded shot at the factor the
// server returns (0.25), split into its recorded phases.
//
// ---- NO MONEY ON THIS SCREEN ----
// A replay shows names, shots and the result - never a stake,
// a balance or a payout. The view renders only named fields
// from the replay / coach answers, never a dump of a payload.
// The test pins that with adversarial payloads.

const STYLE_ID = "pool3d-replays-style";

const CSS = `
.p3d-replays {
    --rp-lime: var(--arena-lime, #C6FF5A);
    --rp-gold: var(--arena-gold, #F7D250);
    --rp-text: var(--arena-text, #EDEFE8);
    --rp-dim: rgba(237, 239, 232, 0.52);
    --rp-line: rgba(237, 239, 232, 0.08);
    --rp-display: var(--arena-font-display, system-ui, sans-serif);
    --rp-body: var(--arena-font-body, system-ui, sans-serif);
    background: rgba(6, 8, 10, 0.55);
}
.p3d-replays__card {
    width: min(640px, 96vw);
    max-width: calc(100vw - 24px);
    height: min(680px, 92vh);
    max-height: 92vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    text-align: left;
    padding: clamp(14px, 2vw, 24px);
    border-radius: 14px;
    background: rgba(20, 15, 12, 0.94);
    color: var(--rp-text);
}
.p3d-replays__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 12px;
}
.p3d-replays__eyebrow {
    font-family: var(--rp-body);
    font-size: 11px;
    letter-spacing: 0.18em;
    color: var(--rp-dim);
}
.p3d-replays__title {
    font-family: var(--rp-display);
    font-size: 32px;
    line-height: 1;
    letter-spacing: 0.02em;
}
.p3d-replays__body {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
    min-height: 0;
    padding-right: 4px;
}
.p3d-replays__section {
    font-family: var(--rp-body);
    font-weight: 700;
    font-size: 13px;
    letter-spacing: 0.08em;
    margin: 16px 0 8px;
}
.p3d-replays__section:first-child { margin-top: 0; }
.p3d-replays__line {
    font-family: var(--rp-body);
    font-size: 14px;
    line-height: 1.5;
}
.p3d-replays__dim { color: var(--rp-dim); }
.p3d-replays__gold { color: var(--rp-gold); }
.p3d-replays__row {
    display: flex;
    gap: 8px;
    margin-top: 10px;
    flex-wrap: wrap;
    align-items: center;
}
.p3d-replays__input {
    flex: 1;
    min-width: 0;
    min-height: 44px;
    border-radius: 10px;
    border: 1px solid var(--rp-line);
    background: rgba(237, 239, 232, 0.06);
    color: var(--rp-text);
    font-family: var(--rp-body);
    font-size: 15px;
    padding: 0 12px;
}
.p3d-replays__shot {
    border: 1px solid var(--rp-line);
    border-radius: 10px;
    padding: 10px 12px;
    margin-top: 8px;
    font-family: var(--rp-body);
    font-size: 14px;
    line-height: 1.5;
}
.p3d-replays__shot--current {
    border-color: rgba(198, 255, 90, 0.4);
}
.p3d-replays__coach {
    border: 1px solid rgba(247, 210, 80, 0.4);
    border-radius: 10px;
    padding: 10px 12px;
    margin-top: 8px;
    font-family: var(--rp-body);
    font-size: 14px;
    line-height: 1.5;
}
.p3d-replays__table {
    position: relative;
    width: 100%;
    aspect-ratio: 1 / 2;
    max-height: 420px;
    margin: 8px auto;
    border: 1px solid var(--rp-line);
    border-radius: 10px;
    background: rgba(46, 90, 52, 0.55);
    overflow: hidden;
}
.p3d-replays__ball {
    position: absolute;
    width: 14px;
    height: 14px;
    margin: -7px 0 0 -7px;
    border-radius: 50%;
    background: var(--rp-gold);
    color: #141414;
    font-family: var(--rp-body);
    font-size: 9px;
    font-weight: 700;
    line-height: 14px;
    text-align: center;
}
.p3d-replays__ball--cue { background: #F5F2EA; }
.p3d-replays__status {
    min-height: 18px;
    font-family: var(--rp-body);
    font-size: 13px;
    color: var(--rp-dim);
    margin: 8px 0;
}
.p3d-replays__status--bad { color: #FF8A7A; }
.p3d-replays__status--good { color: var(--rp-lime); }
@media (max-width: 560px) {
    .p3d-replays__card {
        height: 100vh;
        max-height: 100vh;
        border-radius: 0;
        padding: 12px;
        padding-bottom: calc(16px + env(safe-area-inset-bottom));
    }
    @supports (max-height: 100dvh) {
        .p3d-replays__card { height: 100dvh; max-height: 100dvh; }
    }
    .p3d-replays__title { font-size: 28px; }
    .p3d-replays .p3d-btn { min-height: 44px; }
}
`;

function ensureStyle(doc) {
    ensureOverlayStyles(doc);
    if (doc.getElementById(STYLE_ID)) {
        return;
    }
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    doc.head.appendChild(style);
}

/** 0.62 -> "62%". Pure. */
export function formatChance(chance) {
    if (!Number.isFinite(chance)) {
        return "—";
    }
    return `${Math.round(chance * 100)}%`;
}

/**
 * One line for a recorded shot. Pure.
 *
 * "Shot 3 · PlayerOne · potted 2, 5" / "Shot 3 · PlayerOne ·
 * no pot" / " · foul" when the shot fouled.
 *
 * @param {object} shot - a recorded shot
 * @param {Function} nameOf - (userId) => the player's name
 */
export function shotLine(shot, nameOf) {
    const who = nameOf(shot.userId);
    const potted = Array.isArray(shot.potted) ? shot.potted : [];
    const pot = potted.length > 0
        ? `potted ${potted.join(", ")}`
        : "no pot";
    const foul = shot.foul ? " · foul" : "";
    const over = shot.over ? " · match over" : "";
    return `Shot ${shot.n ?? "—"} · ${who} · ${pot}${foul}${over}`;
}

/** One line naming an own recorded match summary. Pure. */
export function matchSummaryLine(summary) {
    const players = (summary && Array.isArray(summary.players)
        ? summary.players : [])
        .map((p) => p.username ||
            String(p.userId || "").slice(0, 8))
        .filter(Boolean);
    const shots = summary && Number.isInteger(summary.shotCount)
        ? ` · ${summary.shotCount} shot` +
            (summary.shotCount === 1 ? "" : "s")
        : "";
    const when = summary && summary.recordedAt
        ? ` · ${new Date(summary.recordedAt).toLocaleString([], {
            day: "numeric", month: "short",
            hour: "2-digit", minute: "2-digit"
        })}`
        : "";
    const best = summary && summary.bestShot &&
        Number.isInteger(summary.bestShot.shotNumber)
        ? ` · best shot ${summary.bestShot.shotNumber}` +
            (Number.isFinite(summary.bestShot.score)
                ? ` (${summary.bestShot.score}/100)` : "")
        : "";
    return (players.length > 0
        ? players.join(" vs ")
        : `Match ${String((summary && summary.matchId) || "").slice(0, 8)}`) +
        shots + when + best;
}

/**
 * One line for a coach suggestion. Pure.
 *
 * "Shot 4: pot ball 3 into the corner pocket — 62% chance,
 * power 0.70. Aim the cue ball towards (0.1, -0.2). Ghost
 * ball at (0.3, 0.4)."
 */
export function coachLineText(line) {
    const chance = formatChance(line.chance);
    const power = Number.isFinite(line.power)
        ? line.power.toFixed(2)
        : "—";
    const pocket = line.pocket || "pocket";
    const pocketWord = pocket.endsWith("pocket")
        ? pocket
        : `${pocket} pocket`;
    let text = `Shot ${line.shotNumber ?? "—"}: pot ball ` +
        `${line.targetBall ?? "—"} into the ${pocketWord} ` +
        `— ${chance} chance, power ${power}.`;
    if (line.direction) {
        text += ` Aim the cue ball towards ` +
            `(${line.direction.x}, ${line.direction.z}).`;
    }
    if (line.ghost) {
        text += ` Ghost ball at (${line.ghost.x}, ${line.ghost.z}).`;
    }
    return text;
}

/**
 * Table position -> percent offsets on the clip table.
 * Play area x in [-2.4, 2.4], z in [-4.8, 4.8] (ShotStatsFeed
 * POCKETS geometry), clamped so a stray coordinate can never
 * paint outside the cloth. Pure.
 */
export function ballPositionPercent(x, z) {
    const clamp = (v) => Math.min(100, Math.max(0, v));
    return {
        left: clamp(((Number(x) || 0) + 2.4) / 4.8 * 100),
        top: clamp(((Number(z) || 0) + 4.8) / 9.6 * 100)
    };
}

/** One caption line for a clip frame. Pure. */
export function clipFrameText(clip, frameIndex) {
    const frames = clip && Array.isArray(clip.frames) ? clip.frames : [];
    const frame = frames[frameIndex];
    if (!frame) {
        return "No clip frame.";
    }
    return `Shot ${clip.shotNumber ?? "—"} clip · frame ` +
        `${frameIndex + 1} of ${frames.length} · ${frame.phase} · ` +
        `${(frame.tMs / 1000).toFixed(2)}s of ` +
        `${(clip.durationMs / 1000).toFixed(2)}s`;
}

export default class ReplaysView {

    /**
     * @param {object} options
     * @param {object} options.ws5Client - getReplay()/getSlowMoLastShot()/shareReplay()/revokeReplayShares()/getCoach()
     * @param {Function} [options.onBack]
     * @param {Document} [options.document]
     */
    constructor(options = {}) {
        const {
            ws5Client = null,
            onBack = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;

        this.ws5Client = ws5Client;
        this.onBack = onBack;
        this.doc = doc;

        this.matchId = "";
        this.matches = null;
        // Durable-list paging: nextOffset is the server's
        // cursor for LOAD MORE (null = no more pages / an
        // older client that only ever returns page one).
        this.matchesTotal = null;
        this.matchesNextOffset = null;
        this._loadingMoreMatches = false;
        this.replay = null;
        this.coach = null;
        this.slowMo = null;
        this.clip = null;
        this.clipFrame = 0;
        this._clipTimer = null;
        this.share = null;
        this.currentShot = 0;
        this.state = "idle";
        this.error = null;
        this._pending = null;

        this.element = null;

        if (this.doc) {
            this._build();
        }
    }

    _el(tag, className, text) {
        const node = this.doc.createElement(tag);
        if (className) {
            node.className = className;
        }
        if (text !== undefined) {
            node.textContent = text;
        }
        return node;
    }

    _build() {
        ensureStyle(this.doc);

        const el = (t, c, x) => this._el(t, c, x);

        this.element = el("div", "p3d-scrim p3d-scrim--show p3d-replays");
        this.card = el("div", "p3d-panel p3d-replays__card");

        const head = el("div", "p3d-replays__head");
        const titles = el("div");
        titles.append(
            el("div", "p3d-replays__eyebrow",
                "SHOT BY SHOT · PROOF A MATCH WAS REAL"),
            el("div", "p3d-replays__title", "REPLAYS")
        );

        this.backButton = el("button", "p3d-btn", "BACK TO LOBBY");
        this.backButton.type = "button";
        this.backButton.addEventListener("click", () => {
            if (typeof this.onBack === "function") {
                this.onBack();
            }
        });

        head.append(titles, this.backButton);

        this.bodyEl = el("div", "p3d-replays__body");
        this.statusEl = el("div", "p3d-replays__status");
        this.statusEl.setAttribute?.("aria-live", "polite");

        this.card.append(head, this.bodyEl, this.statusEl);
        this.element.appendChild(this.card);

        this._render();
    }

    mount(parent) {
        if (parent && this.element) {
            parent.appendChild(this.element);
        }
        return this.element;
    }

    _status(text, tone = "") {
        if (!this.statusEl) {
            return;
        }
        this.statusEl.textContent = text || "";
        this.statusEl.className = "p3d-replays__status" +
            (tone ? ` p3d-replays__status--${tone}` : "");
    }

    _nameOf(userId) {
        if (!this.replay || !Array.isArray(this.replay.players)) {
            return typeof userId === "string" ? userId.slice(0, 8) : "Player";
        }
        const found = this.replay.players.find(
            (p) => p.userId === userId);
        if (found && found.username) {
            return found.username;
        }
        return typeof userId === "string" ? userId.slice(0, 8) : "Player";
    }

    /** The share link for a minted token: the API path, with the
     *  site origin in front when the page has one. */
    shareLink(token) {
        const origin = (typeof location !== "undefined" &&
            location && location.origin) ? location.origin : "";
        return `${origin}/api/replays/share/${token}`;
    }

    /**
     * Load-on-entry: the player's own recorded matches, so
     * the screen opens on a list to tap instead of a match id
     * to type. A loaded match is refetched too. Never throws;
     * a failed list leaves the id entry working.
     */
    async refresh() {
        await this.loadList();
        if (this.matchId) {
            return this.load(this.matchId);
        }
        return { ok: Array.isArray(this.matches) };
    }

    /** Fetches the own-matches list (GET /api/replays/mine). */
    async loadList() {
        const result = await this._call(
            () => this.ws5Client.getMyReplays());
        this.matches = result && result.ok &&
            Array.isArray(result.replays)
            ? result.replays
            : [];
        this.matchesTotal = result && result.ok &&
            Number.isInteger(result.total)
            ? result.total
            : null;
        this.matchesNextOffset = result && result.ok &&
            Number.isInteger(result.nextOffset)
            ? result.nextOffset
            : null;
        this._render();
        return result;
    }

    /**
     * Appends the next page of the durable own-matches list.
     * Rows already shown are not repeated (a match finishing
     * between pages shifts every offset by one). Never
     * throws; a failed page leaves the list as it was.
     */
    async loadMoreList() {
        if (this._loadingMoreMatches ||
            !Number.isInteger(this.matchesNextOffset) ||
            !this.ws5Client ||
            typeof this.ws5Client.getMyReplaysPage !== "function") {
            return { ok: false, reason: "NO_MORE_PAGES" };
        }
        this._loadingMoreMatches = true;
        try {
            const result = await this._call(
                () => this.ws5Client.getMyReplaysPage(
                    20, this.matchesNextOffset));
            if (!result || !result.ok ||
                !Array.isArray(result.replays)) {
                this._status(
                    "More matches could not be loaded.", "bad");
                return { ok: false,
                    reason: (result && result.reason) ||
                        "REQUEST_FAILED" };
            }
            const seen = new Set(
                (this.matches || []).map((m) => m.matchId));
            this.matches = [
                ...(this.matches || []),
                ...result.replays.filter(
                    (m) => m && !seen.has(m.matchId))
            ];
            if (Number.isInteger(result.total)) {
                this.matchesTotal = result.total;
            }
            this.matchesNextOffset =
                Number.isInteger(result.nextOffset)
                    ? result.nextOffset
                    : null;
            this._render();
            return { ok: true };
        } finally {
            this._loadingMoreMatches = false;
        }
    }

    /**
     * Plays the player's best-shot clip in a match: the
     * server picks their highest-rated shot (the prize's own
     * maths) and returns the existing clip frames for it.
     * With a matchId from the list, that match loads first.
     */
    async loadBestClip(matchId) {
        const id = typeof matchId === "string" && matchId.trim() !== ""
            ? matchId.trim()
            : this.matchId;
        if (!id) {
            this._status("Pick a match first.", "bad");
            return { ok: false, reason: "NO_MATCH" };
        }
        if (id !== this.matchId || !this.replay) {
            const loaded = await this.load(id);
            if (!loaded.ok) {
                return loaded;
            }
        }
        const result = await this._call(
            () => this.ws5Client.getBestShotClip(id));
        if (!result || !result.ok || !result.clip) {
            this._status(
                result && result.reason === "NO_BEST_SHOT"
                    ? "No rated best shot in this match yet."
                    : `Best-shot clip could not be loaded: ` +
                        `${result && result.reason}`,
                "bad");
            return { ok: false, reason: result && result.reason };
        }
        this._stopClip();
        this.clip = result.clip;
        this.clipFrame = 0;
        const shots = Array.isArray(this.replay.shots)
            ? this.replay.shots : [];
        const at = shots.findIndex(
            (shot) => shot.n === result.clip.shotNumber);
        if (at !== -1) {
            this.currentShot = at;
        }
        this._status(
            `Your best shot: shot ${result.clip.shotNumber}` +
            (Number.isFinite(result.score)
                ? ` (${result.score}/100)` : ""), "good");
        this._render();
        return { ok: true };
    }

    /**
     * Loads one finished match's replay. Never throws: a failed
     * call leaves an error line, not a crash.
     */
    load(matchId) {
        const id = typeof matchId === "string" ? matchId.trim() : "";
        if (id.length === 0) {
            this._status("Type a match id first.", "bad");
            return Promise.resolve({ ok: false, reason: "EMPTY_MATCH_ID" });
        }
        if (!this.ws5Client ||
            typeof this.ws5Client.getReplay !== "function") {
            this.state = "error";
            this.error = "NO_CLIENT";
            this._render();
            return Promise.resolve({ ok: false, reason: "NO_CLIENT" });
        }
        if (this._pending) {
            return this._pending;
        }
        this.state = "loading";
        this._render();
        this._pending = (async () => {
            let result = null;
            try {
                result = await this.ws5Client.getReplay(id);
            } catch {
                result = null;
            }
            if (!result || !result.ok || !result.replay) {
                this.state = "error";
                this.error = (result && result.reason) || "REQUEST_FAILED";
                this._status(
                    `Could not load that replay: ${this.error}`, "bad");
                this._render();
                return { ok: false, reason: this.error };
            }
            this.matchId = id;
            this.replay = result.replay;
            this.coach = null;
            this.slowMo = null;
            this._stopClip();
            this.clip = null;
            this.clipFrame = 0;
            this.share = null;
            this.currentShot = 0;
            this.state = "idle";
            this.error = null;
            this._status("", "");
            this._render();
            return { ok: true };
        })().finally(() => {
            this._pending = null;
        });
        return this._pending;
    }

    /** Slow-mo of the last shot of the loaded replay. */
    async slowMoLastShot() {
        if (!this.replay) {
            return;
        }
        const result = await this._call(
            () => this.ws5Client.getSlowMoLastShot(this.matchId));
        if (!result || !result.ok) {
            this._status(
                `Slow-mo could not be loaded: ${result && result.reason}`, "bad");
            return;
        }
        this.slowMo = result;
        this._render();
    }

    /**
     * Loads the rendered clip spec for the currently selected
     * shot (the best-shot prize clip is the same call with the
     * prize's shot number) and shows its first frame.
     */
    async loadClip() {
        if (!this.replay) {
            return;
        }
        const shots = Array.isArray(this.replay.shots)
            ? this.replay.shots : [];
        const shot = shots[this.currentShot];
        if (!shot || !Number.isInteger(shot.n)) {
            this._status("No recorded shot to clip.", "bad");
            return;
        }
        const result = await this._call(
            () => this.ws5Client.getShotClip(this.matchId, shot.n));
        if (!result || !result.ok || !result.clip) {
            this._status(
                `Clip could not be loaded: ${result && result.reason}`, "bad");
            return;
        }
        this._stopClip();
        this.clip = result.clip;
        this.clipFrame = 0;
        this._render();
    }

    _stopClip() {
        if (this._clipTimer !== null) {
            clearInterval(this._clipTimer);
            this._clipTimer = null;
        }
    }

    /** Plays/pauses the loaded clip frame sequence. */
    toggleClipPlay() {
        if (!this.clip || !Array.isArray(this.clip.frames) ||
            this.clip.frames.length === 0) {
            return;
        }
        if (this._clipTimer !== null) {
            this._stopClip();
            this._render();
            return;
        }
        if (this.clipFrame >= this.clip.frames.length - 1) {
            this.clipFrame = 0;
        }
        const fps = Number.isFinite(this.clip.fps) && this.clip.fps > 0
            ? this.clip.fps : 12;
        this._clipTimer = setInterval(() => {
            if (this.clipFrame >= this.clip.frames.length - 1) {
                this._stopClip();
                this._render();
                return;
            }
            this.clipFrame += 1;
            this._render();
        }, Math.round(1000 / fps));
        this._render();
    }

    /** Steps the clip player one frame. */
    stepClipFrame(delta) {
        if (!this.clip || !Array.isArray(this.clip.frames)) {
            return;
        }
        this._stopClip();
        this.clipFrame = Math.max(0, Math.min(
            this.clip.frames.length - 1, this.clipFrame + delta));
        this._render();
    }

    /** Mints a share token for the loaded replay. */
    async shareReplay() {
        if (!this.replay) {
            return;
        }
        const result = await this._call(
            () => this.ws5Client.shareReplay(this.matchId));
        if (!result || !result.ok) {
            this._status(
                `Sharing failed: ${result && result.reason}`, "bad");
            return;
        }
        this.share = result;
        this._status("Share link ready — anyone with it can watch the replay.", "good");
        this._render();
    }

    /** Revokes every live share link for the loaded replay. */
    async stopSharing() {
        if (!this.replay ||
                typeof this.ws5Client.revokeReplayShares !==
                    "function") {
            return;
        }
        const result = await this._call(
            () => this.ws5Client.revokeReplayShares(this.matchId));
        if (!result || !result.ok) {
            this._status(
                `Could not stop sharing: ${result && result.reason}`,
                "bad");
            return;
        }
        this.share = null;
        this._status(
            "Sharing stopped — every share link for this match " +
            "has been revoked.", "good");
        this._render();
    }

    /** The shot-coach lines for the loaded replay. */
    async loadCoach() {
        if (!this.replay) {
            return;
        }
        const result = await this._call(
            () => this.ws5Client.getCoach(this.matchId));
        if (!result || !result.ok) {
            this._status(
                `Coach lines could not be loaded: ${result && result.reason}`, "bad");
            return;
        }
        this.coach = result;
        this._render();
    }

    /** One guarded client call: a throwing client becomes a failed result. */
    async _call(fn) {
        if (!this.ws5Client || typeof fn !== "function") {
            return { ok: false, reason: "NO_CLIENT" };
        }
        try {
            return await fn();
        } catch {
            return { ok: false, reason: "REQUEST_FAILED" };
        }
    }

    _step(delta) {
        if (!this.replay || !Array.isArray(this.replay.shots) ||
            this.replay.shots.length === 0) {
            return;
        }
        const next = this.currentShot + delta;
        this.currentShot = Math.max(0, Math.min(
            this.replay.shots.length - 1, next));
        this._render();
    }

    _render() {
        if (!this.bodyEl) {
            return;
        }
        const el = (t, c, x) => this._el(t, c, x);
        this.bodyEl.replaceChildren();

        // ---- your matches (the list is the entry point) ----
        this.bodyEl.appendChild(
            el("div", "p3d-replays__section", "YOUR MATCHES"));
        if (!Array.isArray(this.matches)) {
            this.bodyEl.appendChild(
                el("div", "p3d-replays__line p3d-replays__dim",
                    "Loading your recorded matches…"));
        } else if (this.matches.length === 0) {
            this.bodyEl.appendChild(
                el("div", "p3d-replays__line p3d-replays__dim",
                    "No recorded matches yet — finish a match " +
                    "and its replay will be here."));
        } else {
            for (const summary of this.matches) {
                const node = el("div", "p3d-replays__shot");
                node.appendChild(
                    el("div", "p3d-replays__line",
                        matchSummaryLine(summary)));
                const row = el("div", "p3d-replays__row");
                const watch = el("button", "p3d-btn", "WATCH");
                watch.type = "button";
                watch.addEventListener("click", () =>
                    this.load(summary.matchId));
                row.appendChild(watch);
                if (summary.bestShot) {
                    const best = el("button", "p3d-btn",
                        "BEST SHOT CLIP");
                    best.type = "button";
                    best.addEventListener("click", () =>
                        this.loadBestClip(summary.matchId));
                    row.appendChild(best);
                }
                node.appendChild(row);
                this.bodyEl.appendChild(node);
            }
            if (Number.isInteger(this.matchesNextOffset)) {
                const moreRow = el("div", "p3d-replays__row");
                const more = el("button", "p3d-btn", "LOAD MORE");
                more.type = "button";
                more.addEventListener("click", () =>
                    this.loadMoreList());
                moreRow.appendChild(more);
                if (Number.isInteger(this.matchesTotal)) {
                    moreRow.appendChild(
                        el("div",
                            "p3d-replays__line p3d-replays__dim",
                            `Showing ${this.matches.length} of ` +
                            `${this.matchesTotal}`));
                }
                this.bodyEl.appendChild(moreRow);
            }
        }

        // ---- pick a match ----
        this.bodyEl.appendChild(
            el("div", "p3d-replays__section", "WATCH A MATCH"));
        this.bodyEl.appendChild(
            el("div", "p3d-replays__line p3d-replays__dim",
                "Only a player who sat at the table can open its " +
                "replay. Find a match id in your match history."));
        const form = el("div", "p3d-replays__row");
        this.matchInput = el("input", "p3d-replays__input");
        this.matchInput.type = "text";
        this.matchInput.placeholder = "Match id";
        this.matchInput.setAttribute?.("aria-label", "Match id");
        if (this.matchId) {
            this.matchInput.value = this.matchId;
        }
        this.matchInput.addEventListener("keydown", (event) => {
            if (event && event.key === "Enter") {
                this.load(this.matchInput.value);
            }
        });
        const loadButton = el("button", "p3d-btn", "LOAD REPLAY");
        loadButton.type = "button";
        loadButton.addEventListener("click", () =>
            this.load(this.matchInput.value));
        form.append(this.matchInput, loadButton);
        this.bodyEl.appendChild(form);

        if (this.state === "loading") {
            this.bodyEl.appendChild(
                el("div", "p3d-replays__line p3d-replays__dim",
                    "Loading the replay…"));
            return;
        }

        if (this.state === "error" || !this.replay) {
            if (this.state === "error") {
                this.bodyEl.appendChild(
                    el("div", "p3d-replays__line",
                        "That replay could not be loaded. Check the " +
                        "match id, or that you played in that match."));
            }
            return;
        }

        const replay = this.replay;
        const shots = Array.isArray(replay.shots) ? replay.shots : [];

        // ---- the replay, shot by shot ----
        this.bodyEl.appendChild(
            el("div", "p3d-replays__section", "THE MATCH"));
        const players = (replay.players || [])
            .map((p) => p.username || String(p.userId || "").slice(0, 8));
        this.bodyEl.appendChild(
            el("div", "p3d-replays__line",
                players.length > 0
                    ? players.join(" vs ")
                    : `Match ${replay.matchId || this.matchId}`));
        this.bodyEl.appendChild(
            el("div", "p3d-replays__line p3d-replays__dim",
                `${shots.length} shot${shots.length === 1 ? "" : "s"}` +
                (replay.recordedAt
                    ? ` · recorded ${new Date(replay.recordedAt).toLocaleString([], {
                        day: "numeric", month: "short",
                        hour: "2-digit", minute: "2-digit"
                    })}`
                    : "")));

        if (shots.length === 0) {
            this.bodyEl.appendChild(
                el("div", "p3d-replays__line p3d-replays__dim",
                    "This match has no recorded shots."));
        } else {
            const stepRow = el("div", "p3d-replays__row");
            const prev = el("button", "p3d-btn", "◀ PREV SHOT");
            prev.type = "button";
            prev.disabled = this.currentShot <= 0;
            prev.addEventListener("click", () => this._step(-1));
            const next = el("button", "p3d-btn", "NEXT SHOT ▶");
            next.type = "button";
            next.disabled = this.currentShot >= shots.length - 1;
            next.addEventListener("click", () => this._step(1));
            stepRow.append(prev, next);
            stepRow.appendChild(
                el("div", "p3d-replays__line",
                    `Shot ${this.currentShot + 1} of ${shots.length}`));
            this.bodyEl.appendChild(stepRow);

            for (let i = 0; i < shots.length; i += 1) {
                const shot = shots[i];
                const node = el("div",
                    "p3d-replays__shot" +
                    (i === this.currentShot
                        ? " p3d-replays__shot--current" : ""),
                    shotLine(shot, (id) => this._nameOf(id)));
                this.bodyEl.appendChild(node);
            }
        }

        // ---- actions on the loaded replay ----
        const actions = el("div", "p3d-replays__row");
        const slowMoButton = el("button", "p3d-btn", "SLOW-MO LAST SHOT");
        slowMoButton.type = "button";
        slowMoButton.disabled = shots.length === 0;
        slowMoButton.addEventListener("click", () => this.slowMoLastShot());
        const shareButton = el("button", "p3d-btn", "SHARE REPLAY");
        shareButton.type = "button";
        shareButton.addEventListener("click", () => this.shareReplay());
        const clipButton = el("button", "p3d-btn", "PLAY SHOT CLIP");
        clipButton.type = "button";
        clipButton.disabled = shots.length === 0;
        clipButton.addEventListener("click", () => this.loadClip());
        actions.appendChild(clipButton);
        const bestClipButton = el("button", "p3d-btn",
            "BEST SHOT CLIP");
        bestClipButton.type = "button";
        bestClipButton.disabled = shots.length === 0;
        bestClipButton.addEventListener("click", () =>
            this.loadBestClip());
        actions.appendChild(bestClipButton);
        const coachButton = el("button", "p3d-btn", "SHOT COACH");
        coachButton.type = "button";
        coachButton.addEventListener("click", () => this.loadCoach());
        actions.append(slowMoButton, shareButton, coachButton);
        this.bodyEl.appendChild(actions);

        // ---- slow-mo ----
        if (this.slowMo) {
            this.bodyEl.appendChild(
                el("div", "p3d-replays__section", "SLOW-MO · LAST SHOT"));
            this.bodyEl.appendChild(
                el("div", "p3d-replays__line",
                    `${this.slowMo.slowMoFactor ?? 0.25}× speed · ` +
                    `phases: ${(this.slowMo.phases || []).join(" → ")}`));
            if (this.slowMo.shot) {
                this.bodyEl.appendChild(
                    el("div", "p3d-replays__shot",
                        shotLine(this.slowMo.shot, (id) => this._nameOf(id))));
            }
        }

        // ---- rendered shot clip ----
        if (this.clip && Array.isArray(this.clip.frames) &&
            this.clip.frames.length > 0) {
            const frame = this.clip.frames[
                Math.min(this.clipFrame, this.clip.frames.length - 1)];
            this.bodyEl.appendChild(
                el("div", "p3d-replays__section",
                    this.clip.isBest
                        ? "BEST SHOT CLIP" +
                            (Number.isFinite(this.clip.score)
                                ? ` · ${this.clip.score}/100` : "")
                        : "SHOT CLIP"));
            this.bodyEl.appendChild(
                el("div", "p3d-replays__line",
                    clipFrameText(this.clip, this.clipFrame)));
            this.bodyEl.appendChild(
                el("div", "p3d-replays__line p3d-replays__dim",
                    this.clip.fidelity === "recorded-next-table"
                        ? "Rendered from the recorded table before " +
                          "and after the shot."
                        : "Rendered from the recorded shot; ball " +
                          "paths between recorded positions are " +
                          "interpolated, not re-simulated."));
            const table = el("div", "p3d-replays__table");
            const place = (node, x, z) => {
                const pos = ballPositionPercent(x, z);
                node.style.left = `${pos.left}%`;
                node.style.top = `${pos.top}%`;
                table.appendChild(node);
            };
            if (frame.cue && frame.cue.visible) {
                place(el("div",
                    "p3d-replays__ball p3d-replays__ball--cue"),
                    frame.cue.x, frame.cue.z);
            }
            for (const ball of frame.balls || []) {
                if (!ball.visible ||
                    !Number.isInteger(ball.number)) {
                    continue;
                }
                place(el("div", "p3d-replays__ball",
                    String(ball.number)), ball.x, ball.z);
            }
            this.bodyEl.appendChild(table);
            const clipRow = el("div", "p3d-replays__row");
            const play = el("button", "p3d-btn",
                this._clipTimer !== null ? "PAUSE CLIP" : "PLAY CLIP");
            play.type = "button";
            play.addEventListener("click", () => this.toggleClipPlay());
            const prevFrame = el("button", "p3d-btn", "◀ FRAME");
            prevFrame.type = "button";
            prevFrame.disabled = this.clipFrame <= 0;
            prevFrame.addEventListener("click",
                () => this.stepClipFrame(-1));
            const nextFrame = el("button", "p3d-btn", "FRAME ▶");
            nextFrame.type = "button";
            nextFrame.disabled =
                this.clipFrame >= this.clip.frames.length - 1;
            nextFrame.addEventListener("click",
                () => this.stepClipFrame(1));
            clipRow.append(play, prevFrame, nextFrame);
            this.bodyEl.appendChild(clipRow);
        }

        // ---- share link ----
        if (this.share && this.share.token) {
            this.bodyEl.appendChild(
                el("div", "p3d-replays__section", "SHARE LINK"));
            this.bodyEl.appendChild(
                el("div", "p3d-replays__line p3d-replays__dim",
                    "Anyone with this link can watch the replay. " +
                    "It shows shots only — never a stake or a payout."));
            this.bodyEl.appendChild(
                el("div", "p3d-replays__line",
                    this.shareLink(this.share.token)));
            if (this.share.expiresAt) {
                this.bodyEl.appendChild(
                    el("div", "p3d-replays__line p3d-replays__dim",
                        `Link expires ${new Date(
                            this.share.expiresAt).toLocaleDateString([], {
                            day: "numeric", month: "short",
                            year: "numeric"
                        })}.`));
            }
            const stopButton = el(
                "button", "p3d-btn", "STOP SHARING");
            stopButton.type = "button";
            stopButton.addEventListener(
                "click", () => this.stopSharing());
            const stopRow = el("div", "p3d-replays__row");
            stopRow.appendChild(stopButton);
            this.bodyEl.appendChild(stopRow);
        }

        // ---- shot coach ----
        if (this.coach) {
            this.bodyEl.appendChild(
                el("div", "p3d-replays__section", "SHOT COACH"));
            const lines = Array.isArray(this.coach.shots)
                ? this.coach.shots
                : [];
            this.bodyEl.appendChild(
                el("div", "p3d-replays__line p3d-replays__dim",
                    `${this.coach.missed ?? lines.length} missed shot` +
                    `${(this.coach.missed ?? 0) === 1 ? "" : "s"}` +
                    (this.coach.skippedNoTable
                        ? ` · ${this.coach.skippedNoTable} without a recorded table`
                        : "")));
            if (lines.length === 0) {
                this.bodyEl.appendChild(
                    el("div", "p3d-replays__line",
                        "No missed shots with a line in this match — " +
                        "either you potted everything, or the shots " +
                        "have no recorded table."));
            } else {
                for (const line of lines) {
                    this.bodyEl.appendChild(
                        el("div", "p3d-replays__coach",
                            coachLineText(line)));
                }
            }
        }
    }

}

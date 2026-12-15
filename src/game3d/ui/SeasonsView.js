import { ensureOverlayStyles } from "./overlayPrimitive.js";

// ============================================================
// SEASONS VIEW (2026-12-13, WS5 UI)
// ============================================================
//
// The season screen (plan §9, WS5 services): the current
// monthly season, when it ends, the tier rewards for every
// band, and the player's own visible rating + tier + the
// reward that tier earns at season end.
//
// ---- DISPLAY ONLY ----
// Everything shown comes from GET /api/seasons and
// GET /api/seasons/me, drawn as sent. Nothing here knows a
// tier band, a reward amount or a reset rule: the server
// decides those, and the season id / end date / reward on
// screen are the server's answers.
//
// ---- THE HIDDEN POINT IS NEVER HERE ----
// The season moves the VISIBLE rating only. This view fetches
// only the two season endpoints, which never carry the hidden
// point, and it renders only named fields from those answers
// - never a dump of a payload - so no hidden-point, wallet or
// USDT figure can ever appear on this screen, whatever the
// server sends. The test pins that with adversarial payloads.

const STYLE_ID = "pool3d-seasons-style";

const CSS = `
.p3d-seasons {
    --se-lime: var(--arena-lime, #C6FF5A);
    --se-gold: var(--arena-gold, #F7D250);
    --se-text: var(--arena-text, #EDEFE8);
    --se-dim: rgba(237, 239, 232, 0.52);
    --se-line: rgba(237, 239, 232, 0.08);
    --se-display: var(--arena-font-display, system-ui, sans-serif);
    --se-body: var(--arena-font-body, system-ui, sans-serif);
    background: rgba(6, 8, 10, 0.55);
}
.p3d-seasons__card {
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
    color: var(--se-text);
}
.p3d-seasons__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 12px;
}
.p3d-seasons__eyebrow {
    font-family: var(--se-body);
    font-size: 11px;
    letter-spacing: 0.18em;
    color: var(--se-dim);
}
.p3d-seasons__title {
    font-family: var(--se-display);
    font-size: 32px;
    line-height: 1;
    letter-spacing: 0.02em;
}
.p3d-seasons__body {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
    min-height: 0;
    padding-right: 4px;
}
.p3d-seasons__section {
    font-family: var(--se-body);
    font-weight: 700;
    font-size: 13px;
    letter-spacing: 0.08em;
    margin: 16px 0 8px;
}
.p3d-seasons__section:first-child { margin-top: 0; }
.p3d-seasons__line {
    font-family: var(--se-body);
    font-size: 14px;
    line-height: 1.5;
}
.p3d-seasons__line--big {
    font-family: var(--se-display);
    font-size: 24px;
    line-height: 1.2;
}
.p3d-seasons__dim { color: var(--se-dim); }
.p3d-seasons__gold { color: var(--se-gold); }
.p3d-seasons__reward {
    border: 1px solid var(--se-line);
    border-radius: 10px;
    padding: 10px 12px;
    margin-top: 8px;
    font-family: var(--se-body);
    font-size: 14px;
    line-height: 1.5;
}
.p3d-seasons__reward--mine {
    border-color: rgba(198, 255, 90, 0.4);
}
.p3d-seasons__status {
    min-height: 18px;
    font-family: var(--se-body);
    font-size: 13px;
    color: var(--se-dim);
    margin: 8px 0;
}
.p3d-seasons__status--bad { color: #FF8A7A; }
@media (max-width: 560px) {
    .p3d-seasons__card {
        height: 100vh;
        max-height: 100vh;
        border-radius: 0;
        padding: 12px;
        padding-bottom: calc(16px + env(safe-area-inset-bottom));
    }
    @supports (max-height: 100dvh) {
        .p3d-seasons__card { height: 100dvh; max-height: 100dvh; }
    }
    .p3d-seasons__title { font-size: 28px; }
    .p3d-seasons .p3d-btn { min-height: 44px; }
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

/** "BRONZE" -> "Bronze". Pure. */
export function tierName(tier) {
    const value = typeof tier === "string" ? tier : "";
    if (value.length === 0) {
        return "Bronze";
    }
    return value.charAt(0).toUpperCase() +
        value.slice(1).toLowerCase();
}

/**
 * One line for when the season ends. Pure.
 *
 * "Ends 1 Jan 2027 · 19 days left" while it runs, "Season
 * ended 1 Dec 2026" once it has, "" when the date is not one.
 * The date is built from UTC parts with fixed month names,
 * never toLocaleDateString: the season is a UTC month, and
 * the line must read the same on every device and locale.
 */
const MONTHS = Object.freeze([
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
]);

export function formatSeasonEnd(endsAt, nowMs = Date.now()) {
    // A null is not "no date" to the Date constructor - it is
    // the epoch - so non-string, non-Date input is refused
    // here rather than rendered as a 1970 season.
    if (typeof endsAt !== "string" && !(endsAt instanceof Date)) {
        return "";
    }
    const end = new Date(endsAt).getTime();
    if (!Number.isFinite(end)) {
        return "";
    }
    const d = new Date(end);
    const date = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
    if (end <= nowMs) {
        return `Season ended ${date}`;
    }
    const days = Math.ceil((end - nowMs) / 86400000);
    return `Ends ${date} · ${days} day${days === 1 ? "" : "s"} left`;
}

// Human names for the cosmetic ids the server sends. The cue
// names mirror server/config/cueSkins.js (the catalog the shop
// shows); frame ids are "frame-<tier>". An unknown id is
// humanised (prefix dropped, words capitalised) so a raw id
// like "frame-bronze" or "royal-gold" never reaches the screen.
const CUE_SKIN_LABELS = Object.freeze({
    classic: "Arena Classic",
    midnight: "Midnight",
    crimson: "Crimson",
    ocean: "Ocean",
    "royal-gold": "Royal Gold",
    neon: "Neon Pulse",
    "streak-7": "Seven Day",
    "streak-30": "Thirty Day",
    "league-medal": "League Medal"
});

const FRAME_LABELS = Object.freeze({
    "frame-bronze": "Bronze",
    "frame-silver": "Silver",
    "frame-gold": "Gold",
    "frame-diamond": "Diamond"
});

function humaniseId(id) {
    return String(id)
        .replace(/^frame-/, "")
        .split(/[-_]+/)
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(" ");
}

/** "500 Coins · Midnight cue skin · Bronze profile frame". Pure. */
export function rewardText(reward) {
    if (!reward) {
        return "No reward for this tier.";
    }
    const parts = [];
    if (Number.isFinite(reward.coins) && reward.coins > 0) {
        parts.push(`${reward.coins} Coins`);
    }
    if (reward.cueSkin) {
        const label = CUE_SKIN_LABELS[reward.cueSkin] ||
            humaniseId(reward.cueSkin);
        if (label) {
            parts.push(`${label} cue skin`);
        }
    }
    if (reward.frame) {
        // The frame is persisted at rollover (migration 073)
        // and owned frames are named in YOUR FRAMES below;
        // there is no equip UI yet (Sir's design). Its human
        // name is shown so the player knows which frame the
        // tier earns - never the raw id.
        const label = FRAME_LABELS[reward.frame] ||
            humaniseId(reward.frame);
        if (label) {
            parts.push(`${label} profile frame`);
        }
    }
    return parts.length > 0
        ? parts.join(" · ")
        : "No reward for this tier.";
}

/** "Gold profile frame · Season 2026-11". Pure, display only. */
export function ownedFrameText(frame) {
    if (!frame || typeof frame.frameId !== "string" ||
        typeof frame.seasonId !== "string" ||
        !/^\d{4}-(0[1-9]|1[0-2])$/.test(frame.seasonId)) {
        return "";
    }
    const label = FRAME_LABELS[frame.frameId] ||
        humaniseId(frame.frameId);
    return label
        ? `${label} profile frame · Season ${frame.seasonId}`
        : "";
}

/** Tier bands, in the order the server lists them. */
export const TIER_ORDER = Object.freeze([
    "BRONZE", "SILVER", "GOLD", "DIAMOND"
]);

export default class SeasonsView {

    /**
     * @param {object} options
     * @param {object} options.ws5Client - getSeason()/getMySeason()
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

        this.season = null;
        this.me = null;
        this.state = "idle";
        this.error = null;
        this.meError = null;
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

        this.element = el("div", "p3d-scrim p3d-scrim--show p3d-seasons");
        this.card = el("div", "p3d-panel p3d-seasons__card");

        const head = el("div", "p3d-seasons__head");
        const titles = el("div");
        titles.append(
            el("div", "p3d-seasons__eyebrow",
                "ONE SEASON A MONTH · VISIBLE RANK ONLY"),
            el("div", "p3d-seasons__title", "SEASONS")
        );

        this.backButton = el("button", "p3d-btn", "BACK TO LOBBY");
        this.backButton.type = "button";
        this.backButton.addEventListener("click", () => {
            if (typeof this.onBack === "function") {
                this.onBack();
            }
        });

        head.append(titles, this.backButton);

        this.bodyEl = el("div", "p3d-seasons__body");
        this.statusEl = el("div", "p3d-seasons__status");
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
        this.statusEl.className = "p3d-seasons__status" +
            (tone ? ` p3d-seasons__status--${tone}` : "");
    }

    /**
     * Refetches the season and the player's place in it.
     * Never throws: a failed call leaves an error line, not a
     * crash, and the other half still renders when it loaded.
     */
    refresh() {
        if (this._pending) {
            return this._pending;
        }
        if (!this.ws5Client ||
            typeof this.ws5Client.getSeason !== "function" ||
            typeof this.ws5Client.getMySeason !== "function") {
            this.state = "error";
            this.error = "NO_CLIENT";
            this._render();
            return Promise.resolve({ ok: false, reason: "NO_CLIENT" });
        }
        this.state = "loading";
        this._render();
        this._pending = (async () => {
            let season = null;
            let me = null;
            try {
                season = await this.ws5Client.getSeason();
            } catch {
                season = null;
            }
            try {
                me = await this.ws5Client.getMySeason();
            } catch {
                me = null;
            }
            if (!season || !season.ok) {
                this.state = "error";
                this.error = (season && season.reason) || "REQUEST_FAILED";
                this._status(
                    `Could not load the season: ${this.error}`, "bad");
                this._render();
                return { ok: false, reason: this.error };
            }
            this.season = season;
            this.error = null;
            if (!me || !me.ok) {
                this.me = null;
                this.meError = (me && me.reason) || "REQUEST_FAILED";
            } else {
                this.me = me;
                this.meError = null;
            }
            this.state = "idle";
            this._status("", "");
            this._render();
            return { ok: true };
        })().finally(() => {
            this._pending = null;
        });
        return this._pending;
    }

    _render() {
        if (!this.bodyEl) {
            return;
        }
        const el = (t, c, x) => this._el(t, c, x);
        this.bodyEl.replaceChildren();

        if (this.state === "loading") {
            this.bodyEl.appendChild(
                el("div", "p3d-seasons__line p3d-seasons__dim",
                    "Loading the season…"));
            return;
        }

        if (this.state === "error" || !this.season) {
            this.bodyEl.appendChild(
                el("div", "p3d-seasons__line",
                    "The season could not be loaded. Try again from the lobby."));
            return;
        }

        // ---- the season itself ----
        this.bodyEl.appendChild(
            el("div", "p3d-seasons__section", "THIS SEASON"));
        this.bodyEl.appendChild(
            el("div", "p3d-seasons__line p3d-seasons__line--big",
                `Season ${this.season.seasonId || ""}`));
        const ends = formatSeasonEnd(this.season.endsAt);
        if (ends) {
            this.bodyEl.appendChild(
                el("div", "p3d-seasons__line p3d-seasons__dim", ends));
        }
        this.bodyEl.appendChild(
            el("div", "p3d-seasons__line p3d-seasons__dim",
                "At season end your visible rating resets to 1000. " +
                "Rewards are paid for the tier you finish in."));

        // ---- tier rewards ----
        this.bodyEl.appendChild(
            el("div", "p3d-seasons__section", "TIER REWARDS"));
        const rewards = (this.season.rewards &&
            typeof this.season.rewards === "object")
            ? this.season.rewards
            : {};
        let shown = 0;
        for (const tier of TIER_ORDER) {
            if (!rewards[tier]) {
                continue;
            }
            shown += 1;
            const card = el("div", "p3d-seasons__reward" +
                (this.me && this.me.tier === tier
                    ? " p3d-seasons__reward--mine" : ""));
            card.appendChild(
                el("div", "p3d-seasons__line",
                    tierName(tier) +
                    (this.me && this.me.tier === tier
                        ? " · your tier" : "")));
            card.appendChild(
                el("div", "p3d-seasons__line p3d-seasons__dim",
                    rewardText(rewards[tier])));
            this.bodyEl.appendChild(card);
        }
        if (shown === 0) {
            this.bodyEl.appendChild(
                el("div", "p3d-seasons__line p3d-seasons__dim",
                    "No tier rewards listed for this season."));
        }

        // ---- my place in it ----
        this.bodyEl.appendChild(
            el("div", "p3d-seasons__section", "YOUR SEASON"));
        if (this.meError || !this.me) {
            this.bodyEl.appendChild(
                el("div", "p3d-seasons__line",
                    "Your season could not be loaded. " +
                    "The season above is still current."));
            return;
        }
        this.bodyEl.appendChild(
            el("div", "p3d-seasons__line p3d-seasons__line--big",
                `${tierName(this.me.tier)} · ${this.me.rating ?? "—"} rating`));
        this.bodyEl.appendChild(
            el("div", "p3d-seasons__line p3d-seasons__dim",
                `Season ${this.me.seasonId || this.season.seasonId || ""}`));
        const mine = el("div", "p3d-seasons__reward p3d-seasons__reward--mine");
        mine.appendChild(
            el("div", "p3d-seasons__line", "Your tier reward at season end"));
        mine.appendChild(
            el("div", "p3d-seasons__line p3d-seasons__gold",
                rewardText(this.me.reward)));
        this.bodyEl.appendChild(mine);

        // ---- frames already earned (migration 073) ----
        // Display only, named fields only: season + frame
        // name. No equip control - that design is Sir's.
        this.bodyEl.appendChild(
            el("div", "p3d-seasons__section", "YOUR FRAMES"));
        const owned = Array.isArray(this.me.ownedFrames)
            ? this.me.ownedFrames
                .map((frame) => ownedFrameText(frame))
                .filter(Boolean)
            : [];
        if (owned.length === 0) {
            this.bodyEl.appendChild(
                el("div", "p3d-seasons__line p3d-seasons__dim",
                    "No season frames yet. Finish a season to " +
                    "earn your tier's profile frame."));
        } else {
            for (const line of owned) {
                const card = el("div", "p3d-seasons__reward");
                card.appendChild(
                    el("div", "p3d-seasons__line", line));
                this.bodyEl.appendChild(card);
            }
        }
    }

}

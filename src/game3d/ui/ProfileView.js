import { buildSkeleton } from "./skeleton.js";
import { formatUsdt } from "../../shared/money.js";
import RankManager from "../../ranking/RankManager.js";
import XpSystem from "../../ranking/XpSystem.js";
import CueShop from "./CueShop.js";
import RewardsView from "./RewardsView.js";
import { AVATARS, AVATAR_IDS, isAvatar, paintAvatar } from "./avatars.js";
import { paintBadge } from "./badges.js";
import {
    partnerBadgeLabel
} from "../../../shared/identity/partnerBadge.js";

// ============================================================
// PROFILE VIEW
// ============================================================
//
// The player's competitive record.
//
// ---- DISPLAY ONLY ----
// Every number here came from GET /api/profile/me. Nothing is
// calculated, adjusted or cached-and-patched: no win rate is
// derived, no rating is predicted, no XP is added after a match.
// The server computed all of it inside the settlement
// transaction and this renders what it said.
//
// RankManager and XpSystem are imported to LAY OUT the bars -
// where a band starts and ends - not to decide a rating or a
// level. Duplicating the thresholds in CSS or in this file is
// exactly the drift the shared modules exist to prevent.
//
// ---- WHITELIST RENDERING ----
// _render() names every field it draws. A response that gained
// an unexpected `email` or `password_hash` would not appear on
// screen, because nothing here iterates the payload. That is a
// deliberate structural choice, not a filter that could be
// forgotten - see ProfileViewTest section F.

const STYLE_ID = "pool3d-profile-style";

const CSS = `
.p3d-profile { --p3d-gold: #e9c877; }
.p3d-profile .p3d-over__card {
    width: min(940px, 96vw);
    max-height: 92vh;
    overflow-y: auto;
    overflow-x: hidden;
    text-align: left;
    padding: clamp(14px, 2vw, 26px);
}
.p3d-profile__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    padding-bottom: clamp(10px, 1.4vw, 16px);
    border-bottom: 1px solid rgba(255, 255, 255, 0.12);
}
.p3d-profile__brand {
    font: 800 clamp(15px, 1.9vw, 22px)/1 system-ui, sans-serif;
    letter-spacing: 0.06em;
    color: var(--p3d-gold);
}
.p3d-profile__sub {
    font-size: clamp(9px, 0.85vw, 11px);
    letter-spacing: 0.14em;
    opacity: 0.6;
    margin-top: 4px;
}
.p3d-profile__identity {
    display: flex;
    align-items: center;
    gap: clamp(10px, 1.4vw, 18px);
    margin: clamp(14px, 1.8vw, 22px) 0;
}
.p3d-avatars { margin: -4px 0 clamp(14px, 1.8vw, 22px); }
.p3d-avatars__toggle.p3d-btn { min-height: 44px; padding: 8px 16px; font-size: 12px; }
.p3d-avatars__grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(52px, 1fr));
    gap: 10px;
    margin-top: 12px;
    max-width: 460px;
}
.p3d-avatars__choice {
    aspect-ratio: 1;
    min-width: 48px;
    border-radius: 50%;
    padding: 0;
    cursor: pointer;
    color: #1a1208;
    font: 800 20px/1 system-ui, sans-serif;
    background: linear-gradient(160deg, #f0d79a, #bf9a4e);
    border: 2px solid rgba(255, 255, 255, 0.14);
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
}
.p3d-avatars__choice.p3d-ava-art { background: none; }
.p3d-avatars__choice--on {
    border-color: #C6FF5A;
    box-shadow: 0 0 0 3px rgba(198, 255, 90, 0.28);
}
.p3d-avatars__choice:disabled { opacity: 0.5; cursor: default; }
.p3d-avatars__message { min-height: 18px; margin-top: 8px; font-size: 13px; opacity: 0.8; }
.p3d-avatars__cell { display: flex; flex-direction: column; align-items: center; gap: 4px; }
.p3d-avatars__choice--locked { filter: grayscale(1); opacity: 0.45; cursor: default; }
.p3d-avatars__how { font-size: 10px; line-height: 1.25; text-align: center; opacity: 0.72; }
.p3d-badges__shelf { display: flex; gap: 8px; margin-top: 8px; min-height: 34px; }
.p3d-badges__slot {
    width: 34px; height: 34px; border-radius: 10px; flex: 0 0 auto;
    border: 1px dashed rgba(255, 255, 255, 0.22);
    display: flex; align-items: center; justify-content: center;
}
.p3d-badges__slot--filled { border-style: solid; border-color: rgba(233, 200, 119, 0.55); }
.p3d-badges__grid {
    display: grid; grid-template-columns: repeat(auto-fill, minmax(76px, 1fr));
    gap: 10px; max-width: 560px;
}
.p3d-badges__cell {
    display: flex; flex-direction: column; align-items: center; gap: 4px;
    padding: 8px 4px; border-radius: 10px; cursor: pointer; color: inherit;
    background: rgba(255, 255, 255, 0.035);
    border: 1px solid rgba(255, 255, 255, 0.09);
    font: inherit; min-height: 44px;
}
.p3d-badges__cell--featured { border-color: #C6FF5A; box-shadow: 0 0 0 2px rgba(198, 255, 90, 0.25); }
.p3d-badges__art { width: 40px; height: 40px; }
.p3d-badges__name { font-size: 10px; line-height: 1.25; text-align: center; }
.p3d-badges__rarity { font-size: 9px; letter-spacing: 0.08em; text-transform: uppercase; opacity: 0.66; }
.p3d-badges__message { min-height: 18px; margin-top: 8px; font-size: 13px; opacity: 0.8; }
.p3d-avatar {
    width: clamp(56px, 7vw, 84px);
    height: clamp(56px, 7vw, 84px);
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    font: 800 clamp(22px, 2.8vw, 34px)/1 system-ui, sans-serif;
    color: #1a1208;
    background: linear-gradient(160deg, #f0d79a, #bf9a4e);
    border: 2px solid rgba(233, 200, 119, 0.55);
    flex: 0 0 auto;
}
/* CP170: users.username is VARCHAR(30), and thirty characters at
 * 24px bold is roughly 430px - wider than a 320px phone. Wrap
 * rather than truncate: a player's own name is the one string on
 * this screen they should always be able to read in full.
 * overflow-wrap: anywhere is the convention already used
 * seventeen times across the tournament views. */
.p3d-profile__name {
    font: 800 clamp(16px, 2vw, 24px)/1.1 system-ui, sans-serif;
    overflow-wrap: anywhere;
}
.p3d-profile__badge {
    display: inline-block;
    margin-top: 6px;
    padding: 3px 10px;
    border-radius: 999px;
    font: 700 clamp(9px, 0.85vw, 11px)/1.6 system-ui, sans-serif;
    letter-spacing: 0.1em;
    border: 1px solid currentColor;
}
.p3d-profile__partner-badge {
    display: inline-block;
    margin-top: 6px;
    margin-left: 6px;
    padding: 3px 10px;
    border-radius: 999px;
    font: 800 clamp(9px, 0.85vw, 11px)/1.6 system-ui, sans-serif;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: #ffb042;
    border: 1px solid rgba(255, 176, 66, 0.65);
}
.p3d-profile__meta {
    margin-top: 6px;
    font-size: clamp(10px, 0.95vw, 13px);
    opacity: 0.78;
}
/* The player's own UID, shown on their own profile (owner order
   2026-12-11). Monospace and selectable so it can be copied for
   support; wraps rather than truncates - a half-shown id is
   useless. */
.p3d-profile__uid {
    margin-top: 4px;
    font: 500 clamp(10px, 0.95vw, 12px)/1.4 ui-monospace, monospace;
    letter-spacing: 0.04em;
    opacity: 0.62;
    overflow-wrap: anywhere;
    user-select: all;
    -webkit-user-select: all;
}
.p3d-bar {
    margin-top: 6px;
    height: 8px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.1);
    overflow: hidden;
}
.p3d-bar__fill {
    height: 100%;
    background: linear-gradient(90deg, #bf9a4e, var(--p3d-gold));
}
.p3d-bar__label {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    font-size: clamp(9px, 0.82vw, 11px);
    opacity: 0.7;
    margin-top: 5px;
}
.p3d-section {
    margin-top: clamp(14px, 1.8vw, 22px);
}
.p3d-section__title {
    font: 800 clamp(11px, 1.05vw, 13px)/1 system-ui, sans-serif;
    letter-spacing: 0.12em;
    opacity: 0.72;
    margin-bottom: 10px;
}
.p3d-stats {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: clamp(8px, 1vw, 12px);
}
.p3d-stat {
    padding: clamp(9px, 1vw, 13px);
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.045);
    border: 1px solid rgba(255, 255, 255, 0.09);
}
.p3d-stat__value {
    font: 800 clamp(15px, 1.7vw, 21px)/1.1 system-ui, sans-serif;
    color: #f0d79a;
}
.p3d-stat__label {
    margin-top: 3px;
    font-size: clamp(8px, 0.78vw, 10px);
    letter-spacing: 0.09em;
    opacity: 0.62;
}
.p3d-history__row {
    display: flex;
    align-items: center;
    gap: clamp(8px, 1.2vw, 16px);
    padding: clamp(9px, 1vw, 12px);
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.035);
    border: 1px solid rgba(255, 255, 255, 0.07);
    margin-bottom: 7px;
    font-size: clamp(10px, 0.95vw, 13px);
}
.p3d-history__result {
    font-weight: 800;
    letter-spacing: 0.08em;
    flex: 0 0 clamp(42px, 5vw, 56px);
}
.p3d-history__result--win { color: #8fe3a8; }
.p3d-history__result--loss { color: #ff8a72; }
.p3d-history__opponent { flex: 1 1 auto; min-width: 0; }
.p3d-history__stake { opacity: 0.75; }
.p3d-history__rating { font-weight: 700; flex: 0 0 auto; }
.p3d-history__rating--up { color: #8fe3a8; }
.p3d-history__rating--down { color: #ff8a72; }
.p3d-history__xp { opacity: 0.62; flex: 0 0 auto; }
.p3d-history__date { opacity: 0.5; flex: 0 0 auto; }
.p3d-empty {
    padding: clamp(16px, 2vw, 26px);
    text-align: center;
    opacity: 0.66;
    font-size: clamp(11px, 1vw, 13px);
}
.p3d-empty__hint { margin-top: 6px; opacity: 0.7; }
.p3d-profile__foot {
    display: flex;
    gap: 10px;
    flex-wrap: wrap;
    margin-top: clamp(14px, 1.8vw, 20px);
    padding-top: clamp(10px, 1.2vw, 14px);
    border-top: 1px solid rgba(255, 255, 255, 0.12);
}

.p3d-profile__foot {
    display: flex;
    justify-content: center;
    margin-top: clamp(18px, 2.4vw, 26px);
    padding-top: clamp(12px, 1.6vw, 16px);
    border-top: 1px solid rgba(255, 255, 255, 0.08);
}
.p3d-profile__logout {
    min-width: 200px;
    min-height: 46px;
}

@media (max-width: 900px) {
    .p3d-profile__logout { width: 100%; }
    /* CP170: 100vh is the layout viewport on iOS and does not
     * shrink for the toolbar, so the card's footer ends up under
     * it. Fallback first, @supports second, per style.css:19-39.
     * The bottom inset is added for the same reason the
     * tournament cards already carry one: this card is
     * full-bleed, so its bottom edge is the screen edge. */
    .p3d-profile .p3d-over__card {
        width: 100vw;
        max-width: 100vw;
        max-height: 100vh;
        border-radius: 0;
        padding: 12px;
        padding-bottom: calc(12px + env(safe-area-inset-bottom));
    }
    @supports (max-height: 100dvh) {
        .p3d-profile .p3d-over__card { max-height: 100dvh; }
    }
    .p3d-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .p3d-history__row { flex-wrap: wrap; row-gap: 4px; }
    .p3d-history__opponent { flex: 1 0 55%; }
    .p3d-history__date { flex: 1 0 100%; }
    .p3d-profile__foot .p3d-btn { min-height: 44px; flex: 1 1 auto; }
}
`;

function ensureStyle(doc) {

    if (doc.getElementById(STYLE_ID)) {
        return;
    }

    const style = doc.createElement("style");

    style.id = STYLE_ID;
    style.textContent = CSS;

    doc.head.appendChild(style);

}

/** First letter of a username. No upload, no external storage. */
export function initialFor(username) {

    if (typeof username !== "string" || !username.trim()) {
        return "?";
    }

    return username.trim().charAt(0).toUpperCase();

}

/** "24 Aug" - short, local, and never a raw timestamp. */
function shortDate(value) {

    if (!value) {
        return "";
    }

    const d = new Date(value);

    if (Number.isNaN(d.getTime())) {
        return "";
    }

    return d.toLocaleDateString(undefined, {
        day: "numeric", month: "short"
    });

}

const signed = (n) =>
    Number.isFinite(n) ? (n > 0 ? `+${n}` : String(n)) : "—";

export default class ProfileView {

    /**
     * @param {object} options
     * @param {object} options.profileClient - getMyProfile/getHistory
     * @param {Function} [options.onBack]
     * @param {Function} [options.onLogout] - the shell signs out
     * @param {object} [options.cuesClient] - the cue shop's client;
     *   without it the profile has no CUES section
     * @param {object} [options.rewardsClient] - the rewards view's
     *   client (me / claimDaily / purchaseBoard); without it the
     *   profile has no REWARDS section
     * @param {Function} [options.onCueEquipped] - (skinId) the cue in use changed
     * @param {Function} [options.onCuePurchased] - the balance changed
     * @param {Function} [options.onAvatarChanged] - (avatarId|null) saved by the server
     * @param {Document} [options.document]
     */
    constructor(options = {}) {

        const {
            profileClient = null,
            onBack = null,
            onLogout = null,
            cuesClient = null,
            rewardsClient = null,
            onCueEquipped = null,
            onCuePurchased = null,
            onAvatarChanged = null,
            document: doc =
                (typeof document !== "undefined" ? document : null)
        } = options;

        this.profileClient = profileClient;
        this.onBack = onBack;
        this.onLogout = onLogout;
        this.doc = doc;

        this.profile = null;
        this.play = null;
        this.history = [];

        // Badges + avatar ownership (plan §3/§4), beside the
        // profile in GET /api/profile/me. Null when the
        // server did not send it: the shelf is empty and the
        // picker shows the default-free twelve as owned.
        this.cosmetics = null;
        this.badgeMessage = "";
        this.badgeSaving = false;
        this.badgeButtons = {};

        // "idle" | "loading" | "ready" | "error"
        this.state = "idle";

        this._pending = null;

        this.element = null;

        // The avatar picker (2026-12-08): closed until asked for.
        this.onAvatarChanged = onAvatarChanged;
        this.avatarPickerOpen = false;
        this.avatarSaving = false;
        this.avatarMessage = "";
        this.avatarButtons = {};

        // The cue shop (2026-12-08): its own component with its own
        // requests, so the profile loads whether or not it does.
        this.cueShop = cuesClient && this.doc
            ? new CueShop({
                cuesClient,
                onEquipped: onCueEquipped,
                onPurchased: onCuePurchased,
                document: this.doc
            })
            : null;

        // The rewards section (2026-12-12, plan §12/§13): same
        // pattern — its own component, its own requests.
        this.rewardsView = rewardsClient && this.doc
            ? new RewardsView({
                rewardsClient,
                document: this.doc
            })
            : null;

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

        this.element = el("div", "p3d-over p3d-over--show p3d-profile");

        this.card = el("div", "p3d-over__card");

        // ---- header ----
        const head = el("div", "p3d-profile__head");

        const brand = el("div");

        brand.appendChild(
            el("div", "p3d-profile__brand", "8BALLX"));

        brand.appendChild(
            el("div", "p3d-profile__sub", "PLAYER PROFILE"));

        this.backButton = el("button", "p3d-btn", "BACK TO LOBBY");
        this.backButton.type = "button";

        this.backButton.addEventListener("click", () => {
            if (typeof this.onBack === "function") {
                this.onBack();
            }
        });

        head.append(brand, this.backButton);

        // ---- body, replaced on each state change ----
        this.bodyEl = el("div", "p3d-profile__body");

        // ---- account: LOG OUT (moved here from the lobby) ----
        //
        // Outside bodyEl, which is replaced on every state change,
        // so a player can sign out even while the profile is still
        // loading or failed to load.
        this.footEl = el("div", "p3d-profile__foot");

        this.logoutButton = el(
            "button", "p3d-btn p3d-btn--danger p3d-profile__logout", "LOG OUT");
        this.logoutButton.type = "button";

        this.logoutButton.addEventListener("click", () => {
            if (typeof this.onLogout === "function") {
                this.onLogout();
            }
        });

        this.footEl.appendChild(this.logoutButton);

        this.card.append(head, this.bodyEl, this.footEl);

        this.element.appendChild(this.card);

        this._renderLoading();

    }

    /**
     * Wave 24-B: CUES / FREE REWARDS home icons land here -
     * scroll the named section into view once rendered.
     * Unknown sections are a no-op (profile top).
     */
    openSection(name) {
        const target = name === "cues"
            ? (this.cueShop && this.cueShop.element)
            : name === "rewards"
                ? (this.rewardsView && this.rewardsView.element)
                : null;
        if (target && typeof target.scrollIntoView === "function") {
            target.scrollIntoView({ behavior: "smooth",
                block: "start" });
        }
        return Boolean(target);
    }

    mount(parent) {

        if (parent && this.element) {
            parent.appendChild(this.element);
        }

        return this.element;

    }

    _clearBody() {

        if (!this.bodyEl) {
            return;
        }

        // replaceChildren where available, manual otherwise: the
        // headless test DOM implements both.
        if (typeof this.bodyEl.replaceChildren === "function") {
            this.bodyEl.replaceChildren();
        } else {
            this.bodyEl.children = [];
        }

    }

    // --------------------------------------------------------
    // Loading
    // --------------------------------------------------------

    /**
     * Fetches the profile and the history together.
     *
     * Concurrent calls share one promise - the view is refreshed
     * on entry and again after a match, and those can overlap.
     */
    refresh() {

        if (this._pending) {
            return this._pending;
        }

        this.state = "loading";

        this._renderLoading();

        if (this.cueShop) {
            this.cueShop.refresh();
        }

        if (this.rewardsView) {
            this.rewardsView.refresh();
        }

        if (!this.profileClient) {

            this.state = "error";
            this._renderError();

            return Promise.resolve(null);

        }

        this._pending = (async () => {

            try {

                const [profileResult, historyResult] =
                    await Promise.all([
                        this.profileClient.getMyProfile(),
                        typeof this.profileClient.getHistory ===
                            "function"
                            ? this.profileClient.getHistory(10)
                            : Promise.resolve({ ok: true, history: [] })
                    ]);

                if (!profileResult || !profileResult.ok ||
                    !profileResult.profile) {

                    this.state = "error";
                    this._renderError();

                    return null;

                }

                this.profile = profileResult.profile;

                this.cosmetics = profileResult.cosmetics &&
                    typeof profileResult.cosmetics === "object"
                    ? profileResult.cosmetics
                    : null;

                // NET RESULT (2026-12-07): the server's own sum from
                // this player's ledger, sent beside the profile by
                // GET /api/profile/me. Shown as sent; null when the
                // server did not send it, and then the cell says so.
                this.play = profileResult.play &&
                    Number.isSafeInteger(profileResult.play.netUnits)
                    ? profileResult.play
                    : null;

                // History is OPTIONAL. A profile that loaded is
                // worth showing even if the history call failed -
                // failing the whole screen over the second
                // request would be worse than an empty list.
                this.history =
                    (historyResult && historyResult.ok &&
                        Array.isArray(historyResult.history))
                        ? historyResult.history
                        : [];

                this.state = "ready";

                this._render();

                return profileResult;

            } catch {

                this.state = "error";
                this._renderError();

                return null;

            } finally {

                this._pending = null;

            }

        })();

        return this._pending;

    }

    _renderLoading() {

        this._clearBody();

        const el = (t, c, x) => this._el(t, c, x);

        this.bodyEl.appendChild(buildSkeleton(this.doc, { rows: 6 }));

    }

    _renderError() {

        this._clearBody();

        const el = (t, c, x) => this._el(t, c, x);

        const box = el("div", "p3d-empty", "Unable to load profile.");

        this.retryButton = el("button", "p3d-btn", "RETRY");
        this.retryButton.type = "button";

        this.retryButton.addEventListener(
            "click", () => this.refresh());

        box.appendChild(this.retryButton);

        this.bodyEl.appendChild(box);

    }

    // --------------------------------------------------------
    // Rendering
    // --------------------------------------------------------

    /**
     * Every field drawn is named here. Nothing iterates the
     * response, so an unexpected sensitive field cannot reach
     * the screen.
     */
    _render() {

        this._clearBody();

        const p = this.profile || {};

        this.bodyEl.appendChild(this._buildIdentity(p));
        this.bodyEl.appendChild(this._buildBadges(p));
        this.bodyEl.appendChild(this._buildRank(p));

        if (this.cueShop && this.cueShop.element) {
            this.bodyEl.appendChild(this.cueShop.element);
        }

        if (this.rewardsView && this.rewardsView.element) {
            this.bodyEl.appendChild(this.rewardsView.element);
        }

        this.bodyEl.appendChild(this._buildStats(p));
        this.bodyEl.appendChild(this._buildHistory());

    }

    _buildIdentity(p) {

        const el = (t, c, x) => this._el(t, c, x);

        const wrap = el("div", "p3d-profile__identity");

        this.avatarEl = el(
            "div", "p3d-avatar", initialFor(p.username));

        paintAvatar(this.avatarEl, p.avatar, initialFor(p.username));

        const info = el("div");

        this.nameEl = el(
            "div", "p3d-profile__name", p.username || "Player");

        info.appendChild(this.nameEl);

        // Partner mark (plan §8): a marked account shows
        // its badge beside its name - the badge is partial
        // disclosure, never hidden. Ordinary players get
        // no chip at all.
        this.partnerBadgeEl = null;

        const partnerLabel = partnerBadgeLabel(p);

        if (partnerLabel) {
            this.partnerBadgeEl = el(
                "span", "p3d-profile__partner-badge",
                partnerLabel);
            info.appendChild(this.partnerBadgeEl);
        }

        // Rank name and colour come from the shared ladder, so
        // the badge cannot disagree with the leaderboard.
        const rank = (p.rank && p.rank.rank)
            ? p.rank.rank
            : RankManager.rankFor(p.rating);

        this.badgeEl = el(
            "span", "p3d-profile__badge", rank.name);

        this.badgeEl.style.color = rank.tone;

        info.appendChild(this.badgeEl);

        const level = Number.isFinite(p.level)
            ? p.level
            : XpSystem.levelForXp(p.xp);

        this.metaEl = el(
            "div",
            "p3d-profile__meta",
            `LEVEL ${level}  ·  RATING ${p.rating ?? "—"}`
        );

        info.appendChild(this.metaEl);

        // The player's own UID (owner order 2026-12-11: the UID
        // must be VISIBLE on the profile). This view only ever
        // renders the signed-in player's own /api/profile/me
        // payload, whose id the server already sends; no other
        // player's id is shown anywhere new. Absent id, no line -
        // never an invented one.
        this.uidEl = null;

        if (typeof p.id === "string" && p.id.trim()) {

            this.uidEl = el(
                "div",
                "p3d-profile__uid",
                `UID: ${p.id.trim()}`
            );

            info.appendChild(this.uidEl);

        }

        // ---- featured badge shelf (plan §3) ----
        // Up to three featured badges, under LEVEL/RATING/UID.
        // Empty slots stay visible so the shelf reads as a
        // shelf; tapping an owned badge in the BADGES section
        // below features or unfeatures it.
        this.shelfEl = el("div", "p3d-badges__shelf");

        const featured = this._featuredBadgeIds();

        for (let slot = 0; slot < 3; slot += 1) {

            const badgeId = featured[slot] || null;
            const cell = el("div", "p3d-badges__slot" +
                (badgeId ? " p3d-badges__slot--filled" : ""));

            if (badgeId) {
                paintBadge(cell, badgeId);
            }

            this.shelfEl.appendChild(cell);

        }

        info.appendChild(this.shelfEl);

        // ---- XP bar ----
        const progression = p.progression ||
            XpSystem.describe(p.xp || 0);

        const bar = el("div", "p3d-bar");

        this.xpFillEl = el("div", "p3d-bar__fill");

        this.xpFillEl.style.width =
            `${Math.round((progression.progress || 0) * 100)}%`;

        bar.appendChild(this.xpFillEl);

        info.appendChild(bar);

        const label = el("div", "p3d-bar__label");

        label.appendChild(el("span", null, "XP"));

        this.xpLabelEl = el(
            "span",
            null,
            progression.levelSpan
                ? `${progression.intoLevel} / ${progression.levelSpan}`
                : `${progression.xp ?? 0}`
        );

        label.appendChild(this.xpLabelEl);

        info.appendChild(label);

        wrap.append(this.avatarEl, info);

        // Without a client that can save, there is nothing to change.
        if (!this.profileClient ||
            typeof this.profileClient.updateProfile !== "function") {
            return wrap;
        }

        const block = el("div");

        block.appendChild(wrap);
        block.appendChild(this._buildAvatarPicker(p));

        return block;

    }

    /**
     * CHANGE AVATAR, and under it the emblems plus "initials".
     * The original twelve are free for everyone; earnable
     * avatars the player does not own are shown locked with
     * how to earn them (plan §4). A tap asks the server to
     * store the id (PATCH /api/profile/me, ownership-checked
     * there); the avatar on screen changes when the server
     * says it did.
     */
    _buildAvatarPicker(p) {

        const el = (t, c, x) => this._el(t, c, x);

        const box = el("div", "p3d-avatars");

        this.avatarToggle = el("button", "p3d-btn p3d-btn--secondary p3d-avatars__toggle",
            this.avatarPickerOpen ? "DONE" : "CHANGE AVATAR");
        this.avatarToggle.type = "button";
        this.avatarToggle.addEventListener("click", () => {
            this.avatarPickerOpen = !this.avatarPickerOpen;
            this.avatarMessage = "";
            this._render();
        });

        box.appendChild(this.avatarToggle);

        this.avatarButtons = {};

        if (!this.avatarPickerOpen) {
            return box;
        }

        const current = isAvatar(p.avatar) ? p.avatar : null;
        const grid = el("div", "p3d-avatars__grid");

        // Ownership per avatar (plan §4): the server's
        // cosmetics payload when it sent one; otherwise the
        // default-free twelve are owned and the rest locked.
        const ownership = new Map(
            (this.cosmetics && Array.isArray(this.cosmetics.avatars)
                ? this.cosmetics.avatars
                : []).map((a) => [a.id, a]));

        const add = (id, label, paint, state = null) => {

            const locked = Boolean(state && !state.owned);
            const button = el("button", "p3d-avatars__choice" +
                (current === id ? " p3d-avatars__choice--on" : "") +
                (locked ? " p3d-avatars__choice--locked" : ""));

            button.type = "button";
            button.disabled = this.avatarSaving || locked;
            button.setAttribute("aria-label", locked
                ? `${label} — locked. ${state.howToEarn}`
                : label);
            button.setAttribute("aria-pressed", current === id ? "true" : "false");
            paint(button);
            button.addEventListener("click", () => this.chooseAvatar(id));

            this.avatarButtons[id === null ? "initials" : id] = button;

            // Locked-and-explained, never locked-and-silent:
            // the how-to-earn line sits under the emblem, and
            // an owned seasonal avatar keeps its season stamp.
            const caption = locked
                ? state.howToEarn
                : (state && state.seasonId
                    ? `Season ${state.seasonId}`
                    : null);

            if (caption) {

                const cell = el("div", "p3d-avatars__cell");
                cell.appendChild(button);
                cell.appendChild(
                    el("div", "p3d-avatars__how", caption));
                grid.appendChild(cell);

            } else {
                grid.appendChild(button);
            }

        };

        add(null, "Use my initial", (button) => {
            button.textContent = initialFor(p.username);
        });

        for (const id of AVATAR_IDS) {

            const state = ownership.get(id) || {
                owned: AVATARS[id].tier === "default",
                howToEarn: AVATARS[id].howToEarn,
                seasonId: null
            };

            add(id, AVATARS[id].name,
                (button) => paintAvatar(button, id), state);

        }

        box.appendChild(grid);

        this.avatarMessageEl = el("div", "p3d-avatars__message", this.avatarMessage);
        this.avatarMessageEl.setAttribute("role", "status");

        box.appendChild(this.avatarMessageEl);

        return box;

    }

    /**
     * Saves an avatar choice. `id` is one of AVATAR_IDS, or null for
     * initials. Never throws.
     */
    async chooseAvatar(id) {

        if (this.avatarSaving || !this.profile ||
            (id !== null && !isAvatar(id))) {
            return;
        }

        const current = isAvatar(this.profile.avatar) ? this.profile.avatar : null;

        if (current === id) {
            return;
        }

        // Locked here, refused there too: never send an
        // avatar the player has not earned; say how to earn it.
        if (id !== null && !this._avatarOwned(id)) {

            this.avatarMessage = AVATARS[id].howToEarn;
            this._render();
            return;

        }

        this.avatarSaving = true;
        this.avatarMessage = "Saving…";
        this._render();

        let result = null;

        try {
            result = await this.profileClient.updateProfile({ avatar: id });
        } catch {
            result = null;
        }

        this.avatarSaving = false;

        if (result && result.ok) {

            // What the server stored, not what was tapped.
            const saved = result.profile && typeof result.profile === "object"
                ? (result.profile.avatar || null)
                : id;

            this.profile = { ...this.profile, avatar: saved };
            this.avatarMessage = "Saved.";

            if (typeof this.onAvatarChanged === "function") {
                this.onAvatarChanged(saved);
            }

        } else {
            // The server's reason when it sent one (an unowned
            // avatar's how-to-earn), never a bare failure.
            this.avatarMessage = (result && result.message) ||
                "Couldn't save your avatar. Try again.";
        }

        this._render();

    }

    /** Featured badge ids in shelf order, from the payload. */
    _featuredBadgeIds() {

        if (this.cosmetics &&
            Array.isArray(this.cosmetics.featuredBadges)) {
            return this.cosmetics.featuredBadges.slice(0, 3);
        }

        return [];

    }

    /** Owned badges from the payload, featured first. */
    _ownedBadges() {

        return this.cosmetics &&
            Array.isArray(this.cosmetics.badges)
            ? this.cosmetics.badges
            : [];

    }

    /** May the player wear this avatar, per the payload? */
    _avatarOwned(id) {

        if (!isAvatar(id)) {
            return false;
        }

        if (AVATARS[id].tier === "default") {
            return true;
        }

        const entry = this.cosmetics &&
            Array.isArray(this.cosmetics.avatars)
            ? this.cosmetics.avatars.find((a) => a.id === id)
            : null;

        return Boolean(entry && entry.owned);

    }

    /**
     * The badge collection (plan §3): every owned badge with
     * its rarity, tap to feature/unfeature on the shelf
     * (up to three). The server validates ownership again on
     * PATCH; the shelf on screen changes when it answers.
     */
    _buildBadges(p) {

        const el = (t, c, x) => this._el(t, c, x);

        const section = el("div", "p3d-section");

        section.appendChild(
            el("div", "p3d-section__title", "BADGES"));

        const owned = this._ownedBadges();
        const featured = this._featuredBadgeIds();

        this.badgeButtons = {};

        if (owned.length === 0) {

            const empty = el("div", "p3d-empty", "NO BADGES YET");

            empty.appendChild(el(
                "div",
                "p3d-empty__hint",
                "Earn badges from mystery and weekly boxes, " +
                "season finishes, and level milestones " +
                "(every 10 levels)."
            ));

            section.appendChild(empty);

            return section;

        }

        const grid = el("div", "p3d-badges__grid");

        for (const badge of owned) {

            const isFeatured = featured.includes(badge.id);

            const cell = el("button", "p3d-badges__cell" +
                (isFeatured ? " p3d-badges__cell--featured" : ""));

            cell.type = "button";
            cell.disabled = this.badgeSaving;
            cell.setAttribute("aria-pressed",
                isFeatured ? "true" : "false");
            cell.setAttribute("aria-label",
                `${badge.name} (${badge.rarity})` +
                (isFeatured ? " — featured" : ""));

            const art = el("div", "p3d-badges__art");
            paintBadge(art, badge.id);
            cell.appendChild(art);

            cell.appendChild(
                el("div", "p3d-badges__name", badge.name));
            cell.appendChild(el(
                "div", "p3d-badges__rarity",
                badge.seasonId
                    ? `${badge.rarity} · ${badge.seasonId}`
                    : badge.rarity));

            cell.addEventListener("click",
                () => this.toggleFeaturedBadge(badge.id));

            this.badgeButtons[badge.id] = cell;
            grid.appendChild(cell);

        }

        section.appendChild(grid);

        this.badgeMessageEl = el(
            "div", "p3d-badges__message", this.badgeMessage);
        this.badgeMessageEl.setAttribute("role", "status");
        section.appendChild(this.badgeMessageEl);

        return section;

    }

    /**
     * Features or unfeatures one owned badge. Never throws;
     * the shelf changes only when the server confirms.
     */
    async toggleFeaturedBadge(badgeId) {

        if (this.badgeSaving || !this.profileClient ||
            typeof this.profileClient.updateProfile !== "function" ||
            !this._ownedBadges().some((b) => b.id === badgeId)) {
            return;
        }

        const featured = this._featuredBadgeIds();
        const next = featured.includes(badgeId)
            ? featured.filter((id) => id !== badgeId)
            : [...featured, badgeId];

        if (next.length > 3) {
            this.badgeMessage =
                "Your shelf holds three badges — unfeature one first.";
            this._render();
            return;
        }

        this.badgeSaving = true;
        this.badgeMessage = "Saving…";
        this._render();

        let result = null;

        try {
            result = await this.profileClient.updateProfile(
                { featuredBadges: next });
        } catch {
            result = null;
        }

        this.badgeSaving = false;

        if (result && result.ok &&
            Array.isArray(result.featuredBadges)) {

            if (!this.cosmetics) {
                this.cosmetics = { badges: [], avatars: [] };
            }

            this.cosmetics = {
                ...this.cosmetics,
                featuredBadges: result.featuredBadges,
                badges: this._ownedBadges().map((b) => ({
                    ...b,
                    featuredPosition:
                        result.featuredBadges.indexOf(b.id) >= 0
                            ? result.featuredBadges.indexOf(b.id) + 1
                            : null
                }))
            };

            this.badgeMessage = "Saved.";

        } else {
            this.badgeMessage = (result && result.message) ||
                "Couldn't update your shelf. Try again.";
        }

        this._render();

    }

    _buildRank(p) {

        const el = (t, c, x) => this._el(t, c, x);

        const section = el("div", "p3d-section");

        section.appendChild(
            el("div", "p3d-section__title", "CURRENT RANK"));

        // The band layout comes from RankManager - never from a
        // threshold retyped here.
        const rank = p.rank || RankManager.describe(p.rating || 0);

        const name = el(
            "div", "p3d-profile__name", rank.rank.name);

        name.style.color = rank.rank.tone;

        section.appendChild(name);

        const bar = el("div", "p3d-bar");

        this.rankFillEl = el("div", "p3d-bar__fill");

        this.rankFillEl.style.width =
            `${Math.round((rank.progress || 0) * 100)}%`;

        bar.appendChild(this.rankFillEl);

        section.appendChild(bar);

        const label = el("div", "p3d-bar__label");

        label.appendChild(
            el("span", null, `RATING ${rank.rating}`));

        this.nextRankEl = el(
            "span",
            null,
            rank.next
                ? `${rank.pointsToNext} TO ${rank.next.name}`
                : "TOP OF THE LADDER"
        );

        label.appendChild(this.nextRankEl);

        section.appendChild(label);

        return section;

    }

    _buildStats(p) {

        const el = (t, c, x) => this._el(t, c, x);

        const section = el("div", "p3d-section");

        section.appendChild(
            el("div", "p3d-section__title", "STATISTICS"));

        const grid = el("div", "p3d-stats");

        // Every value straight from the server. winRate in
        // particular is NOT derived here - the server computed
        // it, so this figure and the leaderboard's agree.
        const cells = [
            [p.matchesPlayed ?? 0, "MATCHES"],
            [p.wins ?? 0, "WINS"],
            [p.losses ?? 0, "LOSSES"],
            [`${p.winRate ?? 0}%`, "WIN RATE"],
            [p.currentStreak ?? 0, "CURRENT STREAK"],
            [p.bestStreak ?? 0, "BEST STREAK"],
            // NET RESULT, not TOTAL WON (2026-12-07). TOTAL WON
            // added up payouts only, so a player one 1 USDT win up
            // read 1.8 USDT "won" while 0.8 ahead, and a player well
            // down still showed a healthy figure. This is payouts
            // and refunds less entries, computed by the server from
            // the ledger (see load()); signed, and red when down.
            [this.play
                ? formatUsdt(this.play.netUnits,
                    { sign: this.play.netUnits > 0 })
                : "—", "NET RESULT"],
            [formatUsdt(p.highestStakeUnits ?? 0), "HIGHEST STAKE"]
        ];

        this.statEls = {};

        for (const [value, label] of cells) {

            const cell = el("div", "p3d-stat");

            const valueEl = el(
                "div", "p3d-stat__value", String(value));

            if (label === "NET RESULT" && this.play) {
                valueEl.className += this.play.netUnits > 0
                    ? " p3d-stat__value--up"
                    : (this.play.netUnits < 0
                        ? " p3d-stat__value--down"
                        : "");
            }

            cell.appendChild(valueEl);
            cell.appendChild(el("div", "p3d-stat__label", label));

            grid.appendChild(cell);

            this.statEls[label] = valueEl;

        }

        section.appendChild(grid);

        return section;

    }

    _buildHistory() {

        const el = (t, c, x) => this._el(t, c, x);

        const section = el("div", "p3d-section");

        section.appendChild(
            el("div", "p3d-section__title", "MATCH HISTORY"));

        this.historyEl = el("div", "p3d-history");

        if (!this.history.length) {

            const empty = el("div", "p3d-empty", "NO MATCHES YET");

            empty.appendChild(el(
                "div",
                "p3d-empty__hint",
                "Play your first match to build your record."
            ));

            this.historyEl.appendChild(empty);

            section.appendChild(this.historyEl);

            return section;

        }

        for (const match of this.history) {
            this.historyEl.appendChild(this._buildHistoryRow(match));
        }

        section.appendChild(this.historyEl);

        return section;

    }

    _buildHistoryRow(match) {

        const el = (t, c, x) => this._el(t, c, x);

        const won = match.won === true;

        const row = el("div", "p3d-history__row");

        row.appendChild(el(
            "div",
            `p3d-history__result p3d-history__result--` +
                (won ? "win" : "loss"),
            won ? "WIN" : "LOSS"
        ));

        // The API supplies the opponent name. If it did not, say
        // so rather than inventing one.
        row.appendChild(el(
            "div",
            "p3d-history__opponent",
            match.opponent ? `vs ${match.opponent}` : "vs —"
        ));

        row.appendChild(el(
            "div",
            "p3d-history__stake",
            formatUsdt(match.entryFeeUnits ?? 0)
        ));

        const delta = match.ratingDelta;

        row.appendChild(el(
            "div",
            "p3d-history__rating p3d-history__rating--" +
                (Number.isFinite(delta) && delta < 0 ? "down" : "up"),
            Number.isFinite(delta) ? `${signed(delta)} Rating` : "—"
        ));

        row.appendChild(el(
            "div",
            "p3d-history__xp",
            Number.isFinite(match.xpAwarded)
                ? `+${match.xpAwarded} XP`
                : ""
        ));

        row.appendChild(el(
            "div",
            "p3d-history__date",
            shortDate(match.playedAt)
        ));

        return row;

    }

}

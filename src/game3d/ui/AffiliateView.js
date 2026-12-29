// ============================================================
// AFFILIATE VIEW - invite code + own stats
// (client changes 14 Dec §7, 2026-12-15)
// ============================================================
//
// The player's invite code/link and what their invited
// friends have done: joined, played, and activity totals by
// kind. Display only - everything shown comes from
// GET /api/affiliate/me and is drawn as sent; referred
// players arrive STARRED from the server (Rah***man) and no
// balance is ever in the payload.
//
// Step460O: the admin-configured invite reward (demo
// bonus / Coins / skin / avatar / frame in a season
// window, never cash, never withdrawable) is announced
// here exactly as the server sends it - active offer,
// invited-by, reward received. With no active offer the
// view says rewards are not live, as before.
//
// WIRING (done at Wave 1 coordinator merge, 2026-12-15):
// main3d.js constructs this view with AffiliateClient, wraps
// the section element in the standard overlay + card, and
// load() runs on every entry via the INVITE entry in the
// lobby menu / PageNav (VIEW.AFFILIATE). Server wiring:
// app.use("/api/affiliate", createAffiliateRouter()) in
// server.js.

import { formatUsdt } from "../../shared/money.js";
import { humanIdLabel } from "./resourceArt.js";
import { ensureProtoTheme } from "./protoTheme.js";
// Headless DOM stubs may lack dataset; the theme is decoration.
const ensureProto = (doc) => {
    try {
        const d = doc || (typeof document !== "undefined"
            ? document : null);
        if (d && d.createElement("style").dataset) {
            ensureProtoTheme();
        }
    } catch { /* theme only */ }
};

const STYLE_ID = "pool3d-affiliate-style";

const CSS = `
.p3d-affiliate__note {
    font-size: clamp(11px, 0.95vw, 13px);
    opacity: 0.7;
    margin: -4px 0 10px;
}
.p3d-affiliate__code {
    display: flex;
    gap: 10px;
    flex-wrap: wrap;
    align-items: center;
    margin-bottom: 10px;
}
.p3d-affiliate__code strong {
    font-size: clamp(16px, 1.6vw, 22px);
    letter-spacing: 0.12em;
}
.p3d-affiliate__link {
    font-size: clamp(11px, 0.95vw, 13px);
    opacity: 0.85;
    word-break: break-all;
    margin-bottom: 12px;
}
.p3d-affiliate__grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: clamp(8px, 1vw, 12px);
    margin-bottom: 12px;
}
.p3d-affiliate__card {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 12px;
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.045);
    border: 1px solid rgba(255, 255, 255, 0.09);
    min-width: 0;
}
.p3d-affiliate__card strong { font-size: 1.3em; }
.p3d-affiliate__card span {
    font-size: clamp(11px, 0.95vw, 13px);
    opacity: 0.75;
}
.p3d-affiliate__row {
    display: flex;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 2px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.07);
    font-size: clamp(12px, 1vw, 14px);
}
.p3d-affiliate__empty, .p3d-affiliate__message {
    font-size: clamp(12px, 1vw, 14px);
    opacity: 0.8;
    margin: 8px 0;
}
/* ===== Wave 26 B20: prototype Invite page. ===== */
.px.p3d-affiliate { color: #EDEFE8;
    font-family: "Barlow", system-ui, sans-serif; }
.px.p3d-affiliate .p3d-affiliate__title {
    font: 800 38px/1 "Barlow Condensed", sans-serif;
    text-transform: uppercase; letter-spacing: 0.03em; margin: 0 0 6px;
}
.px.p3d-affiliate .p3d-affiliate__note { color: #A3AC9C; opacity: 1; }
/* Step430E cycle4: invite-link card had no padding, so
   its label sat on the cut corner and clipped. */
.px.p3d-affiliate .cut.on{padding:14px}
/* Step430E cycle4: at 912x420 the two columns overflowed
   the 560px page card (right column outside the card).
   Columns may shrink; landscape card widens like Settings. */
.p3d-affiliate__cols>*{min-width:0}
@media (orientation:landscape) and (max-height:560px){
 .p3d-affiliate-page .p3d-over__card{width:min(880px,100vw)}
}
.p3d-affiliate__cols { display: grid; gap: 18px;
    grid-template-columns: minmax(0,1.6fr) minmax(0,1fr); align-items: start; }
@media (max-width: 760px) {
    .p3d-affiliate__cols { grid-template-columns: 1fr; }
}
.px.p3d-affiliate .p3d-affiliate__linkbox {
    display: flex; gap: 10px; align-items: stretch; margin: 8px 0;
}
.px.p3d-affiliate .p3d-affiliate__linkinput {
    flex: 1; min-width: 0; border-radius: 2px; background: #070907;
    border: 1px solid rgba(237,239,232,0.16); color: #EDEFE8;
    padding: 0 12px; min-height: 44px;
}
.px.p3d-affiliate .p3d-btn {
    border: 0; border-radius: 0; min-height: 44px; padding: 0 18px;
    clip-path: polygon(8px 0, 100% 0, 100% calc(100% - 8px),
        calc(100% - 8px) 100%, 0 100%, 0 8px);
    background: linear-gradient(180deg, #E2FF93, #C6FF5A 34%,
        #9BE22D 84%, #78B81C 84%, #3B5F0C);
    color: #0B0F05; padding-bottom: 5px;
    font: 800 17px/1 "Barlow Condensed", sans-serif;
    letter-spacing: 0.05em; text-transform: uppercase; cursor: pointer;
}
.px.p3d-affiliate .p3d-affiliate__card {
    border: 0; border-radius: 0;
    clip-path: polygon(8px 0, 100% 0, 100% calc(100% - 8px),
        calc(100% - 8px) 100%, 0 100%, 0 8px);
    background: rgba(237,239,232,0.05);
    box-shadow: inset 0 0 0 1px rgba(237,239,232,0.16);
}
.px.p3d-affiliate .p3d-affiliate__card strong {
    font: 800 30px/1 "Barlow Condensed", sans-serif;
}
.px.p3d-affiliate .p3d-affiliate__card span { color: #A3AC9C; opacity: 1; }
.px.p3d-affiliate .p3d-affiliate__row {
    border-bottom: 1px solid rgba(237,239,232,0.16);
}
/* Step449E cycle17: subheadings straight Barlow per font
   rule (was condensed display 22/800, like a second title). */
.px.p3d-affiliate .p3d-affiliate__subtitle {
    font: 700 15px/1.2 "Barlow", sans-serif; font-style: normal;
    text-transform: uppercase; letter-spacing: 0.04em;
    margin: 14px 0 8px;
}
/* Step449E: back row - affiliate was the only docked page
   with no back/exit (Sir 27 Dec missing-back QA). */
.p3d-affiliate__head { display:flex; align-items:center; gap:12px; }
.px.p3d-affiliate .p3d-affiliate__back { flex:0 0 auto;
    width:44px; height:44px; min-width:44px; min-height:44px;
    border-radius:12px; border:1px solid rgba(237,239,232,0.28);
    background:rgba(237,239,232,0.08); color:#EDEFE8;
    font:700 26px/1 "Barlow", sans-serif; cursor:pointer;
    display:grid; place-items:center; padding:0 0 3px; }
`;

function ensureStyle(doc) {

    if (!doc || typeof doc.getElementById !== "function" ||
        doc.getElementById(STYLE_ID)) {
        return;
    }

    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    (doc.head || doc.body).appendChild(style);

}

const KIND_LABELS = [
    ["signup", "Joined"],
    ["first_match", "Played first match"],
    // Step454E: money is OFF - name the demo/off state
    // on the stat rows themselves, not only in prose.
    ["deposit", "Deposits (off)"],
    ["wager", "Demo wagered"],
    ["rake_generated", "Demo rake"]
];

/** Honest one-line reward description (demo, money OFF). */
export function inviteRewardText(reward) {
    if (!reward || !reward.type) return "";
    if (reward.type === "BONUS") {
        return `${formatUsdt(reward.amount || 0,
            { fixed2: true })} demo bonus ` +
            "(non-withdrawable)";
    }
    if (reward.type === "COINS") {
        return `${Number(reward.amount || 0)
            .toLocaleString("en-US")} Coins ` +
            "(demo, non-withdrawable)";
    }
    const item = reward.itemName ||
        humanIdLabel(reward.itemId, "Item");
    if (reward.type === "SKIN") return `${item} cue skin`;
    if (reward.type === "AVATAR") return `${item} avatar`;
    if (reward.type === "FRAME") return `${item}`;
    return item;
}

function windowText(offer) {
    const day = (iso) => {
        const d = new Date(iso || "");
        return Number.isNaN(d.getTime()) ? ""
            : d.toLocaleDateString("en-GB",
                { day: "numeric", month: "short",
                    year: "numeric" });
    };
    const from = day(offer.startsAt);
    const to = day(offer.endsAt);
    return from && to ? ` ${from} - ${to}.` : "";
}

export default class AffiliateView {

    /**
     * @param {object} [options]
     * @param {object} [options.affiliateClient] - injected;
     *   getStats() -> {ok, code, invitePath, ...}
     * @param {object} [options.document]
     * @param {string} [options.origin] - invite link origin;
     *   defaults to the page origin
     * @param {object} [options.navigator] - for share/clipboard
     */
    constructor(options = {}) {

        const {
            affiliateClient = null,
            document: doc = (typeof document !== "undefined"
                ? document : null),
            origin = (typeof window !== "undefined" &&
                window.location ? window.location.origin : ""),
            navigator: nav = (typeof navigator !== "undefined"
                ? navigator : null),
            onBack = null
        } = options;

        this.affiliateClient = affiliateClient;
        this.doc = doc;
        this.origin = origin;
        this.nav = nav;
        this.onBack = onBack;
        this.stats = null;
        this.state = "idle";
        this.message = "";

        this.element = null;

        if (this.doc) {
            ensureProto(this.doc);
            ensureStyle(this.doc);
            this.element = this._el(
                "div", "px p3d-section p3d-affiliate");
            // Step452E: Escape is Back here too (dead
            // before, unlike Settings/Replays/Admin),
            // never while typing, only while on screen.
            this.doc.addEventListener?.("keydown",
                (event) => {
                    if (!event || event.key !== "Escape" ||
                        typeof this.onBack !==
                            "function") return;
                    const tag = event.target?.tagName;
                    if (tag === "INPUT" ||
                        tag === "TEXTAREA" ||
                        tag === "SELECT" ||
                        event.target?.isContentEditable) {
                        return;
                    }
                    const elx = this.element;
                    if (!elx ||
                        (typeof elx.getClientRects ===
                            "function" &&
                        elx.getClientRects().length ===
                            0)) return;
                    this.onBack();
                });
            this._render();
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

    inviteLink() {

        if (!this.stats || !this.stats.invitePath) {
            return "";
        }

        return `${this.origin}${this.stats.invitePath}`;

    }

    async load() {

        if (!this.affiliateClient ||
            typeof this.affiliateClient.getStats !== "function") {
            this.state = "error";
            this.message = "Invite stats are not available yet.";
            this._render();
            return null;
        }

        this.state = "loading";
        this._render();

        const result = await this.affiliateClient.getStats();

        if (!result || !result.ok) {
            this.state = "error";
            this.message =
                "Could not load your invite stats. Try again.";
            this._render();
            return null;
        }

        this.stats = result;
        this.state = "ready";
        this.message = "";
        this._render();
        return result;

    }

    async _copyLink(sourceClass = null) {

        const link = this.inviteLink();

        if (!link) {
            return;
        }

        let copyAttempted = false;
        try {

            if (this.nav && this.nav.clipboard &&
                typeof this.nav.clipboard.writeText === "function") {
                copyAttempted = true;
                await this.nav.clipboard.writeText(link);
                this.message = "Invite link copied.";
            } else if (this.nav &&
                typeof this.nav.share === "function") {
                await this.nav.share({
                    title: "8BallX",
                    text: "Play 8-ball with me on 8BallX",
                    url: link
                });
                this.message = "";
            } else {
                this.message = link;
            }

        } catch {
            // Step444D: a refused clipboard write used to
            // fail silently (empty message), leaving the
            // player believing the link was copied. Show
            // the link to copy by hand. A dismissed share
            // sheet stays silent, as before.
            this.message = copyAttempted
                ? "Couldn't copy automatically - copy " +
                    "this link: " + link
                : "";
        }

        this._render();
        // Step443D: _render rebuilds the whole view, which
        // dropped focus to <body> after Copy; return it to
        // the same Copy button.
        if (sourceClass && this.element &&
                typeof this.element.querySelector ===
                    "function") {
            const again = this.element.querySelector(
                `.${sourceClass}`);
            if (again && typeof again.focus ===
                    "function") {
                again.focus();
            }
        }

    }

    _render() {

        if (!this.element) {
            return;
        }

        this.element.replaceChildren();
        const head = this._el("div", "p3d-affiliate__head");
        if (typeof this.onBack === "function") {
            const back = this._el(
                "button", "p3d-affiliate__back", "\u2039");
            back.type = "button";
            back.setAttribute?.("aria-label", "Back");
            back.addEventListener("click", () => this.onBack());
            head.appendChild(back);
        }
        head.appendChild(
            this._el("h3", "p3d-affiliate__title", "Invite friends"));
        this.element.appendChild(head);
        this.element.appendChild(this._el(
            "p", "p3d-affiliate__note",
            "Share your code or link. Friends who join with it " +
            "are counted here and added to your friends list."));

        // Step460O invitee side: who invited me, and any
        // reward I received for joining with their code.
        const early = this.stats || {};
        if (early.invitedBy && early.invitedBy.name) {
            this.element.appendChild(this._el(
                "p", "p3d-affiliate__note " +
                    "p3d-affiliate__invited-by",
                `You joined with ${early.invitedBy.name}'s ` +
                "invite code - you are friends now."));
        }
        if (early.myReward) {
            this.element.appendChild(this._el(
                "p", "p3d-affiliate__note " +
                    "p3d-affiliate__my-reward",
                "Invite reward received: " +
                inviteRewardText(early.myReward) + "."));
        }

        if (this.state === "loading" || this.state === "idle") {
            this.element.appendChild(this._el(
                "p", "p3d-affiliate__empty",
                "Loading your invite stats…"));
            return;
        }

        if (this.state === "error" || !this.stats) {
            const errMsg = this._el(
                "p", "p3d-affiliate__message", this.message);
            errMsg.setAttribute?.("role", "status");
            this.element.appendChild(errMsg);
            return;
        }

        const stats = this.stats;

        // Step443D: copy feedback used to render after the
        // referrals, below the fold (y=997 at 420x912) with
        // no live region - invisible and unannounced. Put
        // it above the columns as a status region.
        if (this.message) {
            const msg = this._el(
                "p", "p3d-affiliate__message", this.message);
            msg.setAttribute?.("role", "status");
            this.element.appendChild(msg);
        }

        const cols = this._el("div", "p3d-affiliate__cols");
        const left = this._el("div", "c");
        const right = this._el("div", "c");
        cols.append(left, right);
        this.element.appendChild(cols);

        const linkCard = this._el("div", "cut on");
        linkCard.appendChild(this._el(
            "span", "t m", "Your invite link"));
        const linkBox = this._el("div",
            "p3d-affiliate__linkbox");
        const linkInput = this._el("input",
            "p3d-affiliate__linkinput");
        linkInput.type = "text";
        linkInput.readOnly = true;
        linkInput.value = this.inviteLink();
        linkInput.setAttribute?.("aria-label", "Your invite link");
        const copyLinkButton = this._el(
            "button", "p3d-btn p3d-affiliate__copy-link",
            "Copy");
        copyLinkButton.type = "button";
        copyLinkButton.addEventListener("click", () =>
            this._copyLink("p3d-affiliate__copy-link"));
        linkBox.append(linkInput, copyLinkButton);
        linkCard.appendChild(linkBox);
        left.appendChild(linkCard);

        const codeRow = this._el("div", "p3d-affiliate__code");
        codeRow.appendChild(
            this._el("span", null, "Your code"));
        codeRow.appendChild(
            this._el("strong", "p3d-affiliate__code-value",
                stats.code || ""));

        const copyButton = this._el(
            "button", "p3d-btn p3d-affiliate__copy",
            "COPY INVITE LINK");
        copyButton.type = "button";
        copyButton.addEventListener("click", () =>
            this._copyLink("p3d-affiliate__copy"));
        codeRow.appendChild(copyButton);
        left.appendChild(codeRow);

        left.appendChild(this._el(
            "div", "p3d-affiliate__link", this.inviteLink()));

        const grid = this._el("div", "p3d-affiliate__grid");

        for (const [value, label] of [
            [stats.invitesJoined ?? stats.signups ?? 0,
                "Friends joined"],
            [stats.activeReferred ?? 0, "Played a match"],
            [(stats.totalsByKind &&
                stats.totalsByKind.wager &&
                stats.totalsByKind.wager.count) || 0,
                "Demo matches played"]
        ]) {

            const card = this._el("div", "p3d-affiliate__card");
            card.appendChild(
                this._el("strong", null, String(value)));
            card.appendChild(this._el("span", null, label));
            grid.appendChild(card);

        }

        left.appendChild(grid);

        // How it works - the reward line is the server's
        // live offer or the honest not-live copy.
        left.appendChild(this._el(
            "h4", "p3d-affiliate__subtitle", "How it works"));
        const offer = stats.rewardOffer || null;
        const rewardStep = offer && offer.active
            ? "Invite reward live" +
                (offer.seasonId
                    ? ` (season ${offer.seasonId})` : "") +
                ": " + inviteRewardText(offer) +
                (offer.recipient === "INVITER"
                    ? " for you when a friend joins."
                    : offer.recipient === "BOTH"
                        ? " for you and your friend."
                        : " for your friend when they join.") +
                windowText(offer) +
                " Demo only - never cash, never withdrawable."
            : "When they play, their matches show in your " +
                "stats. Invite rewards are not live yet - " +
                "nothing is earned from invites today.";
        [
            "Share your link with a friend.",
            "They sign up with it, are counted here, and " +
                "you are added to each other's friends list.",
            rewardStep
        ].forEach((text, index) => {
            const row = this._el("div", "step");
            row.append(
                this._el("span", "n", String(index + 1)),
                this._el("span", null, text));
            left.appendChild(row);
        });

        for (const [kind, label] of KIND_LABELS) {

            const total = (stats.totalsByKind &&
                stats.totalsByKind[kind]) ||
                { count: 0, amountUnits: 0 };

            const row = this._el("div", "p3d-affiliate__row");
            row.appendChild(this._el("span", null, label));
            row.appendChild(this._el("span", null,
                total.amountUnits > 0
                    ? `${total.count} · ` +
                        `${formatUsdt(total.amountUnits, { fixed2: true })}`
                    : String(total.count)));
            right.appendChild(row);

        }

        const referred = Array.isArray(stats.referred)
            ? stats.referred : [];

        right.appendChild(this._el(
            "h4", "p3d-affiliate__subtitle", "Your referrals"));

        if (referred.length) {

            for (const friend of referred) {

                const row = this._el("div",
                    "li p3d-affiliate__row");
                row.appendChild(
                    this._el("span", null, friend.name || ""));
                row.appendChild(this._el("span",
                    "tg " + (friend.hasPlayed ? "l" : ""),
                    (friend.hasPlayed
                        ? "Played a match" : "Signed up") +
                    (friend.rewardGranted
                        ? " \u00b7 Reward sent" : "")));
                right.appendChild(row);

            }

        } else {

            const empty = this._el("div", "emp");
            empty.append(
                this._el("span", "h", "No referrals yet"),
                this._el("span", "t m",
                    "Friends who join with your link will " +
                    "appear here."));
            right.appendChild(empty);

        }

    }

}

// ============================================================
// PROTO POPUP SCREENS (Step 275, 2026-12-21)
// ============================================================
// The heavy popup bodies split out of ProtoPopups.js: every
// _scr_* screen, its _fetch* loader, and the body-only
// helpers (img, _venueIndex, _payRows, _shortfall, _cueCard,
// _mailRow, _friendRow). This module is loaded ONLY through
// the dynamic import in ProtoPopups._ensureScreens() - on
// first popup open, or idle-prefetched from the lobby via
// main3d - so the sign-in form and first paint never pay
// for it. The synchronous shell (stack, isOpen, toast,
// keydown Escape/Tab trap, CSS sheets, layer chrome) stays
// eager in ProtoPopups.js; these methods are installed onto
// the shell instance verbatim (same `this` contract: el/ic/
// btn/state/open/back/refresh/toast/navigate/ctx/clients),
// so a loaded popup renders and behaves exactly as the
// eager build did. No money/auth logic changed in the move:
// wallet/deposit/challenge/play-setup bodies are byte-for-
// byte the old methods, and no body button exists before
// this module lands, so no money action can fire early.
//
// The default network clients ride here too: Ws5Client and
// AffiliateClient were eager only through ProtoPopups
// (Step 269 audit), and every other client is only read by
// a body or its fetcher. Lobby/test overrides passed via
// ctx.clients still win over these defaults.

import {
    protoGlyph, protoAvatar, protoTag, protoDemoTag,
    protoSection, protoKv, protoStat, protoMeter,
    protoEmpty, protoSeg, protoTabs, protoSwitch,
    protoSwitchRow, dash, countdownLabel, leagueRowsAround,
    rewardCollectState
} from "./HomeView.js";
import { formatUsdt } from "../../shared/money.js";
import { displayUid, uppercaseUidTyping }
    from "../../../shared/identity/publicUid.js";
import {
    modePrizeUnits, platformFeePercentText
} from "../../match/StakeConfig.js";
import { PRACTICE_LEVELS }
    from "../practice/practiceLevels.js";
import FriendsClient from "../../network/FriendsClient.js";
import NotificationClient
    from "../../network/NotificationClient.js";
import CuesClient from "../../network/CuesClient.js";
import RewardsClient from "../../network/RewardsClient.js";
import ProfileClient from "../../network/ProfileClient.js";
import AffiliateClient from "../../network/AffiliateClient.js";
import ChallengeClient from "../../network/ChallengeClient.js";
import ChatClient from "../../network/ChatClient.js";
import WalletClient from "../../network/WalletClient.js";
import Ws5Client from "../../network/Ws5Client.js";
import TournamentClient
    from "../../network/TournamentClient.js";
import PreferencesClient
    from "../../network/PreferencesClient.js";
import { slotUrl, guardBrandImage } from "./branding.js";
import { humanIdLabel } from "./resourceArt.js";
import { resolveBadge } from "./badges.js";
import {
    SEASON_TOKEN_SRC, TIER_ORDER, tierBadgeSrc,
    seasonTierState, seasonRewardText, seasonLabel
} from "./seasonAssets.js";
import { sandboxDepositOpen } from "./moneyCopy.js";
import {
    wrapVenueIndex, venueDragStep, venueWheelStep,
    venueTrackTransform, venueHintSeen, markVenueHintSeen,
    venueHintStorage, venueReducedMotion
} from "./venueSwipe.js";

const money = (units) => Number.isSafeInteger(units)
    ? formatUsdt(units, { group: true }) : "—";
// Step 240 (backlog A8): play-setup "Winner gets" prints
// two decimals like the FinalVenues card ("1.80 USDT");
// entry and every other amount keep money() as-is. The
// shared formatter is untouched.
const moneyPrize = (units) => {
    const text = money(units);
    if (text === "—" || !text.endsWith(" USDT")) return text;
    const amount = text.slice(0, -" USDT".length);
    const dot = amount.indexOf(".");
    if (dot === -1) return `${amount}.00 USDT`;
    const fraction = amount.slice(dot + 1);
    return fraction.length >= 2
        ? text
        : `${amount}${"0".repeat(2 - fraction.length)} USDT`;
};
const num = (v) => Number.isFinite(v)
    ? v.toLocaleString("en-US") : "—";

export const protoPopupClients = {
    friends: FriendsClient,
    notifications: NotificationClient,
    cues: CuesClient,
    rewards: RewardsClient,
    profile: ProfileClient,
    affiliate: AffiliateClient,
    challenge: ChallengeClient,
    chat: ChatClient,
    wallet: WalletClient,
    ws5: Ws5Client,
    tournament: TournamentClient,
    preferences: PreferencesClient
};

export const protoPopupScreens = {
    img(slot, style = {}, defer = false) {
        // No src="" (Step 223E): an empty src resolves to the
        // page URL, so the browser fetched the HTML document
        // as an image and logged a decode error. A null slot
        // renders src-less and hidden until a branding payload
        // swaps a real URL in via refreshBrandingImages.
        // Lazy + async decode: popup art is never first paint.
        // Step 235 (F1): defer withholds src entirely (venue
        // far cards) until the owner hydrates on first
        // interaction; data-brand-deferred tells
        // refreshBrandingImages not to fetch it either.
        const url = slotUrl(slot);
        // Step 328 Batch H: deferred far-venue cards shipped
        // src-less (broken <img> DOM nodes, audit Table x2).
        // A transparent placeholder keeps the deferral (no
        // venue fetch) and the branding swap: hydration on
        // first interaction and refreshBrandingImages both
        // overwrite src via data-brand-slot/deferred.
        const placeholder = "data:image/gif;base64," +
            "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
        const node = this.el("img", null, null, {
            attrs: { src: defer || !url ? placeholder : url,
                alt: "",
                "aria-hidden": "true",
                loading: "lazy", decoding: "async" },
            style
        });
        node.setAttribute?.("data-brand-slot", slot);
        if (defer && url) {
            node.setAttribute?.("data-brand-deferred", "1");
        }
        if (!url) node.style.display = "none";
        guardBrandImage(node, slot, this.doc);
        return node;
    },
    _venueIndex(index) {
        const venues = this.state().venues || [];
        return Number.isInteger(index) &&
            index >= 0 && index < venues.length
            ? index : (this.state().venueIndex || 0);
    },
    _payRows(entryUnits, size) {
        const pot = entryUnits * size;
        const prize = modePrizeUnits(entryUnits, size);
        return this.el("div", "cut pad c", [
            protoKv(this.doc, "Entry", money(entryUnits)),
            protoKv(this.doc,
                size > 2 ? `Pot (${size} players)` : "Pot",
                money(pot)),
            protoKv(this.doc,
                `Platform fee ${platformFeePercentText()}`,
                money(pot - prize)),
            protoKv(this.doc, "Winner gets", money(prize))
        ], { style: { "--g": "0" } });
    },
    _shortfall(entryUnits) {
        const balance = this.state().balanceUnits;
        if (!Number.isSafeInteger(balance)) return null;
        return Math.max(0, entryUnits - balance);
    },
    async _load(entry) {
        const loaders = {
            "profile-pop": () => this._fetchProfile(),
            "shop": () => this._fetchShop(),
            "cue-detail": () => this._fetchShop(),
            "mail-drawer": () => this._fetchMail(),
            "settings-pop": () => this._fetchPrefs(),
            "season-pop": () => this._fetchSeason(),
            "event": () => this._fetchEvent(),
            "promo": () => this._fetchPromo(),
            "friends-pop": () => this._fetchFriends(),
            "invite-pop": () => this._fetchInvite(),
            "player": () => this._fetchPlayer(entry),
            "special": () => this._fetchSpecial(),
            "challenge-join": () =>
                this._fetchChallenge(entry),
            "collect": () => this._fetchRewards(),
            "challenge-create": () => this._fetchFriends()
        };
        const loader = loaders[entry.id];
        if (!loader) return;
        try {
            entry.data = await loader();
        } catch {
            entry.data = { error: true };
        }
        if (this.top() === entry) {
            // Step454C: data landing must not refresh the
            // player away - typed UID/search text, focus
            // and scroll carry onto the fresh layer.
            if (typeof this._swapLayer === "function") {
                this._swapLayer(entry);
            } else {
                const old = entry.layer;
                entry.layer = this._layer(entry);
                entry.layer.style.pointerEvents = "auto";
                if (old && old.parentNode &&
                    typeof old.parentNode.replaceChild ===
                        "function") {
                    old.parentNode.replaceChild(
                        entry.layer, old);
                } else if (this.element) {
                    old?.remove?.();
                    this.element.appendChild(entry.layer);
                }
            }
        }
    },
    async _call(fn) {
        try {
            return await fn();
        } catch {
            return { ok: false, reason: "NETWORK" };
        }
    },

    // ---------- A1 profile-pop ----------
    async _fetchProfile() {
        const result = await this._call(
            () => this.clients.profile.getMyProfile());
        return result && result.ok
            ? { profile: result.profile || result }
            : { error: true };
    },
    _scr_profile_pop(entry) {
        const doc = this.doc;
        const idn = this.state().identity || {};
        const prof = entry.data?.profile || {};
        const name = prof.username || idn.username || "—";
        const level = prof.level ?? idn.level ?? null;
        const prog = prof.progression || {};
        const xp = prog.intoLevel ?? idn.xp ?? null;
        const xpNext = prog.levelSpan ?? idn.xpNext ?? null;
        const xpPct = Number.isFinite(xp) &&
            Number.isFinite(xpNext) && xpNext > 0
            ? Math.round(xp / xpNext * 100) : 0;
        const badges = Array.isArray(prof.featuredBadges)
            ? prof.featuredBadges.slice(0, 3) : [];
        const body = this.el("div", "c", [
            this.el("div", "r", [
                protoAvatar(doc,
                    { name, level, sizeEm: 8.4 }),
                this.el("div", "c f1", [
                    this.el("div", "r wr", [
                        this.el("span", "h", name,
                            { style: { "--z": "3em" } }),
                        prof.rank?.rank?.name
                            ? protoTag(doc,
                                prof.rank.rank.name, "g")
                            : null,
                        prof.club
                            ? this.el("span", "t sm m",
                                prof.club) : null
                    ], { style: { "--g": ".7em" } }),
                    this.el("div", "r", [
                        this.el("span", "lb",
                            `Level ${dash(level)}`),
                        this.el("span", "br flat f1",
                            [this.el("i")],
                            { style: { "--v": `${xpPct}%` } }),
                        this.el("span", "t sm m",
                            Number.isFinite(xp)
                                ? `${num(xp)} / ${num(xpNext)} XP`
                                : "— XP")
                    ], { style: { "--g": ".7em" } }),
                    this.el("button", "r t sm m uidb", [
                        this.el("span", null,
                            `UID ${displayUid(idn.uid, prof.publicUid, prof.id) || "—"}`),
                        protoGlyph(doc, "copy", 13),
                        this.el("span", "lm", "Copy")
                    ], {
                        type: "button",
                        style: {
                            "--g": ".4em",
                            alignSelf: "flex-start"
                        },
                        on: { click: () => this.open("copy-uid") }
                    })
                ], { style: { "--g": ".7em" } })
            ], { style: { "--g": "1.4em" } }),
            this.el("div", "gd2", [
                protoStat(doc, "Rating", num(prof.rating)),
                protoStat(doc, "Matches",
                    num(prof.matchesPlayed)),
                protoStat(doc, "Win rate",
                    Number.isFinite(prof.winRate)
                        ? `${prof.winRate}%` : "—"),
                protoStat(doc, "Best streak",
                    num(prof.bestStreak))
            ], { style: { "--m": "9em", "--g": ".6em" } }),
            protoSection(doc, "Featured badges"),
            badges.length
                ? this.el("div", "gd2", badges.map((badge) =>
                    this.el("div", "cut pad c ce", [
                        this.ic("crest", 4.6),
                        this.el("span", "h",
                            resolveBadge(badge)?.name ||
                                humanIdLabel(String(badge), "Badge"),
                            { style: { "--z": "1.35em" } })
                    ], { style: { "--g": ".5em" } })),
                    { style: { "--m": "10em", "--g": ".6em" } })
                : this.el("p", "t sm m",
                    "No featured badges yet. Earn them in " +
                    "seasons and weekly leagues.")
        ], { style: { "--g": "1.1em" } });
        const foot = [
            this.btn("Full profile",
                () => this.navigate("profile"), "l w"),
            this.btn("Change avatar",
                () => this.navigate("profile"), "q"),
            this.btn("Log out", () => {
                this.closeAll();
                if (this.ctx.logout) this.ctx.logout();
            }, "d")
        ];
        return { body, foot };
    },

    // ---------- A3 shop + cue-detail ----------
    async _fetchShop() {
        const [cues, rewards] = await Promise.all([
            this._call(() => this.clients.cues.list()),
            this._call(() => this.clients.rewards.me())
        ]);
        return {
            cues: cues && cues.ok && Array.isArray(cues.skins)
                ? cues.skins : null,
            equipped: cues?.equipped || null,
            coins: rewards && rewards.ok
                ? (rewards.coins ?? rewards.me?.coins ?? null)
                : null
        };
    },
    _cueCard(skin) {
        const doc = this.doc;
        return this.el("button",
            "cut pad c" + (skin.equipped ? " on" : ""), [
                this.el("span", "px-cue"),
                this.el("span", "r sb", [
                    this.el("span", "h", skin.name || humanIdLabel(skin.id, "Cue skin"),
                        { style: { "--z": "1.6em" } }),
                    skin.equipped
                        ? protoTag(doc, "Equipped", "l")
                        : skin.owned
                            ? protoTag(doc, "Owned", "m")
                            : null
                ]),
                protoMeter(doc, "Force", null),
                protoMeter(doc, "Aim", null),
                protoMeter(doc, "Time", null),
                this.el("span", "r sb", [
                    skin.owned || skin.equipped
                        ? this.el("span", "lb",
                            skin.equipped ? "In use" : "Owned")
                        : this.el("span", "am u", [
                            this.ic("coin", 1.8),
                            this.el("span", null,
                                money(skin.priceUnits)
                                    .replace(/\s*USDT$/i, ""))
                        ]),
                    this.el("span", "lb lm", "Details")
                ])
            ], {
                type: "button",
                style: { "--g": ".7em", width: "100%" },
                dataset: { go: "cue-detail" },
                on: {
                    click: () => this.open("cue-detail", skin)
                }
            });
    },
    _scr_shop(entry) {
        const doc = this.doc;
        const data = entry.data || {};
        const cuesPane = this.el("div", "pn", [
            data.cues === null && entry.data
                ? protoEmpty(doc, this.icons, "cue",
                    "Cues unavailable",
                    "The cue shop could not be loaded. " +
                    "Open the full shop to retry.")
                : this.el("div", "gd2",
                    (data.cues || []).map(
                        (skin) => this._cueCard(skin)),
                    { style: { "--m": "17em" } }),
            entry.data ? null : this.el("p", "t m",
                "Loading cues…")
        ]);
        // Step 213/223b: no coins tab/packs/prices in UI.
        const { tabsEl } = protoTabs(doc,
            ["Cues"],
            [cuesPane], 0);
        const body = this.el("div", "c",
            [tabsEl, cuesPane],
            { style: { "--g": "1.1em" } });
        return {
            body,
            foot: this.btn("Open full shop",
                () => this.navigate("shop"), "l w")
        };
    },
    _scr_cue_detail(entry) {
        const doc = this.doc;
        const skin = entry.param || {};
        const body = this.el("div", "c", [
            this.el("div", "cut pad", [
                this.el("div", null,
                    [this.el("span", "px-cue")],
                    { style: { transform: "rotate(-8deg)" } })
            ], {
                style: {
                    "--f": "radial-gradient(circle at 50% 50%," +
                        "#1d2a14,#070a07 75%)",
                    padding: "3.4em 2em"
                }
            }),
            this.el("div", "r sb wr", [
                skin.equipped
                    ? protoTag(doc, "Equipped", "l")
                    : skin.owned
                        ? protoTag(doc, "Owned", "m")
                        : protoTag(doc, "Cue skin", "k"),
                this.el("span", "t m f1",
                    skin.description ||
                    "A cue skin from the shop catalogue.")
            ]),
            this.el("div", "c", [
                protoMeter(doc, "Force", null),
                protoMeter(doc, "Aim", null),
                protoMeter(doc, "Time", null)
            ], { style: { "--g": ".7em" } }),
            this.el("p", "t sm m",
                "Cue skins are looks only — they do not change " +
                "force, aim or your shot clock. The bars stay " +
                "empty rather than invented.")
        ], { style: { "--g": "1.1em" } });
        let foot;
        if (skin.equipped) {
            foot = this.btn("Equipped", null, "w",
                { disabled: true });
        } else if (skin.owned) {
            foot = this.btn("Equip", async () => {
                const result = await this._call(() =>
                    this.clients.cues.equip(skin.id));
                this.toast(result?.ok
                    ? "Cue equipped" : "Could not equip");
                if (result?.ok) {
                    this.back();
                    this.refresh();
                }
            }, "l w");
        } else {
            foot = this.el("span", "r f1 sb", [
                this.el("span", "c", [
                    this.el("span", "lb", "Price"),
                    this.el("span", "am u", [
                        this.ic("coin", 2),
                        this.el("span", null,
                            money(skin.priceUnits))
                    ], { style: { "--z": "2em" } })
                ], { style: { "--g": ".3em" } }),
                this.btn("Buy cue", async () => {
                    const result = await this._call(() =>
                        this.clients.cues.purchase(skin.id));
                    this.toast(result?.ok
                        ? "Cue bought"
                        : "Could not buy that cue");
                    if (result?.ok) {
                        this.back();
                        this.refresh();
                        this.ctx.refreshHome?.();
                    }
                }, "l")
            ]);
        }
        return { body, foot };
    },

    // ---------- A4 deposit-soon ----------
    _scr_deposit_soon() {
        const doc = this.doc;
        const state = this.state();
        const body = this.el("div", "c", [
            this.el("div", "r", [
                this.ic("lock", 7),
                this.el("div", "c f1", [
                    this.el("span", "h",
                        sandboxDepositOpen(state.moneyRails)
                            ? "Sandbox test deposits are open"
                            : "Real deposits open soon",
                        { style: { "--z": "2.2em" } }),
                    this.el("span", "t m",
                        sandboxDepositOpen(state.moneyRails)
                            ? "Payouts and real money are " +
                                "off; test funds have no " +
                                "cash value. Do not send " +
                                "real crypto to a sandbox " +
                                "address."
                            : "Deposits are off. Nothing " +
                                "can be sent yet, and no " +
                                "address exists.")
                ], { style: { "--g": ".6em" } })
            ], { style: { "--g": "1.4em" } }),
            protoSwitchRow(doc,
                "Tell me when deposits open",
                "Soon — no deposit notice exists yet, " +
                    "so nothing is saved here",
                this.el("span", "lb", "Soon"))
        ], { style: { "--g": "1.1em" } });
        const foot = [
            state.moneyRails?.demoTopupEnabled
                ? this.btn("Use demo top-up",
                    () => this.open("wallet-pop", null,
                        { replace: true }), "l w")
                : this.btn("Open wallet",
                    () => this.navigate("wallet"), "l w"),
            this.btn("Close", () => this.back(), "q")
        ];
        return { body, foot };
    },

    // ---------- A5 wallet-pop ----------
    _scr_wallet_pop(entry) {
        const doc = this.doc;
        const state = this.state();
        const rails = state.moneyRails || {};
        const tab = entry.param === 1 ? 1
            : entry.param === 2 ? 2 : 0;
        const demoPane = this.el("div", "pn", [
            rails.demoTopupEnabled
                ? this.el("div", "c", [
                    this.el("p", "t m",
                        "Demo USDT is play money for " +
                        "testing. It can't be withdrawn."),
                    protoSeg(doc,
                        [10, 25, 50, 100].map(
                            (v) => [v, `+${v}`]),
                        this._local.topAmt,
                        (v) => { this._local.topAmt = +v; }),
                    this.btn("Add demo USDT", async () => {
                        const units =
                            this._local.topAmt * 1_000_000;
                        const result = await this._call(() =>
                            this.clients.wallet
                                .demoTopup(units));
                        this.toast(result?.ok
                            ? `+${this._local.topAmt} ` +
                                "demo USDT added"
                            : "Demo top-up failed", "coin");
                        if (result?.ok) {
                            this.ctx.refreshHome?.();
                            this.refresh();
                        }
                    }, "l w")
                ], { style: { "--g": "1.1em" } })
                : protoEmpty(doc, this.icons, "lock",
                    "Demo top-up is off",
                    "An admin turned it off for this build.")
        ]);
        const depositPane = this.el("div", "pn", [
            rails.depositsEnabled
                ? this.el("div", "c", [
                    this.el("div", "note k",
                        sandboxDepositOpen(rails)
                            ? "SANDBOX test deposits are " +
                                "on. Open the wallet page " +
                                "for your sandbox address. " +
                                "Test funds have no cash " +
                                "value; do not send real " +
                                "crypto to a sandbox address."
                            : "Deposits are on. Open the " +
                                "wallet page for your " +
                                "deposit address."),
                    this.btn("Open wallet page",
                        () => this.navigate("wallet"), "l w")
                ], { style: { "--g": "1.1em" } })
                : this.el("div", "c", [
                    this.el("div", "r", [
                        this.ic("lock", 5),
                        this.el("div", "c f1", [
                            this.el("span", "h",
                                "Deposits open soon",
                                { style: { "--z": "1.8em" } }),
                            this.el("span", "t m",
                                "Coins and networks are " +
                                "not decided yet. Nothing " +
                                "can be sent yet.")
                        ], { style: { "--g": ".4em" } })
                    ], { style: { "--g": "1.2em" } }),
                    this.el("span", "lb",
                        "SOON — no network is open yet"),
                    this.el("button", "b w", [
                        protoGlyph(doc, "lock", 14, 2.4),
                        this.el("span", null,
                            "Get deposit address")
                    ], { type: "button", disabled: true })
                ], { style: { "--g": "1.1em" } })
        ]);
        const withdrawPane = this.el("div", "pn", [
            rails.payoutsEnabled
                ? this.el("div", "c", [
                    this.el("p", "t m",
                        "Withdrawals are on. Requests are " +
                        "reviewed by hand before payout."),
                    this.btn("Open wallet page",
                        () => this.navigate("wallet"), "l w")
                ], { style: { "--g": "1.1em" } })
                : this.el("div", "c", [
                    this.el("div", "r", [
                        this.ic("lock", 5),
                        this.el("div", "c f1", [
                            this.el("span", "h",
                                "Withdrawals open soon",
                                { style: { "--z": "1.8em" } }),
                            this.el("span", "t m",
                                "Requests will be reviewed " +
                                "by hand before payout.")
                        ], { style: { "--g": ".4em" } })
                    ], { style: { "--g": "1.2em" } }),
                    this.el("button", "b w", [
                        protoGlyph(doc, "lock", 14, 2.4),
                        this.el("span", null,
                            "Withdraw soon")
                    ], { type: "button", disabled: true })
                ], { style: { "--g": "1.1em" } })
        ]);
        const panes = [demoPane, depositPane, withdrawPane];
        const { tabsEl } = protoTabs(doc, [
            "Demo top-up",
            sandboxDepositOpen(rails)
                ? "Sandbox deposit"
                : "Deposit" +
                    (rails.depositsEnabled ? "" : " Soon"),
            "Withdraw" + (rails.payoutsEnabled ? "" : " Soon")
        ], panes, tab);
        const body = this.el("div", "c", [
            this.el("div", "cut gd pad r sb", [
                this.el("div", "r", [
                    this.ic("coin", 5),
                    this.el("div", "c", [
                        this.el("span", "lb", "USDT balance"),
                        this.el("span", "h go",
                            state.balanceText || "—",
                            { style: { "--z": "3.2em" } })
                    ], { style: { "--g": ".4em" } })
                ], { style: { "--g": "1em" } }),
                state.demo ? protoDemoTag(doc) : null
            ]),
            tabsEl, ...panes
        ], { style: { "--g": "1.1em" } });
        return {
            body,
            foot: this.btn("Open wallet page",
                () => this.navigate("wallet"), "q w")
        };
    },

    // ---------- A6 buy-coins (honest SOON) ----------
    _scr_buy_coins() {
        const doc = this.doc;
        const body = this.el("div", "c", [
            protoEmpty(doc, this.icons, "lock",
                "Not on sale",
                "Nothing is sold here and no price is " +
                "set. Nothing can be charged.")
        ], { style: { "--g": "1.1em" } });
        const foot = [
            this.btn("SOON", null, "l w",
                { disabled: true,
                    title: "Not on sale" }),
            this.btn("Close", () => this.back(), "q")
        ];
        return { body, foot };
    },

    // ---------- A7 mail-drawer ----------
    async _fetchMail() {
        const result = await this._call(
            () => this.clients.notifications.list());
        return result && result.ok
            ? {
                notifications:
                    Array.isArray(result.notifications)
                        ? result.notifications : [],
                unreadCount: result.unreadCount
            }
            : { error: true, notifications: [] };
    },
    _mailRow(note) {
        const doc = this.doc;
        const unread = !note.readAt;
        const when = note.createdAt
            ? new Date(note.createdAt).toLocaleDateString()
            : "";
        return this.el("button",
            "li" + (unread ? " un" : ""), [
                this.ic(note.kind === "REWARD" ? "gift"
                    : note.kind === "FRIEND" ? "friends"
                        : "mail", 3.6),
                this.el("span", "f1 c", [
                    this.el("span", "nm",
                        note.title || "Notification"),
                    note.body
                        ? this.el("span", "t sm m", note.body)
                        : null
                ], { style: { "--g": ".3em" } }),
                this.el("span", "t sm m", when)
            ], {
                type: "button",
                style: { width: "100%" },
                on: {
                    click: async () => {
                        if (note.id && unread) {
                            await this._call(() =>
                                this.clients.notifications
                                    .markRead(note.id));
                            this.ctx.refreshHome?.();
                            this.refresh();
                        }
                    }
                }
            });
    },
    _scr_mail_drawer(entry) {
        const doc = this.doc;
        const notes = entry.data?.notifications || [];
        const rewards = notes.filter(
            (n) => /reward|coin|gift/i.test(
                `${n.kind || ""} ${n.title || ""}`));
        const system = notes.filter(
            (n) => !rewards.includes(n));
        const pane = (list, emptyTitle) =>
            this.el("div", "pn", [
                !entry.data
                    ? protoEmpty(doc, this.icons, "mail",
                        "Loading mail…",
                        "Rewards, friend requests and club " +
                        "news will land here.")
                    : list.length
                    ? this.el("div", "lst",
                        list.map((n) => this._mailRow(n)))
                    : protoEmpty(doc, this.icons, "mail",
                        emptyTitle,
                        "Rewards, friend requests and club " +
                        "news will land here.")
            ]);
        const panes = [
            pane(notes, "No notifications"),
            pane(rewards, "No reward mail"),
            pane(system, "No system mail")
        ];
        const { tabsEl } = protoTabs(doc,
            ["All", "Rewards", "System"], panes, 0);
        const body = this.el("div", "db", [
            this.el("div", "r sb wr", [tabsEl]),
            ...panes
        ], { style: { paddingTop: "0" } });
        // Step435C cycle9: no unread (empty / all read /
        // still loading / load failed) = nothing to mark;
        // the button is honestly disabled, like the full
        // Notifications page (Step434C), never a toast-only
        // no-op.
        const unread = notes.some((n) => !n.readAt) ||
            (Number.isInteger(entry.data?.unreadCount) &&
                entry.data.unreadCount > 0);
        const foot = [
            this.btn("Mark all read", async () => {
                const result = await this._call(() =>
                    this.clients.notifications.markAllRead());
                this.toast(result?.ok
                    ? "All marked as read"
                    : "Could not mark mail read");
                if (result?.ok) {
                    this.ctx.refreshHome?.();
                    this.refresh();
                }
            }, "q", unread ? {} : { disabled: true }),
            this.btn("Open mail",
                () => this.navigate("notifications"), "l w")
        ];
        return { body, foot };
    },

    // ---------- A8 settings-pop ----------
    async _fetchPrefs() {
        const result = await this._call(
            () => this.clients.preferences.get());
        return result && result.ok
            ? { preferences: result.preferences || {} }
            : { preferences: {} };
    },
    _scr_settings_pop(entry) {
        const doc = this.doc;
        const prefs = entry.data?.preferences || {};
        const patch = async (change) => {
            const result = await this._call(() =>
                this.clients.preferences.patch(change));
            this.toast(result?.ok
                ? "Setting saved"
                : "Setting saved on this device only");
        };
        // Sound volume is a real preference (0-100, default
        // 90): dragging applies live through the ctx hook /
        // window event main3d listens for, releasing saves.
        const applyVolume = (percent, commit = false) => {
            this.ctx.setSoundVolume?.(percent);
            const view = doc.defaultView ||
                (typeof window !== "undefined"
                    ? window : null);
            if (view &&
                typeof view.dispatchEvent === "function" &&
                typeof CustomEvent === "function") {
                view.dispatchEvent(new CustomEvent(
                    "arena:sound-volume",
                    { detail: { soundVolume: percent, commit } }));
            }
        };
        const volumeOf = (event) => {
            const value = Math.round(
                Number(event?.target?.value));
            return Number.isFinite(value)
                ? Math.max(0, Math.min(100, value)) : null;
        };
        const soundSlider = this.el("input", null, null, {
            attrs: {
                type: "range", min: "0", max: "100",
                "aria-label": "Sound volume"
            },
            value: String(
                Number.isInteger(prefs.soundVolume)
                    ? prefs.soundVolume : 90),
            style: { width: "10em" },
            on: {
                input: (event) => {
                    const value = volumeOf(event);
                    if (value !== null) applyVolume(value);
                },
                change: (event) => {
                    const value = volumeOf(event);
                    if (value === null) return;
                    applyVolume(value, true);
                    patch({ soundVolume: value });
                }
            }
        });
        const body = this.el("div", "c", [
            this.el("div", "c", [
                protoSwitchRow(doc, "Sound",
                    "Shots, pockets, taps",
                    this.el("span", "r", [
                        soundSlider,
                        protoSwitch(doc, prefs.sound !== false,
                            "Sound",
                            (on) => patch({ sound: on }))
                    ], { style: { "--g": ".8em" } })),
                // No music engine exists: honest text row
                // only, no disabled slider/switch pretending.
                protoSwitchRow(doc, "Music",
                    "Lobby and table music — soon",
                    this.el("span", "lb", "Soon")),
                protoSwitchRow(doc, "Vibration",
                    "On pots and fouls",
                    protoSwitch(doc, prefs.haptics !== false,
                        "Vibration",
                        (on) => patch({ haptics: on })))
            ], { style: { "--g": "0" } }),
            this.el("div", "c", [
                this.el("span", "lb", "Screen"),
                protoSeg(doc, [
                    ["auto", "Auto", true],
                    ["landscape", "Landscape"],
                    ["portrait", "Portrait"]
                ], prefs.orientation || "portrait",
                    (v) => patch({ orientation: v }))
            ], { style: { "--g": ".5em" } }),
            this.el("div", "c", [
                this.el("span", "lb", "Graphics quality"),
                protoSeg(doc, [
                    ["low", "Low"],
                    ["medium", "Medium", true],
                    ["high", "High"],
                    ["auto", "Auto"]
                ], prefs.quality || "auto",
                    (v) => patch({ quality: v }))
            ], { style: { "--g": ".5em" } }),
            this.el("p", "t sm m",
                "18+ only. Play within your limits.")
        ], { style: { "--g": "1.1em" } });
        const foot = [
            this.btn("All settings",
                () => this.navigate("settings"), "l w"),
            this.btn("Help",
                () => this.navigate("help"), "q")
        ];
        return { body, foot };
    },

    // ---------- A10 league-pop ----------
    _scr_league_pop() {
        const doc = this.doc;
        const league = this.state().league;
        const entries = league && Array.isArray(league.entries)
            ? league.entries : [];
        const me = league?.me || null;
        const rows = leagueRowsAround(entries, me?.id, 6);
        const body = this.el("div", "c", [
            this.el("div", "cut gd pad r sb wr", [
                this.ic("crest", 5),
                this.el("div", "c f1", [
                    this.el("span", "h go",
                        me && Number.isInteger(me.position)
                            ? `#${me.position} this week`
                            : "Unranked",
                        { style: { "--z": "2.2em" } }),
                    this.el("span", "t sm m",
                        "Ranked by rating gained this week")
                ], { style: { "--g": ".4em" } }),
                this.el("div", "c", [
                    this.el("span", "lb", "Resets in"),
                    this.el("span", "h",
                        league?.weekEnd
                            ? countdownLabel(
                                `${String(league.weekEnd)
                                    .slice(0, 10)}T00:00:00Z`)
                            : "—")
                ], {
                    style: {
                        "--g": ".4em", alignItems: "flex-end"
                    }
                })
            ]),
            rows.length
                ? this.el("div", "lst", rows.map((row) => {
                    const mine = me &&
                        String(row.id) === String(me.id);
                    return this.el("button",
                        "li" + (mine ? " me" : ""), [
                            this.el("span",
                                "rk" + (row.position === 1
                                    ? " t1" : ""),
                                dash(row.position)),
                            protoAvatar(doc, {
                                name: row.username, sizeEm: 3.4
                            }),
                            this.el("span", "f1 c", [
                                this.el("span", "nm",
                                    dash(row.username)),
                                this.el("span", "t sm m",
                                    row.club || "No club")
                            ], { style: { "--g": ".25em" } }),
                            this.el("span", "h lm",
                                dash(row.points),
                                { style: { "--z": "1.7em" } }),
                            this.el("span", null,
                                league?.reward?.name &&
                                Number.isInteger(row.position) &&
                                row.position <=
                                    (Number.isInteger(
                                        league.reward.top)
                                        ? league.reward.top : 1)
                                    ? league.reward.name : "—",
                                {
                                    style: {
                                        width: "7.5em",
                                        textAlign: "right"
                                    }
                                })
                        ], {
                            type: "button",
                            dataset: { go: "player" },
                            on: {
                                click: () =>
                                    this.open("player", row)
                            }
                        });
                }))
                : protoEmpty(doc, this.icons, "podium",
                    "No league entries yet",
                    "Play a ranked match to enter this " +
                    "week's league."),
            this.el("p", "t sm m",
                "Tap a player to open their card. " +
                (league?.reward?.name
                    ? `This week's reward: ` +
                        `${league.reward.name}` +
                        (Number.isInteger(league.reward.top)
                            ? ` for the top ` +
                                `${league.reward.top}` : "") +
                        (Number.isInteger(
                            league.reward.minMatches)
                            ? ` (min ` +
                                `${league.reward.minMatches}` +
                                " matches)" : "") + "."
                    : "No prize is listed for this week."))
        ], { style: { "--g": "1.1em" } });
        return {
            body,
            foot: this.btn("Full leaderboard",
                () => this.navigate("leaderboard"), "l w")
        };
    },

    // ---------- A11 play-setup / A12 formats / A13 venue ----------
    _scr_play_setup(entry) {
        const doc = this.doc;
        const state = this.state();
        const venues = state.venues || [];
        const selected = this._venueIndex(
            entry.local?.venue ?? state.venueIndex);
        const size = entry.local?.size || state.formatSize || 2;
        // Merge, never replace: entry.local also carries the
        // venue-swipe state (hint shown, wheel accumulator,
        // slide timer, focus to restore) across refreshes.
        entry.local = { ...(entry.local || {}),
            venue: selected, size };
        const venue = venues[selected] || {};
        const short = this._shortfall(venue.entryUnits || 0);
        // Step214 flow order (Sir): mode -> player count
        // -> venue/table. Player count is step 1 at the
        // top; the Final Choose-a-table card below it.
        // Step420B issue 5: no step labels, no extra notes -
        // the segment row, then ONE small subheading below.
        const playersSeg = protoSeg(doc,
                [[2, "2X"], [4, "4X"], [8, "8X"], [16, "16X"]],
                size,
                (v) => {
                    entry.local.size = +v;
                    // Step420A: player count is shared state,
                    // so All Venues opens in the same mode.
                    this.ctx.setFormat?.(+v);
                    // Step427A: mode change refetches counts.
                    this.ctx.refreshActivity?.();
                    // Step450A: segment select in place -
                    // CSS title/options follow the size
                    // attr, paintMode updates tag/prize/
                    // counts/foot text. No layer rebuild.
                    if (entry.local.paintMode) {
                        entry.local.paintMode(+v);
                    } else {
                        this.refresh();
                    }
                });
        entry.local.segEl = playersSeg;
        const playersStep = this.el("div", "c p3d-table-players",
            [playersSeg], { style: { "--g": ".5em" },
            attrs: { "data-format-size": String(size) } });
        const VENUE_SLOT = {
            london: "venue-london-downtown",
            sydney: "venue-sydney-harbour-lounge",
            lisbon: "venue-lisbon-summer-club",
            tokyo: "venue-tokyo-lantern-hall",
            "las-vegas": "venue-las-vegas-neon-room",
            jakarta: "venue-jakarta-ring-of-fire",
            toronto: "venue-toronto-lakeshore-suite",
            cairo: "venue-cairo-nile-lounge",
            dubai: "venue-dubai-sky-lounge",
            shanghai: "venue-shanghai-bund-club",
            paris: "venue-paris-rooftop-club",
            rio: "venue-rio-carnival-club",
            istanbul: "venue-istanbul-bosphorus-hall",
            venice: "venue-venice-masquerade-hall",
            monaco: "venue-monaco-riviera-club",
            manhattan: "venue-manhattan-penthouse"
        };
        // ---- Step 223c: swipe-to-change-venue carousel ----
        // Sir could not tell the venue could change: one
        // full-width card, two small grey chevrons, a
        // progress bar. Now prev/next cards peek in at both
        // edges (entry visible, so the doubling stakes
        // read), big lime Prev/Next arrows sit over the
        // peeks, 16 dots run under the track, and a lime
        // "Swipe to change venue" pill carries a one-time
        // nudge animation (venueSwipe.js; never under
        // prefers-reduced-motion). Drag/touch, wheel and
        // keyboard arrows all change venue; flow order
        // (mode -> players -> venue), the 16 doubling
        // venues and the branding slotUrl art are unchanged.
        const count = venues.length;
        const multi = count > 1;
        const storage = this.ctx.storage !== undefined
            ? this.ctx.storage : venueHintStorage();
        const reduced = venueReducedMotion();
        const hintAnim = multi && !reduced &&
            !entry.local.hintShown && !entry.local.hintDone &&
            !venueHintSeen(storage);
        if (hintAnim) {
            // One-time ever: marked as it is shown, so a
            // re-open never nags with the animation again
            // (the pill text itself stays as the affordance).
            entry.local.hintShown = true;
            markVenueHintSeen(storage);
        }
        const entryLabel = (v) => v && v.entryText
            ? `${v.entryText} USDT` : money(v?.entryUnits);
        // Step 235 (F1): far cards render src-less on first
        // open (two 155-307 KB webps nobody can see yet);
        // the first interaction of any kind hydrates them
        // before the slide starts, and later refreshes in
        // this popup render them with src directly.
        const hydrateFarArt = () => {
            if (entry.local.farArtHydrated) return;
            entry.local.farArtHydrated = true;
            const walkArt = (node) => {
                if (!node) return;
                if (node.getAttribute &&
                    node.getAttribute("data-brand-deferred")) {
                    const slot = node.getAttribute(
                        "data-brand-slot");
                    const url = slot ? slotUrl(slot) : null;
                    if (url) {
                        node.setAttribute?.("src", url);
                        if (node.style) {
                            node.style.display = "";
                        }
                    }
                    node.removeAttribute?.(
                        "data-brand-deferred");
                }
                for (const child of node.children || []) {
                    walkArt(child);
                }
            };
            walkArt(entry.local.trackEl);
        };
        // Step452G (Sir priority): a slide/venue change
        // NEVER refreshes the page. The track transitions,
        // then paintVenue repaints the SAME card/dot/panel/
        // foot nodes in place - same data flow, focus and
        // scroll untouched (was: refresh() rebuilt the
        // whole layer after every slide, and instantly for
        // dot jumps, so each venue change flashed).
        const finishSlide = () => {
            clearTimeout(entry.local.slideTimer);
            entry.local.animating = false;
            const track = entry.local.trackEl;
            if (entry.local.paintVenue) {
                entry.local.paintVenue(entry.local.venue);
            }
            if (track && track.style) {
                // Snap back to rest without a second
                // transition: the painted trio is already
                // centred, so this is invisible.
                track.style.transition = "none";
                track.style.transform = "";
                void track.offsetWidth;
                track.style.transition = "";
            }
        };
        entry.local.finishSlide = finishSlide;
        const goTo = (index, focus = null, dir = 0,
                fromDrag = false) => {
            if (!multi) return;
            hydrateFarArt();
            const target = wrapVenueIndex(index, count);
            const current = wrapVenueIndex(
                entry.local.venue, count);
            if (target === current) return;
            // Step453A: rapid dot/keyboard input mid-slide
            // (or mid drag-commit) lands the current venue
            // in place first, like stepBy - a pending
            // finishSlide timer must not snap the new
            // slide's track back under it.
            if (entry.local.animating && !fromDrag) {
                finishSlide();
            }
            entry.local.hintDone = true;
            markVenueHintSeen(storage);
            const adjNext = target ===
                wrapVenueIndex(current + 1, count);
            const adjPrev = target ===
                wrapVenueIndex(current - 1, count);
            const slide = adjNext && adjPrev ? (dir || 1)
                : adjNext ? 1 : adjPrev ? -1
                : (dir || Math.sign(target - current) || 1);
            entry.local.venue = target;
            // Step420A (issue 2): one shared selected venue -
            // a swipe/dot/arrow pick is the lobby selection
            // immediately, not a popup-local copy.
            this.ctx.setVenue?.(target);
            // Step427A: swipe/dot/arrow refetches counts, so
            // the venue landed on is not a poll cycle stale.
            this.ctx.refreshActivity?.();
            const track = entry.local.trackEl;
            if (!entry.local.paintVenue) {
                this.refresh();
                return;
            }
            if (reduced || !track || !track.style) {
                entry.local.paintVenue(target);
                return;
            }
            track.className = String(track.className || "")
                .replace(/\bvs-nudge\b/, "").trim();
            entry.local.animating = true;
            if (fromDrag) {
                // Finger already moved the track: keep
                // sliding the peek to centre, then paint.
                track.style.transform = slide > 0
                    ? "translateX(calc(-202% - 2.4em))"
                    : "translateX(calc(-58% - .8em))";
                entry.local.slideTimer = setTimeout(() => {
                    if (this.top() === entry) finishSlide();
                    else entry.local.animating = false;
                }, 300);
            } else {
                // FLIP: paint the target trio/panel/dots in
                // place NOW (data never lags the tap), start
                // the track one card back (old venue centred
                // in its new slot) and transition to rest.
                entry.local.paintVenue(target);
                track.style.transition = "none";
                track.style.transform = slide > 0
                    ? "translateX(calc(-58% - .8em))"
                    : "translateX(calc(-202% - 2.4em))";
                void track.offsetWidth;
                track.style.transition = "";
                track.style.transform = "";
                entry.local.slideTimer = setTimeout(() => {
                    entry.local.animating = false;
                }, 300);
            }
            if (entry.local.slideTimer &&
                typeof entry.local.slideTimer.unref ===
                    "function") {
                entry.local.slideTimer.unref();
            }
        };
        const stepBy = (delta, focus = null,
                fromDrag = false) => {
            if (!multi || !delta) return;
            if (entry.local.animating) {
                // Rapid input mid-slide: land the current
                // venue in place first (same nodes), then
                // step from the repainted trio.
                finishSlide();
            }
            goTo(wrapVenueIndex(entry.local.venue, count) +
                delta, focus, Math.sign(delta), fromDrag);
        };
        const venueCard = (v, index, kind) => {
            const slot = VENUE_SLOT[v?.id];
            // Step 235 (F1): far cards are offscreen slide
            // filler - defer their art until first
            // interaction (hydrateFarArt above).
            const deferArt = kind.startsWith("far") &&
                !entry.local.farArtHydrated;
            const art = slot
                ? this.img(slot, {}, deferArt)
                : this.el("div", "vs-img",
                    null, { attrs: { "aria-hidden": "true" } });
            if (slot) {
                art.className = "vs-img";
                art.setAttribute?.("draggable", "false");
                // Step385B: current venue art is above the fold -
                // lazy left a black card at first paint L/W.
                if (kind === "current") {
                    art.setAttribute?.("loading", "eager");
                    art.setAttribute?.("fetchpriority", "high");
                }
            }
            const name = (v?.short || v?.name || "—")
                .toUpperCase();
            // Step452G: slot refs so paintVenue can repaint
            // this same node for the next venue in place.
            const refs = entry.local.cardSlots =
                entry.local.cardSlots || {};
            const slotRefs = refs[kind] = { art };
            const subText = (vv) => [vv?.room ||
                    (vv?.id === "london" ? "Downtown"
                        : String(vv?.name || "")
                            .replace(new RegExp(
                                `^${vv?.short || ""} `, "i"), "")
                            .toLowerCase()
                            .replace(/\b\w/g,
                                (c) => c.toUpperCase())),
                    vv?.subtitle || vv?.name]
                    .filter(Boolean).join(" \u00b7 ");
            slotRefs.subText = subText;
            const info = this.el("div", "vs-info", [
                slotRefs.nameEl = this.el(
                    "span", "vs-name", name),
                kind === "current"
                    // Step426A (issue 5): design subheading
                    // is room + tagline. Always rendered on
                    // the current slot so paintVenue can
                    // update its text in place.
                    ? slotRefs.subEl = this.el(
                        "span", "vs-sub", subText(v))
                    : null,
                this.el("span", "vs-meta", [
                    slotRefs.metaEl = this.el("span", null,
                        kind === "current"
                            ? `Table ${index + 1} of ${count}`
                            : `Table ${index + 1}`),
                    slotRefs.entryEl = this.el(
                        "span", "vs-entry",
                        `Entry ${entryLabel(v)}`)
                ])
            ]);
            const cls = kind === "current"
                ? "vs-card vs-card--current"
                : kind === "solo"
                    ? "vs-card vs-card--current vs-card--solo"
                    : kind.startsWith("far")
                        ? "vs-card vs-card--far"
                        : `vs-card vs-card--peek vs-card--${kind}`;
            const dataset = { venueIndex: index,
                venueKind: kind };
            if (kind === "prev" || kind === "next") {
                return slotRefs.card = this.el(
                    "button", cls, [art, info], {
                    type: "button", dataset,
                    ariaLabel:
                        `${kind === "prev" ? "Previous"
                            : "Next"} venue: ${name}, ` +
                        `entry ${entryLabel(v)}`,
                    on: { click: () => {
                        if (Date.now() <
                            (entry.local.suppressClickUntil ||
                                0)) return;
                        stepBy(kind === "prev" ? -1 : 1,
                            "viewport");
                    } }
                });
            }
            if (kind.startsWith("far")) {
                // Offscreen slide filler only: never
                // announced, never clickable.
                return slotRefs.card = this.el(
                    "div", cls, [art, info], {
                    dataset,
                    attrs: { "aria-hidden": "true" }
                });
            }
            return slotRefs.card = this.el(
                "div", cls, [art, info], {
                dataset,
                attrs: {
                    role: "group",
                    "aria-roledescription": "slide",
                    "aria-label": `Venue ${index + 1} of ` +
                        `${count || 16}: ${name}, entry ` +
                        entryLabel(v)
                }
            });
        };
        const prevIndex = wrapVenueIndex(selected - 1, count);
        const nextIndex = wrapVenueIndex(selected + 1, count);
        const track = this.el("div",
            "vs-track" + (multi ? "" : " vs-track--solo") +
                (hintAnim ? " vs-nudge" : ""),
            multi
                ? [venueCard(
                        venues[wrapVenueIndex(selected - 2,
                            count)],
                        wrapVenueIndex(selected - 2, count),
                        "far-prev"),
                    venueCard(venues[prevIndex], prevIndex,
                        "prev"),
                    venueCard(venue, selected, "current"),
                    venueCard(venues[nextIndex], nextIndex,
                        "next"),
                    venueCard(
                        venues[wrapVenueIndex(selected + 2,
                            count)],
                        wrapVenueIndex(selected + 2, count),
                        "far-next")]
                : [venueCard(venue, selected, "solo")]);
        entry.local.trackEl = track;
        const arrowBtn = (kind) => this.el("button",
            `vs-arrow vs-arrow--${kind}`, [
                this.el("span", "vs-arrow-chev",
                    kind === "prev" ? "‹" : "›",
                    { attrs: { "aria-hidden": "true" } }),
                this.el("span", "vs-arrow-word",
                    kind === "prev" ? "Prev" : "Next")
            ], {
                type: "button",
                dataset: { venueNav: kind },
                ariaLabel: kind === "prev"
                    ? "Previous venue" : "Next venue",
                on: { click: () => {
                    // A drag that started on the arrow must
                    // not also click it (double step).
                    if (Date.now() <
                        (entry.local.suppressClickUntil || 0)) {
                        return;
                    }
                    stepBy(kind === "prev" ? -1 : 1, kind);
                } }
            });
        const prevBtn = multi ? arrowBtn("prev") : null;
        const nextBtn = multi ? arrowBtn("next") : null;
        const viewport = this.el("div", "vs-viewport",
            [track, prevBtn, nextBtn], {
                dataset: { venueCarousel: "" },
                attrs: {
                    tabindex: multi ? "0" : "-1",
                    role: "region",
                    "aria-roledescription": "carousel",
                    "aria-label": multi
                        ? "Choose venue. Swipe to change " +
                            "venue, or use the Prev and Next " +
                            "buttons, the dots, the mouse " +
                            "wheel, or the left and right " +
                            `arrow keys. Venue ${selected + 1} ` +
                            `of ${count}: ` +
                            `${(venue.short || venue.name ||
                                "—").toUpperCase()}, entry ` +
                            entryLabel(venue)
                        : "Venue"
                }
            });
        if (multi && typeof viewport.addEventListener ===
                "function") {
            // Drag / touch swipe: the track follows the
            // finger (touch-action:pan-y keeps vertical
            // dialog scrolling), release past the threshold
            // commits, a short drag snaps back.
            let drag = null;
            viewport.addEventListener("pointerdown", (e) => {
                if (e && e.button > 0) return;
                // Step352: arrows/peek cards are buttons inside
                // the viewport; capturing the pointer here
                // retargeted their click to the viewport, so
                // Next never advanced (dots sit outside and
                // worked). Buttons keep their own click; drag
                // still starts from the current card/track.
                if (e?.target?.closest?.("button")) return;
                hydrateFarArt();
                drag = { id: e?.pointerId,
                    x: e?.clientX || 0, dx: 0, moved: false };
                try {
                    viewport.setPointerCapture?.(e.pointerId);
                } catch { /* capture is best-effort */ }
            });
            viewport.addEventListener("pointermove", (e) => {
                if (!drag || (e && drag.id !== undefined &&
                        e.pointerId !== drag.id)) return;
                drag.dx = (e?.clientX || 0) - drag.x;
                if (Math.abs(drag.dx) > 6) {
                    drag.moved = true;
                    if (!String(track.className)
                            .includes("vs-dragging")) {
                        track.className += " vs-dragging";
                    }
                    track.style.transform =
                        venueTrackTransform(Math.max(-340,
                            Math.min(340, drag.dx)));
                }
            });
            const endDrag = (e) => {
                if (!drag) return;
                const dx = drag.moved
                    ? ((e?.clientX ?? drag.x + drag.dx) -
                        drag.x)
                    : 0;
                const moved = drag.moved;
                drag = null;
                track.className = String(track.className || "")
                    .replace(/\bvs-dragging\b/, "").trim();
                if (moved) {
                    // The release must not also click the
                    // peek card under the finger.
                    entry.local.suppressClickUntil =
                        Date.now() + 350;
                }
                const step = venueDragStep(dx);
                if (step) stepBy(step, "viewport", true);
                else track.style.transform = "";
            };
            viewport.addEventListener("pointerup", endDrag);
            viewport.addEventListener("pointercancel",
                endDrag);
            // Wheel: horizontal trackpad swipes and plain
            // wheel over the cards both step one venue per
            // flick (accumulated + cooled down, so a scroll
            // gesture never skips half the venues).
            viewport.addEventListener("wheel", (e) => {
                if (!e) return;
                hydrateFarArt();
                const unit = e.deltaMode === 1 ? 16
                    : e.deltaMode === 2 ? 320 : 1;
                const dx = (e.deltaX || 0) * unit;
                const dy = (e.deltaY || 0) * unit;
                const delta = e.shiftKey ? dy
                    : Math.abs(dx) > Math.abs(dy) ? dx : dy;
                if (!delta) return;
                if (Math.abs(dx) > Math.abs(dy) ||
                    e.shiftKey) {
                    e.preventDefault?.();
                }
                const now = Date.now();
                if (now - (entry.local.lastWheelStepAt || 0) <
                        320) {
                    e.preventDefault?.();
                    return;
                }
                const folded = venueWheelStep(
                    entry.local.wheelAcc || 0, delta);
                entry.local.wheelAcc = folded.accumulated;
                if (folded.step) {
                    e.preventDefault?.();
                    entry.local.lastWheelStepAt = now;
                    stepBy(folded.step, "viewport");
                }
            }, { passive: false });
            viewport.addEventListener("keydown", (e) => {
                if (!e) return;
                if (e.key === "ArrowRight") {
                    e.preventDefault?.();
                    stepBy(1, "viewport");
                } else if (e.key === "ArrowLeft") {
                    e.preventDefault?.();
                    stepBy(-1, "viewport");
                } else if (e.key === "Home") {
                    e.preventDefault?.();
                    goTo(0, "viewport", -1);
                } else if (e.key === "End") {
                    e.preventDefault?.();
                    goTo(count - 1, "viewport", 1);
                }
            });
        }
        const dots = multi ? this.el("div", "vs-dots",
            venues.map((v, i) => this.el("button",
                "vs-dot" + (i === selected ? " vs-dot--on" : ""),
                [this.el("span", "vs-dot-mark", null,
                    { attrs: { "aria-hidden": "true" } })],
                {
                    type: "button",
                    dataset: { venueDot: i },
                    ariaLabel: `Go to venue ${i + 1}: ` +
                        `${(v.short || v.name || "—")
                            .toUpperCase()}, entry ` +
                        entryLabel(v),
                    attrs: i === selected
                        ? { "aria-current": "true" } : {},
                    // Step453A: direction from the CURRENT
                    // venue at click time, not the render-
                    // time `selected` - after an in-place
                    // slide the stale sign slid a dot-back
                    // tap forwards (probe P+L tx -272 =
                    // next, prev reference -942).
                    on: { click: () => goTo(i, `dot-${i}`,
                        Math.sign(i - wrapVenueIndex(
                            entry.local.venue, count))) }
                })),
            { attrs: { role: "group",
                "aria-label": "Venue dots" } }) : null;
        // Step420B issue 5: swipe pill removed; the
        // carousel aria-label still says swipe/arrows/dots.
        const carousel = this.el("div", "vs-wrap", [
            viewport,
            dots,
            entry.local.srEl = this.el("div", "vs-sr",
                `Venue ${selected + 1} of ${count || 16}: ` +
                `${(venue.short || venue.name || "—")
                    .toUpperCase()}, entry ` +
                entryLabel(venue), {
                    attrs: { role: "status",
                        "aria-live": "polite" }
                })
        ]);
        // Refresh replaces the layer, so keyboard/arrow/dot
        // focus is restored to the same control afterwards.
        entry.local.focusEls = { viewport, prev: prevBtn,
            next: nextBtn,
            dots: dots ? [...(dots.children || [])] : [] };
        if (entry.local.pendingFocus) {
            const want = entry.local.pendingFocus;
            entry.local.pendingFocus = null;
            const target = want.startsWith("dot-")
                ? entry.local.focusEls.dots[
                    Number(want.slice(4))]
                : entry.local.focusEls[want];
            if (target && typeof target.focus === "function") {
                const timer = setTimeout(() => {
                    try {
                        target.focus({ preventScroll: true });
                    } catch { /* focus is best-effort */ }
                }, 0);
                if (timer && typeof timer.unref === "function") {
                    timer.unref();
                }
            }
        }
        const activity = venue.activity &&
            venue.activity[size];
        const statBox = (label, value, countKey = null) => {
            const valueEl = this.el("span", "h", value,
                { style: { "--z": "1.9em" } });
            if (countKey) {
                valueEl.setAttribute?.("data-count", countKey);
                entry.local.countEls =
                    entry.local.countEls || {};
                entry.local.countEls[countKey] = valueEl;
            }
            return this.el("div",
                "cut pad c f1 p3d-table-stat", [
                    this.el("span", "lb", label), valueEl
                ], { style: { "--g": ".2em" } });
        };
        const prize = modePrizeUnits(
            venue.entryUnits || 0, size);
        const body = this.el("div", "c p3d-table-body", [
            playersStep,
            this.el("div", "r p3d-table-mode", [
                entry.local.modeTagEl = protoTag(doc,
                    size > 2 ? "Knockout" : "1v1", "l"),
                this.el("span", "t sm m f1 p3d-table-mode-note",
                    "Mode picked. Now swipe to choose your " +
                    "table; entry doubles each one.")
            ], { style: { "--g": ".8em" } }),
            carousel,
            this.el("div", "cut pad c p3d-table-selected", [
                this.el("div", "r sb p3d-table-money", [
                    this.el("span", "c", [
                        this.el("span", "lb",
                            state.demo ? "Entry \u00b7 demo" : "Entry"),
                        entry.local.entryEl = this.el(
                            "span", "h",
                            money(venue.entryUnits),
                            { style: { "--z": "2.4em" } })
                    ], { style: { "--g": ".2em" } }),
                    this.el("span", "c", [
                        this.el("span", "lb",
                            state.demo ? "Winner gets \u00b7 demo"
                                : "Winner gets"),
                        entry.local.prizeEl = this.el(
                            "span", "h go", moneyPrize(prize),
                            { style: { "--z": "2.4em" } }),
                        this.el("span", "t sm m",
                            `after the ` +
                            `${platformFeePercentText()} fee`)
                    ], { style: { "--g": ".2em" } })
                ]),
                this.el("div", "r p3d-table-stats", [
                    statBox("Playing", activity &&
                        Number.isFinite(activity.playing)
                        ? String(activity.playing) : "—",
                        "playing"),
                    statBox("Waiting", activity &&
                        Number.isFinite(activity.waiting)
                        ? String(activity.waiting) : "—",
                        "waiting"),
                    statBox("Shot", "30 s")
                ], { style: { "--g": ".6em" } }),
            ], { style: { "--g": "1em" } }),
            // Step426A: design trust line under the stats.
            this.el("div", "t sm m p3d-table-cue-note",
                "\u2713 Every cue plays the same. " +
                "Cues only change the look."),
            // Step452G: always mounted (hidden when not
            // short) so a slide can paint it in place
            // instead of rebuilding the body.
            entry.local.noteEl = this.el("div", "note",
                short ? `Your balance is ${money(short)} ` +
                    "short for this table." : "",
                { style: { display: short ? "" : "none" } }),
            state.playAgain
                ? this.btn(
                    `Play again: ${state.playAgain.table}`,
                    () => {
                        this.closeAll();
                        this.ctx.playAgain?.();
                    }, "q w")
                : null
        ], { style: { "--g": "1em" } });
        // Step452G: ONE foot button node for PLAY / JOIN /
        // Add-funds, painted in place on venue/size change
        // (same PLAY-JOIN area in both flows). Money OFF:
        // knockout JOIN is SOON + disabled while deposits
        // are not ready, exactly like the old Knockouts
        // page; 1v1 PLAY keeps its demo/live behaviour.
        const foot = this.btn(
            size > 2 ? "Join knockout" : "Play",
            () => {
                if (entry.local.footAction === "wallet") {
                    this.open("wallet-pop");
                    return;
                }
                if (entry.local.footAction === "soon") return;
                const started = this.ctx.playVenue &&
                    this.ctx.playVenue(
                        entry.local.venue ?? selected,
                        entry.local.size || size);
                if (started !== false) this.closeAll();
            }, "l w xl");
        entry.local.footBtn = foot;
        entry.local.playersStepEl = playersStep;
        const currentVenue = () => {
            const fresh = this.state().venues || [];
            const idx = entry.local.venue ?? selected;
            return fresh[idx] || venues[idx] || venue;
        };
        const paintFoot = () => {
            const st = this.state();
            const v = currentVenue();
            const sz = entry.local.size || size;
            const sh = this._shortfall(v.entryUnits || 0);
            const note = entry.local.noteEl;
            if (note) {
                note.textContent = sh
                    ? `Your balance is ${money(sh)} ` +
                        "short for this table." : "";
                if (note.style) {
                    note.style.display = sh ? "" : "none";
                }
            }
            if (sh) {
                entry.local.footAction = "wallet";
                foot.className = "b y w xl";
                foot.disabled = false;
                foot.removeAttribute?.("aria-disabled");
                foot.textContent = st.depositReady || st.demo
                    ? `Add ${money(sh)}`
                    : "Locked \u00b7 deposit soon";
            } else if (sz > 2 && !st.depositReady) {
                entry.local.footAction = "soon";
                foot.className = "b l w xl vs-soon";
                foot.disabled = true;
                foot.setAttribute?.("aria-disabled", "true");
                foot.textContent = "Join knockout \u00b7 soon";
            } else {
                entry.local.footAction = "play";
                foot.className = "b l w xl";
                foot.disabled = false;
                foot.removeAttribute?.("aria-disabled");
                foot.textContent = sz > 2
                    ? "Join knockout" : "Play";
            }
        };
        entry.local.paintFoot = paintFoot;
        const paintPanel = () => {
            const v = currentVenue();
            const sz = entry.local.size || size;
            if (entry.local.entryEl) {
                entry.local.entryEl.textContent =
                    money(v.entryUnits);
            }
            if (entry.local.prizeEl) {
                entry.local.prizeEl.textContent = moneyPrize(
                    modePrizeUnits(v.entryUnits || 0, sz));
            }
            const act = v.activity && v.activity[sz];
            const els = entry.local.countEls;
            if (els) {
                if (els.playing) els.playing.textContent =
                    act && Number.isFinite(act.playing)
                        ? String(act.playing) : "\u2014";
                if (els.waiting) els.waiting.textContent =
                    act && Number.isFinite(act.waiting)
                        ? String(act.waiting) : "\u2014";
            }
            paintFoot();
        };
        entry.local.paintMode = (newSize) => {
            entry.local.size = newSize;
            playersStep.setAttribute?.(
                "data-format-size", String(newSize));
            if (playersStep.dataset) {
                playersStep.dataset.formatSize =
                    String(newSize);
            }
            entry.local.segEl?._set?.(newSize);
            if (entry.local.modeTagEl) {
                entry.local.modeTagEl.textContent =
                    newSize > 2 ? "Knockout" : "1v1";
            }
            paintPanel();
        };
        // Step452G: repaint the SAME carousel slots, dots,
        // viewport label, live region and panel for a new
        // venue. No node is created or replaced, focus and
        // scroll are never touched.
        entry.local.paintVenue = (index) => {
            const idx = wrapVenueIndex(index, count);
            entry.local.venue = idx;
            const fresh = this.state().venues || venues;
            const slots = entry.local.cardSlots || {};
            const paintCard = (kind, at) => {
                const refs = slots[kind];
                if (!refs || !refs.card) return;
                const v = fresh[at] || venues[at] || {};
                const name = (v.short || v.name || "\u2014")
                    .toUpperCase();
                if (refs.card.dataset) {
                    refs.card.dataset.venueIndex = String(at);
                }
                refs.card.setAttribute?.(
                    "data-venue-index", String(at));
                const slot = VENUE_SLOT[v.id];
                const art = refs.art;
                if (art && slot &&
                        String(art.tagName || "")
                            .toUpperCase() === "IMG") {
                    const url = slotUrl(slot);
                    art.setAttribute?.("data-brand-slot", slot);
                    art.removeAttribute?.(
                        "data-brand-deferred");
                    if (url) {
                        art.setAttribute?.("src", url);
                        if (art.style) art.style.display = "";
                    } else if (art.style) {
                        art.style.display = "none";
                    }
                }
                if (refs.nameEl) {
                    refs.nameEl.textContent = name;
                }
                if (refs.subEl && refs.subText) {
                    refs.subEl.textContent = refs.subText(v);
                }
                if (refs.metaEl) {
                    refs.metaEl.textContent =
                        kind === "current" || kind === "solo"
                            ? `Table ${at + 1} of ${count}`
                            : `Table ${at + 1}`;
                }
                if (refs.entryEl) {
                    refs.entryEl.textContent =
                        `Entry ${entryLabel(v)}`;
                }
                if (kind === "prev" || kind === "next") {
                    refs.card.setAttribute?.("aria-label",
                        `${kind === "prev" ? "Previous"
                            : "Next"} venue: ${name}, ` +
                        `entry ${entryLabel(v)}`);
                } else if (kind === "current" ||
                        kind === "solo") {
                    refs.card.setAttribute?.("aria-label",
                        `Venue ${at + 1} of ${count || 16}: ` +
                        `${name}, entry ${entryLabel(v)}`);
                }
            };
            if (multi) {
                paintCard("far-prev",
                    wrapVenueIndex(idx - 2, count));
                paintCard("prev",
                    wrapVenueIndex(idx - 1, count));
                paintCard("current", idx);
                paintCard("next",
                    wrapVenueIndex(idx + 1, count));
                paintCard("far-next",
                    wrapVenueIndex(idx + 2, count));
            } else {
                paintCard("solo", idx);
            }
            const dots = entry.local.focusEls?.dots || [];
            dots.forEach((dot, i) => {
                dot.className = "vs-dot" +
                    (i === idx ? " vs-dot--on" : "");
                if (i === idx) {
                    dot.setAttribute?.("aria-current", "true");
                } else {
                    dot.removeAttribute?.("aria-current");
                }
            });
            const v = fresh[idx] || venues[idx] || {};
            const name = (v.short || v.name || "\u2014")
                .toUpperCase();
            const vp = entry.local.focusEls?.viewport;
            if (vp && multi) {
                vp.setAttribute?.("aria-label",
                    "Choose venue. Swipe to change venue, " +
                    "or use the Prev and Next buttons, the " +
                    "dots, the mouse wheel, or the left " +
                    "and right arrow keys. Venue " +
                    `${idx + 1} of ${count}: ${name}, ` +
                    `entry ${entryLabel(v)}`);
            }
            if (entry.local.srEl) {
                entry.local.srEl.textContent =
                    `Venue ${idx + 1} of ${count || 16}: ` +
                    `${name}, entry ${entryLabel(v)}`;
            }
            paintPanel();
        };
        paintFoot();
        return { body, foot };
    },
    _scr_venue(entry) {
        const doc = this.doc;
        const index = this._venueIndex(entry.param);
        const venue = this._venue(index) || {};
        const venues = this.state().venues || [];
        const short = this._shortfall(venue.entryUnits || 0);
        const thumb = this.el("i", "vn", null,
            { style: { "--s": "24em" } });
        if (venue.artSvg) thumb.innerHTML = venue.artSvg;
        const body = this.el("div", "c", [
            this.el("div", "cut on pad c ce", [
                thumb,
                this.el("span", "r", [
                    protoTag(doc,
                        `Tier ${index + 1} of ` +
                        `${venues.length || 16}`, "k"),
                    this.el("span", "r t sm", [
                        this.el("span",
                            "dot" + (venue.activity?.[2]?.playing
                                ? " on" : "")),
                        this.el("span", null,
                            venue.activity && venue.activity[2]
                                ? `${venue.activity[2].playing} ` +
                                    "playing · " +
                                    `${venue.activity[2].waiting} ` +
                                    "waiting"
                                : "— playing · — waiting")
                    ], { style: { "--g": ".4em" } })
                ], { style: { "--g": ".6em" } }),
                this.el("span", "t m", venue.subtitle || "")
            ], {
                style: {
                    "--g": ".5em",
                    "--f": "radial-gradient(circle at 50% 40%," +
                        "#1f2e15,#070a07 75%)"
                }
            }),
            this.el("div", "cut pad c", [
                protoKv(doc, "Entry", money(venue.entryUnits)),
                protoKv(doc, "Pot (2 players)",
                    money((venue.entryUnits || 0) * 2)),
                protoKv(doc,
                    `Platform fee ${platformFeePercentText()}`,
                    money((venue.entryUnits || 0) * 2 -
                        modePrizeUnits(
                            venue.entryUnits || 0, 2))),
                protoKv(doc, "Winner gets",
                    money(modePrizeUnits(
                        venue.entryUnits || 0, 2))),
                protoKv(doc, "Rules", "Call pocket, 30s clock")
            ], { style: { "--g": "0" } }),
            short
                ? this.el("div", "note",
                    `You have ${money(this.state()
                        .balanceUnits)}. This table needs ` +
                    `${money(short)} more.`)
                : this.el("p", "t sm m",
                    "Entry is held when the match starts " +
                    "and is not returned if you leave.")
        ], { style: { "--g": "1.1em" } });
        const foot = short
            ? [
                this.btn(`Add ${money(short)}`,
                    () => this.open("wallet-pop"), "y w"),
                this.btn("Back", () => this.back(), "q")
            ]
            : [
                this.btn("Confirm entry", () => {
                    const started = this.ctx.playVenue &&
                        this.ctx.playVenue(index, 2);
                    if (started !== false) this.closeAll();
                }, "l w"),
                this.btn("Set as my table", () => {
                    this.ctx.setVenue?.(index);
                    this.back();
                    this.toast(
                        `${venue.name} set as your table`);
                }, "q")
            ];
        return { body, foot };
    },

    // ---------- A14 special ----------
    async _fetchSpecial() {
        // Step454F (Sir): challenge options live entirely on
        // the Challenges side (CHALLENGE tile / CHALLENGES
        // board); this hub is knockouts only, so it no
        // longer fetches or shows any challenge option.
        const tournaments = await this._call(
            () => this.clients.tournament.list());
        return {
            tournament: tournaments?.tournaments?.[0] || null
        };
    },
    _scr_special(entry) {
        const doc = this.doc;
        const data = entry.data || {};
        const card = (icon, title, sub, rows, onClick) =>
            this.el("button", "cut pad c", [
                this.ic(icon, 7),
                this.el("span", "h", title,
                    { style: { "--z": "2.4em" } }),
                this.el("span", "t m", sub),
                ...rows
            ], {
                type: "button",
                style: { "--g": ".8em" },
                on: { click: onClick }
            });
        // Step454F: no Challenges card here - challenge
        // options are entirely on the Challenges side.
        const body = this.el("div", "c", [
            card("trophy", "Knockouts",
                "Knockout brackets. Win every round " +
                "to take the pool.",
                [this.el("span", "r sb", [
                    this.el("span", "c", [
                        this.el("span", "lb", "Next"),
                        this.el("span", "nm",
                            data.tournament?.name || "—")
                    ], { style: { "--g": ".3em" } }),
                    this.el("span", "h lm",
                        data.tournament?.startsAt
                            ? countdownLabel(
                                data.tournament.startsAt)
                            : "—")
                ])],
                () => this.navigate("tournament")),
            this.el("button", "li", [
                this.ic("crown", 3.6),
                this.el("span", "f1 c", [
                    this.el("span", "nm",
                        "Featured event: " +
                        (data.tournament?.name ||
                            "Knockouts")),
                    this.el("span", "t sm m",
                        data.tournament
                            ? `${data.tournament.capacity ||
                                data.tournament.size || "—"} ` +
                                "players, entry " +
                                money(data.tournament
                                    .entryFeeUnits)
                            : "No event is listed right now")
                ], { style: { "--g": ".3em" } }),
                protoGlyph(doc, "r")
            ], {
                type: "button",
                style: { width: "100%" },
                on: {
                    click: () => this.open("event", null,
                        { replace: true })
                }
            })
        ], { style: { "--g": "1.1em" } });
        return { body };
    },

    // ---------- A15 practice ----------
    // Final Practice design: robot hero, level rows with
    // radio. Standing: exact practice caption; Human
    // Model is a level name, opponent is
    // the computer, never human, never in money matches.
    _scr_practice(entry) {
        const doc = this.doc;
        const levelId = entry.local?.level ||
            PRACTICE_LEVELS[1]?.id || PRACTICE_LEVELS[0]?.id;
        entry.local = { level: levelId };
        const subs = {
            MODEL_EASY: "Misses often, leaves you easy shots",
            MODEL_MEDIUM: "Plays the obvious ball well",
            MODEL_HARD: "Plans two shots ahead, rarely misses",
            ADAPTIVE_40: "One USDT · adaptive computer · target You 40 : Computer 60, adjusts after every match",
            ADAPTIVE_30: "Two USDT · adaptive computer · target You 30 : Computer 70, adjusts after every match",
            ADAPTIVE_10: "Higher USDT · adaptive computer · target You 10 : Computer 90, adjusts after every match",
            PRO: "Practice vs the computer, strongest: human-like cue and timing, run-out play"
        };
        const hero = this.el("div", "cut on pad r", [
            this.el("div", "c f1", [
                this.el("span", "lb", "Practice"),
                this.el("span", "h", "Practice vs the computer",
                    { style: { "--z": "3em" } }),
                protoTag(doc, "Free · Unranked", "l"),
                this.el("span", "t",
                    "30 s per shot"),
                // The server seats a house computer in a paid match
                // after this wait (server/bots/houseBots.js).
                this.el("span", "t sm m",
                    "No USDT in, none out, no rating " +
                    "change. In money matches, a house " +
                    "computer can play if nobody joins " +
                    "within 10 seconds.")
            ], { style: { "--g": ".5em" } }),
            this.img("robot-practice-cpu", {
                width: "15em", height: "15em",
                objectFit: "contain", flex: "none"
            })
        ], { style: { "--g": "1em" } });
        // Step455B: level select paints in place - was
        // refresh() rebuilding the whole layer (hero art
        // node replaced, flash) on every level tap P+L.
        const levelRefs = [];
        const levelRows = PRACTICE_LEVELS.map((l) => {
            const on = l.id === levelId;
            const radio = this.el("span", null, on ? "●" : "○", {
                style: {
                    fontSize: "2em",
                    color: on ? "#C6FF5A" : "#F7D250"
                },
                attrs: { "aria-hidden": "true" }
            });
            const row = this.el("button",
                "li" + (on ? " me" : ""), [
                    this.el("span", "f1 c", [
                        this.el("span", "h", l.label,
                            { style: { "--z": "1.9em" } }),
                        this.el("span", "t sm m",
                            subs[l.id] || l.description || "")
                    ], { style: { "--g": ".2em" } }),
                    radio
                ], {
                    type: "button",
                    style: {
                        width: "100%", minHeight: "4.4em",
                        padding: ".6em 1em"
                    },
                    ariaLabel: `Practice level ${l.label}`,
                    attrs: { "aria-pressed": String(on) },
                    on: {
                        click: () => {
                            entry.local.level = l.id;
                            for (const ref of levelRefs) {
                                const sel =
                                    ref.id === l.id;
                                ref.row.className =
                                    "li" + (sel ? " me" : "");
                                ref.row.setAttribute?.(
                                    "aria-pressed",
                                    String(sel));
                                ref.radio.textContent =
                                    sel ? "●" : "○";
                                if (ref.radio.style) {
                                    ref.radio.style.color =
                                        sel ? "#C6FF5A"
                                            : "#F7D250";
                                }
                            }
                        }
                    }
                });
            levelRefs.push({ id: l.id, row, radio });
            return row;
        });
        const body = this.el("div", "c", [
            hero,
            this.el("span", "h", "Choose a level",
                { style: { "--z": "2em", textAlign: "center" } }),
            ...levelRows,
            this.el("span", "t sm m",
                "Same table, same rules and the same " +
                "30-second clock as a paid match. Call " +
                "your pocket once the groups are set."),
            this.el("div", "c", [
                protoSwitchRow(doc, "Shot clock",
                    "30 seconds, same as real matches",
                    protoSwitch(doc, true, "Shot clock",
                        null, true)),
                protoSwitchRow(doc, "Long aim guide",
                    "Practice only",
                    protoSwitch(doc, true, "Long aim guide",
                        null, true))
            ], { style: { "--g": "0" } }),
            this.el("button", "li", [
                this.ic("friends", 3.2),
                this.el("span", "f1 c", [
                    this.el("span", "nm",
                        "Play practice online"),
                    this.el("span", "t sm m",
                        "Free tables against real players")
                ], { style: { "--g": ".3em" } }),
                protoTag(doc, "Free", "k")
            ], {
                type: "button",
                style: { width: "100%" },
                on: {
                    click: () => {
                        this.closeAll();
                        this.ctx.practiceQueue?.();
                    }
                }
            })
        ], { style: { "--g": "1em" } });
        const foot = [
            this.btn("Start practice ›", () => {
                this.closeAll();
                this.ctx.practice?.(
                    entry.local?.level || levelId);
            }, "l w xl"),
            this.btn("Coach and drills",
                () => this.navigate("coach"), "q")
        ];
        return { body, foot };
    },

    // ---------- A16 season-pop ----------
    async _fetchSeason() {
        const [season, me] = await Promise.all([
            this._call(() => this.clients.ws5.getSeason()),
            this._call(() => this.clients.ws5.getMySeason())
        ]);
        return {
            season: season?.ok ? season : null,
            me: me?.ok ? me : null
        };
    },
    _scr_season_pop(entry) {
        const season = entry.data?.season;
        const me = entry.data?.me;
        const stateSeason = this.state().season || {};
        // Step464: same derived state as SeasonsView - a
        // stale tier string can no longer fight the rating,
        // and the bar is within-band progress (not 0/25%
        // disagreement between home, modal and page).
        const rawRating = me?.rating ??
            stateSeason.rating ?? null;
        const rating = Number.isFinite(rawRating) &&
                rawRating > 0 ? rawRating : null;
        const ts = seasonTierState(
            me?.tier || stateSeason.tier, rating);
        const tier = (me || stateSeason.tier || rating !== null)
            ? ts.tier : null;
        const rewards = season?.rewards &&
            typeof season.rewards === "object"
            ? season.rewards : {};
        const artImg = (src, size, label) => this.el("img",
            "sp-pop-art", null, {
                attrs: { src, alt: label || "",
                    loading: "lazy", decoding: "async" },
                style: { width: size, height: size,
                    objectFit: "contain", display: "block",
                    flex: "none",
                    filter: "drop-shadow(0 4px 8px " +
                        "rgba(0,0,0,.55))" }
            });
        const body = this.el("div", "c", [
            this.el("div", "cut gd pad r sb wr", [
                artImg(SEASON_TOKEN_SRC, "5.4em", ""),
                this.el("div", "c f1", [
                    this.el("span", "r wr", [
                        this.el("span", "h",
                            season?.seasonId
                                ? seasonLabel(season.seasonId)
                                : "Season pass",
                            { style: { "--z": "2.2em" } }),
                        protoTag(this.doc,
                            tier ? `Season tier ${tier}` : "—",
                            "g")
                    ], { style: { "--g": ".6em" } }),
                    this.el("span", "r", [
                        this.el("span", "br f1",
                            [this.el("i")],
                            { style: { "--v":
                                `${Math.round(
                                    ts.fraction * 100)}%` } }),
                        this.el("span", "t sm m",
                            Number.isFinite(rating)
                                ? `Rating ${num(rating)}` +
                                    (ts.nextTier
                                        ? ` · ${ts.toNext} to ` +
                                            `${ts.nextTier} ` +
                                            "season tier"
                                        : " · top season tier")
                                : "Rating —")
                    ], { style: { "--g": ".7em" } })
                ], { style: { "--g": ".5em",
                    minWidth: "16em" } }),
                this.el("div", "c", [
                    this.el("span", "lb", "Ends in"),
                    this.el("span", "h",
                        season?.endsAt
                            ? countdownLabel(season.endsAt)
                                .replace(/\s+left$/, "")
                            : "—")
                ], { style: { "--g": ".4em",
                    alignItems: "flex-end" } })
            ]),
            this.el("div", "r sb", [
                this.el("span", "lb",
                    "Tier rewards are paid at season end.")
            ]),
            Object.keys(rewards).length
                ? this.el("div", "trk2 sp-pop-track", TIER_ORDER
                    .filter((name) => rewards[name])
                    .map((name) => {
                        const mine = tier === name;
                        const done = tier &&
                            TIER_ORDER.indexOf(name) < ts.index;
                        // Step464: state lives IN FLOW in
                        // the tier bar (was an absolute
                        // .rw .tg pill overlapping the
                        // crest/calendar tile), each tier
                        // shows its own ChatGPT badge, and
                        // the reward words are the real
                        // cue/frame (was generic "Reward").
                        return this.el("div",
                            "tier sp-pop-tier" + (mine ? " cur"
                                : done ? " done" : ""), [
                                this.el("span", "no",
                                    `${name} · ` + (mine
                                        ? "YOUR TIER"
                                        : done ? "REACHED"
                                        : "AHEAD")),
                                this.el("div",
                                    "rw cut" + (mine
                                        ? " cl"
                                        : done ? "" : " lk"),
                                    [
                                        artImg(tierBadgeSrc(name),
                                            "3.6em",
                                            `${name} badge`),
                                        this.el("span", "h",
                                            name.charAt(0) +
                                            name.slice(1)
                                                .toLowerCase(),
                                            { style:
                                                { "--z": "1.3em" } }),
                                        this.el("span",
                                            "t sm m",
                                            seasonRewardText(
                                                rewards[name]),
                                            { style: {
                                                textAlign: "center",
                                                lineHeight: "1.3" } })
                                    ],
                                    { style: { height: "auto",
                                        minHeight: "7.2em",
                                        padding: ".7em .5em",
                                        gap: ".35em" } })
                            ]);
                    }))
                : protoEmpty(this.doc, this.icons, "crest",
                    entry.data
                        ? "No tier rewards listed"
                        : "Loading season…",
                    "Season rewards will show here when " +
                    "the server lists them.")
        ], { style: { "--g": "1.1em" } });
        const foot = [
            this.btn("Unlock pass", null, "y",
                { disabled: true,
                    title: "No paid pass is on sale" }),
            this.btn("Season page",
                () => this.navigate("seasons"), "l w")
        ];
        return { body, foot };
    },

    // ---------- A17 event ----------
    async _fetchEvent() {
        const result = await this._call(
            () => this.clients.tournament.list());
        const list = Array.isArray(result?.tournaments)
            ? result.tournaments : [];
        return { tournament: list[0] || null };
    },
    _scr_event(entry) {
        const doc = this.doc;
        const t = entry.data?.tournament;
        const heroBg = this.el("div", "bg hero-bg");
        const venue = this._venue(4);
        if (venue?.artSvg) heroBg.innerHTML = venue.artSvg;
        const body = this.el("div", "c", [
            this.el("div", "share cut", [
                heroBg,
                this.el("span", "r", [
                    protoTag(doc, "Event", "g"),
                    protoTag(doc, "Knockout", "k")
                ], { style: { "--g": ".6em" } }),
                this.el("div", "c", [
                    this.el("span", "big",
                        t?.name || "Knockouts",
                        { style: { "--z": "4em" } }),
                    this.el("span", "t",
                        t ? "Knockout bracket. Win every " +
                            "round to take the pool."
                            : "No event is listed right now.")
                ], { style: { "--g": ".4em" } })
            ], {
                style: {
                    width: "100%", aspectRatio: "2.6",
                    "--k": "var(--gl)"
                }
            }),
            this.el("div", "gd2", [
                protoStat(doc, "Starts in",
                    t?.startsAt
                        ? countdownLabel(t.startsAt) : "—"),
                protoStat(doc, "Entry",
                    t ? money(t.entryFeeUnits) : "—"),
                protoStat(doc, "Prize pool",
                    t ? money(t.prizePoolUnits ??
                        t.prizeUnits) : "—"),
                protoStat(doc, "Seats",
                    t ? `${dash(t.registeredCount ??
                        t.playersCount)} / ` +
                        `${dash(t.capacity ?? t.size)}`
                        : "—")
            ], { style: { "--m": "10em", "--g": ".6em" } })
        ], { style: { "--g": "1.1em" } });
        const foot = [
            this.btn(t ? "Join tournament" : "No event listed",
                () => this.navigate("tournament"), "l w",
                t ? {} : { disabled: true }),
            this.btn("View bracket",
                () => this.navigate("tournament"), "q",
                t ? {} : { disabled: true })
        ];
        return { body, foot };
    },

    // ---------- A18 promo ----------
    async _fetchPromo() {
        const [league, club] = await Promise.all([
            this._call(() => this.clients.ws5.getClubLeague()),
            this._call(() => this.clients.ws5.getMyClub())
        ]);
        return {
            league: league?.ok ? league : null,
            club: club?.ok ? (club.club || club) : null
        };
    },
    _scr_promo(entry) {
        const doc = this.doc;
        const which = entry.param ? 1 : 0;
        const club = entry.data?.club;
        const body = this.el("div", "c", [
            this.el("div", "cut on pad c ce", [
                this.ic(which ? "cue" : "shield", 9),
                this.el("span", "big",
                    which ? "Your cue" : "Club clash",
                    { style: { "--z": "3.4em" } }),
                this.el("span", "h lm",
                    which ? "Looks only — no stat change"
                        : "Team up, climb the club table",
                    { style: { "--z": "1.5em" } })
            ], {
                style: {
                    "--g": ".8em",
                    "--f": "radial-gradient(circle at 50% 30%," +
                        "#22331a,#070a07 75%)",
                    padding: "2em"
                }
            }),
            this.el("p", "t m", which
                ? "Cue skins change how your cue looks, not how " +
                    "it plays. Pick one you like, then equip " +
                    "it in Cues."
                : "Win matches for your club this week. " +
                    "The top clubs climb the weekly club " +
                    "league."),
            which
                ? this.el("div", "c", [
                    protoMeter(doc, "Force", null),
                    protoMeter(doc, "Aim", null),
                    protoMeter(doc, "Time", null)
                ], { style: { "--g": ".7em" } })
                : this.el("div", "c", [
                    protoKv(doc, "Your club",
                        club?.name || "—"),
                    protoKv(doc, "Club wins",
                        dash(club?.weeklyWins ??
                            entry.data?.league?.wins)),
                    protoKv(doc, "Ends in",
                        entry.data?.league?.endsAt
                            ? countdownLabel(
                                entry.data.league.endsAt)
                            : "—")
                ], { style: { "--g": "0" } }),
            this.el("div", "r", [
                protoSeg(doc,
                    [[0, "Club clash"], [1, "Your cue"]],
                    which,
                    (v) => {
                        entry.param = +v;
                        this.refresh();
                    })
            ], { style: { justifyContent: "center" } })
        ], { style: { "--g": "1.1em" } });
        return {
            body,
            foot: this.btn(which ? "Open cues" : "Open clubs",
                () => this.navigate(which ? "cues" : "clubs"),
                "l w")
        };
    },

    // ---------- A19 timed ----------
    _scr_timed(entry) {
        const doc = this.doc;
        const winBox = Boolean(entry.param);
        const body = winBox
            ? this.el("div", "c", [
                this.el("div", "c ce", [
                    this.ic("gift", 10),
                    this.el("span", "h go", "Not live yet",
                        { style: { "--z": "3em" } }),
                    this.el("span", "br gold",
                        [this.el("i")],
                        { style: { width: "100%", "--v": "0%" } }),
                    this.el("span", "t m",
                        "The win box is not live yet. Your " +
                        "wins still count toward the weekly " +
                        "league and season.")
                ], { style: { "--g": "1em" } }),
                this.el("div", "c", [
                    protoKv(doc, "Inside", "—"),
                    protoKv(doc, "Resets in", "—")
                ], { style: { "--g": "0" } })
            ], { style: { "--g": "1.1em" } })
            : this.el("div", "c", [
                this.el("div", "c ce", [
                    this.el("div", "clock", [
                        this.el("span", null, "—")
                    ], {
                        style: {
                            width: "13em", height: "13em",
                            fontSize: "3.4em", "--p": "0%"
                        }
                    }),
                    this.el("span", "t m",
                        "The hourly bonus is not live yet. " +
                        "The daily spin is not live yet " +
                        "either.")
                ], { style: { "--g": "1em" } }),
                this.el("div", "c", [
                    protoKv(doc, "Reward", "—"),
                    protoSwitchRow(doc,
                        "Remind me when it is ready",
                        "Soon — no reminder exists yet",
                        this.el("span", "lb", "Soon"))
                ], { style: { "--g": "0" } })
            ], { style: { "--g": "1.1em" } });
        const foot = winBox
            ? this.btn("Play a match",
                () => this.open("play-setup", null,
                    { replace: true }), "l w")
            : [
                this.btn("Not ready yet", null, "w",
                    { disabled: true }),
                this.btn("Daily spin",
                    () => this.open("collect", null,
                        { replace: true }), "l")
            ];
        return { body, foot };
    },

    // ---------- A21 friends-pop ----------
    async _fetchFriends() {
        const result = await this._call(
            () => this.clients.friends.getFriends());
        return result && result.ok
            ? {
                friends: result.friends || [],
                incoming: result.incoming || []
            }
            : { error: true, friends: [], incoming: [] };
    },
    _friendRow(friend) {
        const doc = this.doc;
        const online = friend.online === true;
        return this.el("div", "li", [
            protoAvatar(doc, {
                name: friend.username,
                level: friend.level || null,
                sizeEm: 4, online
            }),
            this.el("span", "f1 c", [
                this.el("button", "pl nm",
                    friend.username || "—", {
                        type: "button",
                        on: {
                            click: () =>
                                this.open("player", friend)
                        }
                    }),
                this.el("span", "t sm m",
                    online ? "Online" : "Offline")
            ], { style: { "--g": ".3em" } }),
            this.el("span", "r wr", [
                online
                    ? this.btn("Challenge",
                        () => this.open(
                            "challenge-create", friend),
                        "s l")
                    : this.btn("Challenge", null, "s",
                        { disabled: true, title: "Offline" }),
            ], {
                style: {
                    "--g": ".4em", justifyContent: "flex-end"
                }
            })
        ]);
    },
    _scr_friends_pop(entry) {
        const doc = this.doc;
        const friends = entry.data?.friends || [];
        const incoming = entry.data?.incoming || [];
        const online = friends.filter(
            (f) => f.online === true).length;
        const friendsPane = this.el("div", "pn", [
            this.el("div", "r sb", [
                this.el("span", "lb", entry.data
                    ? `${friends.length} friends, ` +
                        `${online} online`
                    : "Loading friends…")
            ]),
            friends.length
                ? this.el("div", "lst",
                    friends.map((f) => this._friendRow(f)))
                : protoEmpty(doc, this.icons, "friends",
                    "No friends yet",
                    "Search by name or UID, or invite " +
                    "someone with your link.",
                    this.btn("Invite a friend",
                        () => this.open("invite-pop"),
                        "s l"))
        ]);
        const requestsPane = this.el("div", "pn", [
            this.el("div", "r sb", [
                this.el("span", "lb", "Requests")
            ]),
            incoming.length
                ? this.el("div", "lst", incoming.map((req) =>
                    this.el("div", "li", [
                        protoAvatar(doc, {
                            name: req.username, sizeEm: 4
                        }),
                        this.el("span", "f1 c", [
                            this.el("span", "nm",
                                req.username || "—"),
                            this.el("span", "t sm m",
                                `Level ${dash(req.level)}, ` +
                                `rating ${num(req.rating)}`)
                        ], { style: { "--g": ".3em" } }),
                        this.el("span", "r", [
                            this.btn("Accept", async () => {
                                const result =
                                    await this._call(() =>
                                        this.clients.friends
                                            .accept(req.id ||
                                                req.userId));
                                this.toast(result?.ok
                                    ? "Friend added"
                                    : "Could not accept");
                                if (result?.ok) this.refresh();
                            }, "s l"),
                            this.btn("Decline", async () => {
                                const result =
                                    await this._call(() =>
                                        this.clients.friends
                                            .remove(req.id ||
                                                req.userId));
                                this.toast(result?.ok
                                    ? "Request declined"
                                    : "Could not decline");
                                if (result?.ok) this.refresh();
                            }, "s q")
                        ], { style: { "--g": ".4em" } })
                    ])))
                : protoEmpty(doc, this.icons, "friends",
                    "No requests",
                    "When someone adds you, it shows up here.")
        ]);
        const searchInput = this.el("input", "in", null, {
            placeholder: "Name or UID",
            ariaLabel: "Search players by username or UID",
            attrs: { maxlength: "48", autocomplete: "off",
                autocapitalize: "characters",
                autocorrect: "off", spellcheck: "false" }
        });
        // Step453C: hex UID uppercases as typed (caret
        // kept, same node); Enter searches like the
        // Friends page (was: Enter did nothing here).
        searchInput.addEventListener?.("input", () => {
            const v = searchInput.value;
            const up = uppercaseUidTyping(v);
            if (up !== v) {
                const at = searchInput.selectionStart;
                searchInput.value = up;
                if (Number.isInteger(at)) {
                    try {
                        searchInput.setSelectionRange(at, at);
                    } catch { /* noop */ }
                }
            }
        });
        const resultsEl = this.el("div", "lst", [
            this.el("p", "t sm m",
                "No suggestions yet. Search by username " +
                "or UID (XXXX-XXXX) to add a friend.")
        ]);
        const findPane = this.el("div", "pn", [
            this.el("div", "cin", [
                searchInput,
                (() => {
                    const searchBtn = this.el("button", "b l",
                    [protoGlyph(doc, "search", 18)], {
                        type: "button", ariaLabel: "Search",
                        on: {
                            click: async () => {
                                const query =
                                    (searchInput.value || "")
                                        .trim();
                                if (!query) {
                                    if (typeof resultsEl
                                            .replaceChildren ===
                                            "function") {
                                        resultsEl
                                            .replaceChildren();
                                    } else {
                                        resultsEl.children = [];
                                    }
                                    resultsEl.appendChild(
                                        this.el("p", "t sm m",
                                            "No suggestions " +
                                            "yet. Search by " +
                                            "username or UID " +
                                            "(XXXX-XXXX) to " +
                                            "add a friend."));
                                    return;
                                }
                                const result =
                                    await this._call(() =>
                                        this.clients.friends
                                            .search(query));
                                const players =
                                    result?.players || [];
                                if (typeof resultsEl
                                    .replaceChildren ===
                                    "function") {
                                    resultsEl.replaceChildren();
                                } else {
                                    resultsEl.children = [];
                                }
                                if (!players.length) {
                                    // Step506 defect5: a
                                    // failed search is an
                                    // error banner that
                                    // wraps in flow, not
                                    // "No players found"
                                    // and not a clipped
                                    // overlapping toast.
                                    const failed =
                                        !result || !result.ok;
                                    resultsEl.appendChild(
                                        this.el("p",
                                            failed ? "note" :
                                                "t sm m",
                                            failed
                                                ? "Couldn't " +
                                                    "search just " +
                                                    "now. Check " +
                                                    "your " +
                                                    "connection " +
                                                    "and try " +
                                                    "again."
                                                : "No players " +
                                                    "found for " +
                                                    "that search.",
                                            failed ? {
                                                attrs: {
                                                    role: "alert"
                                                },
                                                style: {
                                                    whiteSpace:
                                                        "normal",
                                                    overflowWrap:
                                                        "anywhere"
                                                }
                                            } : undefined));
                                }
                                players.forEach((player) => {
                                    resultsEl.appendChild(
                                        this.el("div", "li", [
                                            protoAvatar(doc, {
                                                name: player
                                                    .username,
                                                sizeEm: 4,
                                                online: player
                                                    .online
                                            }),
                                            this.el("span",
                                                "f1 c", [
                                                    this.el("span",
                                                        "nm",
                                                        player
                                                            .username ||
                                                            "—"),
                                                    this.el("span",
                                                        "t sm m",
                                                        `Level ` +
                                                        `${dash(
                                                            player
                                                                .level)}` +
                                                        (displayUid(
                                                            player
                                                                .publicUid,
                                                            player.id)
                                                            ? ` · UID ${displayUid(player.publicUid, player.id)}`
                                                            : ""))
                                                ], {
                                                    style: {
                                                        "--g": ".3em"
                                                    }
                                                }),
                                            (() => {
                                                const addBtn =
                                                    this.btn("Add",
                                                async () => {
                                                    if (addBtn.disabled) return;
                                                    addBtn.disabled = true;
                                                    const r =
                                                        await this
                                                            ._call(
                                                                () =>
                                                                    this
                                                                        .clients
                                                                        .friends
                                                                        .request(
                                                                            displayUid(player.publicUid, player.id) || player.username));
                                                    this.toast(
                                                        r?.ok
                                                            ? "Friend request sent"
                                                            : "Could not send request");
                                                    // Step453C: same
                                                    // node becomes
                                                    // Sent (was:
                                                    // stayed Add,
                                                    // double-tap
                                                    // re-sent).
                                                    if (r?.ok) {
                                                        addBtn.textContent =
                                                            "Sent";
                                                    } else {
                                                        addBtn.disabled =
                                                            false;
                                                    }
                                                }, "s l");
                                                return addBtn;
                                            })()
                                        ]));
                                });
                            }
                        }
                    });
                    searchInput.addEventListener?.(
                        "keydown", (event) => {
                            if (event && event.key ===
                                    "Enter") {
                                searchBtn.click?.();
                            }
                        });
                    return searchBtn;
                })()
            ]),
            this.el("span", "lb", "Suggested"),
            resultsEl
        ]);
        const panes = [friendsPane, requestsPane, findPane];
        const { tabsEl } = protoTabs(doc, [
            "Friends",
            incoming.length
                ? `Requests (${incoming.length})` : "Requests",
            "Find"
        ], panes, 0);
        const body = this.el("div", "c",
            [tabsEl, ...panes], { style: { "--g": "1.1em" } });
        return {
            body,
            foot: this.btn("Open friends page",
                () => this.navigate("friends"), "q w")
        };
    },

    // ---------- A22 collect ----------
    async _fetchRewards() {
        const result = await this._call(
            () => this.clients.rewards.me());
        return result && result.ok ? { me: result }
            : { error: true };
    },
    _scr_collect(entry) {
        const doc = this.doc;
        const me = entry.data?.me || this.state().rewards;
        const collect = rewardCollectState(me);
        const claimed = collect.state === "claimed" ||
            this._local.spun === 2;
        // Final Daily Spin layout, honest state: no server
        // spin/hourly/win-box exists, nothing pays, and no
        // prize or odds figure is claimed until Sir sets
        // the table (then odds printed = actual).
        const wheel = this.el("div", null, [
            this.img("spin-wheel-face", {
                position: "absolute", inset: "4%",
                width: "92%", height: "92%",
                objectFit: "contain"
            }),
            this.img("spin-wheel-frame", {
                position: "absolute", inset: "0",
                width: "100%", height: "100%",
                objectFit: "contain"
            })
        ], {
            style: {
                position: "relative", width: "26em",
                height: "26em", maxWidth: "80vw",
                maxHeight: "80vw", margin: "0 auto"
            },
            attrs: { "aria-hidden": "true" }
        });
        const resultEl = this.el("div", "c ce", [
            this.el("span", "h", "Not live yet",
                { style: { "--z": "2.2em" } }),
            this.el("span", "t m",
                "The daily spin is not live yet and " +
                "nothing is paid out here. It will open " +
                "when its prizes are set."),
            this.el("span", "t sm m",
                "Season XP and cosmetics. Never USDT, " +
                "never a purchase."),
            this.state().streak
                ? this.el("span", "t sm lm",
                    this.state().streak)
                : null
        ], { style: { "--g": ".4em" } });
        const bonusRow = (slot, title, sub, action) =>
            this.el("div", "cut pad r", [
                this.img(slot, {
                    width: "5.4em", height: "4.2em",
                    objectFit: "contain", flex: "none"
                }),
                this.el("span", "f1 c", [
                    this.el("span", "h", title,
                        { style: { "--z": "1.9em" } }),
                    this.el("span", "t sm m", sub)
                ], { style: { "--g": ".2em" } }),
                action
            ], { style: { "--g": "1em", width: "100%" } });
        const claimBtn = this.btn("Claim", () => {},
            "y", { disabled: true });
        const body = this.el("div", "c ce", [
            wheel,
            resultEl,
            bonusRow("icon-hourly-bonus-lightning",
                "Hourly bonus",
                "Not live yet — nothing to claim",
                claimBtn),
            bonusRow("icon-win-box-chest", "Win box",
                "Not live yet",
                this.ic("shield", 2.4)),
            this.el("div", "cut pad c", [
                this.el("span", "lb",
                    "What each slice gives"),
                this.el("span", "t sm m",
                    "Prizes and odds will be printed " +
                    "here before the spin opens.")
            ], { style: { "--g": ".4em", width: "100%" } })
        ], { style: { "--g": "1em" } });
        const spinButton = this.btn(
            "Coming soon",
            async () => {
                if (claimed) return;
                spinButton.disabled = true;
                spinButton.textContent = "Spinning";
                const started = Date.now();
                let result = null;
                try {
                    result = this.ctx.collectDaily
                        ? await this.ctx.collectDaily()
                        : await this.clients.rewards
                            .claimDaily();
                } catch {
                    result = null;
                }
                const wait = Math.max(0,
                    1200 - (Date.now() - started));
                setTimeout(() => {
                    if (!entry.layer?.parentNode &&
                        this.top() !== entry) return;
                    this._local.spun = 2;
                    const ok = !result || result.ok !== false;
                    this.toast(ok
                        ? "Daily reward collected"
                        : "Daily reward already claimed",
                        "chip");
                    this.ctx.refreshHome?.();
                    this.refresh();
                }, wait);
            }, "l w xl", { disabled: true });
        return { body, foot: spinButton };
    },

    // ---------- A24 invite-pop ----------
    async _fetchInvite() {
        const result = await this._call(
            () => this.clients.affiliate.getStats());
        return result && result.ok ? { stats: result }
            : { error: true };
    },
    _scr_invite_pop(entry) {
        const doc = this.doc;
        const stats = entry.data?.stats || {};
        const origin = typeof location !== "undefined"
            ? location.origin : "";
        const link = stats.invitePath
            ? `${origin}${stats.invitePath}` : "—";
        const code = stats.code || "—";
        const copy = (text, message) => () => {
            if (this.ctx.copyText && text !== "—") {
                this.ctx.copyText(text, message);
            }
            this.toast(text === "—"
                ? "Invite link is still loading" : message);
        };
        const linkInput = this.el("input", "in", null, {
            value: link, ariaLabel: "Invite link",
            attrs: { readonly: "" }
        });
        const body = this.el("div", "c", [
            this.el("div", "r", [
                this.ic("gift", 6),
                this.el("div", "c f1", [
                    this.el("span", "h",
                        "Invite friends to play",
                        { style: { "--z": "2.1em" } }),
                    this.el("span", "t m",
                        "Share your link. Friends who join " +
                        "and play a first match show up in " +
                        "your invite stats.")
                ], { style: { "--g": ".4em" } })
            ], { style: { "--g": "1.2em" } }),
            this.el("div", "c", [
                this.el("span", "lb", "Your invite link"),
                this.el("div", "cin", [
                    linkInput,
                    this.el("button", "b l", [
                        protoGlyph(doc, "copy", 16),
                        this.el("span", null, "Copy")
                    ], {
                        type: "button",
                        on: {
                            click: copy(link,
                                "Invite link copied")
                        }
                    })
                ])
            ], { style: { "--g": ".5em" } }),
            this.el("div", "r wr", [
                this.btn("Open World chat", () => {
                    this.closeAll();
                    this.ctx.navigate?.("chat");
                }, "s q"),
                this.btn("Share on Facebook", () => {
                    if (typeof window !== "undefined" &&
                        link !== "—") {
                        window.open(
                            "https://www.facebook.com/" +
                            "sharer/sharer.php?u=" +
                            encodeURIComponent(link),
                            "_blank", "noopener");
                    } else {
                        this.toast(
                            "Invite link is still loading");
                    }
                }, "s q"),
                this.btn(`Copy code ${code}`,
                    copy(code, "Code copied"), "s q")
            ], { style: { "--g": ".5em" } }),
            this.el("div", "gd2", [
                protoStat(doc, "Invited",
                    num(stats.invitesSent ??
                        stats.referred?.length)),
                protoStat(doc, "Joined",
                    num(stats.invitesJoined ?? stats.signups)),
                protoStat(doc, "Played",
                    num(stats.activeReferred))
            ], { style: { "--m": "9em", "--g": ".6em" } })
        ], { style: { "--g": "1.1em" } });
        return {
            body,
            foot: this.btn("Invite page",
                () => this.navigate("affiliate"), "q w")
        };
    },

    // ---------- A25 player ----------
    async _fetchPlayer(entry) {
        const player = entry.param || {};
        const id = player.id || player.userId;
        if (!id) return {};
        const result = await this._call(
            () => this.clients.profile.getProfile(id));
        return result && result.ok
            ? { profile: result.profile || result } : {};
    },
    _scr_player(entry) {
        const doc = this.doc;
        const player = entry.param || {};
        const prof = entry.data?.profile || {};
        const name = prof.username || player.username || "—";
        const me = this.state().identity || {};
        const isMe = (player.id && me.uid &&
            String(player.id) === String(me.uid)) ||
            (name !== "—" && name === me.username);
        const online = player.online === true ? 1
            : player.online === false ? 0 : null;
        // Step454C: the card a Ranks/Clubs tap opens never
        // showed the UID, and Add friend asked by the
        // (possibly masked, e.g. Pla###) name - the request
        // could only fail. UID in place under the club
        // line, ALL CAPITAL, tap to copy; Add asks by UID.
        const uid = displayUid(prof.publicUid,
            player.publicUid, player.id, player.userId);
        const body = this.el("div", "c", [
            this.el("div", "r", [
                protoAvatar(doc, {
                    name,
                    level: prof.level ?? player.level ?? null,
                    sizeEm: 7.6, online
                }),
                this.el("div", "c f1", [
                    this.el("span", "h", name,
                        { style: { "--z": "2.6em" } }),
                    this.el("span", "t sm m",
                        prof.club || player.club || "No club"),
                    uid ? this.el("button", "r t sm m uidb", [
                        this.el("span", null, `UID ${uid}`),
                        protoGlyph(doc, "copy", 13),
                        this.el("span", "lm", "Copy")
                    ], {
                        type: "button",
                        ariaLabel: `Copy UID ${uid}`,
                        style: {
                            "--g": ".4em",
                            alignSelf: "flex-start",
                            minHeight: "44px"
                        },
                        on: { click: () => {
                            // Step457D: copyText owns the
                            // copied/failed word (clipboard
                            // may be absent); an unconditional
                            // toast claimed a copy that may
                            // never have happened.
                            if (this.ctx.copyText) {
                                this.ctx.copyText(uid,
                                    "UID copied");
                            } else {
                                this.toast(`UID ${uid}`);
                            }
                        } }
                    }) : null,
                    this.el("span", "r", [
                        protoTag(doc,
                            online === 1 ? "Online"
                                : online === 0 ? "Offline"
                                    : "Player",
                            online === 1 ? "k" : "m"),
                        prof.rank?.rank?.name
                            ? protoTag(doc,
                                prof.rank.rank.name, "g")
                            : null
                    ], { style: { "--g": ".5em" } })
                ], { style: { "--g": ".5em" } })
            ], { style: { "--g": "1.2em" } }),
            this.el("div", "gd2", [
                protoStat(doc, "Rating",
                    num(prof.rating ?? player.rating)),
                protoStat(doc, "Win rate",
                    Number.isFinite(prof.winRate)
                        ? `${prof.winRate}%` : "—"),
                protoStat(doc, "Matches",
                    num(prof.matchesPlayed))
            ], { style: { "--m": "8.5em", "--g": ".6em" } }),
            isMe
                ? this.el("div", "note k",
                    "This is your own card. Other players " +
                    "see it like this.")
                : entry.local?.blockAsk
                    ? this.el("div", "c", [
                        this.el("div", "note",
                            `Block ${name}? They won't be ` +
                            "able to message, challenge or " +
                            "watch you."),
                        this.el("div", "r", [
                            this.btn("Block", async () => {
                                const result =
                                    await this._call(() =>
                                        this.clients.chat
                                            .blockUser(name));
                                this.toast(result?.ok
                                    ? "Player blocked. Undo " +
                                        "in Settings"
                                    : "Could not block");
                                if (result?.ok) this.back();
                            }, "d w"),
                            this.btn("Cancel", () => {
                                entry.local.blockAsk = false;
                                this.refresh();
                            }, "q w")
                        ])
                    ], { style: { "--g": "1.1em" } })
                    : this.el("div", "c", [
                        this.el("div", "gd2", [
                            this.btn("Challenge",
                                () => this.open(
                                    "challenge-create",
                                    { ...player,
                                        username: name },
                                    { replace: true }),
                                "l w"),
                            (() => {
                                const addBtn = this.el(
                                    "button", "b w", [
                                        protoGlyph(doc, "add", 16),
                                        this.el("span", null,
                                            "Add friend")
                                    ], {
                                        type: "button",
                                        on: {
                                            click: async () => {
                                                if (addBtn.disabled) {
                                                    return;
                                                }
                                                addBtn.disabled = true;
                                                const result =
                                                    await this._call(
                                                        () => this
                                                            .clients
                                                            .friends
                                                            .request(uid || name));
                                                this.toast(result?.ok
                                                    ? "Friend request sent"
                                                    : "Could not send " +
                                                        "request");
                                                // Step454C: same
                                                // node becomes
                                                // Sent; a double
                                                // tap cannot
                                                // re-send.
                                                if (result?.ok) {
                                                    addBtn.textContent =
                                                        "Sent";
                                                } else {
                                                    addBtn.disabled =
                                                        false;
                                                }
                                            }
                                        }
                                    });
                                return addBtn;
                            })(),
                            // Step 223b: Watch is the real
                            // spectate route (server decides);
                            // disabled only when this player
                            // cannot be asked about.
                            this.el("button", "b w", [
                                protoGlyph(doc, "eye", 16),
                                this.el("span", null, "Watch")
                            ], {
                                type: "button",
                                disabled: !(
                                    (player.id ||
                                        player.userId) &&
                                    typeof this.ctx
                                        .watchFriend ===
                                        "function" &&
                                    online !== 0),
                                title: online === 0
                                    ? "Offline"
                                    : "Watch this player",
                                on: {
                                    click: () => {
                                        this.closeAll();
                                        this.ctx.watchFriend({
                                            ...player,
                                            id: player.id ||
                                                player.userId,
                                            username: name
                                        });
                                    }
                                }
                            }),
                            this.el("button", "b d w", [
                                protoGlyph(doc, "ban", 16),
                                this.el("span", null, "Block")
                            ], {
                                type: "button",
                                on: {
                                    click: () => {
                                        entry.local =
                                            { blockAsk: true };
                                        this.refresh();
                                    }
                                }
                            })
                        ], {
                            style: {
                                "--m": "14em", "--g": ".6em"
                            }
                        }),
                        this.el("p", "t sm m",
                            "Watch lights up when this " +
                            "player is in a match.")
                    ], { style: { "--g": "1.1em" } })
        ], { style: { "--g": "1.1em" } });
        return {
            body,
            foot: isMe
                ? this.btn("Full profile",
                    () => this.navigate("profile"), "l w")
                : null
        };
    },

    // ---------- A26 challenge-join ----------
    async _fetchChallenge(entry) {
        const id = entry.param?.id;
        if (!id) return {};
        const result = await this._call(
            () => this.clients.challenge.get(id));
        return result && result.ok
            ? { challenge: result.challenge || result }
            : {};
    },
    _scr_challenge_join(entry) {
        const doc = this.doc;
        const challenge = entry.data?.challenge ||
            entry.param || {};
        const entryUnits = challenge.entryFeeUnits || 0;
        const size = challenge.size || 2;
        const category = {
            DUEL: "Duel", BRACKET: `Bracket ${size}`,
            KING: "King of the Table",
            PRACTICE: "Practice challenge"
        }[challenge.category] || challenge.category ||
            "Challenge";
        const creator = challenge.creatorUsername ||
            challenge.creator?.username ||
            challenge.username || "—";
        const short = this._shortfall(entryUnits);
        const incoming = challenge.viewerRole === "INVITEE" &&
            challenge.status === "OPEN";
        const body = this.el("div", "c", [
            this.el("div", "cut on pad r", [
                this.ic("target", 5),
                this.el("div", "c f1", [
                    incoming
                        ? this.el("span", "lb lm",
                            "Incoming challenge")
                        : null,
                    this.el("span", "h", category,
                        { style: { "--z": "2.1em" } }),
                    this.el("span", "t sm m",
                        `Thrown by ${creator}` +
                        (challenge.expiresAt
                            ? ` · ${countdownLabel(
                                challenge.expiresAt)} left`
                            : ""))
                ], { style: { "--g": ".4em" } }),
                protoAvatar(doc,
                    { name: creator, sizeEm: 4.4, online: 1 })
            ], { style: { "--g": "1em" } }),
            this.el("div", "cut pad c", [
                protoKv(doc, "Your stake", money(entryUnits)),
                protoKv(doc, `Pot (${size} players)`,
                    money(entryUnits * size)),
                protoKv(doc,
                    `Platform fee ${platformFeePercentText()}`,
                    money(entryUnits * size -
                        modePrizeUnits(entryUnits, size))),
                protoKv(doc, "Winner gets",
                    money(modePrizeUnits(entryUnits, size))),
                protoKv(doc, "Rules", "Call pocket, 30s clock")
            ], { style: { "--g": "0" } }),
            short
                ? this.el("div", "note",
                    `You have ${money(this.state()
                        .balanceUnits)}. This challenge ` +
                    `needs ${money(short)} more.`)
                : this.el("p", "t sm m",
                    "Your stake is held when you join. " +
                    "It is not returned if you leave " +
                    "the match.")
        ], { style: { "--g": "1.1em" } });
        const foot = short
            ? [
                this.btn(`Add ${money(short)}`,
                    () => this.open("wallet-pop"), "y w"),
                this.btn("Cancel", () => this.back(), "q")
            ]
            : [
                this.btn(incoming
                    ? `Accept for ${money(entryUnits)}`
                    : `Join for ${money(entryUnits)}`,
                    async () => {
                        if (!challenge.id) {
                            this.navigate("challenges");
                            return;
                        }
                        const result = await this._call(() =>
                            this.clients.challenge
                                .join(challenge.id));
                        this.toast(result?.ok
                            ? (incoming
                                ? "Challenge accepted — " +
                                  "your table is on the " +
                                  "Challenges page"
                                : "Challenge joined")
                            : "Could not join that challenge");
                        if (result?.ok) {
                            this.navigate("challenges");
                        }
                    }, "l w"),
                ...(incoming && challenge.canDecline &&
                        challenge.id
                    ? [this.btn("Decline challenge", async () => {
                        const result = await this._call(() =>
                            this.clients.challenge
                                .decline(challenge.id));
                        this.toast(result?.ok
                            ? "Declined — nothing was charged"
                            : "Could not decline that challenge");
                        if (result?.ok) this.back();
                    }, "q")]
                    : []),
                this.btn("Cancel", () => this.back(), "q")
            ];
        return { body, foot };
    },

    // ---------- challenge-create ----------
    // Step353 batch3 (FinalNewChallengeP/L): dedicated
    // who/entry page geometry - 1 WHO (A friend / Anyone)
    // with a real friend picker (friends list + player
    // search, presence from the payload), 2 ENTRY chips.
    // Entry values stay the server tiers 1/5/25/100 USDT;
    // design chips read 1/2/4/8/16 - that delta is NOT
    // adopted (money-tier decision). Recorded Step445B
    // in docs/ENTRY_TIERS_DECISION.md.
    // Step424B: a FREE chip leads the row. Paid entries are
    // refused by the money/compliance gate while money is OFF
    // (COMPLIANCE_NOT_AVAILABLE), so with only paid chips the
    // send could never succeed and the Waiting (CHALLENGE
    // SENT) page was unreachable from here. Free sends the
    // server's PRACTICE category at 0 - no gate, nothing held -
    // and is the default until both money rails are open.
    _scr_challenge_create(entry) {
        const doc = this.doc;
        const target = entry.param &&
            typeof entry.param === "object"
            ? entry.param : null;
        const rails = this.state().moneyRails || {};
        const moneyLive = rails.depositsEnabled === true &&
            rails.payoutsEnabled === true;
        const local = entry.local || {
            type: "Duel", tier: moneyLive ? 1 : 0,
            vis: "Open", ex: "10 min",
            who: "friend",
            friendId: target ? (target.id || target.userId || null) : null,
            friendName: target ? target.username || null : null,
            query: "", searchResults: null, searching: false,
            searchError: false
        };
        entry.local = local;
        const tiers = [
            ["Free", "crestB", 0],
            ["Bronze", "crestB", 1], ["Silver", "crestS", 5],
            ["Gold", "crest", 25], ["Diamond", "crestD", 100]
        ];
        if (!tiers[local.tier]) local.tier = moneyLive ? 1 : 0;
        const stakeUsdt = tiers[local.tier][2];
        const free = stakeUsdt === 0;
        const size = free ? 2
            : local.type === "Bracket 4" ? 4
            : local.type === "Bracket 8" ? 8 : 2;
        const entryUnits = stakeUsdt * 1_000_000;
        const short = free ? null : this._shortfall(entryUnits);
        const f2 = (u) => formatUsdt(u);
        const venues = this.state().venues || [];
        // Step445B: name a venue only when its entry IS
        // this chip's entry (indexing the venue ladder by
        // chip showed Sydney 2 USDT under Silver 5, Lisbon
        // 4 under Gold 25, Tokyo 8 under Diamond 100).
        const matchedVenue = free ? null
            : venues.find((v) =>
                v && v.entryUnits === entryUnits);
        const venueName = free ? "Free practice"
            : matchedVenue?.name ||
                `${tiers[local.tier][0]} tier \u00b7 ` +
                `${stakeUsdt} USDT`;
        const friends = entry.data?.friends || null;
        // Step455B: option selects (who/friend/tier/type)
        // paint in place - was refresh() rebuilding the
        // whole layer on every tap (node replaced P+L,
        // flash; search input node lost). paint() is
        // assigned once the refs below exist; search and
        // data loads still refresh (new data, not a select).
        let paint = () => {};
        const friendRefs = [];
        const friendRow = (friend) => {
            const id = friend.id || friend.userId || null;
            const selected = id && local.friendId === id;
            const online = friend.online === true;
            // Step421B1: presence from the real payload -
            // playing beats online (design third row).
            const presence = friend.playing === true
                ? "Playing a match · can answer after"
                : online ? "In the app now"
                : "Not in the app · gets a notification";
            const radioEl = this.el("span",
                `p3d-nc-radio${selected ? " on" : ""}`,
                selected ? "●" : "○");
            const row = this.el("button",
                `li p3d-nc-friend${selected ? " on" : ""}`, [
                    protoAvatar(doc, {
                        name: friend.username, sizeEm: 3.2,
                        online, avatar: friend.avatar || null,
                        emblem: "crown"
                    }),
                    this.el("span", "f1 c", [
                        this.el("span", "nm",
                            friend.username || "—"),
                        this.el("span", "t sm m", presence)
                    ], { style: { "--g": ".2em" } }),
                    radioEl
                ], {
                    type: "button",
                    attrs: {
                        "aria-pressed": String(Boolean(selected))
                    },
                    on: {
                        click: () => {
                            local.who = "friend";
                            local.friendId = id;
                            local.friendName =
                                friend.username || null;
                            paint();
                        }
                    }
                });
            friendRefs.push({ id, row, radio: radioEl });
            return row;
        };
        const runSearch = async () => {
            const q = String(local.query || "").trim();
            if (!q || local.searching) return;
            local.searching = true;
            this.refresh();
            const result = await this._call(() =>
                this.clients.friends.search(q));
            local.searching = false;
            local.searchError = !(result && result.ok);
            local.searchResults = result && result.ok
                ? (result.players || result.results || [])
                : [];
            this.refresh();
        };
        const whoSeg = protoSeg(doc,
            [["friend", "A friend"], ["anyone", "Anyone"]],
            local.who,
            (v) => {
                local.who = v;
                paint();
            });
        const friendSection = this.el("div", "c", [
                // Step421B1: the real friend list is the
                // picker (design); search is the fallback
                // under it, with honest failure states.
                ...(local.searchResults
                    ? (local.searchResults.length
                        ? local.searchResults.map(friendRow)
                        : [this.el("span", "t sm m",
                            local.searchError
                                ? "Search could not reach the " +
                                  "server. Your friends are " +
                                  "still listed below."
                                : "No players found for " +
                                  "that search.")])
                    : []),
                ...(friends === null
                    ? [this.el("span", "t sm m",
                        "Loading friends…")]
                    : friends.length
                        ? friends.map(friendRow)
                        : [this.el("span", "t sm m",
                            entry.data?.error
                                ? "Friends could not load. " +
                                  "Search for a player below, " +
                                  "or pick Anyone."
                                : "No friends yet. Search " +
                                  "for a player below.")]),
                ...(entry.data?.error
                    ? [this.btn("Retry loading friends",
                        () => this.refresh(), "s")]
                    : []),
                this.el("span", "t sm m p3d-nc-searchlabel",
                    "Or search any player by name or UID:"),
                this.el("div", "r", [
                    this.el("input", "in p3d-nc-search", null, {
                        attrs: {
                            type: "search",
                            placeholder: "Name or UID",
                            "aria-label":
                                "Search players by name or UID",
                            autocomplete: "off",
                            autocapitalize: "characters",
                            autocorrect: "off",
                            spellcheck: "false",
                            maxlength: "48",
                            value: local.query || ""
                        },
                        on: {
                            // Step454C: hex UID uppercases
                            // ALL CAPITAL as typed (caret
                            // kept); Enter searches, like
                            // every other search box.
                            input: (ev) => {
                                const node = ev.target;
                                const next = uppercaseUidTyping(
                                    node?.value || "");
                                if (node && next !== node.value) {
                                    const at =
                                        node.selectionStart;
                                    node.value = next;
                                    try {
                                        node.setSelectionRange(
                                            at, at);
                                    } catch { /* search type */ }
                                }
                                local.query = next;
                            },
                            keydown: (ev) => {
                                if (ev && ev.key === "Enter") {
                                    ev.preventDefault?.();
                                    runSearch();
                                }
                            }
                        }
                    }),
                    this.btn(local.searching
                        ? "Searching…" : "Search",
                        () => runSearch(), "s")
                ], { style: { "--g": ".5em" } }),
            ], { style: { "--g": ".5em" } });
        if (local.who !== "friend" && friendSection.style) {
            friendSection.style.display = "none";
        }
        const whoSection = this.el("div", "c p3d-nc-who",
            [whoSeg, friendSection],
            { style: { "--g": ".5em" } });
        const balText = this.state().balanceText;
        const topbar = this.el("div", "p3d-nc-top", [
            this.el("span", "p3d-nc-brand", [
                this.el("span", null, "8BALL"),
                this.el("span", "p3d-nc-brand-x", "X")]),
            this.el("span", "p3d-nc-bal",
                balText ? `${balText} USDT` : "— USDT"),
            this.el("span", "p3d-nc-bell", "\u{1F514}")
        ]);
        const tierChips = [];
        const venueLine = this.el("span", "t sm m",
            free ? "Free practice · nothing held"
                : matchedVenue ? `${venueName} \u00b7 USDT`
                : venueName);
        const typeSeg = protoSeg(doc,
            ["Duel", "Bracket 4", "Bracket 8",
                "King of the Table"],
            free ? "Duel" : local.type,
            (v) => {
                const wasFree =
                    tiers[local.tier][2] === 0;
                local.type = v;
                if (wasFree && v !== "Duel") local.tier = 1;
                paint();
            });
        const moneyRows = (d) => d.free ? [
            protoKv(doc, "Entry", "Free"),
            protoKv(doc, "Held from you now", "Nothing"),
            protoKv(doc, "Pot", "No pot - free practice")
        ] : [
            protoKv(doc, "Held from you now",
                moneyPrize(d.entryUnits)),
            protoKv(doc, d.size === 2
                ? "Pot, two entries"
                : `Pot (${d.size} players)`,
                moneyPrize(d.entryUnits * d.size)),
            protoKv(doc,
                `Fee, ${platformFeePercentText()}`,
                moneyPrize(d.entryUnits * d.size -
                    modePrizeUnits(d.entryUnits, d.size))),
            protoKv(doc, "Winner gets",
                moneyPrize(modePrizeUnits(
                    d.entryUnits, d.size)))
        ];
        const moneyPanel = this.el("div",
            "cut pad c p3d-nc-money",
            moneyRows({ free, entryUnits, size }),
            { style: { "--g": "0" } });
        const noteEl = this.el("p", "t sm m p3d-nc-note", "");
        const body = this.el("div", "c p3d-nc", [
            topbar,
            this.el("div", "p3d-nc-titlerow", [
                this.el("button", "p3d-nc-back", "\u2039", {
                    type: "button",
                    attrs: { "aria-label": "Back" },
                    on: { click: () => this.back() }
                }),
                this.el("h2", "p3d-nc-title", "New challenge")
            ]),
            whoSection,
            this.el("div", "c p3d-nc-entrywrap", [
                this.el("div", "sg p3d-nc-entry", tiers.map(
                    ([name, icon, stake], i) => {
                        const chip = this.el("button",
                            i === local.tier ? "on" : "", [
                                // Step421B1: design chip =
                                // the number alone; server
                                // tiers stay 1/5/25/100 and
                                // the venue line under the
                                // row names the tier.
                                this.el("span", "c ce", [
                                    this.el("span",
                                        "p3d-nc-stake",
                                        stake === 0 ? "FREE"
                                            : String(stake))
                                ], { style: { "--g": ".15em" } })
                            ], {
                                type: "button",
                                attrs: {
                                    "aria-label": stake === 0
                                        ? "Free entry, nothing held"
                                        : `${name} entry ${stake} USDT`,
                                    "aria-pressed":
                                        String(i === local.tier)
                                },
                                on: {
                                    click: () => {
                                        local.tier = i;
                                        paint();
                                    }
                                }
                            });
                        tierChips.push(chip);
                        return chip;
                    })),
                venueLine
            ], { style: { "--g": ".5em" } }),
            this.el("div", "c p3d-nc-type", [typeSeg],
                { style: { "--g": ".5em" } }),
            moneyPanel,
            noteEl
        ], { style: { "--g": "1.1em" } });
        const derive = () => {
            const stake = tiers[local.tier][2];
            const isFree = stake === 0;
            const sz = isFree ? 2
                : local.type === "Bracket 4" ? 4
                : local.type === "Bracket 8" ? 8 : 2;
            const units = stake * 1_000_000;
            const mv = isFree ? null
                : venues.find((v) =>
                    v && v.entryUnits === units);
            return { stake, free: isFree, size: sz,
                entryUnits: units,
                short: isFree ? null
                    : this._shortfall(units),
                matchedVenue: mv,
                venueName: isFree ? "Free practice"
                    : mv?.name ||
                        `${tiers[local.tier][0]} tier \u00b7 ` +
                        `${stake} USDT`,
                needFriend: local.who === "friend" &&
                    !local.friendId };
        };
        const mainBtn = this.btn("", async () => {
                    const d = derive();
                    if (d.short) {
                        this.open("wallet-pop");
                        return;
                    }
                    if (d.needFriend) return;
                    const category = d.free ? "PRACTICE"
                        : local.type === "Duel" ? "DUEL"
                            : local.type ===
                                "King of the Table"
                                ? "KING" : "BRACKET";
                    const result = await this._call(() =>
                        this.clients.challenge.create({
                            category,
                            entryFeeUnits: d.entryUnits,
                            size: category === "BRACKET"
                                ? d.size : null,
                            invitedUserId:
                                local.who === "friend"
                                    ? local.friendId : null
                        }));
                    this.toast(result?.ok
                        ? "Challenge sent — waiting for an answer"
                        : result?.reason ===
                            "COMPLIANCE_NOT_AVAILABLE"
                            ? "Paid challenges are not open " +
                                "yet - pick FREE to send"
                            : "Could not post that challenge");
                    if (result?.ok) {
                        // Step421P0: sent -> dedicated
                        // Waiting page with the server
                        // challenge; board only as fallback
                        // (no challenge payload / started).
                        if (result.challenge &&
                                !result.started) {
                            this.navigate("challenge-sent", {
                                challenge: result.challenge,
                                inviteeName:
                                    local.who === "friend"
                                        ? local.friendName
                                        : null
                            });
                        } else {
                            this.navigate("challenges");
                        }
                    }
                }, "l w");
        const cancelBtn = this.btn("Cancel",
            () => this.back(), "q");
        const foot = [mainBtn, cancelBtn];
        // Step455B paint: same nodes, only state text /
        // classes / visibility follow the selection.
        paint = () => {
            const d = derive();
            whoSeg._set?.(local.who);
            if (friendSection.style) {
                friendSection.style.display =
                    local.who === "friend" ? "" : "none";
            }
            for (const ref of friendRefs) {
                const sel = Boolean(ref.id) &&
                    local.friendId === ref.id;
                ref.row.className =
                    `li p3d-nc-friend${sel ? " on" : ""}`;
                ref.row.setAttribute?.("aria-pressed",
                    String(sel));
                ref.radio.className =
                    `p3d-nc-radio${sel ? " on" : ""}`;
                ref.radio.textContent = sel ? "●" : "○";
            }
            tierChips.forEach((chip, i) => {
                chip.className = i === local.tier ? "on" : "";
                chip.setAttribute?.("aria-pressed",
                    String(i === local.tier));
            });
            venueLine.textContent = d.free
                ? "Free practice · nothing held"
                : d.matchedVenue
                    ? `${d.venueName} \u00b7 USDT`
                    : d.venueName;
            typeSeg._set?.(d.free ? "Duel" : local.type);
            if (typeof moneyPanel.replaceChildren ===
                    "function") {
                moneyPanel.replaceChildren(
                    ...moneyRows(d));
            }
            noteEl.textContent =
                (d.needFriend
                    ? "Pick a friend above to send. "
                    : "") +
                (d.free
                    ? "Free practice: nothing is held and " +
                        "no pot is paid. Not accepted in " +
                        "10 minutes? It simply expires."
                    : "Not accepted in 10 minutes? The whole " +
                        "entry comes back to you.");
            if (d.short) {
                mainBtn.className = "b y w";
                mainBtn.textContent =
                    `Add ${money(d.short)}`;
                mainBtn.disabled = false;
                mainBtn.removeAttribute?.("aria-disabled");
                if (cancelBtn.style) {
                    cancelBtn.style.display = "none";
                }
            } else {
                // Step421B1: CTA names the real hold.
                mainBtn.className = "b l w";
                mainBtn.textContent = d.free
                    ? "SEND · FREE"
                    : `SEND · HOLD ${d.stake} USDT`;
                mainBtn.disabled = d.needFriend;
                if (d.needFriend) {
                    mainBtn.setAttribute?.(
                        "aria-disabled", "true");
                } else {
                    mainBtn.removeAttribute?.(
                        "aria-disabled");
                }
                if (cancelBtn.style) {
                    cancelBtn.style.display = "";
                }
            }
        };
        paint();
        return { body, foot };
    },

    // ---------- A27 gift (off: coins hidden) ----------
    _scr_gift() {
        const doc = this.doc;
        return {
            body: protoEmpty(doc, this.icons, "gift",
                "Gifts are off",
                "Gifting is not open in this build. " +
                "Nothing can be sent."),
            foot: this.btn("Done", () => this.back(), "l w")
        };
    }
};

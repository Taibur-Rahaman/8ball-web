// ============================================================
// PROTO POPUPS (Wave 26 Group 1, 2026-12-17)
// ============================================================
// Every Part A open-state from Claude's prototype
// (8BallX-prototype-claude-2026-12-17.html): profile-pop,
// shop + cue-detail, deposit-soon, wallet-pop, buy-coins,
// mail-drawer, settings-pop, menu (NavDrawer), league-pop,
// play-setup, venue, special, practice, season-pop, event,
// promo, timed, friends-pop, collect, invite-pop, player,
// challenge-join, challenge-create, gift, copy-uid toast,
// formats states. A20 chat is ChatDrawer (Group 3).
//
// Markup/classes mirror the prototype def() screens under
// .px (protoTheme.js). Data is real: server clients below,
// LobbyView state via ctx.getState(). Where no backend
// exists (coin packs, hourly/win-box timers, cue stats)
// the control is disabled/dash and says so -
// no demo figures, no fake purchases. Deposits/payouts stay
// OFF unless the server money rails say otherwise; demo
// top-up is labelled DEMO and only when the rail is on.

import { ensureProtoTheme, watchProtoFit }
    from "./protoTheme.js";
import { createProtoLayer } from "./overlayPrimitive.js";
import {
    ensureProtoExtraCss, protoEl, protoIcon, protoGlyph,
    protoAvatar, protoTag, protoDemoTag, protoSection,
    protoKv, protoStat, protoMeter, protoEmpty, protoSeg,
    protoTabs, protoSwitch, protoSwitchRow, protoButton,
    dash, countdownLabel, leagueRowsAround,
    rewardCollectState
} from "./HomeView.js";
import { formatUsdt } from "../../shared/money.js";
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
import { slotUrl } from "./branding.js";

const money = (units) => Number.isSafeInteger(units)
    ? formatUsdt(units, { group: true }) : "—";
const num = (v) => Number.isFinite(v)
    ? v.toLocaleString("en-US") : "—";

export const PROTO_POPUP_SCREENS = Object.freeze([
    "profile-pop", "shop", "cue-detail", "deposit-soon",
    "wallet-pop", "buy-coins", "mail-drawer", "settings-pop",
    "menu", "league-pop", "play-setup", "venue", "special",
    "practice", "season-pop", "event", "promo", "timed",
    "friends-pop", "collect", "invite-pop", "player",
    "challenge-join", "challenge-create", "gift"
]);

const TITLES = Object.freeze({
    "profile-pop": "Profile", "shop": "Shop",
    "deposit-soon": "Deposits are off",
    "wallet-pop": "Wallet", "buy-coins": "Buy coins",
    "mail-drawer": "Notifications",
    "settings-pop": "Settings", "menu": "Menu",
    "league-pop": "Weekly league",
    "play-setup": "Pick your table", "special": "Play special",
    "practice": "Practice", "season-pop": "Season pass",
    "event": "Event", "promo": "Club clash",
    "friends-pop": "Friends", "collect": "Daily spin",
    "invite-pop": "Invite and earn", "player": "Player",
    "challenge-join": "Join challenge",
    "challenge-create": "Throw a challenge",
    "gift": "Gift coins"
});
const WIDTHS = Object.freeze({
    "profile-pop": 48, "shop": 66, "cue-detail": 54,
    "deposit-soon": 44, "wallet-pop": 48, "buy-coins": 54,
    "settings-pop": 44, "league-pop": 54, "play-setup": 70,
    "venue": 48, "special": 58, "practice": 48,
    "season-pop": 72, "event": 50, "promo": 44, "timed": 42,
    "friends-pop": 52, "collect": 46, "invite-pop": 48,
    "player": 42, "challenge-join": 44,
    "challenge-create": 54, "gift": 42
});
const COIN_PACKS = Object.freeze([
    [2500, 1, ""], [6000, 2, ""], [15000, 4, "Popular"],
    [40000, 8, "Best value"]
]);

export default class ProtoPopups {

    /**
     * @param {object} ctx
     * @param {Document} ctx.document
     * @param {Record<string,string>} ctx.icons NAV_ICONS
     * @param {() => object} ctx.getState LobbyView state
     * @param {(id:string)=>void} ctx.navigate real nav ids
     * @param {(index:number,size:number)=>boolean} ctx.playVenue
     * @param {(levelId:string)=>void} ctx.practice
     * @param {()=>void} ctx.practiceQueue
     * @param {()=>Promise<any>} ctx.collectDaily
     * @param {(text:string,msg:string)=>void} ctx.copyText
     * @param {()=>void} ctx.logout
     * @param {()=>void} ctx.openMenu NavDrawer
     * @param {()=>void} ctx.refreshHome balances/badges
     * @param {object} [ctx.clients] test overrides
     */
    constructor(ctx = {}) {
        this.ctx = ctx;
        this.doc = ctx.document ||
            (typeof document !== "undefined" ? document : null);
        this.icons = ctx.icons || {};
        this.clients = {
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
            preferences: PreferencesClient,
            ...(ctx.clients || {})
        };
        this.stack = [];
        this.element = null;
        this._toastTimer = null;
        this._local = {
            pack: 1, topAmt: 10, giftDone: 0, spun: 0,
            notifyDeposit: false, remindHourly: true
        };
        if (!this.doc) return;
        ensureProtoTheme();
        ensureProtoExtraCss(this.doc);
        this.element = protoEl(this.doc, "div",
            "px px-popups");
        this.element.style.position = "absolute";
        this.element.style.inset = "0";
        this.element.style.pointerEvents = "none";
        if (typeof window !== "undefined") {
            watchProtoFit(this.element);
        }
        // Prototype: Escape closes the top layer.
        if (this.doc &&
            typeof this.doc.addEventListener === "function") {
            this.doc.addEventListener("keydown", (event) => {
                if (event && event.key === "Escape" &&
                    this.stack.length) {
                    this.back();
                }
            });
        }
    }

    mount(parent) {
        if (parent && this.element) {
            parent.appendChild(this.element);
        }
        return this.element;
    }

    state() {
        try {
            return (this.ctx.getState &&
                this.ctx.getState()) || {};
        } catch {
            return {};
        }
    }

    el(tag, cls, kids, opts) {
        return protoEl(this.doc, tag, cls, kids, opts);
    }

    ic(name, size) {
        return protoIcon(this.doc, this.icons, name, size);
    }

    /** Design image via branding slot (admin-overridable). */
    img(slot, style = {}) {
        const node = this.el("img", null, null, {
            attrs: { src: slotUrl(slot) || "", alt: "",
                "aria-hidden": "true" },
            style
        });
        node.setAttribute?.("data-brand-slot", slot);
        node.onerror = () => { node.style.display = "none"; };
        return node;
    }

    btn(label, onClick, tone = "", opts = {}) {
        return protoButton(this.doc, label, onClick, tone, opts);
    }

    /** Prototype toast (.tst), inside the .px root. */
    toast(message, icon = null) {
        if (!this.element) return;
        if (this._toastEl) this._toastEl.remove?.();
        const toast = this.el("div", "tst cut", [
            icon ? this.ic(icon, 2.4)
                : this.el("span", "lm",
                    [protoGlyph(this.doc, "ok", 18, 3)]),
            this.el("span", null, String(message))
        ], { attrs: { role: "status" } });
        toast.style.pointerEvents = "none";
        this.element.appendChild(toast);
        this._toastEl = toast;
        clearTimeout(this._toastTimer);
        this._toastTimer = setTimeout(() => toast.remove?.(),
            2400);
        if (this._toastTimer &&
            typeof this._toastTimer.unref === "function") {
            this._toastTimer.unref();
        }
    }

    isOpen(id) {
        return this.stack.some((entry) => entry.id === id);
    }

    top() {
        return this.stack[this.stack.length - 1] || null;
    }

    /**
     * Open a Part A screen. replace=true swaps the top layer
     * (prototype data-rep). Returns the layer element or null.
     */
    open(id, param = null, { replace = false } = {}) {
        if (!this.element) return null;
        if (id === "menu") {
            if (this.ctx.openMenu) this.ctx.openMenu();
            return null;
        }
        if (id === "chat") {
            if (this.ctx.navigate) this.ctx.navigate("chat");
            return null;
        }
        if (id === "copy-uid") {
            const uid = this.state().identity?.uid;
            if (uid && this.ctx.copyText) {
                this.ctx.copyText(String(uid), "UID copied");
            }
            this.toast(uid ? "UID copied" : "UID is still loading");
            return null;
        }
        if (!PROTO_POPUP_SCREENS.includes(id)) return null;
        if (replace && this.stack.length) this.back();
        const entry = { id, param, layer: null };
        entry.layer = this._layer(entry);
        entry.layer.style.pointerEvents = "auto";
        this.stack.push(entry);
        this.element.appendChild(entry.layer);
        if (entry.closeButton &&
            typeof entry.closeButton.focus === "function") {
            try { entry.closeButton.focus(); } catch { /* noop */ }
        }
        this._load(entry);
        return entry.layer;
    }

    back() {
        const entry = this.stack.pop();
        if (entry && entry.layer) entry.layer.remove?.();
        return entry ? entry.id : null;
    }

    closeAll() {
        while (this.stack.length) this.back();
    }

    /** Re-render the top screen in place (prototype refresh). */
    refresh() {
        const entry = this.top();
        if (!entry) return;
        const old = entry.layer;
        entry.layer = this._layer(entry);
        entry.layer.style.pointerEvents = "auto";
        if (old && old.parentNode &&
            typeof old.parentNode.replaceChild === "function") {
            old.parentNode.replaceChild(entry.layer, old);
        } else if (this.element) {
            old?.remove?.();
            this.element.appendChild(entry.layer);
        }
        this._load(entry);
    }

    navigate(id) {
        this.closeAll();
        if (this.ctx.navigate) this.ctx.navigate(id);
    }

    _title(entry) {
        if (entry.id === "cue-detail") {
            return entry.param?.name || "Cue detail";
        }
        if (entry.id === "venue") {
            const venue = this._venue(entry.param);
            return venue ? venue.name : "Venue";
        }
        if (entry.id === "timed") {
            return entry.param ? "Win box" : "Hourly bonus";
        }
        if (entry.id === "promo") {
            return entry.param ? "Your cue" : "Club clash";
        }
        if (entry.id === "event") {
            return entry.data?.tournament?.name || "Event";
        }
        return TITLES[entry.id] || entry.id;
    }

    _layer(entry) {
        const doc = this.doc;
        const drawer = entry.id === "mail-drawer";
        const layer = createProtoLayer(doc, {
            kind: drawer ? "dr" : "ov",
            side: "R",
            label: this._title(entry)
        });
        layer.className += " px-layer";
        if (!layer.dataset) layer.dataset = {};
        layer.dataset.go = entry.id;
        layer.setAttribute?.("data-go", entry.id);
        layer.addEventListener?.("click", (event) => {
            if (event && event.target === layer) this.back();
        });
        entry.closeButton = this.el("button", "x",
            [protoGlyph(doc, "x")], {
                type: "button", ariaLabel: "Close",
                dataset: { back: "" },
                on: { click: () => this.back() }
            });
        const head = this.el("header", "dh", [
            this.el("h2", "h", this._title(entry)),
            this.state().demo ? protoDemoTag(doc) : null,
            entry.closeButton
        ]);
        const screen = this._screen(entry);
        const body = drawer
            ? screen.body
            : this.el("div", "db", [screen.body]);
        const foot = screen.foot
            ? this.el("div", "df", [screen.foot]) : null;
        const panel = drawer
            ? this.el("aside", "drw", [head, body, foot], {
                style: { "--w": "38em" },
                attrs: {
                    role: "dialog", "aria-modal": "true",
                    "aria-label": this._title(entry)
                }
            })
            : this.el("section", "dlg cut", [head, body, foot], {
                style: {
                    "--w": `${WIDTHS[entry.id] || 46}em`
                },
                attrs: {
                    role: "dialog", "aria-modal": "true",
                    "aria-label": this._title(entry)
                }
            });
        layer.appendChild(panel);
        entry.bodyEl = body;
        return layer;
    }

    _venue(index) {
        const venues = this.state().venues || [];
        const i = Number.isInteger(index) ? index
            : (this.state().venueIndex || 0);
        return venues[i] || venues[0] || null;
    }

    _venueIndex(index) {
        const venues = this.state().venues || [];
        return Number.isInteger(index) &&
            index >= 0 && index < venues.length
            ? index : (this.state().venueIndex || 0);
    }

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
    }

    _shortfall(entryUnits) {
        const balance = this.state().balanceUnits;
        if (!Number.isSafeInteger(balance)) return null;
        return Math.max(0, entryUnits - balance);
    }

    _screen(entry) {
        const method = "_scr_" + entry.id.replace(/-/g, "_");
        if (typeof this[method] === "function") {
            return this[method](entry);
        }
        return {
            body: protoEmpty(this.doc, this.icons, "lock",
                "Not available", "This screen is not wired yet.")
        };
    }

    /** Async data per screen; re-renders top when it lands. */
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
            "collect": () => this._fetchRewards()
        };
        const loader = loaders[entry.id];
        if (!loader) return;
        try {
            entry.data = await loader();
        } catch {
            entry.data = { error: true };
        }
        if (this.top() === entry) {
            const old = entry.layer;
            entry.layer = this._layer(entry);
            entry.layer.style.pointerEvents = "auto";
            if (old && old.parentNode &&
                typeof old.parentNode.replaceChild ===
                    "function") {
                old.parentNode.replaceChild(entry.layer, old);
            } else if (this.element) {
                old?.remove?.();
                this.element.appendChild(entry.layer);
            }
        }
    }

    async _call(fn) {
        try {
            return await fn();
        } catch {
            return { ok: false, reason: "NETWORK" };
        }
    }

    // ---------- A1 profile-pop ----------
    async _fetchProfile() {
        const result = await this._call(
            () => this.clients.profile.getMyProfile());
        return result && result.ok
            ? { profile: result.profile || result }
            : { error: true };
    }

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
                            `UID ${idn.uid || prof.id || "—"}`),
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
                        this.el("span", "h", String(badge),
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
    }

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
            boards: rewards && rewards.ok &&
                Array.isArray(rewards.boards)
                ? rewards.boards : null,
            coins: rewards && rewards.ok
                ? (rewards.coins ?? rewards.me?.coins ?? null)
                : null
        };
    }

    _cueCard(skin) {
        const doc = this.doc;
        return this.el("button",
            "cut pad c" + (skin.equipped ? " on" : ""), [
                this.el("span", "px-cue"),
                this.el("span", "r sb", [
                    this.el("span", "h", skin.name || skin.id,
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
    }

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
        const coinsPane = this.el("div", "pn", [
            this.el("p", "t m",
                "Coins buy cues, skins and gifts. Coin packs " +
                "are not on sale yet — earn coins from daily " +
                "rewards."),
            this.el("div", "gd2", COIN_PACKS.map(
                ([coins, usdt, tag], i) =>
                    this.el("button", "cut pad c ce", [
                        tag ? protoTag(doc, tag, "l")
                            : this.el("span", null, null,
                                { style: { height: "1.7em" } }),
                        this.ic("chip", 5),
                        this.el("span", "h", num(coins),
                            { style: { "--z": "2.2em" } }),
                        this.el("span", "lb", "coins"),
                        this.el("span", "am u", [
                            this.ic("coin", 1.8),
                            this.el("span", null, String(usdt))
                        ], { style: { "--z": "1.7em" } })
                    ], {
                        type: "button",
                        style: { "--g": ".6em", width: "100%" },
                        dataset: { go: "buy-coins" },
                        on: {
                            click: () =>
                                this.open("buy-coins", i)
                        }
                    })),
                { style: { "--m": "11em" } })
        ]);
        const skinsPane = this.el("div", "pn", [
            data.boards && data.boards.length
                ? this.el("div", "gd2",
                    data.boards.map((board) =>
                        this.el("div", "cut pad c ce", [
                            this.ic("shield", 5),
                            this.el("span", "h",
                                board.name || board.id,
                                { style: { "--z": "1.5em" } }),
                            board.owned
                                ? protoTag(doc, "Owned", "l")
                                : this.el("span", "am u", [
                                    this.ic("coin", 1.8),
                                    this.el("span", null,
                                        money(board.priceUnits))
                                ]),
                            board.owned ? null
                                : this.btn("Buy", async () => {
                                    const result =
                                        await this._call(() =>
                                            this.clients.rewards
                                                .purchaseBoard(
                                                    board.id));
                                    this.toast(result?.ok
                                        ? "Board bought"
                                        : "Could not buy " +
                                            "that board");
                                    if (result?.ok) {
                                        this.refresh();
                                        this.ctx.refreshHome?.();
                                    }
                                }, "s w")
                        ], { style: { "--g": ".6em" } })),
                    { style: { "--m": "13em" } })
                : protoEmpty(doc, this.icons, "shield",
                    "No board skins",
                    "Board designs will show here when " +
                    "the server lists them.")
        ]);
        // Step 213: no coins tab/packs in UI (dormant data).
        coinsPane.style.display = "none";
        const { tabsEl } = protoTabs(doc,
            ["Cues", "Skins"],
            [cuesPane, skinsPane], 0);
        const body = this.el("div", "c",
            [tabsEl, cuesPane, skinsPane],
            { style: { "--g": "1.1em" } });
        return {
            body,
            foot: this.btn("Open full shop",
                () => this.navigate("shop"), "l w")
        };
    }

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
                        "#1d2a14,#0B0E0A 75%)",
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
    }

    // ---------- A4 deposit-soon ----------
    _scr_deposit_soon() {
        const doc = this.doc;
        const state = this.state();
        const body = this.el("div", "c", [
            this.el("div", "r", [
                this.ic("lock", 7),
                this.el("div", "c f1", [
                    this.el("span", "h",
                        "Real deposits open soon",
                        { style: { "--z": "2.2em" } }),
                    this.el("span", "t m",
                        "The button stays visible but locked. " +
                        "Tapping it explains why and points " +
                        "to the demo top-up.")
                ], { style: { "--g": ".6em" } })
            ], { style: { "--g": "1.4em" } }),
            protoSection(doc, "Button states"),
            this.el("div", "gd2", [
                ["Off (now)", this.el("button", "b s off", [
                    protoGlyph(doc, "lock", 13, 2.4),
                    this.el("span", null, "Deposit soon")
                ], { type: "button" })],
                ["On", this.btn("Deposit", null, "s l",
                    { disabled: true })],
                ["Pressed", this.el("button", "b s l",
                    "Deposit", {
                        type: "button", disabled: true,
                        style: {
                            transform: "translateY(1px)",
                            filter: "brightness(.88)"
                        }
                    })]
            ].map(([label, button]) =>
                this.el("div", "c ce cut pad", [
                    this.el("span", "lb", label), button
                ], { style: { "--g": ".7em" } })),
                { style: { "--m": "12em", "--g": ".8em" } }),
            protoSwitchRow(doc,
                "Tell me when deposits open",
                "One notification, no marketing",
                protoSwitch(doc, this._local.notifyDeposit,
                    "Notify me when deposits open",
                    (on) => {
                        this._local.notifyDeposit = on;
                        this.toast(on
                            ? "We will tell you when " +
                                "deposits open"
                            : "Deposit notice off");
                    }))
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
    }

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
                        "Deposits are on. Open the wallet " +
                        "page for your deposit address."),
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
                                "USDT on TRC-20. Your " +
                                "address will show here.")
                        ], { style: { "--g": ".4em" } })
                    ], { style: { "--g": "1.2em" } }),
                    protoSeg(doc,
                        [["trc", "TRC-20", true]], ""),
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
            "Deposit" + (rails.depositsEnabled ? "" : " Soon"),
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
    }

    // ---------- A6 buy-coins ----------
    _scr_buy_coins(entry) {
        const doc = this.doc;
        if (Number.isInteger(entry.param)) {
            this._local.pack = entry.param;
        }
        const [coins, usdt] = COIN_PACKS[this._local.pack];
        const balance = this.state().balanceUnits;
        const enough = Number.isSafeInteger(balance) &&
            balance >= usdt * 1_000_000;
        const body = this.el("div", "c", [
            this.el("div", "gd2", COIN_PACKS.map(
                ([c, u, tag], i) =>
                    this.el("button",
                        "cut pad c ce" +
                        (i === this._local.pack ? " on" : ""), [
                            tag ? protoTag(doc, tag, "l")
                                : this.el("span", null, null, {
                                    style: { height: "1.7em" }
                                }),
                            this.ic("chip", 5),
                            this.el("span", "h", num(c),
                                { style: { "--z": "2.2em" } }),
                            this.el("span", "lb", "coins"),
                            this.el("span", "am u", [
                                this.ic("coin", 1.8),
                                this.el("span", null, String(u))
                            ], { style: { "--z": "1.7em" } })
                        ], {
                            type: "button",
                            style: {
                                "--g": ".6em", width: "100%"
                            },
                            on: {
                                click: () => {
                                    this._local.pack = i;
                                    entry.param = null;
                                    this.refresh();
                                }
                            }
                        })),
                { style: { "--m": "10.5em" } }),
            this.el("div", "cut pad c", [
                protoKv(doc, "You pay", `${usdt} USDT`),
                protoKv(doc, "USDT after purchase",
                    Number.isSafeInteger(balance)
                        ? (enough
                            ? money(balance - usdt * 1_000_000)
                            : "Not enough USDT")
                        : "—")
            ], { style: { "--g": "0" } }),
            this.el("div", "note",
                "Coin packs are not on sale yet. Nothing " +
                "will be charged — earn coins from the " +
                "daily spin and rewards.")
        ], { style: { "--g": "1.1em" } });
        const foot = [
            this.btn(`Pay ${usdt} USDT`, null, "l w",
                { disabled: true,
                    title: "Coin packs are not on sale yet" }),
            this.btn("Earn coins",
                () => this.open("collect", null,
                    { replace: true }), "y")
        ];
        return { body, foot };
    }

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
    }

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
    }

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
                list.length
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
            entry.data ? null
                : this.el("p", "t m", "Loading mail…"),
            ...panes
        ], { style: { paddingTop: "0" } });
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
            }, "q"),
            this.btn("Open mail",
                () => this.navigate("notifications"), "l w")
        ];
        return { body, foot };
    }

    // ---------- A8 settings-pop ----------
    async _fetchPrefs() {
        const result = await this._call(
            () => this.clients.preferences.get());
        return result && result.ok
            ? { preferences: result.preferences || {} }
            : { preferences: {} };
    }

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
                () => this.navigate("settings"), "q")
        ];
        return { body, foot };
    }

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
    }

    // ---------- A11 play-setup / A12 formats / A13 venue ----------
    _scr_play_setup(entry) {
        const doc = this.doc;
        const state = this.state();
        const venues = state.venues || [];
        const selected = this._venueIndex(
            entry.local?.venue ?? state.venueIndex);
        const size = entry.local?.size || state.formatSize || 2;
        entry.local = { venue: selected, size };
        const venue = venues[selected] || {};
        const short = this._shortfall(venue.entryUnits || 0);
        const formatWords = {
            2: "2X: 1 on 1, 2 players.",
            4: "4X: Knockout, 4 players, winner takes the pot.",
            8: "8X: Knockout, 8 players, winner takes the pot.",
            16: "16X: Knockout, 16 players, winner takes " +
                "the pot."
        };
        // Step214 flow order (Sir): mode -> player count
        // -> venue/table. Player count is step 1 at the
        // top; the Final Choose-a-table card below it.
        const playersStep = this.el("div", "c", [
            this.el("span", "lb", "1 · Players"),
            protoSeg(doc,
                [[2, "2X"], [4, "4X"], [8, "8X"], [16, "16X"]],
                size,
                (v) => {
                    entry.local.size = +v;
                    this.refresh();
                }),
            this.el("span", "t sm m",
                `${formatWords[size]} Call pocket, ` +
                "30 second shot clock.")
        ], { style: { "--g": ".5em" } });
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
        const step = (delta) => () => {
            const n = venues.length || 1;
            entry.local.venue =
                (selected + delta + n) % n;
            this.refresh();
        };
        const navBtn = (label, delta) => this.el(
            "button", "b q", label, {
                type: "button",
                style: { minHeight: "44px", minWidth: "44px" },
                ariaLabel: delta < 0
                    ? "Previous table" : "Next table",
                on: { click: step(delta) }
            });
        const activity = venue.activity &&
            venue.activity[size];
        const statBox = (label, value) =>
            this.el("div", "cut pad c f1", [
                this.el("span", "lb", label),
                this.el("span", "h", value,
                    { style: { "--z": "1.9em" } })
            ], { style: { "--g": ".2em" } });
        const prize = modePrizeUnits(
            venue.entryUnits || 0, size);
        const card = this.el("div", "cut on c", [
            this.el("div", null, [
                VENUE_SLOT[venue.id]
                    ? this.img(VENUE_SLOT[venue.id], {
                        width: "100%", height: "17em",
                        objectFit: "cover", display: "block"
                    })
                    : null,
                this.el("div", "c", [
                    this.el("span", "h",
                        (venue.short || venue.name || "—")
                            .toUpperCase(),
                        { style: { "--z": "3.2em" } }),
                    this.el("span", "t m",
                        `${venue.name || ""}` +
                        (venue.subtitle
                            ? ` · ${venue.subtitle}` : "")),
                    this.el("span", "lb",
                        `Table ${selected + 1} of ` +
                        `${venues.length || 16}`)
                ], {
                    style: {
                        "--g": ".3em", padding: "1em"
                    }
                })
            ])
        ], { style: { overflow: "hidden" } });
        const progress = this.el("div", null, [
            this.el("div", null, null, {
                style: {
                    height: "100%",
                    width: `${venues.length
                        ? ((selected + 1) /
                            venues.length) * 100 : 0}%`,
                    background: "#C6FF5A",
                    borderRadius: "999px"
                }
            })
        ], {
            style: {
                flex: "1", height: ".5em",
                background: "#283528",
                borderRadius: "999px", overflow: "hidden"
            },
            attrs: { "aria-hidden": "true" }
        });
        const body = this.el("div", "c", [
            playersStep,
            this.el("div", "r", [
                protoTag(doc,
                    size > 2 ? "Knockout" : "1 on 1", "l"),
                this.el("span", "lb", "2 · Venue / table"),
                this.el("span", "t sm m f1",
                    "Mode picked. Now choose your table; " +
                    "entry doubles each one.")
            ], { style: { "--g": ".8em" } }),
            card,
            this.el("div", "r", [
                navBtn("‹", -1), progress, navBtn("›", 1)
            ], { style: { "--g": "1em" } }),
            this.el("div", "cut pad c", [
                this.el("div", "r sb", [
                    this.el("span", "c", [
                        this.el("span", "lb", "Entry"),
                        this.el("span", "h",
                            money(venue.entryUnits),
                            { style: { "--z": "2.4em" } })
                    ], { style: { "--g": ".2em" } }),
                    this.el("span", "c", [
                        this.el("span", "lb", "Winner gets"),
                        this.el("span", "h", money(prize),
                            { style: { "--z": "2.4em" } }),
                        this.el("span", "t sm m",
                            `after the ` +
                            `${platformFeePercentText()} fee`)
                    ], { style: { "--g": ".2em" } })
                ]),
                this.el("div", "r", [
                    statBox("Playing", activity &&
                        Number.isFinite(activity.playing)
                        ? String(activity.playing) : "—"),
                    statBox("Waiting", activity &&
                        Number.isFinite(activity.waiting)
                        ? String(activity.waiting) : "—"),
                    statBox("Shot", "30 s")
                ], { style: { "--g": ".6em" } }),
                this.el("span", "t sm m",
                    "Every cue plays the same. Cues " +
                    "only change the look.")
            ], { style: { "--g": "1em" } }),
            short
                ? this.el("div", "note",
                    `Your balance is ${money(short)} ` +
                    "short for this table.")
                : null,
            state.playAgain
                ? this.btn(
                    `Play again: ${state.playAgain.table}`,
                    () => {
                        this.closeAll();
                        this.ctx.playAgain?.();
                    }, "q w")
                : null
        ], { style: { "--g": "1em" } });
        const foot = short
            ? this.btn(
                state.depositReady || state.demo
                    ? `Add ${money(short)}`
                    : "Locked · deposit soon",
                () => this.open("wallet-pop"), "y w")
            : this.btn(
                `${size > 2 ? "Join knockout"
                    : "Find opponent"}, entry ` +
                `${venue.entryText || "—"} USDT`,
                () => {
                    const started = this.ctx.playVenue &&
                        this.ctx.playVenue(selected, size);
                    if (started !== false) this.closeAll();
                }, "l w xl");
        return { body, foot };
    }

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
                        this.el("span", "dot on"),
                        this.el("span", null,
                            Number.isFinite(venue.online)
                                ? `${venue.online} playing`
                                : "— playing")
                    ], { style: { "--g": ".4em" } })
                ], { style: { "--g": ".6em" } }),
                this.el("span", "t m", venue.subtitle || "")
            ], {
                style: {
                    "--g": ".5em",
                    "--f": "radial-gradient(circle at 50% 40%," +
                        "#1f2e15,#0B0E0A 75%)"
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
    }

    // ---------- A14 special ----------
    async _fetchSpecial() {
        const [tournaments, challenges] = await Promise.all([
            this._call(() => this.clients.tournament.list()),
            this._call(() => this.clients.challenge.list())
        ]);
        return {
            tournament: tournaments?.tournaments?.[0] || null,
            challengeCount: Array.isArray(
                challenges?.challenges)
                ? challenges.challenges.length : null
        };
    }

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
        const body = this.el("div", "c", [
            this.el("div", "two", [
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
                card("target", "Challenges",
                    "Duel, Bracket or King of the Table. " +
                    "Set the stake, call them out.",
                    [this.el("span", "r sb", [
                        this.el("span", "c", [
                            this.el("span", "lb", "Open now"),
                            this.el("span", "nm",
                                data.challengeCount === null ||
                                data.challengeCount === undefined
                                    ? "— challenges"
                                    : `${data.challengeCount} ` +
                                        "challenges")
                        ], { style: { "--g": ".3em" } }),
                        protoTag(doc, "Live", "v")
                    ])],
                    () => this.navigate("challenges"))
            ]),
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
    }

    // ---------- A15 practice ----------
    // Final Practice design: robot hero, level rows with
    // radio. Standing: opponent is a labelled MODEL, never
    // human, never in money matches.
    _scr_practice(entry) {
        const doc = this.doc;
        const levelId = entry.local?.level ||
            PRACTICE_LEVELS[1]?.id || PRACTICE_LEVELS[0]?.id;
        entry.local = { level: levelId };
        const subs = {
            MODEL_EASY: "Misses often, leaves you easy shots",
            MODEL_MEDIUM: "Plays the obvious ball well",
            MODEL_HARD: "Plans two shots ahead, rarely misses"
        };
        const hero = this.el("div", "cut on pad r", [
            this.el("div", "c f1", [
                this.el("span", "lb", "Practice"),
                this.el("span", "h", "VS THE MODEL",
                    { style: { "--z": "3em" } }),
                protoTag(doc, "Free · Unranked", "l"),
                this.el("span", "t",
                    "30 s per shot"),
                this.el("span", "t sm m",
                    "No USDT in, none out, no rating " +
                    "change. The model never plays in " +
                    "money matches.")
            ], { style: { "--g": ".5em" } }),
            this.img("robot-practice-cpu", {
                width: "15em", height: "15em",
                objectFit: "contain", flex: "none"
            })
        ], { style: { "--g": "1em" } });
        const levelRows = PRACTICE_LEVELS.map((l) => {
            const on = l.id === levelId;
            return this.el("button",
                "li" + (on ? " me" : ""), [
                    this.el("span", "f1 c", [
                        this.el("span", "h", l.label,
                            { style: { "--z": "1.9em" } }),
                        this.el("span", "t sm m",
                            subs[l.id] || l.description || "")
                    ], { style: { "--g": ".2em" } }),
                    this.el("span", null, on ? "●" : "○", {
                        style: {
                            fontSize: "2em",
                            color: on ? "#C6FF5A" : "#F7D250"
                        },
                        attrs: { "aria-hidden": "true" }
                    })
                ], {
                    type: "button",
                    style: {
                        width: "100%", minHeight: "4.4em",
                        padding: ".6em 1em"
                    },
                    ariaLabel: `Practice level ${l.label}`,
                    on: {
                        click: () => {
                            entry.local.level = l.id;
                            this.refresh();
                        }
                    }
                });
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
                this.ctx.practice?.(levelId);
            }, "l w xl"),
            this.btn("Coach and drills",
                () => this.navigate("coach"), "q")
        ];
        return { body, foot };
    }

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
    }

    _scr_season_pop(entry) {
        const doc = this.doc;
        const season = entry.data?.season;
        const me = entry.data?.me;
        const stateSeason = this.state().season || {};
        const tier = me?.tier || stateSeason.tier || null;
        const rating = me?.rating ?? stateSeason.rating ?? null;
        const rewards = season?.rewards &&
            typeof season.rewards === "object"
            ? Object.entries(season.rewards) : [];
        const body = this.el("div", "c", [
            this.el("div", "cut gd pad r sb wr", [
                this.ic("crest", 5.4),
                this.el("div", "c f1", [
                    this.el("span", "r", [
                        this.el("span", "h",
                            season?.seasonId
                                ? `Season ${season.seasonId}`
                                : "Season pass",
                            { style: { "--z": "2.2em" } }),
                        protoTag(doc,
                            tier ? String(tier).toUpperCase()
                                : "—", "g")
                    ], { style: { "--g": ".6em" } }),
                    this.el("span", "r", [
                        this.el("span", "br f1",
                            [this.el("i")],
                            {
                                style: {
                                    "--v": Number.isFinite(
                                        stateSeason.fraction)
                                        ? `${Math.round(
                                            stateSeason.fraction *
                                            100)}%` : "0%"
                                }
                            }),
                        this.el("span", "t sm m",
                            Number.isFinite(rating)
                                ? `${num(rating)} rating`
                                : "— rating")
                    ], { style: { "--g": ".7em" } })
                ], {
                    style: { "--g": ".5em", minWidth: "16em" }
                }),
                this.el("div", "c", [
                    this.el("span", "lb", "Ends in"),
                    this.el("span", "h",
                        season?.endsAt
                            ? countdownLabel(season.endsAt)
                            : "—")
                ], {
                    style: {
                        "--g": ".4em", alignItems: "flex-end"
                    }
                })
            ]),
            this.el("div", "r sb", [
                this.el("span", "lb",
                    "Tier rewards are paid at season end.")
            ]),
            rewards.length
                ? this.el("div", "trk2", rewards.map(
                    ([name, reward]) => {
                        const mine = tier &&
                            String(name).toLowerCase() ===
                            String(tier).toLowerCase();
                        return this.el("div",
                            "tier" + (mine ? " cur" : ""), [
                                this.el("span", "no",
                                    String(name).toUpperCase()),
                                this.el("div",
                                    "rw cut" +
                                    (mine ? " cl" : " lk"), [
                                        this.ic("crest", 3.4),
                                        this.el("span", "h",
                                            typeof reward ===
                                                "string"
                                                ? reward
                                                : reward?.name ||
                                                    reward?.label ||
                                                    "Reward",
                                            {
                                                style: {
                                                    "--z": "1.3em"
                                                }
                                            }),
                                        mine
                                            ? protoTag(doc,
                                                "Your tier", "l")
                                            : null
                                    ])
                            ]);
                    }))
                : protoEmpty(doc, this.icons, "crest",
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
    }

    // ---------- A17 event ----------
    async _fetchEvent() {
        const result = await this._call(
            () => this.clients.tournament.list());
        const list = Array.isArray(result?.tournaments)
            ? result.tournaments : [];
        return { tournament: list[0] || null };
    }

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
            this.btn("Join tournament",
                () => this.navigate("tournament"), "l w"),
            this.btn("View bracket",
                () => this.navigate("tournament"), "q")
        ];
        return { body, foot };
    }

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
    }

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
                        "#22331a,#0B0E0A 75%)",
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
    }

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
                        "Remind me when it is ready", "",
                        protoSwitch(doc,
                            this._local.remindHourly,
                            "Remind me",
                            (on) => {
                                this._local.remindHourly = on;
                            }))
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
    }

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
    }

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
                this.btn("Gift",
                    () => this.open("gift", friend), "s q")
            ], {
                style: {
                    "--g": ".4em", justifyContent: "flex-end"
                }
            })
        ]);
    }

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
            ariaLabel: "Search players"
        });
        const resultsEl = this.el("div", "lst", [
            this.el("p", "t sm m",
                "Search by username to add a friend.")
        ]);
        const findPane = this.el("div", "pn", [
            this.el("div", "cin", [
                searchInput,
                this.el("button", "b l",
                    [protoGlyph(doc, "search", 18)], {
                        type: "button", ariaLabel: "Search",
                        on: {
                            click: async () => {
                                const query =
                                    (searchInput.value || "")
                                        .trim();
                                if (!query) return;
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
                                    resultsEl.appendChild(
                                        this.el("p", "t sm m",
                                            "No players found."));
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
                                                                .level)}`)
                                                ], {
                                                    style: {
                                                        "--g": ".3em"
                                                    }
                                                }),
                                            this.btn("Add",
                                                async (event) => {
                                                    const r =
                                                        await this
                                                            ._call(
                                                                () =>
                                                                    this
                                                                        .clients
                                                                        .friends
                                                                        .request(
                                                                            player.username));
                                                    this.toast(
                                                        r?.ok
                                                            ? "Friend request sent"
                                                            : "Could not send request");
                                                }, "s l")
                                        ]));
                                });
                            }
                        }
                    })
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
    }

    // ---------- A22 collect ----------
    async _fetchRewards() {
        const result = await this._call(
            () => this.clients.rewards.me());
        return result && result.ok ? { me: result }
            : { error: true };
    }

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
    }

    // ---------- A24 invite-pop ----------
    async _fetchInvite() {
        const result = await this._call(
            () => this.clients.affiliate.getStats());
        return result && result.ok ? { stats: result }
            : { error: true };
    }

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
                this.btn("Post to World chat", () => {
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
    }

    // ---------- A25 player ----------
    async _fetchPlayer(entry) {
        const player = entry.param || {};
        const id = player.id || player.userId;
        if (!id) return {};
        const result = await this._call(
            () => this.clients.profile.getProfile(id));
        return result && result.ok
            ? { profile: result.profile || result } : {};
    }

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
                            this.el("button", "b w", [
                                protoGlyph(doc, "add", 16),
                                this.el("span", null,
                                    "Add friend")
                            ], {
                                type: "button",
                                on: {
                                    click: async (event) => {
                                        const result =
                                            await this._call(
                                                () => this
                                                    .clients
                                                    .friends
                                                    .request(name));
                                        this.toast(result?.ok
                                            ? "Friend request sent"
                                            : "Could not send " +
                                                "request");
                                    }
                                }
                            }),
                            this.el("button", "b w", [
                                protoGlyph(doc, "eye", 16),
                                this.el("span", null, "Watch")
                            ], {
                                type: "button", disabled: true,
                                title: "Not in a match"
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
    }

    // ---------- A26 challenge-join ----------
    async _fetchChallenge(entry) {
        const id = entry.param?.id;
        if (!id) return {};
        const result = await this._call(
            () => this.clients.challenge.get(id));
        return result && result.ok
            ? { challenge: result.challenge || result }
            : {};
    }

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
    }

    // ---------- challenge-create ----------
    _scr_challenge_create(entry) {
        const doc = this.doc;
        const target = entry.param &&
            typeof entry.param === "object"
            ? entry.param : null;
        const local = entry.local || {
            type: "Duel", tier: 0, vis: "Open", ex: "10 min"
        };
        entry.local = local;
        const tiers = [
            ["Bronze", "crestB", 1], ["Silver", "crestS", 5],
            ["Gold", "crest", 25], ["Diamond", "crestD", 100]
        ];
        const size = local.type === "Bracket 4" ? 4
            : local.type === "Bracket 8" ? 8 : 2;
        const stakeUsdt = tiers[local.tier][2];
        const entryUnits = stakeUsdt * 1_000_000;
        const short = this._shortfall(entryUnits);
        const typeWords = {
            "Duel": "One match, winner takes the pot.",
            "King of the Table":
                "Winner stays on. Each new challenger " +
                "pays the stake."
        };
        const body = this.el("div", "c", [
            target
                ? this.el("div", "li", [
                    protoAvatar(doc, {
                        name: target.username,
                        sizeEm: 3.6, online: 1
                    }),
                    this.el("span", "f1 c", [
                        this.el("span", "lb",
                            "Direct challenge to"),
                        this.el("span", "nm",
                            target.username || "—")
                    ], { style: { "--g": ".3em" } }),
                    protoTag(doc, "Private", "k")
                ])
                : null,
            this.el("div", "c", [
                this.el("span", "lb", "Type"),
                protoSeg(doc,
                    ["Duel", "Bracket 4", "Bracket 8",
                        "King of the Table"],
                    local.type,
                    (v) => {
                        local.type = v;
                        this.refresh();
                    }),
                this.el("span", "t sm m",
                    typeWords[local.type] ||
                    `${size} players, knockout. Winner ` +
                    "takes the pot.")
            ], { style: { "--g": ".5em" } }),
            this.el("div", "c", [
                this.el("span", "lb", "Stake tier"),
                this.el("div", "sg", tiers.map(
                    ([name, icon, stake], i) =>
                        this.el("button",
                            i === local.tier ? "on" : "", [
                                this.el("span", "c ce", [
                                    this.ic(icon, 3),
                                    this.el("span", null, name),
                                    this.el("span", "am u",
                                        `${stake} USDT`,
                                        {
                                            style: {
                                                "--z": "1.4em"
                                            }
                                        })
                                ], { style: { "--g": ".3em" } })
                            ], {
                                type: "button",
                                style: {
                                    padding: ".6em .8em"
                                },
                                on: {
                                    click: () => {
                                        local.tier = i;
                                        this.refresh();
                                    }
                                }
                            })))
            ], { style: { "--g": ".5em" } }),
            target ? null : this.el("div", "two", [
                this.el("div", "c", [
                    this.el("span", "lb", "Who can join"),
                    protoSeg(doc,
                        [["Open", "Open"],
                            ["Club", "Club", true],
                            ["Friends", "Friends", true]],
                        local.vis,
                        (v) => { local.vis = v; })
                ], { style: { "--g": ".5em" } }),
                this.el("div", "c", [
                    this.el("span", "lb", "Expires"),
                    // Real server expiry is a fixed 10 minutes
                    // (CHALLENGE_EXPIRY_MS); no choice exists,
                    // so none is offered.
                    protoSeg(doc,
                        [["10 min", "10 min"]],
                        local.ex,
                        (v) => { local.ex = v; })
                ], { style: { "--g": ".5em" } })
            ]),
            this.el("div", "cut pad c", [
                protoKv(doc, "Your stake", money(entryUnits)),
                protoKv(doc, "Pot", money(entryUnits * size)),
                protoKv(doc,
                    `Platform fee ${platformFeePercentText()}`,
                    money(entryUnits * size -
                        modePrizeUnits(entryUnits, size))),
                protoKv(doc, "Winner gets",
                    money(modePrizeUnits(entryUnits, size)))
            ], { style: { "--g": "0" } }),
            this.el("p", "t sm m",
                "Your stake is held when you throw it. " +
                "Cancel, or let it expire unanswered in " +
                "10 minutes, and it comes back in full. " +
                "Then you wait on the Challenges page until " +
                "they accept.")
        ], { style: { "--g": "1.1em" } });
        const foot = short
            ? this.btn(`Add ${money(short)}`,
                () => this.open("wallet-pop"), "y w")
            : [
                this.btn("Throw challenge", async () => {
                    const category =
                        local.type === "Duel" ? "DUEL"
                            : local.type ===
                                "King of the Table"
                                ? "KING" : "BRACKET";
                    const result = await this._call(() =>
                        this.clients.challenge.create({
                            category,
                            entryFeeUnits: entryUnits,
                            size: category === "BRACKET"
                                ? size : null,
                            invitedUserId: target
                                ? (target.id ||
                                    target.userId || null)
                                : null
                        }));
                    this.toast(result?.ok
                        ? "Challenge sent — waiting for an answer"
                        : "Could not post that challenge");
                    if (result?.ok) {
                        this.navigate("challenges");
                    }
                }, "l w"),
                this.btn("Cancel", () => this.back(), "q")
            ];
        return { body, foot };
    }

    // ---------- A27 gift ----------
    _scr_gift(entry) {
        const doc = this.doc;
        const friend = entry.param || {};
        const coins = this.state().coins;
        if (this._local.giftDone) {
            return {
                body: protoEmpty(doc, this.icons, "gift",
                    `${this._local.giftDone} coins sent`,
                    `${friend.username || "Your friend"} ` +
                    "gets a notification."),
                foot: this.btn("Done", () => {
                    this._local.giftDone = 0;
                    this.back();
                }, "l w")
            };
        }
        const body = this.el("div", "c", [
            this.el("div", "r", [
                protoAvatar(doc, {
                    name: friend.username, sizeEm: 5,
                    online: friend.online === true ? 1 : null
                }),
                this.el("div", "c f1", [
                    this.el("span", "lb", "To"),
                    this.el("span", "h",
                        friend.username || "—",
                        { style: { "--z": "2em" } })
                ], { style: { "--g": ".3em" } }),
                this.ic("gift", 4.4)
            ], { style: { "--g": "1em" } }),
            // Backend gifts are a fixed 50/day with no
            // amount or note support: show the real amount
            // only, no disabled fake choices.
            this.el("div", "cut pad c", [
                protoKv(doc, "Amount", "50 coins")
            ], { style: { "--g": "0" } }),
            this.el("div", "cut pad c", [
                protoKv(doc, "Your coins",
                    Number.isSafeInteger(coins)
                        ? num(coins) : "—"),
                protoKv(doc, "After gift",
                    Number.isSafeInteger(coins)
                        ? num(coins - 50) : "—")
            ], { style: { "--g": "0" } }),
            this.el("p", "t sm m",
                "Gifts are 50 coins, once a day per " +
                "friend. USDT can't be gifted.")
        ], { style: { "--g": "1.1em" } });
        return {
            body,
            foot: this.btn("Send 50 coins", async () => {
                const id = friend.id || friend.userId;
                if (!id) {
                    this.toast(
                        "Open this friend from Friends " +
                        "to gift coins");
                    return;
                }
                const result = await this._call(() =>
                    this.clients.friends.gift(id));
                if (result?.ok) {
                    this._local.giftDone = 50;
                    this.ctx.refreshHome?.();
                    this.refresh();
                } else {
                    this.toast(
                        "Could not gift coins today");
                }
            }, "l w")
        };
    }
}

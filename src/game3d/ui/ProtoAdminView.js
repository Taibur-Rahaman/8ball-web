// ============================================================
// PROTO ADMIN VIEW - Wave 26 B22 (prototype Admin page)
// ============================================================
//
// The prototype Admin screen on the REAL admin config API:
//   GET  /api/admin/config         -> { success, config }
//   PUT  /api/admin/config         -> platformFeeBps /
//                                     aiWinTargetBands / ...
//   GET  /api/admin/overview       -> stat tiles
//   GET  /api/admin/config/audit   -> change log
// The whole /api/admin router sits behind PLATFORM_ADMIN on
// the server; this view only draws what that API returns and
// a non-admin token simply gets an honest error state.
//
// Wired for real: platform fee % (platformFeeBps) and the AI
// win-target cap (1 - DIAMOND.min of aiWinTargetBands; the
// co-founder cap is 90%). Both save explicitly - the
// prototype applied live, but a money setting should not
// change on a slider drag.
//
// Honest disabled: deposits, payouts, demo top-up and the
// world-chat level gate have NO admin config key, so their
// switches are disabled OFF with the reason on the row.
// Deposits and payouts stay OFF (standing order) - nothing
// here can turn them on.
//
// WIRING NEEDED (coordinator, not done here): AppShell /
// main3d must register this view behind an admin-only entry
// and call load() on entry. Construct with
// { onBack } or inject { adminClient } in tests. The default
// client uses AuthClient.accessToken + API_BASE, the same
// pattern as AffiliateClient.

import { ensureProtoTheme } from "./protoTheme.js";
import {
    normalizeMoneyRails, sandboxDepositOpen,
    moneyStatusLine
} from "./moneyCopy.js";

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

const BAND_IDS = ["PRACTICE", "BRONZE", "SILVER", "GOLD",
    "DIAMOND"];

/** AI win-target cap % implied by the bands, or null. */
export function aiCapPercent(bands) {
    const min = bands && bands.DIAMOND
        ? Number(bands.DIAMOND.min) : NaN;
    if (!Number.isFinite(min) || min <= 0 || min >= 1) {
        return null;
    }
    return Math.round((1 - min) * 100);
}

/**
 * Bands with DIAMOND.min set from a cap %, or null when the
 * cap cannot be expressed without breaking the server's
 * rules (0 < min < max < 1, DIAMOND.min >= 0.01, bands never
 * invert). DIAMOND.max is nudged only inside GOLD.max.
 */
export function bandsWithAiCap(bands, capPercent) {
    if (!bands || typeof bands !== "object" ||
        !Number.isFinite(capPercent)) {
        return null;
    }
    const cap = Math.round(capPercent);
    if (cap < 1 || cap > 99) {
        return null;
    }
    const out = {};
    for (const id of BAND_IDS) {
        const band = bands[id];
        if (!band || !Number.isFinite(Number(band.min)) ||
            !Number.isFinite(Number(band.max))) {
            return null;
        }
        out[id] = { min: Number(band.min), max: Number(band.max) };
    }
    const min = Math.round((1 - cap / 100) * 10000) / 10000;
    if (min < 0.01 || min > out.GOLD.min) {
        return null;
    }
    out.DIAMOND.min = min;
    if (out.DIAMOND.max <= min) {
        out.DIAMOND.max = Math.min(
            out.GOLD.max,
            Math.round((min + 0.05) * 10000) / 10000);
    }
    if (out.DIAMOND.max <= out.DIAMOND.min ||
        out.DIAMOND.max > out.GOLD.max ||
        out.DIAMOND.max >= 1) {
        return null;
    }
    return out;
}

/** Prototype fee example line, from the fee alone. */
export function feeExample(feePercent) {
    const fee = Number(feePercent);
    if (!Number.isFinite(fee)) {
        return "";
    }
    const pot = 20;
    const winner = pot - (pot * fee) / 100;
    const text = Number.isInteger(winner)
        ? String(winner) : winner.toFixed(2);
    // Step455E: label the example demo (money OFF).
    return `Example (demo): 1v1 at 10 demo USDT entry ` +
        `pays the winner ${text} USDT (demo).`;
}

async function defaultAdminClient() {
    const [{ API_BASE }, { default: AuthClient }] =
        await Promise.all([
            import("../../network/apiConfig.js"),
            import("../../network/AuthClient.js")
        ]);
    const call = async (path, options = {}) => {
        const token = AuthClient.accessToken;
        if (!token) {
            return { ok: false, reason: "UNAUTHENTICATED" };
        }
        try {
            const response = await fetch(
                `${API_BASE}/admin${path}`, {
                    ...options,
                    headers: {
                        "Authorization": `Bearer ${token}`,
                        ...(options.body
                            ? { "Content-Type":
                                "application/json" }
                            : {})
                    }
                });
            const payload = await response.json()
                .catch(() => null);
            if (!response.ok || !payload || !payload.success) {
                return {
                    ok: false,
                    status: response.status,
                    reason: (payload && payload.error) ||
                        "REQUEST_FAILED"
                };
            }
            return { ok: true, ...payload };
        } catch {
            return { ok: false, reason: "NETWORK" };
        }
    };
    return {
        getConfig: () => call("/config"),
        getOverview: () => call("/overview"),
        getAudit: () => call("/config/audit"),
        putConfig: (change) => call("/config", {
            method: "PUT",
            body: JSON.stringify(change)
        }),
        // Step460O invite reward (demo window config).
        getInviteReward: () => call("/invite-reward"),
        getNowPayments:()=>call("/nowpayments"),putNowPayments:(v)=>call("/nowpayments",{method:"PUT",body:JSON.stringify(v)}),putInviteReward: (config) => call("/invite-reward", {
            method: "PUT",
            body: JSON.stringify({ config })
        })
    };
}

const CSS = `
.px.p3d-admin { color: #eef1e8; padding: 18px;
    font-family: "Barlow", system-ui, sans-serif;
    background: radial-gradient(70% 60% at 50% -20%,
        rgba(198,255,90,0.15), rgba(5,6,5,0) 62%), #070a07;
    min-height: 100%; box-sizing: border-box; }
.p3d-admin__title { font: 800 38px/1 "Barlow Condensed", sans-serif;
    text-transform: uppercase; letter-spacing: 0.03em; }
.p3d-admin__tiles { display: grid; gap: 12px; margin: 14px 0;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); }
.p3d-admin__cols { display: grid; gap: 18px;
    grid-template-columns: 1fr 1fr; align-items: start; }
@media (max-width: 760px) {
    .p3d-admin__cols { grid-template-columns: 1fr; }
}
.p3d-admin__slider { width: 100%; accent-color: #C6FF5A;
    min-height: 44px; }
.p3d-admin__switchrow { display: flex; justify-content: space-between;
    align-items: center; gap: 14px; padding: 12px 0;
    border-bottom: 1px solid rgba(237,239,232,0.16); }
.p3d-admin__switchrow:last-child { border-bottom: 0; }
.p3d-admin__status { margin: 10px 0; color: #a9b2a2; }
.p3d-admin__status--bad { color: #FF7A7A; }
.p3d-admin__status--good { color: #C6FF5A; }
/* Step421F1: the proto .cut clip-path ate the card labels
   ("Money" clipped at the edge) and columns could overflow
   under the bottom nav. Padded unclipped cards, minmax
   grids, full-width SAVE, nav clearance + own scroll. */
.px.p3d-admin { overflow-y:auto; min-width:0;
    padding-bottom:calc(var(--p3d-pagenav-clear,96px) + 18px); }
.px.p3d-admin .p3d-admin__tiles {
    grid-template-columns:repeat(2,minmax(0,1fr)); }
.px.p3d-admin .p3d-admin__cols {
    grid-template-columns:minmax(0,1fr); }
.px.p3d-admin .p3d-admin__card { min-width:0; padding:16px;
    border-radius:16px; clip-path:none;
    border:1px solid rgba(237,239,232,.14);
    background:rgba(20,24,18,.72); overflow-wrap:anywhere; }
.px.p3d-admin .p3d-admin__card .sec { margin:0 0 10px; }
.px.p3d-admin .p3d-admin__save { width:100%; min-height:48px;
    margin:8px 0 4px; white-space:normal; }
.px.p3d-admin .p3d-admin__switchrow > :first-child {
    min-width:0; }
.px.p3d-admin .p3d-admin__switchrow .sw,
.px.p3d-admin .p3d-admin__switchrow button { flex:none; }
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-admin{padding:12px 18px
   calc(var(--p3d-pagenav-clear,96px) + 12px)}
 .px.p3d-admin .p3d-admin__title{font-size:30px}
 .px.p3d-admin .p3d-admin__tiles{
   grid-template-columns:repeat(4,minmax(0,1fr));
   margin:8px 0}
 .px.p3d-admin .p3d-admin__cols{
   grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
 .px.p3d-admin .note{padding:8px 12px;margin:6px 0;font-size:13px}
 .px.p3d-admin .p3d-admin__tiles .st{padding:8px 12px;min-height:0}
 .px.p3d-admin .p3d-admin__card{padding:10px 14px}
 .px.p3d-admin .p3d-admin__slider{min-height:32px}
 .px.p3d-admin .p3d-admin__save{min-height:44px}
}
.p3d-admin__invite { margin-top:18px; }
.p3d-admin__invite-grid { display:grid; gap:10px;
    grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); }
.p3d-admin__invite-grid label { display:flex;
    flex-direction:column; gap:5px; font-size:12px;
    color:#a9b2a2; min-width:0; }
.p3d-admin__invite-grid input,
.p3d-admin__invite-grid select { min-height:44px;
    border-radius:10px; padding:0 10px; min-width:0;
    background:#070a07; color:#eef1e8;
    border:1px solid rgba(237,239,232,0.22);
    font:600 14px/1.2 "Barlow",sans-serif; }
.p3d-admin__invite-grid input[type="checkbox"] {
    min-height:24px; width:24px; accent-color:#C6FF5A; }
@media (min-width:761px){
 .px.p3d-admin .p3d-admin__tiles{
   grid-template-columns:repeat(4,minmax(0,1fr)); }
 .px.p3d-admin .p3d-admin__cols{
   grid-template-columns:repeat(2,minmax(0,1fr)); }
}
/* Step421Loop recheck fix: landscape dock overlapped the
   Example line, AI-cap text and its slider. Root cause:
   this root was static, so applyPageNavInset's bottom
   cut did nothing and the scroll area ran under the
   dock. Absolute inset root (proto-page pattern) lets
   the inset end the page above the dock; landscape
   compaction then keeps Example + AI slider in the
   first fold above it. */
.px.p3d-admin{position:absolute;inset:0;min-height:0}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-admin{padding:8px 16px 14px}
 .px.p3d-admin .p3d-admin__title{font-size:24px}
 .px.p3d-admin .r .b.q{min-height:36px;padding:0 14px;
   font-size:14px}
 .px.p3d-admin .note{padding:6px 10px;margin:4px 0;
   font-size:12px}
 .px.p3d-admin .p3d-admin__tiles{margin:6px 0;gap:8px}
 .px.p3d-admin .p3d-admin__tiles .st{padding:6px 10px;
   gap:2px}
 .px.p3d-admin .p3d-admin__card{padding:8px 12px}
 .px.p3d-admin .p3d-admin__card .sec{margin:0 0 4px}
 .px.p3d-admin .p3d-admin__card .h{font-size:17px}
 .px.p3d-admin .p3d-admin__card .t{font-size:12.5px;
   line-height:1.35;margin:2px 0}
 .px.p3d-admin .p3d-admin__slider{min-height:24px;
   height:24px;margin:0}
 .px.p3d-admin .p3d-admin__save{min-height:40px;
   margin:4px 0 2px}
}
/* Step426E cycle3 (Admin, no Claude board): BACK/SAVE
   carried the proto .cut notch clip while every card
   here is rounded 16px - unclip buttons to match. */
.px.p3d-admin .b{clip-path:none;border-radius:14px}
.px.p3d-admin .b::before{clip-path:none;border-radius:13px}
/* Step435E cycle9: portrait BACK inherited the proto
   .b scale (103x64, 25.6px) beside a 28px title - twice
   the landscape pill and every other page's back.
   Same pill both orientations; slider landscape target
   24px -> 36px (SAVE still clears the dock). */
.px.p3d-admin .p3d-admin__back{min-height:44px;
 padding:0 16px;font-size:16px;flex:none}
@media (orientation:landscape) and (max-height:560px){
 .px.p3d-admin .p3d-admin__slider{min-height:36px;height:36px}
}
`;

const STYLE_ID = "pool3d-admin-style";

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

export default class ProtoAdminView {

    /**
     * @param {object} [options]
     * @param {object} [options.adminClient] - injected;
     *   getConfig/getOverview/getAudit/putConfig
     * @param {Function} [options.onBack]
     * @param {object} [options.document]
     */
    constructor(options = {}) {
        const {
            adminClient = null,
            onBack = null,
            document: doc = (typeof document !== "undefined"
                ? document : null)
        } = options;
        this.adminClient = adminClient;
        this.moneyRails = normalizeMoneyRails(
            options.moneyRails);
        this.onBack = onBack;
        this.doc = doc;
        this.config = null;
        this.overview = null;
        this.audit = null;
        this.inviteReward = null;
        this.state = "idle";
        this.status = "";
        this.statusKind = "";
        this.element = null;
        if (this.doc) {
            ensureProto(this.doc);
            ensureStyle(this.doc);
            this.element = this._el("div", "px p3d-admin");
            this._wireEscape();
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

    /** Server rails word; copy follows it (Step506). */
    setMoneyRails(rails) {
        this.moneyRails = normalizeMoneyRails(rails);
        if (this.element) this._render();
        return this.moneyRails;
    }

    async _client() {
        if (!this.adminClient) {
            this.adminClient = await defaultAdminClient();
        }
        return this.adminClient;
    }

    async load() {
        // Step443E: two loads raced and the STALE one
        // resolved last, overwriting the newer config
        // (and a save that landed meanwhile).
        const gen = (this._loadGen = (this._loadGen || 0) + 1);
        const savedAtStart = this._configVersion || 0;
        this.state = "loading";
        this._render();
        let config, overview, audit, inviteReward;
        try {
            const client = await this._client();
            [config, overview, audit, inviteReward] =
                await Promise.all([
                client.getConfig(),
                client.getOverview
                    ? client.getOverview()
                    : { ok: false },
                client.getAudit ? client.getAudit() : { ok: false },
                client.getInviteReward
                    ? client.getInviteReward()
                    : { ok: false }
            ]);
        } catch {
            if (gen !== this._loadGen) return null;
            // Step442E: a rejected fetch (network down)
            // escaped load() and left "Loading admin
            // config..." on screen forever.
            config = null; overview = null; audit = null;
            inviteReward = null;
        }
        if (gen !== this._loadGen ||
                savedAtStart !== (this._configVersion || 0)) {
            return null; // newer load/save owns the screen
        }
        if (!config || !config.ok) {
            this.state = "error";
            this.status = config &&
                config.reason === "UNAUTHENTICATED"
                ? "Sign in with an admin account to open this."
                : "Admin config could not be loaded. " +
                    "This page needs a platform admin account.";
            this.statusKind = "bad";
            this._render();
            return null;
        }
        this.config = config.config || {};
        this.overview = overview && overview.ok
            ? overview : null;
        this.audit = audit && audit.ok &&
            Array.isArray(audit.audit) ? audit.audit : null;
        this.inviteReward = inviteReward && inviteReward.ok
            ? inviteReward : null;
        this.state = "ready";
        this._render();
        return this.config;
    }

    async _save(change, label) {
        // Step442E: double-tap fired two PUTs racing each
        // other; one save at a time.
        if (this._saving) return false;
        this._saving = true;
        try {
            return await this._saveOnce(change, label);
        } finally {
            this._saving = false;
        }
    }

    async _saveOnce(change, label) {
        // Step436E: save re-render dropped focus to BODY.
        const saveKey = this.doc && this.feeSaveButton &&
                this.doc.activeElement === this.feeSaveButton
            ? "feeSaveButton"
            : this.doc && this.capSaveButton &&
                this.doc.activeElement === this.capSaveButton
                ? "capSaveButton" : null;
        let result = null;
        try {
            const client = await this._client();
            result = await client.putConfig(change);
        } catch {
            // Step442E: a rejected PUT escaped as an
            // unhandled rejection with no word to the admin.
            result = null;
        }
        if (!result || !result.ok) {
            this.status = `${label} could not be saved: ` +
                `${(result && result.reason) || "error"}`;
            this.statusKind = "bad";
            this._render();
            if (saveKey) this[saveKey]?.focus?.();
            return false;
        }
        if (result.config) {
            this.config = result.config;
        }
        this._configVersion = (this._configVersion || 0) + 1;
        this.status = `${label} saved.`;
        this.statusKind = "good";
        this._render();
        if (saveKey) this[saveKey]?.focus?.();
        return true;
    }

    async _saveInviteReward(config) {
        if (this._saving) return false;
        this._saving = true;
        try {
            let result = null;
            try {
                const client = await this._client();
                result = client.putInviteReward
                    ? await client.putInviteReward(config)
                    : null;
            } catch {
                result = null;
            }
            if (!result || !result.ok) {
                this.status = "Invite reward could not " +
                    "be saved: " +
                    ((result && (result.detail ||
                        result.reason)) || "error");
                this.statusKind = "bad";
                this._render();
                return false;
            }
            this.inviteReward = {
                ...(this.inviteReward || {}),
                config: result.config,
                offer: result.offer
            };
            this._configVersion =
                (this._configVersion || 0) + 1;
            this.status = result.config &&
                    result.config.enabled
                ? "Invite reward saved - live in its window."
                : "Invite reward saved - disabled.";
            this.statusKind = "good";
            this._render();
            return true;
        } finally {
            this._saving = false;
        }
    }

    _switchRow(name, sub, checked = false) {
        const row = this._el("div", "p3d-admin__switchrow");
        const label = this._el("span", "c");
        label.append(
            this._el("span", "h", name),
            this._el("span", "t m", sub));
        const sw = this._el("button", "sw");
        sw.type = "button";
        sw.disabled = true;
        sw.setAttribute?.("role", "switch");
        sw.setAttribute?.("aria-label", name);
        sw.setAttribute?.("aria-checked",
            checked ? "true" : "false");
        row.append(label, sw);
        return row;
    }


    // Step444E cycle15: Escape is Back here too (dead
    // before, unlike Settings/FairPlay), never while
    // typing, only while on screen. And a re-render
    // (refresh/load/filter) dropped keyboard focus to
    // BODY: remember the focused control by label and
    // give focus back to its replacement - kept pending
    // across the disabled loading render until an
    // enabled replacement exists.
    _wireEscape() {
        if (!this.doc ||
                typeof this.doc.addEventListener !==
                "function") return;
        this._onEscape = (event) => {
            if (!event || event.key !== "Escape" ||
                typeof this.onBack !== "function") return;
            const t = event.target;
            if (t && (/^(INPUT|TEXTAREA|SELECT)$/
                .test(t.tagName || "") ||
                t.isContentEditable)) return;
            const el = this.element;
            if (!el || (typeof el.getClientRects ===
                "function" &&
                el.getClientRects().length === 0)) return;
            this.onBack();
        };
        this.doc.addEventListener("keydown", this._onEscape);
    }

    _captureFocus() {
        try {
            const active = this.doc &&
                this.doc.activeElement;
            const inside = active && this.element &&
                typeof this.element.contains === "function" &&
                this.element.contains(active);
            if (inside && active !== this.element) {
                const label = (active.getAttribute &&
                    active.getAttribute("aria-label")) ||
                    (active.textContent || "").trim();
                if (label) {
                    this._pendingFocus =
                        `${active.tagName}|${label}`;
                }
            } else if (active && active.tagName &&
                    active.tagName !== "BODY") {
                this._pendingFocus = null; // user moved on
            }
            if (this._pendingFocus &&
                    typeof queueMicrotask === "function") {
                queueMicrotask(() => this._restoreFocus());
            }
        } catch { /* focus restore is best-effort */ }
    }

    _restoreFocus() {
        try {
            if (!this._pendingFocus || !this.element ||
                    typeof this.element.querySelectorAll !==
                    "function") return;
            const [tag, label] =
                this._pendingFocus.split("|");
            const hit = [...this.element
                .querySelectorAll("button,input,select")]
                .find((e) => e.tagName === tag &&
                    !e.disabled &&
                    (((e.getAttribute &&
                        e.getAttribute("aria-label")) ||
                        (e.textContent || "").trim()) ===
                        label));
            if (hit && typeof hit.focus === "function") {
                hit.focus();
                this._pendingFocus = null;
            }
        } catch { /* best-effort */ }
    }

    _inviteRewardCard() {
        const el = (t, c, x) => this._el(t, c, x);
        const card = el("div",
            "cut p3d-admin__card p3d-admin__invite");
        card.appendChild(el("div", "sec", "Invite reward"));
        const data = this.inviteReward;
        if (!data || !data.config) {
            card.appendChild(el("p", "t m",
                "Invite reward config could not be " +
                "loaded. Rewards stay off until it loads " +
                "and an admin saves a window."));
            return card;
        }
        const cfg = data.config;
        const offer = data.offer || {};
        card.appendChild(el("p", "t m",
            offer.active
                ? "LIVE in its window. Demo only - " +
                    "bonus/Coins/cosmetic, never cash, " +
                    "never withdrawable."
                : cfg.enabled
                    ? "Saved but outside its window - " +
                        "no reward is granted now."
                    : "Disabled. Invite signups still " +
                        "attribute and auto-friend; no " +
                        "reward is granted."));
        const grid = el("div", "p3d-admin__invite-grid");
        card.appendChild(grid);
        const field = (label, control) => {
            const wrap = el("label", null, label);
            wrap.appendChild(control);
            grid.appendChild(wrap);
            return control;
        };
        const enabled = el("input");
        enabled.type = "checkbox";
        enabled.checked = cfg.enabled === true;
        enabled.setAttribute?.("aria-label",
            "Invite reward enabled");
        field("Enabled", enabled);
        const type = el("select");
        for (const t of ["BONUS", "COINS", "SKIN",
                "AVATAR", "FRAME"]) {
            const opt = el("option", null, t);
            opt.value = t;
            type.appendChild(opt);
        }
        type.value = cfg.type || "BONUS";
        field("Reward type", type);
        const amount = el("input");
        amount.type = "number";
        amount.min = "0";
        amount.step = "any";
        amount.value = cfg.amount === null ||
                cfg.amount === undefined ? ""
            : cfg.type === "BONUS"
                ? String(cfg.amount / 1000000)
                : String(cfg.amount);
        field("Amount (BONUS demo USDT / COINS coins)",
            amount);
        const item = el("input");
        item.type = "text";
        item.placeholder =
            "midnight / box-phoenix / frame-gold";
        item.value = cfg.itemId || "";
        field("Item id (SKIN/AVATAR/FRAME)", item);
        const recipient = el("select");
        for (const r of ["INVITEE", "INVITER", "BOTH"]) {
            const opt = el("option", null, r);
            opt.value = r;
            recipient.appendChild(opt);
        }
        recipient.value = cfg.recipient || "INVITEE";
        field("Recipient", recipient);
        const season = el("input");
        season.type = "text";
        season.placeholder = "2026-12";
        season.value = cfg.seasonId || "";
        field("Season (YYYY-MM)", season);
        const local = (iso) => iso
            ? String(iso).slice(0, 16) : "";
        const starts = el("input");
        starts.type = "datetime-local";
        starts.value = local(cfg.startsAt);
        field("Window starts", starts);
        const ends = el("input");
        ends.type = "datetime-local";
        ends.value = local(cfg.endsAt);
        field("Window ends (expired = no reward)", ends);
        const save = el("button",
            "b l p3d-admin__save", "Save invite reward");
        save.type = "button";
        save.addEventListener("click", () => {
            const t = type.value;
            const rawAmount = Number(amount.value);
            this._saveInviteReward({
                enabled: enabled.checked === true,
                type: t,
                amount: t === "BONUS"
                    ? Math.round(rawAmount * 1000000)
                    : t === "COINS"
                        ? Math.round(rawAmount) : null,
                itemId: item.value.trim() || null,
                recipient: recipient.value,
                seasonId: season.value.trim() || null,
                startsAt: starts.value
                    ? new Date(starts.value).toISOString()
                    : null,
                endsAt: ends.value
                    ? new Date(ends.value).toISOString()
                    : null
            });
        });
        card.appendChild(save);
        this.inviteSaveButton = save;
        const grants = Array.isArray(data.grants)
            ? data.grants : [];
        const auditRows = Array.isArray(data.audit)
            ? data.audit : [];
        card.appendChild(el("p", "t m",
            `${grants.length} recent grant(s) \u00b7 ` +
            `${auditRows.length} config change(s) audited.`));
        for (const g of grants.slice(0, 5)) {
            const row = el("div", "li");
            row.append(
                el("span", null,
                    `${g.recipientName || ""} \u00b7 ` +
                    `${g.type}` +
                    (g.itemName ? ` ${g.itemName}` : "") +
                    (g.amount ? ` ${g.amount}` : "")),
                el("span", "t m",
                    `${g.status || ""} \u00b7 ` +
                    `${g.createdAt || ""}`));
            card.appendChild(row);
        }
        return card;
    }

    _render() {
        if (!this.element) {
            return;
        }
        this._captureFocus();
        const el = (t, c, x) => this._el(t, c, x);
        this.element.replaceChildren();

        const head = el("div", "r");
        const adminTitle = el("div",
            "p3d-admin__title", "Admin");
        // Step436E: page had no heading at all.
        adminTitle.setAttribute?.("role", "heading");
        adminTitle.setAttribute?.("aria-level", "1");
        head.appendChild(adminTitle);
        if (typeof this.onBack === "function") {
            const back = el("button", "b q p3d-admin__back", "Back");
            back.type = "button";
            back.addEventListener("click", () => this.onBack());
            head.appendChild(back);
        }
        this.element.appendChild(head);
        this.element.appendChild(el("p", "note",
            "Admin only. Fee and AI cap save to the live " +
            "platform config. " + (this.moneyRails
                ? moneyStatusLine(this.moneyRails)
                : "Deposits and payouts stay off.")));

        if (this.status) {
            const statusEl = el("div",
                "p3d-admin__status" +
                (this.statusKind
                    ? ` p3d-admin__status--${this.statusKind}`
                    : ""),
                this.status);
            // Step436E: "Platform fee saved." was visual
            // only - announce it.
            statusEl.setAttribute?.("role",
                this.statusKind === "bad" ? "alert" : "status");
            statusEl.setAttribute?.("aria-live", "polite");
            this.element.appendChild(statusEl);
        }

        if (this.state === "loading" || this.state === "idle") {
            this.element.appendChild(el("div", "emp",
                "Loading admin config…"));
            return;
        }
        if (this.state === "error" || !this.config) {
            return;
        }

        // Stat tiles from the real overview, labelled as sent.
        const o = this.overview || {};
        const tiles = el("div", "p3d-admin__tiles");
        const tile = (value, label) => {
            const node = el("div", "st");
            node.append(
                el("span", "n",
                    value === null || value === undefined
                        ? "—" : String(value)),
                el("span", "t m", label));
            tiles.appendChild(node);
        };
        tile(o.players && o.players.online, "Online now");
        tile(o.matches && o.matches.live, "Matches live");
        tile(o.matches && o.matches.finished24h,
            "Matches finished (24h)");
        tile(o.fees && o.fees.settled, "Fees settled (count)");
        this.element.appendChild(tiles);

        const cols = el("div", "p3d-admin__cols");
        const money = el("div", "cut p3d-admin__card");
        const gameplay = el("div", "cut p3d-admin__card");
        cols.append(money, gameplay);
        this.element.appendChild(cols);

        // ---- Money: fee slider (real) + rails (disabled) ----
        money.appendChild(el("div", "sec", "Money"));
        const feeBps = Number.isFinite(this.config.platformFeeBps)
            ? this.config.platformFeeBps : 1000;
        // Step442E: 1050 bps displayed as 11% and an
        // untouched Save rewrote it to 1100; 2500 bps
        // clamped the slider to 20 and Save rewrote it to
        // 2000. Show the exact fee; when the whole-percent
        // 0-20 slider cannot represent it, Save stays off
        // until the admin actually moves the slider.
        const feePct = feeBps / 100;
        const feeExact = Number.isInteger(feePct)
            ? String(feePct) : String(feePct).replace(/0+$/, "")
                .replace(/\.$/, "");
        const feeOnSlider = Number.isInteger(feePct) &&
            feePct >= 0 && feePct <= 20;
        const feeRow = el("div", "r");
        feeRow.append(
            el("span", "h", "Platform fee"),
            el("span", "h", `${feeExact}%`));
        money.appendChild(feeRow);
        const feeSlider = el("input", "p3d-admin__slider");
        feeSlider.type = "range";
        feeSlider.min = "0";
        feeSlider.max = "20";
        feeSlider.step = "1";
        feeSlider.value = String(Math.max(0,
            Math.min(20, Math.round(feePct))));
        feeSlider.setAttribute?.("aria-label", "Platform fee %");
        feeSlider.setAttribute?.("aria-valuetext",
            `${feeSlider.value} percent`);
        money.appendChild(feeSlider);
        const feeNote = el("p", "t m", feeExample(feePct));
        money.appendChild(feeNote);
        let feeMoved = false;
        feeSlider.addEventListener?.("input", () => {
            feeMoved = true;
            if (this.feeSaveButton) {
                this.feeSaveButton.disabled = false;
            }
            feeSlider.setAttribute?.("aria-valuetext",
                `${feeSlider.value} percent`);
            feeNote.textContent =
                feeExample(Number(feeSlider.value));
            feeRow.children[1].textContent =
                `${feeSlider.value}%`;
        });
        if (!feeOnSlider) {
            feeNote.textContent =
                `Current fee is ${feeExact}%, set outside ` +
                "this whole-percent slider. Move the slider " +
                "to change it - saving untouched would " +
                "rewrite it. " + feeExample(feePct);
        }
        const feeSave = el("button", "b l p3d-admin__save", "Save fee");
        feeSave.type = "button";
        feeSave.disabled = !feeOnSlider;
        feeSave.addEventListener("click", () => {
            if (!feeOnSlider && !feeMoved) return;
            this._save(
                { platformFeeBps: Number(feeSlider.value) * 100 },
                "Platform fee");
        });
        money.appendChild(feeSave);
        this.feeSaveButton = feeSave;
        this.feeSlider = feeSlider;

        const sandboxOpen =
            sandboxDepositOpen(this.moneyRails);
        money.appendChild(this._switchRow(
            sandboxOpen ? "Sandbox test deposits"
                : "Deposits",
            sandboxOpen
                ? "ON in sandbox (test USDT on TRC-20). " +
                    "Real-money deposits are off, payouts " +
                    "are off, test funds have no cash " +
                    "value, and real crypto must not be " +
                    "sent to a sandbox address. No admin " +
                    "switch exists - env/code only."
                : "Real USDT on TRC-20. Off - no admin " +
                    "switch exists yet, and deposits stay " +
                    "off until live payments are verified.",
            sandboxOpen));
        money.appendChild(this._switchRow("Payouts",
            this.moneyRails &&
                    this.moneyRails.payoutsEnabled &&
                    !this.moneyRails.sandbox
                ? "Withdrawal requests, reviewed by hand. " +
                    "On - no admin switch exists yet."
                : "Withdrawal requests, reviewed by hand. " +
                    "Off - no admin switch exists yet.",
            Boolean(this.moneyRails &&
                this.moneyRails.payoutsEnabled &&
                !this.moneyRails.sandbox)));
        money.appendChild(this._switchRow("Demo top-up",
            "Play money for testers. Controlled outside " +
            "this config - no admin switch exists yet."));

        // ---- Gameplay: AI cap (real) + gate (disabled) ----
        gameplay.appendChild(el("div", "sec", "Gameplay"));
        const bands = this.config.aiWinTargetBands;
        const cap = aiCapPercent(bands);
        const capRow = el("div", "r");
        capRow.append(
            el("span", "h", "AI win-target cap"),
            el("span", "h", cap === null ? "—" : `${cap}%`));
        gameplay.appendChild(capRow);
        gameplay.appendChild(el("p", "t m",
            "Ceiling on the win rate the computer opponent " +
            "aims for."));
        const capSlider = el("input", "p3d-admin__slider");
        capSlider.type = "range";
        capSlider.min = "0";
        capSlider.max = "100";
        capSlider.step = "5";
        capSlider.value = String(cap === null ? 90 : cap);
        capSlider.disabled = cap === null;
        capSlider.setAttribute?.("aria-label",
            "AI win-target cap %");
        capSlider.setAttribute?.("aria-valuetext",
            `${capSlider.value} percent`);
        gameplay.appendChild(capSlider);
        // Step442E: cap 87% on a step-5 slider snaps to
        // 85 in the browser; untouched Save rewrote it.
        const capOnSlider = cap !== null && cap % 5 === 0;
        let capMoved = false;
        capSlider.addEventListener?.("input", () => {
            capMoved = true;
            if (this.capSaveButton && cap !== null) {
                this.capSaveButton.disabled = false;
            }
            capSlider.setAttribute?.("aria-valuetext",
                `${capSlider.value} percent`);
            capRow.children[1].textContent =
                `${capSlider.value}%`;
        });
        const capSave = el("button", "b l p3d-admin__save", "Save AI cap");
        capSave.type = "button";
        capSave.disabled = cap === null || !capOnSlider;
        capSave.addEventListener("click", () => {
            if (!capOnSlider && !capMoved) return;
            const next = bandsWithAiCap(
                bands, Number(capSlider.value));
            if (!next) {
                this.status = "That cap cannot be set with " +
                    "the current win-target bands - the " +
                    "bands would invert. Nothing was saved.";
                this.statusKind = "bad";
                this._render();
                return;
            }
            this._save({ aiWinTargetBands: next },
                "AI win-target cap");
        });
        gameplay.appendChild(capSave);
        this.capSaveButton = capSave;
        this.capSlider = capSlider;

        gameplay.appendChild(this._switchRow(
            "World chat level gate",
            "No admin switch exists yet."));
        const kv = (label, value) => {
            const row = el("div", "kv");
            row.append(
                el("span", "t m", label),
                el("span", "h", value));
            gameplay.appendChild(row);
        };
        kv("Shot clock", "30 s, all modes");
        kv("Deposits / payouts", "Off");

        // ---- Invite reward (Step460O, demo window) ----
        const np=el("div","cut p3d-admin__card");np.appendChild(el("div","sec","NOWPayments API"));np.appendChild(el("p","t m","Write-only. Saved values are encrypted and never shown."));const inputs={};for(const [k,label] of [["apiKey","API key"],["ipnSecret","IPN secret"],["payoutEmail","Payout email"],["payoutPassword","Payout password"]]){const i=el("input","p3d-admin__slider");i.type="password";i.autocomplete="new-password";i.placeholder=label+" (leave blank to keep)";inputs[k]=i;np.appendChild(i)}const save=el("button","b l p3d-admin__save","Save NOWPayments");save.type="button";save.addEventListener("click",async()=>{const v={};for(const k in inputs)if(inputs[k].value.trim())v[k]=inputs[k].value.trim();const r=await this.client.putNowPayments(v);for(const k in inputs)inputs[k].value="";this.status=r.ok?"NOWPayments credentials saved.":"NOWPayments save failed: "+(r.reason||"error");this.statusKind=r.ok?"ok":"bad";this._render()});np.appendChild(save);this.element.appendChild(np);this.element.appendChild(this._inviteRewardCard());

        // ---- Change log (real audit, honest empty) ----
        this.element.appendChild(el("div", "sec", "Change log"));
        if (!this.audit || this.audit.length === 0) {
            this.element.appendChild(el("div", "emp",
                "No config changes recorded yet."));
        } else {
            for (const entry of this.audit.slice(0, 20)) {
                const row = el("div", "li");
                const when = entry && (entry.createdAt ||
                    entry.at || entry.changedAt);
                row.append(
                    el("span", null,
                        String((entry && (entry.key ||
                            entry.field || entry.action)) ||
                            "config")),
                    el("span", "t m",
                        when ? String(when) : ""));
                this.element.appendChild(row);
            }
        }
    }
}

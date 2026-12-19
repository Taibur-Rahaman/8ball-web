// ============================================================
// ADMIN REPORTED-MESSAGES REVIEW (Step 203)
// ============================================================
//
// Read-only staff surface for Step 201's queue:
//   GET /api/chat/admin/reports?limit=
// (Global + club merged, most distinct reporters first).
//
// ---- THE SERVER IS THE AUTHORITY ----
// The route sits behind PLATFORM_ADMIN; this view only draws
// what that API returns. The nav entry stays hidden until a
// probe of the same endpoint succeeds (main3d), so a
// non-admin never sees the entry - and if this view is ever
// reached without the role, the 401/403 renders as a refused
// state, never as data. No client-side admin flag exists or
// is trusted.
//
// ---- WHAT IS RENDERED ----
// Only the API's allowlisted row fields: scope, clubId (club
// rows), username, body, kind, createdAt, reportCount,
// reasons, hidden, hiddenAt. Anything else a payload carries
// (a reporter/author id, an email, a balance, a hidden skill
// point) is rendered as nothing - rows are built from the
// known keys only, with textContent throughout, never
// innerHTML, so reported text and reasons cannot inject
// markup.
//
// ---- READ-ONLY ----
// The API has no unhide/delete/dismiss action and none is
// invented here. Acting on a report still means admin mute.
// Club reports are ephemeral server-side (lost on restart),
// like club history itself.

const STYLE_ID = "pool3d-admin-reports-style";

const CSS = `
.p3d-admin-reports { color: #EDEFE8; padding: 18px;
    font-family: "Barlow", system-ui, sans-serif;
    background: radial-gradient(70% 60% at 50% -20%,
        rgba(198,255,90,0.15), rgba(5,6,5,0) 62%), #050605;
    min-height: 100%; box-sizing: border-box;
    overflow-y: auto; }
.p3d-admin-reports__title {
    font: 800 34px/1 "Barlow Condensed", sans-serif;
    text-transform: uppercase; letter-spacing: 0.03em; }
.p3d-admin-reports__head { display: flex; gap: 12px;
    align-items: center; justify-content: space-between;
    flex-wrap: wrap; }
.p3d-admin-reports__note { color: #A3AC9C; margin: 10px 0; }
.p3d-admin-reports__row { border: 1px solid
    rgba(237,239,232,0.16); border-radius: 10px;
    padding: 12px; margin: 10px 0; }
.p3d-admin-reports__meta { color: #A3AC9C; font-size: 13px;
    display: flex; gap: 10px; flex-wrap: wrap; }
.p3d-admin-reports__body { margin: 8px 0; white-space:
    pre-wrap; overflow-wrap: anywhere; }
.p3d-admin-reports__reason { color: #A3AC9C; font-size: 13px;
    margin: 2px 0 2px 14px; overflow-wrap: anywhere; }
.p3d-admin-reports__hidden { color: #FF7A7A; }
.p3d-admin-reports__state { margin: 18px 0; color: #A3AC9C; }
.p3d-admin-reports__state--bad { color: #FF7A7A; }
`;

function ensureStyle(doc) {
    if (!doc || typeof doc.getElementById !== "function" ||
        !doc.head || doc.getElementById(STYLE_ID)) {
        return;
    }
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    doc.head.appendChild(style);
}

/** Scope label for a row; unknown scopes read as sent-safe. */
export function scopeLabel(report) {
    if (report && report.scope === "club") {
        return report.clubId !== null &&
            report.clubId !== undefined
            ? `Club ${report.clubId}` : "Club";
    }
    return "Global";
}

/** True when a client result is the server refusing us. */
export function isRefused(result) {
    return Boolean(result) && !result.ok &&
        (result.status === 401 || result.status === 403 ||
            result.reason === "UNAUTHENTICATED" ||
            result.reason === "NOT_PLATFORM_ADMIN");
}

export default class AdminReportsView {

    /**
     * @param {object} options
     * @param {object} options.chatClient - ChatClient (or a
     *   double with listAdminReports(limit))
     * @param {Function} [options.onBack]
     * @param {object} [options.document]
     */
    constructor(options = {}) {
        const {
            chatClient = null,
            onBack = null,
            document: doc = (typeof document !== "undefined"
                ? document : null)
        } = options;
        this.client = chatClient;
        this.onBack = onBack;
        this.doc = doc;
        this.reports = [];
        this.state = "idle"; // idle|loading|ready|refused|error
        this.element = null;
        this.backButton = null;
        this.refreshButton = null;
        if (this.doc) {
            ensureStyle(this.doc);
            this.element = this._el("div", "p3d-admin-reports");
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

    /** Fetch the queue; never throws. Returns the result. */
    async refresh() {
        this.state = "loading";
        this._render();
        let result = null;
        try {
            result = this.client &&
                typeof this.client.listAdminReports === "function"
                ? await this.client.listAdminReports()
                : { ok: false, reason: "NO_CLIENT" };
        } catch {
            result = { ok: false, reason: "NETWORK" };
        }
        if (!result || !result.ok) {
            this.reports = [];
            this.state = isRefused(result) ? "refused" : "error";
            this._render();
            return result;
        }
        this.reports = Array.isArray(result.reports)
            ? result.reports : [];
        this.state = "ready";
        this._render();
        return result;
    }

    _row(report) {
        const el = (t, c, x) => this._el(t, c, x);
        const row = el("div", "p3d-admin-reports__row");
        const meta = el("div", "p3d-admin-reports__meta");
        const count = Number.isInteger(report.reportCount)
            ? report.reportCount : 0;
        meta.append(
            el("span", null, scopeLabel(report)),
            el("span", null,
                String(report.username || "unknown")),
            el("span", null,
                `${count} report${count === 1 ? "" : "s"}`));
        if (report.kind) {
            meta.appendChild(el("span", null,
                String(report.kind)));
        }
        if (report.createdAt) {
            meta.appendChild(el("span", null,
                String(report.createdAt)));
        }
        if (report.hidden) {
            meta.appendChild(el("span",
                "p3d-admin-reports__hidden",
                report.hiddenAt
                    ? `Hidden ${report.hiddenAt}` : "Hidden"));
        }
        row.appendChild(meta);
        row.appendChild(el("div", "p3d-admin-reports__body",
            String(report.body ?? "")));
        const reasons = Array.isArray(report.reasons)
            ? report.reasons : [];
        for (const reason of reasons) {
            row.appendChild(el("div",
                "p3d-admin-reports__reason",
                `Reason: ${String(reason)}`));
        }
        return row;
    }

    _render() {
        if (!this.element) {
            return;
        }
        const el = (t, c, x) => this._el(t, c, x);
        this.element.replaceChildren();

        const head = el("div", "p3d-admin-reports__head");
        head.appendChild(el("div",
            "p3d-admin-reports__title", "Reported messages"));
        const actions = el("div", null);
        this.refreshButton = el("button", "b q", "Refresh");
        this.refreshButton.type = "button";
        this.refreshButton.disabled = this.state === "loading";
        this.refreshButton.addEventListener("click",
            () => this.refresh());
        actions.appendChild(this.refreshButton);
        if (typeof this.onBack === "function") {
            this.backButton = el("button", "b q", "Back");
            this.backButton.type = "button";
            this.backButton.addEventListener("click",
                () => this.onBack());
            actions.appendChild(this.backButton);
        }
        head.appendChild(actions);
        this.element.appendChild(head);
        this.element.appendChild(el("p",
            "p3d-admin-reports__note",
            "Admin only, read-only. Most-reported first. " +
            "Acting on a report still means admin mute."));

        if (this.state === "loading" || this.state === "idle") {
            this.element.appendChild(el("div",
                "p3d-admin-reports__state",
                "Loading reported messages…"));
            return;
        }
        if (this.state === "refused") {
            this.element.appendChild(el("div",
                "p3d-admin-reports__state " +
                "p3d-admin-reports__state--bad",
                "This page needs a platform admin account."));
            return;
        }
        if (this.state === "error") {
            this.element.appendChild(el("div",
                "p3d-admin-reports__state " +
                "p3d-admin-reports__state--bad",
                "Reported messages could not be loaded. " +
                "Tap Refresh to try again."));
            return;
        }
        if (this.reports.length === 0) {
            this.element.appendChild(el("div",
                "p3d-admin-reports__state",
                "No reported messages."));
            return;
        }
        for (const report of this.reports) {
            if (report && typeof report === "object") {
                this.element.appendChild(this._row(report));
            }
        }
    }
}

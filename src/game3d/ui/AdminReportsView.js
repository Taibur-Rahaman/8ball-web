// ============================================================
// ADMIN REPORTED-MESSAGES REVIEW (Step 203)
// ============================================================
//
// Read-only staff surface for Step 201's queue:
//   GET /api/chat/admin/reports?limit=&offset=&scope=&clubId=
// (Global + club merged, most distinct reporters first;
// Step 207 adds the All/Global/Club filter and Load more
// paging over that merged queue; Step 209 adds the
// per-club filter - a club id typed/pasted from a club
// row's label, implying Club scope; Step 211 adds a
// picker populated from the clubs that currently have
// reported messages, typed input kept as the fallback).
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
.p3d-admin-reports { color: #eef1e8; padding: 18px;
    font-family: "Barlow", system-ui, sans-serif;
    background: radial-gradient(70% 60% at 50% -20%,
        rgba(198,255,90,0.15), rgba(5,6,5,0) 62%), #070a07;
    min-height: 100%; box-sizing: border-box;
    overflow-y: auto; }
.p3d-admin-reports__title {
    font: 800 34px/1 "Barlow Condensed", sans-serif;
    text-transform: uppercase; letter-spacing: 0.03em; }
.p3d-admin-reports__head { display: flex; gap: 12px;
    align-items: center; justify-content: space-between;
    flex-wrap: wrap; }
.p3d-admin-reports__note { color: #a9b2a2; margin: 10px 0; }
.p3d-admin-reports__row { border: 1px solid
    rgba(237,239,232,0.16); border-radius: 10px;
    padding: 12px; margin: 10px 0; }
.p3d-admin-reports__meta { color: #a9b2a2; font-size: 13px;
    display: flex; gap: 10px; flex-wrap: wrap; }
.p3d-admin-reports__body { margin: 8px 0; white-space:
    pre-wrap; overflow-wrap: anywhere; }
.p3d-admin-reports__reason { color: #a9b2a2; font-size: 13px;
    margin: 2px 0 2px 14px; overflow-wrap: anywhere; }
.p3d-admin-reports__hidden { color: #FF7A7A; }
.p3d-admin-reports__state { margin: 18px 0; color: #a9b2a2; }
.p3d-admin-reports__state--bad { color: #FF7A7A; }
.p3d-admin-reports__filters { display: flex; gap: 8px;
    flex-wrap: wrap; margin: 10px 0; }
.p3d-admin-reports__filter--active { outline: 2px solid
    rgba(198,255,90,0.8); }
.p3d-admin-reports__more { margin: 14px 0; }
.p3d-admin-reports__club-filter { display: flex; gap: 8px;
    flex-wrap: wrap; align-items: center; margin: 10px 0; }
.p3d-admin-reports__club-input { min-width: 240px;
    flex: 1 1 240px; }
.p3d-admin-reports__club-picker { min-width: 200px;
    flex: 1 1 200px; }
.p3d-admin-reports__club-empty { color: #a9b2a2;
    font-size: 13px; }
/* Step 223E: this view borrows proto classes (b q, in)
   without the .px scope, so its controls rendered as
   unstyled 19px browser defaults at every viewport.
   Style them here, in the view's own sheet. */
.p3d-admin-reports button,
.p3d-admin-reports input,
.p3d-admin-reports select {
    min-height: 40px; padding: 8px 14px;
    font: 600 14px/1.2 "Barlow", system-ui, sans-serif;
    color: #eef1e8; background: rgba(237,239,232,0.06);
    border: 1px solid rgba(237,239,232,0.22);
    border-radius: 8px; cursor: pointer; }
.p3d-admin-reports input,
.p3d-admin-reports select { cursor: text; }
.p3d-admin-reports button:focus-visible,
.p3d-admin-reports input:focus-visible,
.p3d-admin-reports select:focus-visible {
    outline: 2px solid #C6FF5A; outline-offset: 2px; }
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

/** Step434E: row times read as a date, not raw ISO
 * ("2026-12-27T12:00:00.000Z" wrapped the meta line).
 * Unparseable values stay exactly as sent. */
export function formatReportTime(value) {
    const at = new Date(value);
    if (Number.isNaN(at.getTime())) return String(value);
    return at.toLocaleString("en-GB", {
        day: "numeric", month: "short",
        hour: "2-digit", minute: "2-digit", hour12: false
    });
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

/** Scope filter vocabulary (Step 207); garbled is "all". */
export const ADMIN_REPORT_SCOPES =
    Object.freeze(["all", "global", "club"]);

export function normalizeAdminReportScope(scope) {
    return ADMIN_REPORT_SCOPES.includes(scope)
        ? scope : "all";
}

/** Club filter value (Step 209): trimmed text, "" for
 *  none. Shape is the server's call - a garbled id reads
 *  as an empty club queue there, never a wider one. */
export function normalizeAdminReportClubId(clubId) {
    return typeof clubId === "string" ? clubId.trim() : "";
}

/** Picker rows (Step 211): keep only the allowlisted
 *  { clubId, label, reportCount } fields from a payload,
 *  dropping anything else it carries. Garbled rows (no
 *  club id) are dropped; a missing label reads as the
 *  short id, a missing count as 0. */
export function normalizeAdminReportClubs(clubs) {
    if (!Array.isArray(clubs)) return [];
    const seen = new Set();
    const rows = [];
    for (const club of clubs) {
        if (!club || typeof club !== "object") continue;
        const clubId = normalizeAdminReportClubId(
            typeof club.clubId === "string"
                ? club.clubId : "");
        if (clubId === "" || seen.has(clubId)) continue;
        seen.add(clubId);
        const label = typeof club.label === "string" &&
                club.label.trim() !== ""
            ? club.label.trim()
            : `Club ${clubId.slice(0, 8)}`;
        const reportCount =
            Number.isInteger(club.reportCount) &&
                club.reportCount > 0
                ? club.reportCount : 0;
        rows.push({ clubId, label, reportCount });
    }
    return rows;
}

/** Picker option text (Step 211), rendered as text. */
export function adminReportClubOptionLabel(club) {
    const count = club.reportCount;
    return `${club.label} (${count} ` +
        `report${count === 1 ? "" : "s"})`;
}

/** Dedupe identity for one row across pages (Step 207). */
export function adminReportKey(report) {
    if (!report || typeof report !== "object") return null;
    return `${report.scope || "global"}:` +
        `${report.clubId ?? ""}:${report.id ?? ""}`;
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
     *   double with listAdminReports(limit, offset, scope,
     *   clubId) and optionally listAdminReportClubs())
     * @param {Function} [options.onBack]
     * @param {object} [options.document]
     * @param {number} [options.pageSize] - rows per page
     *   (default 50, clamped 1..100 like the server)
     */
    constructor(options = {}) {
        const {
            chatClient = null,
            onBack = null,
            pageSize = 50,
            document: doc = (typeof document !== "undefined"
                ? document : null)
        } = options;
        this.client = chatClient;
        this.onBack = onBack;
        this.doc = doc;
        this.pageSize = Math.min(100, Math.max(1,
            Number.parseInt(pageSize, 10) || 50));
        this.reports = [];
        this.scope = "all";
        // Step 209: applied per-club filter ("" = none)
        // and the input's unapplied draft, kept across
        // re-renders so Load more cannot eat typed text.
        this.clubId = "";
        this.clubDraft = "";
        // Step 211 picker: clubs with reported messages
        // (allowlisted rows), whether a picker fetch has
        // landed, and whether the last one failed (the
        // typed input still works either way).
        this.reportClubs = [];
        this.clubsLoaded = false;
        this.clubsError = false;
        // Raw rows fetched from the server in this filter -
        // the next page's offset, even if dedupe dropped a
        // repeated row from what is rendered.
        this.offset = 0;
        this.hasMore = false;
        this.loadingMore = false;
        this.moreError = false;
        this._generation = 0;
        this.state = "idle"; // idle|loading|ready|refused|error
        this.element = null;
        this.backButton = null;
        this.refreshButton = null;
        this.loadMoreButton = null;
        this.scopeButtons = {};
        this.clubPicker = null;
        this.clubInput = null;
        this.clubApplyButton = null;
        this.clubClearButton = null;
        if (this.doc) {
            ensureStyle(this.doc);
            this.element = this._el("div", "p3d-admin-reports");
            // Step454E: Refresh/filter re-rendered silently
            // - a screen-reader admin heard nothing change.
            // One persistent live region (re-appended each
            // render, never replaced) announces the result.
            this.statusEl = this._el("div",
                "p3d-admin-reports__status");
            this.statusEl.setAttribute?.("role", "status");
            this.statusEl.setAttribute?.("aria-live",
                "polite");
            if (this.statusEl.style) {
                this.statusEl.style.position = "absolute";
                this.statusEl.style.width = "1px";
                this.statusEl.style.height = "1px";
                this.statusEl.style.overflow = "hidden";
                this.statusEl.style.clipPath =
                    "inset(50%)";
            }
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

    async _fetchPage(offset, scope, clubId) {
        try {
            return this.client &&
                typeof this.client.listAdminReports === "function"
                ? await this.client.listAdminReports(
                    this.pageSize, offset, scope,
                    clubId || null)
                : { ok: false, reason: "NO_CLIENT" };
        } catch {
            return { ok: false, reason: "NETWORK" };
        }
    }

    async _fetchClubs() {
        try {
            return this.client &&
                typeof this.client
                    .listAdminReportClubs === "function"
                ? await this.client.listAdminReportClubs()
                : null; // no picker source: typed input only
        } catch {
            return { ok: false, reason: "NETWORK" };
        }
    }

    _pageHasMore(result, rawCount) {
        return typeof result.hasMore === "boolean"
            ? result.hasMore
            : rawCount >= this.pageSize;
    }

    /**
     * Fetch the first page of the current scope filter,
     * resetting any loaded pages; never throws.
     */
    async refresh() {
        const generation = ++this._generation;
        const scope = this.scope;
        const clubId = this.clubId;
        this.state = "loading";
        this.loadingMore = false;
        this.moreError = false;
        this._render();
        const result = await this._fetchPage(0, scope, clubId);
        if (generation !== this._generation) {
            return result; // a newer refresh/filter won
        }
        if (!result || !result.ok) {
            this.reports = [];
            this.offset = 0;
            this.hasMore = false;
            if (isRefused(result)) {
                this.reportClubs = [];
                this.clubsLoaded = false;
            }
            this.state = isRefused(result) ? "refused" : "error";
            this._render();
            return result;
        }
        const rows = Array.isArray(result.reports)
            ? result.reports : [];
        const seen = new Set();
        this.reports = rows.filter((report) => {
            const key = adminReportKey(report);
            if (key === null || seen.has(key)) return false;
            seen.add(key);
            return true;
        });
        this.offset = rows.length;
        this.hasMore = this._pageHasMore(result, rows.length);
        this.state = "ready";
        this._render();
        // Picker list (Step 211): refreshed alongside the
        // queue, but a picker failure never fails the
        // queue - it only leaves the typed input.
        const clubsResult = await this._fetchClubs();
        if (generation !== this._generation) {
            return result;
        }
        if (clubsResult !== null) {
            if (clubsResult && clubsResult.ok) {
                this.reportClubs =
                    normalizeAdminReportClubs(
                        clubsResult.clubs);
                this.clubsLoaded = true;
                this.clubsError = false;
            } else {
                this.clubsError = true;
            }
            this._render();
        }
        return result;
    }

    /** Switch the All/Global/Club filter; resets paging.
     *  All/Global also clear any per-club filter (Step
     *  209): the server lets clubId win over scope, so
     *  keeping it would show club rows under a Global
     *  label. Club keeps the club filter. */
    async setScope(scope) {
        const next = normalizeAdminReportScope(scope);
        const clearsClub = next !== "club" &&
            this.clubId !== "";
        if (next === this.scope && !clearsClub &&
                this.state === "ready") {
            return null;
        }
        this.scope = next;
        if (clearsClub) {
            this.clubId = "";
            this.clubDraft = "";
        }
        return this.refresh();
    }

    /** Apply (or clear, with "") the per-club filter
     *  (Step 209); resets paging like a scope change. A
     *  non-empty club id implies Club scope, mirroring
     *  the server precedence. Clearing keeps Club scope
     *  (all clubs) - All/Global remain one tap away. */
    async setClubId(clubId) {
        const next = normalizeAdminReportClubId(clubId);
        this.clubDraft = next;
        if (next === this.clubId && this.state === "ready") {
            return null;
        }
        this.clubId = next;
        if (next !== "") {
            this.scope = "club";
        }
        return this.refresh();
    }

    /**
     * Append the next page of the current filter without
     * duplicates; a failure keeps the loaded rows and the
     * button, so it can be retried. Never throws.
     */
    async loadMore() {
        if (this.state !== "ready" || !this.hasMore ||
                this.loadingMore) {
            return null;
        }
        const generation = this._generation;
        const scope = this.scope;
        const clubId = this.clubId;
        const offset = this.offset;
        this.loadingMore = true;
        this.moreError = false;
        this._render();
        const result = await this._fetchPage(
            offset, scope, clubId);
        if (generation !== this._generation ||
                scope !== this.scope ||
                clubId !== this.clubId) {
            return result; // filter/refresh moved on
        }
        this.loadingMore = false;
        if (!result || !result.ok) {
            this.moreError = true;
            if (isRefused(result)) {
                this.reports = [];
                this.offset = 0;
                this.hasMore = false;
                this.state = "refused";
            }
            this._render();
            return result;
        }
        const rows = Array.isArray(result.reports)
            ? result.reports : [];
        const seen = new Set(
            this.reports.map(adminReportKey));
        for (const report of rows) {
            const key = adminReportKey(report);
            if (key !== null && !seen.has(key)) {
                seen.add(key);
                this.reports.push(report);
            }
        }
        this.offset = offset + rows.length;
        this.hasMore = this._pageHasMore(result, rows.length);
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
                formatReportTime(report.createdAt)));
        }
        if (report.hidden) {
            meta.appendChild(el("span",
                "p3d-admin-reports__hidden",
                report.hiddenAt
                    ? `Hidden ${formatReportTime(report.hiddenAt)}`
                    : "Hidden"));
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

    _render() {
        if (!this.element) {
            return;
        }
        this._captureFocus();
        const el = (t, c, x) => this._el(t, c, x);
        this.element.replaceChildren();

        const head = el("div", "p3d-admin-reports__head");
        const reportsTitle = el("div",
            "p3d-admin-reports__title", "Reported messages");
        // Step436E: page had no heading at all.
        reportsTitle.setAttribute?.("role", "heading");
        reportsTitle.setAttribute?.("aria-level", "1");
        head.appendChild(reportsTitle);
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

        const filters = el("div",
            "p3d-admin-reports__filters");
        this.scopeButtons = {};
        for (const [scope, label] of [["all", "All"],
                ["global", "Global"], ["club", "Club"]]) {
            const active = this.scope === scope;
            const button = el("button",
                "b q p3d-admin-reports__filter" +
                (active
                    ? " p3d-admin-reports__filter--active"
                    : ""), label);
            button.type = "button";
            button.disabled = this.state === "loading" ||
                this.loadingMore;
            if (typeof button.setAttribute === "function") {
                button.setAttribute("aria-pressed",
                    active ? "true" : "false");
            }
            button.addEventListener("click",
                () => this.setScope(scope));
            this.scopeButtons[scope] = button;
            filters.appendChild(button);
        }
        this.element.appendChild(filters);

        // Per-club filter: picker first (Step 211) -
        // clubs that currently have reported messages,
        // plus All clubs to clear - with the Step 209
        // typed/pasted club id kept as the fallback.
        // Option text is textContent only, so a club
        // name cannot inject markup. Selecting applies
        // the same setClubId path (Club scope, paging
        // reset); All clubs clears it.
        const clubFilter = el("div",
            "p3d-admin-reports__club-filter");
        this.clubPicker = el("select",
            "in p3d-admin-reports__club-picker");
        this.clubPicker.disabled =
            this.state === "loading" || this.loadingMore;
        if (typeof this.clubPicker.setAttribute ===
                "function") {
            this.clubPicker.setAttribute("aria-label",
                "Filter by club with reported messages");
        }
        const allOption = el("option", null, "All clubs");
        allOption.value = "";
        this.clubPicker.appendChild(allOption);
        let pickerHasCurrent = this.clubId === "";
        for (const club of this.reportClubs) {
            const option = el("option", null,
                adminReportClubOptionLabel(club));
            option.value = club.clubId;
            this.clubPicker.appendChild(option);
            if (club.clubId === this.clubId) {
                pickerHasCurrent = true;
            }
        }
        if (!pickerHasCurrent) {
            // A typed club the picker list does not hold
            // (no reports now, or list not loaded): keep
            // it selectable so the picker never lies
            // about the applied filter.
            const current = el("option", null,
                `Club ${this.clubId.slice(0, 8)}`);
            current.value = this.clubId;
            this.clubPicker.appendChild(current);
        }
        this.clubPicker.value = this.clubId;
        this.clubPicker.addEventListener("change", () => {
            this.setClubId(
                String(this.clubPicker.value ?? ""));
        });
        clubFilter.appendChild(this.clubPicker);
        if (this.clubsLoaded &&
                this.reportClubs.length === 0) {
            clubFilter.appendChild(el("span",
                "p3d-admin-reports__club-empty",
                "No clubs with reported messages."));
        } else if (this.clubsError) {
            clubFilter.appendChild(el("span",
                "p3d-admin-reports__club-empty",
                "Club list could not be loaded."));
        }
        this.clubInput = el("input",
            "in p3d-admin-reports__club-input");
        this.clubInput.type = "text";
        this.clubInput.value = this.clubDraft;
        this.clubInput.placeholder = "Club ID";
        this.clubInput.disabled = this.state === "loading" ||
            this.loadingMore;
        if (typeof this.clubInput.setAttribute ===
                "function") {
            this.clubInput.setAttribute("aria-label",
                "Filter by club ID");
        }
        this.clubInput.addEventListener("input", () => {
            this.clubDraft = String(
                this.clubInput.value ?? "");
        });
        this.clubInput.addEventListener("keydown",
            (event) => {
                if (event && event.key === "Enter") {
                    this.setClubId(this.clubInput.value);
                }
            });
        clubFilter.appendChild(this.clubInput);
        this.clubApplyButton = el("button", "b q",
            "Apply club");
        this.clubApplyButton.type = "button";
        this.clubApplyButton.disabled =
            this.state === "loading" || this.loadingMore;
        this.clubApplyButton.addEventListener("click",
            () => this.setClubId(this.clubInput.value));
        clubFilter.appendChild(this.clubApplyButton);
        this.clubClearButton = el("button", "b q",
            "Clear club");
        this.clubClearButton.type = "button";
        this.clubClearButton.disabled =
            this.state === "loading" || this.loadingMore ||
            (this.clubId === "" && this.clubDraft === "");
        this.clubClearButton.addEventListener("click",
            () => this.setClubId(""));
        clubFilter.appendChild(this.clubClearButton);
        this.element.appendChild(clubFilter);
        if (this.statusEl) {
            const n = this.reports.length;
            this.statusEl.textContent =
                this.state === "ready"
                    ? `${n} reported message` +
                        `${n === 1 ? "" : "s"} shown.`
                    : this.state === "error"
                        ? "Reported messages could not " +
                            "be loaded."
                        : this.state === "refused"
                            ? "This page needs a platform " +
                                "admin account."
                            : "Loading reported messages\u2026";
            this.element.appendChild(this.statusEl);
        }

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
                this.clubId !== ""
                    ? "No reported messages for this club."
                    : "No reported messages."));
        } else {
            for (const report of this.reports) {
                if (report && typeof report === "object") {
                    this.element.appendChild(
                        this._row(report));
                }
            }
        }
        if (this.moreError) {
            this.element.appendChild(el("div",
                "p3d-admin-reports__state " +
                "p3d-admin-reports__state--bad",
                "More reported messages could not be " +
                "loaded. Tap Load more to try again."));
        }
        this.loadMoreButton = null;
        if (this.hasMore) {
            this.loadMoreButton = el("button",
                "b q p3d-admin-reports__more",
                this.loadingMore ? "Loading…" : "Load more");
            this.loadMoreButton.type = "button";
            this.loadMoreButton.disabled = this.loadingMore;
            this.loadMoreButton.addEventListener("click",
                () => this.loadMore());
            this.element.appendChild(this.loadMoreButton);
        }
    }
}

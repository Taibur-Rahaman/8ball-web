// Native AI HOST support sheet (Step491). Disclosed AI only:
// header + first line state it is an AI assistant, not a
// player/human. Fixed server replies via /api/chat/host/ask.
const TOPICS = [["Rules","rules"],["Practice","practice"],
  ["Shop","shop"],["Inventory","inventory"],
  ["Safety","safety"],["Account","account"]];
export default class HostChatSheet {
  constructor({ document: doc = document, chatClient } = {}) {
    this.doc = doc; this.chatClient = chatClient; this.openState = false;
    const d = doc;
    this.pill = d.createElement("button");
    this.pill.textContent = "AI HOST";
    this.pill.setAttribute("aria-label", "Ask the 8Ball Host, an AI assistant");
    this.pill.style.cssText = "position:fixed;right:14px;bottom:92px;z-index:60;" +
      "background:#C6FF5A;color:#070A07;border:0;border-radius:999px;" +
      "padding:10px 16px;font:700 13px system-ui;cursor:pointer;" +
      "box-shadow:0 4px 18px rgba(198,255,90,.35)";
    this.pill.className = "p3d-hostpill";
    // Never over a table or its result (2027-01-01): on a phone it
    // lay on the bottom-right pocket and the fine-aim button, then
    // on REPLAY or HOME, and after a run of losses on "Take a
    // break". Nor before signing in: it lay on "Forgot password?"
    // and SIGN IN, and it can only answer a player who is signed
    // in. Everywhere else it stays.
    const away = d.createElement("style");
    away.textContent = 'body:is([data-view="match"],' +
      '[data-view="result"],[data-view="loss_care"],' +
      '[data-view="login"])' +
      " :is(.p3d-hostpill,.p3d-hostsheet){display:none!important}";
    d.head?.append(away);
    this.pill.onclick = () => this.toggle();
    this.panel = d.createElement("section");
    this.panel.className = "p3d-hostsheet";
    this.panel.setAttribute("role", "dialog");
    this.panel.setAttribute("aria-label", "8Ball Host AI assistant");
    this.panel.style.cssText = "position:fixed;right:12px;bottom:140px;z-index:61;" +
      "width:min(380px,calc(100vw - 24px));max-height:min(560px,70vh);" +
      "display:none;flex-direction:column;background:#0D120D;color:#EEF1E8;" +
      "border:1px solid #283528;border-radius:18px;overflow:hidden;" +
      "font:500 14px system-ui;box-shadow:0 12px 40px rgba(0,0,0,.55)";
    const head = d.createElement("div");
    head.style.cssText = "padding:14px 16px;border-bottom:1px solid #283528";
    head.innerHTML = "<strong>8Ball Host</strong> " +
      "<span style='background:#C6FF5A;color:#070A07;border-radius:999px;" +
      "padding:2px 8px;font-size:11px;font-weight:700'>AI HOST</span>" +
      "<div style='color:#A9B2A2;margin-top:6px;font-size:13px'>" +
      "I'm the 8Ball Host, an AI assistant - not a player or a human.</div>";
    this.list = d.createElement("div");
    this.list.style.cssText = "padding:12px 16px;overflow-y:auto;display:flex;" +
      "flex-direction:column;gap:8px";
    const chips = d.createElement("div");
    chips.style.cssText = "display:flex;flex-wrap:wrap;gap:6px;padding:0 16px 10px";
    for (const [label, q] of TOPICS) {
      const c = d.createElement("button"); c.textContent = label;
      c.style.cssText = "background:#161F16;color:#EEF1E8;border:1px solid #283528;" +
        "border-radius:999px;padding:6px 12px;cursor:pointer;font:600 12px system-ui";
      c.onclick = () => this.ask(q); chips.appendChild(c);
    }
    const row = d.createElement("div");
    row.style.cssText = "display:flex;gap:8px;padding:12px 16px;" +
      "border-top:1px solid #283528";
    this.input = d.createElement("input");
    this.input.placeholder = "Ask about rules, shop, safety...";
    this.input.maxLength = 300;
    this.input.style.cssText = "flex:1;background:#161F16;color:#EEF1E8;" +
      "border:1px solid #283528;border-radius:999px;padding:10px 14px";
    const send = d.createElement("button"); send.textContent = "Send";
    send.style.cssText = "background:#C6FF5A;color:#070A07;border:0;" +
      "border-radius:999px;padding:10px 16px;font-weight:700;cursor:pointer";
    send.onclick = () => { const v = this.input.value.trim();
      if (v) { this.input.value = ""; this.ask(v); } };
    this.input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") send.onclick();
      if (e.key === "Escape") this.close(); });
    row.append(this.input, send);
    this.panel.append(head, this.list, chips, row);
    d.body.append(this.pill, this.panel);
    // Step506 defect6: navigation closes the panel. View
    // changes close it via main3d's viewState seam; browser
    // back/forward and Escape close it here too, so it never
    // floats over the screen the player moved to.
    const win = d.defaultView ||
      (typeof window !== "undefined" ? window : null);
    if (win && typeof win.addEventListener === "function") {
      win.addEventListener("hashchange", () => this.close());
      win.addEventListener("popstate", () => this.close());
    }
    if (typeof d.addEventListener === "function") {
      d.addEventListener("keydown", (e) => {
        if (e && e.key === "Escape" && this.openState) this.close();
      });
    }
  }
  _row(text, bot) {
    const r = this.doc.createElement("div"); r.textContent = text;
    r.style.cssText = bot
      ? "background:#161F16;border-left:3px solid #C6FF5A;border-radius:10px;padding:9px 12px"
      : "background:#20291A;border-radius:10px;padding:9px 12px;align-self:flex-end";
    this.list.appendChild(r); this.list.scrollTop = this.list.scrollHeight;
  }
  async ask(text) {
    this._row(text, false);
    const out = this.chatClient && this.chatClient.askHost
      ? await this.chatClient.askHost(text).catch(() => null) : null;
    if (out && out.ok && out.data) this._row(out.data.reply, true);
    else if (out && out.status === 429)
      this._row("Slow down a little - try again in a few seconds.", true);
    else this._row("I can't answer right now. Try a topic above.", true);
  }
  toggle() { this.openState ? this.close() : this.open(); }
  _syncAria() { this.pill.setAttribute("aria-expanded", String(this.openState)); }
  open() { this.openState = true; this._syncAria(); this.panel.style.display = "flex";
    if (!this.list.children.length)
      this._row("Ask me about rules, Practice, Shop, Inventory, safety or your account.", true);
    this.input.focus(); }
  close() { this.openState = false; this._syncAria(); this.panel.style.display = "none"; }
}

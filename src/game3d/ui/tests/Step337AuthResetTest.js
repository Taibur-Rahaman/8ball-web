// ============================================================
// STEP 337 AUTH PART C - Reset/Forgot same-to-same contract
// ============================================================
//
// FinalResetPassword is one board (request + Sent + after-link);
// the real flow splits it. Pins: no Sent card before a real send,
// icon-only back, non-italic title/CTA hooks, board labels and
// placeholders, dark SET NEW PASSWORD, strength hints and the
// 24-hour withdrawal pause kept, reduced-motion CSS present.
//
// Run: node src/game3d/ui/tests/Step337AuthResetTest.js

import fs from "node:fs";
import ForgotPasswordView from "../ForgotPasswordView.js";
import ResetPasswordView from "../ResetPasswordView.js";
import { makeNode as baseNode, walk, allText } from "./ProgressionUiTestSupport.js";

let passed = 0, failed = 0;
function check(name, cond, detail = "") {
    if (cond) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
}
const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");
const forgotSrc = read("../ForgotPasswordView.js");
const resetSrc = read("../ResetPasswordView.js");

function makeNode(tag) {
    const el = baseNode(tag);
    el.value = ""; el.parentNode = null;
    const append = el.appendChild.bind(el);
    el.appendChild = (c) => { c.parentNode = el; return append(c); };
    const appendMany = el.append.bind(el);
    el.append = (...cs) => { for (const c of cs) c.parentNode = el; return appendMany(...cs); };
    const replace = el.replaceChildren.bind(el);
    el.replaceChildren = (...cs) => { for (const c of cs) c.parentNode = el; return replace(...cs); };
    el.removeChild = (c) => { el.children = el.children.filter((x) => x !== c); c.parentNode = null; };
    return el;
}
function makeDocument() {
    const byId = new Map();
    const doc = {
        createElement(tag) {
            const node = makeNode(tag);
            Object.defineProperty(node, "id", {
                get: () => node._id || "",
                set: (v) => { node._id = v; byId.set(v, node); }
            });
            return node;
        },
        getElementById: (id) => byId.get(id) || null
    };
    doc.head = doc.createElement("head");
    doc.body = doc.createElement("body");
    return doc;
}
const byToken = (root, token) => {
    const found = [];
    walk(root, (n) => {
        if (String(n.className || "").split(/\s+/).includes(token)) found.push(n);
    });
    return found;
};
const one = (root, token) => byToken(root, token)[0] || null;
const settle = () => new Promise((r) => setTimeout(r, 0));
const ticker = { every: () => () => {} };

console.log("\nSTEP 337 AUTH RESET\n");

// ---- Forgot: request section only, no fake Sent ----
{
    const doc = makeDocument();
    const clock = { t: 1_000_000 };
    const client = { async forgotPassword() { return { ok: true }; } };
    const view = new ForgotPasswordView({ doc, client, now: () => clock.t, ticker });
    view.open({ email: "pat@x.io" });
    const text = allText(view.element);
    check("F1 board title + lead + Email label",
        /RESET PASSWORD/.test(text) && /Enter the email on your account/.test(text) &&
        byToken(view.element, "p3d-acct__label-text")[0].textContent === "Email");
    check("F2 no Sent card before sending",
        byToken(view.element, "p3d-acct__sent").length === 0 &&
        view.statusEl.style.display === "none" && !/Sent\./.test(text));
    const back = one(view.element, "p3d-acct__back");
    check("F3 back is icon-only with an aria label",
        back.getAttribute("aria-label") === "Back to log in" &&
        !back.children.some((c) => c.textContent === "Back"));
    check("F4 lime CTA wording + placeholder",
        view.sendButton.textContent === "SEND RESET LINK" &&
        view.inputEl.placeholder === "you@example.com");
    check("F5 no footer back link (board has none)",
        byToken(view.element, "p3d-acct__foot").length === 0);
    await view.submit();
    check("F6 Sent card only after a real send, bold Sent. + 30min once",
        byToken(view.element, "p3d-acct__sent").length === 1 &&
        /Sent\. \|\s+If that email has an account/.test(allText(view.statusEl)) &&
        /works once, for 30 minutes/.test(allText(view.statusEl)));
    view.close();
}

// ---- Reset: after-link section ----
{
    const doc = makeDocument();
    const client = {
        async checkReset() { return { ok: true, emailMasked: "pat•••@x.io" }; },
        async resetPassword() { return { ok: false, reason: "SAME_PASSWORD" }; }
    };
    const view = new ResetPasswordView({ doc, client, ticker });
    view.open("x".repeat(43));
    await settle();
    const text = allText(view.element);
    check("R1 board title + divider label",
        /RESET PASSWORD/.test(text) && /AFTER YOU TAP THE LINK/.test(text));
    const labels = byToken(view.element, "p3d-acct__label-text").map((n) => n.textContent);
    check("R2 sentence-case labels", JSON.stringify(labels) ===
        JSON.stringify(["New password", "Type it again"]), labels.join(","));
    check("R3 board placeholders",
        view.passwordInput.placeholder === "At least 8 characters" &&
        view.confirmInput.placeholder === "The same password");
    check("R4 dark SET NEW PASSWORD button",
        view.saveButton.textContent === "SET NEW PASSWORD" &&
        view.saveButton.className.includes("p3d-acct__dark"));
    check("R5 strength hints kept (meter + 3 rules)",
        !!view.meterEl && byToken(view.element, "p3d-acct__rule").length === 3);
    check("R6 footer signs-out + 24h withdrawal pause truth",
        /signs you out on every other device/.test(text) &&
        /Withdrawals pause for 24 hours/.test(text));
    const back = one(view.element, "p3d-acct__back");
    check("R7 back is icon-only", !!back &&
        !back.children.some((c) => c.textContent === "Back"));
    // Error path restores the board CTA wording (was SAVE PASSWORD).
    view.passwordInput.value = "Cueking2026!";
    view.confirmInput.value = "Cueking2026!";
    for (const fn of view.passwordInput.listeners.input || []) fn({});
    await view.save();
    check("R8 after an error the CTA still reads SET NEW PASSWORD",
        view.saveButton.textContent === "SET NEW PASSWORD");
    view.close();
}

// ---- CSS contract in both files ----
for (const [name, src] of [["Forgot", forgotSrc], ["Reset", resetSrc]]) {
    check(`C-${name} italic title, normal CTA + reduced motion (450E)`,
        /font-style:normal/.test(src) && /italic 800 28px/.test(src) && !/italic 900/.test(src) &&
        /prefers-reduced-motion:reduce/.test(src));
    check(`C-${name} landscape + wide breakpoints`,
        /min-width:700px/.test(src) && /min-width:1000px/.test(src));
}
check("C-Reset dark button gradient + border from geometry",
    /linear-gradient\(180deg,#182118/.test(resetSrc) && /#2F3F2F/.test(resetSrc));
check("C-Forgot lime button gradient from geometry",
    /#D9FF8C/.test(forgotSrc) && /#C6FF5A 45%/.test(forgotSrc) && /#A6E23A/.test(forgotSrc));
check("C-Forgot sent card colours from geometry",
    /#101A0C/.test(forgotSrc) && /#4C6A1E/.test(forgotSrc));

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exitCode = failed === 0 ? 0 : 1;

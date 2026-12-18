// ============================================================
// MAILER - the account emails, and nothing else
// ============================================================
//
// Three messages: a password reset link, an email verification
// code, and the notice that a password was changed. Three ways to
// deliver them, picked by MAIL_TRANSPORT:
//
//   smtp    production. Any provider that speaks SMTP - Resend,
//           Postmark, SendGrid, Mailgun, Amazon SES, Brevo and the
//           rest. Needs SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS
//           and MAIL_FROM. nodemailer is loaded only when a message
//           is actually sent this way.
//   outbox  development. Nothing leaves the machine: each message
//           is printed to the server console and kept in memory, so
//           whoever runs the server reads the link or code there.
//           Refused when NODE_ENV=production.
//   off     no delivery at all. Every send answers MAIL_UNAVAILABLE,
//           so the screen can say so instead of promising an email
//           that will never come.
//
// Unset, it is outbox outside production and off inside it: a
// production server never prints a reset link to its log.
//
// ---- WHERE A RESET LINK POINTS ----
//
// At APP_PUBLIC_URL, and never at the request's Host or Origin
// header. A link built from a header the caller controls is the
// classic password-reset poisoning: the attacker asks for a reset
// of the victim's account with their own Host, and the victim's
// token arrives pointing at the attacker's site. Outside production
// the first ALLOWED_ORIGINS entry or the Vite dev server stands in;
// in production APP_PUBLIC_URL is required and must be https, and
// without it no reset link is sent at all.
//
// The token rides in the URL FRAGMENT (#reset=...). A fragment is
// never sent to a server - not to ours, and not in a Referer to
// anything the page loads - so the token is not in an access log.

export const MAIL_TRANSPORT = Object.freeze({
    SMTP: "smtp",
    OUTBOX: "outbox",
    OFF: "off"
});

export const MAIL_ERROR = Object.freeze({
    MAIL_UNAVAILABLE: "MAIL_UNAVAILABLE",
    MAIL_FAILED: "MAIL_FAILED"
});

export const BRAND = "8 Ball Pool Arena";

const DEV_PUBLIC_URL = "http://localhost:5173";
const OUTBOX_LIMIT = 50;

function clean(value) {
    return typeof value === "string" ? value.trim() : "";
}

function isProduction(env) {
    return clean(env.NODE_ENV) === "production";
}

/**
 * SMTP timeouts (Step 160, 2026-12-18): explicit, instead of
 * nodemailer's multi-minute defaults, so a hung provider fails
 * the send in seconds and the caller can say so. Each is
 * env-configurable in milliseconds; an unset, non-numeric or
 * non-positive value falls back to the default, the
 * SHUTDOWN_DRAIN_MS convention (config/deployment.js).
 *   SMTP_CONNECTION_TIMEOUT_MS  TCP connect        (10 s)
 *   SMTP_GREETING_TIMEOUT_MS    server greeting    (10 s)
 *   SMTP_SOCKET_TIMEOUT_MS      socket inactivity  (30 s)
 */
export const SMTP_TIMEOUT_DEFAULTS = Object.freeze({
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000
});

function timeoutMs(env, name, fallback) {
    const raw = env[name];
    if (raw === undefined || String(raw).trim() === "") {
        return fallback;
    }
    const text = String(raw).trim();
    if (!/^\d+$/.test(text) || Number(text) <= 0) {
        return fallback;
    }
    return Number(text);
}

/**
 * The public address of the game, with no trailing slash, or null
 * when none can be used.
 */
export function publicUrl(env = process.env) {

    const raw = clean(env.APP_PUBLIC_URL);
    const production = isProduction(env);

    if (raw) {
        let url;
        try {
            url = new URL(raw);
        } catch {
            return null;
        }
        if (production && url.protocol !== "https:") {
            return null;
        }
        if (url.protocol !== "https:" && url.protocol !== "http:") {
            return null;
        }
        return url.origin;
    }

    if (production) {
        return null;
    }

    const firstOrigin = clean(env.ALLOWED_ORIGINS).split(",")
        .map((s) => s.trim()).find(Boolean);

    if (firstOrigin) {
        try {
            return new URL(firstOrigin).origin;
        } catch {
            // fall through to the dev server
        }
    }

    return DEV_PUBLIC_URL;

}

/**
 * Reads the mail settings. `problems` lists, in words, anything
 * that stops the chosen transport working - shown once at boot.
 */
export function mailConfig(env = process.env) {

    const production = isProduction(env);
    const asked = clean(env.MAIL_TRANSPORT).toLowerCase();
    const problems = [];

    let transport;

    if (asked === MAIL_TRANSPORT.SMTP || asked === MAIL_TRANSPORT.OFF) {
        transport = asked;
    } else if (asked === MAIL_TRANSPORT.OUTBOX) {
        if (production) {
            problems.push("MAIL_TRANSPORT=outbox is refused in " +
                "production: it would print reset links to the log.");
            transport = MAIL_TRANSPORT.OFF;
        } else {
            transport = MAIL_TRANSPORT.OUTBOX;
        }
    } else {
        if (asked) {
            problems.push(`MAIL_TRANSPORT=${asked} is not smtp, outbox ` +
                "or off.");
        }
        transport = production ? MAIL_TRANSPORT.OFF : MAIL_TRANSPORT.OUTBOX;
    }

    const port = Number(clean(env.SMTP_PORT) || "587");

    const smtp = {
        host: clean(env.SMTP_HOST),
        port,
        secure: clean(env.SMTP_SECURE)
            ? clean(env.SMTP_SECURE) === "true"
            : port === 465,
        user: clean(env.SMTP_USER),
        pass: clean(env.SMTP_PASS),
        connectionTimeout: timeoutMs(env,
            "SMTP_CONNECTION_TIMEOUT_MS",
            SMTP_TIMEOUT_DEFAULTS.connectionTimeout),
        greetingTimeout: timeoutMs(env,
            "SMTP_GREETING_TIMEOUT_MS",
            SMTP_TIMEOUT_DEFAULTS.greetingTimeout),
        socketTimeout: timeoutMs(env,
            "SMTP_SOCKET_TIMEOUT_MS",
            SMTP_TIMEOUT_DEFAULTS.socketTimeout)
    };

    const from = clean(env.MAIL_FROM);

    if (transport === MAIL_TRANSPORT.SMTP) {
        for (const [name, value] of [["SMTP_HOST", smtp.host],
            ["SMTP_USER", smtp.user], ["SMTP_PASS", smtp.pass],
            ["MAIL_FROM", from]]) {
            if (!value) {
                problems.push(`${name} is not set.`);
            }
        }
        if (!Number.isInteger(port) || port <= 0 || port > 65535) {
            problems.push("SMTP_PORT is not a port number.");
        }
    }

    const url = publicUrl(env);

    if (url === null) {
        problems.push(production
            ? "APP_PUBLIC_URL must be set to the game's https address, " +
              "or no password reset link can be sent."
            : "APP_PUBLIC_URL is not a valid http(s) address.");
    }

    return {
        transport,
        publicUrl: url,
        from: from || `${BRAND} <no-reply@localhost>`,
        smtp,
        problems
    };

}

/** The reset link for a raw token. */
export function resetLink(base, token) {
    return `${base}/#reset=${encodeURIComponent(token)}`;
}

function escapeHtml(text) {
    return String(text)
        .replace(/&/g, "&amp;").replace(/</g, "&lt;")
        .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function htmlBody({ title, paragraphs, button, code, footer }) {

    const p = (text) =>
        `<p style="margin:0 0 14px 0;font:15px/1.5 Arial,sans-serif;` +
        `color:#2b3128">${escapeHtml(text)}</p>`;

    const action = button
        ? `<p style="margin:22px 0"><a href="${escapeHtml(button.href)}" ` +
          `style="display:inline-block;padding:14px 26px;border-radius:10px;` +
          `background:#8ED124;color:#0a0d06;font:bold 16px Arial,sans-serif;` +
          `text-decoration:none">${escapeHtml(button.label)}</a></p>`
        : "";

    const digits = code
        ? `<p style="margin:22px 0;font:bold 34px/1 'Courier New',monospace;` +
          `letter-spacing:8px;color:#0a0d06">${escapeHtml(code)}</p>`
        : "";

    return [
        "<!doctype html><html><body style=\"margin:0;background:#f1f3ee\">",
        "<div style=\"max-width:520px;margin:0 auto;padding:28px 20px\">",
        `<div style="font:bold 13px Arial,sans-serif;letter-spacing:2px;` +
            `color:#6EAB18">${escapeHtml(BRAND.toUpperCase())}</div>`,
        `<h1 style="margin:10px 0 18px 0;font:bold 24px/1.2 Arial,sans-serif;` +
            `color:#0a0d06">${escapeHtml(title)}</h1>`,
        ...paragraphs.map(p),
        action,
        digits,
        footer
            ? `<p style="margin:26px 0 0 0;font:13px/1.5 Arial,sans-serif;` +
              `color:#7E8779">${escapeHtml(footer)}</p>`
            : "",
        "</div></body></html>"
    ].join("");

}

/** The three messages. Plain text always; HTML alongside. */
export const templates = Object.freeze({

    passwordReset({ link, minutes }) {
        const lines = [
            "Someone asked to reset the password for your " +
                `${BRAND} account. If it was you, open this link to ` +
                "choose a new one:",
            link,
            `It works for ${minutes} minutes and only once.`,
            "If you didn't ask for this, ignore this email. Your " +
                "password stays as it is."
        ];
        return {
            subject: `Reset your ${BRAND} password`,
            text: lines.join("\n\n"),
            html: htmlBody({
                title: "Reset your password",
                paragraphs: [lines[0]],
                button: { href: link, label: "Choose a new password" },
                footer: `${lines[2]} ${lines[3]}`
            })
        };
    },

    verificationCode({ code, minutes }) {
        const lines = [
            `Your ${BRAND} verification code is:`,
            code,
            `Type it into the game to confirm this email address. ` +
                `It expires after ${minutes} minutes.`,
            "If you didn't create an account, you can ignore this email."
        ];
        return {
            subject: `Your ${BRAND} code: ${code}`,
            text: lines.join("\n\n"),
            html: htmlBody({
                title: "Confirm your email",
                paragraphs: [lines[0]],
                code,
                footer: `${lines[2]} ${lines[3]}`
            })
        };
    },

    passwordChanged({ holdHours }) {
        const lines = [
            `The password for your ${BRAND} account was just changed, ` +
                "and every device that was signed in has been signed out.",
            `Withdrawals are paused for ${holdHours} hours after a ` +
                "password change, to protect your balance.",
            "If this wasn't you, someone may have access to your " +
                "email. Secure your email account first, then reset " +
                "this password again."
        ];
        return {
            subject: `Your ${BRAND} password was changed`,
            text: lines.join("\n\n"),
            html: htmlBody({
                title: "Your password was changed",
                paragraphs: lines.slice(0, 2),
                footer: lines[2]
            })
        };
    }

});

/**
 * Builds a mailer.
 *
 * @param {object} [options]
 * @param {object} [options.env]
 * @param {Function} [options.smtpTransport] - for tests: given the
 *   smtp settings, returns { sendMail(message) }. Defaults to
 *   nodemailer, imported on first use.
 * @param {Function} [options.log]
 */
export function createMailer({
    env = process.env,
    smtpTransport = null,
    log = (line) => console.log(line)
} = {}) {

    const config = mailConfig(env);
    const outbox = [];
    let transporter = null;

    const smtpReady = config.transport === MAIL_TRANSPORT.SMTP &&
        config.problems.every((p) => !/^SMTP_|^MAIL_FROM/.test(p));

    const available = config.transport === MAIL_TRANSPORT.OUTBOX ||
        smtpReady;

    async function smtp() {
        if (transporter) {
            return transporter;
        }
        if (smtpTransport) {
            transporter = smtpTransport(config.smtp);
            return transporter;
        }
        const nodemailer = (await import("nodemailer")).default;
        transporter = nodemailer.createTransport({
            host: config.smtp.host,
            port: config.smtp.port,
            secure: config.smtp.secure,
            requireTLS: !config.smtp.secure,
            connectionTimeout: config.smtp.connectionTimeout,
            greetingTimeout: config.smtp.greetingTimeout,
            socketTimeout: config.smtp.socketTimeout,
            auth: { user: config.smtp.user, pass: config.smtp.pass }
        });
        return transporter;
    }

    /**
     * Sends one message. Never throws: the answer says whether it
     * went, and the reason if not. Logs never carry the body.
     */
    async function send({ to, subject, text, html }) {

        if (!available) {
            return { ok: false, reason: MAIL_ERROR.MAIL_UNAVAILABLE };
        }

        if (config.transport === MAIL_TRANSPORT.OUTBOX) {
            const message = { to, subject, text, html, at: new Date() };
            outbox.push(message);
            if (outbox.length > OUTBOX_LIMIT) {
                outbox.shift();
            }
            log("[mail:outbox] (development - nothing was sent)\n" +
                `  to: ${to}\n  subject: ${subject}\n\n` +
                text.split("\n").map((l) => `  ${l}`).join("\n") + "\n");
            return { ok: true };
        }

        try {
            const t = await smtp();
            await t.sendMail({ from: config.from, to, subject, text, html });
            return { ok: true };
        } catch (error) {
            // The provider's message can name the account or the
            // server's credentials; only its class goes to the log.
            log(`[mail] send failed: ${error && error.name ? error.name : "Error"}`);
            return { ok: false, reason: MAIL_ERROR.MAIL_FAILED };
        }

    }

    return {
        transport: config.transport,
        publicUrl: config.publicUrl,
        available,
        canSendLinks: available && config.publicUrl !== null,
        problems: config.problems,
        outbox,
        send
    };

}

let shared = null;

/** The server's mailer, built from process.env on first use. */
export function defaultMailer() {
    if (!shared) {
        shared = createMailer();
        for (const problem of shared.problems) {
            console.warn(`[mail] ${problem}`);
        }
        if (shared.transport === MAIL_TRANSPORT.OUTBOX) {
            console.warn("[mail] development outbox: account emails are " +
                "printed here instead of being sent.");
        } else if (!shared.available) {
            console.warn("[mail] no working mail transport: password " +
                "reset and email verification are unavailable until " +
                "MAIL_TRANSPORT=smtp and its SMTP_* settings are set.");
        }
    }
    return shared;
}

export default createMailer;

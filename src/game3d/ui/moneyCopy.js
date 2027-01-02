// ============================================================
// MONEY COPY (Step506 defects 1+11)
// ============================================================
//
// One truth for what the money rails mean in words, shared by
// home / login / profile / admin / wallet / deposit so the
// surfaces can never disagree again.
//
// The server word (GET /api/lobby/money-rails) is three
// booleans that matter here: depositsEnabled, payoutsEnabled
// and sandbox. Sandbox deposit ON is NOT real money: test
// funds have no cash value, payouts stay off, and real crypto
// must never be sent to a sandbox address. Copy that only
// knew "both rails open = live, anything else = deposits and
// payouts are off" went stale the day the sandbox deposit
// rail opened, so every state below is named explicitly.
//
// Unknown rails (null: boot, fetch failed) fail closed with
// the old demo wording - a rail is only claimed open when the
// server literally said so.

/** Normalise a rails word; null stays null (unknown). */
export function normalizeMoneyRails(rails) {
    return rails && typeof rails === "object"
        ? {
            depositsEnabled: rails.depositsEnabled === true,
            payoutsEnabled: rails.payoutsEnabled === true,
            demoTopupEnabled:
                rails.demoTopupEnabled === true,
            sandbox: rails.sandbox === true
        }
        : null;
}

// ---- the word before a balance ----
//
// "Demo", "Sandbox" or nothing. Each page used to be told one by
// one what the server said, and a page nobody told kept "Demo"
// while the page beside it said "Sandbox" (2 Jan 2027). Now the
// server's word is given out once, and everything that shows a
// balance follows it, also what is built later.

let railsNow = null;
const followers = new Set();

/** Gives the server's word to all that follow it. */
export function announceMoneyRails(rails) {
    railsNow = normalizeMoneyRails(rails);
    for (const follow of followers) follow(railsNow);
}

/**
 * `follow(rails)` is called at once if the server has spoken,
 * and with every later word.
 */
export function followMoneyRails(follow) {
    followers.add(follow);
    if (railsNow) follow(railsNow);
}

/** True only when the server says BOTH real rails are open. */
export function moneyLive(rails) {
    const r = normalizeMoneyRails(rails);
    return Boolean(r) && !r.sandbox &&
        r.depositsEnabled && r.payoutsEnabled;
}

/** Sandbox test deposit open (real money still off). */
export function sandboxDepositOpen(rails) {
    const r = normalizeMoneyRails(rails);
    return Boolean(r) && r.sandbox && r.depositsEnabled;
}

/**
 * The one status sentence for a rails word. `unknownText`
 * lets a surface keep its own fail-closed wording.
 */
export function moneyStatusLine(rails, unknownText) {
    const r = normalizeMoneyRails(rails);
    if (!r) {
        return unknownText ||
            "Demo now: deposits and payouts are off.";
    }
    if (moneyLive(r)) {
        return "Deposits and payouts are open.";
    }
    if (r.sandbox && r.depositsEnabled) {
        return "Sandbox test deposits are open. " +
            (r.payoutsEnabled
                ? "Sandbox payouts are test-only and " +
                    "real money is off - "
                : "Payouts are off and real money " +
                    "is off - ") +
            "test funds have no cash value. Do not send " +
            "real crypto to a sandbox address.";
    }
    if (r.sandbox) {
        return "Sandbox mode: test deposits are off, " +
            "payouts are off and real money is off - " +
            "test funds have no cash value.";
    }
    if (r.depositsEnabled && !r.payoutsEnabled) {
        return "Deposits are open. Payouts are off.";
    }
    if (!r.depositsEnabled && r.payoutsEnabled) {
        return "Deposits are off. Payouts are open.";
    }
    return "Demo now: deposits and payouts are off.";
}

/** Short deposit-action label for a rails word. */
export function depositActionLabel(rails) {
    const r = normalizeMoneyRails(rails);
    if (sandboxDepositOpen(r)) return "Sandbox deposit";
    return r && r.depositsEnabled
        ? "Deposit" : "Deposit soon";
}

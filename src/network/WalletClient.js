import AuthClient from "./AuthClient.js";

// ============================================================
// WALLET CLIENT
// ============================================================
//
// Authenticated read of the player's OWN wallet.
//
// Deliberately only knows two endpoints, both under /me:
//   GET /api/wallet/me               - the balance
//   GET /api/wallet/me/transactions  - the transaction history
// The /:userId routes still exist for dev tooling, but the frontend
// must never use them - /me takes no user parameter at all, so
// there is nothing for a bug or a tampered value to point at
// someone else's balance or history.
//
// Token storage is NOT duplicated here. AuthClient owns it.
//
// This class never computes a balance. It reports what the
// server said or it reports that it could not find out; there is
// no third option, because a number the client worked out for
// itself is not a balance.

// Same single source as AuthClient - see apiConfig.js.
import { API_BASE } from "./apiConfig.js";

export default class WalletClient {

    /**
     * Fetches the authenticated user's wallet.
     *
     * Never throws - a failure to read a balance must not take
     * down the result screen, and the caller needs to be able to
     * distinguish "no balance" from "zero balance".
     *
     * @returns {Promise<{ok: boolean, wallet?: object,
     *                     reason?: string}>}
     */
    static async getMyWallet() {

        let refreshed = false;

        for (;;) {

            const token = AuthClient.accessToken;

            if (!token) {
                return { ok: false, reason: "NO_TOKEN" };
            }

            let response;

            try {

                response = await fetch(`${API_BASE}/wallet/me`, {
                    method: "GET",
                    headers: {
                        Authorization: `Bearer ${token}`
                    }
                });

            } catch (error) {

                // Offline, DNS, CORS, server down.
                return {
                    ok: false,
                    reason: "NETWORK",
                    detail: error.message
                };

            }

            if (response.status === 401 && !refreshed) {

                // The access token may have expired between the
                // request and the server check. Rotate it once,
                // then retry the exact same authenticated read.
                try {
                    await AuthClient.refresh();
                } catch {
                    return {
                        ok: false,
                        reason: "UNAUTHENTICATED"
                    };
                }

                refreshed = true;
                continue;

            }

            if (response.status === 401) {
                return { ok: false, reason: "UNAUTHENTICATED" };
            }

            if (!response.ok) {

                return {
                    ok: false,
                    reason: "HTTP_" + response.status
                };

            }

            let body;

            try {
                body = await response.json();
            } catch {
                return { ok: false, reason: "MALFORMED" };
            }

            // A 200 with the wrong shape is a failure, not a wallet.
            // Balances must be present and numeric before anything
            // downstream is allowed to display them.
            const wallet = body && body.wallet;

            // Step453D cycle21: bonus fields ride along too.
            // The server row carries bonus_balance /
            // bonus_locked_balance (Step411), but this narrowing
            // dropped them, so the live wallet always showed
            // Bonus 0.00 and a wrong total, and the knockout
            // join dialog judged entry affordability on cash
            // alone. Absent (pre-081 payload) reads as 0 in
            // WalletModel; present-but-malformed is a bad
            // payload, never a guessed balance.
            const bonusOk = (v) => v === undefined ||
                v === null || Number.isFinite(Number(v));
            const valid =
                wallet &&
                Number.isFinite(Number(wallet.available_balance)) &&
                Number.isFinite(Number(wallet.locked_balance)) &&
                bonusOk(wallet.bonus_balance) &&
                bonusOk(wallet.bonus_locked_balance);

            if (!body || body.success !== true || !valid) {
                return { ok: false, reason: "MALFORMED" };
            }

            return {
                ok: true,
                wallet: {
                    availableBalance: Number(wallet.available_balance),
                    lockedBalance: Number(wallet.locked_balance),
                    bonusBalance: Number(wallet.bonus_balance ?? 0),
                    bonusLockedBalance:
                        Number(wallet.bonus_locked_balance ?? 0),
                    currency: wallet.currency || "USDT"
                }
            };

        }

    }

    /**
     * Fetches the authenticated user's ledger history.
     *
     * ---- CP215: THIS ENDPOINT ALREADY EXISTED ----
     *
     * GET /api/wallet/me/transactions is authenticated and takes
     * no user parameter, exactly like /me. Nothing was added to
     * the server for this - the read surface was already there
     * and simply had no client.
     *
     * Rows are returned RAW. Narrowing them to what a screen may
     * show is WalletModel's job, so the allowlist lives in one
     * place rather than being half-applied here.
     *
     * Never throws, for the same reason getMyWallet does not: a
     * statement that will not load must not take down the screen
     * that hosts it.
     *
     * @returns {Promise<{ok: boolean, transactions?: Array,
     *                     reason?: string}>}
     */
    static async getMyTransactions() {

        let refreshed = false;

        for (;;) {

            const token = AuthClient.accessToken;

            if (!token) {
                return { ok: false, reason: "NO_TOKEN" };
            }

            let response;

            try {

                response = await fetch(
                    `${API_BASE}/wallet/me/transactions`, {
                        method: "GET",
                        headers: {
                            Authorization: `Bearer ${token}`
                        }
                    });

            } catch (error) {

                return {
                    ok: false,
                    reason: "NETWORK",
                    detail: error.message
                };

            }

            if (response.status === 401 && !refreshed) {

                try {
                    await AuthClient.refresh();
                } catch {
                    return { ok: false, reason: "UNAUTHENTICATED" };
                }

                refreshed = true;
                continue;

            }

            if (response.status === 401) {
                return { ok: false, reason: "UNAUTHENTICATED" };
            }

            if (!response.ok) {
                return { ok: false, reason: "HTTP_" + response.status };
            }

            let body;

            try {
                body = await response.json();
            } catch {
                return { ok: false, reason: "MALFORMED" };
            }

            // A 200 carrying the wrong shape is a failure, not an
            // empty statement. An empty ARRAY is a legitimate
            // answer - a new player has no history - and the two
            // must not collapse into each other.
            if (!body || body.success !== true ||
                !Array.isArray(body.transactions)) {
                return { ok: false, reason: "MALFORMED" };
            }

            return { ok: true, transactions: body.transactions };

        }

    }


    // ---- DEPOSITS (NOWPayments rail, 2026-12) ----
    //
    // Both calls are presentation only. The server opens the
    // provider payment and owns every figure returned here; the
    // client shows the address and asks how the intent is doing.
    // Nothing here can credit a balance.

    static async _authed(path, init = {}) {
        let refreshed = false;
        for (;;) {
            const token = AuthClient.accessToken;
            if (!token) {
                return { ok: false, reason: "NO_TOKEN" };
            }
            let response;
            try {
                response = await fetch(`${API_BASE}${path}`, {
                    ...init,
                    headers: {
                        ...(init.headers || {}),
                        Authorization: `Bearer ${token}`
                    }
                });
            } catch (error) {
                return { ok: false, reason: "NETWORK", detail: error.message };
            }
            if (response.status === 401 && !refreshed) {
                try { await AuthClient.refresh(); } catch {
                    return { ok: false, reason: "UNAUTHENTICATED" };
                }
                refreshed = true;
                continue;
            }
            let body = null;
            try { body = await response.json(); } catch { body = null; }
            if (!response.ok) {
                return {
                    ok: false,
                    reason: (body && body.error) || ("HTTP_" + response.status),
                    status: response.status,
                    body
                };
            }
            return { ok: true, body };
        }
    }

    /**
     * Open a deposit of `amountUnits` (integer USDT units) and get
     * the provider address to pay. Resolves { ok, deposit } where
     * deposit = { intentId, reference, amount, expiresAt,
     * payAddress, payAmount, payCurrency, network }.
     */
    static async createDeposit(amountUnits) {
        const result = await WalletClient._authed("/payments/intents", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ amount: amountUnits, currency: "USDT" })
        });
        if (!result.ok) {
            return result;
        }
        const b = result.body || {};
        if (b.success !== true || !b.deposit || !b.deposit.payAddress) {
            return { ok: false, reason: "MALFORMED" };
        }
        return {
            ok: true,
            deposit: {
                intentId: b.intentId,
                reference: b.reference,
                amount: Number(b.amount),
                expiresAt: b.expiresAt,
                payAddress: b.deposit.payAddress,
                payAmount: b.deposit.payAmount,
                payCurrency: b.deposit.payCurrency,
                network: b.deposit.network
            }
        };
    }

    // ---- DEMO TOPUP (Wave24-C) ----
    //
    // Demo gateway only: the server 404s unless it was started
    // with PAYMENT_GATEWAY=demo + DEMO_TOPUP_ENABLED=true. Two
    // calls, mirroring a real gateway: open the topup (with an
    // idempotency key, so a double-tap cannot open two), then
    // ask the demo gateway to confirm it. The credit itself is
    // the server's webhook path; nothing here computes a balance.

    static async demoTopup(amountUnits) {
        const idempotencyKey =
            "demo-ui-" + Date.now().toString(36) + "-" +
            Math.random().toString(36).slice(2, 12);
        const created = await WalletClient._authed(
            "/payments/gateway/topups", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ amountUnits, idempotencyKey })
            });
        if (!created.ok) {
            return created;
        }
        const topup = created.body && created.body.topup;
        if (!topup || !topup.id || topup.demo !== true) {
            return { ok: false, reason: "MALFORMED" };
        }
        const confirmed = await WalletClient._authed(
            `/payments/gateway/topups/${
                encodeURIComponent(topup.id)}/demo-action`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ action: "confirm" })
            });
        if (!confirmed.ok) {
            return confirmed;
        }
        return {
            ok: true,
            outcome: confirmed.body && confirmed.body.outcome,
            topup: confirmed.body && confirmed.body.topup
        };
    }

    /** Step506 defect8: own recent deposits incl. expired. */
    static async listDeposits() {
        const result = await WalletClient._authed(
            "/payments/intents?limit=20");
        if (!result.ok) {
            return result;
        }
        const b = result.body || {};
        if (b.success !== true || !Array.isArray(b.deposits)) {
            return { ok: false, reason: "MALFORMED" };
        }
        return { ok: true, deposits: b.deposits };
    }

    static async getDeposit(intentId) {
        const result = await WalletClient._authed(
            `/payments/intents/${encodeURIComponent(intentId)}`);
        if (!result.ok) {
            return result;
        }
        const b = result.body || {};
        if (b.success !== true || !b.stage) {
            return { ok: false, reason: "MALFORMED" };
        }
        return { ok: true, deposit: b };
    }

    // ---- WITHDRAWALS (manual payout rail) ----
    //
    // The client asks; the server decides. Amount is integer units,
    // the address is validated server-side by the registered TRON
    // validator, and the reservation only moves funds available ->
    // locked. Sending happens later, by an operator, never here.
    //
    // Payouts are OFF today (empty server payout allowlist), so
    // addDestination honestly answers not-ok with
    // NETWORK_NOT_SUPPORTED (HTTP 503) and saves nothing; the
    // call stays wired so enabling payouts is a server decision,
    // not a client rebuild. Never treat a saved address here as
    // proof a payout can be sent.

    static async listDestinations() {
        const result = await WalletClient._authed("/payments/destinations");
        if (!result.ok) return result;
        const b = result.body || {};
        if (b.success !== true || !Array.isArray(b.destinations)) {
            return { ok: false, reason: "MALFORMED" };
        }
        return { ok: true, destinations: b.destinations, networks: b.networks || [] };
    }

    static async addDestination(address, network = "USDT_TRON") {
        const result = await WalletClient._authed("/payments/destinations", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ network, address })
        });
        if (!result.ok) return result;
        const b = result.body || {};
        if (b.success !== true || !b.destination) {
            return { ok: false, reason: b.error || "MALFORMED" };
        }
        return { ok: true, destination: b.destination };
    }

    static async requestWithdrawal(amountUnits, destinationId, idempotencyKey) {
        const result = await WalletClient._authed("/payments/withdrawals", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                amount: amountUnits, currency: "USDT", destinationId, idempotencyKey
            })
        });
        if (!result.ok) return result;
        const b = result.body || {};
        if (b.success !== true || !b.withdrawalId) {
            return { ok: false, reason: b.error || "MALFORMED" };
        }
        return { ok: true, withdrawal: b };
    }

    static async listWithdrawals() {
        const result = await WalletClient._authed("/payments/withdrawals");
        if (!result.ok) return result;
        const b = result.body || {};
        if (b.success !== true || !Array.isArray(b.withdrawals)) {
            return { ok: false, reason: "MALFORMED" };
        }
        return { ok: true, withdrawals: b.withdrawals };
    }

    static async cancelWithdrawal(withdrawalId) {
        const result = await WalletClient._authed(
            `/payments/withdrawals/${encodeURIComponent(withdrawalId)}/cancel`,
            { method: "POST" });
        if (!result.ok) return result;
        const b = result.body || {};
        if (b.success !== true) {
            return { ok: false, reason: b.error || "MALFORMED" };
        }
        return { ok: true };
    }

}

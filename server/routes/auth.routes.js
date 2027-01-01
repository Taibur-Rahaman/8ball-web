import express from "express";

import AuthController from "../controllers/AuthController.js";
import accountHandlers from "../controllers/AccountController.js";
import authenticate from "../middleware/authenticate.js";
import { requireCsrf } from "../middleware/csrf.js";
import { createLoginThrottle } from "../middleware/loginThrottle.js";
import pool from "../config/database.js";

const router = express.Router();

// ------------------------------------------------------------
// Public
// ------------------------------------------------------------
//
// ---- WHICH ROUTES NEED CSRF, AND WHY NOT ALL OF THEM ----
// CSRF protects endpoints that act on a cookie the browser
// attaches automatically. That is exactly refresh, logout and
// logout-all: they authenticate via the refresh cookie (or, for
// logout-all, a bearer token plus the session cookie), so a
// cross-site page could otherwise trigger them.
//
// register and login are deliberately NOT protected. They carry
// no cookie credential - they CREATE one - and the attacker
// would have to know the victim's password to forge anything
// meaningful. Requiring a CSRF token to log in would also mean
// a fresh visitor with no cookie could never authenticate,
// because there would be nothing to double-submit.

router.post("/register", AuthController.register);

// Wrong passwords are counted per account as well as per address
// (2026-12-08, middleware/loginThrottle.js): ten in fifteen minutes
// and that account's login is refused for the rest of the window.
export const loginThrottle = createLoginThrottle({
    // Step503: email + username of same account share one bucket.
    resolveKey: async (key) => {
        const r = await pool.query(
            "SELECT id FROM users WHERE LOWER(email) = $1 OR LOWER(username) = $1 LIMIT 1",
            [key]);
        return r.rows.length ? `uid:${r.rows[0].id}` : null;
    }
});

router.post("/login", loginThrottle, AuthController.login);

router.post("/refresh", requireCsrf(), AuthController.refresh);

router.post("/logout", requireCsrf(), AuthController.logout);

// ---- PASSWORD RESET (AccountRecoveryService) ----
//
// Public, and like register and login, no CSRF: no cookie is read.
// The input is an address, or a link's token plus a new password.
// The request answer is the same whether or not an account uses
// the address, and a link only works for 30 minutes and once.
router.post("/password/forgot", accountHandlers.forgotPassword);

router.post("/password/reset/check", accountHandlers.checkReset);

router.post("/password/reset", accountHandlers.resetPassword);

// ------------------------------------------------------------
// Authenticated
// ------------------------------------------------------------

router.get("/me", authenticate, AuthController.me);

// ---- EMAIL VERIFICATION ----
//
// Bearer-authenticated and about the token's own player only: send
// a code to the account's address, check one, or change an address
// that is not confirmed yet.
router.post("/email/send-code", authenticate, accountHandlers.sendCode);

router.post("/email/verify", authenticate, accountHandlers.verifyCode);

router.post("/email/change", authenticate, accountHandlers.changeEmail);

router.post(
    "/logout-all",
    requireCsrf(),
    authenticate,
    AuthController.logoutAll
);

export default router;

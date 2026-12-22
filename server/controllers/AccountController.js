import {
    requestPasswordReset,
    checkResetToken,
    resetPassword,
    sendVerificationCode,
    verifyEmailCode,
    changeEmail,
    RECOVERY_ERROR
} from "../services/AccountRecoveryService.js";

// ============================================================
// ACCOUNT CONTROLLER - reset links and verification codes
// ============================================================
//
// Thin: each handler passes ONE field from the body (an address, a
// token and a password, or a code) to AccountRecoveryService and
// answers with what it decided. The signed-in handlers act on
// req.userId from authenticate and never on an id from the body.
//
// Every answer is Cache-Control: no-store. Errors are
// { success: false, error: CODE } like the rest of the API; the
// screens turn the code into words.

const STATUS = Object.freeze({
    [RECOVERY_ERROR.INVALID_EMAIL]: 400,
    [RECOVERY_ERROR.MAIL_UNAVAILABLE]: 503,
    [RECOVERY_ERROR.MAIL_FAILED]: 502,
    [RECOVERY_ERROR.LINK_INVALID]: 400,
    [RECOVERY_ERROR.LINK_EXPIRED]: 410,
    [RECOVERY_ERROR.LINK_USED]: 410,
    [RECOVERY_ERROR.WEAK_PASSWORD]: 400,
    [RECOVERY_ERROR.SAME_PASSWORD]: 400,
    [RECOVERY_ERROR.NOT_FOUND]: 404,
    [RECOVERY_ERROR.ALREADY_VERIFIED]: 409,
    [RECOVERY_ERROR.RESEND_TOO_SOON]: 429,
    [RECOVERY_ERROR.INVALID_CODE]: 400,
    [RECOVERY_ERROR.NO_CODE]: 400,
    [RECOVERY_ERROR.CODE_EXPIRED]: 400,
    [RECOVERY_ERROR.CODE_WRONG]: 400,
    [RECOVERY_ERROR.CODE_LOCKED]: 400,
    [RECOVERY_ERROR.EMAIL_UNAVAILABLE]: 409,
    // Step 304: password-hash gate shed; link unspent.
    [RECOVERY_ERROR.SERVER_BUSY]: 503
});

function field(req, name) {
    const body = req.body;
    return body && typeof body === "object" ? body[name] : undefined;
}

function refuse(res, outcome) {
    const { success: _s, reason, ...extra } = outcome;
    if ((reason === RECOVERY_ERROR.RESEND_TOO_SOON ||
            reason === RECOVERY_ERROR.SERVER_BUSY) &&
        Number.isInteger(extra.retryAfterSeconds)) {
        res.set("Retry-After", String(extra.retryAfterSeconds));
    }
    return res.status(STATUS[reason] || 400).json({
        success: false, error: reason, ...extra
    });
}

/**
 * The six handlers, over an injectable service (tests pass doubles).
 */
export function createAccountHandlers(deps = {}) {

    const service = {
        requestPasswordReset,
        checkResetToken,
        resetPassword,
        sendVerificationCode,
        verifyEmailCode,
        changeEmail,
        ...deps
    };

    const handle = (name, failure, run) => async (req, res) => {
        res.set("Cache-Control", "no-store");
        try {
            return await run(req, res);
        } catch (error) {
            console.error(`[account] ${name} failed:`,
                error && error.message);
            return res.status(500).json({ success: false, error: failure });
        }
    };

    return {

        forgotPassword: handle("reset request", "RESET_REQUEST_FAILED",
            async (req, res) => {
                const outcome = await service.requestPasswordReset(
                    field(req, "email"));
                if (!outcome.success) {
                    return refuse(res, outcome);
                }
                // The same answer whether or not the address has an
                // account; the email, if any, is sent after this.
                return res.status(202).json({ success: true });
            }),

        checkReset: handle("reset link check", "RESET_CHECK_FAILED",
            async (req, res) => {
                const outcome = await service.checkResetToken(
                    field(req, "token"));
                return outcome.success
                    ? res.json(outcome) : refuse(res, outcome);
            }),

        resetPassword: handle("password reset", "RESET_FAILED",
            async (req, res) => {
                const outcome = await service.resetPassword(
                    field(req, "token"), field(req, "password"));
                return outcome.success
                    ? res.json(outcome) : refuse(res, outcome);
            }),

        sendCode: handle("code send", "CODE_SEND_FAILED",
            async (req, res) => {
                const outcome = await service.sendVerificationCode(req.userId);
                return outcome.success
                    ? res.json(outcome) : refuse(res, outcome);
            }),

        verifyCode: handle("code check", "CODE_CHECK_FAILED",
            async (req, res) => {
                const outcome = await service.verifyEmailCode(
                    req.userId, field(req, "code"));
                return outcome.success
                    ? res.json(outcome) : refuse(res, outcome);
            }),

        changeEmail: handle("email change", "EMAIL_CHANGE_FAILED",
            async (req, res) => {
                const outcome = await service.changeEmail(
                    req.userId, field(req, "email"));
                return outcome.success
                    ? res.json(outcome) : refuse(res, outcome);
            })

    };

}

export const accountHandlers = createAccountHandlers();

export default accountHandlers;

import express from "express";

// ============================================================
// RAW BODY CAPTURE - SCOPED, PROVIDER NEUTRAL, DORMANT
// ============================================================
//
// A signed webhook can only be verified against the EXACT bytes
// that arrived. JSON.stringify(req.body) is not those bytes and
// cannot be made into them: key order, number formatting
// (1.0 becomes 1), unicode escaping and insignificant whitespace
// are all lost the moment the body is parsed. Any one of those
// changes the digest, so a server that only has the parsed object
// can never verify a signature - it can only guess.
//
// So the bytes have to be kept at the moment they are read, and
// this is the mechanism that keeps them.
//
// ---- WHY NOT express.raw() GLOBALLY ----
// Replacing express.json() with express.raw() would hand every
// existing route a Buffer instead of an object, which breaks all
// of them. The capture is therefore mounted on ONE reserved path
// prefix, above the global JSON parser, and every other route
// reaches express.json() exactly as before.
//
// ---- WHY NOT THE json({ verify }) HOOK ----
// body-parser's verify callback would also give the raw bytes,
// but it fires on EVERY request to every route, holding a second
// copy of every request body in memory for the lifetime of the
// request. Buffering the entire API to serve one future endpoint
// is the wrong trade, and it widens rather than narrows the
// surface on which raw bytes exist.
//
// ---- WHY THE BYTES ARE COPIED OFF req.body ----
// On the currently installed body-parser, a second parser reached
// by the same request bails out at read.js:39-44 because
// onFinished.isFinished(req) is already true, so req.body keeps
// the Buffer this parser set. That behaviour is an INTERNAL of
// body-parser, not a documented contract, and an upgrade could
// change it without warning.
//
// The bytes are therefore also stored on a locked, non-enumerable
// property. Nothing downstream can overwrite it, reconfigure it,
// or sweep it into a log line or JSON response by iterating the
// request. WebhookSignatureTest pins both the property and the
// req.body behaviour, so an upgrade that changes either is a test
// failure rather than a silent verification bypass.
//
// ---- DORMANT ON PURPOSE ----
// This module reserves a path. It does not serve one. No route
// handler is mounted beneath RAW_BODY_PATH anywhere in this
// repository, so a request to it falls through to the 404
// handler exactly as any other unknown path does. Nothing here
// can move money, and nothing here can be called into existence
// without a route being added deliberately.

/**
 * The reserved prefix.
 *
 * Named for the FUNCTION, not for a provider. When a rail is
 * chosen, its adapter mounts beneath this prefix rather than
 * renaming it, so the parser boundary never moves.
 */
export const RAW_BODY_PATH = "/api/payments/webhook";

/**
 * Where the untouched bytes live.
 *
 * A Symbol would be tidier, but a string key is what makes this
 * greppable across the repository and assertable from a test that
 * does not import this module.
 */
export const RAW_BODY_PROPERTY = "rawBody";

/**
 * Maximum accepted body.
 *
 * Deliberately far below the default 100kb. Webhook payloads are
 * small, this path is unauthenticated by nature, and it is the
 * one endpoint on the server that anyone on the internet may POST
 * to without a token. A tight bound is the cheapest control
 * available; note it bounds one request, not the request RATE,
 * which is a separate gap recorded in the audit.
 */
export const RAW_BODY_LIMIT = "64kb";


/**
 * Reads the exact bytes captured for this request.
 *
 * Returns null when nothing was captured - a GET, a body-less
 * POST, or any path this middleware is not mounted on. Callers
 * must treat null as "cannot verify" and refuse, never as "empty
 * body".
 *
 * @param {object} request
 * @returns {Buffer|null}
 */
export function getRawBody(request) {

    if (!request) {
        return null;
    }

    const captured = request[RAW_BODY_PROPERTY];

    return Buffer.isBuffer(captured) ? captured : null;

}


/**
 * Body parser that keeps the bytes.
 *
 * `type: "*​/*"` on purpose: the content-type a provider sends is
 * its choice, and refusing to capture because the header was
 * unexpected would fail verification for a reason that has
 * nothing to do with authenticity.
 *
 * @param {object} [options]
 * @param {string|number} [options.limit]
 * @returns {function} express middleware
 */
export function rawBody({ limit = RAW_BODY_LIMIT } = {}) {

    const parser = express.raw({ type: "*/*", limit });

    return function captureRawBody(request, response, next) {

        parser(request, response, (error) => {

            if (error) {

                // A body over the limit, or an unreadable stream.
                // Handed to the existing error handler rather
                // than swallowed: a truncated body would verify
                // as inauthentic, which is a confusing way to
                // report "too large".
                return next(error);

            }

            // body-parser leaves req.body as {} when there was no
            // body at all. Only a real Buffer is captured, so
            // getRawBody() can distinguish "no bytes arrived"
            // from "zero bytes arrived".
            if (Buffer.isBuffer(request.body)) {

                Object.defineProperty(
                    request,
                    RAW_BODY_PROPERTY,
                    {
                        value: request.body,
                        writable: false,
                        configurable: false,
                        enumerable: false
                    }
                );

            }

            return next();

        });

    };

}


export default rawBody;

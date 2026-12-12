import { createHash } from "node:crypto";

/**
 * TRON (TRC-20) address validator.
 *
 * A TRON base58 address is Base58Check of 21 bytes: the 0x41
 * prefix and a 20-byte account id, followed by the first 4 bytes
 * of SHA-256(SHA-256(payload)). Encoded, that is 34 characters
 * starting with "T". The hex form (41 + 40 hex) is accepted by
 * isWellFormed and canonicalised to base58, so one address has one
 * stored spelling.
 *
 * No dependency: base58 decoding is a few lines and sha256 comes
 * from node:crypto. Reference: TRON developer docs, "Account
 * address format"; the vectors in TronAddressValidatorTest.
 */

export const TRON_NETWORK = "USDT_TRON";
export const IMPLEMENTATION = "TronAddressValidator";
export const VERSION = "1.0.0";

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const ALPHABET_INDEX = new Map([...ALPHABET].map((c, i) => [c, i]));
const BASE58_SHAPE = /^T[1-9A-HJ-NP-Za-km-z]{33}$/;
const HEX_SHAPE = /^41[0-9a-fA-F]{40}$/;

function sha256(buf) {
    return createHash("sha256").update(buf).digest();
}

function base58Decode(text) {
    let n = 0n;
    for (const c of text) {
        const v = ALPHABET_INDEX.get(c);
        if (v === undefined) return null;
        n = n * 58n + BigInt(v);
    }
    const bytes = [];
    while (n > 0n) {
        bytes.unshift(Number(n & 0xffn));
        n >>= 8n;
    }
    for (const c of text) {
        if (c !== "1") break;
        bytes.unshift(0);
    }
    return Buffer.from(bytes);
}

function base58Encode(buf) {
    let n = BigInt("0x" + buf.toString("hex"));
    let out = "";
    while (n > 0n) {
        out = ALPHABET[Number(n % 58n)] + out;
        n /= 58n;
    }
    for (const b of buf) {
        if (b !== 0) break;
        out = "1" + out;
    }
    return out;
}

/** The 21-byte payload of a valid base58 address, or null. */
export function decodeBase58Address(text) {
    if (typeof text !== "string" || !BASE58_SHAPE.test(text)) {
        return null;
    }
    const raw = base58Decode(text);
    if (!raw || raw.length !== 25 || raw[0] !== 0x41) {
        return null;
    }
    const payload = raw.subarray(0, 21);
    const check = sha256(sha256(payload)).subarray(0, 4);
    return check.equals(raw.subarray(21)) ? Buffer.from(payload) : null;
}

/** Base58Check of a 21-byte payload (0x41 + 20 bytes). */
export function encodeBase58Address(payload) {
    if (!Buffer.isBuffer(payload) || payload.length !== 21 || payload[0] !== 0x41) {
        return null;
    }
    const check = sha256(sha256(payload)).subarray(0, 4);
    return base58Encode(Buffer.concat([payload, check]));
}

export function isWellFormed(address) {
    if (typeof address !== "string") return false;
    const text = address.trim();
    if (HEX_SHAPE.test(text)) return true;
    return decodeBase58Address(text) !== null;
}

/** Always the base58 spelling. */
export function canonicalise(address) {
    const text = String(address).trim();
    if (HEX_SHAPE.test(text)) {
        return encodeBase58Address(Buffer.from(text, "hex"));
    }
    return decodeBase58Address(text) !== null ? text : null;
}

export const TronAddressValidator = Object.freeze({
    network: TRON_NETWORK,
    implementation: IMPLEMENTATION,
    version: VERSION,
    isWellFormed,
    canonicalise
});

export default TronAddressValidator;

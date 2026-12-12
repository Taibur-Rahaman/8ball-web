// TronAddressValidatorTest - the attestation evidence for the
// USDT_TRON payout validator (registerPayoutValidators.js cites
// this suite as its TEST_VECTORS verification).
import "./support/severApplicationDatabase.js";
import {
    isWellFormed, canonicalise, decodeBase58Address, encodeBase58Address,
    IMPLEMENTATION, VERSION, TRON_NETWORK
} from "../payments/TronAddressValidator.js";
import { tronValidatorIdentity, TRON_ATTESTATION, registerPayoutValidators }
    from "../payments/registerPayoutValidators.js";
import { acceptsEverything } from "../payments/ValidatorAttestation.js";
import TronAddressValidator from "../payments/TronAddressValidator.js";

let passed = 0, failed = 0;
function check(name, condition, detail = "") {
    if (condition) { passed += 1; console.log(`  PASS  ${name}`); }
    else { failed += 1; console.log(`  FAIL  ${name}${detail ? "  -> " + detail : ""}`); }
}

// Published addresses: the USDT TRC-20 contract, the TRON docs
// example account, and a well-known exchange hot wallet.
const VALID = [
    "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t",
    "TJCnKsPa7y5okkXvQAidZBzqx3QyQ6sxMW",
    "TLsV52sRDL79HXGGm9yzwKibb6BeruhUzy"
];
for (const a of VALID) {
    check(`V ${a} is well formed and canonical as given`, isWellFormed(a) && canonicalise(a) === a);
}
check("V-HEX the zero account in hex canonicalises to its base58 spelling",
    canonicalise("410000000000000000000000000000000000000000") === "T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb" &&
    isWellFormed("T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb"));
check("V-ROUNDTRIP decode then encode returns the same address",
    VALID.every((a) => encodeBase58Address(decodeBase58Address(a)) === a));

const INVALID = [
    ["a flipped last character (bad checksum)", "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6u"],
    ["one character short", "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6"],
    ["one character long", "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6tt"],
    ["an Ethereum address", "0xdAC17F958D2ee523a2206206994597C13D831ec7"],
    ["a Bitcoin address", "1A1zP1eP5QGefi2DMPTfTL5SMcEj3rKVzj"],
    ["a base58-illegal character 0", "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj60"],
    ["empty", ""],
    ["whitespace", "   "],
    ["a number", 12345],
    ["null", null],
    ["hex with the wrong prefix", "420000000000000000000000000000000000000000"]
];
for (const [label, a] of INVALID) {
    check(`I ${label} is refused`, isWellFormed(a) === false);
}
check("I-GENERIC the validator does not accept everything (the registry's own probe)",
    acceptsEverything(TronAddressValidator) === false);

const built = tronValidatorIdentity();
check("A1 the identity is a sha256 over implementation/version/network/posture",
    built.valid === true && /^[0-9a-f]{64}$/.test(built.identity));
check("A2 identity fields are the module's own constants",
    IMPLEMENTATION === "TronAddressValidator" && VERSION === "1.0.0" && TRON_NETWORK === "USDT_TRON");
check("A3 the attestation names this suite and TEST_VECTORS",
    TRON_ATTESTATION.verifiedBy === "TronAddressValidatorTest" && TRON_ATTESTATION.method === "TEST_VECTORS");
const quiet = { log() {}, error() {} };
const first = registerPayoutValidators({ log: quiet });
check("A4 registration with that evidence is VERIFIED", first.registered === true && first.state === "VERIFIED", JSON.stringify(first));
const again = registerPayoutValidators({ log: quiet });
check("A5 registering twice is refused, not duplicated", again.registered === false);

console.log(`\n  ${passed} passed, ${failed} failed\n`);
process.exitCode = failed === 0 ? 0 : 1;

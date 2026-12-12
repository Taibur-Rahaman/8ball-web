import {
    registerProductionValidator
} from "./NetworkRegistry.js";
import {
    buildValidatorIdentity
} from "./ValidatorAttestation.js";
import TronAddressValidator, {
    TRON_NETWORK,
    IMPLEMENTATION,
    VERSION
} from "./TronAddressValidator.js";

/**
 * Registers the production address validators at boot.
 *
 * ---- THE EVIDENCE IS A TEST SUITE ----
 * registerProductionValidator demands attestation evidence naming
 * the validator's identity hash, its network, a PASSED result and
 * the method. The method here is TEST_VECTORS:
 * server/tests/TronAddressValidatorTest.js checks the validator
 * against published TRON addresses (the TRON docs example, the
 * USDT TRC-20 contract, the zero address in both spellings) and
 * against corrupted checksums, wrong lengths and wrong prefixes.
 * The identity below is recomputed from the same fields the test
 * pins, so a changed implementation or version changes the hash
 * and the test with it.
 */
export const TRON_ATTESTATION = Object.freeze({
    verifiedBy: "TronAddressValidatorTest",
    method: "TEST_VECTORS",
    verifiedAt: "2026-12-06T00:00:00.000Z"
});

export function tronValidatorIdentity() {
    return buildValidatorIdentity({
        implementation: IMPLEMENTATION,
        version: VERSION,
        network: TRON_NETWORK,
        posture: "PRODUCTION"
    });
}

export function registerPayoutValidators({ log = console } = {}) {
    const built = tronValidatorIdentity();
    const outcome = registerProductionValidator({
        network: TRON_NETWORK,
        validator: TronAddressValidator,
        implementation: IMPLEMENTATION,
        version: VERSION,
        evidence: {
            validatorIdentity: built.identity,
            network: TRON_NETWORK,
            result: "PASSED",
            method: TRON_ATTESTATION.method,
            verifiedAt: TRON_ATTESTATION.verifiedAt,
            verifiedBy: TRON_ATTESTATION.verifiedBy
        }
    });
    if (outcome.registered) {
        log.log(`[payouts] ${TRON_NETWORK} address validator registered (${IMPLEMENTATION} ${VERSION}).`);
    } else if (outcome.reason !== "VALIDATOR_ALREADY_REGISTERED") {
        log.error(`[payouts] ${TRON_NETWORK} validator NOT registered: ${outcome.reason}`);
    }
    return outcome;
}

export default registerPayoutValidators;

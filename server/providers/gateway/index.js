// Gateway factory - Wave24-C. The config switch
// (config/gateway.js) decides which implementation the route
// gets; everything downstream speaks the PaymentGateway
// interface only.

import {
    describeGatewayPosture,
    GATEWAY_NAME
} from "../../config/gateway.js";
import { assertGatewayShape } from "./PaymentGateway.js";
import { createDemoGateway } from "./DemoGateway.js";
import { createNowPaymentsGateway }
    from "./NowPaymentsGateway.js";

/**
 * The gateway for this process, or null when the switch is off
 * (or demo is selected without its explicit flag). A selected
 * NOWPayments gateway is returned even while the rail is
 * OFF (createTopup refuses NOT_READY until every moneyRails
 * gate is set), so its webhook verify/parse shape is live
 * and testable before the rail opens.
 */
export function resolveGateway(env = process.env, deps = {}) {
    const posture = describeGatewayPosture(env);
    if (posture.demoEnabled) {
        return assertGatewayShape(
            createDemoGateway({ env, db: deps.db }));
    }
    if (posture.gateway === GATEWAY_NAME.NOWPAYMENTS) {
        return assertGatewayShape(
            createNowPaymentsGateway({
                env,
                fetchImpl: deps.fetchImpl,
                db: deps.db,
                openDeposit: deps.openDeposit,
                networks: deps.networks
            }));
    }
    return null;
}

export { describeGatewayPosture };

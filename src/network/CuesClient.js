// ============================================================
// CUE SHOP CLIENT (2026-12-08)
// ============================================================
//
// Talks to /api/cues. It sends a skin id and nothing else: the
// price, who is paying and whether they can afford it are the
// server's. Every call resolves to {ok, ...} or {ok: false, reason}
// and never throws.

import { authedRequest } from "./authedRequest.js";

// Step503: shared 401 refresh-retry (authedRequest).
function request(path, options = {}) {
    return authedRequest(path, options);
}

const id = (skinId) => encodeURIComponent(String(skinId || ""));

const CuesClient = {

    /** { equipped, skins: [{id, name, priceUnits, owned, equipped}] } */
    list() {
        return request("/cues");
    },

    /** Buy one skin from the balance. { skinId, priceUnits, availableUnits } */
    purchase(skinId) {
        return request(`/cues/${id(skinId)}/purchase`, { method: "POST" });
    },

    /** Play with a skin you own. { equipped } */
    equip(skinId) {
        return request(`/cues/${id(skinId)}/equip`, { method: "POST" });
    }

};

export default CuesClient;

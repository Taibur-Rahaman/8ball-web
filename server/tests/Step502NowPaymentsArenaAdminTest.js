import assert from "node:assert";
import { readFileSync } from "node:fs";
const html = readFileSync(new URL("../../public/admin/index.html", import.meta.url), "utf8");
// Arena Admin (public/admin) must expose the NOWPayments credential
// fields Sir pastes into; the in-game ProtoAdminView card alone is
// not reachable from /admin/.
assert(html.includes('data-tab="nowpayments"'), "nav tab missing");
assert(html.includes("views.nowpayments"), "view missing");
for (const k of ["apiKey","ipnSecret","payoutEmail","payoutPassword"])
  assert(html.includes(`"${k}"`), `field ${k} missing`);
assert(html.includes('api(`/admin/nowpayments`)'), "status GET missing");
assert(html.includes('method:"PUT"'), "save PUT missing");
assert(html.includes('type="${type}"') && html.includes('"password"'), "write-only password inputs missing");
assert(html.includes("leave blank to keep"), "blank-keeps-saved hint missing");
assert(html.includes("NOWPAYMENTS_CREDENTIAL_ENCRYPTION_KEY"), "encryption-key warning missing");
console.log("Step502 PASS");

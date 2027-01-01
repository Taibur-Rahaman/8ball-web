// Step504 NOWPayments sandbox audit pins.
import assert from "node:assert";
import { ipnCallbackUrl, createPayment } from "../providers/nowpayments/client.js";
import { toEnvelope } from "../providers/nowpayments/adapter.js";
import { openDeposit } from "../payments/DepositRailService.js";
import { setCredentials } from "../services/NowPaymentsCredentialService.js";
let n=0; const ok=(c,m)=>{assert.ok(c,m);n++;};
// callback resolution
ok(ipnCallbackUrl({NOWPAYMENTS_ENV:"sandbox"})==="https://staging.8ballx.site/api/payments/webhook","sandbox default callback");
ok(ipnCallbackUrl({})===null,"live no callback without origin");
ok(ipnCallbackUrl({PUBLIC_API_ORIGIN:"https://x.example/"})==="https://x.example/api/payments/webhook","origin callback");
ok(ipnCallbackUrl({NOWPAYMENTS_IPN_CALLBACK_URL:"https://cb.example/hook",PUBLIC_API_ORIGIN:"https://x.example"})==="https://cb.example/hook","explicit callback wins");
// waiting IPN actually_paid 0 -> envelope positive, not finalised
const waiting=Buffer.from(JSON.stringify({payment_id:123,payment_status:"waiting",price_amount:10,price_currency:"usdt",pay_amount:10,pay_currency:"usdttrc20",actually_paid:0,order_id:"ref-1"}));
const env1=toEnvelope(waiting);
ok(env1.valid && env1.envelope.amount===10_000_000 && env1.envelope.finalised===false,"waiting IPN ack-able, no credit");
const finished=Buffer.from(JSON.stringify({payment_id:123,payment_status:"finished",price_amount:10,price_currency:"usdt",pay_amount:10,pay_currency:"usdttrc20",actually_paid:10,order_id:"ref-1"}));
const env2=toEnvelope(finished);
ok(env2.valid && env2.envelope.amount===10_000_000 && env2.envelope.finalised===true && env2.envelope.currency==="USDT","finished IPN creditable");
// openDeposit defaults to sole sandbox network (UI sends none)
const calls=[];
const fakeDb={query:async(sql)=>{calls.push(sql);return{rows:[]}}};
// createIntent needs DB; instead verify refusal is NOT network by
// stubbing pool that fails intent creation after network gate.
const outcome=await openDeposit(1,{amount:10_000_000,currency:"USDT"},{
  env:{NOWPAYMENTS_ENV:"sandbox",NOWPAYMENTS_DEPOSIT_ENABLED:"true",NOWPAYMENTS_SANDBOX_DEPOSIT_NETWORKS:"USDT_TRON",NOWPAYMENTS_DEPOSIT_MAX_USDT:"100"},
  pool:{query:async()=>{throw new Error("db-stop")}}
}).catch(e=>({reason:"THREW:"+e.message}));
ok(outcome.reason!=="NETWORK_UNSUPPORTED","sandbox default network passes gate: "+JSON.stringify(outcome));
// credential validation atomicity: bad second field writes nothing
let writes=0;
const res=await setCredentials({query:async()=>{writes++;return{rows:[]}}},
  {apiKey:"long-enough-key",ipnSecret:"x"},1,
  {NOWPAYMENTS_CREDENTIAL_ENCRYPTION_KEY:Buffer.alloc(32,7).toString("base64")});
ok(res.ok===false && writes===0,"invalid field -> zero writes");
console.log(`Step504 PASS ${n}/${n}`);

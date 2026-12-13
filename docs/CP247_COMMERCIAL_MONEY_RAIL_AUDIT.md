# CP247 — Commercial Money-Rail Readiness & Production Money Boundary Audit

**Status: PARTIAL** — see §9 for exactly why, and what is missing.

---

## 1. The answer in one line

**The foundation is built. The rails are not connected, and
nothing in this repository can connect them.**

That is not a hedge. It is a measurement with a sharp edge, and
these four facts carry most of it:

| Evidence | Measured |
|---|---|
| Outbound HTTP anywhere in `server/` production code | **none** — no `fetch`, no `axios`, no `http.request`, no `node-fetch` |
| Payment or blockchain SDKs in `package.json` | **none** — the whole dependency list is rapier, bcryptjs, cors, dotenv, express, jsonwebtoken, pg, pixi.js, socket.io, socket.io-client, three |
| `resolveProvider()` | returns `NullPayoutProvider` on **both** branches — flipping `WITHDRAWAL_SEND_IMPLEMENTED` still fails closed |
| `DEPOSIT_ADAPTER_INTERFACE` | a frozen description of three method *names*. Nothing implements it |

A provider that cannot be called is a provider that is not there.

---

## 2. The six states, kept apart

The brief demanded six independently evidenced states. Exactly
**one** of them is true:

| State | Evidence | Status |
|---|---|---|
| Provider **contract** | `DEPOSIT_ADAPTER_INTERFACE`, `PayoutProviderContract` with outcomes, failures, dispositions, request fields | **GREEN** |
| Provider **adapter** | no module implements `verify`/`normalise`/`capability`; no outbound HTTP | **RED** |
| Provider **credentials** | no `*_API_KEY`, `*_PROVIDER_SECRET`, `PAYOUT_*` variable is read anywhere | **RED** |
| Provider **verification** | no `verifyProvider`, no attestation, nothing to attest | **RED** |
| Production **configuration** | `resolveProvider().implemented !== true` | **RED** |
| **Enabled rail** | `isSendAvailable() === false` | **RED** |

The only money secret read anywhere is `PAYMENT_WEBHOOK_SECRET`
— which authenticates an **inbound** event, not an **outbound**
call. The difference matters: one lets somebody tell us
something; the other lets us move money.

---

## 3. The deposit lifecycle, traced

```
POST /api/payments/intents          (authenticated)
  → validateIntentRequest           amount: safe positive integer
  → generateReference / hashReference   value never stored, only sha256
  → createIntent(userId, …)         refuses WALLET_NOT_FOUND without a wallet
                                    → deposit_intents row

POST /api/payments/                 (UNauthenticated webhook, by design)
  → webhookSecret() ............... 404 if unset
  → describeDepositPosture() ...... 404 if rail/provider/network incomplete
  → getRawBody() .................. 400 if absent
  → SIGNATURE_HEADER .............. 401 if absent
  → verifySignature(raw, sig, …)    timingSafeEqual, over raw bytes, before parsing
  → ingestPaymentEvent(envelope, { signatureVerified })
                                    authenticity is an ARGUMENT, defaulting to false
                                    payment_events UNIQUE (provider, external_id)
  → creditPaymentEvent(event, client)
                                    reads signature_verified FROM THE ROW
                                    → wallet credit + ledger row
```

**In production the path is closed at the second gate.**
`ingestionAllowed = ready || !production`, and `ready` requires
the rail, the provider and the network — none of which exists.
The webhook returns 404, which tells a scanner nothing.

Two design points worth recording because they are unusually
well done:

- **Authenticity is an argument, not a field.** There is no
  envelope property a sender could set to assert its own
  authenticity — the shape makes it unwritable rather than
  merely discouraged.
- **The credit boundary reads `signature_verified` from the
  stored row**, not from a parameter. An event written by hand,
  by an older build, or by a future adapter that forgot arrives
  `false` and is refused. That is the fail-closed direction.

---

## 4. The withdrawal lifecycle, and where it stops

```
POST /api/withdrawals               (authenticated)
  → requireSendCapability ......... 503 if not allowed
  → CP222 compliance gate
  → validateWithdrawalRequest       amount AND idempotencyKey both required
  → reserveWithdrawal(req.userId, …)
        available -= amount, locked += amount, ONE wallet row
        withdrawals row
  → ⟨ nothing ⟩
```

There is no submission stage. `WithdrawalService` names no
provider, calls no `submit`, and imports no payout adapter —
asserted lexically and confirmed behaviourally: after every
reservation, release and concurrent race this audit ran, **not
one withdrawal row reached a paid state and not one negative
ledger row exists.**

Measured properties:
- a reservation **writes no ledger row** — money held is not a transaction
- a release restores `available`, lowers `locked`, and still writes nothing
- ten concurrent reservations against a balance affording three: at most three win, the wallet never goes negative, the sum is conserved
- `MAX_ACTIVE_WITHDRAWALS` is enforced; the request past the limit moves nothing
- an **idempotency key is mandatory** — `MISSING_IDEMPOTENCY_KEY` is its own named refusal

---

## 5. The network ladder — every network on rung one

CP229's ladder has eight rungs and the ranking is monotonic.
Every one of the six known networks sits on **rung 1 (KNOWN)**
and no higher:

| Network | Known | Supported | Deposit allowed | Payout allowed | Destination validates |
|---|---|---|---|---|---|
| USDT_TRON | yes | no | no | no | no |
| USDT_ETHEREUM | yes | no | no | no | no |
| USDT_BSC | yes | no | no | no | no |
| USDT_POLYGON | yes | no | no | no | no |
| USDT_SOLANA | yes | no | no | no | no |
| USDT_ARBITRUM | yes | no | no | no | no |

The five states the brief warned against collapsing are kept
apart by the refusal vocabulary itself: an **unknown** network
and a **known-but-unsupported** one produce *different reasons*.

---

## 6. Findings worth acting on

### RED — real gaps, not absences of paperwork

1. **No destination ownership proof.** Nothing asks a user to
   prove they control the address they typed. An address in a
   form is an assertion, and a payout to a mistyped assertion is
   unrecoverable. This is the single highest-consequence gap
   found.
2. **No transaction monitoring.** No rule engine, no threshold,
   no velocity check, no suspicious-activity path anywhere in
   the server.
3. **No deposit adapter, no payout adapter.** Contracts only.

### Deliberate, documented absences (not defects)

- `DECISION_MAX_AGE_MS = null` — a compliance-decision staleness
  window nobody has agreed. Same reasoning CP189 used to refuse
  an invented recurrence threshold.
- `RECURRENCE_THRESHOLD = null` — unchanged by this audit.

---

## 7. The production readiness matrix

Evidence only. **EXTERNAL** = only a provider, regulator, legal
adviser, compliance vendor or credential owner can answer.

| Capability | Code | Provider | Config | Compliance | Operational | Status |
|---|---|---|---|---|---|---|
| Deposit | built | absent | unset | not configured | closed in prod | **RED** |
| Withdrawal (reservation) | built | n/a | n/a | gated | **working** | **YELLOW** |
| Withdrawal (payout) | contract only | absent | unset | not configured | closed | **RED** |
| USDT TRON | known only | absent | unset | — | — | **RED** |
| USDT Ethereum | known only | absent | unset | — | — | **RED** |
| USDT BSC | known only | absent | unset | — | — | **RED** |
| USDT Polygon | known only | absent | unset | — | — | **RED** |
| USDT Solana | known only | absent | unset | — | — | **RED** |
| USDT Arbitrum | known only | absent | unset | — | — | **RED** |
| KYC | check named, state modelled | — | — | **EXTERNAL** | — | **RED / EXTERNAL** |
| AML | check named, state modelled | — | — | **EXTERNAL** | — | **RED / EXTERNAL** |
| Sanctions | check named, state modelled | — | — | **EXTERNAL** | — | **RED / EXTERNAL** |
| Geofencing | `isAllowedJurisdiction`, allowlist empty | — | unset | **EXTERNAL** | — | **RED** |
| Transaction monitoring | **absent** | — | — | **EXTERNAL** | — | **RED** |
| Payout recovery | built and wired | absent | — | — | reaps zero | **YELLOW** |
| Reconciliation | built, hardened CP245–CP246 | n/a | n/a | n/a | running | **GREEN** |
| Alerting | built; transport `NOT_CONFIGURED` | — | unset | — | — | **YELLOW** |
| Backup/DR | CP226 built | — | unset | — | **not exercised here** | **YELLOW** |

**Both rails: `NOT_ENABLED`.**

---

## 8. Readiness is derived, never supplied

`MoneyRailReadiness` already existed (CP227), so this checkpoint
**audited and hardened it rather than building a second one that
could disagree**. Proven:

- passing `ready: true`, `enabled: true`, `providerVerified:
  true`, `compliancePassed: true` changes **nothing** — none is read
- `isAnyMoneyMovementEnabled()` cannot be told either
- the module touches no database, no wallet, no HTTP, and issues
  no INSERT/UPDATE/DELETE
- a test-provider name is recognised; a plausible real name is not
- eight dimensions, five states, no free text

Compliance refuses caller-supplied evidence the same way: a
record claiming `eligible: true, compliancePassed: true` is
**not** eligible.

---

## 9. Verification — and why this is PARTIAL

| Check | Result |
|---|---|
| CP247 suite | **173 assertions, 0 failed**, real PostgreSQL |
| Full regression | **197 suites, 16,585 assertions passed, 1 failed**, 52 pre-existing skips |
| The 1 failure | `TournamentFinalisationRecoveryE2ETest` — passes **4/4 standalone**, failed once only when run in sequence after `TournamentEscrowSecurityTest`. The known E2E teardown race CP244 documented. **Reproduced and documented, not weakened** |
| `npm audit` | **0 vulnerabilities** |
| ProductionGate, `NODE_ENV` unset | **33/33** |
| Production preflight | fails on `PAYMENT_WEBHOOK_SECRET` unset **in this sandbox** — an environment fact; CP247 changed no configuration |
| `npm run build` | **ENVIRONMENT_BLOCKED** — Windows `node_modules`, lightningcss has no Linux binary here |

### Why PARTIAL rather than PASS

The brief's PASS bar is explicit, and two criteria are **not met**:

| Criterion | Required | Delivered |
|---|---|---|
| Assertions | 300+ | **173** |
| Mutants | 60+, all non-equivalent killed | **0 run** |

Phases 0–16 and 20 are complete and evidenced. **Phase 17
(mutation campaign) was not run at all**, and the suite is 127
assertions short. The brief says *"A passing code suite alone is
insufficient for PASS"* and *"Do not invent evidence"* — so this
reports PARTIAL with the exact shortfall rather than claiming a
bar it did not clear.

Nothing in §1–§8 depends on the missing work: every claim there
is backed by an assertion that ran.

---

## 10. What this audit does not claim

- It does not claim legal or regulatory compliance. Code names
  the checks and models their states; whether a person passed
  one is answerable only by a compliance vendor.
- It does not name a provider, or claim any provider supports
  USDT on any network, this jurisdiction, or a gambling use
  case. That is **EXTERNAL_VERIFICATION_REQUIRED**.
- It does not claim the backup/DR posture was exercised.
- It does not claim a PAID withdrawal path works — there isn't
  one, which is the finding.
- It does not claim production-scale behaviour from a scratch
  database.

---

## 11. Posture, after the audit

Byte-identical to the measurement taken before it began:

6 known networks · **0 supported** · 0 validators · 0 production
validators · 0 providers · 0 provider credentials · deposit rail
**false** · withdrawal send **false** · compliance policy
**false** · jurisdictions **[]** · 0 production approval
authorities, approvals, handoffs, executions and activations ·
**no real deposit** · **no real payout** · **no external provider
contacted** · **no money rail enabled** · physics untouched.

Nothing was staged and nothing was committed. CP247 added no
production module — the only files it wrote are its own test
suite and this document.

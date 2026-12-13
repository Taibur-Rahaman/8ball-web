# CP184 — Compliance Evidence Intake

**A register, not an argument.** CP183 (`docs/CP183_PROVIDER_COMPLIANCE_GATE.md`)
defined the gate: what must be asked, of whom, and why. CP184 is the structured
record those answers get written into — with provenance, so that a year from now
it is possible to tell the difference between *a provider said yes in writing*
and *we read something on a website*.

**Nothing in this document is a provider answer. No provider has been contacted.**
Every commercial cell reads `UNASKED`, `REJECTED` (where a published prohibition
already exists), or `INSUFFICIENT_EVIDENCE`. This document changed no production
code.

---

## 1. Current system safety boundary

Re-verified by execution at the time of writing, not copied forward:

| Fact | Value |
|---|---|
| `WITHDRAWAL_SEND_IMPLEMENTED` | `false` |
| `describeWithdrawalPosture({NODE_ENV:"production"}).creationAllowed` | `false` |
| `resolveProvider() === NullPayoutProvider` | `true` |
| `resolveProvider().implemented` | `false` |
| `isSendAvailable()` | `false` |
| Executable `provider.submit(` calls | **0** |
| Payout credentials / API keys | **0** |
| Outbound payout HTTP calls | **0** |
| `reapPayouts` production callers | **0** |
| Public destination routes | **0** |

**Terminology is inherited, not renamed.** This document uses the vocabulary the
code already defines: `WITHDRAWAL_STATE` (`RESERVED`, `SUBMITTING`, `SUBMITTED`,
`PAID`, `FAILED`, `REVIEW_REQUIRED`, `CANCELLED`), `TERMINAL_WITHDRAWAL_STATES`,
`HOLDING_WITHDRAWAL_STATES`, `TRANSITION_ACTOR`, `LOOKUP_STATUS`,
`RECOVERY_OUTCOME`, `DESTINATION_ERROR`, and `withdrawals.id` as the provider
operation identity (migration 012 §6).

---

## 2. The evidence record contract

Every answer entered into this register carries twelve fields. A row missing any
of them is not evidence.

| Field | Meaning |
|---|---|
| **Provider / entity** | The legal entity that would contract with us — not the brand. CP182b found brands spanning multiple entities with different terms (CoinPayments → PaidInSatoshi Inc. *or* Centauri Pay LLC; CoinsPaid → Dream Finance OÜ *and* Coinspaid Solutions OÜ). |
| **Question ID** | `Q1`–`Q20` from §4, or `J-A`–`J-J` from §3. |
| **Exact question** | Verbatim as sent. Paraphrase invalidates the answer. |
| **Answer** | Verbatim as received. Not summarised. |
| **Evidence source** | URL, document title + version/date, or email thread reference. |
| **Evidence date** | When the source was published *and* when it was retrieved. |
| **Named contact / channel** | Person and role, or the official compliance channel used. "Sales" is recorded as sales. |
| **Written / provider-authoritative** | One of: `WRITTEN_TO_OPERATOR` (addressed to us), `PUBLISHED_BINDING` (their own terms/AUP, binding but not addressed to us), `PUBLISHED_TECHNICAL` (developer documentation), `PUBLISHED_MARKETING` (never sufficient), `VERBAL` (never sufficient). |
| **Applicability to the actual operator** | Whether the answer was given against the §3 operator description of CP183, in our jurisdiction, for our product. |
| **Unresolved conditions** | What the answer is contingent on. |
| **Engineering consequence** | What changes in this repository if the answer holds. |
| **Status** | See below. |

### Allowed statuses

| Status | Meaning |
|---|---|
| `UNASKED` | Not yet put to the provider. |
| `REQUESTED` | Sent; no response yet. Record the date sent. |
| `ANSWERED` | Answered, unconditionally, against our description. |
| `CONDITIONAL` | Answered yes, subject to stated conditions. Conditions must be listed. |
| `REJECTED` | Answered no, or a published binding prohibition applies. |
| `INSUFFICIENT_EVIDENCE` | Something exists but does not meet the bar — silence, marketing, verbal, or an answer to a different question. |
| `NOT_APPLICABLE` | The question does not arise for this provider. |

**No other status may be used.** In particular there is no `SUPPORTED`,
`APPROVED`, `GREEN` or `PASS`. A provider is never promoted from
`INSUFFICIENT_EVIDENCE` without a new row carrying all twelve fields.

---

## 3. Licensing / jurisdiction evidence

**No jurisdiction is chosen here.** Every row below is the operator's own
homework, not a provider's.

### CURRENT OPERATOR — stated plainly

- **Licence: not established.** No jurisdiction of incorporation selected, no
  regulator approached, no application filed.
- **Player KYC: not implemented.** None.
- **AML transaction monitoring: not implemented.**
- **Sanctions screening: not implemented.**
- **Geofencing / jurisdiction restriction: not established.**
- **Responsible-gaming controls: not implemented.**
- **Blockchain analytics / destination screening: not implemented.**

### TARGET OPERATOR — hypothetical

A licensed real-money gaming operator, in a jurisdiction not yet selected, with
player KYC, AML monitoring, sanctions screening and geofencing in place.

> **The target state is never evidence of the current state.** A provider answer
> given about the target operator does not approve the current operator, and must
> not be recorded as though it did. CP183 §4 requires the questionnaire to be sent
> in both tenses for exactly this reason.

| ID | Question | Status | Counsel required | Note |
|---|---|---|---|---|
| **J-A** | Target operating jurisdiction | `UNASKED` | **Yes** | Not selected. Blocks J-B through J-J. |
| **J-B** | Gambling / skill-game licensing position | `UNASKED` | **Yes** | CP182b: no regulator publishes a billiards-wagering licence class. UK Gambling Act 2005 s.6 treats a game as chance-based even where *"an element of chance … can be eliminated by superlative skill"*. Malta alone has a "controlled skill game" route (Directive 6 of 2018). |
| **J-C** | Crypto / payment licensing implications | `UNASKED` | **Yes** | Curaçao CGA crypto guideline (June 2026): licensees *"must not themselves function as an exchange, payment services provider, or VASP"*. Whether holding player USDT balances crosses a VASP/CASP perimeter is unresolved. |
| **J-D** | Permitted player jurisdictions | `UNASKED` | **Yes** | Provider jurisdiction exclusions already known (§4) further constrain this. |
| **J-E** | Geofencing requirements | `UNASKED` | **Yes** | Whether the provider can enforce, or the operator must — questionnaire Q3 and CP183 item 10. |
| **J-F** | KYC / AML obligations | `UNASKED` | **Yes** | UK LCCP 12.1.1–12.1.2; threshold moves to **£2,000 from 30 June 2026**. EU AMLR (in force 10 July 2027) reportedly defines "gambling service" to include games of chance *"including those with an element of skill"* — **verify Arts. 2 and 19 against EUR-Lex.** |
| **J-G** | Sanctions screening | `UNASKED` | **Yes** | Gibraltar actively enforcing (2026 thematic review + settlement). |
| **J-H** | Responsible-gaming requirements | `UNASKED` | **Yes** | Required by every licensed regime researched. |
| **J-I** | Tax / accounting obligations | `UNASKED` | **Yes** | Not researched in CP182b. |
| **J-J** | Provider onboarding requirements | `UNASKED` | No | Depends on J-A and J-B; this is §4. |

**Additional items flagged in CP182b as requiring qualified counsel and not
answerable by any provider:** product characterisation (skill vs chance) per
jurisdiction; a US state-by-state survey against each state's test — note **NY
Penal Law §225.00(1)** catches a game whose outcome depends *"in a material
degree"* on chance, so a predominantly-skill game can still be a contest of
chance; **UIGEA 31 U.S.C. §5362**, which has **no general skill-game carve-out**
(the §5362(1)(E)(viii) exclusion fails once a real-money entry fee exists, and the
(ix) fantasy carve-out requires *multiple* real-world events); Wire Act exposure
after *NH Lottery v. Barr*, where the current DOJ position is **UNKNOWN**; and
**FinCEN FIN-2019-G001**, under which a crypto-settled gaming platform outside the
casino definition may still be a **money transmitter** under the BSA.

---

## 4. Provider evidence matrix

Ten providers × twenty questions. **Read the legend before the table.**

- `UNASKED` — the honest default. Nothing has been sent.
- `REJECTED` — a **published binding prohibition** already answers it. Recorded
  as evidence class `PUBLISHED_BINDING`. A written exception would be needed to
  change it; none has been sought.
- `ANSWERED` — **technical questions only**, where official developer
  documentation states the mechanism. Evidence class `PUBLISHED_TECHNICAL`,
  applicability **technical capability only**. Per rule 3 in §7, this establishes
  nothing about eligibility.
- `INSUFFICIENT_EVIDENCE` — documentation is silent, or the only source is
  marketing, or the complete published schema was read and the mechanism is
  absent (absence *observed*, which still requires written confirmation).
- `NOT_APPLICABLE` — does not arise.

### Question set

| ID | Question |
|---|---|
| Q1 | Will the provider onboard a licensed real-money skill-gaming operator? |
| Q2 | Does the provider permit USDT payouts to end users? |
| Q3 | Is the permission valid for the proposed operating jurisdiction? |
| Q4 | What licences/registrations must the operator hold? |
| Q5 | What player KYC/AML obligations must the platform satisfy? |
| Q6 | What sanctions-screening obligations apply? |
| Q7 | Does the provider require destination ownership verification? |
| Q8 | Which USDT networks are approved for payouts? |
| Q9 | Does the provider support an idempotency mechanism tied to the platform withdrawal operation? |
| Q10 | Can an unknown payout outcome be resolved deterministically using the platform's withdrawal operation identity? |
| Q11 | What API/webhook authentication is required? |
| Q12 | What payout states and terminal states exist? |
| Q13 | How are failed payouts handled? |
| Q14 | How are ambiguous/unknown payouts handled? |
| Q15 | What payout fees apply? |
| Q16 | Is the fee deducted from the withdrawal amount or charged separately? |
| Q17 | Can the provider supply transaction/reconciliation records? |
| Q18 | What retention period applies? |
| Q19 | What approval/KYB/EDD conditions apply? |
| Q20 | Can the provider confirm all of the above in writing from its compliance/onboarding function? |

### Status matrix

Legend: `U` = UNASKED · `A` = ANSWERED (technical, published) · `I` = INSUFFICIENT_EVIDENCE · `R` = REJECTED · `N` = NOT_APPLICABLE

| Provider | Q1 | Q2 | Q3 | Q4 | Q5 | Q6 | Q7 | Q8 | Q9 | Q10 | Q11 | Q12 | Q13 | Q14 | Q15 | Q16 | Q17 | Q18 | Q19 | Q20 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **BitGo** | **R** | A | N | N | U | U | U | I | A | A | A | I | I | I | U | U | I | U | U | U |
| **Zero Hash** | **R** | A | N | N | U | U | U | A | I | A | A | A | A | I | U | U | I | A | U | U |
| **CoinsPaid** | **R** | **N** | N | N | N | N | N | N | N | N | N | N | N | N | N | N | N | N | N | N |
| **Cryptomus** | U | A | U | U | U | U | U | A | A | A | A | A | A | I | U | U | I | U | U | U |
| **CoinPayments** | U | A | U | U | U | U | U | A | **I** | **I** | A | A | I | I | U | U | I | U | U | U |
| **Fireblocks** | U | A | U | U | U | U | U | I | A | A | A | A | I | A | U | U | I | U | U | U |
| **Copper** | U | A | U | U | U | U | **A** | A | **I** | A | A | A | I | I | U | U | I | U | U | U |
| **Anchorage** | U | A | U | U | U | U | **A** | A | A | **I** | A | A | I | A | U | U | I | U | U | U |
| **NOWPayments** | U | A | U | U | U | U | U | I | **I** | **I** | A | I | I | I | U | U | I | U | U | U |
| **OxaPay** | U | A | U | U | U | U | U | A | **I** | **I** | A | A | A | I | U | U | I | U | U | U |

**Every `U` is genuinely unasked. Every `A` is technical-only and establishes
nothing commercial. There is not one `ANSWERED` on Q1, Q3, Q19 or Q20 — the four
questions that would actually open the gate.**

### Recorded evidence behind the non-`U` cells

Each of these is a partial record. The full twelve-field form is completed when a
written answer arrives; until then, `Written/authoritative`, `Named contact`,
`Applicability` and `Unresolved conditions` are the fields that matter, and they
are why the status is what it is.

**Q1 — REJECTED, three providers.**

| Provider | Evidence | Class | Applicability |
|---|---|---|---|
| BitGo | Prohibited Uses and Practices Terms (updated May 2026): *"Gambling: Lotteries; bidding fee auctions; sports forecasting or odds making; fantasy sports leagues with cash prizes; Internet gaming; contests; sweepstakes; games of chance."* Extends to *"any third party that gains access to the Custodial Services through Client's account"*. Incorporated by reference into the Custodial Services Agreement §3.3(k). | `PUBLISHED_BINDING` | Binding on clients; **not addressed to this operator**. A licensing carve-out exists only in the separate Stablecoin Public Terms, not the custody terms. |
| Zero Hash | Restricted Business Activities List (updated June 2026), item 11 — identical wording. Item 14 adds *"any activities that zerohash determines in its sole discretion pose an elevated financial risk."* No published waiver route; only channel is `legal@zerohash.com`. | `PUBLISHED_BINDING` | Binds platform customers and entity end-users. The Kalshi relationship is **not** a precedent: CFTC-regulated designated contract market, and inbound funding rather than payouts. |
| CoinsPaid | *"Dream Finance OÜ … does not onboard new clients, open new accounts, enter into new client agreements, or expand the scope of services provided to existing clients."* MiCA CASP application under EFSA review, no decision issued. ToU and AML policy URLs now 301-redirect. | `PUBLISHED_BINDING` | Independent of our business model. Downstream questions `NOT_APPLICABLE`. |

**Q2 — CoinsPaid `NOT_APPLICABLE` on a second, independent ground:** USDT is
absent from its current supported-currency list entirely (USDC only). Asset
unavailability disqualifies before policy is reached.

**Q7 — destination ownership verification, two providers with published requirements.**

| Provider | Evidence | Engineering consequence |
|---|---|---|
| Copper | *"All outgoing withdrawal orders are only allowed to be made to addresses from the Address Book, that have passed the Travel Rule checks."* Address-book creation has an API, but Travel Rule clearance is routed through the UI. | Per-player address whitelisting at payout volume may not be automatable. Directly affects whether `withdrawal_destinations` can be the sole source of truth. |
| Anchorage | Quorum approval required **per trusted destination**. | Same concern, stronger: a human approval per payout address. |

Both are `ANSWERED` as published technical/operational facts. Whether they are
workable for end-user payouts is `UNASKED` and belongs with Q1.

**Q9 / Q10 — the two questions our recovery model depends on.**

CP158 criterion #1 recorded Q10 as **disqualifying if absent**: recovery from
`SUBMITTING` has no safe move without the ability to ask *"what happened to our
operation id"* before we hold theirs. `PayoutRecoveryWorker` asks by
`withdrawals.id` and only by it, and never calls `submit()`.

| Provider | Q9 mechanism | Q10 lookup | Status basis |
|---|---|---|---|
| Fireblocks | `externalTxId` (rejects duplicate, HTTP 400 code 1438, **stored permanently**) + `Idempotency-Key` header (**replays** saved response, **expires 24h**) | `GET /v1/transactions/external_tx_id/{externalTxId}` | Both `A` |
| Cryptomus | `order_id` — *"When we find an existing payout with order_id, we return its details, a new payout will not be created."* ⚠️ documented max **100** on create vs **32** on info | `POST /v1/payout/info` with `order_id` | Both `A`; length inconsistency is an unresolved condition |
| BitGo | `sequenceId` | `GET /…/transfer/sequenceId/{sequenceId}` | Both `A` |
| Zero Hash | `client_withdrawal_request_id` — *"unique per platform per 24-hour period"*, **optional**, duplicate-submission behaviour **undocumented** | `GET /withdrawals/requests?client_withdrawal_request_id=…` — list filter only, **60-day retention** | Q9 `I` (semantics undocumented), Q10 `A` with conditions |
| Copper | `externalOrderId` required, but *"should be unique"* — **enforcement not documented** | `GET /orders?orderTypes=withdraw&externalOrderId={id}` | Q9 `I`, Q10 `A` |
| Anchorage | `idempotentId` — *"save the request indefinitely … return the previously saved response"* (strongest replay semantics found) | **No read endpoint filters on it.** Recovery only by re-POSTing the idempotent request | Q9 `A`, Q10 `I` |
| CoinPayments | Complete request schema published (8 fields); **no idempotency field, no client reference.** Request→confirm is described as *"a window to validate or back out"*, not a duplicate guard | Provider UUID only; `memo` stored but **not queryable** | Both `I` — absence observed, not merely unstated |
| NOWPayments | `unique_external_id` exists but is **not documented as an idempotency key** and not documented as preventing duplicates | `GET /v1/payout/{payout_id}` — provider id only. Create→verify two-step compounds a timeout | Both `I` |
| OxaPay | **No idempotency field on payouts at all.** (Their *payment* endpoints do accept `order_id`; the omission is payout-specific) | `GET /payout/{track_id}` only; history has no merchant-id filter | Both `I` |

**Q8 — USDT payout networks (published; not a selection).** Zero Hash 12 networks,
all flagged *"Support in NY: No"*; Copper 12; Anchorage 10+ named variants;
Cryptomus TRON/BSC/ETH/POLYGON via `POST /v1/payout/services`; OxaPay six via live
`GET /v1/common/currencies`; CoinPayments six, all `offRamp`/`active`.
**Fireblocks, BitGo and NOWPayments are `I`** — asset tables are JavaScript-rendered
and were not extractable; runtime authority is their list-assets APIs.

**Q11 — API/webhook authentication (all published).** Cryptomus MD5 (not HMAC);
NOWPayments HMAC-SHA512 over key-sorted JSON; OxaPay HMAC-SHA512 over raw body;
CoinsPaid HMAC-SHA512 hex; CoinPayments HMAC-SHA256 Base64 over a composite
(BOM + method + URL + clientId + timestamp + raw body); Fireblocks detached JWS
**RSA RS512** with JWKS rotation; Copper HMAC-SHA256 **or ECDSA**; Zero Hash RSA
preferred / HMAC optional over `payload + timestamp`; Anchorage **Ed25519**, 60-second
signature validity. **Engineering consequence:** `verifySignature` is
direction-agnostic over raw bytes and is reusable inbound, but **no outbound
request signer exists** and several providers require one.

**Q17 — all ten `INSUFFICIENT_EVIDENCE`.** CP158 §11.3 requires a provider
statement or export comparable against the `withdrawals` table. **No provider's
export format was verified in CP182b.** This is a uniform gap.

---

## 5. Fee decision gate

**`FEE_POLICY_STATUS = UNRESOLVED`**

CP158 §14 recorded this as *"a hard prerequisite … criterion 9 must be settled
before any migration is written."* It is still unsettled, and CP182b resolved it
for no provider. Questionnaire items Q15 and Q16 exist to settle it.

### MODEL A — the player receives the full requested amount

```
withdrawals.amount           = what the player receives
provider fee + network fee   = absorbed by the platform, separately
```

`withdrawals.amount` is the payout. Fees become a platform expense with their own
accounting treatment, outside the player's ledger movement.

### MODEL B — fees are deducted from the requested amount

```
withdrawals.amount  = what the player requested
player receives     = amount − provider fee − network fee
```

`withdrawals.amount` is what **leaves**, and the player receives less.

**Neither model is selected.**

**Why this blocks a migration.** The two produce different `WITHDRAW` ledger
rows and different conservation arithmetic. Under Model B the schema may need to
record gross and net separately; under Model A it does not. Writing the migration
first and learning the model second means altering a money table that already
holds live reservations. Several providers offer only one of the two — Q15/Q16
establish which is even available.

**No accounting code is changed by this document.** `WalletService`,
`WithdrawalSettlementService` and `LedgerReconciliation` are untouched.

---

## 6. Network decision gate

**`PRODUCTION_USDT_NETWORK = UNSELECTED`**

The derivation rule, unchanged from CP158 §6 and CP182b, each step dependent on
the one above:

```
provider approval
      ↓
provider-supported USDT payout networks
      ↓
legal / compliance acceptance
      ↓
one production network
      ↓
destination validation
      ↓
payout adapter
```

**The network is not an independent choice; it is a consequence of the provider.**
CP158 derived this before any provider was researched; CP182b corroborated it
across ten providers' documentation.

### Hazards preserved from CP182b

1. **`USDT.BEP20` decimal behaviour differs across researched providers** —
   **18 decimals** at CoinPayments and Zero Hash versus **6** elsewhere. This
   platform's money is integer minor units; a precision mismatch on a payout path
   is a money defect, not a formatting one.
2. **`USDT0` variants must not be silently treated as native USDT.** BitGo
   `usdt0` and Anchorage `USDT0_*` are LayerZero-bridged assets. They are a
   different asset with a similar name.
3. **An EVM address shape does not identify the network.** A `0x…` address is
   valid on Ethereum, BSC, Polygon, Arbitrum, Optimism, Avalanche and others, and
   the four cannot be told apart by inspection. `withdrawal_destinations` stores
   `network` as a separate column precisely for this reason, and migration 013
   deliberately placed **no CHECK** on its value because no rail is chosen.
4. **Sending to the wrong network can be irreversible.** CP158 §6: USDT sent to a
   well-formed address on the wrong chain is *"irreversible and unrecoverable. No
   provider refunds it."* CP158's derived recommendation — **launch with exactly
   one network** — stands and is unexecuted.

---

## 7. Engineering gates

| Gate | Current status |
|---|---|
| Legal authority | **OPEN** |
| Provider written approval | **OPEN** |
| KYC/AML design | **OPEN** |
| Fee policy | **OPEN** |
| USDT network | **OPEN** |
| Destination policy | **OPEN** |
| Payout idempotency | **OPEN** |
| Unknown-outcome lookup | **OPEN** |
| Callback authentication | **OPEN** |
| Provider reconciliation | **OPEN** |
| Credentials | **CLOSED** |
| Provider submission | **CLOSED** |
| Withdrawal production enablement | **CLOSED** |

**`OPEN` means an unresolved external dependency — not progress, not permission.**
**`CLOSED` means deliberately unavailable in the codebase, and verified so in §9.**

The words `GREEN`, `PASS`, `APPROVED` and `READY` do not appear as statuses in
this document and must not be introduced. None of them would mean anything until
a provider's compliance function has written to us.

---

## 8. Evidence quality rules

These govern every future entry in §3 and §4.

1. **Official provider compliance/contract documentation outranks marketing.** A
   product page saying *"150+ iGaming partners"* is not a policy instrument; the
   terms of service is. Where they conflict, the terms govern and the conflict is
   itself recorded.
2. **Written provider approval outranks generic API capability.** An endpoint
   that can send USDT says nothing about whether they will let us use it.
3. **A provider's technical support for USDT does not establish gambling
   approval.** Every `ANSWERED` in §4 is technical-only and carries this caveat.
4. **A provider's gambling approval does not establish approval for this
   jurisdiction.** Q1 and Q3 are separate questions and are recorded separately.
5. **A licence in a hypothetical target jurisdiction does not establish that the
   current operator is licensed.** §3 keeps CURRENT and TARGET apart for this
   reason.
6. **"Unknown" is not "allowed."** `INSUFFICIENT_EVIDENCE` and `UNASKED` are
   refusals to conclude, not soft yeses.
7. **"Technically possible" is not "commercially approved."**
8. **No provider may be selected from the CP182b research alone.** That research
   read public documentation; it contacted nobody.
9. **No network may be selected before the provider and legal gates resolve.**
10. **No credentials may be introduced before approval.** Not in `.env.example`,
    not as a placeholder, not commented out.
11. **No payout implementation may begin before the required gates resolve.**

**Corollary on silence.** Fireblocks, Copper and Anchorage publish **no
acceptable-use policy with industry verticals at all** — their public terms govern
website conduct, and Anchorage's explicitly excludes custodial services. Silence
is recorded as `UNASKED`, never as permission. The answer lives in a private
negotiated agreement that nobody has requested.

---

## 9. Decision gate

Passing it requires, in order, and the first two are not engineering work:

1. **Legal characterisation** — gambling, betting, controlled skill game, or
   unregulated contest, per target jurisdiction. Requires qualified counsel.
   *Blocks everything below.*
2. **Licence path** — jurisdiction and regulator selected, application viable.
3. **Provider compliance approval** — Q1, Q3, Q19, Q20 `ANSWERED` or
   `CONDITIONAL` with satisfiable conditions, for at least one provider, against
   the CP183 §3 operator description.
4. **Network derived** — §6.
5. **Fee treatment established** — §5.
6. **Then, and only then:** schema decisions, provider adapter, and the two
   separate reviewed edits that arm sending — `WITHDRAWAL_SEND_IMPLEMENTED = true`
   **and** the second branch of `resolveProvider()`, which currently returns
   `NullPayoutProvider` in both branches so that flipping the constant alone
   cannot arm a payout.

---

## 10. Explicit statement

**No provider has been selected.**
**No provider has been contacted.**
**No network has been selected.**
**No fee model has been selected.**
**No licence is held and no licensing path is established.**
**No player KYC, AML monitoring, sanctions screening or geofencing exists.**
**Withdrawals remain disabled in production, and nothing in this repository can
cause funds to leave the platform.**

Nothing in this document upgrades any provider's status. Every commercial
question on every provider remains `UNASKED`, `REJECTED` or
`INSUFFICIENT_EVIDENCE`.

---

*CP184. Documentation and evidence intake only. No production code changed.*

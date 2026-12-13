# CP183 — Provider Compliance / Onboarding Gate

**Status: OPEN — no provider approached, no provider selected, no network selected.**

Research and documentation only. This checkpoint changed no production code.
Verified by MD5 against a baseline captured before the work began: all fourteen
payment-path files are byte-for-byte unchanged.

---

## 1. Purpose

CP182b established that the intersection of *"documented to support payout status
lookup by our own operation identity"* and *"documented as permitting real-money
gaming"* is, on published terms, **empty**. Every provider that satisfies the
technical criterion either prohibits gambling explicitly, restricts it, is not
onboarding, or is silent because the answer lives in a private contract.

That is not a problem more reading can solve. It is resolved by written answers
from provider compliance teams to a question nobody has yet asked them.

This document exists to make that question askable: a standard operator
description, a questionnaire, and an evidence table with the answers left blank.

**It is not an application. It is not a legal opinion. It contains no provider
response, because none has been sought.**

---

## 2. Current system safety boundary

Verified at the time of writing, by execution rather than by reading:

| Fact | Value |
|---|---|
| `WITHDRAWAL_SEND_IMPLEMENTED` | `false` |
| `describeWithdrawalPosture({NODE_ENV:"production"}).creationAllowed` | `false` |
| `.reason` | `WITHDRAWALS_UNAVAILABLE` |
| `resolveProvider() === NullPayoutProvider` | `true` |
| `resolveProvider().implemented` | `false` |
| `isSendAvailable()` | `false` |
| `submit()` / `lookup()` / `status()` | throw `PAYOUT_PROVIDER_NOT_IMPLEMENTED` |
| Provider credentials in source or `.env.example` | **0** |
| Executable `provider.submit(` calls | **0** |
| `PayoutRecoveryWorker` submit wiring | **0** — all 5 `submit` occurrences are comments stating none exists |
| `reapPayouts` production importers | **0** |
| Public destination routes | **0** |
| Outbound network calls under `server/` | **0** |
| HTTP client dependencies in `package.json` | **0** |
| `destinationId` on `reserveWithdrawal` | **optional**; omitted → `destination_id` stays `NULL` |

**What exists and works today:** a withdrawal *reservation* (available → locked,
no ledger row), owner cancellation, the seven-state lifecycle, the settlement and
review services, an optional immutable destination reference, a retry ceiling,
and a recovery worker that asks a rail what happened and can never tell one to
send. **What does not exist:** any way for money to leave the platform.

---

## 3. Standard operator description

*The text below is intended to be sent verbatim to a provider compliance team. It
deliberately claims nothing that is not currently true. Do not edit it to sound
more favourable — a provider's answer is only useful if it was given against an
accurate description.*

> **Product.** A web-based multiplayer 8-ball pool game. Players compete in
> 1v1 skill-based matches and in tournament competitions. Match outcomes are
> determined by player skill under a deterministic physics simulation; there is
> no random number generator, no house edge, and no wagering against the house.
>
> **Money model.** Players hold a platform wallet balance denominated in USDT
> (integer minor units). Players deposit USDT. To enter a match or tournament,
> each player's entry stake is moved from their available balance into an
> escrowed locked balance. On settlement the escrow is released to the winner.
> The platform may take a fee on settlement. Players may request withdrawal of
> their available balance to a blockchain destination they own.
>
> **What we are asking you to pay out.** Player winnings and player balances, in
> USDT, to player-owned blockchain addresses, one payout per withdrawal request.
>
> **Current compliance state — stated plainly, and not favourably.**
> - **No gambling or gaming licence is held, and no licensing path is
>   established.** We have not selected a jurisdiction of incorporation or a
>   regulator.
> - **No player KYC is implemented.** None.
> - **No AML transaction monitoring is implemented.**
> - **No sanctions screening is implemented.**
> - **No geofencing or jurisdiction restriction is implemented.**
> - **No blockchain analytics or destination screening is implemented.**
> - **No payout provider is integrated.** Outbound payouts are disabled at
>   source by a constant, and withdrawal *creation* is refused outright in
>   production. Nothing in the codebase can cause funds to leave the platform.
>
> **What we are asking.** Whether your firm would, in principle, onboard this
> business model once appropriately licensed — and if so, on what conditions.
> We are asking before building, specifically so that we do not build against a
> rail that will later refuse the business.

**Prohibited claims.** This description must never assert that the platform is
licensed, regulated, approved, legal, compliant, banked, or provider-approved.
None of those is supported by written evidence, and a provider approval obtained
against an inaccurate description is worth nothing.

---

## 4. Jurisdiction and licensing dependency (Phase 5)

Provider approval is not a free-standing answer. Every provider researched in
CP182b conditions onboarding on facts this project has not established.

| Dependency | Current state |
|---|---|
| Operator jurisdiction | **Not established** |
| Gambling / gaming licence | **Not established, no path selected** |
| Permitted player jurisdictions | **Not established** |
| Custody / payment regime | **Not established** |
| USDT network availability | **Derived from the provider — not chosen** |

**The questionnaire must therefore be asked in two tenses, and the distinction
must be visible to the provider:**

- **CURRENT STATE — licence not established.** This is what we are today.
- **TARGET STATE — licensed real-money gaming operator.** This is the condition
  under which we are asking whether the answer would be yes.

Asking a provider to approve a "licensed operator" while unlicensed would be
obtaining an approval under a false premise. It would also be useless: the
provider's compliance team would re-run the assessment at onboarding against the
actual licence, and the earlier answer would not bind them.

**CP182b recorded ten items requiring a qualified gambling/regulatory lawyer**,
including product characterisation per jurisdiction (skill vs chance), a US
state-by-state survey, Wire Act exposure after *NH Lottery v. Barr*, and whether
a crypto-settled skill-gaming platform is a FinCEN money transmitter. None of
those is answered by a provider questionnaire, and several must be answered
*before* the questionnaire can name a target jurisdiction.

---

## 5. Provider questionnaire

To be sent unanswered. **Do not pre-fill any cell. Do not infer an answer from
public documentation — public documentation is the reason this questionnaire
exists.** Where CP182b already found a published answer, that is recorded in §6
as *public evidence*, and the questionnaire still asks the question, because a
published policy page is not a written confirmation addressed to us.

### BUSINESS

1. Does your firm onboard licensed real-money **skill-gaming** operators?
2. Does your firm support online **1v1 skill-based billiards/pool wagering**
   specifically, as distinct from casino, sportsbook or lottery products?
3. Do you permit **player withdrawals/payouts** (as opposed to merchant
   settlement only)?
4. Do you permit **USDT-denominated player payouts**?
5. Do you require a specific gambling licence? Which regulators do you accept?
6. Which **operator jurisdictions** are accepted?
7. Are **Bangladesh-based operators** supported?
8. Are **Bangladesh-based end users** supported?
9. Are **US / EU / UK** end users supported?
10. Are restricted jurisdictions **configurable through provider controls**, or
    must the operator enforce them?

### COMPLIANCE

11. KYB requirements (documents, timeline, renewal).
12. UBO identification requirements and threshold.
13. Operator licensing evidence required, and at what stage.
14. **Player KYC**: do you perform it, do we, or both? What is the minimum
    dataset, and is it required before a first payout or before an account?
15. AML transaction-monitoring requirements placed on the operator.
16. Sanctions screening: who screens, against which lists, at what frequency?
17. Source-of-funds / source-of-wealth requirements and thresholds.
18. Suspicious-activity reporting: who files, to whom, under what regime?
19. Responsible-gaming requirements placed on the operator.
20. Record-retention period and format.

### CUSTODY

21. Custodial or non-custodial?
22. Who controls the private keys / signing material?
23. Who authorises a payout, and is per-payout human approval required?
24. Can the provider freeze funds? Under what documented conditions?
25. Can the provider reverse or freeze a payout **after submission**?
26. Are customer funds segregated? At wallet level or ledger level within an
    omnibus structure?
27. Bankruptcy / insolvency treatment of held balances.
28. Which jurisdictions is custody offered from, and under which licence?

### PAYOUT

29. USDT payout support — confirm outbound, not just acceptance.
30. Supported USDT **payout** networks (this is narrower than the deposit set).
31. Minimum payout, per network.
32. Maximum payout, per network.
33. Daily limits.
34. Velocity limits and rate limits.
35. Payout approval workflow — automatic, quorum, or manual?
36. Payout API: endpoint, auth model, request signing requirements.
37. **Deterministic client operation ID** — can we supply our own identifier?
    Ours is `withdrawals.id`, a server-generated v4 UUID, immutable, one per
    withdrawal forever. Maximum length accepted?
38. **Idempotency semantics** — does a repeated create with the same identifier
    (a) replay the original response, (b) reject with an error, or (c) create a
    second payout? State which. Is the guarantee time-limited?
39. **Lookup by client operation ID** — can we ask "what happened to *our*
    identifier X" without already holding your identifier? Endpoint and
    parameters. **This is the single question on which our crash-recovery model
    depends; if the answer is no, no amount of other capability substitutes.**
40. Transaction hash retrieval — field name, and at which lifecycle stage it
    becomes available.
41. **Unknown-outcome recovery** — what is the documented procedure when our API
    call times out and we do not know whether a payout was created?
42. Retry semantics — which HTTP statuses are safe to retry, and with what
    backoff?
43. Webhook support — which events, and is delivery at-least-once?
44. Webhook signature mechanism — algorithm, key type, exactly which bytes are
    signed.
45. Webhook replay protection — timestamp, nonce, or event id?
46. Payout status lifecycle — full state list and which states are terminal.
47. Failed payout semantics — are funds returned to our balance automatically,
    and is failure ever non-final?
48. Manual-review semantics — what triggers it, who resolves it, what is the
    SLA, and what is the resolved outcome vocabulary?

### ACCOUNTING

49. Provider transaction export — format and coverage.
50. Statement / export API — endpoint and retention window.
51. Reconciliation fields present in the export.
52. Timestamps — which events are stamped, in which timezone, at what precision.
53. Provider transaction ID — stable from acceptance through confirmation?
54. Network transaction hash in the export.
55. Fee reporting — itemised per payout?
56. Exchange / conversion reporting, if any conversion occurs.
57. Settlement reporting and settlement timing (T+0, T+1, other).

### FEES

58. Who pays the **network** fee?
59. What is the **provider** payout fee?
60. Fee currency.
61. **Does the requested withdrawal amount equal the amount the player
    receives?** Yes or no.
62. Are fees **deducted from** the payout or **charged separately** to the
    operator balance?
63. Exact accounting semantics — worked example, gross and net, for a single
    USDT payout.

---

## 6. Provider evidence table

Classification uses **only** the six permitted labels. A provider is never
silently upgraded from UNKNOWN. Public evidence is from CP182b (September 2026);
**no provider has been contacted, so every "compliance answer" cell is empty.**

| Provider | Classification | Public evidence (CP182b) | Unanswered compliance question | Technical status |
|---|---|---|---|---|
| **BitGo** | **PUBLICLY PROHIBITED** | Prohibited Uses (May 2026): *"Gambling: … Internet gaming; contests; sweepstakes; games of chance."* Extends to *"any third party that gains access … through Client's account"* | Whether any licensed-operator exception exists outside the Stablecoin Terms carve-out | Lookup by our id: **supported** (`sequenceId`) |
| **Zero Hash** | **PUBLICLY PROHIBITED** | Restricted Business Activities item 11, identical wording. No published waiver route | Whether `legal@zerohash.com` recognises any exception for licensed skill-gaming | Lookup by our id: **supported** (list filter, 60-day retention) |
| **CoinsPaid** | **NOT ONBOARDING** | *"does not onboard new clients, open new accounts, enter into new client agreements"*; MiCA CASP application under EFSA review. ToU and AML policy URLs now redirect | Moot while not onboarding | **USDT not supported at all** (USDC only) — independently disqualifying on the asset |
| **Cryptomus** | **PRIVATE COMPLIANCE ANSWER NEEDED** | AML policy refuses *"unlicensed gambling services organization"*; *"online gambling"* is an automatic high-risk factor triggering EDD. Excludes US, Russia, Japan + ~35 countries | Whether a *licensed* operator is acceptable, and on what EDD conditions | Lookup by our id: **supported** (`order_id`); idempotency documented as duplicate-preventing. ⚠️ `order_id` length inconsistency (100 create / 32 info) |
| **CoinPayments** | **PRIVATE COMPLIANCE ANSWER NEEDED** | User Agreement permits *"online gaming transactions expressly authorized by law in the jurisdiction of both the sender and the recipient"*; discretionary catch-all. KB names "gambling accounts" as a supported pattern | Which entity would contract with us (PaidInSatoshi vs Centauri Pay — **the Centauri agreement was not retrieved and its gambling clause is unverified**), and whether our jurisdictions satisfy the both-ends test | **TECHNICAL GAP** — no documented idempotency; no lookup by our id (`memo` is stored but not queryable) |
| **Fireblocks** | **PRIVATE COMPLIANCE ANSWER NEEDED** | **No public acceptable-use policy exists.** Public ToU governs the website only. Answer lives in the private MSA | Whether an iGaming/skill-gaming operator is an acceptable vertical under the MSA | Lookup by our id: **supported** (`GET /v1/transactions/external_tx_id/{id}`); two idempotency mechanisms, `externalTxId` stored permanently |
| **Copper** | **PRIVATE COMPLIANCE ANSWER NEEDED** | No vertical AUP; public ToU is an IT/software acceptable-use clause. Institutional-only: *"Any request … from any other person will be declined"* | Whether an iGaming operator is an eligible client segment; whether we meet the institutional threshold | Lookup by our id: **supported** (`externalOrderId` filter). ⚠️ uniqueness *"should be"* — **enforcement not documented**. Travel-Rule address whitelisting routed through the UI |
| **Anchorage** | **PRIVATE COMPLIANCE ANSWER NEEDED** | No public AUP; public ToS explicitly excludes custodial services. Marketing: *"not marketed to residents outside the US and Singapore"* | Whether a gaming operator can open a bank relationship | **TECHNICAL GAP** — no lookup by our id; recovery only by re-POSTing the idempotent request. Strongest replay semantics otherwise. No USDT in sandbox |
| **NOWPayments** | **PRIVATE COMPLIANCE ANSWER NEEDED** | ToS (31 Aug 2026) is **silent** on gambling; sole-discretion catch-all. A *marketing* page claims *"150+ iGaming partners"* — not a policy instrument. **ToS §15.1 excludes EU, UK, US, UAE and Russian residents/citizens** | Whether the marketing claim reflects an actual accepted vertical, in writing | **TECHNICAL GAP** — `unique_external_id` not documented as an idempotency key; no lookup by our id; create→verify two-step compounds a timeout |
| **OxaPay** | **PRIVATE COMPLIANCE ANSWER NEEDED** | ToS **silent** on gambling; binds use to *"the business originally submitted and approved"*. States it performs **no KYC/KYB**; **no AML policy document published**. **ToS excludes Bangladesh-registered operators**, plus US and territories, Hong Kong, Bolivia | Whether our declared business would be approved at registration; absence of an AML programme may itself be disqualifying for a licensed operator | **TECHNICAL GAP** — **no idempotency field on payouts at all**; no lookup by our id. (Their *payment* endpoints do accept `order_id`; the omission is payout-specific) |

**Questionnaire items 7 and 8 have one piece of evidence already in hand:**
OxaPay's terms name **Bangladesh** among excluded operator jurisdictions. No
other researched provider's public documents name Bangladesh either way —
NOWPayments excludes EU/UK/US/UAE/Russia; Cryptomus excludes US/Russia/Japan and
~35 others; CoinPayments publishes a 15-country blocklist not including
Bangladesh. **Operator and end-user jurisdiction must be stated in the
questionnaire, not assumed.**

---

## 7. Required written confirmations (Phase 4)

**The decisive question, to be asked verbatim:**

> *"Will you onboard a licensed real-money skill-gaming operator whose platform
> allows users to wager USDT on 1v1 online billiards/pool matches and withdraw
> USDT winnings to verified player-owned blockchain destinations?"*

For each provider, the required evidence set is A–M:

| | Evidence required |
|---|---|
| A | Written confirmation that this business model is eligible |
| B | Required gambling licence and accepted regulators |
| C | Accepted operator and end-user jurisdictions |
| D | KYB requirements |
| E | Player KYC requirements — and who performs them |
| F | AML requirements placed on the operator |
| G | Supported USDT **payout** networks |
| H | Payout API and idempotency model |
| I | Deterministic payout lookup **by our operation id** |
| J | Custody requirements |
| K | Transaction reconciliation / export capability |
| L | Fee treatment (see §8) |
| M | Production approval process |

**What does not count as evidence:**

- a marketing statement;
- a general claim that "crypto payments are supported";
- a payment-processing integration page;
- an industry list on a website;
- a sales representative's verbal assurance;
- silence in a terms-of-service document.

The answer must address the **actual wagering use case**, from a named person in
compliance, in writing, referencing the operator description in §3.

---

## 8. Fee-treatment dependency (Phase 7)

CP158 §14 recorded this as *"a hard prerequisite … criterion 9 must be settled
before any migration is written."* It remains unsettled. CP182b did not resolve
it for any provider.

**Two models. Neither is selected here.**

### MODEL A — the player receives the full requested amount

```
withdrawals.amount        = what the player receives
provider fee + network fee = absorbed by the platform, separately
```

Consequence: `withdrawals.amount` is the payout. The platform's own balance must
cover fees, so a fee is a platform expense and needs its own accounting
treatment — it is *not* part of the player's ledger movement.

### MODEL B — fees are deducted from the requested amount

```
withdrawals.amount        = what the player requested
player receives            = amount − provider fee − network fee
```

Consequence: `withdrawals.amount` is what **leaves**, and the player receives
less. The `WITHDRAW` ledger row, the reconciliation arithmetic, and what the UI
must tell the player before they confirm all change.

**Why this must be settled before a migration.** The two models produce
different ledger rows and different conservation arithmetic. Under Model B the
schema may need to record gross and net separately; under Model A it does not.
Writing the migration first and discovering the model second means rewriting a
money table that already holds real reservations.

**Do not select a model.** Provider responses to questionnaire items 58–63
establish which one is even available — several providers offer only one.

---

## 9. Network-derivation rule (Phase 6)

**No network is selected in CP183.** Not TRON, not ERC20, not BEP20, not Solana,
not Polygon, not any other.

The ordering is fixed and each step depends on the one above it:

```
provider approval
      ↓
provider-supported USDT payout networks
      ↓
legal / compliance acceptance of that network
      ↓
ONE production network
      ↓
destination validation (address format, memo/tag)
      ↓
provider adapter
```

CP158 §6 derived this and CP182b independently corroborated it across ten
providers' documentation: **the network is not an independent choice; it is a
consequence of the provider.** CP158's further derivation — *launch with exactly
one network*, because wrong-network USDT is *"irreversible and unrecoverable"* —
stands and is unexecuted.

**Two documented hazards to carry forward when the derivation eventually runs:**

- `USDT.BEP20` carries **18 decimals** at CoinPayments and Zero Hash versus 6
  elsewhere. This platform's money is integer minor units; a precision mismatch
  in a payout path is a money defect.
- BitGo `USDT0` and Anchorage `USDT0_*` are **LayerZero-bridged assets, not
  USDT**. They must not be treated as interchangeable.

---

## 10. Decision gate

**The gate is OPEN. It has not been approached.**

Passing it requires, in order:

1. **Legal characterisation** — is this product gambling, betting, a controlled
   skill game, or an unregulated contest, in each target jurisdiction? Requires
   a qualified lawyer. *Blocks everything below.*
2. **Licence path** — jurisdiction and regulator selected, application viable.
3. **Provider compliance approval** — evidence A–M, in writing, for at least one
   provider, against the §3 description.
4. **Network derived** — per §9.
5. **Fee treatment established** — per §8.
6. **Then, and only then:** schema decisions, provider adapter, and the two
   separate edits that arm sending (`WITHDRAWAL_SEND_IMPLEMENTED = true` and the
   second branch of `resolveProvider()`).

Steps 1 and 2 are not engineering work and cannot be unblocked by engineering
work.

---

## 11. Explicit statement

**No provider has been selected.**
**No provider has been contacted.**
**No network has been selected.**
**No licence is held and no licensing path is established.**
**No player KYC, AML monitoring, sanctions screening or geofencing exists.**
**Withdrawals remain disabled in production and nothing in this repository can
cause funds to leave the platform.**

Every provider cell in §6 marked *PRIVATE COMPLIANCE ANSWER NEEDED* remains
**UNKNOWN** for the purpose of any downstream decision. Nothing in this document
upgrades a provider's status.

---

*CP183. Documentation only. No production code changed.*

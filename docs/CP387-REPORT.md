# CP387 — NOWPAYMENTS PAYMENT PROVIDER MIGRATION

## CP387 STATUS: **STOPPED BEFORE IMPLEMENTATION**

No adapter written. No provider activated. No source modified. Protected
baseline 6/6, physics unchanged.

Evidence: `docs/CP387-NOWPAYMENTS-MIGRATION-20261002-163249.txt` (106 lines).

I stopped for three reasons, two of which are the brief's own rules.

---

## 1. The premise is false — there is no Cryptomus to replace

```
CRYPTOMUS_FILE_COUNT (server, src, e2e, scripts, database, package.json, .env.example) = 0
```

The only two occurrences repository-wide are in
`docs/CP183_PROVIDER_COMPLIANCE_GATE.md` and
`docs/CP184_COMPLIANCE_EVIDENCE_INTAKE.md` — **provider evaluation documents**.
Cryptomus was assessed as a candidate and never integrated.

§14: *"If Cryptomus source is not actually present, report that instead of
inventing a removal."* So §14 is a no-op, and §22's "do not leave two active
deposit providers" cannot occur — there are zero.

This is consistent with everything established earlier: 13 dependencies with no
vendor packages, zero HTTP clients in `server/payments`, and
`DEPOSIT_RAIL_IMPLEMENTED = false`. There has never been an active deposit
provider.

## 2. The repository's own research contradicts two of the brief's technical premises

This is the part that would have produced broken code.

### §7's signature method is wrong

CP387 §7 instructs: *"Read raw request body correctly… Calculate the documented
HMAC-SHA512 signature using the IPN Secret Key."*

`docs/CP184_COMPLIANCE_EVIDENCE_INTAKE.md:252`, under **Q11 — API/webhook
authentication (all published)**:

> *"NOWPayments HMAC-SHA512 over **key-sorted JSON**; OxaPay HMAC-SHA512 over
> **raw body**"*

NOWPayments signs **key-sorted JSON**, not the raw body. OxaPay is the provider
that signs raw body — the brief appears to have conflated the two. An
implementation following §7 literally would compute HMAC over the raw body and
**reject every valid IPN**. The likely "fix" under delivery pressure is to weaken
or bypass verification, which is the worst possible outcome on a money webhook.

§7 also says *"Do not use Cryptomus signature logic. Do not use MD5."* — correct,
and CP184:252 confirms Cryptomus is the MD5 one. The research is right; the
instruction derived from it is not.

### §13's idempotency field is not documented as idempotent

CP387 §13: *"Prefer the provider's immutable payment/transaction identifiers
where the existing contract permits them."*

`docs/CP183_PROVIDER_COMPLIANCE_GATE.md:269` and
`docs/CP184_COMPLIANCE_EVIDENCE_INTAKE.md:241`:

> **TECHNICAL GAP** — *"`unique_external_id` not documented as an idempotency
> key; no lookup by our id; create→verify two-step compounds a timeout"*

Rated **`I` = INSUFFICIENT_EVIDENCE** in CP184's legend. By contrast Cryptomus
was rated `A` = ANSWERED on exactly this question: *"When we find an existing
payout with order_id, we return its details, a new payout will not be created."*

So on the single control CP387 §13 depends on, the provider being adopted is the
weaker of the two candidates, and the repository already knew that.

## 3. A compliance conflict the brief does not mention

`docs/CP183_PROVIDER_COMPLIANCE_GATE.md:269`, the NOWPayments row:

> **PRIVATE COMPLIANCE ANSWER NEEDED** — *"ToS (31 Aug 2026) is **silent** on
> gambling; sole-discretion catch-all. A **marketing** page claims '150+ iGaming
> partners' — **not a policy instrument**. **ToS §15.1 excludes EU, UK, US, UAE
> and Russian residents/citizens**"*
>
> Open question: *"Whether the marketing claim reflects an actual accepted
> vertical, in writing"*

CP387's business decisions state *"DEPOSIT MODEL: NOWPayments payment/deposit
flow appropriate for iGaming"* — treating as settled precisely what CP183 flags
as unanswered, and resting it on marketing material. CP373 §12's own weak-evidence
list rules that out: *"marketing page alone"* is explicitly insufficient.

And `ALLOWED_JURISDICTIONS = Object.freeze([])` — no jurisdiction has been chosen
yet. Selecting a provider whose ToS excludes EU, UK, US, UAE and Russia is a
decision about market reach, not a technical detail, and it should be made
knowingly rather than discovered after integration.

Two further items from the same research, both consistent with the brief:

- **§11 is right that networks must be discovered from the account/API.**
  CP184:248 explains why: NOWPayments is rated `I` because *"asset tables are
  JavaScript-rendered"* — the supported list cannot be read from static docs.
- **§17's scan** finds NOWPayments in exactly one source file:
  `CommercialProviderComplianceContractTest.js:2623`, the vendor-absence negative
  control identified in CP373. Not an integration.

## 4. I cannot verify any API fact from this environment

```
api.nowpayments.io → NOT REACHABLE (EAI_AGAIN)
```

The brief's header rule: *"If an API capability cannot be verified from current
official documentation, leave it explicitly UNVERIFIED rather than guessing."*

Every API fact in §5 — `POST /v1/payment`, `x-api-key`, `x-nowpayments-sig`, the
nine status values, the iGaming/Casino API distinction — is **user-supplied and
unverified by me**. Where the repository *has* researched these, one of them is
contradicted. I will not write a money adapter on that basis, and §5 itself says
*"Do not fabricate undocumented endpoint names or response fields."*

This is also the exact failure CP374 identified: a wrong `amount`/`decimals`
mapping is a money bug that **every test in this repository would pass**, because
no test can know the provider's denomination. CP376 added that the scale must be
per asset/network — and NOWPayments' asset table is the one thing CP184 says
cannot be read.

## What was and was not done

| | |
|---|---|
| Activation contracts | **intact** — all 6 present, none deleted |
| `depositProvider()` seam | untouched; reads `env.DEPOSIT_PROVIDER` as a **name only**, with the comment *"this file decides whether a rail is CONFIGURED, never how to talk to it"* |
| `.env.example` | **not modified** — no placeholders added, since the credential names depend on unverified API facts |
| Adapter | **not written** |
| Tests | **not written** — §16's 26 cases would encode the unverified semantics |
| §19 `npm test` / §20 `npm run build` | not run as implementation verification: there is no implementation. Also moot here — `npm test` cannot complete under the ~175 s ceiling and the build fails on Windows-provisioned `node_modules`. Last verified run, Windows 2026-10-01: 227 suites, 24,444 assertions, 0 failures |
| Physics / gameplay / settlement | unchanged |

```
PROTECTED: 6/6 VERIFIED
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

## What unblocks implementation

The business decision is a legitimate CP386 trigger — input #1, selected deposit
provider — so this is the right *kind* of checkpoint. Four things are missing:

1. **The current official NOWPayments API reference**, for the flow actually being
   used. The iGaming/Casino API and the standard Payment API differ, and §6 is
   right to preserve that distinction — but it cannot be preserved from memory.
   Pasting the relevant pages, or fetching them on the Windows host, resolves
   this.
2. **The IPN signature canonicalisation, confirmed.** Key-sorted JSON per CP184,
   or raw body per §7 — these produce different bytes and cannot both be right.
   This single fact decides whether the webhook works at all.
3. **The idempotency answer.** CP183 records `unique_external_id` as not
   documented for this purpose. Either NOWPayments confirms duplicate-prevention
   semantics in writing, or the platform supplies its own idempotency key and the
   adapter is built around that instead.
4. **The compliance answer CP183 already asked for**, in writing: whether iGaming
   is an accepted vertical, and an explicit decision about the EU/UK/US/UAE/Russia
   exclusion against the jurisdictions you intend to serve.

With (1) and (2) I can write the adapter, the IPN verifier with a real signature
test, the status mapping, the 10 USDT / 10,000,000-unit policy at the
`validateWithdrawalRequest`-equivalent deposit seam, and the §16 matrix. Without
them I would be encoding guesses into the one part of this system where a guess
is unrecoverable.

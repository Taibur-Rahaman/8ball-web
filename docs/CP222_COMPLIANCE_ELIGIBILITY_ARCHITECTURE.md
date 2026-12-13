# CP222 — Compliance Eligibility Architecture

**This document makes no claim of legal compliance.** Nothing here
has been reviewed by a lawyer. No licence is held, no jurisdiction
is approved, no age policy is set, and no KYC, AML, sanctions or
geolocation provider is selected or contacted.

---

## 1. Purpose

To make the application **structurally incapable** of treating an
unverified or ineligible account as eligible for real-money
activity. Not to assert that any activity is permitted.

## 2. Scope

The four real-money actions this product currently has, and the
one it does not yet have:

| Action | Compliance required | Default |
| --- | --- | --- |
| Deposit intent creation | YES | **DENIED** |
| Withdrawal creation | YES | **DENIED** |
| Tournament entry | YES | **DENIED** |
| Paid matchmaking | YES | **DENIED** |
| Payout submission | YES | **DENIED** (no rail exists) |

No other action is claimed to be covered.

## 3. Current product assumption

**Every playable match is money-bearing.** This product contains
no free, practice or AI match path.

That is why the compliance gate applies to matchmaking itself, and
why, with no approved compliance policy, **production matchmaking
is refused**. This was an explicit product decision recorded in
CP222.1, not an accident of implementation.

A future free mode would be a **separate product** requiring its
own legal and compliance analysis. It would not be a bypass of
this gate, and nothing in this architecture should be read as
offering one.

## 4. Verification is not eligibility

`KYC = VERIFIED` is one fact about one check. Eligibility is a
conjunction of several independent conditions, and **which**
conditions are required is policy that nobody has approved.

So the policy is a configurable object with a fail-closed default,
not a hard-coded rule pretending to be law. An account whose eight
checks all say PASS is still refused today, because no policy
exists to say those eight are the right eight.

## 5–6. Eight dimensions, five states

**Dimensions:** identity, age, AML, sanctions, jurisdiction, geo,
self-exclusion, terms. AML and sanctions are deliberately not
folded into KYC: they answer different questions and fail for
different reasons, and one "verified" flag covering all three
would make a sanctions hit invisible behind an identity check.

**States:** `PASS`, `FAIL`, `PENDING`, `UNKNOWN`,
`REVIEW_REQUIRED`. Only `PASS` contributes to eligibility.

## 7. Unknown fails closed

"We asked and the answer was no", "we asked and are waiting", "we
have not asked" and "a person must look" are four different facts.
Collapsing them is how a missing result becomes a clean one.

- No sanctions **result** is not "no sanctions **hit**".
- A missing DOB is not "adult".
- A missing location is not "jurisdiction allowed".
- A provider **error** is not `CLEAR`.
- A state this model does not recognise is `UNKNOWN`, never PASS.
- An **inherited** property cannot supply a state — own
  properties only.

## 8. Jurisdiction

`ALLOWED_JURISDICTIONS` is **empty**, frozen, and empty means
**nobody** — not "unrestricted". No country is named in either
direction: naming one would be a legal claim this repository is
not entitled to make.

Three outcomes, not two: **unknown** jurisdiction, **known but
disallowed**, and **explicitly allowed**. Both of the first two
refuse; only one of them is a decision about the user.

`users.country` exists and is **not** used. It is client-supplied
at registration and is read for no decision anywhere. A value the
account holder typed is not evidence of where they may legally
play, and promoting it would be worse than having no field.

## 9. Geolocation

Interface only. Nothing is implemented, and no service is called.

**Physical location and legal residency may be different
concepts.** Browser GPS is not residency evidence. IP geolocation
is not sufficient by itself. The evaluator remains fail-closed
while authoritative evidence is absent, which is always, today.

## 10. Age

**No minimum age is invented.** The threshold is an approved legal
policy that does not exist yet, so age eligibility is `UNKNOWN` and
real-money activity is refused. A client `isAdult: true` or a
client-supplied DOB is not a check state and cannot authorize.

## 11–13. KYC, AML, sanctions

Provider-independent result contracts. No vendor selected, no
credentials, no API called. Each has its own independent state.

**No raw identity data is stored or modelled** — no document,
passport, NID, selfie, address or full name appears anywhere in
this layer. Only a state, a timestamp and a reference.

A client cannot submit `kycStatus = VERIFIED`; there is no route
that reads it.

## 14. Self-exclusion

A first-class restriction. An account never becomes eligible
merely because KYC says VERIFIED. There is no client-controlled
self-exclusion flag and no generic operator field that clears one.
With no authoritative system, the state is `UNKNOWN` and
eligibility is refused.

## 15. Terms and consent

Modelled as document/version, accepted-at and subject. **Being
logged in is not acceptance.** An old acceptance does not satisfy
a new required version unless a policy explicitly says so. No
legal text is written here.

## 16. Freshness

`DECISION_MAX_AGE_MS = null` — **no freshness policy has been
set**, because a period is a regulatory question and inventing one
would be pretending to an answer. Until it is set, no decision can
be shown to be current, so evaluation is unavailable. A stale
decision, a decision with no timestamp, and a decision timestamped
in the future are all refused.

## 17. The evaluator

**One** authoritative evaluator. Not four informal checks in four
routes: a boundary that exists in several places is one that will
eventually disagree with itself, and the place it disagrees is the
place money moves.

It fails closed at four separate heights: no approved policy; a
malformed policy with no required checks; no freshness policy; no
record. The first alone refuses every account in this repository.

## 18–22. The money boundaries

All four call the same guard with the **authenticated** identity —
`req.userId` on HTTP, `socket.data.userId` on the socket — never a
body field.

**Socket and reconnect:** the check runs inside the
`matchmaking:join` handler, so every join re-enters it. Nothing is
cached on the connection, and a second authenticated socket is not
a bypass. `ProductionSecurityGateTest` proves this against a real
production-mode child process with a hostile payload carrying
`kycStatus`, `amlStatus`, `sanctionsStatus`, `isAdult`, `dob`,
`country`, `jurisdiction`, GPS coordinates, `selfExcluded`,
`termsAccepted`, `eligible` and a foreign `userId`. All of it is
ignored; the join is refused; no match, escrow, wallet mutation or
ledger row is created.

## 23. Operator authority

There is **no** way to set `eligible = true`. No operator
override, no admin field, no request parameter. Any future manual
resolution must go through the existing durable, append-only
operator authority — not a generic flag.

## 24. Privacy and minimisation

The compliance layer contains **zero `console` calls**: nothing
can leak from a log it never writes. No DOB, document, address,
screening payload or secret is stored or modelled.

Client-visible reasons are short, stable codes naming a **rule**,
never a finding. Four checks — identity, age, AML, sanctions —
collapse into a single `VERIFICATION_REQUIRED`, so a sanctions
refusal is **indistinguishable** from an identity one. A refusal
must not be an oracle for anyone probing which list they are on.

## 25. Production default

```
COMPLIANCE_POLICY_CONFIGURED = false
ALLOWED_JURISDICTIONS        = []      (frozen)
DECISION_MAX_AGE_MS          = null
registered vendors           = none
→ every account refused, for every action
→ production matchmaking refused
```

`COMPLIANCE_POLICY_CONFIGURED` is a constant in reviewed source,
not an environment variable, precisely so it cannot be flipped in
a hurry by someone who has done none of the work behind it.

## 26. Test-only policy semantics

Suites inject a policy per call, or install one via an explicit
test-only setter that is `null` unless set, never read from an
environment variable or a request, and reset between suites.

It exists because with the production policy alone the only
observable behaviour is refusal — and a boundary seen only
refusing has not been shown to be the thing doing the guarding.
The controlled acceptance test proves the evaluator *can*
authorize a synthetic account, then proves the production
constants are untouched and the **same** account is refused by
default.

## 27. Why there is no free-mode bypass

See §3. Every current match is money-bearing, so exempting
matchmaking would exempt the product. A stake threshold would be a
legal judgement about when money stops mattering, which is exactly
the kind of judgement this architecture refuses to make on its own
authority.

## 28. External requirements — ALL UNRESOLVED

None of these is satisfied, and none is claimed to be:

- [ ] **Legal advice** — not obtained
- [ ] **Gambling licensing** — none held
- [ ] **Permitted jurisdictions** — none determined
- [ ] **Minimum age** — not set
- [ ] **KYC provider** — not selected
- [ ] **AML provider** — not selected
- [ ] **Sanctions provider** — not selected
- [ ] **Geolocation provider** — not selected
- [ ] **Self-exclusion requirements** — not determined
- [ ] **Responsible-gaming requirements** — not determined
- [ ] **Privacy / data-protection requirements** — not determined

Until every one of these is resolved by people qualified to
resolve it, `COMPLIANCE_POLICY_CONFIGURED` stays `false` and this
product does not operate for real money.

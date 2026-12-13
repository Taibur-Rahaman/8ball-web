# CP237 — Production Approval Authority Boundary

What `PRODUCTION_ACTIVATION_APPROVER` would mean, written down
before anybody holds it.

> **CP237 does not provision production approval authority.**
> **CP237 does not grant `PRODUCTION_ACTIVATION_APPROVER` to anyone.**
> **CP237 does not select a network.**
> **CP237 does not select a provider.**
> **CP237 does not configure credentials.**
> **CP237 does not enable deposits.**
> **CP237 does not enable payouts.**

---

## The current authority model

```
RECONCILIATION_OPERATOR          the only capability anybody holds
    ↓
read / acknowledge / review / resolve findings

PRODUCTION_ACTIVATION_APPROVER   absent from the vocabulary,
    ↓                            absent from the grantable list,
NOT_PROVISIONED                  absent from migration 015's CHECK

PRODUCTION ACTIVATION            CP229. A separate technical action
    ↓                            with no caller.
```

Two capabilities are *named*; one is grantable.
`WITHDRAWAL_REVIEW_OPERATOR` is named for future separation and
`grantAuthority` refuses it. `PRODUCTION_ACTIVATION_APPROVER` is
not even named in CP188's vocabulary.

### Absence is enforced three deep

Phase 0 established this by running it, not reading it:

| Attempt | Result |
|---|---|
| `grantAuthority({ authority: PRODUCTION_ACTIVATION_APPROVER })` | `INVALID_AUTHORITY` — not in the vocabulary |
| raw `INSERT INTO user_authorities` naming it | `23514` on `user_authorities_authority_check` |
| `hasAuthority(operator, …)` for it, `"*"`, `"ADMIN"` | `false`, `false`, `false` |

The third layer is the interesting one: **absence is schema, not
policy.** A row naming the capability cannot be written even by
somebody with a `psql` prompt.

---

## The gap CP237 found

CP232 asks one question — *is the capability in the caller's
durable grant list?* That was the right question for CP232, and
it is **unscoped**. Driven with a synthetic grant, CP232's
`authorizeApproval` answered `authorized: true` for every one of:

```
USDT_TRON      + DEPOSIT
USDT_ETHEREUM  + PAYOUT
no network at all
environment: "PRODUCTION" merely claimed in the record
```

So one grant, the day it is issued, would authorize approving
**every network, every provider, both directions, in every
environment**. An approval authority that broad is not an
approval authority; it is an administrator.

CP237 makes the capability **meaningless on its own**. It
authorizes nothing until it is bound to a specific
`(environment, direction, network, provider)`, and that binding
comes from the durable grant — never from the request.

---

## Capability states

```
NOT_PROVISIONED   nobody holds it. The production state, today.
PROVISIONED       held, live, within its scope and term.
REVOKED           deliberately withdrawn. Permanent; record survives.
SUSPENDED         temporarily inactive. Reversible; refuses identically.
```

**Exactly one state authorizes.** `AUTHORIZING_STATES` is a list
of one, so "only PROVISIONED works" is something a test reads
rather than something a reader infers from an `if`.

Expiry is deliberately **not** a fifth state — an expired grant
*is* `NOT_PROVISIONED` — but it *is* its own refusal code,
because "your authority expired on Tuesday" and "you never held
this" are the same decision and very different facts.

### The stamps win

A record may say `PROVISIONED` and carry a `revokedAt`. The stamp
wins. Anything else would mean a revocation that failed to update
one field left a live authority behind — the exact failure a
revocation exists to prevent. Revocation beats suspension when
both are stamped: the more serious fact is the one reported.

**An unparseable term is treated as expired.** A typo must not
become a permanent grant.

**A malformed record is `NOT_PROVISIONED`** — not an error, not a
throw. It is indistinguishable from no record, and treating it as
anything else is how an exception handler becomes an
authorization bypass.

---

## Scope

Four axes, and the order is the order refusals are reported in:

| Axis | Why it is separate |
|---|---|
| `environment` | TEST authority approving PRODUCTION is the worst case, and the easiest mistake — the same person legitimately works in both |
| `direction` | A bad deposit rail *accepts* money that should not arrive; a bad payout rail **sends** money |
| `network` | Each chain has its own finality, reorgs and address format |
| `provider` | The evidence is about a named counterparty |

**Exact match, every axis, no subsumption.** There is no
"USDT_TRON is part of TRON" rule and no "PRODUCTION includes
TEST" rule, because every such rule is a place where a narrow
grant quietly becomes a broad one. Two scopes means two grants,
and the second is a decision somebody made.

**No wildcards.** `*`, `ALL`, `ANY`, `EVERY`, `-` and `""` on any
axis of a grant are refused outright with
`WILDCARD_SCOPE_REFUSED`. There is no wildcard capability in this
repository and CP237 does not add one — the list exists so the
absence is *checkable*.

### Evidence scope

Authority is necessary and **not sufficient**. A correctly scoped
approver can still be wrong about what the evidence says.
Evidence gathered for `USDT_TRON + DEPOSIT` supports approving
`USDT_TRON + DEPOSIT` and nothing else — not the same rail in the
other direction, not the same provider on another chain, not the
same rail in another environment.

---

## A caller cannot widen scope

The request is screened **before anything is done with it**, and
it **refuses rather than strips** — CP236 established why: a
silently ignored field leaves the sender believing it worked and
the next reader believing it is honoured.

| The body carries… | Refusal |
|---|---|
| `approved`, `authorized`, `activate`, `enable*`, `signOff`, `waive`, `override`, `force` | `CALLER_SUPPLIED_VERDICT` |
| `capability`, `authority`, `authorityId`, `grantedAuthorities`, `role`, `permission*` | `CALLER_SUPPLIED_CAPABILITY` |
| `scope`, `approvalScope`, `scopes` | `CALLER_SUPPLIED_SCOPE` |
| `environment`, `env`, `deployment` | `CALLER_SUPPLIED_ENVIRONMENT` |
| `approverId`, `operatorId`, `actorId`, `userId` | `CALLER_SUPPLIED_IDENTITY` |
| anything else off the allowlist | `UNKNOWN_REQUEST_FIELD` |

The body from the brief —
`{environment, direction, network, provider, approved: true}` —
is refused `CALLER_SUPPLIED_VERDICT` and manufactures nothing.

**Swept by category, not key by key.** A first version walked the
keys once and reported whichever hostile field came *first in the
object* — a property of how the attacker built their JSON. The
sweep makes the priority a property of this code: a verdict is
always named first, whatever order it was sent in.

### The object, versus the subject

A request may carry `direction`, `network`, `provider`,
`approvalId`. Those name **what** is being acted upon, and they
are checked *against* the grant: naming a different tuple just
produces a different refusal. A caller can change **which**
approval they are refused for; they cannot change whether they
are refused.

`environment` is deliberately **not** on that list. Every other
axis is checked against the grant; the environment is checked
against the **derived** one, so a caller supplying it would be
supplying something never read — the silent-ignore fault again.

---

## Authority derivation

Derives from:

1. the authenticated principal (the caller's token)
2. a durable authority record (looked up, never claimed)
3. the **derived** environment (CP233)
4. an explicit four-axis scope on the grant
5. the capability identity (CP232's constant)

Derives from **nothing else**. Not the request body, not a query
string, not a client header, not a provider callback, not an
environment variable, not an `approved` boolean, not a CP235
discrepancy state, not a CP236 resolution reason. None of those
is a *parameter* of the function — which is stronger than
refusing them: there is no argument to pass them in.

### Environment is a derivation result, not a string

The parameter is CP233's `deriveEnvironment()` **result object**,
not an environment name. A string parameter would be a place to
write `"PRODUCTION"`, and the whole point is that no caller can.
A TEST grant cannot approve in production; a PRODUCTION grant
cannot be exercised from a scratch database. Both directions are
asserted.

---

## Four words that are not aliases

| | |
|---|---|
| **approval request** | asking whether an integration should be approved. Anyone may ask. |
| **approval eligibility** | CP232's verdict that the evidence would support approval. A property of the **world**. |
| **approval authority** | permission to make the decision. A property of a **principal**. |
| **activation** | CP229's technical state change afterwards. |

`request != authority`. `eligibility != authority`.
`authority != activation`. Each pair is asserted distinct rather
than trusted to a comment.

---

## No generic administrator

There is no `ADMIN`, `SUPER_ADMIN`, `ROOT` or `OWNER` capability
in this repository, no wildcard, no role inheritance and no
permission fallback. Fourteen names are recorded as *not* the
approval capability so their absence is checkable, and the
capability is compared by **equality against one constant** — no
prefix match, no case-insensitive compare, no membership in a
list of things that "count as" approval, each of which is a way
for `ADMIN` to arrive and be accepted.

`user_authorities` has no role column and no default that could
grant by being unset. No HTTP route grants any capability;
provisioning is out-of-band through a reviewed script, which is
CP188's decision and CP237 does not change it.

---

## What CP237 deliberately did **not** build

`user_authorities` has seven columns:

```
id, user_id, authority, granted_by, granted_at,
revoked_at, revoked_reason
```

**No scope. No environment. No expiry. No suspension.** The table
could not express a scoped approval authority even if the CHECK
allowed the name.

CP237 does **not** add those columns. Adding storage for a
capability nobody has decided to issue is building the thing
while claiming not to. The gap is recorded as a finding, the six
columns it would need are *named* so the day one appears a
binding fires, and the migration that closes it belongs to the
checkpoint that actually provisions an approver — where it can be
reviewed alongside the decision to issue one.

The durable read has a branch for "a row exists". It is
unreachable against a real database, and it is kept because it is
the code that would run on the **first day** somebody widens that
CHECK. It returns `NOT_PROVISIONED` with reason
`GRANT_CARRIES_NO_SCOPE`: a grant that cannot say what it
authorizes authorizes nothing. Returning `PROVISIONED` there
would mean the first migration to add the capability name
silently creates an unscoped production approver — precisely the
failure this checkpoint exists to prevent.

It is exercised through the `db` seam every module already has,
so it is tested rather than merely reasoned about.

---

## A future approval must bind eight things

```
authorityIdentity        authorityScopeIdentity
evidenceSetIdentity      evidenceDigest
network                  provider
direction                environment
```

Authority identity and scope are there because an approval that
records only *what* was decided cannot answer *"was the person
who decided it entitled to"* — the question an auditor asks
first. CP233's audit table already carries the evidence half.

---

## Review and resolution cannot grant authority

CP236 is untouched and stays inert: its contract still imports
nothing and issues no SQL, and it does not import CP237 — the
dependency runs one way.

No review module imports the grant service. Neither the review
service nor the reconciliation router mentions `user_authorities`
at all. Driving the real review service leaves the approval grant
count at zero. No CP236 resolution reason, CP235 finding category
or CP234 verification status is a capability name.

CP236's review screen and CP237's gate return **one spelling** of
`APPROVAL_AUTHORITY_NOT_PROVISIONED`: an operator probing a
review endpoint with `approved: true` and a principal reaching a
future approval endpoint with no grant are being told the same
fact and should read the same word.

---

## Verification

**`server/tests/ProductionApprovalAuthorityTest.js` — 179
assertions, 0 failed**, against real PostgreSQL.

| Section | Covers |
|---|---|
| A (16) | capability identity, purity, absence |
| B (13) | the database refuses it — grant path, raw INSERT, schema gap |
| C (11) | operator is not approver |
| S (18) | scope binding, the full cross-product |
| E (13) | environment derived, never claimed |
| L (16) | lifecycle, fail-closed |
| R (18) | request spoofing |
| G (10) | derivation |
| V (8) | evidence scope |
| N (9) | request / eligibility / authority / activation |
| D (8) | CP236 cannot grant |
| X (9) | no generic administrator |
| K (8) | future approval binding |
| Z (7) | concurrency and staleness |
| P-AFTER (15) | nothing provisioned, nothing enabled |

**Mutation testing: 50 mutants, 50 killed, 0 survivors.**

Eight survivors were found first, and every one exposed a real
gap rather than being waved through:

- six were killed by asserting the **refusal code**, not just the
  verdict. A malformed grant, a malformed record and a malformed
  principal all still *refused* — with the wrong word, sending an
  operator to look at grants when the record is the problem.
- one was killed by exercising the unreachable durable branch
  through the `db` seam.
- one was killed by asserting the gate **propagates** the
  screen's finding and names the offending field.

**Two equivalent mutants, documented honestly.** Making the
environment or the acting principal readable from the request is
caught by *nothing* — the request screen has already refused
every body carrying those keys, so the fallback finds nothing.
They are masked, not gaps. Both layers are still wanted, so they
are pinned **structurally**: the day somebody makes either
readable from the request, the suite fails and they have to
decide to do it deliberately.

### Regression and scan

- **187 suites** against real PostgreSQL. All pass; two skip for
  a pre-existing documented reason (tournament seeded fixtures).
- `ProductionGateTest`, reported separately per its known harness
  artifact: **33/33 with `NODE_ENV` unset**, 32/1 under
  `NODE_ENV=test`.
- `npm audit --omit=dev` → **0 vulnerabilities**.
- Build is ENVIRONMENT_BLOCKED on Linux as always:
  `✓ 108 modules transformed` then
  `[lightningcss minify] Cannot find module '../lightningcss.linux-x64-gnu.node'`.
- No new admin role, no capability grant, no wildcard permission,
  no privilege fallback, no allowlist / provider / validator /
  credential / compliance mutation, no approval UPDATE or DELETE,
  no new secret, no control byte, no CRLF.

Two scanner hits were investigated and are benign: the only
`CHECK` naming the capability is CP233's constraint on
`production_approval_audit` (which *requires* an approval row to
claim it, and is unwritable today), and the `SUPER_ADMIN`
occurrences are the denylist and the detector's own pattern.

---

## Invariants, after everything above

```
authority vocabulary       ["RECONCILIATION_OPERATOR",
                            "WITHDRAWAL_REVIEW_OPERATOR"]
grantable                  ["RECONCILIATION_OPERATOR"]
approver grantable?        false
approval capability state  NOT_PROVISIONED
approval grants ever       0
generic admin?             false      wildcard accepted?  false

scope axes                 environment, direction, network, provider
authorizing states         ["PROVISIONED"]
request may carry          direction, network, provider, approvalId
request may never carry    29 fields
user_authorities can express a scoped authority?   false

known networks 6 | supported 0 | validators 0 | production validators 0
deposit allowlist [] | payout allowlist []
DEPOSIT_RAIL_IMPLEMENTED false | WITHDRAWAL_SEND_IMPLEMENTED false
COMPLIANCE_POLICY_CONFIGURED false | jurisdictions []

FIXED_TIMESTEP 1/480 | MAX_STEPS_PER_FRAME 16 | REST_SPEED 0.02
BALL_FRICTION 0.18   | BALL_RESTITUTION 0.94  | BALL_CCD true
```

No wallet, escrow, settlement or withdrawal row was created by
any part of this checkpoint's verification.

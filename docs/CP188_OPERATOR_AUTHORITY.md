# CP188 — Operator Authority

> ## AUTHENTICATION IDENTIFIES THE USER.
> ## AUTHORIZATION DETERMINES CURRENT PRIVILEGE.
> ## CLIENT INPUT NEVER GRANTS PRIVILEGE.
> ## RECONCILIATION_OPERATOR DOES NOT AUTHORIZE MONEY MOVEMENT.
> ## WITHDRAWAL_SEND_IMPLEMENTED REMAINS FALSE.

---

## 1. Existing authentication architecture

| Question | Answer |
|---|---|
| What identifies a user? | `users.id`, a UUID (`gen_random_uuid()`) |
| Where is username stored? | `users.username`, `VARCHAR(30)` |
| Which JWT fields are signed? | **Exactly two:** `sub` (the user id) and `username`. Plus `expiresIn` and `issuer`. |
| What reaches a route? | `req.userId` and `req.username`, set by `authenticate.js` from a **verified** bearer token |
| How are tokens refreshed? | `AuthService.refresh` verifies the refresh JWT, looks it up in `refresh_tokens` `FOR UPDATE`, detects reuse, rotates, and re-signs |
| Would changing JWT claims need refresh handling? | **Yes** — which is one reason CP188 adds no claim (§7) |

## 2. Why CP187's empty list was temporary

CP187 needed authorization and the repository had **none**: no `role` column, no role claim, no authorization middleware, no privileged-user model. It stood in `RECONCILIATION_OPERATORS = Object.freeze([])` — fail-closed, granting nobody — and labelled it a seam.

That was honest but not durable. It could not be granted without a code change, could not be revoked, kept no history of who held what and when, and made "who is an operator" a property of a deployed build rather than of the system.

## 3. Selected model — **Model B, a grant table**

`user_authorities`, migration 015. The four candidates and why the others lost:

| Model | Verdict |
|---|---|
| **A — `users.role`** | **Rejected.** It puts a privilege flag on the row the *registration* endpoint writes — the most-written row, by the least-trusted path. It needs a `DEFAULT`, and a default is a default *authority*. One column cannot express two independent capabilities without conflating them. And it has no history: `UPDATE users SET role = NULL` destroys the evidence that somebody once held it. |
| **B — grant table** | **Selected.** Absence of a row is absence of authority — there is no value to get wrong. Explicit grant, explicit revoke, retained history, fail-closed, and it separates capabilities without a framework. |
| **C — `operator_accounts`** | **Rejected.** A separate account identity is a second authentication system in disguise. |
| **D — roles/permissions tables** | **Rejected.** A policy engine for one capability is building the wrong thing carefully. |

```sql
CREATE TABLE user_authorities (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users (id),        -- NO CASCADE
    authority VARCHAR(40) NOT NULL CHECK (authority IN (...)),
    granted_by UUID REFERENCES users (id),              -- NO CASCADE
    granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    revoked_at TIMESTAMPTZ,
    revoked_reason VARCHAR(200),
    CHECK (revoked_at IS NOT NULL OR revoked_reason IS NULL)
);

CREATE UNIQUE INDEX idx_user_authorities_active
    ON user_authorities (user_id, authority) WHERE revoked_at IS NULL;
```

**Zero grants by default.** The migration inserts nothing. A fresh database and a ten-year-old one both end it with zero operators; no user becomes one by registering afterwards; there is no `DEFAULT` that could make either happen.

**No cascade, deliberately.** `refresh_tokens` cascades and that is right for a session. It is wrong here: cascading would silently delete the record that somebody held authority over a money discrepancy, at exactly the moment — account deletion — when that evidence matters most. Deleting a user with authority history is **refused** (test D6).

**No secret lives here.** No password, token, hash or key.

## 4. Authority vocabulary

```
RECONCILIATION_OPERATOR       operational; grantable
WITHDRAWAL_REVIEW_OPERATOR    money authority; NAMED, GRANTED TO NOBODY
```

No `ADMIN`, `SUPERADMIN`, `ROOT`, `OWNER` or `MASTER`. A capability meaning "everything" is the one that cannot be reasoned about.

**Two different things are called OPERATOR, and conflating them is how a capability quietly widens:**

| | |
|---|---|
| `EVENT_ACTOR.OPERATOR` | an **actor** in CP186's discrepancy lifecycle — *who performed this transition*, what appears in an audit record |
| `AUTHORITY.RECONCILIATION_OPERATOR` | a **capability** in migration 015 — *may this user do that at all*, a row in a table |

The mapping is declared once, in `ReconciliationAuthority.js`: a user holding the capability acts as the actor. Nothing infers one from the other by name similarity. Test F3 asserts they are different values.

## 5. Grant / revoke semantics

| Behaviour | Result |
|---|---|
| Grant | explicit; records `granted_by` and `granted_at` |
| **Repeated grant** | **idempotent** — the partial unique index refuses it, the service reports `created: false`, no second row |
| **Self-grant** | **refused** — `grantedBy` must differ from `userId` |
| Revoke | stamps `revoked_at`; **takes effect immediately**, next check |
| **Repeated revoke** | **idempotent and does not re-stamp** — the first revocation time is the fact worth keeping |
| Revoked row | **survives** — history, not a `DELETE` |
| Re-grant after revoke | allowed, as a **new row** — the index is on active rows only |
| `WITHDRAWAL_REVIEW_OPERATOR` | **refused by the service AND by the script** |
| Unknown user | reported as `USER_NOT_FOUND`, not thrown |

`hasAuthority` returns `false` for every refusal path: malformed id, unknown capability, unknown user, never granted, granted-then-revoked, and every prototype key.

## 6. Provisioning boundary

`scripts/grant-operator-authority.mjs`. **Not an HTTP endpoint, and that is the point.**

`POST /api/admin/grant` is the exact privilege-escalation problem an authorization foundation exists to prevent — and it is circular: the endpoint creating the first operator would have to be guarded by the authority it creates, so it would be either unguarded (an internet-facing endpoint that mints privilege) or permanently unusable.

Provisioning is a deliberate act by a human who already holds database credentials. That is a real boundary: unreachable by a stolen session, a forged token, a crafted body, or a bug in a route, because **there is no route**.

```
node scripts/grant-operator-authority.mjs --user <uuid> --authority RECONCILIATION_OPERATOR
node scripts/grant-operator-authority.mjs --user <uuid> --authority RECONCILIATION_OPERATOR --revoke --reason "left the team"
node scripts/grant-operator-authority.mjs --user <uuid> --list
```

Properties: never run at startup (nothing imports it; test S7/S8); requires an **explicit** target — no `--first-user`, no default, no search, so it cannot promote the wrong user on a database it was not expecting; refuses malformed or unknown arguments; refuses self-grant; refuses the money capability; idempotent; **prints the database name every time**, before acting; reads no environment variable as an authority source.

## 7. JWT decision — **authority is NOT in the token**

Deliberately. A token carrying `authority` keeps granting it until the token expires, so a revocation would not take effect — it would be *scheduled*. The access token says **who you are**; the table says **what you may do**, asked fresh each time.

This also avoids the refresh/version/invalidation machinery CP188's brief flags: no authority versioning, no stale-token semantics, no forced re-login on revoke. `AuthService` is unchanged.

## 8. Cache decision — **none**

Correctness first. A revoked operator must stop being one at the next check, not the next cache expiry. There is no measurement suggesting a lookup on an operator action is worth optimising, and a cache needs an invalidation story there is nothing yet to invalidate against.

## 9. Auditability

The table *is* the audit trail for grants: who holds what, who granted it, when, when it was revoked and why. Revocation preserves the row.

**No generic audit framework was built.** Per Phase 9, if a durable security-audit table is required, that is a separate proposal — not something to expand CP188 into.

## 10. Reconciliation integration

`ReconciliationAuthority` now delegates to the durable lookup:

```
authenticate → req.userId → hasReconciliationAuthority(req.userId) → authorized / refused
```

`hasReconciliationAuthority` and `authorizeReconciliationReview` are **async** — durable authority means asking storage, and a synchronous answer could only have come from a constant. The review functions are async in consequence.

**The argument split survives unchanged.** `actorId` is still first and separate; authority options are still third and separate. A route written as `acknowledge({ ...req.body, actorId: req.userId })` still cannot supply anything that grants privilege (test E2).

The lifecycle, the review service's money-safety properties and its purity are untouched.

## 11. Withdrawal-authority separation

**`RECONCILIATION_OPERATOR` does not imply `WITHDRAWAL_REVIEW_OPERATOR`, and neither implies any payout capability.**

Proved two ways: `GRANTABLE` contains only the reconciliation capability, so the money one cannot be granted through the service or the script (S12, S19, A21); and durably — test D9 inserts a `WITHDRAWAL_REVIEW_OPERATOR` row *directly via SQL*, bypassing the service, and proves the holder still has **no** reconciliation authority. Non-implication holds even for a row that somehow exists.

No payout capability was created. `WITHDRAWAL_REVIEW_OPERATOR` is named so the separation is a fact in the schema rather than a promise in a comment, and so a future checkpoint must grant it deliberately rather than discover reconciliation authority already covered it.

## 12. Security guarantees

Behavioural, not lexical. The tests construct calls carrying `operatorId`, `actorId`, `userId`, `actor`, `role`, `isAdmin` and `authority` in every position a caller controls, and prototype keys in every identity and capability position.

- Authority comes from authenticated server identity; body, query, path and headers reach nothing.
- `__proto__`, `constructor`, `prototype`, `toString`, `hasOwnProperty`, `valueOf` never grant — membership is `Array.includes` with exact comparison, never a property lookup (CP167's lesson).
- Comparison is exact: case variants, whitespace variants and prefixes all denied.
- Unknown capabilities denied, in the application **and** by a database `CHECK` — a direct `INSERT` during an incident cannot invent one.
- `authority` is `NOT NULL` with **no default**.
- No `process.env` in either module.

## 13. Money-movement proof

```
wallet/escrow/settlement/payout imports   0   (+ injected violation)
total imports in the authority service    1   (the pool it reads)
tables touched                            1   (user_authorities)
balance or ledger references              0
password/token/secret storage             0
```

## 14. Production gate

```
WITHDRAWAL_SEND_IMPLEMENTED false    resolveProvider()  NullPayoutProvider
creationAllowed (production) false   isSendAvailable()  false
provider.submit executable calls 0   payout credentials 0
outbound payout HTTP 0               reapPayouts prod callers 0
routes/ files 9 (unchanged)          no reconciliation route
```

## 15. Unresolved deployment decisions

1. **Who provisions the first operator, and under what approval?** CP188 provides the command; it does not decide who may run it or what change-control it sits behind. That is a deployment policy question.
2. **Should operators authenticate through the player token path at all?** They currently would. A shared token means one stolen player session shape is also the operator session shape. A separate path is more surface but better separation.
3. **Second factor for review?** Not required today. It becomes a live question when `WITHDRAWAL_REVIEW_OPERATOR` is eventually grantable, because that one **is** money authority.
4. **Durable discrepancy persistence** — still absent, still a separate reviewed migration checkpoint (CP187 §7). Until it exists there is no reconciliation HTTP surface, so this authority currently guards a service, not a route.
5. **A security-audit table** for grant/revoke events, if the grant table itself proves insufficient.

Carried unchanged: legal characterisation, licence path, provider written approval, fee treatment, network selection, player KYC/AML/sanctions screening/geofencing, provider reconciliation export.

---

*CP188. One migration, one authority service, one provisioning command. No provider, no network, no credentials, no route, no money movement.*

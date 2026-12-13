# CP228 — Address Validation Boundary

```
Production payout networks:        none enabled
Production deposit networks:       none enabled
Production validators:             none registered
Blockchain ownership verification: NOT IMPLEMENTED
Blockchain balance verification:   NOT IMPLEMENTED
Payout provider:                   NOT CONFIGURED
```

No network was enabled, no provider selected, no RPC or explorer
contacted, no key or address added. CP228 closed a hole in the
destination boundary and made the future activation contract
precise.

---

## 0. The defect, found by running it

```js
createDestination(user, { network: "TRON",
                          address: "banana-not-an-address" })

// -> success: true, and an IMMUTABLE row
```

Two more went in the same way: a known-but-unapproved chain, and
the literal strings `"banana"` / `"zzzz"`. Three immutable rows.

**Nothing in CP220 was broken.** Its registry, its per-network
validator contract and its fail-closed `NO_VALIDATOR` rule were
all correct. `WithdrawalDestinationService` simply never learned
about any of them.

CP180.1 had deliberately skipped address validation, and its
reasoning was right *at the time*: validation is chain-specific,
no rail had been chosen, and a regex written then would be read
later as proof the value is well formed when it is only proof
that it matched a guess. **CP220 removed that reason. Nothing
joined them.** The deliberate absence outlived the fact that made
it deliberate.

It could not move money — no payout rail exists. But the
destinations table is what a future rail reads, and an immutable
row written today is a destination nobody validated, waiting for
the day somebody switches a rail on.

## 1. Validator architecture

One registry, CP220's. No `AddressValidatorRegistry`, no
`BlockchainRegistry`, no second destination store. The whole tree
holds exactly **one** `KNOWN_NETWORKS` declaration, asserted by a
directory walk (A28b).

```
canonical network
      ↓
registered validator
      ↓
network-specific address validation
      ↓
immutable destination
      ↓
payout readiness   (still NOT_ENABLED)
```

## 2. The validator contract

`NETWORK_VALIDATOR_INTERFACE` declares two methods and, as data,
what a validator must **not** do:

```
methods:    isWellFormed(address) -> boolean   (syntax only)
            canonicalise(address) -> string    (idempotent)

mustNotDo:  network I/O, RPC calls, explorer queries,
            ownership claims, balance lookups
```

States, in the repository's existing vocabulary:

| Outcome | Reason |
| --- | --- |
| refused | `NETWORK_UNKNOWN` — not a canonical identifier |
| refused | `NETWORK_UNSUPPORTED` — known, not on an allowlist |
| refused | `NETWORK_HAS_NO_VALIDATOR` — supported, unvalidatable |
| refused | `ADDRESS_EMPTY` / `ADDRESS_HAS_WHITESPACE` / `ADDRESS_TOO_LONG` / `ADDRESS_CHARSET` |
| accepted | the network's own validator said yes |

A supported network with no registered validator **refuses**. It
does not fall back to the shared shape rules — a chain nobody can
check addresses for must not wave them through.

## 3. Network-specific separation

The invariant: **same address syntax is not the same network.**

The validator is selected by canonical network, never by a
generic heuristic. The synthetic validators in the test use a
per-network prefix rather than a length or charset rule,
precisely because length and charset are the shared primitives
every chain has — a validator built from those alone would accept
another chain's addresses.

A validator belongs to **one** network and cannot be borrowed.
That case had to be constructed deliberately (A10b): a supported
network with no validator of its own, while another network's
validator sits in the map. It is also the realistic shape — the
first chain gets a validator, the second is approved before its
own is written.

## 4. No production activation

```
SUPPORTED_DEPOSIT_NETWORKS = []   frozen
SUPPORTED_PAYOUT_NETWORKS  = []   frozen
registeredValidatorCount() = 0
```

Six networks are **known**; none is **supported**. Aliases —
`TRON`, `TRC20`, `Ethereum`, `ETH`, `BSC`, `BEP20`, `MATIC`,
`SOL`, `ARB`, bare `USDT`, `USDT-TRON`, `USDT.TRON` — all
resolve to `null` and cannot select a validator. The canonical
identifier in a different **case** does resolve: that is the same
name written differently, not a guess about which chain somebody
meant.

An allowlist containing an alias is **BLOCKED**, not quietly
accepted.

## 5. Synthetic testing

The registry refuses to register a validator for a network it
does not know, so a wholly invented `USDT_TESTNET` could not be
used without adding it to the production vocabulary — exactly the
pollution to avoid.

So the suite borrows a known identifier and supplies its own
allowlist **by injection**. The network is never added to any
production allowlist, and A23/A24/A27 assert production is
untouched after every injection has run. `VALIDATORS.set` has
exactly **one** writer and it is the test-only hook.

## 6. Destination creation

The order, and each rung reachable only through the one below:

```
1. shape        network and address are bounded strings
2. canonical    the network resolves to a known identifier
3. known        it is in the registry's vocabulary
4. supported    it is on the allowlist for this rail
5. validator    that network has one registered
6. address      it passes THAT network's validator
7. only then    a row may be written
```

The INSERT is the only statement in the function and is
unreachable while validation refuses — asserted against a real
database, not by reading.

**With both allowlists empty and no validator registered — which
is production today — every destination is refused at rung 4.**

The **canonical** network and the validator's canonical address
are what get stored. A row must not record the spelling the
caller happened to use, or two spellings of one destination would
be two rows and the unique index would not see them as the same
place.

## 7. Immutability

Migration 021's trigger, unchanged: `BEFORE UPDATE ON
withdrawal_destinations`, `FOR EACH ROW`, calling
`refuse_destination_mutation()`. Address, network, asset, owner,
id and created_at all refuse. Archiving is permitted;
un-archiving is not, once `archived_at` is set.

The service header used to say *"immutability is an absence, not
a trigger"*. That was CP180.1's position and CP220 overruled it —
an absence only holds while every future writer remembers it, and
a redirected payout is not a defect anybody gets to discover
twice. The comment has been corrected to match what the database
actually does.

## 8. Client authority

The owner is the **first positional argument**, separate from the
payload. A caller supplying `userId`, `user_id` or `ownerId` is
ignored — proven behaviourally: the smuggling attempt creates a
row **for the authenticated owner**, and no row exists for the id
the caller tried to inject.

`validated`, `isValid` and `verified` are not read anywhere in
the service, and passing them changes neither the answer nor the
reason. Provider fields — `providerTxId`, `transactionHash` — are
named nowhere in it.

**No HTTP route reaches `createDestination`.** It is unwired, and
A17b pins that: the day a route appears, the assertion fails and
the boundary gets re-reviewed. The CP217-A31 pattern.

## 9. No blockchain I/O

Neither the registry nor the destination service performs `fetch`,
`axios`, an HTTP or WebSocket call, or an RPC; neither imports an
HTTP client or a chain SDK. A thousand validations leave the
registry exactly as it was.

**Address syntax validation does not prove ownership, and does not
prove a balance.** A well-formed address is a string that could
exist on that chain. It is not evidence that it does, that anyone
controls it, or that it holds anything. The interface says so as
data, and nothing in this repository claims otherwise.

## 10. Relationship to payout

A registered validator does **not** enable payouts. With two
validators registered, the rail is still refused. The chain
required is:

```
validator + supported network + provider + credentials
+ submission + lookup + recovery + compliance
```

CP227's readiness contract reports seven other blockers besides
the validator.

## 11. Mutation results — 18 mutants, 18 killed

Four required strengthening the tests first:

| Mutation | Outcome |
| --- | --- |
| canonicalisation bypassed | killed — A12/A13-DEFECT |
| known treated as supported | killed — A13 |
| generic validator for every network | killed — A9/A10 |
| missing validator waved through | killed — A3/I7 |
| **whitespace accepted** | **survived** → A5 pins the reason |
| validator verdict ignored | killed — A7/A10 |
| **wrong-network validator borrowed** | **survived** → A10b added |
| client `validated:true` accepted | killed — A11/A11b |
| insert despite refusal | killed — A12/A13/A14-pre |
| **address validation skipped** | **survived, then crashed** → A12b/A12c |
| **owner from the request body** | **killed only by a source scan** → allowlist made injectable |
| address made mutable | killed — A15/A16c |
| network made mutable | killed — A16/A16c |
| registry gains an outbound call | killed — A20 |
| validator existence activates payout | killed — A22 |
| production allowlist populated | killed — P1/A2/A13/A14-pre |
| second `VALIDATORS.set` writer | killed — A27 |

**The whitespace mutant** is the instructive one. Removing the
whitespace rule entirely left every whitespace address still
refused — by the *synthetic validator's* prefix and length rules,
for a completely different reason. A refusal is not evidence that
the rule you think refused it exists; the reason code is. A5 now
pins `ADDRESS_HAS_WHITESPACE`.

**The owner mutant** died only on a source scan, because the
smuggling attempt was refused at the network rung and never
reached the INSERT. Fixing it properly meant making the
acceptance path genuinely reachable: the allowlist is now
injectable through `validateDestination` and `createDestination`,
exactly as CP220's own allowlists are and for the same stated
reason — *the acceptance path has to be reachable by a test, or
the only thing a suite can observe is a refusal.* No production
caller passes one.

**The skipped-validation mutant** survived twice: first because
A12 asserted only `success === false`, and the column's NOT NULL
constraint happened to refuse the `undefined` that validation
would have caught — a boundary protected by an accident is not
protected. Then, once the reason was pinned, it killed the suite
with a raw PostgreSQL error and no summary line. The call is now
wrapped so the mutation produces a named failing assertion rather
than a stack trace.

### Four vacuous assertions removed

The suite originally carried four `(...)() instanceof Promise`
checks — always true, and copied from an older pattern. One was
worse than useless: it *archived the row* as a side effect, which
then made the real archiving assertion fail against a row that
was already archived. All four were replaced with awaited
assertions.

## 12. Current production posture

```
SUPPORTED_DEPOSIT_NETWORKS  = []      frozen
SUPPORTED_PAYOUT_NETWORKS   = []      frozen
registeredValidatorCount()  = 0
VALIDATORS.set writers      = 1       (test-only hook)
createDestination routes    = 0       (unwired)
WITHDRAWAL_SEND_IMPLEMENTED = false
COMPLIANCE_POLICY_CONFIGURED = false

→ every destination refused at the SUPPORTED rung
→ no payout, no deposit, no money movement
```

## 13. What a future network activation requires

All of these, in its own reviewed checkpoint:

- [ ] **A chosen network** — added to the relevant allowlist
- [ ] **Its validator** — registered through a reviewed production path, not the test hook
- [ ] **A payout provider** — with credentials, submission, lookup and idempotency
- [ ] **CP222 compliance** — an approved policy; independent of all the above
- [ ] **A route** — which will fail A17b until the boundary is re-reviewed

Until then, this repository can describe exactly what a valid
destination for an approved network would look like, and cannot
create one.

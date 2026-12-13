# CP220 — Network & Destination Safety Architecture

Status: **PASS**. **No blockchain network is supported.** Both
allowlists are empty, no address validator is registered, and no
provider exists.

---

## 1. What was found

**No canonical vocabulary.** Two empty allowlists in two files with
two copies of the normalisation rules, and no statement anywhere of
what a network identifier *is*. `"TRON"` in one and `"USDT_TRON"`
in the other would both have been refused — for unrelated reasons
neither file could explain.

**No address validation of any kind.** The column is `VARCHAR(128)`
with a not-blank CHECK. Nothing asked whether a string was an
address, let alone an address *for a given chain*.

**Destinations were mutable.** `WithdrawalDestinationService` only
ever inserts or archives, but the **schema** permitted
`UPDATE withdrawal_destinations SET address = '<attacker>'`. Since
`withdrawals` stores no address of its own — only `destination_id`
— that single statement would have redirected money a user had
already committed, with no state change on the withdrawal and
nothing in its history to show it.

## 2. Canonical model

`server/payments/NetworkRegistry.js`, one vocabulary shared by both
directions.

Form: **`USDT_<CHAIN>`** — `USDT_TRON`, `USDT_ETHEREUM`,
`USDT_BSC`, `USDT_POLYGON`, `USDT_SOLANA`, `USDT_ARBITRUM`.

The token standard appears nowhere. TRC20 says how a *contract*
behaves, not which chain it is deployed on, and a network
identifier has to name the chain because that is what decides where
funds land. `canonicalNetwork("TRON")` and `("TRC20")` both return
`null`; only `USDT_TRON` canonicalises.

### KNOWN is not SUPPORTED

This is the distinction the file turns on.

| | Meaning | Today |
| --- | --- | --- |
| KNOWN | a name this codebase can spell | six entries |
| SUPPORTED | a network money may move on | **empty, both directions** |

Writing the names down makes "TRON is not supported" a *checkable*
statement rather than a silence. A typo'd name is refused for being
**UNKNOWN**; a known name is refused for being **UNSUPPORTED**. Two
refusals, because they are two different mistakes.

## 3. Allowlists

Both frozen (pushing throws), `Array.isArray`-guarded so a
prototype-supplied `includes` cannot count, explicitly normalised
(trim then upper-case, nothing else), and no environment string can
enable anything — `depositNetwork({DEPOSIT_NETWORK:"TRON"})` is
`null`.

The injection point exists so the *acceptance* path is reachable by
a test. It buys nothing else: the KNOWN gate is **upstream** of the
allowlist, so a synthetic name cannot be injected into existence,
and the production constants are unchanged by any injection.

## 4–5. Address validation

`validateAddress(network, address)` — the pair, never the address
alone. The network is judged **first**: an address cannot be
well-formed for a chain that is not supported.

Shared shape rules are conservative and network-*agnostic*: length
bounds (16–128, the upper bound asserted against the column),
ASCII-alphanumeric charset, and **whitespace refused rather than
trimmed** — trimming would make two strings one stored value, and
the unique index would then depend on which spelling arrived first.

**Documented scope:** no Unicode confusable analysis is claimed. A
confusable character is refused as a charset violation, not by
homoglyph detection. No address is case-folded.

The per-network validator registry is **empty**, so a supported
network with no validator still refuses (`NO_VALIDATOR`) — supported
is not the same as checkable. `NETWORK_VALIDATOR_INTERFACE` forbids
RPC, explorer queries and ownership claims: **syntax is not
ownership**.

## 6–8. Destinations

Ownership is enforced by FK plus the route reading `req.userId`; no
route reads a body `userId`, `address`, `network`, `provider`,
`providerTxId` or `transactionHash`.

**Migration 021** makes the record genuinely immutable: a trigger
refuses any change to `id`, `user_id`, `network`, `asset`,
`address` or `created_at`. Archiving stays legal; un-archiving does
not.

### Why a trigger and not a snapshot column

Copying `address` and `network` onto every withdrawal stores a
second copy of the address — CP220 asks explicitly not to keep more
address copies than necessary — and leaves the destination still
mutable, so the two could simply disagree. Freezing the record
means `destination_id` is a stable pointer to a row that cannot
change, so **no snapshot is needed** and there is exactly one place
the payout address can have come from. The FK already prevents
deletion while referenced.

## 9–10. Rails and replay

`sameRail(a, b)` compares **asset + network**, own properties only.
USDT on one chain is not USDT on another; a comparison looking only
at the asset would call them equal, which is the confusion this
checkpoint exists to prevent. Two unresolved networks are not a
match. The database uniqueness scope is `(user_id, network,
address)`, so the same address on two chains is two distinct rows,
and two users may hold the same address.

## 11. Production gate

```
SUPPORTED_DEPOSIT_NETWORKS = []
SUPPORTED_PAYOUT_NETWORKS  = []
registered address validators = 0
production deposit    → unavailable
production withdrawal → unavailable
```

A future developer cannot enable a network by setting an
environment variable: the name must be in `KNOWN_NETWORKS`, on the
direction's allowlist, and have a registered validator — three
edits in three reviewed places, not one `.env` line.

## 12. Remaining blockers

Unchanged from CP214. **P0:** deposit rail, withdrawal payout
provider, USDT network selection, KYC/AML/sanctions,
licensing/jurisdiction/geofencing. **P1:** alert transport, payout
recovery wiring, off-host backup + encryption, backup scheduling.

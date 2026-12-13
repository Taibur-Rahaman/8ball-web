# CP216 — Authoritative Shot Identity & Replay Protection

Status: **PASS**. The invariant is enforced in production code and
demonstrated by tests that fail when the guards are removed.

---

## 1. What was already there

CP214 reported that no socket-level duplicate-shot rejection
existed, that no shotSeq/turnToken/nonce enforcement was found,
and that a replayed shot frame had no explicit rejection path.

**Two of those three were inaccurate.** The trace below is what the
code actually does, and CP216 did not rebuild any of it.

```
CueController / ShotController
  → PoolNetworkAdapter.sendShot()        makeShotId(), claimShot()
  → socket "pool:shot"
  → server.js handler                    identity = socket.data.userId
  → PoolMatchState.validateShot()        ordered refusals
  → PoolMatchState.beginShot()           consumes the turn
  → io.to(match).emit("pool:shotAccepted")
  → setImmediate → resolveShot()         Rapier, server-side
  → io.to(match).emit("pool:shotResult")
  → client reconciliation
```

Already present before CP216:

| Concern | Where | Since |
| --- | --- | --- |
| `clientShotId` generated | `PoolNetworkAdapter.sendShot()` | CP41 |
| Identity required (string, non-empty, ≤100) | `validateShot` → `INVALID_SHOT_ID` | CP41 |
| Exact duplicate refused | `validateShot` → `DUPLICATE_SHOT` | CP41 |
| Second shot while one is in flight | `validateShot` → `SHOT_IN_PROGRESS` | — |
| Player identity from the handshake | `socket.data.userId` | — |
| Wrong player refused | `NOT_YOUR_TURN` / `NOT_A_PLAYER` | — |
| Client-side double-strike guard | `claimShot()` / `_startedShots` | CP41 |
| Per-match isolation | ledger lives on `PoolMatchState` | — |
| Survives reconnect | `poolGames` is not rebuilt on disconnect | — |

What was **genuinely missing**, and is what CP216 built:

1. **No stale-turn rejection.** Nothing in the protocol let the
   server tell a shot composed for turn N and delivered during
   turn N+1 apart from a fresh shot. A shot refused at turn N —
   for `SHOT_IN_PROGRESS`, say — could be replayed later with its
   id still unconsumed and be admitted.
2. **An unbounded ledger.** `seenShotIds` was a `Set` that grew
   for the life of the match with no ceiling.
3. **No idempotent replay.** A retransmit got a bare refusal
   rather than the result it was asking about — the worst answer
   for the reconnecting client that is the common case.
4. **No turn binding.** The ledger recorded *that* an id was seen,
   not *which* authoritative shot it was.

## 2. The identity model

A shot is identified by **(match, player, shot sequence, shot id)**.

- **match** — `PoolMatchState`, one per match in `poolGames`. The
  ledger lives on it, so cross-match isolation is structural
  rather than a check that could be forgotten.
- **player** — `socket.data.userId`, from the verified handshake.
  The payload is never consulted for identity.
- **shot sequence** — `shotSequence`, already authoritative and
  already on the wire as `serverShotId` and in `toSyncState()`.
  CP216 reused it rather than inventing a token.
- **shot id** — `clientShotId`, client-supplied, used **only** as
  an idempotency key.

### The client may state an assumption, never an authority

`clientShotSequence` is optional and carries what the client
*believed* was current. The server uses it in exactly one
direction: to **refuse**. A matching value grants nothing — every
other check still runs — and an absent value grants nothing
either, so an older client is neither locked out nor privileged.
That asymmetry is why reading a client-supplied number here is
safe.

## 3. Behaviour

| Case | Result |
| --- | --- |
| First submission | accepted, simulated once, sequence +1 |
| Exact duplicate | `DUPLICATE_SHOT`; if it is the most recent shot, the stored authoritative result is re-emitted to that one socket |
| Different id, shot in flight | `SHOT_IN_PROGRESS` |
| Different id, consumed sequence asserted | `STALE_TURN` |
| Shot for an earlier or later sequence | `STALE_TURN` |
| Wrong player | `NOT_YOUR_TURN` |
| Non-participant | `NOT_A_PLAYER` |
| Same id in a different match | valid there, inherits nothing |
| Reconnect retransmit | duplicate; answered with the stored result |

A replay emits `pool:shotResult` with `replayed: true` **to the
requesting socket only**. Broadcasting it would show the opponent
one shot resolving twice. Nothing is simulated, no turn moves, no
money is touched.

## 4. Memory and lifetime

`shotLedger` is a bounded insertion-ordered `Map`, ceiling
**256**, oldest evicted first. It dies with the match.

256 is chosen against what replay protection needs: a replay is
dangerous only while a client could plausibly still re-send it —
a retry, a reconnect retransmit, a doubled frame — all within a
handful of shots. A full frame is well under 100 shots. The cost
of the bound is stated rather than hidden: an id evicted after 256
later shots could be admitted again, which is not a window a
client can reach.

`lastResult` holds exactly one result, replaced each time. A
client can only be mid-flight on its most recent shot.

`seenShotIds` remains as a **read-only view** over the ledger, so
the five suites and the rematch path that read it as a `Set` keep
working. Its `add`, `delete` and `clear` **throw**: a write to a
throwaway Set would vanish, and replay protection would look
maintained while being gone.

## 5. Concurrency

The invariant is enforced at the validate/begin boundary, and the
handler runs those two **synchronously** — `PlayAuthorityTest` F4
and `ShotReplayGuardTest` I7 both read the source window between
them and assert there is no `await` or `.then(`.

So the dangerous interleaving is not two handlers racing inside
`beginShot`; it is a second frame arriving after the first
validated and before it began. `ShotReplayGuardTest` I1–I5
exercises exactly that ordering and shows one admission, one
sequence step and one ledger entry.

## 6. Not touched

No physics constant, no Rapier configuration, no cue strike, no
ball simulation, no cloth, no cushion, no rest detection, no
settlement, no escrow, no wallet, no payout, no dependency.
`ShotReplayGuardTest` L1–L4 assert this by reading the locked
constants out of `PhysicsConstants.js` and `TurnController3D.js`
and by proving the shot boundary imports nothing money-related.

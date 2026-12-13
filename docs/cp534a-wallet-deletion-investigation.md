# CP534A — Investigation of the Four Legacy Wallet File Deletions

**Status: PASS (investigation complete).**

**Intent assessment: INDETERMINATE.** The evidence leans towards a deliberate removal. No record of the decision exists.

**Recommendation: keep the files deleted. Ask the owner to confirm before committing CP534 Group 4.**

Nothing functional is lost by keeping them deleted. All four originals stay recoverable from every commit on every branch and from the CP534 backup.

Date: 2026-10-10 · Branch `cp513-held-placement-fix` · HEAD `dbaef0867e357edcce2c73c1e0218ad1ef63b27b`

---

## 0. Safety checks

| Check | Before | After |
|---|---|---|
| Branch / HEAD | `cp513-held-placement-fix` / `dbaef08…` | unchanged |
| `git status --short` | 381 entries | 381 entries, **byte-identical** (`diff` of the two snapshots is empty) |
| Staged | `D src/game3d/physics/PhysicsTestScene.js` only | unchanged |
| Unstaged summary | 123 files changed, +27,035 / −2,196 | unchanged |
| Files modified in the repository during CP534A | — | **none** (`find -newer` the initial snapshot, excluding `node_modules` and `.git`) |
| Restore / edit / stage / commit / reset / stash / clean / delete / branch switch | — | none |
| `.env` | not read | not read |

Every Git operation was read-only: `git show`, `git log`, `git rev-parse`, `git ls-tree`, `git reflog`, and `git --no-optional-locks` against the backup. The only file created is this report.

---

## 1. The four exact paths

These come from `docs/cp534-backup-and-commit-preparation-report.md` §3.4 and were confirmed with `git status --short -- src/wallet/`:

| Path | Working-tree status | HEAD blob |
|---|---|---|
| `src/wallet/RewardManager.js` | ` D` (unstaged) | `6ea1ec1c45523cb3cb3d33a93621209a783dadaf` |
| `src/wallet/Transaction.js` | ` D` (unstaged) | `e223e43ba7f3e1f4f50ee9752da4222d520ab58d` |
| `src/wallet/TransactionManager.js` | ` D` (unstaged) | `a6bfa62f4fb7e5849c9ba4b883b10ee8bcbbc294` |
| `src/wallet/WalletManager.js` | ` D` (unstaged) | `b490ee6be5385c9989796148e7508a5f25e33210` |

At HEAD, `src/wallet/` contained **exactly these four files** (`git ls-tree HEAD src/wallet/`). Its only current occupant is the untracked `src/wallet/WalletModel.js` (CP215).

---

## 2. Original contents and history

### 2.1 History, identical for all four

| Question | Evidence | Answer |
|---|---|---|
| Introduced | `git log --all --follow` | **`aaad98c`** "Checkpoint: stable 1v1 pool game", 2026-08-24 03:16 +0600, MD Javed Arif. Status `A`. A broad snapshot commit (`.env.example`, migrations 000–002, server, routes and so on). **Not** the root commit (the root is `1191b9c`, 2026-07-31) |
| Modified since | `git log --all --follow` lists only `aaad98c` | **Never modified.** No renames |
| Deleted in any commit | No `D` entry on any branch | **Never deleted in history.** The deletion exists only in the working tree, unstaged |
| Other branches | `rev-parse <branch>:<path>` on `master`, `archive-cp517-adapter-sequence`, HEAD and `aaad98c` | Same blob on every branch and since introduction |
| Tags | `git tag` | No tags exist |
| Reflog | 81 entries, back to the initial commit | No entry involves these paths. Working-tree deletions are not recorded by Git |
| Backup (`D:\Backups\8ball-web\cp534-20261010-040427\8ball-web`) | `git --no-optional-locks -C <backup> rev-parse HEAD:<path>` and `status` | The backup's history has **the same four blobs**, and its working tree shows the **same ` D` state**. The backup is a copy of the current situation, **not an independent source**. The authoritative originals are the Git blobs above |

### 2.2 Contents (from `git show HEAD:<path>`)

| File | Size | Export | Members | What it does |
|---|---|---|---|---|
| `RewardManager.js` | 9 lines, 93 B | `default class RewardManager` | `claimDailyReward()` | Returns the constant `100`. No state, no inputs, no currency |
| `Transaction.js` | 15 lines, 243 B | `default class Transaction` | `constructor(id, type, amount, timestamp)` | A plain value object: assigns four fields |
| `TransactionManager.js` | 23 lines, 271 B | `default class TransactionManager` | `constructor()`, `add(transaction)`, `getTransactions()` | An in-memory array: push and return |
| `WalletManager.js` | 33 lines, 374 B | `default class WalletManager` | `constructor()` (`balance = 0`), `deposit(amount)` (`balance += amount`), `withdraw(amount)` (refuses if greater than balance, else `balance -= amount`), `getBalance()` | A **client-side, in-memory balance** that any caller could mutate. No persistence, no network, no validation of `amount` (negative or non-numeric values accepted) |

None of the four imports anything, reads storage, makes a network call, touches SQL or references another module. They are self-contained **unused stubs** from the project's early prototype. They are not an obsolete *implementation* of any shipped feature, because nothing ever imported them.

---

## 3. Dependency and replacement analysis

### 3.1 References (current working tree and HEAD)

| Kind | Search | Result |
|---|---|---|
| Static and dynamic imports | `git grep` at HEAD over the whole tree excluding `src/wallet/`; working-tree grep over `src`, `server`, `e2e`, `scripts` (`.js`, `.mjs`) | **None** |
| String / path references | Class names and `src/wallet/Transaction` across **every file in the project**, excluding `node_modules` and `.git` (docs, logs, transcripts, root files) | Only (a) the CP533/CP534 reports and (b) `cp433-20261006-063705.log`, a `git status` listing (§4) |
| Zip archives | Every `.zip` under `docs/` and `Design Source/`, unpacked to stdout and searched | **None** |
| Build configuration | `index.html`, `vite.config.js`, `playwright.config.js`, `package.json` | None |
| Tests | No suite imports them. Six suites walk `src/` (`PaymentSecurityScannerTest`, `PayoutFoundationTest`, `CommercialMoneyRailReadinessTest`, `DuplicatePathPoolSafetyTest`, `WithdrawalCancelTest`, `PaymentEventStateMachineTest`) | Their patterns (`.credit(`, `INSERT INTO wallet_transactions`, `req.body.userId…`, balance columns, `UPDATE withdrawal_destinations`) were applied to the four original contents: **no hits.** Restoring or deleting the files changes no scanner's result |
| Documentation | `docs/CP215_WALLET_UI_FOUNDATION.md` and all other reports | Not mentioned (§4) |

### 3.2 What replaced them

Responsibility for money moved entirely to the server, and the client only displays server data:

| Old stub | Current owner |
|---|---|
| `WalletManager` balance | **Server:** `server/services/WalletService.js` (`getWallet`, `credit`, `debit`, …) on the `wallets` table and the `wallet_transactions` ledger. **Client:** `src/wallet/WalletModel.js` (CP215), a pure view model that **copies** `available`/`locked` from the server row and derives only a display total flagged `displayOnlyTotal`. `src/network/WalletClient.js` (`GET /api/wallet/me`) and `src/game3d/ui/WalletPanel.js` (deposit and withdraw disabled, with no listener attached) |
| `Transaction`, `TransactionManager` | Server ledger `wallet_transactions`, read through `GET /api/wallet/me/transactions`. The client allowlists display fields (`WalletModel.toDisplayTransaction` / `toHistoryModel`) |
| `RewardManager.claimDailyReward` | **No replacement.** No daily-reward feature exists on the server either. The stub never worked (a constant, no currency, no persistence) |

**Duplicate money paths.** A search of current `src/` (excluding tests) for `balance +=`, `balance -=`, `.balance =`, `deposit(` and `withdraw(` finds only `GameplayScene.js:2038/2045`. That code stores the **server-reported** `matchResult.balance` for display; it does no arithmetic. **No client-authoritative balance logic remains** once these files are gone. Restoring `WalletManager` would reintroduce exactly that pattern, which CP215 lists as excluded ("no fake balance, no client-authoritative state").

Two related legacy files from the same commit are still tracked and unchanged:
- `server/models/Wallet.js`: a read-only shape with a total getter and no mutation.
- `shared/constants/TransactionType.js`: still in use by `WalletModel.js`.

Neither is a duplicate money path, and both are outside this investigation's scope.

### 3.3 Impact of keeping them deleted

| Area | Impact | Evidence |
|---|---|---|
| Build output | None | CP534: `vite build` gives **102 modules** at HEAD and with the deletion. The files were never bundled |
| Runtime | None | Nothing imports them |
| Tests | None | CP534 `v4-wallet`: 73/73 suites, 4,296 assertions, identical to HEAD. Scanner patterns: no hits (§3.1) |
| Migrations / database | None | No SQL, no schema dependency |
| External integrations | None | No network, storage or exports used outside the file |
| Recoverability | Full | The originals are blobs in every commit since `aaad98c` and in the backup's `.git` |

---

## 4. Intent assessment: **INDETERMINATE (leaning intentional)**

### Evidence for a deliberate removal

1. **The removal was selective, not a sweep.** `aaad98c` added at least eleven other stubs that are equally unreferenced (`src/cues/*` ×4, `src/friends/*` ×3, `src/match/{MatchHistory, MatchManager, MatchResult, PrizeManager}.js`, `src/profile/ProfileManager.js`). All of them **still exist**. Only `src/wallet/` was emptied, and it was emptied **completely** (all four of four).
2. **It matches a documented design rule.** CP215 states "no fake balance, no client-authoritative state", and CP160 established one server-side accounting system. `WalletManager` is a client-side mutable balance, the exact pattern those checkpoints rule out.
3. **The timing points to CP215.** The directory `src/wallet` was last modified at **2026-09-17 23:40:44.587 +0600**, **57 ms** after `src/wallet/WalletModel.js` was written (23:40:44.530). `WalletModel.js` has not changed since. A directory's modification time changes whenever an entry is created, deleted or renamed, so the four deletions happened **no later than** that moment. That is the CP215 work session: `WalletPanel.js` and its test at 2026-09-18 00:32, the CP215 report at 00:50. The 57 ms gap fits an automated or editor-driven operation in the same pass. It is also compatible with the deletions happening earlier and the last directory change being an atomic save of `WalletModel.js`.
4. **The deletion has persisted.** It was already present in a `git status` captured in the PowerShell transcript `cp433-20261006-063705.log` (2026-10-06 06:37, lines 141–144), and it has survived every checkpoint since without being restored.

### Evidence against, or missing

1. **No record of the decision exists.** The CP215 report describes `WalletModel.js` as "(new)" and lists everything CP215 did *not* do, but never mentions removing these files. No other report, log, commit message or transcript explains them.
2. **The deletion is unstaged**, unlike the deliberately **staged** `PhysicsTestScene.js` deletion. A deliberate, reviewed removal would usually be staged or noted.
3. **Silent deletion as a side effect is possible.** An assistant or tool clearing a directory while adding `WalletModel.js` would leave exactly this footprint. Lack of references shows the deletion is *safe*, not that it was *intended*.

**Conclusion.** Technically safe, consistent with project policy, and very probably part of CP215. But no one recorded the decision, so intent **cannot be established from the repository**.

---

## 5. Recommendation

**Keep deleted. Ask the owner to confirm.**

- **Do not recover the files into the working tree.** They have no function, nothing depends on them, and `WalletManager` would reintroduce a client-side mutable balance against CP160/CP215. Recovery for review isn't needed either: the full contents are in §2.2 and stay retrievable with `git show dbaef08:src/wallet/<File>.js` and from the backup.
- **Before committing CP534 Group 4,** get one explicit confirmation from the owner, for example: "The four `src/wallet/` stubs were intentionally removed with CP215." Record it in the commit message: `Remove unused legacy client wallet stubs (superseded by CP215 WalletModel; client holds no balance)`.
- If the owner says the deletion was **not** intended, the safe action is still not to restore `WalletManager` into the app. Keep the history reference instead. Restoring `RewardManager` for a future rewards feature would mean a server-side design, not this stub.
- **Optional follow-up (not CP534A):** the other unreferenced `aaad98c` stubs listed in §4 are the same kind of dead code and could be reviewed together later. This report does not recommend touching them now.

---

## 6. Verification performed and limitations

### Performed

- Exact paths taken from the CP534 report and confirmed with `git status -- src/wallet/` and `git ls-tree HEAD src/wallet/`.
- Contents from `git show HEAD:<path>`. Blob IDs compared across HEAD, `master`, `archive-cp517-adapter-sequence`, `aaad98c` and the backup's `.git`.
- `git log --all --follow` per file, `git reflog` (81 entries), tag check (none).
- A whole-project text search (excluding `node_modules` and `.git`), plus a zip-content search, for every class name and path.
- Security-scanner patterns from six `src/`-walking suites applied to the original contents.
- A client balance-logic search across `src/`.
- Filesystem timestamps of `src/wallet/`, `WalletModel.js`, `WalletPanel.js` and the CP215 report.
- Before/after `git status`, staged-diff and `find -newer` checks (§0).

### Limitations

- **Git does not record when or by whom a working-tree file was deleted.** The timing in §4 rests on directory and file modification times. These can be changed by copies, restores or editors, and only give an upper bound ("no later than 2026-09-17 23:40:44.587").
- No transcript or log from the CP215 session itself (2026-09-17/18) exists in the project. The earliest status snapshot found is from 2026-10-06.
- The Windows Recycle Bin, editor histories and assistant session logs outside the project were not examined; they were out of scope for a read-only repository investigation.
- The CP534 test results cited in §3.3 come from the CP534 isolated clones; no tests were re-run here.

CP534A complete. No files restored, no groups committed, CP535 not started.

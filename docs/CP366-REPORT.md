# CP366 — COMMERCIAL ACTIVATION DEPENDENCY AUDIT

## AUDIT COMPLETE — nothing activated, configured or changed

Audit-only, so this executed here. Evidence:
`docs/CP366-COMMERCIAL-ACTIVATION-AUDIT.txt` (1,071 lines).

```
Physics digests        : unchanged (all four)
Protected file hashes  : all 6 identical to the CP362 baseline
Providers activated    : NONE
Networks enabled       : NONE
Compliance configured  : NONE
Money endpoints enabled: NONE
```

---

## The finding that reframes the checklist

The script marks all 22 dependencies `[OPEN]` unconditionally. That is a
template, not an audit, and it hides the distinction that actually matters:

> **For 19 of 22 items the code boundary already exists and is waiting on a
> configuration value or an external counterparty. Only 3 need code.**

This repository has **31 contract modules** already written:

```
server/payments/     DepositProviderContract        PayoutProviderContract
                     DestinationOwnershipContract   NetworkActivationContract
                     ProviderCompatibilityContract  CommercialProviderEvidenceContract
                     ExecutionIntegrationContract   ProductionActivationContract
                     ProductionActivationExecutionContract
                     ProductionApprovalContract     ProductionApprovalDecisionContract
server/compliance/   ComplianceDecisionContract     TransactionMonitoringContract
                     CommercialComplianceEvidenceContract
server/audit/        ApprovalAuditContract          ApprovalVerificationContract
server/operations/   BackupJobContract              BackupDestinationContract
```

plus 14+ withdrawal/destination/reconciliation migrations
(`011_withdrawals`, `013_withdrawal_destinations`,
`021_immutable_withdrawal_destinations`, `016-018_reconciliation_*`,
`025_production_approval_authorities`, …).

These are not stubs. `NetworkActivationContract` exports
`validateNetworkConfiguration()`, `classifyCredential()`, `ACTIVATION_STATE`,
`ACTIVATION_BLOCKER`, `TOKEN_STANDARD`. `ProviderCompatibilityContract` exports
`DEPOSIT_CAPABILITY`, `PAYOUT_CAPABILITY`, `CAPABILITY_STATE`,
`PROVIDER_POSTURE`, `COMPATIBILITY_REFUSAL`. The interfaces a provider must
satisfy are already specified and tested.

What is absent is the provider itself. `server/payments/payoutProvider.js:34`
says so directly:

> `// resolveProvider() therefore has no parameters, no lookup and no`

`resolveProvider()` (`:111`) returns a fixed not-implemented posture;
`:128` gates everything on `resolveProvider().implemented === true`.

## Classification of all 22 dependencies

### A — EXTERNAL COUNTERPARTY REQUIRED (not code work): 11

| Dependency | Code boundary | What is actually missing |
|---|---|---|
| DEPOSIT_PROVIDER_REQUIRED | `DepositProviderContract` | a contracted deposit provider |
| WITHDRAWAL_PROVIDER_REQUIRED | `PayoutProviderContract`, `payoutProvider.js` | a contracted payout provider |
| KYC_PROVIDER_REQUIRED | `ComplianceModel`, `EligibilityService` | a KYC vendor |
| AML_PROVIDER_REQUIRED | `TransactionMonitoringContract` | an AML vendor |
| SANCTIONS_PROVIDER_REQUIRED | `ComplianceDecisionContract` | a sanctions screening vendor |
| GEOLOCATION_PROVIDER_REQUIRED | `EligibilityService` | a geolocation vendor |
| JURISDICTION_POLICY_REQUIRED | `ALLOWED_JURISDICTIONS = []` | a legal decision on jurisdictions |
| AGE_POLICY_REQUIRED | `ComplianceModel` | a legal age policy per jurisdiction |
| PROVIDER_COMPATIBILITY_APPROVAL_REQUIRED | `ProviderCompatibilityContract` | a provider to assess |
| FINAL_PRODUCTION_APPROVAL_REQUIRED | `ProductionApprovalContract` + `025_production_approval_authorities` | named approvers signing off |
| DEPOSIT_CONFIRMATION_POLICY_REQUIRED | `describeDepositPosture()` | a confirmation-depth decision per network |

**No engineering work closes any of these.** They are commercial, legal and
vendor-selection decisions.

### B — CONFIGURATION ONLY, seam complete: 8

| Dependency | Current value | Becomes satisfied by |
|---|---|---|
| DEPOSIT_NETWORKS_REQUIRED | `SUPPORTED_DEPOSIT_NETWORKS = Object.freeze([])` | populating the allowlist |
| PAYOUT_NETWORKS_REQUIRED | `SUPPORTED_PAYOUT_NETWORKS = Object.freeze([])` | populating the allowlist |
| USDT_NETWORK_ALLOWLIST_REQUIRED | both of the above empty | same; `KNOWN_NETWORKS` already populated |
| DEPOSIT_WEBHOOK_AUTH_REQUIRED | `PaymentEventIngestion`, `WebhookSignature` suites exist | provider secret |
| PRODUCTION_SECRETS_REQUIRED | `DeploymentConfigTest` 116 assertions green | real secret values |
| PRODUCTION_DATABASE_REQUIRED | `PRODUCTION_DATABASE_NAMES` guard present | a provisioned production database |
| DESTINATION_OWNERSHIP_CONTROL_REQUIRED | `DestinationOwnershipContract`, `021_immutable_withdrawal_destinations` | selecting a proving mechanism |
| OPERATIONAL_RECOVERY_REQUIRED | `BackupJob`, `BackupScheduler`, `BackupRetentionPolicy`, `RestoreGuardTest` green | backup destination + schedule config |

### C — CODE WORK REMAINING: 3

| Dependency | Status |
|---|---|
| **DEPOSIT_RECONCILIATION_REQUIRED** | `LedgerReconciliation`, `ReconciliationAuditTest`, `017_reconciliation_runs` exist — but every reconciliation suite is **NOT RUN** (no database). Completeness is unverified, not absent. |
| **WITHDRAWAL_RECONCILIATION_REQUIRED** | same — `WithdrawalSettlementService`, `WithdrawalReviewService`, `018_reconciliation_review_audit` present, all suites NOT RUN. |
| **PRODUCTION_RUNBOOK_REQUIRED** | `DEPLOYMENT.md` and `server/tests/TOURNAMENT_E2E_RUNBOOK.md` exist; no end-to-end money-operations runbook covering deposit failure, payout failure, reconciliation discrepancy and incident response. |

The first two are **unverified rather than unbuilt** — which is a different and
smaller problem than it looks, and it collapses into the same blocker as
everything else: those suites need PostgreSQL.

## A notable safety stance

`DestinationOwnershipContract.js:119-120`:

```js
export const existsImpliesOwnership = () => false;
export const validatedImpliesOwnership = () => false;
```

The contract explicitly refuses to infer that a syntactically valid or
previously-seen address belongs to the user. Combined with
`021_immutable_withdrawal_destinations.sql`, that is the correct posture for
USDT payouts, where a wrong destination is unrecoverable. Worth preserving
through activation — it will be tempting to relax it for onboarding friction.

## Production gates re-confirmed

`devOnly` in both `wallet.routes.js:39` and `match.routes.js:51` returns **404**
when `NODE_ENV === "production"`, with the documented reasoning that a
production endpoint should not advertise its own existence. `IS_PRODUCTION` is
snapshotted at module load — deliberate, fails safe, decided at boot.

## Integrity

```
PHYSICS-TEXT-DIGEST   bd782f9de535fb5a07f2439c6377f697b5e7fbc82ea09ffae153a67953a184c6
PHYSICS-CONST-DIGEST  bcc6b451792055b85703dc206b6dd69a9435e86fe0484edbd92e91c0cd18d591
PHYSICS-SIM-DIGEST    71b6370aab4921cb3cae36794797620ad656563472625530f1a13c128a765194
COLLIDER-DIGEST       af922cdab2d44dffb308081bb9616a7e4c5f27db758ef980680ebab3c300d3fb
```

All six protected files hash-identical to the CP362 baseline. Content, not
mtimes.

## Script notes

- The 22-item checklist is emitted as `[OPEN]` unconditionally, with no
  detection. Section 11 therefore produces the same output on any repository.
  The classification above is derived from the actual constants and contract
  exports instead.
- Section 12 restates CP365's four blockers as "expected" without re-verifying
  them. They were re-verified here from source and all four hold.
- Several `rg` invocations pass `config` and `migrations` as search roots; those
  directories do not exist at the repository root (the real paths are
  `server/config` and `database/migrations`), so those scans would return
  nothing on a Windows run too.
- `.env*` is included as an `rg` path. It resolves to the real `.env`, which
  holds `DB_PASSWORD`. Scans that may print secrets into a committed evidence
  file are worth avoiding — I excluded `.env` and recorded variable **names**
  only.

## Conclusion

**Engineering is not the gating factor for commercial launch.** The seams,
contracts, schema, approval chain, audit trail and refusal semantics are built
and — where a database is not required — tested. Three items need code, two of
which are really "needs verification against PostgreSQL".

**Nineteen of 22 dependencies are commercial, legal or configuration work**: a
deposit provider, a payout provider, four compliance vendors, jurisdiction and
age policy, network allowlists, production secrets and database, and a named
approval chain.

Commercial activation remains intentionally blocked. Nothing in this audit
changes that, and nothing here should be used to justify enabling a provider or
a network — each has its own approval chain already encoded in
`ProductionApprovalContract` and `025_production_approval_authorities`.

The engineering work still outstanding is unchanged and needs your Windows host:
the 82 DB-backed money suites (including both reconciliation families above),
the three-way physics digest after a successful build, and the browser matrix —
**CP350 has still never run.**

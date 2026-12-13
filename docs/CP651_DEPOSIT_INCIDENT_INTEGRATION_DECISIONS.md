# CP651 - Deposit incident integration decisions

**Status:** approved decisions. This is a record, not an implementation.

**Scope:** these four decisions concern how the deposit incident store
(`server/reconciliation/DepositIncidentStore.js` and
`DepositIncidentContract.js`, migrations 034 and 035) will eventually be
connected to reconciliation, operators and alerts.

**What this document does not do:** it authorizes no route, no scheduler,
no alert, no reconciliation wiring, no migration and no schema or contract
change. As of this record the incident store is not called by any
production code, and no deposit sweep is scheduled.

---

## D1 - Operator authorization

Initially reuse the existing `RECONCILIATION_OPERATOR` authority for
**viewing, acknowledging and resolving** deposit incidents.

Any future route that exposes incidents must:

- use a dedicated authorization seam, as the existing reconciliation review
  service does, rather than calling the store directly; and
- derive the acting user **exclusively from the authenticated token**
  (never from a request body, query string or any caller-supplied field).

No routes are authorized by this decision.

## D2 - Incident recording

Record an incident **immediately** when a valid finding is detected. A
finding is not suppressed because it has been observed only once.

If a confirmation threshold is ever introduced, it applies **only to alert
delivery**, never to whether an incident is recorded.

## D6 - Bounded processing

The future reconciliation-to-store integration must support:

- a **configurable maximum number of findings** processed per run; and
- a **configurable time budget** per run.

Reaching either limit must produce an **explicit partial / incomplete
outcome**. Findings must **never be silently truncated**, and a run that
did not process everything must **never be reported as CLEAN**.

**Numeric defaults remain undecided**, pending performance evidence. This
decision fixes the behavior, not the numbers.

## D7 - Resolution reasons

The deposit incident contract keeps its **four** resolution reasons:

- `FALSE_POSITIVE`
- `REMEDIATED_EXTERNALLY`
- `SUPERSEDED`
- `DUPLICATE`

For the record, `server/reconciliation/ReviewIntegrityContract.js` defines
**two additional** reasons that the incident contract does not accept:

- `NO_LONGER_APPLICABLE`
- `ACKNOWLEDGED_PENDING_EXTERNAL_ACTION`

Neither contract, nor the database schema, is changed by this decision.

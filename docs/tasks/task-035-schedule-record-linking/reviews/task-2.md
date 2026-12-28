# Review: Task 2 (shared advance, locked update, createdAt)

Verdict: APPROVED_WITH_FINDINGS

Range `8ee3ef1..d54f7b1` (one commit, seven files, all in
`apps/fleet-service/internal/maintenanceschedule/`). It matches the brief's file list.

Paths below are relative to that package.

## Spec compliance

| Requirement | Result | Evidence |
|---|---|---|
| `AdvanceTarget` and `AdvanceMatchingTx` signatures | PASS | `administrator.go:15-20`, `:136` |
| `UpdateLocked` replaces `Update` | PASS | `administrator.go:29`, `:68`; `Update` is gone from the interface |
| `lockSchedule`: Postgres-only `FOR UPDATE`, `deleted_at IS NULL`, `ErrNotFound`, comment moved | PASS | `administrator.go:154-188` |
| `advanceLocked` judges status against `odometer` | PASS | `administrator.go:192-229` |
| `AdvanceTx`: `server.ErrNotFound`, `Active` check, `miles` as odometer | PASS | `administrator.go:122-134` |
| `AdvanceMatchingTx`: `EqualFold`, refusals are `server.ErrValidation`, other errors unchanged | PASS | `administrator.go:136-151` |
| `UpdateLocked`: lock, mutate, same column map, re-read on `tx` | PASS | `administrator.go:70-99`; column map keys are unchanged from the old `Update` |
| `mutate` is the old body from `apply` through `WithStatus`; signature kept; `ErrNotFound` mapped | PASS | `processor.go:89-104` |
| `Attributes.CreatedAt`, `json:"createdAt,omitempty"` | PASS | `rest.go:45`, `:73-75` |
| Eight tests from the table | PASS | see Test honesty |
| No edits to existing Complete assertions | PASS | test diff only adds tests and rewords two comments |
| Only response addition is `createdAt` | PASS | `Transform` change only; `InternalDueSchedule` (`rest.go`) is untouched |

## Checks requested by the controller

**Every query in a transaction uses `tx`.** PASS. In `UpdateLocked`: `lockSchedule(tx, …)`
(`:71`), `tx.Model` (`:80`), `get(tx, …)` (`:98`). The `mutate` closure in `processor.go:90-100`
and the PATCH `apply` closure in `resource.go` run no queries. `AdvanceTx`, `AdvanceMatchingTx`,
`lockSchedule`, `advanceLocked` and `applyAdvance` use only the handle passed in.

**PATCH contract.** Unchanged. The route still does `GetByID`, authz and date parsing before
`proc.Update`. Validation, recompute, column map and re-read are the same. `active` is now written
from the locked row, as design §4.6 intends. PATCH takes only the schedule lock, so it adds no
vehicle/schedule lock-order cycle.

**Complete's stored results.** Unchanged. `AdvanceTx` passes `miles` as both service mileage and
odometer, and the column map in `advanceLocked` is the old one. `applyAdvance` now receives
`m.ID()` (the stored ID) instead of the caller's string; it is the same row.
The one behaviour change: a missing schedule inside the Complete transaction was
`gorm.ErrRecordNotFound` (not matched by `server.StatusFor`, so 500) and is now 404, as the brief
asks. `AdvanceTx` also now refuses a soft-deleted row.

**Missing-row mapping.** Complete: `administrator.go:124-126` to `server.ErrNotFound`.
PATCH: `processor.go:101-102` to `server.ErrNotFound`. Batch advance: `administrator.go:138-140`
to `server.ErrValidation`.

**Test honesty.**

| Test | Fails without the change? |
|---|---|
| `TestAdvanceMatchingTx_advances` | Yes (new API). The `overdue` assertion also separates odometer 70000 from service mileage 64600 |
| `TestAdvanceMatchingTx_refuses` | Yes. The inactive case would still be refused by `applyAdvance`'s guard without the in-Go check, which is the same behaviour |
| `TestAdvanceMatchingTx_ignoresIDCase` | Yes, fails with `==` comparison |
| `TestCompleteInTransaction_missingScheduleIsNotFound` | Yes by inspection (old code returned the gorm error). Not run against the old code |
| `TestProcessorUpdate_missingIsNotFound` | No against the old code; it pins preserved behaviour and fails if the new mapping is dropped |
| `TestUpdateLocked_mutateErrorWritesNothing` | Yes (new API) |
| `TestUpdateLocked_seesCurrentState` | New API only; see finding 1 |
| `TestTransform_createdAt` | Yes |

## Non-blocking findings

1. `processor_update_test.go:204`: `TestUpdateLocked_seesCurrentState` deactivates the row before
   calling `UpdateLocked`, so any implementation that reads at call time passes, including one
   with no transaction or lock. No test would catch losing the transaction around
   lock/mutate/write. The brief specified this assertion and SQLite has no `FOR UPDATE`, so the
   locking rests on inspection (`administrator.go:70-99`, `:175-181`).
2. `administrator.go:59`: the `Insert` comment says deactivation "always goes through AdvanceTx's
   column-map UPDATE". `AdvanceMatchingTx` and `UpdateLocked` also deactivate. The comment was
   already inexact for PATCH before this change.
3. `administrator.go:199`: a time-only schedule advanced by a record with no mileage stores
   `last_completed_mileage = 0`, replacing an earlier reading. This follows the brief ("last
   completed becomes the point") and is raised by the implementer. It becomes reachable in Task 3;
   confirm it is intended.

The implementer's other concern (a non-UUID schedule ID giving 500 on Postgres) is covered by
design §4.1 step 1 and Task 3's `parseScheduleIDs`. Not a Task 2 defect.

## Not evaluable

1. Row-lock behaviour under concurrent Postgres transactions. The package tests run on SQLite,
   which skips the lock clause.

## Commands run

- `go test -count=1 ./apps/fleet-service/internal/maintenanceschedule/`: `ok`.
- `gofmt -l` and `go vet` on the package: no output.
- The test run modified `go.work.sum`; restored with `git checkout go.work.sum`. It was modified
  again at 13:16:54, after that restore and with no Go command of this review running; left as is
  because another process (likely the separate gate run; unverified) may own it. The pre-existing
  change to `agent-ledger.tsv` was left alone.
- `tools/verify.sh` not run, per instruction.

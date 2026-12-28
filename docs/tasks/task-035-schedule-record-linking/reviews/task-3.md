# Review: Task 3, advance schedules while creating a record

Verdict: APPROVED_WITH_FINDINGS
Range: a643e71..2dc11cd (one commit, 14 files; matches the brief).

Paths below are under `apps/fleet-service/internal/` unless stated.

## Requirements

| Requirement | Result | Evidence |
|---|---|---|
| `ScheduleAdvancer`, `AdvanceInput` as in design 4.2 | PASS | `maintenancerecord/advance.go:15-28` |
| `parseScheduleIDs` canonical, unique, sorted, nil for none, 422 on malformed | PASS | `advance.go:34-47` |
| `Insert(..., then)` runs after the mileage append | PASS | `maintenancerecord/administrator.go:68-76` |
| `CreateAndAdvance` fills `in.Record`; nil advancer writes nothing | PASS | `processor.go:51-59`; returns before `Insert` |
| Order: RequireWrite, ID parse, ownership | PASS | `resource.go:170`, `:175`, `:221` |
| Service date from the caller's offset, then UTC | PASS | `resource.go:197-201` |
| No IDs: same calls as before | PASS | `resource.go:245-246`; `Create` passes a nil `then` (`processor.go:45`), and `parseScheduleIDs` does no I/O |
| `TraceID` from the correlation ID | PASS | `resource.go:253` |
| `CurrentTx`, `ErrNotFound` for missing or deleted | PASS | `mileage/administrator.go:37-48` |
| `publishCompleted` shared by both paths, behaviour unchanged for Complete | PASS | `completion_db.go:84`, `:128-144` |
| `AdvanceForRecordTx` reads the odometer once, then advances and publishes per ID | PASS | `completion_db.go:94-123` |
| `AdvanceMatchingTx` on the interface; compile-time assertion | PASS | `completion_db.go:23`, above `AdvanceForRecordTx` |
| `cmd/main.go` passes `completionDeps`, wired with recorder and emitter | PASS | `cmd/main.go:146-151`, `:315` |
| `administrator.go` comment correction | PASS | `maintenanceschedule/administrator.go:57-60`; matches the column-map updates at `:222` onward |

## Atomicity

Every query and write on the advance path takes `tx`: record and documents
(`InsertTx`, `tx.Create`), mileage (`AppendTx(tx, ...)`), odometer
(`CurrentTx` uses `tx.Table`), schedule lock and update (`lockSchedule(tx)`,
`applyAdvance(tx)`), activity (`d.record(tx, ...)`) and outbox (`d.emit(tx, ...)`
to `sharedevents.Enqueue(tx, env)`). `then`'s error is returned from the
transaction closure, so everything rolls back. PASS.

## Lock order and rejections

Order is record insert, mileage append (vehicle row), then schedules in ascending
ID order, the same vehicle-before-schedule order as Complete. No eligibility check
runs before the insert. PASS.

Malformed (`advance.go:42`), missing, inactive, foreign and ineligible
(`administrator.go` `AdvanceMatchingTx`) all return the plain
`server.ErrValidation`. PASS. A `CurrentTx` `ErrNotFound` (vehicle deleted
mid-request) is a 404 about the URL vehicle, not about a selection.

## Tests

`go test -count=1` on `mileage`, `maintenancerecord`, `maintenanceschedule`: all
`ok`. `go vet ./...` printed nothing. The `go.work.sum` change that run made was
reverted.

Every row of both brief tables and `TestCurrentTx` exists.

- Rollback tests are honest. If `then` ran after commit, the record, document and
  mileage counts would be non-zero. The event doubles write on the `tx` they
  receive, and a query off `tx` would hit a second empty `:memory:` database.
- `secondIneligibleRollsBackFirst` deactivates the greater ID, so the first is
  advanced before the refusal.
- `withoutSchedulesNeverAdvances` and `viewerCannotAdvance` also hold without the
  feature (apart from the new signature). They are regression guards, as the brief
  intends.

## `maintenance.completed` UUID case

No wrong or missed result.

- The only consumer is `apps/notification-service/internal/consumer/consume.go`.
  It reads `vehicle_id` (`:106`) and never `category_id`.
- That value goes only into `notification.Entity.VehicleID`, declared
  `type:uuid` (`notification/entity.go`), so Postgres stores it lowercase.
- Deduplication uses the user, type and event ID (`consume.go` `dedupeKey`), not
  the vehicle ID. Recipients come from the envelope `FleetID`, taken from the
  stored vehicle.
- Admin reassignment compares that uuid column (`admin/reassign.go:39`).
- The activity event's `vehicle_id` column is separate from its JSON payload. A
  search of `apps/` for reads of `vehicle_id` or `category_id` out of the payload
  found none.

The residual effect is cosmetic: the outbox and activity JSON keep the caller's
case.

## Non-blocking

1. `maintenancerecord/resource.go:257`: `log.WithError(err).Error` now also fires
   for an ordinary 422 schedule refusal, so client mistakes log at error level.
2. `maintenancerecord/resource.go:253`: no test asserts `TraceID`, so dropping it
   would go unnoticed (the brief's table did not ask for it).

## Not evaluable

1. FR-3.6 under real concurrency: the tests are SQLite only, so `FOR UPDATE`
   blocking on Postgres is not exercised. By reading, `lockSchedule` locks on
   Postgres and `applyAdvance` re-asserts `active`.

# Link Service Records to Schedules, and Manage Schedules: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Logging a service can advance its matching schedules in the same transaction, and schedules can be edited and deleted in the app.

**Architecture:** `maintenancerecord` keeps ownership of the create transaction and calls an injected `ScheduleAdvancer`, which `maintenanceschedule.CompletionDeps` implements. One pure server function decides eligibility; the web app mirrors it for display, and both are tested against one JSON case file. The task-034 schedule form gains an edit mode.

**Tech Stack:** Go (chi, GORM; SQLite tests plus opt-in Postgres tests); React 19, TypeScript, React Hook Form, Zod 4, TanStack Query 5, Radix, Tailwind 4, Vitest + Testing Library.

**Spec:** `docs/tasks/task-035-schedule-record-linking/design.md` (requirements: `prd.md` in the same folder). `§` numbers refer to the design, FR numbers to the PRD.

## Global Constraints

- No new entity, column, migration, package, dependency, or notification-service change.
- `NextDue`, `DueState`, reminder rules, and notification copy are unchanged. The existing Complete tests pass without edits.
- The PATCH, DELETE, and `/complete` contracts are unchanged. The only response addition is `createdAt` on schedules.
- Every rejected `completeScheduleIds` selection returns plain `server.ErrValidation` (422) and writes nothing. It never reveals why, or whether an ID exists.
- Eligibility reads `NextDue`, never the stored `next_due_*` columns.
- Inside a transaction, every query uses `tx`. The SQLite fixture is `:memory:`, so a query on `a.db` opens a second, empty database.
- Dates are compared by UTC calendar day on the server and as `YYYY-MM-DD` strings on the client. Month overflow normalizes; it never clamps.
- `lib/dateOnly.ts`, `lib/maintenanceDue.ts`, and `lib/scheduleAdvance.ts` contain no React or form imports.
- No effect may write form values or checkbox selections (§3.4).
- Zod schemas live in `lib/schemas/`; no `any`; `cn()` for conditional classes. Negative call assertions use `expectNoCall` from `src/test/expectNoCall`.
- Run commands from the worktree root. Go: `go test ./apps/fleet-service/internal/<pkg>/`. Web: `npm run -w apps/web test -- <path relative to apps/web>`. Before each web commit, `npm run -w apps/web build` and `npm run -w apps/web lint` must also exit 0.
- `node_modules` is absent in this worktree. Run `npm ci` once before the first web task.
- Every commit message ends with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.

## Review Focus

1. A vehicle or category UUID sent in uppercase: Postgres returns lowercase, so an exact comparison would refuse a valid schedule. It must match. Tests in Tasks 2 and 3.
2. A half-typed year (`0002-10-26`) or cleared date in the log form: the section asks for the date and does not crash or show a nonsense due point. Test in Task 5.
3. A schedule last completed with odometer 0: the server's due point is the bare interval, so Edit must show that value, not an empty required field. Test in Task 5.
4. A schedule deleted while someone completes it: Complete returns 404, not 500. Test in Task 2.
5. Deleting a completed one-time schedule: its due point is cleared, so the confirmation must not read "Time." Tests in Tasks 5 and 9.

## File Structure

| File | Responsibility |
|---|---|
| `apps/fleet-service/internal/maintenanceschedule/eligibility.go` (new) | `CheckAdvance` |
| `.../maintenanceschedule/testdata/advance_eligibility.json` (new) | Cases shared by Go and Vitest |
| `.../maintenanceschedule/administrator.go` | Row lock, shared advance, locked update |
| `.../maintenanceschedule/completion_db.go` | `AdvanceForRecordTx`, `publishCompleted` |
| `.../maintenanceschedule/{processor,rest}.go` | Update through the lock; `createdAt` |
| `.../maintenancerecord/advance.go` (new) | `ScheduleAdvancer`, `AdvanceInput`, ID parsing |
| `.../maintenancerecord/{administrator,processor,resource}.go` | Transaction callback, request attribute |
| `.../mileage/administrator.go` | `CurrentTx` |
| `apps/web/src/lib/{dateOnly,maintenanceDue}.ts` | Local input helpers; current due point; recurrence text |
| `apps/web/src/lib/scheduleAdvance.ts` (new) | Client eligibility and offers |
| `apps/web/src/lib/hooks/api/maintenance.ts` | Shared invalidation |
| `apps/web/src/lib/schemas/maintenanceSchedule.ts` | Edit mode, defaults, PATCH mapping |
| `$V/maintenance/ScheduleUpdateSection.tsx`, `apps/web/src/components/ui/checkbox.tsx` (new) | Checkbox section |
| `$V/dialogs/{EditScheduleDialog,DeleteScheduleDialog}.tsx` (new) | Edit and delete |

`$V` is `apps/web/src/components/features/vehicles`. `...` is `apps/fleet-service/internal`.

---

### Task 1: Eligibility rule and shared cases

**Files:**
- Create: `apps/fleet-service/internal/maintenanceschedule/eligibility.go`
- Create: `apps/fleet-service/internal/maintenanceschedule/testdata/advance_eligibility.json`
- Test: `apps/fleet-service/internal/maintenanceschedule/eligibility_test.go`

**Interfaces:**
- Produces: `ServicePoint{Date time.Time; Mileage int}`; `type Ineligible string` with `Eligible`, `NeedsMileage`, `BeforeLastCompleted`, `MovesDueEarlier`, values as in §4.3.
- Produces: `func CheckAdvance(s Schedule, p ServicePoint) Ineligible`.
- Produces: `func advancedTo(s Schedule, p ServicePoint) Schedule`: a copy with last-completed set to `p` and `DueDate`/`DueMileage` cleared.
- Produces: the case file, which Task 5 also reads.

- [ ] **Step 1: Write the case file**

A JSON array. The first case, in full:

```json
{
  "name": "mileage: advances from a first-due anchor",
  "schedule": { "recurrenceType": "mileage", "intervalMiles": 5000, "dueMileage": 68000 },
  "service": { "date": "2026-10-26", "mileage": 68000 },
  "reason": "",
  "due": { "mileage": 73000 }
}
```

`schedule` uses the API attribute names, omits zero values, and gives dates as RFC 3339. `due` is the resulting due point (`date` as `YYYY-MM-DD`, `mileage`) and is `{}` when there is none to state. The rest (`T` = time, `M` = mileage, `H` = hybrid; intervals are months/miles; `last` is completed date @ mileage):

| name | schedule | service | reason | due |
|---|---|---|---|---|
| mileage: equal due point is allowed | M 5000, anchor 68538 | 2026-10-26 @ 63538 | | 68538 |
| mileage: never completed, would move earlier | M 5000, anchor 70000 | 2026-10-26 @ 64999 | movesDueEarlier | 69999 |
| mileage: no reading | M 5000, anchor 68000 | 2026-10-26 @ 0 | needsMileage | `{}` |
| mileage: last completed at zero | M 5000, last 2026-06-01T00:00:00Z @ 0 | 2026-07-01 @ 60000 | | 65000 |
| mileage: before last completion | M 5000, last 2026-06-01T00:00:00Z @ 60000 | 2026-05-31 @ 61000 | beforeLastCompleted | 66000 |
| time: same day as a completion with a time of day | T 6, last 2026-06-01T15:30:00Z | 2026-06-01 @ 0 | | 2026-12-01 |
| time: mileage is not needed | T 6, last 2026-01-15T00:00:00Z | 2026-07-20 @ 0 | | 2027-01-20 |
| time: month-end overflow | T 1, last 2025-12-31T00:00:00Z | 2026-01-31 @ 0 | | 2026-03-03 |
| time: overflow makes a later service due earlier | T 1, last 2026-01-31T00:00:00Z | 2026-02-01 @ 0 | movesDueEarlier | 2026-03-01 |
| hybrid: advances both anchors | H 12/5000, anchors 2026-12-01T00:00:00Z, 70000 | 2026-11-20 @ 69000 | | 2027-11-20, 74000 |
| hybrid: mileage alone moves earlier | H 12/5000, last 2026-01-01T00:00:00Z @ 60000 | 2026-03-01 @ 59000 | movesDueEarlier | 2027-03-01, 64000 |
| hybrid: one anchor, date moves earlier | H 6/5000, due date 2027-03-01T00:00:00Z, last 2026-06-01T00:00:00Z @ 60000 | 2026-08-01 @ 62000 | movesDueEarlier | 2027-02-01, 67000 |
| hybrid: no reading | H 12/5000, anchors 2026-12-01T00:00:00Z, 70000 | 2026-11-20 @ 0 | needsMileage | `{}` |
| one-time mileage | M one-time, anchor 60000 | 2026-10-26 @ 40000 | | `{}` |
| one-time time without a reading | T one-time, due 2026-12-01T00:00:00Z | 2026-10-26 @ 0 | | `{}` |
| one-time hybrid without a reading | H one-time, anchors 2026-12-01T00:00:00Z, 60000 | 2026-10-26 @ 0 | needsMileage | `{}` |

- [ ] **Step 2: Write the failing test**

`TestCheckAdvance_sharedCases` decodes the file, fails if it holds fewer than 17 cases, and runs one subtest per case. It asserts `string(CheckAdvance(s, p)) == c.Reason`. When `due` is not empty, it also asserts that `NextDue(advancedTo(s, p))` has the expected UTC day and mileage.

- [ ] **Step 3: Run it.** `go test ./apps/fleet-service/internal/maintenanceschedule/ -run TestCheckAdvance`. Expected: build failure, `undefined: CheckAdvance`.

- [ ] **Step 4: Implement** the rules in the order given in §4.3. Truncate both sides of every date comparison to the UTC day.

- [ ] **Step 5: Run it again.** Expected: PASS.

- [ ] **Step 6: Commit.** `feat(fleet): decide whether a service may advance a schedule`

---

### Task 2: Shared advance, locked update, `createdAt`

**Files:**
- Modify: `apps/fleet-service/internal/maintenanceschedule/administrator.go`, `processor.go` (`Update`), `rest.go`
- Test: `administrator_test.go`, `processor_update_test.go`, `rest_test.go`, `completion_db_test.go` in the same package

**Interfaces:**
- Consumes: Task 1's `ServicePoint` and `CheckAdvance`.
- Produces, in `administrator.go` (the two methods are on `Administrator`):

```go
// AdvanceTarget is what a locked schedule must match to be advanced by a record.
type AdvanceTarget struct {
	VehicleID  string
	CategoryID string
	Point      ServicePoint
	Odometer   int // the vehicle's current reading, which status is judged against
}

AdvanceMatchingTx(tx *gorm.DB, id string, target AdvanceTarget) error
UpdateLocked(id string, mutate func(Model) (Model, error)) (Model, error) // replaces Update
```

- Produces: `Attributes.CreatedAt string` with tag `json:"createdAt,omitempty"`.

- [ ] **Step 1: Write the failing tests**

| Test | Assertion |
|---|---|
| `TestAdvanceMatchingTx_advances` | M 5000, last @ 60000 (due 65000); point 2026-10-26 @ 64600, odometer 70000. Last completed becomes the point, next due 69600, stored status `overdue` |
| `TestAdvanceMatchingTx_refuses` (table) | Unknown ID, other vehicle, other category, inactive, non-null `deleted_at`, and ineligible point each return `server.ErrValidation` and leave the row unchanged |
| `TestAdvanceMatchingTx_ignoresIDCase` | Uppercased vehicle and category IDs still advance |
| `TestCompleteInTransaction_missingScheduleIsNotFound` | Unknown schedule ID returns `server.ErrNotFound`; no record or mileage row |
| `TestProcessorUpdate_missingIsNotFound` | Returns `server.ErrNotFound` |
| `TestUpdateLocked_mutateErrorWritesNothing` | The error is returned unchanged and the row is as before |
| `TestUpdateLocked_seesCurrentState` | A row deactivated by direct SQL reaches `mutate` with `Active() == false` and stays inactive after an interval change |
| `TestTransform_createdAt` | A set time renders as RFC 3339; a zero time omits the key |

- [ ] **Step 2: Run them.** `go test ./apps/fleet-service/internal/maintenanceschedule/`. Expected: build failure on the new names.

- [ ] **Step 3: Split `AdvanceTx`** into two unexported functions:

```go
func lockSchedule(tx *gorm.DB, id string) (Model, error)
func advanceLocked(tx *gorm.DB, m Model, date time.Time, miles, odometer int) error
```

`lockSchedule` keeps the Postgres-only `FOR UPDATE`, adds `deleted_at IS NULL`, and maps `gorm.ErrRecordNotFound` to the package `ErrNotFound`. Move the existing concurrency comment with the code it describes. `AdvanceTx` maps `ErrNotFound` to `server.ErrNotFound`, keeps its `Active` check, and passes `miles` as the odometer, so Complete stores the same status as today.

- [ ] **Step 4: Implement `AdvanceMatchingTx`.** Compare IDs with `strings.EqualFold`. Map not found and every mismatch to `server.ErrValidation`; return other database errors unchanged.

- [ ] **Step 5: Implement `UpdateLocked` and move `Processor.Update` onto it.** One transaction: lock, `mutate`, write the existing column map, re-read on `tx`. `mutate` is the current body of `Update` from `apply` through `WithStatus`. `Processor.Update` keeps its signature and maps `ErrNotFound`. Remove `Administrator.Update`.

- [ ] **Step 6: Add `createdAt`** to `Attributes` and `Transform`.

- [ ] **Step 7: Run the package tests, then `go build ./apps/fleet-service/...`.** Expected: PASS, with no edits to existing Complete assertions.

- [ ] **Step 8: Commit.** `refactor(fleet): lock schedules on update and share the advance step`

---

### Task 3: Advance schedules while creating a record

**Files:**
- Create: `apps/fleet-service/internal/maintenancerecord/advance.go`
- Modify: `apps/fleet-service/internal/maintenancerecord/administrator.go`, `processor.go`, `resource.go` (POST handler and `InitializeRoutes`)
- Modify: `apps/fleet-service/internal/maintenanceschedule/completion_db.go`
- Modify: `apps/fleet-service/internal/mileage/administrator.go`
- Modify: `apps/fleet-service/cmd/main.go:315`
- Test: `maintenancerecord/advance_test.go` (new), `maintenanceschedule/record_link_test.go` (new), `mileage/administrator_test.go`. Update existing callers in `maintenancerecord/{resource,mileage,provider}_test.go`.

**Interfaces:**
- Consumes: `AdvanceMatchingTx` and `AdvanceTarget` from Task 2.
- Produces: `maintenancerecord.ScheduleAdvancer` and `AdvanceInput`, exactly as in §4.2.
- Produces (`InitializeRoutes` keeps its existing parameters and types, plus the last one):

```go
// maintenancerecord
Insert(m Model, entry *mileage.Model, then func(tx *gorm.DB, created Model) error) (Model, error)
func (pr *Processor) CreateAndAdvance(m Model, advancer ScheduleAdvancer, in AdvanceInput) (Model, error) // fills in.Record
func parseScheduleIDs(raw []string) ([]string, error) // canonical, unique, sorted; nil for none
func InitializeRoutes(log, db, vehicleAccessor, categoryAccessor, docs, ledger, advancer ScheduleAdvancer) func(chi.Router)

// mileage.Administrator, and maintenanceschedule.MileageAppender
CurrentTx(tx *gorm.DB, vehicleID string) (int, error) // server.ErrNotFound when the vehicle is missing or deleted

// maintenanceschedule
func (d CompletionDeps) AdvanceForRecordTx(tx *gorm.DB, in maintenancerecord.AdvanceInput) error
func (d CompletionDeps) publishCompleted(tx *gorm.DB, in CompletionInput, recordID string) error
```

- [ ] **Step 1: Write the failing unit tests**

`maintenancerecord/advance_test.go`, using a spy advancer:

| Test | Assertion |
|---|---|
| `TestParseScheduleIDs` | `nil` and `[]` give `nil`; an uppercase and a lowercase copy of one ID collapse to one lowercase ID; two IDs are sorted; `"nope"` and `""` give `server.ErrValidation` |
| `TestCreate_withoutSchedulesNeverAdvances` | Attribute absent, `null`, and `[]`: 201 and zero spy calls |
| `TestCreate_passesTheServiceDayFromItsOffset` | `2026-10-26T21:00:00-04:00`: `ServiceDate` is `2026-10-26T00:00:00Z`; the response `performedAt` is `2026-10-27T01:00:00Z` |
| `TestCreate_passesActorAndFleet` | `FleetID` `f1`, `ActorUserID` `u1`, and `Record.ID()` equals the response ID |
| `TestCreate_withoutAnAdvancerFails` | IDs sent with a nil advancer: 500 and no record |
| `TestCreate_viewerCannotAdvance` | Role `viewer`: 403 and zero spy calls |

`mileage`: `TestCurrentTx` returns the stored reading, and `server.ErrNotFound` for an unknown vehicle.

- [ ] **Step 2: Write the failing integration tests**

`maintenanceschedule/record_link_test.go` serves `maintenancerecord.InitializeRoutes` over `newCompletionDB`, with `stubVehicleAccessor`, a nil `CategoryAccessor`, nil docs, and real `CompletionDeps`. The injected recorder and emitter insert a row on the `tx` they receive into a test-only table, `fleet.test_events(kind TEXT, schedule_id TEXT, record_id TEXT)`, so rollback covers them.

| Test | Setup and assertion |
|---|---|
| `TestLogRecord_advancesSchedule` | M 5000, last @ 63000; log @ 68000 with cost, vendor, notes, and two documents. 201; one record with every field, two documents, one mileage row, next due 73000, one `activity` and one `outbox` event naming the new record |
| `TestLogRecord_advancesTwoSchedules` | One record, one mileage row, two of each event |
| `TestLogRecord_duplicateIDsAdvanceOnce` | Same ID twice, in different case: one of each event |
| `TestLogRecord_completesOneTime` | Row inactive, anchor cleared, status `ok` |
| `TestLogRecord_statusUsesTheOdometer` | Vehicle at 70000, schedule last @ 60000, log @ 64600: next due 69600, status `overdue`, vehicle still 70000 |
| `TestLogRecord_uppercaseCategoryMatches` | `categoryId` in the body uppercased: 201 and advanced. (The URL's vehicle ID is covered in Task 2; SQLite compares it as text.) |
| `TestLogRecord_rejectionWritesNothing` (table) | Malformed, unknown, other vehicle, other category, inactive, no mileage, and backdated never-completed: 422, and no record, document, mileage row, event, or odometer or schedule change |
| `TestLogRecord_secondIneligibleRollsBackFirst` | Of two seeded schedules, make the one with the greater ID ineligible, so the other is advanced first: 422 and both unchanged |
| `TestLogRecord_emitFailureRollsBack` | Emitter returns an error: 500 and nothing written |

- [ ] **Step 3: Run them.** `go test ./apps/fleet-service/internal/mileage/ ./apps/fleet-service/internal/maintenancerecord/ ./apps/fleet-service/internal/maintenanceschedule/`. Expected: build failures on the new names.

- [ ] **Step 4: Implement the record side.** `Insert` runs `then` after the mileage append, when non-nil. In the handler, follow §4.1: parse IDs after `RequireWrite` and before `ValidateOwnership`, and derive the service date before converting `performedAt` to UTC. `TraceID` is `telemetry.CorrelationIDFromContext(req.Context())`. With no IDs, call `proc.Create`.

- [ ] **Step 5: Implement the schedule side.** Extract `publishCompleted` from `CompleteInTransaction` and call it from both paths. `AdvanceForRecordTx` reads `CurrentTx` once, then for each ID calls `AdvanceMatchingTx` and `publishCompleted`. Add `AdvanceMatchingTx` to this package's `ScheduleAdvancer` interface. Add `var _ maintenancerecord.ScheduleAdvancer = CompletionDeps{}`.

- [ ] **Step 6: Pass `completionDeps`** to `maintenancerecord.InitializeRoutes` in `cmd/main.go`.

- [ ] **Step 7: Run** `go build ./apps/fleet-service/... && go test ./apps/fleet-service/...`. Expected: PASS.

- [ ] **Step 8: Commit.** `feat(fleet): advance selected schedules when a record is logged`

---

### Task 4: Concurrency tests on Postgres

**Files:**
- Create: `apps/fleet-service/internal/maintenanceschedule/concurrency_postgres_test.go`

**Interfaces:**
- Consumes: everything from Tasks 2 and 3. This task changes no production code unless a test exposes a defect.

- [ ] **Step 1: Write the helpers**

- `newPostgresTestDB(t)`: follow `maintenancerecord/entity_postgres_test.go`, including the skip without `FLEET_TEST_POSTGRES_DSN`. After recreating the schema, run the `vehicle`, `mileage`, `maintenancerecord`, and `maintenanceschedule` migrations.
- `gate`: an emitter whose first call signals `entered` and then blocks on `release`. The emitter runs after the advance, so the first transaction is held while it owns the schedule row lock.
- `waitForBlockedLock(t, db)`: polls `SELECT count(*) FROM pg_locks WHERE NOT granted` until it is above zero, failing after 5 seconds.

Seed every vehicle at odometer 90000 and use lower service mileages. Otherwise the second request waits on the vehicle row, and the test proves nothing about the schedule lock. All IDs, including fleet, category, and user, must be real UUIDs.

- [ ] **Step 2: Write the tests**

In each, start the first operation, wait for `entered`, start the second, call `waitForBlockedLock`, release, and join both.

| Test | First, then second | Assertion |
|---|---|---|
| `TestPostgres_oneTimeCompletesOnce` | log, log | Second is `server.ErrValidation`; one record, one event |
| `TestPostgres_repeatingNeverMovesBack` | log 2026-10-01 @ 62000, log 2026-09-01 @ 61000 | Second is `server.ErrValidation`; last completed stays 62000; one record |
| `TestPostgres_logThenComplete` | log, Complete, on a one-time schedule | Complete is `server.ErrValidation`; one record |
| `TestPostgres_patchKeepsCompletion` | log on a one-time schedule, `Processor.Update` changing `dueMileage` | Update succeeds; the row stays inactive and keeps its last-completed values |

- [ ] **Step 3: Run against a throwaway container.** Remove only this container afterwards.

```bash
docker run -d --name task035-pg -e POSTGRES_PASSWORD=test -e POSTGRES_DB=fleettest -p 55432:5432 postgres:17-alpine
# The image starts Postgres twice; the second "ready" line is the real one.
timeout 60 bash -c 'grep -m2 "ready to accept connections" < <(docker logs -f task035-pg 2>&1)'
FLEET_TEST_POSTGRES_DSN='postgres://postgres:test@127.0.0.1:55432/fleettest?sslmode=disable' \
  go test -p 1 -count=1 -v -run 'Postgres' ./apps/fleet-service/internal/maintenanceschedule/ ./apps/fleet-service/internal/maintenancerecord/
docker rm -f task035-pg
```

`-p 1` is required: both packages drop and recreate the same schema. Expected: every test PASS and none SKIP. Put the output in the task report.

- [ ] **Step 4: Prove the lock is what passes them.** Temporarily remove the `FOR UPDATE` clause from `lockSchedule`, rerun, and confirm that `TestPostgres_repeatingNeverMovesBack` fails. Restore the clause and rerun to PASS.

- [ ] **Step 5: Commit.** `test(fleet): cover concurrent schedule advances on Postgres`

---

### Task 5: Web pure logic

**Files:**
- Create: `apps/web/src/lib/scheduleAdvance.ts`
- Modify: `apps/web/src/lib/dateOnly.ts`, `apps/web/src/lib/maintenanceDue.ts`
- Modify: `apps/web/src/types/models/maintenanceSchedule.ts` (add `createdAt?: string`)
- Modify: `$V/maintenance/ScheduleCard.tsx` (import the moved `recurrenceLine`)
- Test: `apps/web/src/lib/scheduleAdvance.test.ts` (new), `dateOnly.test.ts`, `maintenanceDue.test.ts`

**Interfaces:**
- Consumes: Task 1's case file.
- Produces:

```ts
// dateOnly.ts
toLocalInputValue(date: Date): string          // local 'YYYY-MM-DDTHH:MM'
localInputToRfc3339(value: string): string     // '2026-10-26T21:00' -> '2026-10-26T21:00:00-04:00'

// maintenanceDue.ts
currentDueInstant(schedule: MaintenanceSchedule): string | undefined  // time axis only, keeps time of day
currentDuePoint(schedule: MaintenanceSchedule): DuePoint              // tracked axes only
recurrenceLine(schedule: MaintenanceSchedule): string                 // moved unchanged
recurrenceSentence(schedule: MaintenanceSchedule): string             // capitalized, ends with '.'

// scheduleAdvance.ts
interface ServicePoint { date: string; mileage?: number }
type AdvanceReason = 'needsMileage' | 'needsDate' | 'beforeLastCompleted' | 'movesDueEarlier'
type AdvanceCheck =
  | { eligible: true; due: DuePoint }
  | { eligible: false; reason: AdvanceReason; due: DuePoint }
interface ScheduleOffer {
  schedule: MaintenanceSchedule; checked: boolean; disabled: boolean; recurrence: string; detail: string
}
type ScheduleSource =
  | { status: 'loading' }
  | { status: 'unavailable' }
  | { status: 'ready'; schedules: MaintenanceSchedule[] }
checkAdvance(schedule: MaintenanceSchedule, point: ServicePoint): AdvanceCheck
matchingSchedules(schedules: MaintenanceSchedule[], categoryId: string): MaintenanceSchedule[]
scheduleOffers(matching: MaintenanceSchedule[], point: ServicePoint, choices: Record<string, boolean>): ScheduleOffer[]
```

- [ ] **Step 1: Write the failing tests**

`scheduleAdvance.test.ts` reads the case file with `readFileSync`, as `requiredFieldMarkers.test.ts` reads sources; from `src/lib` the path is `../../../fleet-service/internal/maintenanceschedule/testdata/advance_eligibility.json`. For each case, assert the reason (`''` means eligible) and that `due` equals the file's `due`. For one-time schedules, `needsMileage`, and `needsDate`, `due` is `{}`. Then:

| Area | Assertion |
|---|---|
| `needsDate` | `''`, `0002-10-26`, and `12026-10-2` on a time schedule give `needsDate` with `due` `{}` |
| Match | Inactive schedules, other categories, and `categoryId` `''` are excluded |
| Defaults | Eligible repeating: checked. Ineligible: unchecked and disabled, even with choice `true` |
| Choices | `false` unchecks an eligible row and still applies after its point becomes ineligible and then eligible again |
| One-time default | With `createdAt` `2026-10-26T02:00:00Z` in `America/New_York` (local day October 25): service October 24 is unchecked but enabled, choice `true` checks it, October 25 is checked, and a missing `createdAt` is checked |
| Text | The table below, exactly |

| Case | `detail` |
|---|---|
| Mileage | `Next due at 68,538 mi` |
| Time | `Next due Jan 20, 2027` |
| Hybrid | `Next due Nov 20, 2027 or at 74,000 mi` |
| One-time | `This one-time schedule will be marked complete.` |
| `needsMileage` | `Enter the mileage to update this schedule.` |
| `needsDate` | `Enter the date to update this schedule.` |
| `beforeLastCompleted` | `This service is older than the last one recorded.` |
| `movesDueEarlier`, mileage | `This would move the next due point earlier, from 70,000 mi to 69,999 mi.` |

For `movesDueEarlier`, name only the axes that move earlier, joined with ` or ` on each side.

`dateOnly.test.ts`, with `vi.stubEnv('TZ', …)`:

- `toLocalInputValue(new Date('2026-10-27T01:00:00Z'))` is `2026-10-26T21:00` in `America/New_York` and `2026-10-27T10:00` in `Asia/Tokyo`.
- `localInputToRfc3339` of `2026-10-26T21:00` ends in `-04:00` in New York; `2026-12-26T21:00` ends in `-05:00`; Kolkata gives `+05:30`.
- For `2026-03-08T02:30` in New York, a time skipped by daylight saving, the first ten characters equal the input's.
- An input that already has seconds keeps them.

`maintenanceDue.test.ts`:

- `currentDuePoint`: anchor before arithmetic, per axis; untracked axes absent; never completed with no anchor gives `{}`; a one-time schedule never uses arithmetic.
- Completed on a date with no `lastCompletedMileage` gives the bare interval.
- `currentDueInstant` for last completed `2026-06-01T15:30:00Z` plus 6 months is `2026-12-01T15:30:00Z`.
- `recurrenceSentence`: `Every 5,000 miles.`, and for a completed one-time schedule `Completed one-time schedule.`

- [ ] **Step 2: Run them.** `npm run -w apps/web test -- src/lib`. Expected: FAIL, missing exports.

- [ ] **Step 3: Implement.** Build the offset from `getTimezoneOffset()` and keep the typed text, so the first ten characters are always the previewed day. Check `needsMileage` first, then `needsDate` with `isValidDateOnly`, then the server's remaining order.

- [ ] **Step 4: Run** `npm run -w apps/web test -- src/lib src/components/features/vehicles/maintenance/ScheduleCard.test.tsx`. Expected: PASS.

- [ ] **Step 5: Commit.** `feat(web): mirror schedule eligibility and add local date helpers`

---

### Task 6: Hooks, services, and invalidation

**Files:**
- Modify: `apps/web/src/lib/hooks/api/maintenance.ts`, `apps/web/src/services/api/MaintenanceScheduleService.ts`
- Modify: `apps/web/src/types/models/maintenanceRecord.ts` (add `completeScheduleIds?: string[]` to `CreateMaintenanceRecordAttributes`)
- Test: `apps/web/src/lib/hooks/api/maintenance.test.tsx`, `apps/web/src/services/api/MaintenanceScheduleService.test.ts` (new, following `MaintenanceRecordService.test.ts`)

**Interfaces:**
- Produces: `invalidateScheduleQueries(queryClient: QueryClient, vehicleId: string): void`, exported from `maintenance.ts`.
- Produces: `useDeleteMaintenanceSchedule(vehicleId: string)`; its mutation variable stays the schedule ID.
- Produces: `maintenanceScheduleService.listByVehicle(vehicleId: string, params?: { pageSize?: number })`.

- [ ] **Step 1: Write the failing tests**

- Create, update, delete, and complete schedule mutations each invalidate `maintenanceScheduleKeys.all`, `vehicleKeys.lists()`, `vehicleKeys.detail('v1')`, and `dashboardKeys.all`. Delete does so on failure too.
- Complete still invalidates `maintenanceRecordKeys.lists()` and `mileageKeys.lists()`.
- `useCreateMaintenanceRecord` invalidates `maintenanceScheduleKeys.all` when `completeScheduleIds` is non-empty, on success and on failure, and not when it is absent.
- `useMaintenanceSchedules` requests page size 100, and the service sends `page%5Bsize%5D=100`.

- [ ] **Step 2: Run them.** `npm run -w apps/web test -- src/lib/hooks/api/maintenance.test.tsx src/services/api`. Expected: FAIL.

- [ ] **Step 3: Implement.** The hook passes `RECORD_PAGE_SIZE`, as the record hook does. Update the comments that list invalidated keys.

- [ ] **Step 4: Run them, plus `src/components/features/vehicles/dialogs`.** Expected: PASS.

- [ ] **Step 5: Commit.** `fix(web): refresh queues and dashboards after every schedule change`

---

### Task 7: Schedule checkboxes in the log form

**Files:**
- Create: `apps/web/src/components/ui/checkbox.tsx`, `$V/maintenance/ScheduleUpdateSection.tsx`
- Modify: `$V/maintenance/MaintenanceRecordForm.tsx`, `$V/dialogs/LogMaintenanceDialog.tsx`
- Test: `$V/maintenance/MaintenanceRecordForm.test.tsx`, `$V/dialogs/LogMaintenanceDialog.test.tsx` (new)

**Interfaces:**
- Consumes: `ScheduleSource`, `matchingSchedules`, `scheduleOffers`, `toLocalInputValue`, `localInputToRfc3339` (Task 5); `completeScheduleIds` and the hooks (Task 6).
- Produces:

```ts
// MaintenanceRecordForm
schedules?: ScheduleSource   // omitted: no section
onSubmit: (values: MaintenanceRecordFormInput, documentMediaIds: string[], completeScheduleIds: string[]) => Promise<void> | void

// ScheduleUpdateSection
{ status: ScheduleSource['status']; categoryId: string; categoryName: string;
  offers: ScheduleOffer[]; onChoiceChange: (scheduleId: string, checked: boolean) => void }
```

- [ ] **Step 1: Write the failing form tests**

| Case | Assertion |
|---|---|
| Matching schedule | Checkbox `Update your Oil Change schedule` is checked; its accessible description contains `Every 5,000 miles.` and `Next due at 68,538 mi`; submit passes its ID |
| Live update | Clearing mileage disables and unchecks it and shows the `needsMileage` text; retyping re-checks it |
| Kept choice | Unchecked by the user, then mileage changed: stays unchecked, and submit passes `[]` |
| Category change | Switching away and back restores the default |
| No match, or no `schedules` prop | No group named `Schedules` |
| Loading | `Checking schedules…` with submit disabled once a category is chosen; submit enabled before that |
| Unavailable | `We couldn't load this vehicle's schedules, so they won't be updated.` with submit enabled |
| Default date | In `America/New_York` at `2026-10-27T01:00:00Z`, Date Performed holds `2026-10-26T21:00` |

- [ ] **Step 2: Write the failing dialog tests**

| Case | Assertion |
|---|---|
| Payload | In New York, typing `2026-10-26T21:00` sends `performedAt` `2026-10-26T21:00:00-04:00` and `completeScheduleIds: ['s1']` |
| Nothing selected | The payload has no `completeScheduleIds` key; toast `Maintenance record logged` |
| Success | Toast `Maintenance record logged and 1 schedule updated`; with two, `and 2 schedules updated` |
| 422 with a selection | Dialog stays open, schedules are requested again, and the toast is `Nothing was saved. A schedule may have changed. Review the details and try again.` |
| Retry after the 422 with an attachment | The second request carries the same `documentMediaIds` |
| 422 with none selected | The existing error message |
| `kind="modification"` | No section |
| Schedule query fails or is paused offline | The unavailable message; the record can still be logged |

- [ ] **Step 3: Run both files.** Expected: FAIL.

- [ ] **Step 4: Implement the checkbox and section.** `Checkbox` is a `forwardRef` native `<input type="checkbox">`. Render the section after the mileage and cost grid, as a `fieldset` with legend `Schedules`. Each row has a `<label>` and an `aria-describedby` naming its recurrence and detail paragraphs. The detail paragraph has `aria-live="polite"`. The loading and unavailable messages sit in a `role="status"` element that stays mounted, as in `DuePointPreview`.

- [ ] **Step 5: Implement the form.** Keep choices in `useState<Record<string, boolean>>`, cleared in the category `onChange`. The point is `{ date: performedAt.slice(0, 10), mileage }`. Compute offers once for display from watched values and again at submit from `form.getValues()`, using one local function for both.

- [ ] **Step 6: Implement the dialog.** `schedules` is `ready` whenever the query has data, `unavailable` on error or a paused fetch, and otherwise `loading`. Pass it only for the maintenance kind.

- [ ] **Step 7: Run both files, `src/test/requiredFieldMarkers.test.ts`, and `VehicleRecordDrawer.test.tsx`.** Expected: PASS.

- [ ] **Step 8: Commit.** `feat(web): offer to update schedules when logging a service`

---

### Task 8: Edit mode and dialog

**Files:**
- Modify: `apps/web/src/lib/schemas/maintenanceSchedule.ts`, `$V/maintenance/MaintenanceScheduleForm.tsx`, `$V/maintenance/ScheduleStartSection.tsx`
- Create: `$V/dialogs/EditScheduleDialog.tsx`
- Test: `apps/web/src/lib/schemas/maintenanceSchedule.test.ts`, `$V/maintenance/MaintenanceScheduleForm.test.tsx`, `$V/dialogs/EditScheduleDialog.test.tsx` (new)

**Interfaces:**
- Consumes: `currentDuePoint` and `currentDueInstant` (Task 5); `useUpdateMaintenanceSchedule`.
- Produces:

```ts
type ScheduleFormMode = 'create' | 'edit'
ScheduleFormContext.mode?: ScheduleFormMode            // absent means 'create'
resolveStartOption(choice, categoryId, lookup, mode: ScheduleFormMode = 'create')
editScheduleValues(schedule: MaintenanceSchedule): ScheduleFormValues
toSchedulePatch(submission: ScheduleSubmission, schedule: MaintenanceSchedule): UpdateMaintenanceScheduleAttributes

// MaintenanceScheduleForm
editing?: { schedule: MaintenanceSchedule; categoryName: string }
// ScheduleStartSection
mode: ScheduleFormMode
// EditScheduleDialog
{ open: boolean; onOpenChange: (open: boolean) => void; schedule: MaintenanceSchedule;
  categoryName: string; currentMileage?: number }
```

- [ ] **Step 1: Write the failing schema tests**

- `resolveStartOption` in edit mode returns `firstDue`, `manual`, or `today` when chosen, for lookup status `loading`, `error`, and `ready`; `record` while `loading` or `error` gives `undefined`. The existing create table is unchanged.
- `editScheduleValues`: hybrid 6/5000 last completed `2026-06-01T00:00:00Z` @ 60000 gives both intervals, `dueDate` `2026-12-01`, `dueMileage` 65000, and start choice `firstDue` for its category. A one-time schedule gives `kind` `oneTime` and undefined intervals.
- `toSchedulePatch`, first case compared whole with `toEqual`:

| Case | Patch |
|---|---|
| Unchanged; time 6, last `2026-06-01T15:30:00Z` | `{ recurrenceType: 'time', intervalMonths: 6, intervalMiles: 0, dueDate: '2026-12-01T15:30:00Z', dueMileage: 0 }` |
| Due day changed to 2027-01-05 | `dueDate: '2027-01-05T00:00:00.000Z'` |
| Hybrid changed to mileage | `intervalMonths: 0`, `dueDate: null` |
| Hybrid changed to time | `intervalMiles: 0`, `dueMileage: 0` |
| One-time | Both intervals 0, with the due point |

- In edit mode, missing due fields on a repeating schedule report `Enter the next due date` and `Enter the next due odometer`.

- [ ] **Step 2: Write the failing form and dialog tests**

- Edit mode shows the category and `Repeats` (or `One time`) as text, with no Category or `Does this repeat?` combobox.
- Radio `Set the next due point` is selected; fields are `Next due date` and `Next due odometer (miles)`.
- While the lookup is pending, the due fields are editable and Save is enabled. After it fails, the same holds.
- Changing only the interval keeps the due point in the preview and the payload.
- Choosing `Not sure, start from today` recomputes the due point.
- Dialog: saving unchanged sends one PATCH with the original instant, toasts `Maintenance schedule updated`, and closes. Failure toasts the error, falling back to `Could not update maintenance schedule`, and stays open.

- [ ] **Step 3: Run the three files.** Expected: FAIL.

- [ ] **Step 4: Implement.** Pass `ctx.mode` at every `resolveStartOption` call. In edit mode, disable Save for a loading lookup only when no option is resolved; create mode keeps its rule. Leave the category and kind `FormField` blocks in place behind a condition, so `requiredFieldMarkers.test.ts` still finds them. The dialog passes `categories={[]}`.

- [ ] **Step 5: Run the three files, `AddScheduleDialog.test.tsx`, and `src/test/requiredFieldMarkers.test.ts`.** Expected: PASS, with existing create tests unedited.

- [ ] **Step 6: Commit.** `feat(web): edit a maintenance schedule`

---

### Task 9: Delete dialog, card actions, and page wiring

**Files:**
- Create: `$V/dialogs/DeleteScheduleDialog.tsx`
- Modify: `$V/maintenance/ScheduleCard.tsx`, `$V/detail/UpcomingScheduleStrip.tsx`, `apps/web/src/pages/VehicleDetailPage.tsx`
- Test: `$V/dialogs/DeleteScheduleDialog.test.tsx` (new), `$V/maintenance/ScheduleCard.test.tsx`, `$V/detail/UpcomingScheduleStrip.test.tsx`

**Interfaces:**
- Consumes: `recurrenceSentence` (Task 5), `useDeleteMaintenanceSchedule(vehicleId)` (Task 6), `EditScheduleDialog` (Task 8).
- Produces: `ScheduleCard` and `UpcomingScheduleStrip` require `onEdit` and `onDelete`, both `(schedule: MaintenanceSchedule) => void`. The strip also takes `sectionRef?: React.Ref<HTMLDivElement>`.
- Produces: `DeleteScheduleDialog` props `{ open: boolean; onOpenChange: (open: boolean) => void; schedule: MaintenanceSchedule; categoryName: string; returnFocusRef: React.RefObject<HTMLElement | null> }`.

- [ ] **Step 1: Write the failing tests**

Card:

| Schedule | Writer sees | Viewer sees |
|---|---|---|
| Active | `Edit Oil Change schedule`, `Delete Oil Change schedule` | neither |
| Inactive | Delete only | neither |

Each button calls its handler with the schedule, and the strip forwards both.

Dialog:

- Title `Delete the Oil Change schedule?`; description `Every 5,000 miles. This permanently deletes the schedule. Your service records are kept.`
- For a completed one-time schedule, the description starts with `Completed one-time schedule.`
- Cancel makes no request. Confirm calls `remove('s1')` once.
- While the request is pending, both buttons are disabled and Escape does not close the dialog.
- Success toasts `Maintenance schedule deleted`, closes, and moves focus to `returnFocusRef`.
- Failure toasts the error, falling back to `Could not delete maintenance schedule`, and stays open.

- [ ] **Step 2: Run the three files.** Expected: FAIL.

- [ ] **Step 3: Implement the dialog** following the `AlertDialog` in `VehicleRecordDrawer.tsx:425`. Redirect focus in `onCloseAutoFocus`, only after a successful delete, with `preventDefault()`. The Delete button still exists when the dialog closes and disappears on the refetch, so restoring focus to it would lose focus.

- [ ] **Step 4: Implement the card and strip.** Use ghost icon buttons (`Pencil`, `Trash2`) with `aria-label`, in one wrapping row with the main action so that 210 px cards do not overflow. The strip puts `sectionRef`, `tabIndex={-1}`, `role="region"`, and `aria-label="Upcoming maintenance"` on its `Card`.

- [ ] **Step 5: Wire the page.** Add `'editSchedule'` and `'deleteSchedule'` to `OpenDialog`, with state and conditional rendering like `convertingSchedule`. Pass `vehicle.attributes.currentMileage` to the edit dialog, as `AddScheduleDialog` does.

- [ ] **Step 6: Run** `npm run -w apps/web test`, then build and lint. Expected: all exit 0.

- [ ] **Step 7: Commit.** `feat(web): delete schedules and add card actions`

---

## Completion Gate

Not a task for an implementer; the controller runs it after Task 9.

- [ ] Rerun Task 4 Step 3 on the final commit and record the output. `tools/verify.sh` does not set the DSN, so it silently skips these tests.
- [ ] Flagless `tools/verify.sh` exits 0.
- [ ] Code review, as `CLAUDE.md` requires, before opening a PR. `VehicleDetailPage` has no test file, so the reviewer reads its wiring directly.

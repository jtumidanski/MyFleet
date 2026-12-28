# Link Service Records to Schedules, and Manage Schedules — Design

Task: task-035-schedule-record-linking
Inputs: `prd.md` (v1)
Base: `main` at `92a9de0`, which includes task-034
Status: Ready for planning

## 1. Summary

Creating a record already runs in one transaction owned by the
`maintenancerecord` package. That transaction gains an optional last step: advance
the selected schedules. The step is an interface declared by `maintenancerecord`
and implemented by `maintenanceschedule`, so the import direction stays as it is.

- **Backend:** one request attribute, one pure eligibility function, one
  transactional advance that shares its core with Complete, a locked schedule
  update, and one added response field (`createdAt` on schedules).
- **Frontend:** a pure mirror of the eligibility rule, a checkbox section in the log
  form, an edit mode for the task-034 form, a delete confirmation, and one shared
  invalidation helper.
- **No** migration, new package, or notification-service change.

## 2. What the code does today

These facts shaped the design.

1. **`maintenanceschedule` imports `maintenancerecord`** (`completion_db.go`), so a
   call in the other direction needs an interface.
2. **`Administrator.Insert` in `maintenancerecord` owns the create transaction**:
   record, documents, then the mileage append. The advance belongs at its end.
3. **`AdvanceTx` locks the schedule row but judges status against the completion's
   mileage**, not the vehicle's odometer. FR-3.5 needs the latter.
4. **`AdvanceTx` does not check vehicle, category, or `deleted_at`**, and returns a
   raw GORM error for a missing row, which maps to 500.
5. **`Processor.Update` reads a schedule without a lock, then writes every editable
   column, including `active`.** A PATCH racing a completion can reactivate a
   completed one-time schedule. Nothing in the app edits active schedules today;
   this task makes that race reachable.
6. **`NextDue` is the source of truth.** The stored `next_due_*` columns are a copy
   refreshed by an unlocked hourly job. Eligibility must not read them.
7. **Schedule dates are calendar days stored as UTC midnight; record dates are
   instants.** The log form sends `new Date(local).toISOString()`, so a service at
   9 pm in New York carries the next day's UTC date.
8. **The log form's default date is wrong away from UTC.** It puts a UTC time in a
   `datetime-local` input, which the browser reads as local time.
9. **Schedule responses have no `createdAt`**, which FR-1.5 needs on the client.
10. **The schedule list is paged at 25 by default, oldest first**, and includes
    completed one-time rows. `listByVehicle` sends no page size, so the newest
    schedules of a busy vehicle are silently missing.
11. **`resolveStartOption` returns nothing while the record lookup loads**, even for a
    choice that does not depend on a record.
12. **Validation errors are 422** and carry no field detail.

## 3. Approaches considered

### 3.1 Where the combined transaction lives

| Approach | Tradeoff |
|---|---|
| **A. `maintenancerecord` owns it and calls an injected advancer (chosen)** | Extends the transaction that already exists. The record package learns only that "something" advances schedules. One interface and one wiring change. |
| B. `maintenanceschedule` owns it; the record handler delegates when IDs are present | Two create paths for one endpoint, which can drift. |
| C. A new package above both | Cleanest layering on paper, but it must take over the route or be injected anyway, and it adds a package for one call. |
| D. Client calls create, then a new "advance" endpoint | Not atomic. Fails FR-3.1. |

### 3.2 How much of Complete to share

| Approach | Tradeoff |
|---|---|
| **A. Share the locked advance and the event publication (chosen)** | The parts that must not differ exist once. Complete keeps its own record and mileage steps. |
| B. Rebuild Complete on the new create path | One flow, but changes Complete's authorship and zero-mileage behavior. The PRD says it works as before. |
| C. Copy the logic | Excluded by the PRD. |

### 3.3 Which calendar day a service happened on

| Approach | Tradeoff |
|---|---|
| Use the UTC day of `performedAt` | No client change, but evening services land a day late west of UTC. |
| Add a second date attribute | Explicit, but two dates can disagree. |
| **Use the day in the timestamp's own offset (chosen)** | RFC 3339 already carries it. The web app sends `2026-10-26T21:00:00-04:00`; clients sending `Z` get the UTC day. No new attribute. |

### 3.4 Where checkbox state lives

| Approach | Tradeoff |
|---|---|
| Effects write selected IDs into form state | Races between recomputed defaults and user choices. |
| **Store only explicit choices and derive the selection (chosen)** | The pattern task-034 uses. Display and payload come from the same function. |

## 4. Backend

### 4.1 Request handling (`maintenancerecord/resource.go`)

`POST /vehicles/{id}/maintenance-records` accepts `completeScheduleIds []string`.
After authorization, and before the media ownership call:

1. Parse each ID with `uuid.Parse`. Any failure is `ErrValidation`. Without this,
   Postgres rejects the malformed value and the caller gets a 500.
2. Canonicalize, remove duplicates, and sort. The sort gives concurrent requests one
   lock order.
3. Take the service date from the parsed `performedAt` in its own offset:
   `time.Date(y, m, d, 0, 0, 0, 0, time.UTC)`.
4. Convert `performedAt` to UTC before building the record, so stored and returned
   values look as they do today.

With no IDs, the create path makes the same calls as today.

### 4.2 The seam

Declared in `maintenancerecord`:

```go
// ScheduleAdvancer advances maintenance schedules inside a record's create
// transaction. Satisfied by maintenanceschedule.CompletionDeps.
type ScheduleAdvancer interface {
	AdvanceForRecordTx(tx *gorm.DB, in AdvanceInput) error
}

type AdvanceInput struct {
	Record      Model
	ServiceDate time.Time // UTC midnight of the service's calendar day
	ScheduleIDs []string  // canonical, unique, sorted
	FleetID     string
	ActorUserID string
	TraceID     string
}
```

`Administrator.Insert` gains a final parameter, `then func(tx *gorm.DB, created
Model) error`, run after the mileage append when non-nil. `Processor.Create` keeps
its signature; a new `Processor.CreateAndAdvance` supplies the callback.
`InitializeRoutes` takes the advancer, and `cmd/main.go` passes the existing
`completionDeps`. If IDs are sent and no advancer is wired, the handler returns an
error; it must not drop the selection.

### 4.3 Eligibility (`maintenanceschedule/eligibility.go`)

```go
type ServicePoint struct {
	Date    time.Time // UTC midnight
	Mileage int       // 0 means not recorded
}

type Ineligible string

const (
	Eligible            Ineligible = ""
	NeedsMileage        Ineligible = "needsMileage"
	BeforeLastCompleted Ineligible = "beforeLastCompleted"
	MovesDueEarlier     Ineligible = "movesDueEarlier"
)

func CheckAdvance(s Schedule, p ServicePoint) Ineligible
```

Rules, in order:

1. Tracks mileage and `p.Mileage <= 0`: `NeedsMileage`.
2. `s` has a last completed date and `p.Date` is before its UTC day:
   `BeforeLastCompleted`. Comparing days matters because Complete may have stored a
   time of day.
3. Repeating only: compute `NextDue` for the current schedule and for the schedule
   advanced to `p` with its anchor cleared. If the new value is earlier on any
   tracked axis, `MovesDueEarlier`. Dates compare by UTC day; equal is allowed.

Active, deleted, vehicle, and category checks are about the row rather than the
recurrence, so they stay with the locked read in §4.4. The reason is for tests and
logs. The API returns plain `ErrValidation` for all of them.

### 4.4 The transactional advance

`AdvanceTx` splits into two unexported pieces:

- `lockSchedule(tx, id)`: the existing `FOR UPDATE` read (Postgres only), now also
  requiring `deleted_at IS NULL` and mapping a missing row to `ErrNotFound`.
- `advanceLocked(tx, m, date, miles, odometer)`: the existing math and guarded
  `UPDATE ... WHERE active`, with status judged against `odometer`.

`AdvanceTx` calls both and passes its own mileage as the odometer, so Complete stores
what it stores today. A new `AdvanceMatchingTx` locks the row, checks active,
vehicle, category, and `CheckAdvance`, then calls `advanceLocked` with the real
odometer. Not found and ineligible both become `ErrValidation`, so a foreign ID is
indistinguishable from an ineligible one.

`CompletionDeps.AdvanceForRecordTx` then:

1. Reads `vehicles.current_mileage` on `tx`, after the append, through a new
   `CurrentTx` on the mileage administrator.
2. For each ID, calls `AdvanceMatchingTx`, then `publishCompleted`.

`publishCompleted` is the activity append and outbox enqueue extracted from
`CompleteInTransaction`. Both paths call it.

### 4.5 Transaction and lock order

```
insert record + documents
append mileage            -> locks the vehicle row when the odometer advances
read current odometer
for each schedule, by ID  -> lock row, check, advance, activity, outbox
commit
```

Complete also takes the vehicle before the schedule. Checking eligibility before the
insert would reverse that order and allow a deadlock between the two paths, so
rejection relies on rollback.

Two requests for the same one-time schedule serialize on the row lock. The loser
reads `active = false` and rolls back, including its record and mileage. For a
repeating schedule, the loser is checked against the winner's completion.

### 4.6 Locked schedule update

`Processor.Update` moves its read, `apply`, validation, recompute, and write into one
transaction that begins with `lockSchedule`. The administrator exposes this as
`UpdateLocked(id, mutate func(Model) (Model, error))`, replacing `Update`. The PATCH
contract and results do not change; `active` is now written from current state.

If a schedule advances while its edit form is open, saving still applies the user's
due point. PATCH has no version check and the PRD keeps its contract, so the last
write wins.

### 4.7 Response field

Schedule attributes gain `createdAt` (RFC 3339). This is additive. The PRD describes
these endpoints as unchanged, but FR-1.5 cannot be met without it.

## 5. Frontend: logging

### 5.1 Pure logic

`lib/maintenanceDue.ts` gains:

- `currentDuePoint(schedule)`: mirrors `NextDue` per axis, using the stored anchor
  first and interval arithmetic second. An axis with nothing to derive from is
  undefined. The edit form uses it too.

`lib/scheduleAdvance.ts` (new) holds:

- `checkAdvance(schedule, point)`: returns `{ eligible: true, due }` or
  `{ eligible: false, reason }`, with the server's reasons plus `needsDate` for an
  empty date input.
- `matchingSchedules(schedules, categoryId)`: active schedules in the category.
- `scheduleOffers(schedules, point, choices)`: one row per match with `checked`,
  `disabled`, and its text. `checked` is `eligible && (choice ?? default)`. The
  default is on, except for a one-time schedule whose service date is before the
  local day it was created. A missing `createdAt` leaves it on.

The due point is computed even when it is refused, so the reason can name it.

### 5.2 Dates

Two helpers join `lib/dateOnly.ts`:

- `toLocalInputValue(date)`: local `YYYY-MM-DDTHH:MM`. The log form uses it for its
  default, fixing the wrong default date (§2.8). A schedule would otherwise advance
  to a day the user never chose.
- `localInputToRfc3339(value)`: the same time with its local offset for that date.
  `LogMaintenanceDialog` uses it for `performedAt`.

The service day for the preview is the first ten characters of the input, which is
exactly the day the server derives.

### 5.3 The section

`ScheduleUpdateSection` renders in `MaintenanceRecordForm` below mileage and cost,
only when the form receives a `schedules` prop. `LogMaintenanceDialog` passes it for
the maintenance kind; the record drawer and modifications do not.

```
Schedules
[x] Update your Oil Change schedule
    Every 5,000 miles. Next due at 68,538 mi
[ ] Update your Oil Change schedule                       (disabled)
    Every 6 months. This service is older than the last one recorded.
```

| Condition | Text |
|---|---|
| Eligible, repeating | `Next due <date> or at <mileage>` for the tracked axes |
| Eligible, one-time | `This one-time schedule will be marked complete.` |
| `needsMileage` | `Enter the mileage to update this schedule.` |
| `needsDate` | `Enter the date to update this schedule.` |
| `beforeLastCompleted` | `This service is older than the last one recorded.` |
| `movesDueEarlier` | `This would move the next due point earlier, from <current> to <new>.` |

The recurrence text distinguishes two schedules in one category. It comes from
`recurrenceLine`, moved out of `ScheduleCard` into `lib/maintenanceDue.ts`.

Explicit choices are kept in the form component, keyed by schedule ID, and cleared
when the category changes. Editing the date or mileage keeps them.

`onSubmit` gains a third argument, `completeScheduleIds`, computed from
`form.getValues()` at submit time. The attribute is omitted when it is empty.

| Schedule query | Form |
|---|---|
| Loading, category chosen | "Checking schedules…" and submit disabled |
| Failed or offline, nothing cached | "We couldn't load this vehicle's schedules, so they won't be updated." Submit allowed |
| Data present, even if a refetch failed | Checkboxes from that data; the server decides |

`listByVehicle` for schedules requests `page[size]=100`, the server's maximum, so
schedules past the 25th are offered and shown.

### 5.4 Result and rejection

On success the toast is "Maintenance record logged", with "and N schedule(s) updated"
when any were selected.

On a 422 with schedules selected, the dialog stays open, the schedule list is
refetched, and the toast says: "Nothing was saved. A schedule may have changed.
Review the details and try again." Uploaded attachments stay in the form, and a retry
submits the same media IDs.

## 6. Frontend: edit and delete

### 6.1 Edit

`MaintenanceScheduleForm` takes an optional `editing: { schedule, categoryName }`.
`EditScheduleDialog` (new) wraps it.

| Aspect | Edit mode |
|---|---|
| Category | Read-only text; the value stays in form state so validation is unchanged |
| Repeats / one time | Read-only text |
| Defaults | Current track-by and intervals; `currentDuePoint` as the due point; start choice `firstDue` |
| Label | "Set the next due point", with "Next due date" and "Next due odometer (miles)" |
| One-time | Due point fields only, as in create |

`ScheduleFormContext` gains `mode`. In edit mode `resolveStartOption` honors any
choice except `record` while the lookup loads or after it fails, so the due point is
visible at once and Save is not blocked. Create behavior and its tests do not change.

`toSchedulePatch(submission, schedule)` builds one PATCH:

- `recurrenceType`, `intervalMonths ?? 0`, and `intervalMiles ?? 0`;
- `dueDate`, or `null` when time is not tracked;
- `dueMileage`, or `0` when mileage is not tracked;
- never `oneTime`, `active`, or last-completed values.

**Saving unchanged.** A stored due date can carry a time of day, from the task-030
backfill or a Complete call without a date. If the form's day equals the current due
day, the patch sends the original instant. Rewriting it to midnight would move the
due point and change the notification dedupe token, which could notify users again.

**Anchor side effect.** Editing a schedule whose due point came from arithmetic stores
it as an anchor. That is what FR-4.3 asks for, and the next completion clears it.

### 6.2 Delete

`DeleteScheduleDialog` (new) uses the existing `AlertDialog`:

> **Delete the Oil Change schedule?**
> Every 5,000 miles. This permanently deletes the schedule. Your service records are
> kept.

It stays open while the request runs. Failure shows a toast and leaves the card in
place; there is no optimistic removal. After success, focus moves to the schedule
section, because the button that opened the dialog is gone.

### 6.3 Card and page

`ScheduleCard` gains two icon buttons beside its main action: Edit on active
schedules, and Delete on all. Both need `canWrite`, and their labels name the
schedule ("Edit Oil Change schedule"). Two icons fit the 210 px card and avoid
opening a dialog from inside a menu, which complicates focus.

`VehicleDetailPage` adds `editSchedule` and `deleteSchedule` to its single-dialog
state, following `complete` and `convert`.

### 6.4 Invalidation

`invalidateScheduleQueries(queryClient, vehicleId)` covers schedule lists and queues,
vehicle lists and detail, and dashboards. Create, update, delete, and complete all
use it. Today each covers a different subset: update misses dashboards, and complete
misses the queues. `useDeleteMaintenanceSchedule` now takes a `vehicleId`; it has no
callers yet.

`useCreateMaintenanceRecord` calls it only when `completeScheduleIds` was sent, on
success or failure.

### 6.5 Checkbox primitive

There is no checkbox component yet. `components/ui/checkbox.tsx` styles a native
`<input type="checkbox">`, which gives keyboard and screen-reader behavior without a
dependency. Each has a `<label>` and an `aria-describedby` pointing to its detail or
reason. The section is a `fieldset` with a legend. Disabled boxes are not focusable,
so the reasons are plain visible text, and a polite live region announces changes.

## 7. Notifications

**Second path for `maintenance.completed`:** no change needed. The consumer reads
`vehicle_id` and the envelope's fleet, deduplicates by event ID, and uses generic
text. Logging a record that advances two schedules sends two notifications, which
follows from FR-3.4.

**Deleted schedules (PRD §9):** there is no broken link to fix. Notifications store a
vehicle ID but no schedule ID, and the web notification list renders no links. The
reminder job reads live schedules, so a deleted one stops producing reminders.

## 8. Testing

**Shared cases.** `maintenanceschedule/testdata/advance_eligibility.json` lists
schedule, service point, expected reason, and expected due point. The Go table test
and the Vitest test both read it. Cases include equal due points, same-day
completion with a time of day, never-completed with an anchor, a hybrid that
regresses on one axis, month-end overflow, one-time, and zero mileage.

**Go, SQLite:**

- One record, one mileage entry, and one activity and outbox event per schedule, with
  cost, vendor, notes, and documents kept.
- Rollback of everything when the second of two schedules is ineligible, and when the
  event enqueue fails.
- Malformed, unknown, foreign, wrong-category, inactive, and duplicate IDs.
- Status judged against the odometer for a slightly backdated record.
- Service day from an offset timestamp; UTC in the response.
- No IDs: the advancer is never called.
- Existing Complete tests pass unchanged.

**Go, Postgres:** two concurrent completions of a one-time schedule, two concurrent
logs on a repeating one, a log racing Complete, and a PATCH racing a completion.
SQLite cannot exercise row locks. These follow `entity_postgres_test.go` and skip
without `FLEET_TEST_POSTGRES_DSN`. `tools/verify.sh` does not set it, so execution
must run them against a throwaway container and record the output.

**Web:**

- Offers: defaults, kept choices, category change, and each reason.
- Log form: payload, omitted when empty, load failure, 422 handling, and no section
  for modifications or record editing.
- Date helpers under a stubbed time zone on both sides of UTC.
- Edit: unchanged save sends the original instant; interval-only change keeps the due
  point; axis change clears the other axis; fields usable while the lookup loads.
- Delete: confirmation, failure, and invalidated keys.
- Card: no actions for viewers. `requiredFieldMarkers.test.ts` updated as needed.

## 9. Risks

| Risk | Handling |
|---|---|
| Client and server rules drift | Shared case file; the server decides |
| New web app against an old server during rollout: the unknown attribute is ignored and the toast is wrong | Both deploy from one pin, so the window is short. The refetched card shows the true state, and Complete remains available |
| A user sets a due point later than the interval implies, then logs a real service and is refused | Follows FR-2.4. The reason names both due points; Complete and Edit still work |
| The hourly job overwrites `next_due_*` with stale values after an advance | Already possible with Complete. Eligibility ignores those columns, and the next run corrects them |

## 10. Out of scope, found while reading

- `VehicleRecordDrawer` fills its date inputs with UTC time, so saving an edit away
  from UTC shifts the record's or fuel log's time. It has the same cause as §2.8, but
  it affects editing records and fuel, which this task does not touch.
- `CompleteScheduleDialog` defaults to the UTC day, which is tomorrow in the evening
  west of UTC.
- Records created by Complete have no `createdByUserId`.

## 11. Suggested build order

1. `CheckAdvance` and the shared cases.
2. Split `AdvanceTx`; add the locked update and `createdAt`.
3. The seam, handler, wiring, and transaction tests, including Postgres.
4. Web pure logic and date helpers.
5. Log form section and dialog.
6. Edit mode and dialog.
7. Delete dialog, card actions, page wiring, and invalidation.

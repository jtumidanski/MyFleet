# Schedule Form: "Last Done" Entry Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The schedule form asks when a service was last done, prefilled from the vehicle's records, derives and previews the first due point, and warns when it has already passed.

**Architecture:** The backend gains one optional `categoryId` filter on the record list. In the web app, form state holds only what the user typed; pure functions prune hidden fields, validate, and derive the due point, and that single evaluation feeds the preview, the warning, and the payload. The create endpoint and recurrence math are unchanged.

**Tech Stack:** Go (chi, GORM, sqlite-backed tests); React 19, TypeScript, React Hook Form, Zod 4, TanStack Query 5, Radix, Tailwind 4, Vitest + Testing Library.

**Spec:** `docs/tasks/task-034-schedule-form-last-done/design.md` (requirements: `prd.md` in the same folder). D-numbers and FR-numbers below refer to them.

## Global Constraints

- No entity, column, migration, or index changes. `POST /vehicles/{id}/maintenance-schedules`, `NextDue`, and `DueState` are unchanged.
- Stored recurrence values stay `time`, `mileage`, `hybrid`.
- Record category filter is three-state: `nil` = no filter, empty = match nothing, populated = `IN`. Never collapse the first two.
- Calendar dates are `YYYY-MM-DD` strings; arithmetic uses `Date.UTC` only, and month overflow normalizes (January 31 + 1 month = March 3), never clamps.
- Overdue predicates match the server: mileage `current > due` (equal is not overdue); time `now` after UTC midnight of the due date.
- The overdue warning and the "above current odometer" warning never block saving.
- Values the user typed are never discarded; hidden values never block submission or reach the payload.
- No synchronizing effects (`useEffect` + `setValue`) in the schedule form.
- Zod schemas live in `lib/schemas/`, no `any`, `cn()` for conditional classes, skeletons for loading.
- In tests, negative call assertions use `expectNoCall` from `src/test/expectNoCall` (ESLint enforces this).
- Run all commands from the worktree root. Web tests: `npm run -w apps/web test -- <path relative to apps/web>`. Before each web commit also run `npm run -w apps/web build` and `npm run -w apps/web lint`; both must exit 0.
- Every commit message ends with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.

## Review Focus

1. Errors left over from a failed submit after the user switches category, axis, or starting point: they must clear, not sit beside a now-valid answer. Test in Task 6.
2. Offline or paused lookup: it must count as a failed lookup with the form usable, not load forever with submit disabled. Test in Task 6.
3. An older server that ignores `categoryId` and returns another category's record: it must be an error, never offered as the last service. Test in Task 3.
4. An absurd interval (such as 999,999 months) pushes the due date past year 9999, which neither `YYYY-MM-DD` nor Go's JSON time encoding can represent: it must be a field error. Test in Task 4.
5. An invalid odometer typed for one record, then a different category chosen: the other record's hidden value must not block submission. Test in Task 4.

## File Structure

| File | Responsibility |
|---|---|
| `apps/fleet-service/internal/maintenancerecord/{resource,provider}.go` | `categoryId` filter; stable tie order |
| `apps/web/src/lib/dateOnly.ts` (new) | Calendar-date parsing, arithmetic, formatting |
| `apps/web/src/lib/maintenanceDue.ts` (new) | Due-point derivation, assessment, wording |
| `apps/web/src/lib/hooks/api/maintenance.ts`, `services/api/MaintenanceRecordService.ts` | Latest-record lookup |
| `apps/web/src/lib/schemas/maintenanceSchedule.ts` | Form values, visibility, validation, evaluation, vocabulary |
| `apps/web/src/components/ui/radio-group.tsx` (new) | Radix radio primitive |
| `.../vehicles/maintenance/DuePointPreview.tsx` (new) | Preview and warning |
| `.../vehicles/maintenance/ScheduleStartSection.tsx` (new) | "When was this last done?" and its fields |
| `.../vehicles/maintenance/MaintenanceScheduleForm.tsx` | Form composition |

`...` is `apps/web/src/components/features`.

---

### Task 1: Backend — `categoryId` filter, tie order, month vectors

**Files:**
- Modify: `apps/fleet-service/internal/maintenancerecord/resource.go` (list handler, lines 59-105)
- Modify: `apps/fleet-service/internal/maintenancerecord/provider.go` (`ListByVehicle` ordering)
- Test: `apps/fleet-service/internal/maintenancerecord/resource_test.go`, `provider_test.go`
- Test: `apps/fleet-service/internal/maintenanceschedule/recurrence_test.go`

**Interfaces:**
- Produces: `GET /vehicles/{id}/maintenance-records?categoryId=<uuid>`, used by Task 3.
- Produces: `func intersectCategory(kindIDs []string, id string) []string` (package-private).

- [ ] **Step 1: Make the category stub configurable**

In `resource_test.go`, `stubCategories` becomes `struct{ ids map[maintenancecategory.Kind][]string }`, with `IDsByKind` returning `s.ids[kind], nil`. Existing `stubCategories{}` uses keep returning `nil`. Add `newRecordRouterWithCategories(t *testing.T, cats stubCategories) (chi.Router, *gorm.DB)`, with vehicle `v1` in fleet `f1` as in the existing helper.

- [ ] **Step 2: Write the failing tests**

`TestIntersectCategory` (table; also assert the last two results are non-nil):

| kindIDs | id | want |
|---|---|---|
| `nil` | `a` | `[a]` |
| `[a b]` | `a` | `[a]` |
| `[b]` | `a` | `[]` |
| `[]` | `a` | `[]` |

Route tests, seeding with `insertRecord(t, admin, "v1", catA, day, 0)` where `catA`/`catB` are `uuid.NewString()`. Decode `data[].id`, `data[].attributes.categoryId`, and `meta.total` / `meta.totalPages`:

| Test | Request suffix | Assert |
|---|---|---|
| `TestList_categoryOmittedReturnsAll` | none | 200, both categories present |
| `TestList_filtersByCategoryNewestFirst` | `?categoryId=catA` | only `catA`, days descending, `meta.total` = count of `catA` |
| `TestList_categoryUppercaseMatches` | `?categoryId=` + `strings.ToUpper(catA)` | same rows |
| `TestList_categoryNoMatchIsEmpty` | an unused UUID | 200, `data` is `[]`, total 0 |
| `TestList_malformedCategoryIs422` | `not-a-uuid`, and an empty value | 422 for both |
| `TestList_categoryIntersectsKind` | `?kind=maintenance&categoryId=catA`, kind resolves to `[catA]` | `catA` rows |
| `TestList_categoryOutsideKindIsEmpty` | same request, kind resolves to `[catB]`, then to nothing | 200, empty, both times |
| `TestList_categoryFoundBeyondFirstPage` | `catA` on day 1, 26 `catB` records on days 2-27; `?categoryId=catA&page[size]=1` | the day-1 record |
| `TestList_categoryOtherFleetIsRejected` | valid filter as `identity("owner", "f2")` | 404 |

`TestListByVehicle_tiesAreStable` in `provider_test.go`: insert three records on the same day, then set `created_at` with `db.Exec` so that two are equal and one is newer. Page through with `Size: 1`. Expect the newer first, then the equal pair by `id` descending.

- [ ] **Step 3: Run them to make sure they fail**

Run: `cd apps/fleet-service && go test ./internal/maintenancerecord/...`
Expected: compile failure, `undefined: intersectCategory`.

- [ ] **Step 4: Implement the filter and the ordering**

After the `kind` block in the list handler:

```go
// Has, not a non-empty check: `?categoryId=` is malformed and must not
// silently list everything.
if q := req.URL.Query(); q.Has("categoryId") {
	id, err := uuid.Parse(q.Get("categoryId"))
	if err != nil {
		server.WriteError(w, server.ErrValidation)
		return
	}
	categoryIDs = intersectCategory(categoryIDs, id.String())
}
```

Implement `intersectCategory` in `resource.go` per the table, commenting that no match returns an empty slice, never `nil`. In the provider, order by `performed_at desc, created_at desc, id desc`. Update the route comment to mention `categoryId`.

- [ ] **Step 5: Add the shared month vectors**

`TestNextDue_monthEndVectors` in `recurrence_test.go`: a `time` schedule with `LastCompletedDate` = start (UTC) and `IntervalMonths` = months. Its comment names `apps/web/src/lib/dateOnly.test.ts` as holding the same table. This pins existing behavior, so it passes at once.

| Start | Months | Result |
|---|---|---|
| 2027-01-31 | 1 | 2027-03-03 |
| 2028-01-31 | 1 | 2028-03-02 |
| 2026-08-31 | 6 | 2027-03-03 |
| 2028-02-29 | 12 | 2029-03-01 |
| 2026-12-15 | 1 | 2027-01-15 |

- [ ] **Step 6: Run the module's tests**

Run: `cd apps/fleet-service && go build ./... && go test ./...`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add apps/fleet-service/internal
git commit -m "feat(fleet-service): filter maintenance records by category"
```

---

### Task 2: Pure modules — calendar dates and due points

**Files:**
- Create: `apps/web/src/lib/dateOnly.ts`, `apps/web/src/lib/maintenanceDue.ts`
- Test: `apps/web/src/lib/dateOnly.test.ts`, `apps/web/src/lib/maintenanceDue.test.ts`

**Interfaces:**
- Produces, from `dateOnly.ts`:

```ts
isValidDateOnly(s: string): boolean
todayDateOnly(now: Date): string
addMonths(date: string, n: number): string
apiDateToDateOnly(iso: string): string
recordInstantToDateOnly(iso: string): string
formatDateOnly(date: string): string
```

- Produces, from `maintenanceDue.ts`:

```ts
type TrackBy = 'time' | 'mileage' | 'hybrid';
interface DuePoint { date?: string; mileage?: number }
interface DueAssessment {
  overdue: boolean;
  time?: { overdue: boolean; days: number };
  mileage?: { overdue: boolean; miles: number };
}
tracksTime(t: TrackBy): boolean
tracksMileage(t: TrackBy): boolean
dueFromLastDone(trackBy: TrackBy, lastDone: DuePoint, interval: { months?: number; miles?: number }): DuePoint | null
assessDuePoint(due: DuePoint, now: Date, currentMileage?: number): DueAssessment
describeDuePoint(due: DuePoint, assessment: DueAssessment, label?: 'Next due' | 'Due'): string  // default 'Next due'
```

The `label` parameter is how one-time schedules read "Due" (D4). Neither module imports React or the form schema, so task-035 can reuse them.

- [ ] **Step 1: Write the failing `dateOnly` tests**

Switch zones with `vi.stubEnv('TZ', zone)` and restore with `vi.unstubAllEnvs()` in `afterEach`; this was confirmed to affect `Date` in this Vitest setup.

- `addMonths`: the five vectors from Task 1 (`2027-01-31`+1 → `2027-03-03`; `2028-01-31`+1 → `2028-03-02`; `2026-08-31`+6 → `2027-03-03`; `2028-02-29`+12 → `2029-03-01`; `2026-12-15`+1 → `2027-01-15`), run under both `America/Los_Angeles` and `Pacific/Auckland`. The comment names `recurrence_test.go`.
- `isValidDateOnly`: true for `2028-02-29`, `1900-01-01`; false for `2027-02-29`, `0002-01-01`, `1899-12-31`, `12026-01-01`, `2026-1-1`, `''`.
- `todayDateOnly(new Date('2026-12-29T04:00:00Z'))`: `2026-12-28` in Los Angeles, `2026-12-29` in Auckland.
- `apiDateToDateOnly('2027-01-15T00:00:00Z')`: `2027-01-15` in both zones.
- `recordInstantToDateOnly`: `2026-11-03T00:00:00Z` → `2026-11-03` in both zones; `2026-11-04T03:00:00Z` → `2026-11-03` in Los Angeles; `2026-11-03T20:00:00Z` → `2026-11-04` in Auckland.
- `formatDateOnly('2027-06-28')`: `Jun 28, 2027` in both zones.

- [ ] **Step 2: Write the failing `maintenanceDue` tests**

`NOW = new Date('2026-12-28T12:00:00Z')`.

| Case | Expect |
|---|---|
| `dueFromLastDone('mileage', { mileage: 63538 }, { miles: 5000 })` | `{ mileage: 68538 }` |
| `dueFromLastDone('time', { date: '2027-01-31', mileage: 1 }, { months: 1 })` | `{ date: '2027-03-03' }` |
| `dueFromLastDone('hybrid', { date: '2026-11-03', mileage: 0 }, { months: 6, miles: 1000 })` | `{ date: '2027-05-03', mileage: 1000 }` |
| hybrid with the date, months, mileage, or miles missing | `null` each |
| `assessDuePoint({ mileage: 65328 }, NOW, 65328)` | not overdue, 0 miles |
| `assessDuePoint({ mileage: 63538 }, NOW, 65328)` | overdue, 1790 miles |
| `assessDuePoint({ mileage: 68538 }, NOW, undefined)` | `overdue: false`, no `mileage` key |
| `assessDuePoint({ date: '2026-12-28' }, NOW)` | overdue, 1 day |
| `assessDuePoint({ date: '2026-12-16' }, NOW)` | overdue, 12 days |
| `{ date: '2026-12-29' }` at `2026-12-28T20:00:00Z`, Auckland | not overdue, 0 days |
| `{ date: '2026-12-29' }` at `2026-12-29T04:00:00Z`, Los Angeles | overdue, 1 day |

`describeDuePoint`, asserting the whole string:

| Case | Text |
|---|---|
| Mileage | `Next due at 68,538 mi, 3,210 mi from now` |
| Time | `Next due Jun 28, 2027, 182 days from now` |
| One day away | `Next due Dec 29, 2026, 1 day from now` |
| Zero days | `Next due Dec 29, 2026, today` |
| Both | `Next due Jun 28, 2027 (182 days from now) or at 68,538 mi (3,210 mi from now), whichever comes first` |
| Odometer unknown | `Next due at 68,538 mi` |
| Overdue mileage | `This will be overdue immediately, by 1,790 mi. Next due at 63,538 mi.` |
| Overdue both | `This will be overdue immediately, by 12 days and 1,790 mi. Next due Dec 16, 2026 or at 63,538 mi, whichever comes first.` |
| Hybrid, only mileage overdue | `This will be overdue immediately, by 1,790 mi. Next due Jun 28, 2027 or at 63,538 mi, whichever comes first.` |
| Label `Due`, mileage | `Due at 68,538 mi, 3,210 mi from now` |

- [ ] **Step 3: Run them to make sure they fail**

Run: `npm run -w apps/web test -- src/lib/dateOnly.test.ts src/lib/maintenanceDue.test.ts`
Expected: FAIL, modules not found.

- [ ] **Step 4: Implement both modules**

- `recordInstantToDateOnly` uses the UTC day only when the instant is exactly UTC midnight, otherwise the local day. Comment why: records created by completing a schedule are stored at UTC midnight, while typed records are instants.
- `formatDateOnly` uses `toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })`.
- Overdue days are `max(1, floor(elapsed / 1 day))` from UTC midnight of the due date. Days ahead count from `todayDateOnly(now)` to the due date.
- `dueFromLastDone` tests for `undefined`, not falsiness: a last-done odometer of 0 is a real value.

- [ ] **Step 5: Run the tests, then commit**

Run the Step 3 command. Expected: PASS.

```bash
git add apps/web/src/lib
git commit -m "feat(web): add calendar-date and maintenance due-point helpers"
```

---

### Task 3: Latest-record lookup

**Files:**
- Modify: `apps/web/src/services/api/MaintenanceRecordService.ts` (`listByVehicle`)
- Modify: `apps/web/src/lib/hooks/api/maintenance.ts`
- Test: `apps/web/src/lib/hooks/api/maintenance.test.tsx`
- Create: `apps/web/src/services/api/MaintenanceRecordService.test.ts`

**Interfaces:**
- Consumes: the `categoryId` query parameter from Task 1.
- Produces:

```ts
listByVehicle(vehicleId, kind?, params?: { page?: number; pageSize?: number; categoryId?: string })
maintenanceRecordKeys.latest(params: { vehicleId: string; categoryId: string })
  // ['maintenanceRecords', 'list', 'latest', { vehicleId, categoryId }]
useLatestMaintenanceRecord(vehicleId: string, categoryId: string, options: { enabled: boolean })
  // query result; data is MaintenanceRecord | null once loaded
```

- [ ] **Step 1: Write the failing tests**

Service test: mock `../../lib/api/client` as `{ apiClient: { request: vi.fn() } }`. `listByVehicle('v1', undefined, { page: 1, pageSize: 1, categoryId: 'c1' })` requests a path whose parsed query has `categoryId=c1`, `page[number]=1`, `page[size]=1`, and no `kind`.

Hook tests (add `listByVehicle` and `createForVehicle` to the existing service mock):

- `returns the newest record in the category`: the service is called with `('v1', undefined, { page: 1, pageSize: 1, categoryId: 'c1' })` and `data` is that record.
- `returns null when the category has no records`: `{ data: [] }` gives `data === null` and `isSuccess`.
- `treats a record from another category as an error`: a response with `categoryId: 'c2'` gives `isError` and `data === undefined`.
- `makes no request while disabled`: use `expectNoCall`.
- `refetches after a record is created`: mount the lookup and `useCreateMaintenanceRecord('v1')` under one client, create a record, and wait for a second `listByVehicle` call.

- [ ] **Step 2: Run them to make sure they fail**

Run: `npm run -w apps/web test -- src/lib/hooks/api/maintenance.test.tsx src/services/api/MaintenanceRecordService.test.ts`
Expected: FAIL, `useLatestMaintenanceRecord` is not exported.

- [ ] **Step 3: Implement**

`staleTime` 60 s and `gcTime` 5 min, as for the sibling queries; `enabled: options.enabled && !!vehicleId && !!categoryId`. The `queryFn` throws when the returned record's `categoryId` differs from the request, with a comment that an older server ignores the parameter. `select` returns `result.data[0] ?? null`. Do not set `placeholderData`: carrying a previous category's record forward would break FR-2.6. Add `latest` to the key factory's doc comment, noting that it sits under `lists()` so existing invalidation covers it.

- [ ] **Step 4: Run the tests, then commit**

Run the Step 2 command. Expected: PASS.

```bash
git add apps/web/src/services/api apps/web/src/lib/hooks/api
git commit -m "feat(web): look up a vehicle's latest record by category"
```

---

### Task 4: Schedule form schema and evaluation

**Files:**
- Modify: `apps/web/src/lib/schemas/maintenanceSchedule.ts`
- Test: `apps/web/src/lib/schemas/maintenanceSchedule.test.ts`

The existing `maintenanceScheduleSchema` constant and `MaintenanceScheduleFormInput` type stay until Task 6, so the current form keeps compiling. The new schema factory is therefore named `scheduleFormSchema` rather than the design's `maintenanceScheduleSchema(ctx)`.

**Interfaces:**
- Consumes from Task 2: `TrackBy`, `tracksTime`, `tracksMileage`, `dueFromLastDone` (`lib/maintenanceDue`); `isValidDateOnly`, `recordInstantToDateOnly` (`lib/dateOnly`).
- Produces:

```ts
export const TRACK_BY_LABEL = 'Track by';
export const TRACK_BY_OPTIONS: ReadonlyArray<{ value: TrackBy; label: string }>;
  // time 'Time', mileage 'Mileage', hybrid 'Whichever comes first'

export type StartOption = 'record' | 'manual' | 'today' | 'firstDue';

export interface ScheduleFormValues {
  categoryId: string;
  kind: 'recurring' | 'oneTime';
  recurrenceType: TrackBy;
  intervalMonths?: number;
  intervalMiles?: number;
  startChoice?: { categoryId: string; option: StartOption };
  lastDoneDate?: string;
  lastDoneMileage?: number;
  recordMileages?: Record<string, number | undefined>;
  dueDate?: string;
  dueMileage?: number;
}

export interface RecordLookup {
  status: 'idle' | 'loading' | 'error' | 'ready';
  record: MaintenanceRecord | null;
}

export interface ScheduleFormContext {
  lookup: RecordLookup;
  currentMileage?: number;  // undefined = unknown; callers convert 0 to undefined
  today: string;            // YYYY-MM-DD
}

export interface VisibleFields {
  intervalMonths: boolean; intervalMiles: boolean;
  start: boolean;
  lastDoneDate: boolean; lastDoneMileage: boolean;
  recordMileages: boolean;
  dueDate: boolean; dueMileage: boolean;
}

export interface ScheduleSubmission {
  categoryId: string;
  recurrenceType: TrackBy;
  oneTime: boolean;
  intervalMonths?: number;
  intervalMiles?: number;
  dueDate?: string;         // YYYY-MM-DD
  dueMileage?: number;
}

resolveStartOption(choice: ScheduleFormValues['startChoice'], categoryId: string, lookup: RecordLookup): StartOption | undefined
visibleFields(values: ScheduleFormValues, ctx: ScheduleFormContext): VisibleFields
pruneHidden(values: ScheduleFormValues, ctx: ScheduleFormContext): ScheduleFormValues
scheduleFormSchema(ctx: ScheduleFormContext)            // Zod schema over pruned values
maintenanceScheduleResolver(ctx: ScheduleFormContext): Resolver<ScheduleFormValues>
evaluateSchedule(values: ScheduleFormValues, ctx: ScheduleFormContext): ScheduleSubmission | null
```

- [ ] **Step 1: Write the failing tests**

Fixture: `today: '2026-12-28'`, `currentMileage: 65328`, and a ready lookup with record `r1` in category `c1`, performed `2026-11-03T00:00:00Z` at 63,538 mi. Base values: category `c1`, recurring, 6 months, 5,000 miles.

`resolveStartOption`:

| Choice | Lookup | Result |
|---|---|---|
| any, category `''` | ready | `undefined` |
| `c1`/manual | loading | `undefined` |
| none | ready with record | `record` |
| none | ready, no record | `today` |
| `c1`/manual | ready with record | `manual` |
| `c2`/manual, current category `c1` | ready with record | `record` |
| `c1`/record | ready, no record | `today` |
| `c1`/record | error | `undefined` |
| `c1`/today | error | `today` |
| none | error | `undefined` |

`evaluateSchedule`, every option with every axis (12 cases). `time` yields only the date, `mileage` only the odometer, `hybrid` both; untracked intervals are `undefined`:

| Option | Entered | dueDate | dueMileage |
|---|---|---|---|
| record | – | 2027-05-03 | 68538 |
| manual | 2026-10-15, 60000 | 2027-04-15 | 65000 |
| today | – | 2027-06-28 | 70328 |
| firstDue | 2027-02-01, 66000 | 2027-02-01 | 66000 |

Further cases:

- One-time hybrid with stale intervals 6 and 5000, due 2027-01-15 / 60000: `oneTime: true`, both intervals `undefined`, due point as entered.
- One-time mileage with hidden `intervalMiles: -5`, `lastDoneMileage: -5`, and `dueDate: 'junk'`: still evaluates.
- Record without mileage (`0`, and absent), mileage tracked: `visibleFields(...).recordMileages` is true and evaluation is `null`; with `recordMileages: { r1: 63000 }` it gives 68000. Tracking time only: the field is hidden and evaluation succeeds.
- `recordMileages: { r1: 63000, other: -5 }` still evaluates to 68000.
- `lastDoneMileage: 0` with 1,000 miles gives `dueMileage: 1000`.
- `evaluateSchedule` is `null` with no category, while loading, and with a missing interval.

Validation, asserting `path.join('.')` and message from `scheduleFormSchema(ctx).safeParse(pruneHidden(values, ctx))`:

| Input | Path | Message |
|---|---|---|
| No category | `categoryId` | Category is required |
| Months missing | `intervalMonths` | Enter how many months between services |
| Miles missing | `intervalMiles` | Enter how many miles between services |
| Months 999999 | `intervalMonths` | Enter 1,200 months or fewer |
| Failed lookup, no choice | `startChoice` | Choose when this was last done |
| `today`, mileage tracked, odometer unknown | `startChoice` | This vehicle has no odometer reading. Log one first, or choose another option. |
| Last done date missing | `lastDoneDate` | Enter the date this was last done |
| Last done `2026-12-29` | `lastDoneDate` | The last done date cannot be in the future |
| Last done odometer missing | `lastDoneMileage` | Enter the odometer when this was last done |
| Last done odometer -1 | `lastDoneMileage` | Odometer cannot be negative |
| Record odometer missing | `recordMileages` | Enter the odometer when this was last done |
| Record odometer -1 | `recordMileages` | Odometer cannot be negative |
| `firstDue`, date missing | `dueDate` | Enter the first due date |
| One-time, date missing | `dueDate` | Enter the due date |
| `firstDue`, odometer missing | `dueMileage` | Enter the first due odometer |
| One-time, odometer missing | `dueMileage` | Enter the due odometer |
| Due odometer 0 | `dueMileage` | Due odometer must be greater than 0 |
| Date `2027-02-30` in `lastDoneDate` or `dueDate` | that field | Enter a valid date |

With no category there is exactly one issue, on `categoryId`, when the intervals are valid. A due date of `2020-01-01` is accepted.

Keep the `convertToRecurrenceSchema` tests, adding the two "Enter how many … between services" messages.

- [ ] **Step 2: Run them to make sure they fail**

Run: `npm run -w apps/web test -- src/lib/schemas/maintenanceSchedule.test.ts`
Expected: FAIL, the new exports are undefined.

- [ ] **Step 3: Implement**

Decisions the tests do not fully settle:

- `visibleFields` is the only visibility rule. `start` is true for a recurring schedule with a category, including while loading. The fields beneath it depend on the resolved option, so none show while it is `undefined`.
- `pruneHidden` sets hidden fields to `undefined`, drops `startChoice` when `start` is false, and reduces a visible `recordMileages` to the current record's entry.
- Issues for `startChoice` and `recordMileages` use the single-segment paths above. A nested path such as `recordMileages.r1` would not reach that field's `FormMessage`. Declare the map loosely (`z.record(z.string(), z.number().optional())`) and check the whole-number and minimum rules in `superRefine`.
- `maintenanceScheduleResolver` prunes, then delegates to `zodResolver(scheduleFormSchema(ctx))`.
- Shared interval messages: "Months must be a number", "Months must be a whole number", "Months must be greater than 0", and the same with "Miles". The 1,200-month limit is on the shared `intervalMonths`, so the convert dialog gets it too; comment why (dates past year 9999 cannot be encoded).
- `convertToRecurrenceSchema` uses the same "Enter how many…" messages. The enum error for `recurrenceType` is "Choose what to track by" and for `kind` is "Choose whether this repeats".
- The module doc comment explains prune-then-validate and why this is not a discriminated union (keep the existing reasoning).

- [ ] **Step 4: Run the tests, then commit**

Run the Step 2 command. Expected: PASS, including the untouched old-schema tests.

```bash
git add apps/web/src/lib/schemas
git commit -m "feat(web): derive a schedule's first due point from its last service"
```

---

### Task 5: Radio group primitive and due-point preview

**Files:**
- Modify: `apps/web/package.json`, `package-lock.json`
- Create: `apps/web/src/components/ui/radio-group.tsx`
- Create: `apps/web/src/components/features/vehicles/maintenance/DuePointPreview.tsx`
- Test: `apps/web/src/components/ui/radio-group.test.tsx`, `.../maintenance/DuePointPreview.test.tsx`

**Interfaces:**
- Consumes: `DuePoint`, `assessDuePoint`, `describeDuePoint` from `lib/maintenanceDue` (Task 2).
- Produces: `RadioGroup`, `RadioGroupItem` (forwardRef wrappers with the Radix props).
- Produces: `DuePointPreview({ due, oneTime, now, currentMileage }: { due: DuePoint | null; oneTime: boolean; now: Date; currentMileage?: number })`.

- [ ] **Step 1: Add the dependency**

Run from the worktree root: `npm install -w apps/web @radix-ui/react-radio-group@^1.5.8`

The worktree has no `node_modules` of its own and has been resolving the main checkout's, so this also creates one here. Check with `git diff --stat` that only `apps/web/package.json` and `package-lock.json` changed, and that the lockfile diff adds only this package and what it needs.

- [ ] **Step 2: Write the failing tests**

Radio group, two items inside `Form` / `FormField` / `FormItem required` / `FormControl`:

- The `radiogroup` role has `aria-required="true"`, and `aria-invalid="true"` after a failed submit.
- Tab focuses the group, and an arrow key selects the other item and calls `onValueChange`.

Preview, with `now = new Date('2026-12-28T12:00:00Z')`:

- `due: null`: the `status` role is present and empty.
- `{ mileage: 68538 }` at 65,328: status text is `Next due at 68,538 mi, 3,210 mi from now`.
- Rerendering from `null` to a due point keeps the same status DOM node.
- `{ mileage: 63538 }` at 65,328: text contains `This will be overdue immediately, by 1,790 mi` and an `svg` with `aria-hidden="true"`.
- `oneTime` true: text starts with `Due at`.

- [ ] **Step 3: Run them to make sure they fail**

Run: `npm run -w apps/web test -- src/components/ui/radio-group.test.tsx src/components/features/vehicles/maintenance/DuePointPreview.test.tsx`
Expected: FAIL, modules not found.

- [ ] **Step 4: Implement**

- `radio-group.tsx` follows the shape of `ui/switch.tsx`, including its focus-ring and disabled classes.
- `DuePointPreview` always renders its container with `role="status"` and `aria-atomic="true"`. The warning uses `border-warning-border bg-warning-subtle text-warning-subtle-foreground` and lucide's `TriangleAlert`; the normal state uses muted text.

- [ ] **Step 5: Run the tests, then commit**

Run the Step 3 command. Expected: PASS.

```bash
git add apps/web/package.json package-lock.json apps/web/src/components
git commit -m "feat(web): add radio group and due-point preview"
```

---

### Task 6: Rebuild the schedule form

**Files:**
- Create: `apps/web/src/components/features/vehicles/maintenance/ScheduleStartSection.tsx`
- Modify: `apps/web/src/components/features/vehicles/maintenance/MaintenanceScheduleForm.tsx` (body rewritten)
- Modify: `apps/web/src/components/features/vehicles/dialogs/AddScheduleDialog.tsx`
- Modify: `apps/web/src/pages/VehicleDetailPage.tsx:247`
- Modify: `apps/web/src/lib/schemas/maintenanceSchedule.ts` and its test (delete the old schema)
- Test: `.../maintenance/MaintenanceScheduleForm.test.tsx`, `.../dialogs/AddScheduleDialog.test.tsx`, `apps/web/src/test/requiredFieldMarkers.test.ts`

**Interfaces:**
- Consumes: from `lib/schemas/maintenanceSchedule` (Task 4), `ScheduleFormValues`, `ScheduleFormContext`, `RecordLookup`, `VisibleFields`, `StartOption`, `ScheduleSubmission`, `TRACK_BY_LABEL`, `TRACK_BY_OPTIONS`, `resolveStartOption(choice, categoryId, lookup)`, `visibleFields(values, ctx)`, `maintenanceScheduleResolver(ctx)`, `evaluateSchedule(values, ctx): ScheduleSubmission | null`.
- Consumes: `useLatestMaintenanceRecord(vehicleId, categoryId, { enabled })` (Task 3); `DuePointPreview`, `RadioGroup`, `RadioGroupItem` (Task 5); `todayDateOnly`, `recordInstantToDateOnly`, `formatDateOnly` (Task 2).
- Produces: `MaintenanceScheduleForm` props `{ vehicleId: string; categories; onSubmit: (submission: ScheduleSubmission) => Promise<void> | void; onCancel?; submitting?; currentMileage? }`.

Labels and copy:

| Element | Text |
|---|---|
| Kind | "Does this repeat?": "Repeats", "One time" |
| Axes | "Track by": from `TRACK_BY_OPTIONS` |
| Intervals | "Every (months)", "Every (miles)" |
| Starting point | "When was this last done?": "From your records", "Enter it myself", "Not sure, start from today", "Set the first due point myself" |
| Record details | `Nov 3, 2026 at 63,538 mi`; without mileage, `Nov 3, 2026, odometer not recorded` |
| Manual fields | "Last done on", "Odometer when last done (miles)" |
| Record odometer | "Odometer at that service (miles)" |
| First due | "First due date", "First due odometer (miles)" |
| One-time | "Due date", "Due odometer (miles)" |
| Failed lookup | "We couldn't load this vehicle's records. You can still choose an option below." |
| Above current odometer | "This is above the vehicle's current odometer (65,328 mi). Check it, or continue if the odometer is out of date." |

- [ ] **Step 1: Rewrite the form tests**

Replace the "first-due defaulting" tests; update the rest to the new labels, `vehicleId="v1"`, and the submission shape. Mock `services/api/MaintenanceRecordService` with `listByVehicle`. Use two categories, `c1` Oil Change and `c2` Tire Rotation. Freeze only the clock with `vi.setSystemTime(new Date('2026-12-28T12:00:00Z'))`, restoring with `vi.useRealTimers()`; user-event still works because timers stay real. The default record is `r1` in `c1`, `2026-11-03T00:00:00Z`, 63,538 mi.

| Test | Assert |
|---|---|
| Reported incident: odometer 65,328, mileage, 5,000 | "From your records" checked; preview `Next due at 68,538 mi, 3,210 mi from now`; submission `dueMileage: 68538`, `oneTime: false` |
| First due set to 63,538 | warning `by 1,790 mi`; save still submits 63538 |
| Every option with every axis (`it.each`, 12 cases) | only the tracked fields show; submission matches the table below |
| No matching record | no "From your records"; "Not sure, start from today" checked |
| Record with mileage 0 | "odometer not recorded"; field required; no preview until filled |
| Lookup pending | skeleton shown, no radios, submit disabled |
| Lookup rejected | failure line; nothing checked; saving shows "Choose when this was last done"; choosing "Enter it myself" then submits |
| Offline (`onlineManager.setOnline(false)`, restored after) | same failure line, submit enabled |
| Late response: `c1` deferred, switch to `c2` (no records), then resolve `c1` | still "Not sure, start from today", no record details |
| Choose manual for `c1`, switch to `c2`, switch back | `c2` uses its own default; `c1` returns to manual with its values |
| Typed values survive switching kind, axis, and option and back | intervals and last-done values unchanged |
| No odometer on the vehicle, no record, mileage | saving shows "This vehicle has no odometer reading. Log one first, or choose another option." |
| Last-done odometer 70,000 at 65,328 | warning shown and listed in the input's `aria-describedby`; still submits |
| Failed submit, then switch option or category to a valid one | the old error is gone before the next submit |
| One-time mileage, due 63,538 | warning starts "This will be overdue immediately"; submits `oneTime: true`, no intervals |
| Lookup calls | none for one-time or without a category (`expectNoCall`); one per category |

Submission table (6 months, 5,000 miles, odometer 65,328):

| Option | Entered | dueDate | dueMileage |
|---|---|---|---|
| record | – | 2027-05-03 | 68538 |
| manual | 2026-10-15, 60000 | 2027-04-15 | 65000 |
| today | – | 2027-06-28 | 70328 |
| firstDue | 2027-02-01, 66000 | 2027-02-01 | 66000 |

- [ ] **Step 2: Update the dialog and marker tests**

`AddScheduleDialog.test.tsx`: mock the record service with `{ data: [] }`, use the new labels, and choose "Set the first due point myself" in the recurring case. The expected payloads stay as they are, including `new Date('2027-01-15').toISOString()`.

`requiredFieldMarkers.test.ts`:

```ts
'components/features/vehicles/maintenance/MaintenanceScheduleForm.tsx': {
  categoryId: true,
  kind: true,
  recurrenceType: true,
  // Bound to visibleFields, the one rule for rendering, markers, and pruning.
  intervalMonths: 'visible.intervalMonths',
  intervalMiles: 'visible.intervalMiles',
  dueDate: 'visible.dueDate',
  dueMileage: 'visible.dueMileage',
},
'components/features/vehicles/maintenance/ScheduleStartSection.tsx': {
  startChoice: true,
  lastDoneDate: 'visible.lastDoneDate',
  lastDoneMileage: 'visible.lastDoneMileage',
  recordMileages: 'visible.recordMileages',
},
```

In `EXPECTED_LEGEND`, add `ScheduleStartSection.tsx` as `false`, commented: its parent form renders the legend.

- [ ] **Step 3: Run them to make sure they fail**

Run: `npm run -w apps/web test -- src/components/features/vehicles/maintenance/MaintenanceScheduleForm.test.tsx src/components/features/vehicles/dialogs/AddScheduleDialog.test.tsx src/test/requiredFieldMarkers.test.ts`
Expected: FAIL on the new labels and the missing file.

- [ ] **Step 4: Implement `ScheduleStartSection`**

Props: `{ control: Control<ScheduleFormValues>; categoryId: string; lookup: RecordLookup; option: StartOption | undefined; visible: VisibleFields; currentMileage?: number; onOptionChange: () => void }`.

- The `startChoice` field renders the label, then skeleton rows while loading, otherwise the optional failure line and the radio group. The group's value is `option ?? ''`; choosing writes `{ categoryId, option }`, then calls `onOptionChange`.
- Give the `FormLabel` a `useId` id and point the group's `aria-labelledby` at it, because `htmlFor` cannot name a non-labelable element. Link the record details to their radio with `aria-describedby`.
- Fields follow the option list as flat sibling `FormField`s with literal `name` attributes; the marker test splits on them.
- `recordMileages` is one map-valued field: read `field.value?.[record.id]`, write `{ ...field.value, [record.id]: next }`.
- For the above-odometer warning, pass an explicit `aria-describedby` combining the `FormMessage` id and the warning's id. `FormControl` spreads its props last, so the explicit value replaces the default rather than adding to it.

- [ ] **Step 5: Implement the form**

- Default values cover every key: `kind: 'recurring'`, `recurrenceType: 'time'`, `categoryId: ''`, `recordMileages: {}`, the rest `undefined`. Subscribe with `useWatch`, not `form.watch()`.
- The hook is enabled when the schedule repeats and a category is chosen. Map its result to `RecordLookup` in this order: disabled → `idle`; `data !== undefined` → `ready` (this covers a failed refetch with cached data); `isError` or `fetchStatus === 'paused'` → `error`; otherwise `loading`.
- The resolver needs the lookup, the lookup needs the watched category, and watching needs `useForm`. Break that cycle with a ref holding validation context only, never form values. An effect without a dependency array writes the current context to it, and the resolver reads it when called: `resolver: (values, context, options) => maintenanceScheduleResolver(contextRef.current)(values, context, options)`. This shape passes the repo's ESLint and type checks.
- Each render: `const now = new Date()`, build `ctx` with `currentMileage: currentMileage || undefined`, then `visibleFields` and `evaluateSchedule`. Pass the result's due point, or `null`, to `DuePointPreview`.
- On submit, build a fresh `now` and context, evaluate `form.getValues()`, and call `onSubmit` with the result.
- On category, kind, axis, or option changes, call `form.clearErrors` for `startChoice`, `lastDoneDate`, `lastDoneMileage`, `recordMileages`, `dueDate`, and `dueMileage`.
- `dueDate` and `dueMileage` render once, after the start section, for both the first-due and one-time uses. Their labels depend on `kind`.
- Submit is disabled when `submitting` or the lookup is loading. The preview sits above the legend and buttons.
- Remove both effects and both "touched" refs. Rewrite the component doc comment to describe the new structure.

- [ ] **Step 6: Wire the dialog and the page, and delete the old schema**

- `AddScheduleDialog` passes `vehicleId` and maps `ScheduleSubmission` straight to the create attributes, converting only `dueDate` to RFC3339. Update its `currentMileage` comment: this is the stored odometer the server judges status against.
- `VehicleDetailPage.tsx:247` passes `vehicle.attributes.currentMileage`. The other dialogs keep `odometer`.
- Delete the `maintenanceScheduleSchema` constant, `MaintenanceScheduleFormInput`, and their tests. Confirm with `grep -rnE 'maintenanceScheduleSchema|MaintenanceScheduleFormInput' apps/web/src`, which should print nothing.

- [ ] **Step 7: Run the whole web suite, then commit**

Run: `npm run -w apps/web test && npm run -w apps/web build && npm run -w apps/web lint`
Expected: all exit 0.

```bash
git add apps/web/src
git commit -m "feat(web): ask when a service was last done when adding a schedule"
```

---

### Task 7: Schedule card and convert dialog

**Files:**
- Modify: `apps/web/src/components/features/vehicles/maintenance/ScheduleCard.tsx`
- Modify: `apps/web/src/components/features/vehicles/dialogs/ConvertToRecurrenceDialog.tsx`
- Test: `ScheduleCard.test.tsx`, `ConvertToRecurrenceDialog.test.tsx` (beside each)

**Interfaces:**
- Consumes: `apiDateToDateOnly`, `formatDateOnly` from `lib/dateOnly`; `TrackBy`, `tracksTime`, `tracksMileage` from `lib/maintenanceDue`; `TRACK_BY_LABEL`, `TRACK_BY_OPTIONS` from `lib/schemas/maintenanceSchedule`.

- [ ] **Step 1: Write the failing tests**

Card, with `nextDueDate: '2027-06-28T00:00:00Z'` and `nextDueMileage: 68538` unless stated:

| Schedule | Next-due line |
|---|---|
| active hybrid | `Next due Jun 28, 2027 · at 68,538 miles` |
| active time | `Next due Jun 28, 2027` (the mileage is ignored) |
| active mileage | `Next due at 68,538 miles` |
| active hybrid, `nextDueMileage: 0` | `Next due Jun 28, 2027` |
| active time, no `nextDueDate`, or `0001-01-01T00:00:00Z` | no line |
| active one-time; inactive repeating | no line |

With `vi.stubEnv('TZ', 'America/Los_Angeles')` (unstub in `afterEach`):

- One-time card, `dueDate: '2027-01-15T00:00:00Z'`: shows `due Jan 15, 2027`.
- Inactive card, `lastCompletedDate: '2026-06-01T00:00:00Z'`: shows `Jun 1, 2026`.
- Convert dialog with that same completion date: shows `Jun 1, 2026`.

Convert dialog: the combobox is named "Track by" and offers exactly "Time", "Mileage", and "Whichever comes first". Update any existing query that uses the old names.

- [ ] **Step 2: Run them to make sure they fail**

Run: `npm run -w apps/web test -- src/components/features/vehicles/maintenance/ScheduleCard.test.tsx src/components/features/vehicles/dialogs/ConvertToRecurrenceDialog.test.tsx`
Expected: FAIL on the missing line, the shifted dates, and the old label.

- [ ] **Step 3: Implement**

- Add `nextDueLine(schedule): string | null` to the card, rendered under the recurrence line in the same style. Go's zero time (`0001-01-01…`) counts as absent.
- Replace the card's two `toLocaleDateString()` calls and the dialog's one with `formatDateOnly(apiDateToDateOnly(value))`.
- Update the card's doc comment, which says active recurring cards are unchanged.
- The dialog renders its label and options from the shared constants, with the placeholder "Choose what to track by". Nothing else about it changes.

- [ ] **Step 4: Run the whole web suite, then commit**

Run: `npm run -w apps/web test && npm run -w apps/web build && npm run -w apps/web lint`
Expected: all exit 0.

```bash
git add apps/web/src
git commit -m "feat(web): show the next due point on schedule cards"
```

---

### Task 8: Full verification

**Files:** none, unless a gate finds a problem.

- [ ] **Step 1: Run the full gate** (through `task-verifier`)

Run: `tools/verify.sh`, with no flags.
Expected: exit 0. `--quick` and `--no-docker` do not count.

- [ ] **Step 2: Check the acceptance criteria**

Go through `prd.md` section 10 and name the test that proves each item. Add a test for any item that has none.

- [ ] **Step 3: Request code review before any PR**

Dispatch `plan-adherence-reviewer`, `backend-guidelines-reviewer`, and `frontend-guidelines-reviewer` in parallel, following `docs/review-protocol.md`.

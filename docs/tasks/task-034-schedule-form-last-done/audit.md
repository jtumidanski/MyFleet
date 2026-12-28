# Plan Audit — task-034-schedule-form-last-done

**Plan:** `docs/tasks/task-034-schedule-form-last-done/plan.md`
**Audit date:** 2026-12-28
**Branch:** `task-034-schedule-form-last-done` (`3f22f53..5744e3c`, base `main`)
**Verdict:** APPROVED_WITH_FINDINGS

## Summary

Tasks 1-7 are implemented, and all five Review Focus items have code and tests.
No blocking finding. One acceptance criterion is only partly proven by a test
(status `ok` in criterion 1). The flagless `tools/verify.sh` gate is pending.
Plan checkboxes are unticked; this audit judged by the code.

Paths below are relative to `apps/web/src` unless they start with `apps/` or `docs/`.
`FS` = `apps/fleet-service/internal`.
`FORM` = `components/features/vehicles/maintenance/MaintenanceScheduleForm`.
`SCHEMA` = `lib/schemas/maintenanceSchedule`.

## Task completion

| # | Task | Status | Evidence |
|---|------|--------|----------|
| 1 | `categoryId` filter, tie order, month vectors | DONE | `FS/maintenancerecord/resource.go:47-55` (`intersectCategory`), `:109-118` (handler, `q.Has` so an empty value is 422); `provider.go` order `performed_at desc, created_at desc, id desc`; tests `resource_test.go:539-740`, `provider_test.go:204`, `FS/maintenanceschedule/recurrence_test.go:362` |
| 2 | Calendar-date and due-point modules | DONE | `lib/dateOnly.ts`, `lib/maintenanceDue.ts` with the planned exports; neither imports React or the schema; `lib/dateOnly.test.ts`, `lib/maintenanceDue.test.ts` |
| 3 | Latest-record lookup | DONE | `services/api/MaintenanceRecordService.ts` (`categoryId` param); `lib/hooks/api/maintenance.ts:42-43` (key under `lists()`), `:163-189` (hook, no `placeholderData`); tests in `maintenance.test.tsx:133-189`, `MaintenanceRecordService.test.ts:15` |
| 4 | Form schema and evaluation | DONE | `SCHEMA.ts`: `resolveStartOption`, `visibleFields`, `pruneHidden`, `scheduleFormSchema`, `maintenanceScheduleResolver`, `evaluateSchedule`, `TRACK_BY_*`; 1,200-month limit on the shared `intervalMonths` |
| 5 | Radio group and due-point preview | DONE | `components/ui/radio-group.tsx`; `components/features/vehicles/maintenance/DuePointPreview.tsx` (`role="status"`, `aria-atomic`, icon `aria-hidden`); `apps/web/package.json` adds `@radix-ui/react-radio-group` |
| 6 | Rebuild the schedule form | DONE | `ScheduleStartSection.tsx`, `FORM.tsx` (no `setValue` effects; the one effect writes the validation-context ref), `AddScheduleDialog.tsx:39-45`, `pages/VehicleDetailPage.tsx` passes `vehicle.attributes.currentMileage`, `test/requiredFieldMarkers.test.ts:69-105`; old schema and type gone (grep for both names over `apps/web/src` returned nothing) |
| 7 | Schedule card and convert dialog | DONE | `ScheduleCard.tsx` `nextDueLine` and `formatDateOnly`; `ConvertToRecurrenceDialog.tsx` uses `TRACK_BY_LABEL` / `TRACK_BY_OPTIONS` and `formatDateOnly` |
| 8.1 | Flagless `tools/verify.sh` | PENDING | Run separately after this review |
| 8.2 | Name a test per acceptance criterion | DONE here | Table below |
| 8.3 | Code review | IN PROGRESS | This audit and the two guideline reviews |

Commit trailers: the plan asks for `Claude Opus 5.6`; `2387877`..`7fc3f27` use it,
while `34eb803`, `5970dba`, `d9279bb`, `2afd397` carry `Claude Sonnet 5.6`. No action.

## Review Focus

| # | Item | Code | Test |
|---|------|------|------|
| 1 | Stale errors clear on category, axis, option (and kind) change | `FORM.tsx` `START_FIELDS`, `clearStartErrors` wired to all four controls | `FORM.test.tsx` "drops a starting-point error when the option, axis, or category changes" (`:520`), "drops a field error when the option or kind changes" (`:543`) |
| 2 | Paused or offline lookup counts as failed | `FORM.tsx` `latest.fetchStatus === 'paused'` maps to `error` | `FORM.test.tsx` "treats an offline lookup as failed" (`:378`) |
| 3 | Record from another category is an error | `lib/hooks/api/maintenance.ts:178-181` | `maintenance.test.tsx:173` "treats a record from another category as an error" |
| 4 | Interval that would pass year 9999 is a field error | `SCHEMA.ts` `MAX_INTERVAL_MONTHS = 1200` | `SCHEMA.test.ts:356-359` |
| 5 | Another record's invalid hidden odometer does not block | `SCHEMA.ts` `pruneHidden` keeps only the current record's entry | `SCHEMA.test.ts:196-199`, `:277` |

## Acceptance criteria (prd.md section 10)

| # | Criterion | Proving test (file: name) | Status |
|---|-----------|---------------------------|--------|
| 1 | 63,538 / 65,328 / 5,000: defaults to record, previews, creates `dueMileage` 68538 and status `ok` | `FORM.test.tsx`: "counts from the vehicle's last record" (default, preview, `dueMileage`); `AddScheduleDialog.test.tsx:97` (payload mapping) | **PARTIAL**: no test asserts status `ok` for this input |
| 2 | First due 63,538 warns by 1,790 mi and still saves | `FORM.test.tsx`: "warns about a first due point already passed, and still saves it" | PROVEN |
| 3 | Matching record older than page one is found | `FS/maintenancerecord/resource_test.go`: `TestList_categoryFoundBeyondFirstPage`; `MaintenanceRecordService.test.ts`: "sends the category filter alongside the page parameters" | PROVEN |
| 4 | No matching record defaults to today | `FORM.test.tsx`: "starts from today when the vehicle has no matching record" | PROVEN |
| 5 | Record without mileage requires an odometer | `FORM.test.tsx`: "asks for the odometer a record did not capture"; `SCHEMA.test.ts`: "asks for the odometer when the record mileage is %s" | PROVEN |
| 6 | Failed lookup usable; late response ignored | `FORM.test.tsx`: "preselects nothing after a failed lookup, and saves once an option is chosen", "ignores a response that arrives after the category has changed" | PROVEN |
| 7 | Each option works for all three axes | `FORM.test.tsx`: "$option tracked by $axis" (12 cases); same name in `SCHEMA.test.ts` | PROVEN |
| 8 | Month-end cases match `NextDue` | `recurrence_test.go`: `TestNextDue_monthEndVectors`; `lib/dateOnly.test.ts`: "addMonths(%s, %i) is %s" (same five rows) | PROVEN |
| 9 | `categoryId` cases in section 5 | `resource_test.go`: `TestList_categoryOmittedReturnsAll`, `_filtersByCategoryNewestFirst`, `_categoryNoMatchIsEmpty`, `_malformedCategoryIs422`, `_categoryIntersectsKind`, `_categoryOutsideKindIsEmpty`, `_categoryOtherFleetIsRejected`, `TestIntersectCategory` | PROVEN |
| 10 | One-time schedules created, with preview and warning | `FORM.test.tsx`: "warns about an overdue one-time point, and submits it without intervals"; `DuePointPreview.test.tsx`: 'words a one-time schedule as "Due"'; `AddScheduleDialog.test.tsx:140` | PROVEN |
| 11 | Both dialogs use "Track by" | `ConvertToRecurrenceDialog.test.tsx:76`; `FORM.test.tsx`: "marks category, kind, and axis"; `SCHEMA.test.ts`: "labels the stored recurrence values" | PROVEN |
| 12 | Active repeating cards show next due | `ScheduleCard.test.tsx`: "states where an active %s schedule falls due next", "shows no next-due line on %s" | PROVEN |
| 13 | Flagless `tools/verify.sh` exits 0 | — | PENDING |

## Cross-task checks

- **API contract.** The client sends `categoryId`, `page[number]`, `page[size]`;
  the handler reads `categoryId` and `server.ParsePage` reads the other two
  (`packages/shared-go/server/pagination.go:20-32`). The response field is
  `categoryId` (`FS/maintenancerecord/rest.go:10`). Category ids are
  `uuid.NewString()` for system seeds and fleet categories
  (`FS/maintenancecategory/entity.go` `Seed`, `builder.go:28`), so strict UUID
  parsing rejects none, and the client's case-sensitive echo comparison matches
  the server's lowercased filter. Soft-deleted records are excluded
  (`provider.go` `deleted_at IS NULL`).
- **Invalidation.** Record create, update, delete, document changes and schedule
  completion all invalidate `maintenanceRecordKeys.lists()`, which covers `latest`.
- **Dates.** Form `YYYY-MM-DD` goes to `new Date(...).toISOString()` (UTC
  midnight), is parsed as RFC3339 by the create handler, and the card reads the
  first ten characters back. Record dialogs also store UTC midnight
  (`LogMaintenanceDialog.tsx:42`), which `recordInstantToDateOnly` reads as that
  day. Display of non-UTC-midnight API values assumes the server serializes in
  UTC; not verified against a running deployment.
- **Server status.** The form judges against the stored `currentMileage`, the
  same value the create handler passes to the builder
  (`FS/maintenanceschedule/resource.go` `SetCurrentMileage(v.CurrentMileage())`).
- **Dead code.** The old schema, type, effects and "touched" refs are removed. No
  unused new export found that matters.

## Build and test results (run in this audit)

| Target | Build | Tests | Vet / lint | Notes |
|---|---|---|---|---|
| `apps/fleet-service` | PASS | PASS (`-count=1`) | vet PASS | `go.work.sum` restored |
| `apps/web` | PASS | PASS (125 files, 1176 tests) | eslint PASS; prettier PASS on changed files | bundle chunk-size warning only |

Docker bake, manifests and the other `make ci` targets were not run; they belong
to the pending `tools/verify.sh`.

## Non-blocking findings (new in this audit)

1. **Criterion 1 is partly untested.** Nothing asserts that a schedule with
   `dueMileage` 68538 at odometer 65,328 gets status `ok`. The existing
   `FS/maintenanceschedule/builder_test.go` covers `upcoming` for a mileage due
   point and `ok` only for a time schedule. A small builder test would close it;
   plan Task 8 Step 2 asks for one.
2. **Record dates can differ between screens west of UTC.** The form shows a
   record's day via `recordInstantToDateOnly`, but
   `components/features/vehicles/detail/VehicleRecordDrawer.tsx:285` still uses
   `toLocaleDateString()`, which shows the previous day for a UTC-midnight value.
   Pre-existing and outside this task; the new form is the correct one.
   `MaintenanceQueueView.tsx:64,103` is the already-recorded case of the same kind.
3. **Axis predicates duplicated.** `SCHEMA.ts:362-363` re-implements
   `tracksTime` / `tracksMileage`, which the same module now imports.

## Deferred findings

Those in `handoff.md` and `reviews/task-*.md` were not re-derived. None should
block a merge. The two with user or developer impact are Task 2 N1
(`describeDuePoint` tests fail at UTC+12 and above, and under non-English
locales) and Task 6 N3 (a failed lookup returns to the loading skeleton while
refetching, reachable in the app on reconnect or invalidation).

## Not evaluable

1. Flagless `tools/verify.sh` (pending).
2. Keyboard use beyond the radio group test, mobile-width layout and visual
   appearance (NFR, section 8): jsdom only.

## Overall

- **Plan adherence:** MOSTLY_COMPLETE (Task 8 Step 1 pending)
- **Recommendation:** READY_TO_MERGE once the flagless gate passes and the other
  two reviews raise nothing blocking.

## Action items

1. Run the flagless `tools/verify.sh`.
2. Optional: add the builder test for criterion 1's status `ok`.

---

# Backend Audit — fleet-service (task-034)

Verdict: APPROVED_WITH_FINDINGS

- **Service Path:** `apps/fleet-service`
- **Scope:** Go changes in `3f22f53..HEAD` (HEAD `5744e3c`). Packages `internal/maintenancerecord` (code and tests) and `internal/maintenanceschedule` (one test file).
- **Guidelines Source:** backend-dev-guidelines skill
- **Date:** 2026-12-28
- **Build:** PASS
- **Tests:** fleet-service `-count=1 -v`: 667 `--- PASS` lines, 0 failed, 2 skipped
- **Checklist status:** NEEDS-WORK only because of one pre-existing FAIL (DOM-12). The branch introduces no FAIL.

## Build and test results

- `make build`: exit 0.
- `make test`: exit 0, every package `ok`. Results were served from the Go test cache.
- `apps/fleet-service`: `go build ./...` exit 0; `go test ./... -count=1 -v` exit 0.
- `go vet` on the two changed packages: exit 0. `gofmt -l apps/fleet-service/internal`: no output.
- Skipped: `TestMigration_runsOnPostgres` and `TestApplyPartialIndexes_dedupesPreexistingLiveDuplicatesOnPostgres`. Neither covers changed code.
- `tools/verify.sh` was not run by this audit.
- `go.work.sum` was modified by the Go runs and restored. No source file was edited. Mutation runs used `go test -overlay` with files in a temporary directory.

## Binding constraints

| Constraint | Status | Evidence |
|---|---|---|
| No entity, column, migration or index change | PASS | `git diff --stat 3f22f53 HEAD -- '*entity*' '*migrat*'` is empty; the Go diff is five files, none of them schema |
| nil = no filter | PASS | `maintenancerecord/resource.go:51`; `provider.go:57-64` adds `IN` only when non-nil |
| empty = match nothing | PASS | `resource.go:105` normalizes a resolved-nil kind set; `resource.go:54` returns `[]string{}`; `provider.go:51-53` returns early |
| nil and empty never collapse | PASS | Changing `intersectCategory` to return nil fails `TestIntersectCategory` and `TestList_categoryOutsideKindIsEmpty` (both subtests) |
| Household scoping with the filter | PASS | `resource.go:83` runs before the parsing at `resource.go:111`; `provider.go:55-56` binds both count and find to `vehicle_id`; `TestList_categoryOtherFleetIsRejected` (`resource_test.go:740`) |
| Malformed or empty `categoryId` is a validation error | PASS with N2 | `resource.go:111-116`; `server.ErrValidation` maps at `packages/shared-go/server/errors.go:42`; `resource_test.go:686` |
| Stable tie order | PASS with N1 | `provider.go:68` |

Removing the early return at `provider.go:51-53` leaves the package tests green. The guard is older than this branch, and this audit did not trace why the query still matches nothing without it. This is not a finding against the branch.

## Domain checklist

### maintenancerecord

| ID | Check | Status | Evidence |
|----|-------|--------|----------|
| DOM-01 | builder.go | PASS | `builder.go:15`, `builder.go:37` returns `(Model, error)` and calls `Validate` (`model.go:91-102`) |
| DOM-02 | ToEntity | PASS | `entity.go:128` |
| DOM-03 | Make | PASS | `entity.go:104`, no error return; the extra `docs` argument carries child rows |
| DOM-04 | Transform | PASS | `rest.go:26` |
| DOM-05 | TransformSlice | PASS | `rest.go:47`; the list handler calls it (`resource.go`, list response) |
| DOM-06 | FieldLogger | PASS | `processor.go:21` |
| DOM-07 | Logger threaded | PASS | `resource.go` `InitializeRoutes` takes `log` first and passes it to `NewProcessor`; no `StandardLogger` match in the file |
| DOM-08 | RegisterInputHandler | PASS | `resource.go:134`, `:251`, `:366` |
| DOM-09 | WriteError | PASS | New error path `resource.go:114`; no `http.Error`; the `WriteHeader` calls at `:355` and `:454` are 204 success responses |
| DOM-10 | Provider contract | PASS | `provider.go:14-33`, `:38-40` |
| DOM-11 | No os.Getenv | PASS | no match in `resource.go` |
| DOM-12 | No cross-domain logic in handlers | FAIL (pre-existing) | `resource.go:98` resolves category ids through another domain inside the handler; `resource.go:197` and `:405` call media ownership validation. The branch's `intersectCategory` (`resource.go:50-55`, `:117`) composes query filters and calls no other domain |
| DOM-13 | No provider calls in handlers | PASS | `NewProvider` appears in `resource.go` only as an argument to `NewProcessor` |
| DOM-14 | No direct entity writes | PASS | no `db.Create`, `db.Save` or `db.Delete` in `resource.go` |
| DOM-15 | administrator.go | PASS | `administrator.go:55` |
| DOM-16 | Sentinels | PASS | `processor.go`, `GetByID` maps `ErrNotFound` to `server.ErrNotFound`; `model.go:93` returns `server.ErrValidation` |
| DOM-17 | Literal resource type | PASS | `rest.go:28`, `"maintenanceRecords"` |
| DOM-18 | Narrow unexported input structs | PASS | inline anonymous structs at `resource.go:134`, `:251`, `:366`; the branch changes none |
| DOM-19 | Logic-layer tests | PASS | `model_test.go:19`, `processor_test.go:28`, `provider_test.go:204`, `resource_test.go:539-740`; repeated cases are tabulated at `resource_test.go:539` |

### maintenanceschedule (test-only change)

| ID | Status | Evidence |
|----|--------|----------|
| DOM-01 to DOM-18 | OUT-OF-SCOPE | `git diff --stat 3f22f53 HEAD -- apps/fleet-service/internal/maintenanceschedule` lists only `recurrence_test.go` |
| DOM-19 | PASS | `recurrence_test.go`, `TestNextDue_monthEndVectors`, a `cases := []struct` table of five rows |

## Sub-domain checklist

SUB-01 to SUB-04: OUT-OF-SCOPE. The changed-file list has no package with `resource.go` and no `model.go`.

## Security review

SEC-01 to SEC-04: OUT-OF-SCOPE. No authentication or token code changed. Fleet scoping for the new parameter is covered above.

## Findings

### N1. The tie test detects loss of `id desc` only part of the time (non-blocking, deferred)

`maintenancerecord/provider_test.go:204`. Measured: with `, id desc` removed through an overlay, 200 runs gave 87 passes and 113 failures. With the key present the assertion is deterministic, so the test is not flaky on this branch. It does not block a merge: `provider.go:68` is correct. It is worth fixing in the final wave, because a single CI run would miss that regression about 43% of the time.

### N2. An undecodable `categoryId` lists everything (non-blocking, deferred)

`maintenancerecord/resource.go:111`. Confirmed by a probe: `?categoryId=%zz` and `?categoryId=a;b` both return 200 with the unfiltered list, because `URL.Query()` drops the pair and `Has` is false. PRD section 5 calls for a validation error for a malformed value, so this is a narrow departure from it. It does not block a merge: authorization and vehicle scoping still apply, so the response holds only what the caller can already list without the parameter, and a client that encodes its parameters cannot send this request.

Related and lower still: `uuid.Parse` in the vendored module version accepts any two characters around a 36-character UUID (its `36 + 2` case does not check the braces). The value is canonicalized by `id.String()`, so the filter stays exact. The design prescribes `uuid.Parse`.

### Pre-existing: DOM-12

Handler-level cross-domain calls in `resource.go` predate this branch. Not a merge blocker for task-034.

## Summary

- **Blocking:** none.
- **Non-blocking:** N1, N2, DOM-12 (pre-existing).
- **Not evaluable:** 1. The new filter and ordering were not run against Postgres; the tests use SQLite.

---

# Frontend Audit — task-034 schedule form "last done"

- **Audit Scope:** `3f22f53..HEAD`, `apps/web` only (27 files)
- **Guidelines Source:** frontend-dev-guidelines skill (SKILL.md and all of `resources/`)
- **Date:** 2026-12-28
- **Build:** PASS
- **Tests:** web 1176 passed, shared-ts 10 passed, ui-components 10 passed, 0 failed
- **Overall:** NEEDS-WORK (two conformance FAILs, FE-14 and FE-15; no functional defect found)

## Build and test results

- `make fe-build`: exit 0 (`tsc -b && vite build`). Vite reports the chunk-size warning (862.51 kB).
- `make fe-test`: exit 0. 125 web test files, 1176 tests; 2 shared-ts files, 10 tests; 1 ui-components file, 10 tests.

`tools/verify.sh` was not run by this audit.

## File inventory

Paths are relative to `apps/web/src/`.

- Page: `pages/VehicleDetailPage.tsx`
- Components: `components/features/vehicles/dialogs/{AddScheduleDialog,ConvertToRecurrenceDialog}.tsx`, `components/features/vehicles/maintenance/{MaintenanceScheduleForm,ScheduleStartSection,DuePointPreview,ScheduleCard}.tsx`, `components/ui/radio-group.tsx`
- Hook: `lib/hooks/api/maintenance.ts`
- Service: `services/api/MaintenanceRecordService.ts`
- Schema: `lib/schemas/maintenanceSchedule.ts`
- Type: none changed
- Other: `lib/{dateOnly,maintenanceDue,utils}.ts`, `apps/web/package.json`
- Tests: the ten changed `*.test.ts(x)` files and `test/requiredFieldMarkers.test.ts`

Below, `M/` is `components/features/vehicles/maintenance/`, `D/` is `components/features/vehicles/dialogs/`, `S` is `lib/schemas/maintenanceSchedule.ts`.

## Anti-pattern checklist

| ID | Check | Status | Evidence |
|----|-------|--------|----------|
| FE-01 | No `any` | PASS | grep for `: any`, `as any`, `<any>` over all changed files (27, under `apps/web/src`): no matches |
| FE-02 | No manual class concatenation | PASS | grep for `className={` with `+` or a template string over the changed non-test files: none. Conditional classes use `cn()` at `M/ScheduleCard.tsx:115,117`, `components/ui/radio-group.tsx:9,18` |
| FE-03 | No client or service calls in components | PASS | grep for `lib/api/client` and `services/api/` in changed pages and components: none. The lookup goes through `useLatestMaintenanceRecord` (`M/MaintenanceScheduleForm.tsx:5,100`) |
| FE-04 | No inline Zod schemas | PASS | grep for `z.object(`, `z.string(`, `z.number(` in changed components and pages: none |
| FE-05 | No content spinners | PASS | The only spinner is in the submit button (`M/MaintenanceScheduleForm.tsx:348` block). Lookup loading uses `Skeleton` (`M/ScheduleStartSection.tsx:140-142`) |
| FE-06 | No hardcoded colors | PASS | `src/test/conventions.test.ts` passed in `make fe-test`. New classes use warning, muted, input, primary and ring tokens |
| FE-07 | No state mutation | PASS | grep for `.push(`, `.splice(`, `.sort(` in changed non-test files: none. `recordMileages` is spread (`M/ScheduleStartSection.tsx`, record odometer `onChange`) |
| FE-08 | No default exports | PASS | grep for `export default` in changed non-test files: none |
| FE-09 | `createErrorFromUnknown` | PASS | `D/AddScheduleDialog.tsx:48-49`, `D/ConvertToRecurrenceDialog.tsx:103-104`. No new `catch` in the branch |

## Architecture checklist

| ID | Check | Status | Evidence |
|----|-------|--------|----------|
| FE-10 | JSON:API model shape | OUT-OF-SCOPE | `git diff --name-only 3f22f53 HEAD -- apps/web/src/types` is empty |
| FE-11 | Service uses `apiClient` | PASS | `services/api/MaintenanceRecordService.ts:45` uses `BaseService.listAt` |
| FE-12 | Query keys `as const` | PASS | `lib/hooks/api/maintenance.ts:42-43`; under `lists()`, so record mutations invalidate it (tested by "refetches after a record is created") |
| FE-13 | `react-hook-form` and `zodResolver` | PASS | `S:289-293` wraps `zodResolver`, used at `M/MaintenanceScheduleForm.tsx:77-79`; `D/ConvertToRecurrenceDialog.tsx:56` |
| FE-14 | Schema in `lib/schemas/` with inferred type | **FAIL** | `S:205` `scheduleFormSchema` (its `z.object`) has no `z.infer` type. `S:81` declares `ScheduleFormValues` by hand. The base commit paired the old schema (`z.infer<typeof maintenanceScheduleSchema>`), and this branch removed the pairing. The other two schemas are paired (`S:381`, `S:396`) |
| FE-18 | Required fields marked | PASS | `M/MaintenanceScheduleForm.tsx:146,169,197,229,253,289,312`; `M/ScheduleStartSection.tsx:135,198,221,241`; legend at `M/MaintenanceScheduleForm.tsx:340`; `requiredFieldMarkers.test.ts` passed |

### FE-14 detail

No runtime defect. The risk is drift: a new optional field added to the interface but not the schema type-checks, and Zod strips it in the resolver. A fix is `export type ScheduleFormInput = z.infer<ReturnType<typeof scheduleFormSchema>>` and using it for `ScheduleFormValues`, or tying the two with a compile-time assertion. Design D7 and D8 do not require the hand-written interface.

## Styling checklist

| ID | Check | Status | Evidence |
|----|-------|--------|----------|
| FE-15 | `cursor-pointer` on interactive elements | **FAIL** | `M/ScheduleStartSection.tsx:174`: `<Label htmlFor={id}>` selects its radio on click and has no `cursor-pointer`. `ui/label.tsx` does not supply one. Precedent for the same pattern: `components/features/notifications/NotificationPreferences.tsx:60-63` adds it. The radio itself has it (`components/ui/radio-group.tsx:19`) |

## Testing checklist

| ID | Check | Status | Evidence |
|----|-------|--------|----------|
| FE-16 | Tests for changed components | PASS | Each changed component has a sibling test except `ScheduleStartSection.tsx`, covered through `M/MaintenanceScheduleForm.test.tsx:209-343`. See N1 for the page change |
| FE-17 | `vi.mock` sites updated | PASS | `MaintenanceRecordService` gained only an optional parameter. Stubs that need `listByVehicle` have it (`D/AddScheduleDialog.test.tsx:18`, `M/MaintenanceScheduleForm.test.tsx:11`, `lib/hooks/api/maintenance.test.tsx:17`); the whole suite passed |

## Binding constraints from the task

| Constraint | Status | Evidence |
|---|---|---|
| No `useEffect` + `setValue` in the schedule form | PASS | The only effect writes a ref (`M/MaintenanceScheduleForm.tsx:128-130`); no `setValue` |
| Zod in `lib/schemas/` | PASS | FE-04 |
| No `any`; `cn()`; skeletons | PASS | FE-01, FE-02, FE-05 |
| Dates as `YYYY-MM-DD` through `lib/dateOnly` | PASS | `M/ScheduleCard.tsx`, `D/ConvertToRecurrenceDialog.tsx`, `M/ScheduleStartSection.tsx` (`describeRecord`) all format through `formatDateOnly`; `S` validates with `isValidDateOnly` |
| Neither warning blocks saving | PASS | Both are display only (`M/ScheduleStartSection.tsx:101-108`, `M/DuePointPreview.tsx:19-27`); `S` has no overdue or above-odometer rule |
| Typed values kept; hidden values not in payload | PASS | `pruneHidden` returns a copy (`S:179`), applied by the resolver (`S:293`) and `evaluateSchedule` (`S:301`); submit uses `evaluateSchedule` (`M/MaintenanceScheduleForm.tsx:134-137`) |

## Accessibility and theming

| Item | Status | Evidence |
|---|---|---|
| Radio group name, required state, per-option description | PASS | `M/ScheduleStartSection.tsx:155,171`; `aria-required` arrives through `FormControl` |
| Preview live region | PASS | Always mounted, `role="status"`, `aria-atomic="true"` (`M/DuePointPreview.tsx:19`) |
| Overdue warning not color-only | PASS | Text names "overdue", icon is `aria-hidden` (`M/DuePointPreview.tsx:21-23`) |
| Warning tokens in both themes | PASS | `index.css:114-116` (light) and `:185-187` (dark) define subtle, foreground and border |
| Radio boundary contrast | see N2 | |
| Dialog overflow with the longer form | PASS | `ui/dialog.tsx` scrolls the body within `max-h-[85vh]` |

## Summary

### Blocking (checklist FAILs; both small)

- FE-14: `lib/schemas/maintenanceSchedule.ts:205` has no inferred type; `ScheduleFormValues` at `:81` is hand-written.
- FE-15: `M/ScheduleStartSection.tsx:174` clickable label lacks `cursor-pointer`.

### Non-blocking

- N1. `pages/VehicleDetailPage.tsx:247` (design D6, stored odometer instead of the derived one) has no test: no test file renders `VehicleDetailPage`. Reverting the line leaves the suite green.
- N2. `components/ui/radio-group.tsx:19`: an unchecked radio is bounded only by `border-input`, about 1.2:1 on the light background and 1.4:1 on the dark one (computed from the `index.css` HSL values), under the 3:1 WCAG 1.4.11 asks of a control boundary. `Input` uses the same token (pre-existing), but a radio has no other boundary.
- N3. Some new status text is not announced. The above-odometer warning is linked only by `aria-describedby` (`M/ScheduleStartSection.tsx:89-108`, as design D10 specifies), so it is silent while the user is typing in the field. The "couldn't load" line (`:147-152`) has no live region. The skeleton state has no text, so assistive technology gets no reason for the disabled Save button.
- N4. `M/MaintenanceScheduleForm.tsx:105-113`: cached lookup data counts as `ready` while an invalidated query refetches, so Save is briefly enabled with the old record. Cached data after a failed refetch is intended (D7); the in-flight window is too short to matter in practice.
- N5. `patterns-forms-validation.md` says schema modules import only `zod`; `S` now imports the resolver, `lib/dateOnly` and `lib/maintenanceDue`. The design (D8) asks for this, so the guideline text is what is out of date. No FE check covers it.

### Deferred findings from `handoff.md` and the task reviews

None should block a merge. Task 2 N1 (`describeDuePoint` tests depend on the host zone) is the one most likely to bite a developer machine at UTC+12 or above.

### Not evaluable

1. Rendered appearance in light and dark themes (jsdom only, `css: false`).
2. Actual screen reader announcement of the status region and radio group.

### Pre-existing, not counted

- The schedule form has no `noValidate`, so native `min`/step bubbles can precede `FormMessage` (same at the base commit).
- `D/AddScheduleDialog.tsx` does not block dismissal while the create is pending.

### Worktree note

`go.work.sum` showed modified right after the build and test run and was clean again at a later check. This audit edited no source. `audit-backend.md` (another reviewer) is also in the task folder.

# Backend Audit — task-035 (fleet-service)

## Backend

- **Scope:** Go changes in 3938cb8..f57624b under apps/fleet-service (cmd, maintenancerecord, maintenanceschedule, mileage)
- **Guidelines Source:** backend-dev-guidelines skill
- **Date:** 2026-12-28
- **Build:** PASS
- **Tests:** 733 passed, 0 failed, 6 skipped (Postgres)
- **Overall:** PASS (APPROVED_WITH_FINDINGS)

### Build and test results

`make build && make test` exit 0; `go vet ./apps/fleet-service/...` exit 0; `go test ./apps/fleet-service/... -count=1 -v`: 733 PASS lines, no FAIL, 6 SKIP.
Not evaluable here: the four Postgres race tests in concurrency_postgres_test.go (and two other Postgres tests) skip without a DSN; the controller runs them.

## Domain checklist (paths relative to apps/fleet-service/internal)

### maintenancerecord

| ID | Check | Status | Evidence |
|----|-------|--------|----------|
| DOM-01 | builder.go exists | PASS | maintenancerecord/builder.go:15,37 |
| DOM-02 | ToEntity() | PASS | maintenancerecord/entity.go:128 |
| DOM-03 | Make(Entity) | PASS | maintenancerecord/entity.go:104 (documented child-slice form) |
| DOM-04 | Transform | PASS | maintenancerecord/rest.go:26 |
| DOM-05 | TransformSlice | PASS | maintenancerecord/rest.go:47; used at maintenancerecord/resource.go:140 |
| DOM-06 | FieldLogger | PASS | maintenancerecord/processor.go:21 |
| DOM-07 | Logger threaded | PASS | maintenancerecord/resource.go:65,74; zero StandardLogger matches |
| DOM-08 | RegisterInputHandler | PASS | maintenancerecord/resource.go:146,286,401 |
| DOM-09 | server.WriteError | PASS | maintenancerecord/resource.go:177,258; WriteHeader only for 204 at :390,:489 |
| DOM-10 | Provider contract | PASS | maintenancerecord/provider.go:14,33,38 |
| DOM-11 | No os.Getenv | PASS | zero `os.Getenv` matches in maintenancerecord/resource.go |
| DOM-12 | No cross-domain logic in handlers | PASS | maintenancerecord/resource.go:244-254 calls only its processor; advance is injected (processor.go:51-59) |
| DOM-13 | No provider calls in handlers | PASS | only NewProvider use is wiring at maintenancerecord/resource.go:74 |
| DOM-14 | No entity writes in handlers | PASS | zero `db.Create/Save/Delete` matches in maintenancerecord/resource.go |
| DOM-15 | administrator.go | PASS | maintenancerecord/administrator.go:17,75 |
| DOM-16 | Sentinels | PASS | maintenancerecord/advance.go:102; maintenancerecord/processor.go:29-30 |
| DOM-17 | Literal resource type | PASS | maintenancerecord/rest.go:28 |
| DOM-18 | Narrow input structs | PASS | maintenancerecord/resource.go:146-156 (unexported inline struct, no envelope nesting) |
| DOM-19 | Logic-layer tests | PASS | maintenancerecord/advance_test.go:69-178; maintenancerecord/processor_test.go:28 |

### maintenanceschedule

| ID | Check | Status | Evidence |
|----|-------|--------|----------|
| DOM-01 | builder.go exists | PASS | maintenanceschedule/builder.go:28,105 (validate at :63-98) |
| DOM-02 | ToEntity() | PASS | maintenanceschedule/entity.go:78 |
| DOM-03 | Make(Entity) | PASS | maintenanceschedule/entity.go:44 |
| DOM-04 | Transform | PASS | maintenanceschedule/rest.go:49 |
| DOM-05 | TransformSlice | PASS | maintenanceschedule/rest.go:80; used at maintenanceschedule/resource.go:54 |
| DOM-06 | FieldLogger | PASS | maintenanceschedule/processor.go:41 |
| DOM-07 | Logger threaded | PASS | maintenanceschedule/resource.go:30-31; zero StandardLogger matches |
| DOM-08 | RegisterInputHandler | PASS | maintenanceschedule/resource.go:60,137,248 |
| DOM-09 | server.WriteError | PASS | maintenanceschedule/resource.go:217,308; WriteHeader only for 204 at :244 |
| DOM-10 | Provider contract | PASS | maintenanceschedule/provider.go:24,41,46 |
| DOM-11 | No os.Getenv | PASS | zero `os.Getenv` matches in maintenanceschedule/resource.go |
| DOM-12 | No cross-domain logic in handlers | PASS | maintenanceschedule/resource.go:296 delegates to CompletionDeps |
| DOM-13 | No provider calls in handlers | PASS | only NewProvider use is wiring at maintenanceschedule/resource.go:31,332 |
| DOM-14 | No entity writes in handlers | PASS | zero `db.Create/Save/Delete` matches in maintenanceschedule/resource.go |
| DOM-15 | administrator.go | PASS | maintenanceschedule/administrator.go:24,54 |
| DOM-16 | Sentinels | PASS | maintenanceschedule/processor.go:58-59, UpdateLocked mapping after :95; administrator.go:136-160 (ErrValidation) |
| DOM-17 | Literal resource type | PASS | maintenanceschedule/rest.go:76 |
| DOM-18 | Narrow input structs | PASS | maintenanceschedule/resource.go:60,137,248 (unexported inline structs) |
| DOM-19 | Logic-layer tests | PASS | maintenanceschedule/eligibility_test.go; record_link_test.go:174-427; processor_update_test.go:185-204; rest_test.go:121 |

### mileage

| ID | Check | Status | Evidence |
|----|-------|--------|----------|
| DOM-01 | builder.go exists | PASS | mileage/builder.go:13,26 (bare Build is correct) |
| DOM-02 | ToEntity() | PASS | mileage/entity.go:42 |
| DOM-03 | Make(Entity) | PASS | mileage/entity.go:28 |
| DOM-04 | Transform | PASS | mileage/rest.go:18 |
| DOM-05 | TransformSlice | PASS | mileage/rest.go:36; used at mileage/resource.go:99 |
| DOM-06 | FieldLogger | PASS | mileage/processor.go:20 |
| DOM-07 | Logger threaded | PASS | mileage/resource.go:48-49; zero StandardLogger matches |
| DOM-08 | RegisterInputHandler | PASS | mileage/resource.go:105 |
| DOM-09 | server.WriteError | PASS | mileage/resource.go:95,151 |
| DOM-10 | Provider contract | PASS | mileage/provider.go:19,28; no single-record fetch |
| DOM-11 | No os.Getenv | PASS | zero `os.Getenv` matches in mileage/resource.go |
| DOM-12 | No cross-domain logic in handlers | PASS | mileage/resource.go:105-151 (unchanged) |
| DOM-13 | No provider calls in handlers | PASS | only NewProvider use is wiring at mileage/resource.go:49 |
| DOM-14 | No entity writes in handlers | PASS | zero `db.Create/Save/Delete` matches in mileage/resource.go |
| DOM-15 | administrator.go | PASS | mileage/administrator.go:14,27 |
| DOM-16 | Sentinels | PASS | mileage/administrator.go:45; mileage/resource.go:129 |
| DOM-17 | Literal resource type | PASS | mileage/rest.go:20 |
| DOM-18 | Narrow input structs | PASS | mileage/resource.go:105 |
| DOM-19 | Logic-layer tests | PASS | mileage/administrator_test.go:63-116; provider_test.go; resource_test.go |

## Sub-domain checklist

OUT-OF-SCOPE: `git diff --stat 3938cb8 f57624b -- '*.go'` lists no sub-domain (`internal/admin`) file.

## Security review

OUT-OF-SCOPE for SEC-01..04: the same file list has no authentication or token code. Authorization of the changed route is covered under correctness.

## Correctness review

| Area | Status | Evidence |
|---|---|---|
| Transaction boundaries | PASS | record, documents, mileage and advance share one tx (maintenancerecord/administrator.go:60-83); odometer read, lock, update, activity and outbox all use tx (maintenanceschedule/completion_db.go:94-140). Rollback covered by record_link_test.go:321-427. |
| Row lock and lock order | PASS | FOR UPDATE on Postgres (administrator.go:175-190). Order is vehicle (only if the odometer advances) then schedules by sorted canonical id (maintenancerecord/advance.go:94-107). Complete takes vehicle then one schedule; PATCH and DELETE take only the schedule. No cycle found. |
| completeScheduleIds scoping | PASS | vehicle authorised from the URL (maintenancerecord/resource.go:159-173); locked row must match vehicle, category and active and not be soft-deleted (maintenanceschedule/administrator.go:136-160,175-190). |
| 422 non-disclosure | PASS | missing, foreign, inactive and ineligible all return bare server.ErrValidation (administrator.go:138-157); malformed id the same (advance.go:102). |
| Publish only after commit | PASS | activity and outbox rows written on the same tx (completion_db.go:128-145; cmd/main.go:133-135,149-151). Consumer dedupes activity types by event id (notification-service consume.go:156-163), so N schedules give N notifications. |
| Concurrent complete/patch/delete | PASS | PATCH reads and writes under the lock (administrator.go:68-103); delete during complete is 404 (:110-124 AdvanceTx, completion_db_test.go:354-366); delete during log is 422. |

## Held findings triage

| Finding | Decision | Why |
|---|---|---|
| maintenancerecord/resource.go:257 — 422 refusal logged as error | leave | Line predates the task; the sibling handlers log the same way (maintenanceschedule/resource.go complete and PATCH), and file-responsibilities.md calls that common practice. The web client pre-filters, so refusals are stale-form or race cases. |
| maintenancerecord/resource.go:253 — no test asserts TraceID is passed on | leave | One direct assignment; a regression loses log correlation only, not data. |
| maintenanceschedule/concurrency_postgres_test.go:216 — assertOneCompletion does not count mileage rows | fix before merge | About three lines; all four races expect exactly one mileage row, and it is the only direct check that the loser's mileage append rolls back on Postgres. Not blocking: SQLite rejection tests already assert zero mileage rows. |
| maintenanceschedule/concurrency_postgres_test.go:208 — non-blocking second op reports only the lock timeout | leave | Diagnostics only; the test still fails. |

## Summary

### Blocking

None.

### Non-blocking

- maintenancerecord/resource.go:257 — 422 refusal logged as error: leave
- maintenancerecord/resource.go:253 — no test asserts TraceID is passed on: leave
- maintenanceschedule/concurrency_postgres_test.go:216 — assertOneCompletion does not count mileage rows: fix before merge
- maintenanceschedule/concurrency_postgres_test.go:208 — non-blocking second op reports only the lock timeout: leave
- PATCH judges status against an odometer read before the lock (maintenanceschedule/resource.go:159,180). A concurrent log can leave stored status stale until the hourly recompute.
- RecomputeTx reads and writes without the row lock (maintenanceschedule/administrator.go:254), so it can overwrite next_due_* just after a completion. Pre-existing and self-healing; eligibility does not read those columns.
- Events from the log path carry vehicle and category ids in the caller's letter case (completion_db.go:110-118). No consumer compares them today.

## Frontend

- **Audit Scope:** `git diff 3938cb8 aee85fa -- apps/web` (34 files)
- **Guidelines Source:** frontend-dev-guidelines skill
- **Date:** 2026-12-28
- **Build / Tests / Lint:** covered by the controller's gate at aee85fa (not run by this reviewer; result not known here)
- **Overall (static):** NEEDS-WORK (FE-15, FE-16); no blocking correctness defect

Paths are relative to `apps/web/src`; `$V` = `components/features/vehicles`.

### File inventory

- Page: `pages/VehicleDetailPage.tsx`
- Components: `$V/detail/UpcomingScheduleStrip.tsx`, `$V/dialogs/{Delete,Edit}ScheduleDialog.tsx`, `$V/dialogs/LogMaintenanceDialog.tsx`, `$V/maintenance/{MaintenanceRecordForm,MaintenanceScheduleForm,ScheduleCard,ScheduleStartSection,ScheduleUpdateSection}.tsx`, `components/ui/checkbox.tsx`
- Hook / Service / Schema / Type: `lib/hooks/api/maintenance.ts`, `services/api/MaintenanceScheduleService.ts`, `lib/schemas/maintenanceSchedule.ts`, `types/models/maintenance{Record,Schedule}.ts`
- Other: `lib/{dateOnly,maintenanceDue,scheduleAdvance}.ts`
- Tests: the changed `*.test.ts(x)` files

### Checklist

| ID | Status | Evidence |
|----|--------|----------|
| FE-01 no `any` | PASS | grep `: any`/`as any` over changed non-test ts/tsx: no matches |
| FE-02 class concatenation | PASS | `components/ui/checkbox.tsx:12`, `$V/maintenance/ScheduleCard.tsx:97,99` use `cn()` |
| FE-03 layering | PASS | only the hook imports services (`lib/hooks/api/maintenance.ts:8-11`) and the service imports `apiClient` (`MaintenanceScheduleService.ts:2`); no component or page does |
| FE-04 inline Zod | PASS | `z.object` only in `lib/schemas/maintenanceSchedule.ts:88,95,455` |
| FE-05 spinners | PASS | `animate-spin` only on submit buttons (`MaintenanceRecordForm.tsx:301`, `MaintenanceScheduleForm.tsx:392`) |
| FE-06 colors | PASS | palette grep over changed tsx: no matches |
| FE-07 mutation | PASS | `UpcomingScheduleStrip.tsx:66` sorts a copy |
| FE-08 default exports | PASS | grep `export default`: no matches |
| FE-09 errors | PASS | `LogMaintenanceDialog.tsx:71-79`, `EditScheduleDialog.tsx:40-43`, `DeleteScheduleDialog.tsx:48-51`, `VehicleDetailPage.tsx:124-127` |
| FE-10 JSON:API types | PASS | `types/models/maintenanceRecord.ts:26`, `maintenanceSchedule.ts:33` |
| FE-11 service shape | PASS | `MaintenanceScheduleService.ts:30-34` extends `BaseService` |
| FE-12 keys `as const` | PASS | `lib/hooks/api/maintenance.ts:45-85` |
| FE-13 RHF + zodResolver | PASS | `MaintenanceRecordForm.tsx:89`; `MaintenanceScheduleForm.tsx:88` -> `lib/schemas/maintenanceSchedule.ts:315` |
| FE-14 schema location/type | PASS | `lib/schemas/maintenanceSchedule.ts:88,110,449,464` (the schedule form's inferred type is named `ScheduleFields`, from task-034) |
| FE-18 required markers | PASS | `MaintenanceRecordForm.tsx:140,163,288`; `MaintenanceScheduleForm.tsx:383` and its `FormItem required` tags; checkboxes are not schema fields |
| FE-15 cursor | FAIL | `$V/maintenance/ScheduleUpdateSection.tsx:57`: the `<label>` toggles the checkbox but has no `cursor-pointer` (compare `ScheduleStartSection.tsx` radio `Label`) |
| FE-16 tests | FAIL | `pages/VehicleDetailPage.tsx` gained edit/delete state and two dialogs with no test file. Other changed components are covered directly or through their parent form's tests |
| FE-17 `vi.mock` stubs | PASS | `vi.mock` of `MaintenanceScheduleService` in seven test files plus `hooks/api/maintenance.test.tsx`; signature change is one optional argument. Suite result is the controller's gate |

### Correctness review

- Eligibility: `lib/scheduleAdvance.ts:60-87` matches `maintenanceschedule/eligibility.go:27-46` (rule order, UTC-day comparison, month overflow, one-time, both axes). `lib/scheduleAdvance.test.ts:25-34,64` reads the server's JSON cases. `needsDate` is client-only and submits no ID. `currentDuePoint` differs from `NextDue` only for a recurring, never-completed schedule with no anchor, which `builder.go:92-100` forbids.
- Form state: no effect writes values or selections; choices clear only on a real category change; display and submit share `offersFor` (`MaintenanceRecordForm.tsx:110-124`); edit defaults come from a snapshot and dialogs unmount on close. The record drawer passes no `schedules`.
- PATCH mapping: `toSchedulePatch` sends `null`/`0` for cleared axes, keeps the original instant for an unchanged day, and omits `oneTime`/`active`; `resource.go` PATCH honours each.
- Cache: create, update, delete and complete all use `invalidateScheduleQueries`; record create calls it on settle when IDs were sent (`maintenance.ts:244-249`).
- Stale/failed schedule data: cached data wins, no data plus error or pause reads as unavailable (`LogMaintenanceDialog.tsx:40-47`). Page size is 100.
- Accessibility: labelled native checkboxes with `aria-describedby`, fieldset/legend, mounted status region, named icon buttons, delete-dialog focus return for cancel and success.
- Page wiring: `VehicleDetailPage.tsx:68-69,109-117,221-231,304-337` — read directly; state, `canWrite`, odometer source, category name fallback and `sectionRef` are consistent. Viewers get no edit/delete and cannot open the log dialog.
- Note, no change requested: Edit saves from the snapshot taken when the card was clicked, so a change by another user while it is open is overwritten.
- Pre-existing, outside this range: `VehicleRecordDrawer.tsx:55-57` fills the edit datetime from a UTC slice and saves it as local, shifting the time on each edit.

### Held findings triage

| Item | Disposition | Reason |
|---|---|---|
| `lib/maintenanceDue.ts:209` "Completed one-time schedule." for a never-completed one | leave | Needs an API client to send `active:false` and clear the due point; the app cannot. Wording only, in a delete confirmation |
| `lib/dateOnly.ts` five-digit year gives `+NaN:NaN` | leave | Server rejects it, nothing is written, and `needsDate` means no schedule is selected. Only the message is poorer |
| Log dialog tests N2 (offline pause/reconnect) | leave | Payload is built before the pause and the server is authoritative |
| N3 (submit with a disabled box) | leave | `checked` is `check.eligible && ...` (`scheduleAdvance.ts:167`), unit-tested at "disables an ineligible row even when it was chosen" |
| N4 (cached data after failed refetch) | leave | `if (scheduleQuery.data)` precedes the error branch; three lines, read directly |
| Comments (`ConvertToRecurrenceDialog.tsx:73`, wrapping) | leave | Completion invalidates `.all`, which includes `lists()`, so the statement still holds; wrapping is cosmetic |

### Summary

Blocking: none.

Non-blocking:
- FE-15 `ScheduleUpdateSection.tsx:57` — fix before merge (one line, `cn('font-medium', !disabled && 'cursor-pointer')`).
- FE-16 `VehicleDetailPage.tsx` wiring untested — leave; handlers are typed, the dialogs and card actions are tested, and the wiring was read directly.

## Plan adherence

- **Range:** 3938cb8..aee85fa (branch task-035-schedule-record-linking). Judged from code and commits; plan checkboxes were never ticked.
- **Method:** static read only. Builds, tests, vet and lint: covered by the controller's gate (not run here).
- **Verdict:** APPROVED_WITH_FINDINGS, 0 blocking. Plan adherence FULL for Tasks 1-9. Completion Gate PENDING with the controller.

Path prefixes: `F/` = apps/fleet-service/internal, `W/` = apps/web/src, `V/` = W/components/features/vehicles.

### Task completion (9/9 DONE, 0 partial, 0 skipped)

| # | Task | Status | Evidence |
|---|------|--------|----------|
| 1 | Eligibility and shared cases | DONE (caa17b0) | F/maintenanceschedule/eligibility.go:27,50; testdata/advance_eligibility.json has 18 cases (17 planned plus the rule-order case at :45); eligibility_test.go:36 |
| 2 | Shared advance, locked update, createdAt | DONE (d54f7b1) | F/maintenanceschedule/administrator.go:68,136,175,192; rest.go:45,74; all named tests present (administrator_test.go:167-239, soft-delete case :207; processor_update_test.go:175-204; rest_test.go:121; completion_db_test.go:356) |
| 3 | Advance while creating | DONE (2dc11cd) | F/maintenancerecord/advance.go; resource.go:175,200,246-248; completion_db.go:89,94,128; apps/fleet-service/cmd/main.go:315; record_link_test.go:174-427; advance_test.go:69-178; mileage/administrator_test.go:201 |
| 4 | Postgres concurrency | DONE (67bf00e) | concurrency_postgres_test.go:236,253,278,306; task-4-report.md:25-31 PASS, :42-60 negative proof. Rerun on the final commit is a Completion Gate item |
| 5 | Web pure logic | DONE (0351921) | W/lib/scheduleAdvance.ts:60,90,158; dateOnly.ts (toLocalInputValue, localInputToRfc3339); maintenanceDue.ts (currentDueInstant, currentDuePoint, recurrenceSentence); matching tests |
| 6 | Hooks and invalidation | DONE (ec753d8) | W/lib/hooks/api/maintenance.ts:100,359; MaintenanceScheduleService.ts listByVehicle pageSize; maintenance.test.tsx |
| 7 | Log form checkboxes | DONE (33f0bec, 14ff742) | V/maintenance/ScheduleUpdateSection.tsx:35-54; MaintenanceRecordForm.tsx; V/dialogs/LogMaintenanceDialog.tsx:38-96; W/components/ui/checkbox.tsx |
| 8 | Edit mode and dialog | DONE (bb64528, 57e2fd7) | W/lib/schemas/maintenanceSchedule.ts:167,373,398; V/dialogs/EditScheduleDialog.tsx; MaintenanceScheduleForm.tsx |
| 9 | Delete, card actions, page wiring | DONE (f199b68, aee85fa) | V/dialogs/DeleteScheduleDialog.tsx; V/maintenance/ScheduleCard.tsx:119-150; V/detail/UpcomingScheduleStrip.tsx; W/pages/VehicleDetailPage.tsx wiring for onEdit/onDelete/sectionRef |

### Global Constraints

| Constraint | Status | Evidence |
|---|---|---|
| No entity, column, migration, package, dependency, notification-service change | PASS | range diff is empty for apps/notification-service, go.mod, package.json, lockfile, entity.go, *.sql |
| NextDue, DueState, reminders, copy unchanged; Complete tests unedited | PASS | recurrence.go not in the diff; removed Go test lines are only Insert/InitializeRoutes call updates and one comment |
| PATCH, DELETE, /complete unchanged; only createdAt added | PASS | maintenanceschedule/resource.go not in the diff; rest.go:45 |
| Rejections are plain 422, nothing written, no disclosure | PASS | advance.go (parseScheduleIDs); administrator.go:136-160; record_link_test.go:321-427 |
| Eligibility reads NextDue | PASS | eligibility.go:39-46 |
| Every in-transaction query uses tx | PASS | completion_db.go:94-140; mileage CurrentTx; UpdateLocked re-reads with get(tx, ...) |
| UTC day / YYYY-MM-DD; overflow normalizes | PASS | eligibility.go utcDay; scheduleAdvance.ts:60-86; dateOnly.ts addMonths |
| Three lib files free of React/form imports | PASS | import lines of the three files. formatMileage comes from @myfleet/ui-components, which maintenanceDue.ts already imported |
| No effect writes form values or selections | PASS | only effects in the four form files are contextRef assignment and clearErrors (MaintenanceScheduleForm.tsx:145-157); selection is derived in MaintenanceRecordForm |
| Schemas in lib/schemas, no any, cn(), expectNoCall | PASS | diff grep: no added `any`, no added not.toHaveBeenCalled; checkbox.tsx uses cn() |
| Commit trailer names Opus 5.6 | DEVIATION (ruled) | code commits say Sonnet 5.6; ruling in progress.md is that attribution should be true. Agreed |
| Web build and lint per commit; npm ci | Covered by the controller's gate | |

### Review Focus

| # | Item | Status | Evidence |
|---|---|---|---|
| 1 | Uppercase vehicle/category UUID | PASS | administrator.go EqualFold in AdvanceMatchingTx; administrator_test.go:239; record_link_test.go:291 |
| 2 | Half-typed year or cleared date | PASS | scheduleAdvance.ts:69 (needsDate); scheduleAdvance.test.ts `needs a date for` '', 0002-10-26, 12026-10-2 |
| 3 | Last completed at odometer 0 | PASS | maintenanceDue.ts currentDuePoint counts from 0; maintenanceDue.test.ts:227; shared case `mileage: last completed at zero` |
| 4 | Delete during Complete gives 404 | PASS | AdvanceTx maps ErrNotFound to server.ErrNotFound (administrator.go:123-126); completion_db_test.go:356 |
| 5 | Deleting a completed one-time schedule | PASS | recurrenceSentence; maintenanceDue.test.ts:266; DeleteScheduleDialog.test.tsx `describes a completed one-time schedule` |

### PRD requirements

| Requirement | Status | Evidence |
|---|---|---|
| FR-1.1, 1.2, 1.3 offer, default, disabled with reason | PASS | ScheduleUpdateSection.tsx:40-70; scheduleAdvance.ts offerDetail, scheduleOffers:158; modifications excluded at LogMaintenanceDialog.tsx:38 |
| FR-1.4 live update, kept choice | PASS | MaintenanceRecordForm.tsx useWatch and choices state, cleared only on a changed category |
| FR-1.5 one-time default by creation day | PASS | scheduleAdvance.ts checkedByDefault; server createdAt rest.go:74 |
| FR-1.6 load failure | PASS | LogMaintenanceDialog.tsx:36-41; section message |
| FR-2.1-2.4 | PASS | administrator.go:136-160,175-190; eligibility.go:27-48 |
| FR-3.1-3.3 one transaction, one record, completion state | PASS | maintenancerecord/administrator.go Insert `then`; advanceLocked; record_link_test.go:174-270,393-427 |
| FR-3.4 events | PASS | completion_db.go:128-145 shared by both paths |
| FR-3.5 status against odometer | PASS | completion_db.go:97; record_link_test.go:270 |
| FR-3.6 concurrency | PASS (rerun pending) | lockSchedule; concurrency_postgres_test.go |
| FR-3.7 no selection unchanged | PASS | resource.go:246 |
| FR-4.1-4.6 edit | PASS | ScheduleCard.tsx:119-145; editScheduleValues/toSchedulePatch; EditScheduleDialog.tsx |
| FR-5.1-5.4 delete | PASS | DeleteScheduleDialog.tsx; invalidateScheduleQueries via useDeleteMaintenanceSchedule(vehicleId) |
| PRD 5 API table | PASS | parseScheduleIDs dedupes; record_link_test.go:233,321 |
| PRD 6 no storage | PASS | no entity change |
| PRD 8 tests and accessibility | PASS | shared case file read by both suites; native checkbox, label, aria-describedby, fieldset |
| PRD 9 deleted-schedule notifications | PASS | resolved in design 7 (no schedule link stored); no code needed |

### Acceptance criteria

| Criterion | Status | Evidence |
|---|---|---|
| Oil change at 68,000 gives next due 73,000, one record, one mileage row | PASS | record_link_test.go:174 |
| Cost, vendor, notes, attachments kept | PASS | record_link_test.go:174-207 |
| Checkbox off leaves schedule unchanged | PASS | MaintenanceRecordForm.test.tsx kept-choice case; advance_test.go:96; LogMaintenanceDialog.test.tsx omits the key |
| Backdated cannot move due earlier, including never completed | PASS | record_link_test.go:352 |
| No mileage cannot advance a mileage schedule | PASS | record_link_test.go:345 |
| One-time completed and deactivated | PASS | record_link_test.go:246 |
| Ineligible, foreign, unknown id writes nothing | PASS | record_link_test.go:321-411 |
| Concurrent one-time completion | PASS (rerun pending) | concurrency_postgres_test.go:236,278 |
| One activity and outbox event per schedule | PASS | record_link_test.go:174,209 |
| Wrong due point corrected by Edit, no new record | PASS | EditScheduleDialog sends one PATCH only |
| Unchanged Edit keeps due point | PASS | toSchedulePatch original instant; EditScheduleDialog.test.tsx first case |
| Delete confirms, keeps records, refreshes | PASS | DeleteScheduleDialog.tsx; maintenance.test.tsx delete invalidation |
| Read-only members see no actions or checkboxes | PASS | ScheduleCard.tsx:119; VehicleQuickActions.tsx:28-30 hides the only route to the log dialog |
| Complete works as before | PASS | AdvanceTx passes its own mileage as odometer; existing tests unedited |
| Flagless tools/verify.sh exits 0 | PENDING | controller |

### Cross-task contracts

- completeScheduleIds: same name and shape in resource.go and types/models/maintenanceRecord.ts; 422 status reaches the dialog through ApiClient (packages/shared-ts/src/apiClient.ts:50).
- createdAt: emitted by rest.go:74, consumed by scheduleAdvance.ts checkedByDefault; optional on both sides.
- PATCH payload: maintenanceschedule/resource.go takes *int intervals and dueMileage and Nullable dueDate, so the 0 and null clears from toSchedulePatch are applied.
- Page wiring (no test file): read directly. Both new dialogs are mounted per selection and unmounted on close; DeleteScheduleDialog.test.tsx Harness mirrors that, so focus return is tested under the same lifecycle.
- No PRD behavior found without an implementing task.

### Rulings

No disagreement with the rulings in progress.md.

### Pending and not evaluable

1. Completion Gate: Postgres rerun on the final commit, flagless tools/verify.sh, code review. PENDING.
2. progress.md lists a fix-wave item (mileage row count in assertOneCompletion, concurrency_postgres_test.go:224) that is not in aee85fa. It exceeds the plan's assertions; non-blocking.
3. Card layout at 210 px (Task 9 Step 4) was not checked in a browser; not evaluable statically.
4. Builds, tests, lint: covered by the controller's gate.

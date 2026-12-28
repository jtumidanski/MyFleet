# Task 6 review: hooks, services, invalidation

Verdict: APPROVED_WITH_FINDINGS
Range: `00a531f..ec753d8` (one commit, `ec753d8`). Paths below are under `apps/web/src/` unless noted.

## Spec compliance

| Requirement | Result | Evidence |
|---|---|---|
| `invalidateScheduleQueries(queryClient, vehicleId)` exported; covers schedules, vehicle lists and detail, dashboards | PASS | `lib/hooks/api/maintenance.ts:100-105` |
| Create, update, delete, complete use it | PASS | `onSettled` in the four mutations, `maintenance.ts:408-465` |
| Delete invalidates on failure too | PASS | `onSettled`; test "delete invalidates on failure too" |
| Complete keeps record and mileage lists | PASS | `maintenance.ts:460-462`; `lib/hooks/api/mileage.ts:36` |
| Record create invalidates only when `completeScheduleIds` is non-empty, success and failure | PASS | `maintenance.ts:244-249`; four tests (success, failure, absent, empty) |
| `useDeleteMaintenanceSchedule(vehicleId)`, variable stays the schedule ID | PASS | `maintenance.ts:433-439`; grep found no production caller to update |
| `listByVehicle(vehicleId, params?)` sends `page%5Bsize%5D=100` | PASS | `services/api/MaintenanceScheduleService.ts:38-44`; server cap is 100, `packages/shared-go/server/pagination.go:25-31` |
| Hook passes `RECORD_PAGE_SIZE` | PASS | `maintenance.ts:357-360` |
| `completeScheduleIds?: string[]` on the create attributes | PASS | `types/models/maintenanceRecord.ts:39-40` |
| Field name matches the server contract and reaches the body | PASS | `apps/fleet-service/internal/maintenancerecord/resource.go:155`; `services/api/MaintenanceRecordService.ts:49-51` sends the attributes whole |
| Comments listing invalidated keys updated | PASS | `maintenance.ts:88-99`, `:232-238`, `:441-447` |
| Design 6.4 | PASS | All four mutations and the conditional record create match |

## The edited ConvertToRecurrenceDialog assertion

Justified, and at least as strong.

- The old assertion expected the calls `list`, `detail/s1` and `queue`. The hook no longer makes those calls; it invalidates `['maintenanceSchedules']`, which prefix-matches all three (`maintenance.ts:64-72`, `:101`). The failure came from the assertion naming call arguments, not from lost behaviour.
- The new assertion (`components/features/vehicles/dialogs/ConvertToRecurrenceDialog.test.tsx:199-209`) covers a superset of the old keys and adds vehicle lists and dashboards. `arrayContaining` matches each key exactly, so a narrower schedule key does not satisfy `['maintenanceSchedules']`.
- Neither the old nor the new form inspects the filter's other options (an added `exact: true` would pass both). This is not a regression.

## Test honesty

Read against the pre-change code: the create, update, delete and complete invalidation tests require keys the old hooks did not invalidate; the two record-create positive tests require the schedule prefix; the page-size tests require the new argument. The "absent/empty" cases and "no query string without parameters" pass either way, as regression guards should.

## Verification run by the reviewer

`vitest run` on `maintenance.test.tsx`, `MaintenanceScheduleService.test.ts` and `ConvertToRecurrenceDialog.test.tsx`: 3 files, 30 tests passed. Build, lint and repo-wide checks were not re-run (the verification gate was running concurrently).

## Non-blocking

1. `components/features/vehicles/dialogs/ConvertToRecurrenceDialog.tsx:73` still says the completion mutation invalidates `maintenanceScheduleKeys.lists()`. It now invalidates `maintenanceScheduleKeys.all`. The statement's conclusion still holds, since `lists()` is under that prefix.

## Notes

- Complete, and record create with completions, invalidate the vehicle and dashboard keys twice (schedule helper plus odometer helper). Harmless.
- The commit trailer names the writing model, per the controller decision.

## Not evaluable

None.

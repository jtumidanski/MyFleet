# Review: final fix wave (aee85fa..c641356)

Verdict: APPROVED

Scope: commits 4a82e49 and c641356; two files, +10/-3. Static reading only. No tests, build or lint were run by this review.

## Finding 1: mileage rollback unchecked in schedule races — PASS

- `apps/fleet-service/internal/maintenanceschedule/concurrency_postgres_test.go:222-224` counts `fleet.mileage_records` for the fixture vehicle and wants 1. The doc comment at `:214-215` matches.
- The fixture writes no mileage row itself: it only inserts the vehicle through the vehicle administrator (`:152-163`), so the expected 1 is the winner's row.
- All three callers (`:253`, `:278`, `:306`) have a loser that appends a mileage row before it is refused, so the count would be 2 if the append escaped the rollback:
  - `TestPostgres_oneTimeCompletesOnce` and `TestPostgres_repeatingNeverMovesBack` use `logService` for both sides. `maintenancerecord/administrator.go:64-74` inserts the record, appends mileage, then runs the advance.
  - `TestPostgres_logThenComplete` has a `CompleteInTransaction` loser. `maintenanceschedule/completion.go:64-71` creates the record, appends mileage, then advances.
  - All logged mileages (61000, 62000, 62100) are non-zero, so `mileageEntryForCreate` (`maintenancerecord/processor.go:63-65`) does not skip the entry.
- `TestPostgres_patchKeepsCompletion` does not call the helper, and its second operation is a PATCH that is expected to succeed.

## Finding 2: FE-15 cursor on the checkbox label — PASS

- `apps/web/src/components/features/vehicles/maintenance/ScheduleUpdateSection.tsx:58-63` applies `cn('font-medium', !disabled && 'cursor-pointer')`.
- `disabled` is the same value passed to the `Checkbox` (`:54`), so label and control agree. A disabled label gets no pointer; the control keeps `disabled:cursor-not-allowed` (`ui/checkbox.tsx:13`).
- The `cn` import (`:4`) resolves to `apps/web/src/lib/utils.ts:9`.

## New issues

None found in the diff.

## Controller-reported evidence (not re-run here)

Postgres tests 6/6 PASS, none skipped; vehicles web tests 301/301; lint and Prettier exit 0.

## Not evaluable

None within the diff. The full verification gate is a separate check and was still running.

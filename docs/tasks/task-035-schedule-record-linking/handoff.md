# task-035: Handoff after Task 8

Tasks 1 to 8 are complete, reviewed, and passed `tools/verify.sh --quick`. Task 9 (delete
dialog, card actions, page wiring) has not started. The controller stopped here because
of the four-task limit in `docs/agent-dispatch.md`, not because of a problem.

**Resume:** `/clear`, then `/execute-task task-035-schedule-record-linking`. Start at
Task 9, then the plan's Completion Gate. The controller ledger is
`.superpowers/sdd/plan/progress.md`. It is git-ignored and holds the pre-flight table and
every ruling. If it is gone, this file and `git log` are enough.

| Task | Commits | Review |
|---|---|---|
| 1 Eligibility rule and cases | caa17b0 | `reviews/task-1.md` |
| 2 Shared advance, locked update | d54f7b1 | `reviews/task-2.md` |
| 3 Advance while creating a record | 2dc11cd | `reviews/task-3.md` |
| 4 Postgres concurrency tests | 67bf00e | `reviews/task-4.md` |
| 5 Web pure logic | 0351921 | `reviews/task-5.md` |
| 6 Hooks and invalidation | ec753d8 | `reviews/task-6.md` |
| 7 Schedule checkboxes | 33f0bec, fix 14ff742 | `reviews/task-7.md` |
| 8 Edit mode and dialog | bb64528, fix 57e2fd7 | `reviews/task-8.md` |

## Carry into Task 9

- `$V` in the brief is `apps/web/src/components/features/vehicles`. `npm ci` has been run.
- `EditScheduleDialog` takes `{ open, onOpenChange, schedule, categoryName, currentMileage? }`.
  Its form reads starting values only on mount, so the page must render it conditionally,
  as it does for `convertingSchedule`.
- `useDeleteMaintenanceSchedule(vehicleId)` already invalidates schedules, vehicles, and
  dashboards.
- Generate the brief with `tools/task-brief.sh`. Also give the implementer the plan's Global
  Constraints section; a copy is in `.superpowers/sdd/plan/global-constraints.md`.
- Commit trailers name the model that wrote the commit, not the constraint's fixed text.
- Go commands add `/go.mod` hash lines to `go.work.sum`. Restore the file; do not commit it.
- Do not let a reviewer run tests while a gate is running. A Task 8 gate failed on a
  5-second timeout in `AddScheduleDialog.test.tsx` under that load. Alone, the test takes
  about 2 seconds both before and after Task 8. The rerun passed.

## Minor findings held for the final review

Backend:

- `maintenancerecord/resource.go:257`: an ordinary 422 schedule refusal is logged as an error.
- `maintenancerecord/resource.go:253`: no test asserts that `TraceID` is passed on.
- `maintenanceschedule/concurrency_postgres_test.go:216`: `assertOneCompletion` does not
  count mileage rows, although the losing request must roll its own back.
- `maintenanceschedule/concurrency_postgres_test.go:208`: if the second operation returns
  without blocking, the test reports only the lock timeout, not that operation's error.

Web:

- `lib/maintenanceDue.ts:210`: a never-completed one-time schedule that an API client
  deactivates and strips of its due point reads as "Completed one-time schedule."
- `lib/dateOnly.ts`, `localInputToRfc3339`: a five-digit year reaches the server as a
  `NaN` offset instead of giving a field error (`reviews/task-7.md` N1).
- Log dialog tests: no test for saving after an offline pause and reconnect (N2), for
  submitting with a disabled box (N3), or for cached schedules after a failed refetch (N4).
- Comments: `ConvertToRecurrenceDialog.tsx:73` still names `lists()`;
  `lib/maintenanceDue.ts:181` and `lib/schemas/maintenanceSchedule.ts:11-13` wrap badly.

## Before calling the branch done

Follow the plan's Completion Gate. Rerun the Postgres tests on the final commit, because
`tools/verify.sh` skips them, then run the flagless `tools/verify.sh`, then code review.

# task-035: Status after execution

All nine tasks and the plan's Completion Gate are done. What remains is integrating the
branch.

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
| 9 Delete dialog, card actions, page | f199b68, fix aee85fa | `reviews/task-9.md` |
| Final fix wave | 4a82e49, c641356 | `reviews/fix-wave.md` |

## Completion Gate, at c641356

- Postgres tests: 6 passed, 0 skipped.
- Flagless `tools/verify.sh`: exit 0, including 5 container builds and both cluster dry-runs.
- Whole-branch backend, frontend, and plan-adherence reviews: `audit.md`, 0 blocking.

## The AddScheduleDialog timeout

The Task 8 and Task 9 gates each failed once in `AddScheduleDialog.test.tsx`. It holds the
slowest test in the web suite, about 2 seconds in a full run, and other builds on the
machine pushed it past the 5-second default. The timed-out test then kept driving the
shared `screen` and failed the next test. The file now has a 15-second limit.

## Not checked

- Schedule card layout at 210 px, in a browser.
- `VehicleDetailPage` edit and delete wiring has no automated test; reviewers read it.

## Accepted minor findings

Reasons are in `audit.md`.

- A 422 schedule refusal is logged as an error (`maintenancerecord/resource.go:257`), and no
  test asserts that `TraceID` is passed on (`:253`).
- A race test reports only the lock timeout if the second operation returns without blocking
  (`maintenanceschedule/concurrency_postgres_test.go`, `race`).
- PATCH judges status against an odometer read before the lock, so stored status can be
  stale until the hourly recompute.
- A one-time schedule that an API client deactivates and strips of its due point reads as
  "Completed one-time schedule." (`lib/maintenanceDue.ts:210`).
- A five-digit year gives a poor error message; the server rejects it and writes nothing.
- Three log dialog paths have no component test: `reviews/task-7.md` N2, N3, N4.

## Found outside this task

- `VehicleRecordDrawer.tsx:56` fills the edit form with UTC time, and `:149` saves it as
  local time. Outside UTC, each edit shifts the record's time. This predates the branch.
- `maintenanceschedule/administrator.go:254`: `RecomputeTx` writes without the row lock, so
  it can briefly overwrite `next_due_*` after a completion. It corrects itself, and
  eligibility does not read those columns.

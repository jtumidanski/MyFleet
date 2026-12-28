# task-035: Handoff after Task 4

The backend (Tasks 1 to 4) is complete, reviewed, and passed `tools/verify.sh --quick`
per task. The web work (Tasks 5 to 9) has not started. The controller stopped here
because of the four-task limit in `docs/agent-dispatch.md`, not because of a problem.

**Resume:** `/clear`, then `/execute-task task-035-schedule-record-linking`. Start at
Task 5. The controller ledger is `.superpowers/sdd/plan/progress.md`. It is git-ignored
and holds the pre-flight table and every ruling. If it is gone, this file and `git log`
are enough.

| Task | Commit | Review |
|---|---|---|
| 1 Eligibility rule and cases | caa17b0 | `reviews/task-1.md` |
| 2 Shared advance, locked update | d54f7b1 | `reviews/task-2.md` |
| 3 Advance while creating a record | 2dc11cd | `reviews/task-3.md` |
| 4 Postgres concurrency tests | 67bf00e | `reviews/task-4.md` |

## Carry into the remaining tasks

- **Task 5 gets one extra item.** Add a shared case that pins rule order: zero mileage
  and a date before the last completion gives `needsMileage`. Add it to
  `advance_eligibility.json` with `due` `{}`. The Go test accepts more than 17 cases;
  rerun it after the change.
- Briefs use `$V` without defining it. It is `apps/web/src/components/features/vehicles`.
  Say so in every web dispatch.
- Generate briefs with `tools/task-brief.sh`. Also give implementers the plan's Global
  Constraints section; a copy is in `.superpowers/sdd/plan/global-constraints.md`.
- Commit trailers name the model that wrote the commit, not the constraint's fixed text.
- Start the next implementer only after the gate and the review have both returned.
- Go commands add `/go.mod` hash lines to `go.work.sum`. Restore the file; do not commit it.

## Minor findings held for the final review

- `maintenancerecord/resource.go:257`: an ordinary 422 schedule refusal is logged as an error.
- `maintenancerecord/resource.go:253`: no test asserts that `TraceID` is passed on.
- `maintenanceschedule/concurrency_postgres_test.go:216`: `assertOneCompletion` does not
  count mileage rows, although the losing request must roll its own back.
- `maintenanceschedule/concurrency_postgres_test.go:208`: if the second operation returns
  without blocking, the test reports only the lock timeout, not that operation's error.

## Before calling the branch done

Follow the plan's Completion Gate. Rerun the Postgres tests on the final commit, because
`tools/verify.sh` skips them, then run the flagless `tools/verify.sh`, then code review.

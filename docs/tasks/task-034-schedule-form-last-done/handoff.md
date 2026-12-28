# task-034 — Controller handoff after Task 4

Resume with `/execute-task task-034-schedule-form-last-done` in a fresh session.
The ledger, `.superpowers/sdd/plan/progress.md` (git-ignored, in this worktree),
is authoritative for status and rulings; per-task briefs and reports sit beside it.

**State.** Tasks 1-4 are implemented and reviewed with no open blocking findings
(`95d087e..34eb803`), and `tools/verify.sh --quick` passes at `34eb803`. The
flagless gate has not been run. Next: Task 5 (radio group, due-point preview), then 6, 7, 8. The
remaining work depends only on repository state.

**Lesson.** Task 4's gate failed because a changed message had a consumer in a
component test outside the brief's file list. After any label or message change,
run the whole web suite before committing. A sweep for the labels Tasks 6 and 7
change found no consumers outside the files their briefs already name.
`UpcomingScheduleStrip.tsx` also renders `ScheduleCard`, so it gains Task 7's
next-due line too.

**Carry into Task 6's dispatch and review**

- Number inputs turn empty or unparsable values into `undefined`, never `NaN`; a
  `NaN` in `recordMileages` errors at a nested path no `FormMessage` shows.
- Save is disabled while the lookup loads. Otherwise the user sees "Choose when
  this was last done" even after choosing.
- `useLatestMaintenanceRecord` can return cached data while disabled, and keeps
  data with `isError` after a failed refetch. Map in the brief's order.
- The c1-to-c2 late-response test is also the only guard against someone adding
  `placeholderData` to the hook.
- `dueFromLastDone` throws on malformed dates; go through `evaluateSchedule`.

**Deferred to the final fix wave** (details in `reviews/task-N.md`)

- Task 1 N1: make the tie-order test deterministic for `id desc`.
- Task 1 N2: an undecodable `categoryId` (`%zz`) lists everything instead of 422.
- Task 2 N1: stub `TZ` in the `describeDuePoint` tests; they fail at UTC+12 and above.
- Task 2 N2: reuse `formatMileage` from `packages/ui-components`.
- Task 2 N3: reuse the `Date.UTC` helper instead of `Date.parse`.
- Task 2 N4: test `now` exactly at UTC midnight of the due date.
- Task 4 N2: test the 1,200-month boundary, a non-whole record odometer, and the
  month limit in the convert dialog's schema.

**Housekeeping.** Go test and gate runs add lines to `go.work.sum`. Restore it;
never commit it.

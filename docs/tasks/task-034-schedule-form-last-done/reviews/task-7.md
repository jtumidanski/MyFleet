verdict: APPROVED

# Task 7 review: schedule card next-due line, convert dialog vocabulary

Range `5ccec31..2afd397` (one commit, 4 files). Brief: `.superpowers/sdd/plan/task-7-brief.md`.
Spec compliance: PASS. Code quality: PASS. Blocking: 0. Non-blocking: 0. Not evaluable: 0.

Paths below are relative to `apps/web/src/components/features/vehicles/`.

## Spec compliance

Implementation:

- `nextDueLine` is at `maintenance/ScheduleCard.tsx:52-65` and renders under the recurrence line in the same classes (`:128-134`).
- One-time and inactive schedules return null (`:54`). Each axis is filtered by `tracksTime` / `tracksMileage` (`:58`, `:61`). The zero date is excluded by prefix (`:58`) and mileage 0 by truthiness (`:61`).
- All three `toLocaleDateString()` calls now use `formatDateOnly(apiDateToDateOnly(...))`: `maintenance/ScheduleCard.tsx:33`, `:76` and `dialogs/ConvertToRecurrenceDialog.tsx:81`.
- The doc comment is updated (`maintenance/ScheduleCard.tsx:88`).
- The dialog label, options and placeholder are at `dialogs/ConvertToRecurrenceDialog.tsx:132-145`. Stored values are unchanged (`lib/schemas/maintenanceSchedule.ts:37-41`). Nothing else in the dialog changed.
- No search hit for "Recurrence Type", "Time-based", "Mileage-based" or "Hybrid (time" remains under `apps/web/src` or e2e.

Each requirement against a test, with the mutation that made it fail:

| Brief row | Test | Mutation | Result |
|---|---|---|---|
| active hybrid | `ScheduleCard.test.tsx` it.each "hybrid", exact textContent | line is new; RED in report | caught |
| active time, mileage ignored | it.each "time" (mileage 68538 supplied) | axis filter removed | fails |
| active mileage | it.each "mileage" (due date supplied) | axis filter removed | fails |
| hybrid, mileage 0 | it.each "hybrid with no due mileage" | `!== undefined` instead of truthiness | fails |
| time, no `nextDueDate` | negative it.each | axis filter removed | fails |
| time, zero date | negative it.each | zero-date guard removed | fails |
| active one-time | negative it.each | `oneTime` guard removed | fails |
| inactive repeating | negative it.each | `active` guard removed | fails |
| zone: one-time due date | "shows a one-time due date on its own day" | local-zone formatting | fails |
| zone: completion on card | "shows a completion date on its own day" | local-zone formatting | fails |
| zone: completion in dialog | "states the completion date on its own day west of UTC" | local-zone formatting | fails |
| dialog name and options | "asks what to track by, in the shared vocabulary" (exact ordered list) | old label; RED in report | caught |

The mutations ran on a temporary copy of `apps/web` outside the worktree, since removed. Baseline: 28/28 pass.

The implementer's RED run does not by itself show that the zone tests detect a zone shift: the old `toLocaleDateString()` output ("6/1/2026") fails those regexes in every zone. So the zone mutation used the same short-month format without `timeZone: 'UTC'`, and was repeated with the host forced to `TZ=UTC` (the host is EST). All three zone tests still failed, so `vi.stubEnv('TZ', ...)` does take effect. The tests are unstubbed in `afterEach` in both files.

## Code quality

- `recurrenceType as TrackBy` (`maintenance/ScheduleCard.tsx:55`): accepted. The API model types the field as `string` (`types/models/maintenanceSchedule.ts`), and the server rejects anything outside `validRecurrence` (`apps/fleet-service/internal/maintenanceschedule/builder.go`, `validate`). An unknown value would show both axes, which hides nothing. It is not `any`.
- No new conditional classes and no new negative call assertions, so the `cn()` and `expectNoCall` constraints are not engaged.
- Dates go through `lib/dateOnly` as YYYY-MM-DD.
- Server seam: `rest.go` omits `nextDueDate` when zero and `nextDueMileage` when 0 (`omitempty`), and the card handles both absences.
- `detail/UpcomingScheduleStrip.tsx:77` passes the whole schedule to the card and includes inactive rows. The card's own `active` guard keeps the line off those, so the line is correct there. The grid layout does not depend on card height in code.
- The "Choose what to track by" placeholder has no test. The form defaults to `'time'` (`dialogs/ConvertToRecurrenceDialog.tsx:58`), so it is not reachable through the UI; no finding.

## Observations (not findings against this unit)

- `maintenance/MaintenanceQueueView.tsx:64,103` still formats `nextDueDate` in local time, so it can show a day earlier than the card west of UTC. `design.md` section 12 already records this as found and not changed.
- `go.work.sum` shows as modified in the worktree. It is not in the reviewed range and this review ran no Go commands. It should be checked before the next commit.

## Not evaluable

None. The full suite, build and lint results come from the implementer's report and were not re-run.

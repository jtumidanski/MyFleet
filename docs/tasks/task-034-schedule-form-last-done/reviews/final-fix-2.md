# Review: final fix follow-up (a9bdde4..257d288)

Verdict: APPROVED

Brief: `.superpowers/sdd/plan/final-fix-2-brief.md`. Answers the blocking item in
`reviews/final-fix.md`.

`M` = `apps/web/src/components/features/vehicles/maintenance`.

## Items

| Item | State | Evidence |
|---|---|---|
| 1. Clear only when the lookup decides the selection | ADDRESSED | `M/MaintenanceScheduleForm.tsx:135-140`: `lookup.status === 'ready' && values.startChoice?.categoryId !== values.categoryId` gates `clearErrors('startChoice')`. Comment updated at `:132-134`. Dependencies `[lookupPreselects, clearErrors]` are complete, with no disable comment and no `setValue`. |
| 2. `formatMileage` in the start section | ADDRESSED | `M/ScheduleStartSection.tsx:2,41,107`. `packages/ui-components/src/formatters.ts:5-7` is en-US `Intl.NumberFormat` with default options plus ` mi`, so the en-US text matches the old `toLocaleString()` output. |

On item 1, the effect now depends on a boolean derived from the status rather
than on the status itself. It still runs when a status change makes the lookup
preselect, which is the only case where the brief wants a clear.

## Effect timing

The effect acts only when the boolean turns true.

| Transition | Result |
|---|---|
| error to loading to error | Boolean stays false. The error survives. |
| error or loading to ready, no choice for the category | Clears "Choose when this was last done". An option is now preselected (`maintenanceSchedule.ts:150-153`). |
| error to ready, user chose `today` | Boolean stays false. The no-odometer error survives. |
| ready with `today` preselected, then submit shows the no-odometer error | Boolean is already true, so the effect does not run again. The error survives. |
| category or kind change | Can turn the boolean true. Those handlers already clear `START_FIELDS`. |
| user picks an option | Turns the boolean false. No clear. |

Before a lookup is ready, an unmade choice can only produce the "Choose" error
(`maintenanceSchedule.ts:225-227`), so the clear on arrival cannot drop a
no-odometer error. A refetch of a ready query keeps its data and stays ready
(`MaintenanceScheduleForm.tsx:103-104`). No case found where a still-valid error
is cleared.

## Test honesty

- `keeps the choose-an-option error when a refetch fails again`: holds the second
  rejection open and waits for the loading state, so the old `[lookup.status]`
  effect runs on error to loading and clears the message before the final assert.
- `keeps the no-odometer error when a later lookup succeeds`: the old effect runs
  on error to ready and clears it. This also pins the "no choice" half of the new
  condition.
- The implementer report records both failing before the source change and 1185
  tests passing after. Tests were not re-run here.
- The existing `drops the choose-an-option error once a later lookup preselects
  one` covers the clearing path.

## Findings

Blocking: none. Non-blocking: none.

## Not evaluable

None. Test, build and lint results come from the implementer report; the full
gate runs separately.

## Out of scope

`git status` shows `go.work.sum` modified in the worktree. It is not part of the
commit, and this review ran no Go command.

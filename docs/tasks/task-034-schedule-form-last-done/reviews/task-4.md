# Task 4 review: schedule form schema and evaluation

Range: `dd90136..7fc3f27` (one commit). Verdict: APPROVED_WITH_FINDINGS. No blocking findings.

Paths below are under `apps/web/src/lib/`. `S` is `schemas/maintenanceSchedule.ts`, `T` is `schemas/maintenanceSchedule.test.ts`.

## Scope

Both files in the range, plus the contracts of `maintenanceDue.ts` and `dateOnly.ts`. Test evidence is taken from the implementer report (84 passed, build and lint clean); the tests were not re-run.

## Spec compliance

| Requirement | Result | Evidence |
|---|---|---|
| Exports and types as listed | PASS | `S:40-153`, resolver `S:324`, evaluate `S:332` |
| Old schema and type stay | PASS | `S:392-458`; old tests unchanged apart from the import line |
| Stored values stay `time`/`mileage`/`hybrid` | PASS | `S:34`, `S:40-44` |
| `resolveStartOption` table, all 10 rows | PASS | `S:156-173`; rows at `T` `describe('resolveStartOption')` |
| `visibleFields` is the only visibility rule | PASS | used by `pruneHidden` `S:201` and `superRefine` `S:246` |
| `start` true while loading, nothing beneath it | PASS | `S:189`, `S:185-194` |
| `pruneHidden` clears hidden fields, drops `startChoice`, reduces `recordMileages` | PASS | `S:209-222` |
| Typed values never discarded | PASS | `pruneHidden` builds a new object `S:204`; asserted in the `pruneHidden` test |
| Hidden values never block or reach payload | PASS | resolver prunes first `S:328`, evaluate `S:336` |
| Other record's hidden odometer does not block (D7) | PASS | `S:216-219`; `other: -5` case in `T` |
| Single-segment paths for `startChoice`, `recordMileages` | PASS for user-producible values | `S:240`, `S:255-304`; see finding 1 |
| Every validation message and path in the table | PASS | `S:247-318`; table test asserts the exact issue list |
| Whole-number and minimum rules on record odometer | PASS | `S:302-305` |
| Past due dates accepted; no blocking overdue or above-odometer rule | PASS | `S:311-317` has no comparison with `today` or `currentMileage` for due values |
| 999,999 months is a field error; limit commented; convert dialog gets it | PASS | `S:48-57`, `S:470` |
| Shared interval and enum messages; convert uses "Enter how many" | PASS | `S:46-66`, `S:230`, `S:481-494` |
| Evaluation: base plus interval for record/manual/today, as entered for firstDue/one-time | PASS | `S:348-359`, `S:364-386` |
| `evaluateSchedule` does not throw on user input | PASS | `addMonths` is only reached after the manual date passed `isValidDateOnly` and `<= today` (`S:278-285`) and months `<= 1200`; hidden junk is pruned |
| No `any` | PASS | none in the diff |
| Module doc comment | PASS | `S:1-18` |

## Test honesty

The new exports did not exist before the change, so the new tests could not pass without it. The two hidden-value tests use `-5` in `lastDoneMileage` / `intervalMiles`, which field-level checks reject, so they would fail if pruning were removed. The validation table asserts the whole issue list, so extra issues fail it.

## Non-blocking findings

1. `S:232` (`recordMileages: z.record(z.string(), z.number().optional())`): a `NaN` or `Infinity` entry is rejected by the base type with the nested path `recordMileages.<id>`, which would not reach the field's message. Confirmed with a zod probe. It is not reachable with the repo's number-input pattern (`value === '' ? undefined : valueAsNumber`), provided Task 6 uses it for this field. The brief prescribes this declaration.
2. `T`: three rules have no test. The 1,200 boundary (only 999999 is exercised), the whole-number rule on the record odometer (`S:302`, only `-1` is exercised), and the 1,200 limit on `convertToRecurrenceSchema`.
3. `S:259-261`: while the lookup is `loading` or `idle`, submit raises "Choose when this was last done" even if the user already chose an option for this category. Blocking the save is correct; the wording is something for Task 6 to handle, for example by disabling Save while loading.

## Notes

- A non-integer value in a top-level number field fails as `invalid_type`, so Zod skips `superRefine` and the other errors appear only after it is fixed. The save is still blocked.
- The inline `dueMileage` in the old schema (`S:402-406`) duplicates the new constant; it goes away with Task 6.
- `go.work.sum` shows as modified in the worktree. It is not part of the reviewed range and this review did not edit it.

## Not evaluable

None.

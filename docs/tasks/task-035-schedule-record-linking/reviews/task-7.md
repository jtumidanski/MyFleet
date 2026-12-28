# Task 7 review: schedule checkboxes in the log form

Range: a672521..33f0bec (6 files, all under apps/web). Verdict: CHANGES_REQUIRED.

Paths below are relative to apps/web/src; `$V` = components/features/vehicles.

## Blocking

### B1. Reselecting the current category discards the user's unchecked choice

`$V/maintenance/MaintenanceRecordForm.tsx:147-150` calls `setChoices({})` on every
combobox `onChange`. `$V/CategoryCombobox.tsx:104-108` (`handleSelect`) calls
`onChange` for any selected item, including the one already selected (the items at
lines 185-226 have no same-value guard).

Sequence: choose Oil Change, uncheck the schedule box, open the combobox, pick Oil
Change again. The box is checked again and the submit advances the schedule.

This contradicts FR-1.4 (a choice to turn a box off is kept while that schedule
remains shown) and design 5.3 (choices are cleared when the category *changes*).
The result is a server write the user had declined. Fix direction: clear only when
the new value differs from `field.value`, with a test that reselects the same
category. Found by reading the code; not executed.

## Questions asked

1. **Unavailable message before a category is chosen: supported.** Design 5.3's
   table qualifies only the loading row with "category chosen"; the row "Failed or
   offline, nothing cached" is unqualified. FR-1.6 ("the form says schedules won't
   be updated") is unqualified too. FR-1.1's "absent when nothing matches" concerns
   the checkboxes, and a match is unknowable without data.
   `ScheduleUpdateSection.tsx:25-30` matches. PASS.
2. **`localInputToRfc3339` input:** empty cannot reach it.
   `lib/schemas/maintenanceRecord.ts` has `performedAt: z.string().min(1)`, and
   `handleSubmit` runs it first. A format check does not exist. See N1.
3. **Display and submit: same computation.** Both go through `offersFor`
   (`MaintenanceRecordForm.tsx:111-121`): display with watched values (line 247),
   submit with `form.getValues()` (lines 123-126). Both use the same `choices` and
   `schedules`. An ineligible row gets `checked: false` whatever its choice
   (`lib/scheduleAdvance.ts`, `scheduleOffers`: `check.eligible && ...`), so a
   disabled box is never submitted. PASS. Test gap: N3.
4. **Offline test: honest about the paused query, not about the offline save.**
   Without the `isPaused` branch (`LogMaintenanceDialog.tsx:45`) the status would
   stay `loading`, the message would be absent and submit disabled, so the test
   does fail without it. The `networkMode: 'always'` override lets the save run
   while offline, which the app does not do. See N2.

## Requirement check

| Requirement | Result | Evidence |
|---|---|---|
| Checkbox primitive, forwardRef native, `cn()` | PASS | `components/ui/checkbox.tsx:5-19` |
| Section after mileage/cost, fieldset "Schedules", label, describedby, aria-live detail, mounted status region | PASS | `MaintenanceRecordForm.tsx:241-251`; `ScheduleUpdateSection.tsx:36-69` |
| `choices` state, cleared on category change | FAIL | B1 |
| No effect writes selections | PASS | no `useEffect` added |
| Third `onSubmit` argument | PASS | `MaintenanceRecordForm.tsx:51-55, 132` |
| Submit held while loading with a category | PASS | lines 128, 298 |
| Local default date | PASS | line 83 |
| Status derivation; maintenance kind only | PASS | `LogMaintenanceDialog.tsx:38-47, 96` |
| Offset `performedAt`; omit empty IDs | PASS | lines 58, 65 |
| Success and 422 toasts; dialog stays open; plain 422 otherwise | PASS | lines 67-79 |
| Refetch after refusal | PASS | `lib/hooks/api/maintenance.ts:244-249` (`onSettled`) |
| Record drawer unchanged, no section | PASS | drawer passes no `schedules` |

## Non-blocking

- **N1.** `lib/dateOnly.ts` `localInputToRfc3339` (called at
  `LogMaintenanceDialog.tsx:58`): a five-digit year is a legal `datetime-local`
  value. In node, `new Date('20266-10-26T10:00')` is invalid, so the helper returns
  `20266-10-26T10:00+NaN:NaN`. The old `toISOString()` threw locally; now the string
  goes to the server, which should refuse it, and the toast shows the server's
  message. Nothing is selected in that case (`isValidDateOnly` fails). A schema
  refinement would give a field error instead.
- **N2.** `LogMaintenanceDialog.test.tsx` (`setup`, and the offline case): with the
  default `networkMode` the save pauses and resumes on reconnect with the payload
  already built without IDs. A test that keeps the default, goes back online after
  submit, and asserts success with no `completeScheduleIds` would cover the real
  path.
- **N3.** No test submits while a box is disabled by ineligibility, including after
  the user had explicitly checked it. `MaintenanceRecordForm.test.tsx` "follows the
  mileage as it is edited" asserts the DOM state only. The code is correct today.
- **N4.** "Data present, even if a refetch failed" (design 5.3;
  `LogMaintenanceDialog.tsx:43-44`) has no test.

Commit trailer names Sonnet 5.6, per the controller decision; not a finding.

## Not evaluable

- Test, lint and build results: not run here because the verification gate was
  running concurrently. The RED/GREEN figures are the implementer's report.

## Fix round 1 re-review

Range: 33f0bec..14ff742 (2 files). Verdict: APPROVED_WITH_FINDINGS. Paths as above.

### B1: ADDRESSED

- `$V/maintenance/MaintenanceRecordForm.tsx:148` clears `choices` only when
  `value !== field.value`; `field.onChange(value)` still runs on the next line.
- `$V/maintenance/MaintenanceRecordForm.test.tsx:265-276` reselects Oil Change and
  asserts both the unchecked box and an empty third `onSubmit` argument. The
  implementer's RED run shows it failing without the guard.
- Switching away and back still restores the default: each switch has a differing
  value, so it clears. Covered by "restores the default after the category changes
  away and back" (same test file, lines 252-263).
- Ran `MaintenanceRecordForm.test.tsx` alone: 16 passed (16).

### New breakage

None found in the fix diff.

### Non-blocking

N1-N4 above are unchanged by this fix; nothing new.

`go.work.sum` shows as modified in the worktree. It is outside this range, which
touches two web files; it may come from the concurrently running gate
(unverified). Check it before the next commit.

### Not evaluable

- Full gate, lint and build: not run, as the gate was running concurrently.

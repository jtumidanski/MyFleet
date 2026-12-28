# Task 4 fix round 1: scoped re-review

Range: 7fc3f27..34eb803 (one commit, 34eb803). One file, one line changed.

## Finding: stale message in ConvertToRecurrenceDialog.test.tsx:119

ADDRESSED.

- `apps/web/src/components/features/vehicles/dialogs/ConvertToRecurrenceDialog.test.tsx:119` now expects `/enter how many months between services/i`.
- That matches `MISSING_INTERVAL_MONTHS` at `apps/web/src/lib/schemas/maintenanceSchedule.ts:67`, which `convertToRecurrenceSchema` (line 430) emits at line 444. The dialog uses that schema as its resolver.
- A grep of `apps/web/src` for the old "interval months is required" and "interval miles is required" strings found no remaining match.

## Does the test still prove no submit?

PASS.

- The test clicks submit with the default values (`recurrenceType: 'time'`, no months).
- Lines 118-120 wait for the validation message, so the submit attempt has run validation.
- Lines 122-125 call `expectNoCall` on `maintenanceScheduleService.patch`. It flushes microtasks and one macrotask before asserting (`apps/web/src/test/expectNoCall.ts`), so a mutation dispatched from a promise continuation would be seen.
- The fix did not touch the assertion on `patch`.

## New breakage in the fix diff

None. The change is a single regex literal in a test.

## Test evidence

Taken from the implementer report, not re-run: web suite 123 files / 1157 tests passed, lint exit 0, prettier clean on the file. The flagless `tools/verify.sh` is not evidenced by this report; it is a separate gate and outside this review.

## Out-of-scope observations

None.

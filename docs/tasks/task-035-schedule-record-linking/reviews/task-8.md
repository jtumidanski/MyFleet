# Task 8 review: edit mode and EditScheduleDialog

Range: 3690372..bb64528. Verdict: CHANGES_REQUIRED.

Paths below are under `apps/web/src/`; `$V` = `components/features/vehicles`.

## Blocking

### B1. A cleared number shows empty but the old value is saved

`$V/maintenance/MaintenanceScheduleForm.tsx:279`, `:303`, `:322` (with `:110`).

In edit mode: clear `Every (miles)` or `Next due odometer (miles)`, switch Track by to
Time, switch back to Whichever comes first, save. Both inputs are empty, the save
succeeds, and the submission carries the original 5000 and 67000. `Every (months)`
does the same through a Mileage round trip.

Probe output (temporary test in a scratch copy of `apps/web`, since removed):

```
after toggle   (both inputs "")
submitted [[{... "intervalMonths":6,"intervalMiles":5000,"dueDate":"2027-04-01","dueMileage":67000}]]
after save shown "" ""
```

Cause: on remount, `useController` registers the field with the default value, because
`_formValues` holds `undefined`. That writes the default back into the form store
without notifying the whole-form `useWatch`. The inputs render from the stale watch
(`values.*`), while `submit` reads `form.getValues()`.

This answers the report's untested concern: the cleared value does return silently,
and the displayed and submitted values do differ. The report's "should still agree"
is wrong. Before this change the input rendered `field.value`, so the mismatch comes
with the watch-based rendering. A fix needs a test that clears, round-trips Track by,
and asserts both what is shown and what is submitted.

Create mode is not affected by this path: its defaults are `undefined`.

## Non-blocking

### N1. `lastDoneMileage` has the snap-back defect the change fixed elsewhere

`$V/maintenance/ScheduleStartSection.tsx:176` (`value={field.value}`).

Choose `Enter it myself`, type 61000, pick another option, come back, clear. The input
still shows 61000 while the stored value is `undefined`; saving reports
`Enter the odometer when this was last done` under a filled field. Probe confirmed it
in edit mode. The line is unchanged by this unit, and create mode has it too. Nothing
wrong is saved. Fix it together with B1.

`recordMileages` (`:193`) is not exposed: the field value is an object, so clearing one
key does not trigger the fallback. `lastDoneDate` and `dueDate` clear to `''`, not
`undefined`, so they are not exposed either.

## Checks

### The snap-back diagnosis: PASS (diagnosis), FAIL (fix, see B1)

`useController` watches with `defaultValue` = the value at mount (react-hook-form
7.84.0, `dist/index.esm.mjs`, `useController`), and `useWatch` returns that default
when the stored value is `undefined`. In create mode the new rendering is correct, and
also fixes the case of typing, remounting, then clearing.

### toSchedulePatch against server PATCH: PASS

- `dueDate: null` is `Present && !Valid`, which clears the anchor
  (`apps/fleet-service/internal/maintenanceschedule/resource.go:199-205`). It is sent
  only when time is not tracked, where `NextDue` ignores the date (`recurrence.go`).
- Interval `0` is a non-nil `*int` and overwrites (`resource.go:187-192`). `validate`
  requires positive intervals only on tracked axes of a repeating schedule and requires
  zero on a one-time one, which the patch satisfies.
- `dueMileage: 0` clears (`resource.go:206-208`). The form's `positive()` rule keeps a
  tracked axis from sending 0.
- `oneTime`, `active` and last-completed values are not sent, so they are preserved.
- An unchanged day sends the original instant (`lib/schemas/maintenanceSchedule.ts`,
  `toSchedulePatch`), pinned by the whole-object `toEqual` and the dialog test.

### Brief requirements: PASS

- `resolveStartOption` edit rule, and `ctx.mode` passed at all calls: `visibleFields`,
  `superRefine`, `evaluateSchedule`, and the form's own call.
- Category and kind as text, `FormField` blocks kept behind the condition.
- Save disabled on a loading lookup only with no resolved option; create unchanged,
  because create resolves no option while loading.
- "Set the next due point", "Next due ..." labels and messages.
- Dialog passes `categories={[]}`, toasts, closes on success, stays open on failure.

### Existing create tests unedited: PASS

The test diffs remove no lines; they only add imports and new blocks.

### Test honesty: PASS

New tests depend on symbols and labels that did not exist before. `leaves a cleared
number empty` covers clearing without a remount only, which is why B1 slipped through.

### Commit trailer: PASS

Names the writing model, per the controller decision.

## Not evaluable

None. `verify.sh` was not run; it is a separate gate.

## Fix round 1 re-review

Range: bb64528..57e2fd7. Verdict: APPROVED_WITH_FINDINGS. Reviewed by reading only; no
tests, builds or lint were run (the gate was running concurrently).

### B1: ADDRESSED

- All three form inputs store `null` when cleared and render `field.value`
  (`$V/maintenance/MaintenanceScheduleForm.tsx:277-278`, `:301-302`, `:363-364`).
- `null` survives the remount. In `node_modules/react-hook-form/dist/index.esm.mjs`,
  `get` falls back to the default only for `undefined` (lines 106-110), and register
  passes the stored `null` on rather than the default (lines 2180-2186).
- The displayed value and `form.getValues()` in `submit` now agree.
- The round-trip test (`MaintenanceScheduleForm.test.tsx`, `keeps a cleared number
  empty across a round trip through %s`) covers all three fields and asserts what is
  shown, the errors, and that `onSubmit` is not called.

### N1: ADDRESSED

`OdometerField` emits `null` (`$V/maintenance/ScheduleStartSection.tsx:98`), so
`field.value` no longer falls back. The `cleared after a remount` test checks the empty
input, the error, and the replacement value (62000, giving `dueMileage` 67000).

### `null` reaching the schema, preview or submission: PASS

- `scheduleFormSchema` has two production callers, `maintenanceScheduleResolver` and
  `evaluateSchedule` (`lib/schemas/maintenanceSchedule.ts:315-324`). Both pass
  `pruneHidden` output.
- `pruneHidden` converts all of `intervalMonths`, `intervalMiles`, `lastDoneMileage`,
  `dueMileage` and the current record's `recordMileages` entry with `?? undefined`, and
  drops other record keys. It returns `ScheduleFields`, which has no `null`.
- The preview reads `evaluateSchedule`; `submit` sends its result; `toSchedulePatch`
  takes that `ScheduleSubmission`. `lastDone` reads the parsed data.
- The resolver cast is therefore accurate: the wrapper prunes before the cast
  resolver is called.

### Readers of the empty value: PASS

The readers of raw form values are `visibleFields` (reads no numbers), `pruneHidden`,
the inputs (`?? ''`), and `OdometerField`'s warning (`value != null`,
`ScheduleStartSection.tsx:86`). Every `onChange` on these fields maps `undefined` to
`null`. The maintenance form and edit dialog have no `setValue`, `reset`, `resetField`
or `unregister` that could reintroduce `undefined`.

### Existing tests unedited: PASS

Both test diffs are additions only.

### New breakage

None found.

### Non-blocking

- `lib/schemas/maintenanceSchedule.ts:11-13`: the edited module comment has a ragged
  line wrap. Cosmetic.

### Not evaluable

None. The report's RED/GREEN output was not re-run; `verify.sh` is a separate gate.

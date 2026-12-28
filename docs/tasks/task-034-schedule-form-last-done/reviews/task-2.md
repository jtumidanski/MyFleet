# Task 2 review: calendar-date and due-point modules

Range: `2387877..7221d5f` (4 new files in `apps/web/src/lib/`, 427 lines). Scope matches the brief.

Verdict: APPROVED_WITH_FINDINGS. Spec compliance passes. No blocking findings.

## Binding constraints

| Constraint | Result | Evidence |
|---|---|---|
| `YYYY-MM-DD` strings, UTC arithmetic, overflow normalizes | PASS (see N3 on `Date.parse`) | `dateOnly.ts:9-12`, `dateOnly.ts:42-45` |
| Mileage overdue is `current > due` | PASS | `maintenanceDue.ts:75`, matches `recurrence.go` `DueState` and `DueBreaches` (`currentMileage > nm`) |
| Time overdue is `now` after UTC midnight of the due date | PASS | `maintenanceDue.ts:55-57`, matches `today.After(nd)`; the floor with a minimum of 1 matches `wholeDays` and `days < 1` |
| No `any`; no React or form schema imports | PASS | the only import is `maintenanceDue.ts:5` (`./dateOnly`); `dateOnly.ts` has none |
| Five month vectors equal the Go ones, each file naming the other | PASS | `dateOnly.test.ts:19-28` against `recurrence_test.go:371-375`; comments at `dateOnly.test.ts:19-21` and `recurrence_test.go:360-361` |

## Brief requirements

- Exports and signatures: all six `dateOnly` functions and all `maintenanceDue` types and functions are present with the stated shapes. `label` defaults to `Next due` (`maintenanceDue.ts:88`).
- `recordInstantToDateOnly` uses the UTC day only at exact UTC midnight, with the reason in a comment (`dateOnly.ts:48-55`).
- `formatDateOnly` options are as specified (`dateOnly.ts:58-63`).
- Days ahead count from `todayDateOnly(now)` (`maintenanceDue.ts:59`). It cannot go negative: with offsets up to +14h, the local day cannot pass the due date while `now <= due`.
- `dueFromLastDone` tests `undefined`, so an odometer of 0 is kept (`maintenanceDue.ts:42-48`).
- Test tables: every `dateOnly` and `maintenanceDue` case in the brief is present. All `describeDuePoint` strings are asserted whole; "Zero days" and "Label Due" are separate tests.
- Test honesty: the Auckland and Los Angeles overdue cases would fail against a local-midnight implementation. The `todayDateOnly` zone pair gives different results, so the TZ stub takes effect.
- The extra doc comments on `DueAssessment.days` and `miles` state the non-negative-distance choice, which the code follows.

## Non-blocking findings

**N1. `describeDuePoint` tests depend on the host zone and locale.** `maintenanceDue.test.ts:104-143` and `151-156` do not stub `TZ`. I ran both test files with `TZ=Pacific/Auckland`: 3 failed, 52 passed. For example, `both` expected "182 days" and received "181 days". The cause is that 12:00Z is already the next local day at UTC+12 and above. With `LANG=LC_ALL=de_DE.UTF-8`, 12 tests fail ("28. Juni 2027", "68.538 mi"). Both pass in the implementer's environment. Fix: stub `TZ` for the `describeDuePoint` block. The locale dependence follows from the brief's `undefined` locale and fixed strings.

**N2. `formatMiles` duplicates a shared formatter.** `maintenanceDue.ts:83-85` repeats `formatMileage` in `packages/ui-components/src/formatters.ts:5-7`, which `VehicleCard.tsx` and `VehicleRecordsTable.tsx` already use. They differ in locale: the shared one is fixed to `en-US`, the new one follows the browser. The same miles can therefore render differently on two screens. CLAUDE.md asks to check shared packages first.

**N3. `Date.parse` instead of `Date.UTC`.** `maintenanceDue.ts:55,59` parse date-only strings with `Date.parse`. ECMAScript reads these as UTC, so behavior is correct, but it departs from the wording "arithmetic uses `Date.UTC` only" and repeats `toUtcMillis` and `MS_PER_DAY` from `dateOnly.ts:7,9`.

**N4. The exact-midnight boundary is untested.** No case has `now` equal to UTC midnight of the due date. Changing `elapsed > 0` to `>= 0` at `maintenanceDue.ts:56` would, by reading the cases, leave all tests passing. The server treats equality as not overdue.

**N5. Note for the form tasks.** `addMonths` (`dateOnly.ts:42-45`) throws `RangeError` on an empty or malformed date or a `NaN` month count, and returns a malformed string past year 9999. `dueFromLastDone` guards only `undefined`, as the brief specifies, so callers must pass validated values. The implementer report raises the date half of this.

## Not evaluable

1. Whether the API really sends schedule date fields as UTC midnight (`apiDateToDateOnly`, `dateOnly.ts:47`). No consumer or serializer is part of this range; the claim rests on the design document.

## Worktree observation

`go.work.sum` showed as modified (3 added lines) during this review. It is not part of the reviewed range and I ran no Go commands. Check it before the next `git add`.

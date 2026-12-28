# Task 5 review: web pure logic (9bc221c..0351921)

Verdict: APPROVED_WITH_FINDINGS. No blocking findings.

Paths: `lib` = `apps/web/src/lib`, `ms` = `apps/fleet-service/internal/maintenanceschedule`.

## Brief compliance

| Requirement | Result | Evidence |
|---|---|---|
| `toLocalInputValue`, `localInputToRfc3339` | PASS | `lib/dateOnly.ts:68-86`. The offset comes from `getTimezoneOffset()`, the typed text is kept, and existing seconds are kept. |
| `currentDueInstant`: time axis only, keeps time of day | PASS | `lib/maintenanceDue.ts:136-144`. Anchor first, none for one-time, mirrors `ms/recurrence.go` `NextDue`. |
| `currentDuePoint`: tracked axes, missing reading counts as 0 | PASS | `lib/maintenanceDue.ts:150-174`. `ms/rest.go` omits a zero `lastCompletedMileage` and a zero `lastCompletedDate`, which `completed` handles. |
| `recurrenceLine` moved unchanged | PASS | Body matches the block removed from `ScheduleCard.tsx`; only its comment changed. |
| `recurrenceSentence` | PASS | `lib/maintenanceDue.ts:204-212`. See below. |
| Types and signatures | PASS | `lib/scheduleAdvance.ts:19-48` matches the Interfaces block. `createdAt?` matches `ms/rest.go` `json:"createdAt,omitempty"`. |
| `checkAdvance` order: needsMileage, needsDate, beforeLastCompleted, movesDueEarlier | PASS | `lib/scheduleAdvance.ts:60-88`, against `ms/eligibility.go` `CheckAdvance`. Days are compared, equal is allowed, one-time skips the regression check, and `due` is `{}` where the brief says. |
| `matchingSchedules` | PASS | `lib/scheduleAdvance.ts:91-97`. |
| Offer defaults, kept choices, one-time default by local creation day | PASS | `lib/scheduleAdvance.ts:141-173`. An ineligible row is unchecked whatever its choice. |
| Detail text table | PASS | `lib/scheduleAdvance.ts:100-139`. Each row is asserted exactly in `lib/scheduleAdvance.test.ts`. |
| No React or form imports in the three libs | PASS | Import blocks of all three files. |
| Tests listed in Step 1 | PASS | Present in the three test files. |

## Client and server parity

- Never completed with no anchor: the client's current point is `{}`, while the server computes one from zero values. The server's zero-date plus interval is always before any eligible service date plus interval, and `miles + interval` exceeds `interval` when `miles > 0`. Outcomes match.
- Month overflow: `addMonths` normalizes, as `AddDate` does.
- The added shared case (zero mileage and before last completion) matches the server order: `NeedsMileage` returns first. The Go test skips the due check when `due` is `{}`.

## "Completed one-time schedule." (question from the report)

The condition `oneTime && !active && !dueDate && !dueMileage` is correct for both server paths.

- Completion: `ms/administrator.go` `advanceLocked` writes `due_date = nil`, `due_mileage = 0`, `active = false`. The sentence applies.
- Deactivation by `PATCH {active:false}`: `ms/resource.go` keeps the due point, so the row shows its due text. This is pinned by the third `recurrenceSentence` case.

The design does not define this string. The brief does, and it satisfies Review Focus 5 (no "Time." for a completed one-time schedule). Design 6.2 shows only the repeating form of the delete text, which the function also produces.

## Test honesty

The new tests call exports that did not exist before this range, and the report records 22 failures before implementation. The one-time default case uses `createdAt` `02:00Z`, so it distinguishes the local creation day from the UTC day.

Re-run for this review: the three lib test files and `ScheduleCard.test.tsx`, 4 files and 137 tests passed. This covers the state after the report's last comment-only edit. Go tests, build and lint were not re-run.

## Non-blocking

1. `apps/web/src/lib/maintenanceDue.ts:210`: a `PATCH` that sends `active:false`, `dueDate:null` and `dueMileage:0` together on a never-completed one-time schedule passes `ms/builder.go` `validate`, and the sentence would call that row completed. No web code in `apps/web/src` sends `active:false`, so this is reachable only by a direct API call. Requiring `lastCompletedDate` would close it, but is not needed for this task.
2. `apps/web/src/lib/maintenanceDue.ts:181`: the reworded `recurrenceLine` comment has one line much longer than the rest of the block.

## Not evaluable

None. `ScheduleSource` is declared here and consumed by a later task, as the brief specifies.

## Working tree note

After the test run, `git status` showed `go.work.sum` and `agent-ledger.tsv` modified. This review ran no Go command and edited neither file.

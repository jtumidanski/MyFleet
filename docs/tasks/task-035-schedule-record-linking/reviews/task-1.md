# Review: Task 1, eligibility rule and shared cases

Verdict: APPROVED_WITH_FINDINGS

Scope: `3938cb8..caa17b0` (one commit, three new files, 260 insertions), matching the brief. Contract checks read `recurrence.go`, `model.go` (`AsSchedule`), `rest.go` JSON tags and `AdvanceTx` in `administrator.go`.

Paths below are under `apps/fleet-service/internal/maintenanceschedule/`.

## Spec compliance

| Requirement | Result | Evidence |
|---|---|---|
| `ServicePoint{Date, Mileage}` | PASS | `eligibility.go:6-9` |
| `Ineligible` and four values as in design 4.3 | PASS | `eligibility.go:13-20` |
| `CheckAdvance(s, p) Ineligible` | PASS | `eligibility.go:27` |
| Rule 1: tracks mileage and `p.Mileage <= 0` | PASS | `eligibility.go:28-31`; applies to one-time too |
| Rule 2: before the UTC day of last completion | PASS | `eligibility.go:33-35` |
| Rule 3: repeating only, earlier on any axis, equal allowed | PASS | `eligibility.go:36-44`; `Before` and `<` are strict; untracked axes are zero on both sides (`recurrence.go:40-58`) |
| Both sides of every date comparison truncated to the UTC day | PASS | `eligibility.go:33`, `:41`, `:59-62` |
| `advancedTo` copies, sets last completed, clears anchors | PASS | `eligibility.go:50-56`; value receiver, and matches what `AdvanceTx` stores (`administrator.go:125`) |
| `NextDue`, `DueState` unchanged | PASS | diff stat shows only three new files |
| No new package, dependency or column | PASS | same |
| Test: decode, at least 17, one subtest each, reason, due when not empty | PASS | `eligibility_test.go:36-76` |
| Case `schedule` uses API attribute names, omits zeros, RFC 3339 dates | PASS | tags at `eligibility_test.go:16-23` match `rest.go:29-39`; `DisallowUnknownFields` at `:42` |
| Commit subject | PASS | `git log -1` |
| Commit trailer | DEVIATION | finding 1 |

## Case file against the brief table

All 17 compared on name, recurrence type, intervals, one-time flag, anchors, last completed date and mileage, service date and mileage, reason, and due date and mileage. All match. The order is the same as the table's.

| # | name | result |
|---|---|---|
| 1 | mileage: advances from a first-due anchor | match |
| 2 | mileage: equal due point is allowed | match |
| 3 | mileage: never completed, would move earlier | match |
| 4 | mileage: no reading | match |
| 5 | mileage: last completed at zero | match (zero mileage omitted) |
| 6 | mileage: before last completion | match |
| 7 | time: same day as a completion with a time of day | match |
| 8 | time: mileage is not needed | match |
| 9 | time: month-end overflow | match |
| 10 | time: overflow makes a later service due earlier | match |
| 11 | hybrid: advances both anchors | match |
| 12 | hybrid: mileage alone moves earlier | match |
| 13 | hybrid: one anchor, date moves earlier | match |
| 14 | hybrid: no reading | match |
| 15 | one-time mileage | match |
| 16 | one-time time without a reading | match |
| 17 | one-time hybrid without a reading | match |

## Test run

The committed tree was exported with `git archive caa17b0` into a temp directory and run there: `go test -count=1 -v ./internal/maintenanceschedule/ -run TestCheckAdvance`. All 17 subtests PASS, `ok ... 0.006s`. `gofmt -l internal/maintenanceschedule` printed nothing. `tools/verify.sh` was not run, as instructed.

## Test honesty

The test cannot compile without the change. By reading the cases against the code: case 7 fails if either completion-side truncation is removed (`eligibility.go:33` or the `currentDate` side of `:41`), case 2 fails if equality is rejected, cases 3, 12 and 13 cover each axis of rule 3, and cases 15 to 17 cover the one-time guard and rule 1. No mutation run was performed.

## Non-blocking findings

1. Commit `caa17b0` ends with `Co-Authored-By: Claude Sonnet 5.6`, while `global-constraints.md` requires `Claude Opus 5.6`. The implementer disclosed it. The controller decides which wins.
2. `testdata/advance_eligibility.json:1` does not pin two behaviors that the later web implementation must share. (a) Rule order: no case satisfies two rules at once (for example zero mileage and a service before the last completion), so a consumer with a different order passes. (b) Offset timestamps: every stored date is `Z`, so nothing fails if the `.UTC()` at `eligibility.go:60` is dropped, or if the client slices a non-UTC string. Both follow from the brief's table, which the file reproduces exactly. Adding cases is optional.

## Not evaluable

None within this unit. The web test that also reads the case file is Task 5 and does not exist yet.

## Worktree note

`go.work.sum` is modified and uncommitted (three added `/go.mod` hash lines), and `agent-ledger.tsv` is untracked. Neither is part of the reviewed commit. I did not establish what wrote `go.work.sum`; the implementer report says Go runs dirty it. I left it as found.

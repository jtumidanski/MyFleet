# Review: task-034 Task 1 (categoryId filter, tie order, month vectors)

Verdict: APPROVED_WITH_FINDINGS

Range: 95d087e..2387877 (one commit, five files under `apps/fleet-service/internal/`).
Brief: `.superpowers/sdd/plan/task-1-brief.md`. The diff matches the brief's file list.
Tests were not re-run. The test results are the implementer's report.

Paths below are relative to `apps/fleet-service/internal/`.

## Spec compliance

| Requirement | Result | Evidence |
|---|---|---|
| `categoryId` filter, applied after the `kind` block | PASS | `maintenancerecord/resource.go:108-117` |
| `Has`, so `?categoryId=` returns 422 | PASS | `resource.go:110-113`; test covers `not-a-uuid` and the empty value |
| `intersectCategory` table, non-nil empty slice on no match | PASS | `resource.go:50-55`; a nil `kindIDs` gives `[id]`, an empty one gives `[]string{}` |
| Three-state filter preserved down to the query | PASS | `resource.go:92-106` normalizes a resolved-nil set to empty; `processor.go:38-40` passes through; `provider.go` returns early on empty and adds `IN` only when non-nil |
| Order `performed_at desc, created_at desc, id desc` | PASS | `provider.go`, `ListByVehicle` |
| Route comment mentions `categoryId` | PASS | `resource.go:61-63`, `resource.go:72-73` |
| `stubCategories` configurable, `newRecordRouterWithCategories` added | PASS | `resource_test.go`; the zero value still returns nil |
| `TestIntersectCategory`, including non-nil checks | PASS | four rows match the brief; non-nil is asserted on all four |
| Nine `TestList_*` route tests | PASS | all nine present with the brief's requests and assertions |
| `TestListByVehicle_tiesAreStable` | PASS with finding N1 | `provider_test.go` |
| `TestNextDue_monthEndVectors` | PASS | five rows match the brief's table; comment names the web test |
| No entity, column, migration or index change | PASS | the diff stat has no such file |
| Schedule POST, `NextDue`, `DueState` unchanged | PASS | the only `maintenanceschedule` change is a test file |

## Correctness

- Authorization runs before the new parsing (`resource.go:80-83`), so another fleet gets 404 whatever the filter value.
- The parsed id is re-serialized with `id.String()`, so uppercase input matches stored lowercase ids.
- `github.com/google/uuid` is already a direct requirement (`apps/fleet-service/go.mod:8`).
- The provider and processor signatures are unchanged, so no caller is affected.
- Cross-service seam: the parameter is additive and optional. Its web consumer is Task 3.

## Test honesty

- The filter tests would fail without the handler change: they would get unfiltered rows or 200 in place of 422.
- `TestList_categoryOmittedReturnsAll` and `TestList_categoryOtherFleetIsRejected` pin existing behavior. The brief asks for both as guards.
- The month vectors pin existing behavior, as the brief states.

## Non-blocking findings

### N1. The tie test does not reliably pin the `id desc` key

`maintenancerecord/provider_test.go`, `TestListByVehicle_tiesAreStable` (starts near line 207).
The two tied records get random UUIDs, and the expected order is `max` then `min`.
If `id desc` were removed, the database would return the tied pair in an unspecified order,
in practice most likely insertion order. That order equals the expected one whenever
`older1 > older2`, so the test would pass about half the time. This is inferred from the
code; no mutation run was made. The `created_at` key is pinned: the newer record is
inserted last and must come first.

A deterministic version would force insertion order to disagree with `id desc`, for
example by inserting the pair and then checking or assigning ids so that the first
inserted is the smaller one. The test as written follows the brief.

### N2. An undecodable `categoryId` value still lists everything

`maintenancerecord/resource.go:110`. `req.URL.Query()` silently drops a pair that fails to
unescape, such as `?categoryId=%zz` or a value containing `;`. `Has` is then false and the
response is an unfiltered 200, not 422. The binding constraint (empty value is 422) is met,
and a normal client cannot produce this request. Closing it would need `url.ParseQuery`
with its error checked.

## Not evaluable

None. The month-vector comment refers to `apps/web/src/lib/dateOnly.test.ts`, which does not
exist yet. The plan creates it in Task 2, so the Task 2 review should check that it holds
the same five rows.

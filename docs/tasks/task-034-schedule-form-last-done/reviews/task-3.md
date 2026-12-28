# Task 3 review: latest-record lookup

Range: `7221d5f..dd90136` (one commit, `dd90136`, four files, all under `apps/web`).
Verdict: **APPROVED_WITH_FINDINGS** (0 blocking, 3 non-blocking, 1 not evaluable).

Paths below are relative to `apps/web/src` unless they start with `apps/` or `docs/`.

## Spec compliance

| Requirement | Result | Evidence |
|---|---|---|
| `listByVehicle` accepts `params.categoryId` | PASS | `services/api/MaintenanceRecordService.ts:36`, set at `:43`; `URLSearchParams` encodes it |
| `latest` key is `['maintenanceRecords','list','latest',{vehicleId,categoryId}]` | PASS | `lib/hooks/api/maintenance.ts:44-45`, built on `lists()` |
| Factory doc comment names `latest` and the `lists()` coverage | PASS | `lib/hooks/api/maintenance.ts:35-36` |
| Hook signature; `data` is the record or `null` | PASS | `maintenance.ts` `useLatestMaintenanceRecord`, `select: result.data[0] ?? null` |
| Requests page 1, size 1, no kind | PASS | `queryFn` calls `listByVehicle(vehicleId, undefined, {page: 1, pageSize: 1, categoryId})` |
| Another category's record is an error | PASS | `queryFn` throws before the value reaches the cache, so `select` never sees it; comment explains the older server |
| `staleTime` 60 s, `gcTime` 5 min | PASS | hook options |
| `enabled: options.enabled && !!vehicleId && !!categoryId` | PASS | hook options |
| No `placeholderData` | PASS | absent from the hook, and no global default in `components/providers/AppProviders.tsx:35-40` |
| No `any` | PASS | none in the diff; tests use `as never` casts |
| Negative call assertion uses `expectNoCall` | PASS | `lib/hooks/api/maintenance.test.tsx`, "makes no request while disabled" |
| Five hook tests and one service test from the brief | PASS | all present in the two test files |

## Contract checks

- Server parameter name and semantics: `apps/fleet-service/internal/maintenancerecord/resource.go`
  (commit `2387877`) reads `categoryId`, answers a validation error for an empty or
  non-UUID value, and filters on the canonical lowercase `id.String()`. The client
  omits an empty value.
- "Newest" means newest: `provider.go` orders by `performed_at desc, created_at desc, id desc`,
  so page 1 size 1 is the most recent record (FR-2.1).
- Invalidation: create, update, append document, remove document, delete and schedule
  completion in `lib/hooks/api/maintenance.ts` each invalidate `maintenanceRecordKeys.lists()`.
- Shared prefix: `latest` entries have a different cached shape from the infinite
  queries. A sweep of `apps/web/src` for `setQueriesData`, `getQueriesData` and
  `setQueryData` found only `lib/hooks/api/auth.ts:127`, and `maintenanceRecordKeys`
  has no use outside this file and tests. No shape collision.

## Test honesty

- Category-mismatch test: without the throw the query succeeds, so `isError` never holds.
- Disabled test: without the `enabled` guard the call is made and `expectNoCall` fails.
- Refetch test: `staleTime` is 60 s, so a second call happens only if invalidation reaches the key.
- Service test: fails without the `search.set('categoryId', ...)` line (the report records this in RED).
- The RED/GREEN, build and lint results are taken from the implementer report; not re-run.

## Non-blocking findings

1. `lib/hooks/api/maintenance.test.tsx` (`describe('useLatestMaintenanceRecord')`): no test
   changes `categoryId` on a mounted hook. Adding `placeholderData: keepPreviousData` to the
   hook would leave all six new tests green, so the no-carry-forward constraint (FR-2.6) is
   unguarded. A `rerender` test asserting `data === undefined` while the second category is
   pending would pin it. The brief did not ask for this test.
2. `lib/hooks/api/maintenance.ts` (`useLatestMaintenanceRecord`): `enabled: false` stops
   requests but does not hide a cached entry, so `data` can still be a record. Likewise a
   failed refetch after a success keeps the earlier (same-category) `data` with `isError`
   true. This is standard React Query behaviour and not a defect here, but the form task
   must gate on its own "repeating" state rather than on `data` being `undefined`.
3. `lib/hooks/api/maintenance.ts` (the `throw` in `queryFn`): the app default `retry: 1`
   (`components/providers/AppProviders.tsx:37`) retries the deterministic mismatch once
   before `isError` shows. The cost is one extra request and a short delay, only during a
   web-before-backend rollout.

## Not evaluable

1. How the form consumes `isError`, `data` and the disabled state (FR-2.3 to FR-2.6): no
   consumer exists in this range.

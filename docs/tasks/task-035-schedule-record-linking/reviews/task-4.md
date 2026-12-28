# Task 4 review: concurrency tests on Postgres

Verdict: APPROVED_WITH_FINDINGS
Range: `68f5a8d..67bf00e`

## Scope

One new file, `apps/fleet-service/internal/maintenanceschedule/concurrency_postgres_test.go`
(337 lines; `git diff --stat`). Read for contract: `administrator.go`, `completion.go`,
`completion_db.go`, `eligibility.go`, `processor.go`, `builder.go`, `mileage/administrator.go`,
`maintenancerecord/entity_postgres_test.go`, design 4.5, 4.6, 8. Paths below without a
directory are the new test file.

No container was started and `tools/verify.sh` was not run, as instructed. The Postgres
results are the implementer's recorded runs.

## Spec compliance

| Requirement | Result | Evidence |
|---|---|---|
| `newPostgresTestDB` skips without the DSN, resets the schema, runs the four migrations | PASS | `:33-65` |
| `gate`: first call signals `entered` then blocks | PASS | `:70-86`; emitter runs after the advance (`completion_db.go` `AdvanceForRecordTx`, `publishCompleted` follows `AdvanceMatchingTx`) |
| `waitForBlockedLock` polls `pg_locks`, fails after 5s | PASS | `:89-104` |
| Odometer 90000, lower service mileages, UUID ids | PASS | `:22`, `:129`, `:118-121`; mileages 61000, 62000, 62100 |
| `oneTimeCompletesOnce`: second is `ErrValidation`, one record, one event | PASS | `:237-251` |
| `repeatingNeverMovesBack`: plus last completed stays 62000 | PASS | `:253-276` |
| `logThenComplete`: Complete is `ErrValidation`, one record | PASS | `:278-304` |
| `patchKeepsCompletion`: update succeeds, row inactive, last-completed kept | PASS | `:306-337` |
| Recorded run, no SKIP | PASS | report "Passing run": `-v` output with PASS for all six tests in both packages, `-p 1` |
| Failing run without `FOR UPDATE`, then restored | PASS | report shows `repeatingNeverMovesBack` and `patchKeepsCompletion` FAIL; its line numbers 268, 272, 275, 328 match the committed file |
| Production code unchanged | PASS | stat lists only the test file |
| Commit subject | PASS | `test(fleet): cover concurrent schedule advances on Postgres`; trailer already ruled on |

## Overlap forcing

- The first operation reaches the emitter only after `AdvanceMatchingTx`, so it holds the
  schedule row (lock plus update) while gated (`:199-206`).
- It does not lock the vehicle row: `appendTx` updates only where
  `current_mileage <= reading` (`mileage/administrator.go` `appendTx`), which matches nothing
  at 90000. `CurrentTx` is a plain read. Complete takes the same path with 62100. The four
  entities declare no foreign keys that would take a row share lock.
- The second is started only after `entered` and released only after an ungranted lock
  appears (`:208-210`). With the vehicle row free, the schedule row is the only thing it can
  wait on. This holds by construction, not by assertion (finding 1).
- Repeating case: both services are eligible against the starting point; the no-lock run's
  `second log = <nil>` confirms it for the second one.

## Dependence on `FOR UPDATE`

- `repeatingNeverMovesBack` and `patchKeepsCompletion` depend on it.
- `oneTimeCompletesOnce` and `logThenComplete` do not. Without the clause the second reads
  `active = true`, then blocks on the UPDATE in `applyAdvance`, whose
  `WHERE id = ? AND active = ?` is re-checked after the first commits and matches no row
  (`Complete` goes through the same `advanceLocked`). This is sound: it is guarantee (2) in
  the `lockSchedule` comment. They cover the outcome, not the lock. A repeating schedule has
  no such backstop, which is why that test is the one that pins the clause.

## Hang and leak behaviour

PASS for the failure paths that can occur.

- Cleanups run LIFO: `gate.open(); wg.Wait()` (`:186-189`) runs before `sqlDB.Close` (`:47`).
- `gate.open` is `sync.OnceFunc`, so the normal release and the cleanup cannot double-close.
- Both `done` channels are buffered (`:191`), so no goroutine blocks on send after a `Fatal`.
- A `Fatal` from the `entered` select or from `waitForBlockedLock` releases the gate and
  joins both transactions before the next `DROP SCHEMA`.

## Findings (non-blocking)

1. `:94` `waitForBlockedLock` accepts any ungranted lock in the cluster. It does not show
   that the second operation is the waiter or that it waits on the schedule row. A later
   change to the seeding (odometer below a service mileage) would move the wait to the
   vehicle row, and the two one-time tests would still pass. Filtering `pg_stat_activity` on
   `wait_event_type = 'Lock'` and a query naming `maintenance_schedules` would assert it.
   The brief prescribed the current query, so this is not a deviation.
2. `:216-225` `assertOneCompletion` counts records and events but not
   `fleet.mileage_records`. Design 4.5 says the loser rolls back its mileage too. The brief
   does not ask for it here.
3. `:208-211` If the second operation returns without blocking, the test reports only "no
   transaction blocked on a lock within 5s" after 5s; `secondDone` is never read, so its
   error is lost. Selecting on it in the wait would report the cause.
4. `:186-189`, `:211` The join and the final receives are unbounded and no `lock_timeout` is
   set. An operation stuck on a lock that opening the gate does not release would hang until
   the `go test` timeout (10m by default). No such path was found for these four tests.

## Not evaluable

None. The recorded runs, including the `-count=10` repeat, were accepted as evidence and not
re-run, per the dispatch.

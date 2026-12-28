# task-035: Context

Companion to [plan.md](plan.md). Spec: [design.md](design.md); requirements: [prd.md](prd.md).

## Key files

| File | Role today | Change |
|---|---|---|
| `apps/fleet-service/internal/maintenancerecord/administrator.go` | `Insert` owns the create transaction | Optional callback at its end |
| `apps/fleet-service/internal/maintenancerecord/resource.go` | POST handler | Accepts `completeScheduleIds`; takes an advancer |
| `apps/fleet-service/internal/maintenanceschedule/administrator.go` | `AdvanceTx` locks and advances; `Update` is unlocked | Split into shared parts; `UpdateLocked` |
| `apps/fleet-service/internal/maintenanceschedule/completion_db.go` | Complete flow | Implements the advancer; shares event publication |
| `apps/fleet-service/internal/maintenanceschedule/recurrence.go` | `NextDue`, `DueState` | Unchanged |
| `apps/fleet-service/internal/mileage/administrator.go` | Ledger writes | `CurrentTx` |
| `apps/web/src/lib/maintenanceDue.ts`, `dateOnly.ts` | task-034 date and due-point logic | Current due point, recurrence text, local input helpers |
| `apps/web/src/lib/schemas/maintenanceSchedule.ts` | Schedule form rules | Edit mode and PATCH mapping |
| `apps/web/src/lib/hooks/api/maintenance.ts` | Queries and mutations | One shared invalidation helper |
| `apps/web/src/pages/VehicleDetailPage.tsx` | Single-dialog state | Edit and delete entries |

## Decisions carried from the design

- `maintenancerecord` declares the interface and `maintenanceschedule` implements it, so the import direction is unchanged.
- Eligibility is checked under the row lock, after the record is inserted. Rejection relies on rollback, which keeps the vehicle-then-schedule lock order.
- The service day is the day in the timestamp's own offset.
- Checkbox state stores only explicit choices; the selection is derived.
- An unchanged edit sends the original due instant, so the notification dedupe token does not change.
- PATCH has no version check. The last write wins.

## Decisions made while planning

- **IDs compare case-insensitively.** Postgres returns lowercase UUIDs, while the record model keeps the caller's casing.
- **A missing schedule in `AdvanceTx` becomes `server.ErrNotFound`.** The package's own `ErrNotFound` maps to 500, so Complete on a just-deleted schedule would otherwise be a server error.
- **`currentDuePoint` treats a completion without mileage as odometer 0**, matching `NextDue`. Without this, Edit would show an empty required field.
- **`recurrenceSentence` was added.** A completed one-time schedule has no due point, and `recurrenceLine` falls back to the bare word "time".
- **`movesDueEarlier` text names only the axes that move earlier.**
- **Edit mode has its own "Enter the next due…" messages**, matching its labels.
- **Schedule mutations invalidate `maintenanceScheduleKeys.all`**, which covers lists, queues, and details.
- **The Postgres tests are a separate task**, because they need a container and prove Tasks 2 and 3 together.

## Facts found while planning

- The SQLite fixture is `:memory:`. A query outside `tx` during a transaction opens a new, empty database. The current `get` helper uses `a.db`, so `UpdateLocked` cannot reuse it as written.
- Postgres tests in both maintenance packages drop the same schema, so run them with `-p 1`.
- A record below the vehicle's odometer does not lock the vehicle row. The concurrency tests depend on this to isolate the schedule lock.
- API times have one-second precision. Resending a due instant can drop fractions of a second, but `DueCycleToken` uses the same format, so the token is unchanged.
- After a failed submit, `usePendingAttachments` no longer deletes uploads on unmount, because `commit()` has already run. If the user then cancels, the media service's purge sweep is the documented fallback. This is existing behavior.
- The month-overflow rule can refuse a later service: with a one-month interval, January 31 gives March 3, but February 1 gives March 1. This follows FR-2.4, and a shared case pins it.
- `requiredFieldMarkers.test.ts` parses source text, so conditional `FormField`s must keep literal names.
- The worktree has no `node_modules`. Run `npm ci` before the first web task.
- `.claude/hooks/wait-loop-guard.sh` refuses commands containing a sleep loop. Task 4 waits on the container's log instead.

## Dependencies and order

- Backend: 1, 2, 3, 4, in order.
- Web: 5 needs Task 1's case file. 6 is independent. 7 needs 5 and 6. 8 needs 5. 9 needs 5, 6, and 8.
- No task needs `model: opus`. Tasks 3 and 7 are the largest and the likeliest to need a continuation.

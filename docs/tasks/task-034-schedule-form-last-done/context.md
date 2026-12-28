# task-034 — Context

Companion to [plan.md](plan.md). Spec: [design.md](design.md); requirements: [prd.md](prd.md).

## Key files

| File | Role today | Change |
|---|---|---|
| `apps/fleet-service/internal/maintenancerecord/resource.go` | List route, filters by `kind` | Adds `categoryId` |
| `apps/fleet-service/internal/maintenancerecord/provider.go` | `ListByVehicle`, ordered by `performed_at` only | Adds tie-breakers |
| `apps/fleet-service/internal/maintenanceschedule/recurrence.go` | `NextDue`, `DueState`, `DueBreaches` | Unchanged; the web code mirrors it |
| `apps/web/src/lib/schemas/maintenanceSchedule.ts` | Static schema with a `superRefine` | Context-driven prune, validate, evaluate |
| `apps/web/src/lib/hooks/api/maintenance.ts` | Record and schedule hooks | `useLatestMaintenanceRecord` |
| `apps/web/src/components/features/vehicles/maintenance/MaintenanceScheduleForm.tsx` | Effects write the first-due defaults | Rewritten without effects |
| `apps/web/src/components/features/vehicles/maintenance/ScheduleCard.tsx` | Interval line only | Next-due line; UTC dates |
| `apps/web/src/components/features/vehicles/dialogs/AddScheduleDialog.tsx` | Maps form values to the payload | Maps `ScheduleSubmission` |
| `apps/web/src/components/features/vehicles/dialogs/ConvertToRecurrenceDialog.tsx` | Own copy of the axis options | Shared "Track by" vocabulary; UTC date |
| `apps/web/src/pages/VehicleDetailPage.tsx` | Passes the derived `odometer` | Passes the stored `currentMileage` |

## Decisions carried from the design

- The client derives the due point and sends it through the existing create endpoint.
- Form state holds only user input. One evaluation feeds the preview, warning, and payload.
- A choice of starting point is stored with its category, so changing category needs no reset.
- The lookup key sits under `maintenanceRecordKeys.lists()`, so existing invalidation covers it.
- After a failed lookup nothing is preselected.
- A due date of today counts as overdue by one day, matching the server.

## Decisions made while planning

- The schema factory is `scheduleFormSchema(ctx)`, not `maintenanceScheduleSchema(ctx)`. The old constant stays until Task 6 so every task builds.
- `describeDuePoint` takes a third `label` argument for the one-time wording.
- The resolver reads its context from a ref written in an effect. The design rebuilt the resolver from current props each render, but the lookup depends on a value watched from the same form, so that is circular.
- **Added:** `intervalMonths` is limited to 1,200, in the convert dialog too. Longer intervals can produce dates past year 9999, which Go cannot encode as JSON.
- **Added:** a lookup paused because the browser is offline counts as failed. Otherwise it would load forever with submit disabled.
- **Added:** changing category, kind, axis, or option clears old start and due-field errors.

## Facts found while planning

- `vi.stubEnv('TZ', …)` changes `Date` behavior in this Vitest setup, and `vi.setSystemTime` works without fake timers. Both were checked with a throwaway test.
- Zod 4 still runs `superRefine` when a field fails a check such as `.positive()`, so both errors are reported together. This was checked in the same test.
- The worktree has no `node_modules`; Node resolves the main checkout's. Task 5's `npm install` creates a local one.
- `@radix-ui/react-radio-group` is at 1.5.8 on npm and supports React 19.
- `requiredFieldMarkers.test.ts` parses source text: it needs flat `FormField`s, literal `name` attributes, and exact `required={…}` expressions.
- ESLint bans bare `not.toHaveBeenCalled()` in tests; use `expectNoCall`.
- `VehicleDetailPage` has no test file, so the D6 one-line change is checked by review and type-checking only.
- `apps/fleet-service/docs/` does not exist, so there is no API document to update.

## Dependencies and order

- Task 1 is independent of the web tasks, but Task 3 needs it at runtime.
- Task 2 comes before 4, 5, 6, and 7. Task 6 needs 2 through 5. Task 7 needs 2 and 4.
- No task needs `model: opus`. Task 6 is the largest and the likeliest to need a continuation.
- task-035 will reuse `lib/dateOnly.ts` and `lib/maintenanceDue.ts`; keep both free of React and form imports.

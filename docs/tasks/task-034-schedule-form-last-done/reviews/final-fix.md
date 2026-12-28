# Review: final fix wave (ccabac1..0e58148)

Verdict: CHANGES_REQUIRED

Brief: `.superpowers/sdd/plan/final-fix-brief.md`. All items are implemented.
One side effect of F2 clears an error that is still valid.

Paths: `FS` = `apps/fleet-service/internal`, `WEB` = `apps/web/src`,
`M` = `WEB/components/features/vehicles/maintenance`.

## Items

| Item | State | Evidence |
|---|---|---|
| B1 | ADDRESSED | `WEB/lib/schemas/maintenanceSchedule.ts:81-103` (constant, `z.infer` type), `:211-212` (`superRefine` on the constant). Field set, validators and refinement body match the old ones line for line; only indentation and comment placement differ. |
| B2 | ADDRESSED | `M/ScheduleStartSection.tsx:174`. Matches `NotificationPreferences.tsx:60-65`, which has no disabled class of its own. |
| F1 | ADDRESSED | `FS/maintenancerecord/resource.go:91-95` (parse, 422), `:96` and `:120-121` (`kind`, `categoryId` from parsed values, `Has` kept). Parsing runs after the fleet check at `:83`. Test `resource_test.go:689`. |
| F2 | ADDRESSED as worded, with a defect | `M/MaintenanceScheduleForm.tsx:132-137`; test `MaintenanceScheduleForm.test.tsx:378-392`. See Blocking. |
| F3 | ADDRESSED | `WEB/components/ui/radio-group.tsx:19`. Recomputed from `index.css`: light 4.75:1, dark 7.80:1, both matching the report. Checked state still uses `border-primary`. |
| R1 | ADDRESSED | `WEB/lib/maintenanceDue.ts:5,90,101,110`; `formatMileage` at `packages/ui-components/src/formatters.ts:5-7`. |
| R2 | ADDRESSED | `WEB/lib/dateOnly.ts:7,10`; `maintenanceDue.ts:52,56`. |
| R3 | ADDRESSED | `maintenanceSchedule.ts:352,359`. |
| T1 | ADDRESSED | `FS/maintenancerecord/provider_test.go:211-224,237`. |
| T2 | ADDRESSED | `FS/maintenanceschedule/recurrence_test.go:386-406`; `DueSoonMiles` is 500 (`recurrence.go:23`). |
| T3 | ADDRESSED | `WEB/lib/maintenanceDue.test.ts:117-120`, unstubbed at `:13-15`. |
| T4 | ADDRESSED | `maintenanceDue.test.ts:91-97`. |
| T5 | ADDRESSED | `WEB/lib/schemas/maintenanceSchedule.test.ts:58-66,366,421-427,481-483`. |
| T6 | ADDRESSED | `M/MaintenanceScheduleForm.test.tsx:536-551`. |
| T7 | ADDRESSED | `MaintenanceScheduleForm.test.tsx:553-572`. |

## Blocking

### `M/MaintenanceScheduleForm.tsx:135-137`: error cleared while nothing is selected

The effect runs on every `lookup.status` change. In TanStack Query 5.101.4,
refetching a query that failed with no data resets it to `status: 'pending'`,
`error: null` (`node_modules/@tanstack/query-core/src/query.ts:648-653,719-728`).
`lookup.status` therefore goes `error` to `loading` (form lines 101-108), and the
effect clears "Choose when this was last done" before any result. If the refetch
fails too, the form returns to `error` with no option selected and no message.
Refetch on reconnect is on by default; `AppProviders.tsx:38` disables only
window focus.

The same effect also drops the "no odometer reading" error (schema `:233-236`)
when the user chose `today` during a failed lookup and a later lookup succeeds:
`today` stays chosen and stays invalid.

Impact is limited to the message. Submit is still refused and the next click
shows it again. The code follows the brief's wording ("when the lookup's status
changes"); the dispatch's condition that a still-valid error must survive is not
met, so the controller may choose to accept it.

Suggested direction: clear only when `lookup.status === 'ready'` and the stored
`startChoice?.categoryId` differs from the current category, and add a test where
the refetch rejects again and the message remains.

This comes from reading the query and form source; it was not run, because
source and test files were not to be changed.

## Non-blocking

1. `WEB/lib/maintenanceDue.ts:90`: the preview now formats miles as `en-US`,
   while `M/ScheduleStartSection.tsx:47` and `:136` in the same form use the
   browser locale. A non-US browser sees two styles. The brief mandated
   `formatMileage`.

## Test honesty

The mutation table in the implementer report is consistent with the test code
for F1, F2 and T1-T7. Mutations were not re-run here. The F2 test covers only the
success path, which is why the blocking case passes it.

## Breakage checks

- B1: no runtime change. `superRefine` returns a new schema, so the shared
  constant is not mutated between calls.
- F1: valid requests read the same values. An unparseable pair under any key
  (including a bare `;`) is now 422, which follows from the brief.
- R2: `toUtcMillis` and `Date.parse` differ only for years below 100; form dates
  are held to 1900 or later by `isValidDateOnly`.

## Not evaluable

None. Build, lint and test results are taken from the implementer report; the
full gate runs separately.

## Note

`git status` shows `go.work.sum` modified during this review. This review ran no
Go command; check it after the gate finishes.

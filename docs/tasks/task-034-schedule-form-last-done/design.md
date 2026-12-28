# Schedule Form: "Last Done" Entry — Design

Task: task-034-schedule-form-last-done
Inputs: `prd.md` (v1)
Status: Ready for planning

## 1. Summary

The form stops asking for a future due point and asks when the service was last
done. The answer, the latest matching record, and the vehicle's odometer go into
pure functions that derive the due point. The preview, the warning, and the
submitted payload all come from that one derivation, so they cannot disagree.

- **Backend:** one optional `categoryId` filter on the record list route.
- **Frontend:** two pure modules, one query hook, one new UI primitive, a rewritten
  form body, and one extra line on the schedule card.
- **Unchanged:** the create endpoint, `NextDue`, `DueState`, and the schema.

## 2. What the code does today

These facts shaped the design.

1. **`NextDue` prefers a stored due point over interval arithmetic**
   (`recurrence.go`). The derived value sent as `dueDate` / `dueMileage` is
   therefore used as-is until the first completion.
2. **Status is judged against `vehicle.CurrentMileage()`**
   (`maintenanceschedule/resource.go`, `builder.go`). The page passes the dialog a
   different number: `deriveOdometer(...)`, the mileage on the newest loaded record
   row. A maintenance record saved without mileage carries `0`, which passes that
   function's `typeof === 'number'` check, so the page's odometer can be `0`.
3. **`currentMileage` is `omitempty`.** The client cannot distinguish "0" from
   "never recorded".
4. **Schedule dates are calendar dates stored as UTC midnight.** Create and
   complete both send `new Date('YYYY-MM-DD').toISOString()`. The card renders them
   with local `toLocaleDateString()`, which is a day early west of UTC.
5. **Record dates are instants.** `MaintenanceRecordForm` uses `datetime-local`.
   Records created by completing a schedule are the exception: UTC midnight.
6. **The form clears intervals when switching to one-time**, because the schema
   rejects an interval there. That violates FR-1.5.
7. **`Provider.ListByVehicle` already implements the three-state category filter**:
   `nil` is no filter, empty is match nothing, populated is `IN`.
8. **React Hook Form reassigns `control._options` from props on each render**
   (checked in the installed 7.84.0), so a resolver built from current props is
   picked up without remounting.

## 3. Approaches considered

### 3.1 Where the due point is derived

| Approach | Tradeoff |
|---|---|
| **A. Client derives, existing create endpoint (chosen)** | No contract change, and the preview needs the arithmetic in the client anyway. Month math exists in two languages; shared test vectors contain that (§9). |
| B. Client sends last-done values, server derives | One implementation of the math, but changes the create contract, which the PRD excludes, and the preview still needs client math or a round trip. |
| C. Server preview endpoint | No duplicated math, but a request per keystroke and a new failure mode, for one addition per axis. |

### 3.2 How the form holds state

| Approach | Tradeoff |
|---|---|
| A. Effects write derived values into `dueDate` / `dueMileage` (today's pattern) | Needs "touched" refs, and races with the lookup. The source of the current complexity. |
| **B. Store only what the user entered; derive the rest during render (chosen)** | No synchronizing effects. Defaults, preview, and payload are functions of current inputs, so late data cannot overwrite anything. |
| C. A discriminated union per starting point | Strong types, but fights RHF's single `defaultValues`, as the current schema comment already records, and loses values on switching. |

### 3.3 How the latest record is found

| Approach | Tradeoff |
|---|---|
| **A. `categoryId` filter with page size 1 (chosen; specified by the PRD)** | Small, reuses the provider. |
| B. Search the records already loaded on the page | Misses anything beyond the loaded pages. |
| C. A dedicated `latest` endpoint | A second route for what a filter already expresses. |

## 4. Backend

### D1. `categoryId` filter

In `GET /vehicles/{id}/maintenance-records`, after authorization and the existing
`kind` resolution:

```go
if q := req.URL.Query(); q.Has("categoryId") {
    id, err := uuid.Parse(q.Get("categoryId"))
    if err != nil {
        server.WriteError(w, server.ErrValidation)
        return
    }
    categoryIDs = intersectCategory(categoryIDs, id.String())
}
```

`intersectCategory(kindIDs []string, id string) []string` is a small pure function:

| `kindIDs` | Result |
|---|---|
| `nil` (no kind filter) | `[id]` |
| contains `id` | `[id]` |
| otherwise, including empty | `[]string{}`, never `nil` |

- `Has` rather than a non-empty check: `?categoryId=` is malformed and returns 422
  instead of silently listing everything.
- `id.String()` canonicalizes case, so the comparison with stored IDs is exact.
- An unknown category, or another fleet's, returns an empty list. The query is
  already bound to an authorized vehicle, so no category lookup is needed.

### D2. Deterministic order for ties

`ListByVehicle` orders by `performed_at desc` alone. With page size 1, two records
on the same date could alternate between requests, changing the default odometer.
Append `created_at desc, id desc`. Order between distinct dates is unchanged; order
between ties was undefined before.

No index is added: the query is already narrowed by the `vehicle_id` index.

## 5. Frontend pure modules

### D3. `lib/dateOnly.ts`

Calendar dates are `YYYY-MM-DD` strings. Arithmetic uses `Date.UTC` only.

| Function | Behavior |
|---|---|
| `isValidDateOnly(s)` | Strict four-digit form, real calendar date, year 1900 or later. The year floor stops a half-typed year such as `0002` from producing a preview. |
| `todayDateOnly(now)` | The user's local calendar day. |
| `addMonths(date, n)` | `Date.UTC(y, m + n, d)`. Overflow normalizes exactly as Go's `AddDate` does: January 31 plus one month is March 3, or March 2 in a leap year. It must not clamp to month end. |
| `apiDateToDateOnly(iso)` | The UTC calendar day, for schedule dates. |
| `recordInstantToDateOnly(iso)` | UTC day if the instant is exactly UTC midnight, otherwise the local day. |
| `formatDateOnly(date)` | Localized, formatted with `timeZone: 'UTC'`. |

`recordInstantToDateOnly` needs the special case because of fact 5. Always using the
local day would shift every completion-created record back a day west of UTC; always
using the UTC day would shift evening entries forward. The remaining error is a
manual record saved at exactly UTC midnight, which can read as the adjacent day.

### D4. `lib/maintenanceDue.ts`

Independent of React and of the form's field names, so task-035 can reuse it.

```ts
type TrackBy = 'time' | 'mileage' | 'hybrid';
interface DuePoint { date?: string; mileage?: number }

tracksTime(t: TrackBy): boolean
tracksMileage(t: TrackBy): boolean

/** last done + interval, per tracked axis; null if any tracked input is missing */
dueFromLastDone(trackBy, lastDone: DuePoint, interval: { months?; miles? }): DuePoint | null

/** distance or overdue amount per axis present on the due point */
assessDuePoint(due: DuePoint, now: Date, currentMileage?: number): {
  overdue: boolean;
  time?: { overdue: boolean; days: number };
  mileage?: { overdue: boolean; miles: number };   // absent if odometer unknown
}

/** the sentence shown in the preview */
describeDuePoint(due, assessment): string
```

`assessDuePoint` uses the server's predicates so the warning always matches the
status the schedule is created with:

- **Mileage:** overdue when `currentMileage > due`. Equal is not overdue.
- **Time:** overdue when `now` is after UTC midnight of the due date, by
  `max(1, whole days elapsed)`, as in `DueBreaches`. A due date of today is
  therefore overdue by one day. That is existing server behavior, and a preview
  that said otherwise would be contradicted by the card.
- **Days ahead** count from the local calendar day to the due date. Zero reads as
  "today".

Copy:

| Case | Text |
|---|---|
| Mileage | Next due at 68,538 mi, 3,210 mi from now |
| Time | Next due Jun 28, 2027, 182 days from now |
| Both | Next due Jun 28, 2027 (182 days from now) or at 68,538 mi (3,210 mi from now), whichever comes first |
| Overdue | This will be overdue immediately, by 1,790 mi. *(followed by the due point)* |
| Overdue on both | This will be overdue immediately, by 12 days and 1,790 mi. |
| Odometer unknown | Next due at 68,538 mi |

One-time schedules use "Due" instead of "Next due".

## 6. Frontend data access

### D5. Service and hook

`MaintenanceRecordService.listByVehicle` accepts `categoryId` in its existing
`params` object. The hook:

```ts
maintenanceRecordKeys.latest({ vehicleId, categoryId })
  // -> [...lists(), 'latest', { vehicleId, categoryId }]

useLatestMaintenanceRecord(vehicleId, categoryId, { enabled })
  // page 1, size 1; select: result.data[0] ?? null
```

- The key sits under `lists()`, so every existing record mutation, including
  schedule completion, already invalidates it. No mutation changes.
- `'latest'` keeps the key distinct from the infinite queries, whose cached shape
  differs.
- Each category has its own cache entry, so a late response for a previous category
  lands in that category's entry. FR-2.6 holds without cancellation code.
- `staleTime` is 60 seconds, as for the sibling queries. The hook is enabled only
  for a repeating schedule with a category selected.

`AddScheduleDialog` does not render its form until categories load, so the hook is
called inside the form, which gains a `vehicleId` prop.

### D6. Use the odometer the server uses

`VehicleDetailPage` passes `vehicle.attributes.currentMileage` to
`AddScheduleDialog` instead of the derived `odometer`. Otherwise "3,210 mi from
now" could be shown for a schedule the server creates as overdue (fact 2). The
other dialogs keep their current value.

If the vehicle has no odometer (fact 3), it is treated as unknown:

- The preview states the due point without a distance or a mileage overdue claim.
- "Not sure, start from today" with mileage tracked fails with "This vehicle has no
  odometer reading. Log one first, or choose another option." Counting from zero
  would silently produce a wrong schedule for any used vehicle.

## 7. The form

### D7. Form state

Form values hold only user input:

| Field | Notes |
|---|---|
| `categoryId`, `kind`, `recurrenceType`, `intervalMonths`, `intervalMiles` | As today |
| `startChoice` | `{ categoryId, option } \| undefined`, where option is `record`, `manual`, `today`, or `firstDue` |
| `lastDoneDate`, `lastDoneMileage` | For `manual` |
| `recordMileages` | `Record<recordId, number>`, for a record with no mileage |
| `dueDate`, `dueMileage` | The absolute due point, shared by `firstDue` and one-time |

- **`startChoice` carries its category**, so a choice made for one category stops
  applying when the category changes, without a reset effect (FR-2.2). Switching
  back restores it.
- **`recordMileages` is keyed by record** because an odometer typed for the oil
  change record must not be applied to the tire record. A single field would have
  to either discard it (against FR-1.5) or misapply it (against FR-2.4).
- **`dueDate` / `dueMileage` are shared** because both uses mean the same thing.

The effective option is computed, not stored:

```
resolveStartOption(choice, categoryId, lookup):
  no category, or lookup loading                 -> undefined
  choice is for this category and is available   -> choice.option
  lookup failed                                  -> undefined
  record found                                   -> 'record'
  no record                                      -> 'today'
```

"Available" matters for `record`: if the record is deleted while the dialog is
open, the choice falls back to the default. After a failed lookup nothing is
preselected, since "today" would imply the vehicle has no history; the user must
pick. A failed background refetch that still has cached data counts as found.

### D8. Validation: prune, then validate

The schema module exports:

```ts
interface ScheduleFormContext {
  lookup: { status: 'idle' | 'loading' | 'error' | 'ready'; record: MaintenanceRecord | null };
  currentMileage?: number;
  today: string;
}

visibleFields(values, ctx)              // which fields apply right now
pruneHidden(values, ctx)                // hidden fields -> undefined
maintenanceScheduleSchema(ctx)          // validates pruned values
maintenanceScheduleResolver(ctx)        // zodResolver over pruned values
```

`visibleFields` is the single rule for rendering, required markers, and pruning.
Hidden values stay in form state but never reach the validator or the payload,
which removes the interval-clearing effect and both "touched" refs.

Pruning before validation matters: field-level checks such as "greater than 0" run
on every value present, so skipping only the "required" rules would still let a
hidden `-5` block submission with no visible error.

Rules:

- Last-done date: required, valid, not after `today`.
- Last-done odometer: required whole number, 0 or more. A typed 0 is a real answer
  for a new car; it is only a *record's* 0 that means "not recorded".
- Due date and due odometer: required; odometer above 0. Past dates are allowed
  (FR-3.4).
- Starting point: required ("Choose when this was last done").
- A record option with unrecorded mileage requires `recordMileages[record.id]`.

Messages use the new vocabulary: "Enter how many months between services", "Choose
what to track by", and so on.

### D9. One evaluation for preview and payload

```ts
evaluateSchedule(values, ctx): ScheduleSubmission | null
```

It prunes, runs `safeParse`, and on success resolves the due point: base plus
interval for `record`, `manual`, and `today`; as entered for `firstDue` and
one-time. The form calls it during render for the preview and in `handleSubmit` for
the payload.

The preview is therefore present exactly when the form would submit (FR-3.2), and
the submitted due point is the one shown. A missing category also hides the
preview, which is consistent with "once the inputs are complete".

`onSubmit` receives a `ScheduleSubmission` (`categoryId`, `recurrenceType`,
`oneTime`, intervals, `dueDate` as `YYYY-MM-DD`, `dueMileage`) in place of raw form
values. `AddScheduleDialog` keeps only the RFC3339 conversion and the mutation.

`now` is read once per render and once at submit, so a dialog left open past
midnight submits against the current day.

### D10. Layout

```
Category *                     [ Oil Change            v ]
Does this repeat? *            [ Repeats               v ]
Track by *                     [ Mileage               v ]
Every (miles) *                [ 5000                    ]

When was this last done? *
  (o) From your records
      Nov 3, 2026 at 63,538 mi
  ( ) Enter it myself
  ( ) Not sure, start from today
  ( ) Set the first due point myself

  [fields for the selected option, if any]

Next due at 68,538 mi, 3,210 mi from now
                                   [ Cancel ] [ Save Schedule ]
```

- The starting-point section appears once a category is chosen, because its options
  depend on the category.
- While the lookup loads, skeleton rows replace the options and submit is disabled.
- On failure, a line above the options reads "We couldn't load this vehicle's
  records. You can still choose an option below."
- Fields sit below the option list rather than inside an option. Tab order is
  natural, and `FormField`s stay flat, which `requiredFieldMarkers.test.ts` relies
  on. That test also needs a static `name`, which `recordMileages` as a single
  map-valued field satisfies.
- A last-done odometer above the current one shows a warning under the field, linked
  with `aria-describedby`: "This is above the vehicle's current odometer (65,328
  mi). Check it, or continue if the odometer is out of date."
- The section lives in its own `ScheduleStartSection.tsx` to keep the form readable.

### D11. Radio group primitive

Four options with secondary text, one of them conditional, are better compared in a
visible list than hidden in a select.

| Option | Tradeoff |
|---|---|
| **`@radix-ui/react-radio-group` as `ui/radio-group.tsx` (chosen)** | One small dependency, matching how every other primitive here is built. Works with `FormControl`'s slot, so `aria-required` and `aria-invalid` land on the group. |
| Native radio inputs | No dependency, but needs separate focus, theme, and form wiring. |
| Existing `Select` | No new code, but hides the record's details behind a click. |

The group needs `aria-labelledby` pointing at its label, because `htmlFor` does not
name a non-labelable element. Each option's secondary text is linked with
`aria-describedby`.

### D12. Preview component

`DuePointPreview.tsx` renders `describeDuePoint` in a container that is always
mounted with `role="status"` and `aria-atomic="true"`; only its content changes, so
screen readers announce updates. The warning uses the existing warning tokens plus
an icon and the word "overdue" (FR-3.6). It stays a polite status rather than an
alert, because it updates while the user types.

## 8. Labels, dialog, and card

### D13. Shared vocabulary

"Track by" and its three options are defined once, as `TRACK_BY_LABEL` and
`TRACK_BY_OPTIONS` beside the schema, and used by both the form and
`ConvertToRecurrenceDialog`. That dialog otherwise keeps its behavior, apart from
the date fix below.

### D14. Schedule card

An active repeating card gains a line under the recurrence line:

> Next due Jun 28, 2027 · at 68,538 miles

Each part requires its axis to be tracked and its value to be present and non-zero.
With no parts, the line is omitted.

The card's existing due and completion dates, and the completion date in
`ConvertToRecurrenceDialog`, switch to `formatDateOnly(apiDateToDateOnly(...))`.
Without this, west of UTC, a one-time preview would say January 15 and the saved
card January 14. The content is otherwise unchanged.

## 9. Testing

**Go**

- `intersectCategory`: the three rows in D1.
- Route: omitted; match, newest first, with correct `meta`; no match gives 200 and
  an empty list; malformed and empty values give 422; combined with `kind` both
  ways; a match older than the first page found with size 1; another fleet's vehicle
  still rejected. `stubCategories` must become configurable, and fixtures need real
  UUIDs.
- Provider: tie order is stable.
- `TestNextDue`: month-end vectors, listed below.

**Shared month vectors**, asserted in both `recurrence_test.go` and
`dateOnly.test.ts`, each file naming the other in a comment:

| Start | Months | Result |
|---|---|---|
| 2027-01-31 | 1 | 2027-03-03 |
| 2028-01-31 | 1 | 2028-03-02 |
| 2026-08-31 | 6 | 2027-03-03 |
| 2028-02-29 | 12 | 2029-03-01 |
| 2026-12-15 | 1 | 2027-01-15 |

**Web, pure functions:** due derivation per axis; mileage equality; due today;
unknown odometer; both record-date cases; date functions under a zone west and a
zone east of UTC; `resolveStartOption`; pruning with invalid hidden values.

**Web, components**

- The reported incident: record at 63,538, odometer 65,328, interval 5,000. Preview
  shows 68,538 and 3,210; payload has `dueMileage: 68538`.
- First due set to 63,538 warns by 1,790 mi and still saves.
- Every starting point with every "Track by" value.
- Record without mileage; no record; failed lookup; no odometer on the vehicle.
- A late response for the previous category changes nothing, using deferred promises.
- Values survive switching kind, axis, option, and category.
- One-time preview and warning.
- Card lines, including absent, zero, one-time, and inactive.
- Creating a record invalidates the latest-record query.

Existing tests that query "Recurrence Type", "Schedule Type", or the old option
names are updated. Tests of first-due defaulting are replaced, since that behavior
is gone. `requiredFieldMarkers.test.ts` gets the new fields and the new file.

**Gate:** flagless `tools/verify.sh` exits 0.

## 10. Change map

| File | Change |
|---|---|
| `apps/fleet-service/internal/maintenancerecord/resource.go` | D1 |
| `apps/fleet-service/internal/maintenancerecord/provider.go` | D2 |
| `apps/fleet-service/internal/maintenanceschedule/recurrence_test.go` | Month vectors only |
| `apps/web/src/lib/dateOnly.ts`, `lib/maintenanceDue.ts` (new) | D3, D4 |
| `apps/web/src/services/api/MaintenanceRecordService.ts` | `categoryId` param |
| `apps/web/src/lib/hooks/api/maintenance.ts` | D5 |
| `apps/web/src/lib/schemas/maintenanceSchedule.ts` | D7–D9, D13 |
| `apps/web/src/components/ui/radio-group.tsx` (new), `apps/web/package.json`, lockfile | D11 |
| `.../vehicles/maintenance/MaintenanceScheduleForm.tsx` | D7–D10 |
| `.../vehicles/maintenance/ScheduleStartSection.tsx`, `DuePointPreview.tsx` (new) | D10, D12 |
| `.../vehicles/maintenance/ScheduleCard.tsx` | D14 |
| `.../vehicles/dialogs/AddScheduleDialog.tsx`, `ConvertToRecurrenceDialog.tsx` | D9, D13, D14 |
| `apps/web/src/pages/VehicleDetailPage.tsx` | D6 |

The filter is additive, so the backend can ship first. If the web ships first, an
older server ignores `categoryId` and returns the vehicle's newest record of any
category. The hook guards against that by treating a returned record whose
`categoryId` differs from the request as an error, not as a match.

## 11. Calls made here, for the reviewer

1. The dialog uses the vehicle's stored odometer, not the page's derived one (D6).
2. A vehicle with no odometer cannot use "start from today" for mileage (D6).
3. A failed lookup preselects nothing (D7).
4. A due date of today previews as overdue by one day, matching the server (D4).
5. An empty `categoryId=` is a 422, not "no filter" (D1).
6. Record ties get a deterministic order (D2).
7. One new dependency, `@radix-ui/react-radio-group` (D11).
8. Existing dates on the card and the convert dialog are corrected to UTC calendar
   days (D14).

## 12. Found but not changed

- `deriveOdometer` can return 0 when the newest row is a record without mileage. It
  still feeds the vehicle page header and the other log dialogs.
- The dashboard widgets and `MaintenanceQueueView` render `nextDueDate` with local
  dates, so west of UTC they show a day earlier than the card will.
- `MaintenanceRecordForm` prefills its local date-time input with a UTC time, so a
  record logged in the evening west of UTC defaults to the next day. "From your
  records" shows whatever date was saved.

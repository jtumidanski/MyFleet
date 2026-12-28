# Schedule Form: "Last Done" Entry — Product Requirements Document

Version: v1
Status: Draft
Created: 2026-12-28
---

## 1. Overview

Creating a repeating maintenance schedule requires a "First due date" and/or
"First due odometer (miles)"
(`apps/web/src/components/features/vehicles/maintenance/MaintenanceScheduleForm.tsx`).
That asks the user to compute a future due point. What the user actually knows is
when the service was last done.

This caused a real error. A user logged an oil change at 63,538 miles, then
created a 5,000-mile oil change schedule whose first-due odometer was saved as
63,538. With the vehicle at 65,328 the schedule was reported overdue by 1,790
miles; it should have been due at 68,538. Nothing in the form explained the field,
previewed the outcome, or warned that the due point had already passed. The
schedule card then showed only "every 5,000 miles", hiding the bad value.

This task makes the form ask for the last service, prefilled from the vehicle's
records, and derive the first due point from it. It also previews the result,
warns when the schedule would start overdue, uses plainer labels, and shows the
next due point on the schedule card. The recurrence math and the create endpoint
are unchanged.

## 2. Goals

Primary goals:

- Let a user create a correct repeating schedule without doing any arithmetic.
- Use the service history already in MyFleet instead of asking for it again.
- Make the consequence of the entered values visible before saving.
- Make a wrong due point visible on the schedule card after saving.

Non-goals:

- Changing `NextDue`, `DueState`, thresholds, or any recurrence semantics.
- Persisting the "last done" values on the schedule. They are form inputs only;
  `lastCompletedDate` / `lastCompletedMileage` remain owned by the completion flow.
- Changing the one-time flow beyond labels, preview, and warning.
- Editing or deleting schedules, or advancing a schedule when a record is logged
  (both are task-035).
- Correcting existing schedules.

## 3. User Stories

- As a vehicle owner who has logged an oil change, I want the schedule form to
  find it and count from it, so that my next oil change is due at the right mileage.
- As an owner with no logged history, I want to type when a service was last done,
  so that I don't have to calculate the next one.
- As an owner who doesn't know when a service was last done, I want to start
  counting from today.
- As an owner of a new vehicle, I want to set the first due point myself, so that
  a 1,000-mile first service followed by 5,000-mile intervals is possible.
- As any user, I want to see when the service will be due before I save.

## 4. Functional Requirements

### FR-1 Starting point (repeating schedules only)

- **FR-1.1** The form replaces the always-visible first-due fields with a required
  single choice, "When was this last done?":

  | Option | Shown when | First due point |
  |---|---|---|
  | From your records | A matching record exists (FR-2) | record + interval |
  | Enter it myself | Always | entered values + interval |
  | Not sure, start from today | Always | today / current odometer + interval |
  | Set the first due point myself | Always | entered values, used as-is |

- **FR-1.2** Fields shown under an option cover only the tracked axes: date for
  time, odometer for mileage, both for whichever-comes-first. Every shown field is
  required.
- **FR-1.3** Date arithmetic adds calendar months and odometer arithmetic adds
  miles, producing the same due point `NextDue` in
  `apps/fleet-service/internal/maintenanceschedule/recurrence.go` would produce
  from the same completion and interval, including at month ends.
- **FR-1.4** A last-done date in the future is a field error. A last-done odometer
  above the vehicle's current odometer is a non-blocking warning, because the
  stored odometer may be stale.
- **FR-1.5** Changing category, interval, or tracked axes never discards values the
  user typed. Hidden fields never block submission or reach the payload.
- **FR-1.6** Switching to a one-time schedule hides this section and shows the due
  date and/or due odometer fields, as today.

### FR-2 Prefill from records

- **FR-2.1** When a category is selected, the form looks up the vehicle's most
  recent live maintenance record in that category, by `performedAt`.
- **FR-2.2** If one exists, "From your records" appears showing its date and, when
  recorded, its odometer. It is selected by default unless the user has already
  chosen an option for the current category.
- **FR-2.3** If none exists, "Not sure, start from today" is the default.
- **FR-2.4** If mileage is tracked and the record has no mileage (`0` or absent),
  the option shows its date and requires the odometer to be entered. The form must
  not substitute the current odometer or zero.
- **FR-2.5** While the lookup is loading, no default is applied and submission is
  disabled. If it fails, the form says records could not be loaded and stays fully
  usable through the other options.
- **FR-2.6** Changing category re-runs the lookup. A late response for a previously
  selected category must not affect the form.

### FR-3 Preview and warning

- **FR-3.1** Once the inputs are complete, the form shows the due point and the
  distance to it, for example "Next due at 68,538 mi, 3,210 mi from now". When both
  axes are tracked, both are shown with "whichever comes first".
- **FR-3.2** The preview updates as inputs change. With incomplete inputs it is
  absent, never a partial or `NaN` value.
- **FR-3.3** If the due point has passed on any tracked axis, the preview becomes a
  warning that names the amount, for example "This will be overdue immediately, by
  1,790 mi". An odometer exactly equal to the due point is not overdue, matching
  `DueState`.
- **FR-3.4** The warning never blocks saving: a service can genuinely be overdue.
- **FR-3.5** The preview and warning also apply to one-time schedules.
- **FR-3.6** Preview changes are announced to assistive technology, and the warning
  is not conveyed by color alone.

### FR-4 Labels

- **FR-4.1** "Schedule Type" becomes "Does this repeat?" with options "Repeats" and
  "One time".
- **FR-4.2** "Recurrence Type" becomes "Track by" with options "Time", "Mileage",
  and "Whichever comes first". Stored values stay `time`, `mileage`, `hybrid`.
- **FR-4.3** `ConvertToRecurrenceDialog.tsx` uses the same "Track by" label and
  options, so the vocabulary is consistent.
- **FR-4.4** Validation messages use the new vocabulary.

### FR-5 Schedule card

- **FR-5.1** An active repeating schedule shows its next due point under the
  recurrence line, from `nextDueDate` / `nextDueMileage`, for each tracked axis.
- **FR-5.2** An absent or zero value is omitted rather than rendered as a due point.
- **FR-5.3** One-time and inactive cards keep their current content; a one-time card
  already states its due point.

## 5. API Surface

### Modified: `GET /vehicles/{id}/maintenance-records`

Adds an optional `categoryId` query parameter. The client cannot do this lookup
reliably today: the list filters only by `kind` and is paginated, so an older
matching record can sit beyond the first page.

| Case | Result |
|---|---|
| Omitted | Unchanged behavior |
| Valid UUID | Only records in that category, newest first, with matching `meta` totals |
| Valid UUID with no matches | `200`, empty list |
| Malformed UUID | Validation error (`server.ErrValidation`) |
| Combined with `kind` | Intersection; an empty intersection returns an empty list, never an unfiltered one |

Existing fleet authorization is unchanged. The form requests page size 1.

### Unchanged: `POST /vehicles/{id}/maintenance-schedules`

The form sends the derived first due point in the existing `dueDate` /
`dueMileage` attributes.

## 6. Data Model

No entity, column, or migration changes.

## 7. Service Impact

- **fleet-service** — `maintenancerecord`: `categoryId` filter on the list route.
  `Provider.ListByVehicle` already accepts category IDs, including the distinction
  between "no filter" and "match nothing", which must be preserved.
- **web** — `MaintenanceScheduleForm`, `AddScheduleDialog`,
  `ConvertToRecurrenceDialog`, `ScheduleCard`, the schedule Zod schema, the
  maintenance record service, and a latest-record query hook. The new query key must
  be covered by existing record-list invalidation so a newly logged record is found.
- **notification-service, media-service, auth-service** — none.

## 8. Non-Functional Requirements

- Due-point derivation and preview live in pure, unit-tested functions outside the
  component, so task-035 can reuse them.
- The lookup issues at most one request per category selection, subject to caching.
- The form is usable by keyboard and at mobile widths.
- Date-only values must not shift by a day for users west or east of UTC.

## 9. Open Questions

None blocking. Exact copy and layout may be refined in design, provided the
requirements above still hold.

## 10. Acceptance Criteria

- [ ] With an oil change logged at 63,538, the odometer at 65,328, and a 5,000-mile
      interval, the form defaults to that record, previews 68,538 mi and 3,210 mi
      from now, and creates a schedule with `dueMileage` 68538 and status `ok`.
- [ ] Setting the first due odometer to 63,538 on that vehicle warns that it will be
      overdue by 1,790 mi and still allows saving.
- [ ] A matching record older than the first page of records is found.
- [ ] No matching record defaults to starting from today.
- [ ] A matching record without mileage requires an odometer when mileage is tracked.
- [ ] A failed lookup leaves the form usable; a late lookup response is ignored.
- [ ] Each option works for time, mileage, and whichever-comes-first.
- [ ] Month-end cases match `NextDue` (for example, January 31 plus one month).
- [ ] `categoryId` cases in section 5 are covered by Go tests.
- [ ] One-time schedules can still be created, with preview and warning.
- [ ] Both dialogs use the "Track by" vocabulary.
- [ ] Active repeating cards show the next due point.
- [ ] Flagless `tools/verify.sh` exits 0.

# Link Service Records to Schedules, and Manage Schedules — Product Requirements Document

Version: v1
Status: Draft
Created: 2026-12-28
Depends on: task-034-schedule-form-last-done
---

## 1. Overview

A maintenance schedule advances only through its own **Complete** action
(`POST /maintenance-schedules/{id}/complete`). Logging the same service through
"Log Maintenance" creates a record but leaves the schedule untouched, so it goes
overdue even though the user recorded the work. Completing the schedule afterwards
creates a second record for the same service.

Schedules also cannot be corrected in the app. The API supports `PATCH` and
`DELETE`, but the web app offers neither for an active schedule. A user who saved
the wrong first due odometer had to complete the schedule with a past reading and
then delete the resulting duplicate record.

This task lets logging a service advance the matching schedule in the same
operation, with no duplicate record, and adds Edit and Delete to schedules.

**Sequencing:** task-034 must be merged first. It introduces the "last done" form,
due-point derivation, and preview that this task reuses. Rebase this branch onto
`main` after it merges, before design.

## 2. Goals

Primary goals:

- Logging a service normally keeps its schedule correct.
- One service produces exactly one maintenance record.
- A schedule never moves backwards because of a late or backdated entry.
- Users can correct or remove a schedule directly.

Non-goals:

- Retroactively matching existing records to schedules.
- Rolling a schedule back when a record is edited or deleted.
- Storing a persistent link between a record and a schedule.
- Matching across different categories.
- Changing recurrence math, reminder rules, or notification copy.
- Removing the existing Complete action.

## 3. User Stories

- As an owner logging an oil change, I want my oil change schedule updated too, so
  that I don't have to record the work twice.
- As an owner entering an old receipt, I want my current schedule left alone, so
  that historical entry doesn't make it wrong.
- As an owner who made a typo in a schedule, I want to edit it.
- As an owner who no longer needs a schedule, I want to delete it without losing my
  service history.

## 4. Functional Requirements

### FR-1 Offer in the log form

- **FR-1.1** When logging maintenance, selecting a category with one or more active
  schedules on that vehicle shows one checkbox per schedule, for example "Update
  your Oil Change schedule". It is absent for modifications and when nothing matches.
- **FR-1.2** The checkbox is on by default for an eligible schedule (FR-2), with the
  resulting due point shown: "Next due at 68,538 mi". For a one-time schedule it
  says the schedule will be marked complete.
- **FR-1.3** For an ineligible schedule the checkbox is off and disabled, with the
  reason shown.
- **FR-1.4** Eligibility and the due point update as category, date, and mileage
  change. A user's explicit choice to turn a checkbox off is kept while that
  schedule remains shown.
- **FR-1.5** A one-time schedule is off by default, but selectable, when the service
  date is before the day the schedule was created.
- **FR-1.6** If schedules cannot be loaded, the record can still be logged and the
  form says schedules won't be updated.

### FR-2 Eligibility

The server is authoritative; the client mirrors these rules for display.

- **FR-2.1** The schedule is active, not deleted, and matches the record's vehicle
  and category.
- **FR-2.2** If the schedule tracks mileage, the record has a mileage greater than
  zero. Advancing with zero would set the next due point to the bare interval and
  make the schedule immediately overdue.
- **FR-2.3** The service date is not before the schedule's `lastCompletedDate`, when
  it has one.
- **FR-2.4** For a repeating schedule, the resulting due point is not earlier than
  its current due point on any tracked axis. This also protects a never-completed
  schedule, which has a first-due anchor but no last completion to compare against.

### FR-3 Atomic logging

- **FR-3.1** Creating the record with its attachments, appending the mileage entry,
  and advancing every selected schedule happen in one transaction. Any failure
  rolls back all of it.
- **FR-3.2** Exactly one record and at most one mileage entry are created, however
  many schedules are selected. The record keeps all submitted fields, including
  cost, vendor, notes, and attachments.
- **FR-3.3** Each advanced schedule gets the record's date and mileage as its last
  completion. Its first-due anchor is cleared, and a one-time schedule is
  deactivated, as in the existing completion flow.
- **FR-3.4** Each advanced schedule appends the same `maintenance.completed` activity
  event and outbox event as the Complete action, referencing the new record, in the
  same transaction.
- **FR-3.5** The status stored on an advanced schedule is judged against the
  vehicle's current odometer after the mileage append, not the record's mileage. A
  slightly backdated record must not store a status the hourly recompute contradicts.
- **FR-3.6** Concurrent requests cannot complete the same one-time schedule twice or
  move a repeating schedule backwards. Eligibility is checked under the row lock.
- **FR-3.7** A request selecting no schedules behaves exactly as today.

### FR-4 Edit a schedule

- **FR-4.1** Users with write access get an Edit action on active schedules. It opens
  the task-034 form in edit mode, with the category shown read-only (`PATCH` does
  not accept a category).
- **FR-4.2** The form opens on "Set the first due point myself", relabeled "Set the
  next due point", holding the current due point. The other starting-point options
  remain available. Saving without changes must not change the due point.
- **FR-4.3** Changing only the interval keeps the displayed due point unless the user
  picks another starting point; the preview makes this visible.
- **FR-4.4** Saving sends one `PATCH` with the recurrence settings and resulting due
  point. Values for an axis no longer tracked are cleared, using explicit `null` for
  `dueDate` and `0` for `dueMileage`.
- **FR-4.5** A one-time schedule can be edited to a different due point. Switching
  between repeating and one-time is not offered in edit mode.
- **FR-4.6** Last-completed values and past records are not changed by an edit.

### FR-5 Delete a schedule

- **FR-5.1** Users with write access get a Delete action on active and inactive
  schedules, behind a confirmation naming the schedule.
- **FR-5.2** The confirmation says deletion is permanent and that service records are
  kept. The existing endpoint removes the row; that behavior is retained.
- **FR-5.3** After deletion, the schedule list, upcoming and overdue queues, vehicle
  status, and dashboards refresh. The current `useDeleteMaintenanceSchedule` hook
  invalidates only the schedule list and detail, so it must be extended.
- **FR-5.4** Failure keeps the schedule visible and shows an error.

## 5. API Surface

### Modified: `POST /vehicles/{id}/maintenance-records`

Adds one optional attribute:

```json
{
  "data": {
    "type": "maintenanceRecords",
    "attributes": {
      "categoryId": "0f903fc2-29ca-4310-93b9-414884495181",
      "performedAt": "2026-10-26T00:00:00Z",
      "mileage": 63538,
      "completeScheduleIds": ["a9f8d2f2-2556-45be-a881-a41138cd54f7"]
    }
  }
}
```

| Case | Result |
|---|---|
| Omitted or empty | Unchanged behavior |
| All eligible | `201` with the existing record response |
| Any ID malformed, unknown, on another vehicle, or ineligible | Validation error, nothing written, no disclosure of which foreign IDs exist |
| Duplicate IDs | Treated as one |

Existing fleet and write authorization applies. The service's validation errors
carry no field detail, so the client shows a general message and refreshes the
schedules when a selection is rejected.

### Unchanged

`PATCH /maintenance-schedules/{id}`, `DELETE /maintenance-schedules/{id}`, and
`POST /maintenance-schedules/{id}/complete` keep their contracts.

## 6. Data Model

No new entities, columns, or migrations. `completeScheduleIds` is a command on the
request and is not stored.

## 7. Service Impact

- **fleet-service**
  - `maintenancerecord`: accept the attribute and run the combined transaction.
  - `maintenanceschedule`: expose the eligibility check and transactional advance.
  - `maintenanceschedule` already imports `maintenancerecord`, so the record package
    cannot import it back. Design must place the orchestration or inject an interface
    accordingly, and share the completion logic rather than copy it.
- **web** — `LogMaintenanceDialog`, `MaintenanceRecordForm`, `ScheduleCard`,
  `UpcomingScheduleStrip`, `VehicleDetailPage`, the task-034 form, edit and delete
  dialogs, and mutation invalidation. Logging a record that advances a schedule must
  also refresh schedules and queues.
- **notification-service** — no code change expected. It receives the existing
  `maintenance.completed` event from a second path; design must confirm the consumer
  makes no assumption about its origin.

## 8. Non-Functional Requirements

- Transaction, locking, and event behavior is covered by database-backed tests,
  including rollback after a failed advance.
- Eligibility is one server-side function with table-driven tests; the client mirror
  is tested against the same cases.
- Checkboxes, disabled reasons, and confirmation are accessible by keyboard and
  screen reader.

## 9. Open Questions

- What happens to existing in-app notifications that point to a deleted schedule?
  Design should check how notification-service and the web app handle a missing
  target. A broken link would be in scope to fix; removing old notifications is not.

## 10. Acceptance Criteria

- [ ] Logging an oil change at 68,000 with its 5,000-mile schedule selected creates
      one record and one mileage entry, and moves the next due point to 73,000.
- [ ] The record keeps its cost, vendor, notes, and attachments.
- [ ] Turning the checkbox off creates the record and leaves the schedule unchanged.
- [ ] A backdated record that would move the due point earlier cannot advance the
      schedule, including one that has never been completed.
- [ ] A record without mileage cannot advance a schedule that tracks mileage.
- [ ] A matching one-time schedule is completed and deactivated.
- [ ] An ineligible, foreign, or unknown schedule ID writes nothing.
- [ ] Concurrent requests cannot complete a one-time schedule twice.
- [ ] Each advanced schedule emits one activity event and one outbox event.
- [ ] A schedule's wrong due point can be corrected through Edit, with no new record.
- [ ] Opening Edit and saving unchanged leaves the due point unchanged.
- [ ] Deleting a schedule requires confirmation, keeps service records, and refreshes
      vehicle status and queues.
- [ ] Read-only members see no Edit or Delete action and no schedule checkboxes.
- [ ] The Complete action still works as before.
- [ ] Flagless `tools/verify.sh` exits 0.

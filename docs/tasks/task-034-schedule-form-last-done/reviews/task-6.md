# Task 6 review: rebuild the schedule form

Range: `2621805..d9279bb` (one commit). Verdict: **APPROVED_WITH_FINDINGS** (0 blocking, 4 non-blocking, 0 not evaluable).

- Spec compliance: **PASS**
- Code quality: **APPROVED_WITH_FINDINGS**

Paths are under `apps/web/src/`. `F` = `components/features/vehicles/maintenance/MaintenanceScheduleForm.tsx`, `S` = `.../maintenance/ScheduleStartSection.tsx`, `T` = `.../maintenance/MaintenanceScheduleForm.test.tsx`.

## Scope

The ten files in the range, plus the contracts of `maintenanceSchedule.ts`, `ui/form.tsx`, `ui/radio-group.tsx`, `DuePointPreview.tsx`, `useLatestMaintenanceRecord`, `CategoryCombobox.tsx` and `AppProviders.tsx`.

Suite, build and lint results are taken from the implementer report and were not re-run. A temporary three-case probe test was run and then deleted; `git status` afterwards shows only the pre-existing ledger change.

## Items carried from earlier reviews

| Item | Result | Evidence |
|---|---|---|
| 1. Task 3 N1: previous category's record under a new category | **Not shown. Guarded.** | `F:107-113` reads only the current query's `data`; the hook has no `placeholderData`. `T:410` resolves `c1` first and defers `c2`. The implementer's mutation (`placeholderData`) failed only this test; I did not repeat the mutation. |
| 2. Task 4 N1: NaN in form state | **Cannot happen. Not guarded by a test.** | All number inputs go through `inputNumber` (`F:236,260,321`, `S:94`, `lib/utils.ts:14-16`); `recordMileages` is written only through `S:94`. See finding 1. |
| 3. Task 4 N3: Save and Enter while loading | **Both blocked.** | `F:348` disables the only submit button, so implicit submission does nothing. Probe: typing `6{Enter}` in "Every (months)" during a pending lookup gave 0 `onSubmit` calls and no alerts. `T:346` asserts the disabled button only. |

## Additional checks

| Check | Result | Evidence |
|---|---|---|
| Errors clear on category, kind, axis, option | PASS | `F:132`, called at `F:155,175,203,280`; `START_FIELDS` `F:41-48`. Interval errors are outside the list, but an interval error only remains while the interval is still invalid. |
| Context ref current at submit | PASS | `F:128-130` writes after every render, and effects flush before the next user event. The stale-ref revalidation that `field.onChange` triggers only writes the changed field's own error, so a category change is not judged against the old lookup for any starting-point field. |
| Payload from the same evaluation as the preview | PASS | `F:126,334` and `F:135` call `evaluateSchedule`; submit builds a fresh `now`, as D9 says. |
| Radio group name and descriptions | PASS | `aria-labelledby` `S:155`, per-option `aria-describedby` `S:171`; group receives `aria-required` and the message id from `FormControl`. `T:182,210,322` assert name, required, and descriptions. |
| Odometer `aria-describedby` keeps the error id | PASS (untested) | `S:89,100`. Probe: the record odometer's `aria-describedby` equals the rendered alert's id. |
| Removed schema tests covered only the deleted schema | PASS | The diff removes the two constants, `firstIssuePath`, and the three `maintenanceScheduleSchema` describe blocks only. The `grep` for both old names exits 1. |

## Binding constraints

| Constraint | Result |
|---|---|
| No entity, migration or endpoint change; stored values unchanged | PASS: web files only |
| Date strings; overflow normalizes | PASS: no new date arithmetic in the range |
| Overdue predicates | PASS: preview delegates to `maintenanceDue.ts`, unchanged |
| Warnings never block | PASS: `S:101-108` is display only; asserted `T:230,500` |
| Typed values kept; hidden values pruned | PASS: asserted `T:449,464` and the exact payloads in `T:268` |
| No synchronizing effects | PASS: the only effect is `F:128` (ref write); no `setValue` |
| Zod in `lib/schemas/`, no `any`, skeletons | PASS |
| `expectNoCall` for negative calls | PASS |

## Brief requirements

Props, labels and copy, default values, `useWatch`, the hook mapping order (`F:105-114`), the resolver ref, single `dueDate`/`dueMileage` rendering with kind-dependent labels, preview placement, removal of both old effects and refs, the dialog mapping (only `dueDate` converted), `VehicleDetailPage.tsx:247`, and schema deletion all match. `ScheduleStartSection` props, the labelled group, flat `FormField`s and the map-valued `recordMileages` match. `inputNumber` in `lib/utils.ts` is outside the brief's file list and is a reasonable shared helper.

Report deviation 1 (added late-response test) is sound. Deviation 2 (above-odometer warning on both odometers) is consistent with FR-1.4.

## Brief test table

| Row | Test | Fails without the behavior? |
|---|---|---|
| Reported incident | `T:210` | Yes: exact payload and preview text |
| First due 63,538 | `T:230` | Yes |
| 12-case matrix | `T:268` | Yes: field visibility and exact payload match the brief's table |
| No matching record | `T:314` | Yes |
| Record mileage 0 | `T:322` | Yes |
| Lookup pending | `T:346` | Yes |
| Lookup rejected | `T:356` | Yes |
| Offline | `T:378` | Yes |
| Late response | `T:387` | Only if queries stop being keyed by category; `T:410` covers the placeholder case |
| Manual, switch, back | `T:449` | Yes |
| Typed values survive | `T:464` | Yes |
| No odometer | `T:489` | Yes |
| Above odometer | `T:500` | Yes, for the manual field only |
| Failed submit then switch | `T:520`, `T:543` | Yes: errors persist in form state without `clearErrors` |
| One-time mileage | `T:563` | Yes |
| Lookup calls | `T:426` | Yes |

`AddScheduleDialog.test.tsx` and `requiredFieldMarkers.test.ts` match the brief.

## Non-blocking findings

1. `S:94`, `F:236,260,321`: no test clears a filled number input, so replacing `inputNumber` with `e.target.valueAsNumber` would leave the suite green. For `recordMileages` the resulting error would sit at `recordMileages.<id>` with no message. One component test (type, clear, save, expect "Enter the odometer when this was last done") or a unit test of `inputNumber` would pin it.
2. `S:236-257`: the record-odometer path has no component test for its error message or its above-current warning, and no test for either odometer asserts that `aria-describedby` includes the error id (`S:89`). Behavior is correct per the probe for the error case.
3. `F:110-113`: a failed lookup with no cached data goes back to `loading` whenever React Query refetches it, because a refetch resets the status to pending. The radios and typed "Last done" fields are replaced by skeletons and Save is disabled until the refetch settles. The probe reproduced this through a focus event in a default client. The app sets `refetchOnWindowFocus: false` (`components/providers/AppProviders.tsx:38`), so in the app only reconnect or invalidation reaches it. Values are kept. Using `latest.errorUpdatedAt > 0` (or `isFetched`) to stay in `error` would avoid it.
4. `F:132`: errors are not cleared when the lookup itself changes. From reading the code, not probed: after "Choose when this was last done" on a failed lookup, a successful reconnect preselects "From your records" and the message stays until the next submit. The brief lists only the four user changes.

## Not evaluable

None.

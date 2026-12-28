# Task 9 review: delete dialog, card actions, page wiring

Verdict: APPROVED_WITH_FINDINGS

Range: `1534dae..f199b68` (7 files, matches the brief's file list). Static review only: no tests, build or lint were run, because the verification gate was running in this worktree. Pass or fail of the suite rests on the implementer's report (1326 passed, build and lint exit 0).

`$V` is `apps/web/src/components/features/vehicles`.

## Spec compliance

| Requirement | Result | Evidence |
|---|---|---|
| Active card: Edit and Delete; inactive: Delete only; viewer: neither (FR-4.1, FR-5.1) | PASS | `$V/maintenance/ScheduleCard.tsx` `{canWrite && ...}` block, Edit inside `{active && ...}`; `ScheduleCard.test.tsx` "edit and delete actions" |
| Labels name the schedule | PASS | `aria-label={`Edit ${categoryName} schedule`}` and the Delete equivalent; icons are `aria-hidden` |
| Ghost icon buttons in one wrapping row | PASS (static) | `flex flex-wrap items-center gap-2`, `ml-auto flex gap-1` |
| Strip forwards both; `sectionRef`, `tabIndex={-1}`, `role="region"`, label | PASS | `$V/detail/UpcomingScheduleStrip.tsx` `Card` props; `Card` is `forwardRef` (`components/ui/card.tsx`); tests at `UpcomingScheduleStrip.test.tsx:115-160` |
| Title and description copy, completed one-time prefix (FR-5.2) | PASS | `$V/dialogs/DeleteScheduleDialog.tsx` header; `lib/maintenanceDue.ts:205-212` |
| Success toast, close, focus to section | PASS | `DeleteScheduleDialog.tsx:41-44,58-62` |
| Failure toast with fallback, stays open (FR-5.4) | PASS | `DeleteScheduleDialog.tsx:47`; no optimistic removal |
| Refresh after delete (FR-5.3) | PASS | `lib/hooks/api/maintenance.ts:433-438` calls `invalidateScheduleQueries` (`:100-105`) on settle |
| Page state and conditional rendering | PASS | see below |

## Page wiring (no page test file; read directly)

- `editingSchedule` / `deletingSchedule` state plus `'editSchedule'` / `'deleteSchedule'` in `OpenDialog`. Handlers set both. Both dialogs render only when the state is set, `open` compares against the matching value, and closing clears both. This matches `convertingSchedule`.
- `currentMileage={vehicle.attributes.currentMileage}` goes to the edit dialog, the same source `AddScheduleDialog` uses.
- `scheduleSectionRef` is passed as the strip's `sectionRef` and the delete dialog's `returnFocusRef`. The strip is always rendered in the loaded branch, so the ref is live when the dialog closes.
- `categoryName` falls back to the category ID, as for convert and the card.
- Refetch after delete: `deletingSchedule` is a snapshot, not derived from the list, so a refetch cannot unmount or blank the dialog. `onSettled` does not await invalidation, so `mutateAsync` resolves and the dialog closes and unmounts before the refetch removes the card. Focus is already on the section, which survives the refetch, including the empty state.
- The deferred Radix unmount focus event (`react-focus-scope` `setTimeout`) still reaches `onCloseAutoFocus` after the page unmounts the dialog. The test harness mounts conditionally and covers this.

## Close paths and double send

- Escape: goes through Radix `onOpenChange`, guarded by `!deleteSchedule.isPending` (`DeleteScheduleDialog.tsx:55`).
- Cancel: disabled while pending.
- Outside click: AlertDialog prevents it.
- Confirm: `e.preventDefault()` stops the Action from closing; the button is disabled while pending.
- Opening another dialog: not reachable behind the modal.
- Double send: `isPending` reaches the render through React Query's scheduled notification, so two activations inside the same tick are theoretically possible. A human double click or key repeat is far slower. The attachment-removal dialog in `VehicleRecordDrawer.tsx` has the same shape. No change requested.

## Test honesty

- Focus after delete (`DeleteScheduleDialog.test.tsx:132`): without the redirect, Radix prevents default restore and focuses a null trigger, so focus lands on body and the test fails. It does prove the redirect.
- Pending (`:144`): without the guard, Escape calls `onOpenChange(false)` and `expectNoCall` fails. The disabled assertions fail without `disabled`. It proves both. It activates Delete only once, so resubmission is proven only through the disabled state, which is adequate.
- Gap: nothing proves "only after a successful delete". Removing `if (!deleted.current) return;` leaves every test green (finding 2).

## Findings

Blocking: none.

### 1. Non-blocking (should fix): Cancel and Escape drop focus to `<body>`

`$V/dialogs/DeleteScheduleDialog.tsx:58-59`.

Confirmed from source. `@radix-ui/react-dialog` `DialogContentModal` composes `onCloseAutoFocus` to call `preventDefault()` and focus `triggerRef`. This dialog has no `Trigger`, so the ref is null, and `FocusScope` then skips its own restore.

Judgement:
- It is a real accessibility defect in the dialog this task adds. A keyboard or screen-reader user who cancels loses their place, contrary to the WAI-ARIA dialog pattern and WCAG 2.4.3. PRD §8 asks that the confirmation be accessible by keyboard and screen reader.
- It is not a breach of the stated contract. Design §6.2 and the brief specify focus only for success, and the implementer followed that. The brief's premise that the opener would otherwise get focus back is wrong for this component.
- It is consistent with other controlled dialogs without a trigger (for example the attachment-removal `AlertDialog` in `VehicleRecordDrawer.tsx`, and `EditScheduleDialog`), so it is not a regression. `pages/VehiclesPage.tsx:96` handles only its own empty-state case.
- Severity: medium, not merge blocking. The dialog stays fully operable.

Suggested fix: record the opener (`document.activeElement` at mount, or passed by the page) and focus it in `onCloseAutoFocus` when not deleted. The Edit dialog's close (success and cancel) has the same gap and could be handled together, or the app-wide pattern tracked separately.

The harness comment at `DeleteScheduleDialog.test.tsx:42-43` says an opener "outlives the close" as a stand-in, but no test asserts where focus goes on cancel.

### 2. Non-blocking: the success-only condition on the focus redirect is untested

`$V/dialogs/DeleteScheduleDialog.test.tsx:123-130` (cancel test). It asserts no request, not that focus stays off the section. Fixing finding 1 with an assertion that focus returns to the opener closes this.

### Notes

- Commit trailer is `Claude Sonnet 5.6`, while the global constraints name `Claude Opus 5.6`. The implementer disclosed it. Controller's call; no amend requested by this review.

## Not evaluable

1. Layout at the 210 px card width and the visual focus outline on the region: no browser. `flex-wrap` means the row wraps rather than overflows.
2. Test, build and lint results: not rerun by instruction; taken from the implementer report.

## Fix round 1 re-review

Verdict: APPROVED

Range: `f57624b..aee85fa` (4 files). Static reading only: no tests, build or lint, because a gate was running. Test results are the implementer's.

`$D` is `apps/web/src/components/features/vehicles/dialogs`.

| Item | Result | Evidence |
|---|---|---|
| 1. Delete dialog focus | PASS | `$D/DeleteScheduleDialog.tsx` `onOpenAutoFocus` records the opener; `onCloseAutoFocus` picks `returnFocusRef` after a delete, else the opener, if connected |
| 2. Redirect is success-only | PASS | `$D/DeleteScheduleDialog.test.tsx` Cancel/Escape cases assert the opener has focus and the section does not; the success case asserts the section, although the opener stays connected |
| 3. Edit dialog needed no change | PASS, claim correct | see below |
| 4. Add test timeout | PASS | `$D/AddScheduleDialog.test.tsx:99` adds `{ timeout: 15_000 }` to the file's only describe; the diff changes no assertion |

Item 1 ordering, read from the installed Radix source:
- `AlertDialogContent` composes the caller's `onOpenAutoFocus` before its own, which focuses Cancel, so `document.activeElement` is still the opener.
- `DialogContentModal` composes the caller's `onCloseAutoFocus` first and skips its own `triggerRef` focus once default is prevented.
- Conditional unmount (`VehicleDetailPage.tsx:321-337`): `FocusScope` dispatches the close event from a `setTimeout` after unmount. The handler reads only refs, so it needs no rerender. The test harness also mounts conditionally.
- A disconnected target falls through to Radix's previous behavior (body), so nothing is worse than before.

Item 3: **the first-round finding was wrong about `EditScheduleDialog`.** It uses `DialogContent` from `components/ui/dialog.tsx` (`EditScheduleDialog.tsx:3,48`) and passes no autofocus props. That primitive captures the opener in `onOpenAutoFocus` and focuses it in `onCloseAutoFocus` unless a consumer prevented default. The gap existed only for `AlertDialog`, so only the delete dialog had it. The new Edit tests cover Cancel, Escape and save from a real opener; the implementer reports all three fail when that restore is disabled.

The statement in finding 1 that `EditScheduleDialog` (success and cancel) shared the gap is retracted. Findings 1 and 2 are resolved.

No new defects. Not evaluable: test, build and lint results (not rerun).

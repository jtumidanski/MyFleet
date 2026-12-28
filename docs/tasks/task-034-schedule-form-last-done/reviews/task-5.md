# Task 5 review: radio group primitive and due-point preview

Verdict: APPROVED_WITH_FINDINGS

Range: `779e055..5970dba` (one commit). Brief: `.superpowers/sdd/plan/task-5-brief.md`.
Suite, build and lint results are taken from the implementer report and were not re-run.

## Spec compliance: PASS

| Requirement | Result | Evidence |
|---|---|---|
| Add `@radix-ui/react-radio-group@^1.5.8` | PASS | `apps/web/package.json:20` |
| Only `package.json` and lockfile changed by the install | PASS with note N1 | `git diff --stat`: the other four files are the new sources and tests |
| `RadioGroup`, `RadioGroupItem` are forwardRef wrappers with Radix props | PASS | `apps/web/src/components/ui/radio-group.tsx:5-10`, `:13-28` |
| Follows `ui/switch.tsx`, with focus-ring and disabled classes | PASS | `radio-group.tsx:19` matches the classes in `ui/switch.tsx` |
| `DuePointPreview` signature | PASS | `DuePointPreview.tsx:4-12` |
| Container always rendered with `role="status"`, `aria-atomic="true"` | PASS | `DuePointPreview.tsx:19`; there is no early return |
| Warning uses the three warning tokens and `TriangleAlert`; normal state muted | PASS | `DuePointPreview.tsx:21-26`; tokens exist at `apps/web/src/index.css:56-58` |
| Mileage overdue is `current > due` | PASS | reused from `lib/maintenanceDue.ts`, `assessDuePoint` (`currentMileage > due.mileage`) |
| Time overdue is `now` after UTC midnight of the due date | PASS | `assessDate`: `now - Date.parse(date) > 0`, and a date-only string parses as UTC midnight |
| Warning never blocks saving | PASS | the component is presentational, with no form state or callbacks |
| No `any`; `cn()` for conditional classes | PASS | no `any` in the diff; `radio-group.tsx:7,18` merge through `cn`; the preview has no conditional class strings |
| Skeletons for loading | N/A | neither component has a loading state |
| Negative call assertions use `expectNoCall` | N/A | the new tests have no negative call assertions |
| Listed tests | PASS | `radio-group.test.tsx` (2), `DuePointPreview.test.tsx` (5) cover every bullet |

## Code quality: PASS

### Forwarding for Task 6 (checked against the installed Radix source)

- `radio-group.tsx:9` spreads `{...props}` onto Root and passes `ref`. Radix 1.5.8 `RadioGroup` spreads the remaining `groupProps` onto the `role="radiogroup"` div after its own `aria-required`, then sets `ref: composedRefs`. So `id`, `aria-labelledby`, `aria-describedby`, `aria-invalid` and `aria-required` from `FormControl`'s Slot reach the DOM, and a caller's value wins.
- When the field is not required, `FormControl` passes `aria-required: undefined`, which removes Radix's `false`.
- `radio-group.tsx:24-25` forwards item props and ref, so `aria-describedby` per item works.
- `ref={field.ref}` on the group would focus the root div. The roving-focus root has `tabIndex` 0 and moves focus to the active item on entry focus. This was read from source and not exercised by a test.
- Task 6 must set `aria-labelledby` itself: `FormLabel`'s `htmlFor` cannot name a div. The plan already says so (`plan.md` Task 6, Step 4).

### Test honesty

- Both suites import modules that did not exist, so they failed before the change (report: RED).
- The same-node test (`DuePointPreview.test.tsx:25-34`) would fail if the container were rendered conditionally.
- The `aria-required` and `aria-invalid` assertions depend on the Slot props reaching the radiogroup, so they would fail if the wrapper dropped `...props`.
- The arrow-key test waits on state with `waitFor`, not on a fixed delay.

## Non-blocking findings

- N1. `package-lock.json:22`: the `apps/web` entry for `@hookform/resolvers` moved from `^7.0.24` to `^7.0.0`, and five packages moved from `dev` to `devOptional`. `package.json` already said `^7.0.0` at the base commit, so this is npm re-syncing the lockfile. It goes beyond the brief's "only this package" expectation; the implementer disclosed it. No action needed beyond knowing it is in the PR.
- N2. `package-lock.json:1293`: the new package brings nested copies of several `@radix-ui/*` internals (roving-focus, collection, primitive, slot and others) beside the hoisted older ones, which adds duplicate code to the bundle. A later Radix version alignment would remove it.
- N3. `radio-group.test.tsx:13-57`: no test passes a `ref`, `aria-labelledby` or `aria-describedby`, which Task 6 relies on. Forwarding is correct by reading (above); Task 6's form tests should assert the group's accessible name and description.

## Not evaluable

- Visual appearance of the radio dot, focus ring and warning box in light and dark themes (jsdom only).
- Whether screen readers announce the status region as intended.

## Note outside the reviewed range

At review time `git status` showed `go.work.sum` modified in the worktree. It is not part of `5970dba`, and this review made no change to it. Check it before the next commit.

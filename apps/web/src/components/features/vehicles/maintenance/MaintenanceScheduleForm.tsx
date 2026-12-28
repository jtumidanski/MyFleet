import { useEffect, useRef } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { Loader2 } from 'lucide-react';
import { todayDateOnly } from '../../../../lib/dateOnly';
import { useLatestMaintenanceRecord } from '../../../../lib/hooks/api/maintenance';
import {
  editScheduleValues,
  evaluateSchedule,
  maintenanceScheduleResolver,
  resolveStartOption,
  TRACK_BY_LABEL,
  TRACK_BY_OPTIONS,
  visibleFields,
  type RecordLookup,
  type ScheduleFormContext,
  type ScheduleFormValues,
  type ScheduleSubmission,
} from '../../../../lib/schemas/maintenanceSchedule';
import { inputNumber } from '../../../../lib/utils';
import { Button } from '../../../ui/button';
import { Input } from '../../../ui/input';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '../../../ui/form';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../ui/select';
import { RequiredLegend } from '../../../ui/required';
import { CategoryCombobox } from '../CategoryCombobox';
import { DuePointPreview } from './DuePointPreview';
import { ScheduleStartSection } from './ScheduleStartSection';
import type { MaintenanceCategory } from '../../../../types/models/maintenanceCategory';
import type { MaintenanceSchedule } from '../../../../types/models/maintenanceSchedule';

interface MaintenanceScheduleFormProps {
  /** Whose records say when a service was last done. */
  vehicleId: string;
  categories: MaintenanceCategory[];
  onSubmit: (submission: ScheduleSubmission) => Promise<void> | void;
  onCancel?: () => void;
  submitting?: boolean;
  /** The vehicle's stored odometer, which the server judges status against. */
  currentMileage?: number;
  /** The schedule being changed; absent when creating one. */
  editing?: { schedule: MaintenanceSchedule; categoryName: string };
}

/** Fields whose errors stop applying when the category, kind, axis, or option changes. */
const START_FIELDS = [
  'startChoice',
  'lastDoneDate',
  'lastDoneMileage',
  'recordMileages',
  'dueDate',
  'dueMileage',
] as const;

/**
 * Form for defining a maintenance schedule.
 *
 * `kind` says whether the schedule repeats; `recurrenceType` says which axes it
 * is judged on. A repeating schedule asks for intervals and when the service was
 * last done (ScheduleStartSection), from which the first due point is derived. A
 * one-time schedule asks for the due point itself.
 *
 * Editing shows the category and kind as text, since neither can change, and
 * opens on the current due point.
 *
 * Form state holds only what the user entered. What is shown, validated, and
 * submitted is derived from it on each render by `visibleFields` and
 * `evaluateSchedule`, so hidden values are kept but never submitted.
 */
export function MaintenanceScheduleForm({
  vehicleId,
  categories,
  onSubmit,
  onCancel,
  submitting,
  currentMileage,
  editing,
}: MaintenanceScheduleFormProps) {
  const mode = editing ? 'edit' : 'create';

  // Validation context only, never form values. The record lookup depends on the
  // watched category, so the context does not exist yet when useForm is called.
  const contextRef = useRef<ScheduleFormContext>({
    lookup: { status: 'idle', record: null },
    today: todayDateOnly(new Date()),
  });

  const form = useForm<ScheduleFormValues>({
    resolver: (values, context, options) =>
      maintenanceScheduleResolver(contextRef.current)(values, context, options),
    defaultValues: editing
      ? editScheduleValues(editing.schedule)
      : {
          categoryId: '',
          kind: 'recurring',
          recurrenceType: 'time',
          intervalMonths: undefined,
          intervalMiles: undefined,
          startChoice: undefined,
          lastDoneDate: undefined,
          lastDoneMileage: undefined,
          recordMileages: {},
          dueDate: undefined,
          dueMileage: undefined,
        },
  });

  // The default values cover every key, so the watched object is complete.
  // The prefilled number inputs render from it, not from `field.value`, which
  // falls back to the default when an edit clears the input.
  const values = useWatch({ control: form.control }) as ScheduleFormValues;
  const recurring = values.kind === 'recurring';

  const lookupEnabled = recurring && values.categoryId !== '';
  const latest = useLatestMaintenanceRecord(vehicleId, values.categoryId, {
    enabled: lookupEnabled,
  });
  // Order matters: a disabled query can still hold cached data, and a failed
  // refetch keeps its data alongside the error.
  let lookup: RecordLookup;
  if (!lookupEnabled) {
    lookup = { status: 'idle', record: null };
  } else if (latest.data !== undefined) {
    lookup = { status: 'ready', record: latest.data };
  } else if (latest.isError || latest.fetchStatus === 'paused') {
    lookup = { status: 'error', record: null };
  } else {
    lookup = { status: 'loading', record: null };
  }

  const odometer = currentMileage || undefined;
  const buildContext = (now: Date): ScheduleFormContext => ({
    mode,
    lookup,
    currentMileage: odometer,
    today: todayDateOnly(now),
  });

  const now = new Date();
  const ctx = buildContext(now);
  const visible = visibleFields(values, ctx);
  const evaluated = evaluateSchedule(values, ctx);
  const option = resolveStartOption(values.startChoice, values.categoryId, lookup, mode);
  const ordinal = mode === 'edit' ? 'Next' : 'First';
  // An edit with an option already in effect has nothing to wait for.
  const awaitingLookup = lookup.status === 'loading' && (mode === 'create' || option === undefined);

  useEffect(() => {
    contextRef.current = ctx;
  });

  // A successful lookup preselects an option unless the user has chosen one for
  // this category, so only then does an earlier "choose one" error stop applying.
  // Other status changes, and the errors on a user's own choice, are left alone.
  const { clearErrors } = form;
  const lookupPreselects =
    lookup.status === 'ready' && values.startChoice?.categoryId !== values.categoryId;
  useEffect(() => {
    if (lookupPreselects) clearErrors('startChoice');
  }, [lookupPreselects, clearErrors]);

  const clearStartErrors = () => form.clearErrors(START_FIELDS);

  const submit = () => {
    const submission = evaluateSchedule(form.getValues(), buildContext(new Date()));
    if (submission) return onSubmit(submission);
  };

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(submit)} className="space-y-4">
        {editing ? (
          <dl className="space-y-2 text-sm">
            <div>
              <dt className="font-medium">Category</dt>
              <dd className="text-muted-foreground">{editing.categoryName}</dd>
            </div>
            <div>
              <dt className="font-medium">Does this repeat?</dt>
              <dd className="text-muted-foreground">{recurring ? 'Repeats' : 'One time'}</dd>
            </div>
          </dl>
        ) : (
          <>
            <FormField
              control={form.control}
              name="categoryId"
              render={({ field }) => (
                <FormItem required>
                  <FormLabel>Category</FormLabel>
                  <FormControl>
                    <CategoryCombobox
                      categories={categories}
                      kind="maintenance"
                      value={field.value}
                      onChange={(categoryId) => {
                        field.onChange(categoryId);
                        clearStartErrors();
                      }}
                      ariaLabel="Category"
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="kind"
              render={({ field }) => (
                <FormItem required>
                  <FormLabel>Does this repeat?</FormLabel>
                  <Select
                    value={field.value}
                    onValueChange={(kind) => {
                      field.onChange(kind);
                      clearStartErrors();
                    }}
                  >
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="recurring">Repeats</SelectItem>
                      <SelectItem value="oneTime">One time</SelectItem>
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
          </>
        )}

        <FormField
          control={form.control}
          name="recurrenceType"
          render={({ field }) => (
            <FormItem required>
              <FormLabel>{TRACK_BY_LABEL}</FormLabel>
              <Select
                value={field.value}
                onValueChange={(recurrenceType) => {
                  field.onChange(recurrenceType);
                  clearStartErrors();
                }}
              >
                <FormControl>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                </FormControl>
                <SelectContent>
                  {TRACK_BY_OPTIONS.map(({ value, label }) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FormMessage />
            </FormItem>
          )}
        />

        {visible.intervalMonths && (
          <FormField
            control={form.control}
            name="intervalMonths"
            render={({ field }) => (
              <FormItem required={visible.intervalMonths}>
                <FormLabel>Every (months)</FormLabel>
                <FormControl>
                  <Input
                    type="number"
                    min={1}
                    value={values.intervalMonths ?? ''}
                    onChange={(e) => field.onChange(inputNumber(e.target))}
                    onBlur={field.onBlur}
                    name={field.name}
                    ref={field.ref}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        )}

        {visible.intervalMiles && (
          <FormField
            control={form.control}
            name="intervalMiles"
            render={({ field }) => (
              <FormItem required={visible.intervalMiles}>
                <FormLabel>Every (miles)</FormLabel>
                <FormControl>
                  <Input
                    type="number"
                    min={1}
                    value={values.intervalMiles ?? ''}
                    onChange={(e) => field.onChange(inputNumber(e.target))}
                    onBlur={field.onBlur}
                    name={field.name}
                    ref={field.ref}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        )}

        {visible.start && (
          <ScheduleStartSection
            control={form.control}
            categoryId={values.categoryId}
            lookup={lookup}
            mode={mode}
            option={option}
            visible={visible}
            currentMileage={odometer}
            onOptionChange={clearStartErrors}
          />
        )}

        {visible.dueDate && (
          <FormField
            control={form.control}
            name="dueDate"
            render={({ field }) => (
              <FormItem required={visible.dueDate}>
                <FormLabel>{recurring ? `${ordinal} due date` : 'Due date'}</FormLabel>
                <FormControl>
                  <Input
                    type="date"
                    value={field.value ?? ''}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                    name={field.name}
                    ref={field.ref}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        )}

        {visible.dueMileage && (
          <FormField
            control={form.control}
            name="dueMileage"
            render={({ field }) => (
              <FormItem required={visible.dueMileage}>
                <FormLabel>
                  {recurring ? `${ordinal} due odometer (miles)` : 'Due odometer (miles)'}
                </FormLabel>
                <FormControl>
                  <Input
                    type="number"
                    min={1}
                    value={values.dueMileage ?? ''}
                    onChange={(e) => field.onChange(inputNumber(e.target))}
                    onBlur={field.onBlur}
                    name={field.name}
                    ref={field.ref}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        )}

        <DuePointPreview
          due={evaluated && { date: evaluated.dueDate, mileage: evaluated.dueMileage }}
          oneTime={!recurring}
          now={now}
          currentMileage={odometer}
        />

        <RequiredLegend />

        <div className="flex justify-end gap-2">
          {onCancel && (
            <Button type="button" variant="outline" onClick={onCancel}>
              Cancel
            </Button>
          )}
          <Button type="submit" disabled={submitting || awaitingLookup}>
            {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Save Schedule
          </Button>
        </div>
      </form>
    </Form>
  );
}

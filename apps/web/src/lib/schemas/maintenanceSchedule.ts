/**
 * Maintenance schedule form schemas.
 *
 * A schedule has two independent axes, because `recurrenceType` says which axes
 * the schedule is JUDGED ON, not how often it repeats:
 *  - `kind`: 'recurring' | 'oneTime'
 *  - `recurrenceType`: 'time' | 'mileage' | 'hybrid'
 *
 * The form validates in two steps: prune, then validate. `visibleFields` is the
 * only visibility rule; `pruneHidden` clears every field it hides, and
 * `scheduleFormSchema` checks what is left. The form keeps what the user typed,
 * while a hidden value can neither block submission nor reach the payload.
 *
 * One object with a superRefine rather than a discriminated union: zodResolver
 * over a union fights react-hook-form's single defaultValues object and the
 * shared categoryId / recurrenceType fields, and the form would have to remount
 * on every kind change to keep the resolver honest.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import type { Resolver } from 'react-hook-form';
import { z } from 'zod';
import { isValidDateOnly, recordInstantToDateOnly } from '../dateOnly';
import {
  dueFromLastDone,
  tracksMileage,
  tracksTime,
  type DuePoint,
  type TrackBy,
} from '../maintenanceDue';
import type { MaintenanceRecord } from '../../types/models/maintenanceRecord';

const recurrenceTypes = ['time', 'mileage', 'hybrid'] as const;
const scheduleKinds = ['recurring', 'oneTime'] as const;
const startOptions = ['record', 'manual', 'today', 'firstDue'] as const;

export const TRACK_BY_LABEL = 'Track by';
export const TRACK_BY_OPTIONS: ReadonlyArray<{ value: TrackBy; label: string }> = [
  { value: 'time', label: 'Time' },
  { value: 'mileage', label: 'Mileage' },
  { value: 'hybrid', label: 'Whichever comes first' },
];

const recurrenceType = z.enum(recurrenceTypes, { error: 'Choose what to track by' });

/** Longer intervals produce dates past year 9999, which cannot be encoded. */
const MAX_INTERVAL_MONTHS = 1200;

const intervalMonths = z
  .number({ error: 'Months must be a number' })
  .int('Months must be a whole number')
  .positive('Months must be greater than 0')
  .max(MAX_INTERVAL_MONTHS, 'Enter 1,200 months or fewer')
  .optional();

const intervalMiles = z
  .number({ error: 'Miles must be a number' })
  .int('Miles must be a whole number')
  .positive('Miles must be greater than 0')
  .optional();

const dueMileage = z
  .number({ error: 'Due odometer must be a number' })
  .int('Due odometer must be a whole number')
  .positive('Due odometer must be greater than 0')
  .optional();

const MISSING_INTERVAL_MONTHS = 'Enter how many months between services';
const MISSING_INTERVAL_MILES = 'Enter how many miles between services';
const MISSING_LAST_ODOMETER = 'Enter the odometer when this was last done';
const NEGATIVE_ODOMETER = 'Odometer cannot be negative';
const INVALID_DATE = 'Enter a valid date';

const lastOdometer = z
  .number({ error: 'Odometer must be a number' })
  .int('Odometer must be a whole number')
  .min(0, NEGATIVE_ODOMETER);

/** How a recurring schedule's first due point is worked out. */
export type StartOption = (typeof startOptions)[number];

export interface ScheduleFormValues {
  categoryId: string;
  kind: (typeof scheduleKinds)[number];
  recurrenceType: TrackBy;
  intervalMonths?: number;
  intervalMiles?: number;
  /** Remembers the category it was made for, so it lapses when that changes. */
  startChoice?: { categoryId: string; option: StartOption };
  /** YYYY-MM-DD */
  lastDoneDate?: string;
  lastDoneMileage?: number;
  /** Odometer readings typed for records that have none, keyed by record id. */
  recordMileages?: Record<string, number | undefined>;
  /** YYYY-MM-DD */
  dueDate?: string;
  dueMileage?: number;
}

/** The search for the chosen category's latest maintenance record. */
export interface RecordLookup {
  status: 'idle' | 'loading' | 'error' | 'ready';
  record: MaintenanceRecord | null;
}

export interface ScheduleFormContext {
  lookup: RecordLookup;
  /** Undefined means unknown; callers convert 0 to undefined. */
  currentMileage?: number;
  /** YYYY-MM-DD */
  today: string;
}

export interface VisibleFields {
  intervalMonths: boolean;
  intervalMiles: boolean;
  start: boolean;
  lastDoneDate: boolean;
  lastDoneMileage: boolean;
  recordMileages: boolean;
  dueDate: boolean;
  dueMileage: boolean;
}

export interface ScheduleSubmission {
  categoryId: string;
  recurrenceType: TrackBy;
  oneTime: boolean;
  intervalMonths?: number;
  intervalMiles?: number;
  /** YYYY-MM-DD */
  dueDate?: string;
  dueMileage?: number;
}

/** Undefined until there is a category and the lookup can support an option. */
export function resolveStartOption(
  choice: ScheduleFormValues['startChoice'],
  categoryId: string,
  lookup: RecordLookup,
): StartOption | undefined {
  if (!categoryId) return undefined;

  const chosen = choice?.categoryId === categoryId ? choice.option : undefined;
  if (lookup.status === 'ready') {
    if (chosen === undefined || chosen === 'record') {
      return lookup.record ? 'record' : 'today';
    }
    return chosen;
  }
  // A failed lookup still allows the options that do not depend on a record.
  if (lookup.status === 'error' && chosen !== 'record') return chosen;
  return undefined;
}

export function visibleFields(values: ScheduleFormValues, ctx: ScheduleFormContext): VisibleFields {
  const time = tracksTime(values.recurrenceType);
  const mileage = tracksMileage(values.recurrenceType);
  const recurring = values.kind === 'recurring';
  const option = recurring
    ? resolveStartOption(values.startChoice, values.categoryId, ctx.lookup)
    : undefined;
  const entersDuePoint = !recurring || option === 'firstDue';
  const { record } = ctx.lookup;

  return {
    intervalMonths: recurring && time,
    intervalMiles: recurring && mileage,
    start: recurring && values.categoryId !== '',
    lastDoneDate: option === 'manual' && time,
    lastDoneMileage: option === 'manual' && mileage,
    recordMileages:
      option === 'record' && mileage && record !== null && !(record.attributes.mileage > 0),
    dueDate: entersDuePoint && time,
    dueMileage: entersDuePoint && mileage,
  };
}

/** A copy of `values` with every hidden field cleared. */
export function pruneHidden(
  values: ScheduleFormValues,
  ctx: ScheduleFormContext,
): ScheduleFormValues {
  const visible = visibleFields(values, ctx);
  const recordId = ctx.lookup.record?.id;

  return {
    categoryId: values.categoryId,
    kind: values.kind,
    recurrenceType: values.recurrenceType,
    intervalMonths: visible.intervalMonths ? values.intervalMonths : undefined,
    intervalMiles: visible.intervalMiles ? values.intervalMiles : undefined,
    startChoice: visible.start ? values.startChoice : undefined,
    lastDoneDate: visible.lastDoneDate ? values.lastDoneDate : undefined,
    lastDoneMileage: visible.lastDoneMileage ? values.lastDoneMileage : undefined,
    recordMileages:
      visible.recordMileages && recordId !== undefined
        ? { [recordId]: values.recordMileages?.[recordId] }
        : undefined,
    dueDate: visible.dueDate ? values.dueDate : undefined,
    dueMileage: visible.dueMileage ? values.dueMileage : undefined,
  };
}

/** The schema for values that have already been through `pruneHidden`. */
export function scheduleFormSchema(ctx: ScheduleFormContext) {
  return z
    .object({
      categoryId: z.string().min(1, 'Category is required'),
      kind: z.enum(scheduleKinds, { error: 'Choose whether this repeats' }),
      recurrenceType,
      intervalMonths,
      intervalMiles,
      startChoice: z.object({ categoryId: z.string(), option: z.enum(startOptions) }).optional(),
      lastDoneDate: z.string().optional(),
      lastDoneMileage: lastOdometer.optional(),
      // Checked below: an issue nested under a record id would not reach the
      // field's message.
      recordMileages: z.record(z.string(), z.number().optional()).optional(),
      dueDate: z.string().optional(),
      dueMileage,
    })
    .superRefine((data, refinement) => {
      const visible = visibleFields(data, ctx);
      const addIssue = (field: keyof ScheduleFormValues, message: string) =>
        refinement.addIssue({ code: 'custom', path: [field], message });

      if (visible.intervalMonths && data.intervalMonths === undefined) {
        addIssue('intervalMonths', MISSING_INTERVAL_MONTHS);
      }
      if (visible.intervalMiles && data.intervalMiles === undefined) {
        addIssue('intervalMiles', MISSING_INTERVAL_MILES);
      }

      if (visible.start) {
        const option = resolveStartOption(data.startChoice, data.categoryId, ctx.lookup);
        if (option === undefined) {
          addIssue('startChoice', 'Choose when this was last done');
        } else if (
          option === 'today' &&
          tracksMileage(data.recurrenceType) &&
          ctx.currentMileage === undefined
        ) {
          addIssue(
            'startChoice',
            'This vehicle has no odometer reading. Log one first, or choose another option.',
          );
        }
      }

      if (visible.lastDoneDate) {
        if (!data.lastDoneDate) {
          addIssue('lastDoneDate', 'Enter the date this was last done');
        } else if (!isValidDateOnly(data.lastDoneDate)) {
          addIssue('lastDoneDate', INVALID_DATE);
        } else if (data.lastDoneDate > ctx.today) {
          addIssue('lastDoneDate', 'The last done date cannot be in the future');
        }
      }
      if (visible.lastDoneMileage && data.lastDoneMileage === undefined) {
        addIssue('lastDoneMileage', MISSING_LAST_ODOMETER);
      }

      if (visible.recordMileages && ctx.lookup.record) {
        const entered = data.recordMileages?.[ctx.lookup.record.id];
        if (entered === undefined) {
          addIssue('recordMileages', MISSING_LAST_ODOMETER);
        } else {
          const checked = lastOdometer.safeParse(entered);
          for (const issue of checked.error?.issues ?? []) {
            addIssue('recordMileages', issue.message);
          }
        }
      }

      const oneTime = data.kind === 'oneTime';
      if (visible.dueDate) {
        if (!data.dueDate) {
          addIssue('dueDate', oneTime ? 'Enter the due date' : 'Enter the first due date');
        } else if (!isValidDateOnly(data.dueDate)) {
          addIssue('dueDate', INVALID_DATE);
        }
      }
      if (visible.dueMileage && data.dueMileage === undefined) {
        addIssue('dueMileage', oneTime ? 'Enter the due odometer' : 'Enter the first due odometer');
      }
    });
}

export function maintenanceScheduleResolver(
  ctx: ScheduleFormContext,
): Resolver<ScheduleFormValues> {
  const validate: Resolver<ScheduleFormValues> = zodResolver(scheduleFormSchema(ctx));
  return (values, context, options) => validate(pruneHidden(values, ctx), context, options);
}

/** Null when `values` do not yet validate. */
export function evaluateSchedule(
  values: ScheduleFormValues,
  ctx: ScheduleFormContext,
): ScheduleSubmission | null {
  const parsed = scheduleFormSchema(ctx).safeParse(pruneHidden(values, ctx));
  if (!parsed.success) return null;

  const data = parsed.data;
  const submission = {
    categoryId: data.categoryId,
    recurrenceType: data.recurrenceType,
    oneTime: data.kind === 'oneTime',
    intervalMonths: data.intervalMonths,
    intervalMiles: data.intervalMiles,
  };

  const option = resolveStartOption(data.startChoice, data.categoryId, ctx.lookup);
  if (submission.oneTime || option === 'firstDue') {
    return { ...submission, dueDate: data.dueDate, dueMileage: data.dueMileage };
  }

  const due = dueFromLastDone(data.recurrenceType, lastDone(option, data, ctx), {
    months: data.intervalMonths,
    miles: data.intervalMiles,
  });
  if (!due) return null;
  return { ...submission, dueDate: due.date, dueMileage: due.mileage };
}

/** When and at what odometer the service was last done, according to `option`. */
function lastDone(
  option: StartOption | undefined,
  values: ScheduleFormValues,
  ctx: ScheduleFormContext,
): DuePoint {
  const { record } = ctx.lookup;
  if (option === 'record' && record) {
    const { performedAt, mileage } = record.attributes;
    return {
      date: recordInstantToDateOnly(performedAt),
      mileage: mileage > 0 ? mileage : values.recordMileages?.[record.id],
    };
  }
  if (option === 'manual') {
    return { date: values.lastDoneDate, mileage: values.lastDoneMileage };
  }
  if (option === 'today') {
    return { date: ctx.today, mileage: ctx.currentMileage };
  }
  return {};
}

/** The schema of the dialog in which every due point is typed by hand. */
export const maintenanceScheduleSchema = z
  .object({
    categoryId: z.string().min(1, 'Category is required'),
    kind: z.enum(scheduleKinds, { error: 'Choose whether this repeats' }),
    recurrenceType,
    intervalMonths,
    intervalMiles,
    /** YYYY-MM-DD from the date input; converted to RFC3339 at the call site. */
    dueDate: z.string().optional(),
    dueMileage: z
      .number({ error: 'Due odometer must be a number' })
      .int('Due odometer must be a whole number')
      .positive('Due odometer must be greater than 0')
      .optional(),
  })
  .superRefine((data, ctx) => {
    const coversTime = data.recurrenceType === 'time' || data.recurrenceType === 'hybrid';
    const coversMileage = data.recurrenceType === 'mileage' || data.recurrenceType === 'hybrid';
    const recurring = data.kind === 'recurring';

    if (coversTime) {
      if (recurring && !data.intervalMonths) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['intervalMonths'],
          message: 'Interval months is required for this recurrence type',
        });
      }
      if (!data.dueDate) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['dueDate'],
          message: recurring ? 'First due date is required' : 'Due date is required',
        });
      }
    }

    if (coversMileage) {
      if (recurring && !data.intervalMiles) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['intervalMiles'],
          message: 'Interval miles is required for this recurrence type',
        });
      }
      if (!data.dueMileage) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['dueMileage'],
          message: recurring ? 'First due odometer is required' : 'Due odometer is required',
        });
      }
    }

    if (!recurring) {
      if (data.intervalMonths) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['intervalMonths'],
          message: 'A one-time schedule cannot repeat',
        });
      }
      if (data.intervalMiles) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['intervalMiles'],
          message: 'A one-time schedule cannot repeat',
        });
      }
    }
  });

export type MaintenanceScheduleFormInput = z.infer<typeof maintenanceScheduleSchema>;

/**
 * Converting a completed one-time schedule into a recurring one. The category
 * is fixed and read-only, and the recurrence runs from the completion point the
 * completion flow already recorded — so there is no category field and no due
 * point to collect, only the recurrence type and its intervals.
 */
export const convertToRecurrenceSchema = z
  .object({
    recurrenceType,
    intervalMonths,
    intervalMiles,
  })
  .superRefine((data, ctx) => {
    const coversTime = data.recurrenceType === 'time' || data.recurrenceType === 'hybrid';
    const coversMileage = data.recurrenceType === 'mileage' || data.recurrenceType === 'hybrid';

    if (coversTime && !data.intervalMonths) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['intervalMonths'],
        message: MISSING_INTERVAL_MONTHS,
      });
    }
    if (coversMileage && !data.intervalMiles) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['intervalMiles'],
        message: MISSING_INTERVAL_MILES,
      });
    }
  });

export type ConvertToRecurrenceFormInput = z.infer<typeof convertToRecurrenceSchema>;

/**
 * Marking a schedule complete. The odometer is optional because the reading is
 * auto-filled from the vehicle's latest mileage and the user may clear it.
 */
export const completeScheduleSchema = z.object({
  date: z.string().min(1, 'Date is required'),
  latestMileage: z
    .number({ error: 'Odometer must be a number' })
    .int('Odometer must be a whole number')
    .min(0, 'Odometer cannot be negative')
    .optional(),
});

export type CompleteScheduleFormInput = z.infer<typeof completeScheduleSchema>;

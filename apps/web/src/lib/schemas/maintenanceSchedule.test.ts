import { describe, it, expect } from 'vitest';
import {
  maintenanceScheduleSchema,
  convertToRecurrenceSchema,
  evaluateSchedule,
  maintenanceScheduleResolver,
  pruneHidden,
  resolveStartOption,
  scheduleFormSchema,
  visibleFields,
  TRACK_BY_LABEL,
  TRACK_BY_OPTIONS,
  type RecordLookup,
  type ScheduleFormContext,
  type ScheduleFormValues,
  type StartOption,
} from './maintenanceSchedule';
import type { TrackBy } from '../maintenanceDue';
import type { MaintenanceRecord } from '../../types/models/maintenanceRecord';

const DUE_DATE = '2026-11-30';
const DUE_MILEAGE = 60000;

/**
 * The four-rule matrix from design §7:
 *
 * | kind      | covers time                                | covers mileage                                 |
 * | recurring | intervalMonths > 0 AND dueDate required    | intervalMiles > 0 AND dueMileage > 0 required  |
 * | oneTime   | dueDate required, intervalMonths forbidden | dueMileage > 0 required, intervalMiles forbidden |
 */
const recurringTime = {
  categoryId: 'cat-1',
  kind: 'recurring' as const,
  recurrenceType: 'time' as const,
  intervalMonths: 6,
  dueDate: DUE_DATE,
};

const oneTimeMileage = {
  categoryId: 'cat-1',
  kind: 'oneTime' as const,
  recurrenceType: 'mileage' as const,
  dueMileage: DUE_MILEAGE,
};

/** The first issue path, so a test can assert WHICH field was blamed. */
function firstIssuePath(input: unknown): string | undefined {
  const result = maintenanceScheduleSchema.safeParse(input);
  if (result.success) return undefined;
  return result.error.issues[0]?.path.join('.');
}

describe('maintenanceScheduleSchema — recurring', () => {
  it('accepts a complete time schedule', () => {
    expect(maintenanceScheduleSchema.safeParse(recurringTime).success).toBe(true);
  });

  it('requires intervalMonths for a time schedule', () => {
    const { intervalMonths, ...rest } = recurringTime;
    void intervalMonths;
    expect(firstIssuePath(rest)).toBe('intervalMonths');
  });

  it('requires a first-due date for a time schedule', () => {
    const { dueDate, ...rest } = recurringTime;
    void dueDate;
    expect(firstIssuePath(rest)).toBe('dueDate');
  });

  it('rejects a zero intervalMonths', () => {
    expect(
      maintenanceScheduleSchema.safeParse({ ...recurringTime, intervalMonths: 0 }).success,
    ).toBe(false);
  });

  it('requires intervalMiles for a mileage schedule', () => {
    expect(
      firstIssuePath({
        categoryId: 'cat-1',
        kind: 'recurring',
        recurrenceType: 'mileage',
        dueMileage: DUE_MILEAGE,
      }),
    ).toBe('intervalMiles');
  });

  it('rejects a zero intervalMiles', () => {
    expect(
      maintenanceScheduleSchema.safeParse({
        categoryId: 'cat-1',
        kind: 'recurring',
        recurrenceType: 'mileage',
        intervalMiles: 0,
        dueMileage: DUE_MILEAGE,
      }).success,
    ).toBe(false);
  });

  it('accepts a complete mileage schedule', () => {
    const result = maintenanceScheduleSchema.safeParse({
      categoryId: 'cat-1',
      kind: 'recurring',
      recurrenceType: 'mileage',
      intervalMiles: 5000,
      dueMileage: DUE_MILEAGE,
    });
    expect(result.success).toBe(true);
  });

  it('requires a first-due odometer for a mileage schedule', () => {
    expect(
      firstIssuePath({
        categoryId: 'cat-1',
        kind: 'recurring',
        recurrenceType: 'mileage',
        intervalMiles: 5000,
      }),
    ).toBe('dueMileage');
  });

  it('accepts a complete hybrid schedule', () => {
    const result = maintenanceScheduleSchema.safeParse({
      categoryId: 'cat-1',
      kind: 'recurring',
      recurrenceType: 'hybrid',
      intervalMonths: 6,
      intervalMiles: 5000,
      dueDate: DUE_DATE,
      dueMileage: DUE_MILEAGE,
    });
    expect(result.success).toBe(true);
  });

  it('rejects a hybrid schedule missing the mileage axis entirely', () => {
    const result = maintenanceScheduleSchema.safeParse({
      categoryId: 'cat-1',
      kind: 'recurring',
      recurrenceType: 'hybrid',
      intervalMonths: 6,
      dueDate: DUE_DATE,
    });
    expect(result.success).toBe(false);
  });

  it('does not require the mileage axis on a time schedule', () => {
    const result = maintenanceScheduleSchema.safeParse({
      ...recurringTime,
      intervalMiles: undefined,
      dueMileage: undefined,
    });
    expect(result.success).toBe(true);
  });
});

describe('maintenanceScheduleSchema — one-time', () => {
  it('accepts a mileage one-off with no interval', () => {
    expect(maintenanceScheduleSchema.safeParse(oneTimeMileage).success).toBe(true);
  });

  it('accepts a date one-off with no interval', () => {
    const result = maintenanceScheduleSchema.safeParse({
      categoryId: 'cat-1',
      kind: 'oneTime',
      recurrenceType: 'time',
      dueDate: DUE_DATE,
    });
    expect(result.success).toBe(true);
  });

  it('requires a due date on the time axis', () => {
    expect(firstIssuePath({ categoryId: 'cat-1', kind: 'oneTime', recurrenceType: 'time' })).toBe(
      'dueDate',
    );
  });

  it('requires a due odometer on the mileage axis', () => {
    expect(
      firstIssuePath({ categoryId: 'cat-1', kind: 'oneTime', recurrenceType: 'mileage' }),
    ).toBe('dueMileage');
  });

  it('rejects an intervalMonths on a one-time schedule', () => {
    const result = maintenanceScheduleSchema.safeParse({
      categoryId: 'cat-1',
      kind: 'oneTime',
      recurrenceType: 'time',
      dueDate: DUE_DATE,
      intervalMonths: 6,
    });
    expect(result.success).toBe(false);
  });

  it('rejects an intervalMiles on a one-time schedule', () => {
    const result = maintenanceScheduleSchema.safeParse({
      ...oneTimeMileage,
      intervalMiles: 5000,
    });
    expect(result.success).toBe(false);
  });

  it('accepts a hybrid one-off carrying both due points', () => {
    const result = maintenanceScheduleSchema.safeParse({
      categoryId: 'cat-1',
      kind: 'oneTime',
      recurrenceType: 'hybrid',
      dueDate: DUE_DATE,
      dueMileage: DUE_MILEAGE,
    });
    expect(result.success).toBe(true);
  });
});

describe('maintenanceScheduleSchema — shared fields', () => {
  it('requires categoryId', () => {
    const { categoryId, ...rest } = recurringTime;
    void categoryId;
    expect(maintenanceScheduleSchema.safeParse(rest).success).toBe(false);
  });

  it('requires kind', () => {
    const { kind, ...rest } = recurringTime;
    void kind;
    expect(maintenanceScheduleSchema.safeParse(rest).success).toBe(false);
  });

  it('rejects an unknown recurrenceType', () => {
    expect(
      maintenanceScheduleSchema.safeParse({ ...recurringTime, recurrenceType: 'once' }).success,
    ).toBe(false);
  });
});

describe('convertToRecurrenceSchema', () => {
  it('accepts a time recurrence with an interval', () => {
    expect(
      convertToRecurrenceSchema.safeParse({ recurrenceType: 'time', intervalMonths: 12 }).success,
    ).toBe(true);
  });

  it('requires intervalMonths for a time recurrence', () => {
    expect(convertToRecurrenceSchema.safeParse({ recurrenceType: 'time' }).success).toBe(false);
  });

  it('requires intervalMiles for a mileage recurrence', () => {
    expect(convertToRecurrenceSchema.safeParse({ recurrenceType: 'mileage' }).success).toBe(false);
  });

  it('requires both intervals for a hybrid recurrence', () => {
    expect(
      convertToRecurrenceSchema.safeParse({ recurrenceType: 'hybrid', intervalMonths: 12 }).success,
    ).toBe(false);
    expect(
      convertToRecurrenceSchema.safeParse({
        recurrenceType: 'hybrid',
        intervalMonths: 12,
        intervalMiles: 5000,
      }).success,
    ).toBe(true);
  });

  // The conversion dialog carries no category or due-point fields: the category
  // is fixed and read-only, and the anchor is being cleared, not set.
  it('does not require a categoryId or a due point', () => {
    expect(
      convertToRecurrenceSchema.safeParse({ recurrenceType: 'mileage', intervalMiles: 5000 })
        .success,
    ).toBe(true);
  });
});

describe('convertToRecurrenceSchema — missing interval messages', () => {
  it('asks for both intervals in plain words', () => {
    const result = convertToRecurrenceSchema.safeParse({ recurrenceType: 'hybrid' });
    expect(result.error?.issues.map((i) => i.message)).toEqual([
      'Enter how many months between services',
      'Enter how many miles between services',
    ]);
  });
});

function record(mileage: number | undefined = 63538): MaintenanceRecord {
  return {
    type: 'maintenance-records',
    id: 'r1',
    attributes: {
      vehicleId: 'v1',
      categoryId: 'c1',
      performedAt: '2026-11-03T00:00:00Z',
      mileage: mileage as number,
      cost: 0,
      createdAt: '2026-11-03T00:00:00Z',
    },
  };
}

/** `record()` would replace an explicit undefined with its default. */
function recordWithoutMileage(): MaintenanceRecord {
  const base = record();
  return { ...base, attributes: { ...base.attributes, mileage: undefined as unknown as number } };
}

const ready: RecordLookup = { status: 'ready', record: record() };
const readyEmpty: RecordLookup = { status: 'ready', record: null };
const loading: RecordLookup = { status: 'loading', record: null };
const failed: RecordLookup = { status: 'error', record: null };

const context: ScheduleFormContext = {
  lookup: ready,
  currentMileage: 65328,
  today: '2026-12-28',
};

const base: ScheduleFormValues = {
  categoryId: 'c1',
  kind: 'recurring',
  recurrenceType: 'hybrid',
  intervalMonths: 6,
  intervalMiles: 5000,
};

const choose = (option: StartOption, categoryId = 'c1') => ({ categoryId, option });

describe('track-by options', () => {
  it('labels the stored recurrence values', () => {
    expect(TRACK_BY_LABEL).toBe('Track by');
    expect(TRACK_BY_OPTIONS).toEqual([
      { value: 'time', label: 'Time' },
      { value: 'mileage', label: 'Mileage' },
      { value: 'hybrid', label: 'Whichever comes first' },
    ]);
  });
});

describe('resolveStartOption', () => {
  it.each<
    [string, ScheduleFormValues['startChoice'], string, RecordLookup, StartOption | undefined]
  >([
    ['no category', choose('manual'), '', ready, undefined],
    ['loading', choose('manual'), 'c1', loading, undefined],
    ['default with record', undefined, 'c1', ready, 'record'],
    ['default without record', undefined, 'c1', readyEmpty, 'today'],
    ['explicit manual', choose('manual'), 'c1', ready, 'manual'],
    ['choice for another category', choose('manual', 'c2'), 'c1', ready, 'record'],
    ['record chosen, none found', choose('record'), 'c1', readyEmpty, 'today'],
    ['record chosen, lookup failed', choose('record'), 'c1', failed, undefined],
    ['today chosen, lookup failed', choose('today'), 'c1', failed, 'today'],
    ['no choice, lookup failed', undefined, 'c1', failed, undefined],
  ])('%s', (_name, choice, categoryId, lookup, expected) => {
    expect(resolveStartOption(choice, categoryId, lookup)).toBe(expected);
  });
});

describe('visibleFields', () => {
  it('shows the start control, but nothing beneath it, while loading', () => {
    const visible = visibleFields(
      { ...base, startChoice: choose('manual') },
      { ...context, lookup: loading },
    );
    expect(visible).toEqual({
      intervalMonths: true,
      intervalMiles: true,
      start: true,
      lastDoneDate: false,
      lastDoneMileage: false,
      recordMileages: false,
      dueDate: false,
      dueMileage: false,
    });
  });

  it('shows only the due point for a one-time schedule', () => {
    expect(visibleFields({ ...base, kind: 'oneTime' }, context)).toEqual({
      intervalMonths: false,
      intervalMiles: false,
      start: false,
      lastDoneDate: false,
      lastDoneMileage: false,
      recordMileages: false,
      dueDate: true,
      dueMileage: true,
    });
  });
});

describe('pruneHidden', () => {
  it('clears hidden values without touching the input', () => {
    const values: ScheduleFormValues = {
      ...base,
      kind: 'oneTime',
      recurrenceType: 'time',
      startChoice: choose('manual'),
      lastDoneDate: '2026-10-15',
      dueDate: '2027-01-15',
      dueMileage: 60000,
    };
    const pruned = pruneHidden(values, context);
    expect(pruned).toEqual({
      categoryId: 'c1',
      kind: 'oneTime',
      recurrenceType: 'time',
      dueDate: '2027-01-15',
    });
    expect(values.dueMileage).toBe(60000);
    expect(values.intervalMonths).toBe(6);
  });

  it('reduces recordMileages to the current record', () => {
    const pruned = pruneHidden(
      { ...base, recordMileages: { r1: 63000, other: -5 } },
      { ...context, lookup: { status: 'ready', record: record(0) } },
    );
    expect(pruned.recordMileages).toEqual({ r1: 63000 });
  });
});

describe('evaluateSchedule', () => {
  const options: Array<[StartOption, Partial<ScheduleFormValues>, string, number]> = [
    ['record', {}, '2027-05-03', 68538],
    ['manual', { lastDoneDate: '2026-10-15', lastDoneMileage: 60000 }, '2027-04-15', 65000],
    ['today', {}, '2027-06-28', 70328],
    ['firstDue', { dueDate: '2027-02-01', dueMileage: 66000 }, '2027-02-01', 66000],
  ];
  const axes: TrackBy[] = ['time', 'mileage', 'hybrid'];
  const cases = options.flatMap(([option, entered, dueDate, dueMileage]) =>
    axes.map((axis) => ({ option, axis, entered, dueDate, dueMileage })),
  );

  it.each(cases)('$option tracked by $axis', ({ option, axis, entered, dueDate, dueMileage }) => {
    const time = axis !== 'mileage';
    const miles = axis !== 'time';
    const result = evaluateSchedule(
      { ...base, ...entered, recurrenceType: axis, startChoice: choose(option) },
      context,
    );
    expect(result).toEqual({
      categoryId: 'c1',
      recurrenceType: axis,
      oneTime: false,
      intervalMonths: time ? 6 : undefined,
      intervalMiles: miles ? 5000 : undefined,
      dueDate: time ? dueDate : undefined,
      dueMileage: miles ? dueMileage : undefined,
    });
  });

  it('takes a one-time due point as entered and drops stale intervals', () => {
    const result = evaluateSchedule(
      { ...base, kind: 'oneTime', dueDate: '2027-01-15', dueMileage: 60000 },
      context,
    );
    expect(result).toEqual({
      categoryId: 'c1',
      recurrenceType: 'hybrid',
      oneTime: true,
      intervalMonths: undefined,
      intervalMiles: undefined,
      dueDate: '2027-01-15',
      dueMileage: 60000,
    });
  });

  it('ignores invalid values in hidden fields', () => {
    const result = evaluateSchedule(
      {
        ...base,
        kind: 'oneTime',
        recurrenceType: 'mileage',
        intervalMiles: -5,
        lastDoneMileage: -5,
        dueDate: 'junk',
        dueMileage: 60000,
      },
      context,
    );
    expect(result?.dueMileage).toBe(60000);
    expect(result?.dueDate).toBeUndefined();
  });

  it.each([
    ['zero', record(0)],
    ['absent', recordWithoutMileage()],
  ])('asks for the odometer when the record mileage is %s', (_name, found) => {
    const ctx: ScheduleFormContext = { ...context, lookup: { status: 'ready', record: found } };
    expect(visibleFields(base, ctx).recordMileages).toBe(true);
    expect(evaluateSchedule(base, ctx)).toBeNull();
    expect(evaluateSchedule({ ...base, recordMileages: { r1: 63000 } }, ctx)?.dueMileage).toBe(
      68000,
    );
    expect(
      evaluateSchedule({ ...base, recordMileages: { r1: 63000, other: -5 } }, ctx)?.dueMileage,
    ).toBe(68000);

    const timeOnly: ScheduleFormValues = { ...base, recurrenceType: 'time' };
    expect(visibleFields(timeOnly, ctx).recordMileages).toBe(false);
    expect(evaluateSchedule(timeOnly, ctx)?.dueDate).toBe('2027-05-03');
  });

  it('accepts a last done odometer of zero', () => {
    const result = evaluateSchedule(
      {
        ...base,
        recurrenceType: 'mileage',
        intervalMiles: 1000,
        startChoice: choose('manual'),
        lastDoneMileage: 0,
      },
      context,
    );
    expect(result?.dueMileage).toBe(1000);
  });

  it.each<[string, ScheduleFormValues, ScheduleFormContext]>([
    ['no category', { ...base, categoryId: '' }, context],
    ['loading', base, { ...context, lookup: loading }],
    ['a missing interval', { ...base, intervalMonths: undefined }, context],
  ])('is null with %s', (_name, values, ctx) => {
    expect(evaluateSchedule(values, ctx)).toBeNull();
  });
});

describe('scheduleFormSchema', () => {
  function issues(values: ScheduleFormValues, ctx: ScheduleFormContext = context) {
    const result = scheduleFormSchema(ctx).safeParse(pruneHidden(values, ctx));
    return (result.error?.issues ?? []).map((i) => [i.path.join('.'), i.message]);
  }

  const noRecordMileage: ScheduleFormContext = {
    ...context,
    lookup: { status: 'ready', record: record(0) },
  };
  const manual: ScheduleFormValues = {
    ...base,
    startChoice: choose('manual'),
    lastDoneDate: '2026-10-15',
    lastDoneMileage: 60000,
  };
  const firstDue: ScheduleFormValues = {
    ...base,
    startChoice: choose('firstDue'),
    dueDate: '2027-02-01',
    dueMileage: 66000,
  };
  const oneTime: ScheduleFormValues = {
    ...base,
    kind: 'oneTime',
    dueDate: '2027-02-01',
    dueMileage: 66000,
  };
  const enterLastOdometer = 'Enter the odometer when this was last done';

  it.each<[string, ScheduleFormValues, ScheduleFormContext, string, string]>([
    ['no category', { ...base, categoryId: '' }, context, 'categoryId', 'Category is required'],
    [
      'months missing',
      { ...base, intervalMonths: undefined },
      context,
      'intervalMonths',
      'Enter how many months between services',
    ],
    [
      'miles missing',
      { ...base, intervalMiles: undefined },
      context,
      'intervalMiles',
      'Enter how many miles between services',
    ],
    [
      'months too large',
      { ...base, intervalMonths: 999999 },
      context,
      'intervalMonths',
      'Enter 1,200 months or fewer',
    ],
    [
      'failed lookup, no choice',
      base,
      { ...context, lookup: failed },
      'startChoice',
      'Choose when this was last done',
    ],
    [
      'today with unknown odometer',
      { ...base, startChoice: choose('today') },
      { ...context, currentMileage: undefined },
      'startChoice',
      'This vehicle has no odometer reading. Log one first, or choose another option.',
    ],
    [
      'last done date missing',
      { ...manual, lastDoneDate: undefined },
      context,
      'lastDoneDate',
      'Enter the date this was last done',
    ],
    [
      'last done date in the future',
      { ...manual, lastDoneDate: '2026-12-29' },
      context,
      'lastDoneDate',
      'The last done date cannot be in the future',
    ],
    [
      'last done odometer missing',
      { ...manual, lastDoneMileage: undefined },
      context,
      'lastDoneMileage',
      enterLastOdometer,
    ],
    [
      'last done odometer negative',
      { ...manual, lastDoneMileage: -1 },
      context,
      'lastDoneMileage',
      'Odometer cannot be negative',
    ],
    ['record odometer missing', base, noRecordMileage, 'recordMileages', enterLastOdometer],
    [
      'record odometer negative',
      { ...base, recordMileages: { r1: -1 } },
      noRecordMileage,
      'recordMileages',
      'Odometer cannot be negative',
    ],
    [
      'first due date missing',
      { ...firstDue, dueDate: undefined },
      context,
      'dueDate',
      'Enter the first due date',
    ],
    [
      'one-time date missing',
      { ...oneTime, dueDate: '' },
      context,
      'dueDate',
      'Enter the due date',
    ],
    [
      'first due odometer missing',
      { ...firstDue, dueMileage: undefined },
      context,
      'dueMileage',
      'Enter the first due odometer',
    ],
    [
      'one-time odometer missing',
      { ...oneTime, dueMileage: undefined },
      context,
      'dueMileage',
      'Enter the due odometer',
    ],
    [
      'due odometer zero',
      { ...oneTime, dueMileage: 0 },
      context,
      'dueMileage',
      'Due odometer must be greater than 0',
    ],
    [
      'impossible last done date',
      { ...manual, lastDoneDate: '2027-02-30' },
      context,
      'lastDoneDate',
      'Enter a valid date',
    ],
    [
      'impossible due date',
      { ...oneTime, dueDate: '2027-02-30' },
      context,
      'dueDate',
      'Enter a valid date',
    ],
  ])('%s', (_name, values, ctx, path, message) => {
    expect(issues(values, ctx)).toEqual([[path, message]]);
  });

  it('accepts a due date in the past', () => {
    expect(issues({ ...oneTime, dueDate: '2020-01-01' })).toEqual([]);
  });
});

describe('maintenanceScheduleResolver', () => {
  const resolve = (values: ScheduleFormValues) =>
    maintenanceScheduleResolver(context)(values, undefined, {
      fields: {},
      shouldUseNativeValidation: false,
    });

  it('does not let a hidden value block submission', async () => {
    const result = await resolve({ ...base, lastDoneMileage: -5, dueDate: 'junk' });
    expect(result.errors).toEqual({});
  });

  it('reports errors on visible fields', async () => {
    const result = await resolve({ ...base, intervalMiles: undefined });
    expect(result.errors.intervalMiles?.message).toBe('Enter how many miles between services');
  });
});

import { describe, it, expect } from 'vitest';
import {
  convertToRecurrenceSchema,
  editScheduleValues,
  evaluateSchedule,
  maintenanceScheduleResolver,
  pruneHidden,
  resolveStartOption,
  scheduleFormSchema,
  toSchedulePatch,
  visibleFields,
  TRACK_BY_LABEL,
  TRACK_BY_OPTIONS,
  type RecordLookup,
  type ScheduleFormContext,
  type ScheduleFormValues,
  type ScheduleSubmission,
  type StartOption,
} from './maintenanceSchedule';
import type { TrackBy } from '../maintenanceDue';
import type { MaintenanceRecord } from '../../types/models/maintenanceRecord';
import type {
  MaintenanceSchedule,
  MaintenanceScheduleAttributes,
} from '../../types/models/maintenanceSchedule';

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

describe('convertToRecurrenceSchema — interval limit', () => {
  it('rejects more than 1,200 months', () => {
    const result = convertToRecurrenceSchema.safeParse({
      recurrenceType: 'time',
      intervalMonths: 1201,
    });
    expect(result.error?.issues.map((i) => i.message)).toEqual(['Enter 1,200 months or fewer']);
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
      { ...base, intervalMonths: 1201 },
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
      'record odometer not whole',
      { ...base, recordMileages: { r1: 63000.5 } },
      noRecordMileage,
      'recordMileages',
      'Odometer must be a whole number',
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

  it('accepts 1,200 months', () => {
    expect(issues({ ...base, intervalMonths: 1200 })).toEqual([]);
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

function schedule(overrides: Partial<MaintenanceScheduleAttributes> = {}): MaintenanceSchedule {
  return {
    type: 'maintenanceSchedules',
    id: 's1',
    attributes: {
      vehicleId: 'v1',
      categoryId: 'c1',
      recurrenceType: 'hybrid',
      intervalMonths: 6,
      intervalMiles: 5000,
      oneTime: false,
      lastCompletedDate: '2026-06-01T00:00:00Z',
      lastCompletedMileage: 60000,
      status: 'ok',
      severity: 'informational',
      active: true,
      ...overrides,
    },
  };
}

describe('resolveStartOption in edit mode', () => {
  it.each(
    (['firstDue', 'manual', 'today'] as const).flatMap((option) =>
      [loading, failed, ready].map((lookup) => ({ option, status: lookup.status, lookup })),
    ),
  )('honors $option while the lookup is $status', ({ option, lookup }) => {
    expect(resolveStartOption(choose(option), 'c1', lookup, 'edit')).toBe(option);
  });

  it.each([loading, failed])('cannot use a record while the lookup is $status', (lookup) => {
    expect(resolveStartOption(choose('record'), 'c1', lookup, 'edit')).toBeUndefined();
  });
});

describe('editScheduleValues', () => {
  it('starts from the current intervals and due point', () => {
    expect(editScheduleValues(schedule())).toMatchObject({
      categoryId: 'c1',
      kind: 'recurring',
      recurrenceType: 'hybrid',
      intervalMonths: 6,
      intervalMiles: 5000,
      startChoice: { categoryId: 'c1', option: 'firstDue' },
      dueDate: '2026-12-01',
      dueMileage: 65000,
    });
  });

  it('has no intervals for a one-time schedule', () => {
    const values = editScheduleValues(
      schedule({
        oneTime: true,
        intervalMonths: undefined,
        intervalMiles: undefined,
        dueDate: '2027-03-01T00:00:00Z',
        dueMileage: 70000,
      }),
    );
    expect(values.kind).toBe('oneTime');
    expect(values.intervalMonths).toBeUndefined();
    expect(values.intervalMiles).toBeUndefined();
  });
});

describe('toSchedulePatch', () => {
  const timed = schedule({
    recurrenceType: 'time',
    intervalMiles: undefined,
    lastCompletedDate: '2026-06-01T15:30:00Z',
    lastCompletedMileage: undefined,
  });
  const submitted: ScheduleSubmission = {
    categoryId: 'c1',
    recurrenceType: 'time',
    oneTime: false,
    intervalMonths: 6,
    dueDate: '2026-12-01',
  };

  it('keeps the original instant when the due day is unchanged', () => {
    expect(toSchedulePatch(submitted, timed)).toEqual({
      recurrenceType: 'time',
      intervalMonths: 6,
      intervalMiles: 0,
      dueDate: '2026-12-01T15:30:00Z',
      dueMileage: 0,
    });
  });

  it('sends a changed due day as UTC midnight', () => {
    expect(toSchedulePatch({ ...submitted, dueDate: '2027-01-05' }, timed).dueDate).toBe(
      '2027-01-05T00:00:00.000Z',
    );
  });

  it('clears the time axis when changed to mileage', () => {
    const patch = toSchedulePatch(
      {
        categoryId: 'c1',
        recurrenceType: 'mileage',
        oneTime: false,
        intervalMiles: 5000,
        dueMileage: 65000,
      },
      schedule(),
    );
    expect(patch.intervalMonths).toBe(0);
    expect(patch.dueDate).toBeNull();
  });

  it('clears the mileage axis when changed to time', () => {
    const patch = toSchedulePatch(submitted, schedule());
    expect(patch.intervalMiles).toBe(0);
    expect(patch.dueMileage).toBe(0);
  });

  it('sends no intervals for a one-time schedule', () => {
    const patch = toSchedulePatch(
      {
        categoryId: 'c1',
        recurrenceType: 'hybrid',
        oneTime: true,
        dueDate: '2027-03-01',
        dueMileage: 70000,
      },
      schedule({ oneTime: true, dueDate: '2027-03-01T00:00:00Z', dueMileage: 70000 }),
    );
    expect(patch).toMatchObject({
      intervalMonths: 0,
      intervalMiles: 0,
      dueDate: '2027-03-01T00:00:00Z',
      dueMileage: 70000,
    });
  });
});

describe('scheduleFormSchema in edit mode', () => {
  it('asks for the next due point', () => {
    const ctx: ScheduleFormContext = { ...context, mode: 'edit' };
    const values: ScheduleFormValues = { ...base, startChoice: choose('firstDue') };
    const result = scheduleFormSchema(ctx).safeParse(pruneHidden(values, ctx));

    expect(result.error?.issues.map((i) => [i.path.join('.'), i.message])).toEqual([
      ['dueDate', 'Enter the next due date'],
      ['dueMileage', 'Enter the next due odometer'],
    ]);
  });
});

describe('cleared number fields', () => {
  const cleared: ScheduleFormValues = {
    ...base,
    startChoice: choose('firstDue'),
    intervalMonths: null,
    intervalMiles: null,
    dueDate: '2027-04-01',
    dueMileage: null,
  };

  it('are asked for as missing, not rejected as the wrong type', async () => {
    const result = await maintenanceScheduleResolver(context)(cleared, undefined, {
      fields: {},
      shouldUseNativeValidation: false,
    });

    expect(result.errors).toMatchObject({
      intervalMonths: { message: 'Enter how many months between services' },
      intervalMiles: { message: 'Enter how many miles between services' },
      dueMileage: { message: 'Enter the first due odometer' },
    });
    expect(evaluateSchedule(cleared, context)).toBeNull();
  });

  it.each<[string, Partial<ScheduleFormValues>, RecordLookup]>([
    ['the last-done odometer', { startChoice: choose('manual'), lastDoneMileage: null }, ready],
    [
      "a record's odometer",
      { startChoice: choose('record'), recordMileages: { r1: null } },
      { status: 'ready', record: recordWithoutMileage() },
    ],
  ])('include %s', (_name, overrides, lookup) => {
    const ctx: ScheduleFormContext = { ...context, lookup };
    const values: ScheduleFormValues = {
      ...base,
      recurrenceType: 'mileage',
      intervalMiles: 5000,
      ...overrides,
    };
    const result = scheduleFormSchema(ctx).safeParse(pruneHidden(values, ctx));

    expect(result.error?.issues.map((i) => i.message)).toEqual([
      'Enter the odometer when this was last done',
    ]);
  });
});

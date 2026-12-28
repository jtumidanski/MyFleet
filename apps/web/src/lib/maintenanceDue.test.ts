import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type {
  MaintenanceSchedule,
  MaintenanceScheduleAttributes,
} from '../types/models/maintenanceSchedule';
import {
  assessDuePoint,
  currentDueInstant,
  currentDuePoint,
  recurrenceSentence,
  describeDuePoint,
  dueFromLastDone,
  tracksMileage,
  tracksTime,
  type DuePoint,
} from './maintenanceDue';

const NOW = new Date('2026-12-28T12:00:00Z');

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('tracksTime / tracksMileage', () => {
  it.each([
    ['time', true, false],
    ['mileage', false, true],
    ['hybrid', true, true],
  ] as const)('%s', (trackBy, time, mileage) => {
    expect(tracksTime(trackBy)).toBe(time);
    expect(tracksMileage(trackBy)).toBe(mileage);
  });
});

describe('dueFromLastDone', () => {
  it('adds miles to the last-done odometer', () => {
    expect(dueFromLastDone('mileage', { mileage: 63538 }, { miles: 5000 })).toEqual({
      mileage: 68538,
    });
  });

  it('adds months to the last-done date and ignores the odometer', () => {
    expect(dueFromLastDone('time', { date: '2027-01-31', mileage: 1 }, { months: 1 })).toEqual({
      date: '2027-03-03',
    });
  });

  it('gives both axes for hybrid, treating a zero odometer as real', () => {
    expect(
      dueFromLastDone('hybrid', { date: '2026-11-03', mileage: 0 }, { months: 6, miles: 1000 }),
    ).toEqual({ date: '2027-05-03', mileage: 1000 });
  });

  const lastDone = { date: '2026-11-03', mileage: 100 };
  const interval = { months: 6, miles: 1000 };

  it.each([
    ['date', { mileage: 100 }, interval],
    ['months', lastDone, { miles: 1000 }],
    ['mileage', { date: '2026-11-03' }, interval],
    ['miles', lastDone, { months: 6 }],
  ])('is null for hybrid with the %s missing', (_name, done, every) => {
    expect(dueFromLastDone('hybrid', done, every)).toBeNull();
  });
});

describe('assessDuePoint', () => {
  it('is not overdue when the odometer equals the due mileage', () => {
    expect(assessDuePoint({ mileage: 65328 }, NOW, 65328)).toEqual({
      overdue: false,
      mileage: { overdue: false, miles: 0 },
    });
  });

  it('is overdue by the miles driven past the due mileage', () => {
    expect(assessDuePoint({ mileage: 63538 }, NOW, 65328)).toEqual({
      overdue: true,
      mileage: { overdue: true, miles: 1790 },
    });
  });

  it('does not assess mileage without an odometer reading', () => {
    const assessment = assessDuePoint({ mileage: 68538 }, NOW, undefined);
    expect(assessment.overdue).toBe(false);
    expect(assessment).not.toHaveProperty('mileage');
  });

  it.each([
    ['2026-12-28', 1],
    ['2026-12-16', 12],
  ])('is overdue for %s by %i days', (date, days) => {
    expect(assessDuePoint({ date }, NOW)).toEqual({
      overdue: true,
      time: { overdue: true, days },
    });
  });

  it('is not overdue exactly at UTC midnight of the due date', () => {
    vi.stubEnv('TZ', 'UTC');
    expect(assessDuePoint({ date: '2026-12-29' }, new Date('2026-12-29T00:00:00Z'))).toEqual({
      overdue: false,
      time: { overdue: false, days: 0 },
    });
  });

  it('is not overdue before UTC midnight of the due date, east of UTC', () => {
    vi.stubEnv('TZ', 'Pacific/Auckland');
    expect(assessDuePoint({ date: '2026-12-29' }, new Date('2026-12-28T20:00:00Z'))).toEqual({
      overdue: false,
      time: { overdue: false, days: 0 },
    });
  });

  it('is overdue after UTC midnight of the due date, west of UTC', () => {
    vi.stubEnv('TZ', 'America/Los_Angeles');
    expect(assessDuePoint({ date: '2026-12-29' }, new Date('2026-12-29T04:00:00Z'))).toEqual({
      overdue: true,
      time: { overdue: true, days: 1 },
    });
  });
});

describe('describeDuePoint', () => {
  // The day counts depend on which calendar day NOW falls on.
  beforeEach(() => {
    vi.stubEnv('TZ', 'UTC');
  });

  const describePoint = (due: DuePoint, currentMileage?: number) =>
    describeDuePoint(due, assessDuePoint(due, NOW, currentMileage));

  it.each<[string, DuePoint, number | undefined, string]>([
    ['mileage', { mileage: 68538 }, 65328, 'Next due at 68,538 mi, 3,210 mi from now'],
    ['time', { date: '2027-06-28' }, undefined, 'Next due Jun 28, 2027, 182 days from now'],
    ['one day away', { date: '2026-12-29' }, undefined, 'Next due Dec 29, 2026, 1 day from now'],
    [
      'both',
      { date: '2027-06-28', mileage: 68538 },
      65328,
      'Next due Jun 28, 2027 (182 days from now) or at 68,538 mi (3,210 mi from now), whichever comes first',
    ],
    ['odometer unknown', { mileage: 68538 }, undefined, 'Next due at 68,538 mi'],
    [
      'overdue mileage',
      { mileage: 63538 },
      65328,
      'This will be overdue immediately, by 1,790 mi. Next due at 63,538 mi.',
    ],
    [
      'overdue both',
      { date: '2026-12-16', mileage: 63538 },
      65328,
      'This will be overdue immediately, by 12 days and 1,790 mi. Next due Dec 16, 2026 or at 63,538 mi, whichever comes first.',
    ],
    [
      'hybrid with only mileage overdue',
      { date: '2027-06-28', mileage: 63538 },
      65328,
      'This will be overdue immediately, by 1,790 mi. Next due Jun 28, 2027 or at 63,538 mi, whichever comes first.',
    ],
  ])('%s', (_name, due, currentMileage, want) => {
    expect(describePoint(due, currentMileage)).toBe(want);
  });

  it('says today for zero days', () => {
    vi.stubEnv('TZ', 'Pacific/Auckland');
    const due = { date: '2026-12-29' };
    const assessment = assessDuePoint(due, new Date('2026-12-28T20:00:00Z'));
    expect(describeDuePoint(due, assessment)).toBe('Next due Dec 29, 2026, today');
  });

  it('takes the Due label for one-time schedules', () => {
    const due = { mileage: 68538 };
    expect(describeDuePoint(due, assessDuePoint(due, NOW, 65328), 'Due')).toBe(
      'Due at 68,538 mi, 3,210 mi from now',
    );
  });
});

function scheduleWith(attributes: Partial<MaintenanceScheduleAttributes>): MaintenanceSchedule {
  return {
    type: 'maintenanceSchedules',
    id: 's1',
    attributes: {
      vehicleId: 'v1',
      categoryId: 'c1',
      recurrenceType: 'hybrid',
      oneTime: false,
      status: 'ok',
      severity: 'informational',
      active: true,
      ...attributes,
    },
  };
}

describe('currentDuePoint', () => {
  const done = {
    intervalMonths: 6,
    intervalMiles: 5000,
    lastCompletedDate: '2026-06-01T15:30:00Z',
    lastCompletedMileage: 60000,
  };

  it.each<[string, Partial<MaintenanceScheduleAttributes>, DuePoint]>([
    ['arithmetic on both axes', done, { date: '2026-12-01', mileage: 65000 }],
    [
      'a date anchor beside mileage arithmetic',
      { ...done, dueDate: '2027-03-01T00:00:00Z' },
      { date: '2027-03-01', mileage: 65000 },
    ],
    [
      'a mileage anchor beside date arithmetic',
      { ...done, dueMileage: 70000 },
      { date: '2026-12-01', mileage: 70000 },
    ],
    ['time only', { ...done, recurrenceType: 'time', dueMileage: 70000 }, { date: '2026-12-01' }],
    [
      'mileage only',
      { ...done, recurrenceType: 'mileage', dueDate: '2027-03-01T00:00:00Z' },
      { mileage: 65000 },
    ],
    ['never completed, no anchor', { intervalMonths: 6, intervalMiles: 5000 }, {}],
    [
      'completed with no odometer reading',
      { ...done, lastCompletedMileage: undefined },
      { date: '2026-12-01', mileage: 5000 },
    ],
    ['one-time with no anchor', { ...done, oneTime: true }, {}],
    ['one-time with an anchor', { ...done, oneTime: true, dueMileage: 70000 }, { mileage: 70000 }],
  ])('%s', (_name, attributes, want) => {
    expect(currentDuePoint(scheduleWith(attributes))).toStrictEqual(want);
  });
});

describe('currentDueInstant', () => {
  it('keeps the time of day through the interval arithmetic', () => {
    const schedule = scheduleWith({
      recurrenceType: 'time',
      intervalMonths: 6,
      lastCompletedDate: '2026-06-01T15:30:00Z',
    });
    expect(currentDueInstant(schedule)).toBe('2026-12-01T15:30:00Z');
  });

  it('gives the stored anchor as it is', () => {
    const schedule = scheduleWith({ dueDate: '2027-03-01T08:15:00Z' });
    expect(currentDueInstant(schedule)).toBe('2027-03-01T08:15:00Z');
  });

  it('is undefined when time is not tracked', () => {
    const schedule = scheduleWith({
      recurrenceType: 'mileage',
      dueDate: '2027-03-01T00:00:00Z',
    });
    expect(currentDueInstant(schedule)).toBeUndefined();
  });
});

describe('recurrenceSentence', () => {
  it.each<[string, Partial<MaintenanceScheduleAttributes>, string]>([
    ['repeating', { recurrenceType: 'mileage', intervalMiles: 5000 }, 'Every 5,000 miles.'],
    [
      'completed one-time',
      { recurrenceType: 'time', oneTime: true, active: false },
      'Completed one-time schedule.',
    ],
    [
      'deactivated one-time that still has its due point',
      { recurrenceType: 'mileage', oneTime: true, active: false, dueMileage: 60000 },
      'At 60,000 miles.',
    ],
  ])('%s', (_name, attributes, want) => {
    expect(recurrenceSentence(scheduleWith(attributes))).toBe(want);
  });
});

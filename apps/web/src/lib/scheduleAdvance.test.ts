import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { describe, it, expect, vi, afterEach } from 'vitest';
import type {
  MaintenanceSchedule,
  MaintenanceScheduleAttributes,
} from '../types/models/maintenanceSchedule';
import type { DuePoint } from './maintenanceDue';
import {
  checkAdvance,
  matchingSchedules,
  scheduleOffers,
  type ServicePoint,
} from './scheduleAdvance';

interface Case {
  name: string;
  schedule: Partial<MaintenanceScheduleAttributes>;
  service: ServicePoint;
  reason: string;
  due: DuePoint;
}

// Shared with the server's TestCheckAdvance, so the two rules cannot drift.
const CASES = JSON.parse(
  readFileSync(
    resolve(
      dirname(fileURLToPath(import.meta.url)),
      '../../../fleet-service/internal/maintenanceschedule/testdata/advance_eligibility.json',
    ),
    'utf8',
  ),
) as Case[];

function scheduleWith(
  attributes: Partial<MaintenanceScheduleAttributes>,
  id = 's1',
): MaintenanceSchedule {
  return {
    type: 'maintenanceSchedules',
    id,
    attributes: {
      vehicleId: 'v1',
      categoryId: 'c1',
      recurrenceType: 'mileage',
      oneTime: false,
      status: 'ok',
      severity: 'informational',
      active: true,
      ...attributes,
    },
  };
}

const MILEAGE = scheduleWith({ intervalMiles: 5000, dueMileage: 68000 });
const POINT: ServicePoint = { date: '2026-10-26', mileage: 63538 };

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('checkAdvance', () => {
  it.each(CASES)('$name', ({ schedule, service, reason, due }) => {
    const check = checkAdvance(scheduleWith(schedule), service);
    expect(check.eligible ? '' : check.reason).toBe(reason);
    expect(check.due).toStrictEqual(due);
  });

  it.each(['', '0002-10-26', '12026-10-2'])('needs a date for "%s"', (date) => {
    const schedule = scheduleWith({
      recurrenceType: 'time',
      intervalMonths: 6,
      lastCompletedDate: '2026-06-01T00:00:00Z',
    });
    expect(checkAdvance(schedule, { date })).toStrictEqual({
      eligible: false,
      reason: 'needsDate',
      due: {},
    });
  });

  it('needs a reading when the mileage is absent', () => {
    expect(checkAdvance(MILEAGE, { date: '2026-10-26' })).toStrictEqual({
      eligible: false,
      reason: 'needsMileage',
      due: {},
    });
  });
});

describe('matchingSchedules', () => {
  const schedules = [
    scheduleWith({}, 'match'),
    scheduleWith({ active: false }, 'inactive'),
    scheduleWith({ categoryId: 'c2' }, 'other'),
    scheduleWith({ categoryId: '' }, 'blank'),
  ];

  it('keeps the active schedules of the category', () => {
    expect(matchingSchedules(schedules, 'c1').map((s) => s.id)).toEqual(['match']);
  });

  it('matches nothing before a category is chosen', () => {
    expect(matchingSchedules(schedules, '')).toEqual([]);
  });
});

describe('scheduleOffers', () => {
  const offer = (
    schedule: MaintenanceSchedule,
    point: ServicePoint,
    choices: Record<string, boolean> = {},
  ) => scheduleOffers([schedule], point, choices)[0]!;

  it('checks an eligible repeating schedule by default', () => {
    expect(offer(MILEAGE, POINT)).toStrictEqual({
      schedule: MILEAGE,
      checked: true,
      disabled: false,
      recurrence: 'Every 5,000 miles.',
      detail: 'Next due at 68,538 mi',
    });
  });

  it('disables an ineligible row even when it was chosen', () => {
    expect(offer(MILEAGE, { date: '2026-10-26' }, { s1: true })).toMatchObject({
      checked: false,
      disabled: true,
    });
  });

  it('remembers an unchecked row through an ineligible spell', () => {
    const choices = { s1: false };
    expect(offer(MILEAGE, POINT, choices)).toMatchObject({ checked: false, disabled: false });
    expect(offer(MILEAGE, { date: '2026-10-26' }, choices)).toMatchObject({ disabled: true });
    expect(offer(MILEAGE, POINT, choices)).toMatchObject({ checked: false, disabled: false });
  });

  describe('one-time default', () => {
    const oneTime = scheduleWith({
      oneTime: true,
      dueMileage: 70000,
      createdAt: '2026-10-26T02:00:00Z',
    });
    const on = (date: string) => ({ date, mileage: 60000 });

    it('is off for a service before the local day of creation', () => {
      vi.stubEnv('TZ', 'America/New_York');
      expect(offer(oneTime, on('2026-10-24'))).toMatchObject({ checked: false, disabled: false });
      expect(offer(oneTime, on('2026-10-24'), { s1: true })).toMatchObject({ checked: true });
    });

    it('is on from the local day of creation', () => {
      vi.stubEnv('TZ', 'America/New_York');
      expect(offer(oneTime, on('2026-10-25'))).toMatchObject({ checked: true });
    });

    it('is on when createdAt is missing', () => {
      const schedule = scheduleWith({ oneTime: true, dueMileage: 70000 });
      expect(offer(schedule, on('2020-01-01'))).toMatchObject({ checked: true });
    });
  });

  it.each<[string, Partial<MaintenanceScheduleAttributes>, ServicePoint, string]>([
    [
      'time',
      { recurrenceType: 'time', intervalMonths: 6 },
      { date: '2026-07-20' },
      'Next due Jan 20, 2027',
    ],
    [
      'hybrid',
      { recurrenceType: 'hybrid', intervalMonths: 12, intervalMiles: 5000 },
      { date: '2026-11-20', mileage: 69000 },
      'Next due Nov 20, 2027 or at 74,000 mi',
    ],
    [
      'one-time',
      { oneTime: true, dueMileage: 70000 },
      POINT,
      'This one-time schedule will be marked complete.',
    ],
    [
      'needsMileage',
      { intervalMiles: 5000 },
      { date: '2026-10-26' },
      'Enter the mileage to update this schedule.',
    ],
    [
      'needsDate',
      { recurrenceType: 'time', intervalMonths: 6 },
      { date: '' },
      'Enter the date to update this schedule.',
    ],
    [
      'beforeLastCompleted',
      { recurrenceType: 'time', intervalMonths: 6, lastCompletedDate: '2026-06-01T00:00:00Z' },
      { date: '2026-05-31' },
      'This service is older than the last one recorded.',
    ],
    [
      'movesDueEarlier on mileage',
      { intervalMiles: 5000, dueMileage: 70000 },
      { date: '2026-10-26', mileage: 64999 },
      'This would move the next due point earlier, from 70,000 mi to 69,999 mi.',
    ],
    [
      'movesDueEarlier on mileage of a hybrid',
      {
        recurrenceType: 'hybrid',
        intervalMonths: 12,
        intervalMiles: 5000,
        lastCompletedDate: '2026-01-01T00:00:00Z',
        lastCompletedMileage: 60000,
      },
      { date: '2026-03-01', mileage: 59000 },
      'This would move the next due point earlier, from 65,000 mi to 64,000 mi.',
    ],
    [
      'movesDueEarlier on both axes',
      {
        recurrenceType: 'hybrid',
        intervalMonths: 6,
        intervalMiles: 5000,
        dueDate: '2027-03-01T00:00:00Z',
        dueMileage: 70000,
      },
      { date: '2026-08-01', mileage: 62000 },
      'This would move the next due point earlier, from Mar 1, 2027 or 70,000 mi to Feb 1, 2027 or 67,000 mi.',
    ],
  ])('words the %s row', (_name, attributes, point, want) => {
    expect(offer(scheduleWith(attributes), point).detail).toBe(want);
  });
});

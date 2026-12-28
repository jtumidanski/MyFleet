import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  addMonths,
  apiDateToDateOnly,
  formatDateOnly,
  isValidDateOnly,
  recordInstantToDateOnly,
  todayDateOnly,
} from './dateOnly';

const ZONES = ['America/Los_Angeles', 'Pacific/Auckland'];

afterEach(() => {
  vi.unstubAllEnvs();
});

describe.each(ZONES)('in %s', (zone) => {
  // The server computes the next due date with the same month arithmetic;
  // apps/fleet-service/internal/maintenanceschedule/recurrence_test.go holds
  // this same table (TestNextDue_monthEndVectors). Change both together.
  it.each([
    ['2027-01-31', 1, '2027-03-03'],
    ['2028-01-31', 1, '2028-03-02'],
    ['2026-08-31', 6, '2027-03-03'],
    ['2028-02-29', 12, '2029-03-01'],
    ['2026-12-15', 1, '2027-01-15'],
  ])('addMonths(%s, %i) is %s', (start, months, want) => {
    vi.stubEnv('TZ', zone);
    expect(addMonths(start, months)).toBe(want);
  });

  it('keeps an API calendar date on its own day', () => {
    vi.stubEnv('TZ', zone);
    expect(apiDateToDateOnly('2027-01-15T00:00:00Z')).toBe('2027-01-15');
  });

  it('reads a UTC-midnight record as that calendar day', () => {
    vi.stubEnv('TZ', zone);
    expect(recordInstantToDateOnly('2026-11-03T00:00:00Z')).toBe('2026-11-03');
  });

  it('formats a calendar date without shifting it', () => {
    vi.stubEnv('TZ', zone);
    expect(formatDateOnly('2027-06-28')).toBe('Jun 28, 2027');
  });
});

describe('isValidDateOnly', () => {
  it.each(['2028-02-29', '1900-01-01'])('accepts %s', (s) => {
    expect(isValidDateOnly(s)).toBe(true);
  });

  it.each(['2027-02-29', '0002-01-01', '1899-12-31', '12026-01-01', '2026-1-1', ''])(
    'rejects "%s"',
    (s) => {
      expect(isValidDateOnly(s)).toBe(false);
    },
  );
});

describe('todayDateOnly', () => {
  it.each([
    ['America/Los_Angeles', '2026-12-28'],
    ['Pacific/Auckland', '2026-12-29'],
  ])('is the local day in %s', (zone, want) => {
    vi.stubEnv('TZ', zone);
    expect(todayDateOnly(new Date('2026-12-29T04:00:00Z'))).toBe(want);
  });
});

describe('recordInstantToDateOnly', () => {
  it.each([
    ['America/Los_Angeles', '2026-11-04T03:00:00Z', '2026-11-03'],
    ['Pacific/Auckland', '2026-11-03T20:00:00Z', '2026-11-04'],
  ])('reads a typed instant as the local day in %s', (zone, iso, want) => {
    vi.stubEnv('TZ', zone);
    expect(recordInstantToDateOnly(iso)).toBe(want);
  });
});

/**
 * Where a maintenance schedule next falls due, and how far away that is. The
 * overdue predicates match the server's.
 */
import { addMonths, formatDateOnly, todayDateOnly } from './dateOnly';

export type TrackBy = 'time' | 'mileage' | 'hybrid';

export interface DuePoint {
  date?: string;
  mileage?: number;
}

export interface DueAssessment {
  overdue: boolean;
  /** `days` is how far past due when overdue, otherwise how far ahead. */
  time?: { overdue: boolean; days: number };
  /** `miles` is how far past due when overdue, otherwise how far ahead. */
  mileage?: { overdue: boolean; miles: number };
}

const MS_PER_DAY = 86_400_000;

export function tracksTime(t: TrackBy): boolean {
  return t !== 'mileage';
}

export function tracksMileage(t: TrackBy): boolean {
  return t !== 'time';
}

/** Null when an input that a tracked axis needs is missing. */
export function dueFromLastDone(
  trackBy: TrackBy,
  lastDone: DuePoint,
  interval: { months?: number; miles?: number },
): DuePoint | null {
  const due: DuePoint = {};

  if (tracksTime(trackBy)) {
    if (lastDone.date === undefined || interval.months === undefined) return null;
    due.date = addMonths(lastDone.date, interval.months);
  }
  if (tracksMileage(trackBy)) {
    if (lastDone.mileage === undefined || interval.miles === undefined) return null;
    due.mileage = lastDone.mileage + interval.miles;
  }

  return due;
}

function assessDate(date: string, now: Date): { overdue: boolean; days: number } {
  const elapsed = now.getTime() - Date.parse(date);
  if (elapsed > 0) {
    return { overdue: true, days: Math.max(1, Math.floor(elapsed / MS_PER_DAY)) };
  }
  const days = (Date.parse(date) - Date.parse(todayDateOnly(now))) / MS_PER_DAY;
  return { overdue: false, days };
}

/** An axis that cannot be judged (no odometer reading) is left out. */
export function assessDuePoint(due: DuePoint, now: Date, currentMileage?: number): DueAssessment {
  const assessment: DueAssessment = { overdue: false };

  if (due.date !== undefined) {
    assessment.time = assessDate(due.date, now);
  }
  if (due.mileage !== undefined && currentMileage !== undefined) {
    assessment.mileage = {
      overdue: currentMileage > due.mileage,
      miles: Math.abs(due.mileage - currentMileage),
    };
  }
  assessment.overdue = Boolean(assessment.time?.overdue || assessment.mileage?.overdue);

  return assessment;
}

function formatMiles(miles: number): string {
  return `${miles.toLocaleString()} mi`;
}

function formatDaysAhead(days: number): string {
  if (days === 0) return 'today';
  return `${days} ${days === 1 ? 'day' : 'days'} from now`;
}

/** One sentence for the form preview; `label` is `Due` for one-time schedules. */
export function describeDuePoint(
  due: DuePoint,
  assessment: DueAssessment,
  label: 'Next due' | 'Due' = 'Next due',
): string {
  const date = due.date === undefined ? undefined : formatDateOnly(due.date);
  const mileage = due.mileage === undefined ? undefined : formatMiles(due.mileage);
  const both = date !== undefined && mileage !== undefined;
  const suffix = both ? ', whichever comes first' : '';

  if (assessment.overdue) {
    const by: string[] = [];
    if (assessment.time?.overdue) {
      const { days } = assessment.time;
      by.push(`${days} ${days === 1 ? 'day' : 'days'}`);
    }
    if (assessment.mileage?.overdue) {
      by.push(formatMiles(assessment.mileage.miles));
    }
    const points: string[] = [];
    if (date !== undefined) points.push(date);
    if (mileage !== undefined) points.push(`at ${mileage}`);
    return `This will be overdue immediately, by ${by.join(' and ')}. ${label} ${points.join(' or ')}${suffix}.`;
  }

  const daysAhead = assessment.time && formatDaysAhead(assessment.time.days);
  const milesAhead = assessment.mileage && `${formatMiles(assessment.mileage.miles)} from now`;
  // With two points the distances are parenthesized so the "or" stays readable.
  const distance = (text: string | undefined) => {
    if (text === undefined) return '';
    return both ? ` (${text})` : `, ${text}`;
  };

  const points: string[] = [];
  if (date !== undefined) points.push(`${date}${distance(daysAhead)}`);
  if (mileage !== undefined) points.push(`at ${mileage}${distance(milesAhead)}`);
  return `${label} ${points.join(' or ')}${suffix}`;
}

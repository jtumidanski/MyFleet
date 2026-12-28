/**
 * Where a maintenance schedule next falls due, and how far away that is. The
 * overdue predicates match the server's.
 */
import { formatMileage } from '@myfleet/ui-components';
import type { MaintenanceSchedule } from '../types/models/maintenanceSchedule';
import {
  addMonths,
  apiDateToDateOnly,
  formatDateOnly,
  MS_PER_DAY,
  todayDateOnly,
  toUtcMillis,
} from './dateOnly';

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
  const elapsed = now.getTime() - toUtcMillis(date);
  if (elapsed > 0) {
    return { overdue: true, days: Math.max(1, Math.floor(elapsed / MS_PER_DAY)) };
  }
  const days = (toUtcMillis(date) - toUtcMillis(todayDateOnly(now))) / MS_PER_DAY;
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
  const mileage = due.mileage === undefined ? undefined : formatMileage(due.mileage);
  const both = date !== undefined && mileage !== undefined;
  const suffix = both ? ', whichever comes first' : '';

  if (assessment.overdue) {
    const by: string[] = [];
    if (assessment.time?.overdue) {
      const { days } = assessment.time;
      by.push(`${days} ${days === 1 ? 'day' : 'days'}`);
    }
    if (assessment.mileage?.overdue) {
      by.push(formatMileage(assessment.mileage.miles));
    }
    const points: string[] = [];
    if (date !== undefined) points.push(date);
    if (mileage !== undefined) points.push(`at ${mileage}`);
    return `This will be overdue immediately, by ${by.join(' and ')}. ${label} ${points.join(' or ')}${suffix}.`;
  }

  const daysAhead = assessment.time && formatDaysAhead(assessment.time.days);
  const milesAhead = assessment.mileage && `${formatMileage(assessment.mileage.miles)} from now`;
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

/**
 * The instant a schedule next falls due on the time axis: the stored anchor,
 * else the last completion plus the interval, keeping its time of day. This
 * mirrors the server's `NextDue`.
 */
export function currentDueInstant(schedule: MaintenanceSchedule): string | undefined {
  const { recurrenceType, oneTime, dueDate, lastCompletedDate, intervalMonths } =
    schedule.attributes;
  if (!tracksTime(recurrenceType as TrackBy)) return undefined;
  if (dueDate) return dueDate;
  if (oneTime || !lastCompletedDate) return undefined;
  const day = addMonths(apiDateToDateOnly(lastCompletedDate), intervalMonths ?? 0);
  return `${day}${lastCompletedDate.slice(day.length)}`;
}

/**
 * Where a schedule stands due now, on the axes it tracks. A completion with no
 * odometer reading counts from zero, as on the server.
 */
export function currentDuePoint(schedule: MaintenanceSchedule): DuePoint {
  const {
    recurrenceType,
    oneTime,
    dueMileage,
    lastCompletedDate,
    lastCompletedMileage,
    intervalMiles,
  } = schedule.attributes;
  const due: DuePoint = {};

  const instant = currentDueInstant(schedule);
  if (instant !== undefined) {
    due.date = apiDateToDateOnly(instant);
  }
  if (tracksMileage(recurrenceType as TrackBy)) {
    const completed = Boolean(lastCompletedDate) || lastCompletedMileage !== undefined;
    if (dueMileage) {
      due.mileage = dueMileage;
    } else if (!oneTime && completed) {
      due.mileage = (lastCompletedMileage ?? 0) + (intervalMiles ?? 0);
    }
  }

  return due;
}

/**
 * The recurrence line answers "when is this due, and does it repeat".
 *
 * A one-time schedule has no interval to state, so it states its due point
 * instead, reading `dueDate` / `dueMileage` directly rather than through
 * `nextDue*`. That is deliberate: `nextDue*` is refreshed by the hourly recompute and can lag the
 * anchor the user just chose.
 */
export function recurrenceLine(schedule: MaintenanceSchedule): string {
  const { recurrenceType, intervalMonths, intervalMiles, oneTime, dueDate, dueMileage } =
    schedule.attributes;

  const parts: string[] = [];
  if (oneTime) {
    if (dueDate) parts.push(`due ${formatDateOnly(apiDateToDateOnly(dueDate))}`);
    if (dueMileage) parts.push(`at ${dueMileage.toLocaleString()} miles`);
  } else {
    if (intervalMonths) {
      parts.push(`every ${intervalMonths} month${intervalMonths === 1 ? '' : 's'}`);
    }
    if (intervalMiles) {
      parts.push(`every ${intervalMiles.toLocaleString()} miles`);
    }
  }
  return parts.length > 0 ? parts.join(' · ') : recurrenceType;
}

/** `recurrenceLine` as a sentence, for text that reads on after it. */
export function recurrenceSentence(schedule: MaintenanceSchedule): string {
  const { oneTime, active, dueDate, dueMileage } = schedule.attributes;
  // Completing a one-time schedule clears its due point, which would leave the
  // line with nothing but the recurrence type.
  if (oneTime && !active && !dueDate && !dueMileage) return 'Completed one-time schedule.';
  const line = recurrenceLine(schedule);
  return `${line.charAt(0).toUpperCase()}${line.slice(1)}.`;
}

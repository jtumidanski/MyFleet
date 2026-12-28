/**
 * Which maintenance schedules a logged service may advance. `checkAdvance`
 * mirrors apps/fleet-service/internal/maintenanceschedule/eligibility.go, and
 * both are tested against its testdata/advance_eligibility.json. The server has
 * the final say.
 */
import { formatMileage } from '@myfleet/ui-components';
import type { MaintenanceSchedule } from '../types/models/maintenanceSchedule';
import { apiDateToDateOnly, formatDateOnly, isValidDateOnly, todayDateOnly } from './dateOnly';
import {
  currentDuePoint,
  dueFromLastDone,
  recurrenceSentence,
  tracksMileage,
  type DuePoint,
  type TrackBy,
} from './maintenanceDue';

/** When a logged service happened and what the odometer read. */
export interface ServicePoint {
  /** `YYYY-MM-DD` */
  date: string;
  mileage?: number;
}

export type AdvanceReason =
  'needsMileage' | 'needsDate' | 'beforeLastCompleted' | 'movesDueEarlier';

/**
 * `due` is where the schedule would next fall due. It is filled for a refusal
 * too, so the reason can name it, and is empty for a one-time schedule or a
 * missing input.
 */
export type AdvanceCheck =
  { eligible: true; due: DuePoint } | { eligible: false; reason: AdvanceReason; due: DuePoint };

export interface ScheduleOffer {
  schedule: MaintenanceSchedule;
  checked: boolean;
  disabled: boolean;
  recurrence: string;
  detail: string;
}

export type ScheduleSource =
  | { status: 'loading' }
  | { status: 'unavailable' }
  | { status: 'ready'; schedules: MaintenanceSchedule[] };

function movesDateEarlier(current: DuePoint, next: DuePoint): boolean {
  return current.date !== undefined && next.date !== undefined && next.date < current.date;
}

function movesMileageEarlier(current: DuePoint, next: DuePoint): boolean {
  return (
    current.mileage !== undefined && next.mileage !== undefined && next.mileage < current.mileage
  );
}

export function checkAdvance(schedule: MaintenanceSchedule, point: ServicePoint): AdvanceCheck {
  const { recurrenceType, oneTime, intervalMonths, intervalMiles, lastCompletedDate } =
    schedule.attributes;
  const trackBy = recurrenceType as TrackBy;

  if (tracksMileage(trackBy) && !(point.mileage !== undefined && point.mileage > 0)) {
    return { eligible: false, reason: 'needsMileage', due: {} };
  }
  if (!isValidDateOnly(point.date)) {
    return { eligible: false, reason: 'needsDate', due: {} };
  }

  const due = oneTime
    ? {}
    : (dueFromLastDone(trackBy, point, {
        months: intervalMonths ?? 0,
        miles: intervalMiles ?? 0,
      }) ?? {});

  if (lastCompletedDate && point.date < apiDateToDateOnly(lastCompletedDate)) {
    return { eligible: false, reason: 'beforeLastCompleted', due };
  }
  const current = currentDuePoint(schedule);
  if (!oneTime && (movesDateEarlier(current, due) || movesMileageEarlier(current, due))) {
    return { eligible: false, reason: 'movesDueEarlier', due };
  }
  return { eligible: true, due };
}

/** The active schedules of a category; none before a category is chosen. */
export function matchingSchedules(
  schedules: MaintenanceSchedule[],
  categoryId: string,
): MaintenanceSchedule[] {
  if (categoryId === '') return [];
  return schedules.filter((s) => s.attributes.active && s.attributes.categoryId === categoryId);
}

/** The points of `due`, restricted to the given axes. */
function duePoints(due: DuePoint, axes: { date: boolean; mileage: boolean }) {
  return {
    date: axes.date && due.date !== undefined ? formatDateOnly(due.date) : undefined,
    mileage: axes.mileage && due.mileage !== undefined ? formatMileage(due.mileage) : undefined,
  };
}

function nextDueText(due: DuePoint): string {
  const { date, mileage } = duePoints(due, { date: true, mileage: true });
  const points: string[] = [];
  if (date !== undefined) points.push(date);
  if (mileage !== undefined) points.push(`at ${mileage}`);
  return `Next due ${points.join(' or ')}`;
}

function movesEarlierText(current: DuePoint, next: DuePoint): string {
  const axes = {
    date: movesDateEarlier(current, next),
    mileage: movesMileageEarlier(current, next),
  };
  const list = (due: DuePoint) => {
    const { date, mileage } = duePoints(due, axes);
    return [date, mileage].filter((p) => p !== undefined).join(' or ');
  };
  return `This would move the next due point earlier, from ${list(current)} to ${list(next)}.`;
}

function offerDetail(schedule: MaintenanceSchedule, check: AdvanceCheck): string {
  if (check.eligible) {
    return schedule.attributes.oneTime
      ? 'This one-time schedule will be marked complete.'
      : nextDueText(check.due);
  }
  switch (check.reason) {
    case 'needsMileage':
      return 'Enter the mileage to update this schedule.';
    case 'needsDate':
      return 'Enter the date to update this schedule.';
    case 'beforeLastCompleted':
      return 'This service is older than the last one recorded.';
    case 'movesDueEarlier':
      return movesEarlierText(currentDuePoint(schedule), check.due);
  }
}

/**
 * A one-time schedule starts unchecked for a service that predates the day it
 * was created: that service is unlikely to be the one it is waiting for.
 */
function checkedByDefault(schedule: MaintenanceSchedule, point: ServicePoint): boolean {
  const { oneTime, createdAt } = schedule.attributes;
  if (!oneTime || !createdAt) return true;
  return point.date >= todayDateOnly(new Date(createdAt));
}

/**
 * One row per matching schedule. `choices` holds only what the user set, by
 * schedule ID; an ineligible row is unchecked whatever its choice.
 */
export function scheduleOffers(
  matching: MaintenanceSchedule[],
  point: ServicePoint,
  choices: Record<string, boolean>,
): ScheduleOffer[] {
  return matching.map((schedule) => {
    const check = checkAdvance(schedule, point);
    return {
      schedule,
      checked: check.eligible && (choices[schedule.id] ?? checkedByDefault(schedule, point)),
      disabled: !check.eligible,
      recurrence: recurrenceSentence(schedule),
      detail: offerDetail(schedule, check),
    };
  });
}

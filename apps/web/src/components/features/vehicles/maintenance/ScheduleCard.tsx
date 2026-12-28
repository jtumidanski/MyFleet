import { Pencil, Trash2 } from 'lucide-react';
import { Button } from '../../../ui/button';
import { SeverityChip } from './SeverityChip';
import { cn } from '../../../../lib/utils';
import { apiDateToDateOnly, formatDateOnly } from '../../../../lib/dateOnly';
import {
  recurrenceLine,
  tracksMileage,
  tracksTime,
  type TrackBy,
} from '../../../../lib/maintenanceDue';
import type { MaintenanceSchedule } from '../../../../types/models/maintenanceSchedule';

interface ScheduleCardProps {
  schedule: MaintenanceSchedule;
  categoryName: string;
  canWrite: boolean;
  onComplete: (schedule: MaintenanceSchedule) => void;
  onConvert: (schedule: MaintenanceSchedule) => void;
  onEdit: (schedule: MaintenanceSchedule) => void;
  onDelete: (schedule: MaintenanceSchedule) => void;
}

/** How the API encodes an unset date: Go's zero time. */
const ZERO_DATE_PREFIX = '0001-01-01';

/**
 * Where a repeating schedule falls due next, limited to the axes it is judged
 * on. Null when there is nothing to state: a one-time schedule already states
 * its due point on the recurrence line, and a deactivated one has no next cycle.
 */
function nextDueLine(schedule: MaintenanceSchedule): string | null {
  const { recurrenceType, oneTime, active, nextDueDate, nextDueMileage } = schedule.attributes;
  if (oneTime || !active) return null;
  const trackBy = recurrenceType as TrackBy;

  const parts: string[] = [];
  if (tracksTime(trackBy) && nextDueDate && !nextDueDate.startsWith(ZERO_DATE_PREFIX)) {
    parts.push(formatDateOnly(apiDateToDateOnly(nextDueDate)));
  }
  if (tracksMileage(trackBy) && nextDueMileage) {
    parts.push(`at ${nextDueMileage.toLocaleString()} miles`);
  }
  return parts.length > 0 ? `Next due ${parts.join(' · ')}` : null;
}

/**
 * The completed line: date and odometer, both of which FR-COMPLETE-3 requires a
 * deactivated schedule to keep showing. Either may be absent — a schedule can
 * be completed with no odometer reading — so each is included only when set.
 */
function completedLine(schedule: MaintenanceSchedule): string {
  const { lastCompletedDate, lastCompletedMileage } = schedule.attributes;
  const parts: string[] = [];
  if (lastCompletedDate) parts.push(formatDateOnly(apiDateToDateOnly(lastCompletedDate)));
  if (lastCompletedMileage) parts.push(`${lastCompletedMileage.toLocaleString()} miles`);
  return parts.length > 0 ? `Completed ${parts.join(' · ')}` : 'Completed';
}

/**
 * One maintenance schedule in the vehicle's schedule list.
 *
 * Three states, in the order the checks read:
 *  - inactive: de-emphasized, no tone border, a completion line, no Complete
 *    or Edit button, and — for a one-time schedule — a Set up recurrence action
 *    (FR-UI-3, FR-CONV-4's second entry point).
 *  - active one-time: a One-time badge and a stated due point (FR-UI-2).
 *  - active recurring: the interval, and under it the next due point.
 *
 * Tone comes from `status`, never `severity`: they are different vocabularies
 * on the same resource — `status` is how due it is, `severity` is how much it
 * matters. Only `status` answers "is this urgent right now".
 */
export function ScheduleCard({
  schedule,
  categoryName,
  canWrite,
  onComplete,
  onConvert,
  onEdit,
  onDelete,
}: ScheduleCardProps) {
  const { status, severity, active, oneTime } = schedule.attributes;
  const nextDue = nextDueLine(schedule);

  // A deactivated row's status describes a cycle that is over, so it gets no
  // tone at all rather than a stale one.
  const toneClass = !active
    ? 'opacity-70'
    : status === 'overdue'
      ? 'border-danger-border bg-danger-subtle/45'
      : status === 'upcoming'
        ? 'border-warning-border bg-warning-subtle/45'
        : '';

  return (
    <div className={cn('space-y-2 rounded-lg border p-3', toneClass)}>
      <div className="flex items-center justify-between gap-2">
        <span className={cn('truncate text-sm font-medium', !active && 'text-muted-foreground')}>
          {categoryName}
        </span>
        {active && <SeverityChip severity={severity} />}
      </div>

      {oneTime && (
        <span className="inline-flex items-center rounded-full border border-border px-2 py-0.5 text-xs font-medium text-muted-foreground">
          One-time
        </span>
      )}

      {active ? (
        <p className="text-xs text-muted-foreground">{recurrenceLine(schedule)}</p>
      ) : (
        <p className="text-xs text-muted-foreground">{completedLine(schedule)}</p>
      )}

      {nextDue && <p className="text-xs text-muted-foreground">{nextDue}</p>}

      {canWrite && (
        <div className="flex flex-wrap items-center gap-2">
          {active && (
            <Button type="button" size="sm" variant="outline" onClick={() => onComplete(schedule)}>
              Complete
            </Button>
          )}
          {!active && oneTime && (
            <Button type="button" size="sm" variant="outline" onClick={() => onConvert(schedule)}>
              Set up recurrence
            </Button>
          )}
          <div className="ml-auto flex gap-1">
            {active && (
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="h-9 w-9"
                aria-label={`Edit ${categoryName} schedule`}
                onClick={() => onEdit(schedule)}
              >
                <Pencil aria-hidden="true" className="h-4 w-4" />
              </Button>
            )}
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-9 w-9"
              aria-label={`Delete ${categoryName} schedule`}
              onClick={() => onDelete(schedule)}
            >
              <Trash2 aria-hidden="true" className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

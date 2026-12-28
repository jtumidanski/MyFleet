import { useId } from 'react';
import { Checkbox } from '../../../ui/checkbox';
import type { ScheduleOffer, ScheduleSource } from '../../../../lib/scheduleAdvance';
import { cn } from '../../../../lib/utils';

interface ScheduleUpdateSectionProps {
  status: ScheduleSource['status'];
  /** '' before a category is chosen. */
  categoryId: string;
  categoryName: string;
  offers: ScheduleOffer[];
  onChoiceChange: (scheduleId: string, checked: boolean) => void;
}

/** The schedules a service being logged may advance, one checkbox each. */
export function ScheduleUpdateSection({
  status,
  categoryId,
  categoryName,
  offers,
  onChoiceChange,
}: ScheduleUpdateSectionProps) {
  const baseId = useId();

  let message: string | null = null;
  if (status === 'loading' && categoryId !== '') {
    message = 'Checking schedules…';
  } else if (status === 'unavailable') {
    message = "We couldn't load this vehicle's schedules, so they won't be updated.";
  }

  return (
    <div>
      {/* The live region stays mounted while empty; one inserted along with its
          text is not reliably announced. */}
      <div role="status" aria-atomic="true">
        {message && <p className="text-sm text-muted-foreground">{message}</p>}
      </div>

      {offers.length > 0 && (
        <fieldset className="space-y-3">
          <legend className="mb-2 text-sm font-medium">Schedules</legend>
          {offers.map(({ schedule, checked, disabled, recurrence, detail }) => {
            const inputId = `${baseId}-${schedule.id}`;
            const recurrenceId = `${inputId}-recurrence`;
            const detailId = `${inputId}-detail`;
            return (
              <div key={schedule.id} className="flex items-start gap-2">
                <Checkbox
                  id={inputId}
                  className="mt-0.5"
                  checked={checked}
                  disabled={disabled}
                  onChange={(e) => onChoiceChange(schedule.id, e.target.checked)}
                  aria-describedby={`${recurrenceId} ${detailId}`}
                />
                <div className="space-y-1 text-sm">
                  <label
                    htmlFor={inputId}
                    className={cn('font-medium', !disabled && 'cursor-pointer')}
                  >
                    Update your {categoryName} schedule
                  </label>
                  <p id={recurrenceId} className="text-muted-foreground">
                    {recurrence}
                  </p>
                  <p id={detailId} aria-live="polite" className="text-muted-foreground">
                    {detail}
                  </p>
                </div>
              </div>
            );
          })}
        </fieldset>
      )}
    </div>
  );
}

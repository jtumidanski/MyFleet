import { useId } from 'react';
import { formatMileage } from '@myfleet/ui-components';
import type { Control } from 'react-hook-form';
import { formatDateOnly, recordInstantToDateOnly } from '../../../../lib/dateOnly';
import type {
  RecordLookup,
  ScheduleFormMode,
  ScheduleFormValues,
  StartOption,
  VisibleFields,
} from '../../../../lib/schemas/maintenanceSchedule';
import { inputNumber } from '../../../../lib/utils';
import type { MaintenanceRecord } from '../../../../types/models/maintenanceRecord';
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '../../../ui/form';
import { Input } from '../../../ui/input';
import { Label } from '../../../ui/label';
import { RadioGroup, RadioGroupItem } from '../../../ui/radio-group';
import { Skeleton } from '../../../ui/skeleton';

interface ScheduleStartSectionProps {
  control: Control<ScheduleFormValues>;
  mode: ScheduleFormMode;
  categoryId: string;
  lookup: RecordLookup;
  /** The effective choice; undefined while nothing is selected. */
  option: StartOption | undefined;
  visible: VisibleFields;
  /** Undefined means unknown. */
  currentMileage?: number;
  onOptionChange: () => void;
}

interface StartChoiceItem {
  value: StartOption;
  label: string;
  details?: string;
}

function describeRecord(record: MaintenanceRecord): string {
  const { performedAt, mileage } = record.attributes;
  const date = formatDateOnly(recordInstantToDateOnly(performedAt));
  return mileage > 0 ? `${date} at ${formatMileage(mileage)}` : `${date}, odometer not recorded`;
}

function startChoices(lookup: RecordLookup, mode: ScheduleFormMode): StartChoiceItem[] {
  const choices: StartChoiceItem[] = [
    { value: 'manual', label: 'Enter it myself' },
    { value: 'today', label: 'Not sure, start from today' },
    {
      value: 'firstDue',
      label: mode === 'edit' ? 'Set the next due point' : 'Set the first due point myself',
    },
  ];
  if (lookup.status !== 'ready' || !lookup.record) return choices;
  return [
    { value: 'record', label: 'From your records', details: describeRecord(lookup.record) },
    ...choices,
  ];
}

interface OdometerFieldProps {
  label: string;
  value: number | null | undefined;
  onChange: (value: number | null) => void;
  onBlur: () => void;
  name: string;
  inputRef: React.Ref<HTMLInputElement>;
  currentMileage?: number;
}

/**
 * The contents of a last-done odometer FormItem. A reading above the vehicle's
 * current one only warns, because the stored odometer may be stale.
 */
function OdometerField({
  label,
  value,
  onChange,
  onBlur,
  name,
  inputRef,
  currentMileage,
}: OdometerFieldProps) {
  const messageId = useId();
  const warningId = useId();
  const above = value != null && currentMileage !== undefined && value > currentMileage;

  return (
    <>
      <FormLabel>{label}</FormLabel>
      {/* Replaces FormControl's own description ids, hence the explicit
          FormMessage id. */}
      <FormControl aria-describedby={above ? `${messageId} ${warningId}` : messageId}>
        <Input
          type="number"
          min={0}
          value={value ?? ''}
          onChange={(e) => onChange(inputNumber(e.target) ?? null)}
          onBlur={onBlur}
          name={name}
          ref={inputRef}
        />
      </FormControl>
      <FormMessage id={messageId} />
      {above && (
        <p
          id={warningId}
          className="rounded-sm border border-warning-border bg-warning-subtle p-3 text-sm text-warning-subtle-foreground"
        >
          This is above the vehicle&apos;s current odometer ({formatMileage(currentMileage)}). Check
          it, or continue if the odometer is out of date.
        </p>
      )}
    </>
  );
}

/** "When was this last done?" and the fields of the chosen answer. */
export function ScheduleStartSection({
  control,
  mode,
  categoryId,
  lookup,
  option,
  visible,
  currentMileage,
  onOptionChange,
}: ScheduleStartSectionProps) {
  const baseId = useId();
  const labelId = `${baseId}-label`;
  const choices = startChoices(lookup, mode);
  const { record } = lookup;

  return (
    <>
      <FormField
        control={control}
        name="startChoice"
        render={({ field }) => (
          <FormItem required>
            {/* htmlFor cannot name a radio group, so it points back here. */}
            <FormLabel id={labelId}>When was this last done?</FormLabel>
            {lookup.status === 'loading' && option === undefined ? (
              <div className="space-y-2" data-testid="start-options-loading">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-4 w-2/3" />
              </div>
            ) : (
              <>
                {lookup.status === 'error' && (
                  <p className="text-sm text-muted-foreground">
                    We couldn&apos;t load this vehicle&apos;s records. You can still choose an
                    option below.
                  </p>
                )}
                <FormControl>
                  <RadioGroup
                    ref={field.ref}
                    aria-labelledby={labelId}
                    value={option ?? ''}
                    onValueChange={(next) => {
                      const chosen = choices.find((choice) => choice.value === next);
                      if (!chosen) return;
                      field.onChange({ categoryId, option: chosen.value });
                      onOptionChange();
                    }}
                  >
                    {choices.map(({ value, label, details }) => {
                      const id = `${baseId}-${value}`;
                      return (
                        <div key={value} className="flex items-start gap-2">
                          <RadioGroupItem
                            id={id}
                            value={value}
                            aria-describedby={details ? `${id}-details` : undefined}
                          />
                          <div className="grid gap-1">
                            <Label htmlFor={id} className="cursor-pointer">
                              {label}
                            </Label>
                            {details && (
                              <p id={`${id}-details`} className="text-sm text-muted-foreground">
                                {details}
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </RadioGroup>
                </FormControl>
              </>
            )}
            <FormMessage />
          </FormItem>
        )}
      />

      {visible.lastDoneDate && (
        <FormField
          control={control}
          name="lastDoneDate"
          render={({ field }) => (
            <FormItem required={visible.lastDoneDate}>
              <FormLabel>Last done on</FormLabel>
              <FormControl>
                <Input
                  type="date"
                  value={field.value ?? ''}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  name={field.name}
                  ref={field.ref}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
      )}

      {visible.lastDoneMileage && (
        <FormField
          control={control}
          name="lastDoneMileage"
          render={({ field }) => (
            <FormItem required={visible.lastDoneMileage}>
              <OdometerField
                label="Odometer when last done (miles)"
                value={field.value}
                onChange={field.onChange}
                onBlur={field.onBlur}
                name={field.name}
                inputRef={field.ref}
                currentMileage={currentMileage}
              />
            </FormItem>
          )}
        />
      )}

      {visible.recordMileages && record && (
        <FormField
          control={control}
          name="recordMileages"
          render={({ field }) => (
            <FormItem required={visible.recordMileages}>
              <OdometerField
                label="Odometer at that service (miles)"
                value={field.value?.[record.id]}
                onChange={(next) => field.onChange({ ...field.value, [record.id]: next })}
                onBlur={field.onBlur}
                name={field.name}
                inputRef={field.ref}
                currentMileage={currentMileage}
              />
            </FormItem>
          )}
        />
      )}
    </>
  );
}

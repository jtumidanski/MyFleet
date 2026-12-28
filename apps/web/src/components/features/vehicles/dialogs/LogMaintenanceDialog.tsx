import { toast } from 'sonner';
import { createErrorFromUnknown } from '@myfleet/shared-ts';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../../../ui/dialog';
import { MaintenanceRecordForm } from '../maintenance/MaintenanceRecordForm';
import {
  useMaintenanceCategories,
  useCreateMaintenanceRecord,
  useMaintenanceSchedules,
} from '../../../../lib/hooks/api/maintenance';
import { localInputToRfc3339 } from '../../../../lib/dateOnly';
import type { ScheduleSource } from '../../../../lib/scheduleAdvance';
import type { MaintenanceRecordFormInput } from '../../../../lib/schemas/maintenanceRecord';
import type { MaintenanceCategoryKind } from '../../../../types/models/maintenanceCategory';

interface LogMaintenanceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  vehicleId: string;
  kind: MaintenanceCategoryKind;
  defaultMileage?: number;
}

/**
 * Wraps MaintenanceRecordForm. Handler lifted verbatim from
 * VehicleMaintenanceSection.tsx:85-108. `kind` picks the log-record vs.
 * log-modification flavor; both share this one dialog.
 */
export function LogMaintenanceDialog({
  open,
  onOpenChange,
  vehicleId,
  kind,
  defaultMileage,
}: LogMaintenanceDialogProps) {
  const { data: categories } = useMaintenanceCategories();
  const createRecord = useCreateMaintenanceRecord(vehicleId);
  // A modification advances no schedule, so it does not ask for them.
  const offersSchedules = kind === 'maintenance';
  const scheduleQuery = useMaintenanceSchedules(offersSchedules ? vehicleId : null);

  // Cached data wins over a failed refetch; the server has the final say.
  let schedules: ScheduleSource = { status: 'loading' };
  if (scheduleQuery.data) {
    schedules = { status: 'ready', schedules: scheduleQuery.data };
  } else if (scheduleQuery.isError || scheduleQuery.isPaused) {
    schedules = { status: 'unavailable' };
  }

  const handleCreateRecord = async (
    values: MaintenanceRecordFormInput,
    documentMediaIds: string[],
    completeScheduleIds: string[],
  ) => {
    const selected = completeScheduleIds.length;
    try {
      await createRecord.mutateAsync({
        categoryId: values.categoryId,
        performedAt: localInputToRfc3339(values.performedAt),
        description: values.description || undefined,
        mileage: values.mileage,
        cost: values.cost,
        vendor: values.vendor || undefined,
        notes: values.notes || undefined,
        documentMediaIds,
        ...(selected > 0 ? { completeScheduleIds } : {}),
      });
      const logged = kind === 'modification' ? 'Modification logged' : 'Maintenance record logged';
      const updated = `${selected} ${selected === 1 ? 'schedule' : 'schedules'} updated`;
      toast.success(selected > 0 ? `${logged} and ${updated}` : logged);
      onOpenChange(false);
    } catch (err) {
      const apiError = createErrorFromUnknown(err);
      if (apiError.status === 422 && selected > 0) {
        toast.error(
          'Nothing was saved. A schedule may have changed. Review the details and try again.',
        );
        return;
      }
      toast.error(apiError.message || 'Could not log maintenance record');
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {kind === 'modification' ? 'Log Modification' : 'Log Maintenance'}
          </DialogTitle>
        </DialogHeader>
        {categories && (
          <MaintenanceRecordForm
            categories={categories}
            kind={kind}
            defaultMileage={defaultMileage}
            schedules={offersSchedules ? schedules : undefined}
            onSubmit={handleCreateRecord}
            onCancel={() => onOpenChange(false)}
            submitting={createRecord.isPending}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

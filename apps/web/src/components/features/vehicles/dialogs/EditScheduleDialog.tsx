import { toast } from 'sonner';
import { createErrorFromUnknown } from '@myfleet/shared-ts';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../../../ui/dialog';
import { MaintenanceScheduleForm } from '../maintenance/MaintenanceScheduleForm';
import { useUpdateMaintenanceSchedule } from '../../../../lib/hooks/api/maintenance';
import {
  toSchedulePatch,
  type ScheduleSubmission,
} from '../../../../lib/schemas/maintenanceSchedule';
import type { MaintenanceSchedule } from '../../../../types/models/maintenanceSchedule';

interface EditScheduleDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  schedule: MaintenanceSchedule;
  categoryName: string;
  /** The vehicle's stored odometer, which the server judges status against. */
  currentMileage?: number;
}

/** Wraps MaintenanceScheduleForm in edit mode and patches what it submits. */
export function EditScheduleDialog({
  open,
  onOpenChange,
  schedule,
  categoryName,
  currentMileage,
}: EditScheduleDialogProps) {
  const { vehicleId } = schedule.attributes;
  const updateSchedule = useUpdateMaintenanceSchedule(vehicleId);

  const handleUpdateSchedule = async (submission: ScheduleSubmission) => {
    try {
      await updateSchedule.mutateAsync({
        id: schedule.id,
        attributes: toSchedulePatch(submission, schedule),
      });
      toast.success('Maintenance schedule updated');
      onOpenChange(false);
    } catch (err) {
      const apiError = createErrorFromUnknown(err);
      toast.error(apiError.message || 'Could not update maintenance schedule');
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit Schedule</DialogTitle>
        </DialogHeader>
        <MaintenanceScheduleForm
          vehicleId={vehicleId}
          categories={[]}
          editing={{ schedule, categoryName }}
          currentMileage={currentMileage}
          onSubmit={handleUpdateSchedule}
          onCancel={() => onOpenChange(false)}
          submitting={updateSchedule.isPending}
        />
      </DialogContent>
    </Dialog>
  );
}

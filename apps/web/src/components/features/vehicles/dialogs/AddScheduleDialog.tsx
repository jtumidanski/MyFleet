import { useMemo } from 'react';
import { toast } from 'sonner';
import { createErrorFromUnknown } from '@myfleet/shared-ts';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../../../ui/dialog';
import { MaintenanceScheduleForm } from '../maintenance/MaintenanceScheduleForm';
import {
  useMaintenanceCategories,
  useCreateMaintenanceSchedule,
} from '../../../../lib/hooks/api/maintenance';
import type { ScheduleSubmission } from '../../../../lib/schemas/maintenanceSchedule';

interface AddScheduleDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  vehicleId: string;
  /** The vehicle's stored odometer, which the server judges status against. */
  currentMileage?: number;
}

/**
 * Wraps MaintenanceScheduleForm and creates what it submits.
 * maintenance_schedules stays maintenance-only (PRD §2 non-goals), so the picker excludes modification
 * categories, matching the section it replaces.
 */
export function AddScheduleDialog({
  open,
  onOpenChange,
  vehicleId,
  currentMileage,
}: AddScheduleDialogProps) {
  const { data: categories } = useMaintenanceCategories();
  const createSchedule = useCreateMaintenanceSchedule(vehicleId);

  const maintenanceCategories = useMemo(
    () => (categories ?? []).filter((c) => c.attributes.kind === 'maintenance'),
    [categories],
  );

  const handleCreateSchedule = async (submission: ScheduleSubmission) => {
    try {
      await createSchedule.mutateAsync({
        ...submission,
        // The form yields YYYY-MM-DD; the API takes RFC3339.
        dueDate: submission.dueDate ? new Date(submission.dueDate).toISOString() : undefined,
      });
      toast.success('Maintenance schedule created');
      onOpenChange(false);
    } catch (err) {
      const apiError = createErrorFromUnknown(err);
      toast.error(apiError.message || 'Could not create maintenance schedule');
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add Schedule</DialogTitle>
        </DialogHeader>
        {categories && (
          <MaintenanceScheduleForm
            vehicleId={vehicleId}
            categories={maintenanceCategories}
            currentMileage={currentMileage}
            onSubmit={handleCreateSchedule}
            onCancel={() => onOpenChange(false)}
            submitting={createSchedule.isPending}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

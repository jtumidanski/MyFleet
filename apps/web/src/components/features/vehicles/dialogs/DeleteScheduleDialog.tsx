import { useRef } from 'react';
import { toast } from 'sonner';
import { createErrorFromUnknown } from '@myfleet/shared-ts';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../../../ui/alert-dialog';
import { useDeleteMaintenanceSchedule } from '../../../../lib/hooks/api/maintenance';
import { recurrenceSentence } from '../../../../lib/maintenanceDue';
import type { MaintenanceSchedule } from '../../../../types/models/maintenanceSchedule';

interface DeleteScheduleDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  schedule: MaintenanceSchedule;
  categoryName: string;
  /** Takes focus after a delete, since the card that opened this is going away. */
  returnFocusRef: React.RefObject<HTMLElement | null>;
}

/** Confirms a schedule deletion. It stays open until the request succeeds. */
export function DeleteScheduleDialog({
  open,
  onOpenChange,
  schedule,
  categoryName,
  returnFocusRef,
}: DeleteScheduleDialogProps) {
  const deleteSchedule = useDeleteMaintenanceSchedule(schedule.attributes.vehicleId);
  // A ref, because the close that follows a delete reads it before any rerender.
  const deleted = useRef(false);

  const handleDelete = async () => {
    try {
      await deleteSchedule.mutateAsync(schedule.id);
      deleted.current = true;
      toast.success('Maintenance schedule deleted');
      onOpenChange(false);
    } catch (err) {
      const apiError = createErrorFromUnknown(err);
      toast.error(apiError.message || 'Could not delete maintenance schedule');
    }
  };

  return (
    <AlertDialog
      open={open}
      // Escape arrives here, past the disabled buttons.
      onOpenChange={(next) => !deleteSchedule.isPending && onOpenChange(next)}
    >
      <AlertDialogContent
        onCloseAutoFocus={(e) => {
          if (!deleted.current) return;
          e.preventDefault();
          returnFocusRef.current?.focus();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>Delete the {categoryName} schedule?</AlertDialogTitle>
          <AlertDialogDescription>
            {recurrenceSentence(schedule)} This permanently deletes the schedule. Your service
            records are kept.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleteSchedule.isPending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            disabled={deleteSchedule.isPending}
            onClick={(e) => {
              e.preventDefault();
              void handleDelete();
            }}
          >
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

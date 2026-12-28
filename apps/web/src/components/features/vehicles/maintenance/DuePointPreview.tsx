import { TriangleAlert } from 'lucide-react';
import { assessDuePoint, describeDuePoint, type DuePoint } from '../../../../lib/maintenanceDue';

interface DuePointPreviewProps {
  /** Null while the form does not yet hold enough to compute a due point. */
  due: DuePoint | null;
  oneTime: boolean;
  now: Date;
  currentMileage?: number;
}

export function DuePointPreview({ due, oneTime, now, currentMileage }: DuePointPreviewProps) {
  const assessment = due && assessDuePoint(due, now, currentMileage);
  const text = due && assessment && describeDuePoint(due, assessment, oneTime ? 'Due' : 'Next due');

  // The live region stays mounted while empty; one inserted along with its
  // text is not reliably announced.
  return (
    <div role="status" aria-atomic="true">
      {assessment?.overdue ? (
        <p className="flex items-start gap-2 rounded-sm border border-warning-border bg-warning-subtle p-3 text-sm text-warning-subtle-foreground">
          <TriangleAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{text}</span>
        </p>
      ) : (
        text && <p className="text-sm text-muted-foreground">{text}</p>
      )}
    </div>
  );
}

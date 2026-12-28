import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from 'sonner';
import { EditScheduleDialog } from './EditScheduleDialog';
import { maintenanceScheduleService } from '../../../../services/api/MaintenanceScheduleService';
import { maintenanceRecordService } from '../../../../services/api/MaintenanceRecordService';
import { expectNoCall } from '../../../../test/expectNoCall';
import type { MaintenanceSchedule } from '../../../../types/models/maintenanceSchedule';

vi.mock('../../../../services/api/MaintenanceScheduleService', () => ({
  maintenanceScheduleService: { patch: vi.fn() },
}));

vi.mock('../../../../services/api/MaintenanceRecordService', () => ({
  maintenanceRecordService: { listByVehicle: vi.fn() },
}));

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const schedule: MaintenanceSchedule = {
  id: 's1',
  type: 'maintenanceSchedules',
  attributes: {
    vehicleId: 'v1',
    categoryId: 'c1',
    recurrenceType: 'time',
    intervalMonths: 6,
    oneTime: false,
    lastCompletedDate: '2026-06-01T15:30:00Z',
    status: 'ok',
    severity: 'informational',
    active: true,
  },
};

function renderDialog() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const onOpenChange = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <EditScheduleDialog
        open
        onOpenChange={onOpenChange}
        schedule={schedule}
        categoryName="Oil Change"
        currentMileage={40000}
      />
    </QueryClientProvider>,
  );
  return { onOpenChange, user: userEvent.setup() };
}

const patch = vi.mocked(maintenanceScheduleService.patch);

beforeEach(() => {
  patch.mockReset();
  patch.mockResolvedValue(schedule);
  vi.mocked(maintenanceRecordService.listByVehicle).mockReset();
  vi.mocked(maintenanceRecordService.listByVehicle).mockResolvedValue({ data: [] });
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
});

const save = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('button', { name: /save schedule/i }));

describe('EditScheduleDialog', () => {
  it('saves an unchanged schedule with its original due instant, then closes', async () => {
    const { user, onOpenChange } = renderDialog();

    await save(user);

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(patch.mock.calls).toEqual([
      [
        's1',
        {
          recurrenceType: 'time',
          intervalMonths: 6,
          intervalMiles: 0,
          dueDate: '2026-12-01T15:30:00Z',
          dueMileage: 0,
        },
      ],
    ]);
    expect(toast.success).toHaveBeenCalledWith('Maintenance schedule updated');
  });

  it.each([
    ['Schedule not found', 'Schedule not found'],
    ['', 'Could not update maintenance schedule'],
  ])('stays open after the failure "%s"', async (message, shown) => {
    patch.mockRejectedValue(new Error(message));
    const { user, onOpenChange } = renderDialog();

    await save(user);

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(shown));
    await expectNoCall(onOpenChange, 'onOpenChange');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});

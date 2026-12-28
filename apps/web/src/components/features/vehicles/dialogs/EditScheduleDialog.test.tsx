import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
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

/** Mirrors the page: the dialog is mounted only while open, from a button that stays. */
function Harness({ onClose }: { onClose: (open: boolean) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      {open && (
        <EditScheduleDialog
          open={open}
          onOpenChange={(next) => {
            onClose(next);
            setOpen(next);
          }}
          schedule={schedule}
          categoryName="Oil Change"
          currentMileage={40000}
        />
      )}
    </>
  );
}

async function renderDialog() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const onOpenChange = vi.fn();
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={client}>
      <Harness onClose={onOpenChange} />
    </QueryClientProvider>,
  );
  await user.click(screen.getByRole('button', { name: 'Open' }));
  return { onOpenChange, user };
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
    const { user, onOpenChange } = await renderDialog();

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
    [
      'Cancel',
      (user: ReturnType<typeof userEvent.setup>) =>
        user.click(screen.getByRole('button', { name: 'Cancel' })),
    ],
    ['Escape', (user: ReturnType<typeof userEvent.setup>) => user.keyboard('{Escape}')],
    ['a save', save],
  ])('returns focus to the opener after %s', async (_name, close) => {
    const { user } = await renderDialog();

    await close(user);

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus());
  });

  it.each([
    ['Schedule not found', 'Schedule not found'],
    ['', 'Could not update maintenance schedule'],
  ])('stays open after the failure "%s"', async (message, shown) => {
    patch.mockRejectedValue(new Error(message));
    const { user, onOpenChange } = await renderDialog();

    await save(user);

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(shown));
    await expectNoCall(onOpenChange, 'onOpenChange');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});

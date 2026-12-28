import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConvertToRecurrenceDialog } from './ConvertToRecurrenceDialog';
import { maintenanceScheduleService } from '../../../../services/api/MaintenanceScheduleService';
import type { MaintenanceSchedule } from '../../../../types/models/maintenanceSchedule';
import { expectNoCall, expectNoCallWith } from '../../../../test/expectNoCall';

vi.mock('../../../../services/api/MaintenanceScheduleService', () => ({
  maintenanceScheduleService: { patch: vi.fn(), listByVehicle: vi.fn() },
}));

const toastError = vi.fn();
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: (...args: unknown[]) => toastError(...args),
  },
}));

const completedOneTime: MaintenanceSchedule = {
  id: 's1',
  type: 'maintenanceSchedules',
  attributes: {
    vehicleId: 'v1',
    categoryId: 'c1',
    recurrenceType: 'time',
    oneTime: true,
    status: 'ok',
    severity: 'informational',
    active: false,
    lastCompletedDate: '2026-06-01T00:00:00Z',
    lastCompletedMileage: 42000,
  },
};

function renderDialog(onOpenChange = vi.fn(), schedule: MaintenanceSchedule = completedOneTime) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ConvertToRecurrenceDialog
        open
        onOpenChange={onOpenChange}
        schedule={schedule}
        categoryName="Oil Change"
      />
    </QueryClientProvider>,
  );
  return { onOpenChange, client };
}

beforeEach(() => {
  vi.mocked(maintenanceScheduleService.patch).mockReset();
  vi.mocked(maintenanceScheduleService.listByVehicle).mockReset();
  vi.mocked(maintenanceScheduleService.listByVehicle).mockResolvedValue({ data: [] });
  toastError.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('ConvertToRecurrenceDialog', () => {
  it('shows the category read-only and states the completion anchor', () => {
    renderDialog();
    expect(screen.getByText('Oil Change')).toBeInTheDocument();
    // The anchor the recurrence will run from — 42,000 miles on the recorded date.
    expect(screen.getByText(/42,000/)).toBeInTheDocument();
    // No category input: the category is fixed.
    expect(screen.queryByRole('combobox', { name: /category/i })).not.toBeInTheDocument();
  });

  it('asks what to track by, in the shared vocabulary', async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByRole('combobox', { name: 'Track by' }));
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Time',
      'Mileage',
      'Whichever comes first',
    ]);
  });

  // The API sends calendar dates as UTC midnight, which is the previous day in
  // any zone west of Greenwich.
  it('states the completion date on its own day west of UTC', () => {
    vi.stubEnv('TZ', 'America/Los_Angeles');
    renderDialog();
    expect(screen.getByText(/Jun 1, 2026/)).toBeInTheDocument();
  });

  it('issues exactly one PATCH clearing the anchor and reactivating the schedule', async () => {
    const user = userEvent.setup();
    vi.mocked(maintenanceScheduleService.patch).mockResolvedValue({
      ...completedOneTime,
      attributes: { ...completedOneTime.attributes, oneTime: false, active: true },
    });
    const { onOpenChange } = renderDialog();

    const months = screen.getByLabelText(/every \(months\)/i);
    await user.clear(months);
    await user.type(months, '12');
    await user.click(screen.getByRole('button', { name: /set up recurrence/i }));

    await waitFor(() => expect(maintenanceScheduleService.patch).toHaveBeenCalledTimes(1));
    expect(maintenanceScheduleService.patch).toHaveBeenCalledWith('s1', {
      oneTime: false,
      recurrenceType: 'time',
      intervalMonths: 12,
      intervalMiles: 0,
      active: true,
      // An explicit null, not an omitted key: the server tells them apart, and
      // omitting it would leave the schedule pinned to its old due date.
      dueDate: null,
      dueMileage: 0,
    });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('keeps the dialog open and shows an error toast when the PATCH fails', async () => {
    const user = userEvent.setup();
    vi.mocked(maintenanceScheduleService.patch).mockRejectedValue(new Error('nope'));
    const { onOpenChange } = renderDialog();

    const months = screen.getByLabelText(/every \(months\)/i);
    await user.clear(months);
    await user.type(months, '12');
    await user.click(screen.getByRole('button', { name: /set up recurrence/i }));

    await waitFor(() => expect(toastError).toHaveBeenCalled());
    await expectNoCallWith(onOpenChange, [false], 'onOpenChange');
  });

  it('does not submit without the interval its recurrence type needs', async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByRole('button', { name: /set up recurrence/i }));
    await waitFor(() =>
      expect(screen.getByText(/enter how many months between services/i)).toBeInTheDocument(),
    );
    await expectNoCall(
      vi.mocked(maintenanceScheduleService.patch),
      'maintenanceScheduleService.patch',
    );
  });

  // The toast path hands this dialog the row as it looked BEFORE the completion
  // PATCH. On a first-time completion that snapshot has no lastCompleted* at
  // all, so the anchor line rendered nothing — the primary path for the
  // feature. The values must come from the refreshed schedule list instead.
  it('states the anchor from the refreshed schedule, not the pre-completion snapshot', async () => {
    const preCompletion: MaintenanceSchedule = {
      ...completedOneTime,
      attributes: {
        ...completedOneTime.attributes,
        active: true,
        lastCompletedDate: undefined,
        lastCompletedMileage: undefined,
      },
    };
    vi.mocked(maintenanceScheduleService.listByVehicle).mockResolvedValue({
      data: [completedOneTime],
    });

    renderDialog(vi.fn(), preCompletion);

    expect(screen.queryByText(/repeats from the completion/i)).not.toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.getByText(/repeats from the completion you just recorded/i),
      ).toBeInTheDocument(),
    );
    expect(screen.getByText(/42,000/)).toBeInTheDocument();
  });

  // A conversion reactivates the row, which changes the vehicle's server-derived
  // nextDue and the fleet's upcoming/overdue queues as well as the schedule
  // itself. Under-invalidating leaves those views stale.
  it('invalidates the schedule, queue and vehicle caches after converting', async () => {
    const user = userEvent.setup();
    vi.mocked(maintenanceScheduleService.patch).mockResolvedValue({
      ...completedOneTime,
      attributes: { ...completedOneTime.attributes, oneTime: false, active: true },
    });
    const { client } = renderDialog();
    const invalidate = vi.spyOn(client, 'invalidateQueries');

    const months = screen.getByLabelText(/every \(months\)/i);
    await user.clear(months);
    await user.type(months, '12');
    await user.click(screen.getByRole('button', { name: /set up recurrence/i }));

    await waitFor(() => expect(maintenanceScheduleService.patch).toHaveBeenCalledTimes(1));

    const invalidated = () => invalidate.mock.calls.map(([arg]) => arg?.queryKey);
    await waitFor(() =>
      expect(invalidated()).toEqual(
        expect.arrayContaining([
          // Prefix of the schedule list, detail, and queue keys.
          ['maintenanceSchedules'],
          ['vehicles', 'list'],
          ['vehicles', 'detail', 'v1'],
          ['dashboards'],
        ]),
      ),
    );
  });
});

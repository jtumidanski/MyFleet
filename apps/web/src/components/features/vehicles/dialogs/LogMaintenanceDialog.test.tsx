import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { onlineManager, type QueryClient } from '@tanstack/react-query';
import { ApiError } from '@myfleet/shared-ts';
import { LogMaintenanceDialog } from './LogMaintenanceDialog';
import { maintenanceRecordService } from '../../../../services/api/MaintenanceRecordService';
import { maintenanceScheduleService } from '../../../../services/api/MaintenanceScheduleService';
import { maintenanceCategoryService } from '../../../../services/api/MaintenanceCategoryService';
import { maintenanceCategoryKeys } from '../../../../lib/hooks/api/maintenance';
import { mediaService } from '../../../../services/api/MediaService';
import { expectNoCall } from '../../../../test/expectNoCall';
import { createTestQueryClient, renderWithProviders } from '../../../../test/renderWithProviders';
import type { MaintenanceCategory } from '../../../../types/models/maintenanceCategory';
import type { MaintenanceCategoryKind } from '../../../../types/models/maintenanceCategory';
import type { MaintenanceSchedule } from '../../../../types/models/maintenanceSchedule';

vi.mock('../../../../services/api/MaintenanceRecordService', () => ({
  maintenanceRecordService: { createForVehicle: vi.fn() },
}));
vi.mock('../../../../services/api/MaintenanceScheduleService', () => ({
  maintenanceScheduleService: { listByVehicle: vi.fn() },
}));
vi.mock('../../../../services/api/MaintenanceCategoryService', () => ({
  maintenanceCategoryService: { list: vi.fn() },
}));
vi.mock('../../../../services/api/MediaService', () => ({
  mediaService: { initUpload: vi.fn(), putContent: vi.fn(), confirm: vi.fn(), remove: vi.fn() },
}));

const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => toastSuccess(...args),
    error: (...args: unknown[]) => toastError(...args),
  },
}));

const UNAVAILABLE = "We couldn't load this vehicle's schedules, so they won't be updated.";

const CATEGORIES: MaintenanceCategory[] = [
  {
    id: 'c1',
    type: 'maintenanceCategories',
    attributes: { name: 'Oil Change', systemDefined: true, kind: 'maintenance' },
  },
  {
    id: 'c2',
    type: 'maintenanceCategories',
    attributes: { name: 'Exhaust', systemDefined: true, kind: 'modification' },
  },
];

function schedule(id: string): MaintenanceSchedule {
  return {
    id,
    type: 'maintenanceSchedules',
    attributes: {
      vehicleId: 'v1',
      categoryId: 'c1',
      recurrenceType: 'mileage',
      intervalMiles: 5000,
      oneTime: false,
      status: 'ok',
      severity: 'informational',
      active: true,
    },
  };
}

function givenSchedules(...ids: string[]) {
  vi.mocked(maintenanceScheduleService.listByVehicle).mockResolvedValue({
    data: ids.map(schedule),
  });
}

/** Categories already cached, for a test that goes offline before mounting. */
function seeded(queryClient: QueryClient) {
  queryClient.setQueryData(maintenanceCategoryKeys.list({ kind: undefined }), { data: CATEGORIES });
}

function setup(
  kind: MaintenanceCategoryKind = 'maintenance',
  seed?: (queryClient: QueryClient) => void,
) {
  const user = userEvent.setup();
  const onOpenChange = vi.fn();
  const queryClient = createTestQueryClient();
  // Lets the save run while a test holds the queries offline.
  queryClient.setDefaultOptions({
    queries: { retry: false },
    mutations: { retry: false, networkMode: 'always' },
  });
  seed?.(queryClient);
  renderWithProviders(
    <LogMaintenanceDialog
      open
      onOpenChange={onOpenChange}
      vehicleId="v1"
      kind={kind}
      defaultMileage={63538}
    />,
    { queryClient },
  );
  return { user, onOpenChange };
}

type User = ReturnType<typeof userEvent.setup>;

async function chooseCategory(user: User, name = 'Oil Change') {
  await user.click(await screen.findByRole('combobox', { name: /category/i }));
  const listbox = await screen.findByRole('listbox');
  await user.click(await within(listbox).findByText(name));
}

const submitRecord = (user: User) =>
  user.click(screen.getByRole('button', { name: /log (record|modification)/i }));
const sent = (call = 0) =>
  vi.mocked(maintenanceRecordService.createForVehicle).mock.calls[call]![1];
const refuse = () =>
  vi
    .mocked(maintenanceRecordService.createForVehicle)
    .mockRejectedValueOnce(new ApiError(422, 'validation', 'Validation failed'));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(maintenanceCategoryService.list).mockResolvedValue({ data: CATEGORIES });
  vi.mocked(maintenanceRecordService.createForVehicle).mockResolvedValue({
    id: 'r1',
    type: 'maintenanceRecords',
    attributes: {} as never,
  });
  givenSchedules('s1');
});

afterEach(() => {
  vi.unstubAllEnvs();
  onlineManager.setOnline(true);
});

describe('LogMaintenanceDialog schedules', () => {
  it('sends the typed time with its offset and the selected schedules', async () => {
    vi.stubEnv('TZ', 'America/New_York');
    const { user } = setup();
    await chooseCategory(user);
    await screen.findByRole('checkbox');

    fireEvent.change(screen.getByLabelText(/date performed/i), {
      target: { value: '2026-10-26T21:00' },
    });
    await submitRecord(user);

    await waitFor(() => expect(maintenanceRecordService.createForVehicle).toHaveBeenCalled());
    expect(sent().performedAt).toBe('2026-10-26T21:00:00-04:00');
    expect(sent().completeScheduleIds).toEqual(['s1']);
  });

  it('omits completeScheduleIds when nothing is selected', async () => {
    const { user } = setup();
    await chooseCategory(user);
    await user.click(await screen.findByRole('checkbox'));
    await submitRecord(user);

    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Maintenance record logged'));
    expect(sent()).not.toHaveProperty('completeScheduleIds');
  });

  it.each([
    [['s1'], 'Maintenance record logged and 1 schedule updated'],
    [['s1', 's2'], 'Maintenance record logged and 2 schedules updated'],
  ])('reports the updated schedules %j', async (ids, message) => {
    givenSchedules(...ids);
    const { user, onOpenChange } = setup();
    await chooseCategory(user);
    await screen.findAllByRole('checkbox');
    await submitRecord(user);

    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith(message));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('stays open and refetches schedules when a selection is refused', async () => {
    refuse();
    const { user, onOpenChange } = setup();
    await chooseCategory(user);
    await screen.findByRole('checkbox');
    expect(maintenanceScheduleService.listByVehicle).toHaveBeenCalledTimes(1);
    await submitRecord(user);

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        'Nothing was saved. A schedule may have changed. Review the details and try again.',
      ),
    );
    await waitFor(() => expect(maintenanceScheduleService.listByVehicle).toHaveBeenCalledTimes(2));
    await expectNoCall(onOpenChange, 'onOpenChange');
  });

  it('retries with the same attachments', async () => {
    const media = { id: 'm1', type: 'media', attributes: {} } as never;
    vi.mocked(mediaService.initUpload).mockResolvedValue(media);
    vi.mocked(mediaService.putContent).mockResolvedValue(media);
    vi.mocked(mediaService.confirm).mockResolvedValue(media);
    refuse();
    const { user } = setup();
    await chooseCategory(user);
    await screen.findByRole('checkbox');
    await user.upload(
      document.querySelector('input[type="file"]') as HTMLInputElement,
      new File(['x'], 'invoice.pdf', { type: 'application/pdf' }),
    );
    await waitFor(() => expect(screen.getByRole('button', { name: /log record/i })).toBeEnabled());

    await submitRecord(user);
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    await submitRecord(user);
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());

    expect(sent(0).documentMediaIds).toEqual(['m1']);
    expect(sent(1).documentMediaIds).toEqual(['m1']);
  });

  it('keeps the plain error when a 422 had no selection', async () => {
    refuse();
    const { user } = setup();
    await chooseCategory(user);
    await user.click(await screen.findByRole('checkbox'));
    await submitRecord(user);

    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Validation failed'));
  });

  it('has no schedule section for a modification', async () => {
    const { user } = setup('modification');
    await chooseCategory(user, 'Exhaust');

    expect(screen.queryByRole('group', { name: 'Schedules' })).not.toBeInTheDocument();
    await expectNoCall(vi.mocked(maintenanceScheduleService.listByVehicle), 'listByVehicle');
  });

  it('still logs the record when the schedule query fails', async () => {
    vi.mocked(maintenanceScheduleService.listByVehicle).mockRejectedValue(new Error('boom'));
    const { user } = setup();
    await chooseCategory(user);
    expect(await screen.findByText(UNAVAILABLE)).toBeInTheDocument();
    await submitRecord(user);

    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Maintenance record logged'));
  });

  it('still logs the record when the schedule query is paused offline', async () => {
    onlineManager.setOnline(false);
    const { user } = setup('maintenance', seeded);
    await chooseCategory(user);

    expect(screen.getByText(UNAVAILABLE)).toBeInTheDocument();
    await submitRecord(user);

    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Maintenance record logged'));
    await expectNoCall(vi.mocked(maintenanceScheduleService.listByVehicle), 'listByVehicle');
  });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { MockInstance } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import {
  useRemoveMaintenanceRecordDocument,
  useAppendMaintenanceRecordDocument,
  useCreateMaintenanceRecord,
  useLatestMaintenanceRecord,
  useMaintenanceSchedules,
  useCreateMaintenanceSchedule,
  useUpdateMaintenanceSchedule,
  useDeleteMaintenanceSchedule,
  useCompleteMaintenanceSchedule,
  maintenanceRecordKeys,
  maintenanceScheduleKeys,
} from './maintenance';
import { vehicleKeys } from './vehicles';
import { dashboardKeys } from './dashboard';
import { mileageKeys } from './mileage';
import { maintenanceScheduleService } from '../../../services/api/MaintenanceScheduleService';
import { maintenanceRecordService } from '../../../services/api/MaintenanceRecordService';
import { mediaService } from '../../../services/api/MediaService';
import { expectNoCall } from '../../../test/expectNoCall';

vi.mock('../../../services/api/MaintenanceRecordService', () => ({
  maintenanceRecordService: {
    removeDocumentMedia: vi.fn(),
    appendDocumentMedia: vi.fn(),
    listByVehicle: vi.fn(),
    createForVehicle: vi.fn(),
  },
}));
vi.mock('../../../services/api/MaintenanceScheduleService', () => ({
  maintenanceScheduleService: {
    listByVehicle: vi.fn(),
    createForVehicle: vi.fn(),
    patch: vi.fn(),
    remove: vi.fn(),
    complete: vi.fn(),
  },
}));
vi.mock('../../../services/api/MediaService', () => ({
  mediaService: { remove: vi.fn() },
}));

function makeWrapper() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const invalidate = vi.spyOn(qc, 'invalidateQueries');
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return { wrapper, invalidate };
}

/** The keys invalidateQueries was called with, flattened for easy matching. */
function invalidatedKeys(spy: MockInstance<QueryClient['invalidateQueries']>): string[] {
  return spy.mock.calls.map((call) => JSON.stringify((call[0] as { queryKey: unknown }).queryKey));
}

describe('useRemoveMaintenanceRecordDocument', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(maintenanceRecordService.removeDocumentMedia).mockResolvedValue(undefined);
    vi.mocked(mediaService.remove).mockResolvedValue(undefined);
  });

  it('detaches the reference first, then deletes the media object', async () => {
    const order: string[] = [];
    vi.mocked(maintenanceRecordService.removeDocumentMedia).mockImplementation(async () => {
      order.push('detach');
    });
    vi.mocked(mediaService.remove).mockImplementation(async () => {
      order.push('delete');
    });
    const { wrapper } = makeWrapper();

    const { result } = renderHook(() => useRemoveMaintenanceRecordDocument('veh-1'), { wrapper });
    await result.current.mutateAsync({ id: 'rec-1', mediaId: 'media-1' });

    expect(maintenanceRecordService.removeDocumentMedia).toHaveBeenCalledWith('rec-1', 'media-1');
    expect(mediaService.remove).toHaveBeenCalledWith('media-1');
    expect(order).toEqual(['detach', 'delete']);
  });

  // The reference is what the user can see. If the object delete fails the UI
  // is already correct and the orphan is media-service's purge to reap, so
  // reporting a failure here would be a lie the user cannot act on.
  it('reports success when the media object delete fails', async () => {
    vi.mocked(mediaService.remove).mockRejectedValue(new Error('gone'));
    const { wrapper } = makeWrapper();

    const { result } = renderHook(() => useRemoveMaintenanceRecordDocument('veh-1'), { wrapper });

    await expect(
      result.current.mutateAsync({ id: 'rec-1', mediaId: 'media-1' }),
    ).resolves.toBeUndefined();
  });

  it('does not delete the media object when the detach itself fails', async () => {
    vi.mocked(maintenanceRecordService.removeDocumentMedia).mockRejectedValue(new Error('404'));
    const { wrapper } = makeWrapper();

    const { result } = renderHook(() => useRemoveMaintenanceRecordDocument('veh-1'), { wrapper });

    await expect(result.current.mutateAsync({ id: 'rec-1', mediaId: 'media-1' })).rejects.toThrow();
    await expectNoCall(vi.mocked(mediaService.remove));
  });

  it('invalidates the record detail and the record lists', async () => {
    const { wrapper, invalidate } = makeWrapper();

    const { result } = renderHook(() => useRemoveMaintenanceRecordDocument('veh-1'), { wrapper });
    await result.current.mutateAsync({ id: 'rec-1', mediaId: 'media-1' });

    await waitFor(() => {
      const keys = invalidatedKeys(invalidate);
      expect(keys).toContain(JSON.stringify(maintenanceRecordKeys.detail('rec-1')));
      expect(keys).toContain(JSON.stringify(maintenanceRecordKeys.lists()));
    });
  });
});

describe('useAppendMaintenanceRecordDocument', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(maintenanceRecordService.appendDocumentMedia).mockResolvedValue({
      id: 'rec-1',
      type: 'maintenanceRecords',
      attributes: {},
    } as never);
  });

  // The records table renders its attachment-count affordance from the LIST
  // payload's documentMediaIds. Without this invalidation, attaching a file
  // during an edit leaves that count stale until something else refetches.
  it('invalidates the record lists so the attachment count stays truthful', async () => {
    const { wrapper, invalidate } = makeWrapper();

    const { result } = renderHook(() => useAppendMaintenanceRecordDocument('veh-1'), { wrapper });
    await result.current.mutateAsync({ id: 'rec-1', mediaId: 'media-1' });

    await waitFor(() => {
      expect(invalidatedKeys(invalidate)).toContain(JSON.stringify(maintenanceRecordKeys.lists()));
    });
  });
});

describe('useLatestMaintenanceRecord', () => {
  const record = {
    id: 'rec-1',
    type: 'maintenanceRecords',
    attributes: { categoryId: 'c1' },
  } as never;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(maintenanceRecordService.listByVehicle).mockResolvedValue({ data: [record] });
    vi.mocked(maintenanceRecordService.createForVehicle).mockResolvedValue(record);
  });

  function renderLookup(options: { enabled: boolean } = { enabled: true }) {
    const { wrapper } = makeWrapper();
    return renderHook(() => useLatestMaintenanceRecord('v1', 'c1', options), { wrapper });
  }

  it('returns the newest record in the category', async () => {
    const { result } = renderLookup();

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(maintenanceRecordService.listByVehicle).toHaveBeenCalledWith('v1', undefined, {
      page: 1,
      pageSize: 1,
      categoryId: 'c1',
    });
    expect(result.current.data).toBe(record);
  });

  it('returns null when the category has no records', async () => {
    vi.mocked(maintenanceRecordService.listByVehicle).mockResolvedValue({ data: [] });
    const { result } = renderLookup();

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
  });

  // A server predating the categoryId filter ignores it and answers with the
  // vehicle's newest record of any category.
  it('treats a record from another category as an error', async () => {
    vi.mocked(maintenanceRecordService.listByVehicle).mockResolvedValue({
      data: [{ id: 'rec-2', type: 'maintenanceRecords', attributes: { categoryId: 'c2' } }],
    } as never);
    const { result } = renderLookup();

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toBeUndefined();
  });

  it('makes no request while disabled', async () => {
    renderLookup({ enabled: false });

    await expectNoCall(vi.mocked(maintenanceRecordService.listByVehicle));
  });

  it('refetches after a record is created', async () => {
    const { wrapper } = makeWrapper();
    const { result } = renderHook(
      () => ({
        lookup: useLatestMaintenanceRecord('v1', 'c1', { enabled: true }),
        create: useCreateMaintenanceRecord('v1'),
      }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.lookup.isSuccess).toBe(true));
    expect(maintenanceRecordService.listByVehicle).toHaveBeenCalledTimes(1);

    await result.current.create.mutateAsync({
      categoryId: 'c1',
      performedAt: '2026-01-01T00:00:00Z',
    });

    await waitFor(() => expect(maintenanceRecordService.listByVehicle).toHaveBeenCalledTimes(2));
  });
});

/** Everything a schedule change can make stale for vehicle 'v1'. */
const scheduleKeys = [
  maintenanceScheduleKeys.all,
  vehicleKeys.lists(),
  vehicleKeys.detail('v1'),
  dashboardKeys.all,
].map((key) => JSON.stringify(key));

describe('maintenance schedule mutations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(maintenanceScheduleService.createForVehicle).mockResolvedValue({} as never);
    vi.mocked(maintenanceScheduleService.patch).mockResolvedValue({} as never);
    vi.mocked(maintenanceScheduleService.remove).mockResolvedValue(undefined);
    vi.mocked(maintenanceScheduleService.complete).mockResolvedValue({} as never);
  });

  function expectScheduleInvalidation(spy: MockInstance<QueryClient['invalidateQueries']>) {
    expect(invalidatedKeys(spy)).toEqual(expect.arrayContaining(scheduleKeys));
  }

  it('create invalidates queues, vehicles, and dashboards', async () => {
    const { wrapper, invalidate } = makeWrapper();
    const { result } = renderHook(() => useCreateMaintenanceSchedule('v1'), { wrapper });
    await result.current.mutateAsync({} as never);

    expectScheduleInvalidation(invalidate);
  });

  it('update invalidates queues, vehicles, and dashboards', async () => {
    const { wrapper, invalidate } = makeWrapper();
    const { result } = renderHook(() => useUpdateMaintenanceSchedule('v1'), { wrapper });
    await result.current.mutateAsync({ id: 's1', attributes: {} });

    expectScheduleInvalidation(invalidate);
  });

  it('delete invalidates queues, vehicles, and dashboards', async () => {
    const { wrapper, invalidate } = makeWrapper();
    const { result } = renderHook(() => useDeleteMaintenanceSchedule('v1'), { wrapper });
    await result.current.mutateAsync('s1');

    expect(maintenanceScheduleService.remove).toHaveBeenCalledWith('s1');
    expectScheduleInvalidation(invalidate);
  });

  // A 404 means the row is already gone, so the cached lists are stale.
  it('delete invalidates on failure too', async () => {
    vi.mocked(maintenanceScheduleService.remove).mockRejectedValue(new Error('404'));
    const { wrapper, invalidate } = makeWrapper();
    const { result } = renderHook(() => useDeleteMaintenanceSchedule('v1'), { wrapper });
    await expect(result.current.mutateAsync('s1')).rejects.toThrow();

    expectScheduleInvalidation(invalidate);
  });

  it('complete also invalidates record and mileage lists', async () => {
    const { wrapper, invalidate } = makeWrapper();
    const { result } = renderHook(() => useCompleteMaintenanceSchedule('v1'), { wrapper });
    await result.current.mutateAsync({ id: 's1', attributes: {} as never });

    expectScheduleInvalidation(invalidate);
    expect(invalidatedKeys(invalidate)).toContain(JSON.stringify(maintenanceRecordKeys.lists()));
    expect(invalidatedKeys(invalidate)).toContain(JSON.stringify(mileageKeys.lists()));
  });
});

describe('useCreateMaintenanceRecord schedule invalidation', () => {
  const attrs = { categoryId: 'c1', performedAt: '2026-01-01T00:00:00Z' };
  const allSchedules = JSON.stringify(maintenanceScheduleKeys.all);

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(maintenanceRecordService.createForVehicle).mockResolvedValue({} as never);
  });

  function renderCreate() {
    const { wrapper, invalidate } = makeWrapper();
    const { result } = renderHook(() => useCreateMaintenanceRecord('v1'), { wrapper });
    return { result, invalidate };
  }

  it('invalidates schedules when the record completes some', async () => {
    const { result, invalidate } = renderCreate();
    await result.current.mutateAsync({ ...attrs, completeScheduleIds: ['s1'] });

    expect(invalidatedKeys(invalidate)).toEqual(expect.arrayContaining(scheduleKeys));
  });

  it('invalidates schedules when that create fails', async () => {
    vi.mocked(maintenanceRecordService.createForVehicle).mockRejectedValue(new Error('422'));
    const { result, invalidate } = renderCreate();
    await expect(
      result.current.mutateAsync({ ...attrs, completeScheduleIds: ['s1'] }),
    ).rejects.toThrow();

    expect(invalidatedKeys(invalidate)).toEqual(expect.arrayContaining(scheduleKeys));
  });

  it.each([
    ['absent', attrs],
    ['empty', { ...attrs, completeScheduleIds: [] }],
  ])('leaves schedules alone when completeScheduleIds is %s', async (_name, input) => {
    const { result, invalidate } = renderCreate();
    await result.current.mutateAsync(input);

    expect(invalidatedKeys(invalidate)).not.toContain(allSchedules);
  });
});

describe('useMaintenanceSchedules', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(maintenanceScheduleService.listByVehicle).mockResolvedValue({ data: [] });
  });

  it('requests the largest page the server allows', async () => {
    const { wrapper } = makeWrapper();
    const { result } = renderHook(() => useMaintenanceSchedules('v1'), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(maintenanceScheduleService.listByVehicle).toHaveBeenCalledWith('v1', { pageSize: 100 });
  });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { apiClient } from '../../lib/api/client';
import { maintenanceRecordService } from './MaintenanceRecordService';

vi.mock('../../lib/api/client', () => ({
  apiClient: { request: vi.fn() },
}));

describe('maintenanceRecordService.listByVehicle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiClient.request).mockResolvedValue({ data: [] });
  });

  it('sends the category filter alongside the page parameters', async () => {
    await maintenanceRecordService.listByVehicle('v1', undefined, {
      page: 1,
      pageSize: 1,
      categoryId: 'c1',
    });

    const path = vi.mocked(apiClient.request).mock.calls[0]?.[0] as string;
    const url = new URL(path, 'http://test.local');
    expect(url.pathname).toBe('/api/fleet/vehicles/v1/maintenance-records');
    expect(url.searchParams.get('categoryId')).toBe('c1');
    expect(url.searchParams.get('page[number]')).toBe('1');
    expect(url.searchParams.get('page[size]')).toBe('1');
    expect(url.searchParams.has('kind')).toBe(false);
  });
});

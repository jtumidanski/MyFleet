import { describe, it, expect, vi, beforeEach } from 'vitest';
import { apiClient } from '../../lib/api/client';
import { maintenanceScheduleService } from './MaintenanceScheduleService';

vi.mock('../../lib/api/client', () => ({
  apiClient: { request: vi.fn() },
}));

describe('maintenanceScheduleService.listByVehicle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiClient.request).mockResolvedValue({ data: [] });
  });

  it('sends the page size', async () => {
    await maintenanceScheduleService.listByVehicle('v1', { pageSize: 100 });

    const path = vi.mocked(apiClient.request).mock.calls[0]?.[0] as string;
    expect(path).toBe('/api/fleet/vehicles/v1/maintenance-schedules?page%5Bsize%5D=100');
  });

  it('sends no query string without parameters', async () => {
    await maintenanceScheduleService.listByVehicle('v1');

    expect(vi.mocked(apiClient.request).mock.calls[0]?.[0]).toBe(
      '/api/fleet/vehicles/v1/maintenance-schedules',
    );
  });
});

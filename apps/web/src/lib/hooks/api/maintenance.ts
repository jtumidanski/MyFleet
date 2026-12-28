import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { maintenanceRecordService } from '../../../services/api/MaintenanceRecordService';
import { maintenanceScheduleService } from '../../../services/api/MaintenanceScheduleService';
import { maintenanceCategoryService } from '../../../services/api/MaintenanceCategoryService';
import { mediaService } from '../../../services/api/MediaService';
import { vehicleKeys } from './vehicles';
import { invalidateOdometerQueries } from './mileage';
import { dashboardKeys } from './dashboard';
import { RECORD_PAGE_SIZE } from './pageSize';
import type {
  CreateMaintenanceRecordAttributes,
  UpdateMaintenanceRecordAttributes,
} from '../../../types/models/maintenanceRecord';
import type {
  CreateMaintenanceScheduleAttributes,
  UpdateMaintenanceScheduleAttributes,
  CompleteMaintenanceScheduleAttributes,
} from '../../../types/models/maintenanceSchedule';
import type {
  CreateMaintenanceCategoryAttributes,
  MaintenanceCategoryKind,
} from '../../../types/models/maintenanceCategory';

// ---------------------------------------------------------------------------
// Query key factories
// ---------------------------------------------------------------------------

/**
 * Hierarchical query-key factory for maintenance records.
 * all                              -> ['maintenanceRecords']
 * lists()                          -> ['maintenanceRecords', 'list']
 * list({ vehicleId, kind })        -> ['maintenanceRecords', 'list', { vehicleId, kind }]
 * latest({ vehicleId, categoryId }) -> ['maintenanceRecords', 'list', 'latest', { vehicleId, categoryId }]
 *                                     (under lists(), so invalidating lists() covers it)
 * details()                        -> ['maintenanceRecords', 'detail']
 * detail(id)                       -> ['maintenanceRecords', 'detail', id]
 */
export const maintenanceRecordKeys = {
  all: ['maintenanceRecords'] as const,
  lists: () => [...maintenanceRecordKeys.all, 'list'] as const,
  list: (params: { vehicleId: string; kind?: MaintenanceCategoryKind }) =>
    [...maintenanceRecordKeys.lists(), params] as const,
  latest: (params: { vehicleId: string; categoryId: string }) =>
    [...maintenanceRecordKeys.lists(), 'latest', params] as const,
  details: () => [...maintenanceRecordKeys.all, 'detail'] as const,
  detail: (id: string) => [...maintenanceRecordKeys.details(), id] as const,
};

/**
 * Hierarchical query-key factory for maintenance schedules.
 * all                              -> ['maintenanceSchedules']
 * lists()                          -> ['maintenanceSchedules', 'list']
 * list({ vehicleId })              -> ['maintenanceSchedules', 'list', { vehicleId }]
 * listQueue({ fleetId, state })    -> ['maintenanceSchedules', 'queue', { fleetId, state }]
 * details()                        -> ['maintenanceSchedules', 'detail']
 * detail(id)                       -> ['maintenanceSchedules', 'detail', id]
 */
export const maintenanceScheduleKeys = {
  all: ['maintenanceSchedules'] as const,
  lists: () => [...maintenanceScheduleKeys.all, 'list'] as const,
  list: (params: { vehicleId: string }) => [...maintenanceScheduleKeys.lists(), params] as const,
  queues: () => [...maintenanceScheduleKeys.all, 'queue'] as const,
  queue: (params: { fleetId: string; state: 'upcoming' | 'overdue' }) =>
    [...maintenanceScheduleKeys.queues(), params] as const,
  details: () => [...maintenanceScheduleKeys.all, 'detail'] as const,
  detail: (id: string) => [...maintenanceScheduleKeys.details(), id] as const,
};

/**
 * Hierarchical query-key factory for maintenance categories.
 * all              -> ['maintenanceCategories']
 * lists()          -> ['maintenanceCategories', 'list']
 * list({ kind })   -> ['maintenanceCategories', 'list', { kind }]
 */
export const maintenanceCategoryKeys = {
  all: ['maintenanceCategories'] as const,
  lists: () => [...maintenanceCategoryKeys.all, 'list'] as const,
  list: (params: { kind?: MaintenanceCategoryKind }) =>
    [...maintenanceCategoryKeys.lists(), params] as const,
};

// ---------------------------------------------------------------------------
// Invalidation
// ---------------------------------------------------------------------------

/**
 * Refetch everything derived from a vehicle's schedules:
 *  - maintenanceScheduleKeys.all — vehicle lists, details, and the fleet's
 *    upcoming/overdue queues
 *  - vehicleKeys.lists() and vehicleKeys.detail(vehicleId) — nextDue is
 *    server-derived from the schedule rows
 *  - dashboardKeys.all — dashboards summarize what is due
 */
export function invalidateScheduleQueries(queryClient: QueryClient, vehicleId: string): void {
  void queryClient.invalidateQueries({ queryKey: maintenanceScheduleKeys.all });
  void queryClient.invalidateQueries({ queryKey: vehicleKeys.lists() });
  void queryClient.invalidateQueries({ queryKey: vehicleKeys.detail(vehicleId) });
  void queryClient.invalidateQueries({ queryKey: dashboardKeys.all });
}

// ---------------------------------------------------------------------------
// Category queries
// ---------------------------------------------------------------------------

/** GET /api/fleet/maintenance-categories — all categories, or one kind. */
export function useMaintenanceCategories(kind?: MaintenanceCategoryKind) {
  return useQuery({
    queryKey: maintenanceCategoryKeys.list({ kind }),
    queryFn: () => maintenanceCategoryService.list(kind),
    staleTime: 10 * 60 * 1000, // Categories are relatively static
    gcTime: 30 * 60 * 1000,
    select: (result) => result.data,
  });
}

// ---------------------------------------------------------------------------
// Category mutations
// ---------------------------------------------------------------------------

/**
 * POST /api/fleet/maintenance-categories — create a free-form category.
 *
 * The server is idempotent on case-insensitive name, so a "create" may return
 * a pre-existing system or fleet row. Callers must use the returned resource's
 * id rather than assuming a new one was minted.
 */
export function useCreateMaintenanceCategory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (attrs: CreateMaintenanceCategoryAttributes) =>
      maintenanceCategoryService.create(attrs),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: maintenanceCategoryKeys.all });
    },
  });
}

// ---------------------------------------------------------------------------
// Maintenance record queries
// ---------------------------------------------------------------------------

/**
 * GET /api/fleet/vehicles/{vehicleId}/maintenance-records[?kind=…]
 *
 * Infinite rather than single-page: the unified records feed merges this with
 * two other independently-paginated sources, and a merge over sources that
 * REPLACE their rows on page advance would drop the newest rows from view.
 * Pages accumulate; `rows` is every page fetched so far.
 */
export function useMaintenanceRecords(
  vehicleId: string | null | undefined,
  kind?: MaintenanceCategoryKind,
) {
  return useInfiniteQuery({
    queryKey: maintenanceRecordKeys.list({ vehicleId: vehicleId ?? '', kind }),
    queryFn: ({ pageParam }) =>
      maintenanceRecordService.listByVehicle(vehicleId as string, kind, {
        page: pageParam,
        pageSize: RECORD_PAGE_SIZE,
      }),
    initialPageParam: 1,
    getNextPageParam: (lastPage, allPages) =>
      allPages.length < (lastPage.meta?.totalPages ?? 1) ? allPages.length + 1 : undefined,
    enabled: !!vehicleId,
    staleTime: 60 * 1000,
    gcTime: 5 * 60 * 1000,
    select: (data) => ({
      rows: data.pages.flatMap((p) => p.data),
      // Read from the LAST page, not the first: `total` can change between
      // fetches, and the last page is the freshest information we have.
      total: data.pages[data.pages.length - 1]?.meta?.total ?? 0,
    }),
  });
}

/**
 * GET /api/fleet/vehicles/{vehicleId}/maintenance-records?categoryId=… — the
 * newest record in one category, or null when there is none.
 *
 * No placeholderData: carrying the previous category's record forward would
 * offer it as this category's last service.
 */
export function useLatestMaintenanceRecord(
  vehicleId: string,
  categoryId: string,
  options: { enabled: boolean },
) {
  return useQuery({
    queryKey: maintenanceRecordKeys.latest({ vehicleId, categoryId }),
    queryFn: async () => {
      const result = await maintenanceRecordService.listByVehicle(vehicleId, undefined, {
        page: 1,
        pageSize: 1,
        categoryId,
      });
      // An older server ignores the categoryId parameter and returns the newest
      // record of any category. That must not pass as this category's.
      const record = result.data[0];
      if (record && record.attributes.categoryId !== categoryId) {
        throw new Error('maintenance record lookup returned another category');
      }
      return result;
    },
    enabled: options.enabled && !!vehicleId && !!categoryId,
    staleTime: 60 * 1000,
    gcTime: 5 * 60 * 1000,
    select: (result) => result.data[0] ?? null,
  });
}

/** GET /api/fleet/maintenance-records/{id} */
export function useMaintenanceRecord(id: string | null | undefined) {
  return useQuery({
    queryKey: maintenanceRecordKeys.detail(id ?? ''),
    queryFn: () => maintenanceRecordService.get(id as string),
    enabled: !!id,
    staleTime: 60 * 1000,
    gcTime: 5 * 60 * 1000,
  });
}

// ---------------------------------------------------------------------------
// Maintenance record mutations
// ---------------------------------------------------------------------------

/**
 * POST /api/fleet/vehicles/{vehicleId}/maintenance-records
 *
 * On settle invalidates the record lists and the odometer queries. When
 * completeScheduleIds was sent it also calls invalidateScheduleQueries, on
 * failure too: a rejected selection means the cached schedules are stale.
 */
export function useCreateMaintenanceRecord(vehicleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (attrs: CreateMaintenanceRecordAttributes) =>
      maintenanceRecordService.createForVehicle(vehicleId, attrs),
    onSettled: (_data, _error, attrs) => {
      void queryClient.invalidateQueries({ queryKey: maintenanceRecordKeys.lists() });
      invalidateOdometerQueries(queryClient, vehicleId);
      if (attrs.completeScheduleIds?.length) {
        invalidateScheduleQueries(queryClient, vehicleId);
      }
    },
  });
}

/** PATCH /api/fleet/maintenance-records/{id} — partial update. */
export function useUpdateMaintenanceRecord(vehicleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      attributes,
    }: {
      id: string;
      attributes: UpdateMaintenanceRecordAttributes;
    }) => maintenanceRecordService.patch(id, attributes),
    onSettled: (_data, _error, variables) => {
      void queryClient.invalidateQueries({ queryKey: maintenanceRecordKeys.lists() });
      void queryClient.invalidateQueries({ queryKey: maintenanceRecordKeys.detail(variables.id) });
      invalidateOdometerQueries(queryClient, vehicleId);
    },
  });
}

/**
 * POST /api/fleet/maintenance-records/{id}/document-media — attach one
 * already-uploaded (confirmed) media object to an existing record.
 *
 * This is what lets the record drawer's Edit flow actually attach files a
 * user picks mid-edit: `UpdateMaintenanceRecordAttributes` (the PATCH body)
 * has no `documentMediaIds` field, so an update alone cannot carry new
 * attachments — this append endpoint is the only server-side path that can.
 */
export function useAppendMaintenanceRecordDocument(vehicleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, mediaId }: { id: string; mediaId: string }) =>
      maintenanceRecordService.appendDocumentMedia(id, mediaId),
    onSettled: (_data, _error, variables) => {
      // lists() matters as much as detail(): the records table renders its
      // attachment-count affordance from the list payload's documentMediaIds,
      // so omitting it leaves that count stale after an edit-time attach.
      void queryClient.invalidateQueries({ queryKey: maintenanceRecordKeys.lists() });
      void queryClient.invalidateQueries({ queryKey: maintenanceRecordKeys.detail(variables.id) });
      void queryClient.invalidateQueries({ queryKey: vehicleKeys.detail(vehicleId) });
    },
  });
}

/**
 * DELETE /api/fleet/maintenance-records/{id}/document-media/{mediaId}, then
 * DELETE /api/media/{mediaId}.
 *
 * Two services own half of this each, and both halves are required:
 *   1. fleet-service holds the join row the drawer lists.
 *   2. media-service holds the object the bytes come from.
 *
 * Order matters. The reference goes first because it is the one the user can
 * see; if the object delete then fails, the drawer is still correct and the
 * orphan is media-service's purge_after sweep to reap. Doing it the other way
 * round would leave a listed reference pointing at bytes that are already
 * gone. That is also why the object delete is best-effort: a failure there is
 * invisible to the user and must not report the removal as failed. This is
 * useRemoveVehiclePhoto's shape, and the reasoning transfers verbatim.
 *
 * The swallowed error is logged rather than discarded — it is not worth a
 * toast, but it should not be invisible either.
 */
export function useRemoveMaintenanceRecordDocument(vehicleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, mediaId }: { id: string; mediaId: string }) => {
      await maintenanceRecordService.removeDocumentMedia(id, mediaId);
      try {
        await mediaService.remove(mediaId);
      } catch (err) {
        console.warn('[attachments] detached reference removed, media delete failed:', err);
      }
    },
    onSettled: (_data, _error, variables) => {
      void queryClient.invalidateQueries({ queryKey: maintenanceRecordKeys.lists() });
      void queryClient.invalidateQueries({ queryKey: maintenanceRecordKeys.detail(variables.id) });
      void queryClient.invalidateQueries({ queryKey: vehicleKeys.detail(vehicleId) });
    },
  });
}

/** DELETE /api/fleet/maintenance-records/{id} — soft delete */
export function useDeleteMaintenanceRecord(vehicleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => maintenanceRecordService.remove(id),
    onSettled: (_data, _error, id) => {
      void queryClient.invalidateQueries({ queryKey: maintenanceRecordKeys.lists() });
      void queryClient.invalidateQueries({ queryKey: maintenanceRecordKeys.detail(id) });
      invalidateOdometerQueries(queryClient, vehicleId);
    },
  });
}

// ---------------------------------------------------------------------------
// Maintenance schedule queries
// ---------------------------------------------------------------------------

/** GET /api/fleet/vehicles/{vehicleId}/maintenance-schedules */
export function useMaintenanceSchedules(vehicleId: string | null | undefined) {
  return useQuery({
    queryKey: maintenanceScheduleKeys.list({ vehicleId: vehicleId ?? '' }),
    queryFn: () =>
      maintenanceScheduleService.listByVehicle(vehicleId as string, {
        pageSize: RECORD_PAGE_SIZE,
      }),
    enabled: !!vehicleId,
    staleTime: 60 * 1000,
    gcTime: 5 * 60 * 1000,
    select: (result) => result.data,
  });
}

/** GET /api/fleet/maintenance-schedules/{id} */
export function useMaintenanceSchedule(id: string | null | undefined) {
  return useQuery({
    queryKey: maintenanceScheduleKeys.detail(id ?? ''),
    queryFn: () => maintenanceScheduleService.get(id as string),
    enabled: !!id,
    staleTime: 60 * 1000,
    gcTime: 5 * 60 * 1000,
  });
}

/** GET /api/fleet/fleets/{fleetId}/maintenance/upcoming */
export function useUpcomingMaintenanceQueue(fleetId: string | null | undefined) {
  return useQuery({
    queryKey: maintenanceScheduleKeys.queue({ fleetId: fleetId ?? '', state: 'upcoming' }),
    queryFn: () => maintenanceScheduleService.listUpcoming(fleetId as string),
    enabled: !!fleetId,
    staleTime: 60 * 1000,
    gcTime: 5 * 60 * 1000,
    select: (result) => result.data,
  });
}

/** GET /api/fleet/fleets/{fleetId}/maintenance/overdue */
export function useOverdueMaintenanceQueue(fleetId: string | null | undefined) {
  return useQuery({
    queryKey: maintenanceScheduleKeys.queue({ fleetId: fleetId ?? '', state: 'overdue' }),
    queryFn: () => maintenanceScheduleService.listOverdue(fleetId as string),
    enabled: !!fleetId,
    staleTime: 60 * 1000,
    gcTime: 5 * 60 * 1000,
    select: (result) => result.data,
  });
}

// ---------------------------------------------------------------------------
// Maintenance schedule mutations
// ---------------------------------------------------------------------------

/** POST /api/fleet/vehicles/{vehicleId}/maintenance-schedules */
export function useCreateMaintenanceSchedule(vehicleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (attrs: CreateMaintenanceScheduleAttributes) =>
      maintenanceScheduleService.createForVehicle(vehicleId, attrs),
    onSettled: () => invalidateScheduleQueries(queryClient, vehicleId),
  });
}

/** PATCH /api/fleet/maintenance-schedules/{id} — partial update. */
export function useUpdateMaintenanceSchedule(vehicleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      attributes,
    }: {
      id: string;
      attributes: UpdateMaintenanceScheduleAttributes;
    }) => maintenanceScheduleService.patch(id, attributes),
    onSettled: () => invalidateScheduleQueries(queryClient, vehicleId),
  });
}

/** DELETE /api/fleet/maintenance-schedules/{id} */
export function useDeleteMaintenanceSchedule(vehicleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => maintenanceScheduleService.remove(id),
    onSettled: () => invalidateScheduleQueries(queryClient, vehicleId),
  });
}

/**
 * POST /api/fleet/maintenance-schedules/{id}/complete
 *
 * On settle invalidates:
 *  - maintenanceRecordKeys.lists() — a new record was created
 *  - everything invalidateScheduleQueries covers — schedule state changes
 *  - odometer queries (vehicle list/detail, mileage, dashboards) — completion appends a mileage record
 */
export function useCompleteMaintenanceSchedule(vehicleId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      attributes,
    }: {
      id: string;
      attributes: CompleteMaintenanceScheduleAttributes;
    }) => maintenanceScheduleService.complete(id, attributes),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: maintenanceRecordKeys.lists() });
      invalidateScheduleQueries(queryClient, vehicleId);
      invalidateOdometerQueries(queryClient, vehicleId);
    },
  });
}

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { DeleteScheduleDialog } from './DeleteScheduleDialog';
import { maintenanceScheduleService } from '../../../../services/api/MaintenanceScheduleService';
import { expectNoCall } from '../../../../test/expectNoCall';
import type {
  MaintenanceSchedule,
  MaintenanceScheduleAttributes,
} from '../../../../types/models/maintenanceSchedule';

vi.mock('../../../../services/api/MaintenanceScheduleService', () => ({
  maintenanceScheduleService: { remove: vi.fn() },
}));

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

function schedule(overrides: Partial<MaintenanceScheduleAttributes> = {}): MaintenanceSchedule {
  return {
    id: 's1',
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
      ...overrides,
    },
  };
}

/**
 * Mirrors the page: the dialog is mounted only while open, and an opener that
 * outlives the close stands in for the card's Delete button. The section is
 * where focus goes once that button is gone.
 */
function Harness({
  item,
  onClose,
}: {
  item: MaintenanceSchedule;
  onClose: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const sectionRef = useRef<HTMLDivElement>(null);
  return (
    <>
      <div ref={sectionRef} tabIndex={-1} data-testid="section">
        <button type="button" onClick={() => setOpen(true)}>
          Open
        </button>
      </div>
      {open && (
        <DeleteScheduleDialog
          open={open}
          onOpenChange={(next) => {
            onClose(next);
            setOpen(next);
          }}
          schedule={item}
          categoryName="Oil Change"
          returnFocusRef={sectionRef}
        />
      )}
    </>
  );
}

async function renderDialog(item: MaintenanceSchedule = schedule()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const onOpenChange = vi.fn();
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={client}>
      <Harness item={item} onClose={onOpenChange} />
    </QueryClientProvider>,
  );
  await user.click(screen.getByRole('button', { name: 'Open' }));
  return { onOpenChange, user };
}

const remove = vi.mocked(maintenanceScheduleService.remove);

beforeEach(() => {
  remove.mockReset();
  remove.mockResolvedValue(undefined);
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
});

const cancelButton = () => screen.getByRole('button', { name: 'Cancel' });
const deleteButton = () => screen.getByRole('button', { name: 'Delete' });

describe('DeleteScheduleDialog', () => {
  it('names the schedule and says what is kept', async () => {
    await renderDialog();

    expect(
      screen.getByRole('alertdialog', { name: 'Delete the Oil Change schedule?' }),
    ).toHaveAccessibleDescription(
      'Every 5,000 miles. This permanently deletes the schedule. Your service records are kept.',
    );
  });

  it('describes a completed one-time schedule, which has no due point left', async () => {
    await renderDialog(schedule({ oneTime: true, active: false, intervalMiles: undefined }));

    expect(screen.getByRole('alertdialog')).toHaveAccessibleDescription(
      'Completed one-time schedule. This permanently deletes the schedule. Your service records are kept.',
    );
  });

  it.each([
    ['Cancel', (user: ReturnType<typeof userEvent.setup>) => user.click(cancelButton())],
    ['Escape', (user: ReturnType<typeof userEvent.setup>) => user.keyboard('{Escape}')],
  ])('makes no request on %s and returns focus to the opener', async (_name, dismiss) => {
    const { user, onOpenChange } = await renderDialog();

    await dismiss(user);

    expect(onOpenChange).toHaveBeenCalledWith(false);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus());
    expect(screen.getByTestId('section')).not.toHaveFocus();
    await expectNoCall(remove);
  });

  it('deletes once, toasts, closes and moves focus to the section', async () => {
    const { user, onOpenChange } = await renderDialog();

    await user.click(deleteButton());

    await waitFor(() => expect(screen.getByTestId('section')).toHaveFocus());
    expect(remove.mock.calls).toEqual([['s1']]);
    expect(toast.success).toHaveBeenCalledWith('Maintenance schedule deleted');
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('cannot be dismissed or resubmitted while the request is pending', async () => {
    remove.mockReturnValue(new Promise(() => {}));
    const { user, onOpenChange } = await renderDialog();

    await user.click(deleteButton());

    await waitFor(() => expect(deleteButton()).toBeDisabled());
    expect(cancelButton()).toBeDisabled();
    await user.keyboard('{Escape}');
    await expectNoCall(onOpenChange);
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the server’s message', new Error('Schedule is locked'), 'Schedule is locked'],
    ['a fallback', new Error(''), 'Could not delete maintenance schedule'],
  ])('toasts %s on failure and stays open', async (_name, error, expected) => {
    remove.mockRejectedValue(error);
    const { user, onOpenChange } = await renderDialog();

    await user.click(deleteButton());

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expected));
    await expectNoCall(onOpenChange);
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    await waitFor(() => expect(deleteButton()).toBeEnabled());
  });
});

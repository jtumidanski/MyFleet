import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ScheduleCard } from './ScheduleCard';
import type {
  MaintenanceSchedule,
  MaintenanceScheduleAttributes,
} from '../../../../types/models/maintenanceSchedule';

function schedule(overrides: Partial<MaintenanceScheduleAttributes> = {}): MaintenanceSchedule {
  return {
    id: 's1',
    type: 'maintenanceSchedules',
    attributes: {
      vehicleId: 'v1',
      categoryId: 'c1',
      recurrenceType: 'time',
      intervalMonths: 6,
      oneTime: false,
      status: 'ok',
      severity: 'informational',
      active: true,
      ...overrides,
    },
  };
}

function renderCard(
  s: MaintenanceSchedule,
  props: Partial<React.ComponentProps<typeof ScheduleCard>> = {},
) {
  const onComplete = props.onComplete ?? vi.fn();
  const onConvert = props.onConvert ?? vi.fn();
  const onEdit = props.onEdit ?? vi.fn();
  const onDelete = props.onDelete ?? vi.fn();
  render(
    <ScheduleCard
      schedule={s}
      categoryName="Oil Change"
      canWrite
      {...props}
      onComplete={onComplete}
      onConvert={onConvert}
      onEdit={onEdit}
      onDelete={onDelete}
    />,
  );
  return { onComplete, onConvert, onEdit, onDelete };
}

describe('ScheduleCard — recurring', () => {
  it('shows the interval and no one-time badge', () => {
    renderCard(schedule());
    expect(screen.getByText(/every 6 months/i)).toBeInTheDocument();
    expect(screen.queryByText(/one-time/i)).not.toBeInTheDocument();
  });

  it('offers Complete when the user can write', async () => {
    const user = userEvent.setup();
    const { onComplete } = renderCard(schedule());
    await user.click(screen.getByRole('button', { name: /complete/i }));
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('hides the actions for a read-only user', () => {
    renderCard(schedule(), { canWrite: false });
    expect(screen.queryByRole('button', { name: /complete/i })).not.toBeInTheDocument();
  });
});

describe('ScheduleCard — active one-time', () => {
  it('badges the card and states the due point instead of an interval', () => {
    renderCard(
      schedule({
        oneTime: true,
        intervalMonths: undefined,
        dueDate: '2026-11-30T00:00:00Z',
        recurrenceType: 'time',
      }),
    );
    expect(screen.getByText(/one-time/i)).toBeInTheDocument();
    expect(screen.getByText(/^due /i)).toBeInTheDocument();
    expect(screen.queryByText(/every/i)).not.toBeInTheDocument();
  });

  it('states a mileage due point', () => {
    renderCard(
      schedule({
        oneTime: true,
        intervalMonths: undefined,
        recurrenceType: 'mileage',
        dueMileage: 60000,
      }),
    );
    expect(screen.getByText(/at 60,000 miles/i)).toBeInTheDocument();
  });

  it('still offers Complete', () => {
    renderCard(
      schedule({
        oneTime: true,
        intervalMonths: undefined,
        dueMileage: 60000,
        recurrenceType: 'mileage',
      }),
    );
    expect(screen.getByRole('button', { name: /complete/i })).toBeInTheDocument();
  });
});

describe('ScheduleCard — completed one-time', () => {
  const completed = schedule({
    oneTime: true,
    intervalMonths: undefined,
    recurrenceType: 'mileage',
    active: false,
    lastCompletedDate: '2026-06-01T00:00:00Z',
    lastCompletedMileage: 60100,
  });

  // FR-COMPLETE-3: a deactivated schedule keeps showing BOTH its completion
  // date and its completion odometer.
  it('shows the completion date and odometer and drops the Complete action', () => {
    renderCard(completed);
    const line = screen.getByText(/^completed /i);
    expect(line).toBeInTheDocument();
    expect(line.textContent).toMatch(/60,100 miles/);
    expect(screen.queryByRole('button', { name: /^complete$/i })).not.toBeInTheDocument();
  });

  it('offers Set up recurrence to a writer', async () => {
    const user = userEvent.setup();
    const { onConvert } = renderCard(completed);
    await user.click(screen.getByRole('button', { name: /set up recurrence/i }));
    expect(onConvert).toHaveBeenCalledTimes(1);
  });

  it('does not offer Set up recurrence to a read-only user', () => {
    renderCard(completed, { canWrite: false });
    expect(screen.queryByRole('button', { name: /set up recurrence/i })).not.toBeInTheDocument();
  });

  // The conversion path exists only for one-time schedules; a deactivated
  // recurring schedule has nothing to convert to.
  it('does not offer Set up recurrence on a deactivated recurring schedule', () => {
    renderCard(schedule({ active: false, lastCompletedDate: '2026-06-01T00:00:00Z' }));
    expect(screen.queryByRole('button', { name: /set up recurrence/i })).not.toBeInTheDocument();
  });
});

describe('ScheduleCard — edit and delete actions', () => {
  const edit = { name: 'Edit Oil Change schedule' };
  const remove = { name: 'Delete Oil Change schedule' };

  it('offers both on an active schedule and passes it to each handler', async () => {
    const user = userEvent.setup();
    const s = schedule();
    const { onEdit, onDelete } = renderCard(s);
    await user.click(screen.getByRole('button', edit));
    expect(onEdit).toHaveBeenCalledExactlyOnceWith(s);
    await user.click(screen.getByRole('button', remove));
    expect(onDelete).toHaveBeenCalledExactlyOnceWith(s);
  });

  it('offers only Delete on an inactive schedule', () => {
    renderCard(schedule({ active: false }));
    expect(screen.queryByRole('button', edit)).not.toBeInTheDocument();
    expect(screen.getByRole('button', remove)).toBeInTheDocument();
  });

  it.each([true, false])('offers neither to a read-only user (active: %s)', (active) => {
    renderCard(schedule({ active }), { canWrite: false });
    expect(screen.queryByRole('button', edit)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', remove)).not.toBeInTheDocument();
  });
});

describe('ScheduleCard — next-due line', () => {
  const due = { nextDueDate: '2027-06-28T00:00:00Z', nextDueMileage: 68538 };

  it.each<[string, Partial<MaintenanceScheduleAttributes>, string]>([
    [
      'hybrid',
      { recurrenceType: 'hybrid', intervalMiles: 5000 },
      'Next due Jun 28, 2027 · at 68,538 miles',
    ],
    ['time', { recurrenceType: 'time' }, 'Next due Jun 28, 2027'],
    [
      'mileage',
      { recurrenceType: 'mileage', intervalMonths: undefined, intervalMiles: 5000 },
      'Next due at 68,538 miles',
    ],
    [
      'hybrid with no due mileage',
      { recurrenceType: 'hybrid', nextDueMileage: 0 },
      'Next due Jun 28, 2027',
    ],
  ])('states where an active %s schedule falls due next', (_name, overrides, expected) => {
    renderCard(schedule({ ...due, ...overrides }));
    expect(screen.getByText(/^next due /i).textContent).toBe(expected);
  });

  it.each<[string, Partial<MaintenanceScheduleAttributes>]>([
    ['a time schedule with no due date', { nextDueDate: undefined }],
    ["a time schedule with Go's zero date", { nextDueDate: '0001-01-01T00:00:00Z' }],
    ['an active one-time schedule', { oneTime: true, intervalMonths: undefined }],
    ['an inactive repeating schedule', { active: false }],
  ])('shows no next-due line on %s', (_name, overrides) => {
    renderCard(schedule({ ...due, ...overrides }));
    expect(screen.queryByText(/next due/i)).not.toBeInTheDocument();
  });
});

// The API sends calendar dates as UTC midnight, which is the previous day in
// any zone west of Greenwich.
describe('ScheduleCard — calendar dates west of UTC', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('shows a one-time due date on its own day', () => {
    vi.stubEnv('TZ', 'America/Los_Angeles');
    renderCard(
      schedule({ oneTime: true, intervalMonths: undefined, dueDate: '2027-01-15T00:00:00Z' }),
    );
    expect(screen.getByText(/due Jan 15, 2027/)).toBeInTheDocument();
  });

  it('shows a completion date on its own day', () => {
    vi.stubEnv('TZ', 'America/Los_Angeles');
    renderCard(schedule({ active: false, lastCompletedDate: '2026-06-01T00:00:00Z' }));
    expect(screen.getByText(/Jun 1, 2026/)).toBeInTheDocument();
  });
});

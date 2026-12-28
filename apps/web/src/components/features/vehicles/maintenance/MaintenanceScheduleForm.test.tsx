import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MaintenanceScheduleForm } from './MaintenanceScheduleForm';
import { maintenanceRecordService } from '../../../../services/api/MaintenanceRecordService';
import { expectNoCall, flushPending } from '../../../../test/expectNoCall';
import type { MaintenanceCategory } from '../../../../types/models/maintenanceCategory';
import type { MaintenanceRecord } from '../../../../types/models/maintenanceRecord';
import type {
  MaintenanceSchedule,
  MaintenanceScheduleAttributes,
} from '../../../../types/models/maintenanceSchedule';

vi.mock('../../../../services/api/MaintenanceRecordService', () => ({
  maintenanceRecordService: { listByVehicle: vi.fn() },
}));

// cmdk scrolls the selected item into view; jsdom does not implement it. Same
// stub MaintenanceRecordForm.test.tsx installs.
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

const categories: MaintenanceCategory[] = [
  {
    id: 'c1',
    type: 'maintenanceCategories',
    attributes: { name: 'Oil Change', systemDefined: true, kind: 'maintenance' },
  },
  {
    id: 'c2',
    type: 'maintenanceCategories',
    attributes: { name: 'Tire Rotation', systemDefined: true, kind: 'maintenance' },
  },
];

function record(mileage = 63538): MaintenanceRecord {
  return {
    id: 'r1',
    type: 'maintenanceRecords',
    attributes: {
      vehicleId: 'v1',
      categoryId: 'c1',
      performedAt: '2026-11-03T00:00:00Z',
      mileage,
      cost: 0,
      createdAt: '2026-11-03T00:00:00Z',
    },
  };
}

type ListResult = Awaited<ReturnType<typeof maintenanceRecordService.listByVehicle>>;

const listByVehicle = vi.mocked(maintenanceRecordService.listByVehicle);

/** Answers each category with its own records; only `c1` has one by default. */
function mockRecords(c1: MaintenanceRecord[] = [record()]) {
  listByVehicle.mockImplementation((_vehicleId, _kind, params) =>
    Promise.resolve({ data: params?.categoryId === 'c1' ? c1 : [] } as ListResult),
  );
}

function deferred() {
  let resolve: (value: ListResult) => void = () => undefined;
  const promise = new Promise<ListResult>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => {
  // Only the clock is frozen; timers stay real, so user-event still works.
  vi.setSystemTime(new Date('2026-12-28T12:00:00Z'));
  listByVehicle.mockReset();
  mockRecords();
});

afterEach(() => {
  vi.useRealTimers();
  onlineManager.setOnline(true);
});

// CategoryCombobox mounts a mutation hook, so every render needs a provider.
function renderForm(props: Partial<React.ComponentProps<typeof MaintenanceScheduleForm>> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onSubmit = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <MaintenanceScheduleForm
        vehicleId="v1"
        categories={categories}
        currentMileage={65328}
        onSubmit={onSubmit}
        {...props}
      />
    </QueryClientProvider>,
  );
  return { client, onSubmit, user: userEvent.setup() };
}

type User = ReturnType<typeof userEvent.setup>;

/** Pick an option from a shadcn/ui Select or the category combobox. */
async function pick(user: User, triggerName: string, optionName: string) {
  await user.click(screen.getByRole('combobox', { name: triggerName }));
  await user.click(await screen.findByRole('option', { name: optionName }));
}

const chooseCategory = (user: User, name = 'Oil Change') => pick(user, 'Category', name);
const chooseAxis = (user: User, name: string) => pick(user, 'Track by', name);
const chooseKind = (user: User, name: string) => pick(user, 'Does this repeat?', name);

const radio = (name: string) => screen.getByRole('radio', { name });
const queryRadio = (name: string) => screen.queryByRole('radio', { name });

async function chooseOption(user: User, name: string) {
  await user.click(await screen.findByRole('radio', { name }));
}

/** Matches the start of a label, which may carry a required marker. */
function labelled(label: string) {
  return new RegExp(`^${label.replace(/[()]/g, '\\$&')}`);
}

const input = (label: string) => screen.getByLabelText(labelled(label));
const queryInput = (label: string) => screen.queryByLabelText(labelled(label));

async function fill(user: User, label: string, value: string) {
  const element = input(label);
  await user.clear(element);
  await user.type(element, value);
}

const saveButton = () => screen.getByRole('button', { name: /save schedule/i });
const save = (user: User) => user.click(saveButton());
const preview = () => screen.getByRole('status');

/** Category `c1`, tracked by mileage every 5,000 miles. */
async function everyFiveThousandMiles(user: User, category = 'Oil Change') {
  await chooseCategory(user, category);
  await chooseAxis(user, 'Mileage');
  await fill(user, 'Every (miles)', '5000');
}

const LAST_DONE_ODOMETER = 'Odometer when last done (miles)';
const RECORD_ODOMETER = 'Odometer at that service (miles)';
const FIRST_DUE_ODOMETER = 'First due odometer (miles)';
const FAILED_LOOKUP =
  "We couldn't load this vehicle's records. You can still choose an option below.";
const NO_ODOMETER =
  'This vehicle has no odometer reading. Log one first, or choose another option.';

describe('MaintenanceScheduleForm required markers', () => {
  it('marks category, kind, and axis', () => {
    renderForm();

    for (const name of ['Category', 'Does this repeat?', 'Track by']) {
      expect(screen.getByRole('combobox', { name })).toHaveAttribute('aria-required', 'true');
    }
  });

  it('marks exactly the intervals the axis covers', async () => {
    const { user } = renderForm();

    expect(input('Every (months)')).toHaveAttribute('aria-required', 'true');
    expect(queryInput('Every (miles)')).not.toBeInTheDocument();

    await chooseAxis(user, 'Mileage');
    expect(input('Every (miles)')).toHaveAttribute('aria-required', 'true');
    expect(queryInput('Every (months)')).not.toBeInTheDocument();

    await chooseAxis(user, 'Whichever comes first');
    expect(input('Every (months)')).toHaveAttribute('aria-required', 'true');
    expect(input('Every (miles)')).toHaveAttribute('aria-required', 'true');
  });

  it('renders the required legend', () => {
    renderForm();

    expect(screen.getByText('Required')).toBeInTheDocument();
  });
});

describe('MaintenanceScheduleForm — kind', () => {
  it('asks for a starting point only once a category is chosen', async () => {
    const { user } = renderForm();
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();

    await chooseCategory(user);

    const group = await screen.findByRole('radiogroup', { name: 'When was this last done?' });
    expect(group).toHaveAttribute('aria-required', 'true');
  });

  it('replaces the intervals and starting point with a due point for one time', async () => {
    const { user } = renderForm();
    await chooseCategory(user);
    await screen.findByRole('radiogroup');

    await chooseKind(user, 'One time');

    expect(queryInput('Every (months)')).not.toBeInTheDocument();
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
    expect(input('Due date')).toBeInTheDocument();

    await chooseAxis(user, 'Mileage');
    expect(input('Due odometer (miles)')).toBeInTheDocument();
    expect(queryInput('Due date')).not.toBeInTheDocument();
  });
});

describe('MaintenanceScheduleForm — starting point', () => {
  it("counts from the vehicle's last record", async () => {
    const { user, onSubmit } = renderForm();
    await everyFiveThousandMiles(user);

    await waitFor(() => expect(radio('From your records')).toBeChecked());
    expect(radio('From your records')).toHaveAccessibleDescription('Nov 3, 2026 at 63,538 mi');
    expect(preview()).toHaveTextContent('Next due at 68,538 mi, 3,210 mi from now');

    await save(user);

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit).toHaveBeenCalledWith({
      categoryId: 'c1',
      recurrenceType: 'mileage',
      oneTime: false,
      intervalMiles: 5000,
      dueMileage: 68538,
    });
  });

  it('warns about a first due point already passed, and still saves it', async () => {
    const { user, onSubmit } = renderForm();
    await everyFiveThousandMiles(user);
    await chooseOption(user, 'Set the first due point myself');
    await fill(user, FIRST_DUE_ODOMETER, '63538');

    expect(preview()).toHaveTextContent('by 1,790 mi');

    await save(user);

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ dueMileage: 63538 })),
    );
  });

  const options = {
    record: {
      label: 'From your records',
      dueDate: '2027-05-03',
      dueMileage: 68538,
    },
    manual: { label: 'Enter it myself', dueDate: '2027-04-15', dueMileage: 65000 },
    today: { label: 'Not sure, start from today', dueDate: '2027-06-28', dueMileage: 70328 },
    firstDue: {
      label: 'Set the first due point myself',
      dueDate: '2027-02-01',
      dueMileage: 66000,
    },
  };
  const axes = [
    { axis: 'Time', recurrenceType: 'time', time: true, mileage: false },
    { axis: 'Mileage', recurrenceType: 'mileage', time: false, mileage: true },
    { axis: 'Whichever comes first', recurrenceType: 'hybrid', time: true, mileage: true },
  ];
  const cases = (Object.keys(options) as Array<keyof typeof options>).flatMap((option) =>
    axes.map((axis) => ({ option, ...axis })),
  );

  it.each(cases)('$option tracked by $axis', async ({ option, ...tracked }) => {
    const { time, mileage, recurrenceType } = tracked;
    const { user, onSubmit } = renderForm();
    const { label, dueDate, dueMileage } = options[option];

    await chooseCategory(user);
    await chooseAxis(user, tracked.axis);
    if (time) await fill(user, 'Every (months)', '6');
    if (mileage) await fill(user, 'Every (miles)', '5000');
    await chooseOption(user, label);
    if (option === 'manual') {
      if (time) await fill(user, 'Last done on', '2026-10-15');
      if (mileage) await fill(user, LAST_DONE_ODOMETER, '60000');
    }
    if (option === 'firstDue') {
      if (time) await fill(user, 'First due date', '2027-02-01');
      if (mileage) await fill(user, FIRST_DUE_ODOMETER, '66000');
    }

    const shown: Record<string, boolean> = {
      'Every (months)': time,
      'Every (miles)': mileage,
      'Last done on': option === 'manual' && time,
      [LAST_DONE_ODOMETER]: option === 'manual' && mileage,
      [RECORD_ODOMETER]: false,
      'First due date': option === 'firstDue' && time,
      [FIRST_DUE_ODOMETER]: option === 'firstDue' && mileage,
    };
    for (const [name, visible] of Object.entries(shown)) {
      expect(queryInput(name) !== null, name).toBe(visible);
    }

    await save(user);

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit).toHaveBeenCalledWith({
      categoryId: 'c1',
      recurrenceType,
      oneTime: false,
      intervalMonths: time ? 6 : undefined,
      intervalMiles: mileage ? 5000 : undefined,
      dueDate: time ? dueDate : undefined,
      dueMileage: mileage ? dueMileage : undefined,
    });
  });

  it('starts from today when the vehicle has no matching record', async () => {
    const { user } = renderForm();
    await chooseCategory(user, 'Tire Rotation');

    await waitFor(() => expect(radio('Not sure, start from today')).toBeChecked());
    expect(queryRadio('From your records')).not.toBeInTheDocument();
  });

  it('asks for the odometer a record did not capture', async () => {
    mockRecords([record(0)]);
    const { user, onSubmit } = renderForm();
    await everyFiveThousandMiles(user);

    await waitFor(() => expect(radio('From your records')).toBeChecked());
    expect(radio('From your records')).toHaveAccessibleDescription(
      'Nov 3, 2026, odometer not recorded',
    );
    expect(input(RECORD_ODOMETER)).toHaveAttribute('aria-required', 'true');
    expect(preview()).toBeEmptyDOMElement();

    await fill(user, RECORD_ODOMETER, '63000');
    expect(preview()).toHaveTextContent('Next due at 68,000 mi');

    await save(user);

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ dueMileage: 68000 })),
    );
  });
});

describe('MaintenanceScheduleForm — lookup', () => {
  it('holds the options and the save button while the lookup is pending', async () => {
    listByVehicle.mockReturnValue(deferred().promise);
    const { user } = renderForm();
    await chooseCategory(user);

    expect(screen.getByTestId('start-options-loading')).toBeInTheDocument();
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
  });

  it('preselects nothing after a failed lookup, and saves once an option is chosen', async () => {
    listByVehicle.mockRejectedValue(new Error('unavailable'));
    const { user, onSubmit } = renderForm();
    await chooseCategory(user);
    await fill(user, 'Every (months)', '6');

    expect(await screen.findByText(FAILED_LOOKUP)).toBeInTheDocument();
    for (const item of screen.getAllByRole('radio')) expect(item).not.toBeChecked();

    await save(user);
    expect(await screen.findByText('Choose when this was last done')).toBeInTheDocument();
    await expectNoCall(onSubmit, 'onSubmit');

    await chooseOption(user, 'Enter it myself');
    await fill(user, 'Last done on', '2026-10-15');
    await save(user);

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ dueDate: '2027-04-15' })),
    );
  });

  it('drops the choose-an-option error once a later lookup preselects one', async () => {
    listByVehicle.mockRejectedValue(new Error('unavailable'));
    const { client, user } = renderForm();
    await chooseCategory(user);
    await fill(user, 'Every (months)', '6');
    await screen.findByText(FAILED_LOOKUP);
    await save(user);
    await screen.findByText('Choose when this was last done');

    mockRecords();
    await act(() => client.invalidateQueries());

    await waitFor(() => expect(radio('From your records')).toBeChecked());
    expect(screen.queryByText('Choose when this was last done')).not.toBeInTheDocument();
  });

  it('keeps the choose-an-option error when a refetch fails again', async () => {
    listByVehicle.mockRejectedValue(new Error('unavailable'));
    const { client, user } = renderForm();
    await chooseCategory(user);
    await fill(user, 'Every (months)', '6');
    await screen.findByText(FAILED_LOOKUP);
    await save(user);
    await screen.findByText('Choose when this was last done');

    // Held open so the loading state renders between the two failures.
    let reject: (reason: Error) => void = () => undefined;
    listByVehicle.mockReturnValue(
      new Promise<ListResult>((_resolve, fail) => {
        reject = fail;
      }),
    );
    act(() => {
      void client.invalidateQueries();
    });
    await screen.findByTestId('start-options-loading');
    await act(async () => reject(new Error('unavailable')));

    expect(await screen.findByText(FAILED_LOOKUP)).toBeInTheDocument();
    expect(screen.getByText('Choose when this was last done')).toBeInTheDocument();
  });

  it('keeps the no-odometer error when a later lookup succeeds', async () => {
    listByVehicle.mockRejectedValue(new Error('unavailable'));
    const { client, user } = renderForm({ currentMileage: undefined });
    await everyFiveThousandMiles(user);
    await screen.findByText(FAILED_LOOKUP);
    await chooseOption(user, 'Not sure, start from today');
    await save(user);
    await screen.findByText(NO_ODOMETER);

    mockRecords();
    await act(() => client.invalidateQueries());

    await screen.findByRole('radio', { name: 'From your records' });
    expect(radio('Not sure, start from today')).toBeChecked();
    expect(screen.getByText(NO_ODOMETER)).toBeInTheDocument();
  });

  it('treats an offline lookup as failed', async () => {
    onlineManager.setOnline(false);
    const { user } = renderForm();
    await chooseCategory(user);

    expect(await screen.findByText(FAILED_LOOKUP)).toBeInTheDocument();
    expect(saveButton()).toBeEnabled();
  });

  it('ignores a response that arrives after the category has changed', async () => {
    const slow = deferred();
    listByVehicle.mockImplementation((_vehicleId, _kind, params) =>
      params?.categoryId === 'c1'
        ? slow.promise
        : Promise.resolve({ data: [] } as unknown as ListResult),
    );
    const { user } = renderForm();
    await chooseCategory(user);
    await chooseCategory(user, 'Tire Rotation');

    await waitFor(() => expect(radio('Not sure, start from today')).toBeChecked());
    expect(queryRadio('From your records')).not.toBeInTheDocument();
    expect(screen.queryByText(/63,538/)).not.toBeInTheDocument();

    slow.resolve({ data: [record()] } as ListResult);
    await flushPending();

    expect(radio('Not sure, start from today')).toBeChecked();
    expect(queryRadio('From your records')).not.toBeInTheDocument();
    expect(screen.queryByText(/63,538/)).not.toBeInTheDocument();
  });

  it("does not show the previous category's record while the next one loads", async () => {
    listByVehicle.mockImplementation((_vehicleId, _kind, params) =>
      params?.categoryId === 'c1'
        ? Promise.resolve({ data: [record()] } as ListResult)
        : deferred().promise,
    );
    const { user } = renderForm();
    await chooseCategory(user);
    await screen.findByText(/63,538/);

    await chooseCategory(user, 'Tire Rotation');

    expect(screen.getByTestId('start-options-loading')).toBeInTheDocument();
    expect(screen.queryByText(/63,538/)).not.toBeInTheDocument();
  });

  it('looks up only a repeating schedule with a category, once per category', async () => {
    const { user } = renderForm();
    await expectNoCall(listByVehicle, 'listByVehicle');

    await chooseKind(user, 'One time');
    await chooseCategory(user);
    await expectNoCall(listByVehicle, 'listByVehicle');

    await chooseKind(user, 'Repeats');
    await screen.findByRole('radio', { name: 'From your records' });
    await chooseCategory(user, 'Tire Rotation');
    await waitFor(() => expect(radio('Not sure, start from today')).toBeChecked());
    await chooseCategory(user);
    await flushPending();

    expect(listByVehicle.mock.calls.map(([, , params]) => params?.categoryId)).toEqual([
      'c1',
      'c2',
    ]);
  });
});

describe('MaintenanceScheduleForm — kept input', () => {
  it('keeps a choice and its values with the category they were made for', async () => {
    const { user } = renderForm();
    await chooseCategory(user);
    await chooseOption(user, 'Enter it myself');
    await fill(user, 'Last done on', '2026-10-15');

    await chooseCategory(user, 'Tire Rotation');
    await waitFor(() => expect(radio('Not sure, start from today')).toBeChecked());
    expect(queryInput('Last done on')).not.toBeInTheDocument();

    await chooseCategory(user);
    expect(radio('Enter it myself')).toBeChecked();
    expect(input('Last done on')).toHaveValue('2026-10-15');
  });

  it('keeps typed values across a change of kind, axis, and option', async () => {
    const { user } = renderForm();
    await chooseCategory(user);
    await chooseAxis(user, 'Whichever comes first');
    await fill(user, 'Every (months)', '6');
    await fill(user, 'Every (miles)', '5000');
    await chooseOption(user, 'Enter it myself');
    await fill(user, 'Last done on', '2026-10-15');
    await fill(user, LAST_DONE_ODOMETER, '60000');

    await chooseKind(user, 'One time');
    await chooseKind(user, 'Repeats');
    await chooseAxis(user, 'Time');
    await chooseAxis(user, 'Whichever comes first');
    await chooseOption(user, 'Not sure, start from today');
    await chooseOption(user, 'Enter it myself');

    expect(input('Every (months)')).toHaveValue(6);
    expect(input('Every (miles)')).toHaveValue(5000);
    expect(input('Last done on')).toHaveValue('2026-10-15');
    expect(input(LAST_DONE_ODOMETER)).toHaveValue(60000);
  });
});

describe('MaintenanceScheduleForm — cleared after a remount', () => {
  it('shows a cleared last-done odometer as empty, then takes exactly the new value', async () => {
    const { user, onSubmit } = renderForm();
    await everyFiveThousandMiles(user);
    await chooseOption(user, 'Enter it myself');
    await fill(user, LAST_DONE_ODOMETER, '61000');

    await chooseOption(user, 'Not sure, start from today');
    expect(queryInput(LAST_DONE_ODOMETER)).not.toBeInTheDocument();
    await chooseOption(user, 'Enter it myself');
    expect(input(LAST_DONE_ODOMETER)).toHaveValue(61000);

    await user.clear(input(LAST_DONE_ODOMETER));
    expect(input(LAST_DONE_ODOMETER)).toHaveValue(null);
    await save(user);
    expect(
      await screen.findByText('Enter the odometer when this was last done'),
    ).toBeInTheDocument();
    await expectNoCall(onSubmit, 'onSubmit');

    await user.type(input(LAST_DONE_ODOMETER), '62000');
    expect(input(LAST_DONE_ODOMETER)).toHaveValue(62000);
    await save(user);

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ dueMileage: 67000 })),
    );
  });
});

describe('MaintenanceScheduleForm — errors and warnings', () => {
  it('refuses to start from today without an odometer reading', async () => {
    const { user, onSubmit } = renderForm({ currentMileage: undefined });
    await everyFiveThousandMiles(user, 'Tire Rotation');
    await waitFor(() => expect(radio('Not sure, start from today')).toBeChecked());

    await save(user);

    expect(await screen.findByText(NO_ODOMETER)).toBeInTheDocument();
    await expectNoCall(onSubmit, 'onSubmit');
  });

  it('warns about a last-done odometer above the current one without blocking', async () => {
    const { user, onSubmit } = renderForm();
    await everyFiveThousandMiles(user);
    await chooseOption(user, 'Enter it myself');
    await fill(user, LAST_DONE_ODOMETER, '70000');

    const warning = screen.getByText(
      "This is above the vehicle's current odometer (65,328 mi). Check it, or continue if the odometer is out of date.",
    );
    expect(input(LAST_DONE_ODOMETER).getAttribute('aria-describedby')?.split(' ')).toContain(
      warning.id,
    );

    await save(user);

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ dueMileage: 75000 })),
    );
  });

  it('asks again for a record odometer that was typed and then cleared', async () => {
    mockRecords([record(0)]);
    const { user, onSubmit } = renderForm();
    await everyFiveThousandMiles(user);
    await waitFor(() => expect(radio('From your records')).toBeChecked());

    await fill(user, RECORD_ODOMETER, '63000');
    await user.clear(input(RECORD_ODOMETER));
    await save(user);

    const message = await screen.findByText('Enter the odometer when this was last done');
    expect(input(RECORD_ODOMETER).getAttribute('aria-describedby')?.split(' ')).toContain(
      message.id,
    );
    await expectNoCall(onSubmit, 'onSubmit');
  });

  it('warns about a record odometer above the current one without blocking', async () => {
    mockRecords([record(0)]);
    const { user, onSubmit } = renderForm();
    await everyFiveThousandMiles(user);
    await waitFor(() => expect(radio('From your records')).toBeChecked());
    await fill(user, RECORD_ODOMETER, '70000');

    const warning = screen.getByText(
      "This is above the vehicle's current odometer (65,328 mi). Check it, or continue if the odometer is out of date.",
    );
    expect(input(RECORD_ODOMETER).getAttribute('aria-describedby')?.split(' ')).toContain(
      warning.id,
    );

    await save(user);

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ dueMileage: 75000 })),
    );
  });

  it('drops a starting-point error when the option, axis, or category changes', async () => {
    const { user } = renderForm({ currentMileage: undefined });
    await everyFiveThousandMiles(user, 'Tire Rotation');
    await screen.findByRole('radiogroup');

    await save(user);
    await screen.findByText(NO_ODOMETER);
    await chooseOption(user, 'Enter it myself');
    expect(screen.queryByText(NO_ODOMETER)).not.toBeInTheDocument();

    await chooseOption(user, 'Not sure, start from today');
    await save(user);
    await screen.findByText(NO_ODOMETER);
    await chooseAxis(user, 'Time');
    expect(screen.queryByText(NO_ODOMETER)).not.toBeInTheDocument();

    await chooseAxis(user, 'Mileage');
    await save(user);
    await screen.findByText(NO_ODOMETER);
    await chooseCategory(user);
    expect(screen.queryByText(NO_ODOMETER)).not.toBeInTheDocument();
  });

  it('drops a field error when the option or kind changes', async () => {
    const { user } = renderForm();
    await chooseCategory(user);
    await fill(user, 'Every (months)', '6');
    await chooseOption(user, 'Enter it myself');
    await save(user);
    await screen.findByText('Enter the date this was last done');

    await chooseOption(user, 'Set the first due point myself');
    await chooseOption(user, 'Enter it myself');
    expect(screen.queryByText('Enter the date this was last done')).not.toBeInTheDocument();

    await chooseOption(user, 'Set the first due point myself');
    await save(user);
    await screen.findByText('Enter the first due date');
    await chooseKind(user, 'One time');
    expect(input('Due date')).toHaveAttribute('aria-invalid', 'false');
    expect(screen.queryByText('Enter the first due date')).not.toBeInTheDocument();
  });

  it('warns about an overdue one-time point, and submits it without intervals', async () => {
    const { user, onSubmit } = renderForm();
    await everyFiveThousandMiles(user);
    await chooseKind(user, 'One time');
    await fill(user, 'Due odometer (miles)', '63538');

    expect(preview()).toHaveTextContent(/^This will be overdue immediately/);

    await save(user);

    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit).toHaveBeenCalledWith({
      categoryId: 'c1',
      recurrenceType: 'mileage',
      oneTime: true,
      dueMileage: 63538,
    });
  });
});

function existingSchedule(
  overrides: Partial<MaintenanceScheduleAttributes> = {},
): MaintenanceSchedule {
  return {
    id: 's1',
    type: 'maintenanceSchedules',
    attributes: {
      vehicleId: 'v1',
      categoryId: 'c1',
      recurrenceType: 'hybrid',
      intervalMonths: 6,
      intervalMiles: 5000,
      oneTime: false,
      lastCompletedDate: '2026-10-01T00:00:00Z',
      lastCompletedMileage: 62000,
      status: 'ok',
      severity: 'informational',
      active: true,
      ...overrides,
    },
  };
}

function renderEdit(overrides: Partial<MaintenanceScheduleAttributes> = {}) {
  return renderForm({
    categories: [],
    editing: { schedule: existingSchedule(overrides), categoryName: 'Oil Change' },
  });
}

const NEXT_DUE_ODOMETER = 'Next due odometer (miles)';

describe('MaintenanceScheduleForm — edit', () => {
  it.each([
    [false, 'Repeats'],
    [true, 'One time'],
  ])('shows the category and kind as text (oneTime %s)', (oneTime, kind) => {
    renderEdit({ oneTime });

    expect(screen.getByText('Oil Change')).toBeInTheDocument();
    expect(screen.getByText(kind)).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Category' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Does this repeat?' })).not.toBeInTheDocument();
  });

  it('opens on the current due point', async () => {
    renderEdit();

    await screen.findByRole('radio', { name: 'From your records' });
    expect(radio('Set the next due point')).toBeChecked();
    expect(input('Next due date')).toHaveValue('2027-04-01');
    expect(input(NEXT_DUE_ODOMETER)).toHaveValue(67000);
  });

  it('can be edited and saved while the lookup is pending', async () => {
    listByVehicle.mockReturnValue(deferred().promise);
    const { user, onSubmit } = renderEdit();

    expect(radio('Set the next due point')).toBeChecked();
    expect(saveButton()).toBeEnabled();
    await fill(user, NEXT_DUE_ODOMETER, '68000');
    await save(user);

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ dueMileage: 68000 })),
    );
  });

  it('can be edited and saved after the lookup fails', async () => {
    listByVehicle.mockRejectedValue(new Error('unavailable'));
    const { user, onSubmit } = renderEdit();
    await screen.findByText(FAILED_LOOKUP);

    expect(radio('Set the next due point')).toBeChecked();
    expect(saveButton()).toBeEnabled();
    await fill(user, NEXT_DUE_ODOMETER, '68000');
    await save(user);

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ dueMileage: 68000 })),
    );
  });

  it('keeps the due point when only an interval changes', async () => {
    const { user, onSubmit } = renderEdit();
    await fill(user, 'Every (miles)', '7500');

    expect(preview()).toHaveTextContent('Apr 1, 2027');
    expect(preview()).toHaveTextContent('67,000 mi');
    await save(user);

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        categoryId: 'c1',
        recurrenceType: 'hybrid',
        oneTime: false,
        intervalMonths: 6,
        intervalMiles: 7500,
        dueDate: '2027-04-01',
        dueMileage: 67000,
      }),
    );
  });

  it('leaves a cleared number empty and asks for it again', async () => {
    const { user, onSubmit } = renderEdit();

    for (const name of ['Every (months)', 'Every (miles)', NEXT_DUE_ODOMETER]) {
      await user.clear(input(name));
      expect(input(name), name).toHaveValue(null);
    }
    await save(user);

    expect(await screen.findByText('Enter the next due odometer')).toBeInTheDocument();
    expect(screen.getByText('Enter how many months between services')).toBeInTheDocument();
    expect(screen.getByText('Enter how many miles between services')).toBeInTheDocument();
    await expectNoCall(onSubmit, 'onSubmit');
  });

  it.each<[string, string[], string[]]>([
    [
      'Time',
      ['Every (miles)', NEXT_DUE_ODOMETER],
      ['Enter how many miles between services', 'Enter the next due odometer'],
    ],
    ['Mileage', ['Every (months)'], ['Enter how many months between services']],
  ])('keeps a cleared number empty across a round trip through %s', async (axis, names, errors) => {
    const { user, onSubmit } = renderEdit();
    for (const name of names) await user.clear(input(name));

    await chooseAxis(user, axis);
    for (const name of names) expect(queryInput(name), name).not.toBeInTheDocument();
    await chooseAxis(user, 'Whichever comes first');

    for (const name of names) expect(input(name), name).toHaveValue(null);
    await save(user);

    for (const message of errors) expect(await screen.findByText(message)).toBeInTheDocument();
    for (const name of names) expect(input(name), name).toHaveValue(null);
    await expectNoCall(onSubmit, 'onSubmit');
  });

  it('recomputes the due point when started from today', async () => {
    const { user, onSubmit } = renderEdit();
    await chooseOption(user, 'Not sure, start from today');

    expect(preview()).toHaveTextContent('70,328 mi');
    await save(user);

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ dueDate: '2027-06-28', dueMileage: 70328 }),
      ),
    );
  });
});

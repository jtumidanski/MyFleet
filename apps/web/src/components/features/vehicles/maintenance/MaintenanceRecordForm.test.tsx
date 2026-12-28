import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MaintenanceRecordForm } from './MaintenanceRecordForm';
import { mediaService } from '../../../../services/api/MediaService';
import type { MaintenanceCategory } from '../../../../types/models/maintenanceCategory';
import type { MaintenanceSchedule } from '../../../../types/models/maintenanceSchedule';
import type { ScheduleSource } from '../../../../lib/scheduleAdvance';
import { expectNoCall } from '../../../../test/expectNoCall';

// Mocked the same way usePendingAttachments.test.ts does, so the third test can
// make initUpload hang forever and observe the submit button staying disabled.
vi.mock('../../../../services/api/MediaService', () => ({
  mediaService: {
    initUpload: vi.fn(),
    putContent: vi.fn(),
    confirm: vi.fn(),
    remove: vi.fn(),
  },
}));

// cmdk scrolls the selected item into view on keyboard navigation and mount;
// jsdom does not implement scrollIntoView. (Its list-height measurement uses
// ResizeObserver instead, which is already stubbed in the shared test setup.)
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
    attributes: { name: 'Exhaust', systemDefined: true, kind: 'modification' },
  },
];

// CategoryCombobox renders a React Query mutation hook, so every render needs
// a provider — same pattern as CategoryCombobox.test.tsx.
function renderForm(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

describe('MaintenanceRecordForm', () => {
  // The combobox is not a native input, so FormControl's generated id has to
  // reach the trigger button for FormLabel's htmlFor to point at anything.
  // Asserting on the ids rather than getByLabelText, because the combobox
  // carries its own aria-label and would satisfy that query even unassociated.
  it('associates the category label with the combobox trigger', () => {
    renderForm(
      <MaintenanceRecordForm categories={categories} kind="maintenance" onSubmit={vi.fn()} />,
    );

    const trigger = screen.getByRole('combobox', { name: /category/i });
    const label = screen.getByText('Category');

    expect(trigger.id).toBeTruthy();
    expect(label).toHaveAttribute('for', trigger.id);
  });

  it('offers only the categories of the requested kind', async () => {
    const user = userEvent.setup();
    renderForm(
      <MaintenanceRecordForm categories={categories} kind="modification" onSubmit={vi.fn()} />,
    );

    // Open the picker and inspect its listbox directly — a Command renders no
    // items until opened, so checking the closed document proves nothing, and
    // scoping to the listbox guards against a name leaking outside the popover.
    await user.click(screen.getByRole('combobox', { name: /category/i }));
    const listbox = await screen.findByRole('listbox');

    // The modification category is offered; the maintenance one is not.
    expect(await within(listbox).findByText('Exhaust')).toBeInTheDocument();
    expect(within(listbox).queryByText('Oil Change')).not.toBeInTheDocument();
  });

  it('rejects a description over 200 characters', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderForm(
      <MaintenanceRecordForm categories={categories} kind="maintenance" onSubmit={onSubmit} />,
    );

    await user.type(screen.getByLabelText(/description/i), 'a'.repeat(201));
    await user.click(screen.getByRole('button', { name: /log record/i }));

    await waitFor(() => expect(screen.getByText(/200 characters or fewer/i)).toBeInTheDocument());
    await expectNoCall(onSubmit, 'onSubmit');
  });

  // A record must never be saved referencing a media object that has not been
  // confirmed (PRD FR-DOC-5).
  it('disables submit while an attachment upload is in flight', async () => {
    vi.mocked(mediaService.initUpload).mockReturnValue(new Promise(() => {}));

    const user = userEvent.setup();
    renderForm(
      <MaintenanceRecordForm categories={categories} kind="maintenance" onSubmit={vi.fn()} />,
    );

    const submit = screen.getByRole('button', { name: /log record/i });
    expect(submit).toBeEnabled();

    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, new File(['x'], 'invoice.pdf', { type: 'application/pdf' }));

    await waitFor(() => expect(submit).toBeDisabled());
  });

  // The category control is a button, not an input — this is the case that
  // proves aria-required survives the Radix Slot hop onto a custom trigger.
  it('marks the category combobox required', () => {
    renderForm(
      <MaintenanceRecordForm categories={categories} kind="maintenance" onSubmit={vi.fn()} />,
    );

    expect(screen.getByRole('combobox', { name: /category/i })).toHaveAttribute(
      'aria-required',
      'true',
    );

    // A datetime-local input has no mapped ARIA role, so it is reached through
    // its generated id rather than by role (see FuelForm.test.tsx).
    const performedAt = document.querySelector('input[type="datetime-local"]');
    expect(performedAt).toHaveAttribute('aria-required', 'true');
  });

  it('leaves the optional fields unmarked', () => {
    renderForm(
      <MaintenanceRecordForm categories={categories} kind="maintenance" onSubmit={vi.fn()} />,
    );

    expect(screen.getByLabelText(/description/i)).not.toHaveAttribute('aria-required');
    expect(screen.getByRole('spinbutton', { name: 'Cost ($)' })).not.toHaveAttribute(
      'aria-required',
    );
  });

  it('renders the required legend', () => {
    renderForm(
      <MaintenanceRecordForm categories={categories} kind="maintenance" onSubmit={vi.fn()} />,
    );

    expect(screen.getByText('Required')).toBeInTheDocument();
  });
});

describe('MaintenanceRecordForm schedules', () => {
  const linkable: MaintenanceCategory[] = [
    ...categories,
    {
      id: 'c3',
      type: 'maintenanceCategories',
      attributes: { name: 'Tire Rotation', systemDefined: true, kind: 'maintenance' },
    },
  ];
  const oilChange: MaintenanceSchedule = {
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
    },
  };
  const ready: ScheduleSource = { status: 'ready', schedules: [oilChange] };
  const checkboxName = 'Update your Oil Change schedule';

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  function setup(schedules?: ScheduleSource) {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    renderForm(
      <MaintenanceRecordForm
        categories={linkable}
        kind="maintenance"
        defaultMileage={63538}
        schedules={schedules}
        onSubmit={onSubmit}
      />,
    );
    return { user, onSubmit };
  }

  async function chooseCategory(user: ReturnType<typeof userEvent.setup>, name: string) {
    await user.click(screen.getByRole('combobox', { name: /category/i }));
    const listbox = await screen.findByRole('listbox');
    await user.click(await within(listbox).findByText(name));
  }

  const checkbox = () => screen.getByRole('checkbox', { name: checkboxName });
  const submitButton = () => screen.getByRole('button', { name: /log record/i });
  const mileageInput = () => screen.getByRole('spinbutton', { name: 'Mileage (miles)' });

  it('offers a matching schedule, checked, and submits its ID', async () => {
    const { user, onSubmit } = setup(ready);
    await chooseCategory(user, 'Oil Change');

    expect(screen.getByRole('group', { name: 'Schedules' })).toBeInTheDocument();
    expect(checkbox()).toBeChecked();
    expect(checkbox()).toHaveAccessibleDescription(/Every 5,000 miles\./);
    expect(checkbox()).toHaveAccessibleDescription(/Next due at 68,538 mi/);

    await user.click(submitButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0]?.[2]).toEqual(['s1']);
  });

  it('follows the mileage as it is edited', async () => {
    const { user } = setup(ready);
    await chooseCategory(user, 'Oil Change');

    await user.clear(mileageInput());
    expect(checkbox()).toBeDisabled();
    expect(checkbox()).not.toBeChecked();
    expect(screen.getByText('Enter the mileage to update this schedule.')).toBeInTheDocument();

    await user.type(mileageInput(), '64000');
    expect(checkbox()).toBeEnabled();
    expect(checkbox()).toBeChecked();
  });

  it('keeps a choice the user made when the mileage changes', async () => {
    const { user, onSubmit } = setup(ready);
    await chooseCategory(user, 'Oil Change');

    await user.click(checkbox());
    await user.clear(mileageInput());
    await user.type(mileageInput(), '64000');
    expect(checkbox()).not.toBeChecked();

    await user.click(submitButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0]?.[2]).toEqual([]);
  });

  it('restores the default after the category changes away and back', async () => {
    const { user } = setup(ready);
    await chooseCategory(user, 'Oil Change');
    await user.click(checkbox());

    await chooseCategory(user, 'Tire Rotation');
    expect(screen.queryByRole('group', { name: 'Schedules' })).not.toBeInTheDocument();

    await chooseCategory(user, 'Oil Change');
    expect(checkbox()).toBeChecked();
  });

  it('keeps a choice when the same category is picked again', async () => {
    const { user, onSubmit } = setup(ready);
    await chooseCategory(user, 'Oil Change');
    await user.click(checkbox());

    await chooseCategory(user, 'Oil Change');
    expect(checkbox()).not.toBeChecked();

    await user.click(submitButton());
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0]?.[2]).toEqual([]);
  });

  it('has no schedule group without a schedules prop', async () => {
    const { user } = setup();
    await chooseCategory(user, 'Oil Change');

    expect(screen.queryByRole('group', { name: 'Schedules' })).not.toBeInTheDocument();
  });

  it('holds submit while schedules load for a chosen category', async () => {
    const { user } = setup({ status: 'loading' });
    expect(submitButton()).toBeEnabled();
    expect(screen.queryByText('Checking schedules\u2026')).not.toBeInTheDocument();

    await chooseCategory(user, 'Oil Change');

    expect(screen.getByText('Checking schedules\u2026')).toBeInTheDocument();
    expect(submitButton()).toBeDisabled();
  });

  it('allows submit when schedules could not be loaded', async () => {
    const { user } = setup({ status: 'unavailable' });
    await chooseCategory(user, 'Oil Change');

    expect(
      screen.getByText("We couldn't load this vehicle's schedules, so they won't be updated."),
    ).toBeInTheDocument();
    expect(submitButton()).toBeEnabled();
  });

  it('defaults Date Performed to the local time', () => {
    vi.stubEnv('TZ', 'America/New_York');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-27T01:00:00Z'));
    setup();

    expect(document.querySelector('input[type="datetime-local"]')).toHaveValue('2026-10-26T21:00');
  });
});

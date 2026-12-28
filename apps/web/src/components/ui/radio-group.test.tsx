import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useForm } from 'react-hook-form';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from './form';
import { Label } from './label';
import { RadioGroup, RadioGroupItem } from './radio-group';

function Harness({ onValueChange }: { onValueChange?: (value: string) => void }) {
  const form = useForm<{ choice: string }>({ defaultValues: { choice: 'first' } });
  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(() => undefined)}>
        <FormField
          control={form.control}
          name="choice"
          rules={{ validate: () => 'Pick again' }}
          render={({ field }) => (
            <FormItem required>
              <FormLabel>Choice</FormLabel>
              <FormControl>
                <RadioGroup
                  value={field.value}
                  onValueChange={(value) => {
                    field.onChange(value);
                    onValueChange?.(value);
                  }}
                >
                  <RadioGroupItem value="first" id="choice-first" />
                  <Label htmlFor="choice-first">First</Label>
                  <RadioGroupItem value="second" id="choice-second" />
                  <Label htmlFor="choice-second">Second</Label>
                </RadioGroup>
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <button type="submit">Save</button>
      </form>
    </Form>
  );
}

describe('RadioGroup', () => {
  it('carries aria-required, and aria-invalid after a failed submit', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    const group = screen.getByRole('radiogroup');
    expect(group).toHaveAttribute('aria-required', 'true');
    expect(group).toHaveAttribute('aria-invalid', 'false');

    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(group).toHaveAttribute('aria-invalid', 'true'));
  });

  it('is reached by Tab, and an arrow key selects the other item', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(<Harness onValueChange={onValueChange} />);

    await user.tab();
    expect(screen.getByRole('radio', { name: 'First' })).toHaveFocus();

    // Held down: Radix selects on focus only while an arrow key is pressed,
    // and its roving focus moves on a timeout.
    await user.keyboard('{ArrowDown>}');
    const second = screen.getByRole('radio', { name: 'Second' });
    await waitFor(() => expect(second).toBeChecked());
    await user.keyboard('{/ArrowDown}');

    expect(second).toHaveFocus();
    expect(onValueChange).toHaveBeenCalledWith('second');
  });
});

import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/**
 * Conditional className helper — the shadcn/ui standard. Combines `clsx`
 * (conditional join) with `tailwind-merge` (conflict resolution so later
 * Tailwind classes win over earlier ones).
 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/** A number input's value; undefined, never NaN, when empty or unparsable. */
export function inputNumber(input: HTMLInputElement): number | undefined {
  return Number.isNaN(input.valueAsNumber) ? undefined : input.valueAsNumber;
}

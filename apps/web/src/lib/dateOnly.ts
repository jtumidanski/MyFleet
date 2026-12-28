/**
 * Calendar dates as `YYYY-MM-DD` strings. Arithmetic goes through `Date.UTC`
 * so that the browser's zone and its DST transitions cannot move a day.
 */

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
export const MS_PER_DAY = 86_400_000;

/** The instant of UTC midnight on `date`. */
export function toUtcMillis(date: string): number {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  return Date.UTC(year, month - 1, day);
}

function fromUtcMillis(millis: number): string {
  return new Date(millis).toISOString().slice(0, 10);
}

/** A real calendar day, no earlier than 1900. */
export function isValidDateOnly(s: string): boolean {
  const match = DATE_ONLY.exec(s);
  return match != null && Number(match[1]) >= 1900 && fromUtcMillis(toUtcMillis(s)) === s;
}

/** The calendar day `now` falls on in the local zone. */
export function todayDateOnly(now: Date): string {
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

/**
 * Month overflow normalizes rather than clamps (January 31 + 1 month is
 * March 3), matching how the server computes the next due date.
 */
export function addMonths(date: string, n: number): string {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  return fromUtcMillis(Date.UTC(year, month - 1 + n, day));
}

/** The calendar day of an API date field, which is sent as UTC midnight. */
export function apiDateToDateOnly(iso: string): string {
  return iso.slice(0, 10);
}

/**
 * The calendar day a maintenance record happened on. Records created by
 * completing a schedule are stored at UTC midnight, so they name a UTC day;
 * typed records are instants, so they belong to the local day.
 */
export function recordInstantToDateOnly(iso: string): string {
  const instant = new Date(iso);
  return instant.getTime() % MS_PER_DAY === 0
    ? fromUtcMillis(instant.getTime())
    : todayDateOnly(instant);
}

export function formatDateOnly(date: string): string {
  return new Date(toUtcMillis(date)).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

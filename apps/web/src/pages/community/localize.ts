import { intlLocale, validationMessage } from '@farmplus/i18n';
import type { FieldErrors } from '@farmplus/validation';
import { getLocale, useLocale } from '../../i18n';

/**
 * Validation messages from the shared Zod schemas (and the API's `details`) are English: show them in the current
 * language. Use on messages that come straight from a schema, never on text that is already translated.
 */
export function localizeFieldErrors(errors: FieldErrors): FieldErrors {
  const locale = getLocale();
  return Object.fromEntries(
    Object.entries(errors).map(([field, message]) => [field, validationMessage(locale, message)]),
  );
}

export const localizeValidation = (message: string): string =>
  validationMessage(getLocale(), message);

/** Dates/times for the community, video and live screens in the current language (Thai: Buddhist calendar). */
export function useDateFormat() {
  const [locale] = useLocale();
  const tag = intlLocale(locale);
  const make = (options: Intl.DateTimeFormatOptions) => (iso: string | undefined | null) => {
    if (!iso) return '—';
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat(tag, options).format(date);
  };
  return {
    dateTime: make({ dateStyle: 'medium', timeStyle: 'short' }),
    date: make({ dateStyle: 'medium' }),
    /** "5 minutes ago" for the last week, then the date ("just now" under a minute). */
    relative: (iso: string | undefined | null, now = Date.now()) => relativeTime(iso, tag, now),
  };
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['minute', 60],
  ['hour', 60 * 60],
  ['day', 24 * 60 * 60],
];

/** Feed-style time: relative for the last 7 days, otherwise the date. Exported for tests. */
export function relativeTime(iso: string | undefined | null, tag: string, now: number): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const seconds = Math.round((now - date.getTime()) / 1000);
  if (seconds >= 7 * 24 * 60 * 60 || seconds < 0)
    return new Intl.DateTimeFormat(tag, { dateStyle: 'medium' }).format(date);
  const rtf = new Intl.RelativeTimeFormat(tag, { numeric: 'auto', style: 'short' });
  if (seconds < 60) return rtf.format(0, 'second');
  let unit: Intl.RelativeTimeFormatUnit = 'minute';
  let size = 60;
  for (const [u, s] of UNITS) if (seconds >= s) [unit, size] = [u, s];
  return rtf.format(-Math.floor(seconds / size), unit);
}

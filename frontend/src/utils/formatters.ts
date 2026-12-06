import type { SupportedLocale } from '../../locales';

export function getIntlLocale(lang: SupportedLocale): string {
  return lang === 'en' ? 'en-US' : 'id-ID';
}

export function formatLocaleNumber(value: number, lang: SupportedLocale): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return '0';
  return new Intl.NumberFormat(getIntlLocale(lang)).format(num);
}

export function formatLocaleCurrency(
  value: number,
  lang: SupportedLocale,
  currency: 'IDR' | 'USD' = 'IDR'
): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return currency === 'IDR' ? 'Rp0' : '$0.00';
  return new Intl.NumberFormat(getIntlLocale(lang), {
    style: 'currency',
    currency,
    maximumFractionDigits: currency === 'IDR' ? 0 : 2,
  }).format(num);
}

export function formatLocaleDate(
  dateInput: string | number | Date | null | undefined,
  lang: SupportedLocale,
  options: Intl.DateTimeFormatOptions = {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }
): string {
  if (!dateInput) return '';
  const date = new Date(dateInput);
  if (isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(getIntlLocale(lang), options).format(date);
}

export function formatLocaleTime(
  dateInput: string | number | Date | null | undefined,
  lang: SupportedLocale
): string {
  if (!dateInput) return '';
  const date = new Date(dateInput);
  if (isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(getIntlLocale(lang), {
    hour: '2-digit',
    minute: '2-digit',
    hour12: lang === 'en',
  }).format(date);
}

export function formatLocaleRelativeTime(
  dateInput: string | number | Date | null | undefined,
  lang: SupportedLocale,
  nowMs = Date.now()
): string {
  if (!dateInput) return '';
  const date = new Date(dateInput);
  if (isNaN(date.getTime())) return '';
  const diffSec = Math.round((date.getTime() - nowMs) / 1000);
  const absSec = Math.abs(diffSec);
  const rtf = new Intl.RelativeTimeFormat(getIntlLocale(lang), { numeric: 'auto' });

  if (absSec < 60) return rtf.format(diffSec, 'second');
  const diffMin = Math.round(diffSec / 60);
  if (Math.abs(diffMin) < 60) return rtf.format(diffMin, 'minute');
  const diffHr = Math.round(diffMin / 60);
  if (Math.abs(diffHr) < 24) return rtf.format(diffHr, 'hour');
  const diffDay = Math.round(diffHr / 24);
  if (Math.abs(diffDay) < 30) return rtf.format(diffDay, 'day');
  const diffMonth = Math.round(diffDay / 30);
  return rtf.format(diffMonth, 'month');
}

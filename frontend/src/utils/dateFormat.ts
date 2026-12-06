import type { SupportedLocale } from '../../locales';

/**
 * Locale-aware date & time formatting for chat messages and lists:
 * - Today: 06:22
 * - Yesterday: Kemarin, 06:22 (id) / Yesterday, 06:22 (en)
 * - Older: 29 Sep, 06:22
 */
export const formatMessageTime = (
  dateInput: string | number | Date | null | undefined,
  lang: SupportedLocale = 'id'
): string => {
  if (!dateInput) return '';
  const date = new Date(dateInput);
  if (isNaN(date.getTime())) return '';

  const now = new Date();
  const pad = (n: number) => n.toString().padStart(2, '0');
  const hours = pad(date.getHours());
  const minutes = pad(date.getMinutes());
  const timeStr = `${hours}:${minutes}`;

  const isToday =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear();

  if (isToday) {
    return timeStr;
  }

  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const isYesterday =
    date.getDate() === yesterday.getDate() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getFullYear() === yesterday.getFullYear();

  if (isYesterday) {
    return lang === 'en' ? `Yesterday, ${timeStr}` : `Kemarin, ${timeStr}`;
  }

  const MONTHS_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const day = date.getDate();
  const month = (lang === 'en' ? MONTHS_EN : MONTHS_ID)[date.getMonth()];
  return `${day} ${month}, ${timeStr}`;
};

export const formatChatListTime = (
  dateInput: string | number | Date | null | undefined,
  lang: SupportedLocale = 'id'
): string => {
  return formatMessageTime(dateInput, lang);
};

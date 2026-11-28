import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

const DEFAULT_TIMEZONE = 'America/Guayaquil';

const SPANISH_WEEKDAYS: readonly string[] = [
  'domingo',
  'lunes',
  'martes',
  'miércoles',
  'jueves',
  'viernes',
  'sábado',
];

export interface LocalDateRange {
  startDate: string;
  endDate: string;
}

export interface LocalDateRangeUtc extends LocalDateRange {
  startUtc: Date;
  endExclusiveUtc: Date;
}

function resolveTimezone(timezone: string): string {
  const trimmed = timezone.trim();
  if (!trimmed) {
    return DEFAULT_TIMEZONE;
  }
  try {
    Intl.DateTimeFormat(undefined, { timeZone: trimmed });
    return trimmed;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

function addCalendarDays(dateStr: string, days: number): string {
  const [yearStr, monthStr, dayStr] = dateStr.split('-');
  const utc = new Date(
    Date.UTC(Number(yearStr), Number(monthStr) - 1, Number(dayStr) + days),
  );
  const y = utc.getUTCFullYear();
  const m = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const d = String(utc.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isIsoDateString(value: string | null | undefined): boolean {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim());
}

export function getLocalDateString(utcDate: Date, timezone: string): string {
  const safeTz = resolveTimezone(timezone);
  return formatInTimeZone(utcDate, safeTz, 'yyyy-MM-dd');
}

export function getLocalWeekdayName(utcDate: Date, timezone: string): string {
  const safeTz = resolveTimezone(timezone);
  const isoDay = Number(formatInTimeZone(utcDate, safeTz, 'i'));
  const index = isoDay === 7 ? 0 : isoDay;
  return SPANISH_WEEKDAYS[index] ?? 'lunes';
}

export function getRecentWeekdaysReference(
  utcDate: Date,
  timezone: string,
): string {
  const safeTz = resolveTimezone(timezone);
  const todayStr = formatInTimeZone(utcDate, safeTz, 'yyyy-MM-dd');
  const isoDay = Number(formatInTimeZone(utcDate, safeTz, 'i'));
  const todayIndex = isoDay === 7 ? 0 : isoDay;

  const entries: string[] = [];
  for (let offset = 1; offset <= 7; offset += 1) {
    const dayStr = addCalendarDays(todayStr, -offset);
    const weekdayIdx = (todayIndex - offset + 7) % 7;
    entries.push(`${SPANISH_WEEKDAYS[weekdayIdx]}=${dayStr}`);
  }
  return entries.join(', ');
}

export function formatUtcForUser(utcDate: Date, timezone: string): string {
  const safeTz = resolveTimezone(timezone);
  return formatInTimeZone(utcDate, safeTz, 'dd/MM/yyyy HH:mm');
}

export function formatUtcTimeForUser(utcDate: Date, timezone: string): string {
  const safeTz = resolveTimezone(timezone);
  return formatInTimeZone(utcDate, safeTz, 'HH:mm');
}

export function formatLocalDateLabel(dateStr: string): string {
  if (!isIsoDateString(dateStr)) {
    return dateStr;
  }
  const [y, m, d] = dateStr.trim().split('-');
  return `${d}/${m}/${y}`;
}

export function getCurrentMonthLocalRange(
  nowUtc: Date,
  timezone: string,
): LocalDateRange {
  const today = getLocalDateString(nowUtc, timezone);
  const [year, month] = today.split('-');
  return {
    startDate: `${year}-${month}-01`,
    endDate: today,
  };
}

export function getTodayLocalRange(
  nowUtc: Date,
  timezone: string,
): LocalDateRange {
  const today = getLocalDateString(nowUtc, timezone);
  return { startDate: today, endDate: today };
}

export function getYesterdayLocalRange(
  nowUtc: Date,
  timezone: string,
): LocalDateRange {
  const today = getLocalDateString(nowUtc, timezone);
  const yesterday = addCalendarDays(today, -1);
  return { startDate: yesterday, endDate: yesterday };
}

export function getCurrentWeekLocalRange(
  nowUtc: Date,
  timezone: string,
): LocalDateRange {
  const safeTz = resolveTimezone(timezone);
  const today = formatInTimeZone(nowUtc, safeTz, 'yyyy-MM-dd');
  // ISO weekday: 1 = Monday ... 7 = Sunday.
  const isoDay = Number(formatInTimeZone(nowUtc, safeTz, 'i'));
  const monday = addCalendarDays(today, -(isoDay - 1));
  return { startDate: monday, endDate: today };
}

export function parseTimeHHmm(rawTime: string): string | null {
  const trimmed = rawTime
    .trim()
    .replace(/[.!?]+$/g, '')
    .trim();
  const match = trimmed.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) {
    return null;
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    return null;
  }
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export function updateLocalDateKeepingTime(
  existingUtc: Date,
  newLocalDateStr: string,
  timezone: string,
): Date | null {
  const trimmed = newLocalDateStr.trim();
  if (!isIsoDateString(trimmed)) {
    return null;
  }
  const safeTz = resolveTimezone(timezone);
  const localTime = formatInTimeZone(existingUtc, safeTz, 'HH:mm:ss');
  const updated = fromZonedTime(`${trimmed}T${localTime}`, safeTz);
  return Number.isNaN(updated.getTime()) ? null : updated;
}

export function updateLocalTimeKeepingDate(
  existingUtc: Date,
  newLocalTimeStr: string,
  timezone: string,
): Date | null {
  const normalized = parseTimeHHmm(newLocalTimeStr);
  if (!normalized) {
    return null;
  }
  const safeTz = resolveTimezone(timezone);
  const localDate = formatInTimeZone(existingUtc, safeTz, 'yyyy-MM-dd');
  const updated = fromZonedTime(`${localDate}T${normalized}:00`, safeTz);
  return Number.isNaN(updated.getTime()) ? null : updated;
}

export function getPreviousMonthLocalRange(
  nowUtc: Date,
  timezone: string,
): LocalDateRange {
  const today = getLocalDateString(nowUtc, timezone);
  const [yearStr, monthStr] = today.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);

  const prevMonthFirst = new Date(Date.UTC(year, month - 2, 1));
  const prevMonthLast = new Date(Date.UTC(year, month - 1, 0));

  const formatUtcDate = (d: Date): string => {
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  return {
    startDate: formatUtcDate(prevMonthFirst),
    endDate: formatUtcDate(prevMonthLast),
  };
}

// Converts local inclusive dates [startDate, endDate] to a half-open UTC range
// [startUtc, nextDayStartUtc) so PostgreSQL filters exact user-local days.
export function getLocalDateRangeUtc(
  startDateInput: string,
  endDateInput: string,
  timezone: string,
): LocalDateRangeUtc {
  const safeTz = resolveTimezone(timezone);
  const orderedStart =
    startDateInput <= endDateInput ? startDateInput : endDateInput;
  const orderedEnd =
    startDateInput <= endDateInput ? endDateInput : startDateInput;

  const nextDayAfterEnd = addCalendarDays(orderedEnd, 1);

  return {
    startDate: orderedStart,
    endDate: orderedEnd,
    startUtc: fromZonedTime(`${orderedStart}T00:00:00`, safeTz),
    endExclusiveUtc: fromZonedTime(`${nextDayAfterEnd}T00:00:00`, safeTz),
  };
}

// Interprets local YYYY-MM-DD and optional HH:mm in the user's timezone so
// backdated or time-specified entries land on the intended local instant in UTC.
export function parseLocalDateToUtc(
  localDateStr: string | null,
  timezone: string,
  nowUtc: Date = new Date(),
  localTimeStr?: string | null,
): Date {
  const hasValidDate = isIsoDateString(localDateStr);
  const normalizedTime = localTimeStr ? parseTimeHHmm(localTimeStr) : null;

  if (!hasValidDate && !normalizedTime) {
    return nowUtc;
  }

  const safeTz = resolveTimezone(timezone);
  const targetDate = hasValidDate
    ? localDateStr!.trim()
    : formatInTimeZone(nowUtc, safeTz, 'yyyy-MM-dd');
  const targetTime = normalizedTime
    ? `${normalizedTime}:00`
    : formatInTimeZone(nowUtc, safeTz, 'HH:mm:ss');
  const parsed = fromZonedTime(`${targetDate}T${targetTime}`, safeTz);

  if (Number.isNaN(parsed.getTime())) {
    return nowUtc;
  }

  return parsed;
}

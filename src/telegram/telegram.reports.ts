import { CategoryTypeValue } from '../categories/categories.types';
import {
  formatLocalDateLabel,
  formatUtcTimeForUser,
  getLocalDateString,
  LocalDateRange,
} from '../common/datetime.util';
import {
  CompareRecordsSummary,
  QueryRecordsSummary,
  RecordWithCategory,
} from '../records/records.types';
import { escapeHtml, formatNumberBadge } from './telegram.format';
import {
  CALLBACK_DATA,
  InlineButtonItem,
  InlineKeyboardReplyExtra,
} from './telegram.types';

const QUERY_PAGE_PREFIX = 'q:pg:';

const TYPE_PLURAL_LABELS: Record<CategoryTypeValue, string> = {
  gasto: 'Gastos',
  ingreso: 'Ingresos',
  ahorro: 'Ahorros',
};

function formatRangeLabel(range: LocalDateRange): string {
  if (range.startDate === range.endDate) {
    return formatLocalDateLabel(range.startDate);
  }
  return `${formatLocalDateLabel(range.startDate)} al ${formatLocalDateLabel(range.endDate)}`;
}

function formatMoney(amount: number): string {
  return `$${amount.toFixed(2)}`;
}

function formatScopeLabel(
  type?: CategoryTypeValue,
  categoryName?: string,
): string {
  const base = type ? TYPE_PLURAL_LABELS[type] : 'Movimientos';
  return categoryName ? `${base} en "${categoryName}"` : base;
}

function groupRecentByLocalDate(
  records: RecordWithCategory[],
  timezone: string,
): Map<string, RecordWithCategory[]> {
  const grouped = new Map<string, RecordWithCategory[]>();
  for (const rec of records) {
    const dayKey = getLocalDateString(rec.occurredAt, timezone);
    const list = grouped.get(dayKey);
    if (list) {
      list.push(rec);
    } else {
      grouped.set(dayKey, [rec]);
    }
  }
  return grouped;
}

export interface QueryReportInput {
  summary: QueryRecordsSummary;
  range: LocalDateRange;
  timezone: string;
  type?: CategoryTypeValue;
  categoryName?: string;
  offset?: number;
}

export function buildQueryPaginationKeyboard(
  offset: number,
  shownCount: number,
  totalCount: number,
  pageSize: number,
): InlineKeyboardReplyExtra | null {
  if (totalCount <= pageSize && offset === 0) {
    return null;
  }

  const navRow: InlineButtonItem[] = [];
  if (offset > 0) {
    navRow.push({
      text: '⬅️ Ant',
      callback_data: `${QUERY_PAGE_PREFIX}${Math.max(0, offset - pageSize)}`,
    });
  }
  if (offset + shownCount < totalCount) {
    navRow.push({
      text: 'Sig ➡️',
      callback_data: `${QUERY_PAGE_PREFIX}${offset + pageSize}`,
    });
  }

  const rows: InlineButtonItem[][] = [];
  if (navRow.length > 0) {
    rows.push(navRow);
  }
  rows.push([
    { text: '⬅️ Volver al menú', callback_data: CALLBACK_DATA.MENU_MAIN },
  ]);

  return { parse_mode: 'HTML', reply_markup: { inline_keyboard: rows } };
}

export function formatQueryReport(input: QueryReportInput): string {
  const scope = escapeHtml(formatScopeLabel(input.type, input.categoryName));
  const periodLabel = formatRangeLabel(input.range);

  if (input.summary.totalCount === 0) {
    return `📊 <b>${scope}</b> <i>(${periodLabel})</i>\n\nNo encontré movimientos registrados en ese período.`;
  }

  const lines: string[] = [
    `📊 <b>${scope}</b> <i>(${periodLabel})</i>`,
    `💵 Total: <b>${formatMoney(input.summary.total)}</b> (${input.summary.totalCount} mov.)`,
  ];

  if (input.summary.byCategory.length > 0) {
    lines.push('', '🏷️ <b>Por categoría:</b>');
    for (const cat of input.summary.byCategory) {
      const icon = cat.categoryEmoji ? `${cat.categoryEmoji} ` : '• ';
      lines.push(
        `${icon}${escapeHtml(cat.categoryName)}: <b>${formatMoney(cat.total)}</b> (${cat.count})`,
      );
    }
  }

  const grouped = groupRecentByLocalDate(
    input.summary.recentRecords,
    input.timezone,
  );

  const offset = input.offset ?? 0;
  lines.push('', '🧾 <b>Movimientos (más recientes primero):</b>');
  let index = 1;
  for (const [dayKey, dayRecords] of grouped.entries()) {
    lines.push(`📅 <b>${formatLocalDateLabel(dayKey)}</b>`);
    for (const rec of dayRecords) {
      const badge = formatNumberBadge(index);
      const time = formatUtcTimeForUser(rec.occurredAt, input.timezone);
      lines.push(
        `${badge} <b>${formatMoney(rec.amount)}</b> · ${escapeHtml(rec.description)}`,
        `     <i>${escapeHtml(rec.categoryName)} · ${time}</i>`,
      );
      index += 1;
    }
  }

  if (input.summary.totalCount > input.summary.recentRecords.length) {
    const startNum = offset + 1;
    const endNum = offset + input.summary.recentRecords.length;
    lines.push(
      '',
      `<i>Mostrando ${startNum}-${endNum} de ${input.summary.totalCount} movimientos · Puedes decir "edita el 1"</i>`,
    );
  }

  return lines.join('\n');
}

export interface ComparisonReportInput {
  comparison: CompareRecordsSummary;
  previousRange: LocalDateRange;
  currentRange: LocalDateRange;
  type?: CategoryTypeValue;
  categoryName?: string;
}

export function formatComparisonReport(input: ComparisonReportInput): string {
  const scope = escapeHtml(formatScopeLabel(input.type, input.categoryName));
  const prevLabel = formatRangeLabel(input.previousRange);
  const currLabel = formatRangeLabel(input.currentRange);
  const { previous, current, diffAmount, diffPercent, topCategoryChanges } =
    input.comparison;

  const sign = diffAmount > 0 ? '+' : diffAmount < 0 ? '-' : '';
  const absDiff = Math.abs(diffAmount);
  const trendIcon = diffAmount > 0 ? '📈' : diffAmount < 0 ? '📉' : '➖';
  const percentText =
    diffPercent !== null
      ? ` (${diffPercent > 0 ? '+' : ''}${diffPercent.toFixed(1)}%)`
      : previous.total === 0 && current.total > 0
        ? ' (sin base anterior)'
        : '';

  const lines: string[] = [
    `⚖️ <b>Comparación · ${scope}</b>`,
    '',
    `• <b>Período anterior</b> <i>(${prevLabel})</i>: <b>${formatMoney(previous.total)}</b> (${previous.totalCount} mov.)`,
    `• <b>Período actual</b> <i>(${currLabel})</i>: <b>${formatMoney(current.total)}</b> (${current.totalCount} mov.)`,
    `${trendIcon} <b>Diferencia:</b> <b>${sign}${formatMoney(absDiff)}</b>${percentText}`,
  ];

  if (topCategoryChanges.length > 0 && !input.categoryName) {
    lines.push('', '🏷️ <b>Principales cambios por categoría:</b>');
    for (const item of topCategoryChanges) {
      const icon = item.categoryEmoji ? `${item.categoryEmoji} ` : '• ';
      const catSign =
        item.diffAmount > 0 ? '+' : item.diffAmount < 0 ? '-' : '';
      lines.push(
        `${icon}${escapeHtml(item.categoryName)}: ${formatMoney(item.previousTotal)} → <b>${formatMoney(item.currentTotal)}</b> (${catSign}${formatMoney(Math.abs(item.diffAmount))})`,
      );
    }
  }

  return lines.join('\n');
}

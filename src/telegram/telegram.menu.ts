import {
  CategoryItem,
  CategoryTypeValue,
  GroupedCategories,
} from '../categories/categories.types';
import {
  formatLocalDateLabel,
  formatUtcForUser,
  formatUtcTimeForUser,
  getLocalDateString,
  LocalDateRange,
} from '../common/datetime.util';
import { RecordDraftPendingData } from '../conversation/conversation.types';
import { QueryRecordsSummary } from '../records/records.types';
import { escapeHtml, formatNumberBadge } from './telegram.format';
import {
  CALLBACK_DATA,
  InlineButtonItem,
  InlineKeyboardReplyExtra,
} from './telegram.types';

const TYPE_LABELS: Record<CategoryTypeValue, string> = {
  gasto: '💸 Gastos',
  ingreso: '💰 Ingresos',
  ahorro: '🐷 Ahorros',
};

const SINGLE_TYPE_LABELS: Record<CategoryTypeValue, string> = {
  gasto: '💸 Gasto',
  ingreso: '💰 Ingreso',
  ahorro: '🐷 Ahorro',
};

const TYPE_ICONS: Record<CategoryTypeValue, string> = {
  gasto: '💸',
  ingreso: '💰',
  ahorro: '🐷',
};

const CATEGORIES_PAGE_SIZE = 8;

function callbackButton(text: string, callbackData: string): InlineButtonItem {
  return { text, callback_data: callbackData };
}

function truncateLabel(text: string, maxLen: number): string {
  return text.length > maxLen ? `${text.slice(0, maxLen - 1)}…` : text;
}

function htmlKeyboard(rows: InlineButtonItem[][]): InlineKeyboardReplyExtra {
  return {
    parse_mode: 'HTML',
    reply_markup: { inline_keyboard: rows },
  };
}

export function buildMainMenuText(userName: string): string {
  return `¡Hola, <b>${escapeHtml(userName)}</b>! 👋\n\n¿Qué deseas hacer hoy? <i>(También puedes escribirme o enviarme una nota de voz directo)</i>`;
}

export function buildMainMenuKeyboard(): InlineKeyboardReplyExtra {
  return htmlKeyboard([
    [
      callbackButton(
        '➕ Registrar movimiento',
        `${CALLBACK_DATA.REC_PICK_PREFIX}0`,
      ),
      callbackButton('📊 Consultar', CALLBACK_DATA.QUERY_MENU),
    ],
    [
      callbackButton('📂 Mis categorías', CALLBACK_DATA.CAT_LIST),
      callbackButton('✏️ Editar movimiento', 'ed:pg:all:0'),
    ],
  ]);
}

export function buildRecordCategoryStartPickerKeyboard(
  categories: CategoryItem[],
  offset = 0,
): InlineKeyboardReplyExtra {
  const safeOffset = Math.max(0, offset);
  const pageItems = categories.slice(
    safeOffset,
    safeOffset + CATEGORIES_PAGE_SIZE,
  );
  const rows: InlineButtonItem[][] = [];

  for (let i = 0; i < pageItems.length; i += 2) {
    const pair = pageItems.slice(i, i + 2).map((cat) => {
      const icon = cat.emoji ? `${cat.emoji} ` : `${TYPE_ICONS[cat.type]} `;
      const label = truncateLabel(`${icon}${cat.name}`, 24);
      return callbackButton(
        label,
        `${CALLBACK_DATA.REC_NEW_CAT_PREFIX}${cat.id}`,
      );
    });
    rows.push(pair);
  }

  const navRow: InlineButtonItem[] = [];
  if (safeOffset > 0) {
    const prev = Math.max(0, safeOffset - CATEGORIES_PAGE_SIZE);
    navRow.push(
      callbackButton('⬅️ Ant', `${CALLBACK_DATA.REC_PICK_PREFIX}${prev}`),
    );
  }
  if (safeOffset + pageItems.length < categories.length) {
    const next = safeOffset + CATEGORIES_PAGE_SIZE;
    navRow.push(
      callbackButton('Sig ➡️', `${CALLBACK_DATA.REC_PICK_PREFIX}${next}`),
    );
  }
  if (navRow.length > 0) {
    rows.push(navRow);
  }

  rows.push([callbackButton('⬅️ Menú principal', CALLBACK_DATA.MENU_MAIN)]);

  return htmlKeyboard(rows);
}

export function buildQueryMenuText(): string {
  return [
    '📊 <b>Consultar movimientos</b>',
    '',
    'Elige un período rápido o escríbeme/envíame una nota de voz con tu consulta:',
    '• <code>Gastos del 1 al 15 de noviembre</code>',
    '• <code>Mis gastos desde el lunes pasado hasta hoy</code>',
    '• <code>Compara este mes con el mes pasado</code>',
  ].join('\n');
}

export function buildQueryMenuKeyboard(): InlineKeyboardReplyExtra {
  return htmlKeyboard([
    [
      callbackButton('📅 Hoy', `${CALLBACK_DATA.QUERY_QUICK_PREFIX}today`),
      callbackButton('📅 Ayer', `${CALLBACK_DATA.QUERY_QUICK_PREFIX}yest`),
      callbackButton(
        '📅 Esta semana',
        `${CALLBACK_DATA.QUERY_QUICK_PREFIX}week`,
      ),
    ],
    [
      callbackButton('📅 Este mes', `${CALLBACK_DATA.QUERY_QUICK_PREFIX}month`),
      callbackButton(
        '📅 Mes pasado',
        `${CALLBACK_DATA.QUERY_QUICK_PREFIX}prev`,
      ),
    ],
    [callbackButton('⬅️ Menú principal', CALLBACK_DATA.MENU_MAIN)],
  ]);
}

export function formatTypeHubText(
  type: CategoryTypeValue,
  summary: QueryRecordsSummary,
  range: LocalDateRange,
): string {
  const period = `${formatLocalDateLabel(range.startDate)} al ${formatLocalDateLabel(range.endDate)}`;
  return [
    `<b>${TYPE_LABELS[type]}</b> · <i>Mes actual (${period})</i>`,
    `💵 Total: <b>$${summary.total.toFixed(2)}</b> (${summary.totalCount} mov.)`,
    '',
    'Toca una categoría para ver sus movimientos o agregar uno nuevo:',
  ].join('\n');
}

export function buildTypeHubKeyboard(
  type: CategoryTypeValue,
  categories: CategoryItem[],
  offset: number,
): InlineKeyboardReplyExtra {
  const safeOffset = Math.max(0, offset);
  const pageItems = categories.slice(
    safeOffset,
    safeOffset + CATEGORIES_PAGE_SIZE,
  );
  const rows: InlineButtonItem[][] = [];

  for (let i = 0; i < pageItems.length; i += 2) {
    const pair = pageItems.slice(i, i + 2).map((cat) => {
      const icon = cat.emoji ? `${cat.emoji} ` : `${TYPE_ICONS[cat.type]} `;
      const label = truncateLabel(`${icon}${cat.name}`, 24);
      return callbackButton(
        label,
        `${CALLBACK_DATA.NAV_CAT_PREFIX}${cat.id}:0`,
      );
    });
    rows.push(pair);
  }

  const navRow: InlineButtonItem[] = [];
  if (safeOffset > 0) {
    const prev = Math.max(0, safeOffset - CATEGORIES_PAGE_SIZE);
    navRow.push(
      callbackButton(
        '⬅️ Ant',
        `${CALLBACK_DATA.NAV_TYPE_PREFIX}${type}:${prev}`,
      ),
    );
  }
  if (safeOffset + pageItems.length < categories.length) {
    const next = safeOffset + CATEGORIES_PAGE_SIZE;
    navRow.push(
      callbackButton(
        'Sig ➡️',
        `${CALLBACK_DATA.NAV_TYPE_PREFIX}${type}:${next}`,
      ),
    );
  }
  if (navRow.length > 0) {
    rows.push(navRow);
  }

  rows.push([
    callbackButton(`📋 Ver todos`, `${CALLBACK_DATA.NAV_ALL_PREFIX}${type}:0`),
    callbackButton(
      `➕ Nuevo ${type}`,
      `${CALLBACK_DATA.REC_NEW_PREFIX}${type}`,
    ),
  ]);
  rows.push([callbackButton('⬅️ Menú principal', CALLBACK_DATA.MENU_MAIN)]);

  return htmlKeyboard(rows);
}

export function formatCategoryViewText(
  category: CategoryItem,
  summary: QueryRecordsSummary,
  range: LocalDateRange,
  timezone: string,
  offset: number,
): string {
  const icon = category.emoji
    ? `${category.emoji} `
    : `${TYPE_ICONS[category.type]} `;
  const period = `${formatLocalDateLabel(range.startDate)} al ${formatLocalDateLabel(range.endDate)}`;
  const lines: string[] = [
    `${icon}<b>${escapeHtml(category.name)}</b> <i>(${category.type})</i>`,
    `📅 <i>Mes actual (${period})</i>`,
    `💵 Total: <b>$${summary.total.toFixed(2)}</b> (${summary.totalCount} mov.)`,
  ];

  if (summary.totalCount === 0) {
    lines.push(
      '',
      'No tienes movimientos registrados este mes en esta categoría.',
    );
    return lines.join('\n');
  }

  lines.push('', '🧾 <b>Movimientos (más recientes primero):</b>');
  summary.recentRecords.forEach((rec, idx) => {
    const badge = formatNumberBadge(idx + 1);
    const dayStr = formatLocalDateLabel(
      getLocalDateString(rec.occurredAt, timezone),
    ).slice(0, 5);
    const timeStr = formatUtcTimeForUser(rec.occurredAt, timezone);
    lines.push(
      `${badge} <b>$${rec.amountFormatted}</b> · ${escapeHtml(rec.description)}`,
      `     <i>${dayStr} · ${timeStr}</i>`,
    );
  });

  if (summary.totalCount > summary.recentRecords.length) {
    const startNum = offset + 1;
    const endNum = offset + summary.recentRecords.length;
    lines.push(
      '',
      `<i>Mostrando ${startNum}-${endNum} de ${summary.totalCount} · Puedes decir "edita el 1"</i>`,
    );
  }

  return lines.join('\n');
}

export function buildCategoryViewKeyboard(
  category: CategoryItem,
  offset: number,
  shownCount: number,
  totalCount: number,
  pageSize: number,
): InlineKeyboardReplyExtra {
  const rows: InlineButtonItem[][] = [];

  const navRow: InlineButtonItem[] = [];
  if (offset > 0) {
    const prev = Math.max(0, offset - pageSize);
    navRow.push(
      callbackButton(
        '⬅️ Ant',
        `${CALLBACK_DATA.NAV_CAT_PREFIX}${category.id}:${prev}`,
      ),
    );
  }
  if (offset + shownCount < totalCount) {
    const next = offset + pageSize;
    navRow.push(
      callbackButton(
        'Sig ➡️',
        `${CALLBACK_DATA.NAV_CAT_PREFIX}${category.id}:${next}`,
      ),
    );
  }
  if (navRow.length > 0) {
    rows.push(navRow);
  }

  const shortCat = truncateLabel(category.name, 20);
  rows.push([
    callbackButton(
      `➕ Agregar a "${shortCat}"`,
      `${CALLBACK_DATA.REC_NEW_CAT_PREFIX}${category.id}`,
    ),
  ]);
  rows.push([
    callbackButton('✏️ Editar categoría', `ed:c:${category.id}`),
    callbackButton('⬅️ Menú principal', CALLBACK_DATA.MENU_MAIN),
  ]);

  return htmlKeyboard(rows);
}

export function buildTypeAllRecordsKeyboard(
  type: CategoryTypeValue,
  offset: number,
  shownCount: number,
  totalCount: number,
  pageSize: number,
): InlineKeyboardReplyExtra {
  const rows: InlineButtonItem[][] = [];

  const navRow: InlineButtonItem[] = [];
  if (offset > 0) {
    const prev = Math.max(0, offset - pageSize);
    navRow.push(
      callbackButton(
        '⬅️ Ant',
        `${CALLBACK_DATA.NAV_ALL_PREFIX}${type}:${prev}`,
      ),
    );
  }
  if (offset + shownCount < totalCount) {
    const next = offset + pageSize;
    navRow.push(
      callbackButton(
        'Sig ➡️',
        `${CALLBACK_DATA.NAV_ALL_PREFIX}${type}:${next}`,
      ),
    );
  }
  if (navRow.length > 0) {
    rows.push(navRow);
  }

  rows.push([
    callbackButton(
      `➕ Nuevo ${type}`,
      `${CALLBACK_DATA.REC_NEW_PREFIX}${type}`,
    ),
    callbackButton(
      `⬅️ ${TYPE_LABELS[type]}`,
      `${CALLBACK_DATA.NAV_TYPE_PREFIX}${type}:0`,
    ),
  ]);

  return htmlKeyboard(rows);
}

export function buildCategoryTypeKeyboard(): InlineKeyboardReplyExtra {
  return htmlKeyboard([
    [
      callbackButton('💸 Gasto', `${CALLBACK_DATA.CAT_TYPE_PREFIX}gasto`),
      callbackButton('💰 Ingreso', `${CALLBACK_DATA.CAT_TYPE_PREFIX}ingreso`),
      callbackButton('🐷 Ahorro', `${CALLBACK_DATA.CAT_TYPE_PREFIX}ahorro`),
    ],
    [callbackButton('❌ Cancelar', CALLBACK_DATA.FLOW_CANCEL)],
  ]);
}

export function buildRecordTypeKeyboard(): InlineKeyboardReplyExtra {
  return htmlKeyboard([
    [
      callbackButton('💸 Gasto', `${CALLBACK_DATA.REC_TYPE_PREFIX}gasto`),
      callbackButton('💰 Ingreso', `${CALLBACK_DATA.REC_TYPE_PREFIX}ingreso`),
      callbackButton('🐷 Ahorro', `${CALLBACK_DATA.REC_TYPE_PREFIX}ahorro`),
    ],
    [callbackButton('❌ Cancelar', CALLBACK_DATA.FLOW_CANCEL)],
  ]);
}

export function buildRecordCategoryPickerKeyboard(
  categories: CategoryItem[],
  suggestedName?: string,
): InlineKeyboardReplyExtra {
  const rows: InlineButtonItem[][] = [];

  for (let i = 0; i < categories.length; i += 2) {
    const pair = categories.slice(i, i + 2).map((cat) => {
      const label = cat.emoji ? `${cat.emoji} ${cat.name}` : cat.name;
      return callbackButton(label, `${CALLBACK_DATA.REC_CAT_PREFIX}${cat.id}`);
    });
    rows.push(pair);
  }

  if (suggestedName) {
    const shortName = truncateLabel(suggestedName, 24);
    rows.push([
      callbackButton(`➕ Crear "${shortName}"`, CALLBACK_DATA.REC_CAT_CREATE),
    ]);
  }

  rows.push([callbackButton('❌ Cancelar', CALLBACK_DATA.FLOW_CANCEL)]);

  return htmlKeyboard(rows);
}

export function buildRecordConfirmKeyboard(): InlineKeyboardReplyExtra {
  return htmlKeyboard([
    [
      callbackButton('✅ Guardar', CALLBACK_DATA.REC_CONFIRM),
      callbackButton('🏷️ Cambiar categoría', CALLBACK_DATA.REC_CHANGE_CAT),
    ],
    [callbackButton('❌ Cancelar', CALLBACK_DATA.FLOW_CANCEL)],
  ]);
}

export function buildCancelKeyboard(): InlineKeyboardReplyExtra {
  return htmlKeyboard([
    [callbackButton('❌ Cancelar', CALLBACK_DATA.FLOW_CANCEL)],
  ]);
}

export function buildCategoriesListKeyboard(): InlineKeyboardReplyExtra {
  return htmlKeyboard([
    [
      callbackButton('➕ Nueva categoría', CALLBACK_DATA.CAT_NEW),
      callbackButton('✏️ Editar categoría', CALLBACK_DATA.CAT_EDIT_LIST),
    ],
    [callbackButton('⬅️ Menú principal', CALLBACK_DATA.MENU_MAIN)],
  ]);
}

export function formatRecordDraftCard(
  draft: RecordDraftPendingData,
  timezone: string,
): string {
  const typeLabel = draft.type ? SINGLE_TYPE_LABELS[draft.type] : 'Movimiento';
  const amountText =
    draft.amount !== undefined ? `$${draft.amount.toFixed(2)}` : 'Sin monto';
  const description = escapeHtml(draft.description ?? 'Sin descripción');
  const category = escapeHtml(draft.categoryName ?? 'Sin categoría');
  const occurredAt = draft.occurredAtIso
    ? new Date(draft.occurredAtIso)
    : new Date();
  const dateText = formatUtcForUser(occurredAt, timezone);

  return [
    '📝 <b>Revisa tu movimiento:</b>',
    '',
    `• <b>Tipo:</b> ${typeLabel}`,
    `• <b>Monto:</b> <b>${amountText}</b>`,
    `• <b>Descripción:</b> ${description}`,
    `• <b>Categoría:</b> ${category}`,
    `• <b>Fecha:</b> ${dateText}`,
  ].join('\n');
}

export function formatSavedRecordSummary(
  draft: RecordDraftPendingData,
  savedAmount: string,
  savedDescription: string,
  occurredAt: Date,
  timezone: string,
): string {
  const typeLabel = draft.type ? SINGLE_TYPE_LABELS[draft.type] : 'Movimiento';
  const category = escapeHtml(draft.categoryName ?? 'Sin categoría');
  const dateText = formatUtcForUser(occurredAt, timezone);

  return [
    '✅ <b>¡Listo! Registré tu movimiento:</b>',
    '',
    `• <b>Tipo:</b> ${typeLabel}`,
    `• <b>Monto:</b> <b>$${savedAmount}</b>`,
    `• <b>Descripción:</b> ${escapeHtml(savedDescription)}`,
    `• <b>Categoría:</b> ${category}`,
    `• <b>Fecha:</b> ${dateText}`,
  ].join('\n');
}

function formatCategoryLine(category: CategoryItem): string {
  const prefix = category.emoji ? `${category.emoji} ` : '• ';
  const defaultTag = category.isDefault ? ' <i>(por defecto)</i>' : '';
  return `${prefix}${escapeHtml(category.name)}${defaultTag}`;
}

export function formatGroupedCategories(grouped: GroupedCategories): string {
  const sections: string[] = [];
  const types: CategoryTypeValue[] = ['gasto', 'ingreso', 'ahorro'];

  for (const type of types) {
    const items = grouped[type];
    const lines =
      items.length > 0
        ? items.map(formatCategoryLine).join('\n')
        : '• <i>Sin categorías todavía</i>';
    sections.push(`<b>${TYPE_LABELS[type]}</b>\n${lines}`);
  }

  return `📂 <b>Tus categorías activas:</b>\n\n${sections.join('\n\n')}`;
}

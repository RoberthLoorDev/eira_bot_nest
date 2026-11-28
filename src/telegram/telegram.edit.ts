import {
  CategoryItem,
  CategoryTypeValue,
} from '../categories/categories.types';
import {
  formatLocalDateLabel,
  formatUtcForUser,
  getLocalDateString,
} from '../common/datetime.util';
import {
  CategoryEditPatch,
  EditListFilter,
  RecordEditPatch,
} from '../conversation/conversation.types';
import {
  PaginatedRecordsResult,
  RecordWithCategory,
} from '../records/records.types';
import { escapeHtml } from './telegram.format';
import {
  CALLBACK_DATA,
  InlineButtonItem,
  InlineKeyboardReplyExtra,
} from './telegram.types';

export const EDIT_CALLBACK = {
  REC_SELECT_PREFIX: 'ed:r:',
  REC_PAGE_PREFIX: 'ed:pg:',
  REC_FIELD_PREFIX: 'ed:f:',
  REC_CAT_PREFIX: 'ed:rc:',
  CAT_SELECT_PREFIX: 'ed:c:',
  CAT_FIELD_PREFIX: 'ed:cf:',
  CAT_TYPE_PREFIX: 'ed:ct:',
  CONFIRM_REC: 'ed:ok:r',
  CONFIRM_CAT: 'ed:ok:c',
} as const;

const TYPE_ICONS: Record<CategoryTypeValue, string> = {
  gasto: '💸',
  ingreso: '💰',
  ahorro: '🐷',
};

const TYPE_NAMES: Record<CategoryTypeValue, string> = {
  gasto: '💸 Gasto',
  ingreso: '💰 Ingreso',
  ahorro: '🐷 Ahorro',
};

function btn(text: string, callbackData: string): InlineButtonItem {
  return { text, callback_data: callbackData };
}

function truncateText(text: string, maxLen: number): string {
  return text.length > maxLen ? `${text.slice(0, maxLen - 1)}…` : text;
}

export function buildRecordPickerKeyboard(
  result: PaginatedRecordsResult,
  filter: EditListFilter,
  timezone: string,
): InlineKeyboardReplyExtra {
  const rows: InlineButtonItem[][] = [];

  result.items.forEach((item, idx) => {
    const number = result.skip + idx + 1;
    const dayStr = formatLocalDateLabel(
      getLocalDateString(item.occurredAt, timezone),
    ).slice(0, 5);
    const icon = TYPE_ICONS[item.categoryType];
    const desc = truncateText(item.description, 22);
    const label = `${number}. ${icon} $${item.amountFormatted} · ${desc} (${dayStr})`;
    rows.push([btn(label, `${EDIT_CALLBACK.REC_SELECT_PREFIX}${item.id}`)]);
  });

  const navRow: InlineButtonItem[] = [];
  if (result.skip > 0) {
    const prevOffset = Math.max(0, result.skip - result.take);
    navRow.push(
      btn('⬅️ Ant', `${EDIT_CALLBACK.REC_PAGE_PREFIX}${filter}:${prevOffset}`),
    );
  }
  if (result.skip + result.items.length < result.totalCount) {
    const nextOffset = result.skip + result.take;
    navRow.push(
      btn('Sig ➡️', `${EDIT_CALLBACK.REC_PAGE_PREFIX}${filter}:${nextOffset}`),
    );
  }
  if (navRow.length > 0) {
    rows.push(navRow);
  }

  rows.push([
    btn('📅 Hoy', `${EDIT_CALLBACK.REC_PAGE_PREFIX}today:0`),
    btn('📅 Ayer', `${EDIT_CALLBACK.REC_PAGE_PREFIX}yest:0`),
    btn('📅 Este mes', `${EDIT_CALLBACK.REC_PAGE_PREFIX}month:0`),
    btn('📋 Todos', `${EDIT_CALLBACK.REC_PAGE_PREFIX}all:0`),
  ]);

  rows.push([btn('❌ Cancelar', CALLBACK_DATA.FLOW_CANCEL)]);

  return { parse_mode: 'HTML', reply_markup: { inline_keyboard: rows } };
}

export function buildRecordEditMenuKeyboard(): InlineKeyboardReplyExtra {
  return {
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [
        [
          btn('💰 Monto', `${EDIT_CALLBACK.REC_FIELD_PREFIX}amount`),
          btn('📝 Descripción', `${EDIT_CALLBACK.REC_FIELD_PREFIX}description`),
        ],
        [
          btn('📅 Fecha', `${EDIT_CALLBACK.REC_FIELD_PREFIX}date`),
          btn('⏰ Hora', `${EDIT_CALLBACK.REC_FIELD_PREFIX}time`),
        ],
        [
          btn('🏷️ Categoría', `${EDIT_CALLBACK.REC_FIELD_PREFIX}category`),
          btn('🗑️ Eliminar', `${EDIT_CALLBACK.REC_FIELD_PREFIX}delete`),
        ],
        [btn('❌ Cancelar', CALLBACK_DATA.FLOW_CANCEL)],
      ],
    },
  };
}

export function buildEditRecordCategoryPickerKeyboard(
  categories: CategoryItem[],
): InlineKeyboardReplyExtra {
  const rows: InlineButtonItem[][] = [];
  for (let i = 0; i < categories.length; i += 2) {
    const pair = categories.slice(i, i + 2).map((cat) => {
      const icon = cat.emoji ? `${cat.emoji} ` : `${TYPE_ICONS[cat.type]} `;
      return btn(
        `${icon}${cat.name}`,
        `${EDIT_CALLBACK.REC_CAT_PREFIX}${cat.id}`,
      );
    });
    rows.push(pair);
  }
  rows.push([btn('❌ Cancelar', CALLBACK_DATA.FLOW_CANCEL)]);
  return { parse_mode: 'HTML', reply_markup: { inline_keyboard: rows } };
}

export function buildCategoryPickerForEditKeyboard(
  categories: CategoryItem[],
): InlineKeyboardReplyExtra {
  const rows: InlineButtonItem[][] = [];
  for (let i = 0; i < categories.length; i += 2) {
    const pair = categories.slice(i, i + 2).map((cat) => {
      const icon = cat.emoji ? `${cat.emoji} ` : `${TYPE_ICONS[cat.type]} `;
      return btn(
        `${icon}${cat.name}`,
        `${EDIT_CALLBACK.CAT_SELECT_PREFIX}${cat.id}`,
      );
    });
    rows.push(pair);
  }
  rows.push([btn('❌ Cancelar', CALLBACK_DATA.FLOW_CANCEL)]);
  return { parse_mode: 'HTML', reply_markup: { inline_keyboard: rows } };
}

export function buildCategoryEditMenuKeyboard(): InlineKeyboardReplyExtra {
  return {
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [
        [
          btn('✏️ Renombrar', `${EDIT_CALLBACK.CAT_FIELD_PREFIX}name`),
          btn('🔄 Cambiar tipo', `${EDIT_CALLBACK.CAT_FIELD_PREFIX}type`),
        ],
        [btn('❌ Cancelar', CALLBACK_DATA.FLOW_CANCEL)],
      ],
    },
  };
}

export function buildCategoryNewTypeKeyboard(): InlineKeyboardReplyExtra {
  return {
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [
        [
          btn('💸 Gasto', `${EDIT_CALLBACK.CAT_TYPE_PREFIX}gasto`),
          btn('💰 Ingreso', `${EDIT_CALLBACK.CAT_TYPE_PREFIX}ingreso`),
          btn('🐷 Ahorro', `${EDIT_CALLBACK.CAT_TYPE_PREFIX}ahorro`),
        ],
        [btn('❌ Cancelar', CALLBACK_DATA.FLOW_CANCEL)],
      ],
    },
  };
}

export function buildConfirmEditKeyboard(
  target: 'record' | 'category',
): InlineKeyboardReplyExtra {
  const confirmCb =
    target === 'record' ? EDIT_CALLBACK.CONFIRM_REC : EDIT_CALLBACK.CONFIRM_CAT;
  return {
    parse_mode: 'HTML',
    reply_markup: {
      inline_keyboard: [
        [
          btn('✅ Confirmar', confirmCb),
          btn('❌ Cancelar', CALLBACK_DATA.FLOW_CANCEL),
        ],
      ],
    },
  };
}

export function formatRecordDetailCard(
  record: RecordWithCategory,
  timezone: string,
): string {
  const dateText = formatUtcForUser(record.occurredAt, timezone);
  return [
    '✏️ <b>Movimiento seleccionado:</b>',
    '',
    `• <b>Tipo:</b> ${TYPE_NAMES[record.categoryType]}`,
    `• <b>Monto:</b> <b>$${record.amountFormatted}</b>`,
    `• <b>Descripción:</b> ${escapeHtml(record.description)}`,
    `• <b>Categoría:</b> ${escapeHtml(record.categoryName)}`,
    `• <b>Fecha:</b> ${dateText}`,
    '',
    'Elige qué campo editar o díctame/escríbeme el cambio:',
  ].join('\n');
}

export function formatRecordBeforeAfterCard(
  existing: RecordWithCategory,
  patch: RecordEditPatch,
  timezone: string,
): string {
  if (patch.deleteRecord) {
    const dateText = formatUtcForUser(existing.occurredAt, timezone);
    return [
      '🗑️ <b>¿Confirmas eliminar este movimiento?</b>',
      '',
      `• <b>Monto:</b> <b>$${existing.amountFormatted}</b>`,
      `• <b>Descripción:</b> ${escapeHtml(existing.description)}`,
      `• <b>Categoría:</b> ${escapeHtml(existing.categoryName)}`,
      `• <b>Fecha:</b> ${dateText}`,
    ].join('\n');
  }

  const hasAmountChange =
    patch.amount !== undefined && patch.amount !== existing.amount;
  const hasDescChange =
    patch.description !== undefined &&
    patch.description !== existing.description;
  const hasCatChange =
    Boolean(patch.categoryName) && patch.categoryId !== existing.categoryId;
  const prevDate = formatUtcForUser(existing.occurredAt, timezone);
  const nextDate = patch.occurredAtIso
    ? formatUtcForUser(new Date(patch.occurredAtIso), timezone)
    : prevDate;
  const hasDateChange = nextDate !== prevDate;

  const prevType = existing.categoryType;
  const nextType = patch.categoryType ?? prevType;
  const typeLine =
    prevType !== nextType
      ? `• <b>Tipo:</b> <s>${TYPE_NAMES[prevType]}</s> → <b>${TYPE_NAMES[nextType]}</b>`
      : `• <b>Tipo:</b> ${TYPE_NAMES[prevType]}`;

  const amountLine = hasAmountChange
    ? `• <b>Monto:</b> <s>$${existing.amountFormatted}</s> → <b>$${patch.amount!.toFixed(2)}</b>`
    : `• <b>Monto:</b> <b>$${existing.amountFormatted}</b>`;

  const descLine = hasDescChange
    ? `• <b>Descripción:</b> <s>${escapeHtml(existing.description)}</s> → <b>${escapeHtml(patch.description!)}</b>`
    : `• <b>Descripción:</b> ${escapeHtml(existing.description)}`;

  const catLine = hasCatChange
    ? `• <b>Categoría:</b> <s>${escapeHtml(existing.categoryName)}</s> → <b>${escapeHtml(patch.categoryName!)}</b>`
    : `• <b>Categoría:</b> ${escapeHtml(existing.categoryName)}`;

  const dateLine = hasDateChange
    ? `• <b>Fecha/Hora:</b> <s>${prevDate}</s> → <b>${nextDate}</b>`
    : `• <b>Fecha/Hora:</b> ${prevDate}`;

  return [
    '📝 <b>Confirma los cambios del movimiento</b> <i>(Antes → Después)</i>:',
    '',
    typeLine,
    amountLine,
    descLine,
    catLine,
    dateLine,
  ].join('\n');
}

export function formatCategoryBeforeAfterCard(
  existing: CategoryItem,
  patch: CategoryEditPatch,
): string {
  const hasNameChange =
    patch.name !== undefined && patch.name !== existing.name;
  const hasTypeChange =
    patch.type !== undefined && patch.type !== existing.type;

  const nameLine = hasNameChange
    ? `• <b>Nombre:</b> <s>${escapeHtml(existing.name)}</s> → <b>${escapeHtml(patch.name!)}</b>`
    : `• <b>Nombre:</b> ${escapeHtml(existing.name)}`;

  const typeLine = hasTypeChange
    ? `• <b>Tipo:</b> <s>${TYPE_NAMES[existing.type]}</s> → <b>${TYPE_NAMES[patch.type!]}</b>`
    : `• <b>Tipo:</b> ${TYPE_NAMES[existing.type]}`;

  return [
    '🏷️ <b>Confirma los cambios de la categoría</b> <i>(Antes → Después)</i>:',
    '',
    nameLine,
    typeLine,
  ].join('\n');
}

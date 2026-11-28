import { Injectable } from '@nestjs/common';
import { ConversationState, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  CategoryEditPatch,
  CategoryTypeValue,
  ConversationPendingData,
  ConversationStateRecord,
  EditableRecordField,
  EditListFilter,
  PendingAction,
  RecordEditPatch,
  SaveConversationStateInput,
} from './conversation.types';

const VALID_PENDING_ACTIONS: ReadonlySet<string> = new Set<PendingAction>([
  'awaiting_category_name',
  'awaiting_category_type',
  'awaiting_record_input',
  'awaiting_record_amount',
  'awaiting_record_type',
  'awaiting_record_category',
  'confirm_create_record',
  'viewing_query_results',
  'selecting_record_to_edit',
  'editing_record_menu',
  'editing_record_field',
  'confirm_edit_record',
  'selecting_category_to_edit',
  'editing_category_menu',
  'editing_category_name',
  'confirm_edit_category',
]);

const VALID_EDIT_FIELDS: ReadonlySet<string> = new Set<EditableRecordField>([
  'amount',
  'description',
  'date',
  'time',
  'category',
]);

const VALID_LIST_FILTERS: ReadonlySet<string> = new Set<EditListFilter>([
  'all',
  'today',
  'yest',
  'month',
]);

function isPendingAction(value: string | null): value is PendingAction {
  return value !== null && VALID_PENDING_ACTIONS.has(value);
}

function isCategoryTypeValue(value: unknown): value is CategoryTypeValue {
  return value === 'gasto' || value === 'ingreso' || value === 'ahorro';
}

function isEditableField(value: unknown): value is EditableRecordField {
  return typeof value === 'string' && VALID_EDIT_FIELDS.has(value);
}

function isEditListFilter(value: unknown): value is EditListFilter {
  return typeof value === 'string' && VALID_LIST_FILTERS.has(value);
}

function isJsonObject(value: unknown): value is Prisma.JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseRecordPatch(value: unknown): RecordEditPatch | undefined {
  if (!isJsonObject(value)) {
    return undefined;
  }
  const patch: RecordEditPatch = {};
  if (typeof value.amount === 'number' && Number.isFinite(value.amount)) {
    patch.amount = value.amount;
  }
  if (typeof value.description === 'string') {
    patch.description = value.description;
  }
  if (typeof value.categoryId === 'string') {
    patch.categoryId = value.categoryId;
  }
  if (typeof value.categoryName === 'string') {
    patch.categoryName = value.categoryName;
  }
  if (isCategoryTypeValue(value.categoryType)) {
    patch.categoryType = value.categoryType;
  }
  if (typeof value.occurredAtIso === 'string') {
    patch.occurredAtIso = value.occurredAtIso;
  }
  if (typeof value.deleteRecord === 'boolean') {
    patch.deleteRecord = value.deleteRecord;
  }
  return Object.keys(patch).length > 0 ? patch : undefined;
}

function parseCategoryPatch(value: unknown): CategoryEditPatch | undefined {
  if (!isJsonObject(value)) {
    return undefined;
  }
  const patch: CategoryEditPatch = {};
  if (typeof value.name === 'string') {
    patch.name = value.name;
  }
  if (isCategoryTypeValue(value.type)) {
    patch.type = value.type;
  }
  return Object.keys(patch).length > 0 ? patch : undefined;
}

function parseStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const items = value.filter(
    (item): item is string => typeof item === 'string',
  );
  return items.length > 0 ? items : undefined;
}

function parsePendingData(
  value: Prisma.JsonValue | null,
): ConversationPendingData | null {
  if (!isJsonObject(value)) {
    return null;
  }

  const parsed: ConversationPendingData = {};
  if (isCategoryTypeValue(value.type)) parsed.type = value.type;
  if (typeof value.amount === 'number' && Number.isFinite(value.amount)) {
    parsed.amount = value.amount;
  }
  if (typeof value.description === 'string') {
    parsed.description = value.description;
  }
  if (typeof value.categoryId === 'string')
    parsed.categoryId = value.categoryId;
  if (typeof value.categoryName === 'string') {
    parsed.categoryName = value.categoryName;
  }
  if (typeof value.suggestedCategoryName === 'string') {
    parsed.suggestedCategoryName = value.suggestedCategoryName;
  }
  if (typeof value.occurredAtIso === 'string') {
    parsed.occurredAtIso = value.occurredAtIso;
  }
  const listedIds = parseStringArray(value.lastListedRecordIds);
  if (listedIds) parsed.lastListedRecordIds = listedIds;
  if (typeof value.editingRecordId === 'string') {
    parsed.editingRecordId = value.editingRecordId;
  }
  if (isEditableField(value.editingField)) {
    parsed.editingField = value.editingField;
  }
  const recordPatch = parseRecordPatch(value.recordPatch);
  if (recordPatch) parsed.recordPatch = recordPatch;
  if (typeof value.editingCategoryId === 'string') {
    parsed.editingCategoryId = value.editingCategoryId;
  }
  const categoryPatch = parseCategoryPatch(value.categoryPatch);
  if (categoryPatch) parsed.categoryPatch = categoryPatch;
  if (typeof value.searchQuery === 'string') {
    parsed.searchQuery = value.searchQuery;
  }
  if (isEditListFilter(value.listFilter)) parsed.listFilter = value.listFilter;
  if (
    typeof value.listOffset === 'number' &&
    Number.isFinite(value.listOffset)
  ) {
    parsed.listOffset = value.listOffset;
  }
  if (typeof value.queryStartDate === 'string') {
    parsed.queryStartDate = value.queryStartDate;
  }
  if (typeof value.queryEndDate === 'string') {
    parsed.queryEndDate = value.queryEndDate;
  }

  return Object.keys(parsed).length > 0 ? parsed : null;
}

function toJsonObject(
  data: ConversationPendingData | undefined,
): Prisma.InputJsonValue | typeof Prisma.DbNull {
  if (!data) {
    return Prisma.DbNull;
  }
  const obj: Record<string, Prisma.InputJsonValue> = {};
  if (data.type !== undefined) obj.type = data.type;
  if (data.amount !== undefined) obj.amount = data.amount;
  if (data.description !== undefined) obj.description = data.description;
  if (data.categoryId !== undefined) obj.categoryId = data.categoryId;
  if (data.categoryName !== undefined) obj.categoryName = data.categoryName;
  if (data.suggestedCategoryName !== undefined) {
    obj.suggestedCategoryName = data.suggestedCategoryName;
  }
  if (data.occurredAtIso !== undefined) obj.occurredAtIso = data.occurredAtIso;
  if (data.lastListedRecordIds !== undefined) {
    obj.lastListedRecordIds = data.lastListedRecordIds;
  }
  if (data.editingRecordId !== undefined) {
    obj.editingRecordId = data.editingRecordId;
  }
  if (data.editingField !== undefined) obj.editingField = data.editingField;
  if (data.recordPatch !== undefined) {
    const p: Record<string, Prisma.InputJsonValue> = {};
    if (data.recordPatch.amount !== undefined)
      p.amount = data.recordPatch.amount;
    if (data.recordPatch.description !== undefined) {
      p.description = data.recordPatch.description;
    }
    if (data.recordPatch.categoryId !== undefined) {
      p.categoryId = data.recordPatch.categoryId;
    }
    if (data.recordPatch.categoryName !== undefined) {
      p.categoryName = data.recordPatch.categoryName;
    }
    if (data.recordPatch.categoryType !== undefined) {
      p.categoryType = data.recordPatch.categoryType;
    }
    if (data.recordPatch.occurredAtIso !== undefined) {
      p.occurredAtIso = data.recordPatch.occurredAtIso;
    }
    if (data.recordPatch.deleteRecord !== undefined) {
      p.deleteRecord = data.recordPatch.deleteRecord;
    }
    obj.recordPatch = p;
  }
  if (data.editingCategoryId !== undefined) {
    obj.editingCategoryId = data.editingCategoryId;
  }
  if (data.categoryPatch !== undefined) {
    const c: Record<string, Prisma.InputJsonValue> = {};
    if (data.categoryPatch.name !== undefined) c.name = data.categoryPatch.name;
    if (data.categoryPatch.type !== undefined) c.type = data.categoryPatch.type;
    obj.categoryPatch = c;
  }
  if (data.searchQuery !== undefined) obj.searchQuery = data.searchQuery;
  if (data.listFilter !== undefined) obj.listFilter = data.listFilter;
  if (data.listOffset !== undefined) obj.listOffset = data.listOffset;
  if (data.queryStartDate !== undefined) {
    obj.queryStartDate = data.queryStartDate;
  }
  if (data.queryEndDate !== undefined) obj.queryEndDate = data.queryEndDate;

  return obj;
}

@Injectable()
export class ConversationRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findByUserId(userId: string): Promise<ConversationStateRecord | null> {
    const row = await this.prisma.conversationState.findUnique({
      where: { userId },
    });

    if (!row) {
      return null;
    }

    return this.mapToRecord(row);
  }

  async upsertState(
    input: SaveConversationStateInput,
    expiresAt: Date,
  ): Promise<ConversationStateRecord> {
    const pendingDataValue = toJsonObject(input.pendingData);
    const lastBotMsgValue = input.lastBotMsg ?? null;

    const row = await this.prisma.conversationState.upsert({
      where: { userId: input.userId },
      create: {
        userId: input.userId,
        pendingAction: input.pendingAction,
        pendingData: pendingDataValue,
        lastBotMsg: lastBotMsgValue,
        expiresAt,
      },
      update: {
        pendingAction: input.pendingAction,
        pendingData: pendingDataValue,
        lastBotMsg: lastBotMsgValue,
        expiresAt,
      },
    });

    return this.mapToRecord(row);
  }

  async clearByUserId(userId: string): Promise<void> {
    await this.prisma.conversationState.deleteMany({
      where: { userId },
    });
  }

  private mapToRecord(row: ConversationState): ConversationStateRecord {
    return {
      userId: row.userId,
      pendingAction: isPendingAction(row.pendingAction)
        ? row.pendingAction
        : null,
      pendingData: parsePendingData(row.pendingData),
      lastBotMsg: row.lastBotMsg,
      expiresAt: row.expiresAt,
      updatedAt: row.updatedAt,
    };
  }
}

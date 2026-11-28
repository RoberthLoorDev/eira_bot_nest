export type PendingAction =
  | 'awaiting_category_name'
  | 'awaiting_category_type'
  | 'awaiting_record_input'
  | 'awaiting_record_amount'
  | 'awaiting_record_type'
  | 'awaiting_record_category'
  | 'confirm_create_record'
  | 'viewing_query_results'
  | 'selecting_record_to_edit'
  | 'editing_record_menu'
  | 'editing_record_field'
  | 'confirm_edit_record'
  | 'selecting_category_to_edit'
  | 'editing_category_menu'
  | 'editing_category_name'
  | 'confirm_edit_category';

export type CategoryTypeValue = 'gasto' | 'ingreso' | 'ahorro';

export type EditableRecordField =
  | 'amount'
  | 'description'
  | 'date'
  | 'time'
  | 'category';

export type EditListFilter = 'all' | 'today' | 'yest' | 'month';

export interface RecordEditPatch {
  amount?: number;
  description?: string;
  categoryId?: string;
  categoryName?: string;
  categoryType?: CategoryTypeValue;
  occurredAtIso?: string;
  deleteRecord?: boolean;
}

export interface CategoryEditPatch {
  name?: string;
  type?: CategoryTypeValue;
}

export interface RecordDraftPendingData {
  type?: CategoryTypeValue;
  amount?: number;
  description?: string;
  categoryId?: string;
  categoryName?: string;
  suggestedCategoryName?: string;
  occurredAtIso?: string;
  lastListedRecordIds?: string[];
  editingRecordId?: string;
  editingField?: EditableRecordField;
  recordPatch?: RecordEditPatch;
  editingCategoryId?: string;
  categoryPatch?: CategoryEditPatch;
  searchQuery?: string;
  listFilter?: EditListFilter;
  listOffset?: number;
  queryStartDate?: string;
  queryEndDate?: string;
}

export type ConversationPendingData = RecordDraftPendingData;

export interface ConversationStateRecord {
  userId: string;
  pendingAction: PendingAction | null;
  pendingData: ConversationPendingData | null;
  lastBotMsg: string | null;
  expiresAt: Date | null;
  updatedAt: Date;
}

export interface SaveConversationStateInput {
  userId: string;
  pendingAction: PendingAction;
  pendingData?: ConversationPendingData;
  lastBotMsg?: string;
  ttlMinutes?: number;
}

export type ActiveStateResult =
  | { state: ConversationStateRecord; expired: false }
  | { state: null; expired: boolean };

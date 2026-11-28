import { Injectable } from '@nestjs/common';
import { Telegraf } from 'telegraf';
import { AiService } from '../ai/ai.service';
import { ExtractedRecordPayload } from '../ai/ai.types';
import { CategoriesService } from '../categories/categories.service';
import {
  CategoryItem,
  CategoryTypeValue,
} from '../categories/categories.types';
import { parsePositiveAmount } from '../common/amount.util';
import {
  getCurrentMonthLocalRange,
  getLocalDateRangeUtc,
  getTodayLocalRange,
  getYesterdayLocalRange,
  isIsoDateString,
  parseTimeHHmm,
  updateLocalDateKeepingTime,
  updateLocalTimeKeepingDate,
} from '../common/datetime.util';
import {
  capitalizeFirstLetter,
  matchCategoryByName,
} from '../common/text.util';
import { ConversationService } from '../conversation/conversation.service';
import {
  CategoryEditPatch,
  ConversationStateRecord,
  EditableRecordField,
  EditListFilter,
  RecordEditPatch,
} from '../conversation/conversation.types';
import { RecordsService } from '../records/records.service';
import { RecordWithCategory } from '../records/records.types';
import {
  buildCategoryEditMenuKeyboard,
  buildCategoryNewTypeKeyboard,
  buildCategoryPickerForEditKeyboard,
  buildConfirmEditKeyboard,
  buildEditRecordCategoryPickerKeyboard,
  buildRecordEditMenuKeyboard,
  buildRecordPickerKeyboard,
  EDIT_CALLBACK,
  formatCategoryBeforeAfterCard,
  formatRecordBeforeAfterCard,
  formatRecordDetailCard,
} from './telegram.edit';
import { looksLikeCommandSentence } from './telegram.format';
import {
  buildCancelKeyboard,
  buildMainMenuKeyboard,
  buildMainMenuText,
} from './telegram.menu';
import {
  AuthenticatedUser,
  BotContext,
  InlineKeyboardReplyExtra,
} from './telegram.types';

const PAGE_SIZE = 10;

type RequireUserFn = (ctx: BotContext) => Promise<AuthenticatedUser | null>;
type SafeEditFn = (
  ctx: BotContext,
  text: string,
  extra: InlineKeyboardReplyExtra,
) => Promise<void>;

@Injectable()
export class TelegramEditHandler {
  constructor(
    private readonly conversationService: ConversationService,
    private readonly categoriesService: CategoriesService,
    private readonly recordsService: RecordsService,
    private readonly aiService: AiService,
  ) {}

  registerActions(
    bot: Telegraf<BotContext>,
    requireCallbackUser: RequireUserFn,
    safeEditOrReply: SafeEditFn,
  ): void {
    bot.action(/^ed:pg:(all|today|yest|month):(\d+)$/, async (ctx) => {
      const user = await requireCallbackUser(ctx);
      if (!user) return;
      const filter = ctx.match[1] as EditListFilter;
      const offset = Number(ctx.match[2]);
      const active = await this.conversationService.getActiveState(user.id);
      const searchQuery =
        filter === 'all' ? active.state?.pendingData?.searchQuery : undefined;
      const pendingPatch = active.state?.pendingData?.recordPatch;

      await ctx.answerCbQuery();
      await this.showRecordPickerPage(
        ctx,
        user,
        {
          filter,
          offset,
          searchQuery,
          pendingPatch,
          editMessage: true,
        },
        safeEditOrReply,
      );
    });

    bot.action(/^ed:r:([0-9a-fA-F-]+)$/, async (ctx) => {
      const user = await requireCallbackUser(ctx);
      if (!user) return;
      const recordId = ctx.match[1];
      const active = await this.conversationService.getActiveState(user.id);
      const pendingPatch = active.state?.pendingData?.recordPatch;

      const record = await this.recordsService.findActiveById(
        user.id,
        recordId,
      );
      if (!record) {
        await ctx.answerCbQuery('Movimiento no encontrado.');
        return;
      }

      await ctx.answerCbQuery();
      if (pendingPatch && Object.keys(pendingPatch).length > 0) {
        await this.showRecordConfirmCard(
          ctx,
          user,
          record,
          pendingPatch,
          true,
          safeEditOrReply,
        );
        return;
      }

      await this.openRecordEditMenu(ctx, user, record, true, safeEditOrReply);
    });

    bot.action(
      /^ed:f:(amount|description|date|time|category|delete)$/,
      async (ctx) => {
        const user = await requireCallbackUser(ctx);
        if (!user) return;
        const field = ctx.match[1] as EditableRecordField | 'delete';
        const active = await this.conversationService.getActiveState(user.id);
        const recordId = active.state?.pendingData?.editingRecordId;
        if (!recordId) {
          await ctx.answerCbQuery('Tu sesión expiró.');
          await safeEditOrReply(
            ctx,
            buildMainMenuText(user.name),
            buildMainMenuKeyboard(),
          );
          return;
        }

        const record = await this.recordsService.findActiveById(
          user.id,
          recordId,
        );
        if (!record) {
          await ctx.answerCbQuery('Movimiento no encontrado.');
          return;
        }

        await ctx.answerCbQuery();
        if (field === 'delete') {
          await this.showRecordConfirmCard(
            ctx,
            user,
            record,
            { deleteRecord: true },
            true,
            safeEditOrReply,
          );
          return;
        }

        if (field === 'category') {
          const categories = await this.categoriesService.listActiveByUser(
            user.id,
          );
          await this.conversationService.setState({
            userId: user.id,
            pendingAction: 'editing_record_field',
            pendingData: {
              editingRecordId: record.id,
              editingField: 'category',
            },
          });
          await safeEditOrReply(
            ctx,
            `Elige la nueva categoría para "${record.description}" (actual: ${record.categoryName}):`,
            buildEditRecordCategoryPickerKeyboard(categories),
          );
          return;
        }

        const prompts: Record<
          Exclude<EditableRecordField, 'category'>,
          string
        > = {
          amount: `Monto actual: $${record.amountFormatted}. Escribe o dicta el nuevo monto (ej: 12.50 o "25 centavos"):`,
          description: `Descripción actual: "${record.description}". Escribe o dicta la nueva descripción:`,
          date: 'Escribe o dicta la nueva fecha (ej: "ayer", "el lunes" o "2026-11-25"):',
          time: 'Escribe o dicta la nueva hora en formato 24h (ej: "14:30" o "09:15"):',
        };

        await this.conversationService.setState({
          userId: user.id,
          pendingAction: 'editing_record_field',
          pendingData: { editingRecordId: record.id, editingField: field },
        });
        await safeEditOrReply(ctx, prompts[field], buildCancelKeyboard());
      },
    );

    bot.action(/^ed:rc:([0-9a-fA-F-]+)$/, async (ctx) => {
      const user = await requireCallbackUser(ctx);
      if (!user) return;
      const categoryId = ctx.match[1];
      const active = await this.conversationService.getActiveState(user.id);
      const recordId = active.state?.pendingData?.editingRecordId;
      if (!recordId) {
        await ctx.answerCbQuery('Tu sesión expiró.');
        await safeEditOrReply(
          ctx,
          buildMainMenuText(user.name),
          buildMainMenuKeyboard(),
        );
        return;
      }

      const [record, category] = await Promise.all([
        this.recordsService.findActiveById(user.id, recordId),
        this.categoriesService.findActiveById(user.id, categoryId),
      ]);
      if (!record || !category) {
        await ctx.answerCbQuery('Dato no encontrado.');
        return;
      }

      await ctx.answerCbQuery();
      await this.showRecordConfirmCard(
        ctx,
        user,
        record,
        {
          categoryId: category.id,
          categoryName: category.name,
          categoryType: category.type,
        },
        true,
        safeEditOrReply,
      );
    });

    bot.action(EDIT_CALLBACK.CONFIRM_REC, async (ctx) => {
      const user = await requireCallbackUser(ctx);
      if (!user) return;
      const active = await this.conversationService.getActiveState(user.id);
      const recordId = active.state?.pendingData?.editingRecordId;
      const patch = active.state?.pendingData?.recordPatch;
      if (
        active.state?.pendingAction !== 'confirm_edit_record' ||
        !recordId ||
        !patch
      ) {
        await this.conversationService.clearState(user.id);
        await ctx.answerCbQuery('Tu sesión expiró.');
        await safeEditOrReply(
          ctx,
          buildMainMenuText(user.name),
          buildMainMenuKeyboard(),
        );
        return;
      }

      if (patch.deleteRecord) {
        const deleted = await this.recordsService.softDeleteForUser(
          user.id,
          recordId,
        );
        await this.conversationService.clearState(user.id);
        await ctx.answerCbQuery(deleted ? 'Eliminado' : 'No encontrado');
        await safeEditOrReply(
          ctx,
          deleted
            ? '🗑️ Movimiento eliminado correctamente.\n\n¿Qué deseas hacer ahora?'
            : 'No encontré ese movimiento.',
          buildMainMenuKeyboard(),
        );
        return;
      }

      const updated = await this.recordsService.updateForUser({
        userId: user.id,
        recordId,
        amount: patch.amount,
        description: patch.description,
        categoryId: patch.categoryId,
        occurredAt: patch.occurredAtIso
          ? new Date(patch.occurredAtIso)
          : undefined,
      });

      await this.conversationService.clearState(user.id);
      if (!updated.ok) {
        await ctx.answerCbQuery('No se pudo actualizar');
        await safeEditOrReply(
          ctx,
          'No pude aplicar los cambios al movimiento. Intenta de nuevo.',
          buildMainMenuKeyboard(),
        );
        return;
      }

      await ctx.answerCbQuery('¡Actualizado!');
      await safeEditOrReply(
        ctx,
        `✅ Movimiento actualizado:\n• $${updated.record.amountFormatted} · ${updated.record.description} (${updated.record.categoryName})\n\n¿Qué deseas hacer ahora?`,
        buildMainMenuKeyboard(),
      );
    });

    bot.action('ed:c:list', async (ctx) => {
      const user = await requireCallbackUser(ctx);
      if (!user) return;
      const categories = await this.categoriesService.listActiveByUser(user.id);
      await this.conversationService.setState({
        userId: user.id,
        pendingAction: 'selecting_category_to_edit',
        pendingData: {},
      });
      await ctx.answerCbQuery();
      await safeEditOrReply(
        ctx,
        '🏷️ <b>¿Qué categoría deseas editar?</b>',
        buildCategoryPickerForEditKeyboard(categories),
      );
    });

    bot.action(/^ed:c:([0-9a-fA-F-]+)$/, async (ctx) => {
      const user = await requireCallbackUser(ctx);
      if (!user) return;
      const categoryId = ctx.match[1];
      const active = await this.conversationService.getActiveState(user.id);
      const pendingPatch = active.state?.pendingData?.categoryPatch;
      const category = await this.categoriesService.findActiveById(
        user.id,
        categoryId,
      );
      if (!category) {
        await ctx.answerCbQuery('Categoría no encontrada.');
        return;
      }

      await ctx.answerCbQuery();
      if (pendingPatch && Object.keys(pendingPatch).length > 0) {
        await this.showCategoryConfirmCard(
          ctx,
          user,
          category,
          pendingPatch,
          true,
          safeEditOrReply,
        );
        return;
      }

      await this.conversationService.setState({
        userId: user.id,
        pendingAction: 'editing_category_menu',
        pendingData: { editingCategoryId: category.id },
      });
      await safeEditOrReply(
        ctx,
        `🏷️ Categoría seleccionada: "${category.name}" (${category.type})\n\n¿Qué deseas cambiar?`,
        buildCategoryEditMenuKeyboard(),
      );
    });

    bot.action(/^ed:cf:(name|type)$/, async (ctx) => {
      const user = await requireCallbackUser(ctx);
      if (!user) return;
      const field = ctx.match[1] as 'name' | 'type';
      const active = await this.conversationService.getActiveState(user.id);
      const categoryId = active.state?.pendingData?.editingCategoryId;
      if (!categoryId) {
        await ctx.answerCbQuery('Tu sesión expiró.');
        await safeEditOrReply(
          ctx,
          buildMainMenuText(user.name),
          buildMainMenuKeyboard(),
        );
        return;
      }

      const category = await this.categoriesService.findActiveById(
        user.id,
        categoryId,
      );
      if (!category) {
        await ctx.answerCbQuery('Categoría no encontrada.');
        return;
      }

      await ctx.answerCbQuery();
      if (field === 'type') {
        await this.conversationService.setState({
          userId: user.id,
          pendingAction: 'editing_category_menu',
          pendingData: { editingCategoryId: category.id },
        });
        await safeEditOrReply(
          ctx,
          `Elige el nuevo tipo para "${category.name}" (actual: ${category.type}):`,
          buildCategoryNewTypeKeyboard(),
        );
        return;
      }

      await this.conversationService.setState({
        userId: user.id,
        pendingAction: 'editing_category_name',
        pendingData: { editingCategoryId: category.id },
      });
      await safeEditOrReply(
        ctx,
        `Nombre actual: "${category.name}". Escribe o dicta el nuevo nombre:`,
        buildCancelKeyboard(),
      );
    });

    bot.action(/^ed:ct:(gasto|ingreso|ahorro)$/, async (ctx) => {
      const user = await requireCallbackUser(ctx);
      if (!user) return;
      const newType = ctx.match[1] as CategoryTypeValue;
      const active = await this.conversationService.getActiveState(user.id);
      const categoryId = active.state?.pendingData?.editingCategoryId;
      if (!categoryId) {
        await ctx.answerCbQuery('Tu sesión expiró.');
        await safeEditOrReply(
          ctx,
          buildMainMenuText(user.name),
          buildMainMenuKeyboard(),
        );
        return;
      }

      const category = await this.categoriesService.findActiveById(
        user.id,
        categoryId,
      );
      if (!category) {
        await ctx.answerCbQuery('Categoría no encontrada.');
        return;
      }

      await ctx.answerCbQuery();
      await this.showCategoryConfirmCard(
        ctx,
        user,
        category,
        { type: newType },
        true,
        safeEditOrReply,
      );
    });

    bot.action(EDIT_CALLBACK.CONFIRM_CAT, async (ctx) => {
      const user = await requireCallbackUser(ctx);
      if (!user) return;
      const active = await this.conversationService.getActiveState(user.id);
      const categoryId = active.state?.pendingData?.editingCategoryId;
      const patch = active.state?.pendingData?.categoryPatch;
      if (
        active.state?.pendingAction !== 'confirm_edit_category' ||
        !categoryId ||
        !patch
      ) {
        await this.conversationService.clearState(user.id);
        await ctx.answerCbQuery('Tu sesión expiró.');
        await safeEditOrReply(
          ctx,
          buildMainMenuText(user.name),
          buildMainMenuKeyboard(),
        );
        return;
      }

      const updated = await this.categoriesService.updateForUser({
        userId: user.id,
        categoryId,
        name: patch.name,
        type: patch.type,
      });

      if (!updated.ok) {
        if (updated.reason === 'duplicate') {
          await ctx.answerCbQuery('Nombre duplicado');
          await this.conversationService.setState({
            userId: user.id,
            pendingAction: 'editing_category_name',
            pendingData: { editingCategoryId: categoryId },
          });
          await safeEditOrReply(
            ctx,
            `Ya tienes una categoría llamada "${patch.name ?? ''}". Escribe otro nombre:`,
            buildCancelKeyboard(),
          );
          return;
        }
        await this.conversationService.clearState(user.id);
        await ctx.answerCbQuery('No se pudo actualizar');
        await safeEditOrReply(
          ctx,
          'No pude actualizar la categoría. Verifica los datos e intenta de nuevo.',
          buildMainMenuKeyboard(),
        );
        return;
      }

      await this.conversationService.clearState(user.id);
      await ctx.answerCbQuery('¡Categoría actualizada!');
      await safeEditOrReply(
        ctx,
        `✅ Categoría actualizada: "${updated.category.name}" (${updated.category.type})\n\n¿Qué deseas hacer ahora?`,
        buildMainMenuKeyboard(),
      );
    });
  }

  async handleEditRecordIntent(
    ctx: BotContext,
    user: AuthenticatedUser,
    payload: ExtractedRecordPayload,
    categories: CategoryItem[],
    nowUtc: Date,
    lastListedRecordIds?: string[],
  ): Promise<void> {
    const patch = this.buildRecordPatchFromPayload(
      payload,
      categories,
      user.timezone,
    );

    if (
      payload.recordIndex &&
      lastListedRecordIds &&
      payload.recordIndex >= 1 &&
      payload.recordIndex <= lastListedRecordIds.length
    ) {
      const targetId = lastListedRecordIds[payload.recordIndex - 1];
      const record = await this.recordsService.findActiveById(
        user.id,
        targetId,
      );
      if (record) {
        await this.routeFoundRecord(ctx, user, record, payload, patch);
        return;
      }
    }

    let startUtc: Date | undefined;
    let endExclusiveUtc: Date | undefined;
    if (isIsoDateString(payload.startDate)) {
      const endStr = isIsoDateString(payload.endDate)
        ? payload.endDate!
        : payload.startDate!;
      const range = getLocalDateRangeUtc(
        payload.startDate!,
        endStr,
        user.timezone,
      );
      startUtc = range.startUtc;
      endExclusiveUtc = range.endExclusiveUtc;
    }

    const searchResult = await this.recordsService.searchPaginated({
      userId: user.id,
      searchQuery: payload.searchQuery ?? undefined,
      startUtc,
      endExclusiveUtc,
      skip: 0,
      take: PAGE_SIZE,
    });

    if (searchResult.totalCount === 0) {
      await this.showRecordPickerPage(ctx, user, {
        filter: 'all',
        offset: 0,
        pendingPatch: Object.keys(patch).length > 0 ? patch : undefined,
        customHeader: payload.searchQuery
          ? `No encontré movimientos con "${payload.searchQuery}". Aquí tienes tus últimos movimientos:`
          : 'No encontré movimientos en ese período. Aquí tienes tus últimos movimientos:',
        editMessage: false,
      });
      return;
    }

    if (searchResult.totalCount === 1 && (payload.searchQuery || startUtc)) {
      await this.routeFoundRecord(
        ctx,
        user,
        searchResult.items[0],
        payload,
        patch,
      );
      return;
    }

    await this.conversationService.setState({
      userId: user.id,
      pendingAction: 'selecting_record_to_edit',
      pendingData: {
        searchQuery: payload.searchQuery ?? undefined,
        listFilter: 'all',
        listOffset: 0,
        lastListedRecordIds: searchResult.items.map((item) => item.id),
        recordPatch: Object.keys(patch).length > 0 ? patch : undefined,
      },
    });

    const header = payload.searchQuery
      ? `Encontré ${searchResult.totalCount} movimientos con "${payload.searchQuery}". Elige uno (o dime el número):`
      : `Elige el movimiento que deseas editar (mostrando ${searchResult.items.length} de ${searchResult.totalCount}), o escribe una palabra clave para buscar:`;

    await ctx.reply(
      header,
      buildRecordPickerKeyboard(searchResult, 'all', user.timezone),
    );
  }

  async handleEditCategoryIntent(
    ctx: BotContext,
    user: AuthenticatedUser,
    payload: ExtractedRecordPayload,
    categories: CategoryItem[],
  ): Promise<void> {
    const patch: CategoryEditPatch = {};
    if (payload.newName) patch.name = capitalizeFirstLetter(payload.newName);
    if (payload.type) patch.type = payload.type;

    if (payload.categoryName) {
      const matched = matchCategoryByName(categories, payload.categoryName);

      if (!matched) {
        await this.conversationService.setState({
          userId: user.id,
          pendingAction: 'selecting_category_to_edit',
          pendingData:
            Object.keys(patch).length > 0 ? { categoryPatch: patch } : {},
        });
        await ctx.reply(
          `No encontré la categoría "${payload.categoryName}". Elige cuál quieres editar:`,
          buildCategoryPickerForEditKeyboard(categories),
        );
        return;
      }

      if (Object.keys(patch).length > 0) {
        await this.showCategoryConfirmCard(ctx, user, matched, patch, false);
        return;
      }

      await this.conversationService.setState({
        userId: user.id,
        pendingAction: 'editing_category_menu',
        pendingData: { editingCategoryId: matched.id },
      });
      await ctx.reply(
        `🏷️ Categoría seleccionada: "${matched.name}" (${matched.type})\n\n¿Qué deseas cambiar?`,
        buildCategoryEditMenuKeyboard(),
      );
      return;
    }

    await this.conversationService.setState({
      userId: user.id,
      pendingAction: 'selecting_category_to_edit',
      pendingData:
        Object.keys(patch).length > 0 ? { categoryPatch: patch } : {},
    });
    await ctx.reply(
      '¿Qué categoría deseas editar?',
      buildCategoryPickerForEditKeyboard(categories),
    );
  }

  async handlePendingEditText(
    ctx: BotContext,
    user: AuthenticatedUser,
    rawText: string,
    state: ConversationStateRecord,
  ): Promise<boolean> {
    const action = state.pendingAction;
    const data = state.pendingData ?? {};

    if (action === 'selecting_record_to_edit') {
      const indexMatch = rawText
        .trim()
        .toLowerCase()
        .match(/^(?:el\s+|#)?(\d+)[.!?]*$/);
      if (indexMatch && data.lastListedRecordIds) {
        const idx = Number(indexMatch[1]);
        if (idx >= 1 && idx <= data.lastListedRecordIds.length) {
          const record = await this.recordsService.findActiveById(
            user.id,
            data.lastListedRecordIds[idx - 1],
          );
          if (record) {
            if (data.recordPatch && Object.keys(data.recordPatch).length > 0) {
              await this.showRecordConfirmCard(
                ctx,
                user,
                record,
                data.recordPatch,
                false,
              );
            } else {
              await this.openRecordEditMenu(ctx, user, record, false);
            }
            return true;
          }
        }
      }

      const keyword = rawText.trim().replace(/[.!?]+$/g, '');
      await this.showRecordPickerPage(ctx, user, {
        filter: 'all',
        offset: 0,
        searchQuery: keyword,
        pendingPatch: data.recordPatch,
        editMessage: false,
      });
      return true;
    }

    if (action === 'editing_record_menu' && data.editingRecordId) {
      const record = await this.recordsService.findActiveById(
        user.id,
        data.editingRecordId,
      );
      if (!record) {
        await this.conversationService.clearState(user.id);
        await ctx.reply('No encontré ese movimiento.', buildMainMenuKeyboard());
        return true;
      }

      const categories = await this.categoriesService.listActiveByUser(user.id);
      const extraction = await this.aiService.extractRecord({
        text: rawText,
        categories,
        userTimezone: user.timezone,
        nowUtc: new Date(),
      });

      if (!extraction.ok) {
        await ctx.reply(
          'No pude interpretar el cambio. Usa los botones o intenta de nuevo.',
          buildRecordEditMenuKeyboard(),
        );
        return true;
      }

      const patch = this.buildRecordPatchFromPayload(
        extraction.data,
        categories,
        user.timezone,
        record.occurredAt,
      );
      if (Object.keys(patch).length === 0) {
        await ctx.reply(
          'No detecté qué campo cambiar. Elige un botón o dime por ejemplo "ponle $15" o "cámbiale la fecha a ayer":',
          buildRecordEditMenuKeyboard(),
        );
        return true;
      }

      await this.showRecordConfirmCard(ctx, user, record, patch, false);
      return true;
    }

    if (
      action === 'editing_record_field' &&
      data.editingRecordId &&
      data.editingField
    ) {
      await this.handleFieldValueInput(
        ctx,
        user,
        rawText,
        data.editingRecordId,
        data.editingField,
      );
      return true;
    }

    if (action === 'editing_category_name' && data.editingCategoryId) {
      if (looksLikeCommandSentence(rawText)) {
        await this.conversationService.clearState(user.id);
        return false;
      }

      const category = await this.categoriesService.findActiveById(
        user.id,
        data.editingCategoryId,
      );
      if (!category) {
        await this.conversationService.clearState(user.id);
        await ctx.reply('Categoría no encontrada.', buildMainMenuKeyboard());
        return true;
      }

      const cleanedName = rawText
        .trim()
        .replace(/[.!?]+$/g, '')
        .trim();
      if (!cleanedName || cleanedName.length > 100) {
        await ctx.reply(
          'Envía un nombre válido (entre 1 y 100 caracteres):',
          buildCancelKeyboard(),
        );
        return true;
      }

      await this.showCategoryConfirmCard(
        ctx,
        user,
        category,
        { name: cleanedName },
        false,
      );
      return true;
    }

    if (action === 'selecting_category_to_edit') {
      const categories = await this.categoriesService.listActiveByUser(user.id);
      const cleaned = rawText.trim().replace(/[.!?]+$/g, '');
      const matched = matchCategoryByName(categories, cleaned);
      if (!matched) {
        await ctx.reply(
          'No encontré esa categoría. Toca una de la lista:',
          buildCategoryPickerForEditKeyboard(categories),
        );
        return true;
      }

      if (data.categoryPatch && Object.keys(data.categoryPatch).length > 0) {
        await this.showCategoryConfirmCard(
          ctx,
          user,
          matched,
          data.categoryPatch,
          false,
        );
      } else {
        await this.conversationService.setState({
          userId: user.id,
          pendingAction: 'editing_category_menu',
          pendingData: { editingCategoryId: matched.id },
        });
        await ctx.reply(
          `🏷️ Categoría seleccionada: "${matched.name}" (${matched.type})\n\n¿Qué deseas cambiar?`,
          buildCategoryEditMenuKeyboard(),
        );
      }
      return true;
    }

    return false;
  }

  private async handleFieldValueInput(
    ctx: BotContext,
    user: AuthenticatedUser,
    rawText: string,
    recordId: string,
    field: EditableRecordField,
  ): Promise<void> {
    const record = await this.recordsService.findActiveById(user.id, recordId);
    if (!record) {
      await this.conversationService.clearState(user.id);
      await ctx.reply('Movimiento no encontrado.', buildMainMenuKeyboard());
      return;
    }

    if (field === 'amount') {
      let amount = parsePositiveAmount(rawText);
      if (amount === null) {
        const extraction = await this.aiService.extractRecord({
          text: rawText,
          categories: [],
          userTimezone: user.timezone,
          nowUtc: new Date(),
          forcedType: record.categoryType,
        });
        if (extraction.ok && extraction.data.amount) {
          amount = extraction.data.amount;
        }
      }
      if (amount === null) {
        await ctx.reply(
          'Envíame un monto válido mayor a 0 (ej: 12.50 o "25 centavos"):',
          buildCancelKeyboard(),
        );
        return;
      }
      await this.showRecordConfirmCard(ctx, user, record, { amount }, false);
      return;
    }

    if (field === 'description') {
      const cleaned = rawText
        .trim()
        .replace(/[.!?]+$/g, '')
        .trim();
      if (!cleaned) {
        await ctx.reply(
          'Envíame una descripción válida:',
          buildCancelKeyboard(),
        );
        return;
      }
      await this.showRecordConfirmCard(
        ctx,
        user,
        record,
        { description: cleaned },
        false,
      );
      return;
    }

    if (field === 'time') {
      let parsedTime = parseTimeHHmm(rawText);
      if (!parsedTime) {
        const extraction = await this.aiService.extractRecord({
          text: `cambia la hora a ${rawText}`,
          categories: [],
          userTimezone: user.timezone,
          nowUtc: new Date(),
        });
        if (extraction.ok && extraction.data.newTime) {
          parsedTime = parseTimeHHmm(extraction.data.newTime);
        }
      }
      const updatedDate = parsedTime
        ? updateLocalTimeKeepingDate(
            record.occurredAt,
            parsedTime,
            user.timezone,
          )
        : null;
      if (!updatedDate) {
        await ctx.reply(
          'No entendí la hora. Envíamela en formato HH:mm (ej: 14:30 o 09:15):',
          buildCancelKeyboard(),
        );
        return;
      }
      await this.showRecordConfirmCard(
        ctx,
        user,
        record,
        { occurredAtIso: updatedDate.toISOString() },
        false,
      );
      return;
    }

    if (field === 'date') {
      let dateStr = isIsoDateString(rawText.trim()) ? rawText.trim() : null;
      if (!dateStr) {
        const extraction = await this.aiService.extractRecord({
          text: `cambia la fecha a ${rawText}`,
          categories: [],
          userTimezone: user.timezone,
          nowUtc: new Date(),
        });
        if (extraction.ok) {
          dateStr =
            extraction.data.newDate ??
            extraction.data.startDate ??
            extraction.data.occurredAtDate;
        }
      }
      const updatedDate = dateStr
        ? updateLocalDateKeepingTime(record.occurredAt, dateStr, user.timezone)
        : null;
      if (!updatedDate) {
        await ctx.reply(
          'No entendí la fecha. Intenta con "ayer", "el lunes" o "YYYY-MM-DD":',
          buildCancelKeyboard(),
        );
        return;
      }
      await this.showRecordConfirmCard(
        ctx,
        user,
        record,
        { occurredAtIso: updatedDate.toISOString() },
        false,
      );
      return;
    }

    const categories = await this.categoriesService.listActiveByUser(user.id);
    const cleaned = rawText
      .trim()
      .replace(/[.!?]+$/g, '')
      .replace(/^(?:en\s+)?(?:la\s+)?(?:categor[ií]a\s+)?/i, '')
      .trim();
    const matched = matchCategoryByName(categories, cleaned);
    if (!matched) {
      await ctx.reply(
        'No encontré esa categoría. Elige una con los botones:',
        buildEditRecordCategoryPickerKeyboard(categories),
      );
      return;
    }
    await this.showRecordConfirmCard(
      ctx,
      user,
      record,
      {
        categoryId: matched.id,
        categoryName: matched.name,
        categoryType: matched.type,
      },
      false,
    );
  }

  private async routeFoundRecord(
    ctx: BotContext,
    user: AuthenticatedUser,
    record: RecordWithCategory,
    payload: ExtractedRecordPayload,
    initialPatch: RecordEditPatch,
  ): Promise<void> {
    const patch = { ...initialPatch };
    let targetDate = record.occurredAt;

    if (payload.newDate) {
      const updated = updateLocalDateKeepingTime(
        targetDate,
        payload.newDate,
        user.timezone,
      );
      if (updated) {
        targetDate = updated;
        patch.occurredAtIso = targetDate.toISOString();
      }
    }
    if (payload.newTime) {
      const updated = updateLocalTimeKeepingDate(
        targetDate,
        payload.newTime,
        user.timezone,
      );
      if (updated) {
        targetDate = updated;
        patch.occurredAtIso = targetDate.toISOString();
      }
    }

    if (Object.keys(patch).length > 0) {
      await this.showRecordConfirmCard(ctx, user, record, patch, false);
      return;
    }

    await this.openRecordEditMenu(ctx, user, record, false);
  }

  private buildRecordPatchFromPayload(
    payload: ExtractedRecordPayload,
    categories: CategoryItem[],
    timezone: string,
    existingOccurredAt?: Date,
  ): RecordEditPatch {
    const patch: RecordEditPatch = {};
    if (payload.newAmount !== null && payload.newAmount > 0) {
      patch.amount = payload.newAmount;
    }
    if (payload.newDescription) {
      patch.description = capitalizeFirstLetter(payload.newDescription);
    }
    if (payload.newCategoryName) {
      const matched = matchCategoryByName(categories, payload.newCategoryName);
      if (matched) {
        patch.categoryId = matched.id;
        patch.categoryName = matched.name;
        patch.categoryType = matched.type;
      }
    }
    if (existingOccurredAt) {
      let current = existingOccurredAt;
      if (payload.newDate) {
        const updated = updateLocalDateKeepingTime(
          current,
          payload.newDate,
          timezone,
        );
        if (updated) {
          current = updated;
          patch.occurredAtIso = current.toISOString();
        }
      }
      if (payload.newTime) {
        const updated = updateLocalTimeKeepingDate(
          current,
          payload.newTime,
          timezone,
        );
        if (updated) {
          current = updated;
          patch.occurredAtIso = current.toISOString();
        }
      }
    }
    return patch;
  }

  private async showRecordPickerPage(
    ctx: BotContext,
    user: AuthenticatedUser,
    options: {
      filter: EditListFilter;
      offset: number;
      searchQuery?: string;
      pendingPatch?: RecordEditPatch;
      customHeader?: string;
      editMessage: boolean;
    },
    safeEditOrReply?: SafeEditFn,
  ): Promise<void> {
    const nowUtc = new Date();
    let startUtc: Date | undefined;
    let endExclusiveUtc: Date | undefined;

    if (options.filter === 'today') {
      const r = getTodayLocalRange(nowUtc, user.timezone);
      const utc = getLocalDateRangeUtc(r.startDate, r.endDate, user.timezone);
      startUtc = utc.startUtc;
      endExclusiveUtc = utc.endExclusiveUtc;
    } else if (options.filter === 'yest') {
      const r = getYesterdayLocalRange(nowUtc, user.timezone);
      const utc = getLocalDateRangeUtc(r.startDate, r.endDate, user.timezone);
      startUtc = utc.startUtc;
      endExclusiveUtc = utc.endExclusiveUtc;
    } else if (options.filter === 'month') {
      const r = getCurrentMonthLocalRange(nowUtc, user.timezone);
      const utc = getLocalDateRangeUtc(r.startDate, r.endDate, user.timezone);
      startUtc = utc.startUtc;
      endExclusiveUtc = utc.endExclusiveUtc;
    }

    const result = await this.recordsService.searchPaginated({
      userId: user.id,
      searchQuery: options.searchQuery,
      startUtc,
      endExclusiveUtc,
      skip: options.offset,
      take: PAGE_SIZE,
    });

    await this.conversationService.setState({
      userId: user.id,
      pendingAction: 'selecting_record_to_edit',
      pendingData: {
        searchQuery: options.searchQuery,
        listFilter: options.filter,
        listOffset: options.offset,
        lastListedRecordIds: result.items.map((item) => item.id),
        recordPatch: options.pendingPatch,
      },
    });

    const rangeStart = result.totalCount === 0 ? 0 : result.skip + 1;
    const rangeEnd = result.skip + result.items.length;
    const defaultHeader =
      result.totalCount === 0
        ? 'No encontré movimientos con ese filtro. Prueba otro período o escribe una palabra clave:'
        : `✏️ Movimientos (${rangeStart}-${rangeEnd} de ${result.totalCount}). Toca uno para editar o escribe una palabra clave:`;

    const text = options.customHeader ?? defaultHeader;
    const keyboard = buildRecordPickerKeyboard(
      result,
      options.filter,
      user.timezone,
    );

    if (options.editMessage && safeEditOrReply) {
      await safeEditOrReply(ctx, text, keyboard);
      return;
    }
    await ctx.reply(text, keyboard);
  }

  private async openRecordEditMenu(
    ctx: BotContext,
    user: AuthenticatedUser,
    record: RecordWithCategory,
    editMessage: boolean,
    safeEditOrReply?: SafeEditFn,
  ): Promise<void> {
    await this.conversationService.setState({
      userId: user.id,
      pendingAction: 'editing_record_menu',
      pendingData: { editingRecordId: record.id },
    });

    const text = formatRecordDetailCard(record, user.timezone);
    const keyboard = buildRecordEditMenuKeyboard();
    if (editMessage && safeEditOrReply) {
      await safeEditOrReply(ctx, text, keyboard);
      return;
    }
    await ctx.reply(text, keyboard);
  }

  private async showRecordConfirmCard(
    ctx: BotContext,
    user: AuthenticatedUser,
    record: RecordWithCategory,
    patch: RecordEditPatch,
    editMessage: boolean,
    safeEditOrReply?: SafeEditFn,
  ): Promise<void> {
    await this.conversationService.setState({
      userId: user.id,
      pendingAction: 'confirm_edit_record',
      pendingData: {
        editingRecordId: record.id,
        recordPatch: patch,
      },
    });

    const text = formatRecordBeforeAfterCard(record, patch, user.timezone);
    const keyboard = buildConfirmEditKeyboard('record');
    if (editMessage && safeEditOrReply) {
      await safeEditOrReply(ctx, text, keyboard);
      return;
    }
    await ctx.reply(text, keyboard);
  }

  private async showCategoryConfirmCard(
    ctx: BotContext,
    user: AuthenticatedUser,
    category: CategoryItem,
    patch: CategoryEditPatch,
    editMessage: boolean,
    safeEditOrReply?: SafeEditFn,
  ): Promise<void> {
    await this.conversationService.setState({
      userId: user.id,
      pendingAction: 'confirm_edit_category',
      pendingData: {
        editingCategoryId: category.id,
        categoryPatch: patch,
      },
    });

    const text = formatCategoryBeforeAfterCard(category, patch);
    const keyboard = buildConfirmEditKeyboard('category');
    if (editMessage && safeEditOrReply) {
      await safeEditOrReply(ctx, text, keyboard);
      return;
    }
    await ctx.reply(text, keyboard);
  }
}

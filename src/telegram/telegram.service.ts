import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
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
  getCurrentWeekLocalRange,
  getLocalDateRangeUtc,
  getPreviousMonthLocalRange,
  getTodayLocalRange,
  getYesterdayLocalRange,
  isIsoDateString,
  parseLocalDateToUtc,
} from '../common/datetime.util';
import {
  capitalizeFirstLetter,
  matchCategoryByName,
} from '../common/text.util';
import { ConversationService } from '../conversation/conversation.service';
import { RecordDraftPendingData } from '../conversation/conversation.types';
import { RecordsService } from '../records/records.service';
import { TelegramEditHandler } from './telegram.edit.handler';
import { TelegramMiddleware } from './telegram.middleware';
import { escapeHtml, looksLikeCommandSentence } from './telegram.format';
import {
  buildCancelKeyboard,
  buildCategoriesListKeyboard,
  buildCategoryTypeKeyboard,
  buildCategoryViewKeyboard,
  buildMainMenuKeyboard,
  buildMainMenuText,
  buildQueryMenuKeyboard,
  buildQueryMenuText,
  buildRecordCategoryPickerKeyboard,
  buildRecordCategoryStartPickerKeyboard,
  buildRecordConfirmKeyboard,
  buildRecordTypeKeyboard,
  buildTypeAllRecordsKeyboard,
  buildTypeHubKeyboard,
  formatCategoryViewText,
  formatGroupedCategories,
  formatRecordDraftCard,
  formatSavedRecordSummary,
  formatTypeHubText,
} from './telegram.menu';
import {
  buildQueryPaginationKeyboard,
  formatComparisonReport,
  formatQueryReport,
} from './telegram.reports';
import {
  AuthenticatedUser,
  BotContext,
  CALLBACK_DATA,
  getAuthenticatedUser,
  InlineKeyboardReplyExtra,
  SHORT_GREETINGS,
  TelegramUpdate,
} from './telegram.types';

const MAX_VOICE_DURATION_SECONDS = 30;
const MAX_PROCESSED_UPDATES = 500;
const WEBHOOK_PATH = '/telegram/webhook';

@Injectable()
export class TelegramService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TelegramService.name);
  private readonly bot: Telegraf<BotContext>;
  private readonly processedUpdateIds = new Set<number>();
  private pollingActive = false;

  constructor(
    private readonly middleware: TelegramMiddleware,
    private readonly conversationService: ConversationService,
    private readonly categoriesService: CategoriesService,
    private readonly recordsService: RecordsService,
    private readonly aiService: AiService,
    private readonly editHandler: TelegramEditHandler,
  ) {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token) {
      throw new Error('TELEGRAM_BOT_TOKEN environment variable is not defined');
    }
    this.bot = new Telegraf<BotContext>(token);
  }

  async onModuleInit(): Promise<void> {
    this.bot.use((ctx, next) => this.middleware.handle(ctx, next));
    this.registerCommands();
    this.registerActions();
    this.registerMessageHandlers();

    const envName = process.env.NODE_ENV ?? 'development';
    const webhookDomain = process.env.WEBHOOK_DOMAIN?.trim().replace(
      /\/+$/,
      '',
    );
    if (webhookDomain) {
      const webhookUrl = `${webhookDomain}${WEBHOOK_PATH}`;
      const secretToken = process.env.WEBHOOK_SECRET?.trim();
      await this.bot.telegram.setWebhook(
        webhookUrl,
        secretToken ? { secret_token: secretToken } : undefined,
      );
      this.logger.log(
        `✅ Bot de Telegram iniciado [${envName}] en modo webhook (${webhookUrl})`,
      );
      return;
    }

    this.pollingActive = true;
    void this.bot.launch();
    this.logger.log(`✅ Bot de Telegram iniciado [${envName}] en modo polling`);
  }

  onModuleDestroy(): void {
    if (!this.pollingActive) {
      return;
    }
    try {
      this.bot.stop('SIGTERM');
    } catch {
      // Ignore if bot was not running during shutdown.
    }
  }

  async handleWebhookUpdate(update: TelegramUpdate): Promise<void> {
    if (typeof update?.update_id === 'number') {
      if (this.processedUpdateIds.has(update.update_id)) {
        return;
      }
      this.rememberUpdateId(update.update_id);
    }

    try {
      await this.bot.handleUpdate(update);
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : 'Unknown webhook update error';
      this.logger.error(`Failed to handle webhook update: ${message}`);
    }
  }

  private rememberUpdateId(updateId: number): void {
    if (this.processedUpdateIds.size >= MAX_PROCESSED_UPDATES) {
      const first = this.processedUpdateIds.values().next();
      if (!first.done) {
        this.processedUpdateIds.delete(first.value);
      }
    }
    this.processedUpdateIds.add(updateId);
  }

  private registerCommands(): void {
    this.bot.start((ctx) => this.sendMainMenu(ctx));
    this.bot.command('menu', (ctx) => this.sendMainMenu(ctx));
    this.bot.command('cancel', async (ctx) => {
      const user = getAuthenticatedUser(ctx);
      if (!user) {
        return;
      }
      await this.conversationService.clearState(user.id);
      await ctx.reply(
        `Operación cancelada.\n\n${buildMainMenuText(user.name)}`,
        buildMainMenuKeyboard(),
      );
    });
  }

  private registerActions(): void {
    this.registerMenuAndCategoryActions();
    this.registerRecordActions();
    this.editHandler.registerActions(
      this.bot,
      (ctx) => this.requireCallbackUser(ctx),
      (ctx, text, extra) => this.safeEditOrReply(ctx, text, extra),
    );

    this.bot.action(CALLBACK_DATA.QUERY_MENU, async (ctx) => {
      const user = await this.requireCallbackUser(ctx);
      if (!user) {
        return;
      }
      await this.conversationService.clearState(user.id);
      await ctx.answerCbQuery();
      await this.safeEditOrReply(
        ctx,
        buildQueryMenuText(),
        buildQueryMenuKeyboard(),
      );
    });

    this.bot.action(/^q:quick:(today|yest|week|month|prev)$/, async (ctx) => {
      const user = await this.requireCallbackUser(ctx);
      if (!user) {
        return;
      }
      const preset = ctx.match[1] as
        | 'today'
        | 'yest'
        | 'week'
        | 'month'
        | 'prev';
      const nowUtc = new Date();
      const range =
        preset === 'today'
          ? getTodayLocalRange(nowUtc, user.timezone)
          : preset === 'yest'
            ? getYesterdayLocalRange(nowUtc, user.timezone)
            : preset === 'week'
              ? getCurrentWeekLocalRange(nowUtc, user.timezone)
              : preset === 'month'
                ? getCurrentMonthLocalRange(nowUtc, user.timezone)
                : getPreviousMonthLocalRange(nowUtc, user.timezone);

      const pageSize = 10;
      const rangeUtc = getLocalDateRangeUtc(
        range.startDate,
        range.endDate,
        user.timezone,
      );
      const summary = await this.recordsService.queryByRange({
        userId: user.id,
        startUtc: rangeUtc.startUtc,
        endExclusiveUtc: rangeUtc.endExclusiveUtc,
        recentLimit: pageSize,
        offset: 0,
      });

      await this.conversationService.setState({
        userId: user.id,
        pendingAction: 'viewing_query_results',
        pendingData: {
          queryStartDate: rangeUtc.startDate,
          queryEndDate: rangeUtc.endDate,
          listOffset: 0,
          lastListedRecordIds: summary.recentRecords.map((rec) => rec.id),
        },
      });

      const report = formatQueryReport({
        summary,
        range,
        timezone: user.timezone,
        offset: 0,
      });
      const keyboard =
        buildQueryPaginationKeyboard(
          0,
          summary.recentRecords.length,
          summary.totalCount,
          pageSize,
        ) ?? buildMainMenuKeyboard();

      await ctx.answerCbQuery();
      await this.safeEditOrReply(ctx, report, keyboard);
    });

    this.bot.action(/^rec:pick:(\d+)$/, async (ctx) => {
      const user = await this.requireCallbackUser(ctx);
      if (!user) {
        return;
      }
      const offset = Number(ctx.match[1]);
      const categories = await this.categoriesService.listActiveByUser(user.id);
      await this.conversationService.clearState(user.id);
      await ctx.answerCbQuery();
      await this.safeEditOrReply(
        ctx,
        '➕ <b>Registrar movimiento</b>\n\nElige la categoría <i>(o escríbeme/envíame una nota de voz con tu movimiento completo)</i>:',
        buildRecordCategoryStartPickerKeyboard(categories, offset),
      );
    });

    this.bot.action(/^q:pg:(\d+)$/, async (ctx) => {
      const user = await this.requireCallbackUser(ctx);
      if (!user) {
        return;
      }
      const offset = Number(ctx.match[1]);
      const active = await this.conversationService.getActiveState(user.id);
      const data = active.state?.pendingData;
      if (
        active.state?.pendingAction !== 'viewing_query_results' ||
        !data?.queryStartDate ||
        !data.queryEndDate
      ) {
        await ctx.answerCbQuery('Tu consulta expiró. Pregúntame de nuevo.');
        await this.safeEditOrReply(
          ctx,
          buildMainMenuText(user.name),
          buildMainMenuKeyboard(),
        );
        return;
      }

      const pageSize = 10;
      const rangeUtc = getLocalDateRangeUtc(
        data.queryStartDate,
        data.queryEndDate,
        user.timezone,
      );
      const summary = await this.recordsService.queryByRange({
        userId: user.id,
        startUtc: rangeUtc.startUtc,
        endExclusiveUtc: rangeUtc.endExclusiveUtc,
        type: data.categoryId ? undefined : data.type,
        categoryId: data.categoryId,
        recentLimit: pageSize,
        offset,
      });

      await this.conversationService.setState({
        userId: user.id,
        pendingAction: 'viewing_query_results',
        pendingData: {
          ...data,
          listOffset: offset,
          lastListedRecordIds: summary.recentRecords.map((rec) => rec.id),
        },
      });

      const report = formatQueryReport({
        summary,
        range: { startDate: rangeUtc.startDate, endDate: rangeUtc.endDate },
        timezone: user.timezone,
        type: data.type,
        categoryName: data.categoryName,
        offset,
      });

      const keyboard =
        buildQueryPaginationKeyboard(
          offset,
          summary.recentRecords.length,
          summary.totalCount,
          pageSize,
        ) ?? buildMainMenuKeyboard();

      await ctx.answerCbQuery();
      await this.safeEditOrReply(ctx, report, keyboard);
    });

    this.bot.action(CALLBACK_DATA.FLOW_CANCEL, async (ctx) => {
      const user = await this.requireCallbackUser(ctx);
      if (!user) {
        return;
      }
      const active = await this.conversationService.getActiveState(user.id);
      await this.conversationService.clearState(user.id);

      const cbText = active.expired
        ? 'Tu sesión anterior ya había expirado'
        : 'Cancelado';
      await ctx.answerCbQuery(cbText);
      await this.safeEditOrReply(
        ctx,
        buildMainMenuText(user.name),
        buildMainMenuKeyboard(),
      );
    });

    this.bot.on('callback_query', async (ctx) => {
      const user = await this.requireCallbackUser(ctx);
      if (!user) {
        return;
      }
      await ctx.answerCbQuery('Esta opción ya expiró. Te muestro el menú.');
      await ctx.reply(buildMainMenuText(user.name), buildMainMenuKeyboard());
    });
  }

  private registerMenuAndCategoryActions(): void {
    this.bot.action(CALLBACK_DATA.MENU_MAIN, async (ctx) => {
      const user = await this.requireCallbackUser(ctx);
      if (!user) {
        return;
      }
      await this.conversationService.clearState(user.id);
      await ctx.answerCbQuery();
      await this.safeEditOrReply(
        ctx,
        buildMainMenuText(user.name),
        buildMainMenuKeyboard(),
      );
    });

    this.bot.action(/^nav:type:(gasto|ingreso|ahorro):(\d+)$/, async (ctx) => {
      const user = await this.requireCallbackUser(ctx);
      if (!user) {
        return;
      }
      const type = ctx.match[1] as CategoryTypeValue;
      const offset = Number(ctx.match[2]);
      const nowUtc = new Date();
      const range = getCurrentMonthLocalRange(nowUtc, user.timezone);
      const rangeUtc = getLocalDateRangeUtc(
        range.startDate,
        range.endDate,
        user.timezone,
      );

      const [categories, summary] = await Promise.all([
        this.categoriesService.listByUserAndType(user.id, type),
        this.recordsService.queryByRange({
          userId: user.id,
          startUtc: rangeUtc.startUtc,
          endExclusiveUtc: rangeUtc.endExclusiveUtc,
          type,
          recentLimit: 1,
        }),
      ]);

      await this.conversationService.clearState(user.id);
      await ctx.answerCbQuery();
      await this.safeEditOrReply(
        ctx,
        formatTypeHubText(type, summary, range),
        buildTypeHubKeyboard(type, categories, offset),
      );
    });

    this.bot.action(/^nav:all:(gasto|ingreso|ahorro):(\d+)$/, async (ctx) => {
      const user = await this.requireCallbackUser(ctx);
      if (!user) {
        return;
      }
      const type = ctx.match[1] as CategoryTypeValue;
      const offset = Number(ctx.match[2]);
      const pageSize = 10;
      const nowUtc = new Date();
      const range = getCurrentMonthLocalRange(nowUtc, user.timezone);
      const rangeUtc = getLocalDateRangeUtc(
        range.startDate,
        range.endDate,
        user.timezone,
      );

      const summary = await this.recordsService.queryByRange({
        userId: user.id,
        startUtc: rangeUtc.startUtc,
        endExclusiveUtc: rangeUtc.endExclusiveUtc,
        type,
        recentLimit: pageSize,
        offset,
      });

      await this.conversationService.setState({
        userId: user.id,
        pendingAction: 'viewing_query_results',
        pendingData: {
          queryStartDate: rangeUtc.startDate,
          queryEndDate: rangeUtc.endDate,
          type,
          listOffset: offset,
          lastListedRecordIds: summary.recentRecords.map((rec) => rec.id),
        },
      });

      const report = formatQueryReport({
        summary,
        range,
        timezone: user.timezone,
        type,
        offset,
      });

      await ctx.answerCbQuery();
      await this.safeEditOrReply(
        ctx,
        report,
        buildTypeAllRecordsKeyboard(
          type,
          offset,
          summary.recentRecords.length,
          summary.totalCount,
          pageSize,
        ),
      );
    });

    this.bot.action(/^nav:cat:([0-9a-fA-F-]+):(\d+)$/, async (ctx) => {
      const user = await this.requireCallbackUser(ctx);
      if (!user) {
        return;
      }
      const categoryId = ctx.match[1];
      const offset = Number(ctx.match[2]);
      const category = await this.categoriesService.findActiveById(
        user.id,
        categoryId,
      );
      if (!category) {
        await ctx.answerCbQuery('Categoría no encontrada.');
        return;
      }

      const pageSize = 10;
      const nowUtc = new Date();
      const range = getCurrentMonthLocalRange(nowUtc, user.timezone);
      const rangeUtc = getLocalDateRangeUtc(
        range.startDate,
        range.endDate,
        user.timezone,
      );

      const summary = await this.recordsService.queryByRange({
        userId: user.id,
        startUtc: rangeUtc.startUtc,
        endExclusiveUtc: rangeUtc.endExclusiveUtc,
        categoryId: category.id,
        recentLimit: pageSize,
        offset,
      });

      await this.conversationService.setState({
        userId: user.id,
        pendingAction: 'viewing_query_results',
        pendingData: {
          queryStartDate: rangeUtc.startDate,
          queryEndDate: rangeUtc.endDate,
          type: category.type,
          categoryId: category.id,
          categoryName: category.name,
          listOffset: offset,
          lastListedRecordIds: summary.recentRecords.map((rec) => rec.id),
        },
      });

      await ctx.answerCbQuery();
      await this.safeEditOrReply(
        ctx,
        formatCategoryViewText(category, summary, range, user.timezone, offset),
        buildCategoryViewKeyboard(
          category,
          offset,
          summary.recentRecords.length,
          summary.totalCount,
          pageSize,
        ),
      );
    });

    this.bot.action(CALLBACK_DATA.CAT_LIST, async (ctx) => {
      const user = await this.requireCallbackUser(ctx);
      if (!user) {
        return;
      }
      await ctx.answerCbQuery();
      const grouped = await this.categoriesService.listGroupedByUser(user.id);
      await this.safeEditOrReply(
        ctx,
        formatGroupedCategories(grouped),
        buildCategoriesListKeyboard(),
      );
    });

    this.bot.action(CALLBACK_DATA.CAT_NEW, async (ctx) => {
      const user = await this.requireCallbackUser(ctx);
      if (!user) {
        return;
      }
      await ctx.answerCbQuery();
      await this.safeEditOrReply(
        ctx,
        '¿Qué tipo de categoría deseas crear?',
        buildCategoryTypeKeyboard(),
      );
    });

    this.bot.action(/^cat:type:(gasto|ingreso|ahorro)$/, async (ctx) => {
      const user = await this.requireCallbackUser(ctx);
      if (!user) {
        return;
      }
      const selectedType = ctx.match[1] as CategoryTypeValue;
      const active = await this.conversationService.getActiveState(user.id);
      const pendingCatName =
        active.state?.pendingAction === 'awaiting_category_type'
          ? active.state.pendingData?.suggestedCategoryName
          : undefined;

      if (pendingCatName) {
        await ctx.answerCbQuery();
        await this.handleCategoryNameInput(
          ctx,
          user,
          pendingCatName,
          selectedType,
        );
        return;
      }

      const promptMsg = `Perfecto. Escribe el nombre para tu nueva categoría de ${selectedType} (ej: Comida, Transporte):`;

      await this.conversationService.setState({
        userId: user.id,
        pendingAction: 'awaiting_category_name',
        pendingData: { type: selectedType },
        lastBotMsg: promptMsg,
      });

      await ctx.answerCbQuery();
      await this.safeEditOrReply(ctx, promptMsg, buildCancelKeyboard());
    });
  }

  private registerRecordActions(): void {
    this.bot.action(/^rec:new:(gasto|ingreso|ahorro)$/, async (ctx) => {
      const user = await this.requireCallbackUser(ctx);
      if (!user) {
        return;
      }
      const selectedType = ctx.match[1] as CategoryTypeValue;
      const promptMsg = `Cuéntame tu <b>${selectedType}</b> (ej: <code>15.50 en almuerzo hoy</code> o <code>25 mando PS5 en Navidad</code>):`;

      await this.conversationService.setState({
        userId: user.id,
        pendingAction: 'awaiting_record_input',
        pendingData: { type: selectedType },
        lastBotMsg: promptMsg,
      });

      await ctx.answerCbQuery();
      await this.safeEditOrReply(ctx, promptMsg, buildCancelKeyboard());
    });

    this.bot.action(/^rec:newc:([0-9a-fA-F-]+)$/, async (ctx) => {
      const user = await this.requireCallbackUser(ctx);
      if (!user) {
        return;
      }
      const categoryId = ctx.match[1];
      const category = await this.categoriesService.findActiveById(
        user.id,
        categoryId,
      );
      if (!category) {
        await ctx.answerCbQuery('Categoría no encontrada.');
        return;
      }

      const promptMsg = `➕ <b>Agregar movimiento en "${escapeHtml(category.name)}"</b>\n\nEscríbeme o envíame una nota de voz con el monto y descripción (ej: <code>5.50 en café</code>):`;

      await this.conversationService.setState({
        userId: user.id,
        pendingAction: 'awaiting_record_input',
        pendingData: {
          type: category.type,
          categoryId: category.id,
          categoryName: category.name,
        },
        lastBotMsg: promptMsg,
      });

      await ctx.answerCbQuery();
      await this.safeEditOrReply(ctx, promptMsg, buildCancelKeyboard());
    });

    this.bot.action(/^rec:type:(gasto|ingreso|ahorro)$/, async (ctx) => {
      const user = await this.requireCallbackUser(ctx);
      if (!user) {
        return;
      }
      const active = await this.conversationService.getActiveState(user.id);
      if (
        active.state?.pendingAction !== 'awaiting_record_type' ||
        !active.state.pendingData
      ) {
        await ctx.answerCbQuery('Tu sesión expiró. Intenta de nuevo.');
        await this.safeEditOrReply(
          ctx,
          buildMainMenuText(user.name),
          buildMainMenuKeyboard(),
        );
        return;
      }

      const selectedType = ctx.match[1] as CategoryTypeValue;
      await ctx.answerCbQuery();
      await this.advanceRecordDraft(
        ctx,
        user,
        { ...active.state.pendingData, type: selectedType },
        true,
      );
    });

    this.bot.action(CALLBACK_DATA.REC_CHANGE_CAT, async (ctx) => {
      const user = await this.requireCallbackUser(ctx);
      if (!user) {
        return;
      }
      const active = await this.conversationService.getActiveState(user.id);
      const draft = active.state?.pendingData;
      if (
        active.state?.pendingAction !== 'confirm_create_record' ||
        !draft?.type
      ) {
        await ctx.answerCbQuery('Tu sesión expiró. Intenta de nuevo.');
        await this.safeEditOrReply(
          ctx,
          buildMainMenuText(user.name),
          buildMainMenuKeyboard(),
        );
        return;
      }

      const categories = await this.categoriesService.listByUserAndType(
        user.id,
        draft.type,
      );
      await this.conversationService.setState({
        userId: user.id,
        pendingAction: 'awaiting_record_category',
        pendingData: draft,
      });
      await ctx.answerCbQuery();
      await this.safeEditOrReply(
        ctx,
        `Elige una categoría de ${draft.type}:`,
        buildRecordCategoryPickerKeyboard(categories),
      );
    });

    this.bot.action(/^rec:cat:([0-9a-fA-F-]+)$/, async (ctx) => {
      const user = await this.requireCallbackUser(ctx);
      if (!user) {
        return;
      }
      const active = await this.conversationService.getActiveState(user.id);
      const draft = active.state?.pendingData;
      if (
        active.state?.pendingAction !== 'awaiting_record_category' ||
        !draft
      ) {
        await ctx.answerCbQuery('Tu sesión expiró. Intenta de nuevo.');
        await this.safeEditOrReply(
          ctx,
          buildMainMenuText(user.name),
          buildMainMenuKeyboard(),
        );
        return;
      }

      const categoryId = ctx.match[1];
      const category = await this.categoriesService.findActiveById(
        user.id,
        categoryId,
      );
      if (!category) {
        await ctx.answerCbQuery('Categoría no encontrada.');
        return;
      }

      await ctx.answerCbQuery();
      await this.advanceRecordDraft(
        ctx,
        user,
        {
          ...draft,
          type: category.type,
          categoryId: category.id,
          categoryName: category.name,
          suggestedCategoryName: undefined,
        },
        true,
      );
    });

    this.bot.action(CALLBACK_DATA.REC_CAT_CREATE, async (ctx) => {
      const user = await this.requireCallbackUser(ctx);
      if (!user) {
        return;
      }
      const active = await this.conversationService.getActiveState(user.id);
      const draft = active.state?.pendingData;
      if (
        active.state?.pendingAction !== 'awaiting_record_category' ||
        !draft?.type ||
        !draft.suggestedCategoryName
      ) {
        await ctx.answerCbQuery('Tu sesión expiró. Intenta de nuevo.');
        await this.safeEditOrReply(
          ctx,
          buildMainMenuText(user.name),
          buildMainMenuKeyboard(),
        );
        return;
      }

      const created = await this.categoriesService.createForUser({
        userId: user.id,
        name: draft.suggestedCategoryName,
        type: draft.type,
      });

      if (!created.ok) {
        await ctx.answerCbQuery('No se pudo crear la categoría.');
        return;
      }

      await ctx.answerCbQuery(`Categoría "${created.category.name}" creada`);
      await this.advanceRecordDraft(
        ctx,
        user,
        {
          ...draft,
          categoryId: created.category.id,
          categoryName: created.category.name,
          suggestedCategoryName: undefined,
        },
        true,
      );
    });

    this.bot.action(CALLBACK_DATA.REC_CONFIRM, async (ctx) => {
      const user = await this.requireCallbackUser(ctx);
      if (!user) {
        return;
      }
      const active = await this.conversationService.getActiveState(user.id);
      const draft = active.state?.pendingData;
      if (
        active.state?.pendingAction !== 'confirm_create_record' ||
        !draft?.categoryId ||
        draft.amount === undefined ||
        !draft.description
      ) {
        await this.conversationService.clearState(user.id);
        await ctx.answerCbQuery('Tu sesión expiró. Intenta de nuevo.');
        await this.safeEditOrReply(
          ctx,
          buildMainMenuText(user.name),
          buildMainMenuKeyboard(),
        );
        return;
      }

      const occurredAt = draft.occurredAtIso
        ? new Date(draft.occurredAtIso)
        : new Date();

      const saved = await this.recordsService.createForUser({
        userId: user.id,
        categoryId: draft.categoryId,
        amount: draft.amount,
        description: draft.description,
        occurredAt,
      });

      await this.conversationService.clearState(user.id);

      if (!saved.ok) {
        await ctx.answerCbQuery('Datos inválidos');
        await this.safeEditOrReply(
          ctx,
          'No pude guardar ese movimiento. Revisa el monto o la descripción e intenta de nuevo.',
          buildMainMenuKeyboard(),
        );
        return;
      }

      await ctx.answerCbQuery('¡Movimiento guardado!');
      await this.safeEditOrReply(
        ctx,
        `✅ Guardado: $${saved.record.amount} · ${saved.record.description} (${draft.categoryName ?? 'Categoría'})\n\n¿Qué deseas hacer ahora?`,
        buildMainMenuKeyboard(),
      );
    });
  }

  private registerMessageHandlers(): void {
    this.bot.on('text', async (ctx) => {
      const user = getAuthenticatedUser(ctx);
      if (!user) {
        return;
      }
      await this.processTextInput(ctx, user, ctx.message.text.trim());
    });

    this.bot.on('voice', async (ctx) => {
      const user = getAuthenticatedUser(ctx);
      if (!user) {
        return;
      }

      const voice = ctx.message.voice;
      if (voice.duration > MAX_VOICE_DURATION_SECONDS) {
        await ctx.reply(
          `La nota de voz supera el límite de ${MAX_VOICE_DURATION_SECONDS} segundos. Por favor, envíame un audio más corto o escríbelo por texto.`,
        );
        return;
      }

      await this.handleVoiceInput(
        ctx,
        user,
        voice.file_id,
        voice.mime_type ?? 'audio/ogg',
      );
    });

    this.bot.on('message', async (ctx) => {
      const user = getAuthenticatedUser(ctx);
      if (!user) {
        return;
      }

      const active = await this.conversationService.getActiveState(user.id);
      if (active.state?.pendingAction === 'awaiting_category_name') {
        await ctx.reply(
          'Por favor, envíame un nombre válido en texto (máx. 100 caracteres):',
          buildCancelKeyboard(),
        );
        return;
      }

      await ctx.reply(
        'Por ahora solo proceso mensajes de texto, notas de voz o botones del menú 👇',
        buildMainMenuKeyboard(),
      );
    });
  }

  private async processTextInput(
    ctx: BotContext,
    user: AuthenticatedUser,
    rawText: string,
  ): Promise<void> {
    const active = await this.conversationService.getActiveState(user.id);

    if (active.state && rawText.startsWith('/')) {
      await this.conversationService.clearState(user.id);
      await ctx.reply(buildMainMenuText(user.name), buildMainMenuKeyboard());
      return;
    }

    if (active.state?.pendingAction === 'awaiting_category_name') {
      if (looksLikeCommandSentence(rawText)) {
        await this.conversationService.clearState(user.id);
      } else {
        const categoryType = active.state.pendingData?.type;
        if (!categoryType) {
          await this.sendMainMenu(ctx);
          return;
        }
        await this.handleCategoryNameInput(ctx, user, rawText, categoryType);
        return;
      }
    }

    if (active.state?.pendingAction === 'awaiting_category_type') {
      await this.handlePendingCategoryTypeInput(
        ctx,
        user,
        rawText,
        active.state.pendingData?.suggestedCategoryName,
      );
      return;
    }

    if (active.state?.pendingAction === 'awaiting_record_input') {
      const forcedType = active.state.pendingData?.type;
      const forcedCategory =
        active.state.pendingData?.categoryId &&
        active.state.pendingData?.categoryName
          ? {
              id: active.state.pendingData.categoryId,
              name: active.state.pendingData.categoryName,
            }
          : undefined;
      await this.handleRecordTextExtraction(
        ctx,
        user,
        rawText,
        forcedType,
        undefined,
        forcedCategory,
      );
      return;
    }

    if (active.state?.pendingAction === 'awaiting_record_amount') {
      await this.handleMissingAmountInput(
        ctx,
        user,
        rawText,
        active.state.pendingData ?? {},
      );
      return;
    }

    if (active.state?.pendingAction === 'awaiting_record_type') {
      await this.handlePendingRecordTypeInput(
        ctx,
        user,
        rawText,
        active.state.pendingData ?? {},
      );
      return;
    }

    if (active.state?.pendingAction === 'awaiting_record_category') {
      await this.handlePendingRecordCategoryInput(
        ctx,
        user,
        rawText,
        active.state.pendingData ?? {},
      );
      return;
    }

    if (active.state) {
      const handledByEdit = await this.editHandler.handlePendingEditText(
        ctx,
        user,
        rawText,
        active.state,
      );
      if (handledByEdit) {
        return;
      }
    }

    if (this.isShortGreeting(rawText)) {
      await ctx.reply(buildMainMenuText(user.name), buildMainMenuKeyboard());
      return;
    }

    const lastListedRecordIds = active.state?.pendingData?.lastListedRecordIds;
    await this.handleRecordTextExtraction(
      ctx,
      user,
      rawText,
      undefined,
      lastListedRecordIds,
    );
  }

  private async handleVoiceInput(
    ctx: BotContext,
    user: AuthenticatedUser,
    fileId: string,
    mimeType: string,
  ): Promise<void> {
    try {
      await ctx.sendChatAction('typing');
    } catch {
      // Ignore transient typing indicator failures.
    }

    let audioBuffer: Buffer;
    try {
      const fileLink = await ctx.telegram.getFileLink(fileId);
      const response = await fetch(fileLink.href);
      if (!response.ok) {
        throw new Error(`Telegram download HTTP ${response.status}`);
      }
      audioBuffer = Buffer.from(await response.arrayBuffer());
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : 'Unknown download error';
      this.logger.warn(`Failed to download Telegram voice: ${message}`);
      await ctx.reply(
        'No pude descargar tu nota de voz. Intenta enviarla de nuevo o escríbelo por texto.',
      );
      return;
    }

    const transcription = await this.aiService.transcribeAudio({
      audioBuffer,
      filename: 'voice.ogg',
      mimeType,
      language: 'es',
    });

    if (!transcription.ok) {
      const replyText =
        transcription.reason === 'empty_transcription'
          ? 'No logré escuchar texto claro en tu nota de voz. Intenta grabarla de nuevo o escríbelo por texto.'
          : 'Tuve un problema temporal para transcribir tu audio. Intenta de nuevo en unos segundos o escríbelo por texto.';
      await ctx.reply(replyText);
      return;
    }

    await this.processTextInput(ctx, user, transcription.text);
  }

  private async handleRecordTextExtraction(
    ctx: BotContext,
    user: AuthenticatedUser,
    rawText: string,
    forcedType?: CategoryTypeValue,
    lastListedRecordIds?: string[],
    forcedCategory?: { id: string; name: string },
  ): Promise<void> {
    const categories = await this.categoriesService.listActiveByUser(user.id);
    const nowUtc = new Date();

    const extraction = await this.aiService.extractRecord({
      text: rawText,
      categories,
      userTimezone: user.timezone,
      nowUtc,
      forcedType,
    });

    if (!extraction.ok) {
      await ctx.reply(
        'Tuve un problema temporal con la IA para leer ese mensaje. Intenta de nuevo en unos segundos o usa el menú 👇',
        buildMainMenuKeyboard(),
      );
      return;
    }

    if (extraction.data.intent === 'unknown' && !forcedType) {
      await ctx.reply(
        `¡Hola, ${user.name}! Cuéntame un gasto, ingreso, ahorro o pregúntame por tus movimientos (ej: "gastos de esta semana"), o usa el menú 👇`,
        buildMainMenuKeyboard(),
      );
      return;
    }

    if (extraction.data.intent === 'list_categories' && !forcedType) {
      const grouped = await this.categoriesService.listGroupedByUser(user.id);
      await ctx.reply(
        formatGroupedCategories(grouped),
        buildCategoriesListKeyboard(),
      );
      return;
    }

    if (extraction.data.intent === 'create_category' && !forcedType) {
      await this.handleCreateCategoryIntent(ctx, user, extraction.data);
      return;
    }

    if (extraction.data.intent === 'query_records' && !forcedType) {
      await this.handleQueryRecordsIntent(
        ctx,
        user,
        extraction.data,
        categories,
        nowUtc,
      );
      return;
    }

    if (extraction.data.intent === 'compare_records' && !forcedType) {
      await this.handleCompareRecordsIntent(
        ctx,
        user,
        extraction.data,
        categories,
        nowUtc,
      );
      return;
    }

    if (extraction.data.intent === 'edit_record' && !forcedType) {
      await this.editHandler.handleEditRecordIntent(
        ctx,
        user,
        extraction.data,
        categories,
        nowUtc,
        lastListedRecordIds,
      );
      return;
    }

    if (extraction.data.intent === 'edit_category' && !forcedType) {
      await this.editHandler.handleEditCategoryIntent(
        ctx,
        user,
        extraction.data,
        categories,
      );
      return;
    }

    const occurredAt = parseLocalDateToUtc(
      extraction.data.occurredAtDate,
      user.timezone,
      nowUtc,
      extraction.data.occurredAtTime,
    );

    const draft: RecordDraftPendingData = {
      type: forcedType ?? extraction.data.type ?? undefined,
      amount: extraction.data.amount ?? undefined,
      description: capitalizeFirstLetter(
        extraction.data.description ?? rawText.slice(0, 120),
      ),
      categoryId: forcedCategory?.id,
      categoryName: forcedCategory?.name,
      suggestedCategoryName: forcedCategory
        ? undefined
        : (extraction.data.categoryName ?? undefined),
      occurredAtIso: occurredAt.toISOString(),
    };

    await this.advanceRecordDraft(ctx, user, draft, false, true);
  }

  private async handleCreateCategoryIntent(
    ctx: BotContext,
    user: AuthenticatedUser,
    payload: ExtractedRecordPayload,
  ): Promise<void> {
    const name = payload.categoryName?.trim();
    const type = payload.type;

    if (!name) {
      await ctx.reply(
        '¿Qué tipo de categoría deseas crear?',
        buildCategoryTypeKeyboard(),
      );
      return;
    }

    if (!type) {
      await this.conversationService.setState({
        userId: user.id,
        pendingAction: 'awaiting_category_type',
        pendingData: { suggestedCategoryName: name },
      });
      await ctx.reply(
        `¿De qué tipo quieres crear la categoría "${name}"?`,
        buildCategoryTypeKeyboard(),
      );
      return;
    }

    await this.handleCategoryNameInput(ctx, user, name, type);
  }

  private async handlePendingCategoryTypeInput(
    ctx: BotContext,
    user: AuthenticatedUser,
    rawText: string,
    suggestedName?: string,
  ): Promise<void> {
    if (!suggestedName) {
      await this.sendMainMenu(ctx);
      return;
    }

    const detectedType = this.detectCategoryTypeFromText(rawText);
    if (!detectedType) {
      await ctx.reply(
        `Dime o elige si "${suggestedName}" es de tipo gasto, ingreso o ahorro:`,
        buildCategoryTypeKeyboard(),
      );
      return;
    }

    await this.handleCategoryNameInput(ctx, user, suggestedName, detectedType);
  }

  private detectCategoryTypeFromText(
    rawText: string,
  ): CategoryTypeValue | null {
    const normalized = rawText.trim().toLowerCase();
    if (
      /\b(gasto|gastos|gast[eé]|compra|compr[eé]|pago|pagu[eé])\b/.test(
        normalized,
      )
    ) {
      return 'gasto';
    }
    if (
      /\b(ingreso|ingresos|gan[eé]|sueldo|cobr[eé]|dep[oó]sito)\b/.test(
        normalized,
      )
    ) {
      return 'ingreso';
    }
    if (/\b(ahorro|ahorros|ahorr[eé])\b/.test(normalized)) {
      return 'ahorro';
    }
    return null;
  }

  private async handleQueryRecordsIntent(
    ctx: BotContext,
    user: AuthenticatedUser,
    payload: ExtractedRecordPayload,
    categories: CategoryItem[],
    nowUtc: Date,
  ): Promise<void> {
    const filter = this.resolveQueryCategoryFilter(
      payload.categoryName,
      payload.type ?? undefined,
      categories,
    );

    if (filter.notFoundName) {
      const available = categories
        .map((c) => `• ${c.name} (${c.type})`)
        .join('\n');
      await ctx.reply(
        `No encontré la categoría "${filter.notFoundName}".\n\nTus categorías activas son:\n${available}`,
        buildMainMenuKeyboard(),
      );
      return;
    }

    const defaultRange = getCurrentMonthLocalRange(nowUtc, user.timezone);
    const startStr = isIsoDateString(payload.startDate)
      ? payload.startDate!
      : defaultRange.startDate;
    const endStr = isIsoDateString(payload.endDate)
      ? payload.endDate!
      : isIsoDateString(payload.startDate)
        ? payload.startDate!
        : defaultRange.endDate;

    const pageSize = 10;
    const rangeUtc = getLocalDateRangeUtc(startStr, endStr, user.timezone);
    const summary = await this.recordsService.queryByRange({
      userId: user.id,
      startUtc: rangeUtc.startUtc,
      endExclusiveUtc: rangeUtc.endExclusiveUtc,
      type: filter.category ? undefined : (payload.type ?? undefined),
      categoryId: filter.category?.id,
      recentLimit: pageSize,
      offset: 0,
    });

    const report = formatQueryReport({
      summary,
      range: { startDate: rangeUtc.startDate, endDate: rangeUtc.endDate },
      timezone: user.timezone,
      type: payload.type ?? undefined,
      categoryName: filter.category?.name,
      offset: 0,
    });

    if (summary.recentRecords.length > 0) {
      await this.conversationService.setState({
        userId: user.id,
        pendingAction: 'viewing_query_results',
        pendingData: {
          queryStartDate: rangeUtc.startDate,
          queryEndDate: rangeUtc.endDate,
          type: payload.type ?? undefined,
          categoryId: filter.category?.id,
          categoryName: filter.category?.name,
          listOffset: 0,
          lastListedRecordIds: summary.recentRecords.map((rec) => rec.id),
        },
      });
    }

    const keyboard =
      buildQueryPaginationKeyboard(
        0,
        summary.recentRecords.length,
        summary.totalCount,
        pageSize,
      ) ?? buildMainMenuKeyboard();

    await ctx.reply(report, keyboard);
  }

  private async handleCompareRecordsIntent(
    ctx: BotContext,
    user: AuthenticatedUser,
    payload: ExtractedRecordPayload,
    categories: CategoryItem[],
    nowUtc: Date,
  ): Promise<void> {
    const filter = this.resolveQueryCategoryFilter(
      payload.categoryName,
      payload.type ?? undefined,
      categories,
    );

    if (filter.notFoundName) {
      const available = categories
        .map((c) => `• ${c.name} (${c.type})`)
        .join('\n');
      await ctx.reply(
        `No encontré la categoría "${filter.notFoundName}".\n\nTus categorías activas son:\n${available}`,
        buildMainMenuKeyboard(),
      );
      return;
    }

    const defaultCurrent = getCurrentMonthLocalRange(nowUtc, user.timezone);
    const defaultPrevious = getPreviousMonthLocalRange(nowUtc, user.timezone);

    const currStart = isIsoDateString(payload.startDate)
      ? payload.startDate!
      : defaultCurrent.startDate;
    const currEnd = isIsoDateString(payload.endDate)
      ? payload.endDate!
      : isIsoDateString(payload.startDate)
        ? payload.startDate!
        : defaultCurrent.endDate;

    const prevStart = isIsoDateString(payload.compareStartDate)
      ? payload.compareStartDate!
      : defaultPrevious.startDate;
    const prevEnd = isIsoDateString(payload.compareEndDate)
      ? payload.compareEndDate!
      : isIsoDateString(payload.compareStartDate)
        ? payload.compareStartDate!
        : defaultPrevious.endDate;

    const prevRangeUtc = getLocalDateRangeUtc(
      prevStart,
      prevEnd,
      user.timezone,
    );
    const currRangeUtc = getLocalDateRangeUtc(
      currStart,
      currEnd,
      user.timezone,
    );

    const comparison = await this.recordsService.compareRanges(
      {
        userId: user.id,
        startUtc: prevRangeUtc.startUtc,
        endExclusiveUtc: prevRangeUtc.endExclusiveUtc,
        type: filter.category ? undefined : (payload.type ?? undefined),
        categoryId: filter.category?.id,
      },
      {
        userId: user.id,
        startUtc: currRangeUtc.startUtc,
        endExclusiveUtc: currRangeUtc.endExclusiveUtc,
        type: filter.category ? undefined : (payload.type ?? undefined),
        categoryId: filter.category?.id,
      },
    );

    const report = formatComparisonReport({
      comparison,
      previousRange: {
        startDate: prevRangeUtc.startDate,
        endDate: prevRangeUtc.endDate,
      },
      currentRange: {
        startDate: currRangeUtc.startDate,
        endDate: currRangeUtc.endDate,
      },
      type: payload.type ?? undefined,
      categoryName: filter.category?.name,
    });

    await ctx.reply(report, buildMainMenuKeyboard());
  }

  private resolveQueryCategoryFilter(
    categoryName: string | null,
    type: CategoryTypeValue | undefined,
    categories: CategoryItem[],
  ): { category?: CategoryItem; notFoundName?: string } {
    if (!categoryName) {
      return {};
    }

    const typedCategories = type
      ? categories.filter((cat) => cat.type === type)
      : categories;
    const matched = matchCategoryByName(typedCategories, categoryName);
    if (matched) {
      return { category: matched };
    }

    const fallbackAnyType = matchCategoryByName(categories, categoryName);
    if (fallbackAnyType) {
      return { category: fallbackAnyType };
    }

    return { notFoundName: categoryName.trim() };
  }

  private async handleMissingAmountInput(
    ctx: BotContext,
    user: AuthenticatedUser,
    rawText: string,
    draft: RecordDraftPendingData,
  ): Promise<void> {
    let amount = parsePositiveAmount(rawText);

    // Fall back to a single AI extraction for spoken word numbers (e.g. "cinco dólares con cincuenta").
    if (amount === null) {
      const extraction = await this.aiService.extractRecord({
        text: rawText,
        categories: [],
        userTimezone: user.timezone,
        nowUtc: new Date(),
        forcedType: draft.type ?? 'gasto',
      });
      if (
        extraction.ok &&
        extraction.data.amount &&
        extraction.data.amount > 0
      ) {
        amount = extraction.data.amount;
      }
    }

    if (amount === null) {
      await ctx.reply(
        'No logré entender el monto. Dime o escríbeme un valor mayor a 0 (ej: 15, 0.25 o "25 centavos"):',
        buildCancelKeyboard(),
      );
      return;
    }

    await this.advanceRecordDraft(ctx, user, { ...draft, amount }, false, true);
  }

  private async handlePendingRecordTypeInput(
    ctx: BotContext,
    user: AuthenticatedUser,
    rawText: string,
    draft: RecordDraftPendingData,
  ): Promise<void> {
    const normalized = rawText.trim().toLowerCase();
    let detectedType: CategoryTypeValue | null = null;

    if (
      /\b(gasto|gast[eé]|compra|compr[eé]|pago|pagu[eé])\b/.test(normalized)
    ) {
      detectedType = 'gasto';
    } else if (
      /\b(ingreso|gan[eé]|sueldo|cobr[eé]|dep[oó]sito)\b/.test(normalized)
    ) {
      detectedType = 'ingreso';
    } else if (/\b(ahorro|ahorr[eé])\b/.test(normalized)) {
      detectedType = 'ahorro';
    }

    if (!detectedType) {
      await ctx.reply(
        'Dime o elige si es un gasto, ingreso o ahorro:',
        buildRecordTypeKeyboard(),
      );
      return;
    }

    await this.advanceRecordDraft(
      ctx,
      user,
      { ...draft, type: detectedType },
      false,
      true,
    );
  }

  private async handlePendingRecordCategoryInput(
    ctx: BotContext,
    user: AuthenticatedUser,
    rawText: string,
    draft: RecordDraftPendingData,
  ): Promise<void> {
    const cleanedName = rawText
      .trim()
      .replace(/[.!?]+$/g, '')
      .replace(/^(?:en\s+)?(?:la\s+)?(?:categor[ií]a\s+)?/i, '')
      .trim();

    if (!cleanedName) {
      await this.advanceRecordDraft(ctx, user, draft, false, true);
      return;
    }

    const type = draft.type ?? 'gasto';
    const typeCategories = await this.categoriesService.listByUserAndType(
      user.id,
      type,
    );
    const matched = matchCategoryByName(typeCategories, cleanedName);

    if (matched) {
      await this.advanceRecordDraft(
        ctx,
        user,
        {
          ...draft,
          categoryId: matched.id,
          categoryName: matched.name,
          suggestedCategoryName: undefined,
        },
        false,
        true,
      );
      return;
    }

    await this.advanceRecordDraft(
      ctx,
      user,
      { ...draft, suggestedCategoryName: cleanedName },
      false,
      true,
    );
  }

  private async advanceRecordDraft(
    ctx: BotContext,
    user: AuthenticatedUser,
    draft: RecordDraftPendingData,
    editMessage: boolean,
    autoSaveIfComplete = false,
  ): Promise<void> {
    if (!draft.type) {
      await this.conversationService.setState({
        userId: user.id,
        pendingAction: 'awaiting_record_type',
        pendingData: draft,
      });
      await this.sendOrEdit(
        ctx,
        '¿Este movimiento es un gasto, ingreso o ahorro?',
        buildRecordTypeKeyboard(),
        editMessage,
      );
      return;
    }

    if (draft.amount === undefined || draft.amount <= 0) {
      await this.conversationService.setState({
        userId: user.id,
        pendingAction: 'awaiting_record_amount',
        pendingData: draft,
      });
      await this.sendOrEdit(
        ctx,
        '¿Cuánto fue el monto? (ej: 15.50, 0.25 o "25 centavos")',
        buildCancelKeyboard(),
        editMessage,
      );
      return;
    }

    const resolved = await this.resolveDraftCategory(user.id, draft);
    if (!resolved.categoryId) {
      await this.conversationService.setState({
        userId: user.id,
        pendingAction: 'awaiting_record_category',
        pendingData: resolved.updatedDraft,
      });
      const prompt = resolved.updatedDraft.suggestedCategoryName
        ? `No encontré la categoría "${resolved.updatedDraft.suggestedCategoryName}" en ${draft.type}. Elige una de tus categorías o créala:`
        : `¿En qué categoría de ${draft.type} lo guardo?`;

      await this.sendOrEdit(
        ctx,
        prompt,
        buildRecordCategoryPickerKeyboard(
          resolved.typeCategories,
          resolved.updatedDraft.suggestedCategoryName,
        ),
        editMessage,
      );
      return;
    }

    if (autoSaveIfComplete && resolved.updatedDraft.description) {
      await this.saveDraftDirectly(
        ctx,
        user,
        resolved.updatedDraft,
        editMessage,
      );
      return;
    }

    await this.conversationService.setState({
      userId: user.id,
      pendingAction: 'confirm_create_record',
      pendingData: resolved.updatedDraft,
    });
    await this.sendOrEdit(
      ctx,
      formatRecordDraftCard(resolved.updatedDraft, user.timezone),
      buildRecordConfirmKeyboard(),
      editMessage,
    );
  }

  private async saveDraftDirectly(
    ctx: BotContext,
    user: AuthenticatedUser,
    draft: RecordDraftPendingData,
    editMessage: boolean,
  ): Promise<void> {
    if (!draft.categoryId || draft.amount === undefined || !draft.description) {
      return;
    }

    const occurredAt = draft.occurredAtIso
      ? new Date(draft.occurredAtIso)
      : new Date();

    const saved = await this.recordsService.createForUser({
      userId: user.id,
      categoryId: draft.categoryId,
      amount: draft.amount,
      description: draft.description,
      occurredAt,
    });

    await this.conversationService.clearState(user.id);

    if (!saved.ok) {
      await this.sendOrEdit(
        ctx,
        'No pude guardar ese movimiento. Revisa el monto o la descripción e intenta de nuevo.',
        buildMainMenuKeyboard(),
        editMessage,
      );
      return;
    }

    const summary = formatSavedRecordSummary(
      draft,
      saved.record.amount,
      saved.record.description,
      saved.record.occurredAt,
      user.timezone,
    );

    await this.sendOrEdit(
      ctx,
      `${summary}\n\n¿Qué deseas hacer ahora?`,
      buildMainMenuKeyboard(),
      editMessage,
    );
  }

  private async resolveDraftCategory(
    userId: string,
    draft: RecordDraftPendingData,
  ): Promise<{
    categoryId?: string;
    updatedDraft: RecordDraftPendingData;
    typeCategories: CategoryItem[];
  }> {
    const type = draft.type ?? 'gasto';
    const typeCategories = await this.categoriesService.listByUserAndType(
      userId,
      type,
    );

    if (draft.categoryId) {
      return {
        categoryId: draft.categoryId,
        updatedDraft: draft,
        typeCategories,
      };
    }

    const suggested = draft.suggestedCategoryName?.trim();
    if (suggested) {
      const matched = matchCategoryByName(typeCategories, suggested);
      if (matched) {
        return {
          categoryId: matched.id,
          updatedDraft: {
            ...draft,
            categoryId: matched.id,
            categoryName: matched.name,
            suggestedCategoryName: undefined,
          },
          typeCategories,
        };
      }
    }

    return { updatedDraft: draft, typeCategories };
  }

  private async handleCategoryNameInput(
    ctx: BotContext,
    user: AuthenticatedUser,
    rawText: string,
    categoryType: CategoryTypeValue,
  ): Promise<void> {
    const cleanedName = rawText
      .trim()
      .replace(/[.!?]+$/g, '')
      .trim();
    const result = await this.categoriesService.createForUser({
      userId: user.id,
      name: cleanedName,
      type: categoryType,
    });

    if (!result.ok) {
      if (result.reason === 'invalid_name') {
        await ctx.reply(
          'Por favor, envíame un nombre válido en texto (máx. 100 caracteres):',
          buildCancelKeyboard(),
        );
        return;
      }

      if (result.reason === 'name_too_long') {
        await ctx.reply(
          'El nombre es demasiado largo (máximo 100 caracteres). Escribe un nombre más corto:',
          buildCancelKeyboard(),
        );
        return;
      }

      await ctx.reply(
        `Ya tienes una categoría llamada "${rawText}". Escribe otro nombre:`,
        buildCancelKeyboard(),
      );
      return;
    }

    await this.conversationService.clearState(user.id);
    await ctx.reply(
      `✅ Categoría "${result.category.name}" (${result.category.type}) creada correctamente.\n\n¿Qué deseas hacer ahora?`,
      buildMainMenuKeyboard(),
    );
  }

  private async sendMainMenu(ctx: BotContext): Promise<void> {
    const user = getAuthenticatedUser(ctx);
    if (!user) {
      return;
    }
    await this.conversationService.clearState(user.id);
    await ctx.reply(buildMainMenuText(user.name), buildMainMenuKeyboard());
  }

  private async requireCallbackUser(
    ctx: BotContext,
  ): Promise<AuthenticatedUser | null> {
    const user = getAuthenticatedUser(ctx);
    if (!user) {
      await ctx.answerCbQuery();
      return null;
    }
    return user;
  }

  private async sendOrEdit(
    ctx: BotContext,
    text: string,
    extra: InlineKeyboardReplyExtra,
    editMessage: boolean,
  ): Promise<void> {
    if (editMessage) {
      await this.safeEditOrReply(ctx, text, extra);
      return;
    }
    await ctx.reply(text, extra);
  }

  private async safeEditOrReply(
    ctx: BotContext,
    text: string,
    extra: InlineKeyboardReplyExtra,
  ): Promise<void> {
    try {
      await ctx.editMessageText(text, extra);
    } catch {
      await ctx.reply(text, extra);
    }
  }

  private isShortGreeting(text: string): boolean {
    const normalized = text
      .toLowerCase()
      .replace(/[!?.¡¿,]+$/g, '')
      .trim();
    return SHORT_GREETINGS.has(normalized);
  }
}

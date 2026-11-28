import { Injectable, Logger } from '@nestjs/common';
import { CategoryItem } from '../categories/categories.types';
import {
  formatUtcTimeForUser,
  getLocalDateString,
  getLocalWeekdayName,
  getRecentWeekdaysReference,
} from '../common/datetime.util';
import { GeminiProvider } from './gemini.provider';
import { GroqProvider } from './groq.provider';
import { extractedRecordSchema } from './ai.schema';
import {
  AiExtractionProvider,
  ExtractedRecordPayload,
  ExtractRecordInput,
  ExtractRecordResult,
  TranscribeAudioInput,
  TranscribeAudioResult,
} from './ai.types';

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);

  constructor(
    private readonly groqProvider: GroqProvider,
    private readonly geminiProvider: GeminiProvider,
  ) {}

  async extractRecord(input: ExtractRecordInput): Promise<ExtractRecordResult> {
    const systemPrompt = this.buildSystemPrompt(input);
    const providers: AiExtractionProvider[] = [
      this.groqProvider,
      this.geminiProvider,
    ];

    for (const provider of providers) {
      try {
        const rawJson = await provider.extractJson(systemPrompt, input.text);
        const parsed = this.parseAndValidate(rawJson, input.forcedType);
        return { ok: true, data: parsed, provider: provider.name };
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : 'Unknown provider error';
        this.logger.warn(`AI provider "${provider.name}" failed: ${message}`);
      }
    }

    return { ok: false, reason: 'ai_unavailable' };
  }

  async transcribeAudio(
    input: TranscribeAudioInput,
  ): Promise<TranscribeAudioResult> {
    try {
      const rawText = await this.groqProvider.transcribeAudio(input);
      const trimmed = rawText.trim();
      if (!trimmed) {
        return { ok: false, reason: 'empty_transcription' };
      }
      return { ok: true, text: trimmed };
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : 'Unknown STT error';
      this.logger.warn(`Groq Whisper transcription failed: ${message}`);
      return { ok: false, reason: 'stt_unavailable' };
    }
  }

  private parseAndValidate(
    rawJson: string,
    forcedType?: ExtractRecordInput['forcedType'],
  ): ExtractedRecordPayload {
    const decoded: unknown = JSON.parse(rawJson);
    const validated = extractedRecordSchema.parse(decoded);

    if (forcedType) {
      return {
        ...validated,
        intent: 'create_record',
        type: forcedType,
      };
    }

    return validated;
  }

  private buildSystemPrompt(input: ExtractRecordInput): string {
    const localToday = getLocalDateString(input.nowUtc, input.userTimezone);
    const localTime = formatUtcTimeForUser(input.nowUtc, input.userTimezone);
    const localWeekday = getLocalWeekdayName(input.nowUtc, input.userTimezone);
    const recentWeekdays = getRecentWeekdaysReference(
      input.nowUtc,
      input.userTimezone,
    );
    const categoryList = this.formatCategoryList(input.categories);
    const intentRule = input.forcedType
      ? `The user already selected type="${input.forcedType}". Always set intent="create_record" and type="${input.forcedType}".`
      : [
          'Classify intent into:',
          '- "create_record": user wants to record a new expense, income, or saving.',
          '- "query_records": user asks to view, list, or sum their movements for a date or date range.',
          '- "compare_records": user asks to compare movements between two periods or two dates.',
          '- "list_categories": user asks to list, show, or remind them of their categories.',
          '- "create_category": user wants to create or add a new category (put the requested name in categoryName and type if mentioned).',
          '- "edit_record": user wants to edit, update, move, change date/time/amount/description/category of an existing movement, or delete a movement.',
          '- "edit_category": user wants to rename a category or change its type.',
          '- "unknown": unrelated chat or greeting.',
        ].join('\n');

    return [
      'You extract personal finance intents and dates from Spanish text into strict JSON.',
      `User local now: ${localWeekday} ${localToday} ${localTime} (timezone: ${input.userTimezone}).`,
      `Recent past weekdays: ${recentWeekdays}.`,
      intentRule,
      `User existing categories: ${categoryList}`,
      'Return ONLY a JSON object with keys: intent, type, amount, description, categoryName, occurredAtDate, occurredAtTime, startDate, endDate, compareStartDate, compareEndDate, searchQuery, recordIndex, newName, newAmount, newDescription, newCategoryName, newDate, newTime.',
      'Rules:',
      '- type: set "gasto" whenever user mentions gastos/gasté/compras, "ingreso" for ingresos/gané/sueldo, "ahorro" for ahorros/ahorré. For edit_category, put the NEW desired type here if mentioned. Use null otherwise.',
      '- amount: for create_record, positive decimal number in dollars (e.g. "25 centavos" -> 0.25, "50 ctvs" -> 0.5, "1,25" -> 1.25), otherwise null. Ignore street or date numbers.',
      '- description: for create_record, short clean summary, otherwise null.',
      '- categoryName: for create_record/query_records/compare_records/create_category/edit_category, the target category name (existing or requested). If it clearly matches one of the user existing categories (ignoring minor plural/accent differences like "Gastos hormigas" -> "Gastos hormiga"), return the exact existing category name. Otherwise null.',
      '- occurredAtDate: for create_record, "YYYY-MM-DD" in user local date only if user mentions a date (e.g. "ayer", "28 de noviembre de 2026"), otherwise null.',
      '- occurredAtTime: for create_record, "HH:mm" in 24h user local time ONLY if user mentions a specific or relative time (e.g. "1:21 de la tarde" -> "13:21", "8 am" -> "08:00", "hace 2 horas" -> subtract 2h from User local now), otherwise null.',
      '- Date resolution rule: weekdays without year (e.g. "el jueves" when today is Friday) ALWAYS refer to the most recent PAST occurrence, NEVER the future. Weeks run Monday to Sunday.',
      '- For query_records: set startDate and endDate ("YYYY-MM-DD", inclusive). Single day uses the same date for both. "este mes" = 1st of current month to today. "mes pasado" = full previous calendar month. "semana pasada" = previous Monday to Sunday. "hace dos semanas" = Monday to Sunday of two weeks ago.',
      '- For compare_records: set compareStartDate/compareEndDate as the OLDER/baseline period (e.g. mes pasado) and startDate/endDate as the NEWER/target period (e.g. este mes).',
      '- For edit_record: put keyword to find the movement in searchQuery (e.g. "papitas", "mando PS5"), OR 1-based number in recordIndex if user refers to a numbered item (e.g. "el 2" -> 2). Put requested changes in newAmount (decimal dollars), newDescription, newCategoryName, newDate ("YYYY-MM-DD"), newTime ("HH:mm" 24h). Also set startDate/endDate if user mentions when the movement happened (e.g. "de ayer").',
      '- For edit_category: put the current category name in categoryName, the new name in newName, and new type in type if requested.',
      '- Set unused fields to null.',
    ].join('\n');
  }

  private formatCategoryList(categories: CategoryItem[]): string {
    if (categories.length === 0) {
      return '(none)';
    }
    return categories.map((c) => `${c.name} [${c.type}]`).join(', ');
  }
}

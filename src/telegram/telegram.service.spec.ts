import { Test, TestingModule } from '@nestjs/testing';
import { AiService } from '../ai/ai.service';
import { CategoriesService } from '../categories/categories.service';
import { ConversationService } from '../conversation/conversation.service';
import { RecordsService } from '../records/records.service';
import { TelegramEditHandler } from './telegram.edit.handler';
import { TelegramMiddleware } from './telegram.middleware';
import { extractUserName, looksLikeCommandSentence } from './telegram.format';
import {
  buildCategoryViewKeyboard,
  buildMainMenuKeyboard,
  buildQueryMenuKeyboard,
  buildRecordCategoryStartPickerKeyboard,
  buildRecordConfirmKeyboard,
  buildTypeHubKeyboard,
  formatGroupedCategories,
} from './telegram.menu';
import { TelegramService } from './telegram.service';

describe('TelegramService', () => {
  let service: TelegramService;

  beforeEach(async () => {
    process.env.TELEGRAM_BOT_TOKEN = 'test-token';

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TelegramService,
        { provide: TelegramMiddleware, useValue: { handle: jest.fn() } },
        {
          provide: ConversationService,
          useValue: {
            getActiveState: jest.fn(),
            setState: jest.fn(),
            clearState: jest.fn(),
          },
        },
        {
          provide: CategoriesService,
          useValue: {
            listGroupedByUser: jest.fn(),
            listActiveByUser: jest.fn(),
            listByUserAndType: jest.fn(),
            findActiveById: jest.fn(),
            createForUser: jest.fn(),
          },
        },
        {
          provide: RecordsService,
          useValue: {
            createForUser: jest.fn(),
            queryByRange: jest.fn(),
            compareRanges: jest.fn(),
          },
        },
        {
          provide: AiService,
          useValue: {
            extractRecord: jest.fn(),
            transcribeAudio: jest.fn(),
          },
        },
        {
          provide: TelegramEditHandler,
          useValue: {
            registerActions: jest.fn(),
            handleEditRecordIntent: jest.fn(),
            handleEditCategoryIntent: jest.fn(),
            handlePendingEditText: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<TelegramService>(TelegramService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should keep all inline callback_data values within 64 bytes', () => {
    const sampleCategory = {
      id: '123e4567-e89b-12d3-a456-426614174000',
      userId: 'u1',
      name: 'Gastos hormiga',
      type: 'gasto' as const,
      emoji: null,
      isDefault: false,
    };
    const keyboards = [
      buildMainMenuKeyboard().reply_markup,
      buildQueryMenuKeyboard().reply_markup,
      buildRecordCategoryStartPickerKeyboard([sampleCategory], 0).reply_markup,
      buildRecordConfirmKeyboard().reply_markup,
      buildTypeHubKeyboard('gasto', [sampleCategory], 0).reply_markup,
      buildCategoryViewKeyboard(sampleCategory, 0, 10, 25, 10).reply_markup,
    ];

    for (const markup of keyboards) {
      for (const row of markup.inline_keyboard) {
        for (const button of row) {
          expect(
            Buffer.byteLength(button.callback_data, 'utf8'),
          ).toBeLessThanOrEqual(64);
        }
      }
    }
  });

  it('should format grouped categories by type', () => {
    const text = formatGroupedCategories({
      gasto: [
        {
          id: '1',
          userId: 'u1',
          name: 'Gastos generales',
          type: 'gasto',
          emoji: null,
          isDefault: true,
        },
      ],
      ingreso: [],
      ahorro: [],
    });

    expect(text).toContain('Gastos generales <i>(por defecto)</i>');
    expect(text).toContain('Sin categorías todavía');
  });

  it('should extract clean user name from intro phrases', () => {
    expect(extractUserName('Quiero que me llames RoberthDev')).toBe(
      'RoberthDev',
    );
    expect(extractUserName('Hola, quiero que me llames Robert.')).toBe(
      'Robert',
    );
    expect(extractUserName('Me llamo Ana María!')).toBe('Ana María');
    expect(extractUserName('Soy Carlos')).toBe('Carlos');
    expect(extractUserName('Dayvis')).toBe('Dayvis');
  });

  it('should detect full command sentences vs short category names', () => {
    expect(
      looksLikeCommandSentence(
        'edita la categoría de Gastos hormiga que ahora mismo es de tipo ingreso y la cambies a gasto',
      ),
    ).toBe(true);
    expect(looksLikeCommandSentence('Gastos hormiga')).toBe(false);
    expect(looksLikeCommandSentence('Ropa para Navidad')).toBe(false);
  });
});

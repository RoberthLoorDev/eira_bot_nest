import {
  Body,
  Controller,
  ForbiddenException,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { TelegramService } from './telegram.service';
import type { TelegramUpdate } from './telegram.types';

export interface WebhookAckResponse {
  ok: true;
}

@Controller('telegram')
export class TelegramWebhookController {
  constructor(private readonly telegramService: TelegramService) {}

  @Post('webhook')
  @HttpCode(HttpStatus.OK)
  handleWebhook(
    @Body() update: TelegramUpdate,
    @Headers('x-telegram-bot-api-secret-token') secretHeader?: string,
  ): WebhookAckResponse {
    const expectedSecret = process.env.WEBHOOK_SECRET?.trim();
    if (expectedSecret && secretHeader !== expectedSecret) {
      throw new ForbiddenException('Invalid webhook secret token');
    }

    // Respond 200 OK immediately so Telegram does not retry while AI/STT runs.
    void this.telegramService.handleWebhookUpdate(update);
    return { ok: true };
  }
}

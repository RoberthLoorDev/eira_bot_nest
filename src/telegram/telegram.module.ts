import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { CategoriesModule } from '../categories/categories.module';
import { ConversationModule } from '../conversation/conversation.module';
import { RecordsModule } from '../records/records.module';
import { UsersModule } from '../users/users.module';
import { TelegramEditHandler } from './telegram.edit.handler';
import { TelegramMiddleware } from './telegram.middleware';
import { TelegramService } from './telegram.service';
import { TelegramWebhookController } from './telegram.webhook.controller';

@Module({
  imports: [
    UsersModule,
    ConversationModule,
    CategoriesModule,
    RecordsModule,
    AiModule,
  ],
  controllers: [TelegramWebhookController],
  providers: [TelegramService, TelegramMiddleware, TelegramEditHandler],
})
export class TelegramModule {}

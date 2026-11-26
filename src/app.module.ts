import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AiModule } from './ai/ai.module';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { CategoriesModule } from './categories/categories.module';
import { ConversationModule } from './conversation/conversation.module';
import { PrismaModule } from './prisma/prisma.module';
import { RecordsModule } from './records/records.module';
import { TelegramModule } from './telegram/telegram.module';
import { UsersModule } from './users/users.module';

const runtimeEnv = process.env.NODE_ENV ?? 'development';
const envFilePath =
  runtimeEnv === 'production'
    ? ['.env.production', '.env']
    : ['.env.development', '.env'];

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath,
    }),
    PrismaModule,
    TelegramModule,
    UsersModule,
    ConversationModule,
    CategoriesModule,
    RecordsModule,
    AiModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}

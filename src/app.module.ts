import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { ChatController } from './chat/chat.controller';
import { ChatService } from './chat/chat.service';
import { validateEnv } from './config/env.validation';
import { KnowledgeService } from './knowledge/knowledge.service';
import { MinimaxService } from './llm/minimax.service';
import { LangfuseService } from './observability/langfuse.service';
import { SessionStoreService } from './workflow/session-store.service';
import { SopWorkflowFactory } from './workflow/sop-workflow.factory';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
    }),
  ],
  controllers: [ChatController],
  providers: [
    ChatService,
    KnowledgeService,
    MinimaxService,
    LangfuseService,
    SopWorkflowFactory,
    SessionStoreService,
  ],
})
export class AppModule {}

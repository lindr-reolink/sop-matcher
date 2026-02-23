import { Body, Controller, Get, Inject, Param, Post } from '@nestjs/common';

import { HandleTurnUseCase } from '../../../application/use-cases/handle-turn.use-case';
import { ResetSessionUseCase } from '../../../application/use-cases/reset-session.use-case';
import { V2TurnBodyDto } from '../dto/chat-turn.dto';

@Controller('/v2')
export class ChatV2Controller {
  constructor(
    @Inject(HandleTurnUseCase) private readonly handleTurnUseCase: HandleTurnUseCase,
    @Inject(ResetSessionUseCase) private readonly resetSessionUseCase: ResetSessionUseCase,
  ) {}

  @Get('/health')
  health() {
    return { ok: true, version: 'v2' };
  }

  @Post('/chat/sessions/:sessionId/turns')
  async turn(@Param('sessionId') sessionId: string, @Body() dto: V2TurnBodyDto) {
    const result = await this.handleTurnUseCase.execute({
      sessionId,
      message: dto.message,
      ...(dto.workflowMode ? { workflowMode: dto.workflowMode } : {}),
    });
    return {
      sessionId: result.sessionId,
      done: result.done,
      reply: result.reply,
      intent: result.intent,
      clarification: result.pendingQuestion,
      recommendation: result.recommendation,
      decision: result.decision,
      routing: result.routing,
      audit: result.audit,
      trace: {
        traceId: result.traceId,
      },
      meta: result.meta,
    };
  }

  @Post('/chat/sessions/:sessionId/reset')
  reset(@Param('sessionId') sessionId: string) {
    return this.resetSessionUseCase.execute(sessionId);
  }
}

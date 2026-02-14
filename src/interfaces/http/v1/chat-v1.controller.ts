import { Body, Controller, Get, Inject, Post } from '@nestjs/common';

import { mapTurnResultToV1 } from '../../../application/mappers/v1-chat-response.mapper';
import { HandleTurnUseCase } from '../../../application/use-cases/handle-turn.use-case';
import { ResetSessionUseCase } from '../../../application/use-cases/reset-session.use-case';
import { ChatTurnDto, ResetSessionDto } from '../dto/chat-turn.dto';

@Controller()
export class ChatV1Controller {
  constructor(
    @Inject(HandleTurnUseCase) private readonly handleTurnUseCase: HandleTurnUseCase,
    @Inject(ResetSessionUseCase) private readonly resetSessionUseCase: ResetSessionUseCase,
  ) {}

  @Get('/healthz')
  health() {
    return { ok: true };
  }

  @Post('/chat/turn')
  async turn(@Body() dto: ChatTurnDto) {
    const result = await this.handleTurnUseCase.execute({
      sessionId: dto.sessionId,
      message: dto.message,
      ...(dto.workflowMode ? { workflowMode: dto.workflowMode } : {}),
    });
    return mapTurnResultToV1(result);
  }

  @Post('/chat/reset')
  reset(@Body() dto: ResetSessionDto) {
    return this.resetSessionUseCase.execute(dto.sessionId);
  }
}

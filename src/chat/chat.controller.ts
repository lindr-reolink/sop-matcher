import { Body, Controller, Get, Inject, Post } from '@nestjs/common';

import { ChatService } from './chat.service';
import { ChatTurnDto, ResetSessionDto } from './dto/chat-turn.dto';

@Controller()
export class ChatController {
  constructor(@Inject(ChatService) private readonly chatService: ChatService) {}

  @Get('/healthz')
  health() {
    return { ok: true };
  }

  @Post('/chat/turn')
  async turn(@Body() dto: ChatTurnDto) {
    return this.chatService.handleTurn(dto);
  }

  @Post('/chat/reset')
  reset(@Body() dto: ResetSessionDto) {
    return this.chatService.resetSession(dto.sessionId);
  }
}

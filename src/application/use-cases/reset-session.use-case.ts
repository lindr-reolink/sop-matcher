import { Inject, Injectable } from '@nestjs/common';

import { SessionRepository } from '../ports/session.repository.port';
import { TOKENS } from '../ports/tokens';

@Injectable()
export class ResetSessionUseCase {
  constructor(@Inject(TOKENS.SessionRepository) private readonly sessionRepository: SessionRepository) {}

  execute(sessionId: string) {
    this.sessionRepository.reset(sessionId);
    return {
      sessionId,
      reset: true,
    };
  }
}

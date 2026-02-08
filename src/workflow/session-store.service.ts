import { Injectable } from '@nestjs/common';

import { SopWorkflowState } from './sop-workflow.state';

@Injectable()
export class SessionStoreService {
  private readonly sessions = new Map<string, SopWorkflowState>();

  get(sessionId: string): SopWorkflowState | undefined {
    return this.sessions.get(sessionId);
  }

  set(sessionId: string, state: SopWorkflowState) {
    this.sessions.set(sessionId, state);
  }

  reset(sessionId: string) {
    this.sessions.delete(sessionId);
  }
}

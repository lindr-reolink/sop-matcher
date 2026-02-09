import { SopWorkflowState } from '../workflow/sop-workflow.state';

export interface SessionRepository {
  get(sessionId: string): SopWorkflowState | undefined;
  set(sessionId: string, state: SopWorkflowState): void;
  reset(sessionId: string): void;
}

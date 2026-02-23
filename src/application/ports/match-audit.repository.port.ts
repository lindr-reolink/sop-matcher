import { CreateMatchTurnAuditEventInput, MatchTurnAuditEvent } from '../../domain/ops/ops.models';

export interface MatchAuditRepository {
  append(event: CreateMatchTurnAuditEventInput): Promise<MatchTurnAuditEvent>;
  list(input?: {
    limit?: number;
    dateFrom?: string;
    dateTo?: string;
    missOnly?: boolean;
    workflowMode?: 'classic' | 'tool_agent' | 'knowledge_graph';
  }): Promise<MatchTurnAuditEvent[]>;
}

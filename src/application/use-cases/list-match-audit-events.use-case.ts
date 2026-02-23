import { Inject, Injectable } from '@nestjs/common';

import { MatchAuditRepository } from '../ports/match-audit.repository.port';
import { TOKENS } from '../ports/tokens';

@Injectable()
export class ListMatchAuditEventsUseCase {
  constructor(@Inject(TOKENS.MatchAuditRepository) private readonly matchAuditRepository: MatchAuditRepository) {}

  async execute(input?: {
    limit?: number;
    dateFrom?: string;
    dateTo?: string;
    missOnly?: boolean;
    workflowMode?: 'classic' | 'tool_agent' | 'knowledge_graph';
  }) {
    return this.matchAuditRepository.list(input);
  }
}

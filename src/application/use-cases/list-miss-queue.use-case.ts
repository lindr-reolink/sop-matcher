import { Inject, Injectable } from '@nestjs/common';

import { buildMissQueueSnapshot } from '../../domain/ops/miss-queue.materializer';
import { MatchAuditRepository } from '../ports/match-audit.repository.port';
import { MissQueueRepository } from '../ports/miss-queue.repository.port';
import { TOKENS } from '../ports/tokens';

@Injectable()
export class ListMissQueueUseCase {
  constructor(
    @Inject(TOKENS.MatchAuditRepository) private readonly matchAuditRepository: MatchAuditRepository,
    @Inject(TOKENS.MissQueueRepository) private readonly missQueueRepository: MissQueueRepository,
  ) {}

  async execute(input?: {
    refresh?: boolean;
    limit?: number;
    dateFrom?: string;
    dateTo?: string;
  }) {
    if (!input?.refresh) {
      const snapshot = await this.missQueueRepository.getSnapshot();
      if (snapshot) {
        return snapshot;
      }
    }

    const events = await this.matchAuditRepository.list({
      limit: Math.max(Number(input?.limit ?? 1000), 100),
      missOnly: true,
      ...(input?.dateFrom ? { dateFrom: input.dateFrom } : {}),
      ...(input?.dateTo ? { dateTo: input.dateTo } : {}),
    });
    const snapshot = buildMissQueueSnapshot(events);
    await this.missQueueRepository.saveSnapshot(snapshot);
    return snapshot;
  }
}

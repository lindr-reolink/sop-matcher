import { Inject, Injectable } from '@nestjs/common';

import { BacktestReportRepository } from '../ports/backtest-report.repository.port';
import { TOKENS } from '../ports/tokens';

@Injectable()
export class ListBacktestRunsUseCase {
  constructor(@Inject(TOKENS.BacktestReportRepository) private readonly backtestReportRepository: BacktestReportRepository) {}

  async execute(input?: { limit?: number }) {
    return this.backtestReportRepository.listRuns(input?.limit);
  }
}

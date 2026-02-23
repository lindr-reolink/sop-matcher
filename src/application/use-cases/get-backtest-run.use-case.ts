import { Inject, Injectable } from '@nestjs/common';

import { BacktestReportRepository } from '../ports/backtest-report.repository.port';
import { TOKENS } from '../ports/tokens';

@Injectable()
export class GetBacktestRunUseCase {
  constructor(@Inject(TOKENS.BacktestReportRepository) private readonly backtestReportRepository: BacktestReportRepository) {}

  async execute(input: { runId: string; includeRows?: boolean; rowsLimit?: number }) {
    const run = await this.backtestReportRepository.getRun(input.runId);
    if (!run) {
      return null;
    }

    if (!input.includeRows) {
      return { run };
    }

    const rows = await this.backtestReportRepository.getRows(input.runId, input.rowsLimit);
    return { run, rows };
  }
}

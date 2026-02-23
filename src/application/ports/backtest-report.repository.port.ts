import { BacktestRowResult, BacktestRun } from '../../domain/ops/ops.models';

export interface BacktestReportRepository {
  saveRun(run: BacktestRun): Promise<void>;
  getRun(runId: string): Promise<BacktestRun | null>;
  listRuns(limit?: number): Promise<BacktestRun[]>;
  saveRows(runId: string, rows: BacktestRowResult[]): Promise<void>;
  getRows(runId: string, limit?: number): Promise<BacktestRowResult[]>;
}

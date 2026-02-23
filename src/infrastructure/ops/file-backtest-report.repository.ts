import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { mkdirSync } from 'fs';
import { readFile, readdir, writeFile } from 'fs/promises';
import { join } from 'path';

import { BacktestReportRepository } from '../../application/ports/backtest-report.repository.port';
import { BacktestRowResult, BacktestRun } from '../../domain/ops/ops.models';

@Injectable()
export class FileBacktestReportRepository implements BacktestReportRepository, OnModuleInit {
  private readonly logger = new Logger(FileBacktestReportRepository.name);
  private readonly rootDir = join(process.cwd(), '.runtime', 'backtests');

  onModuleInit() {
    mkdirSync(this.rootDir, { recursive: true });
  }

  async saveRun(run: BacktestRun): Promise<void> {
    const runDir = this.getRunDir(run.runId);
    mkdirSync(runDir, { recursive: true });
    const summaryPath = join(runDir, 'summary.json');
    try {
      await writeFile(summaryPath, JSON.stringify(run, null, 2), 'utf-8');
    } catch (error) {
      this.logger.warn(`Failed to save backtest run ${run.runId}: ${(error as Error).message}`);
      throw error;
    }
  }

  async getRun(runId: string): Promise<BacktestRun | null> {
    const summaryPath = join(this.getRunDir(runId), 'summary.json');
    try {
      const raw = await readFile(summaryPath, 'utf-8');
      return JSON.parse(raw) as BacktestRun;
    } catch {
      return null;
    }
  }

  async listRuns(limit = 50): Promise<BacktestRun[]> {
    const safeLimit = Math.max(1, Math.min(Number(limit || 50), 500));
    const entries = await readdir(this.rootDir, { withFileTypes: true }).catch(() => []);
    const runs: BacktestRun[] = [];

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const run = await this.getRun(entry.name);
      if (run) {
        runs.push(run);
      }
    }

    return runs
      .sort((a, b) => {
        const ta = Date.parse(a.createdAt);
        const tb = Date.parse(b.createdAt);
        return (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta);
      })
      .slice(0, safeLimit);
  }

  async saveRows(runId: string, rows: BacktestRowResult[]): Promise<void> {
    const runDir = this.getRunDir(runId);
    mkdirSync(runDir, { recursive: true });
    const rowsPath = join(runDir, 'rows.ndjson');
    const payload = rows.map((row) => JSON.stringify(row)).join('\n');
    try {
      await writeFile(rowsPath, payload ? `${payload}\n` : '', 'utf-8');
    } catch (error) {
      this.logger.warn(`Failed to save backtest rows ${runId}: ${(error as Error).message}`);
      throw error;
    }
  }

  async getRows(runId: string, limit?: number): Promise<BacktestRowResult[]> {
    const rowsPath = join(this.getRunDir(runId), 'rows.ndjson');
    const safeLimit =
      limit === undefined ? undefined : Math.max(1, Math.min(Number(limit || 0), 5000));
    try {
      const raw = await readFile(rowsPath, 'utf-8');
      const lines = raw.split('\n').map((line) => line.trim()).filter(Boolean);
      const output: BacktestRowResult[] = [];
      for (const line of lines) {
        try {
          output.push(JSON.parse(line) as BacktestRowResult);
          if (safeLimit !== undefined && output.length >= safeLimit) {
            break;
          }
        } catch (error) {
          this.logger.warn(`Failed to parse backtest row in ${runId}: ${(error as Error).message}`);
        }
      }
      return output;
    } catch {
      return [];
    }
  }

  private getRunDir(runId: string): string {
    return join(this.rootDir, runId);
  }
}

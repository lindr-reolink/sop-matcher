import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';

import { BacktestReportRepository } from '../ports/backtest-report.repository.port';
import { TOKENS } from '../ports/tokens';
import { HandleTurnUseCase } from './handle-turn.use-case';
import { ResetSessionUseCase } from './reset-session.use-case';
import { normalizeWorkflowMode } from '../workflow/workflow-mode';
import { BacktestRowResult, BacktestRun } from '../../domain/ops/ops.models';

type BacktestInputRow = {
  message?: string;
  messages?: string[];
  conversation?: string;
  expectedGoal?: string;
  expectedSopTitle?: string;
  expectedSopId?: string;
};

type RunBacktestInput = {
  workflowMode?: 'classic' | 'tool_agent' | 'knowledge_graph';
  datasetName?: string;
  datasetVersion?: string;
  rows: BacktestInputRow[];
};

@Injectable()
export class RunBacktestUseCase {
  constructor(
    @Inject(HandleTurnUseCase) private readonly handleTurnUseCase: HandleTurnUseCase,
    @Inject(ResetSessionUseCase) private readonly resetSessionUseCase: ResetSessionUseCase,
    @Inject(TOKENS.BacktestReportRepository) private readonly backtestReportRepository: BacktestReportRepository,
  ) {}

  async execute(input: RunBacktestInput): Promise<{ run: BacktestRun; rows: BacktestRowResult[] }> {
    const workflowMode = normalizeWorkflowMode(input.workflowMode);
    const runId = randomUUID();
    const createdAt = new Date().toISOString();

    const initialRun: BacktestRun = {
      runId,
      workflowMode,
      datasetName: (input.datasetName || 'adhoc-json').trim() || 'adhoc-json',
      datasetVersion: (input.datasetVersion || createdAt.slice(0, 10)).trim() || createdAt.slice(0, 10),
      status: 'running',
      metrics: {},
      rowCount: input.rows.length,
      errorCount: 0,
      durationMs: 0,
      versionSnapshot: buildUnknownVersionSnapshot(),
      jobId: null,
      createdAt,
    };

    await this.backtestReportRepository.saveRun(initialRun);

    const startedAt = Date.now();
    const results: BacktestRowResult[] = [];

    for (let index = 0; index < input.rows.length; index += 1) {
      const row = input.rows[index];
      const rowIndex = index + 1;
      const result = await this.executeRow({
        runId,
        rowIndex,
        workflowMode,
        row,
      });
      results.push(result);
    }

    const finalRun: BacktestRun = {
      ...initialRun,
      status: 'succeeded',
      metrics: computeMetrics(results),
      rowCount: results.length,
      errorCount: results.filter((row) => row.error).length,
      durationMs: Date.now() - startedAt,
    };

    await this.backtestReportRepository.saveRows(runId, results);
    await this.backtestReportRepository.saveRun(finalRun);

    return {
      run: finalRun,
      rows: results,
    };
  }

  private async executeRow(input: {
    runId: string;
    rowIndex: number;
    workflowMode: 'classic' | 'tool_agent' | 'knowledge_graph';
    row: BacktestInputRow;
  }): Promise<BacktestRowResult> {
    const messages = deriveMessages(input.row);
    const sessionId = `bt-${input.runId}-${String(input.rowIndex).padStart(4, '0')}`;
    const expectedGoal = String(input.row.expectedGoal ?? '').trim();
    const expectedSopTitle = String(input.row.expectedSopTitle ?? '').trim();
    const expectedSopIdRaw = String(input.row.expectedSopId ?? '').trim();
    const expectedSopId = expectedSopIdRaw || null;

    if (!messages.length) {
      return {
        runId: input.runId,
        rowIndex: input.rowIndex,
        workflowMode: input.workflowMode,
        sessionId,
        messages: [],
        expectedGoal,
        expectedSopTitle,
        expectedSopId,
        actualGoal: '',
        actualSopTitle: '',
        actualSopId: '',
        decisionAction: '',
        decisionReasonCode: null,
        goalMatched: expectedGoal ? false : null,
        sopMatched: expectedSopTitle || expectedSopId ? false : null,
        missCandidate: null,
        clarifyRoundsUsed: null,
        latencyMs: 0,
        error: 'No valid message extracted from row',
      };
    }

    let lastTurn:
      | Awaited<ReturnType<HandleTurnUseCase['execute']>>
      | null = null;
    let totalLatencyMs = 0;

    try {
      for (const message of messages) {
        const turn = await this.handleTurnUseCase.execute({
          sessionId,
          message,
          workflowMode: input.workflowMode,
        });
        totalLatencyMs += Number(turn.meta.latencyMs ?? 0);
        lastTurn = turn;
      }
    } catch (error) {
      this.resetSessionUseCase.execute(sessionId);
      return {
        runId: input.runId,
        rowIndex: input.rowIndex,
        workflowMode: input.workflowMode,
        sessionId,
        messages,
        expectedGoal,
        expectedSopTitle,
        expectedSopId,
        actualGoal: '',
        actualSopTitle: '',
        actualSopId: '',
        decisionAction: '',
        decisionReasonCode: null,
        goalMatched: expectedGoal ? false : null,
        sopMatched: expectedSopTitle || expectedSopId ? false : null,
        missCandidate: null,
        clarifyRoundsUsed: null,
        latencyMs: totalLatencyMs,
        error: (error as Error).message,
      };
    }

    this.resetSessionUseCase.execute(sessionId);

    const actualGoal = extractActualGoal(lastTurn);
    const actualSopTitle = String(lastTurn?.recommendation?.sopTitle ?? '').trim();
    const actualSopId =
      String(lastTurn?.recommendation?.sopId ?? '').trim() ||
      String(lastTurn?.topCandidates?.[0]?.sopId ?? '').trim();

    const goalMatched = expectedGoal ? normalizeForCompare(expectedGoal) === normalizeForCompare(actualGoal) : null;
    const sopMatched = expectedSopId
      ? normalizeForCompare(expectedSopId) === normalizeForCompare(actualSopId)
      : expectedSopTitle
        ? normalizeForCompare(expectedSopTitle) === normalizeForCompare(actualSopTitle)
        : null;

    return {
      runId: input.runId,
      rowIndex: input.rowIndex,
      workflowMode: input.workflowMode,
      sessionId,
      messages,
      expectedGoal,
      expectedSopTitle,
      expectedSopId,
      actualGoal,
      actualSopTitle,
      actualSopId,
      decisionAction: lastTurn?.decision?.action ?? '',
      decisionReasonCode: lastTurn?.decision?.reasonCode ?? null,
      goalMatched,
      sopMatched,
      missCandidate: lastTurn?.audit?.missCandidate ?? null,
      clarifyRoundsUsed:
        typeof lastTurn?.routing?.clarifyRoundsUsed === 'number' ? lastTurn.routing.clarifyRoundsUsed : null,
      latencyMs: totalLatencyMs,
      error: null,
    };
  }
}

function buildUnknownVersionSnapshot(): Record<string, string> {
  return {
    promptVersion: 'unknown',
    knowledgeVersion: 'unknown',
    decisionRuleVersion: 'unknown',
    playbookVersion: 'unknown',
    intentCatalogVersion: 'unknown',
  };
}

function deriveMessages(row: BacktestInputRow): string[] {
  if (Array.isArray(row.messages) && row.messages.length > 0) {
    return dedupeAndPick(
      row.messages.map((item) => String(item ?? '').trim()).filter(Boolean).map((item) => item.slice(0, 2000)),
      10,
    );
  }

  const directMessage = String(row.message ?? '').trim();
  if (directMessage) {
    return [directMessage.slice(0, 2000)];
  }

  return extractFirstThreeUserMessages(String(row.conversation ?? ''));
}

function extractActualGoal(lastTurn: Awaited<ReturnType<HandleTurnUseCase['execute']>> | null): string {
  if (!lastTurn) return '';
  const goalHint = String(lastTurn.intent?.goalHint ?? '').trim();
  const recommendationGoal = String(lastTurn.recommendation?.goal ?? '').trim();
  const topGoal = String(lastTurn.topCandidates?.[0]?.goal ?? '').trim();
  const coreIntent = String(lastTurn.intent?.core ?? '').trim();
  return goalHint || recommendationGoal || topGoal || coreIntent;
}

function computeMetrics(rows: BacktestRowResult[]): Record<string, number> {
  const succeededRows = rows.filter((row) => !row.error);
  const goalRows = rows.filter((row) => row.goalMatched !== null);
  const sopRows = rows.filter((row) => row.sopMatched !== null);
  const fallbackRows = succeededRows.filter((row) => row.decisionAction === 'fallback');
  const clarifyRows = succeededRows.filter((row) => typeof row.clarifyRoundsUsed === 'number');
  const goalHits = goalRows.filter((row) => row.goalMatched === true).length;
  const sopHits = sopRows.filter((row) => row.sopMatched === true).length;

  return {
    totalRows: rows.length,
    succeededRows: succeededRows.length,
    failedRows: rows.filter((row) => !!row.error).length,
    goalEvaluatedRows: goalRows.length,
    goalMatchHits: goalHits,
    goalMatchRate: safeRate(goalHits, goalRows.length),
    sopEvaluatedRows: sopRows.length,
    sopMatchHits: sopHits,
    sopMatchRate: safeRate(sopHits, sopRows.length),
    fallbackCount: fallbackRows.length,
    fallbackRate: safeRate(fallbackRows.length, succeededRows.length),
    missCandidateCount: succeededRows.filter((row) => row.missCandidate === true).length,
    avgLatencyMs: average(succeededRows.map((row) => row.latencyMs)),
    avgClarifyRoundsUsed: average(
      clarifyRows.map((row) => (typeof row.clarifyRoundsUsed === 'number' ? row.clarifyRoundsUsed : 0)),
    ),
  };
}

function safeRate(numerator: number, denominator: number): number {
  if (!denominator) return 0;
  return Number((numerator / denominator).toFixed(4));
}

function average(values: number[]): number {
  if (!values.length) return 0;
  const total = values.reduce((sum, value) => sum + Number(value || 0), 0);
  return Number((total / values.length).toFixed(2));
}

function normalizeForCompare(value: string): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[，,。.!！？?：:；;]/g, '');
}

function extractFirstThreeUserMessages(text: string): string[] {
  const source = String(text ?? '').trim();
  if (!source) {
    return [];
  }

  const lines = source
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter(Boolean);

  const markedUserLines = lines
    .map((line) => {
      const matched = line.match(/^(?:\[?用户\]?|user)\s*[:：-]\s*(.+)$/i);
      return matched ? matched[1].trim() : null;
    })
    .filter((line): line is string => Boolean(line));

  if (markedUserLines.length > 0) {
    return dedupeAndPick(markedUserLines, 3);
  }

  if (lines.length >= 3) {
    return dedupeAndPick(lines, 3);
  }

  const sentenceParts = source
    .replace(/\r?\n/g, ' ')
    .split(/[。！？!?]+|\.(?:\s|$)/g)
    .map((part) => part.trim())
    .filter(Boolean);

  if (sentenceParts.length > 0) {
    return dedupeAndPick(sentenceParts, 3);
  }

  return [source.slice(0, 2000)];
}

function dedupeAndPick(items: string[], maxCount: number): string[] {
  const output: string[] = [];
  const seen = new Set<string>();

  for (const item of items) {
    const key = normalizeForCompare(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    output.push(item.slice(0, 2000));
    if (output.length >= maxCount) break;
  }

  return output;
}

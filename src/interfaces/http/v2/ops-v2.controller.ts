import { BadRequestException, Body, Controller, Get, Inject, NotFoundException, Param, Post, Put, Query } from '@nestjs/common';

import { GetBacktestRunUseCase } from '../../../application/use-cases/get-backtest-run.use-case';
import { ListBacktestRunsUseCase } from '../../../application/use-cases/list-backtest-runs.use-case';
import { ListEditablePromptsUseCase } from '../../../application/use-cases/list-editable-prompts.use-case';
import { ListMatchAuditEventsUseCase } from '../../../application/use-cases/list-match-audit-events.use-case';
import { ListMissQueueUseCase } from '../../../application/use-cases/list-miss-queue.use-case';
import { RunBacktestUseCase } from '../../../application/use-cases/run-backtest.use-case';
import { UpdateEditablePromptUseCase } from '../../../application/use-cases/update-editable-prompt.use-case';
import { EditablePromptTemplateId } from '../../../application/ports/prompt-template-admin.port';
import { CreateBacktestRunDto } from '../dto/ops-backtest.dto';

@Controller('/v2/ops')
export class OpsV2Controller {
  constructor(
    @Inject(ListMatchAuditEventsUseCase) private readonly listMatchAuditEventsUseCase: ListMatchAuditEventsUseCase,
    @Inject(ListMissQueueUseCase) private readonly listMissQueueUseCase: ListMissQueueUseCase,
    @Inject(RunBacktestUseCase) private readonly runBacktestUseCase: RunBacktestUseCase,
    @Inject(ListBacktestRunsUseCase) private readonly listBacktestRunsUseCase: ListBacktestRunsUseCase,
    @Inject(GetBacktestRunUseCase) private readonly getBacktestRunUseCase: GetBacktestRunUseCase,
    @Inject(ListEditablePromptsUseCase) private readonly listEditablePromptsUseCase: ListEditablePromptsUseCase,
    @Inject(UpdateEditablePromptUseCase) private readonly updateEditablePromptUseCase: UpdateEditablePromptUseCase,
  ) {}

  @Get('/match-audit/events')
  async listMatchAuditEvents(
    @Query('limit') limit?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('missOnly') missOnly?: string,
    @Query('workflowMode') workflowMode?: 'classic' | 'tool_agent' | 'knowledge_graph',
  ) {
    const parsedLimit = parseOptionalInt(limit);
    const parsedMissOnly = parseBoolean(missOnly);
    const events = await this.listMatchAuditEventsUseCase.execute({
      ...(parsedLimit !== undefined ? { limit: parsedLimit } : {}),
      ...(dateFrom ? { dateFrom } : {}),
      ...(dateTo ? { dateTo } : {}),
      ...(parsedMissOnly !== undefined ? { missOnly: parsedMissOnly } : {}),
      ...(workflowMode ? { workflowMode } : {}),
    });
    return {
      count: events.length,
      items: events,
    };
  }

  @Get('/miss-queue')
  async listMissQueue(
    @Query('refresh') refresh?: string,
    @Query('limit') limit?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
  ) {
    const parsedRefresh = parseBoolean(refresh);
    const parsedLimit = parseOptionalInt(limit);
    const snapshot = await this.listMissQueueUseCase.execute({
      ...(parsedRefresh !== undefined ? { refresh: parsedRefresh } : {}),
      ...(parsedLimit !== undefined ? { limit: parsedLimit } : {}),
      ...(dateFrom ? { dateFrom } : {}),
      ...(dateTo ? { dateTo } : {}),
    });
    return snapshot;
  }

  @Post('/backtests/runs')
  async createBacktestRun(@Body() dto: CreateBacktestRunDto) {
    const result = await this.runBacktestUseCase.execute({
      ...(dto.datasetName ? { datasetName: dto.datasetName } : {}),
      ...(dto.datasetVersion ? { datasetVersion: dto.datasetVersion } : {}),
      ...(dto.workflowMode ? { workflowMode: dto.workflowMode } : {}),
      rows: dto.rows.map((row) => ({
        ...(row.message ? { message: row.message } : {}),
        ...(row.conversation ? { conversation: row.conversation } : {}),
        ...(row.messages ? { messages: row.messages } : {}),
        ...(row.expectedGoal ? { expectedGoal: row.expectedGoal } : {}),
        ...(row.expectedSopTitle ? { expectedSopTitle: row.expectedSopTitle } : {}),
        ...(row.expectedSopId ? { expectedSopId: row.expectedSopId } : {}),
      })),
    });
    return result;
  }

  @Get('/backtests/runs')
  async listBacktestRuns(@Query('limit') limit?: string) {
    const parsedLimit = parseOptionalInt(limit);
    const items = await this.listBacktestRunsUseCase.execute({
      ...(parsedLimit !== undefined ? { limit: parsedLimit } : {}),
    });
    return {
      count: items.length,
      items,
    };
  }

  @Get('/backtests/runs/:runId')
  async getBacktestRun(
    @Param('runId') runId: string,
    @Query('includeRows') includeRows?: string,
    @Query('rowsLimit') rowsLimit?: string,
  ) {
    const parsedIncludeRows = parseBoolean(includeRows);
    const parsedRowsLimit = parseOptionalInt(rowsLimit);
    const result = await this.getBacktestRunUseCase.execute({
      runId,
      ...(parsedIncludeRows !== undefined ? { includeRows: parsedIncludeRows } : {}),
      ...(parsedRowsLimit !== undefined ? { rowsLimit: parsedRowsLimit } : {}),
    });

    if (!result) {
      throw new NotFoundException(`Backtest run not found: ${runId}`);
    }

    return result;
  }

  @Get('/prompts/minimax/templates')
  async listEditablePromptTemplates() {
    const items = await this.listEditablePromptsUseCase.execute();
    return {
      count: items.length,
      items,
    };
  }

  @Put('/prompts/minimax/templates/:templateId')
  async updateEditablePromptTemplate(
    @Param('templateId') templateId: string,
    @Body() body: { systemContent?: string; userContent?: string },
  ) {
    if (!isEditablePromptTemplateId(templateId)) {
      throw new NotFoundException(`Prompt template not found: ${templateId}`);
    }
    if (typeof body?.systemContent !== 'string' || typeof body?.userContent !== 'string') {
      throw new BadRequestException('systemContent and userContent are required strings');
    }

    const updated = await this.updateEditablePromptUseCase.execute({
      id: templateId,
      systemContent: body.systemContent,
      userContent: body.userContent,
    });

    if (!updated) {
      throw new NotFoundException(`Prompt template not found: ${templateId}`);
    }

    return {
      item: updated,
    };
  }
}

function parseOptionalInt(value?: string): number | undefined {
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseBoolean(value?: string): boolean | undefined {
  if (value === undefined) return undefined;
  return value === '1' || value === 'true';
}

function isEditablePromptTemplateId(value: string): value is EditablePromptTemplateId {
  return value === 'infer_core_intent' || value === 'extract_scenario_facts';
}

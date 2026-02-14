import { Inject, Injectable, Logger } from '@nestjs/common';

import { TurnCommand, TurnResult } from '../contracts/chat.contracts';
import { KnowledgeRepository } from '../ports/knowledge.repository.port';
import { ObservabilityPort } from '../ports/observability.port';
import { SessionRepository } from '../ports/session.repository.port';
import { TOKENS } from '../ports/tokens';
import { initialWorkflowState, SopWorkflowState } from '../workflow/sop-workflow.state';
import { SopToolAgentWorkflowEngine } from '../workflow/sop-tool-agent-workflow.engine';
import { SopTurnWorkflowEngine } from '../workflow/sop-turn-workflow.engine';
import { normalizeWorkflowMode } from '../workflow/workflow-mode';

@Injectable()
export class HandleTurnUseCase {
  private readonly logger = new Logger(HandleTurnUseCase.name);

  constructor(
    @Inject(SopTurnWorkflowEngine) private readonly workflowEngine: SopTurnWorkflowEngine,
    @Inject(SopToolAgentWorkflowEngine) private readonly toolAgentWorkflowEngine: SopToolAgentWorkflowEngine,
    @Inject(TOKENS.SessionRepository) private readonly sessionRepository: SessionRepository,
    @Inject(TOKENS.ObservabilityPort) private readonly observabilityPort: ObservabilityPort,
    @Inject(TOKENS.KnowledgeRepository) private readonly knowledgeRepository: KnowledgeRepository,
  ) {}

  async execute(command: TurnCommand): Promise<TurnResult> {
    const startedAt = Date.now();
    const workflowMode = normalizeWorkflowMode(command.workflowMode);
    const workflowEngine = workflowMode === 'tool_agent' ? this.toolAgentWorkflowEngine : this.workflowEngine;

    const previous = this.sessionRepository.get(command.sessionId) ?? initialWorkflowState(command.sessionId);
    const turn = previous.conversation.filter((item) => item.role === 'user').length + 1;
    this.logger.log(
      `[turn:start] session=${command.sessionId} turn=${turn} workflow=${workflowMode} msg="${truncateForLog(command.message)}" pendingScenario=${previous.pendingQuestion?.scenarioName ?? 'none'}`,
    );

    const { trace, traceId } = this.observabilityPort.startTrace({
      sessionId: command.sessionId,
      userMessage: command.message,
      stateSnapshot: {
        pendingQuestion: previous.pendingQuestion,
        answeredScenarios: previous.answeredScenarios,
        conversationLength: previous.conversation.length,
        workflowMode,
      },
    });

    const input: SopWorkflowState = {
      ...previous,
      trace,
      traceId,
      userMessage: command.message,
    };

    let result: SopWorkflowState;
    try {
      result = await workflowEngine.invoke(input);
    } catch (error) {
      this.logger.error(
        `[turn:fail] session=${command.sessionId} turn=${turn} workflow=${workflowMode} durationMs=${Date.now() - startedAt} error=${(error as Error).message}`,
      );
      throw error;
    }

    const persisted = stripTransientState(result);
    this.sessionRepository.set(command.sessionId, persisted);

    this.observabilityPort.endTrace(trace, {
      reply: result.responseText,
      done: result.done,
      nextAction: result.nextAction,
      confidence: result.confidence,
      finalRecommendation: result.finalRecommendation,
    });
    await this.observabilityPort.flush();

    const topCandidates = result.sopCandidates.slice(0, 3).map((candidate) => ({
      goal: candidate.goal,
      sopId: candidate.sopId,
      sopTitle: candidate.sopTitle,
      score: Number(candidate.score.toFixed(3)),
    }));
    this.logger.log(
      `[turn:end] session=${command.sessionId} turn=${turn} workflow=${workflowMode} durationMs=${Date.now() - startedAt} done=${result.done} intent="${truncateForLog(result.inferredIntent)}" goalHint="${truncateForLog(result.goalHint)}" topSop=${result.sopCandidates[0]?.sopId ?? 'none'} pendingScenario=${result.pendingQuestion?.scenarioName ?? 'none'}`,
    );

    return {
      sessionId: command.sessionId,
      traceId,
      done: result.done,
      reply: result.responseText,
      intent: {
        core: result.inferredIntent,
        confidence: result.intentConfidence,
        goalHint: result.goalHint,
        goalHintConfidence: result.goalHintConfidence,
        evidence: result.intentEvidence,
      },
      pendingQuestion: result.pendingQuestion,
      answeredScenarios: result.answeredScenarios,
      recommendation: result.finalRecommendation,
      topCandidates,
      knowledgeSummary: this.knowledgeRepository.getSummary(),
      decision: {
        action: result.nextAction,
        confidence: Number(result.confidence.toFixed(3)),
        reasoning: result.finalRecommendation?.reasoning ?? [],
        topCandidates,
      },
      meta: {
        version: 'v2',
        latencyMs: Date.now() - startedAt,
        workflowMode,
      },
    };
  }
}

function truncateForLog(input: string, max = 120): string {
  if (!input) {
    return '';
  }
  return input.length > max ? `${input.slice(0, max)}...` : input;
}

function stripTransientState(state: SopWorkflowState): SopWorkflowState {
  return {
    ...state,
    trace: null,
    traceId: '',
    userMessage: '',
  };
}

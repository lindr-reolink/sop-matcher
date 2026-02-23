import { Inject, Injectable, Logger } from '@nestjs/common';

import { TurnCommand, TurnResult } from '../contracts/chat.contracts';
import { KnowledgeRepository } from '../ports/knowledge.repository.port';
import { MatchAuditRepository } from '../ports/match-audit.repository.port';
import { ObservabilityPort } from '../ports/observability.port';
import { SessionRepository } from '../ports/session.repository.port';
import { TOKENS } from '../ports/tokens';
import { initialWorkflowState, SopWorkflowState } from '../workflow/sop-workflow.state';
import { SopKnowledgeGraphWorkflowEngine } from '../workflow/sop-knowledge-graph-workflow.engine';
import { SopToolAgentWorkflowEngine } from '../workflow/sop-tool-agent-workflow.engine';
import { SopTurnWorkflowEngine } from '../workflow/sop-turn-workflow.engine';
import { normalizeWorkflowMode } from '../workflow/workflow-mode';
import { detectMissCandidate } from '../../domain/matching/services/miss-detection.policy';

@Injectable()
export class HandleTurnUseCase {
  private readonly logger = new Logger(HandleTurnUseCase.name);

  constructor(
    @Inject(SopTurnWorkflowEngine) private readonly workflowEngine: SopTurnWorkflowEngine,
    @Inject(SopToolAgentWorkflowEngine) private readonly toolAgentWorkflowEngine: SopToolAgentWorkflowEngine,
    @Inject(SopKnowledgeGraphWorkflowEngine) private readonly knowledgeGraphWorkflowEngine: SopKnowledgeGraphWorkflowEngine,
    @Inject(TOKENS.SessionRepository) private readonly sessionRepository: SessionRepository,
    @Inject(TOKENS.ObservabilityPort) private readonly observabilityPort: ObservabilityPort,
    @Inject(TOKENS.KnowledgeRepository) private readonly knowledgeRepository: KnowledgeRepository,
    @Inject(TOKENS.MatchAuditRepository) private readonly matchAuditRepository: MatchAuditRepository,
  ) {}

  async execute(command: TurnCommand): Promise<TurnResult> {
    const startedAt = Date.now();
    const workflowMode = normalizeWorkflowMode(command.workflowMode);
    const workflowEngine =
      workflowMode === 'knowledge_graph'
        ? this.knowledgeGraphWorkflowEngine
        : workflowMode === 'tool_agent'
          ? this.toolAgentWorkflowEngine
          : this.workflowEngine;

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
    const decisionReasonCode = result.decisionReasonCode ?? 'UNKNOWN';
    const decisionReasonCodes = result.decisionReasonCodes ?? [decisionReasonCode];
    const clarifyRoundsUsed = result.clarifyRoundsUsed ?? 0;
    const clarifyBudget = result.clarifyBudget ?? 3;
    const missDetection = detectMissCandidate({
      decisionAction: result.nextAction,
      decisionReasonCode,
      decisionReasonCodes,
      clarifyRoundsUsed,
      clarifyBudget,
    });

    let auditEventId = '';
    try {
      const auditEvent = await this.matchAuditRepository.append({
        sessionId: command.sessionId,
        turnIndex: turn,
        workflowMode,
        userMessage: command.message,
        inputClass: result.inputClass ?? 'B',
        classificationReasonCodes: result.classificationReasonCodes ?? [],
        pendingQuestionBefore: previous.pendingQuestion
          ? { scenarioName: previous.pendingQuestion.scenarioName, options: previous.pendingQuestion.options }
          : null,
        pendingQuestionAfter: result.pendingQuestion
          ? { scenarioName: result.pendingQuestion.scenarioName, options: result.pendingQuestion.options }
          : null,
        answeredScenarios: result.answeredScenarios,
        deviceType: result.sessionFacts.deviceType,
        inferredIntent: result.inferredIntent,
        intentConfidence: Number((result.intentConfidence ?? 0).toFixed(3)),
        goalHint: result.goalHint,
        goalHintConfidence: Number((result.goalHintConfidence ?? 0).toFixed(3)),
        goalOptionsCountPassedToIntent: result.routingMetadata.goalOptionsCountPassedToIntent,
        lexicalGoalTop1Score:
          typeof result.routingMetadata.lexicalGoalTop1Score === 'number'
            ? Number(result.routingMetadata.lexicalGoalTop1Score.toFixed(3))
            : undefined,
        lexicalGoalGapTop1Top2:
          typeof result.routingMetadata.lexicalGoalGapTop1Top2 === 'number'
            ? Number(result.routingMetadata.lexicalGoalGapTop1Top2.toFixed(3))
            : undefined,
        intentEvidenceCount: result.routingMetadata.intentEvidenceCount,
        intentEvidenceAnchored: result.routingMetadata.intentEvidenceAnchored,
        structuredFactEnhancementTriggered: result.routingMetadata.structuredFactEnhancementTriggered,
        structuredFactEnhancementLatencyMs: result.routingMetadata.structuredFactEnhancementLatencyMs,
        intentGatePassed: null,
        topCandidates,
        topSopGapTop1Top2:
          typeof result.routingMetadata.topSopGapTop1Top2 === 'number'
            ? Number(result.routingMetadata.topSopGapTop1Top2.toFixed(3))
            : undefined,
        scenarioCatalogCountUsed: result.routingMetadata.scenarioCatalogCountUsed,
        scenarioFactConflictCount: result.routingMetadata.scenarioFactConflictCount,
        decisionAction: result.nextAction,
        decisionConfidence: Number((result.confidence ?? 0).toFixed(3)),
        decisionReasonCode,
        decisionReasonCodes,
        clarificationInfoGainScore:
          typeof result.routingMetadata.clarificationInfoGainScore === 'number'
            ? Number(result.routingMetadata.clarificationInfoGainScore.toFixed(3))
            : undefined,
        clarificationSuppressed: result.routingMetadata.clarificationSuppressed,
        clarificationSuppressedReason: result.routingMetadata.clarificationSuppressedReason,
        finalRecommendation: result.finalRecommendation,
        clarifyRoundsUsed,
        clarifyBudget,
        latencyMs: Date.now() - startedAt,
        traceId,
        missCandidate: missDetection.missCandidate,
        missReasonCodes: missDetection.missReasonCodes,
      });
      auditEventId = auditEvent.eventId;
    } catch (error) {
      this.logger.warn(
        `[turn:audit:fail] session=${command.sessionId} turn=${turn} workflow=${workflowMode} error=${(error as Error).message}`,
      );
    }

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
        reasonCode: decisionReasonCode,
        reasonCodes: decisionReasonCodes,
      },
      routing: {
        ...(result.inputClass ? { inputClass: result.inputClass } : {}),
        deviceType: result.sessionFacts.deviceType,
        clarifyRoundsUsed,
        clarifyBudget,
        intentGatePassed: null,
      },
      audit: {
        ...(auditEventId ? { eventId: auditEventId } : {}),
        missCandidate: missDetection.missCandidate,
        missReasonCodes: missDetection.missReasonCodes,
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

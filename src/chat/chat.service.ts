import { Inject, Injectable, Logger } from '@nestjs/common';

import { KnowledgeService } from '../knowledge/knowledge.service';
import { LangfuseService } from '../observability/langfuse.service';
import { initialWorkflowState, SopWorkflowState } from '../workflow/sop-workflow.state';
import { SessionStoreService } from '../workflow/session-store.service';
import { SopWorkflowFactory } from '../workflow/sop-workflow.factory';
import { ChatTurnDto } from './dto/chat-turn.dto';

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    @Inject(KnowledgeService) private readonly knowledgeService: KnowledgeService,
    @Inject(LangfuseService) private readonly langfuseService: LangfuseService,
    @Inject(SessionStoreService) private readonly sessionStoreService: SessionStoreService,
    @Inject(SopWorkflowFactory) private readonly workflowFactory: SopWorkflowFactory,
  ) {}

  async handleTurn(dto: ChatTurnDto) {
    const startedAt = Date.now();
    const graph = this.workflowFactory.getGraph();

    const previous = this.sessionStoreService.get(dto.sessionId) ?? initialWorkflowState(dto.sessionId);
    const turn = previous.conversation.filter((item) => item.role === 'user').length + 1;
    this.logger.log(
      `[turn:start] session=${dto.sessionId} turn=${turn} msg="${truncateForLog(dto.message)}" pendingScenario=${previous.pendingQuestion?.scenarioName ?? 'none'}`,
    );

    const { trace, traceId } = this.langfuseService.startTrace({
      sessionId: dto.sessionId,
      userMessage: dto.message,
      stateSnapshot: {
        pendingQuestion: previous.pendingQuestion,
        answeredScenarios: previous.answeredScenarios,
        conversationLength: previous.conversation.length,
      },
    });

    const input: SopWorkflowState = {
      ...previous,
      trace,
      traceId,
      userMessage: dto.message,
    };

    let result: SopWorkflowState;
    try {
      result = (await graph.invoke(input)) as SopWorkflowState;
    } catch (error) {
      this.logger.error(
        `[turn:fail] session=${dto.sessionId} turn=${turn} durationMs=${Date.now() - startedAt} error=${(error as Error).message}`,
      );
      throw error;
    }

    const persisted = stripTransientState(result);
    this.sessionStoreService.set(dto.sessionId, persisted);

    this.langfuseService.endTrace(trace, {
      reply: result.responseText,
      done: result.done,
      nextAction: result.nextAction,
      confidence: result.confidence,
      finalRecommendation: result.finalRecommendation,
    });

    await this.langfuseService.flush();
    this.logger.log(
      `[turn:end] session=${dto.sessionId} turn=${turn} durationMs=${Date.now() - startedAt} done=${result.done} intent="${truncateForLog(result.inferredIntent)}" goalHint="${truncateForLog(result.goalHint)}" topSop=${result.sopCandidates[0]?.sopId ?? 'none'} pendingScenario=${result.pendingQuestion?.scenarioName ?? 'none'}`,
    );

    return {
      sessionId: dto.sessionId,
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
      topCandidates: result.sopCandidates.slice(0, 3).map((candidate) => ({
        goal: candidate.goal,
        sopId: candidate.sopId,
        sopTitle: candidate.sopTitle,
        score: Number(candidate.score.toFixed(3)),
      })),
      knowledgeSummary: this.knowledgeService.getSummary(),
    };
  }

  resetSession(sessionId: string) {
    this.sessionStoreService.reset(sessionId);
    return {
      sessionId,
      reset: true,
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

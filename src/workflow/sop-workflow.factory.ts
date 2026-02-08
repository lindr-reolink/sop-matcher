import { Inject, Injectable } from '@nestjs/common';
import { Annotation, END, START, StateGraph } from '@langchain/langgraph';

import { SopCandidate, SopConfig } from '../knowledge/knowledge.types';
import { KnowledgeService } from '../knowledge/knowledge.service';
import { MinimaxService, ScenarioCatalogItem, ScenarioFactMatch } from '../llm/minimax.service';
import { LangfuseService } from '../observability/langfuse.service';
import {
  appendAssistantTurn,
  FinalRecommendation,
  NextAction,
  formatScenarioQuestion,
  SopWorkflowState,
} from './sop-workflow.state';

/**
 * 工作流决策阈值配置。
 * 调整这些值即可控制 finalize / clarify / fallback 的激进程度。
 */
const DECISION_RULES = {
  strongScore: 0.58,
  strongGap: 0.08,
  relaxedScore: 0.42,
  relaxedGap: 0.03,
  fallbackLowScore: 0.28,
  topCandidateWindow: 5,
  goalCandidateTopK: 8,
  lexicalGoalTopK: 10,
  intentGoalOptionsTopK: 12,
  sopCandidateTopK: 12,
} as const;

const WorkflowAnnotation = Annotation.Root({
  sessionId: Annotation<string>({ reducer: (_x, y) => y, default: () => '' }),
  trace: Annotation<any>({ reducer: (_x, y) => y, default: () => null }),
  traceId: Annotation<string>({ reducer: (_x, y) => y, default: () => '' }),

  userMessage: Annotation<string>({ reducer: (_x, y) => y, default: () => '' }),
  conversation: Annotation<SopWorkflowState['conversation']>({ reducer: (_x, y) => y, default: () => [] }),

  answeredScenarios: Annotation<Record<string, string>>({ reducer: (_x, y) => y, default: () => ({}) }),
  pendingQuestion: Annotation<SopWorkflowState['pendingQuestion']>({ reducer: (_x, y) => y, default: () => null }),
  skipIntentInference: Annotation<boolean>({ reducer: (_x, y) => y, default: () => false }),

  inferredIntent: Annotation<string>({ reducer: (_x, y) => y, default: () => '' }),
  intentConfidence: Annotation<number>({ reducer: (_x, y) => y, default: () => 0 }),
  intentEvidence: Annotation<string[]>({ reducer: (_x, y) => y, default: () => [] }),
  goalHint: Annotation<string>({ reducer: (_x, y) => y, default: () => '' }),
  goalHintConfidence: Annotation<number>({ reducer: (_x, y) => y, default: () => 0 }),

  goalCandidates: Annotation<SopWorkflowState['goalCandidates']>({ reducer: (_x, y) => y, default: () => [] }),
  sopCandidates: Annotation<SopWorkflowState['sopCandidates']>({ reducer: (_x, y) => y, default: () => [] }),

  nextAction: Annotation<NextAction>({ reducer: (_x, y) => y, default: () => 'fallback' }),
  retryPendingQuestion: Annotation<boolean>({ reducer: (_x, y) => y, default: () => false }),

  responseText: Annotation<string>({ reducer: (_x, y) => y, default: () => '' }),
  done: Annotation<boolean>({ reducer: (_x, y) => y, default: () => false }),
  finalRecommendation: Annotation<FinalRecommendation | null>({ reducer: (_x, y) => y, default: () => null }),
  confidence: Annotation<number>({ reducer: (_x, y) => y, default: () => 0 }),
});

@Injectable()
export class SopWorkflowFactory {
  private readonly app: any;

  constructor(
    @Inject(KnowledgeService) private readonly knowledgeService: KnowledgeService,
    @Inject(MinimaxService) private readonly minimaxService: MinimaxService,
    @Inject(LangfuseService) private readonly langfuseService: LangfuseService,
  ) {
    this.app = this.buildGraph();
  }

  getGraph() {
    return this.app;
  }

  /**
   * LangGraph 主流程构建。
   * 核心步骤：
   * 1) 追加用户输入
   * 2) 处理待澄清场景槽位
   * 3) 推理意图
   * 4) 召回并排序候选
   * 5) 决策下一步：finalize / clarify / fallback
   */
  private buildGraph() {
    return new StateGraph(WorkflowAnnotation)
      // 输入状态更新
      .addNode('appendUserMessage', this.appendUserMessageNode.bind(this))
      // 待澄清场景槽位填充
      .addNode('resolvePendingScenario', this.resolvePendingScenarioNode.bind(this))
      .addNode('emitRetryPrompt', this.emitRetryPromptNode.bind(this))
      // 意图推理与检索
      .addNode('inferIntent', this.inferIntentNode.bind(this))
      .addNode('retrieveCandidates', this.retrieveCandidatesNode.bind(this))
      // 决策与回复生成
      .addNode('decideNextStep', this.decideNextStepNode.bind(this))
      .addNode('askClarification', this.askClarificationNode.bind(this))
      .addNode('finalizeRecommendation', this.finalizeRecommendationNode.bind(this))
      .addNode('fallbackResponse', this.fallbackResponseNode.bind(this))
      // 流程连线
      .addEdge(START, 'appendUserMessage')
      .addEdge('appendUserMessage', 'resolvePendingScenario')
      .addConditionalEdges('resolvePendingScenario', this.routeAfterPendingScenario.bind(this))
      .addEdge('emitRetryPrompt', END)
      .addEdge('inferIntent', 'retrieveCandidates')
      .addEdge('retrieveCandidates', 'decideNextStep')
      .addConditionalEdges('decideNextStep', this.routeAfterDecision.bind(this))
      .addEdge('askClarification', END)
      .addEdge('finalizeRecommendation', END)
      .addEdge('fallbackResponse', END)
      .compile();
  }

  /** 将当前用户输入写入会话状态，并重置本轮临时标记。 */
  private async appendUserMessageNode(state: SopWorkflowState) {
    const span = this.langfuseService.startSpan(state.trace, 'graph.append_user_message', {
      userMessage: state.userMessage,
    });

    const conversation = [
      ...state.conversation,
      {
        role: 'user',
        content: state.userMessage,
        at: new Date().toISOString(),
      },
    ] as SopWorkflowState['conversation'];

    this.langfuseService.endSpan(span, { conversationLength: conversation.length });

    return {
      conversation,
      responseText: '',
      done: false,
      finalRecommendation: null,
      retryPendingQuestion: false,
      skipIntentInference: false,
      nextAction: 'fallback' as NextAction,
    };
  }

  /**
   * 解析待澄清场景槽位。
   * 优先使用确定性解析（序号/精确匹配/模糊匹配），失败后回退到 LLM 分类。
   */
  private async resolvePendingScenarioNode(state: SopWorkflowState) {
    const span = this.langfuseService.startSpan(state.trace, 'graph.resolve_pending_scenario', {
      pendingQuestion: state.pendingQuestion,
    });

    if (!state.pendingQuestion) {
      this.langfuseService.endSpan(span, { skipped: true });
      return { retryPendingQuestion: false };
    }

    const { scenarioName, options } = state.pendingQuestion;

    let selectedOption = pickOptionFromUserMessage(state.userMessage, options);
    let confidence = selectedOption ? 0.9 : 0;

    if (!selectedOption) {
      const llmResult = await this.minimaxService.classifyScenarioAnswer({
        trace: state.trace,
        sessionId: state.sessionId,
        traceId: state.traceId,
        scenarioName,
        options,
        userAnswer: state.userMessage,
      });
      selectedOption = llmResult.selectedOption;
      confidence = llmResult.confidence;
    }

    if (selectedOption && confidence >= 0.5) {
      const answeredScenarios = {
        ...state.answeredScenarios,
        [scenarioName]: selectedOption,
      };
      const skipIntentInference = isLikelySlotOnlyReply(state.userMessage, options);

      this.langfuseService.endSpan(span, {
        resolved: true,
        scenarioName,
        selectedOption,
        confidence,
        skipIntentInference,
      });

      return {
        answeredScenarios,
        pendingQuestion: null,
        retryPendingQuestion: false,
        skipIntentInference,
      };
    }

    const retryText = buildPendingScenarioRetryText(scenarioName, options);
    this.langfuseService.endSpan(span, { resolved: false, confidence });

    return {
      retryPendingQuestion: true,
      responseText: retryText,
      done: false,
      nextAction: 'clarify' as NextAction,
    };
  }

  /** 当前槽位回答无法映射到选项时，输出重试提示。 */
  private async emitRetryPromptNode(state: SopWorkflowState) {
    return {
      conversation: appendAssistantTurn(state, state.responseText),
      done: false,
    };
  }

  /**
   * 推理当前意图与目标提示（goal hint）。
   * 对于仅槽位短回复，跳过意图模型，避免语义漂移与额外耗时。
   */
  private async inferIntentNode(state: SopWorkflowState) {
    const span = this.langfuseService.startSpan(state.trace, 'graph.infer_intent');

    if (state.skipIntentInference && state.inferredIntent) {
      this.langfuseService.endSpan(span, {
        skipped: true,
        reason: 'slot_only_reply',
        inferredIntent: state.inferredIntent,
      });
      return { skipIntentInference: false };
    }

    const recentConversation = buildRecentConversation(state.conversation, 6);
    const recentUserFacts = buildRecentUserFacts(state.conversation, 4, '\n');
    const confirmedScenarioFacts = buildScenarioFacts(state.answeredScenarios, ': ', '；');

    const goalOptionQuery = [state.userMessage, recentUserFacts, confirmedScenarioFacts].filter(Boolean).join(' ');
    const goalOptions = this.knowledgeService
      .rankGoals(goalOptionQuery, DECISION_RULES.intentGoalOptionsTopK)
      .map((item) => item.goal);

    const intent = await this.minimaxService.inferCoreIntent({
      trace: state.trace,
      sessionId: state.sessionId,
      traceId: state.traceId,
      userMessage: state.userMessage,
      recentConversation,
      answeredScenarios: state.answeredScenarios,
      goalOptions,
    });

    this.langfuseService.endSpan(span, intent);

    return {
      inferredIntent: intent.coreIntent,
      intentConfidence: intent.intentConfidence,
      intentEvidence: intent.evidence,
      goalHint: intent.goalHint,
      goalHintConfidence: intent.goalHintConfidence,
      skipIntentInference: false,
    };
  }

  /** 基于会话上下文构建检索查询，并产出 goal/SOP 排序候选。 */
  private async retrieveCandidatesNode(state: SopWorkflowState) {
    const span = this.langfuseService.startSpan(state.trace, 'graph.retrieve_candidates');

    const recentConversation = buildRecentConversation(state.conversation, 6);
    const recentUserFacts = buildRecentUserFacts(state.conversation, 4, ' ');
    const confirmedScenarioFacts = buildScenarioFacts(state.answeredScenarios, ' ', ' ');
    const query = [state.userMessage, recentUserFacts, confirmedScenarioFacts, state.inferredIntent, state.goalHint]
      .filter(Boolean)
      .join(' ')
      .trim();

    const lexicalGoalCandidates = this.knowledgeService.rankGoals(query, DECISION_RULES.lexicalGoalTopK);
    const goalCandidates = this.knowledgeService.boostGoalCandidates(
      lexicalGoalCandidates,
      state.goalHint,
      state.goalHintConfidence,
      DECISION_RULES.goalCandidateTopK,
    );
    const topGoal = goalCandidates[0]?.goal ?? '';
    const topGoalSops = topGoal ? this.knowledgeService.getSopsByGoal(topGoal) : [];
    const scenarioCatalog = buildScenarioCatalogFromSops(topGoalSops);
    const extractedScenarioFacts = await this.minimaxService.extractScenarioFacts({
      trace: state.trace,
      sessionId: state.sessionId,
      traceId: state.traceId,
      userMessage: state.userMessage,
      recentConversation,
      answeredScenarios: state.answeredScenarios,
      scenarioCatalog,
    });
    const mergedAnsweredScenarios = mergeScenarioFacts(state.answeredScenarios, extractedScenarioFacts);

    const sopCandidates = this.knowledgeService
      .rankSops(goalCandidates, mergedAnsweredScenarios)
      .slice(0, DECISION_RULES.sopCandidateTopK);

    this.langfuseService.endSpan(span, {
      query,
      topGoal: goalCandidates[0],
      topSop: sopCandidates[0],
      scenarioCatalogSize: scenarioCatalog.length,
      extractedScenarioFacts,
      answeredScenariosBefore: state.answeredScenarios,
      answeredScenariosAfter: mergedAnsweredScenarios,
    });

    return { goalCandidates, sopCandidates, answeredScenarios: mergedAnsweredScenarios };
  }

  /**
   * 决策网关：
   * - finalize：置信度和区分度满足阈值
   * - clarify：继续追问区分度最高的场景
   * - fallback：证据冲突或证据不足
   */
  private async decideNextStepNode(state: SopWorkflowState) {
    const span = this.langfuseService.startSpan(state.trace, 'graph.decide_next_step');

    const rankedCandidates = rankByConflictPreference(state.sopCandidates);
    const top = rankedCandidates[0];
    const second = rankedCandidates[1];

    if (!top) {
      this.langfuseService.endSpan(span, { path: 'fallback.no_candidates' });
      return { nextAction: 'fallback' as NextAction, confidence: 0 };
    }

    const topWindow = rankedCandidates.slice(0, DECISION_RULES.topCandidateWindow);

    if (shouldFallbackForNoSelectedValueMatch(rankedCandidates, state.answeredScenarios)) {
      this.langfuseService.endSpan(span, {
        path: 'fallback.no_selected_value_match',
        answeredScenarios: state.answeredScenarios,
        topWindow,
      });
      return { nextAction: 'fallback' as NextAction, confidence: top.score };
    }

    if (isAllLowOrConflicted(topWindow, DECISION_RULES.fallbackLowScore)) {
      this.langfuseService.endSpan(span, { path: 'fallback.conflicted', topWindow });
      return { nextAction: 'fallback' as NextAction, confidence: top.score };
    }

    const clarification = this.knowledgeService.pickBestClarificationQuestion(rankedCandidates, state.answeredScenarios);
    const gap = top.score - (second?.score ?? 0);

    if (shouldFinalize(top, gap, clarification)) {
      const recommendation: FinalRecommendation = {
        goal: top.goal,
        sopId: top.sopId,
        sopTitle: top.sopTitle,
        confidence: round(top.score),
        reasoning: [
          `核心意图匹配: ${state.inferredIntent || state.userMessage}`,
          `目标匹配: ${top.goal}`,
          `场景匹配得分: ${round(top.scenarioMatchScore)}`,
          `候选区分度: ${round(gap)}`,
        ],
      };

      this.langfuseService.endSpan(span, { path: 'finalize', recommendation });
      return {
        nextAction: 'finalize' as NextAction,
        finalRecommendation: recommendation,
        confidence: top.score,
      };
    }

    if (clarification) {
      const responseText = formatScenarioQuestion(clarification.name, clarification.options);
      this.langfuseService.endSpan(span, {
        path: 'clarify',
        scenario: clarification.name,
      });

      return {
        nextAction: 'clarify' as NextAction,
        pendingQuestion: {
          scenarioName: clarification.name,
          options: clarification.options,
          askedAt: new Date().toISOString(),
        },
        responseText,
        confidence: top.score,
      };
    }

    this.langfuseService.endSpan(span, { path: 'fallback.low_confidence', top });
    return { nextAction: 'fallback' as NextAction, confidence: top.score };
  }

  /** 生成澄清问题回复，继续收集场景槽位。 */
  private async askClarificationNode(state: SopWorkflowState) {
    const responseText = state.responseText || '我需要补充一个关键条件来继续匹配 SOP。';
    return {
      responseText,
      conversation: appendAssistantTurn(state, responseText),
      done: false,
    };
  }

  /** 生成最终推荐回复（含置信度与备选项）。 */
  private async finalizeRecommendationNode(state: SopWorkflowState) {
    const recommendation = state.finalRecommendation;
    const alternatives = state.sopCandidates.slice(1, 3);

    const lines = [
      '我是 Reolink 技术支持工程师，基于当前信息我的判断如下：',
      `核心意图：${state.inferredIntent || state.userMessage}`,
      `最匹配 SOP：${recommendation?.sopTitle}（ID: ${recommendation?.sopId}）`,
      `匹配目标：${recommendation?.goal}`,
      `当前置信度：${round(state.confidence)}`,
    ];

    if (alternatives.length > 0) {
      lines.push(
        `备选 SOP：${alternatives
          .map((item) => `${item.sopTitle}(ID:${item.sopId}, 分数:${round(item.score)})`)
          .join('；')}`,
      );
    }

    lines.push('如判断不符合，请回复“不是这个问题”，我会继续追问并重新匹配。');

    const responseText = lines.join('\n');
    return {
      responseText,
      conversation: appendAssistantTurn(state, responseText),
      done: true,
    };
  }

  /** 当前证据无法安全命中单一 SOP 时，生成兜底引导回复。 */
  private async fallbackResponseNode(state: SopWorkflowState) {
    const topGoalHint = state.goalCandidates[0]?.goal;
    const confirmedFacts = buildScenarioFacts(state.answeredScenarios, ': ', '；');
    const hasSelectedValueMatch = state.sopCandidates.some((candidate) => candidate.matchedScenarioCount > 0);

    const lines = [
      '我是 Reolink 技术支持工程师。当前信息还不足以精确命中 SOP。',
      topGoalHint ? `当前判定的问题方向：${topGoalHint}` : '',
      confirmedFacts ? `已确认信息：${confirmedFacts}` : '',
      confirmedFacts && !hasSelectedValueMatch
        ? '当前已确认场景与候选 SOP 的预期场景值不一致，请补充更具体故障表现。'
        : '',
      '请再补充 1-2 条关键信息：',
      '1) 设备型号 + 当前供电方式（电池/DC/Solar）',
      '2) 按下 Reset / 开机键 后是否有语音播报或指示灯变化',
    ];

    const responseText = lines.filter(Boolean).join('\n');
    return {
      responseText,
      conversation: appendAssistantTurn(state, responseText),
      done: false,
    };
  }

  /** 待澄清场景解析后的分支路由。 */
  private routeAfterPendingScenario(state: SopWorkflowState) {
    return state.retryPendingQuestion ? 'emitRetryPrompt' : 'inferIntent';
  }

  /** 决策节点后的分支路由。 */
  private routeAfterDecision(state: SopWorkflowState) {
    if (state.nextAction === 'finalize') {
      return 'finalizeRecommendation';
    }
    if (state.nextAction === 'clarify') {
      return 'askClarification';
    }
    return 'fallbackResponse';
  }
}

/** finalize 判定条件，包含严格模式与宽松模式。 */
function shouldFinalize(
  top: SopCandidate,
  gap: number,
  clarification: ReturnType<KnowledgeService['pickBestClarificationQuestion']>,
): boolean {
  const strongEnough =
    top.score >= DECISION_RULES.strongScore &&
    gap >= DECISION_RULES.strongGap &&
    top.conflictScenarios.length === 0 &&
    top.missingScenarios.length === 0;

  const goodEnoughWithoutMoreQuestion =
    !clarification &&
    top.score >= DECISION_RULES.relaxedScore &&
    gap >= DECISION_RULES.relaxedGap &&
    top.conflictScenarios.length === 0;

  return strongEnough || goodEnoughWithoutMoreQuestion;
}

/** 用户已提供场景值，但候选无任何 selected_value 命中时触发 fallback。 */
function shouldFallbackForNoSelectedValueMatch(candidates: SopCandidate[], answeredScenarios: Record<string, string>) {
  const answeredScenarioCount = Object.keys(answeredScenarios).length;
  if (answeredScenarioCount === 0) {
    return false;
  }
  return !candidates.some((candidate) => candidate.matchedScenarioCount > 0);
}

/** 当前可见候选是否全部低分或冲突严重。 */
function isAllLowOrConflicted(candidates: SopCandidate[], minScore: number): boolean {
  return candidates.every((candidate) => candidate.score < minScore || candidate.conflictScenarios.length > 0);
}

/** 优先保留“场景无冲突”的候选集合。 */
function rankByConflictPreference(candidates: SopCandidate[]) {
  const conflictFree = candidates.filter((candidate) => candidate.conflictScenarios.length === 0);
  return conflictFree.length > 0 ? conflictFree : candidates;
}

function buildScenarioCatalogFromSops(sops: SopConfig[]): ScenarioCatalogItem[] {
  const output: ScenarioCatalogItem[] = [];
  for (const sop of sops) {
    for (const scenario of sop.scenarios ?? []) {
      output.push({
        sopId: sop.sop_id,
        sopTitle: sop.sop_title,
        scenarioName: scenario.scenario_name,
        selectedValue: scenario.selected_value,
        availableOptions: Array.from(new Set([...(scenario.available_options ?? []), scenario.selected_value])),
      });
    }
  }
  return output;
}

function mergeScenarioFacts(
  answeredScenarios: Record<string, string>,
  extractedScenarioFacts: ScenarioFactMatch[],
): Record<string, string> {
  const merged = { ...answeredScenarios };
  for (const fact of extractedScenarioFacts) {
    if (fact.confidence < 0.6) {
      continue;
    }

    const existing = merged[fact.scenarioName];
    if (!existing) {
      merged[fact.scenarioName] = fact.selectedValue;
      continue;
    }

    if (normalizeScenarioValue(existing) === normalizeScenarioValue(fact.selectedValue)) {
      continue;
    }
  }

  return merged;
}

/** 构建用于意图推理的精简会话文本。 */
function buildRecentConversation(conversation: SopWorkflowState['conversation'], takeLast: number) {
  return conversation
    .slice(-takeLast)
    .map((turn) => `${turn.role}: ${turn.content}`)
    .join('\n');
}

function normalizeScenarioValue(value: string): string {
  return value
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[，。！？,.!?、:：;；"'“”‘’()（）\[\]{}]/g, '');
}

/** 提取最近用户事实，用于拼接检索查询。 */
function buildRecentUserFacts(conversation: SopWorkflowState['conversation'], takeLast: number, separator: string) {
  return conversation
    .filter((turn) => turn.role === 'user')
    .slice(-takeLast)
    .map((turn) => turn.content)
    .join(separator);
}

/** 将已确认场景序列化为文本事实。 */
function buildScenarioFacts(answeredScenarios: Record<string, string>, kvSeparator: string, pairSeparator: string) {
  return Object.entries(answeredScenarios)
    .map(([key, value]) => `${key}${kvSeparator}${value}`)
    .join(pairSeparator);
}

/** 待澄清场景解析失败时的标准重试话术模板。 */
function buildPendingScenarioRetryText(scenarioName: string, options: string[]) {
  return [
    `我是 Reolink 技术支持工程师，我还不能准确判断你在“${scenarioName}”上的选择。`,
    ...options.map((option, idx) => `${idx + 1}. ${option}`),
    '请回复选项文字或数字序号，我会继续为你定位。',
  ].join('\n');
}

/** 数值展示辅助函数（保留两位小数）。 */
function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/** 尝试将用户原始回复映射到某个选项（确定性优先）。 */
function pickOptionFromUserMessage(userMessage: string, options: string[]): string | null {
  const trimmed = userMessage.trim();

  const index = Number(trimmed);
  if (!Number.isNaN(index) && index >= 1 && index <= options.length) {
    return options[index - 1];
  }

  const exact = options.find((option) => option === trimmed);
  if (exact) {
    return exact;
  }

  const fuzzy = options
    .map((option) => ({ option, score: overlapScore(trimmed, option) }))
    .sort((a, b) => b.score - a.score)[0];

  if (!fuzzy || fuzzy.score < 0.25) {
    return null;
  }

  return fuzzy.option;
}

/** 识别“短槽位回复”，用于跳过昂贵的意图推理调用。 */
function isLikelySlotOnlyReply(userMessage: string, options: string[]): boolean {
  const trimmed = userMessage.trim();
  if (!trimmed) {
    return false;
  }

  const numeric = Number(trimmed);
  if (!Number.isNaN(numeric) && numeric >= 1 && numeric <= options.length) {
    return true;
  }

  if (options.includes(trimmed)) {
    return true;
  }

  return trimmed.length <= 12;
}

/** 选项匹配的字符重叠相似度，适配中英文短文本。 */
function overlapScore(a: string, b: string): number {
  const x = normalizeText(a);
  const y = normalizeText(b);
  if (!x || !y) {
    return 0;
  }
  if (x === y) {
    return 1;
  }

  let hit = 0;
  for (const char of x) {
    if (y.includes(char)) {
      hit += 1;
    }
  }

  return hit / Math.max(Math.min(x.length, y.length), 1);
}

/** 文本归一化，提升模糊匹配稳定性。 */
function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[，。！？,.!?、:：;；"'“”‘’()（）\[\]{}]/g, '');
}

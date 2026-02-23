import { ConversationPlanResult } from '../conversation.models';

export type FallbackPolicyInput = {
  plannerResult: ConversationPlanResult | null;
  topGoalHint?: string;
  confirmedFacts?: string;
  hasSelectedValueMatch?: boolean;
};

export type FallbackPolicyDecision = {
  responseText: string;
  source: 'planner' | 'template';
};

export type RecommendationResponseInput = {
  sopTitle: string;
  goal?: string;
};

export function decideFallbackResponse(input: FallbackPolicyInput): FallbackPolicyDecision {
  if (shouldUsePlannerDraft(input.plannerResult)) {
    return {
      responseText: input.plannerResult!.replyDraft.trim(),
      source: 'planner',
    };
  }

  const lines = [
    '我是 Reolink 技术支持工程师。为确保一次命中正确 SOP，我还需要补齐几个关键信息。',
    input.topGoalHint ? `当前判定的问题方向：${input.topGoalHint}` : '',
    input.confirmedFacts ? `已确认信息：${input.confirmedFacts}` : '',
    input.confirmedFacts && input.hasSelectedValueMatch === false
      ? '当前已确认场景与候选 SOP 的预期场景值不一致，请补充更具体故障表现。'
      : '',
    '请按这个格式补充，我会立刻继续定位：',
    '1) 设备信息：型号 + 供电方式（电池/DC/Solar）',
    '2) 故障现象：具体表现（例如无法连接/不能开机/预览卡顿）',
    '3) 现场信号：语音播报/错误提示/指示灯变化（任选其一）',
  ];

  return {
    responseText: lines.filter(Boolean).join('\n'),
    source: 'template',
  };
}

export function buildCustomerFacingRecommendationResponse(input: RecommendationResponseInput): string {
  const lines = [
    '我是 Reolink 技术支持工程师。',
    `根据你提供的信息，我建议先按「${input.sopTitle}」这份排障步骤处理。`,
    input.goal ? `对应的问题方向是：${input.goal}。` : '',
    '如果你愿意，我可以继续按这份 SOP 一步一步带你排查。',
    '如果这不是你的问题，请直接回复“不是这个问题”，我会马上重新定位。',
  ];

  return lines.filter(Boolean).join('\n');
}

function shouldUsePlannerDraft(plan: ConversationPlanResult | null): boolean {
  if (!plan?.replyDraft?.trim()) {
    return false;
  }

  if (plan.confidence < 0.55) {
    return false;
  }

  if (plan.proposedAction === 'guide') {
    return true;
  }

  return plan.intentType === 'onboarding' || plan.intentType === 'meta' || plan.intentType === 'greeting';
}

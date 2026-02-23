import { ConversationPlanResult } from '../conversation.models';

export type FallbackPolicyInput = {
  plannerResult: ConversationPlanResult | null;
  topGoalHint?: string;
  confirmedFacts?: string;
  hasSelectedValueMatch?: boolean;
  includeIntroduction?: boolean;
};

export type FallbackPolicyDecision = {
  responseText: string;
  source: 'planner' | 'template';
};

export type RecommendationResponseInput = {
  sopTitle: string;
  goal?: string;
  includeIntroduction?: boolean;
};

export function decideFallbackResponse(input: FallbackPolicyInput): FallbackPolicyDecision {
  if (shouldUsePlannerDraft(input.plannerResult)) {
    return {
      responseText: input.plannerResult!.replyDraft.trim(),
      source: 'planner',
    };
  }

  const includeIntroduction = input.includeIntroduction ?? true;
  const lines = [
    includeIntroduction ? '我是 Reolink 技术支持工程师。' : '',
    '为了继续定位，我还需要补充一点信息。',
    '请再描述一下当前故障现象（最好带上错误提示、指示灯变化或你已尝试过的操作结果）。',
  ];

  return {
    responseText: lines.filter(Boolean).join('\n'),
    source: 'template',
  };
}

export function buildCustomerFacingRecommendationResponse(input: RecommendationResponseInput): string {
  const includeIntroduction = input.includeIntroduction ?? true;
  const lines = [
    includeIntroduction ? '我是 Reolink 技术支持工程师。' : '',
    `建议先按「${input.sopTitle}」这份排查步骤处理。`,
    input.goal ? `当前判断的问题方向是：${input.goal}。` : '',
    '如果不是这个问题，直接回复“不是这个问题”，我会重新定位。',
  ];

  return lines.filter(Boolean).join('\n');
}

function shouldUsePlannerDraft(plan: ConversationPlanResult | null): boolean {
  if (!plan?.replyDraft?.trim()) {
    return false;
  }
  if (plan.intentType === 'troubleshoot') {
    if (plan.confidence < 0.55) {
      return false;
    }
    return plan.proposedAction === 'collect_info' || plan.proposedAction === 'continue_troubleshoot';
  }
  if (plan.confidence < 0.7) {
    return false;
  }
  return plan.intentType === 'onboarding' || plan.intentType === 'meta' || plan.intentType === 'greeting';
}

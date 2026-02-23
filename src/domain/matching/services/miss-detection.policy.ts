import { DecisionReasonCode, MissReasonCode } from '../../ops/ops.models';

export type MissDetectionInput = {
  decisionAction: 'clarify' | 'finalize' | 'fallback';
  decisionReasonCode: DecisionReasonCode;
  decisionReasonCodes: DecisionReasonCode[];
  clarifyRoundsUsed: number;
  clarifyBudget: number;
};

export type MissDetectionResult = {
  missCandidate: boolean;
  missReasonCodes: MissReasonCode[];
};

export function detectMissCandidate(input: MissDetectionInput): MissDetectionResult {
  const reasons = new Set<MissReasonCode>();

  if (input.decisionAction === 'fallback') {
    reasons.add('FALLBACK');
  }

  if (input.clarifyRoundsUsed >= input.clarifyBudget && input.decisionAction !== 'finalize') {
    reasons.add('BUDGET_EXHAUSTED');
  }

  if (
    input.decisionReasonCode === 'FALLBACK_LOW_CONFIDENCE' ||
    input.decisionReasonCodes.includes('FALLBACK_LOW_CONFIDENCE')
  ) {
    reasons.add('LOW_CONFIDENCE');
  }

  if (input.decisionReasonCode === 'FALLBACK_NO_CANDIDATE' || input.decisionReasonCodes.includes('FALLBACK_NO_CANDIDATE')) {
    reasons.add('NO_CANDIDATE');
  }

  if (
    input.decisionReasonCode === 'FALLBACK_NO_SCENARIO_MATCH' ||
    input.decisionReasonCodes.includes('FALLBACK_NO_SCENARIO_MATCH')
  ) {
    reasons.add('NO_SCENARIO_MATCH');
  }

  return {
    missCandidate: reasons.size > 0,
    missReasonCodes: Array.from(reasons),
  };
}

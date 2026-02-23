import { InputClass, InputClassificationReasonCode } from '../../ops/ops.models';

export type InputClassificationInput = {
  userMessage: string;
  pendingQuestion: { scenarioName: string; options: string[] } | null;
  answeredScenarios: Record<string, string>;
  recentConversation?: Array<{ role: 'user' | 'assistant'; content: string }>;
};

export type InputClassificationResult = {
  inputClass: InputClass;
  reasonCodes: InputClassificationReasonCode[];
};

const NON_TROUBLESHOOT_HINTS = [/^hi$/i, /^hello$/i, /^hey$/i, /谢谢|thanks?/i, /你是谁|who are you/i];
const DEVICE_HINTS = [/battery|poe|nvr|hub|dc\b/i, /电池|录像机|poe|有线|摄像头/i, /[A-Z]{1,4}\d{2,}/];
const SYMPTOM_HINTS = [/连不上|无法连接|不工作|不能录像|充不了电|离线|看不到/i, /can't|cannot|won't|offline|not work|no video|record/i];

export function classifyClassicInput(input: InputClassificationInput): InputClassificationResult {
  const text = String(input.userMessage ?? '').trim();
  if (!text) {
    return { inputClass: 'C', reasonCodes: ['LOW_INFORMATION'] };
  }

  if (input.pendingQuestion) {
    return { inputClass: 'B', reasonCodes: ['HAS_PENDING_QUESTION'] };
  }

  if (NON_TROUBLESHOOT_HINTS.some((pattern) => pattern.test(text))) {
    return { inputClass: 'C', reasonCodes: ['NON_TROUBLESHOOT'] };
  }

  const hasDeviceHint = DEVICE_HINTS.some((pattern) => pattern.test(text));
  const hasSymptomHint = SYMPTOM_HINTS.some((pattern) => pattern.test(text));

  if (hasDeviceHint && hasSymptomHint) {
    return { inputClass: 'A', reasonCodes: ['HAS_DEVICE_AND_SYMPTOM'] };
  }

  if (hasSymptomHint || Object.keys(input.answeredScenarios).length > 0) {
    return { inputClass: 'B', reasonCodes: ['HAS_SYMPTOM_ONLY'] };
  }

  if (text.length <= 6) {
    return { inputClass: 'C', reasonCodes: ['LOW_INFORMATION'] };
  }

  return { inputClass: 'B', reasonCodes: ['HAS_SYMPTOM_ONLY'] };
}

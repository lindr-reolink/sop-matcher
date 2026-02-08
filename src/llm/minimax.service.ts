import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { LangfuseService } from '../observability/langfuse.service';

export type ChatMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string;
};

export type IntentResult = {
  coreIntent: string;
  intentConfidence: number;
  goalHint: string;
  goalHintConfidence: number;
  evidence: string[];
};

export type ScenarioAnswerResult = {
  selectedOption: string | null;
  confidence: number;
  reason: string;
};

@Injectable()
export class MinimaxService {
  private readonly logger = new Logger(MinimaxService.name);
  private readonly apiKey: string;
  private readonly model: string;
  private readonly baseUrl: string;
  private readonly style: 'openai' | 'minimax' | 'anthropic';
  private readonly timeoutMs: number;
  private readonly maxRetries: number;

  constructor(
    @Inject(ConfigService) private readonly configService: ConfigService,
    @Inject(LangfuseService) private readonly langfuseService: LangfuseService,
  ) {
    this.apiKey = this.configService.get<string>('MINIMAX_API_KEY') ?? '';
    this.model = this.configService.get<string>('MINIMAX_MODEL') ?? 'MiniMax-M2.1';
    this.baseUrl = this.configService.get<string>('MINIMAX_BASE_URL') ?? 'https://api.minimaxi.com/anthropic';
    this.style =
      (this.configService.get<string>('MINIMAX_API_STYLE') as 'openai' | 'minimax' | 'anthropic') ?? 'anthropic';
    this.timeoutMs = Number(this.configService.get<number>('MINIMAX_TIMEOUT_MS') ?? 45000);
    this.maxRetries = Number(this.configService.get<number>('MINIMAX_MAX_RETRIES') ?? 1);
  }

  async inferCoreIntent(input: {
    trace: any;
    sessionId: string;
    traceId: string;
    userMessage: string;
    recentConversation: string;
    answeredScenarios: Record<string, string>;
    goalOptions: string[];
  }): Promise<IntentResult> {
    const beginAt = Date.now();
    const answered = Object.entries(input.answeredScenarios)
      .map(([k, v]) => `${k}: ${v}`)
      .join('; ');

    const goalOptionsText = input.goalOptions.map((goal, idx) => `${idx + 1}. ${goal}`).join('\n');

    const messages: ChatMessage[] = [
      {
        role: 'system',
        content:
          [
            '你是资深 Reolink 排障专家，负责把用户问题映射到 SOP 目标。',
            '你必须输出严格 JSON，不要输出任何额外文字。',
            '输出格式:',
            '{"core_intent":"","confidence":0-1,"goal_hint":"","goal_confidence":0-1,"evidence":["..."]}',
            '规则:',
            '1) core_intent 必须是排障语言，聚焦根因，不要泛化。',
            '2) goal_hint 必须从给定候选目标中选择；无法判断时输出空字符串。',
            '3) evidence 最多 3 条，必须是从用户事实中提取的证据。',
          ].join('\n'),
      },
      {
        role: 'user',
        content: [
          `用户最新输入: ${input.userMessage}`,
          `历史对话: ${input.recentConversation || '无'}`,
          `已确认场景: ${answered || '无'}`,
          '候选目标列表:',
          goalOptionsText || '无',
          '请输出最可能的 core_intent 与 goal_hint。',
        ].join('\n'),
      },
    ];

    const span = this.langfuseService.startSpan(input.trace, 'minimax.infer_intent', { messages });
    this.logger.log(
      `[llm:intent:start] session=${input.sessionId} trace=${input.traceId} style=${this.style} model=${this.model} timeoutMs=${this.timeoutMs} retries=${this.maxRetries}`,
    );

    try {
      if (!this.apiKey) {
        return {
          coreIntent: input.userMessage,
          intentConfidence: 0.45,
          goalHint: '',
          goalHintConfidence: 0,
          evidence: ['MINIMAX_API_KEY 未配置，回退为用户原始输入'],
        };
      }

      const responseText = await this.invokeChat(messages, 0.2);
      const parsed = safeJsonParse(responseText);

      const result: IntentResult = {
        coreIntent: String(parsed?.core_intent ?? input.userMessage).trim(),
        intentConfidence: clampNumber(parsed?.confidence, 0.55, 0, 1),
        goalHint: normalizeGoalHint(String(parsed?.goal_hint ?? ''), input.goalOptions),
        goalHintConfidence: clampNumber(parsed?.goal_confidence, 0.55, 0, 1),
        evidence: Array.isArray(parsed?.evidence)
          ? parsed.evidence.map((item: unknown) => String(item))
          : ['模型未返回 evidence，使用默认证据'],
      };

      this.langfuseService.endSpan(span, result);
      this.logger.log(
        `[llm:intent:ok] session=${input.sessionId} trace=${input.traceId} durationMs=${Date.now() - beginAt} confidence=${result.intentConfidence.toFixed(3)} goalHint=${result.goalHint || 'N/A'}`,
      );
      return result;
    } catch (error) {
      this.logger.warn(
        `[llm:intent:fail] session=${input.sessionId} trace=${input.traceId} durationMs=${Date.now() - beginAt} error=${(error as Error).message}`,
      );
      this.langfuseService.endSpan(span, { error: (error as Error).message });
      return {
        coreIntent: input.userMessage,
        intentConfidence: 0.35,
        goalHint: '',
        goalHintConfidence: 0,
        evidence: ['LLM 调用失败，采用回退策略'],
      };
    }
  }

  async classifyScenarioAnswer(input: {
    trace: any;
    sessionId?: string;
    traceId?: string;
    scenarioName: string;
    options: string[];
    userAnswer: string;
  }): Promise<ScenarioAnswerResult> {
    const beginAt = Date.now();
    const messages: ChatMessage[] = [
      {
        role: 'system',
        content:
          [
            '你是 Reolink 排障场景分类器。',
            '输出严格JSON: {"selected_option":"", "confidence":0-1, "reason":""}.',
            'selected_option 必须来自候选选项，无法判断时输出空字符串。',
            '优先利用用户给出的明确事实，不要过度猜测。',
          ].join('\n'),
      },
      {
        role: 'user',
        content: `场景名: ${input.scenarioName}\n候选选项: ${input.options.join(' | ')}\n用户回答: ${input.userAnswer}`,
      },
    ];

    const span = this.langfuseService.startSpan(input.trace, 'minimax.classify_scenario_answer', { messages });
    this.logger.log(
      `[llm:scenario:start] session=${input.sessionId ?? 'N/A'} trace=${input.traceId ?? 'N/A'} scenario=${input.scenarioName} options=${input.options.length}`,
    );

    try {
      if (!this.apiKey) {
        const fallbackOption = pickBestByTextOverlap(input.userAnswer, input.options);
        const fallbackConfidence = fallbackOption ? 0.55 : 0.2;
        const fallback: ScenarioAnswerResult = {
          selectedOption: fallbackOption,
          confidence: fallbackConfidence,
          reason: 'MINIMAX_API_KEY 未配置，使用文本重叠回退',
        };
        this.langfuseService.endSpan(span, fallback);
        this.logger.log(
          `[llm:scenario:fallback] session=${input.sessionId ?? 'N/A'} trace=${input.traceId ?? 'N/A'} durationMs=${Date.now() - beginAt} reason=no_api_key`,
        );
        return fallback;
      }

      const responseText = await this.invokeChat(messages, 0);
      const parsed = safeJsonParse(responseText);
      const selected = normalizeOption(String(parsed?.selected_option ?? ''), input.options);

      const result: ScenarioAnswerResult = {
        selectedOption: selected,
        confidence: clampNumber(parsed?.confidence, selected ? 0.7 : 0.2, 0, 1),
        reason: String(parsed?.reason ?? ''),
      };

      this.langfuseService.endSpan(span, result);
      this.logger.log(
        `[llm:scenario:ok] session=${input.sessionId ?? 'N/A'} trace=${input.traceId ?? 'N/A'} durationMs=${Date.now() - beginAt} confidence=${result.confidence.toFixed(3)} selected=${result.selectedOption ?? 'N/A'}`,
      );
      return result;
    } catch (error) {
      this.logger.warn(
        `[llm:scenario:fail] session=${input.sessionId ?? 'N/A'} trace=${input.traceId ?? 'N/A'} durationMs=${Date.now() - beginAt} error=${(error as Error).message}`,
      );
      this.langfuseService.endSpan(span, { error: (error as Error).message });

      const fallbackOption = pickBestByTextOverlap(input.userAnswer, input.options);
      return {
        selectedOption: fallbackOption,
        confidence: fallbackOption ? 0.5 : 0.15,
        reason: 'LLM 调用失败，使用文本重叠回退',
      };
    }
  }

  private async invokeChat(messages: ChatMessage[], temperature: number): Promise<string> {
    let lastError: Error | null = null;

    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        if (this.style === 'minimax') {
          return await this.callMinimaxNative(messages, temperature, controller.signal);
        }

        if (this.style === 'anthropic') {
          return await this.callAnthropicCompatible(messages, temperature, controller.signal);
        }

        return await this.callOpenAICompatible(messages, temperature, controller.signal);
      } catch (error) {
        const err = error as Error;
        lastError = err;

        const timeoutLike = isTimeoutError(err);
        const canRetry = attempt < this.maxRetries && timeoutLike;
        if (!canRetry) {
          break;
        }

        this.logger.warn(
          `[llm:retry] timeout detected, retrying ${attempt + 1}/${this.maxRetries} after ${this.timeoutMs}ms`,
        );
      } finally {
        clearTimeout(timeout);
      }
    }

    if (lastError && isTimeoutError(lastError)) {
      throw new Error(`MiniMax request timed out after ${this.timeoutMs}ms`);
    }

    throw lastError ?? new Error('MiniMax request failed unexpectedly');
  }

  private async callOpenAICompatible(
    messages: ChatMessage[],
    temperature: number,
    signal: AbortSignal,
  ): Promise<string> {
    const base = this.baseUrl.replace(/\/$/, '');
    const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        messages,
        temperature,
      }),
      signal,
    });

    if (!response.ok) {
      throw new Error(`MiniMax(OpenAI) HTTP ${response.status}: ${await response.text()}`);
    }

    const data = (await response.json()) as any;
    const content = data?.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error('MiniMax(OpenAI) response missing choices[0].message.content');
    }

    return String(content);
  }

  private async callMinimaxNative(
    messages: ChatMessage[],
    temperature: number,
    signal: AbortSignal,
  ): Promise<string> {
    const base = this.baseUrl.replace(/\/$/, '');
    const url = base.endsWith('/text/chatcompletion_v2') ? base : `${base}/text/chatcompletion_v2`;

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        messages,
        temperature,
      }),
      signal,
    });

    if (!response.ok) {
      throw new Error(`MiniMax(native) HTTP ${response.status}: ${await response.text()}`);
    }

    const data = (await response.json()) as any;
    const statusCode = Number(data?.base_resp?.status_code ?? 0);
    const statusMsg = String(data?.base_resp?.status_msg ?? '');
    if (statusCode && statusCode !== 0) {
      throw new Error(`MiniMax(native) status ${statusCode}: ${statusMsg || 'unknown error'}`);
    }

    const content =
      data?.reply ??
      data?.output_text ??
      data?.choices?.[0]?.message?.content ??
      data?.choices?.[0]?.text;
    if (!content) {
      throw new Error('MiniMax(native) response missing content');
    }

    return String(content);
  }

  private async callAnthropicCompatible(
    messages: ChatMessage[],
    temperature: number,
    signal: AbortSignal,
  ): Promise<string> {
    const base = this.baseUrl.replace(/\/$/, '');
    const url = base.endsWith('/v1/messages') ? base : `${base}/v1/messages`;

    const system = messages
      .filter((message) => message.role === 'system')
      .map((message) => message.content)
      .join('\n')
      .trim();

    const anthropicMessages = messages
      .filter((message) => message.role !== 'system')
      .map((message) => ({
        role: message.role,
        content: [
          {
            type: 'text',
            text: message.content,
          },
        ],
      }));

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': this.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: this.model,
        max_tokens: 1024,
        temperature,
        ...(system ? { system } : {}),
        messages: anthropicMessages,
      }),
      signal,
    });

    if (!response.ok) {
      throw new Error(`MiniMax(anthropic) HTTP ${response.status}: ${await response.text()}`);
    }

    const data = (await response.json()) as any;
    const errType = data?.error?.type;
    const errMsg = data?.error?.message;
    if (errType || errMsg) {
      throw new Error(`MiniMax(anthropic) error: ${String(errType ?? 'unknown')} ${String(errMsg ?? '')}`.trim());
    }

    const contentBlocks = data?.content;
    const textBlocks =
      Array.isArray(contentBlocks) && contentBlocks.length > 0
        ? contentBlocks
            .filter((block) => block?.type === 'text' && typeof block?.text === 'string')
            .map((block) => block.text)
        : [];
    const thinkingBlocks =
      Array.isArray(contentBlocks) && contentBlocks.length > 0
        ? contentBlocks
            .filter((block) => block?.type === 'thinking' && typeof block?.thinking === 'string')
            .map((block) => block.thinking)
        : [];

    const text = [...textBlocks, ...thinkingBlocks].join('\n').trim();

    if (!text) {
      throw new Error(`MiniMax(anthropic) response missing content text: ${JSON.stringify(data).slice(0, 500)}`);
    }

    return text;
  }
}

function safeJsonParse(raw: string): any {
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const match = trimmed.match(/\{[\s\S]*\}/);
    if (!match) {
      return {};
    }

    try {
      return JSON.parse(match[0]);
    } catch {
      return {};
    }
  }
}

function normalizeOption(value: string, options: string[]): string | null {
  const cleaned = value.trim();
  if (!cleaned) {
    return null;
  }

  const exact = options.find((option) => option === cleaned);
  if (exact) {
    return exact;
  }

  return pickBestByTextOverlap(cleaned, options);
}

function normalizeGoalHint(value: string, options: string[]): string {
  const cleaned = value.trim();
  if (!cleaned) {
    return '';
  }

  const exact = options.find((option) => option === cleaned);
  if (exact) {
    return exact;
  }

  const fuzzy = pickBestByTextOverlap(cleaned, options);
  return fuzzy ?? '';
}

function pickBestByTextOverlap(text: string, options: string[]): string | null {
  let best: string | null = null;
  let bestScore = 0;
  for (const option of options) {
    const score = overlapScore(text, option);
    if (score > bestScore) {
      best = option;
      bestScore = score;
    }
  }

  return bestScore >= 0.2 ? best : null;
}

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

function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[，。！？,.!?、:：;；"'“”‘’()（）\[\]{}]/g, '');
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return fallback;
  }
  if (num < min) {
    return min;
  }
  if (num > max) {
    return max;
  }
  return num;
}

function isTimeoutError(error: Error): boolean {
  const name = String((error as any)?.name ?? '');
  const message = String(error?.message ?? '');
  return name === 'AbortError' || message.includes('aborted') || message.includes('timed out');
}

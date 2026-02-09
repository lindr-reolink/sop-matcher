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

export type ScenarioCatalogItem = {
  sopId: string;
  sopTitle: string;
  scenarioName: string;
  selectedValue: string;
  availableOptions: string[];
};

export type ScenarioFactMatch = {
  scenarioName: string;
  selectedValue: string;
  confidence: number;
  evidence: string;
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
            '你的输出会被程序解析，必须输出严格 JSON，不得有多余文字。',
            '输出格式:',
            '{"core_intent":"","confidence":0-1,"goal_hint":"","goal_confidence":0-1,"evidence":["..."]}',
            '规则:',
            '1) core_intent 必须是“故障现象+可能根因”风格，避免空泛描述。',
            '2) goal_hint 必须逐字复制自候选目标列表；不确定时必须输出空字符串。',
            '3) evidence 最多 3 条，每条都要能回溯到用户输入或历史对话，不要脑补。',
            '4) 置信度校准：明确直述=0.8~0.95，间接推断=0.5~0.79，信息不足=0.2~0.49。',
            '5) 只有在证据充分且无明显歧义时，confidence 才可 >=0.9。',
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
          '请按格式输出 core_intent、goal_hint 与证据；若无法确定 goal_hint，返回空字符串。',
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
      const goalHint = normalizeGoalHint(String(parsed?.goal_hint ?? ''), input.goalOptions);

      const result: IntentResult = {
        coreIntent: String(parsed?.core_intent ?? input.userMessage).trim(),
        intentConfidence: clampNumber(parsed?.confidence, 0.5, 0, 1),
        goalHint,
        goalHintConfidence: goalHint ? clampNumber(parsed?.goal_confidence, 0.55, 0, 1) : 0,
        evidence: normalizeEvidence(parsed?.evidence),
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

  async extractScenarioFacts(input: {
    trace: any;
    sessionId?: string;
    traceId?: string;
    userMessage: string;
    recentConversation: string;
    answeredScenarios: Record<string, string>;
    scenarioCatalog: ScenarioCatalogItem[];
  }): Promise<ScenarioFactMatch[]> {
    const beginAt = Date.now();
    const catalog = dedupeScenarioCatalog(input.scenarioCatalog).slice(0, 320);
    if (catalog.length === 0) {
      return [];
    }

    const answered = Object.entries(input.answeredScenarios)
      .map(([k, v]) => `${k}: ${v}`)
      .join('; ');
    const catalogText = catalog
      .map(
        (item, idx) =>
          `${idx + 1}. [${item.sopId}] ${item.sopTitle} | scenario_name=${item.scenarioName} | selected_value=${item.selectedValue}`,
      )
      .join('\n');

    const messages: ChatMessage[] = [
      {
        role: 'system',
        content: [
          '你是 Reolink 场景事实抽取器。',
          '任务：根据用户事实，在给定的 SOP 场景目录中抽取可命中的 scenario_name + selected_value。',
          '你必须严格输出 JSON，不要输出任何额外文字。',
          '输出格式:',
          '{"matches":[{"scenario_name":"","selected_value":"","confidence":0-1,"evidence":""}]}',
          '规则:',
          '1) scenario_name 与 selected_value 必须同时来自给定目录中的合法组合。',
          '2) 同一个 scenario_name 最多输出 1 条；若同一场景冲突或不确定，必须不输出该场景。',
          '3) 仅抽取“用户明确表达”的事实，禁止根据常识补全。',
          '4) confidence 校准：原文直述=0.8~0.95；弱指代=0.6~0.79；不清晰则不要输出。',
          '5) evidence 是一句可回溯事实摘要，最多 20 字。',
        ].join('\n'),
      },
      {
        role: 'user',
        content: [
          `用户最新输入: ${input.userMessage}`,
          `历史对话: ${input.recentConversation || '无'}`,
          `已确认场景: ${answered || '无'}`,
          '候选场景目录（请在此范围内匹配）:',
          catalogText,
          '请仅输出高确定性 matches，宁缺毋滥。',
        ].join('\n'),
      },
    ];

    const span = this.langfuseService.startSpan(input.trace, 'minimax.extract_scenario_facts', {
      catalogSize: catalog.length,
    });
    this.logger.log(
      `[llm:scenario_facts:start] session=${input.sessionId ?? 'N/A'} trace=${input.traceId ?? 'N/A'} catalog=${catalog.length}`,
    );

    try {
      if (!this.apiKey) {
        const fallback = extractScenarioFactsByOverlap(
          `${input.userMessage}\n${input.recentConversation}`.trim(),
          catalog,
        );
        this.langfuseService.endSpan(span, { fallback: true, matches: fallback });
        return fallback;
      }

      const responseText = await this.invokeChat(messages, 0);
      const parsed = safeJsonParse(responseText);
      const rawMatches = Array.isArray(parsed?.matches) ? parsed.matches : [];
      const normalized = rawMatches
        .map((item: any) => {
          const pair = normalizeScenarioFactMatch(
            String(item?.scenario_name ?? ''),
            String(item?.selected_value ?? ''),
            catalog,
          );
          if (!pair) {
            return null;
          }
          return {
            scenarioName: pair.scenarioName,
            selectedValue: pair.selectedValue,
            confidence: clampNumber(item?.confidence, 0.65, 0, 1),
            evidence: String(item?.evidence ?? ''),
          } satisfies ScenarioFactMatch;
        })
        .filter((item: ScenarioFactMatch | null): item is ScenarioFactMatch => Boolean(item));

      const deduped = dedupeScenarioFactMatches(normalized);
      this.langfuseService.endSpan(span, { matches: deduped });
      this.logger.log(
        `[llm:scenario_facts:ok] session=${input.sessionId ?? 'N/A'} trace=${input.traceId ?? 'N/A'} durationMs=${Date.now() - beginAt} matches=${deduped.length}`,
      );
      return deduped;
    } catch (error) {
      this.logger.warn(
        `[llm:scenario_facts:fail] session=${input.sessionId ?? 'N/A'} trace=${input.traceId ?? 'N/A'} durationMs=${Date.now() - beginAt} error=${(error as Error).message}`,
      );
      const fallback = extractScenarioFactsByOverlap(`${input.userMessage}\n${input.recentConversation}`.trim(), catalog);
      this.langfuseService.endSpan(span, { error: (error as Error).message, fallback });
      return fallback;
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
            '如果用户回答与多个选项都可能匹配，返回空字符串并降低 confidence。',
            'confidence 校准：明确命中=0.8~0.95，模糊命中=0.5~0.79，无法判断<=0.3。',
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

function normalizeScenarioFactMatch(
  rawScenarioName: string,
  rawSelectedValue: string,
  catalog: ScenarioCatalogItem[],
): { scenarioName: string; selectedValue: string } | null {
  const scenarioName = rawScenarioName.trim();
  const selectedValue = rawSelectedValue.trim();
  if (!scenarioName || !selectedValue) {
    return null;
  }

  const exactPair = catalog.find((item) => item.scenarioName === scenarioName && item.selectedValue === selectedValue);
  if (exactPair) {
    return { scenarioName: exactPair.scenarioName, selectedValue: exactPair.selectedValue };
  }

  const grouped = groupCatalogByScenario(catalog);
  const exactScenario = grouped.find((item) => item.scenarioName === scenarioName);
  const scenarioGroup = exactScenario ?? findBestScenarioGroup(scenarioName, grouped);
  if (!scenarioGroup) {
    return null;
  }

  const exactValue = scenarioGroup.selectedValues.find((value) => value === selectedValue);
  if (exactValue) {
    return { scenarioName: scenarioGroup.scenarioName, selectedValue: exactValue };
  }

  const fuzzyValue = pickBestByTextOverlap(selectedValue, scenarioGroup.selectedValues);
  if (!fuzzyValue) {
    return null;
  }

  return { scenarioName: scenarioGroup.scenarioName, selectedValue: fuzzyValue };
}

function dedupeScenarioFactMatches(matches: ScenarioFactMatch[]): ScenarioFactMatch[] {
  const map = new Map<string, ScenarioFactMatch>();
  for (const match of matches) {
    const existing = map.get(match.scenarioName);
    if (!existing || match.confidence > existing.confidence) {
      map.set(match.scenarioName, match);
    }
  }

  return Array.from(map.values())
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 12);
}

function dedupeScenarioCatalog(catalog: ScenarioCatalogItem[]): ScenarioCatalogItem[] {
  const map = new Map<string, ScenarioCatalogItem>();
  for (const item of catalog) {
    const key = `${item.scenarioName}::${item.selectedValue}`;
    const existing = map.get(key);
    if (existing) {
      const mergedOptions = Array.from(new Set([...(existing.availableOptions ?? []), ...(item.availableOptions ?? [])]));
      map.set(key, { ...existing, availableOptions: mergedOptions });
      continue;
    }
    map.set(key, {
      ...item,
      availableOptions: Array.from(new Set(item.availableOptions ?? [])),
    });
  }
  return Array.from(map.values());
}

function groupCatalogByScenario(catalog: ScenarioCatalogItem[]) {
  const grouped = new Map<string, Set<string>>();
  for (const item of catalog) {
    const set = grouped.get(item.scenarioName) ?? new Set<string>();
    set.add(item.selectedValue);
    grouped.set(item.scenarioName, set);
  }
  return Array.from(grouped.entries()).map(([scenarioName, selectedValues]) => ({
    scenarioName,
    selectedValues: Array.from(selectedValues),
  }));
}

function findBestScenarioGroup(
  scenarioName: string,
  groups: Array<{ scenarioName: string; selectedValues: string[] }>,
): { scenarioName: string; selectedValues: string[] } | null {
  let best: { scenarioName: string; selectedValues: string[] } | null = null;
  let bestScore = 0;
  for (const item of groups) {
    const score = overlapScore(scenarioName, item.scenarioName);
    if (score > bestScore) {
      best = item;
      bestScore = score;
    }
  }
  return bestScore >= 0.35 ? best : null;
}

function extractScenarioFactsByOverlap(text: string, catalog: ScenarioCatalogItem[]): ScenarioFactMatch[] {
  if (!text.trim() || catalog.length === 0) {
    return [];
  }

  const grouped = groupCatalogByScenario(catalog);
  const output: ScenarioFactMatch[] = [];
  for (const group of grouped) {
    const bestValue = pickBestByTextOverlap(text, group.selectedValues);
    if (!bestValue) {
      continue;
    }
    const score = overlapScore(text, bestValue);
    if (score < 0.45) {
      continue;
    }
    output.push({
      scenarioName: group.scenarioName,
      selectedValue: bestValue,
      confidence: clampNumber(score * 0.9, 0.55, 0, 0.82),
      evidence: '文本重叠回退',
    });
  }

  return dedupeScenarioFactMatches(output);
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

function normalizeEvidence(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return ['模型未返回 evidence，使用默认证据'];
  }

  const normalized = raw
    .map((item) => String(item).trim())
    .filter(Boolean)
    .slice(0, 3);

  return normalized.length > 0 ? normalized : ['模型未返回 evidence，使用默认证据'];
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

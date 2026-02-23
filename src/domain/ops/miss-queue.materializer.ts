import { normalizeForMatch } from '../../shared/kernel/value-objects';
import { MatchTurnAuditEvent, MissQueueItem, MissQueueSnapshot } from './ops.models';

export function buildMissQueueSnapshot(events: MatchTurnAuditEvent[]): MissQueueSnapshot {
  const missEvents = events.filter((event) => event.missCandidate);
  const grouped = new Map<string, MissQueueItem>();

  for (const event of missEvents) {
    const dedupeKey = buildMissDedupeKey(event);
    const existing = grouped.get(dedupeKey);
    const topGoal = event.topCandidates[0]?.goal ?? event.goalHint ?? '';
    const deviceType = event.deviceType ?? 'unknown';

    if (!existing) {
      grouped.set(dedupeKey, {
        missId: hashToId(dedupeKey),
        dedupeKey,
        firstSeenAt: event.at,
        lastSeenAt: event.at,
        count: 1,
        sampleMessages: [event.userMessage].slice(0, 3),
        deviceTypes: deviceType ? [deviceType] : [],
        topGoals: topGoal ? [{ goal: topGoal, count: 1 }] : [],
        reasonCodeDistribution: buildReasonDistribution(event),
        labelStatus: 'unreviewed',
        expertLabelGoal: null,
        expertLabelSop: null,
        expertNote: '',
        lastPrelabelDraftId: null,
        prelabelConfidenceSummary: null,
      });
      continue;
    }

    existing.count += 1;
    if (event.at < existing.firstSeenAt) {
      existing.firstSeenAt = event.at;
    }
    if (event.at > existing.lastSeenAt) {
      existing.lastSeenAt = event.at;
    }
    if (event.userMessage && existing.sampleMessages.length < 3) {
      const normalized = normalizeForMatch(event.userMessage);
      const seen = new Set(existing.sampleMessages.map((m) => normalizeForMatch(m)));
      if (normalized && !seen.has(normalized)) {
        existing.sampleMessages.push(event.userMessage);
      }
    }
    if (deviceType && !existing.deviceTypes.includes(deviceType)) {
      existing.deviceTypes.push(deviceType);
      existing.deviceTypes.sort();
    }
    if (topGoal) {
      const topGoalItem = existing.topGoals.find((item) => item.goal === topGoal);
      if (topGoalItem) {
        topGoalItem.count += 1;
      } else {
        existing.topGoals.push({ goal: topGoal, count: 1 });
      }
      existing.topGoals.sort((a, b) => b.count - a.count);
      existing.topGoals = existing.topGoals.slice(0, 5);
    }

    for (const reasonCode of event.missReasonCodes) {
      existing.reasonCodeDistribution[reasonCode] = (existing.reasonCodeDistribution[reasonCode] ?? 0) + 1;
    }
  }

  const items = Array.from(grouped.values()).sort((a, b) => {
    if (b.count !== a.count) {
      return b.count - a.count;
    }
    return b.lastSeenAt.localeCompare(a.lastSeenAt);
  });

  return {
    generatedAt: new Date().toISOString(),
    sourceEventCount: missEvents.length,
    items,
  };
}

function buildMissDedupeKey(event: MatchTurnAuditEvent): string {
  const normalizedMessage = normalizeForMatch(event.userMessage);
  const normalizedGoal = normalizeForMatch(event.goalHint || event.topCandidates[0]?.goal || '');
  const pendingScenario = normalizeForMatch(event.pendingQuestionBefore?.scenarioName ?? '');
  const deviceType = normalizeForMatch(event.deviceType ?? 'unknown');
  return [normalizedMessage, normalizedGoal, pendingScenario, deviceType].join('::');
}

function hashToId(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash >>> 0).toString(16).padStart(8, '0');
}

function buildReasonDistribution(event: MatchTurnAuditEvent): Record<string, number> {
  const output: Record<string, number> = {};
  for (const reasonCode of event.missReasonCodes) {
    output[reasonCode] = (output[reasonCode] ?? 0) + 1;
  }
  return output;
}

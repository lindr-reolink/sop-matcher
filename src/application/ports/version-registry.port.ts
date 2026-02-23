export interface VersionRegistryPort {
  snapshot(input?: { promptVersion?: string; knowledgeVersion?: string; decisionRuleVersion?: string }): Promise<Record<string, string>>;
}

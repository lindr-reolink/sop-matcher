export type WorkflowMode = 'classic' | 'tool_agent' | 'knowledge_graph';

export function normalizeWorkflowMode(input: string | null | undefined): WorkflowMode {
  if (input === 'tool_agent') return 'tool_agent';
  if (input === 'knowledge_graph') return 'knowledge_graph';
  return 'classic';
}

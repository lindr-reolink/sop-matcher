export type WorkflowMode = 'classic' | 'tool_agent';

export function normalizeWorkflowMode(input: string | null | undefined): WorkflowMode {
  return input === 'tool_agent' ? 'tool_agent' : 'classic';
}

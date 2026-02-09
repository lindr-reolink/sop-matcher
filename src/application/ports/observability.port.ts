export interface ObservabilityPort {
  startTrace(input: {
    sessionId: string;
    userMessage: string;
    stateSnapshot: Record<string, unknown>;
  }): { trace: unknown; traceId: string };
  endTrace(trace: unknown, output: Record<string, unknown>): void;
  startSpan(trace: unknown, name: string, input?: Record<string, unknown>): unknown;
  endSpan(span: unknown, output?: Record<string, unknown>): void;
  flush(): Promise<void>;
}

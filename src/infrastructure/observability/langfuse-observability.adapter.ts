import { Inject, Injectable } from '@nestjs/common';

import { ObservabilityPort } from '../../application/ports/observability.port';
import { LangfuseService } from '../../observability/langfuse.service';

@Injectable()
export class LangfuseObservabilityAdapter implements ObservabilityPort {
  constructor(@Inject(LangfuseService) private readonly langfuseService: LangfuseService) {}

  startTrace(input: { sessionId: string; userMessage: string; stateSnapshot: Record<string, unknown> }) {
    return this.langfuseService.startTrace(input);
  }

  endTrace(trace: unknown, output: Record<string, unknown>) {
    this.langfuseService.endTrace(trace, output);
  }

  startSpan(trace: unknown, name: string, input?: Record<string, unknown>) {
    return this.langfuseService.startSpan(trace, name, input);
  }

  endSpan(span: unknown, output?: Record<string, unknown>) {
    this.langfuseService.endSpan(span, output);
  }

  async flush() {
    await this.langfuseService.flush();
  }
}

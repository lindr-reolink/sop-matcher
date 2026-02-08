import { Inject, Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { Langfuse } from 'langfuse';

@Injectable()
export class LangfuseService implements OnApplicationShutdown {
  private readonly logger = new Logger(LangfuseService.name);
  private readonly client: any;

  constructor(@Inject(ConfigService) private readonly configService: ConfigService) {
    const publicKey = this.configService.get<string>('LANGFUSE_PUBLIC_KEY') ?? '';
    const secretKey = this.configService.get<string>('LANGFUSE_SECRET_KEY') ?? '';
    const baseUrl = this.configService.get<string>('LANGFUSE_BASE_URL') ?? 'https://cloud.langfuse.com';

    if (!publicKey || !secretKey) {
      this.client = null;
      this.logger.warn('Langfuse disabled: missing LANGFUSE_PUBLIC_KEY or LANGFUSE_SECRET_KEY');
      return;
    }

    this.client = new Langfuse({
      publicKey,
      secretKey,
      baseUrl,
    });
  }

  startTrace(input: {
    sessionId: string;
    userMessage: string;
    stateSnapshot: Record<string, unknown>;
  }): { trace: any; traceId: string } {
    const traceId = randomUUID();

    if (!this.client) {
      return { trace: null, traceId };
    }

    const trace = this.client.trace({
      id: traceId,
      name: 'sop-matcher-chat-turn',
      sessionId: input.sessionId,
      input: {
        userMessage: input.userMessage,
        stateSnapshot: input.stateSnapshot,
      },
    });

    return { trace, traceId };
  }

  endTrace(trace: any, output: Record<string, unknown>) {
    if (!trace) {
      return;
    }

    try {
      trace.update({ output });
    } catch (error) {
      this.logger.warn(`endTrace failed: ${(error as Error).message}`);
    }
  }

  startSpan(trace: any, name: string, input?: Record<string, unknown>) {
    if (!trace) {
      return null;
    }

    try {
      return trace.span({ name, input });
    } catch (error) {
      this.logger.warn(`startSpan failed: ${(error as Error).message}`);
      return null;
    }
  }

  endSpan(span: any, output?: Record<string, unknown>) {
    if (!span) {
      return;
    }

    try {
      span.end({ output });
    } catch (error) {
      this.logger.warn(`endSpan failed: ${(error as Error).message}`);
    }
  }

  async flush() {
    if (!this.client) {
      return;
    }

    try {
      await this.client.flushAsync();
    } catch (error) {
      this.logger.warn(`flush failed: ${(error as Error).message}`);
    }
  }

  async onApplicationShutdown() {
    await this.flush();
  }
}

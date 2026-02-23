import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { mkdirSync } from 'fs';
import { appendFile, readFile, readdir } from 'fs/promises';
import { randomUUID } from 'crypto';
import { join } from 'path';

import { MatchAuditRepository } from '../../application/ports/match-audit.repository.port';
import { CreateMatchTurnAuditEventInput, MatchTurnAuditEvent } from '../../domain/ops/ops.models';

@Injectable()
export class FileMatchAuditRepository implements MatchAuditRepository, OnModuleInit {
  private readonly logger = new Logger(FileMatchAuditRepository.name);
  private readonly rootDir = join(process.cwd(), '.runtime', 'match-audit');
  private readonly eventsDir = join(this.rootDir, 'events');

  onModuleInit() {
    mkdirSync(this.eventsDir, { recursive: true });
  }

  async append(event: CreateMatchTurnAuditEventInput): Promise<MatchTurnAuditEvent> {
    const materialized: MatchTurnAuditEvent = {
      ...event,
      eventId: event.eventId ?? randomUUID(),
      at: event.at ?? new Date().toISOString(),
    };

    const filePath = join(this.eventsDir, `${toUtcDate(materialized.at)}.ndjson`);
    try {
      await appendFile(filePath, `${JSON.stringify(materialized)}\n`, 'utf-8');
    } catch (error) {
      this.logger.warn(`Failed to append match audit event: ${(error as Error).message}`);
      throw error;
    }

    return materialized;
  }

  async list(input?: {
    limit?: number;
    dateFrom?: string;
    dateTo?: string;
    missOnly?: boolean;
    workflowMode?: 'classic' | 'tool_agent' | 'knowledge_graph';
  }): Promise<MatchTurnAuditEvent[]> {
    const files = (await readdir(this.eventsDir).catch(() => []))
      .filter((name) => name.endsWith('.ndjson'))
      .sort()
      .reverse();

    const output: MatchTurnAuditEvent[] = [];
    const limit = Math.max(1, Math.min(Number(input?.limit ?? 100), 1000));

    for (const fileName of files) {
      const fileDate = fileName.replace(/\.ndjson$/, '');
      if (input?.dateFrom && fileDate < input.dateFrom) {
        continue;
      }
      if (input?.dateTo && fileDate > input.dateTo) {
        continue;
      }

      const filePath = join(this.eventsDir, fileName);
      const raw = await readFile(filePath, 'utf-8').catch(() => '');
      const lines = raw.split('\n').map((line) => line.trim()).filter(Boolean).reverse();

      for (const line of lines) {
        try {
          const event = JSON.parse(line) as MatchTurnAuditEvent;
          if (input?.missOnly && !event.missCandidate) {
            continue;
          }
          if (input?.workflowMode && event.workflowMode !== input.workflowMode) {
            continue;
          }
          output.push(event);
          if (output.length >= limit) {
            return output;
          }
        } catch (error) {
          this.logger.warn(`Failed to parse match audit line in ${fileName}: ${(error as Error).message}`);
        }
      }
    }

    return output;
  }
}

function toUtcDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return new Date().toISOString().slice(0, 10);
  }
  return date.toISOString().slice(0, 10);
}

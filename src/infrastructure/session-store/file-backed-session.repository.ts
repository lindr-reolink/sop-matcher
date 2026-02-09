import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { mkdirSync } from 'fs';
import { appendFile, readFile, readdir, rm, stat, writeFile } from 'fs/promises';
import { join } from 'path';

import { SessionRepository } from '../../application/ports/session.repository.port';
import { SopWorkflowState } from '../../application/workflow/sop-workflow.state';

type SessionEvent =
  | { type: 'set'; sessionId: string; at: string; state: SopWorkflowState }
  | { type: 'reset'; sessionId: string; at: string };

@Injectable()
export class FileBackedSessionRepository implements SessionRepository, OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(FileBackedSessionRepository.name);
  private readonly sessions = new Map<string, SopWorkflowState>();
  private readonly pendingEvents: SessionEvent[] = [];
  private readonly operationCounter = new Map<string, number>();
  private readonly lastSnapshotAt = new Map<string, number>();
  private flushTimer: NodeJS.Timeout | null = null;
  private readonly flushBufferMs = 500;
  private readonly snapshotEveryOps = 10;
  private readonly snapshotEveryMs = 30_000;
  private readonly retentionMs = 7 * 24 * 60 * 60 * 1000;

  private readonly runtimeDir = join(process.cwd(), '.runtime', 'sessions');
  private readonly snapshotsDir = join(this.runtimeDir, 'snapshots');
  private readonly eventsDir = join(this.runtimeDir, 'events');

  async onModuleInit() {
    mkdirSync(this.snapshotsDir, { recursive: true });
    mkdirSync(this.eventsDir, { recursive: true });
    await this.cleanupExpiredFiles();
    await this.loadSnapshots();
    await this.replayEvents();
    this.logger.log(`Session store ready: sessions=${this.sessions.size}, runtimeDir=${this.runtimeDir}`);
  }

  async onApplicationShutdown() {
    await this.flushEvents();
    await this.snapshotAll();
  }

  get(sessionId: string): SopWorkflowState | undefined {
    return this.sessions.get(sessionId);
  }

  set(sessionId: string, state: SopWorkflowState): void {
    this.sessions.set(sessionId, state);
    this.enqueueEvent({ type: 'set', sessionId, at: new Date().toISOString(), state });
    this.maybeSnapshot(sessionId);
  }

  reset(sessionId: string): void {
    this.sessions.delete(sessionId);
    this.enqueueEvent({ type: 'reset', sessionId, at: new Date().toISOString() });
    void this.writeSnapshot(sessionId, null);
  }

  private enqueueEvent(event: SessionEvent) {
    this.pendingEvents.push(event);
    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => {
        void this.flushEvents();
      }, this.flushBufferMs);
    }
  }

  private async flushEvents() {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.pendingEvents.length === 0) {
      return;
    }

    const events = this.pendingEvents.splice(0, this.pendingEvents.length);
    const grouped = new Map<string, SessionEvent[]>();
    for (const event of events) {
      const list = grouped.get(event.sessionId) ?? [];
      list.push(event);
      grouped.set(event.sessionId, list);
    }

    for (const [sessionId, sessionEvents] of grouped) {
      const path = this.eventPath(sessionId);
      const payload = sessionEvents.map((item) => JSON.stringify(item)).join('\n') + '\n';
      try {
        await appendFile(path, payload, 'utf-8');
      } catch (error) {
        this.logger.warn(`Failed to append events for session=${sessionId}: ${(error as Error).message}`);
      }
    }
  }

  private maybeSnapshot(sessionId: string) {
    const ops = (this.operationCounter.get(sessionId) ?? 0) + 1;
    this.operationCounter.set(sessionId, ops);
    const now = Date.now();
    const last = this.lastSnapshotAt.get(sessionId) ?? 0;
    const shouldSnapshot = ops % this.snapshotEveryOps === 0 || now - last >= this.snapshotEveryMs;

    if (shouldSnapshot) {
      this.lastSnapshotAt.set(sessionId, now);
      const state = this.sessions.get(sessionId);
      void this.writeSnapshot(sessionId, state ?? null);
    }
  }

  private async snapshotAll() {
    const tasks = Array.from(this.sessions.entries()).map(([sessionId, state]) => this.writeSnapshot(sessionId, state));
    await Promise.all(tasks);
  }

  private async loadSnapshots() {
    const files = await readdir(this.snapshotsDir).catch(() => []);
    for (const file of files) {
      if (!file.endsWith('.json')) {
        continue;
      }
      const sessionId = decodeURIComponent(file.replace(/\.json$/, ''));
      const filePath = join(this.snapshotsDir, file);
      try {
        const raw = await readFile(filePath, 'utf-8');
        const parsed = JSON.parse(raw) as SopWorkflowState | null;
        if (parsed) {
          this.sessions.set(sessionId, parsed);
        } else {
          this.sessions.delete(sessionId);
        }
      } catch (error) {
        this.logger.warn(`Failed to load snapshot=${filePath}: ${(error as Error).message}`);
      }
    }
  }

  private async replayEvents() {
    const files = await readdir(this.eventsDir).catch(() => []);
    for (const file of files) {
      if (!file.endsWith('.ndjson')) {
        continue;
      }
      const sessionId = decodeURIComponent(file.replace(/\.ndjson$/, ''));
      const filePath = join(this.eventsDir, file);
      try {
        const raw = await readFile(filePath, 'utf-8');
        const lines = raw
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean);
        for (const line of lines) {
          const event = JSON.parse(line) as SessionEvent;
          if (event.type === 'set') {
            this.sessions.set(sessionId, event.state);
          } else if (event.type === 'reset') {
            this.sessions.delete(sessionId);
          }
        }
      } catch (error) {
        this.logger.warn(`Failed to replay events=${filePath}: ${(error as Error).message}`);
      }
    }
  }

  private async cleanupExpiredFiles() {
    const cutoff = Date.now() - this.retentionMs;
    await this.cleanupDirByMtime(this.snapshotsDir, cutoff);
    await this.cleanupDirByMtime(this.eventsDir, cutoff);
  }

  private async cleanupDirByMtime(dir: string, cutoff: number) {
    const files = await readdir(dir).catch(() => []);
    for (const file of files) {
      const filePath = join(dir, file);
      try {
        const fileStat = await stat(filePath);
        if (fileStat.mtimeMs < cutoff) {
          await rm(filePath, { force: true });
        }
      } catch (error) {
        this.logger.warn(`Failed cleanup for ${filePath}: ${(error as Error).message}`);
      }
    }
  }

  private async writeSnapshot(sessionId: string, state: SopWorkflowState | null) {
    const path = this.snapshotPath(sessionId);
    try {
      await writeFile(path, JSON.stringify(state), 'utf-8');
    } catch (error) {
      this.logger.warn(`Failed to write snapshot session=${sessionId}: ${(error as Error).message}`);
    }
  }

  private snapshotPath(sessionId: string): string {
    return join(this.snapshotsDir, `${encodeURIComponent(sessionId)}.json`);
  }

  private eventPath(sessionId: string): string {
    return join(this.eventsDir, `${encodeURIComponent(sessionId)}.ndjson`);
  }
}

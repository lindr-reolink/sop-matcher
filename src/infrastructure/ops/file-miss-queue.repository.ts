import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { mkdirSync } from 'fs';
import { readFile, writeFile } from 'fs/promises';
import { join } from 'path';

import { MissQueueRepository } from '../../application/ports/miss-queue.repository.port';
import { MissQueueSnapshot } from '../../domain/ops/ops.models';

@Injectable()
export class FileMissQueueRepository implements MissQueueRepository, OnModuleInit {
  private readonly logger = new Logger(FileMissQueueRepository.name);
  private readonly rootDir = join(process.cwd(), '.runtime', 'ops', 'miss-queue');
  private readonly snapshotPath = join(this.rootDir, 'snapshot.json');

  onModuleInit() {
    mkdirSync(this.rootDir, { recursive: true });
  }

  async getSnapshot(): Promise<MissQueueSnapshot | null> {
    try {
      const raw = await readFile(this.snapshotPath, 'utf-8');
      return JSON.parse(raw) as MissQueueSnapshot;
    } catch {
      return null;
    }
  }

  async saveSnapshot(snapshot: MissQueueSnapshot): Promise<void> {
    try {
      await writeFile(this.snapshotPath, JSON.stringify(snapshot), 'utf-8');
    } catch (error) {
      this.logger.warn(`Failed to save miss queue snapshot: ${(error as Error).message}`);
      throw error;
    }
  }
}

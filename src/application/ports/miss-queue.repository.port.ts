import { MissQueueSnapshot } from '../../domain/ops/ops.models';

export interface MissQueueRepository {
  getSnapshot(): Promise<MissQueueSnapshot | null>;
  saveSnapshot(snapshot: MissQueueSnapshot): Promise<void>;
}

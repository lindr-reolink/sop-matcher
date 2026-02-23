import { OpsJob, OpsJobStatus, OpsJobType } from '../../domain/ops/ops.models';

export interface OpsJobRepository {
  create(job: OpsJob): Promise<void>;
  update(job: OpsJob): Promise<void>;
  get(jobId: string): Promise<OpsJob | null>;
  findByIdempotencyKey(idempotencyKey: string): Promise<OpsJob | null>;
  list(input?: { type?: OpsJobType; status?: OpsJobStatus; limit?: number }): Promise<OpsJob[]>;
}

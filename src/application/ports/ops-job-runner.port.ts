import { OpsJob } from '../../domain/ops/ops.models';

export interface OpsJobRunnerPort {
  enqueue(job: OpsJob): Promise<void>;
}

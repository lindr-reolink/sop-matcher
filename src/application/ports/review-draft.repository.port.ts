import { ReviewDraft } from '../../domain/ops/ops.models';

export interface ReviewDraftRepository {
  save(draft: ReviewDraft): Promise<void>;
  get(draftId: string): Promise<ReviewDraft | null>;
  list(input?: { type?: ReviewDraft['type']; status?: ReviewDraft['status']; limit?: number }): Promise<ReviewDraft[]>;
}

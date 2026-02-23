import { KnowledgeGraphIndex } from '../../domain/knowledge/knowledge-graph-index';

export interface GraphKnowledgeRepository {
  getIndex(): KnowledgeGraphIndex;
  loadAndBuildIndex(): Promise<KnowledgeGraphIndex>;
  reloadIndex(): Promise<void>;
  healthCheck(): Promise<{ connected: boolean; goalCount: number; sopCount: number }>;
}

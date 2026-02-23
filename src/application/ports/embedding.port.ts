export interface EmbeddingPort {
  embedTexts(input: { texts: string[] }): Promise<number[][]>;
}

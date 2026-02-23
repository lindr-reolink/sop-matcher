export type EnvSchema = {
  PORT: number;
  NODE_ENV: string;
  KNOWLEDGE_FILE_PATH: string;
  MINIMAX_API_KEY: string;
  MINIMAX_MODEL: string;
  MINIMAX_BASE_URL: string;
  MINIMAX_API_STYLE: 'openai' | 'minimax' | 'anthropic';
  MINIMAX_TIMEOUT_MS: number;
  MINIMAX_MAX_RETRIES: number;
  LANGFUSE_PUBLIC_KEY: string;
  LANGFUSE_SECRET_KEY: string;
  LANGFUSE_BASE_URL: string;
  DB_HOST: string;
  DB_PORT: number;
  DB_NAME: string;
  DB_USER: string;
  DB_PASSWORD: string;
};

export function validateEnv(raw: Record<string, unknown>): EnvSchema {
  const env = raw as Record<string, string | undefined>;

  return {
    PORT: Number(env.PORT ?? 3000),
    NODE_ENV: env.NODE_ENV ?? 'development',
    KNOWLEDGE_FILE_PATH: env.KNOWLEDGE_FILE_PATH ?? './goal_to_sop_mapping_with_scenarios.json',
    MINIMAX_API_KEY: env.MINIMAX_API_KEY ?? '',
    MINIMAX_MODEL: env.MINIMAX_MODEL ?? 'MiniMax-M2.1',
    MINIMAX_BASE_URL: env.MINIMAX_BASE_URL ?? 'https://api.minimaxi.com/anthropic',
    MINIMAX_API_STYLE:
      env.MINIMAX_API_STYLE === 'minimax'
        ? 'minimax'
        : env.MINIMAX_API_STYLE === 'anthropic'
          ? 'anthropic'
          : 'anthropic',
    MINIMAX_TIMEOUT_MS: Number(env.MINIMAX_TIMEOUT_MS ?? 45000),
    MINIMAX_MAX_RETRIES: Number(env.MINIMAX_MAX_RETRIES ?? 1),
    LANGFUSE_PUBLIC_KEY: env.LANGFUSE_PUBLIC_KEY ?? '',
    LANGFUSE_SECRET_KEY: env.LANGFUSE_SECRET_KEY ?? '',
    LANGFUSE_BASE_URL: env.LANGFUSE_BASE_URL ?? 'https://cloud.langfuse.com',
    DB_HOST: env.DB_HOST ?? '',
    DB_PORT: Number(env.DB_PORT ?? 5432),
    DB_NAME: env.DB_NAME ?? 'sop_matcher',
    DB_USER: env.DB_USER ?? 'postgres',
    DB_PASSWORD: env.DB_PASSWORD ?? '',
  };
}

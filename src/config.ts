// Lê o .env e escolhe provedores. Sem chave, tudo cai no provedor demo (sem rede).

import 'dotenv/config';
import type { LlmProvider } from './engine/types';
import { OpenAICompatibleProvider } from './providers/openai';
import { FailingProvider } from './providers/fake';
import { createDemoProvider } from './providers/demo';
import { LocalEmbedder, OpenAIEmbedder, type Embedder } from './rag/embedder';

const env = process.env;

export const config = {
  port: Number(env.PORT ?? 3000),
  databaseUrl: env.DATABASE_URL ?? 'postgres://cogfy:cogfy@localhost:5433/minicogfy',
  rateLimitPerMinute: Number(env.RATE_LIMIT_PER_MINUTE ?? 5),
  whatsapp: {
    verifyToken: env.WHATSAPP_VERIFY_TOKEN ?? '',
    accessToken: env.WHATSAPP_ACCESS_TOKEN ?? '',
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID ?? '',
    appSecret: env.WHATSAPP_APP_SECRET ?? '',
  },
};

export function buildProviders(): { primary: LlmProvider; secondary: LlmProvider; classifier: LlmProvider } {
  const openai = env.OPENAI_API_KEY
    ? new OpenAICompatibleProvider('openai', { apiKey: env.OPENAI_API_KEY, model: env.OPENAI_MODEL ?? 'gpt-4o-mini' })
    : createDemoProvider('demo-primario');

  const primary = env.FORCE_PRIMARY_FAILURE === 'true' ? new FailingProvider('primario-quebrado') : openai;

  const secondary = env.GROQ_API_KEY
    ? new OpenAICompatibleProvider('groq', {
        apiKey: env.GROQ_API_KEY,
        model: env.GROQ_MODEL ?? 'llama-3.3-70b-versatile',
        baseUrl: 'https://api.groq.com/openai/v1', // mesmo formato da OpenAI
      })
    : createDemoProvider('demo-reserva');

  // O classificador usa o modelo "bom" (mesmo com a falha forçada), para o roteamento funcionar.
  return { primary, secondary, classifier: openai };
}

export function buildEmbedder(): Embedder {
  return env.OPENAI_API_KEY
    ? new OpenAIEmbedder(env.OPENAI_API_KEY, env.OPENAI_EMBEDDING_MODEL)
    : new LocalEmbedder();
}

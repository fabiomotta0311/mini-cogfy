// Lê o .env e monta os serviços. Sem chave, tudo cai no provedor demo (sem rede).

import 'dotenv/config';
import type { LlmProvider } from './engine/types';
import { OpenAICompatibleProvider } from './providers/openai';
import { FailingProvider } from './providers/fake';
import { createDemoProvider } from './providers/demo';
import { ProviderRegistry } from './providers/registry';
import { LocalEmbedder, OpenAIEmbedder, type Embedder } from './rag/embedder';
import { FakeSpeaker, FakeTranscriber, OpenAISpeaker, OpenAITranscriber } from './services/audio';

const env = process.env;

export const config = {
  port: Number(env.PORT ?? 3000),
  databaseUrl: env.DATABASE_URL ?? 'postgres://cogfy:cogfy@localhost:5433/minicogfy',
  typesense: {
    url: env.TYPESENSE_URL ?? 'http://localhost:8108',
    apiKey: env.TYPESENSE_API_KEY ?? 'chave-local-de-desenvolvimento',
    collection: 'faq',
  },
  whatsapp: {
    verifyToken: env.WHATSAPP_VERIFY_TOKEN ?? '',
    accessToken: env.WHATSAPP_ACCESS_TOKEN ?? '',
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID ?? '',
    appSecret: env.WHATSAPP_APP_SECRET ?? '',
  },
};

/**
 * Provedores por nome. Os assistentes usam "openai" e "groq" no fallback;
 * as tarefas auxiliares (classificar, rotear, reescrever) usam "barato";
 * a tabela de leads usa "barato" e "caro". "quebrado" sempre falha.
 */
export function buildProviders(): ProviderRegistry {
  const key = env.OPENAI_API_KEY;
  const openai = (model: string, name: string): LlmProvider =>
    key ? new OpenAICompatibleProvider(name, { apiKey: key, model }) : createDemoProvider(`demo(${name})`);

  const groq: LlmProvider = env.GROQ_API_KEY
    ? new OpenAICompatibleProvider('groq', {
        apiKey: env.GROQ_API_KEY,
        model: env.GROQ_MODEL ?? 'llama-3.3-70b-versatile',
        baseUrl: 'https://api.groq.com/openai/v1', // mesmo formato da OpenAI
      })
    : createDemoProvider('demo(groq)');

  return new ProviderRegistry({
    openai: env.FORCE_PRIMARY_FAILURE === 'true' ? new FailingProvider('openai-quebrado') : openai(env.OPENAI_MODEL ?? 'gpt-4o-mini', 'openai'),
    groq,
    barato: openai(env.OPENAI_MODEL ?? 'gpt-4o-mini', 'barato'),
    caro: openai(env.OPENAI_EXPENSIVE_MODEL ?? 'gpt-4o', 'caro'),
    demo: createDemoProvider('demo'),
    quebrado: new FailingProvider('quebrado'),
  }, 'demo');
}

export function buildEmbedder(): Embedder {
  return env.OPENAI_API_KEY
    ? new OpenAIEmbedder(env.OPENAI_API_KEY, env.OPENAI_EMBEDDING_MODEL)
    : new LocalEmbedder();
}

export function buildAudio() {
  return env.OPENAI_API_KEY
    ? { transcriber: new OpenAITranscriber(env.OPENAI_API_KEY), speaker: new OpenAISpeaker(env.OPENAI_API_KEY) }
    : { transcriber: new FakeTranscriber(), speaker: new FakeSpeaker() };
}

// Utilidades dos testes: monta os serviços em memória (sem banco, sem rede).

import type { Pipeline } from '../src/engine/compose';
import type { Incoming, Services } from '../src/engine/types';
import { runTurn } from '../src/engine/run';
import { MemoryStore } from '../src/store/memory';
import { LocalEmbedder } from '../src/rag/embedder';
import { PgCosineRetriever } from '../src/rag/retriever';
import { ProviderRegistry } from '../src/providers/registry';
import { createDemoProvider } from '../src/providers/demo';
import { FakeSpeaker, FakeTranscriber } from '../src/services/audio';
import { RecordingEvents } from '../src/services/events';
import { MemoryJobQueue } from '../src/queue/queue';

export function makeServices(opts: { faq?: MemoryStore['faq']; providers?: ProviderRegistry } = {}): Services & {
  store: MemoryStore; events: RecordingEvents; queue: MemoryJobQueue;
} {
  const store = new MemoryStore(opts.faq ?? []);
  const embedder = new LocalEmbedder();
  return {
    store,
    embedder,
    retrievers: { postgres: new PgCosineRetriever(store, embedder) },
    providers: opts.providers ?? new ProviderRegistry({ demo: createDemoProvider('demo') }, 'demo'),
    transcriber: new FakeTranscriber(),
    speaker: new FakeSpeaker(),
    events: new RecordingEvents(),
    queue: new MemoryJobQueue(),
  };
}

export async function setup(faq: MemoryStore['faq'] = [], providers?: ProviderRegistry) {
  const services = makeServices({ faq, providers });
  const { store } = services;
  const conv = await store.createConversation({ phone: '5531999990000' });
  const send = async (pipeline: Pipeline, text: string, incoming?: Incoming) => {
    // Relê a conversa: uma ferramenta pode ter gravado o nome ou mudado o status.
    const conversation = (await store.getConversation(conv.conversationId))!;
    return runTurn(pipeline, { conversation, text, incoming, services });
  };
  return { services, store, conv, send };
}

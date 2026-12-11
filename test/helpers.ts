// Utilidades dos testes: monta uma rodada com MemoryStore e LocalEmbedder (sem banco, sem rede).

import type { Pipeline } from '../src/engine/compose';
import { runTurn } from '../src/engine/run';
import { MemoryStore } from '../src/store/memory';
import { LocalEmbedder } from '../src/rag/embedder';

export async function setup(faq: MemoryStore['faq'] = []) {
  const store = new MemoryStore(faq);
  const embedder = new LocalEmbedder();
  const conv = await store.createConversation('5531999990000');
  const send = async (pipeline: Pipeline, text: string) => {
    // Relê o contato: uma ferramenta pode ter gravado o nome na rodada anterior.
    const fresh = (await store.getConversation(conv.conversationId))!;
    return runTurn(pipeline, { ...fresh, text, store, embedder });
  };
  return { store, embedder, conv, send };
}

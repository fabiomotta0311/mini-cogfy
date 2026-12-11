// Executa uma "rodada": uma mensagem do usuário passando pela pilha inteira.

import { randomUUID } from 'node:crypto';
import type { Pipeline } from './compose';
import type { ChatContext, Contact } from './types';
import type { Store } from '../store/store';
import type { Embedder } from '../rag/embedder';

export interface TurnResult {
  messageId: string;
  reply: string;
  ctx: ChatContext;
}

export async function runTurn(
  pipeline: Pipeline,
  args: { conversationId: string; contact: Contact; text: string; store: Store; embedder: Embedder },
): Promise<TurnResult> {
  const messageId = randomUUID();
  const ctx: ChatContext = {
    conversationId: args.conversationId,
    messageId,
    contact: args.contact,
    input: args.text,
    systemPrompt: '',
    history: [],
    newMessages: [{ role: 'user', content: args.text }], // a pergunta já entra como mensagem nova
    tools: [],
    state: {},
    trace: [],
    depth: 0,
    services: { store: args.store, embedder: args.embedder },
  };

  await pipeline(ctx);

  // O trace só fica completo quando a pilha inteira voltou, por isso é gravado aqui fora.
  await args.store.saveTrace(args.conversationId, messageId, ctx.trace);
  return { messageId, reply: ctx.reply ?? '', ctx };
}

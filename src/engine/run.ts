// Executa uma "rodada": uma mensagem do usuário passando pela pilha inteira.

import { randomUUID } from 'node:crypto';
import type { Pipeline } from './compose';
import type { ChatContext, Conversation, Incoming, Services } from './types';
import { costUsd } from './model';

export interface TurnResult {
  messageId: string;
  reply: string;
  ctx: ChatContext;
}

export async function runTurn(
  pipeline: Pipeline,
  args: { conversation: Conversation; text: string; incoming?: Incoming; services: Services },
): Promise<TurnResult> {
  const messageId = randomUUID();
  const ctx: ChatContext = {
    conversation: args.conversation,
    conversationId: args.conversation.conversationId,
    messageId,
    contact: args.conversation.contact,
    input: args.text,
    incoming: args.incoming ?? { type: 'text' },
    outgoing: {},
    systemPrompt: '',
    history: [],
    newMessages: [{ role: 'user', content: args.text }], // a pergunta já entra como mensagem nova
    tools: [],
    usage: [],
    state: {},
    trace: [],
    depth: 0,
    services: args.services,
  };

  await pipeline(ctx);

  // O trace só fica completo quando a pilha inteira voltou, por isso é gravado aqui fora.
  const { store, events } = args.services;
  await store.saveTrace(ctx.conversationId, messageId, ctx.trace);
  if (ctx.usage.length) {
    await store.saveUsage(ctx.conversationId, ctx.usage.map((u) => ({ ...u, costUsd: costUsd(u.model, u.inputTokens, u.outputTokens) })));
  }
  // Cobrança do workspace: os créditos das chamadas ao modelo + 1 task por rodada.
  // Rodada barrada antes do modelo (rate limit, sem créditos, atendente humano) não conta task.
  if (ctx.usage.length) {
    const credits = ctx.usage.reduce((sum, u) => sum + u.credits, 0);
    const workspace = await store.chargeWorkspace(credits, 1);
    events.emit(null, 'workspace', workspace);
  }
  events.emit(ctx.conversationId, 'trace', { messageId });
  return { messageId, reply: ctx.reply ?? '', ctx };
}

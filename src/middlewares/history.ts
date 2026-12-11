// 5. history — carrega as últimas N mensagens da conversa (do Postgres).
// Janela de contexto como no Cogfy: por número de mensagens e/ou por horas.
//
// Detalhe importante: só mantemos mensagens de usuário e respostas com texto.
// Pedidos de ferramenta e resultados ficam de fora, porque cortar o histórico
// no meio de um par "pedido → resultado" faz a API da OpenAI recusar a chamada.

import type { Middleware } from '../engine/types';

export function history(opts: { limit: number; hours?: number }): Middleware {
  return {
    name: 'history',
    async run(ctx, next, step) {
      const msgs = await ctx.services.store.lastMessages(ctx.conversationId, { limit: opts.limit * 3, sinceHours: opts.hours });
      ctx.history = msgs
        .filter((m) => m.role === 'user' || (m.role === 'assistant' && m.content && !m.toolCalls?.length))
        .map((m) => ({ role: m.role, content: m.content }) as typeof m) // tira o meta
        .slice(-opts.limit);
      step.input = { limite: opts.limit, horas: opts.hours ?? 'sem limite' };
      step.output = { carregadas: ctx.history.length };
      await next();
    },
  };
}

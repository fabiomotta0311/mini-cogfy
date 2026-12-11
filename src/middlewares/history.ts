// 5. history — carrega as últimas N mensagens da conversa (do Postgres).
//
// Detalhe importante: só mantemos mensagens de usuário e respostas com texto.
// Pedidos de ferramenta e resultados ficam de fora, porque cortar o histórico
// no meio de um par "pedido → resultado" faz a API da OpenAI recusar a chamada.

import type { Middleware } from '../engine/types';

export function history(opts: { limit: number }): Middleware {
  return {
    name: 'history',
    async run(ctx, next, step) {
      const msgs = await ctx.services.store.lastMessages(ctx.conversationId, opts.limit * 3);
      ctx.history = msgs
        .filter((m) => m.role === 'user' || (m.role === 'assistant' && m.content && !m.toolCalls?.length))
        .slice(-opts.limit);
      step.output = { carregadas: ctx.history.length };
      await next();
    },
  };
}

// 10. persist — age NA VOLTA: depois que tudo abaixo terminou, grava as mensagens
// desta rodada (usuário, pedidos de ferramenta, resultados e resposta).
// Usa finally: mesmo se algo abaixo der erro, a pergunta do usuário fica salva.
// Fica logo abaixo do errorHandler para enxergar também as respostas fixas
// do reply e do rateLimit.

import type { Middleware } from '../engine/types';

export function persist(): Middleware {
  return {
    name: 'persist',
    async run(ctx, next, step) {
      try {
        await next();
      } finally {
        await ctx.services.store.saveMessages(ctx.conversationId, ctx.newMessages, ctx.messageId);
        step.output = { gravadas: ctx.newMessages.map((m) => m.role) };
      }
    },
  };
}

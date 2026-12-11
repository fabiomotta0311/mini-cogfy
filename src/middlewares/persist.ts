// 10. persist — age NA VOLTA: depois que tudo abaixo terminou, grava as mensagens
// desta rodada (usuário, pedidos de ferramenta, resultados e resposta).
// Usa finally: mesmo se algo abaixo der erro, a pergunta do usuário fica salva.
// Depois de gravar, avisa a tela em tempo real (Socket.IO) com cada mensagem.

import type { Middleware } from '../engine/types';

export function persist(): Middleware {
  return {
    name: 'persist',
    async run(ctx, next, step) {
      try {
        await next();
      } finally {
        // A resposta pode ter ganhado botões ou áudio na volta: anota no meta.
        const last = ctx.newMessages.at(-1);
        if (last?.role === 'assistant' && last.content && ctx.outgoing.buttons && !last.meta?.buttons) {
          last.meta = { ...last.meta, buttons: ctx.outgoing.buttons };
        }
        const saved = await ctx.services.store.saveMessages(ctx.conversationId, ctx.newMessages, ctx.messageId);
        for (const m of saved) ctx.services.events.emit(ctx.conversationId, 'message', m);
        step.output = { gravadas: ctx.newMessages.map((m) => m.role) };
      }
    },
  };
}

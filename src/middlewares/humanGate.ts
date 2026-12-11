// Atendimento humano ("Service Queues" no Cogfy): se a conversa está na fila
// ou com um atendente, o bot fica em silêncio. A mensagem do usuário ainda é
// gravada (o persist está acima) e aparece em tempo real no painel do atendente.

import type { Middleware } from '../engine/types';

export function humanGate(): Middleware {
  return {
    name: 'humanGate',
    async run(ctx, next, step) {
      if (ctx.conversation.status === 'bot') return next();
      ctx.reply = '';
      ctx.services.events.emit(null, 'conversationUpdated', { conversationId: ctx.conversationId });
      step.output = `conversa com status "${ctx.conversation.status}": bot em silêncio`;
    },
  };
}

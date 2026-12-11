// 1. errorHandler — fica no TOPO da pilha. Como tudo roda "dentro" dele,
// qualquer erro lá embaixo sobe até aqui. O usuário recebe uma resposta educada
// em vez de silêncio, e o erro fica registrado no trace.

import type { Middleware } from '../engine/types';

export function errorHandler(message = 'Desculpe, aconteceu um erro inesperado. Tente de novo em instantes.'): Middleware {
  return {
    name: 'errorHandler',
    async run(ctx, next, step) {
      try {
        await next();
      } catch (err) {
        console.error('[errorHandler]', err);
        ctx.reply = message;
        step.output = { capturado: err instanceof Error ? err.message : String(err) };
      }
    },
  };
}

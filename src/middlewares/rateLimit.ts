// 2. rateLimit — N mensagens por minuto, por conversa.
// Janela deslizante em memória. Num sistema com várias instâncias, isso iria para o Redis.
// Se estourar, responde e NÃO chama next(): a pilha para aqui (curto-circuito).

import type { Middleware } from '../engine/types';

export function rateLimit(opts: {
  perMinute: number;
  message?: string;
  now?: () => number;
  hits?: Map<string, number[]>; // compartilhado entre assistentes (a pilha é recriada quando a config muda)
}): Middleware {
  const hits = opts.hits ?? new Map<string, number[]>(); // conversationId -> horários das mensagens
  const now = opts.now ?? Date.now;

  return {
    name: 'rateLimit',
    async run(ctx, next, step) {
      const t = now();
      const recent = (hits.get(ctx.conversationId) ?? []).filter((h) => t - h < 60_000);
      recent.push(t);
      hits.set(ctx.conversationId, recent);
      step.input = { mensagensNoUltimoMinuto: recent.length, limite: opts.perMinute };

      if (recent.length > opts.perMinute) {
        ctx.reply = opts.message ?? 'Você mandou muitas mensagens. Espere um minuto, por favor.';
        ctx.newMessages.push({ role: 'assistant', content: ctx.reply });
        step.output = 'bloqueado';
        return; // sem next()
      }
      await next();
    },
  };
}

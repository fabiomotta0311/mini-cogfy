// 3. reply — resposta fixa quando uma condição é verdadeira (ex.: "/help").
// Não gasta token: responde e encerra a pilha sem chegar ao modelo.
// A ORDEM importa: antes do rateLimit, o "/help" fica sempre livre;
// depois dele, o "/help" também conta no limite. (Há um teste sobre isso.)

import type { ChatContext, Middleware } from '../engine/types';

export function reply(opts: { name?: string; when: (ctx: ChatContext) => boolean; text: string }): Middleware {
  return {
    name: opts.name ?? 'reply',
    async run(ctx, next, step) {
      if (!opts.when(ctx)) return next();
      ctx.reply = opts.text;
      ctx.newMessages.push({ role: 'assistant', content: opts.text });
      step.output = { respostaFixa: opts.text };
    },
  };
}

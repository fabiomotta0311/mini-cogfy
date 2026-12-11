// 4. instructions — monta o prompt de sistema.
//   mode 'override': substitui tudo que veio antes
//   mode 'append':   acrescenta no fim
//   when (opcional): só age se a condição for verdadeira
// O texto pode ser uma função do contexto (ex.: usar o nome do contato).

import type { ChatContext, Middleware } from '../engine/types';

export function instructions(opts: {
  name?: string;
  mode: 'override' | 'append';
  text: string | ((ctx: ChatContext) => string);
  when?: (ctx: ChatContext) => boolean;
}): Middleware {
  return {
    name: opts.name ?? `instructions(${opts.mode})`,
    async run(ctx, next, step) {
      if (opts.when && !opts.when(ctx)) {
        step.output = 'condição falsa: nada injetado';
        return next();
      }
      const t = typeof opts.text === 'function' ? opts.text(ctx) : opts.text;
      ctx.systemPrompt = opts.mode === 'override' ? t : [ctx.systemPrompt, t].filter(Boolean).join('\n\n');
      step.output = { injetado: t };
      await next();
    },
  };
}

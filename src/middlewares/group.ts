// 9. group — um bloco de middlewares que só roda se a condição for verdadeira.
// É assim que o Cogfy faz "delegação entre agentes" sem outro serviço:
// cada persona tem um grupo com as próprias instruções, RAG e ferramentas.
// Se a condição é falsa, o grupo é pulado e a pilha segue normalmente.

import type { ChatContext, Middleware } from '../engine/types';
import { compose } from '../engine/compose';

export function group(opts: {
  name: string;
  when?: (ctx: ChatContext) => boolean;
  middlewares: Middleware[];
}): Middleware {
  const inner = compose(opts.middlewares);
  return {
    name: `group:${opts.name}`,
    async run(ctx, next, step) {
      if (opts.when && !opts.when(ctx)) {
        step.output = 'condição falsa: grupo pulado';
        return next();
      }
      // O último middleware do grupo, ao chamar next(), continua na pilha de fora.
      await inner(ctx, next);
    },
  };
}

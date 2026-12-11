// Classificador: pergunta ao modelo em qual categoria a mensagem se encaixa
// e guarda a resposta em ctx.state[key]. Os grupos usam isso como condição.
// (No Cogfy, é a operação "classificar" de uma coluna.)

import type { LlmProvider, Middleware } from '../engine/types';
import { callModel } from '../engine/model';

export function classify(opts: {
  key: string;
  categories: string[];
  fallbackCategory: string;
  provider: LlmProvider;
}): Middleware {
  return {
    name: `classify(${opts.key})`,
    async run(ctx, next, step) {
      const res = await callModel(ctx, opts.provider, {
        system:
          `CLASSIFICADOR. Responda só com uma palavra, uma destas categorias: ${opts.categories.join(', ')}. ` +
          `Escolha a que melhor descreve quem está escrevendo.`,
        messages: [{ role: 'user', content: ctx.input }],
        tools: [],
      }, 'classificar');
      const answer = (res.content ?? '').trim().toLowerCase();
      // Nunca confie cegamente no texto do modelo: valide contra a lista.
      const category = opts.categories.find((c) => answer.includes(c)) ?? opts.fallbackCategory;
      ctx.state[opts.key] = category;
      step.output = { respostaDoModelo: answer, categoria: category };
      await next();
    },
  };
}

// "Standalone Question" (existe no Cogfy como middleware/plugin):
// reescreve a pergunta usando o histórico ANTES da busca no RAG.
//   histórico: "qual o horário da clínica?"   pergunta: "e aos sábados?"
//   reescrita: "qual o horário da clínica aos sábados?"
// Sem isso, a busca por "e aos sábados?" não acha nada.
// A pergunta original continua indo para o modelo; só a BUSCA usa a reescrita.

import type { LlmProvider, Middleware } from '../engine/types';
import { callModel } from '../engine/model';

export function standaloneQuestion(provider: LlmProvider): Middleware {
  return {
    name: 'standaloneQuestion',
    async run(ctx, next, step) {
      if (!ctx.history.length) {
        step.output = 'sem histórico: pergunta já é independente';
        return next();
      }
      const res = await callModel(ctx, provider, {
        system:
          'REESCRITA. Reescreva a última mensagem do usuário como uma pergunta completa e independente, ' +
          'usando o histórico para resolver referências ("isso", "e aos sábados?"). Responda só com a pergunta.',
        messages: [...ctx.history.slice(-6), { role: 'user', content: ctx.input }],
        tools: [],
      }, 'reescrever');
      ctx.state.searchQuery = res.content?.trim() || ctx.input;
      step.input = { original: ctx.input };
      step.output = { reescrita: ctx.state.searchQuery };
      await next();
    },
  };
}

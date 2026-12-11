// O "centro da cebola": chama um provedor de modelo.
// É terminal: não chama next(). Monta o pedido a partir do contexto
// (prompt de sistema + histórico + mensagens desta rodada + ferramentas).

import type { LlmProvider, Middleware } from '../engine/types';
import { callModel } from '../engine/model';

export function llm(provider: LlmProvider): Middleware {
  return {
    name: `llm:${provider.name}`,
    async run(ctx, _next, step) {
      const req = {
        system: ctx.systemPrompt,
        messages: [...ctx.history, ...ctx.newMessages],
        tools: ctx.tools.map(({ name, description, parameters }) => ({ name, description, parameters })),
        reasoningEffort: ctx.assistant?.reasoningEffort,
      };
      step.input = req; // é isso que a "inspeção" mostra: o pedido exato ao modelo

      const res = await callModel(ctx, provider, req, 'resposta');
      step.output = res;

      ctx.lastResponse = res;
      ctx.newMessages.push(
        res.toolCalls.length
          ? { role: 'assistant', content: res.content, toolCalls: res.toolCalls }
          : { role: 'assistant', content: res.content },
      );
      if (res.content) ctx.reply = res.content;
    },
  };
}

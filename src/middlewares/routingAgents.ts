// "Routing Agents" (plugin do Cogfy Messenger): um assistente de triagem
// encaminha a conversa para outro assistente, conforme a descrição de cada rota.
//
// Como funciona aqui:
// 1. Pergunta ao modelo qual rota combina com a mensagem (ou "nenhuma").
// 2. Se escolheu uma rota: grava o novo assistente na conversa (as próximas
//    mensagens já vão direto para ele) e roda a pilha DELE agora, dentro desta.
//    É uma cebola dentro da cebola: no trace, aparece "assistant:medico" aninhado.
// 3. Se não escolheu: segue a pilha da triagem normalmente.

import type { LlmProvider, Middleware } from '../engine/types';
import type { Pipeline } from '../engine/compose';
import { callModel } from '../engine/model';

export function routingAgents(opts: {
  routes: { assistantId: string; description: string }[];
  provider: LlmProvider;
  loadAssistant: (assistantId: string) => Promise<Pipeline>;
}): Middleware {
  return {
    name: 'routingAgents',
    async run(ctx, next, step) {
      const ids = opts.routes.map((r) => r.assistantId);
      const res = await callModel(ctx, opts.provider, {
        system:
          `ROTEADOR. Decida para qual assistente encaminhar. rotas: ${ids.join(', ')}. ` +
          opts.routes.map((r) => `${r.assistantId} = ${r.description}`).join('; ') +
          '. Responda só com o id da rota, ou "nenhuma" se nenhuma servir.',
        messages: [{ role: 'user', content: ctx.input }],
        tools: [],
      }, 'rotear');
      const answer = (res.content ?? '').trim().toLowerCase();
      const target = ids.find((id) => answer.includes(id));
      step.input = { rotas: opts.routes };

      if (!target) {
        step.output = { escolha: 'nenhuma: a triagem responde' };
        return next();
      }

      step.output = { escolha: target };
      await ctx.services.store.setConversationAssistant(ctx.conversationId, target);
      ctx.conversation.assistantId = target;
      ctx.services.events.emit(ctx.conversationId, 'routed', { assistantId: target });

      // Limpa o que a triagem montou e entrega para o especialista.
      ctx.systemPrompt = '';
      ctx.tools = [];
      const specialist = await opts.loadAssistant(target);
      await specialist(ctx);
    },
  };
}

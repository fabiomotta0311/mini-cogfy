// Marca no contexto qual assistente está respondendo. Fica no topo da parte
// "do assistente" da pilha; no trace aparece como "assistant:triagem", "assistant:medico"...

import type { Middleware } from '../engine/types';
import type { AssistantConfig } from '../assistants/schema';

export function assistant(config: AssistantConfig): Middleware {
  return {
    name: `assistant:${config.id}`,
    async run(ctx, next, step) {
      ctx.assistant = config;
      step.input = { nome: config.name, modelos: config.models, plugins: config.plugins.map((p) => p.type) };
      await next();
    },
  };
}

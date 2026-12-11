// 8. fallback — um grupo que tenta os filhos em ordem até um dar certo.
// Uso típico: fallback([llm(openai), llm(groq)]). Se a OpenAI cair, o Groq responde.
// Cada tentativa aparece no trace, com o erro de quem falhou.

import type { Middleware } from '../engine/types';
import { compose } from '../engine/compose';

export function fallback(children: Middleware[], name = 'fallback'): Middleware {
  return {
    name,
    async run(ctx, next, step) {
      const errors: string[] = [];
      for (const child of children) {
        try {
          // Cada filho roda como uma mini-pilha; se ele chamar next(), segue a pilha de fora.
          await compose([child])(ctx, next);
          step.output = { usado: child.name, falhas: errors };
          return;
        } catch (err) {
          errors.push(`${child.name}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      throw new Error(`Todos os provedores falharam -> ${errors.join(' | ')}`);
    },
  };
}

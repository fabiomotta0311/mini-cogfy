// credits — o workspace ainda tem créditos e tasks? Se não, o bot avisa e para aqui.
// No Cogfy, o rodapé mostra "Credits 100.000" e "Tasks 22 / 100K": é a cobrança do workspace.
// O débito acontece no fim da rodada (run.ts), somando o que cada chamada ao modelo gastou.

import type { Middleware } from '../engine/types';

export function credits(opts: { message?: string } = {}): Middleware {
  return {
    name: 'credits',
    async run(ctx, next, step) {
      const ws = await ctx.services.store.getWorkspace();
      step.input = { creditos: ws.credits, tasks: `${ws.tasksUsed}/${ws.tasksLimit}` };
      if (ws.credits <= 0 || ws.tasksUsed >= ws.tasksLimit) {
        ctx.reply = opts.message ?? 'O atendimento automático está pausado: o workspace ficou sem créditos.';
        ctx.newMessages.push({ role: 'assistant', content: ctx.reply });
        step.output = 'bloqueado: sem créditos ou tasks';
        return; // sem next(): nenhum modelo é chamado
      }
      await next();
    },
  };
}

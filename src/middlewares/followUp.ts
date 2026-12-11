// "Follow Up" (gatilho do Cogfy): na volta, agenda um job para daqui a X minutos.
// Quando o job rodar (src/queue/handlers.ts), ele confere se o usuário respondeu
// e se a janela de 24 h do WhatsApp ainda está aberta.

import type { Middleware } from '../engine/types';

export function followUp(opts: { afterMinutes: number; text: string; templateName: string }): Middleware {
  return {
    name: 'followUp',
    async run(ctx, next, step) {
      await next();
      if (!ctx.reply) return;
      const runAt = new Date(Date.now() + opts.afterMinutes * 60_000);
      const jobId = await ctx.services.queue.enqueue('followUp', {
        conversationId: ctx.conversationId,
        text: opts.text,
        templateName: opts.templateName,
        scheduledAt: new Date().toISOString(),
      }, { runAt });
      step.output = { jobAgendado: jobId, para: runAt.toISOString() };
    },
  };
}

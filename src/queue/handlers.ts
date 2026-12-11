// O que cada tipo de job faz. O worker (queue.ts) chama estes handlers
// e cuida das novas tentativas se algum lançar erro.

import type { Services } from '../engine/types';
import type { AssistantRuntime } from '../assistants/build';
import type { JobHandler } from './queue';
import { runTurn } from '../engine/run';
import { downloadMedia, sendReply, sendTemplate, windowOpen, type IncomingWhatsapp, type WhatsappConfig } from '../whatsapp';

export function createHandlers(deps: { services: Services; runtime: AssistantRuntime; whatsapp: WhatsappConfig }): Record<string, JobHandler> {
  const { services, runtime, whatsapp } = deps;

  return {
    // Mensagem que chegou pelo webhook do WhatsApp.
    'whatsapp.incoming': async (job) => {
      const m = job.payload as IncomingWhatsapp;
      const conversation = await services.store.findOrCreateConversationByPhone(m.from);
      const pipeline = await runtime.pipeline(conversation.assistantId);

      const result = m.kind === 'audio'
        ? await runTurn(pipeline, {
            conversation, text: '[áudio]', services,
            incoming: { type: 'audio', ...(await downloadMedia(whatsapp, m.mediaId)) },
          })
        : await runTurn(pipeline, { conversation, text: m.text, services });

      if (result.reply || result.ctx.outgoing.audio) {
        await sendReply(whatsapp, m.from, { text: result.reply, ...result.ctx.outgoing });
      }
    },

    // Follow-up agendado pelo middleware followUp.
    followUp: async (job) => {
      const { conversationId, text, templateName, scheduledAt } = job.payload;
      const conv = await services.store.getConversation(conversationId);
      if (!conv) return;
      // O usuário escreveu depois do agendamento? Então não precisa de follow-up.
      if (conv.lastUserMessageAt && new Date(conv.lastUserMessageAt) > new Date(scheduledAt)) return;
      if (conv.status !== 'bot') return; // está com humano

      const open = windowOpen(conv.lastUserMessageAt);
      const message = open
        ? { role: 'assistant' as const, content: text, meta: { followUp: true } }
        : { role: 'assistant' as const, content: `[template: ${templateName}]`, meta: { followUp: true, template: templateName } };

      if (conv.contact.phone) {
        if (open) await sendReply(whatsapp, conv.contact.phone, { text });
        else await sendTemplate(whatsapp, conv.contact.phone, templateName);
      }
      const saved = await services.store.saveMessages(conversationId, [message]);
      for (const s of saved) services.events.emit(conversationId, 'message', s);
    },
  };
}

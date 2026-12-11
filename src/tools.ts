// As ferramentas que o modelo pode pedir. Cada uma tem:
// - name e description: o modelo lê isso para decidir quando usar
// - parameters: JSON Schema dos argumentos
// - execute: o código que roda NO NOSSO servidor (o modelo nunca executa nada)

import type { Tool } from './engine/types';

// Plugin "Clock".
export const getDate: Tool = {
  name: 'getDate',
  description: 'Retorna a data e a hora atuais no fuso de São Paulo.',
  parameters: { type: 'object', properties: {}, additionalProperties: false },
  async execute() {
    return new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  },
};

// Plugin "Contact" — memória estruturada: em vez de confiar no histórico, gravamos o nome
// numa coluna. Um middleware de instructions (modo append) devolve o nome ao prompt.
export const setUserName: Tool = {
  name: 'setUserName',
  description: 'Salva o nome do usuário quando ele disser como se chama.',
  parameters: {
    type: 'object',
    properties: { name: { type: 'string', description: 'Primeiro nome do usuário' } },
    required: ['name'],
    additionalProperties: false,
  },
  async execute(args: { name: string }, ctx) {
    await ctx.services.store.setContactName(ctx.contact.id, args.name);
    ctx.contact.name = args.name; // já vale para a próxima chamada ao modelo nesta rodada
    return { ok: true, name: args.name };
  },
};

// Plugin "Reply Buttons": a resposta sai com botões (no WhatsApp, até 3, com até 20 caracteres).
// endsTurn: o texto e os botões já são a resposta final; o modelo não é chamado de novo.
export const replyButtons: Tool = {
  name: 'responderComBotoes',
  description: 'Responde ao usuário com uma pergunta e até 3 botões de opção. Use quando houver poucas opções claras.',
  parameters: {
    type: 'object',
    properties: {
      texto: { type: 'string' },
      botoes: { type: 'array', items: { type: 'string', maxLength: 20 }, minItems: 1, maxItems: 3 },
    },
    required: ['texto', 'botoes'],
    additionalProperties: false,
  },
  endsTurn: true,
  async execute(args: { texto: string; botoes: string[] }, ctx) {
    ctx.reply = args.texto;
    ctx.outgoing.buttons = args.botoes.slice(0, 3).map((b) => b.slice(0, 20));
    return { ok: true };
  },
};

// Plugin "Assign Conversation": coloca a conversa numa fila de atendimento humano.
export function assignToQueue(queue: string): Tool {
  return {
    name: 'transferirParaAtendente',
    description: 'Transfere a conversa para um atendente humano. Use quando o usuário pedir ou quando você não puder ajudar.',
    parameters: {
      type: 'object',
      properties: { motivo: { type: 'string' } },
      required: ['motivo'],
      additionalProperties: false,
    },
    async execute(args: { motivo: string }, ctx) {
      await ctx.services.store.setConversationStatus(ctx.conversationId, 'queued', queue);
      ctx.conversation.status = 'queued';
      ctx.conversation.queue = queue;
      ctx.services.events.emit(null, 'conversationUpdated', { conversationId: ctx.conversationId, queue, motivo: args.motivo });
      return { ok: true, fila: queue, aviso: 'Diga ao usuário que um atendente vai responder em breve.' };
    },
  };
}

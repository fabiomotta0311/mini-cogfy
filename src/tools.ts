// As ferramentas que o modelo pode pedir. Cada uma tem:
// - name e description: o modelo lê isso para decidir quando usar
// - parameters: JSON Schema dos argumentos
// - execute: o código que roda NO NOSSO servidor (o modelo nunca executa nada)

import type { Tool } from './engine/types';

export const getDate: Tool = {
  name: 'getDate',
  description: 'Retorna a data e a hora atuais no fuso de São Paulo.',
  parameters: { type: 'object', properties: {}, additionalProperties: false },
  async execute() {
    return new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  },
};

// "Memória estruturada": em vez de confiar no histórico, gravamos o nome numa coluna.
// Um middleware de instructions (modo append) devolve o nome ao prompt em toda mensagem.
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

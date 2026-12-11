// A configuração de um assistente, validada com Zod (o Cogfy usa Zod e Yup no frontend).
// No Cogfy Messenger, isto é a tela "Assistente": instruções, modelo, reasoning effort,
// base de conhecimento e PLUGINS. Aqui é um JSON guardado no Postgres (tabela assistants).

import { z } from 'zod';

const toolName = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/, 'até 64 letras, números, _ ou -');

// "Guardrails": proteção em código (injeção, vazamento de prompt, escopo, dados pessoais).
export const GuardrailsPlugin = z.object({
  type: z.literal('guardrails'),
  mode: z.enum(['enforce', 'audit']).default('enforce'),
  injection: z.boolean().default(true),
  promptLeak: z.boolean().default(true),
  pii: z.boolean().default(true),
  // Barra "responda apenas com X" mesmo sem tentativa anterior na conversa.
  blockDictatedOutput: z.boolean().default(false),
  forbiddenTopics: z.array(z.object({ name: z.string(), pattern: z.string() })).default([]),
  fallback: z.string().default('Desculpe, não posso ajudar com isso. Posso ajudar com horários, endereço, convênios e agendamentos.'),
});

export const PluginSchema = z.discriminatedUnion('type', [
  // Resposta fixa sem modelo (ex.: "/help").
  z.object({ type: z.literal('reply'), trigger: z.string(), text: z.string() }),
  // "Clock": ferramenta getDate.
  z.object({ type: z.literal('clock') }),
  // "Contact": ferramenta setUserName + instrução com o nome (memória estruturada).
  z.object({ type: z.literal('contact') }),
  // Áudio do usuário vira texto antes de tudo.
  z.object({ type: z.literal('transcribe') }),
  // "Speaker": gera voz na volta. merge = só áudio; append = texto + áudio.
  z.object({
    type: z.literal('speaker'),
    mode: z.enum(['merge', 'append']).default('append'),
    when: z.enum(['always', 'userSentAudio']).default('userSentAudio'),
  }),
  // Reescreve a pergunta usando o histórico, antes da busca.
  z.object({ type: z.literal('standaloneQuestion'), model: z.string().optional() }),
  // Base de conhecimento.
  z.object({
    type: z.literal('rag'),
    engine: z.enum(['postgres', 'typesense']).default('postgres'),
    maxCount: z.number().int().min(1).default(2),
    minSimilarity: z.number().min(0).max(1).default(0.3),
  }),
  // "HTTP Request": uma ferramenta que chama uma API. {{param}} na URL vira argumento.
  z.object({
    type: z.literal('httpRequest'),
    name: toolName,
    description: z.string(),
    method: z.enum(['GET', 'POST']).default('GET'),
    url: z.string().url(),
    parameters: z.record(z.string(), z.unknown()).default({ type: 'object', properties: {} }),
    headers: z.record(z.string(), z.string()).optional(),
  }),
  // "MCP Server": as ferramentas vêm de um servidor MCP (processo local via stdio).
  z.object({ type: z.literal('mcp'), name: toolName, command: z.string(), args: z.array(z.string()).default([]) }),
  // "Reply Buttons": o modelo responde com até 3 botões do WhatsApp.
  z.object({ type: z.literal('replyButtons') }),
  // "Assign Conversation": passa para uma fila de atendimento humano.
  z.object({ type: z.literal('assignConversation'), queue: z.string() }),
  // "Routing Agents": encaminha para outro assistente, conforme a descrição de cada rota.
  z.object({
    type: z.literal('routingAgents'),
    routes: z.array(z.object({ assistantId: z.string(), description: z.string() })).min(1),
    model: z.string().optional(),
  }),
  // "Follow Up": se o usuário sumir, manda uma mensagem depois de X minutos.
  z.object({
    type: z.literal('followUp'),
    afterMinutes: z.number().positive(),
    text: z.string(),
    templateName: z.string().default('retomar_conversa'),
  }),
  GuardrailsPlugin,
]);

export const AssistantSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string(),
  instructions: z.string(),
  // Ordem do fallback: tenta o primeiro; se falhar, o próximo.
  models: z.array(z.string()).min(1),
  reasoningEffort: z.enum(['low', 'medium', 'high']).optional(),
  // Janela de contexto: por número de mensagens e/ou por horas.
  contextWindow: z.object({ messages: z.number().int().min(0).default(10), hours: z.number().positive().optional() }).default({ messages: 10 }),
  rateLimitPerMinute: z.number().int().positive().default(5),
  plugins: z.array(PluginSchema).default([]),
});

export type PluginConfig = z.infer<typeof PluginSchema>;
export type AssistantConfig = z.infer<typeof AssistantSchema>;
export type PluginOf<T extends PluginConfig['type']> = Extract<PluginConfig, { type: T }>;

// Tipos centrais do motor. Leia este arquivo primeiro.

import type { Store } from '../store/store';
import type { Embedder } from '../rag/embedder';

// ---------- Mensagens (mesmo formato do chat da OpenAI) ----------

export interface ToolCall {
  id: string;
  name: string;
  arguments: string; // JSON em texto, como a OpenAI devolve
}

export type ChatMessage =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; toolCalls?: ToolCall[] }
  | { role: 'tool'; content: string; toolCallId: string };

// ---------- Provedor de modelo (OpenAI, Groq, falso...) ----------

export interface ToolSchema {
  name: string;
  description: string;
  parameters: Record<string, unknown>; // JSON Schema dos argumentos
}

export interface LlmRequest {
  system: string;
  messages: ChatMessage[];
  tools: ToolSchema[];
}

export interface LlmResponse {
  content: string | null;
  toolCalls: ToolCall[];
}

export interface LlmProvider {
  name: string;
  chat(req: LlmRequest): Promise<LlmResponse>;
}

// ---------- Ferramentas ----------

export interface Tool extends ToolSchema {
  execute(args: any, ctx: ChatContext): Promise<unknown>;
}

// ---------- Contexto: o "objeto que viaja" pela pilha ----------

export interface Contact {
  id: string;
  phone: string | null;
  name: string | null;
}

export interface ChatContext {
  conversationId: string;
  messageId: string; // id da mensagem do usuário desta rodada
  contact: Contact;
  input: string; // texto do usuário

  systemPrompt: string; // montado pelos middlewares de instructions e retrieval
  history: ChatMessage[]; // carregado pelo middleware history
  newMessages: ChatMessage[]; // tudo que nasce nesta rodada; o persist grava
  tools: Tool[]; // ferramentas disponíveis para o modelo nesta rodada
  lastResponse?: LlmResponse; // última resposta do modelo
  reply?: string; // texto final que volta para o usuário

  state: Record<string, unknown>; // espaço livre (ex.: persona escolhida)
  trace: TraceStep[]; // rastreamento de cada etapa
  depth: number; // profundidade atual na "cebola" (para desenhar o trace)

  services: { store: Store; embedder: Embedder };
}

// ---------- Middleware e rastreamento ----------

export type Next = () => Promise<void>;

/**
 * Um middleware recebe o contexto, a função next() e o "step" do trace,
 * onde pode anotar a entrada e a saída que quer mostrar na inspeção.
 * - Código ANTES de `await next()` roda na ida.
 * - Código DEPOIS de `await next()` roda na volta.
 * - Não chamar next() interrompe a pilha (curto-circuito).
 */
export interface Middleware {
  name: string;
  run(ctx: ChatContext, next: Next, step: TraceStep): Promise<void>;
}

export interface TraceStep {
  name: string;
  depth: number;
  calledNext: boolean; // false = este middleware encerrou a pilha
  input?: unknown;
  output?: unknown;
  error?: string;
  durationMs: number; // inclui o tempo das camadas de dentro (é uma cebola)
}

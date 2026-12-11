// Tipos centrais do motor. Leia este arquivo primeiro.

import type { Store } from '../store/store';
import type { Embedder } from '../rag/embedder';
import type { Retriever } from '../rag/retriever';
import type { Transcriber, Speaker } from '../services/audio';
import type { Events } from '../services/events';
import type { JobQueue } from '../queue/queue';
import type { ProviderRegistry } from '../providers/registry';
import type { AssistantConfig } from '../assistants/schema';

// ---------- Mensagens (mesmo formato do chat da OpenAI) ----------

export interface ToolCall {
  id: string;
  name: string;
  arguments: string; // JSON em texto, como a OpenAI devolve
}

/** Informação extra que não vai para o modelo, mas fica gravada e aparece na tela. */
export interface MessageMeta {
  author?: 'bot' | 'human'; // human = atendente respondeu pela fila
  buttons?: string[]; // botões de resposta (WhatsApp "Reply Buttons")
  audio?: boolean; // o usuário mandou áudio
  followUp?: boolean; // mensagem automática de follow-up
  template?: string; // enviada como template (fora da janela de 24 h)
  guardrail?: string; // resposta padrão dada por um guardrail (módulo:regra)
}

export type ChatMessage = (
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; toolCalls?: ToolCall[] }
  | { role: 'tool'; content: string; toolCallId: string }
) & { meta?: MessageMeta };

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
  reasoningEffort?: 'low' | 'medium' | 'high'; // só para modelos de raciocínio
}

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface LlmResponse {
  content: string | null;
  toolCalls: ToolCall[];
  usage?: LlmUsage;
}

export interface LlmProvider {
  name: string; // ex.: "openai"
  model: string; // ex.: "gpt-4o-mini" (usado no cálculo de custo)
  /** Qual conexão (credencial do workspace) atende. Sem isto, veio do .env. */
  connection?: { id: string; name: string };
  chat(req: LlmRequest): Promise<LlmResponse>;
}

// ---------- Ferramentas ----------

export interface Tool extends ToolSchema {
  /** true = depois de executar, a rodada acaba (o modelo não é chamado de novo). */
  endsTurn?: boolean;
  execute(args: any, ctx: ChatContext): Promise<unknown>;
}

// ---------- Conversa e contato ----------

export interface Contact {
  id: string;
  phone: string | null;
  name: string | null;
}

export type ConversationStatus = 'bot' | 'queued' | 'human';

export interface Conversation {
  conversationId: string;
  contact: Contact;
  assistantId: string; // assistente que responde agora (muda com o Routing Agents)
  status: ConversationStatus; // bot responde, ou está na fila / com atendente humano
  queue: string | null;
  lastUserMessageAt: string | null; // base da janela de 24 h do WhatsApp
}

// ---------- Contexto: o "objeto que viaja" pela pilha ----------

export type Incoming =
  | { type: 'text' }
  | { type: 'audio'; audio: Buffer; mimeType: string };

export interface Outgoing {
  buttons?: string[];
  audio?: { base64: string; mimeType: string };
  audioMode?: 'merge' | 'append'; // merge = só áudio; append = texto + áudio
}

export interface UsageRecord extends LlmUsage {
  provider: string;
  model: string;
  purpose: string; // "resposta", "classificar", "reescrever"...
  connectionId?: string;
  connectionName?: string;
  credits: number; // créditos do workspace gastos nesta chamada
}

export interface Services {
  store: Store;
  embedder: Embedder;
  retrievers: Record<string, Retriever>; // "postgres", "typesense"
  providers: ProviderRegistry;
  transcriber: Transcriber;
  speaker: Speaker;
  events: Events;
  queue: JobQueue;
}

export interface ChatContext {
  conversation: Conversation;
  conversationId: string;
  messageId: string; // id da mensagem do usuário desta rodada
  contact: Contact;
  input: string; // texto do usuário (já transcrito, se era áudio)
  incoming: Incoming;
  outgoing: Outgoing;
  assistant?: AssistantConfig; // definido pelo primeiro middleware do assistente

  systemPrompt: string; // montado pelos middlewares de instructions e retrieval
  history: ChatMessage[]; // carregado pelo middleware history
  newMessages: ChatMessage[]; // tudo que nasce nesta rodada; o persist grava
  tools: Tool[]; // ferramentas disponíveis para o modelo nesta rodada
  lastResponse?: LlmResponse; // última resposta do modelo
  reply?: string; // texto final que volta para o usuário
  usage: UsageRecord[]; // tokens gastos nesta rodada (vira custo)

  state: Record<string, unknown>; // espaço livre (ex.: persona, pergunta reescrita)
  trace: TraceStep[]; // rastreamento de cada etapa
  depth: number; // profundidade atual na "cebola" (para desenhar o trace)

  services: Services;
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

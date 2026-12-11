// O "contrato" do armazenamento. Duas implementações:
// - PgStore: Postgres de verdade, SQL à mão (usado pelo servidor)
// - MemoryStore: tudo em memória (usado pelos testes, sem precisar de banco)
// Os middlewares só conhecem esta interface.

import type { ChatMessage, Conversation, ConversationStatus, TraceStep, UsageRecord } from '../engine/types';
import type { AssistantConfig } from '../assistants/schema';
import type { Collection, TableRecord, CellInfo } from '../tables/types';
import type { RedteamRun, RunConfig } from '../redteam/types';

export interface GuardrailEvent {
  conversationId: string | null;
  assistantId: string | null;
  module: string;
  rule: string;
  action: string;
}

export interface GuardrailStat { module: string; rule: string; action: string; count: number }

export interface StoredMessage {
  id: string;
  message: ChatMessage;
  createdAt: string;
}

export interface FaqRow {
  id: number;
  question: string;
  answer: string;
  embedding: number[] | null;
}

export interface UsageRow {
  bucket: string; // início da hora ou do dia
  provider: string;
  model: string;
  connection: string; // nome da conexão, ou ".env" quando a chave veio do arquivo
  calls: number;
  credits: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

/** Uma conexão como está no banco. O segredo só existe criptografado. */
export interface ConnectionRow {
  id: string;
  provider: string; // openai, groq, compatible
  name: string;
  configEncrypted: string;
  configHint: Record<string, unknown>; // o que pode aparecer na tela
  enabled: boolean;
  isDefault: boolean;
  createdAt: string;
}

export interface Workspace {
  name: string;
  credits: number;
  tasksUsed: number;
  tasksLimit: number;
}

export interface Store {
  // --- conversas ---
  createConversation(opts?: { phone?: string | null; assistantId?: string }): Promise<Conversation>;
  /** Usado pelo WhatsApp: um telefone = uma conversa. */
  findOrCreateConversationByPhone(phone: string, assistantId?: string): Promise<Conversation>;
  getConversation(conversationId: string): Promise<Conversation | null>;
  listConversations(filter?: { status?: ConversationStatus }): Promise<Conversation[]>;
  setConversationAssistant(conversationId: string, assistantId: string): Promise<void>;
  setConversationStatus(conversationId: string, status: ConversationStatus, queue?: string | null): Promise<void>;
  setContactName(contactId: string, name: string): Promise<void>;

  // --- mensagens e trace ---
  lastMessages(conversationId: string, opts: { limit: number; sinceHours?: number }): Promise<ChatMessage[]>;
  listMessages(conversationId: string): Promise<StoredMessage[]>;
  /** O primeiro id é usado na mensagem do usuário (o mesmo id do trace). */
  saveMessages(conversationId: string, messages: ChatMessage[], firstId?: string): Promise<StoredMessage[]>;
  saveTrace(conversationId: string, messageId: string, steps: TraceStep[]): Promise<void>;
  getTrace(conversationId: string, messageId: string): Promise<TraceStep[] | null>;

  // --- RAG ---
  listFaq(): Promise<FaqRow[]>;
  setFaqEmbedding(id: number, embedding: number[]): Promise<void>;

  // --- WhatsApp ---
  /** Devolve true se é a primeira vez que vemos esse id (idempotência do webhook). */
  markWebhookMessage(messageId: string): Promise<boolean>;

  // --- custo ---
  saveUsage(conversationId: string | null, records: (UsageRecord & { costUsd: number })[]): Promise<void>;
  usageReport(granularity: 'hour' | 'day'): Promise<UsageRow[]>;

  // --- assistentes ---
  listAssistants(): Promise<AssistantConfig[]>;
  getAssistant(id: string): Promise<AssistantConfig | null>;
  upsertAssistant(config: AssistantConfig): Promise<void>;

  // --- Cogfy Tables ---
  listCollections(): Promise<Collection[]>;
  getCollection(name: string): Promise<Collection | null>;
  upsertCollection(c: Collection): Promise<void>;
  listRecords(collection: string): Promise<TableRecord[]>;
  getRecord(id: number): Promise<TableRecord | null>;
  insertRecord(collection: string, data: Record<string, unknown>, manual: string[], cells: Record<string, CellInfo>): Promise<TableRecord>;
  updateRecord(id: number, data: Record<string, unknown>, manual: string[], cells: Record<string, CellInfo>): Promise<TableRecord>;

  // --- conexões (credenciais do workspace) ---
  listConnections(): Promise<ConnectionRow[]>;
  createConnection(c: Pick<ConnectionRow, 'provider' | 'name' | 'configEncrypted' | 'configHint'>): Promise<ConnectionRow>;
  updateConnection(id: string, patch: Partial<Pick<ConnectionRow, 'name' | 'configEncrypted' | 'configHint' | 'enabled'>>): Promise<void>;
  /** Marca como padrão e desmarca as outras do mesmo provedor. */
  setDefaultConnection(id: string): Promise<void>;
  deleteConnection(id: string): Promise<void>;

  // --- workspace: créditos e tasks ---
  getWorkspace(): Promise<Workspace>;
  chargeWorkspace(credits: number, tasks: number): Promise<Workspace>;
  setWorkspaceCredits(credits: number): Promise<Workspace>;

  // --- guardrails e teste adversarial ---
  saveGuardrailEvents(events: GuardrailEvent[]): Promise<void>;
  guardrailStats(days: number): Promise<GuardrailStat[]>;
  createRedteamRun(assistantId: string, config: RunConfig): Promise<string>;
  finishRedteamRun(id: string, patch: Pick<RedteamRun, 'status' | 'summary' | 'results' | 'error'>): Promise<void>;
  /** Sem os resultados detalhados (lista leve para o gráfico de deriva). */
  listRedteamRuns(assistantId: string, limit?: number): Promise<RedteamRun[]>;
  getRedteamRun(id: string): Promise<RedteamRun | null>;
}

// O "contrato" do armazenamento. Duas implementações:
// - PgStore: Postgres de verdade, SQL à mão (usado pelo servidor)
// - MemoryStore: tudo em memória (usado pelos testes, sem precisar de banco)
// Os middlewares só conhecem esta interface.

import type { ChatMessage, Conversation, ConversationStatus, TraceStep, UsageRecord } from '../engine/types';
import type { AssistantConfig } from '../assistants/schema';
import type { Collection, TableRecord, CellInfo } from '../tables/types';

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
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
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
  saveUsage(conversationId: string, records: (UsageRecord & { costUsd: number })[]): Promise<void>;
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
}

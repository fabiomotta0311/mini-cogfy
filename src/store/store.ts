// O "contrato" do armazenamento. Duas implementações:
// - PgStore: Postgres de verdade, SQL à mão (usado pelo servidor)
// - MemoryStore: tudo em memória (usado pelos testes, sem precisar de banco)
// Os middlewares só conhecem esta interface.

import type { ChatMessage, Contact, TraceStep } from '../engine/types';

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

export interface Store {
  createConversation(phone?: string | null): Promise<{ conversationId: string; contact: Contact }>;
  /** Usado pelo WhatsApp: um telefone = uma conversa. */
  findOrCreateConversationByPhone(phone: string): Promise<{ conversationId: string; contact: Contact }>;
  getConversation(conversationId: string): Promise<{ conversationId: string; contact: Contact } | null>;

  lastMessages(conversationId: string, limit: number): Promise<ChatMessage[]>;
  listMessages(conversationId: string): Promise<StoredMessage[]>;
  /** O primeiro id é usado na mensagem do usuário (o mesmo id do trace). */
  saveMessages(conversationId: string, messages: ChatMessage[], firstId?: string): Promise<void>;

  setContactName(contactId: string, name: string): Promise<void>;

  saveTrace(conversationId: string, messageId: string, steps: TraceStep[]): Promise<void>;
  getTrace(conversationId: string, messageId: string): Promise<TraceStep[] | null>;

  listFaq(): Promise<FaqRow[]>;
  setFaqEmbedding(id: number, embedding: number[]): Promise<void>;

  /** Devolve true se é a primeira vez que vemos esse id (idempotência do webhook). */
  markWebhookMessage(messageId: string): Promise<boolean>;
}

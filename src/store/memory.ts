// Store em memória: mesma interface do PgStore, sem banco. Usado nos testes.

import { randomUUID } from 'node:crypto';
import type { Store, StoredMessage, FaqRow } from './store';
import type { ChatMessage, Contact, TraceStep } from '../engine/types';

export class MemoryStore implements Store {
  contacts = new Map<string, Contact>();
  conversations = new Map<string, string>(); // conversationId -> contactId
  messages = new Map<string, StoredMessage[]>();
  traces = new Map<string, TraceStep[]>();
  webhookIds = new Set<string>();

  constructor(public faq: FaqRow[] = []) {}

  async createConversation(phone: string | null = null) {
    const contact: Contact = { id: randomUUID(), phone, name: null };
    const conversationId = randomUUID();
    this.contacts.set(contact.id, contact);
    this.conversations.set(conversationId, contact.id);
    this.messages.set(conversationId, []);
    return { conversationId, contact: { ...contact } };
  }

  async findOrCreateConversationByPhone(phone: string) {
    for (const [conversationId, contactId] of this.conversations) {
      const contact = this.contacts.get(contactId)!;
      if (contact.phone === phone) return { conversationId, contact: { ...contact } };
    }
    return this.createConversation(phone);
  }

  async getConversation(conversationId: string) {
    const contactId = this.conversations.get(conversationId);
    if (!contactId) return null;
    return { conversationId, contact: { ...this.contacts.get(contactId)! } };
  }

  async lastMessages(conversationId: string, limit: number) {
    return (this.messages.get(conversationId) ?? []).slice(-limit).map((m) => m.message);
  }

  async listMessages(conversationId: string) {
    return this.messages.get(conversationId) ?? [];
  }

  async saveMessages(conversationId: string, messages: ChatMessage[], firstId?: string) {
    const list = this.messages.get(conversationId) ?? [];
    messages.forEach((message, i) => {
      list.push({ id: i === 0 && firstId ? firstId : randomUUID(), message, createdAt: new Date().toISOString() });
    });
    this.messages.set(conversationId, list);
  }

  async setContactName(contactId: string, name: string) {
    const c = this.contacts.get(contactId);
    if (c) c.name = name;
  }

  async saveTrace(_conversationId: string, messageId: string, steps: TraceStep[]) {
    this.traces.set(messageId, steps);
  }

  async getTrace(_conversationId: string, messageId: string) {
    return this.traces.get(messageId) ?? null;
  }

  async listFaq() {
    return this.faq;
  }

  async setFaqEmbedding(id: number, embedding: number[]) {
    const row = this.faq.find((f) => f.id === id);
    if (row) row.embedding = embedding;
  }

  async markWebhookMessage(messageId: string) {
    if (this.webhookIds.has(messageId)) return false;
    this.webhookIds.add(messageId);
    return true;
  }
}

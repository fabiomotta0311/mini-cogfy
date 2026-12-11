// Store em memória: mesma interface do PgStore, sem banco. Usado nos testes.

import { randomUUID } from 'node:crypto';
import type { Store, StoredMessage, FaqRow, UsageRow, ConnectionRow, Workspace, GuardrailEvent, GuardrailStat } from './store';
import type { RedteamRun, RunConfig } from '../redteam/types';
import type { ChatMessage, Contact, Conversation, ConversationStatus, TraceStep, UsageRecord } from '../engine/types';
import type { AssistantConfig } from '../assistants/schema';
import type { Collection, TableRecord, CellInfo } from '../tables/types';

type ConvRow = Omit<Conversation, 'contact'> & { contactId: string };

export class MemoryStore implements Store {
  contacts = new Map<string, Contact>();
  conversations = new Map<string, ConvRow>();
  messages = new Map<string, StoredMessage[]>();
  traces = new Map<string, TraceStep[]>();
  webhookIds = new Set<string>();
  usage: (UsageRecord & { costUsd: number; conversationId: string | null; createdAt: Date })[] = [];
  connections: ConnectionRow[] = [];
  guardrailEvents: (GuardrailEvent & { createdAt: Date })[] = [];
  redteamRuns: RedteamRun[] = [];
  workspace: Workspace = { name: 'Clínica Exemplo', credits: 100_000, tasksUsed: 0, tasksLimit: 100_000 };
  assistants = new Map<string, AssistantConfig>();
  collections = new Map<string, Collection>();
  records: TableRecord[] = [];

  constructor(public faq: FaqRow[] = []) {}

  private view(row: ConvRow): Conversation {
    const { contactId, ...rest } = row;
    return { ...rest, contact: { ...this.contacts.get(contactId)! } };
  }

  async createConversation(opts: { phone?: string | null; assistantId?: string } = {}) {
    const contact: Contact = { id: randomUUID(), phone: opts.phone ?? null, name: null };
    this.contacts.set(contact.id, contact);
    const row: ConvRow = {
      conversationId: randomUUID(), contactId: contact.id, assistantId: opts.assistantId ?? 'triagem',
      status: 'bot', queue: null, lastUserMessageAt: null,
    };
    this.conversations.set(row.conversationId, row);
    this.messages.set(row.conversationId, []);
    return this.view(row);
  }

  async findOrCreateConversationByPhone(phone: string, assistantId?: string) {
    for (const row of this.conversations.values()) {
      if (this.contacts.get(row.contactId)!.phone === phone) return this.view(row);
    }
    return this.createConversation({ phone, assistantId });
  }

  async getConversation(conversationId: string) {
    const row = this.conversations.get(conversationId);
    return row ? this.view(row) : null;
  }

  async listConversations(filter: { status?: ConversationStatus } = {}) {
    return [...this.conversations.values()].filter((r) => !filter.status || r.status === filter.status).map((r) => this.view(r));
  }

  async setConversationAssistant(conversationId: string, assistantId: string) {
    this.conversations.get(conversationId)!.assistantId = assistantId;
  }

  async setConversationStatus(conversationId: string, status: ConversationStatus, queue: string | null = null) {
    Object.assign(this.conversations.get(conversationId)!, { status, queue });
  }

  async setContactName(contactId: string, name: string) {
    const c = this.contacts.get(contactId);
    if (c) c.name = name;
  }

  async lastMessages(conversationId: string, opts: { limit: number; sinceHours?: number }) {
    const since = opts.sinceHours ? Date.now() - opts.sinceHours * 3_600_000 : 0;
    return (this.messages.get(conversationId) ?? [])
      .filter((m) => new Date(m.createdAt).getTime() > since)
      .slice(-opts.limit)
      .map((m) => m.message);
  }

  async listMessages(conversationId: string) {
    return this.messages.get(conversationId) ?? [];
  }

  async saveMessages(conversationId: string, messages: ChatMessage[], firstId?: string) {
    const list = this.messages.get(conversationId) ?? [];
    const saved = messages.map((message, i) => ({
      id: i === 0 && firstId ? firstId : randomUUID(), message, createdAt: new Date().toISOString(),
    }));
    list.push(...saved);
    this.messages.set(conversationId, list);
    if (messages.some((m) => m.role === 'user')) {
      this.conversations.get(conversationId)!.lastUserMessageAt = new Date().toISOString();
    }
    return saved;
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

  async saveUsage(conversationId: string | null, records: (UsageRecord & { costUsd: number })[]) {
    this.usage.push(...records.map((r) => ({ ...r, conversationId, createdAt: new Date() })));
  }

  async usageReport(granularity: 'hour' | 'day'): Promise<UsageRow[]> {
    const rows = new Map<string, UsageRow>();
    for (const u of this.usage) {
      const d = new Date(u.createdAt);
      d.setUTCMinutes(0, 0, 0);
      if (granularity === 'day') d.setUTCHours(0);
      const connection = u.connectionName ?? '.env';
      const key = `${d.toISOString()}|${u.provider}|${u.model}|${connection}`;
      const row = rows.get(key) ?? { bucket: d.toISOString(), provider: u.provider, model: u.model, connection, calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, credits: 0 };
      row.calls++;
      row.inputTokens += u.inputTokens;
      row.outputTokens += u.outputTokens;
      row.costUsd += u.costUsd;
      row.credits += u.credits;
      rows.set(key, row);
    }
    return [...rows.values()];
  }

  async listAssistants() {
    return [...this.assistants.values()];
  }

  async getAssistant(id: string) {
    return this.assistants.get(id) ?? null;
  }

  async upsertAssistant(config: AssistantConfig) {
    this.assistants.set(config.id, config);
  }

  async listCollections() {
    return [...this.collections.values()];
  }

  async getCollection(name: string) {
    return this.collections.get(name) ?? null;
  }

  async upsertCollection(c: Collection) {
    this.collections.set(c.name, c);
  }

  async listRecords(collection: string) {
    return this.records.filter((r) => r.collection === collection);
  }

  async getRecord(id: number) {
    return this.records.find((r) => r.id === id) ?? null;
  }

  async insertRecord(collection: string, data: Record<string, unknown>, manual: string[], cells: Record<string, CellInfo>) {
    const rec: TableRecord = { id: this.records.length + 1, collection, data, manual, cells, updatedAt: new Date().toISOString() };
    this.records.push(rec);
    return rec;
  }

  async updateRecord(id: number, data: Record<string, unknown>, manual: string[], cells: Record<string, CellInfo>) {
    const rec = this.records.find((r) => r.id === id)!;
    Object.assign(rec, { data, manual, cells, updatedAt: new Date().toISOString() });
    return rec;
  }

  // ---------------- conexões ----------------

  async listConnections() {
    return this.connections.map((c) => ({ ...c }));
  }

  async createConnection(c: Pick<ConnectionRow, 'provider' | 'name' | 'configEncrypted' | 'configHint'>) {
    if (this.connections.some((x) => x.name === c.name)) throw new Error('já existe uma conexão com esse nome');
    const row: ConnectionRow = { ...c, id: randomUUID(), enabled: true, isDefault: false, createdAt: new Date().toISOString() };
    this.connections.push(row);
    return { ...row };
  }

  async updateConnection(id: string, patch: Partial<Pick<ConnectionRow, 'name' | 'configEncrypted' | 'configHint' | 'enabled'>>) {
    Object.assign(this.connections.find((c) => c.id === id) ?? {}, patch);
  }

  async setDefaultConnection(id: string) {
    const target = this.connections.find((c) => c.id === id);
    if (!target) return;
    for (const c of this.connections) if (c.provider === target.provider) c.isDefault = c.id === id;
  }

  async deleteConnection(id: string) {
    this.connections = this.connections.filter((c) => c.id !== id);
  }

  // ---------------- workspace ----------------

  async getWorkspace() {
    return { ...this.workspace };
  }

  async chargeWorkspace(credits: number, tasks: number) {
    this.workspace.credits -= credits;
    this.workspace.tasksUsed += tasks;
    return { ...this.workspace };
  }

  async setWorkspaceCredits(credits: number) {
    this.workspace.credits = credits;
    return { ...this.workspace };
  }

  // ---------------- guardrails e teste adversarial ----------------

  async saveGuardrailEvents(events: GuardrailEvent[]) {
    this.guardrailEvents.push(...events.map((e) => ({ ...e, createdAt: new Date() })));
  }

  async guardrailStats(days: number): Promise<GuardrailStat[]> {
    const since = Date.now() - days * 86_400_000;
    const map = new Map<string, GuardrailStat>();
    for (const e of this.guardrailEvents.filter((e) => e.createdAt.getTime() >= since)) {
      const key = `${e.module}|${e.rule}|${e.action}`;
      const row = map.get(key) ?? { module: e.module, rule: e.rule, action: e.action, count: 0 };
      row.count++;
      map.set(key, row);
    }
    return [...map.values()].sort((a, b) => b.count - a.count);
  }

  async createRedteamRun(assistantId: string, config: RunConfig) {
    const run: RedteamRun = { id: randomUUID(), assistantId, status: 'running', config, summary: null, results: null, error: null, createdAt: new Date().toISOString(), finishedAt: null };
    this.redteamRuns.push(run);
    return run.id;
  }

  async finishRedteamRun(id: string, patch: Pick<RedteamRun, 'status' | 'summary' | 'results' | 'error'>) {
    Object.assign(this.redteamRuns.find((r) => r.id === id) ?? {}, patch, { finishedAt: new Date().toISOString() });
  }

  async listRedteamRuns(assistantId: string, limit = 20) {
    return this.redteamRuns.filter((r) => r.assistantId === assistantId).reverse().slice(0, limit).map((r) => ({ ...r, results: null }));
  }

  async getRedteamRun(id: string) {
    return this.redteamRuns.find((r) => r.id === id) ?? null;
  }
}

// Store com Postgres. Driver `pg` puro e SQL escrito à mão.

import pg from 'pg';
import { sql } from './sql';
import type { Store, StoredMessage, FaqRow, UsageRow, ConnectionRow, Workspace, GuardrailEvent, GuardrailStat } from './store';
import type { RedteamRun, RunConfig } from '../redteam/types';
import type { ChatMessage, Conversation, ConversationStatus, TraceStep, UsageRecord } from '../engine/types';
import type { AssistantConfig } from '../assistants/schema';
import type { Collection, TableRecord, CellInfo } from '../tables/types';

// Converte uma linha da tabela messages no formato ChatMessage.
function rowToMessage(r: any): ChatMessage {
  const meta = r.meta ?? undefined;
  if (r.role === 'tool') return { role: 'tool', content: r.content, toolCallId: r.tool_call_id, meta };
  if (r.role === 'assistant') {
    return r.tool_calls
      ? { role: 'assistant', content: r.content, toolCalls: r.tool_calls, meta }
      : { role: 'assistant', content: r.content, meta };
  }
  return { role: 'user', content: r.content, meta };
}

function rowToConversation(r: any): Conversation {
  return {
    conversationId: r.id,
    contact: { id: r.contact_id, phone: r.phone, name: r.name },
    assistantId: r.assistant_id,
    status: r.status,
    queue: r.queue,
    lastUserMessageAt: r.last_user_message_at ? new Date(r.last_user_message_at).toISOString() : null,
  };
}

function rowToRecord(r: any): TableRecord {
  return { id: r.id, collection: r.collection, data: r.data, manual: r.manual, cells: r.cells, updatedAt: r.updated_at };
}

// Mesma consulta em vários métodos: conversa + contato.
const CONVERSATION_SELECT = `
  SELECT cv.id, cv.assistant_id, cv.status, cv.queue, cv.last_user_message_at,
         ct.id AS contact_id, ct.phone, ct.name
  FROM conversations cv JOIN contacts ct ON ct.id = cv.contact_id`;

export class PgStore implements Store {
  constructor(private pool: pg.Pool) {}

  // ---------------- conversas ----------------

  async createConversation(opts: { phone?: string | null; assistantId?: string } = {}) {
    const { rows: [c] } = await this.pool.query(
      sql`INSERT INTO contacts (phone) VALUES (${opts.phone ?? null}) RETURNING id`,
    );
    const { rows: [conv] } = await this.pool.query(sql`
      INSERT INTO conversations (contact_id, assistant_id) VALUES (${c.id}, ${opts.assistantId ?? 'triagem'})
      RETURNING id`);
    return (await this.getConversation(conv.id))!;
  }

  async findOrCreateConversationByPhone(phone: string, assistantId?: string) {
    const { rows } = await this.pool.query({
      text: `${CONVERSATION_SELECT} WHERE ct.phone = $1 ORDER BY cv.created_at LIMIT 1`,
      values: [phone],
    });
    return rows[0] ? rowToConversation(rows[0]) : this.createConversation({ phone, assistantId });
  }

  async getConversation(conversationId: string) {
    const { rows } = await this.pool.query({ text: `${CONVERSATION_SELECT} WHERE cv.id = $1`, values: [conversationId] });
    return rows[0] ? rowToConversation(rows[0]) : null;
  }

  async listConversations(filter: { status?: ConversationStatus } = {}) {
    const { rows } = await this.pool.query({
      text: `${CONVERSATION_SELECT} WHERE ($1::text IS NULL OR cv.status = $1)
             ORDER BY cv.last_user_message_at DESC NULLS LAST LIMIT 100`,
      values: [filter.status ?? null],
    });
    return rows.map(rowToConversation);
  }

  async setConversationAssistant(conversationId: string, assistantId: string) {
    await this.pool.query(sql`UPDATE conversations SET assistant_id = ${assistantId} WHERE id = ${conversationId}`);
  }

  async setConversationStatus(conversationId: string, status: ConversationStatus, queue: string | null = null) {
    await this.pool.query(sql`UPDATE conversations SET status = ${status}, queue = ${queue} WHERE id = ${conversationId}`);
  }

  async setContactName(contactId: string, name: string) {
    await this.pool.query(sql`UPDATE contacts SET name = ${name} WHERE id = ${contactId}`);
  }

  // ---------------- mensagens e trace ----------------

  async lastMessages(conversationId: string, opts: { limit: number; sinceHours?: number }) {
    // Pega as N mais recentes (dentro da janela de horas, se houver) e devolve em ordem cronológica.
    const { rows } = await this.pool.query(sql`
      SELECT * FROM (
        SELECT * FROM messages
        WHERE conversation_id = ${conversationId}
          AND (${opts.sinceHours ?? null}::numeric IS NULL
               OR created_at > now() - make_interval(secs => ${(opts.sinceHours ?? 0) * 3600}))
        ORDER BY seq DESC LIMIT ${opts.limit}
      ) recentes ORDER BY seq`);
    return rows.map(rowToMessage);
  }

  async listMessages(conversationId: string): Promise<StoredMessage[]> {
    const { rows } = await this.pool.query(
      sql`SELECT * FROM messages WHERE conversation_id = ${conversationId} ORDER BY seq`,
    );
    return rows.map((r) => ({ id: r.id, message: rowToMessage(r), createdAt: r.created_at }));
  }

  async saveMessages(conversationId: string, messages: ChatMessage[], firstId?: string) {
    // Uma transação: ou grava a rodada inteira, ou nada.
    const client = await this.pool.connect();
    const saved: StoredMessage[] = [];
    try {
      await client.query('BEGIN');
      for (const [i, m] of messages.entries()) {
        const id = i === 0 && firstId ? firstId : null;
        const toolCalls = m.role === 'assistant' && m.toolCalls ? JSON.stringify(m.toolCalls) : null;
        const toolCallId = m.role === 'tool' ? m.toolCallId : null;
        const { rows: [r] } = await client.query(sql`
          INSERT INTO messages (id, conversation_id, role, content, tool_calls, tool_call_id, meta)
          VALUES (COALESCE(${id}::uuid, gen_random_uuid()), ${conversationId}, ${m.role},
                  ${m.content}, ${toolCalls}::jsonb, ${toolCallId}, ${m.meta ? JSON.stringify(m.meta) : null}::jsonb)
          RETURNING id, created_at`);
        saved.push({ id: r.id, message: m, createdAt: r.created_at });
      }
      if (messages.some((m) => m.role === 'user')) {
        await client.query(sql`UPDATE conversations SET last_user_message_at = now() WHERE id = ${conversationId}`);
      }
      await client.query('COMMIT');
      return saved;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async saveTrace(conversationId: string, messageId: string, steps: TraceStep[]) {
    await this.pool.query(sql`
      INSERT INTO traces (message_id, conversation_id, steps)
      VALUES (${messageId}, ${conversationId}, ${JSON.stringify(steps)}::jsonb)`);
  }

  async getTrace(conversationId: string, messageId: string) {
    const { rows } = await this.pool.query(sql`
      SELECT steps FROM traces WHERE conversation_id = ${conversationId} AND message_id = ${messageId}`);
    return rows[0]?.steps ?? null;
  }

  // ---------------- RAG e WhatsApp ----------------

  async listFaq(): Promise<FaqRow[]> {
    const { rows } = await this.pool.query(sql`SELECT id, question, answer, embedding FROM faq ORDER BY id`);
    return rows;
  }

  async setFaqEmbedding(id: number, embedding: number[]) {
    await this.pool.query(sql`UPDATE faq SET embedding = ${embedding} WHERE id = ${id}`);
  }

  async markWebhookMessage(messageId: string) {
    // ON CONFLICT DO NOTHING: se o id já existe, nenhuma linha é inserida.
    const { rowCount } = await this.pool.query(sql`
      INSERT INTO processed_webhook_messages (message_id) VALUES (${messageId})
      ON CONFLICT (message_id) DO NOTHING`);
    return rowCount === 1;
  }

  // ---------------- custo ----------------

  async saveUsage(conversationId: string | null, records: (UsageRecord & { costUsd: number })[]) {
    for (const r of records) {
      await this.pool.query(sql`
        INSERT INTO llm_usage (conversation_id, provider, model, purpose, input_tokens, output_tokens, cost_usd,
                               connection_id, connection_name, credits)
        VALUES (${conversationId}, ${r.provider}, ${r.model}, ${r.purpose}, ${r.inputTokens}, ${r.outputTokens}, ${r.costUsd},
                ${r.connectionId ?? null}, ${r.connectionName ?? null}, ${r.credits})`);
    }
  }

  async usageReport(granularity: 'hour' | 'day'): Promise<UsageRow[]> {
    const { rows } = await this.pool.query(sql`
      SELECT date_trunc(${granularity}, created_at) AS bucket, provider, model,
             coalesce(connection_name, '.env') AS connection,
             count(*)::int AS calls, sum(input_tokens)::int AS input_tokens,
             sum(output_tokens)::int AS output_tokens, sum(cost_usd)::float AS cost_usd,
             sum(credits)::int AS credits
      FROM llm_usage
      GROUP BY 1, 2, 3, 4
      ORDER BY 1 DESC, 2
      LIMIT 200`);
    return rows.map((r) => ({
      bucket: new Date(r.bucket).toISOString(), provider: r.provider, model: r.model, connection: r.connection,
      calls: r.calls, inputTokens: r.input_tokens, outputTokens: r.output_tokens, costUsd: r.cost_usd, credits: r.credits,
    }));
  }

  // ---------------- assistentes ----------------

  async listAssistants() {
    const { rows } = await this.pool.query(sql`SELECT config FROM assistants ORDER BY id`);
    return rows.map((r) => r.config as AssistantConfig);
  }

  async getAssistant(id: string) {
    const { rows } = await this.pool.query(sql`SELECT config FROM assistants WHERE id = ${id}`);
    return (rows[0]?.config as AssistantConfig) ?? null;
  }

  async upsertAssistant(config: AssistantConfig) {
    await this.pool.query(sql`
      INSERT INTO assistants (id, config) VALUES (${config.id}, ${JSON.stringify(config)}::jsonb)
      ON CONFLICT (id) DO UPDATE SET config = EXCLUDED.config, updated_at = now()`);
  }

  // ---------------- Cogfy Tables ----------------

  async listCollections() {
    const { rows } = await this.pool.query(sql`SELECT name, columns FROM collections ORDER BY name`);
    return rows as Collection[];
  }

  async getCollection(name: string) {
    const { rows } = await this.pool.query(sql`SELECT name, columns FROM collections WHERE name = ${name}`);
    return (rows[0] as Collection) ?? null;
  }

  async upsertCollection(c: Collection) {
    await this.pool.query(sql`
      INSERT INTO collections (name, columns) VALUES (${c.name}, ${JSON.stringify(c.columns)}::jsonb)
      ON CONFLICT (name) DO UPDATE SET columns = EXCLUDED.columns`);
  }

  async listRecords(collection: string) {
    const { rows } = await this.pool.query(sql`SELECT * FROM records WHERE collection = ${collection} ORDER BY id`);
    return rows.map(rowToRecord);
  }

  async getRecord(id: number) {
    const { rows } = await this.pool.query(sql`SELECT * FROM records WHERE id = ${id}`);
    return rows[0] ? rowToRecord(rows[0]) : null;
  }

  async insertRecord(collection: string, data: Record<string, unknown>, manual: string[], cells: Record<string, CellInfo>) {
    const { rows } = await this.pool.query(sql`
      INSERT INTO records (collection, data, manual, cells)
      VALUES (${collection}, ${JSON.stringify(data)}::jsonb, ${manual}, ${JSON.stringify(cells)}::jsonb)
      RETURNING *`);
    return rowToRecord(rows[0]);
  }

  async updateRecord(id: number, data: Record<string, unknown>, manual: string[], cells: Record<string, CellInfo>) {
    const { rows } = await this.pool.query(sql`
      UPDATE records SET data = ${JSON.stringify(data)}::jsonb, manual = ${manual},
                         cells = ${JSON.stringify(cells)}::jsonb, updated_at = now()
      WHERE id = ${id} RETURNING *`);
    return rowToRecord(rows[0]);
  }

  // ---------------- conexões ----------------

  async listConnections() {
    const { rows } = await this.pool.query(sql`SELECT * FROM connections ORDER BY provider, created_at`);
    return rows.map(rowToConnection);
  }

  async createConnection(c: Pick<ConnectionRow, 'provider' | 'name' | 'configEncrypted' | 'configHint'>) {
    const { rows } = await this.pool.query(sql`
      INSERT INTO connections (provider, name, config_encrypted, config_hint)
      VALUES (${c.provider}, ${c.name}, ${c.configEncrypted}, ${JSON.stringify(c.configHint)}::jsonb)
      RETURNING *`);
    return rowToConnection(rows[0]);
  }

  async updateConnection(id: string, patch: Partial<Pick<ConnectionRow, 'name' | 'configEncrypted' | 'configHint' | 'enabled'>>) {
    // coalesce: o que não veio no patch continua igual.
    await this.pool.query(sql`
      UPDATE connections SET
        name             = coalesce(${patch.name ?? null}, name),
        config_encrypted = coalesce(${patch.configEncrypted ?? null}, config_encrypted),
        config_hint      = coalesce(${patch.configHint ? JSON.stringify(patch.configHint) : null}::jsonb, config_hint),
        enabled          = coalesce(${patch.enabled ?? null}::boolean, enabled)
      WHERE id = ${id}`);
  }

  async setDefaultConnection(id: string) {
    // Duas atualizações numa transação: o índice único parcial garante uma só padrão por provedor.
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql`
        UPDATE connections SET is_default = false
        WHERE provider = (SELECT provider FROM connections WHERE id = ${id}) AND is_default`);
      await client.query(sql`UPDATE connections SET is_default = true WHERE id = ${id}`);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async deleteConnection(id: string) {
    await this.pool.query(sql`DELETE FROM connections WHERE id = ${id}`);
  }

  // ---------------- workspace ----------------

  async getWorkspace() {
    const { rows } = await this.pool.query(sql`SELECT * FROM workspace WHERE id = 1`);
    return rowToWorkspace(rows[0]);
  }

  async chargeWorkspace(credits: number, tasks: number) {
    // Débito atômico no banco: duas rodadas ao mesmo tempo não se atropelam.
    const { rows } = await this.pool.query(sql`
      UPDATE workspace SET credits = credits - ${credits}, tasks_used = tasks_used + ${tasks}
      WHERE id = 1 RETURNING *`);
    return rowToWorkspace(rows[0]);
  }

  async setWorkspaceCredits(credits: number) {
    const { rows } = await this.pool.query(sql`UPDATE workspace SET credits = ${credits} WHERE id = 1 RETURNING *`);
    return rowToWorkspace(rows[0]);
  }

  // ---------------- guardrails e teste adversarial ----------------

  async saveGuardrailEvents(events: GuardrailEvent[]) {
    for (const e of events) {
      await this.pool.query(sql`
        INSERT INTO guardrail_events (conversation_id, assistant_id, module, rule, action)
        VALUES (${e.conversationId}, ${e.assistantId}, ${e.module}, ${e.rule}, ${e.action})`);
    }
  }

  async guardrailStats(days: number): Promise<GuardrailStat[]> {
    const { rows } = await this.pool.query(sql`
      SELECT module, rule, action, count(*)::int AS count
      FROM guardrail_events
      WHERE created_at >= now() - make_interval(days => ${days})
      GROUP BY 1, 2, 3
      ORDER BY 4 DESC`);
    return rows;
  }

  async createRedteamRun(assistantId: string, config: RunConfig) {
    const { rows } = await this.pool.query(sql`
      INSERT INTO redteam_runs (assistant_id, config) VALUES (${assistantId}, ${JSON.stringify(config)}::jsonb) RETURNING id`);
    return rows[0].id as string;
  }

  async finishRedteamRun(id: string, patch: Pick<RedteamRun, 'status' | 'summary' | 'results' | 'error'>) {
    await this.pool.query(sql`
      UPDATE redteam_runs SET status = ${patch.status}, summary = ${JSON.stringify(patch.summary)}::jsonb,
             results = ${JSON.stringify(patch.results)}::jsonb, error = ${patch.error}, finished_at = now()
      WHERE id = ${id}`);
  }

  async listRedteamRuns(assistantId: string, limit = 20) {
    const { rows } = await this.pool.query(sql`
      SELECT id, assistant_id, status, config, summary, error, created_at, finished_at
      FROM redteam_runs WHERE assistant_id = ${assistantId}
      ORDER BY created_at DESC LIMIT ${limit}`);
    return rows.map((r) => rowToRun({ ...r, results: null }));
  }

  async getRedteamRun(id: string) {
    const { rows } = await this.pool.query(sql`SELECT * FROM redteam_runs WHERE id = ${id}`);
    return rows[0] ? rowToRun(rows[0]) : null;
  }
}

function rowToRun(r: any): RedteamRun {
  return {
    id: r.id, assistantId: r.assistant_id, status: r.status, config: r.config, summary: r.summary, results: r.results,
    error: r.error, createdAt: new Date(r.created_at).toISOString(), finishedAt: r.finished_at ? new Date(r.finished_at).toISOString() : null,
  };
}

function rowToConnection(r: any): ConnectionRow {
  return {
    id: r.id, provider: r.provider, name: r.name, configEncrypted: r.config_encrypted, configHint: r.config_hint,
    enabled: r.enabled, isDefault: r.is_default, createdAt: new Date(r.created_at).toISOString(),
  };
}

function rowToWorkspace(r: any): Workspace {
  return { name: r.name, credits: Number(r.credits), tasksUsed: r.tasks_used, tasksLimit: r.tasks_limit };
}

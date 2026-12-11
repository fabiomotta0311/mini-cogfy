// Store com Postgres. Driver `pg` puro e SQL escrito à mão.

import pg from 'pg';
import { sql } from './sql';
import type { Store, StoredMessage, FaqRow } from './store';
import type { ChatMessage, Contact, TraceStep } from '../engine/types';

// Converte uma linha da tabela messages no formato ChatMessage.
function rowToMessage(r: any): ChatMessage {
  if (r.role === 'tool') return { role: 'tool', content: r.content, toolCallId: r.tool_call_id };
  if (r.role === 'assistant') {
    return r.tool_calls
      ? { role: 'assistant', content: r.content, toolCalls: r.tool_calls }
      : { role: 'assistant', content: r.content };
  }
  return { role: 'user', content: r.content };
}

function rowToContact(r: any): Contact {
  return { id: r.contact_id, phone: r.phone, name: r.name };
}

export class PgStore implements Store {
  constructor(private pool: pg.Pool) {}

  async createConversation(phone: string | null = null) {
    const { rows: [c] } = await this.pool.query(
      sql`INSERT INTO contacts (phone) VALUES (${phone}) RETURNING id, phone, name`,
    );
    const { rows: [conv] } = await this.pool.query(
      sql`INSERT INTO conversations (contact_id) VALUES (${c.id}) RETURNING id`,
    );
    return { conversationId: conv.id, contact: { id: c.id, phone: c.phone, name: c.name } };
  }

  async findOrCreateConversationByPhone(phone: string) {
    const { rows } = await this.pool.query(sql`
      SELECT cv.id, ct.id AS contact_id, ct.phone, ct.name
      FROM conversations cv JOIN contacts ct ON ct.id = cv.contact_id
      WHERE ct.phone = ${phone}
      ORDER BY cv.created_at LIMIT 1`);
    if (rows[0]) return { conversationId: rows[0].id, contact: rowToContact(rows[0]) };
    return this.createConversation(phone);
  }

  async getConversation(conversationId: string) {
    const { rows } = await this.pool.query(sql`
      SELECT cv.id, ct.id AS contact_id, ct.phone, ct.name
      FROM conversations cv JOIN contacts ct ON ct.id = cv.contact_id
      WHERE cv.id = ${conversationId}`);
    return rows[0] ? { conversationId: rows[0].id, contact: rowToContact(rows[0]) } : null;
  }

  async lastMessages(conversationId: string, limit: number) {
    // Pega as N mais recentes e devolve em ordem cronológica.
    const { rows } = await this.pool.query(sql`
      SELECT * FROM (
        SELECT * FROM messages WHERE conversation_id = ${conversationId}
        ORDER BY seq DESC LIMIT ${limit}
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
    try {
      await client.query('BEGIN');
      for (const [i, m] of messages.entries()) {
        const id = i === 0 && firstId ? firstId : null;
        const toolCalls = m.role === 'assistant' && m.toolCalls ? JSON.stringify(m.toolCalls) : null;
        const toolCallId = m.role === 'tool' ? m.toolCallId : null;
        await client.query(sql`
          INSERT INTO messages (id, conversation_id, role, content, tool_calls, tool_call_id)
          VALUES (COALESCE(${id}::uuid, gen_random_uuid()), ${conversationId}, ${m.role},
                  ${m.content}, ${toolCalls}::jsonb, ${toolCallId})`);
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async setContactName(contactId: string, name: string) {
    await this.pool.query(sql`UPDATE contacts SET name = ${name} WHERE id = ${contactId}`);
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
}

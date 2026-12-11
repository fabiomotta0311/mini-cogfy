// Fila de jobs com novas tentativas e espera entre elas (backoff exponencial).
// No Cogfy: "erros nos workflows: desvio, novas tentativas e espera entre elas".
// Usamos para: processar o webhook do WhatsApp fora da requisição e agendar follow-ups.
//
// No Postgres, o truque é FOR UPDATE SKIP LOCKED: vários workers podem pegar jobs
// ao mesmo tempo sem pegar o mesmo job duas vezes.

import type pg from 'pg';
import { sql } from '../store/sql';

export type JobStatus = 'pending' | 'running' | 'done' | 'failed';

export interface Job {
  id: number;
  type: string;
  payload: any;
  status: JobStatus;
  attempts: number;
  maxAttempts: number;
  runAt: Date;
  lastError: string | null;
  createdAt: Date;
}

export interface JobQueue {
  enqueue(type: string, payload: unknown, opts?: { runAt?: Date; maxAttempts?: number }): Promise<number>;
  /** Pega o próximo job vencido e marca como running (e soma 1 em attempts). */
  claim(now?: Date): Promise<Job | null>;
  complete(id: number): Promise<void>;
  /** retryAt = null → desiste (status failed, a "dead letter"). */
  fail(id: number, error: string, retryAt: Date | null): Promise<void>;
  list(limit?: number): Promise<Job[]>;
}

export type JobHandler = (job: Job) => Promise<void>;

/** Espera antes da tentativa N: 2s, 4s, 8s... até 60s. */
export const backoffMs = (attempts: number) => Math.min(60_000, 1000 * 2 ** attempts);

/** Processa UM job. Devolve false se a fila estava vazia. */
export async function processNext(queue: JobQueue, handlers: Record<string, JobHandler>, now = new Date()) {
  const job = await queue.claim(now);
  if (!job) return false;
  try {
    const handler = handlers[job.type];
    if (!handler) throw new Error(`sem handler para o tipo "${job.type}"`);
    await handler(job);
    await queue.complete(job.id);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const retryAt = job.attempts < job.maxAttempts ? new Date(now.getTime() + backoffMs(job.attempts)) : null;
    await queue.fail(job.id, msg, retryAt);
  }
  return true;
}

/** Laço simples: a cada intervalo, esvazia a fila. Devolve uma função para parar. */
export function startWorker(queue: JobQueue, handlers: Record<string, JobHandler>, intervalMs = 1000) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return; // não sobrepõe execuções
    running = true;
    try {
      while (await processNext(queue, handlers)) { /* continua até esvaziar */ }
    } catch (err) {
      console.error('[worker]', err);
    } finally {
      running = false;
    }
  }, intervalMs);
  return () => clearInterval(timer);
}

const rowToJob = (r: any): Job => ({
  id: Number(r.id), type: r.type, payload: r.payload, status: r.status, attempts: r.attempts,
  maxAttempts: r.max_attempts, runAt: r.run_at, lastError: r.last_error, createdAt: r.created_at,
});

export class PgJobQueue implements JobQueue {
  constructor(private pool: pg.Pool) {}

  async enqueue(type: string, payload: unknown, opts: { runAt?: Date; maxAttempts?: number } = {}) {
    const { rows } = await this.pool.query(sql`
      INSERT INTO jobs (type, payload, run_at, max_attempts)
      VALUES (${type}, ${JSON.stringify(payload)}::jsonb, ${opts.runAt ?? new Date()}, ${opts.maxAttempts ?? 3})
      RETURNING id`);
    return Number(rows[0].id);
  }

  async claim(now = new Date()) {
    const { rows } = await this.pool.query(sql`
      UPDATE jobs SET status = 'running', attempts = attempts + 1
      WHERE id = (
        SELECT id FROM jobs
        WHERE status = 'pending' AND run_at <= ${now}
        ORDER BY run_at
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      RETURNING *`);
    return rows[0] ? rowToJob(rows[0]) : null;
  }

  async complete(id: number) {
    await this.pool.query(sql`UPDATE jobs SET status = 'done', last_error = NULL WHERE id = ${id}`);
  }

  async fail(id: number, error: string, retryAt: Date | null) {
    await this.pool.query(retryAt
      ? sql`UPDATE jobs SET status = 'pending', last_error = ${error}, run_at = ${retryAt} WHERE id = ${id}`
      : sql`UPDATE jobs SET status = 'failed', last_error = ${error} WHERE id = ${id}`);
  }

  async list(limit = 50) {
    const { rows } = await this.pool.query(sql`SELECT * FROM jobs ORDER BY id DESC LIMIT ${limit}`);
    return rows.map(rowToJob);
  }
}

export class MemoryJobQueue implements JobQueue {
  jobs: Job[] = [];

  async enqueue(type: string, payload: unknown, opts: { runAt?: Date; maxAttempts?: number } = {}) {
    const job: Job = {
      id: this.jobs.length + 1, type, payload, status: 'pending', attempts: 0,
      maxAttempts: opts.maxAttempts ?? 3, runAt: opts.runAt ?? new Date(), lastError: null, createdAt: new Date(),
    };
    this.jobs.push(job);
    return job.id;
  }

  async claim(now = new Date()) {
    const job = this.jobs
      .filter((j) => j.status === 'pending' && j.runAt <= now)
      .sort((a, b) => a.runAt.getTime() - b.runAt.getTime())[0];
    if (!job) return null;
    job.status = 'running';
    job.attempts++;
    return { ...job };
  }

  async complete(id: number) {
    const j = this.jobs.find((x) => x.id === id)!;
    j.status = 'done';
    j.lastError = null;
  }

  async fail(id: number, error: string, retryAt: Date | null) {
    const j = this.jobs.find((x) => x.id === id)!;
    j.lastError = error;
    if (retryAt) { j.status = 'pending'; j.runAt = retryAt; } else j.status = 'failed';
  }

  async list(limit = 50) {
    return [...this.jobs].reverse().slice(0, limit);
  }
}

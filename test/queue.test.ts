// Fila de jobs: novas tentativas com espera crescente e o follow-up com a janela de 24 h.

import { describe, it, expect, vi, afterEach } from 'vitest';
import { MemoryJobQueue, processNext, backoffMs } from '../src/queue/queue';
import { createHandlers } from '../src/queue/handlers';
import { AssistantRuntime } from '../src/assistants/build';
import { setup } from './helpers';

afterEach(() => vi.restoreAllMocks());

describe('fila de jobs', () => {
  it('tenta de novo com espera crescente e desiste depois de maxAttempts', async () => {
    const q = new MemoryJobQueue();
    const t0 = new Date('2026-12-11T12:00:00Z');
    await q.enqueue('instavel', {}, { runAt: t0, maxAttempts: 3 });
    const handler = vi.fn().mockRejectedValue(new Error('API fora do ar'));

    await processNext(q, { instavel: handler }, t0); // tentativa 1 falha → espera 2 s
    expect(q.jobs[0]).toMatchObject({ status: 'pending', attempts: 1, lastError: 'API fora do ar' });
    expect(q.jobs[0].runAt.getTime() - t0.getTime()).toBe(backoffMs(1));

    expect(await processNext(q, { instavel: handler }, t0)).toBe(false); // ainda não venceu

    await processNext(q, { instavel: handler }, new Date(t0.getTime() + 2_000)); // tentativa 2 → espera 4 s
    await processNext(q, { instavel: handler }, new Date(t0.getTime() + 60_000)); // tentativa 3 → desiste
    expect(q.jobs[0]).toMatchObject({ status: 'failed', attempts: 3 });
    expect(handler).toHaveBeenCalledTimes(3);
  });

  it('job que dá certo fica como done', async () => {
    const q = new MemoryJobQueue();
    await q.enqueue('ok', { x: 1 });
    await processNext(q, { ok: async (job) => expect(job.payload).toEqual({ x: 1 }) });
    expect(q.jobs[0].status).toBe('done');
  });
});

describe('follow-up e janela de 24 h', () => {
  async function prepare(lastUserHoursAgo: number) {
    const env = await setup();
    const { store, conv, services } = env;
    await store.saveMessages(conv.conversationId, [{ role: 'user', content: 'oi' }]);
    const lastUserAt = Date.now() - lastUserHoursAgo * 3_600_000;
    store.conversations.get(conv.conversationId)!.lastUserMessageAt = new Date(lastUserAt).toISOString();
    const handlers = createHandlers({
      services,
      runtime: new AssistantRuntime({ providers: services.providers, loadConfig: async () => null }),
      whatsapp: { accessToken: '', phoneNumberId: '' }, // sem token: envio só no console
    });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const job = { id: 1, type: 'followUp', status: 'running' as const, attempts: 1, maxAttempts: 3, runAt: new Date(), lastError: null, createdAt: new Date(),
      payload: { conversationId: conv.conversationId, text: 'Ainda posso ajudar?', templateName: 'retomar_conversa', scheduledAt: new Date(lastUserAt + 60_000).toISOString() } }; // agendado logo após a resposta
    await handlers.followUp(job);
    return (await store.listMessages(conv.conversationId)).at(-1)!.message;
  }

  it('dentro da janela: manda texto livre', async () => {
    expect(await prepare(1)).toMatchObject({ content: 'Ainda posso ajudar?', meta: { followUp: true } });
  });

  it('fora da janela: só template aprovado', async () => {
    expect(await prepare(30)).toMatchObject({ meta: { followUp: true, template: 'retomar_conversa' } });
  });
});

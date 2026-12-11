// Assistentes configurados por JSON + plugins. Usa o provedor demo (sem rede).

import { describe, it, expect } from 'vitest';
import { AssistantSchema, type AssistantConfig } from '../src/assistants/schema';
import { AssistantRuntime } from '../src/assistants/build';
import { ProviderRegistry } from '../src/providers/registry';
import { createDemoProvider } from '../src/providers/demo';
import { CATALOG } from '../src/assistants/catalog';
import { setup } from './helpers';

const FAQ = () => [
  { id: 1, question: 'Qual o horário de funcionamento da clínica?', answer: 'Segunda a sexta, 8h às 18h; sábados, 8h às 12h.', embedding: null },
  { id: 2, question: 'Onde fica a clínica?', answer: 'Rua das Flores, 123.', embedding: null },
];

// Versões dos assistentes do catálogo sem o plugin MCP (que abre um processo) e sem HTTP real.
const configs = (): AssistantConfig[] =>
  CATALOG.map((a) => ({ ...a, plugins: a.plugins.filter((p) => p.type !== 'mcp' && p.type !== 'httpRequest') }));

async function world() {
  const providers = new ProviderRegistry({ demo: createDemoProvider('demo') }, 'demo');
  const env = await setup(FAQ(), providers);
  for (const c of configs()) await env.store.upsertAssistant(c);
  const runtime = new AssistantRuntime({ providers, loadConfig: (id) => env.store.getAssistant(id) });
  const say = async (text: string, incoming?: Parameters<typeof env.send>[2]) => {
    const conv = (await env.store.getConversation(env.conv.conversationId))!;
    return env.send(await runtime.pipeline(conv.assistantId), text, incoming);
  };
  return { ...env, runtime, say };
}

describe('configuração validada com Zod', () => {
  it('aplica valores padrão e recusa plugin inválido', () => {
    const ok = AssistantSchema.parse({ id: 'x', name: 'X', instructions: 'oi', models: ['demo'], plugins: [{ type: 'rag' }] });
    expect(ok.plugins[0]).toMatchObject({ engine: 'postgres', maxCount: 2 });
    expect(ok.contextWindow.messages).toBe(10);
    expect(AssistantSchema.safeParse({ id: 'x', name: 'X', instructions: '', models: [], plugins: [] }).success).toBe(false);
    expect(AssistantSchema.safeParse({ id: 'x', name: 'X', instructions: '', models: ['a'], plugins: [{ type: 'naoExiste' }] }).success).toBe(false);
  });
});

describe('pilha montada a partir dos plugins', () => {
  it('a triagem tem a parte fixa e depois os middlewares de cada plugin, na ordem', async () => {
    const { runtime } = await world();
    const names = await runtime.describe('triagem');
    expect(names.slice(0, 6)).toEqual(['errorHandler', 'persist', 'humanGate', 'rateLimit', 'credits', 'assistant:triagem']);
    expect(names).toContain('routingAgents');
    expect(names.indexOf('standaloneQuestion')).toBeLessThan(names.indexOf('retrieval(postgres)'));
    expect(names.at(-1)).toBe('fallback');
  });
});

describe('Routing Agents', () => {
  it('a triagem encaminha para a farmácia, que responde na mesma rodada', async () => {
    const { say, store, conv } = await world();
    const r = await say('qual a dose desse remédio?');

    expect(r.ctx.conversation.assistantId).toBe('farmacia');
    expect((await store.getConversation(conv.conversationId))!.assistantId).toBe('farmacia');
    expect(r.reply).toContain('farmácia');
    // Cebola dentro da cebola: a farmácia aparece mais funda que a triagem.
    const tri = r.ctx.trace.find((s) => s.name === 'assistant:triagem')!;
    const far = r.ctx.trace.find((s) => s.name === 'assistant:farmacia')!;
    expect(far.depth).toBeGreaterThan(tri.depth);
    // Gravou uma vez só: pergunta + resposta.
    expect((await store.listMessages(conv.conversationId)).map((m) => m.message.role)).toEqual(['user', 'assistant']);
  });

  it('sem rota que sirva, a própria triagem responde', async () => {
    const { say } = await world();
    const r = await say('onde fica a clínica?');
    expect(r.ctx.conversation.assistantId).toBe('triagem');
    expect(r.reply).toContain('Rua das Flores');
  });
});

describe('Standalone Question', () => {
  it('reescreve "e aos sábados?" com o histórico antes da busca', async () => {
    const { say } = await world();
    await say('qual o horário de funcionamento?');
    const r = await say('e aos sábados?');
    expect(r.ctx.state.searchQuery).toContain('horário de funcionamento');
    expect(r.ctx.trace.find((s) => s.name === 'retrieval(postgres)')!.output).not.toEqual([]);
  });
});

describe('Reply Buttons', () => {
  it('responde com botões e encerra a rodada sem chamar o modelo de novo', async () => {
    const { say, store, conv } = await world();
    const r = await say('quero agendar um horário');
    expect(r.reply).toBe('Qual período você prefere?');
    expect(r.ctx.outgoing.buttons).toEqual(['Manhã', 'Tarde', 'Noite']);
    expect(r.ctx.trace.filter((s) => s.name.startsWith('llm:'))).toHaveLength(1);
    const last = (await store.listMessages(conv.conversationId)).at(-1)!.message;
    expect(last.meta?.buttons).toEqual(['Manhã', 'Tarde', 'Noite']);
  });
});

describe('atendimento humano (Assign Conversation + humanGate)', () => {
  it('transfere para a fila e o bot fica em silêncio nas próximas mensagens', async () => {
    const { say, store, conv, services } = await world();
    await say('quero falar com um atendente');
    const c = (await store.getConversation(conv.conversationId))!;
    expect(c).toMatchObject({ status: 'queued', queue: 'recepcao' });

    const r = await say('alô?');
    expect(r.reply).toBe('');
    expect(r.ctx.trace.find((s) => s.name === 'humanGate')!.calledNext).toBe(false);
    expect((await store.listMessages(conv.conversationId)).at(-1)!.message).toMatchObject({ role: 'user', content: 'alô?' });
    expect(services.events.emitted.some((e) => e.event === 'conversationUpdated')).toBe(true);
  });
});

describe('áudio: transcribe na ida, speaker na volta', () => {
  it('transcreve, responde e gera voz porque o usuário mandou áudio', async () => {
    const { say, store, conv, services } = await world();
    const r = await say('[áudio]', { type: 'audio', audio: Buffer.from('onde fica a clínica?'), mimeType: 'audio/ogg' });
    expect(r.ctx.input).toBe('onde fica a clínica?');
    expect(r.reply).toContain('Rua das Flores');
    expect(r.ctx.outgoing.audio?.mimeType).toBe('audio/wav');
    expect((await store.listMessages(conv.conversationId))[0].message).toMatchObject({ content: 'onde fica a clínica?', meta: { audio: true } });
    expect(services.events.emitted.some((e) => e.event === 'messageTranscribed')).toBe(true);
  });

  it('mensagem de texto não gera voz (when: userSentAudio)', async () => {
    const { say } = await world();
    expect((await say('onde fica a clínica?')).ctx.outgoing.audio).toBeUndefined();
  });
});

describe('custo e follow-up', () => {
  it('registra o uso de cada chamada ao modelo (inclusive roteador e reescrita)', async () => {
    const { say, store } = await world();
    await say('onde fica a clínica?');
    const purposes = store.usage.map((u) => u.purpose);
    expect(purposes).toContain('rotear');
    expect(purposes).toContain('resposta');
    expect((await store.usageReport('hour'))[0].calls).toBe(store.usage.length);
  });

  it('agenda um follow-up para 30 minutos depois da resposta', async () => {
    const { say, services } = await world();
    await say('onde fica a clínica?');
    const job = services.queue.jobs.find((j) => j.type === 'followUp')!;
    expect(job.runAt.getTime() - Date.now()).toBeGreaterThan(29 * 60_000);
  });
});

describe('janela de contexto por horas', () => {
  it('history ignora mensagens mais antigas que a janela', async () => {
    const { say, store, conv } = await world();
    await say('qual o horário de funcionamento?');
    // Envelhece as mensagens em 2 dias.
    for (const m of store.messages.get(conv.conversationId)!) m.createdAt = new Date(Date.now() - 48 * 3_600_000).toISOString();
    const r = await say('onde fica a clínica?');
    expect(r.ctx.trace.find((s) => s.name === 'history')!.output).toEqual({ carregadas: 0 });
  });
});

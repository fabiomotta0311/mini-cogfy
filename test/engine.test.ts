// Prova o ciclo de ferramentas, a memória estruturada, o fallback, o grupo com condição,
// o histórico e o RAG. Tudo com FakeProvider: nenhuma chave de API é necessária.

import { describe, it, expect } from 'vitest';
import { compose } from '../src/engine/compose';
import type { LlmRequest } from '../src/engine/types';
import {
  errorHandler, persist, instructions, history, retrieval, tools, fallback, llm, group, classify,
} from '../src/middlewares';
import { FakeProvider, FailingProvider, text, toolCall } from '../src/providers/fake';
import { getDate, setUserName } from '../src/tools';
import { buildAgent } from '../src/agent';
import { createDemoProvider } from '../src/providers/demo';
import { setup } from './helpers';

const lastIsTool = (req: LlmRequest) => req.messages[req.messages.length - 1]?.role === 'tool';

describe('ciclo de ferramentas', () => {
  it('"que horas são?" grava 4 mensagens e chama o modelo 2 vezes', async () => {
    const { store, conv, send } = await setup();
    const model = new FakeProvider('fake', (req) =>
      lastIsTool(req) ? text('Agora são 10h.') : toolCall('getDate', {}),
    );
    const p = compose([persist(), tools([getDate]), llm(model)]);

    const r = await send(p, 'que horas são?');

    expect(r.reply).toBe('Agora são 10h.');
    expect(model.requests).toHaveLength(2);
    expect(model.requests[0].tools.map((t) => t.name)).toEqual(['getDate']);
    // O segundo pedido ao modelo já leva o resultado da ferramenta.
    expect(model.requests[1].messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool']);

    const saved = (await store.listMessages(conv.conversationId)).map((m) => m.message.role);
    expect(saved).toEqual(['user', 'assistant', 'tool', 'assistant']);
    // A mensagem do usuário tem o mesmo id do trace.
    expect((await store.listMessages(conv.conversationId))[0].id).toBe(r.messageId);
    // O trace mostra o llm duas vezes: é o "next() chamado de novo".
    expect(r.ctx.trace.filter((s) => s.name === 'llm:fake')).toHaveLength(2);
  });

  it('erro na ferramenta volta para o modelo como resultado, sem derrubar a rodada', async () => {
    const { send } = await setup();
    const model = new FakeProvider('fake', (req) =>
      lastIsTool(req) ? text(`vi: ${req.messages.at(-1)!.content}`) : toolCall('naoExiste', {}),
    );
    const r = await send(compose([tools([getDate]), llm(model)]), 'oi');
    expect(r.reply).toContain('ferramenta desconhecida');
  });
});

describe('memória estruturada (setUserName + instructions append com condição)', () => {
  it('grava o nome no contato e injeta no prompt só a partir de quando ele existe', async () => {
    const { store, conv, send } = await setup();
    const model = new FakeProvider('fake', (req) => {
      const input = req.messages.at(-1)!.content ?? '';
      if (lastIsTool(req)) return text('Prazer!');
      if (input.startsWith('meu nome é')) return toolCall('setUserName', { name: 'Ana' });
      return text('ok');
    });
    const p = compose([
      persist(),
      instructions({ mode: 'override', text: 'BASE' }),
      instructions({
        mode: 'append',
        when: (ctx) => !!ctx.contact.name,
        text: (ctx) => `O nome do usuário é ${ctx.contact.name}.`,
      }),
      tools([setUserName]),
      llm(model),
    ]);

    await send(p, 'meu nome é Ana');
    expect(model.requests[0].system).toBe('BASE'); // ainda sem nome
    expect((await store.getConversation(conv.conversationId))!.contact.name).toBe('Ana');

    await send(p, 'tudo bem?'); // nova rodada: o nome vem da coluna, não do histórico
    expect(model.requests.at(-1)!.system).toBe('BASE\n\nO nome do usuário é Ana.');
  });
});

describe('fallback entre provedores', () => {
  it('se o primeiro falha, o segundo responde e o trace mostra a falha', async () => {
    const { send } = await setup();
    const backup = new FakeProvider('groq-fake', () => text('respondido pelo reserva'));
    const r = await send(compose([fallback([llm(new FailingProvider('openai-fora')), llm(backup)])]), 'oi');

    expect(r.reply).toBe('respondido pelo reserva');
    const fb = r.ctx.trace.find((s) => s.name === 'fallback')!;
    expect(fb.output).toMatchObject({ usado: 'llm:groq-fake' });
    expect(r.ctx.trace.find((s) => s.name === 'llm:openai-fora')?.error).toMatch(/falha simulada/);
  });

  it('se todos falham, o errorHandler responde', async () => {
    const { send } = await setup();
    const p = compose([errorHandler('erro inesperado'), fallback([llm(new FailingProvider('a')), llm(new FailingProvider('b'))])]);
    expect((await send(p, 'oi')).reply).toBe('erro inesperado');
  });
});

describe('grupo com condição (roteamento por persona)', () => {
  const build = () => {
    const classifier = new FakeProvider('classificador', (req) =>
      text(/rem[eé]dio/.test(req.messages[0].content ?? '') ? 'farmaceutico' : 'medico'),
    );
    const model = new FakeProvider('fake', () => text('ok'));
    const p = compose([
      instructions({ mode: 'override', text: 'BASE' }),
      classify({ key: 'persona', categories: ['medico', 'farmaceutico'], fallbackCategory: 'medico', provider: classifier }),
      group({ name: 'medico', when: (c) => c.state.persona === 'medico',
        middlewares: [instructions({ mode: 'append', text: 'PERSONA MEDICO' })] }),
      group({ name: 'farmaceutico', when: (c) => c.state.persona === 'farmaceutico',
        middlewares: [instructions({ mode: 'append', text: 'PERSONA FARMACEUTICO' })] }),
      llm(model),
    ]);
    return { p, model };
  };

  it('só o grupo da persona classificada roda', async () => {
    const { send } = await setup();
    const { p, model } = build();
    const r = await send(p, 'qual a dose desse remédio?');

    expect(model.requests[0].system).toBe('BASE\n\nPERSONA FARMACEUTICO');
    expect(r.ctx.trace.find((s) => s.name === 'group:medico')?.output).toMatch(/pulado/);
  });

  it('outra mensagem cai no outro grupo', async () => {
    const { send } = await setup();
    const { p, model } = build();
    await send(p, 'paciente com febre há 3 dias');
    expect(model.requests[0].system).toBe('BASE\n\nPERSONA MEDICO');
  });
});

describe('history e retrieval', () => {
  it('history carrega as mensagens anteriores, sem pedidos de ferramenta', async () => {
    const { send } = await setup();
    const model = new FakeProvider('fake', (req) => (lastIsTool(req) || req.tools.length === 0 ? text('ok') : toolCall('getDate', {})));
    await send(compose([persist(), tools([getDate]), llm(model)]), 'que horas são?');

    const plain = new FakeProvider('plain', () => text('ok'));
    await send(compose([persist(), history({ limit: 10 }), llm(plain)]), 'e amanhã?');
    expect(plain.requests[0].messages).toEqual([
      { role: 'user', content: 'que horas são?' },
      { role: 'assistant', content: 'ok' },
      { role: 'user', content: 'e amanhã?' },
    ]);
  });

  it('retrieval injeta só as perguntas parecidas, respeitando maxCount', async () => {
    const { send } = await setup([
      { id: 1, question: 'Qual o horário de funcionamento da clínica?', answer: 'Das 8h às 18h.', embedding: null },
      { id: 2, question: 'Onde fica a clínica?', answer: 'Rua das Flores, 123.', embedding: null },
      { id: 3, question: 'Vocês aceitam plano de saúde?', answer: 'Aceitamos Unimed.', embedding: null },
    ]);
    const model = new FakeProvider('fake', () => text('ok'));
    const r = await send(compose([retrieval({ maxCount: 1, minSimilarity: 0.3 }), llm(model)]), 'qual o horário de funcionamento?');

    expect(model.requests[0].system).toContain('Das 8h às 18h.');
    expect(model.requests[0].system).not.toContain('Rua das Flores');
    expect(r.ctx.trace[0].output).toHaveLength(1);
  });
});

describe('o agente completo (src/agent.ts) com o provedor demo', () => {
  it('roda a pilha inteira e o /help não chega ao modelo', async () => {
    const { send } = await setup();
    const agent = buildAgent({ primary: createDemoProvider('p'), secondary: createDemoProvider('s') });
    const r = await send(agent, '/help');
    expect(r.reply).toMatch(/Comandos/);
    expect(r.ctx.trace.some((s) => s.name.startsWith('llm:'))).toBe(false);

    const r2 = await send(agent, 'que horas são?');
    expect(r2.reply).toMatch(/Resultado da ferramenta/);
  });
});

// Prova o padrão "cebola": ida em ordem, volta em ordem inversa, curto-circuito e erros.

import { describe, it, expect } from 'vitest';
import { compose } from '../src/engine/compose';
import type { Middleware } from '../src/engine/types';
import { errorHandler, rateLimit, reply, llm } from '../src/middlewares';
import { FakeProvider, text } from '../src/providers/fake';
import { setup } from './helpers';

// Middleware que só anota quando passa na ida e na volta.
const spy = (name: string, log: string[]): Middleware => ({
  name,
  async run(_ctx, next) {
    log.push(`${name}:ida`);
    await next();
    log.push(`${name}:volta`);
  },
});

describe('compose (padrão cebola)', () => {
  it('executa a ida em ordem e a volta em ordem inversa', async () => {
    const log: string[] = [];
    const { send } = await setup();
    await send(compose([spy('a', log), spy('b', log), spy('c', log)]), 'oi');
    expect(log).toEqual(['a:ida', 'b:ida', 'c:ida', 'c:volta', 'b:volta', 'a:volta']);
  });

  it('um middleware que não chama next() interrompe a pilha', async () => {
    const log: string[] = [];
    const { send } = await setup();
    const stop: Middleware = { name: 'stop', async run(ctx) { ctx.reply = 'parei'; } };
    const r = await send(compose([spy('a', log), stop, spy('nunca', log)]), 'oi');
    expect(log).toEqual(['a:ida', 'a:volta']);
    expect(r.reply).toBe('parei');
    expect(r.ctx.trace.map((s) => [s.name, s.calledNext])).toEqual([['a', true], ['stop', false]]);
  });

  it('registra profundidade e duração de cada etapa', async () => {
    const { send } = await setup();
    const r = await send(compose([spy('a', []), spy('b', [])]), 'oi');
    expect(r.ctx.trace.map((s) => s.depth)).toEqual([0, 1]);
    expect(r.ctx.trace.every((s) => typeof s.durationMs === 'number')).toBe(true);
  });

  it('errorHandler captura erro de qualquer camada abaixo', async () => {
    const { send } = await setup();
    const boom: Middleware = { name: 'boom', async run() { throw new Error('explodiu'); } };
    const r = await send(compose([errorHandler('erro inesperado'), spy('x', []), boom]), 'oi');
    expect(r.reply).toBe('erro inesperado');
    expect(r.ctx.trace.find((s) => s.name === 'boom')?.error).toBe('explodiu');
  });
});

describe('a ordem dos middlewares importa (exemplo do CTO)', () => {
  const help = () => reply({ when: (c) => c.input === '/help', text: 'AJUDA' });
  const model = () => llm(new FakeProvider('fake', () => text('resposta do modelo')));

  it('reply ANTES do rateLimit: /help continua livre depois do limite', async () => {
    const { send } = await setup();
    const p = compose([help(), rateLimit({ perMinute: 1 }), model()]);
    await send(p, 'primeira'); // gasta o limite
    expect((await send(p, '/help')).reply).toBe('AJUDA');
  });

  it('rateLimit ANTES do reply: até o /help é bloqueado', async () => {
    const { send } = await setup();
    const p = compose([rateLimit({ perMinute: 1, message: 'BLOQUEADO' }), help(), model()]);
    await send(p, 'primeira');
    expect((await send(p, '/help')).reply).toBe('BLOQUEADO');
  });
});

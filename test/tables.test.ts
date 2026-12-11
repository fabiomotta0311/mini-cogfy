// Cogfy Tables: colunas calculadas, dependências, condição, humano no meio e modelo variável.

import { describe, it, expect } from 'vitest';
import { computeRecord, computeOrder } from '../src/tables/engine';
import { LEADS } from '../src/tables/catalog';
import { createDemoProvider } from '../src/providers/demo';
import { FakeProvider, text } from '../src/providers/fake';
import type { Collection } from '../src/tables/types';

const demo = createDemoProvider('demo');
const deps = { getProvider: () => demo };

describe('Cogfy Tables', () => {
  it('calcula na ordem das dependências e aplica a condição', async () => {
    const { data, cells } = await computeRecord(LEADS, { nome: 'Rafael', telefone: '5511977776666', mensagem: 'Qual o preço com desconto?' }, [], deps);
    expect(data).toMatchObject({ fase: 'negociacao', modelo: 'caro', ddd: '11' });
    expect(data.resumo).toBe('Rafael (DDD 11) · negociacao · modelo caro');
    expect(data.alerta).toBe('Avisar o vendedor: Rafael quer negociar.');
    expect(cells.fase.status).toBe('computed');
    expect(cells.nome.status).toBe('input');
  });

  it('condição falsa deixa a célula vazia (skipped)', async () => {
    const { data, cells } = await computeRecord(LEADS, { nome: 'Carla', telefone: '31988887777', mensagem: 'Quero saber mais, como funciona?' }, [], deps);
    expect(data.fase).toBe('qualificacao');
    expect(data.alerta).toBeNull();
    expect(cells.alerta.status).toBe('skipped');
  });

  it('humano no meio: célula corrigida à mão não é recalculada, e quem depende dela usa o valor corrigido', async () => {
    const input = { nome: 'Carla', telefone: '31988887777', mensagem: 'Quero saber mais', fase: 'negociacao' };
    const { data, cells } = await computeRecord(LEADS, input, ['fase'], deps);
    expect(cells.fase.status).toBe('manual');
    expect(data.modelo).toBe('caro'); // seguiu a correção
    expect(data.alerta).toContain('Carla');
  });

  it('tudo é variável: o modelo do prompt vem de outra coluna', async () => {
    const usados: string[] = [];
    const getProvider = (name: string) => { usados.push(name); return new FakeProvider(name, () => text(`resposta do ${name}`)); };
    const col: Collection = {
      name: 't',
      columns: [
        { name: 'modelo', type: 'text' },
        { name: 'saida', type: 'text', operation: { type: 'prompt', model: '{{modelo}}', prompt: 'oi' } },
      ],
    };
    const { data } = await computeRecord(col, { modelo: 'caro' }, [], { getProvider });
    expect(usados).toEqual(['caro']);
    expect(data.saida).toBe('resposta do caro');
  });

  it('operação http e jsonPath; erro numa célula não derruba as outras', async () => {
    const fakeFetch = (async (url: string) => {
      if (String(url).includes('00000000')) throw new Error('rede caiu');
      return new Response(JSON.stringify({ localidade: 'Belo Horizonte' }));
    }) as typeof fetch;
    const col: Collection = {
      name: 'ceps',
      columns: [
        { name: 'cep', type: 'text' },
        { name: 'endereco', type: 'json', operation: { type: 'http', method: 'GET', url: 'https://viacep.com.br/ws/{{cep}}/json/' } },
        { name: 'cidade', type: 'text', operation: { type: 'jsonPath', source: 'endereco', path: 'localidade' } },
      ],
    };
    expect((await computeRecord(col, { cep: '30130000' }, [], { getProvider: () => demo, fetch: fakeFetch })).data.cidade).toBe('Belo Horizonte');
    const bad = await computeRecord(col, { cep: '00000000' }, [], { getProvider: () => demo, fetch: fakeFetch });
    expect(bad.cells.endereco).toMatchObject({ status: 'error', error: 'rede caiu' });
    expect(bad.cells.cidade.status).toBe('computed');
  });

  it('dependência circular é erro', () => {
    expect(() => computeOrder([
      { name: 'a', type: 'text', operation: { type: 'expression', template: '{{b}}' } },
      { name: 'b', type: 'text', operation: { type: 'expression', template: '{{a}}' } },
    ])).toThrow(/circular/);
  });
});

// Motor do Cogfy Tables (versão pequena): calcula as colunas de um registro.
//
// Regras, como no vídeo:
// - Cada coluna com operação é recalculada a partir das outras ({{coluna}}).
// - A ordem vem das dependências (ordenação topológica): "resumo" depende de "fase",
//   que depende de "mensagem". Ciclo = erro.
// - Condição por coluna: se for falsa, a célula fica vazia e marcada como "skipped".
// - Humano no meio: célula corrigida à mão entra em `manual` e não é recalculada,
//   mas as colunas que dependem dela usam o valor corrigido.
// - Tudo é variável: até o MODELO de um prompt pode vir de outra coluna.
//
// Não usamos eval: expressão é só um template {{coluna}}. (Como isolar código do
// cliente, o bloco "JavaScript Code" do Cogfy, é uma ótima pergunta para a entrevista.)

import type { LlmProvider } from '../engine/types';
import type { CellInfo, Collection, Column, Condition, Operation } from './types';

export interface TableDeps {
  getProvider: (name: string) => LlmProvider;
  fetch?: typeof fetch;
}

const REF = /\{\{(\w+)\}\}/g;

/** Interpola {{coluna}} com os valores do registro. */
export function fill(template: string, data: Record<string, unknown>) {
  return template.replace(REF, (_, k) => {
    const v = data[k];
    return v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  });
}

/** De quais colunas esta coluna depende? */
export function dependencies(col: Column): string[] {
  const deps = new Set<string>();
  const scan = (s?: string) => { for (const m of (s ?? '').matchAll(REF)) deps.add(m[1]); };
  const op = col.operation;
  if (op) {
    if ('source' in op) deps.add(op.source);
    if (op.type === 'expression') scan(op.template);
    if (op.type === 'prompt') { scan(op.prompt); scan(op.model); }
    if (op.type === 'classify') scan(op.model);
    if (op.type === 'http') scan(op.url);
  }
  if (col.condition) deps.add(col.condition.column);
  return [...deps];
}

/** Ordena as colunas calculadas para que cada uma venha depois das que ela usa. */
export function computeOrder(columns: Column[]): Column[] {
  const computed = columns.filter((c) => c.operation);
  const byName = new Map(computed.map((c) => [c.name, c]));
  const order: Column[] = [];
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (c: Column, path: string[]) => {
    if (state.get(c.name) === 'done') return;
    if (state.get(c.name) === 'visiting') throw new Error(`dependência circular: ${[...path, c.name].join(' → ')}`);
    state.set(c.name, 'visiting');
    for (const d of dependencies(c)) {
      const dep = byName.get(d);
      if (dep) visit(dep, [...path, c.name]);
    }
    state.set(c.name, 'done');
    order.push(c);
  };
  for (const c of computed) visit(c, []);
  return order;
}

function conditionHolds(cond: Condition, data: Record<string, unknown>) {
  const v = data[cond.column];
  const s = v === undefined || v === null ? '' : String(v);
  switch (cond.op) {
    case 'equals': return s === (cond.value ?? '');
    case 'notEquals': return s !== (cond.value ?? '');
    case 'notEmpty': return s !== '';
    case 'empty': return s === '';
  }
}

async function runOperation(op: Operation, data: Record<string, unknown>, deps: TableDeps): Promise<unknown> {
  switch (op.type) {
    case 'expression':
      return fill(op.template, data);
    case 'regex': {
      const m = String(data[op.source] ?? '').match(new RegExp(op.pattern));
      return m ? m[op.group ?? 0] ?? '' : '';
    }
    case 'map':
      return op.values[String(data[op.source] ?? '')] ?? op.default ?? '';
    case 'jsonPath': {
      let cur: any = data[op.source];
      if (typeof cur === 'string') { try { cur = JSON.parse(cur); } catch { return ''; } }
      for (const part of op.path.split('.')) cur = cur?.[part];
      return cur ?? '';
    }
    case 'prompt': {
      const provider = deps.getProvider(fill(op.model, data)); // o modelo também é variável
      const res = await provider.chat({ system: 'Você preenche uma célula de planilha. Responda só com o valor.', messages: [{ role: 'user', content: fill(op.prompt, data) }], tools: [] });
      return res.content ?? '';
    }
    case 'classify': {
      const provider = deps.getProvider(fill(op.model, data));
      const res = await provider.chat({
        system: `CLASSIFICADOR. Responda só com uma palavra, uma destas categorias: ${op.categories.join(', ')}.`,
        messages: [{ role: 'user', content: String(data[op.source] ?? '') }],
        tools: [],
      });
      const answer = (res.content ?? '').toLowerCase();
      return op.categories.find((c) => answer.includes(c)) ?? '';
    }
    case 'http': {
      const res = await (deps.fetch ?? fetch)(fill(op.url, data), { method: op.method, signal: AbortSignal.timeout(10_000) });
      const body = await res.text();
      try { return JSON.parse(body); } catch { return body.slice(0, 1000); }
    }
  }
}

/** Calcula todas as colunas com operação. Devolve os valores e o status de cada célula. */
export async function computeRecord(collection: Collection, input: Record<string, unknown>, manual: string[], deps: TableDeps) {
  const data = { ...input };
  const cells: Record<string, CellInfo> = {};
  for (const c of collection.columns) if (!c.operation) cells[c.name] = { status: 'input' };

  for (const col of computeOrder(collection.columns)) {
    if (manual.includes(col.name)) {
      cells[col.name] = { status: 'manual' };
      continue;
    }
    if (col.condition && !conditionHolds(col.condition, data)) {
      data[col.name] = null;
      cells[col.name] = { status: 'skipped' };
      continue;
    }
    const t0 = performance.now();
    try {
      data[col.name] = await runOperation(col.operation!, data, deps);
      cells[col.name] = { status: 'computed', ms: Math.round(performance.now() - t0) };
    } catch (err) {
      // Erro numa célula não derruba as outras (como uma planilha).
      data[col.name] = null;
      cells[col.name] = { status: 'error', error: err instanceof Error ? err.message : String(err) };
    }
  }
  return { data, cells };
}

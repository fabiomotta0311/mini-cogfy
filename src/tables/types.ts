// Cogfy Tables, versão pequena: coleção = tabela; coluna = campo com tipo;
// operação = a "fórmula" da coluna (simples ou de IA). Tudo é variável: qualquer
// parâmetro aceita {{outraColuna}}, inclusive o modelo.

export type Operation =
  | { type: 'expression'; template: string } // "{{nome}} ({{ddd}})"
  | { type: 'regex'; source: string; pattern: string; group?: number } // extrai parte de um texto
  | { type: 'map'; source: string; values: Record<string, string>; default?: string } // de/para
  | { type: 'jsonPath'; source: string; path: string } // "endereco.cidade"
  | { type: 'prompt'; model: string; prompt: string } // IA: gera texto
  | { type: 'classify'; source: string; categories: string[]; model: string } // IA: escolhe categoria
  | { type: 'http'; method: 'GET' | 'POST'; url: string }; // chama uma API

/** Só executa se a regra for verdadeira (ex.: só avisar se fase = negociacao). */
export interface Condition {
  column: string;
  op: 'equals' | 'notEquals' | 'notEmpty' | 'empty';
  value?: string;
}

export interface Column {
  name: string;
  type: 'text' | 'number' | 'json';
  operation?: Operation; // sem operação = coluna de entrada (preenchida à mão)
  condition?: Condition;
}

export interface Collection {
  name: string;
  columns: Column[];
}

export interface TableRecord {
  id: number;
  collection: string;
  data: Record<string, unknown>;
  manual: string[]; // células corrigidas por humano: não são recalculadas
  cells: Record<string, CellInfo>; // como cada célula foi calculada na última vez
  updatedAt: string;
}

export interface CellInfo {
  status: 'input' | 'computed' | 'skipped' | 'manual' | 'error';
  ms?: number;
  error?: string;
}

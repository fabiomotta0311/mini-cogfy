// Coleção de exemplo: "leads". Mostra as ideias do vídeo numa tabela só:
// - fase: IA classifica a mensagem
// - modelo: escolhido pela fase (barato para qualificar, caro para negociar)
// - resposta: prompt cujo MODELO vem da coluna "modelo" (tudo é variável)
// - ddd: regex sobre o telefone; resumo: expressão
// - alerta: só existe se fase = negociacao (condição por coluna)

import type { Collection } from './types';

export const LEADS: Collection = {
  name: 'leads',
  columns: [
    { name: 'nome', type: 'text' },
    { name: 'telefone', type: 'text' },
    { name: 'mensagem', type: 'text' },
    { name: 'fase', type: 'text', operation: { type: 'classify', source: 'mensagem', categories: ['qualificacao', 'negociacao', 'reclamacao'], model: 'barato' } },
    { name: 'modelo', type: 'text', operation: { type: 'map', source: 'fase', values: { qualificacao: 'barato', negociacao: 'caro', reclamacao: 'caro' }, default: 'barato' } },
    { name: 'resposta', type: 'text', operation: { type: 'prompt', model: '{{modelo}}', prompt: 'Escreva uma resposta curta para o lead {{nome}}, que disse: "{{mensagem}}". Fase do funil: {{fase}}.' } },
    { name: 'ddd', type: 'text', operation: { type: 'regex', source: 'telefone', pattern: '^(?:\\+?55)?(\\d{2})', group: 1 } },
    { name: 'resumo', type: 'text', operation: { type: 'expression', template: '{{nome}} (DDD {{ddd}}) · {{fase}} · modelo {{modelo}}' } },
    { name: 'alerta', type: 'text', operation: { type: 'expression', template: 'Avisar o vendedor: {{nome}} quer negociar.' }, condition: { column: 'fase', op: 'equals', value: 'negociacao' } },
  ],
};

export const SAMPLE_LEADS = [
  { nome: 'Carla', telefone: '5531988887777', mensagem: 'Quero saber mais, como funciona o plano?' },
  { nome: 'Rafael', telefone: '5511977776666', mensagem: 'Qual o preço com desconto para 50 usuários?' },
];

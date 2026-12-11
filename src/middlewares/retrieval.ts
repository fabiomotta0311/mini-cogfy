// 6. retrieval — RAG simples sobre a tabela faq (perguntas e respostas).
// Passos: 1) gera o embedding das linhas que ainda não têm (e grava no banco)
//         2) gera o embedding da pergunta do usuário
//         3) similaridade de cosseno em memória, filtra por minSimilarity, pega maxCount
//         4) acrescenta os pares Q/R ao prompt de sistema
// O Cogfy faz igual, mas com uma "coleção" e vetores; antes, a IA transforma
// documentos longos em perguntas e respostas (é o que esta tabela simula).

import type { Middleware } from '../engine/types';
import { cosine } from '../rag/embedder';

export function retrieval(opts: { maxCount: number; minSimilarity: number }): Middleware {
  return {
    name: 'retrieval',
    async run(ctx, next, step) {
      const { store, embedder } = ctx.services;
      const faq = await store.listFaq();

      // 1) Indexa o que falta (só na primeira vez).
      const missing = faq.filter((f) => !f.embedding);
      if (missing.length) {
        const vectors = await embedder.embed(missing.map((f) => `${f.question} ${f.answer}`));
        for (const [i, f] of missing.entries()) {
          f.embedding = vectors[i];
          await store.setFaqEmbedding(f.id, vectors[i]);
        }
      }

      // 2 e 3) Compara a pergunta com cada linha.
      const [q] = await embedder.embed([ctx.input]);
      const found = faq
        .map((f) => ({ question: f.question, answer: f.answer, score: cosine(q, f.embedding!) }))
        .filter((f) => f.score >= opts.minSimilarity)
        .sort((a, b) => b.score - a.score)
        .slice(0, opts.maxCount);

      // 4) Injeta no prompt.
      if (found.length) {
        const ctxText = found.map((f) => `P: ${f.question}\nR: ${f.answer}`).join('\n\n');
        ctx.systemPrompt += `\n\nUse estas informações da base, se ajudarem:\n${ctxText}`;
      }
      step.input = { pergunta: ctx.input, embedder: embedder.name };
      step.output = found.map((f) => ({ pergunta: f.question, score: Number(f.score.toFixed(3)) }));
      await next();
    },
  };
}

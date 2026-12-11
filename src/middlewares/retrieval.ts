// 6. retrieval — RAG: busca na base de conhecimento e acrescenta ao prompt.
// O motor de busca é plugável (src/rag/retriever.ts): Postgres+cosseno ou Typesense híbrido.
// Se o standaloneQuestion rodou antes, buscamos pela pergunta REESCRITA
// ("e aos sábados?" vira "qual o horário de funcionamento aos sábados?").

import type { Middleware } from '../engine/types';

export function retrieval(opts: { maxCount: number; minSimilarity: number; engine?: string }): Middleware {
  const engine = opts.engine ?? 'postgres';
  return {
    name: `retrieval(${engine})`,
    async run(ctx, next, step) {
      const retriever = ctx.services.retrievers[engine];
      if (!retriever) throw new Error(`motor de busca "${engine}" não configurado`);

      const query = (ctx.state.searchQuery as string | undefined) ?? ctx.input;
      const found = await retriever.search(query, opts);

      if (found.length) {
        // Texto da base também é conteúdo não confiável (alguém pode ter plantado uma ordem lá).
        const filters = (ctx.state.untrustedFilters as ((c: string, s: string) => string)[] | undefined) ?? [];
        const clean = (t: string) => filters.reduce((acc, f) => f(acc, 'base RAG'), t);
        const ctxText = found.map((f) => `P: ${f.question}\nR: ${clean(f.answer)}`).join('\n\n');
        ctx.systemPrompt += `\n\nUse estas informações da base, se ajudarem:\n${ctxText}`;
      }
      step.input = { busca: query, embedder: ctx.services.embedder.name, ...opts };
      step.output = found.map((f) => ({ pergunta: f.question, score: Number(f.score.toFixed(3)) }));
      await next();
    },
  };
}

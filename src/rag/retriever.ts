// Buscadores para o RAG. Mesma interface, dois motores:
// - PgCosineRetriever: embeddings guardados no Postgres, cosseno calculado em memória.
// - TypesenseRetriever: busca HÍBRIDA (palavras + vetor) no Typesense, como o plugin
//   "Typesense RAG" do Cogfy. Roda no Docker (docker-compose.yml).

import type { Store } from '../store/store';
import { cosine, type Embedder } from './embedder';

export interface Hit {
  question: string;
  answer: string;
  score: number; // 0 a 1, quanto maior mais parecido
}

export interface SearchOptions {
  maxCount: number;
  minSimilarity: number;
}

export interface Retriever {
  name: string;
  search(query: string, opts: SearchOptions): Promise<Hit[]>;
}

export class PgCosineRetriever implements Retriever {
  name = 'postgres';
  constructor(private store: Store, private embedder: Embedder) {}

  async search(query: string, opts: SearchOptions) {
    const faq = await this.store.listFaq();
    // Indexa o que falta (só na primeira vez) e grava no banco.
    const missing = faq.filter((f) => !f.embedding);
    if (missing.length) {
      const vectors = await this.embedder.embed(missing.map((f) => `${f.question} ${f.answer}`));
      for (const [i, f] of missing.entries()) {
        f.embedding = vectors[i];
        await this.store.setFaqEmbedding(f.id, vectors[i]);
      }
    }
    const [q] = await this.embedder.embed([query]);
    return faq
      .map((f) => ({ question: f.question, answer: f.answer, score: cosine(q, f.embedding!) }))
      .filter((h) => h.score >= opts.minSimilarity)
      .sort((a, b) => b.score - a.score)
      .slice(0, opts.maxCount);
  }
}

export class TypesenseRetriever implements Retriever {
  name = 'typesense';
  constructor(private opts: { url: string; apiKey: string; collection: string; embedder: Embedder }) {}

  private async call(path: string, init: RequestInit = {}) {
    const res = await fetch(this.opts.url + path, {
      ...init,
      headers: { 'X-TYPESENSE-API-KEY': this.opts.apiKey, 'Content-Type': 'application/json', ...init.headers },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok && res.status !== 404) throw new Error(`Typesense ${res.status}: ${await res.text()}`);
    return res;
  }

  /** Recria a coleção e importa a FAQ com os embeddings. Uso: npm run typesense:index */
  async index(rows: { id: number; question: string; answer: string }[]) {
    const vectors = await this.opts.embedder.embed(rows.map((r) => `${r.question} ${r.answer}`));
    await this.call(`/collections/${this.opts.collection}`, { method: 'DELETE' });
    await this.call('/collections', {
      method: 'POST',
      body: JSON.stringify({
        name: this.opts.collection,
        fields: [
          { name: 'question', type: 'string' },
          { name: 'answer', type: 'string' },
          { name: 'embedding', type: 'float[]', num_dim: vectors[0].length },
        ],
      }),
    });
    // Import em JSONL: um documento por linha.
    const jsonl = rows.map((r, i) => JSON.stringify({ id: String(r.id), question: r.question, answer: r.answer, embedding: vectors[i] })).join('\n');
    await this.call(`/collections/${this.opts.collection}/documents/import?action=upsert`, {
      method: 'POST',
      body: jsonl,
      headers: { 'Content-Type': 'text/plain' },
    });
    return rows.length;
  }

  async search(query: string, opts: SearchOptions) {
    const [q] = await this.opts.embedder.embed([query]);
    // Híbrida: "q" faz a busca por palavras; "vector_query" faz a busca por significado.
    // O Typesense junta os dois rankings (rank fusion). alpha = peso do vetor.
    const res = await this.call('/multi_search', {
      method: 'POST',
      body: JSON.stringify({
        searches: [{
          collection: this.opts.collection,
          q: query,
          query_by: 'question,answer',
          vector_query: `embedding:([${q.join(',')}], k:${opts.maxCount * 3}, alpha:0.7)`,
          exclude_fields: 'embedding',
          per_page: opts.maxCount * 3,
        }],
      }),
    });
    const json: any = await res.json();
    const hits: any[] = json.results?.[0]?.hits ?? [];
    return hits
      // vector_distance é distância de cosseno (0 = igual). Convertemos para similaridade.
      .map((h) => ({ question: h.document.question, answer: h.document.answer, score: 1 - (h.vector_distance ?? 1) }))
      .filter((h) => h.score >= opts.minSimilarity)
      .slice(0, opts.maxCount);
  }
}

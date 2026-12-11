// Embeddings: transformam texto em vetor, para comparar significado.
// - OpenAIEmbedder: o de verdade (precisa de chave).
// - LocalEmbedder: um "embedding de brinquedo" por palavras (hashing). Sem rede e
//   determinístico. Bom para testes e para rodar sem chave; ruim com sinônimos.

export interface Embedder {
  name: string;
  embed(texts: string[]): Promise<number[][]>;
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}

// Palavras muito comuns atrapalham a comparação; ficam de fora.
const STOPWORDS = new Set('a o as os de da do das dos e em um uma para com que qual quais por no na nos nas é ao se vocês voces eu me meu minha'.split(' '));

export class LocalEmbedder implements Embedder {
  name = 'local-hash';
  constructor(private dims = 256) {}

  async embed(texts: string[]) {
    return texts.map((t) => {
      const v = new Array(this.dims).fill(0);
      const words = t
        .toLowerCase()
        .normalize('NFD').replace(/[̀-ͯ]/g, '') // tira acentos
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length > 1 && !STOPWORDS.has(w));
      for (const w of words) {
        // Hash simples da palavra → posição no vetor.
        let h = 0;
        for (const ch of w) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
        v[h % this.dims] += 1;
      }
      return v;
    });
  }
}

export class OpenAIEmbedder implements Embedder {
  name: string;
  constructor(private apiKey: string, private model = 'text-embedding-3-small') {
    this.name = `openai:${model}`;
  }

  async embed(texts: string[]) {
    const res = await fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({ model: this.model, input: texts }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`OpenAI embeddings ${res.status}: ${await res.text()}`);
    const json: any = await res.json();
    return json.data.map((d: any) => d.embedding as number[]);
  }
}

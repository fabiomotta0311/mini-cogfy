// Indexa a FAQ do Postgres no Typesense. Uso: docker compose up -d && npm run typesense:index
// Depois, troque "engine" para "typesense" no plugin rag de um assistente (tela Assistentes).
import pg from 'pg';
import { PgStore } from '../src/store/pg';
import { TypesenseRetriever } from '../src/rag/retriever';
import { buildEmbedder, config } from '../src/config';

const pool = new pg.Pool({ connectionString: config.databaseUrl });
const faq = await new PgStore(pool).listFaq();
const retriever = new TypesenseRetriever({ ...config.typesense, embedder: buildEmbedder() });
console.log(`indexados: ${await retriever.index(faq)} documentos em "${config.typesense.collection}"`);

const hits = await retriever.search('que horas a clínica abre?', { maxCount: 2, minSimilarity: 0 });
console.log('teste de busca:', hits);
await pool.end();

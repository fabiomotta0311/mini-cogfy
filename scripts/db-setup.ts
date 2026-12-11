// Cria as tabelas e insere a FAQ de exemplo. Uso: npm run db:setup
import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import pg from 'pg';

const url = process.env.DATABASE_URL ?? 'postgres://cogfy:cogfy@localhost:5433/minicogfy';
const client = new pg.Client({ connectionString: url });

await client.connect();
for (const file of ['sql/schema.sql', 'sql/seed.sql']) {
  const sql = await readFile(file, 'utf8');
  await client.query(sql); // o driver aceita vários comandos num texto só, sem parâmetros
  console.log(`ok: ${file}`);
}
await client.end();

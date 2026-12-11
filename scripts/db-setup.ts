// Cria as tabelas, a FAQ, os assistentes e a coleção de leads. Uso: npm run db:setup
// Pode rodar de novo: os assistentes do catálogo voltam ao padrão.
import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { PgStore } from '../src/store/pg';
import { CATALOG } from '../src/assistants/catalog';
import { LEADS, SAMPLE_LEADS } from '../src/tables/catalog';
import { computeRecord } from '../src/tables/engine';
import { buildProviders, config } from '../src/config';
import { ConnectionService } from '../src/connections/service';
import { loadMasterKey } from '../src/connections/crypto';

const pool = new pg.Pool({ connectionString: config.databaseUrl });

for (const file of ['sql/schema.sql', 'sql/seed.sql']) {
  await pool.query(await readFile(file, 'utf8')); // vários comandos num texto só, sem parâmetros
  console.log(`ok: ${file}`);
}

const store = new PgStore(pool);
for (const a of CATALOG) await store.upsertAssistant(a);
console.log(`ok: ${CATALOG.length} assistentes (${CATALOG.map((a) => a.id).join(', ')})`);

await store.upsertCollection(LEADS);
if ((await store.listRecords('leads')).length === 0) {
  const providers = buildProviders();
  for (const lead of SAMPLE_LEADS) {
    const { data, cells } = await computeRecord(LEADS, lead, [], { getProvider: (n) => providers.get(n) });
    await store.insertRecord('leads', data, [], cells);
  }
}
console.log('ok: coleção leads');

// Uma conexão de exemplo, como a "Indigo Hive (Padrão)" do print do Cogfy.
// Simulada (sem chave): só para a tela e o custo por conexão funcionarem de cara.
// Com OPENAI_API_KEY no .env, não criamos nada: a chave do .env continua valendo.
if (!process.env.OPENAI_API_KEY && (await store.listConnections()).length === 0) {
  const service = new ConnectionService(store, buildProviders(), loadMasterKey());
  await service.create({ provider: 'openai', name: 'Clínica Exemplo (simulada)', simulated: true, config: { model: 'gpt-4o-mini' } });
  console.log('ok: conexão simulada "Clínica Exemplo (simulada)"');
}
await pool.end();

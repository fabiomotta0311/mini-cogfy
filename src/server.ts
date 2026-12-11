// Ponto de entrada: monta os serviços, sobe o HTTP + Socket.IO e liga o worker da fila.

import { createServer } from 'node:http';
import { Server } from 'socket.io';
import pg from 'pg';
import { config, buildProviders, buildEmbedder, buildAudio } from './config';
import { PgStore } from './store/pg';
import { PgJobQueue, startWorker } from './queue/queue';
import { createHandlers } from './queue/handlers';
import { PgCosineRetriever, TypesenseRetriever } from './rag/retriever';
import { AssistantRuntime } from './assistants/build';
import { createApp } from './app';
import { ConnectionService } from './connections/service';
import { loadMasterKey } from './connections/crypto';
import type { Services } from './engine/types';

const pool = new pg.Pool({ connectionString: config.databaseUrl });
// Sem este handler, uma conexão ociosa que cai (Postgres reiniciou) derruba o processo inteiro.
pool.on('error', (err) => console.error('[pg] conexão perdida:', err.message));
const store = new PgStore(pool);
const embedder = buildEmbedder();
const providers = buildProviders();

// O Socket.IO precisa do servidor HTTP; o app Express precisa dos eventos. Criamos nesta ordem.
let io: Server;
const services: Services = {
  store,
  embedder,
  providers,
  ...buildAudio(),
  queue: new PgJobQueue(pool),
  retrievers: {
    postgres: new PgCosineRetriever(store, embedder),
    typesense: new TypesenseRetriever({ ...config.typesense, embedder }),
  },
  // Cada conversa é uma "sala". O painel de atendimento fica na sala "agents".
  events: {
    emit: (conversationId, event, payload) => {
      if (conversationId) io.to(`conv:${conversationId}`).emit(event, { conversationId, payload });
      io.to('agents').emit(event, { conversationId, payload });
    },
  },
};

const runtime = new AssistantRuntime({ providers, loadConfig: (id) => store.getAssistant(id) });
// Conexões do banco entram no registro de provedores antes do servidor abrir.
const connections = new ConnectionService(store, providers, loadMasterKey());
await connections.reload();
const app = createApp({ services, runtime, connections, whatsapp: config.whatsapp });
const server = createServer(app);

io = new Server(server, { cors: { origin: 'http://localhost:5173' } });
io.on('connection', (socket) => {
  socket.on('join', (conversationId: string) => socket.join(`conv:${conversationId}`));
  socket.on('leave', (conversationId: string) => socket.leave(`conv:${conversationId}`));
  socket.on('joinAgents', () => socket.join('agents'));
});

startWorker(services.queue, createHandlers({ services, runtime, whatsapp: config.whatsapp }));

server.listen(config.port, () => {
  console.log(`mini-cogfy em http://localhost:${config.port}`);
  console.log(`provedores: ${providers.describe().map((d) => `${d.name}=${d.connection ? `conexão "${d.connection}"` : d.provider}`).join(', ')}`);
  console.log(`embeddings: ${embedder.name} | áudio: ${services.transcriber.name} / ${services.speaker.name}`);
});

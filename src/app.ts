// As rotas HTTP (Express) e os eventos em tempo real (Socket.IO).
// Separado do server.ts para ficar fácil de ler: aqui só tem "ligação".

import express, { type Response } from 'express';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import type { Services } from './engine/types';
import type { AssistantRuntime } from './assistants/build';
import { AssistantSchema } from './assistants/schema';
import { runTurn } from './engine/run';
import { computeRecord } from './tables/engine';
import { dedupe, parseWebhook, sendReply, validSignature, type WhatsappConfig } from './whatsapp';

// Valida o corpo com Zod; em caso de erro responde 400 com os detalhes.
function parse<T>(schema: z.ZodType<T>, data: unknown, res: Response): T | undefined {
  const r = schema.safeParse(data);
  if (r.success) return r.data;
  res.status(400).json({ error: 'dados inválidos', issues: r.error.issues });
}

const SendMessage = z.union([
  z.object({ text: z.string().trim().min(1).max(4000) }),
  z.object({ audioBase64: z.string().min(1), mimeType: z.string().default('audio/ogg') }),
]);

export function createApp(deps: {
  services: Services;
  runtime: AssistantRuntime;
  whatsapp: WhatsappConfig & { verifyToken: string; appSecret: string };
}) {
  const { services, runtime, whatsapp } = deps;
  const { store, queue, events } = services;
  const app = express();

  // Guardamos o corpo cru para conferir a assinatura do WhatsApp.
  app.use(express.json({ limit: '10mb', verify: (req, _res, buf) => { (req as any).rawBody = buf; } }));

  // ---------------- assistentes ----------------

  app.get('/assistants', async (_req, res) => {
    res.json(await store.listAssistants());
  });

  app.get('/assistants/:id', async (req, res) => {
    const config = await store.getAssistant(req.params.id);
    if (!config) return void res.status(404).json({ error: 'assistente não encontrado' });
    res.json({ config, pipeline: await runtime.describe(config.id) });
  });

  app.put('/assistants/:id', async (req, res) => {
    const config = parse(AssistantSchema, { ...req.body, id: req.params.id }, res);
    if (!config) return;
    await store.upsertAssistant(config);
    res.json({ config, pipeline: await runtime.describe(config.id) });
  });

  app.get('/providers', (_req, res) => {
    res.json(services.providers.names());
  });

  // ---------------- conversas ----------------

  app.post('/conversations', async (req, res) => {
    const body = parse(z.object({ assistantId: z.string().default('triagem'), phone: z.string().nullish() }), req.body ?? {}, res);
    if (!body) return;
    res.status(201).json(await store.createConversation(body));
  });

  app.get('/conversations', async (req, res) => {
    const status = z.enum(['bot', 'queued', 'human']).optional().safeParse(req.query.status).data;
    res.json(await store.listConversations({ status }));
  });

  app.get('/conversations/:id', async (req, res) => {
    const conv = await store.getConversation(req.params.id);
    if (!conv) return void res.status(404).json({ error: 'conversa não encontrada' });
    res.json(conv);
  });

  app.get('/conversations/:id/messages', async (req, res) => {
    res.json(await store.listMessages(req.params.id));
  });

  app.post('/conversations/:id/messages', async (req, res) => {
    const conv = await store.getConversation(req.params.id);
    if (!conv) return void res.status(404).json({ error: 'conversa não encontrada' });
    const body = parse(SendMessage, req.body, res);
    if (!body) return;

    const pipeline = await runtime.pipeline(conv.assistantId);
    const { messageId, reply, ctx } = 'text' in body
      ? await runTurn(pipeline, { conversation: conv, text: body.text, services })
      : await runTurn(pipeline, {
          conversation: conv, text: '[áudio]', services,
          incoming: { type: 'audio', audio: Buffer.from(body.audioBase64, 'base64'), mimeType: body.mimeType },
        });
    res.json({ messageId, reply, ...ctx.outgoing, assistantId: ctx.conversation.assistantId, status: ctx.conversation.status });
  });

  app.get('/conversations/:id/messages/:mid/trace', async (req, res) => {
    const steps = await store.getTrace(req.params.id, req.params.mid);
    if (!steps) return void res.status(404).json({ error: 'trace não encontrado' });
    res.json({ messageId: req.params.mid, steps });
  });

  // ---------------- atendimento humano ----------------

  app.post('/conversations/:id/take', async (req, res) => {
    const conv = await store.getConversation(req.params.id);
    if (!conv) return void res.status(404).json({ error: 'conversa não encontrada' });
    await store.setConversationStatus(conv.conversationId, 'human', conv.queue);
    events.emit(null, 'conversationUpdated', { conversationId: conv.conversationId });
    res.json(await store.getConversation(conv.conversationId));
  });

  app.post('/conversations/:id/release', async (req, res) => {
    await store.setConversationStatus(req.params.id, 'bot', null);
    events.emit(null, 'conversationUpdated', { conversationId: req.params.id });
    res.json(await store.getConversation(req.params.id));
  });

  app.post('/conversations/:id/agent-messages', async (req, res) => {
    const conv = await store.getConversation(req.params.id);
    if (!conv) return void res.status(404).json({ error: 'conversa não encontrada' });
    const body = parse(z.object({ text: z.string().trim().min(1) }), req.body, res);
    if (!body) return;
    const [saved] = await store.saveMessages(conv.conversationId, [{ role: 'assistant', content: body.text, meta: { author: 'human' } }]);
    events.emit(conv.conversationId, 'message', saved);
    if (conv.contact.phone) await sendReply(whatsapp, conv.contact.phone, { text: body.text });
    res.status(201).json(saved);
  });

  // ---------------- custo e fila ----------------

  app.get('/usage', async (req, res) => {
    res.json(await store.usageReport(req.query.granularity === 'day' ? 'day' : 'hour'));
  });

  app.get('/jobs', async (_req, res) => {
    res.json(await queue.list(50));
  });

  // ---------------- Cogfy Tables ----------------

  const tableDeps = { getProvider: (n: string) => services.providers.get(n) };

  app.get('/collections', async (_req, res) => {
    res.json(await store.listCollections());
  });

  app.get('/collections/:name', async (req, res) => {
    const collection = await store.getCollection(req.params.name);
    if (!collection) return void res.status(404).json({ error: 'coleção não encontrada' });
    res.json({ collection, records: await store.listRecords(collection.name) });
  });

  app.post('/collections/:name/records', async (req, res) => {
    const collection = await store.getCollection(req.params.name);
    if (!collection) return void res.status(404).json({ error: 'coleção não encontrada' });
    const body = parse(z.object({ data: z.record(z.string(), z.unknown()) }), req.body, res);
    if (!body) return;
    const { data, cells } = await computeRecord(collection, body.data, [], tableDeps);
    res.status(201).json(await store.insertRecord(collection.name, data, [], cells));
  });

  // Editar células. Editar uma coluna CALCULADA a marca como manual (humano no meio).
  // unlock: devolve células manuais ao cálculo automático.
  app.patch('/collections/:name/records/:id', async (req, res) => {
    const collection = await store.getCollection(req.params.name);
    const record = await store.getRecord(Number(req.params.id));
    if (!collection || !record) return void res.status(404).json({ error: 'registro não encontrado' });
    const body = parse(z.object({ data: z.record(z.string(), z.unknown()).default({}), unlock: z.array(z.string()).default([]) }), req.body, res);
    if (!body) return;

    const computedCols = new Set(collection.columns.filter((c) => c.operation).map((c) => c.name));
    const manual = [...new Set([...record.manual, ...Object.keys(body.data).filter((k) => computedCols.has(k))])]
      .filter((k) => !body.unlock.includes(k));
    const { data, cells } = await computeRecord(collection, { ...record.data, ...body.data }, manual, tableDeps);
    res.json(await store.updateRecord(record.id, data, manual, cells));
  });

  // ---------------- WhatsApp ----------------

  app.get('/webhooks/whatsapp', (req, res) => {
    const ok = req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === whatsapp.verifyToken;
    if (ok && whatsapp.verifyToken) return void res.status(200).send(String(req.query['hub.challenge']));
    res.sendStatus(403);
  });

  app.post('/webhooks/whatsapp', async (req, res) => {
    if (whatsapp.appSecret && !validSignature((req as any).rawBody, req.header('x-hub-signature-256'), whatsapp.appSecret)) {
      return void res.sendStatus(401);
    }
    // Idempotência + fila: grava o job e responde 200. O worker processa (com novas tentativas).
    const fresh = await dedupe(parseWebhook(req.body), store);
    for (const m of fresh) await queue.enqueue('whatsapp.incoming', m, { maxAttempts: 4 });
    res.sendStatus(200);
  });

  // ---------------- telas ----------------
  // Painel React (depois de `npm run build:web`); senão, a página simples de public/.
  const webDist = resolve('web/dist');
  if (existsSync(webDist)) {
    app.use(express.static(webDist));
    app.use((req, res, next) => (req.method === 'GET' && req.accepts('html') ? res.sendFile(resolve(webDist, 'index.html')) : next()));
  } else {
    app.use(express.static('public'));
  }

  // Erros não tratados viram 500 com mensagem (o Express 5 captura erros de funções async).
  app.use((err: Error, _req: express.Request, res: Response, _next: express.NextFunction) => {
    console.error(err);
    res.status(500).json({ error: err.message });
  });

  return app;
}

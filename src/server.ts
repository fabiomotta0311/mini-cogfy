// Servidor HTTP (Express). Rotas:
//   POST /conversations                          cria conversa (e contato)
//   GET  /conversations/:id/messages             lista mensagens gravadas
//   POST /conversations/:id/messages {text}      roda o motor e devolve a resposta
//   GET  /conversations/:id/messages/:mid/trace  a "inspeção": cada etapa da pilha
//   GET  /webhooks/whatsapp                      verificação da Meta
//   POST /webhooks/whatsapp                      mensagens do WhatsApp
//   /                                            tela de estudo (public/index.html)

import express from 'express';
import pg from 'pg';
import { config, buildProviders, buildEmbedder } from './config';
import { PgStore } from './store/pg';
import { buildAgent } from './agent';
import { runTurn } from './engine/run';
import { parseWebhook, processIncoming, sendWhatsappText, validSignature } from './whatsapp';

const store = new PgStore(new pg.Pool({ connectionString: config.databaseUrl }));
const embedder = buildEmbedder();
const providers = buildProviders();
const agent = buildAgent({ ...providers, rateLimitPerMinute: config.rateLimitPerMinute });

const app = express();
// Guardamos o corpo cru para conferir a assinatura do WhatsApp.
app.use(express.json({ verify: (req, _res, buf) => { (req as any).rawBody = buf; } }));
app.use(express.static('public'));

app.post('/conversations', async (req, res) => {
  res.status(201).json(await store.createConversation(req.body?.phone ?? null));
});

app.get('/conversations/:id/messages', async (req, res) => {
  res.json(await store.listMessages(req.params.id));
});

app.post('/conversations/:id/messages', async (req, res) => {
  const conv = await store.getConversation(req.params.id);
  if (!conv) return void res.status(404).json({ error: 'conversa não encontrada' });
  const text = String(req.body?.text ?? '').trim();
  if (!text) return void res.status(400).json({ error: 'text é obrigatório' });

  const { messageId, reply } = await runTurn(agent, { ...conv, text, store, embedder });
  res.json({ messageId, reply });
});

app.get('/conversations/:id/messages/:mid/trace', async (req, res) => {
  const steps = await store.getTrace(req.params.id, req.params.mid);
  if (!steps) return void res.status(404).json({ error: 'trace não encontrado' });
  res.json({ messageId: req.params.mid, steps });
});

// --- WhatsApp -------------------------------------------------------------

app.get('/webhooks/whatsapp', (req, res) => {
  const ok = req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === config.whatsapp.verifyToken;
  if (ok && config.whatsapp.verifyToken) return void res.status(200).send(String(req.query['hub.challenge']));
  res.sendStatus(403);
});

app.post('/webhooks/whatsapp', async (req, res) => {
  if (config.whatsapp.appSecret &&
      !validSignature((req as any).rawBody, req.header('x-hub-signature-256'), config.whatsapp.appSecret)) {
    return void res.sendStatus(401);
  }
  res.sendStatus(200); // responde já; a Meta reenvia se demorarmos

  // Processa depois de responder. Em produção, isto iria para uma fila (SQS, BullMQ...).
  processIncoming(parseWebhook(req.body), store, async (m) => {
    const conv = await store.findOrCreateConversationByPhone(m.from);
    const { reply } = await runTurn(agent, { ...conv, text: m.text, store, embedder });
    await sendWhatsappText(config.whatsapp, m.from, reply);
  }).catch((err) => console.error('[whatsapp] falha ao processar', err));
});

app.listen(config.port, () => {
  console.log(`mini-cogfy em http://localhost:${config.port}`);
  console.log(`provedores: ${providers.primary.name} -> ${providers.secondary.name} | embeddings: ${embedder.name}`);
});

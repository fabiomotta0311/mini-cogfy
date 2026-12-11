// WhatsApp Cloud API (Meta): webhook que recebe mensagens e funções de envio.
//
// Ideias para a entrevista:
// 1. Verificação (GET): a Meta chama com hub.challenge; devolvemos o valor se o token bater.
// 2. Responder 200 rápido: a Meta reenvia se demorar. O trabalho vai para a FILA de jobs.
// 3. Idempotência: a mesma mensagem pode chegar 2 vezes. Guardamos o id (wamid).
// 4. Janela de 24 h: depois de 24 h sem mensagem do usuário, só dá para mandar TEMPLATE aprovado.
// 5. Tipos: texto, áudio (baixa a mídia pela Graph API) e resposta de botão (interactive).

import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Store } from './store/store';

const GRAPH = 'https://graph.facebook.com/v21.0';

export type IncomingWhatsapp =
  | { id: string; from: string; kind: 'text'; text: string }
  | { id: string; from: string; kind: 'audio'; mediaId: string; mimeType: string };

/** Extrai as mensagens do payload da Meta (ignora status de entrega e tipos não tratados). */
export function parseWebhook(body: any): IncomingWhatsapp[] {
  const out: IncomingWhatsapp[] = [];
  for (const entry of body?.entry ?? []) {
    for (const change of entry.changes ?? []) {
      for (const m of change.value?.messages ?? []) {
        if (m.type === 'text') out.push({ id: m.id, from: m.from, kind: 'text', text: m.text.body });
        // Clique num botão de resposta: tratamos o título do botão como texto.
        if (m.type === 'interactive' && m.interactive?.button_reply) {
          out.push({ id: m.id, from: m.from, kind: 'text', text: m.interactive.button_reply.title });
        }
        if (m.type === 'audio') out.push({ id: m.id, from: m.from, kind: 'audio', mediaId: m.audio.id, mimeType: m.audio.mime_type });
      }
    }
  }
  return out;
}

/** Confere a assinatura X-Hub-Signature-256 (HMAC do corpo cru com o App Secret). */
export function validSignature(rawBody: Buffer, header: string | undefined, appSecret: string): boolean {
  if (!header) return false;
  const expected = 'sha256=' + createHmac('sha256', appSecret).update(rawBody).digest('hex');
  const a = Buffer.from(expected), b = Buffer.from(header);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Guarda cada mensagem uma única vez e devolve só as novas. */
export async function dedupe(messages: IncomingWhatsapp[], store: Store) {
  const fresh: IncomingWhatsapp[] = [];
  for (const m of messages) if (await store.markWebhookMessage(m.id)) fresh.push(m);
  return fresh;
}

/** A janela de 24 h está aberta? (desde a última mensagem do usuário) */
export function windowOpen(lastUserMessageAt: string | null, now = new Date()) {
  return !!lastUserMessageAt && now.getTime() - new Date(lastUserMessageAt).getTime() < 24 * 3_600_000;
}

export interface WhatsappConfig {
  accessToken: string;
  phoneNumberId: string;
}

async function graph(cfg: WhatsappConfig, body: object) {
  const res = await fetch(`${GRAPH}/${cfg.phoneNumberId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.accessToken}` },
    body: JSON.stringify({ messaging_product: 'whatsapp', ...body }),
  });
  // Erro lança exceção: o job da fila tenta de novo, com espera.
  if (!res.ok) throw new Error(`WhatsApp ${res.status}: ${await res.text()}`);
}

/** Baixa um áudio recebido: 1) pede a URL da mídia; 2) baixa com o token. */
export async function downloadMedia(cfg: WhatsappConfig, mediaId: string) {
  const meta = await fetch(`${GRAPH}/${mediaId}`, { headers: { Authorization: `Bearer ${cfg.accessToken}` } });
  if (!meta.ok) throw new Error(`mídia ${meta.status}`);
  const { url, mime_type } = (await meta.json()) as { url: string; mime_type: string };
  const file = await fetch(url, { headers: { Authorization: `Bearer ${cfg.accessToken}` } });
  return { audio: Buffer.from(await file.arrayBuffer()), mimeType: mime_type };
}

/** Envia a resposta: texto, texto com botões, e/ou áudio. Sem token, só mostra no console. */
export async function sendReply(
  cfg: WhatsappConfig,
  to: string,
  reply: { text: string; buttons?: string[]; audio?: { base64: string; mimeType: string }; audioMode?: 'merge' | 'append' },
) {
  if (!cfg.accessToken || !cfg.phoneNumberId) {
    console.log(`[whatsapp:simulado] para ${to}:`, reply.text, reply.buttons ? `[botões: ${reply.buttons.join(' | ')}]` : '', reply.audio ? '[+ áudio]' : '');
    return;
  }
  const sendText = !(reply.audio && reply.audioMode === 'merge');
  if (sendText && reply.buttons?.length) {
    await graph(cfg, {
      to,
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: reply.text },
        action: { buttons: reply.buttons.map((title, i) => ({ type: 'reply', reply: { id: `b${i}`, title } })) },
      },
    });
  } else if (sendText && reply.text) {
    await graph(cfg, { to, type: 'text', text: { body: reply.text } });
  }
  if (reply.audio) {
    // Áudio: primeiro sobe a mídia, depois manda a mensagem com o id dela.
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('file', new Blob([Buffer.from(reply.audio.base64, 'base64')], { type: reply.audio.mimeType }), 'resposta');
    const up = await fetch(`${GRAPH}/${cfg.phoneNumberId}/media`, { method: 'POST', headers: { Authorization: `Bearer ${cfg.accessToken}` }, body: form });
    if (!up.ok) throw new Error(`upload de mídia ${up.status}`);
    const { id } = (await up.json()) as { id: string };
    await graph(cfg, { to, type: 'audio', audio: { id } });
  }
}

/** Fora da janela de 24 h: só template aprovado no Business Manager. */
export async function sendTemplate(cfg: WhatsappConfig, to: string, templateName: string) {
  if (!cfg.accessToken || !cfg.phoneNumberId) {
    console.log(`[whatsapp:simulado] template "${templateName}" para ${to}`);
    return;
  }
  await graph(cfg, { to, type: 'template', template: { name: templateName, language: { code: 'pt_BR' } } });
}

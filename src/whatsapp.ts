// WhatsApp Cloud API (Meta): o webhook que recebe mensagens.
//
// Três ideias para a entrevista:
// 1. Verificação (GET): a Meta chama com hub.challenge; devolvemos o valor se o token bater.
// 2. Responder 200 rápido: a Meta reenvia se demorar. Processamos depois de responder.
// 3. Idempotência: a mesma mensagem pode chegar 2 vezes. Guardamos o id (wamid) e ignoramos repetidas.
//
// Lembrete: fora da janela de 24 h desde a última mensagem do usuário,
// só dá para mandar "template" aprovado. Aqui só respondemos, então estamos sempre dentro.

import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Store } from './store/store';

export interface IncomingText {
  id: string; // wamid.XXX — usado na idempotência
  from: string; // telefone do usuário
  text: string;
}

/** Extrai as mensagens de texto do payload da Meta (ignora status de entrega, mídia etc.). */
export function parseWebhook(body: any): IncomingText[] {
  const out: IncomingText[] = [];
  for (const entry of body?.entry ?? []) {
    for (const change of entry.changes ?? []) {
      for (const m of change.value?.messages ?? []) {
        if (m.type === 'text') out.push({ id: m.id, from: m.from, text: m.text.body });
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

/** Processa cada mensagem uma única vez. `handle` roda o motor e envia a resposta. */
export async function processIncoming(
  messages: IncomingText[],
  store: Store,
  handle: (m: IncomingText) => Promise<void>,
): Promise<{ processed: string[]; skipped: string[] }> {
  const processed: string[] = [], skipped: string[] = [];
  for (const m of messages) {
    if (!(await store.markWebhookMessage(m.id))) {
      skipped.push(m.id); // já vimos esta: é um reenvio da Meta
      continue;
    }
    await handle(m);
    processed.push(m.id);
  }
  return { processed, skipped };
}

/** Envia texto pela Graph API. Sem token, só mostra no console (modo estudo). */
export async function sendWhatsappText(
  cfg: { accessToken: string; phoneNumberId: string },
  to: string,
  text: string,
) {
  if (!cfg.accessToken || !cfg.phoneNumberId) {
    console.log(`[whatsapp:simulado] para ${to}: ${text}`);
    return;
  }
  const res = await fetch(`https://graph.facebook.com/v21.0/${cfg.phoneNumberId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.accessToken}` },
    body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'text', text: { body: text } }),
  });
  if (!res.ok) console.error('[whatsapp] erro ao enviar', res.status, await res.text());
}

import { describe, it, expect } from 'vitest';
import { createHmac } from 'node:crypto';
import { dedupe, parseWebhook, validSignature, windowOpen } from '../src/whatsapp';
import { MemoryStore } from '../src/store/memory';

// Formato resumido do payload que a Meta envia.
const payload = (...messages: object[]) => ({
  object: 'whatsapp_business_account',
  entry: [{ changes: [{ field: 'messages', value: { messages } }] }],
});
const from = '5531988887777';

describe('webhook do WhatsApp', () => {
  it('extrai texto, clique em botão e áudio; ignora status de entrega', () => {
    const body = payload(
      { id: 'w1', from, type: 'text', text: { body: 'oi' } },
      { id: 'w2', from, type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'b0', title: 'Manhã' } } },
      { id: 'w3', from, type: 'audio', audio: { id: 'media-1', mime_type: 'audio/ogg; codecs=opus' } },
    );
    expect(parseWebhook(body)).toEqual([
      { id: 'w1', from, kind: 'text', text: 'oi' },
      { id: 'w2', from, kind: 'text', text: 'Manhã' },
      { id: 'w3', from, kind: 'audio', mediaId: 'media-1', mimeType: 'audio/ogg; codecs=opus' },
    ]);
    expect(parseWebhook({ entry: [{ changes: [{ value: { statuses: [{}] } }] }] })).toEqual([]);
  });

  it('é idempotente: a mesma mensagem reenviada passa uma vez só', async () => {
    const store = new MemoryStore();
    const msgs = parseWebhook(payload({ id: 'wamid.X', from, type: 'text', text: { body: 'oi' } }));
    expect(await dedupe(msgs, store)).toHaveLength(1);
    expect(await dedupe(msgs, store)).toHaveLength(0); // reenvio da Meta
  });

  it('confere a assinatura X-Hub-Signature-256', () => {
    const raw = Buffer.from(JSON.stringify(payload({ id: 'w', from, type: 'text', text: { body: 'oi' } })));
    const sig = 'sha256=' + createHmac('sha256', 'segredo-de-teste').update(raw).digest('hex');
    expect(validSignature(raw, sig, 'segredo-de-teste')).toBe(true);
    expect(validSignature(raw, sig, 'outro')).toBe(false);
    expect(validSignature(raw, undefined, 'segredo-de-teste')).toBe(false);
  });

  it('janela de 24 h: aberta até 24 h depois da última mensagem do usuário', () => {
    const now = new Date('2026-12-11T12:00:00Z');
    expect(windowOpen('2026-12-11T00:00:00Z', now)).toBe(true);
    expect(windowOpen('2026-12-10T11:59:00Z', now)).toBe(false);
    expect(windowOpen(null, now)).toBe(false);
  });
});

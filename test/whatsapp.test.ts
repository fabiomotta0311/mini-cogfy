import { describe, it, expect } from 'vitest';
import { createHmac } from 'node:crypto';
import { parseWebhook, processIncoming, validSignature } from '../src/whatsapp';
import { MemoryStore } from '../src/store/memory';

// Formato resumido do payload que a Meta envia.
const payload = (id: string, body: string) => ({
  object: 'whatsapp_business_account',
  entry: [{ changes: [{ field: 'messages', value: { messages: [{ id, from: '5531988887777', type: 'text', text: { body } }] } }] }],
});

describe('webhook do WhatsApp', () => {
  it('extrai as mensagens de texto do payload', () => {
    expect(parseWebhook(payload('wamid.1', 'oi'))).toEqual([{ id: 'wamid.1', from: '5531988887777', text: 'oi' }]);
    expect(parseWebhook({ entry: [{ changes: [{ value: { statuses: [{}] } }] }] })).toEqual([]);
  });

  it('é idempotente: a mesma mensagem reenviada é processada uma vez só', async () => {
    const store = new MemoryStore();
    const handled: string[] = [];
    const msgs = parseWebhook(payload('wamid.X', 'oi'));
    await processIncoming(msgs, store, async (m) => void handled.push(m.id));
    const second = await processIncoming(msgs, store, async (m) => void handled.push(m.id));
    expect(handled).toEqual(['wamid.X']);
    expect(second.skipped).toEqual(['wamid.X']);
  });

  it('confere a assinatura X-Hub-Signature-256', () => {
    const raw = Buffer.from(JSON.stringify(payload('wamid.2', 'oi')));
    const sig = 'sha256=' + createHmac('sha256', 'segredo-de-teste').update(raw).digest('hex');
    expect(validSignature(raw, sig, 'segredo-de-teste')).toBe(true);
    expect(validSignature(raw, sig, 'outro')).toBe(false);
    expect(validSignature(raw, undefined, 'segredo-de-teste')).toBe(false);
  });
});

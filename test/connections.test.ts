// Conexões (credenciais criptografadas), escolha do provedor e créditos do workspace.

import { describe, it, expect } from 'vitest';
import { randomBytes } from 'node:crypto';
import { decrypt, encrypt, mask } from '../src/connections/crypto';
import { ConnectionService, ValidationError } from '../src/connections/service';
import { ProviderRegistry } from '../src/providers/registry';
import { createDemoProvider } from '../src/providers/demo';
import { MemoryStore } from '../src/store/memory';
import { compose } from '../src/engine/compose';
import * as mw from '../src/middlewares';
import { setup } from './helpers';

const key = randomBytes(32);

function world() {
  const store = new MemoryStore();
  const registry = new ProviderRegistry({ openai: createDemoProvider('env-openai'), demo: createDemoProvider('demo') }, 'demo');
  return { store, registry, service: new ConnectionService(store, registry, key) };
}

describe('criptografia AES-256-GCM', () => {
  it('cifra e decifra, com IV diferente a cada vez', () => {
    const a = encrypt('sk-segredo', key);
    expect(a).not.toContain('sk-segredo');
    expect(a).not.toBe(encrypt('sk-segredo', key));
    expect(decrypt(a, key)).toBe('sk-segredo');
  });

  it('recusa texto adulterado ou chave errada (o GCM autentica)', () => {
    const [iv, tag, data] = encrypt('sk-segredo', key).split('.');
    const flipped = Buffer.from(data, 'base64');
    flipped[0] ^= 1;
    expect(() => decrypt([iv, tag, flipped.toString('base64')].join('.'), key)).toThrow();
    expect(() => decrypt(encrypt('x', key), randomBytes(32))).toThrow();
  });

  it('mascara a chave para a tela', () => {
    expect(mask('sk-proj-abcdwxyz')).toBe('••••wxyz');
  });
});

describe('ConnectionService', () => {
  it('guarda o segredo cifrado e só devolve a dica', async () => {
    const { store, service } = world();
    await service.create({ provider: 'openai', name: 'Clínica', simulated: false, config: { apiKey: 'sk-proj-1234abcd', model: 'gpt-4o-mini' } });
    const [row] = await store.listConnections();
    expect(row.configEncrypted).not.toContain('sk-proj');
    const [view] = await service.list();
    expect(JSON.stringify(view)).not.toContain('sk-proj');
    expect(view.configHint).toMatchObject({ apiKey: '••••abcd', model: 'gpt-4o-mini' });
  });

  it('valida campos obrigatórios (o modo simulado dispensa a chave)', async () => {
    const { service } = world();
    await expect(service.create({ provider: 'openai', name: 'A', simulated: false, config: {} })).rejects.toThrow(ValidationError);
    await expect(service.create({ provider: 'nao-existe', name: 'B', simulated: true, config: {} })).rejects.toThrow(ValidationError);
    await expect(service.create({ provider: 'openai', name: 'C', simulated: true, config: {} })).resolves.toBeTruthy();
  });

  it('primeira conexão nasce padrão; só uma padrão por provedor', async () => {
    const { store, service } = world();
    const a = await service.create({ provider: 'openai', name: 'A', simulated: true, config: {} });
    const b = await service.create({ provider: 'openai', name: 'B', simulated: true, config: {} });
    expect((await store.listConnections()).map((c) => c.isDefault)).toEqual([true, false]);
    await service.update(b, { isDefault: true });
    const rows = await store.listConnections();
    expect(rows.find((c) => c.id === a)!.isDefault).toBe(false);
    expect(rows.find((c) => c.id === b)!.isDefault).toBe(true);
  });
});

describe('ProviderRegistry com conexões', () => {
  it('conexão padrão ligada > .env; desligar volta para o .env', async () => {
    const { registry, service } = world();
    expect(registry.get('openai').name).toBe('env-openai');

    const id = await service.create({ provider: 'openai', name: 'Clínica', simulated: true, config: {} });
    expect(registry.get('openai').connection?.name).toBe('Clínica');
    expect(registry.get('barato').connection?.name).toBe('Clínica');
    expect(registry.get('conn:Clínica').connection?.name).toBe('Clínica');

    await service.update(id, { enabled: false });
    expect(registry.get('openai').name).toBe('env-openai');
  });
});

describe('créditos e tasks', () => {
  it('cada rodada com modelo debita créditos e 1 task, e grava a conexão no uso', async () => {
    const providers = new ProviderRegistry({ demo: createDemoProvider('demo') }, 'demo');
    const env = await setup([], providers);
    const service = new ConnectionService(env.store, providers, key);
    await service.create({ provider: 'openai', name: 'Clínica', simulated: true, config: {} });

    const pipeline = compose([mw.credits(), mw.llm(providers.get('openai'))]);
    await env.send(pipeline, 'oi');
    const ws = await env.store.getWorkspace();
    expect(ws.tasksUsed).toBe(1);
    expect(ws.credits).toBeLessThan(100_000);
    const [row] = await env.store.usageReport('hour');
    expect(row.connection).toBe('Clínica');
    expect(env.services.events.emitted.some((e) => e.event === 'workspace')).toBe(true);
  });

  it('sem créditos, o middleware credits barra antes do modelo', async () => {
    const env = await setup();
    await env.store.setWorkspaceCredits(0);
    let calledModel = false;
    const pipeline = compose([mw.credits(), { name: 'modelo', run: async () => { calledModel = true; } }]);
    const r = await env.send(pipeline, 'oi');
    expect(calledModel).toBe(false);
    expect(r.reply).toContain('sem créditos');
    expect((await env.store.getWorkspace()).tasksUsed).toBe(0); // rodada barrada não conta task
  });
});

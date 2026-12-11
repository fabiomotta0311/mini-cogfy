// Conexões: credenciais com nome, guardadas por workspace (como "Indigo Hive" na OpenAI do print).
//
// Fluxo:
//   tela → POST /connections {provider, name, config}
//        → config criptografado (AES-GCM) → tabela connections
//        → reload(): descriptografa na memória e monta os provedores no ProviderRegistry
//
// O segredo nunca volta para a tela: a API só devolve config_hint (modelo, URL, ••••1234).
// "Modo simulado" cria a conexão sem chave e responde com o provedor demo,
// para testar o fluxo inteiro (padrão, desligar, custo por conexão) sem gastar nada.

import { z } from 'zod';
import type { LlmProvider } from '../engine/types';
import type { ConnectionRow, Store } from '../store/store';
import type { ProviderRegistry } from '../providers/registry';
import { OpenAICompatibleProvider } from '../providers/openai';
import { createDemoProvider } from '../providers/demo';
import { DEFAULT_MODELS, providerType } from './catalog';
import { decrypt, encrypt, mask } from './crypto';

export const ConnectionInput = z.object({
  provider: z.string(),
  name: z.string().min(1).max(60),
  simulated: z.boolean().default(false),
  config: z.record(z.string(), z.string()).default({}),
});
export type ConnectionInput = z.infer<typeof ConnectionInput>;

type Config = Record<string, string> & { simulated?: string };

/** O que a API devolve: sem o segredo. */
export type ConnectionView = Omit<ConnectionRow, 'configEncrypted'>;

export class ConnectionService {
  constructor(private store: Store, private registry: ProviderRegistry, private key: Buffer) {}

  async list(): Promise<ConnectionView[]> {
    return (await this.store.listConnections()).map(({ configEncrypted: _, ...view }) => view);
  }

  async create(input: ConnectionInput) {
    const config = this.validate(input);
    const row = await this.store.createConnection({
      provider: input.provider,
      name: input.name,
      configEncrypted: encrypt(JSON.stringify(config), this.key),
      configHint: hintOf(input.provider, config),
    });
    // A primeira conexão de um provedor já nasce padrão.
    const others = (await this.store.listConnections()).filter((c) => c.provider === input.provider && c.id !== row.id);
    if (!others.some((c) => c.isDefault)) await this.store.setDefaultConnection(row.id);
    await this.reload();
    return row.id;
  }

  async update(id: string, patch: { enabled?: boolean; isDefault?: boolean; name?: string }) {
    if (patch.enabled !== undefined || patch.name) await this.store.updateConnection(id, { enabled: patch.enabled, name: patch.name });
    if (patch.isDefault) await this.store.setDefaultConnection(id);
    await this.reload();
  }

  async remove(id: string) {
    await this.store.deleteConnection(id);
    await this.reload();
  }

  /** "Testar conexão": uma chamada pequena ao modelo, sem gastar créditos do workspace. */
  async test(id: string) {
    const row = (await this.store.listConnections()).find((c) => c.id === id);
    if (!row) return { ok: false, error: 'conexão não encontrada' };
    const started = Date.now();
    try {
      const res = await this.build(row).main.chat({ system: 'Responda só "ok".', messages: [{ role: 'user', content: 'teste' }], tools: [] });
      return { ok: true, ms: Date.now() - started, reply: res.content?.slice(0, 80) };
    } catch (err) {
      return { ok: false, ms: Date.now() - started, error: (err as Error).message.slice(0, 200) };
    }
  }

  /** Lê o banco e entrega ao registro os provedores das conexões ligadas. */
  async reload() {
    const rows = (await this.store.listConnections()).filter((c) => c.enabled);
    this.registry.setConnections(rows.map((row) => ({ type: row.provider, name: row.name, isDefault: row.isDefault, ...this.build(row) })));
  }

  private build(row: ConnectionRow): { main: LlmProvider; expensive: LlmProvider } {
    const config = JSON.parse(decrypt(row.configEncrypted, this.key)) as Config;
    const connection = { id: row.id, name: row.name };
    const make = (model: string): LlmProvider => {
      if (config.simulated === 'true') return Object.assign(createDemoProvider(`demo(${row.name})`), { connection });
      const baseUrl = config.baseUrl || providerType(row.provider)?.baseUrl;
      return Object.assign(new OpenAICompatibleProvider(row.provider, { apiKey: config.apiKey ?? '', model, baseUrl }), { connection });
    };
    const model = config.model || DEFAULT_MODELS[row.provider] || 'gpt-4o-mini';
    return { main: make(model), expensive: make(config.expensiveModel || model) };
  }

  private validate(input: ConnectionInput): Config {
    const type = providerType(input.provider);
    if (!type) throw new ValidationError(`provedor desconhecido: ${input.provider}`);
    const config: Config = {};
    for (const field of type.fields) {
      const value = input.config[field.key]?.trim();
      if (value) config[field.key] = value;
      else if (field.required && !(input.simulated && field.secret)) throw new ValidationError(`preencha "${field.label}"`);
    }
    if (input.simulated) config.simulated = 'true';
    return config;
  }
}

export class ValidationError extends Error {}

function hintOf(provider: string, config: Config) {
  const type = providerType(provider)!;
  const hint: Record<string, unknown> = { simulated: config.simulated === 'true' };
  for (const field of type.fields) {
    const v = config[field.key];
    if (v) hint[field.key] = field.secret ? mask(v) : v;
  }
  return hint;
}

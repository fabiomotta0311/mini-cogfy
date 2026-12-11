// Registro de provedores por nome. No Cogfy, "tudo é variável": até o modelo
// pode vir de uma coluna. Aqui, o nome ("openai", "barato", "caro"...) vira um provedor.
//
// Ordem de escolha:
//   "conn:Minha Conexão" → aquela conexão, pelo nome
//   "openai", "barato", "caro" → a conexão PADRÃO do tipo openai (se houver e estiver ligada)
//   "groq"                    → a conexão padrão do tipo groq
//   sem conexão               → o provedor montado do .env (ou o demo, sem chave)

import type { LlmProvider } from '../engine/types';

export interface ConnectedProviders {
  type: string; // openai, groq, compatible
  name: string;
  isDefault: boolean;
  main: LlmProvider;
  expensive: LlmProvider;
}

// Nome lógico → tipo de conexão que o atende.
const SLOT_TYPE: Record<string, string> = { openai: 'openai', barato: 'openai', caro: 'openai', groq: 'groq' };

export class ProviderRegistry {
  private connections: ConnectedProviders[] = [];

  constructor(private providers: Record<string, LlmProvider>, private fallbackName: string) {}

  setConnections(list: ConnectedProviders[]) {
    this.connections = list;
  }

  /** Nome desconhecido cai no provedor padrão, em vez de quebrar a conversa. */
  get(name: string): LlmProvider {
    if (name.startsWith('conn:')) {
      const conn = this.connections.find((c) => c.name === name.slice(5));
      if (conn) return conn.main;
    }
    const type = SLOT_TYPE[name];
    const conn = type && this.connections.find((c) => c.type === type && c.isDefault);
    if (conn) return name === 'caro' ? conn.expensive : conn.main;
    return this.providers[name] ?? this.providers[this.fallbackName];
  }

  /** Nomes que um assistente pode usar em "models". */
  names() {
    return [...Object.keys(this.providers), ...this.connections.map((c) => `conn:${c.name}`)];
  }

  /** Quem atende cada nome agora (para a tela mostrar). */
  describe() {
    return Object.keys(this.providers).map((name) => {
      const p = this.get(name);
      return { name, provider: p.name, model: p.model, connection: p.connection?.name ?? null };
    });
  }
}

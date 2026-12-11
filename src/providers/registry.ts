// Registro de provedores por nome. No Cogfy, "tudo é variável": até o modelo
// pode vir de uma coluna. Aqui, o nome ("openai", "barato", "caro"...) vira um provedor.

import type { LlmProvider } from '../engine/types';

export class ProviderRegistry {
  constructor(private providers: Record<string, LlmProvider>, private fallbackName: string) {}

  /** Nome desconhecido cai no provedor padrão, em vez de quebrar a conversa. */
  get(name: string): LlmProvider {
    return this.providers[name] ?? this.providers[this.fallbackName];
  }

  names() {
    return Object.keys(this.providers);
  }
}

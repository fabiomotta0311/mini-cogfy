// Provedores de mentira, para testes e demonstração. Nenhum usa rede.

import type { LlmProvider, LlmRequest, LlmResponse } from '../engine/types';

/**
 * FakeProvider: você passa uma função que decide a resposta a partir do pedido.
 * Ele guarda todos os pedidos em `requests`, para o teste conferir o que o modelo "viu".
 */
export class FakeProvider implements LlmProvider {
  requests: LlmRequest[] = [];
  constructor(public name: string, private respond: (req: LlmRequest) => LlmResponse, public model = 'fake') {}

  async chat(req: LlmRequest) {
    // Cópia profunda: o contexto continua mudando depois desta chamada.
    this.requests.push(structuredClone(req));
    return this.respond(req);
  }
}

/** Um provedor que sempre falha. Serve para ver o fallback funcionar. */
export class FailingProvider implements LlmProvider {
  model = 'nenhum';
  constructor(public name = 'sempre-falha') {}
  async chat(): Promise<LlmResponse> {
    throw new Error(`${this.name}: falha simulada (como um 503 da OpenAI)`);
  }
}

/** Atalho para montar uma resposta de texto. */
export const text = (content: string): LlmResponse => ({ content, toolCalls: [] });

/** Atalho para montar um pedido de ferramenta. */
export const toolCall = (name: string, args: object, id = `call_${name}`): LlmResponse => ({
  content: null,
  toolCalls: [{ id, name, arguments: JSON.stringify(args) }],
});

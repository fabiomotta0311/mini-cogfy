// Toda chamada a modelo passa por aqui, para o custo ser contado em um lugar só
// (resposta principal, classificador, roteador, reescrita, células de tabela...).
// No Cogfy: "custo por chave de API, por hora e por dia, por conexão e por provedor".

import type { ChatContext, LlmProvider, LlmRequest, LlmResponse, UsageRecord } from './types';

/** Mede uma chamada: tokens (reais ou estimados), conexão e créditos. */
export function usageOf(provider: LlmProvider, req: LlmRequest, res: LlmResponse, purpose: string): UsageRecord {
  // Provedor falso não informa tokens: estimamos ~4 caracteres por token.
  const usage = res.usage ?? {
    inputTokens: Math.ceil((req.system.length + JSON.stringify(req.messages).length) / 4),
    outputTokens: Math.ceil(JSON.stringify(res).length / 4),
  };
  return {
    provider: provider.name,
    model: provider.model,
    purpose,
    ...usage,
    connectionId: provider.connection?.id,
    connectionName: provider.connection?.name,
    credits: creditsFor(usage.inputTokens + usage.outputTokens),
  };
}

export async function callModel(ctx: ChatContext, provider: LlmProvider, req: LlmRequest, purpose: string): Promise<LlmResponse> {
  const res = await provider.chat(req);
  ctx.usage.push(usageOf(provider, req, res, purpose));
  return res;
}

/**
 * Embrulha um provedor para registrar o uso numa lista.
 * Usado onde não há ChatContext, como nas células do Cogfy Tables.
 */
export function metered(provider: LlmProvider, records: UsageRecord[], purpose: string): LlmProvider {
  // Sem "...provider": chat() é método de classe e não seria copiado.
  return {
    name: provider.name,
    model: provider.model,
    connection: provider.connection,
    chat: async (req) => {
      const res = await provider.chat(req);
      records.push(usageOf(provider, req, res, purpose));
      return res;
    },
  };
}

/** Regra de créditos (inventada para o estudo): 1 crédito a cada 1.000 tokens, mínimo 1 por chamada. */
export function creditsFor(totalTokens: number) {
  return Math.max(1, Math.ceil(totalTokens / 1000));
}

// Preço em dólar por 1 milhão de tokens (entrada, saída). Valores de exemplo:
// confira a página de preços de cada provedor antes de usar em produção.
const PRICES: Record<string, [number, number]> = {
  'gpt-4o-mini': [0.15, 0.6],
  'gpt-4o': [2.5, 10],
  'llama-3.3-70b-versatile': [0.59, 0.79],
};

export function costUsd(model: string, inputTokens: number, outputTokens: number) {
  const [inp, out] = PRICES[model] ?? [0, 0];
  return (inputTokens * inp + outputTokens * out) / 1_000_000;
}

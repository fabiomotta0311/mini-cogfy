// Plugin "HTTP Request": transforma a configuração de uma API em ferramenta.
// É o tipo de coisa que um FDE configura no cliente: "consultar pedido no ERP",
// "buscar CEP", "ver saldo". {{param}} na URL vira argumento da ferramenta.
//
// Exemplo (catálogo): consultarCep → GET https://viacep.com.br/ws/{{cep}}/json/

import type { Tool } from '../engine/types';
import type { PluginOf } from '../assistants/schema';

export function httpRequestTool(cfg: PluginOf<'httpRequest'>): Tool {
  return {
    name: cfg.name,
    description: cfg.description,
    parameters: cfg.parameters,
    async execute(args: Record<string, unknown>) {
      // Preenche a URL com os argumentos (sempre com encode, para não quebrar a URL).
      const url = cfg.url.replace(/\{\{(\w+)\}\}/g, (_, k) => encodeURIComponent(String(args[k] ?? '')));
      const res = await fetch(url, {
        method: cfg.method,
        headers: { 'Content-Type': 'application/json', ...cfg.headers },
        body: cfg.method === 'POST' ? JSON.stringify(args) : undefined,
        signal: AbortSignal.timeout(10_000),
      });
      const body = await res.text();
      // Respostas grandes estouram o contexto do modelo: cortamos.
      return { status: res.status, body: body.slice(0, 2000) };
    },
  };
}

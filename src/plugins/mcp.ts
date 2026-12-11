// Plugin "MCP Server": "um servidor MCP que fornece ferramentas ao assistente".
// O motor vira um CLIENTE MCP: abre o servidor como processo (stdio), lista as
// ferramentas dele e as expõe ao modelo como se fossem nossas.
// Servidor de exemplo: scripts/mcp-demo-server.ts (ferramenta buscarMedicos).

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { Tool } from '../engine/types';
import type { PluginOf } from '../assistants/schema';

// Uma conexão por servidor, reaproveitada entre conversas (abrir processo é caro).
const clients = new Map<string, Promise<Client>>();

function connect(cfg: PluginOf<'mcp'>) {
  const key = [cfg.command, ...cfg.args].join(' ');
  if (!clients.has(key)) {
    const client = new Client({ name: 'mini-cogfy', version: '0.2.0' });
    const transport = new StdioClientTransport({ command: cfg.command, args: cfg.args, stderr: 'ignore' });
    const p = client.connect(transport).then(() => client);
    p.catch(() => clients.delete(key)); // se falhar, tenta de novo na próxima vez
    clients.set(key, p);
  }
  return clients.get(key)!;
}

export async function mcpTools(cfg: PluginOf<'mcp'>): Promise<Tool[]> {
  const client = await connect(cfg);
  const { tools } = await client.listTools();
  return tools.map((t) => ({
    // Prefixo com o nome do plugin: evita conflito entre servidores (limite de 64 caracteres).
    name: `${cfg.name}_${t.name}`.slice(0, 64),
    description: t.description ?? '',
    parameters: t.inputSchema as Record<string, unknown>,
    async execute(args: Record<string, unknown>) {
      const result = await client.callTool({ name: t.name, arguments: args });
      const content = (result.content as { type: string; text?: string }[]) ?? [];
      return content.map((c) => (c.type === 'text' ? c.text : `[${c.type}]`)).join('\n');
    },
  }));
}

/** Fecha as conexões (usado nos testes). */
export async function closeMcpClients() {
  for (const p of clients.values()) (await p.catch(() => null))?.close();
  clients.clear();
}

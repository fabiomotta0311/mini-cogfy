// Plugins que conversam com o mundo de fora: HTTP Request e servidor MCP.

import { describe, it, expect, vi, afterAll } from 'vitest';
import { httpRequestTool } from '../src/plugins/http';
import { mcpTools, closeMcpClients } from '../src/plugins/mcp';
import { PluginSchema } from '../src/assistants/schema';
import type { ChatContext } from '../src/engine/types';

const ctx = {} as ChatContext;

describe('plugin HTTP Request', () => {
  it('preenche a URL com os argumentos (com encode) e corta respostas grandes', async () => {
    const fetchMock = vi.fn(async () => new Response('x'.repeat(5000), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const tool = httpRequestTool(PluginSchema.parse({
      type: 'httpRequest', name: 'consultarCep', description: 'cep', url: 'https://viacep.com.br/ws/{{cep}}/json/',
    }) as any);
    const out: any = await tool.execute({ cep: '30130 000' }, ctx);
    expect((fetchMock.mock.calls[0] as unknown[])[0]).toBe('https://viacep.com.br/ws/30130%20000/json/');
    expect(out.body).toHaveLength(2000);
    vi.unstubAllGlobals();
  });
});

describe('plugin MCP', () => {
  afterAll(() => closeMcpClients());

  it('abre o servidor MCP de exemplo, lista as ferramentas e chama uma', async () => {
    const tools = await mcpTools({ type: 'mcp', name: 'clinica', command: process.execPath, args: ['--import', 'tsx', 'scripts/mcp-demo-server.ts'] });
    const buscar = tools.find((t) => t.name === 'clinica_buscarMedicos')!;
    expect(buscar.parameters).toMatchObject({ type: 'object', properties: { especialidade: { type: 'string' } } });
    expect(await buscar.execute({ especialidade: 'Cardiologia' }, ctx)).toContain('Dra. Helena Prado');
  }, 30_000);
});

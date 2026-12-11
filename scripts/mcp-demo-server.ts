// Servidor MCP de exemplo (stdio). O plugin "mcp" do assistente abre este processo
// e usa a ferramenta buscarMedicos. Rode sozinho para inspecionar:
//   npx @modelcontextprotocol/inspector npx tsx scripts/mcp-demo-server.ts

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const MEDICOS: Record<string, string[]> = {
  cardiologia: ['Dra. Helena Prado — seg e qua, 8h às 12h', 'Dr. Paulo Reis — ter e qui, 14h às 18h'],
  pediatria: ['Dra. Marina Costa — seg a sex, 8h às 12h'],
  dermatologia: ['Dr. Felipe Andrade — qua e sex, 13h às 17h'],
};

const server = new McpServer({ name: 'clinica-exemplo', version: '1.0.0' });

server.registerTool(
  'buscarMedicos',
  {
    description: 'Lista os médicos de uma especialidade e os horários de atendimento.',
    inputSchema: { especialidade: z.string().describe('ex.: cardiologia, pediatria, dermatologia') },
  },
  async ({ especialidade }) => {
    const key = especialidade.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const lista = MEDICOS[key];
    return {
      content: [{
        type: 'text',
        text: lista ? lista.join('\n') : `Não temos ${especialidade}. Especialidades: ${Object.keys(MEDICOS).join(', ')}.`,
      }],
    };
  },
);

await server.connect(new StdioServerTransport());

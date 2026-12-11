// Os tipos de conexão que o workspace pode criar (os "cartões" da tela Conexões).
// No Cogfy há dezenas (OpenAI, Pinecone, PostgreSQL, RD Station, SendGrid, Nuvem Fiscal...).
// Aqui ficam os provedores de modelo, que é o que o motor usa.

export interface ProviderField {
  key: string;
  label: string;
  secret?: boolean; // vai criptografado e nunca volta para a tela
  required?: boolean;
  placeholder?: string;
}

export interface ProviderType {
  id: string;
  name: string;
  site: string;
  /** Endereço da API no formato da OpenAI (todos aqui falam o mesmo "dialeto"). */
  baseUrl?: string;
  fields: ProviderField[];
}

export const PROVIDER_TYPES: ProviderType[] = [
  {
    id: 'openai',
    name: 'OpenAI',
    site: 'https://openai.com/',
    baseUrl: 'https://api.openai.com/v1',
    fields: [
      { key: 'apiKey', label: 'Chave de API', secret: true, required: true, placeholder: 'sk-...' },
      { key: 'model', label: 'Modelo', placeholder: 'gpt-4o-mini' },
      { key: 'expensiveModel', label: 'Modelo "caro" (tabelas)', placeholder: 'gpt-4o' },
    ],
  },
  {
    id: 'groq',
    name: 'Groq',
    site: 'https://groq.com/',
    baseUrl: 'https://api.groq.com/openai/v1',
    fields: [
      { key: 'apiKey', label: 'Chave de API', secret: true, required: true, placeholder: 'gsk_...' },
      { key: 'model', label: 'Modelo', placeholder: 'llama-3.3-70b-versatile' },
    ],
  },
  {
    id: 'compatible',
    name: 'Compatível com OpenAI',
    site: 'Maritaca, Ollama, OpenRouter, vLLM...',
    fields: [
      { key: 'baseUrl', label: 'URL da API', required: true, placeholder: 'https://chat.maritaca.ai/api' },
      { key: 'apiKey', label: 'Chave de API', secret: true, placeholder: '(opcional no Ollama)' },
      { key: 'model', label: 'Modelo', required: true, placeholder: 'sabia-3' },
    ],
  },
];

export const DEFAULT_MODELS: Record<string, string> = { openai: 'gpt-4o-mini', groq: 'llama-3.3-70b-versatile' };

export function providerType(id: string) {
  return PROVIDER_TYPES.find((p) => p.id === id);
}

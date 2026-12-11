// Assistentes de exemplo, gravados no banco pelo `npm run db:setup`.
// Depois dá para editar na tela "Assistentes" (o JSON é validado com Zod).
//
// Cenário: Clínica Exemplo. A TRIAGEM recebe tudo e encaminha (Routing Agents)
// para o MÉDICO ou para a FARMÁCIA, como no caso Onde Ir, da Unimed-BH.

import { AssistantSchema, type AssistantConfig } from './schema';

const raw = [
  {
    id: 'triagem',
    name: 'Triagem',
    instructions:
      'Você é a recepcionista da Clínica Exemplo, no WhatsApp. Responda em português, de forma curta. ' +
      'Use a base de conhecimento para horários, endereço e planos. Para agendar, ofereça botões de período.',
    models: ['openai', 'groq'],
    contextWindow: { messages: 10, hours: 24 },
    plugins: [
      { type: 'reply', trigger: '/help', text: 'Comandos: /help. Pergunte sobre horários, endereço, planos, remédios, médicos, CEP ou peça um atendente.' },
      { type: 'transcribe' },
      { type: 'speaker', mode: 'append', when: 'userSentAudio' },
      { type: 'contact' },
      { type: 'clock' },
      {
        type: 'routingAgents',
        routes: [
          { assistantId: 'medico', description: 'sintomas, consultas, exames e médicos' },
          { assistantId: 'farmacia', description: 'remédios, doses, receitas e entrega da farmácia' },
        ],
      },
      { type: 'standaloneQuestion' },
      { type: 'rag', engine: 'postgres', maxCount: 2, minSimilarity: 0.3 },
      { type: 'replyButtons' },
      { type: 'assignConversation', queue: 'recepcao' },
      {
        type: 'httpRequest',
        name: 'consultarCep',
        description: 'Consulta um CEP brasileiro e devolve o endereço.',
        method: 'GET',
        url: 'https://viacep.com.br/ws/{{cep}}/json/',
        parameters: { type: 'object', properties: { cep: { type: 'string', description: '8 dígitos' } }, required: ['cep'] },
      },
      { type: 'followUp', afterMinutes: 30, text: 'Oi! Ainda posso ajudar com alguma coisa?', templateName: 'retomar_conversa' },
    ],
  },
  {
    id: 'medico',
    name: 'Assistente médico',
    instructions:
      'Você é o assistente médico da Clínica Exemplo. Fale com termos clínicos, sem dar diagnóstico. ' +
      'Para saber quais médicos atendem, use a ferramenta de busca de médicos. Em caso grave, transfira para a enfermagem.',
    models: ['openai', 'groq'],
    plugins: [
      { type: 'transcribe' },
      { type: 'speaker', mode: 'append', when: 'userSentAudio' },
      { type: 'contact' },
      { type: 'mcp', name: 'clinica', command: 'node', args: ['--import', 'tsx', 'scripts/mcp-demo-server.ts'] },
      { type: 'rag', engine: 'postgres', maxCount: 2, minSimilarity: 0.3 },
      { type: 'assignConversation', queue: 'enfermagem' },
    ],
  },
  {
    id: 'farmacia',
    name: 'Farmácia',
    instructions:
      'Você é o atendente da farmácia da Clínica Exemplo. Foque em medicamentos, doses e entrega. ' +
      'Nunca indique dose sem receita: oriente a falar com o farmacêutico.',
    models: ['openai', 'groq'],
    plugins: [
      { type: 'transcribe' },
      { type: 'contact' },
      { type: 'rag', engine: 'postgres', maxCount: 2, minSimilarity: 0.3 },
      { type: 'assignConversation', queue: 'farmaceutico' },
    ],
  },
];

// parse aplica os valores padrão do Zod e garante que o catálogo é válido.
export const CATALOG: AssistantConfig[] = raw.map((a) => AssistantSchema.parse(a));

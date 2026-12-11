// A "configuração do agente": a ordem dos middlewares.
// No Cogfy isso é montado na interface (coluna de chat). Aqui é código.
// Leia de cima para baixo = ordem da IDA. A VOLTA é de baixo para cima.

import type { LlmProvider } from './engine/types';
import { compose } from './engine/compose';
import {
  errorHandler, persist, rateLimit, reply, instructions, history,
  classify, group, retrieval, tools, fallback, llm,
} from './middlewares';
import { getDate, setUserName } from './tools';

export interface AgentOptions {
  primary: LlmProvider; // ex.: OpenAI
  secondary: LlmProvider; // ex.: Groq (ou demo)
  classifier?: LlmProvider; // modelo barato para classificar; padrão = primary
  rateLimitPerMinute?: number;
}

export function buildAgent(opts: AgentOptions) {
  return compose([
    errorHandler(),
    persist(), // age na volta; logo abaixo do errorHandler para ver tudo
    reply({ name: 'reply(/help)', when: (ctx) => ctx.input.trim() === '/help', text: HELP }), // antes do rateLimit: /help sempre livre
    rateLimit({ perMinute: opts.rateLimitPerMinute ?? 5 }),

    instructions({ mode: 'override', text: BASE_PROMPT }),
    // Memória estruturada: só injeta quando a coluna "name" do contato existe.
    instructions({
      name: 'instructions(append: nome)',
      mode: 'append',
      when: (ctx) => !!ctx.contact.name,
      text: (ctx) => `O nome do usuário é ${ctx.contact.name}. Chame-o pelo nome.`,
    }),
    history({ limit: 10 }),

    // Roteamento por persona: um classificador + um grupo por persona.
    classify({
      key: 'persona',
      categories: ['medico', 'farmaceutico'],
      fallbackCategory: 'medico',
      provider: opts.classifier ?? opts.primary,
    }),
    group({
      name: 'medico',
      when: (ctx) => ctx.state.persona === 'medico',
      middlewares: [instructions({ mode: 'append', text: 'Persona: medico. Fale de forma técnica, com termos clínicos.' })],
    }),
    group({
      name: 'farmaceutico',
      when: (ctx) => ctx.state.persona === 'farmaceutico',
      middlewares: [instructions({ mode: 'append', text: 'Persona: farmaceutico. Foque em medicamentos, doses e interações.' })],
    }),

    retrieval({ maxCount: 2, minSimilarity: 0.3 }),
    tools([getDate, setUserName]),
    fallback([llm(opts.primary), llm(opts.secondary)]),
  ]);
}

const BASE_PROMPT =
  'Você é o assistente da Clínica Exemplo, no WhatsApp. Responda em português, de forma curta. ' +
  'Se a pessoa disser o nome, use a ferramenta setUserName. Para data e hora, use getDate.';

const HELP = 'Comandos: /help mostra esta ajuda. Pergunte sobre horários, endereço, planos ou remédios.';

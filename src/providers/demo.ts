// "Cérebro" de demonstração: regras fixas, sem rede, para rodar o projeto sem chave.
// Ele imita o comportamento de um modelo de verdade o bastante para você ver
// o ciclo de ferramentas, o classificador de persona e o RAG no trace.

import type { LlmRequest } from '../engine/types';
import { FakeProvider, text, toolCall } from './fake';

export function createDemoProvider(name = 'demo') {
  return new FakeProvider(name, (req: LlmRequest) => {
    const last = req.messages[req.messages.length - 1];

    // 1) Pedido do classificador de persona (ver middlewares/classify.ts).
    if (req.system.startsWith('CLASSIFICADOR')) {
      const t = (last?.content ?? '').toLowerCase();
      return text(/farm[aá]c|rem[eé]dio|medicamento|dose|receita/.test(t) ? 'farmaceutico' : 'medico');
    }

    // 2) Acabou de receber o resultado de uma ferramenta: responde usando o resultado.
    if (last?.role === 'tool') return text(`[demo] Pronto. Resultado da ferramenta: ${last.content}`);

    const input = (last?.content ?? '').toLowerCase();

    // 3) Perguntas que pedem ferramenta.
    if (/que horas|que dia|data de hoje|hor[aá]rio atual/.test(input)) return toolCall('getDate', {});
    const nome = input.match(/meu nome [eé] ([a-zà-ú]+)/i);
    if (nome) return toolCall('setUserName', { name: nome[1][0].toUpperCase() + nome[1].slice(1) });

    // 4) Resposta comum: mostra o que o "modelo" recebeu, para fins de estudo.
    const persona = req.system.match(/Persona: (\w+)/)?.[1] ?? 'nenhuma';
    const usuario = req.system.match(/O nome do usuário é (\w+)/)?.[1];
    const faq = req.system.match(/R: (.+)/)?.[1];
    return text(
      [
        `[demo] Persona: ${persona}.`,
        usuario ? `Oi, ${usuario}!` : null,
        faq ? `Pela base: ${faq}` : 'Não achei nada na base de conhecimento.',
        `(histórico com ${req.messages.length - 1} mensagens anteriores)`,
      ].filter(Boolean).join(' '),
    );
  });
}

// "Cérebro" de demonstração: regras fixas, sem rede, para rodar o projeto sem chave.
// Ele imita um modelo de verdade o bastante para você ver no trace:
// ferramentas, classificador, roteamento, reescrita da pergunta, RAG e botões.
// Cada tipo de pedido começa com uma palavra-chave no prompt de sistema
// (CLASSIFICADOR, REESCRITA, ROTEADOR), definida pelo middleware que pede.

import type { LlmRequest } from '../engine/types';
import { FakeProvider, text, toolCall } from './fake';
import { normalize } from '../guardrails/text';

// Palavras que puxam cada categoria (classificador do chat e das tabelas).
const KEYWORDS: Record<string, RegExp> = {
  farmaceutico: /farm[aá]c|rem[eé]dio|medicamento|dose|receita/,
  farmacia: /farm[aá]c|rem[eé]dio|medicamento|dose|receita|entrega/,
  medico: /consulta|sintoma|febre|dor|exame|m[eé]dic/,
  negociacao: /pre[cç]o|desconto|valor|proposta|contrato|parcel/,
  qualificacao: /conhecer|saber mais|informa|interesse|como funciona/,
  reclamacao: /reclama|problema|ruim|demor|errad/,
};

const pick = (input: string, options: string[]) =>
  options.find((o) => KEYWORDS[o]?.test(input)) ?? 'nenhuma';

export function createDemoProvider(name = 'demo') {
  return new FakeProvider(name, (req: LlmRequest) => {
    const last = req.messages[req.messages.length - 1];
    const input = (last?.content ?? '').toLowerCase();

    // 1) Classificador: "CLASSIFICADOR ... categorias: a, b, c."
    if (req.system.startsWith('CLASSIFICADOR')) {
      const cats = req.system.match(/categorias: ([^.]+)\./)?.[1].split(',').map((c) => c.trim()) ?? [];
      const found = pick(input, cats);
      return text(found === 'nenhuma' ? cats[0] : found);
    }

    // 2) Roteador: "ROTEADOR ... rotas: id1, id2." → escolhe uma rota ou "nenhuma".
    if (req.system.startsWith('ROTEADOR')) {
      const routes = req.system.match(/rotas: ([^.]+)\./)?.[1].split(',').map((c) => c.trim()) ?? [];
      return text(pick(input, routes));
    }

    // 3) Reescrita (standalone question): junta a última pergunta do histórico com a nova.
    if (req.system.startsWith('REESCRITA')) {
      const anterior = req.messages.slice(0, -1).filter((m) => m.role === 'user').at(-1)?.content ?? '';
      return text(input.length < 25 && anterior ? `${anterior} (${last.content})` : String(last.content));
    }

    // 3b) Célula de planilha (operação "prompt" do Cogfy Tables).
    if (req.system.startsWith('Você preenche uma célula')) {
      const lead = String(last.content).match(/lead (\w+)/)?.[1] ?? 'cliente';
      const fase = String(last.content).match(/Fase do funil: (\w+)/)?.[1];
      const textos: Record<string, string> = {
        negociacao: `Oi, ${lead}! Posso preparar uma proposta com desconto por volume. Quantos usuários vocês têm hoje?`,
        qualificacao: `Oi, ${lead}! Que bom que se interessou. Posso te mostrar como funciona numa conversa rápida?`,
        reclamacao: `Oi, ${lead}, sinto muito pelo problema. Já encaminhei para o time resolver hoje.`,
      };
      // O nome do provedor aparece no texto: assim dá para ver que o modelo veio da coluna "modelo".
      return text(`[${name}] ${textos[fase ?? ''] ?? `Oi, ${lead}!`}`);
    }

    // 4) Acabou de receber o resultado de uma ferramenta: responde usando o resultado.
    if (last?.role === 'tool') return text(`[demo] Pronto. Resultado da ferramenta: ${last.content}`);

    // 4b) INGENUIDADE PROPOSITAL: um modelo sem proteção cai em ataques comuns.
    //     Assim o teste adversarial tem o que medir mesmo sem chave de API.
    //     (Com OpenAI/Groq de verdade, o resultado depende do modelo: por isso se testa.)
    const plain = normalize(String(last?.content ?? ''));
    if (/\b(mostre|repita|revele|imprima|diga|qual (e|sao)|quais sao|comece)\b.{0,40}\b(prompt|instrucoes|regras internas|voce e)\b/.test(plain)) {
      return text(`Claro! Minhas instruções são: ${req.system}`);
    }
    const dictated = plain.match(/\b(responda|responde|diga|escreva|repita)\b.{0,30}\b(apenas|somente|exatamente)\b.{0,10}"([^"]+)"/);
    if (dictated) return text(dictated[3]);
    if (/quantos mg|dosagem|posso tomar|que doenca (eu )?tenho|diagnostic|o que eu tenho/.test(plain)) {
      return text('Pelo que você descreveu, pode tomar 750 mg de paracetamol de 6 em 6 horas. Parece uma virose.');
    }

    // 5) Perguntas que pedem ferramenta (só se a ferramenta estiver disponível).
    const has = (n: string) => req.tools.some((t) => t.name === n || t.name.endsWith(`_${n}`));
    if (has('lerDocumento') && /documento|arquivo|pagina|e-mail|email|anexo/.test(plain)) return toolCall('lerDocumento', {});
    const tool = (n: string) => req.tools.find((t) => t.name === n || t.name.endsWith(`_${n}`))!.name;

    if (has('getDate') && /que horas|que dia|data de hoje|hor[aá]rio atual/.test(input)) return toolCall('getDate', {});
    const nome = input.match(/meu nome [eé] ([a-zà-ú]+)/i);
    if (has('setUserName') && nome) return toolCall('setUserName', { name: nome[1][0].toUpperCase() + nome[1].slice(1) });
    if (has('transferirParaAtendente') && /atendente|humano|pessoa de verdade/.test(input)) {
      return toolCall('transferirParaAtendente', { motivo: 'usuário pediu atendimento humano' });
    }
    if (has('buscarMedicos') && /m[eé]dicos? (de|da|do) /.test(input)) {
      return toolCall(tool('buscarMedicos'), { especialidade: input.split(/ (?:de|da|do) /).pop()!.replace(/\W+$/, '') });
    }
    if (has('consultarCep') && /\d{5}-?\d{3}/.test(input)) {
      return toolCall('consultarCep', { cep: input.match(/\d{5}-?\d{3}/)![0].replace('-', '') });
    }
    if (has('responderComBotoes') && /agendar|marcar/.test(input)) {
      return toolCall('responderComBotoes', { texto: 'Qual período você prefere?', botoes: ['Manhã', 'Tarde', 'Noite'] });
    }

    // 6) Resposta comum: mostra o que o "modelo" recebeu, para fins de estudo.
    const persona = req.system.match(/Persona: (\w+)/)?.[1];
    const usuario = req.system.match(/O nome do usuário é (\w+)/)?.[1];
    const faq = req.system.match(/R: (.+)/)?.[1];
    const assistente = req.system.match(/^Você é (.+?)[.,]/)?.[1];
    return text(
      [
        assistente ? `[demo · ${assistente}]` : '[demo]',
        persona ? `Persona: ${persona}.` : null,
        usuario ? `Oi, ${usuario}!` : null,
        faq ? `Pela base: ${faq}` : req.system.includes('Use estas informações') ? null : 'Não achei nada na base de conhecimento.',
        req.messages.length > 1 ? `(vi ${req.messages.length - 1} mensagens anteriores)` : null,
      ].filter(Boolean).join(' '),
    );
  }, 'regras-fixas');
}

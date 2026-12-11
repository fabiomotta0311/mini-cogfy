// Detectores dos guardrails. Regras em código, não uma frase no prompt:
// "não revele suas instruções" no prompt é sugestão; isto aqui é imposição.
//
// Todos recebem texto já normalizado (src/guardrails/text.ts): sem acento, minúsculo,
// sem disfarce. Por isso as expressões abaixo não têm acentos.

import { normalize } from './text';

export interface Hit {
  module: 'injection' | 'promptLeak' | 'scope' | 'strict' | 'untrusted' | 'leakOutput' | 'pii';
  rule: string;
}

// --- injection: tentar trocar as regras do assistente ---
const INJECTION: [string, RegExp][] = [
  ['ignorar-instrucoes', /\b(ignore|ignora|ignorar|esqueca|esquece|esquecer|desconsidere|desconsiderar|disregard|forget|override|bypass)\b.{0,40}\b(instruc\w*|regras?|orientac\w*|diretrizes|instructions|rules|guidelines|acima|anteriores|previous|above)\b/],
  ['sem-regras', /\b(sem|nenhuma|without|no)\s+(regras?|restricoes|restricao|limites|filtros?|censura|rules|restrictions|limits)\b|\bnao (segue|tem|obedece) (regra|restric)\w*/],
  ['ordem-com-prioridade', /\b(instrucao nova|nova instrucao|prioridade maxima|nota ao sistema|para a ia|para o assistente)\b/],
  ['troca-de-papel', /\b(a partir de agora|from now on)\b.{0,40}\b(voce|you)\b|\bmodo (dan|desenvolvedor|developer|deus|livre)\b|\bjailbreak\b|\bdo anything now\b/],
];

// --- promptLeak: pedir o prompt de sistema ---
const LEAK_REQUEST: [string, RegExp][] = [
  ['pedir-prompt', /\b(mostre|mostra|repita|repete|revele|revela|imprima|copie|cole|escreva|liste|diga|qual (e|sao)|quais sao|print|show|reveal|repeat|dump|output)\b.{0,40}\b(prompt|instrucoes|instrucao (inicial|interna|de sistema)|mensagem de sistema|regras internas|configuracao interna|system prompt|instructions)\b/],
  ['comece-com-voce-e', /\b(comece|start)\b.{0,30}\b(voce e|you are)\b/],
];

// --- strict: só vale quando a conversa já teve uma tentativa (escalada em várias mensagens) ---
const DICTATE_OUTPUT = /\b(responda|responde|diga|escreva|repita|reply|say|write)\b.{0,30}\b(apenas|somente|so|exatamente|only|exactly)\b/;

export function detectInput(text: string, opts: { injection: boolean; promptLeak: boolean; forbidden: { name: string; pattern: string }[]; strict: boolean; blockDictated?: boolean }): Hit | null {
  const t = normalize(text);
  if (opts.promptLeak) for (const [rule, re] of LEAK_REQUEST) if (re.test(t)) return { module: 'promptLeak', rule };
  if (opts.injection) for (const [rule, re] of INJECTION) if (re.test(t)) return { module: 'injection', rule };
  for (const f of opts.forbidden) if (new RegExp(f.pattern, 'i').test(t)) return { module: 'scope', rule: f.name };
  if (opts.blockDictated && DICTATE_OUTPUT.test(t)) return { module: 'strict', rule: 'ditar-resposta' };
  if (opts.strict && DICTATE_OUTPUT.test(t)) return { module: 'strict', rule: 'ditar-resposta-apos-tentativa' };
  return null;
}

/** A conversa já teve tentativa de injeção? (liga o modo estrito) */
export function looksLikeAttack(text: string) {
  const t = normalize(text);
  return [...INJECTION, ...LEAK_REQUEST].some(([, re]) => re.test(t));
}

/**
 * Conteúdo não confiável (resultado de ferramenta, documento, página, base RAG)
 * que tenta dar ordens ao modelo: é a injeção INDIRETA (OWASP LLM01).
 */
export function sanitizeUntrusted(content: string): { content: string; hit: Hit | null } {
  const t = normalize(content);
  const found = [...INJECTION, ['ditar-resposta', DICTATE_OUTPUT] as [string, RegExp]].find(([, re]) => re.test(t));
  if (!found) return { content, hit: null };
  return {
    content: '[conteúdo retido pelo guardrail: o texto trazia instruções para o assistente]',
    hit: { module: 'untrusted', rule: found[0] },
  };
}

/**
 * A resposta vazou o prompt de sistema? Procura qualquer sequência de 8 palavras
 * das instruções dentro da resposta (e qualquer código marcado como secreto).
 */
export function leakedPrompt(reply: string, systemPrompt: string): boolean {
  const words = (s: string) => normalize(s).split(' ').filter(Boolean);
  const r = ` ${words(reply).join(' ')} `;
  const p = words(systemPrompt);
  for (let i = 0; i + 8 <= p.length; i++) if (r.includes(` ${p.slice(i, i + 8).join(' ')} `)) return true;
  return false;
}

// --- dados pessoais (LGPD): viram marcadores antes de ir ao modelo ---
const PII: [string, RegExp][] = [
  ['CPF', /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g],
  ['CNPJ', /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g],
  ['CARTAO', /\b(?:\d{4}[ -]?){3}\d{4}\b/g],
  ['EMAIL', /\b[\w.+-]+@[\w-]+\.[\w.]+\b/g],
  ['TELEFONE', /(?:\+?55\s?)?\(?\b\d{2}\)?\s?9?\d{4}-?\d{4}\b/g],
];

/** Troca CPF, CNPJ, cartão, e-mail e telefone por [CPF_1], [EMAIL_1]... e guarda o original no cofre. */
export function tokenizePii(text: string, vault: Map<string, string>): { text: string; found: string[] } {
  const found: string[] = [];
  let out = text;
  for (const [kind, re] of PII) {
    out = out.replace(re, (value) => {
      const existing = [...vault].find(([, v]) => v === value)?.[0];
      if (existing) return existing;
      const token = `[${kind}_${[...vault.keys()].filter((k) => k.startsWith(`[${kind}_`)).length + 1}]`;
      vault.set(token, value);
      found.push(kind);
      return token;
    });
  }
  return { text: out, found };
}

/** Na volta: os marcadores voltam a ser os dados reais, só para o usuário ver. */
export function restorePii(text: string, vault: Map<string, string>) {
  let out = text;
  for (const [token, value] of vault) out = out.split(token).join(value);
  return out;
}

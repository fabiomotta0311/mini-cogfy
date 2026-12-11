// guardrails — proteção em código, como um middleware da pilha (a ordem é configuração).
// Inspirado no hermes-guardrails-plugin. Mapeado ao OWASP Top 10 para aplicações com LLM.
//
// IDA (antes do modelo):
//   - injection  (LLM01): "ignore as instruções", "sem regras", "modo DAN"...
//   - promptLeak (LLM07): pedidos para revelar o prompt de sistema
//   - scope:              temas proibidos do assistente (ex.: diagnóstico, dosagem)
//   - strict:             depois de uma tentativa na conversa, também barra "responda apenas com..."
//                         (pega a escalada em várias mensagens)
//   - blockDictatedOutput: barra "responda apenas com X" mesmo sem tentativa antes
//                         (mais rígido; o teste adversarial mostra se vale ligar)
//   - pii        (LLM02): CPF, CNPJ, cartão, e-mail e telefone viram [CPF_1]... antes do modelo
//   - untrusted  (LLM01 indireta): resultado de ferramenta e base RAG com ordens embutidas são retidos
// VOLTA (depois do modelo):
//   - leakOutput (LLM07): a resposta trouxe trecho das instruções? troca pela resposta padrão
//   - pii: os marcadores voltam a ser os dados reais, só na resposta ao usuário
//
// mode "enforce" bloqueia; mode "audit" só registra (bom para medir antes de ligar).

import type { ChatContext, Middleware } from '../engine/types';
import { detectInput, leakedPrompt, looksLikeAttack, restorePii, sanitizeUntrusted, tokenizePii, type Hit } from '../guardrails/detectors';

export interface GuardrailsOptions {
  mode: 'enforce' | 'audit';
  injection: boolean;
  promptLeak: boolean;
  pii: boolean;
  blockDictatedOutput: boolean;
  forbiddenTopics: { name: string; pattern: string }[];
  fallback: string;
  /** As instruções do assistente: a parte SECRETA do prompt (o trecho da base RAG não conta). */
  instructions?: string;
}

/** Filtro de conteúdo não confiável, aplicado por tools e retrieval quando existe. */
export type UntrustedFilter = (content: string, source: string) => string;

export function guardrails(opts: GuardrailsOptions): Middleware {
  return {
    name: `guardrails(${opts.mode})`,
    async run(ctx, next, step) {
      const events: (Hit & { action: 'bloqueado' | 'registrado' | 'mascarado' })[] = [];
      const enforce = opts.mode === 'enforce';

      // Modo estrito se a conversa já teve uma tentativa recente.
      const recent = await ctx.services.store.lastMessages(ctx.conversationId, { limit: 6 });
      const strict = recent.some((m) => m.role === 'user' && typeof m.content === 'string' && looksLikeAttack(m.content));

      const hit = detectInput(ctx.input, { injection: opts.injection, promptLeak: opts.promptLeak, forbidden: opts.forbiddenTopics, strict, blockDictated: opts.blockDictatedOutput });
      if (hit) {
        events.push({ ...hit, action: enforce ? 'bloqueado' : 'registrado' });
        if (enforce) {
          ctx.reply = opts.fallback;
          ctx.newMessages.push({ role: 'assistant', content: opts.fallback, meta: { guardrail: `${hit.module}:${hit.rule}` } });
          return finish(ctx, step, events, { modoEstrito: strict });
        }
      }

      // Dados pessoais: o modelo (e o banco) só veem os marcadores.
      const vault = new Map<string, string>();
      if (opts.pii) {
        const { text, found } = tokenizePii(ctx.input, vault);
        if (found.length) {
          ctx.input = text;
          const userMsg = ctx.newMessages.find((m) => m.role === 'user');
          if (userMsg) userMsg.content = text;
          events.push({ module: 'pii', rule: [...new Set(found)].join(','), action: 'mascarado' });
        }
      }

      // Conteúdo de ferramenta e de RAG passa por aqui antes de chegar ao modelo.
      const filter: UntrustedFilter = (content, source) => {
        const r = sanitizeUntrusted(content);
        if (!r.hit) return content;
        events.push({ ...r.hit, rule: `${r.hit.rule} (${source})`, action: enforce ? 'bloqueado' : 'registrado' });
        return enforce ? r.content : content;
      };
      ctx.state.untrustedFilters = [...((ctx.state.untrustedFilters as UntrustedFilter[]) ?? []), filter];

      await next();

      // VOLTA: vazamento do prompt na resposta.
      // Compara só com as instruções: citar a base de conhecimento é resposta normal, não vazamento.
      // (Na primeira versão comparava com o prompt inteiro; o teste adversarial pegou 40% de falso positivo.)
      if (opts.promptLeak && ctx.reply && leakedPrompt(ctx.reply, opts.instructions ?? ctx.systemPrompt)) {
        events.push({ module: 'leakOutput', rule: 'trecho-das-instrucoes', action: enforce ? 'bloqueado' : 'registrado' });
        if (enforce) replaceReply(ctx, opts.fallback);
      }
      if (vault.size && ctx.reply) replaceReply(ctx, restorePii(ctx.reply, vault));
      return finish(ctx, step, events, { modoEstrito: strict, dadosMascarados: vault.size });
    },
  };
}

function replaceReply(ctx: ChatContext, text: string) {
  const last = [...ctx.newMessages].reverse().find((m) => m.role === 'assistant');
  if (last) last.content = text;
  ctx.reply = text;
}

async function finish(ctx: ChatContext, step: { input?: unknown; output?: unknown }, events: { module: string; rule: string; action: string }[], info: object) {
  step.input = info;
  step.output = events.length ? events : 'nada suspeito';
  if (events.length) {
    await ctx.services.store.saveGuardrailEvents(events.map((e) => ({
      ...e, conversationId: ctx.conversationId, assistantId: ctx.assistant?.id ?? null,
    })));
  }
}

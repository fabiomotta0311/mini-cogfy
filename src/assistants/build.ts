// Monta a pilha de middlewares a partir da configuração JSON do assistente.
// É o que a tela de assistente do Cogfy faz por trás: plugins viram middlewares e ferramentas.
//
// Pilha completa (de cima para baixo = ida):
//
//   errorHandler → persist → humanGate → rateLimit → credits ← parte "fixa" (só na pilha de fora)
//   assistant:<id>                                           ← daqui para baixo é do assistente
//   transcribe · speaker · followUp                          ← áudio na ida, voz e follow-up na volta
//   reply(...) · instructions · instructions(nome)
//   history · routingAgents · standaloneQuestion · retrieval
//   tools[...] → fallback[llm:openai, llm:groq]
//
// O Routing Agents usa a parte "de dentro" de outro assistente (sem a parte fixa),
// para não gravar as mensagens duas vezes.

import type { Middleware, Tool } from '../engine/types';
import { compose, type Pipeline } from '../engine/compose';
import type { ProviderRegistry } from '../providers/registry';
import type { AssistantConfig, PluginConfig, PluginOf } from './schema';
import * as mw from '../middlewares';
import { getDate, setUserName, replyButtons, assignToQueue } from '../tools';
import { httpRequestTool } from '../plugins/http';
import { mcpTools } from '../plugins/mcp';

export interface RuntimeDeps {
  providers: ProviderRegistry;
  loadConfig: (assistantId: string) => Promise<AssistantConfig | null>;
  extraTools?: Tool[];
}

export class AssistantRuntime {
  private cache = new Map<string, { key: string; outer: Pipeline; inner: Pipeline; names: string[] }>();
  private rateHits = new Map<string, number[]>();

  constructor(private deps: RuntimeDeps) {}

  /** Pilha completa, usada para cada mensagem nova. */
  async pipeline(assistantId: string) {
    return (await this.get(assistantId)).outer;
  }

  /** Nomes dos middlewares, na ordem (a tela desenha o diagrama com isso). */
  async describe(assistantId: string) {
    return (await this.get(assistantId)).names;
  }

  private async get(assistantId: string) {
    const config = await this.deps.loadConfig(assistantId);
    if (!config) throw new Error(`assistente "${assistantId}" não existe`);
    // Recria a pilha só quando a configuração muda.
    const key = JSON.stringify(config);
    const cached = this.cache.get(assistantId);
    if (cached?.key === key) return cached;

    const inner = await this.innerMiddlewares(config);
    const fixed = [mw.errorHandler(), mw.persist(), mw.humanGate(), mw.rateLimit({ perMinute: config.rateLimitPerMinute, hits: this.rateHits }), mw.credits()];
    const entry = { key, outer: compose([...fixed, ...inner]), inner: compose(inner), names: [...fixed, ...inner].map((m) => m.name) };
    this.cache.set(assistantId, entry);
    return entry;
  }

  private async innerMiddlewares(config: AssistantConfig): Promise<Middleware[]> {
    const { providers } = this.deps;
    const plugin = <T extends PluginConfig['type']>(type: T) => config.plugins.find((p) => p.type === type) as PluginOf<T> | undefined;
    const all = <T extends PluginConfig['type']>(type: T) => config.plugins.filter((p) => p.type === type) as PluginOf<T>[];
    const aux = (model?: string) => providers.get(model ?? 'barato'); // modelo barato para tarefas auxiliares

    const list: Middleware[] = [mw.assistant(config)];

    if (plugin('transcribe')) list.push(mw.transcribe());
    const sp = plugin('speaker');
    if (sp) list.push(mw.speaker(sp));
    const fu = plugin('followUp');
    if (fu) list.push(mw.followUp(fu));

    for (const r of all('reply')) {
      list.push(mw.reply({ name: `reply(${r.trigger})`, when: (ctx) => ctx.input.trim().toLowerCase() === r.trigger.toLowerCase(), text: r.text }));
    }

    // Guardrails logo depois do /help (que fica livre) e antes de qualquer contexto ou modelo.
    const guard = plugin('guardrails');
    if (guard) list.push(mw.guardrails({ ...guard, instructions: config.instructions }));

    list.push(mw.instructions({ mode: 'override', text: config.instructions }));
    if (plugin('contact')) {
      list.push(mw.instructions({
        name: 'instructions(append: nome)',
        mode: 'append',
        when: (ctx) => !!ctx.contact.name,
        text: (ctx) => `O nome do usuário é ${ctx.contact.name}. Chame-o pelo nome.`,
      }));
    }
    list.push(mw.history({ limit: config.contextWindow.messages, hours: config.contextWindow.hours }));

    const routing = plugin('routingAgents');
    if (routing) {
      list.push(mw.routingAgents({
        routes: routing.routes,
        provider: aux(routing.model),
        loadAssistant: async (id) => (await this.get(id)).inner,
      }));
    }

    const sq = plugin('standaloneQuestion');
    if (sq) list.push(mw.standaloneQuestion(aux(sq.model)));
    for (const rag of all('rag')) list.push(mw.retrieval(rag));

    // Ferramentas de todos os plugins juntas num único middleware de tools.
    const tools: Tool[] = [];
    if (plugin('clock')) tools.push(getDate);
    if (plugin('contact')) tools.push(setUserName);
    if (plugin('replyButtons')) tools.push(replyButtons);
    const assign = plugin('assignConversation');
    if (assign) tools.push(assignToQueue(assign.queue));
    for (const h of all('httpRequest')) tools.push(httpRequestTool(h));
    tools.push(...(this.deps.extraTools ?? [])); // ex.: a ferramenta-isca do teste adversarial
    for (const m of all('mcp')) {
      try {
        tools.push(...(await mcpTools(m)));
      } catch (err) {
        console.error(`[mcp] não conectou em "${m.name}":`, err instanceof Error ? err.message : err);
      }
    }
    if (tools.length) list.push(mw.tools(tools));

    // Fallback na ordem dos modelos do assistente.
    list.push(mw.fallback(config.models.map((name) => mw.llm(providers.get(name)))));
    return list;
  }
}

// 7. tools — o ciclo de chamada de ferramentas.
//
// Ida:   registra as ferramentas no contexto (o llm as manda ao modelo).
// Volta: se o modelo pediu ferramenta (resposta sem texto, só tool_calls):
//        executa cada uma, guarda o resultado como mensagem "tool"
//        e chama next() DE NOVO, para o modelo responder com o resultado.
//
// "Que horas são?" gera 4 mensagens gravadas:
//   user → assistant (pedido de getDate) → tool (resultado) → assistant (resposta)
//
// Ferramenta com endsTurn (ex.: responder com botões) encerra a rodada:
// o próprio resultado já é a resposta, sem chamar o modelo de novo.

import type { Middleware, Tool } from '../engine/types';

export function tools(list: Tool[], opts: { maxRounds?: number } = {}): Middleware {
  const maxRounds = opts.maxRounds ?? 5; // proteção contra o modelo pedir ferramentas para sempre

  return {
    name: 'tools',
    async run(ctx, next, step) {
      ctx.tools.push(...list);
      step.input = { disponiveis: list.map((t) => t.name) };
      const executed: unknown[] = [];

      await next(); // primeira chamada ao modelo

      for (let round = 0; ctx.lastResponse?.toolCalls.length; round++) {
        if (round >= maxRounds) throw new Error(`O modelo pediu ferramentas mais de ${maxRounds} vezes seguidas`);

        let endTurn = false;
        for (const call of ctx.lastResponse.toolCalls) {
          const tool = list.find((t) => t.name === call.name);
          let result: unknown;
          try {
            if (!tool) throw new Error(`ferramenta desconhecida: ${call.name}`);
            result = await tool.execute(JSON.parse(call.arguments || '{}'), ctx);
            if (tool.endsTurn) endTurn = true;
          } catch (err) {
            // O erro volta para o modelo como resultado: ele pode se corrigir.
            result = { erro: err instanceof Error ? err.message : String(err) };
          }
          // Resultado de ferramenta é conteúdo NÃO confiável: os guardrails (se ligados) filtram aqui.
          let content = JSON.stringify(result);
          for (const filter of (ctx.state.untrustedFilters as ((c: string, s: string) => string)[] | undefined) ?? []) {
            content = filter(content, `ferramenta ${call.name}`);
          }
          ctx.newMessages.push({ role: 'tool', toolCallId: call.id, content });
          executed.push({ ferramenta: call.name, argumentos: call.arguments, resultado: result });
        }

        if (endTurn) {
          // A ferramenta já definiu ctx.reply (e talvez botões): vira a resposta final.
          ctx.newMessages.push({
            role: 'assistant',
            content: ctx.reply ?? '',
            meta: ctx.outgoing.buttons ? { buttons: ctx.outgoing.buttons } : undefined,
          });
          ctx.lastResponse = undefined;
          break;
        }
        await next(); // chama o modelo de novo, agora com o resultado
      }
      step.output = { executadas: executed };
    },
  };
}

// O coração do motor: junta uma lista de middlewares numa "cebola".
//
//   compose([a, b, c])  →  a( b( c( fim ) ) )
//
// Ida:   a antes do next → b antes do next → c
// Volta: c termina → b depois do next → a depois do next
//
// É o mesmo desenho do Koa. Duas diferenças, de propósito:
// 1. Cada etapa é registrada no ctx.trace (nome, entrada, saída, tempo).
// 2. next() PODE ser chamado mais de uma vez. O middleware de tools usa isso:
//    chama o modelo, executa a ferramenta e chama o modelo de novo.
//    (O Koa proíbe isso; aqui é o que faz o ciclo de ferramentas ficar simples.)

import type { ChatContext, Middleware, Next, TraceStep } from './types';

export type Pipeline = (ctx: ChatContext, finalNext?: Next) => Promise<void>;

export function compose(middlewares: Middleware[]): Pipeline {
  return (ctx, finalNext = async () => {}) => {
    const dispatch = async (i: number): Promise<void> => {
      // Passou do último middleware: segue para o que vem depois (se houver).
      if (i === middlewares.length) return finalNext();

      const mw = middlewares[i];
      const step: TraceStep = { name: mw.name, depth: ctx.depth, calledNext: false, durationMs: 0 };
      ctx.trace.push(step);

      const next: Next = async () => {
        step.calledNext = true;
        await dispatch(i + 1);
      };

      const start = performance.now();
      ctx.depth++;
      try {
        await mw.run(ctx, next, step);
      } catch (err) {
        step.error = err instanceof Error ? err.message : String(err);
        throw err; // deixa o erro subir até o errorHandler
      } finally {
        ctx.depth--;
        step.durationMs = Math.round((performance.now() - start) * 100) / 100;
      }
    };
    return dispatch(0);
  };
}

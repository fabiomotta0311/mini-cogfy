// Peças reaproveitadas: lista de mensagens, trace da pilha e selos.
import { useState } from 'react';
import type { Message, TraceStep } from './api';

export function Badge({ children, color = 'slate' }: { children: React.ReactNode; color?: string }) {
  const colors: Record<string, string> = {
    slate: 'bg-slate-100 text-slate-700',
    green: 'bg-emerald-100 text-emerald-800',
    amber: 'bg-amber-100 text-amber-800',
    blue: 'bg-sky-100 text-sky-800',
    red: 'bg-rose-100 text-rose-800',
    indigo: 'bg-indigo-100 text-indigo-800',
  };
  return <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${colors[color]}`}>{children}</span>;
}

export const statusColor = (s: string) => (s === 'bot' ? 'green' : s === 'queued' ? 'amber' : 'blue');
export const statusLabel = (s: string) => (s === 'bot' ? 'bot respondendo' : s === 'queued' ? 'na fila' : 'com atendente');

/** Mensagens no estilo WhatsApp, mostrando também pedidos e resultados de ferramenta. */
export function MessageList(props: {
  messages: Message[];
  audios?: Record<string, { base64: string; mimeType: string }>; // áudio da resposta, pelo id da msg do usuário
  selectedId?: string;
  onSelectUser?: (id: string) => void;
  onButton?: (title: string) => void;
}) {
  const { messages, audios = {}, selectedId, onSelectUser, onButton } = props;
  let lastUserId = '';
  return (
    <div className="flex flex-col gap-2">
      {messages.map((m) => {
        const msg = m.message;
        if (msg.role === 'user') {
          lastUserId = m.id;
          return (
            <div key={m.id} className="flex justify-end">
              <button
                onClick={() => onSelectUser?.(m.id)}
                className={`max-w-[80%] text-left rounded-2xl rounded-br-sm px-3 py-2 text-sm shadow-sm bg-emerald-100 hover:ring-2 ring-indigo-300 ${selectedId === m.id ? 'ring-2 ring-indigo-500' : ''}`}
                title="Ver o trace desta mensagem"
              >
                {msg.meta?.audio && <div className="text-[11px] text-emerald-700 mb-0.5">áudio transcrito</div>}
                {msg.content}
              </button>
            </div>
          );
        }
        if (msg.role === 'tool') {
          return (
            <div key={m.id} className="mx-auto max-w-[85%] rounded-md bg-amber-50 border border-amber-200 px-2 py-1 text-[11px] font-mono text-amber-900">
              resultado da ferramenta: {msg.content}
            </div>
          );
        }
        if (msg.toolCalls?.length) {
          return (
            <div key={m.id} className="mx-auto max-w-[85%] rounded-md bg-amber-50 border border-amber-200 px-2 py-1 text-[11px] font-mono text-amber-900">
              {msg.toolCalls.map((t) => `pedido de ferramenta: ${t.name}(${t.arguments})`).join(' · ')}
            </div>
          );
        }
        const human = msg.meta?.author === 'human';
        const audio = audios[lastUserId];
        return (
          <div key={m.id} className="flex justify-start">
            <div className={`max-w-[80%] rounded-2xl rounded-bl-sm px-3 py-2 text-sm shadow-sm ${human ? 'bg-sky-100' : 'bg-white'}`}>
              {human && <div className="text-[11px] font-medium text-sky-700 mb-0.5">Atendente</div>}
              {msg.meta?.followUp && <div className="text-[11px] font-medium text-violet-700 mb-0.5">Follow-up automático{msg.meta.template ? ' (template)' : ''}</div>}
              {msg.meta?.guardrail && <div className="text-[11px] font-medium text-rose-700 mb-0.5">🛡️ barrado pelo guardrail ({msg.meta.guardrail})</div>}
              <div className="whitespace-pre-wrap">{msg.content}</div>
              {msg.meta?.buttons && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {msg.meta.buttons.map((b) => (
                    <button key={b} onClick={() => onButton?.(b)} className="rounded-full border border-indigo-300 px-3 py-1 text-xs text-indigo-700 hover:bg-indigo-50">
                      {b}
                    </button>
                  ))}
                </div>
              )}
              {audio && <audio className="mt-2 h-8" controls src={`data:${audio.mimeType};base64,${audio.base64}`} />}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** O trace da "inspeção": uma linha por middleware, recuada pela profundidade na cebola. */
export function TraceView({ steps }: { steps: TraceStep[] }) {
  const [open, setOpen] = useState<number | null>(null);
  const total = Math.max(...steps.map((s) => s.durationMs), 1);
  const kind = (n: string) =>
    n.startsWith('llm:') ? 'bg-emerald-500' : n.startsWith('assistant:') ? 'bg-violet-500' : n === 'tools' ? 'bg-amber-500'
      : ['errorHandler', 'persist', 'humanGate', 'rateLimit'].includes(n) ? 'bg-slate-400' : 'bg-indigo-500';

  return (
    <div className="flex flex-col gap-1">
      {steps.map((s, i) => (
        <div key={i} style={{ marginLeft: s.depth * 8 }}>
          <button
            onClick={() => setOpen(open === i ? null : i)}
            className={`w-full text-left rounded-md border px-2 py-1 bg-white hover:bg-slate-50 ${s.error ? 'border-rose-300' : !s.calledNext ? 'border-amber-300' : 'border-slate-200'}`}
          >
            <div className="flex items-center gap-2 text-xs">
              <span className={`h-2 w-2 rounded-full ${kind(s.name)}`} />
              <span className="font-mono font-medium">{s.name}</span>
              {!s.calledNext && !s.error && <Badge color="amber">parou aqui</Badge>}
              {s.error && <Badge color="red">erro</Badge>}
              <span className="ml-auto text-slate-500 tabular-nums">{s.durationMs} ms</span>
            </div>
            <div className="mt-1 h-1 rounded bg-slate-100">
              <div className={`h-1 rounded ${kind(s.name)}`} style={{ width: `${Math.max(2, (s.durationMs / total) * 100)}%` }} />
            </div>
          </button>
          {open === i && (
            <div className="mt-1 mb-2 rounded-md bg-slate-900 text-slate-100 p-2 text-[11px] font-mono">
              {s.error && <div className="text-rose-300 mb-1">erro: {s.error}</div>}
              {s.input !== undefined && (<><div className="text-slate-400">entrada</div><pre>{JSON.stringify(s.input, null, 2)}</pre></>)}
              {s.output !== undefined && (<><div className="text-slate-400 mt-1">saída</div><pre>{JSON.stringify(s.output, null, 2)}</pre></>)}
              {s.input === undefined && s.output === undefined && !s.error && <div className="text-slate-400">sem detalhes</div>}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

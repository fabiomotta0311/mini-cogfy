// Atendimento humano ("Service Queues"): conversas transferidas pelo plugin Assign Conversation.
// O atendente assume, responde e devolve ao bot. Tudo em tempo real pelo Socket.IO.
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, socket, type Conversation, type Message } from '../api';
import { Badge, MessageList, statusColor, statusLabel } from '../components';

export function InboxPage() {
  const qc = useQueryClient();
  const [selected, setSelected] = useState<string | null>(null);
  const [text, setText] = useState('');

  const list = useQuery({ queryKey: ['inbox'], queryFn: () => api.get<Conversation[]>('/conversations') });
  const messages = useQuery({
    queryKey: ['messages', selected],
    queryFn: () => api.get<Message[]>(`/conversations/${selected}/messages`),
    enabled: !!selected,
  });

  useEffect(() => {
    socket.emit('joinAgents');
    const refresh = () => {
      qc.invalidateQueries({ queryKey: ['inbox'] });
      qc.invalidateQueries({ queryKey: ['messages'] });
    };
    socket.on('conversationUpdated', refresh);
    socket.on('message', refresh);
    return () => { socket.off('conversationUpdated', refresh); socket.off('message', refresh); };
  }, [qc]);

  const waiting = (list.data ?? []).filter((c) => c.status !== 'bot');
  const others = (list.data ?? []).filter((c) => c.status === 'bot').slice(0, 15);
  const conv = list.data?.find((c) => c.conversationId === selected);

  const act = async (path: string, body?: unknown) => {
    await api.post(`/conversations/${selected}/${path}`, body);
    qc.invalidateQueries({ queryKey: ['inbox'] });
  };

  const Item = ({ c }: { c: Conversation }) => (
    <button onClick={() => setSelected(c.conversationId)} className={`mb-1 w-full rounded-md px-3 py-2 text-left ${selected === c.conversationId ? 'bg-indigo-50' : 'hover:bg-slate-50'}`}>
      <div className="flex items-center gap-2 text-sm">
        <span className="font-medium">{c.contact.name ?? c.contact.phone ?? 'Visitante'}</span>
        <Badge color={statusColor(c.status)}>{statusLabel(c.status)}</Badge>
      </div>
      <div className="text-[11px] text-slate-500">{c.queue ? `fila: ${c.queue} · ` : ''}assistente: {c.assistantId}</div>
    </button>
  );

  return (
    <div className="grid h-full grid-cols-[300px_minmax(0,1fr)]">
      <aside className="border-r border-slate-200 bg-white p-3 overflow-y-auto">
        <div className="mb-2 text-xs font-semibold uppercase text-slate-500">Aguardando atendente ({waiting.length})</div>
        {waiting.length === 0 && <p className="mb-4 text-xs text-slate-500">Ninguém na fila. No chat, mande "quero falar com um atendente".</p>}
        {waiting.map((c) => <Item key={c.conversationId} c={c} />)}
        <div className="mt-4 mb-2 text-xs font-semibold uppercase text-slate-500">Com o bot</div>
        {others.map((c) => <Item key={c.conversationId} c={c} />)}
      </aside>

      <section className="flex flex-col min-h-0">
        {!conv ? (
          <p className="p-6 text-sm text-slate-500">Escolha uma conversa.</p>
        ) : (
          <>
            <header className="flex items-center gap-2 border-b border-slate-200 bg-white px-4 py-3">
              <span className="font-medium">{conv.contact.name ?? 'Visitante'}</span>
              <Badge color={statusColor(conv.status)}>{statusLabel(conv.status)}</Badge>
              <div className="ml-auto flex gap-2">
                {conv.status !== 'human' && <button onClick={() => act('take')} className="rounded-md bg-sky-600 px-3 py-1 text-sm text-white">Assumir</button>}
                {conv.status !== 'bot' && <button onClick={() => act('release')} className="rounded-md border border-slate-300 px-3 py-1 text-sm">Devolver ao bot</button>}
              </div>
            </header>
            <div className="flex-1 overflow-y-auto bg-[#efeae2] p-4">
              <MessageList messages={messages.data ?? []} />
            </div>
            <form
              onSubmit={async (e) => { e.preventDefault(); if (!text.trim()) return; await act('agent-messages', { text }); setText(''); }}
              className="flex gap-2 border-t border-slate-200 bg-white p-3"
            >
              <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Responder como atendente…" className="flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm" />
              <button className="rounded-md bg-sky-600 px-4 py-2 text-sm text-white">Enviar</button>
            </form>
          </>
        )}
      </section>
    </div>
  );
}

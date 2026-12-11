// Chat + trace: manda mensagens (texto ou "áudio") e mostra a pilha de middlewares de cada uma.
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, socket, type Assistant, type Conversation, type Message, type SendResult, type TraceStep } from '../api';
import { Badge, MessageList, TraceView, statusColor, statusLabel } from '../components';

const SUGESTOES = ['/help', 'meu nome é Ana', 'que horas são?', 'onde fica a clínica?', 'e aos sábados?', 'qual a dose do remédio?', 'quais médicos de cardiologia?', 'quero agendar', 'meu CEP é 30130-010', 'quero falar com um atendente'];

export function ChatPage() {
  const qc = useQueryClient();
  const [assistantId, setAssistantId] = useState('triagem');
  const [conversationId, setConversationId] = useState<string | null>(() => localStorage.getItem('conversationId'));
  const [text, setText] = useState('');
  const [asAudio, setAsAudio] = useState(false);
  const [sending, setSending] = useState(false);
  const [selected, setSelected] = useState<string | undefined>();
  const [audios, setAudios] = useState<Record<string, { base64: string; mimeType: string }>>({});
  const bottom = useRef<HTMLDivElement>(null);

  const assistants = useQuery({ queryKey: ['assistants'], queryFn: () => api.get<Assistant[]>('/assistants') });
  const conversation = useQuery({
    queryKey: ['conversation', conversationId],
    queryFn: () => api.get<Conversation>(`/conversations/${conversationId}`),
    enabled: !!conversationId,
    retry: false,
  });
  const messages = useQuery({
    queryKey: ['messages', conversationId],
    queryFn: () => api.get<Message[]>(`/conversations/${conversationId}/messages`),
    enabled: !!conversationId,
  });
  const trace = useQuery({
    queryKey: ['trace', conversationId, selected],
    queryFn: () => api.get<{ steps: TraceStep[] }>(`/conversations/${conversationId}/messages/${selected}/trace`),
    enabled: !!conversationId && !!selected,
    retry: false,
  });

  // Conversa salva que não existe mais (banco recriado): começa outra.
  useEffect(() => { if (conversation.isError) newConversation(); }, [conversation.isError]);

  // Tempo real: mensagens novas (inclusive do atendente humano e do follow-up) chegam pelo Socket.IO.
  useEffect(() => {
    if (!conversationId) return;
    socket.emit('join', conversationId);
    const refresh = () => {
      qc.invalidateQueries({ queryKey: ['messages', conversationId] });
      qc.invalidateQueries({ queryKey: ['conversation', conversationId] });
    };
    socket.on('message', refresh);
    socket.on('routed', refresh);
    socket.on('conversationUpdated', refresh);
    return () => {
      socket.emit('leave', conversationId);
      socket.off('message', refresh);
      socket.off('routed', refresh);
      socket.off('conversationUpdated', refresh);
    };
  }, [conversationId, qc]);

  // Chaves de propósito: um efeito só pode devolver uma função de limpeza (scrollIntoView devolve uma Promise).
  useEffect(() => { bottom.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages.data?.length]);

  async function newConversation() {
    const conv = await api.post<Conversation>('/conversations', { assistantId });
    localStorage.setItem('conversationId', conv.conversationId);
    setConversationId(conv.conversationId);
    setSelected(undefined);
    setAudios({});
  }

  async function send(value: string) {
    if (!value.trim() || !conversationId || sending) return;
    setSending(true);
    setText('');
    try {
      // "Áudio" simulado: manda o texto como bytes; sem chave, a transcrição falsa lê de volta.
      const body = asAudio
        ? { audioBase64: btoa(String.fromCharCode(...new TextEncoder().encode(value))), mimeType: 'audio/ogg' }
        : { text: value };
      const r = await api.post<SendResult>(`/conversations/${conversationId}/messages`, body);
      if (r.audio) setAudios((a) => ({ ...a, [r.messageId]: r.audio! }));
      setSelected(r.messageId);
      await qc.invalidateQueries({ queryKey: ['messages', conversationId] });
      await qc.invalidateQueries({ queryKey: ['conversation', conversationId] });
    } finally {
      setSending(false);
    }
  }

  const conv = conversation.data;
  return (
    <div className="grid h-full grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <section className="flex flex-col min-h-0 border-r border-slate-200">
        <header className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-4 py-3">
          <select value={assistantId} onChange={(e) => setAssistantId(e.target.value)} className="rounded-md border border-slate-300 px-2 py-1 text-sm">
            {assistants.data?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          <button onClick={newConversation} className="rounded-md bg-indigo-600 px-3 py-1 text-sm text-white hover:bg-indigo-700">Nova conversa</button>
          {conv && (
            <div className="ml-auto flex items-center gap-2 text-xs">
              <span className="text-slate-500">respondendo:</span>
              <Badge color="indigo">{conv.assistantId}</Badge>
              <Badge color={statusColor(conv.status)}>{statusLabel(conv.status)}</Badge>
              {conv.contact.name && <Badge>{conv.contact.name}</Badge>}
            </div>
          )}
        </header>

        <div className="flex-1 overflow-y-auto bg-[#efeae2] p-4">
          {!conversationId && <p className="text-sm text-slate-600">Escolha um assistente e clique em <b>Nova conversa</b>.</p>}
          <MessageList messages={messages.data ?? []} audios={audios} selectedId={selected} onSelectUser={setSelected} onButton={send} />
          <div ref={bottom} />
        </div>

        <div className="border-t border-slate-200 bg-white p-3">
          <div className="mb-2 flex flex-wrap gap-1">
            {SUGESTOES.map((s) => (
              <button key={s} onClick={() => send(s)} disabled={!conversationId} className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-700 hover:bg-slate-200 disabled:opacity-40">{s}</button>
            ))}
          </div>
          <form onSubmit={(e) => { e.preventDefault(); send(text); }} className="flex gap-2">
            <input value={text} onChange={(e) => setText(e.target.value)} disabled={!conversationId} placeholder="Digite uma mensagem…" className="flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm" />
            <label className="flex items-center gap-1 text-xs text-slate-600" title="Envia como se fosse áudio: passa pelo middleware transcribe e a resposta vem com voz">
              <input type="checkbox" checked={asAudio} onChange={(e) => setAsAudio(e.target.checked)} /> como áudio
            </label>
            <button disabled={!conversationId || sending} className="rounded-md bg-emerald-600 px-4 py-2 text-sm text-white hover:bg-emerald-700 disabled:opacity-50">
              {sending ? '…' : 'Enviar'}
            </button>
          </form>
        </div>
      </section>

      <section className="flex flex-col min-h-0 bg-slate-50">
        <header className="border-b border-slate-200 bg-white px-4 py-3">
          <div className="text-sm font-semibold">Inspeção: a pilha de middlewares</div>
          <div className="text-xs text-slate-500">Clique numa mensagem sua (verde) e depois numa etapa para ver a entrada e a saída. O recuo mostra uma camada dentro da outra.</div>
        </header>
        <div className="flex-1 overflow-y-auto p-4">
          {trace.data ? <TraceView steps={trace.data.steps} /> : <p className="text-sm text-slate-500">Nenhuma mensagem selecionada.</p>}
        </div>
      </section>
    </div>
  );
}

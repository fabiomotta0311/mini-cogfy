// Assistentes: a pilha de cada um desenhada com React Flow (o editor de workflows do Cogfy usa
// a mesma biblioteca) e a configuração em JSON, validada pelo Zod no servidor ao salvar.
import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ReactFlow, Background, Controls, MarkerType, type Node, type Edge } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { api, type Assistant } from '../api';
import { Badge } from '../components';

const color = (n: string) =>
  n.startsWith('assistant:') ? '#8b5cf6' : n === 'fallback' ? '#10b981' : n === 'tools' ? '#f59e0b'
    : ['errorHandler', 'persist', 'humanGate', 'rateLimit'].includes(n) ? '#94a3b8' : '#6366f1';

export function AssistantsPage() {
  const qc = useQueryClient();
  const [id, setId] = useState('triagem');
  const [json, setJson] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);

  const list = useQuery({ queryKey: ['assistants'], queryFn: () => api.get<Assistant[]>('/assistants') });
  const detail = useQuery({ queryKey: ['assistant', id], queryFn: () => api.get<{ config: Assistant; pipeline: string[] }>(`/assistants/${id}`) });

  useEffect(() => {
    if (detail.data) setJson(JSON.stringify(detail.data.config, null, 2));
    setErrors([]);
  }, [detail.data]);

  // Uma caixa por middleware, de cima para baixo (ida), com a seta de volta pela lateral.
  const { nodes, edges } = useMemo(() => {
    const names = detail.data?.pipeline ?? [];
    const nodes: Node[] = names.map((n, i) => ({
      id: String(i),
      position: { x: 0, y: i * 62 },
      data: { label: n },
      style: { width: 230, borderRadius: 10, border: `2px solid ${color(n)}`, fontSize: 12, fontFamily: 'monospace', padding: 6 },
    }));
    const edges: Edge[] = names.slice(1).map((_, i) => ({
      id: `e${i}`, source: String(i), target: String(i + 1), label: i === 0 ? 'next()' : undefined,
      markerEnd: { type: MarkerType.ArrowClosed },
    }));
    return { nodes, edges };
  }, [detail.data]);

  async function save() {
    setSaved(false);
    try {
      await api.put(`/assistants/${id}`, JSON.parse(json));
      setErrors([]);
      setSaved(true);
      qc.invalidateQueries({ queryKey: ['assistant', id] });
      qc.invalidateQueries({ queryKey: ['assistants'] });
    } catch (err: any) {
      setErrors(err.details?.issues?.map((i: any) => `${i.path.join('.')}: ${i.message}`) ?? [err.message]);
    }
  }

  return (
    <div className="grid h-full grid-cols-[220px_300px_minmax(0,1fr)]">
      <aside className="border-r border-slate-200 bg-white p-3 overflow-y-auto">
        <div className="mb-2 text-xs font-semibold uppercase text-slate-500">Assistentes</div>
        {list.data?.map((a) => (
          <button key={a.id} onClick={() => setId(a.id)} className={`mb-1 w-full rounded-md px-3 py-2 text-left text-sm ${a.id === id ? 'bg-indigo-50 text-indigo-800' : 'hover:bg-slate-50'}`}>
            <div className="font-medium">{a.name}</div>
            <div className="text-[11px] text-slate-500">{a.plugins.length} plugins · {a.models.join(' → ')}</div>
          </button>
        ))}
        <p className="mt-4 text-[11px] text-slate-500">A triagem usa <b>Routing Agents</b> para encaminhar ao médico ou à farmácia.</p>
      </aside>

      <section className="border-r border-slate-200 flex flex-col min-h-0">
        <div className="border-b border-slate-200 bg-white px-3 py-2 text-sm font-semibold">Pilha montada (ida ↓, volta ↑)</div>
        {/* React Flow 13: a classe "light" no pai fixa o tema claro (sem ela, segue o tema do sistema) */}
        <div className="flex-1 light">
          <ReactFlow nodes={nodes} edges={edges} fitView nodesConnectable={false} proOptions={{ hideAttribution: true }}>
            <Background />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
      </section>

      <section className="flex flex-col min-h-0">
        <div className="flex items-center gap-2 border-b border-slate-200 bg-white px-3 py-2">
          <span className="text-sm font-semibold">Configuração (JSON)</span>
          {detail.data?.config.plugins.map((p, i) => <Badge key={i} color="indigo">{p.type}</Badge>)}
          <button onClick={save} className="ml-auto rounded-md bg-indigo-600 px-3 py-1 text-sm text-white hover:bg-indigo-700">Salvar</button>
        </div>
        {errors.length > 0 && (
          <div className="border-b border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            <b>O Zod recusou:</b>
            <ul className="list-disc pl-5">{errors.map((e) => <li key={e}>{e}</li>)}</ul>
          </div>
        )}
        {saved && <div className="border-b border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">Salvo. A pilha foi remontada (veja o diagrama).</div>}
        <textarea value={json} onChange={(e) => setJson(e.target.value)} spellCheck={false} className="flex-1 resize-none bg-slate-900 p-3 font-mono text-xs text-slate-100 outline-none" />
        <div className="bg-white px-3 py-2 text-[11px] text-slate-500 border-t border-slate-200">
          Experimente: troque <code>"models"</code> para <code>["quebrado", "groq"]</code> e veja o fallback no trace; troque o <code>engine</code> do rag para <code>"typesense"</code>; remova o plugin <code>contact</code>.
        </div>
      </section>
    </div>
  );
}

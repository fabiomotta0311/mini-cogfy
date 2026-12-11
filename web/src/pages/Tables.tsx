// Cogfy Tables: planilha em que cada coluna pode ser calculada (inclusive por IA).
// Duplo clique numa célula calculada corrige à mão (humano no meio): ela fica travada
// e as colunas que dependem dela são recalculadas com o valor corrigido.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { Badge } from '../components';

interface Column { name: string; type: string; operation?: { type: string; [k: string]: unknown }; condition?: { column: string; op: string; value?: string } }
interface Rec { id: number; data: Record<string, unknown>; manual: string[]; cells: Record<string, { status: string; ms?: number; error?: string }> }

const CELL: Record<string, string> = {
  input: 'bg-white',
  computed: 'bg-indigo-50/60',
  manual: 'bg-amber-50',
  skipped: 'bg-slate-100 text-slate-400',
  error: 'bg-rose-50 text-rose-700',
};

const show = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

export function TablesPage() {
  const qc = useQueryClient();
  const [name] = useState('leads');
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ['collection', name], queryFn: () => api.get<{ collection: { columns: Column[] }; records: Rec[] }>(`/collections/${name}`) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['collection', name] });

  const columns = q.data?.collection.columns ?? [];
  const inputs = columns.filter((c) => !c.operation);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post(`/collections/${name}/records`, { data: draft });
      setDraft({});
      refresh();
    } finally {
      setBusy(false);
    }
  }

  async function edit(rec: Rec, col: Column) {
    const value = prompt(`Novo valor para "${col.name}"${col.operation ? ' (vira correção manual)' : ''}:`, show(rec.data[col.name]));
    if (value === null) return;
    await api.patch(`/collections/${name}/records/${rec.id}`, { data: { [col.name]: value } });
    refresh();
  }

  async function unlock(rec: Rec, col: string) {
    await api.patch(`/collections/${name}/records/${rec.id}`, { unlock: [col] });
    refresh();
  }

  return (
    <div className="h-full overflow-auto p-6">
      <h1 className="text-lg font-semibold">Coleção: {name}</h1>
      <p className="mb-4 text-xs text-slate-500">
        Colunas com operação são calculadas em ordem de dependência. <b>fase</b> é classificada por IA; <b>modelo</b> sai da fase;
        <b> resposta</b> usa o modelo que está na coluna <b>modelo</b> (tudo é variável); <b>alerta</b> só existe se fase = negociacao.
        Dê duplo clique numa célula para editar.
      </p>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="text-sm">
          <thead>
            <tr className="bg-slate-50 text-left align-top">
              {columns.map((c) => (
                <th key={c.name} className="min-w-[140px] border-b border-slate-200 p-2" title={c.operation ? JSON.stringify(c.operation, null, 2) : 'coluna de entrada'}>
                  <div className="font-mono text-xs">{c.name}</div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    <Badge color={c.operation ? (['prompt', 'classify'].includes(c.operation.type) ? 'indigo' : 'blue') : 'slate'}>{c.operation?.type ?? 'entrada'}</Badge>
                    {c.condition && <Badge color="amber">se {c.condition.column} = {c.condition.value}</Badge>}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(q.data?.records ?? []).map((r) => (
              <tr key={r.id} className="align-top">
                {columns.map((c) => {
                  const cell = r.cells[c.name] ?? { status: 'input' };
                  return (
                    <td key={c.name} onDoubleClick={() => edit(r, c)} className={`max-w-[280px] border-b border-r border-slate-100 p-2 text-xs ${CELL[cell.status] ?? ''}`} title={cell.error ?? `${cell.status}${cell.ms !== undefined ? ` · ${cell.ms} ms` : ''}`}>
                      <div className="line-clamp-4">{cell.status === 'error' ? `erro: ${cell.error}` : show(r.data[c.name])}</div>
                      {cell.status === 'manual' && (
                        <button onClick={() => unlock(r, c.name)} className="mt-1 text-[10px] text-amber-700 underline">corrigido à mão · destravar</button>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-2 flex gap-3 text-[11px] text-slate-500">
        <span><span className="inline-block h-2 w-2 bg-indigo-200" /> calculada</span>
        <span><span className="inline-block h-2 w-2 bg-amber-200" /> corrigida à mão</span>
        <span><span className="inline-block h-2 w-2 bg-slate-300" /> condição falsa</span>
        <span><span className="inline-block h-2 w-2 bg-rose-200" /> erro</span>
      </div>

      <form onSubmit={add} className="mt-6 flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white p-4">
        <div className="w-full text-sm font-semibold">Novo lead</div>
        {inputs.map((c) => (
          <label key={c.name} className="flex flex-col text-xs text-slate-600">
            {c.name}
            <input value={draft[c.name] ?? ''} onChange={(e) => setDraft({ ...draft, [c.name]: e.target.value })} className="mt-1 w-56 rounded-md border border-slate-300 px-2 py-1 text-sm" />
          </label>
        ))}
        <button disabled={busy} className="rounded-md bg-indigo-600 px-4 py-1.5 text-sm text-white disabled:opacity-50">{busy ? 'calculando…' : 'Adicionar e calcular'}</button>
      </form>
    </div>
  );
}

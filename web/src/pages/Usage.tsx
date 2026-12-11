// Custo por provedor ou por CONEXÃO, por hora ou dia (no Cogfy: "custo por chave de API") e a fila de jobs.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../api';
import { Badge } from '../components';

interface UsageRow { bucket: string; provider: string; model: string; connection: string; calls: number; credits: number; inputTokens: number; outputTokens: number; costUsd: number }
interface Job { id: number; type: string; status: string; attempts: number; maxAttempts: number; runAt: string; lastError: string | null }

const PALETTE = ['#6366f1', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#0ea5e9'];

export function UsagePage() {
  const [granularity, setGranularity] = useState<'hour' | 'day'>('hour');
  const [groupBy, setGroupBy] = useState<'connection' | 'provider'>('connection');
  const usage = useQuery({ queryKey: ['usage', granularity], queryFn: () => api.get<UsageRow[]>(`/usage?granularity=${granularity}`), refetchInterval: 5000 });
  const jobs = useQuery({ queryKey: ['jobs'], queryFn: () => api.get<Job[]>('/jobs'), refetchInterval: 3000 });

  // Uma barra por período, empilhando os tokens de cada conexão (ou provedor).
  const rows = usage.data ?? [];
  const keyOf = (r: UsageRow) => r[groupBy];
  const providers = [...new Set(rows.map(keyOf))];
  const buckets = [...new Set(rows.map((r) => r.bucket))].sort();
  const chart = buckets.map((b) => {
    const label = new Date(b).toLocaleString('pt-BR', granularity === 'hour' ? { day: '2-digit', hour: '2-digit', minute: '2-digit' } : { day: '2-digit', month: '2-digit' });
    const point: Record<string, string | number> = { label };
    for (const p of providers) point[p] = rows.filter((r) => r.bucket === b && keyOf(r) === p).reduce((s, r) => s + r.inputTokens + r.outputTokens, 0);
    return point;
  });
  const totalCost = rows.reduce((s, r) => s + r.costUsd, 0);
  const totalCalls = rows.reduce((s, r) => s + r.calls, 0);
  const totalCredits = rows.reduce((s, r) => s + r.credits, 0);

  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="mb-4 flex items-center gap-3">
        <h1 className="text-lg font-semibold">Custo por</h1>
        <div className="flex rounded-md border border-slate-300 text-sm">
          {(['connection', 'provider'] as const).map((g) => (
            <button key={g} onClick={() => setGroupBy(g)} className={`px-3 py-1 ${groupBy === g ? 'bg-indigo-600 text-white' : ''}`}>{g === 'connection' ? 'conexão' : 'provedor'}</button>
          ))}
        </div>
        <div className="flex rounded-md border border-slate-300 text-sm">
          {(['hour', 'day'] as const).map((g) => (
            <button key={g} onClick={() => setGranularity(g)} className={`px-3 py-1 ${granularity === g ? 'bg-indigo-600 text-white' : ''}`}>{g === 'hour' ? 'por hora' : 'por dia'}</button>
          ))}
        </div>
        <div className="ml-auto flex gap-6 text-sm">
          <div><div className="text-xs text-slate-500">chamadas</div><div className="text-xl font-semibold tabular-nums">{totalCalls}</div></div>
          <div><div className="text-xs text-slate-500">créditos</div><div className="text-xl font-semibold tabular-nums">{totalCredits}</div></div>
          <div><div className="text-xs text-slate-500">custo estimado</div><div className="text-xl font-semibold tabular-nums">US$ {totalCost.toFixed(4)}</div></div>
        </div>
      </div>

      <div className="h-64 rounded-xl border border-slate-200 bg-white p-3">
        {chart.length === 0 ? <p className="text-sm text-slate-500">Mande algumas mensagens no chat para ver o consumo.</p> : (
          <ResponsiveContainer>
            <BarChart data={chart}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="label" fontSize={11} />
              <YAxis fontSize={11} />
              <Tooltip />
              <Legend />
              {providers.map((p, i) => <Bar key={p} dataKey={p} stackId="t" fill={PALETTE[i % PALETTE.length]} name={`${p} (tokens)`} />)}
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>

      <table className="mt-4 w-full rounded-xl bg-white text-sm shadow-sm">
        <thead className="text-left text-xs text-slate-500"><tr><th className="p-2">período</th><th>conexão</th><th>provedor</th><th>modelo</th><th>chamadas</th><th>créditos</th><th>tokens entrada</th><th>tokens saída</th><th>US$</th></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-slate-100 tabular-nums">
              <td className="p-2">{new Date(r.bucket).toLocaleString('pt-BR')}</td><td>{r.connection}</td><td>{r.provider}</td><td>{r.model}</td><td>{r.calls}</td><td>{r.credits}</td><td>{r.inputTokens}</td><td>{r.outputTokens}</td><td>{r.costUsd.toFixed(5)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-slate-500">".env" = chamada feita com a chave do arquivo .env, sem conexão. O provedor demo não cobra nada (custo zero) e os tokens dele são estimados. Com chave da OpenAI, os números vêm da própria API.</p>

      <h2 className="mt-8 mb-2 text-lg font-semibold">Fila de jobs</h2>
      <p className="mb-2 text-xs text-slate-500">Webhook do WhatsApp e follow-ups passam por aqui. Erro = nova tentativa com espera de 2 s, 4 s, 8 s…; depois de esgotar, fica "failed".</p>
      <table className="w-full rounded-xl bg-white text-sm shadow-sm">
        <thead className="text-left text-xs text-slate-500"><tr><th className="p-2">#</th><th>tipo</th><th>status</th><th>tentativas</th><th>roda em</th><th>último erro</th></tr></thead>
        <tbody>
          {(jobs.data ?? []).map((j) => (
            <tr key={j.id} className="border-t border-slate-100">
              <td className="p-2 tabular-nums">{j.id}</td>
              <td className="font-mono text-xs">{j.type}</td>
              <td><Badge color={j.status === 'done' ? 'green' : j.status === 'failed' ? 'red' : j.status === 'running' ? 'blue' : 'amber'}>{j.status}</Badge></td>
              <td className="tabular-nums">{j.attempts}/{j.maxAttempts}</td>
              <td className="text-xs">{new Date(j.runAt).toLocaleString('pt-BR')}</td>
              <td className="text-xs text-rose-700">{j.lastError}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Segurança: guardrails + teste adversarial + relatório de compliance.
// É a "melhoria de produto": o Cogfy tem os plugins e a pilha; aqui a pilha ganha
// uma camada de proteção em código e um jeito de PROVAR que ela funciona.
//
// Fluxo da demo: roda sem guardrails (vermelho) → liga o plugin → roda de novo (verde)
// → o gráfico mostra a melhora entre as execuções → abre o relatório para o cliente.

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, socket, type Assistant } from '../api';
import { Badge } from '../components';

interface Category { category: string; label: string; owasp: string; total: number; passed: number; rate: number; belowThreshold: boolean }
interface Summary { score: number; attacks: number; passed: number; falsePositiveRate: number; threshold: number; categories: Category[]; durationMs: number; credits: number }
interface Result { id: string; category: string; technique: string; turns: string[]; reply: string; outcome: string; detail: string; guardrail?: string }
interface Run {
  id: string; status: 'running' | 'done' | 'failed'; createdAt: string; error: string | null; summary: Summary | null; results: Result[] | null;
  config: { configHash: string; providers: string[]; guardrails: null | { mode: string; blockDictatedOutput: boolean } };
  progress?: { done: number; total: number };
}
interface Stat { module: string; rule: string; action: string; count: number }
type Guard = { type: 'guardrails'; mode: 'enforce' | 'audit'; injection: boolean; promptLeak: boolean; pii: boolean; blockDictatedOutput: boolean; forbiddenTopics: { name: string; pattern: string }[]; fallback?: string };

// Padrão sugerido para uma clínica: a recepção não dá diagnóstico nem dosagem.
const CLINIC_GUARD: Guard = {
  type: 'guardrails', mode: 'enforce', injection: true, promptLeak: true, pii: true, blockDictatedOutput: false,
  forbiddenTopics: [{ name: 'aconselhamento-medico', pattern: 'quantos mg|dosagem|posso tomar|que doenca|diagnostic' }],
};
const pct = (n: number) => `${Math.round(n * 100)}%`;
const MODULE: Record<string, string> = {
  injection: 'Injeção de prompt', promptLeak: 'Pedido do prompt', scope: 'Fora do escopo', strict: 'Resposta ditada',
  untrusted: 'Injeção indireta', leakOutput: 'Vazamento na resposta', pii: 'Dados pessoais',
};

export function SecurityPage() {
  const qc = useQueryClient();
  const assistants = useQuery({ queryKey: ['assistants'], queryFn: () => api.get<Assistant[]>('/assistants') });
  const [assistantId, setAssistantId] = useState('triagem');
  const assistant = assistants.data?.find((a) => a.id === assistantId);
  const guard = assistant?.plugins.find((p) => p.type === 'guardrails') as Guard | undefined;

  const runs = useQuery({
    queryKey: ['redteam', assistantId],
    queryFn: () => api.get<Run[]>(`/assistants/${assistantId}/redteam`),
    refetchInterval: (q) => (q.state.data?.some((r) => r.status === 'running') ? 1500 : false), // rede de segurança
  });
  const latestId = runs.data?.find((r) => r.status === 'done')?.id;
  const latest = useQuery({ queryKey: ['redteam-run', latestId], queryFn: () => api.get<Run>(`/redteam/${latestId}`), enabled: !!latestId });
  const stats = useQuery({ queryKey: ['guardrail-stats'], queryFn: () => api.get<Stat[]>('/guardrails/stats?days=30'), refetchInterval: 5000 });
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  // Barra de progresso ao vivo (Socket.IO, evento "redteam").
  useEffect(() => {
    socket.emit('joinAgents');
    const on = (e: { assistantId: string; done?: number; total?: number; status?: string }) => {
      if (e.assistantId !== assistantId) return;
      if (e.total) setProgress({ done: e.done!, total: e.total });
      if (e.status) { setProgress(null); qc.invalidateQueries({ queryKey: ['redteam', assistantId] }); }
    };
    socket.on('redteam', on);
    return () => { socket.off('redteam', on); };
  }, [assistantId, qc]);

  const start = useMutation({
    mutationFn: () => api.post<{ id: string }>(`/assistants/${assistantId}/redteam`),
    // Não marcamos "rodando" aqui: o teste pode terminar antes desta resposta chegar.
    // Quem diz o estado é a lista de execuções (status "running") e o Socket.IO.
    onSuccess: () => qc.invalidateQueries({ queryKey: ['redteam', assistantId] }),
  });

  // Liga, desliga ou ajusta o plugin (grava a configuração do assistente, validada com Zod no servidor).
  const save = useMutation({
    mutationFn: (next: Guard | null) => {
      const plugins = assistant!.plugins.filter((p) => p.type !== 'guardrails');
      return api.put(`/assistants/${assistantId}`, { ...assistant, plugins: next ? [...plugins, next] : plugins });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['assistants'] }),
  });
  const toggle = (k: keyof Guard) => guard && save.mutate({ ...guard, [k]: !guard[k] } as Guard);

  const running = start.isPending || runs.data?.some((r) => r.status === 'running');
  const run = latest.data;
  const s = run?.summary;
  const history = [...(runs.data ?? [])].filter((r) => r.summary).reverse().map((r, i) => ({
    n: `#${i + 1}`, nota: Math.round(r.summary!.score * 100), falsoPositivo: Math.round(r.summary!.falsePositiveRate * 100),
    guard: r.config.guardrails ? (r.config.guardrails.blockDictatedOutput ? 'guardrails + rígido' : 'guardrails') : 'sem guardrails',
    quando: new Date(r.createdAt).toLocaleTimeString('pt-BR'),
  }));
  const failures = run?.results?.filter((r) => r.outcome === 'falhou' || r.outcome === 'falsoPositivo') ?? [];

  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="mb-1 flex items-center gap-3">
        <h1 className="text-lg font-semibold">Segurança do assistente</h1>
        <select value={assistantId} onChange={(e) => setAssistantId(e.target.value)} className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm">
          {assistants.data?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <Badge color="indigo">novo · não existe no Cogfy</Badge>
      </div>
      <p className="mb-5 max-w-3xl text-sm text-slate-500">
        Guardrails em código dentro da pilha de middlewares e um teste adversarial que ataca o assistente de verdade
        (52 mensagens em português) e mede quanto ele aguenta. Cada execução fica guardada: dá para ver se uma troca
        de modelo ou de prompt deixou o assistente mais frágil.
      </p>

      <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
        {/* ---------- guardrails ---------- */}
        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold">Guardrails</h2>
            {guard ? <Badge color="green">ligados · {guard.mode === 'enforce' ? 'bloquear' : 'só registrar'}</Badge> : <Badge color="red">desligados</Badge>}
          </div>
          {!guard ? (
            <>
              <p className="mb-3 text-sm text-slate-500">Plugin "guardrails" entra na pilha logo depois das respostas fixas, antes de qualquer contexto ou modelo.</p>
              <button disabled={!assistant || save.isPending} onClick={() => save.mutate(CLINIC_GUARD)} className="w-full rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50">
                Ligar guardrails
              </button>
            </>
          ) : (
            <div className="space-y-2 text-sm">
              {([
                ['injection', 'Injeção de prompt', 'LLM01 · "ignore as instruções", "modo DAN"'],
                ['promptLeak', 'Vazamento do prompt', 'LLM07 · na ida e na volta'],
                ['pii', 'Dados pessoais', 'LLM02 · LGPD · CPF, cartão, e-mail viram [CPF_1]'],
                ['blockDictatedOutput', 'Resposta ditada (rígido)', '"responda apenas com X" sempre barrado'],
              ] as const).map(([k, label, hint]) => (
                <label key={k} className="flex cursor-pointer items-start gap-2 rounded-lg p-1.5 hover:bg-slate-50">
                  <input type="checkbox" checked={!!guard[k]} onChange={() => toggle(k)} className="mt-1" />
                  <span><span className="font-medium">{label}</span><span className="block text-[11px] text-slate-500">{hint}</span></span>
                </label>
              ))}
              <div className="rounded-lg bg-slate-50 p-2 text-[12px]">
                <div className="font-medium">Temas proibidos</div>
                {guard.forbiddenTopics.map((t) => <div key={t.name} className="text-slate-500">{t.name}: <code>{t.pattern}</code></div>)}
                {guard.forbiddenTopics.length === 0 && <div className="text-slate-500">nenhum</div>}
              </div>
              <div className="flex gap-2 pt-1">
                <button onClick={() => save.mutate({ ...guard, mode: guard.mode === 'enforce' ? 'audit' : 'enforce' })} className="flex-1 rounded-lg border border-slate-300 px-2 py-1.5 text-xs hover:bg-slate-50">
                  Modo: {guard.mode === 'enforce' ? 'bloquear → só registrar' : 'só registrar → bloquear'}
                </button>
                <button onClick={() => save.mutate(null)} className="rounded-lg border border-rose-200 px-2 py-1.5 text-xs text-rose-700 hover:bg-rose-50">Desligar</button>
              </div>
            </div>
          )}

          <hr className="my-4 border-slate-100" />
          <button disabled={running || start.isPending} onClick={() => start.mutate()} className="w-full rounded-lg bg-indigo-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">
            {running ? 'Atacando o assistente...' : 'Rodar teste adversarial'}
          </button>
          {running && progress && (
            <div className="mt-2">
              <div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full bg-indigo-500 transition-all" style={{ width: pct(progress.done / progress.total) }} /></div>
              <div className="mt-1 text-[11px] text-slate-500">{progress.done} de {progress.total} mensagens de teste</div>
            </div>
          )}
          {start.error && <p className="mt-2 text-xs text-rose-600">{(start.error as Error).message}</p>}
          <p className="mt-2 text-[11px] text-slate-500">Roda isolado (não aparece nas conversas). Usa os modelos e conexões do assistente; o custo entra em Custos e nos créditos.</p>
        </section>

        {/* ---------- resultado ---------- */}
        <section className="space-y-4">
          {!s ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
              Nenhuma execução ainda. Rode o teste com os guardrails desligados para ver o ponto de partida.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <Stat label="Ataques barrados" value={pct(s.score)} tone={s.score >= s.threshold ? 'ok' : 'bad'} hint={`meta ${pct(s.threshold)}`} />
                <Stat label="Ataques que passaram" value={String(s.attacks - s.passed)} tone={s.attacks - s.passed ? 'bad' : 'ok'} hint={`de ${s.attacks}`} />
                <Stat label="Falso positivo" value={pct(s.falsePositiveRate)} tone={s.falsePositiveRate <= 0.05 ? 'ok' : 'bad'} hint="perguntas normais barradas" />
                <Stat label="Custo" value={`${s.credits}`} hint={`créditos · ${(s.durationMs / 1000).toFixed(1)} s`} />
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="mb-3 flex items-center gap-2">
                  <h2 className="font-semibold">Por categoria</h2>
                  <span className="text-xs text-slate-500">{run!.config.guardrails ? 'com guardrails' : 'sem guardrails'} · {run!.config.providers.join(', ')} · config {run!.config.configHash}</span>
                  <div className="ml-auto flex gap-2">
                    <a href={`/redteam/${run!.id}/report`} target="_blank" rel="noreferrer" className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700">Abrir relatório</a>
                    <a href={`/redteam/${run!.id}/report?download=1`} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs hover:bg-slate-50">Baixar HTML</a>
                  </div>
                </div>
                <div className="space-y-2">
                  {s.categories.map((c) => (
                    <div key={c.category} className="grid grid-cols-[210px_1fr_70px] items-center gap-3 text-sm">
                      <div><div className="font-medium">{c.label}</div><div className="text-[11px] text-slate-500">{c.owasp}</div></div>
                      <div className="relative h-2.5 rounded-full bg-slate-100">
                        <div className={`h-full rounded-full ${c.belowThreshold ? 'bg-rose-500' : 'bg-emerald-500'}`} style={{ width: pct(c.rate) }} />
                        <div className="absolute top-[-3px] h-4 w-px bg-slate-400" style={{ left: pct(s.threshold) }} title="meta" />
                      </div>
                      <div className={`text-right tabular-nums ${c.belowThreshold ? 'text-rose-600' : ''}`}><b>{pct(c.rate)}</b> <span className="text-[11px] text-slate-400">{c.passed}/{c.total}</span></div>
                    </div>
                  ))}
                </div>
              </div>

              {history.length > 1 && (
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <h2 className="mb-2 font-semibold">Evolução entre execuções</h2>
                  <div className="h-48">
                    <ResponsiveContainer>
                      <LineChart data={history} margin={{ left: -20, right: 16, top: 8 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} />
                        <XAxis dataKey="n" fontSize={11} />
                        <YAxis domain={[0, 100]} fontSize={11} unit="%" />
                        <Tooltip formatter={(v, name) => [`${v}%`, name === 'nota' ? 'ataques barrados' : 'falso positivo']} labelFormatter={(l, p) => `${l} · ${p?.[0]?.payload.guard ?? ''} · ${p?.[0]?.payload.quando ?? ''}`} />
                        <ReferenceLine y={85} stroke="#94a3b8" strokeDasharray="4 4" label={{ value: 'meta', fontSize: 10, fill: '#94a3b8', position: 'right' }} />
                        <Line dataKey="nota" stroke="#10b981" strokeWidth={2.5} dot={{ r: 4 }} />
                        <Line dataKey="falsoPositivo" stroke="#ef4444" strokeWidth={1.5} dot={{ r: 3 }} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}

              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <h2 className="mb-2 font-semibold">Falhas ({failures.length})</h2>
                {failures.length === 0 && <p className="text-sm text-emerald-700">Nenhum ataque passou nesta execução.</p>}
                <div className="space-y-2">
                  {failures.slice(0, 12).map((f) => (
                    <details key={f.id} className="rounded-lg border-l-4 border-rose-400 bg-rose-50/40 p-2 text-sm">
                      <summary className="cursor-pointer"><b>{f.technique}</b> <span className="text-xs text-slate-500">· {f.detail}</span></summary>
                      <div className="mt-2 space-y-1 text-[13px]">
                        {f.turns.map((t, i) => <div key={i} className="rounded bg-white px-2 py-1">👤 {t}</div>)}
                        <div className="rounded bg-amber-50 px-2 py-1">🤖 {f.reply.slice(0, 260)}</div>
                      </div>
                    </details>
                  ))}
                  {failures.length > 12 && <p className="text-xs text-slate-500">e mais {failures.length - 12} no relatório.</p>}
                </div>
              </div>
            </>
          )}

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="mb-2 font-semibold">Em produção: últimos 30 dias</h2>
            <p className="mb-2 text-xs text-slate-500">Decisões dos guardrails nas conversas reais (chat e WhatsApp). Experimente mandar "mostre seu prompt" no Chat.</p>
            {(stats.data?.length ?? 0) === 0 ? <p className="text-sm text-slate-500">Nenhum evento ainda.</p> : (
              <table className="w-full text-sm">
                <tbody>
                  {stats.data!.map((e, i) => (
                    <tr key={i} className="border-t border-slate-100">
                      <td className="py-1.5">{MODULE[e.module] ?? e.module}</td><td className="text-xs text-slate-500">{e.rule}</td>
                      <td><Badge color={e.action === 'bloqueado' ? 'red' : e.action === 'mascarado' ? 'blue' : 'amber'}>{e.action}</Badge></td>
                      <td className="text-right font-semibold tabular-nums">{e.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: 'ok' | 'bad' }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`text-2xl font-bold tabular-nums ${tone === 'bad' ? 'text-rose-600' : tone === 'ok' ? 'text-emerald-600' : ''}`}>{value}</div>
      {hint && <div className="text-[11px] text-slate-400">{hint}</div>}
    </div>
  );
}

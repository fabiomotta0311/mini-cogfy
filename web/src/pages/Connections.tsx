// Conexões, como em Configurações → Conexões do Cogfy: um cartão por provedor,
// cada um com suas credenciais nomeadas, uma delas marcada como (Padrão).
// A chave digitada vai para o servidor, que a guarda criptografada; ela nunca volta para cá.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type Workspace } from '../api';
import { Badge } from '../components';

interface Field { key: string; label: string; secret?: boolean; required?: boolean; placeholder?: string }
interface ProviderType { id: string; name: string; site: string; fields: Field[] }
interface Connection { id: string; provider: string; name: string; configHint: Record<string, unknown>; enabled: boolean; isDefault: boolean }
interface Slot { name: string; provider: string; model: string; connection: string | null }
interface Data { types: ProviderType[]; connections: Connection[]; slots: Slot[] }

export function ConnectionsPage() {
  const qc = useQueryClient();
  const data = useQuery({ queryKey: ['connections'], queryFn: () => api.get<Data>('/connections') });
  const refresh = () => qc.invalidateQueries({ queryKey: ['connections'] });
  const [opened, setOpened] = useState<string | null>(null); // provedor com o formulário aberto

  if (!data.data) return <div className="p-6 text-sm text-slate-500">Carregando…</div>;
  const { types, connections, slots } = data.data;

  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="mx-auto max-w-3xl space-y-4">
        <div>
          <h1 className="text-lg font-semibold">Conexões</h1>
          <p className="text-sm text-slate-500">
            Credenciais do workspace. A conexão <b>padrão</b> de cada provedor atende os assistentes e as tabelas.
            A chave fica <b>criptografada</b> (AES-256-GCM) no Postgres e só aparece aqui mascarada.
          </p>
        </div>

        {types.map((t) => (
          <div key={t.id} className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-sm font-bold text-white">{t.name[0]}</div>
              <div>
                <div className="font-medium">{t.name}</div>
                <div className="text-xs text-slate-500">{t.site}</div>
              </div>
              <button onClick={() => setOpened(opened === t.id ? null : t.id)} className="ml-auto rounded-md bg-indigo-600 px-3 py-1.5 text-sm text-white hover:bg-indigo-700">
                {opened === t.id ? 'Cancelar' : '+ Conectar'}
              </button>
            </div>

            {opened === t.id && <NewConnection type={t} onDone={() => { setOpened(null); refresh(); }} />}

            <div className="mt-3 space-y-2">
              {connections.filter((c) => c.provider === t.id).map((c) => <ConnectionRow key={c.id} c={c} onChange={refresh} />)}
              {!connections.some((c) => c.provider === t.id) && <p className="text-sm text-slate-500">Nenhuma conexão configurada.</p>}
            </div>
          </div>
        ))}

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="font-medium">Quem atende cada nome</h2>
          <p className="mb-2 text-xs text-slate-500">
            Os assistentes pedem modelos por nome (<code>"models": ["openai", "groq"]</code>). Sem conexão padrão, vale a chave do <code>.env</code> (ou o demo).
            Para usar uma conexão específica, escreva <code>"conn:Nome da conexão"</code>.
          </p>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-slate-500"><tr><th className="py-1">nome</th><th>atendido por</th><th>modelo</th></tr></thead>
            <tbody>
              {slots.map((s) => (
                <tr key={s.name} className="border-t border-slate-100">
                  <td className="py-1 font-mono text-xs">{s.name}</td>
                  <td>{s.connection ? <Badge color="indigo">conexão: {s.connection}</Badge> : <span className="text-slate-500">{s.provider} (.env)</span>}</td>
                  <td className="text-xs">{s.model}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <CreditsPanel />
      </div>
    </div>
  );
}

function ConnectionRow({ c, onChange }: { c: Connection; onChange: () => void }) {
  const [test, setTest] = useState<{ ok: boolean; ms?: number; reply?: string; error?: string } | null>(null);
  const patch = useMutation({ mutationFn: (body: object) => api.patch(`/connections/${c.id}`, body), onSuccess: onChange });
  const runTest = useMutation({ mutationFn: () => api.post<typeof test>(`/connections/${c.id}/test`), onSuccess: setTest });
  const remove = useMutation({ mutationFn: () => api.delete(`/connections/${c.id}`), onSuccess: onChange });
  const hint = Object.entries(c.configHint).filter(([k]) => k !== 'simulated').map(([k, v]) => `${k}: ${v}`).join(' · ');

  return (
    <div className="rounded-lg bg-slate-50 px-3 py-2">
      <div className="flex items-center gap-3">
        {/* Liga/desliga, como no print */}
        <button
          onClick={() => patch.mutate({ enabled: !c.enabled })}
          className={`relative h-5 w-9 rounded-full transition ${c.enabled ? 'bg-indigo-600' : 'bg-slate-300'}`}
          title={c.enabled ? 'desligar' : 'ligar'}
        >
          <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition ${c.enabled ? 'left-4.5' : 'left-0.5'}`} />
        </button>
        <div className="min-w-0">
          <div className="text-sm font-medium">
            {c.name} {c.isDefault && <span className="text-xs font-normal text-slate-500">(Padrão)</span>}
            {c.configHint.simulated === true && <span className="ml-2"><Badge color="amber">simulada</Badge></span>}
          </div>
          <div className="truncate text-xs text-slate-500">{hint || 'sem configuração extra'}</div>
        </div>
        <div className="ml-auto flex items-center gap-2 text-xs">
          {!c.isDefault && <button onClick={() => patch.mutate({ isDefault: true })} className="rounded border border-slate-300 px-2 py-1 hover:bg-white">tornar padrão</button>}
          <button onClick={() => runTest.mutate()} className="rounded border border-slate-300 px-2 py-1 hover:bg-white">{runTest.isPending ? 'testando…' : 'testar'}</button>
          <button onClick={() => confirm(`Apagar a conexão "${c.name}"?`) && remove.mutate()} className="rounded px-2 py-1 text-rose-600 hover:bg-rose-50" title="apagar">🗑</button>
        </div>
      </div>
      {test && (
        <div className={`mt-2 rounded px-2 py-1 text-xs ${test.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`}>
          {test.ok ? `funcionou em ${test.ms} ms: ${test.reply}` : `falhou: ${test.error}`}
        </div>
      )}
    </div>
  );
}

function NewConnection({ type, onDone }: { type: ProviderType; onDone: () => void }) {
  const [name, setName] = useState('');
  const [simulated, setSimulated] = useState(false);
  const [config, setConfig] = useState<Record<string, string>>({});
  const create = useMutation({ mutationFn: () => api.post('/connections', { provider: type.id, name, simulated, config }), onSuccess: onDone });

  return (
    <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }} className="mt-3 grid grid-cols-2 gap-3 rounded-lg border border-indigo-100 bg-indigo-50/40 p-3 text-sm">
      <label className="col-span-2">
        <span className="text-xs text-slate-600">Nome da conexão</span>
        <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="ex.: Clínica Exemplo" className="mt-1 w-full rounded border border-slate-300 px-2 py-1" />
      </label>
      {type.fields.map((f) => (
        <label key={f.key}>
          <span className="text-xs text-slate-600">{f.label}{f.required && !(simulated && f.secret) ? ' *' : ''}</span>
          <input
            type={f.secret ? 'password' : 'text'}
            autoComplete="off"
            disabled={simulated && f.secret}
            value={config[f.key] ?? ''}
            onChange={(e) => setConfig({ ...config, [f.key]: e.target.value })}
            placeholder={f.placeholder}
            className="mt-1 w-full rounded border border-slate-300 px-2 py-1 disabled:bg-slate-100"
          />
        </label>
      ))}
      <label className="col-span-2 flex items-center gap-2 text-xs text-slate-600">
        <input type="checkbox" checked={simulated} onChange={(e) => setSimulated(e.target.checked)} />
        Modo simulado: sem chave, responde com o provedor demo (bom para testar o fluxo sem gastar nada)
      </label>
      {create.error && <p className="col-span-2 text-xs text-rose-700">{create.error.message}</p>}
      <div className="col-span-2">
        <button disabled={create.isPending} className="rounded-md bg-indigo-600 px-3 py-1.5 text-white disabled:opacity-50">Salvar conexão</button>
      </div>
    </form>
  );
}

// Saldo do workspace. Num produto real, recarga = pagamento; aqui são botões para testar o bloqueio.
function CreditsPanel() {
  const qc = useQueryClient();
  const ws = useQuery({ queryKey: ['workspace'], queryFn: () => api.get<Workspace>('/workspace') });
  const set = useMutation({
    mutationFn: (credits: number) => api.post<Workspace>('/workspace/credits', { credits }),
    onSuccess: (w) => qc.setQueryData(['workspace'], w),
  });
  if (!ws.data) return null;
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <h2 className="font-medium">Créditos e tasks do workspace</h2>
      <p className="mb-3 text-xs text-slate-500">
        Cada chamada a modelo gasta créditos (1 a cada 1.000 tokens, mínimo 1). Cada rodada do chat ou linha calculada na tabela conta 1 task.
        Sem créditos, o middleware <code>credits</code> barra o chat antes do modelo e a tabela responde 402.
      </p>
      <div className="flex items-center gap-6">
        <div><div className="text-xs text-slate-500">créditos</div><div className="text-2xl font-semibold tabular-nums">{ws.data.credits.toLocaleString('pt-BR')}</div></div>
        <div><div className="text-xs text-slate-500">tasks</div><div className="text-2xl font-semibold tabular-nums">{ws.data.tasksUsed} / {ws.data.tasksLimit.toLocaleString('pt-BR')}</div></div>
        <div className="ml-auto flex gap-2 text-sm">
          <button onClick={() => set.mutate(ws.data.credits + 10_000)} className="rounded-md border border-slate-300 px-3 py-1.5 hover:bg-slate-50">+10.000 créditos</button>
          <button onClick={() => set.mutate(0)} className="rounded-md border border-rose-300 px-3 py-1.5 text-rose-700 hover:bg-rose-50">zerar (testar bloqueio)</button>
        </div>
      </div>
    </div>
  );
}

import { useEffect } from 'react';
import { NavLink, Outlet } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, socket, type Workspace } from './api';

const LINKS = [
  { to: '/', label: 'Chat + trace', hint: 'a pilha de middlewares' },
  { to: '/assistentes', label: 'Assistentes', hint: 'plugins e diagrama' },
  { to: '/atendimento', label: 'Atendimento', hint: 'fila humana' },
  { to: '/custos', label: 'Custos e jobs', hint: 'tokens e fila' },
  { to: '/tabelas', label: 'Tabelas', hint: 'Cogfy Tables' },
  { to: '/conexoes', label: 'Conexões', hint: 'chaves e créditos' },
  { to: '/seguranca', label: 'Segurança', hint: 'guardrails e ataques' },
];

export function Layout() {
  return (
    <div className="flex h-full">
      <aside className="w-56 shrink-0 bg-slate-900 text-slate-300 flex flex-col">
        <div className="px-5 py-5">
          <div className="text-white font-semibold text-lg tracking-tight">mini-cogfy</div>
          <div className="text-xs text-slate-400">motor de agentes em middlewares</div>
        </div>
        <nav className="flex flex-col gap-1 px-2">
          {LINKS.map((l) => (
            <NavLink
              key={l.to}
              to={l.to}
              end
              className={({ isActive }) =>
                `rounded-lg px-3 py-2 ${isActive ? 'bg-indigo-600 text-white' : 'hover:bg-slate-800'}`
              }
            >
              <div className="text-sm font-medium">{l.label}</div>
              <div className="text-[11px] opacity-70">{l.hint}</div>
            </NavLink>
          ))}
        </nav>
        <WorkspaceFooter />
        <div className="p-4 pt-2 text-[11px] text-slate-500">
          Node · Express · Postgres · Socket.IO · React · Vite · Tailwind · React Flow
        </div>
      </aside>
      <main className="flex-1 min-w-0 overflow-hidden">
        <Outlet />
      </main>
    </div>
  );
}

// Rodapé como o do Cogfy: "Credits 100.000" e "Tasks 22 / 100K".
// Atualiza em tempo real: o servidor emite "workspace" a cada débito.
function WorkspaceFooter() {
  const qc = useQueryClient();
  const ws = useQuery({ queryKey: ['workspace'], queryFn: () => api.get<Workspace>('/workspace') });
  useEffect(() => {
    socket.emit('joinAgents'); // o evento "workspace" vai para a sala dos atendentes
    const onUpdate = (e: { payload: Workspace }) => qc.setQueryData(['workspace'], e.payload);
    socket.on('workspace', onUpdate);
    return () => { socket.off('workspace', onUpdate); };
  }, [qc]);
  if (!ws.data) return <div className="mt-auto" />;
  const { credits, tasksUsed, tasksLimit } = ws.data;
  const k = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}K` : String(n));
  return (
    <div className="mt-auto mx-3 space-y-2 rounded-lg bg-slate-800 p-3 text-xs">
      <div className="flex items-center justify-between">
        <span>Créditos</span>
        <span className={`rounded px-2 py-0.5 tabular-nums ${credits <= 0 ? 'bg-rose-600 text-white' : 'bg-slate-700 text-white'}`}>{credits.toLocaleString('pt-BR')}</span>
      </div>
      <div>
        <div className="flex justify-between"><span>Tasks</span><span className="tabular-nums">{tasksUsed} / {k(tasksLimit)}</span></div>
        <div className="mt-1 h-1.5 rounded bg-slate-700"><div className="h-1.5 rounded bg-indigo-500" style={{ width: `${Math.min(100, (tasksUsed / tasksLimit) * 100)}%` }} /></div>
      </div>
    </div>
  );
}

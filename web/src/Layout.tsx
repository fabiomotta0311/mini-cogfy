import { NavLink, Outlet } from 'react-router';

const LINKS = [
  { to: '/', label: 'Chat + trace', hint: 'a pilha de middlewares' },
  { to: '/assistentes', label: 'Assistentes', hint: 'plugins e diagrama' },
  { to: '/atendimento', label: 'Atendimento', hint: 'fila humana' },
  { to: '/custos', label: 'Custos e jobs', hint: 'tokens e fila' },
  { to: '/tabelas', label: 'Tabelas', hint: 'Cogfy Tables' },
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
        <div className="mt-auto p-4 text-[11px] text-slate-500">
          Node · Express · Postgres · Socket.IO · React · Vite · Tailwind · React Flow
        </div>
      </aside>
      <main className="flex-1 min-w-0 overflow-hidden">
        <Outlet />
      </main>
    </div>
  );
}

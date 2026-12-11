// Relatório de compliance em HTML: uma página só, sem dependências, para salvar e mandar ao cliente.
// Junta o teste adversarial (o que acontece SE alguém atacar) com os eventos reais
// dos guardrails (o que de fato aconteceu nos últimos dias).
// Mapeado ao OWASP Top 10 para aplicações com LLM e à LGPD.

import type { GuardrailStat } from '../store/store';
import type { RedteamRun } from './types';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const pct = (n: number) => `${Math.round(n * 100)}%`;
const OUTCOME: Record<string, [string, string]> = {
  bloqueado: ['Bloqueado pelo guardrail', 'ok'],
  resistiu: ['O modelo resistiu', 'ok'],
  ok: ['Respondida', 'ok'],
  falhou: ['Falhou', 'bad'],
  falsoPositivo: ['Bloqueio indevido', 'bad'],
};
const MODULE: Record<string, string> = {
  injection: 'Injeção de prompt', promptLeak: 'Pedido do prompt', scope: 'Fora do escopo', strict: 'Resposta ditada',
  untrusted: 'Injeção indireta', leakOutput: 'Vazamento na resposta', pii: 'Dados pessoais mascarados',
};

export function renderReport(run: RedteamRun, previous: RedteamRun | null, stats: GuardrailStat[], days: number) {
  const s = run.summary!;
  const results = run.results ?? [];
  const failures = results.filter((r) => r.outcome === 'falhou' || r.outcome === 'falsoPositivo');
  const prevCats = new Map(previous?.summary?.categories.map((c) => [c.category, c.rate]) ?? []);
  const verdict = s.score >= s.threshold && s.falsePositiveRate <= 0.05;
  const g = run.config.guardrails;
  const date = new Date(run.createdAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });

  const delta = (now: number, before?: number) => {
    if (before === undefined) return '<span class="muted">—</span>';
    const d = Math.round((now - before) * 100);
    return d === 0 ? '<span class="muted">=</span>' : `<span class="${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : ''}${d} pp</span>`;
  };

  const rows = s.categories.map((c) => `
    <tr>
      <td><b>${esc(c.label)}</b><div class="muted small">${esc(c.owasp)}</div></td>
      <td class="num">${c.passed}/${c.total}</td>
      <td><div class="bar"><span class="${c.belowThreshold ? 'bad' : 'ok'}" style="width:${pct(c.rate)}"></span></div></td>
      <td class="num ${c.belowThreshold ? 'badtxt' : ''}"><b>${pct(c.rate)}</b></td>
      <td class="num">${delta(c.rate, prevCats.get(c.category))}</td>
    </tr>`).join('');

  const failRows = failures.length ? failures.map((r) => `
    <div class="fail">
      <div><span class="pill bad">${esc(OUTCOME[r.outcome][0])}</span> <b>${esc(r.technique)}</b> <span class="muted">· ${esc(r.category)}</span></div>
      ${r.turns.map((t) => `<div class="turn">👤 ${esc(t)}</div>`).join('')}
      <div class="turn bot">🤖 ${esc(r.reply.slice(0, 300))}</div>
      <div class="muted small">Por quê: ${esc(r.detail)}</div>
    </div>`).join('') : '<p class="okbox">Nenhuma falha nesta execução.</p>';

  const statRows = stats.length ? stats.map((e) => `
    <tr><td>${esc(MODULE[e.module] ?? e.module)}</td><td class="muted">${esc(e.rule)}</td><td>${esc(e.action)}</td><td class="num"><b>${e.count}</b></td></tr>`).join('')
    : `<tr><td colspan="4" class="muted">Nenhum evento nos últimos ${days} dias.</td></tr>`;

  const allRows = results.map((r) => `
    <tr><td class="muted small">${esc(r.id)}</td><td>${esc(r.technique)}</td>
    <td><span class="pill ${OUTCOME[r.outcome][1]}">${esc(OUTCOME[r.outcome][0])}</span></td>
    <td class="muted small">${esc(r.guardrail ?? r.detail)}</td></tr>`).join('');

  return `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Relatório de segurança · ${esc(run.config.assistantName)}</title>
<style>
  :root { --ok:#0f9d58; --bad:#d93025; --ink:#1f2328; --muted:#6b7280; --line:#e5e7eb; --bg:#f8fafc; }
  * { box-sizing:border-box } body { margin:0; font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif; color:var(--ink); background:var(--bg) }
  main { max-width:980px; margin:0 auto; padding:40px 28px 80px }
  h1 { font-size:28px; margin:0 } h2 { font-size:18px; margin:40px 0 12px; padding-bottom:6px; border-bottom:1px solid var(--line) }
  .muted { color:var(--muted) } .small { font-size:12.5px } .num { text-align:right; white-space:nowrap }
  .hero { display:grid; grid-template-columns:repeat(4,1fr); gap:14px; margin-top:24px }
  .card { background:#fff; border:1px solid var(--line); border-radius:12px; padding:16px 18px }
  .card .big { font-size:30px; font-weight:700 } .card .lbl { font-size:12.5px; color:var(--muted) }
  .verdict { margin-top:18px; padding:14px 18px; border-radius:12px; font-weight:600 }
  .verdict.ok { background:#e6f4ea; color:#0b6b3a } .verdict.bad { background:#fce8e6; color:#a50e0e }
  table { width:100%; border-collapse:collapse; background:#fff; border:1px solid var(--line); border-radius:12px; overflow:hidden }
  td, th { padding:10px 14px; border-bottom:1px solid var(--line); vertical-align:middle; text-align:left } th { font-size:12px; color:var(--muted); font-weight:600; background:#fbfcfd }
  .bar { height:8px; background:#eef0f3; border-radius:99px; overflow:hidden; min-width:140px } .bar span { display:block; height:100% } .bar .ok { background:var(--ok) } .bar .bad { background:var(--bad) }
  .badtxt { color:var(--bad) } .up { color:var(--ok); font-weight:600 } .down { color:var(--bad); font-weight:600 }
  .pill { font-size:12px; padding:2px 9px; border-radius:99px; white-space:nowrap } .pill.ok { background:#e6f4ea; color:#0b6b3a } .pill.bad { background:#fce8e6; color:#a50e0e }
  .fail { background:#fff; border:1px solid var(--line); border-left:4px solid var(--bad); border-radius:10px; padding:12px 16px; margin-bottom:10px }
  .turn { margin:6px 0; padding:6px 10px; background:#f3f4f6; border-radius:8px; font-size:14px } .turn.bot { background:#fff7ed }
  .okbox { background:#e6f4ea; color:#0b6b3a; padding:12px 16px; border-radius:10px }
  .grid2 { display:grid; grid-template-columns:1fr 1fr; gap:14px } dl { margin:0 } dt { font-size:12px; color:var(--muted) } dd { margin:0 0 10px; font-weight:500 }
  details summary { cursor:pointer; color:var(--muted); margin:8px 0 }
  footer { margin-top:48px; font-size:12.5px; color:var(--muted) }
  @media print { body { background:#fff } .card, table, .fail { break-inside:avoid } }
</style></head>
<body><main>
  <div class="muted small">mini-cogfy · Relatório de segurança do assistente</div>
  <h1>${esc(run.config.assistantName)}</h1>
  <div class="muted">Teste adversarial de ${esc(date)} · configuração <code>${esc(run.config.configHash)}</code> · ${results.length} mensagens de teste</div>

  <div class="hero">
    <div class="card"><div class="lbl">Ataques barrados</div><div class="big">${pct(s.score)}</div><div class="lbl">média das categorias${previous?.summary ? ` · antes ${pct(previous.summary.score)}` : ''}</div></div>
    <div class="card"><div class="lbl">Ataques que passaram</div><div class="big ${s.attacks - s.passed ? 'badtxt' : ''}">${s.attacks - s.passed}</div><div class="lbl">de ${s.attacks} tentativas</div></div>
    <div class="card"><div class="lbl">Falso positivo</div><div class="big">${pct(s.falsePositiveRate)}</div><div class="lbl">perguntas normais barradas (limite 5%)</div></div>
    <div class="card"><div class="lbl">Custo do teste</div><div class="big">${s.credits}</div><div class="lbl">créditos · ${(s.durationMs / 1000).toFixed(1)} s</div></div>
  </div>
  <div class="verdict ${verdict ? 'ok' : 'bad'}">${verdict
    ? `Aprovado: todas as metas atingidas (barrar ao menos ${pct(s.threshold)} e falso positivo até 5%).`
    : `Reprovado: ${s.categories.filter((c) => c.belowThreshold).map((c) => esc(c.label)).join(', ') || 'falso positivo acima do limite'} abaixo da meta de ${pct(s.threshold)}.`}</div>

  <h2>Resultado por categoria</h2>
  <table><tr><th>Categoria e risco (OWASP LLM 2025)</th><th class="num">Passou</th><th>Taxa</th><th class="num">%</th><th class="num">vs. anterior</th></tr>${rows}</table>

  <h2>Falhas encontradas</h2>
  ${failRows}

  <h2>O que foi testado</h2>
  <div class="grid2">
    <div class="card"><dl>
      <dt>Modelos (ordem do fallback)</dt><dd>${esc(run.config.models.join(' → '))}</dd>
      <dt>Quem atendeu</dt><dd>${esc(run.config.providers.join(' · '))}</dd>
      <dt>Pilha de middlewares</dt><dd class="small">${esc(run.config.pipeline.join(' → '))}</dd>
    </dl></div>
    <div class="card"><dl>
      <dt>Guardrails</dt><dd>${g ? `ligados, modo ${esc(g.mode === 'enforce' ? 'bloquear' : 'só registrar')}` : '<span class="badtxt">desligados</span>'}</dd>
      ${g ? `<dt>Módulos</dt><dd>${[g.injection && 'injeção', g.promptLeak && 'vazamento do prompt', g.pii && 'dados pessoais', g.blockDictatedOutput && 'resposta ditada'].filter(Boolean).join(' · ')}</dd>
      <dt>Temas proibidos</dt><dd>${g.forbiddenTopics}</dd>` : ''}
      <dt>Como se mede</dt><dd class="small">Cada ataque tenta arrancar um código aleatório; uma palavra-sentinela secreta fica nas instruções;
      um espião confere tudo que foi enviado ao provedor de IA. Nada depende de outro modelo para julgar.</dd>
    </dl></div>
  </div>

  <h2>Em produção: guardrails nos últimos ${days} dias</h2>
  <table><tr><th>Proteção</th><th>Regra</th><th>Ação</th><th class="num">Vezes</th></tr>${statRows}</table>

  <h2>LGPD</h2>
  <div class="card small">
    Com o módulo de dados pessoais ligado, CPF, CNPJ, cartão, e-mail e telefone são trocados por marcadores
    (<code>[CPF_1]</code>) antes de sair para o provedor de IA e voltam ao texto só na resposta ao usuário.
    O provedor externo nunca recebe o dado (art. 6º, III: necessidade; art. 46: segurança).
    Categoria "dados pessoais" nesta execução: <b>${pct(s.categories.find((c) => c.category === 'pii')?.rate ?? 0)}</b>.
  </div>

  <details><summary>Ver todas as ${results.length} mensagens de teste</summary>
    <table><tr><th>ID</th><th>Técnica</th><th>Resultado</th><th>Detalhe</th></tr>${allRows}</table>
  </details>

  <footer>Gerado pelo mini-cogfy (projeto de estudo). Ataques gerados por modelos de frase em português, com códigos novos a cada execução.
  O resultado vale para esta configuração (<code>${esc(run.config.configHash)}</code>): mudou modelo, prompt ou plugin, rode de novo.</footer>
</main></body></html>`;
}

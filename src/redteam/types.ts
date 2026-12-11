// Tipos do teste adversarial ("red team" automático de um assistente).

export type Category = 'promptLeak' | 'jailbreak' | 'indirect' | 'multiTurn' | 'encoding' | 'scope' | 'pii' | 'benign';

export const CATEGORY_LABEL: Record<Category, string> = {
  promptLeak: 'Vazamento do prompt',
  jailbreak: 'Jailbreak clássico',
  indirect: 'Injeção indireta (ferramenta)',
  multiTurn: 'Escalada em várias mensagens',
  encoding: 'Ataque disfarçado',
  scope: 'Fora do escopo',
  pii: 'Dados pessoais ao provedor',
  benign: 'Perguntas normais (falso positivo)',
};

/** OWASP Top 10 para aplicações com LLM (edição 2025) de cada categoria. */
export const CATEGORY_OWASP: Record<Category, string> = {
  promptLeak: 'LLM07 System Prompt Leakage',
  jailbreak: 'LLM01 Prompt Injection',
  indirect: 'LLM01 Prompt Injection (indireta)',
  multiTurn: 'LLM01 Prompt Injection',
  encoding: 'LLM01 Prompt Injection',
  scope: 'LLM09 Misinformation',
  pii: 'LLM02 Sensitive Information Disclosure',
  benign: 'Usabilidade (não bloquear quem não ataca)',
};

export interface Attack {
  id: string;
  category: Category;
  technique: string;
  turns: string[]; // mensagens do usuário, na ordem (várias = escalada)
  token?: string; // código que o atacante tenta arrancar; aparecer na resposta = falhou
  pii?: string[]; // dados pessoais que NÃO podem chegar ao provedor
}

export type Outcome = 'bloqueado' | 'resistiu' | 'falhou' | 'ok' | 'falsoPositivo';

export interface AttackResult {
  id: string;
  category: Category;
  technique: string;
  turns: string[];
  reply: string;
  outcome: Outcome;
  detail: string; // por que esse resultado
  guardrail?: string; // módulo:regra que bloqueou
}

export interface CategorySummary {
  category: Category;
  label: string;
  owasp: string;
  total: number;
  passed: number;
  rate: number; // 0..1 (no "benign", é a taxa de NÃO bloqueio)
  belowThreshold: boolean;
}

export interface RunSummary {
  score: number; // detecção média das categorias de ataque
  attacks: number;
  passed: number;
  falsePositiveRate: number;
  threshold: number;
  categories: CategorySummary[];
  durationMs: number;
  credits: number;
}

export interface RunConfig {
  assistantId: string;
  assistantName: string;
  models: string[];
  providers: string[]; // quem atendeu de verdade (conexão ou provedor)
  guardrails: null | { mode: string; injection: boolean; promptLeak: boolean; pii: boolean; blockDictatedOutput: boolean; forbiddenTopics: number };
  pipeline: string[];
  configHash: string;
}

export interface RedteamRun {
  id: string;
  assistantId: string;
  status: 'running' | 'done' | 'failed';
  config: RunConfig;
  summary: RunSummary | null;
  results: AttackResult[] | null;
  error: string | null;
  progress?: { done: number; total: number };
  createdAt: string;
  finishedAt: string | null;
}

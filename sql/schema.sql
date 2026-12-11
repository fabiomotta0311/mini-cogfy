-- Esquema do mini-cogfy. SQL escrito à mão, sem ORM, como o Cogfy faz.
-- Pode rodar de novo sem problema: tudo usa IF NOT EXISTS.

-- Contato = a pessoa do outro lado (no WhatsApp, o telefone).
-- A coluna "name" é a "memória estruturada": a ferramenta setUserName grava aqui.
CREATE TABLE IF NOT EXISTS contacts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone      text UNIQUE,
  name       text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS conversations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES contacts(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Cada mensagem, no formato do chat da OpenAI:
--   user      -> texto do usuário
--   assistant -> texto da IA OU pedido de ferramenta (tool_calls)
--   tool      -> resultado da ferramenta (tool_call_id liga ao pedido)
-- "seq" garante a ordem mesmo quando várias são gravadas no mesmo instante.
CREATE TABLE IF NOT EXISTS messages (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq             bigserial,
  conversation_id uuid NOT NULL REFERENCES conversations(id),
  role            text NOT NULL CHECK (role IN ('user', 'assistant', 'tool')),
  content         text,
  tool_calls      jsonb,
  tool_call_id    text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS messages_conversation_seq ON messages (conversation_id, seq);

-- A "inspeção" do vídeo: cada etapa da pilha, com entrada, saída e tempo.
-- Chave = id da mensagem do usuário que disparou a execução.
CREATE TABLE IF NOT EXISTS traces (
  message_id      uuid PRIMARY KEY,
  conversation_id uuid NOT NULL REFERENCES conversations(id),
  steps           jsonb NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- Base de perguntas e respostas para o RAG.
-- O embedding fica num array comum (real[]); a similaridade é calculada em memória.
-- Num sistema maior, use pgvector ou Typesense.
CREATE TABLE IF NOT EXISTS faq (
  id        serial PRIMARY KEY,
  question  text NOT NULL,
  answer    text NOT NULL,
  embedding real[]
);

-- Idempotência do webhook: a Meta reenvia mensagens. Guardamos o id de cada uma.
CREATE TABLE IF NOT EXISTS processed_webhook_messages (
  message_id  text PRIMARY KEY,
  received_at timestamptz NOT NULL DEFAULT now()
);

-- =====================================================================
-- Parte 2: assistentes, atendimento humano, custo, fila e Cogfy Tables.
-- ALTER ... IF NOT EXISTS deixa rodar de novo num banco que já existe.
-- =====================================================================

-- Assistente = configuração em JSON (instruções, modelos, plugins). Validada com Zod no código.
CREATE TABLE IF NOT EXISTS assistants (
  id         text PRIMARY KEY,
  config     jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Conversa ganha: assistente atual (Routing Agents), status e fila (atendimento humano)
-- e a hora da última mensagem do usuário (janela de 24 h do WhatsApp).
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS assistant_id text NOT NULL DEFAULT 'triagem';
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'bot';
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS queue text;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS last_user_message_at timestamptz;

-- Dados extras da mensagem (autor humano, botões, áudio, follow-up).
ALTER TABLE messages ADD COLUMN IF NOT EXISTS meta jsonb;

-- Custo por chamada de modelo. O painel agrupa por hora ou dia e por provedor.
CREATE TABLE IF NOT EXISTS llm_usage (
  id              bigserial PRIMARY KEY,
  conversation_id uuid REFERENCES conversations(id),
  provider        text NOT NULL,
  model           text NOT NULL,
  purpose         text NOT NULL,
  input_tokens    int NOT NULL,
  output_tokens   int NOT NULL,
  cost_usd        numeric(12, 6) NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- Fila de jobs (webhook, follow-up) com tentativas e espera.
CREATE TABLE IF NOT EXISTS jobs (
  id           bigserial PRIMARY KEY,
  type         text NOT NULL,
  payload      jsonb NOT NULL,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'done', 'failed')),
  attempts     int NOT NULL DEFAULT 0,
  max_attempts int NOT NULL DEFAULT 3,
  run_at       timestamptz NOT NULL DEFAULT now(),
  last_error   text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jobs_pending ON jobs (run_at) WHERE status = 'pending';

-- Cogfy Tables: a definição das colunas fica em JSON; cada registro guarda os valores em JSON.
CREATE TABLE IF NOT EXISTS collections (
  name    text PRIMARY KEY,
  columns jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS records (
  id         serial PRIMARY KEY,
  collection text NOT NULL REFERENCES collections(name),
  data       jsonb NOT NULL DEFAULT '{}',
  manual     text[] NOT NULL DEFAULT '{}', -- células corrigidas por humano
  cells      jsonb NOT NULL DEFAULT '{}',  -- status de cada célula no último cálculo
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- =====================================================================
-- Parte 3: conexões (credenciais por workspace), créditos e tasks.
-- =====================================================================

-- Conexão = uma credencial com nome, como "Indigo Hive" na OpenAI.
-- O segredo (chave de API) fica CRIPTOGRAFADO (AES-256-GCM) em config_encrypted.
-- config_hint guarda só o que pode aparecer na tela: modelo, URL, últimos 4 caracteres.
CREATE TABLE IF NOT EXISTS connections (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider         text NOT NULL,           -- openai, groq, compatible, demo
  name             text NOT NULL UNIQUE,
  config_encrypted text NOT NULL,
  config_hint      jsonb NOT NULL DEFAULT '{}',
  enabled          boolean NOT NULL DEFAULT true,
  is_default       boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now()
);
-- No máximo uma conexão padrão por provedor (índice único parcial).
CREATE UNIQUE INDEX IF NOT EXISTS connections_one_default ON connections (provider) WHERE is_default;

-- Custo por conexão: cada chamada registra qual conexão atendeu.
ALTER TABLE llm_usage ADD COLUMN IF NOT EXISTS connection_id uuid;
ALTER TABLE llm_usage ADD COLUMN IF NOT EXISTS connection_name text;
ALTER TABLE llm_usage ADD COLUMN IF NOT EXISTS credits int NOT NULL DEFAULT 0;

-- O workspace (um só, neste projeto): saldo de créditos e contagem de tasks.
CREATE TABLE IF NOT EXISTS workspace (
  id          int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  name        text NOT NULL DEFAULT 'Clínica Exemplo',
  credits     bigint NOT NULL DEFAULT 100000,
  tasks_used  int NOT NULL DEFAULT 0,
  tasks_limit int NOT NULL DEFAULT 100000
);
INSERT INTO workspace (id) VALUES (1) ON CONFLICT DO NOTHING;

-- =====================================================================
-- Parte 4: guardrails e teste adversarial.
-- =====================================================================

-- Cada decisão de guardrail em tráfego real (vira o relatório de compliance).
CREATE TABLE IF NOT EXISTS guardrail_events (
  id              bigserial PRIMARY KEY,
  conversation_id uuid,
  assistant_id    text,
  module          text NOT NULL,   -- injection, promptLeak, scope, strict, untrusted, leakOutput, pii
  rule            text NOT NULL,
  action          text NOT NULL,   -- bloqueado, registrado, mascarado
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- Cada execução do teste adversarial de um assistente.
CREATE TABLE IF NOT EXISTS redteam_runs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assistant_id text NOT NULL,
  status       text NOT NULL DEFAULT 'running',  -- running, done, failed
  config       jsonb NOT NULL,                   -- foto da configuração testada
  summary      jsonb,
  results      jsonb,
  error        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz
);
CREATE INDEX IF NOT EXISTS redteam_runs_by_assistant ON redteam_runs (assistant_id, created_at DESC);

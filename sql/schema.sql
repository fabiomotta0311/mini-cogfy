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

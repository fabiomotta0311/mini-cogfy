# mini-cogfy

Uma versão pequena, feita para estudo, do motor de agentes do **Cogfy**, a plataforma de IA da Indigo Hive.
A especificação veio do vídeo em que o CTO, Fernando Kuteken, mostra o "chat engine" por dentro, e do que o app deles revela em material público.

A ideia é poder dizer na entrevista técnica: *"construí uma versão pequena do motor de vocês, com a mesma stack"*.

**Stack (a mesma do Cogfy):**
- **Backend:** Node.js, TypeScript, Express 5, Socket.IO, PostgreSQL com `pg` e SQL à mão (sem ORM), Zod, Vitest e Docker Compose.
- **Busca:** Typesense, com busca vetorial e híbrida.
- **Frontend:** React, Vite, React Router, TanStack Query, Tailwind, React Flow e Recharts.

---

## 1. A ideia em uma frase

Uma mensagem atravessa uma **pilha de middlewares**, como as camadas de uma cebola. Cada camada faz uma coisa e chama `next()`. Quando o modelo responde, a execução **volta** pelas mesmas camadas, em ordem inversa.

```ts
{
  name: 'exemplo',
  async run(ctx, next, step) {
    // ... IDA (antes do modelo)
    await next();          // desce para a próxima camada
    // ... VOLTA (depois do modelo)
  }
}
// Não chamar next() = parar a pilha aqui (curto-circuito).
```

É o desenho do **Koa**. A diferença: aqui `next()` pode ser chamado **mais de uma vez**, e é isso que deixa o ciclo de ferramentas simples.

---

## 2. Arquitetura

### A pilha de um assistente (montada a partir do JSON dele)

```
 Mensagem (painel, POST /conversations/:id/messages, ou fila do webhook do WhatsApp)
   │
   ▼ IDA                                                              ▲ VOLTA
 errorHandler      try/catch em volta de tudo → "erro inesperado"
  persist          (VOLTA) grava as mensagens + avisa a tela via Socket.IO
   humanGate       conversa na fila / com atendente? bot fica quieto ■
    rateLimit      N mensagens por minuto por conversa                ■
     credits       workspace sem créditos/tasks? avisa e para          ■
 ─ ─ ─ ─ ─ ─ ─ ─ ─ daqui para baixo vem dos PLUGINS do assistente ─ ─ ─ ─ ─ ─
     assistant:triagem
      transcribe   (IDA) áudio → texto
      speaker      (VOLTA) texto → voz          [plugin speaker]
      followUp     (VOLTA) agenda job para daqui a 30 min
      reply(/help) resposta fixa sem modelo                           ■
      instructions override: prompt do assistente
      instructions append: "o nome é X", só se a coluna name existir  [plugin contact]
      history      últimas N mensagens e/ou últimas X horas
      routingAgents  modelo escolhe: medico | farmacia | nenhuma
        └─▶ assistant:medico ... (a pilha do especialista roda AQUI DENTRO)
      standaloneQuestion  "e aos sábados?" → "horário da clínica aos sábados?"
      retrieval    RAG: Postgres+cosseno ou Typesense híbrido
      tools        clock, contact, botões, atendente, HTTP, MCP… ↺ next() de novo
      fallback ┌ llm:openai   ✗ falhou?
               └ llm:groq     ✓ tenta o próximo
```

Cada etapa vai para o **trace** (nome, entrada, saída, erro, ms). O painel desenha o trace com o recuo da cebola.

### Peças em volta do motor

```
             ┌──────────── Painel React (web/) ────────────┐
             │ Chat+trace · Assistentes (React Flow + JSON)│
             │ Atendimento · Custos · Tabelas · Conexões   │
             └──────┬───────────────────────▲──────────────┘
               HTTP │                       │ Socket.IO (message, trace, routed, conversationUpdated)
             ┌──────▼───────────────────────┴──────────────┐
 WhatsApp ──▶│ Express (src/app.ts)                        │
  webhook    │  └─ dedupe(wamid) → fila jobs ─▶ worker ────┼──▶ motor (pilha) ──▶ OpenAI / Groq / demo
             │                                  (retry)    │         │
             └───────────┬─────────────────────────────────┘         ├──▶ servidor MCP (stdio)
                         │                                           ├──▶ APIs HTTP (ViaCEP…)
                ┌────────▼────────┐   ┌──────────────┐               └──▶ Typesense
                │ Postgres (pg)   │   │ Typesense    │
                │ conversas, msgs,│   │ FAQ com      │
                │ traces, custo,  │   │ vetores      │
                │ jobs, tabelas,  │   └──────────────┘
                │ conexões (AES), │
                │ créditos        │
                └─────────────────┘
```

---

## 3. Como rodar

Pré-requisitos: Node 20+ e Docker. **Não precisa de chave de API**: sem chave, tudo usa o provedor **demo** (regras fixas, sem rede), embeddings locais, transcrição simulada e uma voz de mentira (um bipe).

```powershell
cd D:\Claude\profile-pro\estudos\mini-cogfy
npm install
```

```powershell
docker compose up -d
```

```powershell
npm run db:setup
```

```powershell
npm run typesense:index
```

```powershell
npm run build:web
```

```powershell
npm run dev
```

Abra **http://localhost:3000**.

- `npm test` roda os 53 testes, sem banco e sem chave.
- `npm run typecheck` confere os tipos do backend e do painel.
- Para mexer no painel com recarga automática: deixe o `npm run dev` rodando e, noutro terminal, rode `npm run web`. Depois abra http://localhost:5173.

**Com chave, jeito 1 (pela tela, como no Cogfy):** abra **Conexões**, clique em **+ Conectar** na OpenAI (ou Groq, ou "Compatível com OpenAI" para Maritaca/Ollama), cole a chave e salve. Ela vai criptografada para o Postgres e passa a atender os assistentes e as tabelas. O botão **testar** confere se a chave funciona.

**Com chave, jeito 2 (pelo arquivo):** copie `.env.example` para `.env` e preencha `OPENAI_API_KEY` (e, se quiser, `GROQ_API_KEY`). A chave do `.env` também liga os embeddings, a transcrição (Whisper) e a voz (TTS). Uma conexão padrão na tela tem prioridade sobre o `.env` para o modelo. O `.env` e a pasta `.data/` (onde fica a chave mestra gerada) estão fora do git.

---

## 4. Tour pelo painel

| Tela | O que fazer | O que observar |
|---|---|---|
| **Chat + trace** | Use as sugestões: `/help`, `meu nome é Ana`, `onde fica a clínica?` e depois `e aos sábados?`, `qual a dose do remédio?`, `quais médicos de cardiologia?`, `quero agendar`, `meu CEP é 30130-010`, `quero falar com um atendente`. Marque **como áudio** antes de enviar | Clique na sua mensagem para abrir o trace e numa etapa para ver a entrada e a saída. O roteamento aparece como `assistant:medico` dentro de `routingAgents`. Os botões de resposta são clicáveis. No modo áudio, a resposta vem com um player |
| **Assistentes** | Escolha a Triagem e edite o JSON. Troque `"models"` para `["quebrado","groq"]` ou o `engine` do rag para `"typesense"`, ou apague um plugin | O diagrama (React Flow) mostra a pilha remontada. Se o JSON estiver errado, o **Zod** recusa e diz onde está o erro |
| **Atendimento** | Depois de "quero falar com um atendente", clique em **Assumir**, responda e **Devolva ao bot** | Em tempo real (Socket.IO), a mensagem do atendente aparece no chat. Enquanto a conversa está com humano, o bot não responde |
| **Custos e jobs** | Mande mensagens e volte aqui | Os tokens são agrupados por hora ou dia e por provedor. A fila mostra os follow-ups agendados e as tentativas de cada job |
| **Conexões** | Crie uma conexão (marque **modo simulado** se não tiver chave), torne-a padrão, desligue e ligue, clique em **testar**. Depois clique em **zerar (testar bloqueio)** e mande uma mensagem no chat | A tabela "Quem atende cada nome" muda na hora. Em Custos, escolha **por conexão**. O rodapé de **Créditos e Tasks** cai a cada mensagem, em tempo real. Sem créditos, o trace mostra `credits` barrando antes do modelo |
| **Tabelas** | Adicione um lead com "quero desconto" e corrija uma célula com duplo clique | `fase` é classificada por IA, `modelo` sai da fase e `resposta` usa **o modelo da coluna**. A célula corrigida à mão fica travada, e as colunas que dependem dela usam o valor corrigido |

---

## 5. Roteiro de estudo, arquivo por arquivo

### Parte 1: o motor (comece aqui)
1. **`src/engine/types.ts`**: o contrato (`ChatContext`, `Middleware`, `TraceStep`, `Services`).
2. **`src/engine/compose.ts`**: **o mais importante.** São cerca de 40 linhas que montam a cebola e gravam o trace.
3. **`test/compose.test.ts`**: a ordem de ida e volta, o curto-circuito, o errorHandler e a pegadinha do CTO (`reply` antes ou depois do `rateLimit`).
4. **`src/engine/run.ts`** e **`src/engine/model.ts`**: uma rodada, e toda chamada a modelo passando por um lugar só, o que permite contar o custo.
5. **`src/middlewares/`**, nesta ordem:
   - `errorHandler`, `reply` e `rateLimit`
   - `instructions`
   - `persist` (só age na volta)
   - `history` (janela por mensagens e por horas)
   - `llm`
   - **`tools`** (o ciclo de ferramentas e o `endsTurn`)
   - `fallback` e `group` (uma pilha dentro da pilha)
   - `classify`
6. **`src/agent.ts`**: uma pilha escrita direto em código, com persona por grupo, como no vídeo. Os testes de `test/engine.test.ts` usam esta pilha.

### Parte 2: o produto em volta do motor
7. **`src/assistants/schema.ts`**: a configuração de um assistente em Zod, com os 13 tipos de plugin.
8. **`src/assistants/build.ts`**: **como os plugins viram middlewares e ferramentas.** Leia junto com `catalog.ts`.
9. **`src/middlewares/routingAgents.ts`**: a delegação entre agentes, ou seja, a pilha do especialista rodando dentro da pilha da triagem.
10. **`src/middlewares/standaloneQuestion.ts`**, **`src/rag/retriever.ts`** e **`src/rag/embedder.ts`**: o RAG completo, com Postgres e com Typesense híbrido.
11. **`src/middlewares/audio.ts`** e **`src/services/audio.ts`**: transcrição na ida e voz na volta (Whisper e TTS, ou as versões falsas).
12. **`src/tools.ts`**, **`src/plugins/http.ts`**, **`src/plugins/mcp.ts`** e **`scripts/mcp-demo-server.ts`**: ferramentas, a ferramenta HTTP configurável e o cliente e o servidor MCP.
13. **`src/middlewares/humanGate.ts`**: a fila de atendimento humano. As rotas `take`, `release` e `agent-messages` ficam em `src/app.ts`.
14. **`src/queue/queue.ts`** e **`src/queue/handlers.ts`**: a fila no Postgres com `FOR UPDATE SKIP LOCKED`, as novas tentativas com espera e o follow-up que respeita a janela de 24 h.
15. **`src/whatsapp.ts`**: o webhook, a assinatura HMAC, a idempotência, áudio, botões, templates e a janela de 24 h.
16. **`src/tables/`**: o Cogfy Tables, com dependências (ordenação topológica), condição, humano no meio e modelo variável.
17. **`src/connections/`**: conexões. `crypto.ts` (AES-256-GCM e a chave mestra), `catalog.ts` (os cartões), `service.ts` (criar, padrão, testar, `reload()` para o registro). Leia junto com `src/providers/registry.ts` (como um nome vira uma conexão) e `src/middlewares/credits.ts` + o fim de `src/engine/run.ts` (créditos e tasks).
18. **`src/store/`** e **`sql/schema.sql`**: SQL à mão no estilo do `pg-script` (`sql.ts`) e a mesma interface em memória para os testes.
19. **`src/app.ts`** e **`src/server.ts`**: as rotas Express com validação Zod, as salas do Socket.IO e o worker.
20. **`web/src/`**: o painel. Comece por `main.tsx` (router e query) e depois leia `pages/Chat.tsx` e `components.tsx` (`TraceView`).

### Exercícios para treinar
- Um plugin `businessHours` que, fora do horário comercial, responde com uma mensagem fixa e não chama o modelo.
- Guardar o resultado de cada ferramenta numa coluna do contato (memória estruturada genérica).
- Rotação da chave mestra: decifrar todas as conexões com a chave antiga e cifrar de novo com a nova, numa transação.
- Créditos com reserva: reservar créditos antes da rodada e acertar no fim (hoje um saldo de 1 pode virar -3 numa rodada grande).
- Um eval simples: uma lista de perguntas com a resposta esperada, rodar no motor com o provedor real e medir a taxa de acerto. É um tema que vale estudar.
- Trocar o rate limit em memória por Postgres ou Redis, pensando em várias instâncias.
- Um bloco "JavaScript Code" no Tables. Pense em como isolar o código do cliente (`isolated-vm`, outro processo, Lambda).

---

## 6. Ligação com o Cogfy

| Aqui | No Cogfy (vídeo e produto) |
|---|---|
| `compose()` + `Middleware` | Chat engine: middlewares que chamam o próximo, com ida e volta |
| trace + tela Chat | **Inspeção** de cada mensagem: requisição, resposta e tempo de cada etapa |
| `errorHandler`, `rateLimit`, `reply` | Error handler, Rate limit, Reply, e a discussão da **ordem** |
| `transcribe` / `speaker` (merge/append) | Transcribe audio na ida, Generate speech/Speaker na volta |
| `instructions` (override/append + condição) | Middleware de instruções |
| plugin `contact` | **Memória estruturada**: o nome numa coluna. *"Usar software para tornar a IA mais determinística"* |
| `history` (mensagens/horas) | Janela de contexto por número de mensagens ou por horas |
| `standaloneQuestion` | Middleware "Standalone Question" |
| `retrieval` + Typesense | Collection retrieval e o plugin "Typesense RAG" (busca híbrida) |
| `tools` (+ `endsTurn`) | Tool Call e Tool Result; "que horas são?" grava 4 mensagens |
| plugin `replyButtons` | Plugin "Reply Buttons" (botões interativos do WhatsApp) |
| plugin `httpRequest` | Plugin "HTTP Request" |
| plugin `mcp` | Plugin "MCP Server" que fornece ferramentas ao assistente |
| `fallback` + registro de provedores | Downstream fallback (OpenAI, Groq, Maritaca...) |
| `classify` + `group` (em `agent.ts`) | Grupos de middlewares com condição por persona |
| `routingAgents` | Plugin "Routing Agents" (caso Onde Ir, da Unimed-BH) |
| `humanGate` + `assignConversation` + tela Atendimento | "Service Queues" e "Assign Conversation" |
| `followUp` + fila + janela de 24 h | Gatilho "Follow Up" e a regra de template da Meta |
| fila de jobs com retry | "Erros nos workflows: novas tentativas e espera entre elas" |
| `llm_usage` + tela Custos | Custo por chave de API, por hora e dia, por conexão e por provedor |
| `src/connections/` + tela Conexões | Configurações → Conexões: credenciais nomeadas por provedor, uma "(Padrão)", liga/desliga |
| `credits` + rodapé | "Credits 100.000" e "Tasks 22 / 100K" no rodapé do app |
| `src/tables/` + tela Tabelas | Cogfy Tables: coleções, colunas, operações, condição, humano no meio, "tudo é variável" |
| assistentes em JSON + Zod + tela Assistentes | Tela de configuração do assistente (instruções, modelos, reasoning effort, plugins) |
| Socket.IO | Chat em tempo real (`wss://messenger-api.cogfy.com`) |
| React Flow | O editor visual de workflows deles |

**Fora de propósito:** editor de fluxos de verdade (aqui o React Flow só desenha a pilha), WhatsApp Flows e data exchange, Embedded Signup, login (Entra ID), i18n, Sentry e PostHog, e deploy na AWS. São bons assuntos para dizer "eu faria assim".

---

## 7. Frases prontas para a entrevista

- "O motor é uma cebola: `compose` vira uma cadeia de `next()`. A ordem é a configuração, e tenho um teste mostrando que `reply` antes do `rateLimit` libera o `/help`."
- "Os plugins são só fábricas: cada um devolve middlewares, ferramentas ou as duas coisas. O assistente é um JSON validado com Zod, e a pilha é remontada quando ele muda."
- "O Routing Agents roda a pilha do especialista **dentro** da pilha da triagem. A persistência fica na parte de fora, então nada é gravado duas vezes."
- "O ciclo de ferramentas é o middleware de tools chamando `next()` de novo, com um limite de rodadas. Ferramenta com `endsTurn`, como a de botões, encerra a rodada sem uma segunda chamada ao modelo."
- "O webhook do WhatsApp responde 200 na hora, confere o HMAC, deduplica pelo `wamid` e põe a mensagem numa fila no Postgres com `SKIP LOCKED` e novas tentativas com espera."
- "Follow-up: antes de enviar, confiro se o usuário respondeu e se a janela de 24 h está aberta. Se fechou, só template aprovado."
- "Toda chamada a modelo passa por um `callModel`, que registra os tokens. O custo sai por provedor, por hora."
- "Conexão é credencial com nome no workspace. A chave entra pela API, é cifrada com AES-256-GCM e nunca volta: a tela só vê `••••1234`. O registro de provedores resolve `openai` para a conexão padrão ligada, e cada chamada grava qual conexão atendeu, daí o custo por conexão."
- "Créditos: o débito é um `UPDATE ... SET credits = credits - x` atômico no fim da rodada, e o middleware `credits` barra antes do modelo quando o saldo acaba."
- "No Tables, as colunas são ordenadas por dependência (ordenação topológica). A célula corrigida à mão trava, e o modelo de um prompt pode vir de outra coluna."

---

## 8. WhatsApp com o número de teste da Meta (opcional)

1. Crie um app em developers.facebook.com e adicione o produto WhatsApp. A Meta dá um número de teste gratuito.
2. Ponha no `.env` o `WHATSAPP_PHONE_NUMBER_ID`, o `WHATSAPP_ACCESS_TOKEN` (temporário), um `WHATSAPP_VERIFY_TOKEN` escolhido por você e, se quiser conferir a assinatura, o `WHATSAPP_APP_SECRET`.
3. Exponha a porta 3000 com um túnel (ngrok ou cloudflared) e configure o webhook como `https://SEU-TUNEL/webhooks/whatsapp`, assinando o campo `messages`.
4. Cadastre o seu celular como destinatário autorizado e mande texto, áudio ou clique nos botões.

Sem token, o servidor só mostra no console o que mandaria. Os payloads de exemplo estão em `test/whatsapp.test.ts`.

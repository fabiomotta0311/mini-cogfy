# mini-cogfy

Uma versão pequena, feita para estudo, do **chat engine** do Cogfy, a plataforma de agentes de IA da Indigo Hive.
A especificação veio do vídeo em que o CTO, Fernando Kuteken, mostra o motor por dentro.

A ideia é poder dizer na entrevista técnica: *"construí uma versão pequena do motor de vocês, com a mesma stack"*.

**Stack:** Node.js, TypeScript, Express, PostgreSQL com o driver `pg` e SQL escrito à mão (sem ORM), Vitest e Docker Compose. É a mesma do Cogfy.

---

## 1. A ideia em uma frase

Uma mensagem atravessa uma **pilha de middlewares**, como as camadas de uma cebola. Cada camada faz uma coisa e chama `next()`. Quando o modelo responde, a execução **volta** pelas mesmas camadas, em ordem inversa.

```ts
// Um middleware é só isto:
{
  name: 'exemplo',
  async run(ctx, next, step) {
    // ... código da IDA (antes do modelo)
    await next();          // desce para a próxima camada
    // ... código da VOLTA (depois do modelo)
  }
}
// Se não chamar next(), a pilha para aqui (curto-circuito).
```

É o mesmo desenho do **Koa** (e do Express, só que com volta). A diferença: aqui `next()` pode ser chamado **mais de uma vez**. É isso que deixa o ciclo de ferramentas simples.

---

## 2. Arquitetura (a pilha montada em `src/agent.ts`)

```
 Mensagem do usuário (POST /conversations/:id/messages  ou  webhook do WhatsApp)
   │
   ▼  IDA                                                         ▲  VOLTA
 ┌───────────────────────────────────────────────────────────────────────────┐
 │ errorHandler     try/catch em volta de tudo → "erro inesperado"           │
 │ ┌───────────────────────────────────────────────────────────────────────┐ │
 │ │ persist        (age na VOLTA) grava as mensagens no Postgres          │ │
 │ │ ┌───────────────────────────────────────────────────────────────────┐ │ │
 │ │ │ reply(/help)   resposta fixa, sem modelo           ■ pode parar   │ │ │
 │ │ │ rateLimit      5 msgs/min por conversa             ■ pode parar   │ │ │
 │ │ │ instructions   override: prompt base                              │ │ │
 │ │ │ instructions   append: "o nome é X", só se a coluna name existe   │ │ │
 │ │ │ history        últimas 10 mensagens do Postgres                   │ │ │
 │ │ │ classify       modelo diz a persona: medico | farmaceutico        │ │ │
 │ │ │ group:medico        (só se persona = medico)  → instructions      │ │ │
 │ │ │ group:farmaceutico  (só se persona = farm.)   → instructions      │ │ │
 │ │ │ retrieval      RAG na tabela faq (cosseno, maxCount, minSimil.)   │ │ │
 │ │ │ tools          getDate, setUserName — repete next() se preciso ↺  │ │ │
 │ │ │ fallback ┌ llm:openai  ✗ falhou?                                  │ │ │
 │ │ │          └ llm:groq    ✓ tenta o próximo                          │ │ │
 │ │ └───────────────────────────────────────────────────────────────────┘ │ │
 │ └───────────────────────────────────────────────────────────────────────┘ │
 └───────────────────────────────────────────────────────────────────────────┘
   │
   ▼  ctx.trace (cada etapa: nome, entrada, saída, ms) → tabela traces
      GET /conversations/:id/messages/:mid/trace   ← a "inspeção" do vídeo
```

O **contexto** (`ctx`) é o objeto que viaja pela pilha. Cada middleware lê e escreve nele:
`systemPrompt`, `history`, `newMessages` (tudo o que nasce nesta rodada), `tools`, `state.persona`, `reply` e `trace`.

### O ciclo de ferramentas ("que horas são?")

```
tools ──next()──▶ llm  → modelo devolve tool_call getDate (sem texto)
tools executa getDate, grava o resultado como mensagem "tool"
tools ──next()──▶ llm  → modelo responde "São 17h33"
```

Resultado: **4 mensagens gravadas** (user → assistant com tool_call → tool → assistant), exatamente como no vídeo.
No trace, o `llm` aparece **duas vezes**.

---

## 3. Como rodar

Pré-requisitos: Node 20+ e Docker.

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
npm test
```

```powershell
npm run dev
```

Abra http://localhost:3000. Do lado esquerdo fica o chat. Do lado direito aparece o **trace** de cada mensagem: clique numa mensagem sua para vê-lo.

**Sem chave de API**, tudo funciona com o **provedor demo** (`src/providers/demo.ts`), um "cérebro" de regras fixas que não usa rede. Os embeddings também ficam locais (`LocalEmbedder`).
**Com chave**, copie `.env.example` para `.env` e preencha `OPENAI_API_KEY` (e, se quiser, `GROQ_API_KEY`). Chaves só no `.env`, que fica fora do git.

Mensagens para testar:

| Mensagem | O que observar no trace |
|---|---|
| `/help` | `reply(/help)` para a pilha; o modelo nem é chamado |
| `meu nome é Ana` | `tools` chama `llm` duas vezes; `setUserName` grava na coluna `contacts.name` |
| `tudo bem?` | `instructions(append: nome)` agora injeta "O nome do usuário é Ana" |
| `que horas são?` | ciclo de ferramenta com `getDate` |
| `onde fica a clínica?` | `retrieval` mostra a pergunta da FAQ encontrada e o score |
| `qual a dose do remédio?` | `classify` devolve `farmaceutico`; `group:medico` é pulado |
| 6 mensagens seguidas em 1 minuto | `rateLimit` bloqueia; o `/help` continua livre |

Para ver o **fallback**: ponha `FORCE_PRIMARY_FAILURE=true` no `.env`. O primeiro provedor falha de propósito, e o trace mostra `llm:primario-quebrado ✗` e depois o reserva respondendo.

### API

| Método e rota | Para quê |
|---|---|
| `POST /conversations` | cria conversa + contato → `{ conversationId }` |
| `POST /conversations/:id/messages` `{ "text": "..." }` | roda o motor → `{ messageId, reply }` |
| `GET /conversations/:id/messages` | todas as mensagens gravadas (inclui `tool`) |
| `GET /conversations/:id/messages/:mid/trace` | a inspeção: cada etapa com entrada, saída e ms |
| `GET /webhooks/whatsapp` | verificação da Meta (`hub.challenge`) |
| `POST /webhooks/whatsapp` | mensagens do WhatsApp (idempotente pelo `wamid`) |

---

## 4. Roteiro de estudo, arquivo por arquivo

Siga esta ordem. Cada arquivo é curto e comentado.

1. **`src/engine/types.ts`**: o contrato. `ChatContext`, `Middleware`, `TraceStep` e o formato das mensagens, igual ao da OpenAI.
2. **`src/engine/compose.ts`**: **o mais importante.** São cerca de 30 linhas que transformam a lista em cebola e gravam o trace. Entenda `dispatch(i)` e por que `next()` pode ser chamado de novo.
3. **`test/compose.test.ts`**: prova a ordem ida/volta, o curto-circuito, o errorHandler e a pegadinha do CTO: `reply` antes ou depois do `rateLimit`.
4. **`src/engine/run.ts`**: uma "rodada". Cria o contexto, roda a pilha e grava o trace.
5. **`src/middlewares/`**, nesta ordem:
   - `errorHandler.ts`, `reply.ts` e `rateLimit.ts`: o básico de ida e curto-circuito.
   - `instructions.ts`: os modos override e append e a condição `when`.
   - `persist.ts`: um middleware que só age **na volta** (com `finally`).
   - `history.ts`: por que tirar as mensagens de ferramenta do histórico.
   - `llm.ts`: o centro da cebola; monta o pedido ao modelo.
   - `tools.ts`: **o ciclo de ferramentas.** Leia junto com o primeiro teste de `test/engine.test.ts`.
   - `fallback.ts` e `group.ts`: grupos, ou seja, uma mini-pilha dentro da pilha (`compose` reaproveitado).
   - `classify.ts`: classificador que valida a resposta do modelo contra a lista de categorias.
   - `retrieval.ts`: RAG sem framework, com o cosseno em `src/rag/embedder.ts`.
6. **`src/tools.ts`**: ferramentas com JSON Schema e a "memória estruturada" (`setUserName`).
7. **`src/agent.ts`**: a configuração. Mude a ordem, rode `npm test` e veja o que quebra.
8. **`src/providers/`**: `openai.ts` (fetch puro e compatível com o Groq trocando a `baseUrl`), `fake.ts` (testes) e `demo.ts`.
9. **`src/store/`**: `sql.ts` (helper de template no estilo do `pg-script`), `pg.ts` (SQL à mão, transação, `ON CONFLICT`) e `memory.ts`, a mesma interface usada nos testes.
10. **`sql/schema.sql`**: as tabelas.
11. **`src/whatsapp.ts`** e **`test/whatsapp.test.ts`**: verificação, assinatura HMAC e idempotência.
12. **`src/server.ts`**: as rotas Express, que só ligam tudo.

**Exercícios** (bons para treinar antes da entrevista):
- Escreva um middleware `transcribeAudio` que, na ida, troca `ctx.input` por um texto fixo quando a mensagem "é áudio".
- Escreva um `generateSpeech` que age **na volta** e acrescenta `[áudio]` ao `ctx.reply`.
- Ponha uma ferramenta `handoffToHuman` dentro do `group:medico` apenas.
- Troque o `rateLimit` em memória por uma tabela no Postgres. Pense em como ficaria com várias instâncias.
- Adicione o passo de "standalone question" no `retrieval`: reescrever a pergunta usando o histórico antes de gerar o embedding.

---

## 5. Ligação com o Cogfy

| Aqui | No Cogfy (vídeo / produto) |
|---|---|
| `compose()` + `Middleware` | O chat engine: middlewares que chamam o próximo, com ida e volta |
| `ctx.trace` + rota `/trace` | A **inspeção** de cada mensagem: requisição, resposta e tempo de cada etapa |
| `errorHandler` | "Error handler": responde "erro inesperado" |
| `rateLimit` / `reply` | Rate limit e Reply, com a discussão da **ordem** (`/help` livre ou não) |
| `instructions` (override/append + `when`) | Middleware de instruções com modo e condição |
| `setUserName` + `instructions(append: nome)` | **Memória estruturada**: o nome vai para uma coluna e volta ao prompt só quando existe. *"Usar software para tornar a IA mais determinística."* |
| `history` | Últimas N mensagens |
| `retrieval` + tabela `faq` | Collection retrieval: vetores, máximo de itens, similaridade mínima, sobre uma coleção de P&R pré-processada |
| `tools` | Ciclo de ferramentas; "que horas são?" grava 4 mensagens |
| `fallback` | Downstream fallback entre provedores (OpenAI, Groq, Maritaca...) |
| `classify` + `group` | Grupos com condição por persona. Um número de WhatsApp atende vários perfis (caso Onde Ir, da Unimed-BH) |
| `persist` | Persistência obrigatória, na volta |
| `PgStore` + `sql\`\`` | Postgres com SQL à mão; o CTO mantém o `pg-script` |
| `whatsapp.ts` | Canal WhatsApp Cloud API: webhook, verificação e idempotência |

**O que ficou de fora**, de propósito: transcrição de áudio, geração de voz, custo por chave, filas, Socket.IO, Typesense ou pgvector, frontend em React e editor de fluxo. São bons assuntos para dizer "eu faria assim" na entrevista.

---

## 6. Frases prontas para a entrevista

- "O motor é uma cebola: `compose` vira uma cadeia de `next()`. A ordem é a configuração, e eu tenho um teste mostrando que `reply` antes do `rateLimit` libera o `/help`."
- "O ciclo de ferramentas é só o middleware de tools chamando `next()` de novo enquanto o modelo pedir ferramenta, com um limite de rodadas para não entrar em loop."
- "Fallback e roteamento por persona são o mesmo conceito: um **grupo** de middlewares, que é uma pilha dentro da pilha."
- "Para observabilidade, o próprio `compose` registra cada etapa: entrada, saída, erro e milissegundos."
- "No webhook do WhatsApp: respondo 200 na hora, confiro a assinatura HMAC e uso o `wamid` com `ON CONFLICT DO NOTHING` para ser idempotente, porque a Meta reenvia."
- "Os testes usam um provedor falso que grava os pedidos. Assim eu confiro exatamente o que o modelo recebeu, sem gastar token."

---

## 7. WhatsApp com o número de teste da Meta (opcional)

1. Crie um app em developers.facebook.com e adicione o produto WhatsApp. A Meta dá um número de teste gratuito.
2. Copie o *Phone number ID* e o token temporário para o `.env` (`WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`). Escolha um `WHATSAPP_VERIFY_TOKEN`.
3. Exponha a porta 3000 com um túnel (ngrok ou cloudflared) e configure o webhook como `https://SEU-TUNEL/webhooks/whatsapp`, com o mesmo verify token. Assine o campo `messages`.
4. Adicione o seu celular como destinatário autorizado e mande uma mensagem para o número de teste.

Sem token, o servidor só mostra no console a resposta que mandaria. Dá para testar com `curl`, mandando um payload igual ao de `test/whatsapp.test.ts`.

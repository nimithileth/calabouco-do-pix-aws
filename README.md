# 🏰 Calabouço do Pix — O Mercado Subterrâneo de RPG

Loja de jogos RPG 100% serverless na AWS, com back-end orientado a eventos, infraestrutura em CDK TypeScript, busca semântica por IA e chatbot RAG com Amazon Bedrock.

🔗 **Loja pública:** [https://d3eiz2ykv9d06r.cloudfront.net](https://d3eiz2ykv9d06r.cloudfront.net)  
🔗 **Endpoint da API:** [https://bmue0jvxf4.execute-api.us-east-1.amazonaws.com](https://bmue0jvxf4.execute-api.us-east-1.amazonaws.com)

[![CI](https://github.com/nimithileth/calabouco-do-pix-aws/actions/workflows/ci.yml/badge.svg)](https://github.com/nimithileth/calabouco-do-pix-aws/actions/workflows/ci.yml)

---

## 🏗️ Arquitetura completa

```mermaid
flowchart TD
    Cliente -->|HTTPS| CF[CloudFront + OAC]
    CF --> S3[S3 Bucket Privado]
    Cliente -->|Login/Cadastro| Cognito
    Cliente -->|GET /products| APIGW[API Gateway HTTP]
    Cliente -->|POST /orders + JWT| APIGW
    Cliente -->|GET /orders JWT| APIGW
    Cliente -->|GET /search?q=| APIGW
    Cliente -->|POST /chat| APIGW

    Cognito -.->|preSignUp trigger| AutoConfirm[Lambda: autoConfirmUser]
    APIGW --> GetProducts[Lambda: getProducts → DynamoDB Products]
    APIGW --> CreateOrder[Lambda: createOrder → Products + Orders + EventBridge]
    APIGW --> GetOrders[Lambda: getOrders → DynamoDB Orders GSI]
    APIGW --> SemanticSearch[Lambda: semanticSearch → Bedrock Titan Embed]
    APIGW --> ChatRag[Lambda: chatRag → Bedrock Nova Micro]

    CreateOrder -->|OrderCreated| EB[EventBridge CalaboucoEventBus]
    EB --> SQS[SQS CalaboucoOrdersQueue]
    SQS -->|batchSize=1| ProcessOrder[Lambda: processOrder → DynamoDB Orders]
    SQS -->|maxReceiveCount=3| DLQ[SQS DLQ]

    DLQ -->|alarm| SNS[SNS CalaboucoAlerts → E-mail]
    ProcessOrder -.->|errors alarm| SNS
    CreateOrder -.->|errors alarm| SNS
    SemanticSearch -.->|errors alarm| SNS
    ChatRag -.->|errors alarm| SNS
    APIGW -.->|5xx alarm| SNS
```

### Serviços AWS

| Serviço | Uso |
|---|---|
| **Amazon S3** | Bucket privado `BLOCK_ALL` com BucketDeployment |
| **Amazon CloudFront** | CDN com OAC, REDIRECT_TO_HTTPS, `ResponseHeadersPolicy` (X-Frame-Options: DENY, nosniff, Referrer-Policy) |
| **Amazon API Gateway HTTP** | 8 rotas (products, orders×4, search, chat) com CORS restrito ao domínio CloudFront; throttling `rateLimit=50 / burstLimit=100` no stage `$default` |
| **AWS Lambda (Node.js 22)** | 7 funções: getProducts, createOrder (timeout=15s), processOrder, getOrders, autoConfirmUser, semanticSearch, chatRag |
| **Amazon DynamoDB** | 2 tabelas (Products, Orders) Pay-per-Request com Point-in-Time Recovery; Orders com GSI `userEmail-createdAt-index` |
| **Amazon EventBridge** | Custom bus `CalaboucoEventBus`, regra `OrderCreated → SQS` |
| **Amazon SQS** | Fila principal + DLQ (maxReceiveCount=3, retenção 14 dias) |
| **Amazon Cognito** | UserPool com self-signup, JWT para POST/GET /orders, trigger preSignUp controlado por `ALLOW_AUTO_CONFIRM` |
| **Amazon Bedrock** | Titan Embed Text v2 (embeddings) + Nova Micro (chatbot RAG); IAM restrito aos ARNs dos dois modelos |
| **Amazon CloudWatch** | 6 alarmes: DLQ, processOrder, createOrder, semanticSearch, chatRag, 5xx API |
| **Amazon SNS** | Tópico `CalaboucoAlerts` com assinatura por e-mail |
| **AWS Budgets** | Budget mensal configurável com alertas a 80% e 100% |
| **AWS CDK (TypeScript)** | Stack única `InfraStack` em `infra/lib/infra-stack.ts` |

---

## 🔒 Segurança e hardening

### IAM do Bedrock restrito por ARN de modelo

A política `CalaboucoBedrockInvokePolicy` concede `bedrock:InvokeModel` apenas aos dois ARNs usados, em vez de `resources: ['*']`:

```
arn:aws:bedrock:<region>::foundation-model/amazon.titan-embed-text-v2:0
arn:aws:bedrock:<region>::foundation-model/<BedrockModelId>
```

### Throttling no API Gateway

O stage `$default` é criado explicitamente com `throttle: { rateLimit: 50, burstLimit: 100 }`. Isso protege os endpoints públicos `/chat` e `/search` (que chamam o Bedrock) contra abuso de custo — sem throttling um burst de requisições seria repassado diretamente ao modelo.

### Auto-confirm controlado por variável de ambiente

`autoConfirmUser.mjs` só define `autoConfirmUser = true` se `process.env.ALLOW_AUTO_CONFIRM === 'true'`. O CDK passa essa variável com um comentário explícito:

```typescript
environment: {
  // ⚠️  Remover (ou definir como 'false') antes de ir para produção real.
  ALLOW_AUTO_CONFIRM: 'true',
},
```

### Validação de payload em `createOrder`

- **Limite de itens:** o array `itens` é rejeitado com HTTP 400 se tiver mais de 50 entradas, antes de qualquer chamada ao DynamoDB.
- **Sanitização de `quantidade`:** `Math.max(1, Math.min(99, Math.floor(Number(item.quantidade) || 1)))` — sem negativos, zero, NaN ou valores absurdos.
- **Método de pagamento:** só `"cartao"` ou `"pix"` (omitido assume `"cartao"`); qualquer outro valor retorna HTTP 400 `Método de pagamento inválido.`.
- **DLCs e assinaturas:** o preço sempre vem do catálogo. DLC: `{ id: "3-bg3-deluxe" }` ou `{ produtoId, dlcId }`; só o primeiro hífen separa produto e DLC, porque o `dlcId` pode ter hífens. O servidor busca o produto pai e procura a DLC em `dlcs[]`. Assinatura: `{ id, planoId }`, com o plano procurado em `planos[]`; nome, preço e rótulo do plano vêm do catálogo. DLC ou plano inexistente retorna HTTP 400, e assinatura sem `planoId` também (o produto não tem preço próprio). Ids inválidos (`NaN`, zero, negativo, decimal) retornam 400 sem consultar o DynamoDB.

### Expiração de JWT no frontend

`obterUsuarioLogado()` em `auth.js` decodifica o payload do token com `atob` e verifica o campo `exp`. Se o token estiver expirado ou malformado, limpa `localStorage` e retorna `null`, evitando erros 401 silenciosos no checkout.

### Renderização Markdown segura no chat

`renderMarkdownSafe()` em `index.html` escapa HTML antes de processar qualquer substituição Markdown, prevenindo XSS. Links Markdown são renderizados com `rel="noopener noreferrer"` e apenas esquemas `https?://` são aceitos. URLs de produto soltas (fallback do modelo) viram `<a>Ver página do jogo</a>`.

### Log sanitizado em `getOrders`

`console.error` registra apenas `error.message`, sem o objeto SDK completo, impedindo que ARNs, nomes de tabela ou stack traces apareçam nos logs do CloudWatch.

---

## ⚖️ Decisões de trade-off (ambiente de portfólio/demo)

Estas escolhas são deliberadas para facilitar iteração e limpeza; seria necessário ajustá-las em produção real.

| Decisão | Justificativa de portfólio | O que mudar em produção |
|---|---|---|
| `removalPolicy: DESTROY` nas tabelas DynamoDB | Permite limpar toda a stack com `cdk destroy` sem resíduos | Trocar por `RETAIN` e adicionar alerta antes de qualquer deleção |
| `ScanCommand` em `getProducts` | 20 produtos não justificam GSI ou paginação; Scan em memória é <5ms e custo negligível | Paginação + índice por categoria se o catálogo crescer |
| `PutCommand` seguido de `PutEventsCommand` (não-atômico) | Fluxo simples para demo; falha no EventBridge após gravar deixa pedido em PENDING | Implementar Outbox Pattern: gravar o evento no DynamoDB e publicá-lo via DynamoDB Streams, garantindo exactly-once sem transação distribuída |
| `ALLOW_AUTO_CONFIRM: 'true'` no Cognito trigger | Elimina a etapa de verificação de e-mail para facilitar testes | Remover a variável (ou definir `'false'`) e ativar verificação real de e-mail |
| Embeddings em JSON estático (120 KB) | 20 produtos × 1536 dims — busca exaustiva por cosseno em memória leva <1 ms e custa zero | OpenSearch Serverless ou Pinecone se o catálogo ultrapassar ~1000 produtos |

---

## 🤖 IA com Amazon Bedrock (Desafio 2)

### 1. Enriquecimento do catálogo

O script `scripts/enrich-catalog.mjs` usa o modelo `amazon.nova-micro-v1:0` para adicionar campos semânticos a cada produto:

```
tags, sinopseExpandida, publicoAlvo, mecanicasPrincipais, estiloDeJogo, dificuldadePercebida
```

**Nunca inventa:** preço, estoque, avaliação, plataforma ou fatos não verificáveis. Os dados base são os de `scripts/products.json`.

```bash
# Com credenciais AWS activas:
node scripts/enrich-catalog.mjs

# Sem credenciais (usa fallback local):
node scripts/enrich-catalog.mjs --dry-run
```

Saída: `backend/data/products-enriched.json`

### 2. Busca semântica (GET /search?q=...)

O script `scripts/generate-embeddings.mjs` usa `amazon.titan-embed-text-v2:0` para vetorizar todos os 20 produtos a partir do catálogo enriquecido.

```bash
node scripts/generate-embeddings.mjs       # real
node scripts/generate-embeddings.mjs --dry-run  # vetores dummy para CI
```

Saída: `backend/data/catalog-embeddings.json` — empacotado com a Lambda (~120 KB), eliminando custo de banco vetorial para 20 itens.

A Lambda `backend/semanticSearch.mjs` recebe `GET /search?q=` e:
1. Valida a query (2–200 chars)
2. Gera embedding da query com Titan Embed
3. Calcula similaridade de cosseno contra os 20 vetores em memória
4. Retorna top-5 acima do threshold 0.25, ordenados por `score`
5. Fallback lexical automático se o Bedrock falhar, com `mode: "lexical_fallback"`

### 3. Chatbot RAG (POST /chat)

A Lambda `backend/chatRag.mjs` implementa RAG real sobre o catálogo:

**Modelos:**
- Embedding de retrieval: `EMBED_MODEL_ID = amazon.titan-embed-text-v2:0`
- Geração de resposta: `BEDROCK_MODEL_ID = amazon.nova-micro-v1:0` (configurável via parâmetro CDK)

**Anti-alucinação em duas camadas:**

1. **System prompt** com catálogo completo dos 20 jogos reais (nome, preço, link), regras explícitas contra inventar nomes/preços/descontos, instrução de usar somente links Markdown `[Nome](URL)` — nunca URLs soltas — e detecção determinística de intenção de preço ("mais barato", "mais caro", "abaixo de R$X").
2. **Validação pós-geração** (`validateResponse`): percorre todos os links `produto.html?id=N` na resposta, verifica que o ID existe no catálogo e que ao menos um token do nome do produto correspondente aparece no entorno do link. Um link com ID válido mas nome de outro jogo ao redor (mismatch) rejeita a resposta inteira e devolve uma mensagem de fallback segura.

**Variáveis de ambiente das Lambdas de IA:**

| Variável | Valor padrão |
|---|---|
| `EMBED_MODEL_ID` | `amazon.titan-embed-text-v2:0` |
| `BEDROCK_MODEL_ID` | `amazon.nova-micro-v1:0` |
| `AWS_REGION` | `us-east-1` |

**Documentação adicional:** [`docs/RELATORIO_AVALIACAO_IA.md`](docs/RELATORIO_AVALIACAO_IA.md)

---

## 🌐 GEO — Indexação e dados estruturados

| Arquivo | Conteúdo |
|---|---|
| `frontend/robots.txt` | Libera páginas públicas, bloqueia /checkout, /perfil, /login, /api/ |
| `frontend/sitemap.xml` | Home + produto.html com URL CloudFront |
| `frontend/llms.txt` | Resumo em Markdown para LLMs e agentes de comércio |
| `frontend/ucp-manifest.json` | Manifesto UCP com endpoints reais da API |
| `frontend/index.html` | JSON-LD `ItemList` com 20 produtos (gerado por `scripts/generate-jsonld.mjs`) |

**Documentação adicional:** [`docs/RELATORIO_GEO.md`](docs/RELATORIO_GEO.md)

---

## 📁 Estrutura do repositório

```text
calabouco-do-pix-aws/
├── .github/
│   └── workflows/
│       └── ci.yml              # CI: testa infra + backend + frontend + dry-runs
├── backend/                    # Lambdas Node.js (.mjs)
│   ├── autoConfirmUser.mjs     # preSignUp trigger, controlado por ALLOW_AUTO_CONFIRM
│   ├── chatRag.mjs             # POST /chat — Bedrock RAG + anti-alucinação
│   ├── createOrder.mjs         # POST /orders — preço server-side, limite 50 itens
│   ├── getOrders.mjs           # GET /orders e /orders/{id} — JWT, log sanitizado
│   ├── getProducts.mjs         # GET /products
│   ├── processOrder.mjs        # Consumidor SQS — batch loop + idempotência
│   ├── semanticSearch.mjs      # GET /search — embeddings + cosseno
│   ├── package.json
│   ├── data/
│   │   ├── products-enriched.json   # Catálogo enriquecido com IA
│   │   └── catalog-embeddings.json  # Vetores Titan Embed (gerado)
│   └── __tests__/
│       ├── autoConfirmUser.test.mjs  # 6 testes (inclui env var desabilitada)
│       ├── chatRag.test.mjs          # 32 testes (inclui mismatch id/nome e empate de preço)
│       ├── createOrder.test.mjs      # 50 testes (inclui quantidade, limite 50, metodoPagamento, DLC e assinatura)
│       ├── getOrders.test.mjs
│       ├── getProducts.test.mjs
│       ├── processOrder.test.mjs     # 11 testes (inclui batch multi-record)
│       └── semanticSearch.test.mjs
├── docs/
│   ├── RELATORIO_AVALIACAO_IA.md
│   └── RELATORIO_GEO.md
├── frontend/                   # Interface Web estática
│   ├── app.js                  # carrinho com incremento de quantidade
│   ├── auth.js                 # obterUsuarioLogado com verificação de exp (JWT)
│   ├── dados-critica.js        # fallback neutro para jogos não mapeados
│   ├── dungeon-extras.js
│   ├── index.html              # Home com JSON-LD, OG, busca IA, chat Oráculo
│   ├── logo-sem-fundo.png
│   ├── og-cover.jpeg
│   ├── llms.txt
│   ├── robots.txt
│   ├── sitemap.xml
│   ├── style.css
│   ├── ucp-manifest.json
│   └── __tests__/
│       ├── app.test.js         # inclui testes de renderMarkdownSafe
│       ├── auth.test.js
│       └── package.json
├── infra/                      # IaC AWS CDK (TypeScript)
│   ├── bin/infra.ts
│   ├── lib/infra-stack.ts      # IAM Bedrock por ARN, throttling, PITR, timeouts
│   ├── test/infra.test.ts      # 61 testes
│   └── package.json
├── scripts/                    # Scripts offline/batch
│   ├── enrich-catalog.mjs      # Enriquece catálogo com Bedrock Nova Micro
│   ├── generate-embeddings.mjs # Gera vetores Titan Embed
│   ├── generate-jsonld.mjs     # Injeta JSON-LD no index.html
│   ├── products.json           # Catálogo fonte
│   └── seed.mjs                # Popula DynamoDB
└── README.md
```

---

## 🚀 Deploy completo (sequência)

```bash
# 1. Instalar dependências
cd infra && npm install

# 2. Enriquecer catálogo (requer credenciais AWS activas)
cd .. && node scripts/enrich-catalog.mjs

# 3. Gerar embeddings
node scripts/generate-embeddings.mjs

# 4. Injectar JSON-LD no index.html
node scripts/generate-jsonld.mjs

# 5. Deploy da stack CDK
cd infra
cdk deploy --require-approval never \
  --parameters AllowedOrigin=https://d3eiz2ykv9d06r.cloudfront.net \
  --parameters AlertEmail=teu@email.com \
  --parameters MonthlyBudgetUSD=10 \
  --parameters BedrockModelId=amazon.nova-micro-v1:0

# 6. Popular catálogo no DynamoDB (primeira vez)
cd ../scripts && npm install
node seed.mjs
```

---

## 🧪 Testes automatizados

283 testes passando localmente e via GitHub Actions a cada push/PR para `main`.

### Pré-requisito (primeira vez)

```bash
cd infra && npm install
cd ../backend && npm install
cd ../frontend/__tests__ && npm install
cd ../../scripts && npm install
```

### Infra CDK (`infra/`) — 61 testes

```bash
cd infra
node node_modules/jest/bin/jest.js --no-coverage --forceExit
```

Valida: DynamoDB (tabelas, GSI, PITR), SQS+DLQ, EventBridge, Cognito (trigger + `ALLOW_AUTO_CONFIRM`), 7 Lambdas (handlers, envs, timeout `createOrder`), 8 rotas API, stage `$default` com throttling, S3, CloudFront, ResponseHeadersPolicy, IAM Bedrock restrito por ARN, 6 alarmes, Budget, Outputs.

### Backend (`backend/`) — 131 testes

```bash
cd backend
node --experimental-vm-modules node_modules/jest/bin/jest.js --no-coverage --forceExit
```

Cobre: autoConfirmUser (com e sem `ALLOW_AUTO_CONFIRM`), createOrder (server-side pricing, sanitização de quantidade, limite de 50 itens, validação de `metodoPagamento`, DLC e assinatura precificadas pelo catálogo), processOrder (SQS + idempotência + batch multi-record), getOrders (JWT + 403 + log sanitizado), getProducts, semanticSearch (cosseno + fallback), chatRag (RAG + truncamento de histórico + anti-alucinação + mismatch id/nome + empate de preço em "mais barato/mais caro"), `Content-Type` com `charset=utf-8` nos handlers.

### Frontend (`frontend/__tests__/`) — 91 testes

```bash
cd frontend/__tests__
node node_modules/jest/bin/jest.js --no-coverage --forceExit
```

Cobre: auth.js (8 erros Cognito + login/logout), app.js real em jsdom (total e rótulo por quantidade, deduplicação de DLC/assinatura) + checkout (agrupamento e payload `montarItemPedido` com `dlcId`/`planoId`) + guarda de sessão do perfil, `renderMarkdownSafe` (negrito, itálico, links Markdown com `rel="noopener noreferrer"`, URL solta → "Ver página do jogo", escape XSS, bloqueio de `javascript:`), GEO (robots.txt, sitemap, llms.txt, JSON-LD, og:image) e identidade visual (logo, widget de chat).

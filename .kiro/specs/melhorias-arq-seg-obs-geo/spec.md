# Spec — Melhorias de Arquitetura, Segurança, Observabilidade, GEO e Performance

**Repositório:** calabouco-do-pix-aws  
**Branch-alvo:** main  
**Versão da spec:** 1.0  

---

## Contexto e estado atual

O projeto é uma loja serverless de jogos RPG na AWS. Stack atual confirmada por leitura direta do código:

| Camada | Situação atual |
|---|---|
| IaC | `infra/lib/infra-stack.ts` — CDK TypeScript, Node.js 22, deploy funcional |
| Backend | 4 Lambdas: `getProducts`, `createOrder`, `processOrder`, `autoConfirmUser` |
| Mensageria | EventBridge → Lambda direta (sem buffer SQS) |
| Checkout | Preço, desconto e total calculados e enviados pelo `checkout.html` — sem validação server-side |
| Pedidos | Histórico lido de `localStorage` em `perfil.html` — sem consulta real à API |
| CORS | `allowOrigins: ['*']` no API Gateway e headers CORS abertos nas Lambdas |
| Observabilidade | Nenhum alarme, nenhum budget, nenhum SNS |
| GEO / SEO | Nenhum `robots.txt`, `sitemap.xml`, `llms.txt`, JSON-LD nem Open Graph |
| Cache-Control | Nenhuma política — CloudFront usa defaults |
| Headers de segurança | Nenhuma `ResponseHeadersPolicy` no CloudFront |
| CI | GitHub Actions rodando 106 testes (27 infra + 38 backend + 41 frontend) |

**Catálogo real:** 20 produtos em `scripts/products.json` (ids 1–20), com campos `id`, `nome`, `categoria`, `preco`, `imagem`, `descricao` e, em alguns, `dlcs[]`. Sem campo `marca`/`brand` explícito — não inventar.

---

## Requisitos funcionais

### RF-01 — Mensageria resiliente com SQS + DLQ

**Motivação:** a invocação direta EventBridge → Lambda não tem buffer, não tem DLQ e não garante retry controlado.

**O que mudar:**

1. Em `infra/lib/infra-stack.ts`, adicionar:
   - `SqsQueue` principal `CalaboucoOrdersQueue` com `visibilityTimeout: Duration.seconds(30)`.
   - `SqsQueue` DLQ `CalaboucoOrdersDLQ` com `retentionPeriod: Duration.days(14)`.
   - `RedrivePolicy` na fila principal: `maxReceiveCount: 3`, destino = DLQ.
   - Substituir `orderCreatedRule.addTarget(new targets.LambdaFunction(processOrderFn))` por `orderCreatedRule.addTarget(new targets.SqsQueue(ordersQueue))`.
   - Conectar `processOrderFn` como consumidora da fila via `SqsEventSource` (`batchSize: 1`, `reportBatchItemFailures: true`).
   - Conceder `ordersQueue.grantConsumeMessages(processOrderFn)` e `ordersQueue.grantSendMessages` para o EventBridge target (via política da fila).

2. Remover permissão `lambda:InvokeFunction` que o target anterior adicionava automaticamente — verificar que não fica permissão pendente.

3. Em `backend/processOrder.mjs`, adaptar a assinatura do handler:
   - O evento SQS entrega `event.Records[0].body` (string JSON) em vez de `event.detail`.
   - Parsear `const pedido = JSON.parse(event.Records[0].body).detail` (o EventBridge serializa o envelope completo no body).
   - Adicionar **idempotência**: antes de fazer o `UpdateCommand`, fazer um `GetCommand` por `orderId`. Se o item já tiver `status === 'CONFIRMED'`, logar e retornar sem erro (mensagem duplicada entregue pelo SQS at-least-once). Usar `ConditionExpression: "attribute_not_exists(#st) OR #st = :pending"` no `UpdateCommand` para tornar a escrita atômica — se a condição falhar (já `CONFIRMED`), capturar `ConditionalCheckFailedException` e tratar como idempotência (não relançar).
   - Manter o comportamento de propagar exceções reais para que o SQS faça retry e eventualmente mova para a DLQ.

**Arquivos afetados:**
- `infra/lib/infra-stack.ts`
- `backend/processOrder.mjs`
- `infra/test/infra.test.ts` (novos asserts: fila SQS, DLQ, redrive policy, event source mapping)
- `backend/__tests__/processOrder.test.mjs` (novos casos: formato SQS, idempotência)

---

### RF-02 — Endpoints de consulta de pedidos (GET /orders e GET /orders/{orderId})

**Motivação:** `perfil.html` lê histórico do `localStorage` — dados que somem com a sessão e não refletem o real estado do DynamoDB.

**O que mudar:**

1. **DynamoDB GSI** em `infra/lib/infra-stack.ts`:
   - Adicionar GSI `userEmail-createdAt-index` na `ordersTable`: partição `userEmail` (String), sort `createdAt` (String). Projeção `ALL`.
   - Isso permite listar pedidos por e-mail de forma eficiente sem Scan.

2. Nova Lambda `getOrdersFn` em `backend/getOrders.mjs`:
   - Extrai `userEmail` **exclusivamente** de `event.requestContext.authorizer.jwt.claims.email` (nunca do body ou query string).
   - `GET /orders`: faz `QueryCommand` no GSI `userEmail-createdAt-index`, ordena por `createdAt` DESC, devolve array.
   - `GET /orders/{orderId}`: faz `GetCommand` por `orderId`, verifica que `item.userEmail === userEmail` antes de devolver (autorização por propriedade) — se não coincidir, retorna 403.
   - Respostas com `statusCode 200` e `Content-Type: application/json`.
   - Em erro de SDK, retorna 500 com mensagem genérica (não expõe stack trace).

3. Em `infra/lib/infra-stack.ts`:
   - Registrar `getOrdersFn` com env `ORDERS_TABLE` e `ORDERS_GSI_NAME`.
   - `ordersTable.grantReadData(getOrdersFn)`.
   - Adicionar rotas `GET /orders` e `GET /orders/{orderId}` com o authorizer JWT existente.

4. Em `frontend/perfil.html`:
   - Remover a leitura de `localStorage.getItem('calabouco_historico')`.
   - Ao carregar a página (DOMContentLoaded), se `obterUsuarioLogado()` retornar sessão válida, chamar `GET ${cfg.apiUrl}/orders` com `Authorization: Bearer ${token}`.
   - Renderizar a lista de pedidos a partir da resposta — itens com `orderId`, `createdAt`, `status`, `itens`, `totalFinal`.
   - Em ausência de sessão ou erro de API, exibir mensagem adequada sem quebrar a página.
   - Manter as stats de `stat-mochila` (ainda do carrinho local) e calcular `stat-pedidos` e `stat-ouro` a partir da resposta da API.

5. Em `frontend/checkout.html` — remover o trecho que grava em `localStorage.setItem('calabouco_historico', ...)` se existir (procurar e confirmar: o código atual não grava, mas o `perfil.html` tenta ler). Confirmar que não há gravação pendente.

**Arquivos afetados:**
- `infra/lib/infra-stack.ts`
- `backend/getOrders.mjs` (novo)
- `frontend/perfil.html`
- `infra/test/infra.test.ts`
- `backend/__tests__/getOrders.test.mjs` (novo)

---

### RF-03 — Validação server-side de preços no checkout

**Motivação:** `checkout.html` envia `precoUnitario`, `totalBruto`, `desconto` e `totalFinal` — o backend os aceita sem verificar. Um atacante pode enviar preço zero e o pedido é gravado.

**O que mudar:**

1. Em `backend/createOrder.mjs`:
   - **Aceitar do body apenas:** `itens: [{ id, quantidade }]`, `metodoPagamento` e opcionalmente `codigoCupom`.
   - Ignorar completamente `precoUnitario`, `totalBruto`, `desconto`, `totalFinal`, `nome` enviados pelo cliente.
   - Para cada item, fazer `GetCommand` na `ProductsTable` pelo `id` numérico.
   - Se o produto não existir → retornar 400 `{ message: "Produto {id} não encontrado no catálogo." }`.
   - Calcular `subtotal = produto.preco * item.quantidade`.
   - Calcular `totalBruto = sum(subtotais)`.
   - Calcular `desconto`: se `metodoPagamento === 'pix'`, aplicar 5% fixo (a única regra de desconto atual). Se existir `codigoCupom`, reservar campo para validação futura — por ora, retornar 400 `{ message: "Cupons ainda não disponíveis." }` para não silenciar payload inválido.
   - Calcular `totalFinal = totalBruto - desconto` (arredondar com `Number(x.toFixed(2))`).
   - Gravar no DynamoDB e publicar no EventBridge com os valores calculados pelo servidor.
   - Adicionar permissão `productsTable.grantReadData(createOrderFn)` na IaC e env `PRODUCTS_TABLE`.

2. Em `frontend/checkout.html`:
   - Simplificar o payload enviado: remover `precoUnitario`, `totalBruto`, `desconto` e `totalFinal` do body do fetch.
   - Enviar apenas `itens: [{ id, quantidade }]` e `metodoPagamento`.
   - O resumo visual da tela continua calculado no cliente (apenas para exibição) — só o que vai para a API muda.

**Arquivos afetados:**
- `backend/createOrder.mjs`
- `frontend/checkout.html`
- `infra/lib/infra-stack.ts` (grant + env)
- `backend/__tests__/createOrder.test.mjs` (atualizar mocks + novos casos)

---

### RF-04 — Restrição de CORS

**Motivação:** `allowOrigins: ['*']` aceita requisições de qualquer origem.

**O que mudar:**

1. Em `infra/lib/infra-stack.ts`, trocar `allowOrigins: ['*']` por:
   ```typescript
   allowOrigins: [allowedOrigin], // parâmetro da stack
   ```
   Adicionar parâmetro CDK `CfnParameter` `AllowedOrigin` com default `https://d3eiz2ykv9d06r.cloudfront.net`.

2. Passar o valor via `cdk deploy --parameters AllowedOrigin=https://...` ou via `cdk.json` context.

3. Manter os métodos `GET, POST, OPTIONS` e headers `Content-Type, Authorization` — apenas restringir a origem.

4. As Lambdas atualmente não definem headers CORS próprios (o API Gateway HTTP API injeta o `Access-Control-Allow-Origin` automaticamente baseado na config `corsPreflight`). Verificar que nenhuma Lambda retorna `Access-Control-Allow-Origin: *` manualmente — se houver, remover.

**Arquivos afetados:**
- `infra/lib/infra-stack.ts`
- `infra/test/infra.test.ts` (assert que origin não é `*`)

---

### RF-05 — Observabilidade: CloudWatch Alarms + SNS + AWS Budgets

**O que adicionar em `infra/lib/infra-stack.ts`:**

1. **Parâmetro CDK** `AlertEmail` (string, sem default — obrigatório) para o endereço de e-mail dos alertas.

2. **Tópico SNS** `CalaboucoAlerts`:
   - Subscrição email com `AlertEmail`.
   - As Lambdas e alarmes publicam neste tópico.

3. **CloudWatch Alarms** (métrica + ação SNS):
   - **DLQ visível:** `Metric` em `ApproximateNumberOfMessagesVisible` da `CalaboucoOrdersDLQ`, threshold `>= 1`, período 60s, `TreatMissingData.NOT_BREACHING`. Ação: publicar no SNS.
   - **Lambda errors — processOrder:** métrica `Errors` da função `ProcessOrderFn`, threshold `>= 1`, período 60s. Ação: SNS.
   - **Lambda errors — createOrder:** idem para `CreateOrderFn`.
   - **API 5xx:** métrica `5XXError` do `httpApi`, namespace `AWS/ApiGateway`, threshold `>= 1`, período 60s. Ação: SNS.

4. **AWS Budget** via `CfnBudget`:
   - Limite mensal configurável via parâmetro CDK `MonthlyBudgetUSD` (default `10`).
   - Dois alertas: 80% de custo real e 100% de custo previsto.
   - Notificação por e-mail para `AlertEmail`.

**Arquivos afetados:**
- `infra/lib/infra-stack.ts`
- `infra/test/infra.test.ts` (asserts: SNS topic, 4 alarmes, budget)

---

### RF-06 — Testes novos e integração ao CI

**Novos arquivos de teste a criar:**

#### `backend/__tests__/processOrder.test.mjs` — casos adicionais
- Formato SQS: `event.Records[0].body` com envelope EventBridge serializado.
- Idempotência: mock `GetCommand` retorna `status: 'CONFIRMED'` → handler retorna sem chamar `UpdateCommand`.
- `ConditionalCheckFailedException` no `UpdateCommand` → não relança (trata como idempotência).
- Falha real de DynamoDB → ainda propaga.

#### `backend/__tests__/createOrder.test.mjs` — casos adicionais
- Payload sem `precoUnitario`: servidor busca preço do catálogo — mock `GetCommand` retorna produto com `preco: 199.99` → `totalFinal` calculado corretamente.
- Tentativa de adulteração: payload com `precoUnitario: 0.01` → server ignora, calcula com preço real.
- Produto inexistente no catálogo → 400.
- Cupom enviado → 400 (não implementado).
- PIX → desconto de 5% calculado server-side.
- Cartão → sem desconto.

#### `backend/__tests__/getOrders.test.mjs` — novo
- GET /orders: `QueryCommand` chamado com `userEmail` do JWT, devolve array.
- GET /orders/{orderId}: `GetCommand` por `orderId`, verifica propriedade — devolve pedido.
- GET /orders/{orderId} de outro usuário → 403.
- Sem JWT → 401 / 500 (sem contexto de authorizer).
- Falha de SDK → 500 sem stack trace.

#### `frontend/__tests__/app.test.js` — casos adicionais (GEO)
- Verificar que `frontend/robots.txt` existe e contém `Disallow: /checkout`.
- Verificar que `frontend/sitemap.xml` existe e contém a URL do CloudFront.
- Verificar que `frontend/llms.txt` existe e contém a palavra "Calabouço".
- Verificar que `frontend/index.html` contém `<script type="application/ld+json">`.
- Verificar que `frontend/index.html` contém `og:title`.

#### `infra/test/infra.test.ts` — casos adicionais
- SQS queue `CalaboucoOrdersQueue` existe.
- DLQ `CalaboucoOrdersDLQ` existe com `MessageRetentionPeriod: 1209600` (14 dias em segundos).
- Redrive policy na fila principal: `maxReceiveCount: 3`.
- Event source mapping: `processOrderFn` tem trigger SQS (resource `AWS::Lambda::EventSourceMapping`).
- GSI `userEmail-createdAt-index` existe na `OrdersTable`.
- Rota `GET /orders` existe.
- Rota `GET /orders/{orderId}` existe.
- SNS topic `CalaboucoAlerts` existe.
- 4 CloudWatch Alarms existem.
- `AWS::Budgets::Budget` existe.
- CORS origin não é `*` (é o parâmetro `AllowedOrigin`).
- `ResponseHeadersPolicy` CloudFront existe com `X-Frame-Options: DENY`.

**CI (`ci.yml`):** o workflow existente já roda `npm ci` + jest em `infra/`, `backend/` e `frontend/__tests__/`. Nenhuma mudança estrutural necessária — os novos testes são descobertos automaticamente pelos padrões `testMatch` já configurados.

---

### RF-07 — `robots.txt` e `sitemap.xml`

**Arquivos a criar:**

#### `frontend/robots.txt`
```
User-agent: *
Allow: /
Disallow: /checkout.html
Disallow: /carrinho.html
Disallow: /perfil.html
Disallow: /login.html
Disallow: /api/

Sitemap: https://d3eiz2ykv9d06r.cloudfront.net/sitemap.xml
```

A URL do Sitemap deve usar a constante da URL pública — no build/deploy, substituir pelo valor real do parâmetro se for parametrizado. Por ora, hardcodar a URL conhecida.

#### `frontend/sitemap.xml`
```xml
<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>https://d3eiz2ykv9d06r.cloudfront.net/index.html</loc>
    <changefreq>weekly</changefreq>
    <priority>1.0</priority>
  </url>
  <url>
    <loc>https://d3eiz2ykv9d06r.cloudfront.net/produto.html</loc>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>
</urlset>
```

**Deploy / Content-Type:**
Em `infra/lib/infra-stack.ts`, adicionar um `BucketDeployment` extra (ou usar o `contentType` via `Source.asset` com metadata) garantindo:
- `robots.txt` → `Content-Type: text/plain`
- `sitemap.xml` → `Content-Type: application/xml`
- `llms.txt` → `Content-Type: text/plain`
- `ucp-manifest.json` → `Content-Type: application/json`

Na distribuição CloudFront, **não** configurar `defaultRootObject` para esses arquivos (eles já estão na raiz). O `CustomErrorResponse` para 403→index.html (se existir) não deve afetar esses caminhos porque eles existem fisicamente no bucket.

**Nota:** o CDK `BucketDeployment` copia arquivos com Content-Type inferido da extensão por padrão. Para forçar `text/plain` em `.txt`, usar `Source.asset` com `deployWithoutContentType: false` não é suficiente — é necessário usar `Source.data` ou garantir que o s3 object metadata seja aplicado via `cacheControl` e `contentType` no nível do arquivo. A abordagem mais simples: um segundo `BucketDeployment` dedicado para esses arquivos com `contentType` explícito via `StorageClass` ou usar `aws-sdk` no custom resource. **Decisão de implementação:** usar `BucketDeployment` com `storageClass` default e adicionar um `AwsCustomResource` para aplicar os Content-Types corretos pós-deploy, OU separar os arquivos em sources distintos dentro do mesmo deployment e aplicar metadados por arquivo.

---

### RF-08 — JSON-LD (Product + Offer) para o catálogo

**O que fazer:**

Gerar um bloco `<script type="application/ld+json">` em `frontend/index.html` com um `ItemList` Schema.org contendo todos os 20 produtos do catálogo. O JSON-LD deve ser gerado em tempo de build (não em runtime JS no browser) a partir de `scripts/products.json`.

**Script de build:** criar `scripts/generate-jsonld.mjs` que:
1. Lê `scripts/products.json`.
2. Gera um objeto JSON-LD do tipo `ItemList`:
   ```json
   {
     "@context": "https://schema.org",
     "@type": "ItemList",
     "name": "Calabouço do Pix — Catálogo de Jogos",
     "url": "https://d3eiz2ykv9d06r.cloudfront.net/index.html",
     "itemListElement": [
       {
         "@type": "ListItem",
         "position": 1,
         "item": {
           "@type": "Product",
           "@id": "https://d3eiz2ykv9d06r.cloudfront.net/produto.html?id=1",
           "name": "...",
           "description": "...",
           "image": "...",
           "url": "https://d3eiz2ykv9d06r.cloudfront.net/produto.html?id=1",
           "offers": {
             "@type": "Offer",
             "price": "59.90",
             "priceCurrency": "BRL",
             "availability": "https://schema.org/InStock",
             "url": "https://d3eiz2ykv9d06r.cloudfront.net/produto.html?id=1"
           }
         }
       }
     ]
   }
   ```
3. Serializa para string JSON e injeta no `frontend/index.html` substituindo um placeholder `<!-- JSONLD_CATALOG_PLACEHOLDER -->` (ou append no `<head>`).
4. Faz o mesmo para `frontend/produto.html`: injeta um placeholder `<!-- JSONLD_PRODUCT_PLACEHOLDER -->` que o script preenche com um `Product` individual por id (a seleção ocorre em runtime no JS da página, já que `produto.html` é SPA com `?id=`). **Exceção:** como a `produto.html` é uma página SPA que recebe o id via query string e não é gerada estaticamente por produto, o JSON-LD individual por produto deve ser injetado **dinamicamente no `<head>` via JS** em `dungeon-extras.js` quando a página carrega — isso é aceitável para crawlers modernos. Para crawlers que não executam JS, o `index.html` já cobre com o `ItemList`.

**Campos usados (somente dos dados reais):**
- `name` → `produto.nome`
- `description` → `produto.descricao`
- `image` → `produto.imagem` (URL pública CDN Steam — acessível sem autenticação)
- `url` → `https://d3eiz2ykv9d06r.cloudfront.net/produto.html?id={id}`
- `offers.price` → `produto.preco.toFixed(2)`
- `offers.priceCurrency` → `"BRL"`
- `offers.availability` → `"https://schema.org/InStock"` (todos os produtos no catálogo estão disponíveis)

**Campos que NÃO devem ser inventados:** `brand`, `sku`, `aggregateRating`, `review`, `gtin`.

**Build step no CI:** adicionar step em `ci.yml`:
```yaml
- name: Generate JSON-LD catalog
  run: node scripts/generate-jsonld.mjs
```
antes do deploy.

**Arquivos afetados:**
- `scripts/generate-jsonld.mjs` (novo)
- `frontend/index.html` (adicionar placeholder)
- `infra/lib/infra-stack.ts` (garantir que `index.html` processado vai para o S3)

---

### RF-09 — Meta tags Open Graph, Twitter Cards e Canonical

**Em `frontend/index.html`**, adicionar no `<head>`:
```html
<link rel="canonical" href="https://d3eiz2ykv9d06r.cloudfront.net/index.html" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="Calabouço do Pix" />
<meta property="og:title" content="Calabouço do Pix | RPGs e Jogos Serverless na AWS" />
<meta property="og:description" content="Loja de jogos RPG com arquitetura 100% serverless na AWS. Baldur's Gate, Elden Ring, Dragon Age e muito mais." />
<meta property="og:image" content="https://d3eiz2ykv9d06r.cloudfront.net/og-cover.jpg" />
<meta property="og:url" content="https://d3eiz2ykv9d06r.cloudfront.net/index.html" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="Calabouço do Pix | RPGs Serverless" />
<meta name="twitter:description" content="Loja de jogos RPG com arquitetura 100% serverless na AWS." />
<meta name="twitter:image" content="https://d3eiz2ykv9d06r.cloudfront.net/og-cover.jpg" />
```

**Imagem OG (`og-cover.jpg`):**
- Criar um arquivo `frontend/og-cover.jpg` (ou `.png`) com dimensões mínimas 1200×630px.
- Como o bucket é privado e as imagens dos produtos apontam para CDN do Steam (pública), a imagem OG precisa estar no bucket E ser acessível publicamente. **Decisão de implementação:** a imagem OG deve estar no bucket com uma política de bucket que permita acesso público APENAS a esse objeto, OU usar uma imagem hospedada em CDN pública externa. Alternativa mais simples: usar a imagem do produto mais conhecido (Elden Ring ou BG3) já hospedada no CDN público do Steam como `og:image` — mas isso cria dependência externa. **Recomendação:** criar `frontend/og-cover.jpg` e adicionar uma exceção de `s3:GetObject` pública para o path `/og-cover.jpg` via bucket policy, já que o bucket tem `BLOCK_ALL` para o resto.

**Para `produto.html`:** o JSON-LD dinâmico já cobre a maioria dos crawlers modernos. Adicionar também em `dungeon-extras.js` (onde o produto é renderizado) a injeção dinâmica de:
```html
<link rel="canonical" href="...?id=X" />
<meta property="og:title" content="{nome}" />
<meta property="og:description" content="{descricao}" />
<meta property="og:image" content="{imagem}" />  <!-- URL CDN Steam, pública -->
<meta property="og:url" content="...?id=X" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="{nome}" />
<meta name="twitter:image" content="{imagem}" />
```

As imagens dos produtos são URLs do CDN público da Steam (`cdn.akamai.steamstatic.com`) — acessíveis sem autenticação. Adequadas para `og:image`.

**Arquivos afetados:**
- `frontend/index.html`
- `frontend/dungeon-extras.js`
- `frontend/og-cover.jpg` (novo — asset a criar)

---

### RF-10 — `llms.txt` e manifesto UCP

#### `frontend/llms.txt`
```markdown
# Calabouço do Pix

Loja de jogos RPG 100% serverless na AWS, desenvolvida como projeto de bootcamp.

## O que vendemos

Jogos digitais e assinaturas das principais franquias de RPG:
- Baldur's Gate (1, 2, 3), Divinity: Original Sin (1, 2)
- Dark Souls (Remastered, II, III), Elden Ring
- Dragon Age (Origins, II, Inquisition, The Veilguard)
- Pathfinder: Wrath of the Righteous, Pillars of Eternity II, Tyranny, Avowed
- The Elder Scrolls IV: Oblivion Remastered, Skyrim
- World of Warcraft (assinatura mensal/trimestral/semestral)

## Categorias principais

RPG / Dungeons & Dragons, RPG / Turnos, RPG / Souls-like, RPG / Mundo Aberto,
RPG / Fantasia, RPG / cRPG, MMORPG

## Dados estruturados

Dados JSON-LD Schema.org do catálogo disponíveis em:
https://d3eiz2ykv9d06r.cloudfront.net/index.html (tag <script type="application/ld+json">)

## API pública

GET  /products  — catálogo completo (sem autenticação)

## Regras públicas

- Preços em BRL, sem taxa de câmbio
- Pagamento: Cartão de Crédito (preço cheio) ou PIX (5% de desconto)
- Chaves de ativação geradas automaticamente após confirmação do pedido
- Conta gratuita via e-mail — confirmação automática
```

#### `frontend/ucp-manifest.json`
```json
{
  "schema": "ucp/1.0",
  "name": "Calabouço do Pix",
  "description": "Loja de jogos RPG serverless na AWS",
  "url": "https://d3eiz2ykv9d06r.cloudfront.net",
  "api": {
    "baseUrl": "https://bmue0jvxf4.execute-api.us-east-1.amazonaws.com",
    "endpoints": {
      "catalog": "GET /products",
      "createOrder": "POST /orders (requer JWT Cognito)",
      "listOrders": "GET /orders (requer JWT Cognito)",
      "getOrder": "GET /orders/{orderId} (requer JWT Cognito)"
    }
  },
  "auth": {
    "type": "Cognito JWT",
    "flow": "USER_PASSWORD_AUTH"
  },
  "catalog": {
    "count": 20,
    "currency": "BRL",
    "jsonld": "https://d3eiz2ykv9d06r.cloudfront.net/index.html"
  },
  "contact": {
    "note": "Projeto de bootcamp — sem suporte comercial real"
  }
}
```

**Nota:** os campos seguem estrutura aberta; alinhar com o arquivo `modelos` do curso se houver campos obrigatórios adicionais definidos lá.

**Arquivos afetados:**
- `frontend/llms.txt` (novo)
- `frontend/ucp-manifest.json` (novo)

---

### RF-11 — Cache-Control e headers de segurança no CloudFront

**Em `infra/lib/infra-stack.ts`:**

1. **`ResponseHeadersPolicy`** nova `CalaboucoSecurityHeaders`:
   ```typescript
   new cloudfront.ResponseHeadersPolicy(this, 'SecurityHeaders', {
     securityHeadersBehavior: {
       contentTypeOptions: { override: true },      // X-Content-Type-Options: nosniff
       frameOptions: {
         frameOption: cloudfront.HeadersFrameOption.DENY,
         override: true,
       },
       referrerPolicy: {
         referrerPolicy: cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
         override: true,
       },
     },
   });
   ```
   Associar ao `defaultBehavior` da distribuição.

2. **Cache-Control por tipo de arquivo** via `BucketDeployment` metadata ou `CachePolicy` adicional no CloudFront com path patterns:
   - Comportamento `/*.html`, `/robots.txt`, `/sitemap.xml`, `/llms.txt`, `/ucp-manifest.json`, `/config.json`:
     - `Cache-Control: no-cache, no-store, must-revalidate` (ou `max-age=0`).
     - Usar `CachePolicy.CACHING_DISABLED` do CloudFront para esses paths.
   - Comportamento `/assets/*` (se existir diretório de assets com hash):
     - `Cache-Control: public, max-age=31536000, immutable`.
   - Por ora o frontend não tem `/assets/` com hash — deixar estrutura preparada com comentário explicando onde adicionar quando houver bundler.

3. Adicionar `additionalBehaviors` na distribuição para os paths acima com `cachePolicy: CachePolicy.CACHING_DISABLED`.

**Arquivos afetados:**
- `infra/lib/infra-stack.ts`
- `infra/test/infra.test.ts` (assert `ResponseHeadersPolicy` com `X-Frame-Options: DENY`)

---

## Decisões de design e restrições

| Decisão | Razão |
|---|---|
| `batchSize: 1` no SQS Event Source | Simplifica o retry e idempotência; ajustar para maior batch quando houver volume real |
| ConditionExpression atômica em vez de Get+Update separados | Elimina race condition em processamento paralelo da mesma mensagem |
| GSI `userEmail-createdAt-index` em vez de Scan | Scan em tabela grande custa caro e é lento — GSI é O(log n) |
| Preço calculado server-side, desconto PIX hardcodado a 5% | Regra de negócio simples atual; extrair para tabela de regras quando complexidade aumentar |
| `llms.txt` em Markdown simples | Formato leve legível por humanos e LLMs sem parser especial |
| JSON-LD injetado em build no `index.html` | Crawlers que não executam JS (incluindo Googlebot em cold fetch) recebem os dados |
| Sem campo `brand` no JSON-LD | Não existe no `products.json` — não inventar |
| `og:image` usando CDN Steam para produtos | Acessível publicamente sem autenticação — adequado para preview em apps |
| `og-cover.jpg` no bucket com exceção de acesso público | Única forma de ter preview da home sem depender de URL externa |
| CORS via parâmetro CDK | Permite sobrescrever por ambiente sem alterar código |

---

## Ordem de implementação recomendada

As tasks podem ser implementadas na seguinte ordem para minimizar conflitos entre branches:

1. **RF-03** (validação server-side) — impacto direto em segurança, não depende de outros RFs
2. **RF-04** (CORS) — mudança de configuração pura, sem risco funcional
3. **RF-01** (SQS + DLQ) — requer mudança na IaC e no handler; depende de RF-03 estar estável
4. **RF-02** (GET /orders) — requer GSI no DynamoDB; independente dos outros
5. **RF-05** (Observabilidade) — adição pura de recursos; não quebra nada existente
6. **RF-11** (Cache-Control + headers) — adição pura na IaC
7. **RF-07** (robots.txt + sitemap.xml) — criação de arquivos estáticos
8. **RF-08** (JSON-LD) — requer script de build
9. **RF-09** (Open Graph) — edição de HTML
10. **RF-10** (llms.txt + UCP) — criação de arquivos estáticos
11. **RF-06** (Testes) — deve acompanhar cada RF acima; listado por último para indicar que cobre todos

---

## Mapeamento arquivo → RFs que o alteram

| Arquivo | RFs |
|---|---|
| `infra/lib/infra-stack.ts` | RF-01, RF-02, RF-04, RF-05, RF-07, RF-11 |
| `infra/test/infra.test.ts` | RF-01, RF-02, RF-04, RF-05, RF-06, RF-11 |
| `backend/createOrder.mjs` | RF-03 |
| `backend/processOrder.mjs` | RF-01 |
| `backend/getOrders.mjs` | RF-02 (novo) |
| `backend/__tests__/createOrder.test.mjs` | RF-03, RF-06 |
| `backend/__tests__/processOrder.test.mjs` | RF-01, RF-06 |
| `backend/__tests__/getOrders.test.mjs` | RF-02, RF-06 (novo) |
| `frontend/checkout.html` | RF-03 |
| `frontend/perfil.html` | RF-02 |
| `frontend/index.html` | RF-08, RF-09 |
| `frontend/produto.html` | RF-08 |
| `frontend/dungeon-extras.js` | RF-09 |
| `frontend/robots.txt` | RF-07 (novo) |
| `frontend/sitemap.xml` | RF-07 (novo) |
| `frontend/llms.txt` | RF-10 (novo) |
| `frontend/ucp-manifest.json` | RF-10 (novo) |
| `frontend/og-cover.jpg` | RF-09 (novo) |
| `frontend/__tests__/app.test.js` | RF-06 |
| `scripts/generate-jsonld.mjs` | RF-08 (novo) |
| `.github/workflows/ci.yml` | RF-06, RF-08 |

---

## O que esta spec não cobre (fora de escopo)

- Autenticação do próprio pipeline de deploy (GitHub OIDC + IAM role) — depende de config do repo GitHub.
- Rate limiting / WAF no API Gateway.
- Monitoramento de Lambda cold starts.
- Teste de carga / stress.
- Internacionalização.
- GDPR / LGPD além do já existente (sem dados sensíveis além de e-mail no Cognito).

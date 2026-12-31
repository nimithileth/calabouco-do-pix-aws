# 🏰 Calabouço do Pix — O Mercado Subterrâneo de RPG

Loja de jogos RPG 100% serverless na AWS, com back-end orientado a eventos, infraestrutura em CDK TypeScript, busca semântica por IA, chatbot RAG com Amazon Bedrock e, no Desafio 3, um **agente de compras com checkout conversacional** feito com **Strands Agents SDK** e hospedado no **Amazon Bedrock AgentCore Runtime**.

| Ambiente | Loja (CloudFront) | API (API Gateway HTTP) |
|---|---|---|
| Desafios 1 e 2 (`main`, stack `InfraStack`) | [d3eiz2ykv9d06r.cloudfront.net](https://d3eiz2ykv9d06r.cloudfront.net) | `https://bmue0jvxf4.execute-api.us-east-1.amazonaws.com` |
| Desafio 3 (`desafio-3-concierge`, stack `CalaboucoDoPix-Desafio3`) | [d23mbrx3eukhl6.cloudfront.net](https://d23mbrx3eukhl6.cloudfront.net) | `https://211r2jpuf1.execute-api.us-east-1.amazonaws.com` (com `POST /agent`, `agentEnabled: true`) |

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
| **Amazon API Gateway HTTP** | 6 rotas (GET /products, POST /orders, GET /orders, GET /orders/{orderId}, GET /search, POST /chat) com CORS restrito ao domínio CloudFront; throttling padrão `rateLimit=50 / burstLimit=100` no stage `$default` e limites menores por rota em `POST /chat` (2/5) e `GET /search` (5/10) |
| **AWS Lambda (Node.js 22)** | 7 funções: getProducts, createOrder (timeout=15s), processOrder (timeout=29s), getOrders, autoConfirmUser, semanticSearch e chatRag (concorrência reservada de 3 cada, configurável) |
| **Amazon DynamoDB** | 2 tabelas (Products, Orders) Pay-per-Request com Point-in-Time Recovery; Orders com GSI `userEmail-createdAt-index` |
| **Amazon EventBridge** | Custom bus `CalaboucoEventBus`, regra `OrderCreated → SQS` |
| **Amazon SQS** | Fila principal + DLQ (maxReceiveCount=3, retenção 14 dias) |
| **Amazon Cognito** | UserPool com self-signup, JWT para POST/GET /orders, trigger preSignUp controlado por `ALLOW_AUTO_CONFIRM` |
| **Amazon Bedrock** | Titan Embed Text v2 (embeddings) + Nova Micro (chatbot RAG); IAM restrito aos ARNs dos dois modelos |
| **Amazon CloudWatch** | 7 alarmes: DLQ, erros de processOrder, createOrder, semanticSearch e chatRag, 5xx da API (métrica `5xx` do HTTP API) e volume de invocações da chatRag (> 300 em 5 min) |
| **Amazon SNS** | Tópico `CalaboucoAlerts` com assinatura por e-mail |
| **AWS Budgets** | Budget mensal configurável com alertas (gasto real a 80% e 100%, previsão a 100%). **Só alerta: não bloqueia gastos** |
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

O stage `$default` recebe, por escape hatch no `CfnStage`, um limite padrão de 50 req/s (burst 100) e limites por rota mais baixos nas duas rotas públicas que chamam o Bedrock: `POST /chat` 2 req/s (burst 5) e `GET /search` 5 req/s (burst 10). O limite do HTTP API vale por rota e para todos os clientes somados, não por IP.

### Proteção de custo do Bedrock

As rotas `/chat` e `/search` são públicas. Além do throttling por rota:

- **Concorrência reservada:** `chatRag` e `semanticSearch` têm `reservedConcurrentExecutions = 3`, o que limita quantas chamadas ao Bedrock rodam ao mesmo tempo. O valor vem do contexto do CDK: `-c aiReservedConcurrency=5` muda o número (1 a 50) e `-c aiReservedConcurrency=off` desliga. Em conta nova o limite total de concorrência pode ser 10, e a AWS exige que pelo menos 10 fiquem sem reserva; nesse caso o deploy falha e é preciso usar `off` (ou pedir aumento de cota).
- **Alarme de abuso:** `CalaboucoChatRagInvocations` dispara com mais de 300 invocações da chatRag em 5 minutos e notifica o SNS.
- **Budget:** o AWS Budget só envia alertas (80% e 100% do gasto real, 100% da previsão). Ele **não bloqueia** gastos: não há Budget Action configurada. Uma proteção por IP exigiria AWS WAF, que não está na stack.

### Alarme de 5xx da API

O alarme `CalaboucoApi5xx` usa `httpApi.metricServerError()`, que gera a métrica `5xx` do HTTP API. A versão anterior usava `5XXError`, que é a métrica de REST API e nunca recebia dados.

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
- **Limite de unidades:** a soma das quantidades do pedido não pode passar de 200 (`MAX_UNIDADES_POR_PEDIDO`); acima disso, HTTP 400 `Pedido excede o limite de 200 unidades.`. Sem esse teto, 50 linhas × 99 unidades geravam ~5 mil chaves no `processOrder` e o item do pedido passaria dos 400 KB do DynamoDB.
- **Valores em centavos:** total e desconto PIX (5%) são calculados em centavos inteiros e convertidos para reais só no fim, sem divergência de R$ 0,01 por ponto flutuante.
- **Idempotência:** o body aceita `idempotencyKey` (UUID). Ela vira o `orderId`, e o `PutItem` usa `attribute_not_exists(orderId)`. Reenvio do mesmo usuário com a mesma chave devolve 202 com o mesmo `orderId` e `duplicado: true` (republicando o evento se o pedido ainda está `PENDING`); chave usada por outro usuário devolve 409. Chave que não é UUID devolve 400.
- **Falha do EventBridge:** se o `PutEvents` lançar, devolver `FailedEntryCount > 0` ou `ErrorCode` em alguma entrada, a resposta é **503** com o `orderId` (o pedido fica `PENDING`), nunca 202. Um reenvio com a mesma `idempotencyKey` republica o evento.
- **Sanitização de `quantidade`:** `Math.max(1, Math.min(99, Math.floor(Number(item.quantidade) || 1)))` — sem negativos, zero, NaN ou valores absurdos.
- **Método de pagamento:** só `"cartao"` ou `"pix"` (omitido assume `"cartao"`); qualquer outro valor retorna HTTP 400 `Método de pagamento inválido.`.
- **Body inválido:** JSON malformado, `null`, array ou valor que não seja objeto retorna HTTP 400 `Body inválido.` (antes caía no catch geral e voltava 500).
- **DLCs e assinaturas:** o preço sempre vem do catálogo. DLC: `{ id: "3-bg3-deluxe" }` ou `{ produtoId, dlcId }`; só o primeiro hífen separa produto e DLC, porque o `dlcId` pode ter hífens. O servidor busca o produto pai e procura a DLC em `dlcs[]`. Assinatura: `{ id, planoId }`, com o plano procurado em `planos[]`; nome, preço e rótulo do plano vêm do catálogo. DLC ou plano inexistente retorna HTTP 400, e assinatura sem `planoId` também (o produto não tem preço próprio). Ids inválidos (`NaN`, zero, negativo, decimal) retornam 400 sem consultar o DynamoDB.

### Expiração de JWT no frontend

`obterUsuarioLogado()` em `auth.js` decodifica o payload do token com `atob` e verifica o campo `exp`, evitando erros 401 silenciosos no checkout:

- **Token expirado:** retorna `null` (o app pede novo login), mas o token **não é apagado**. É isso que permite distinguir "expirou" de "logout".
- **Token malformado** (sem payload, base64 ou JSON inválido): retorna `null` sem apagar nada, igual ao token expirado. Antes o token era removido, a página entendia como logout e apagava o carrinho.
- **O carrinho só é apagado no logout** (`limparSessaoECarrinho()`). Quem fica mais de 1 h com a loja aberta não perde os itens e os recupera ao logar de novo. A regra vale em `app.js` e em `dungeon-extras.js` (que carrega em todas as páginas).
- **Logout completo:** os dois botões "Sair" (header de `auth.js` e o de `dungeon-extras.js`) chamam a mesma `sairDaConta()`. Ela remove token, e-mail, carrinho, `calabouco_perfil`, `calabouco_historico` e as chaves de checkout do `sessionStorage`, para o próximo usuário do navegador não ver os dados do anterior.
- **Mensagens amigáveis:** erros do Cognito desconhecidos, respostas não-JSON e desafios sem `AuthenticationResult` viram mensagens em português; o detalhe técnico vai só para o `console.error`.

### Redirect pós-login (anti open redirect)

`login.html` só aceita como destino um nome de página interna (`/^[a-z0-9\-]+\.html$/i`, como `checkout.html`). URL absoluta, `//host` e `javascript:` caem em `index.html`; sem isso, um link `login.html?redirect=javascript:...` executaria código no domínio da loja depois do login e poderia roubar o token do `localStorage`.

### Renderização Markdown segura no chat

`renderMarkdownSafe()` em `index.html` monta a resposta do Oráculo com nós DOM (`createElement`, `textContent`) e devolve um `DocumentFragment`; nada da resposta do modelo passa por `innerHTML`. Toda URL é validada com `new URL()` e só `http:`/`https:` viram link (`target="_blank"`, `rel="noopener noreferrer"`); o resto aparece como texto. URLs de produto soltas viram "Ver página do jogo". A versão anterior aplicava regex sobre HTML já gerado: uma URL solta dentro de um link Markdown injetava um atributo `onmouseover` capaz de ler o token.

### Checkout sem pedido duplicado

`checkout.html` gera uma `idempotencyKey` (UUID v4) por tentativa de pedido e a guarda no `sessionStorage` junto com a assinatura do carrinho e do método de pagamento. A mesma chave é reenviada depois de 503, 5xx, timeout (25 s, `AbortController`), erro de rede ou resposta sem JSON, e o servidor devolve o mesmo pedido em vez de criar outro. A chave muda só depois de sucesso, de 409 ou se o carrinho/método mudar. A trava `checkoutEmAndamento` só é liberada depois de terminar de ler a resposta. 401 leva ao login sem apagar o carrinho. O checkout também bloqueia pedidos acima de 200 unidades antes de enviar.

### Log sanitizado em `getOrders` e `createOrder`

`console.error` registra apenas `error.message`, sem o objeto SDK completo, impedindo que ARNs, nomes de tabela ou stack traces apareçam nos logs do CloudWatch.

### Busca semântica × catálogo (WoW)

O `/search` devolve só um subconjunto de campos (sem `tipo`/`planos`), e o WoW não tem `preco`. O `handleSearch` troca cada resultado pelo produto completo de `produtosGlobais` (mesmo `id`), preservando a ordem de relevância. Antes o WoW aparecia como jogo de R$ 0,00 e corrompia o carrinho. O `catalog-embeddings.json` mantém os `planos` do WoW (o chat deriva o preço de `planos[0]`), e o `scripts/generate-embeddings.mjs` não os remove mais. `backend/__tests__/catalogData.test.mjs` compara os embeddings com `scripts/products.json`.

### Entrega e carrinho

- **Uma chave de ativação por unidade:** `processOrder` gera `quantidade` chaves por linha do pedido (3 cópias = 3 chaves distintas).
- **Sem cupom no carrinho:** o campo `MASMORRA10` foi removido de `carrinho.html`. O servidor só conhece o desconto PIX de 5% (aplicado no checkout) e rejeita `codigoCupom`, então o desconto mostrado no carrinho nunca era cobrado.
- **Quantidades iguais em todas as telas:** carrinho lateral, `carrinho.html` e checkout normalizam a quantidade para inteiro de 1 a 99, como o servidor. `carrinho.html` agrupa por id + plano (não mais por nome).
- **Várias abas:** toda alteração do carrinho relê o `localStorage` antes de gravar, e o evento `storage` atualiza as outras abas. Uma aba antiga não traz de volta itens já comprados em outra.
- **Carrinho corrompido:** `carrinhoCompras` com JSON inválido ou que não é lista é tratado como carrinho vazio (e removido) na vitrine, no checkout, no perfil e em `carrinho.html`.
- **Carrinho lateral:** fechado, fica fora da tela com `transform: translateX(100%)` e `visibility: hidden` em qualquer largura (antes, entre 401 e 600 px, uma faixa ficava visível e bloqueava cliques). Escape fecha o painel; ao abrir, o foco vai para o ✖ e, ao fechar, volta para quem abriu.

### Chat (Oráculo)

- **Limite de preço:** só vira filtro de preço com indicação de dinheiro: `R$` antes do número, "reais" depois, ou "abaixo de N" sem unidade não monetária. "abaixo de 100", "até R$ 59,90" e "menos de 80 reais" funcionam; "até 4 jogadores" e "menos de 10 horas" não viram mais "produtos até R$ 4,00".
- **Mais caro:** "mais características" não é mais lido como "mais caro".
- **Ids internos:** `stripInternalIds` só remove padrões como `(id=12)` e `ID: 12`; "Android 12" e "id Software" ficam intactos.
- **Entrada vazia:** body `null`, número ou array devolvem 400 (antes, 500 sem corpo). `message` e `q` são limpos de caracteres de controle antes de validar, então só espaços ou controles devolvem 400 sem chamar o Bedrock.
- **Widget:** o botão "Pergunte ao Oráculo (IA)" perto da busca só abre e foca o chat (fecha o carrinho lateral se estiver aberto); a janela tem `width: min(360px, calc(100vw - 24px))` e não corta em telas estreitas.
- **Histórico validado:** só entram turnos objeto com `role` `user`/`assistant` e `content` string; `system` e itens inválidos são descartados (antes um item `null` causava HTTP 500), e a conversa é normalizada para alternar `user`/`assistant` como a API do Bedrock exige.

### Metadados de crítica

O fallback de `dungeon-extras.js` para jogo sem cadastro mostra "Sem nota" e a fonte "Catálogo Calabouço do Pix", sem nota ou fonte inventadas. `dados-critica.js` (código morto, nenhuma página o carregava) foi removido. Skyrim e Oblivion Remastered têm entrada própria em `METADADOS_JOGOS`. Skyrim usa a nota 74 do Metacritic (PC, Special Edition, a edição vendida no catálogo) e cita os 94 da edição original de 2011 no campo de fonte. Oblivion Remastered usa a nota 80 (Metacritic, PC, lançamento em 22/abr./2025).

---

## Desafio 3 — Concierge (branch `desafio-3-concierge`)

O Desafio 3 vive numa branch própria e num **site separado**, que roda ao mesmo tempo que o dos Desafios 1 e 2. A `main` e a stack `InfraStack` ficam como estão.

| | Desafios 1 e 2 (`main`) | Desafio 3 (`desafio-3-concierge`) |
|---|---|---|
| Stack CDK | `InfraStack` | `CalaboucoDoPix-Desafio3` |
| Tabelas | `CalaboucoProducts`, `CalaboucoOrders` | `CalaboucoProducts-Desafio3`, `CalaboucoOrders-Desafio3` |
| Site e API | CloudFront e API Gateway próprios | outro CloudFront e outra API, gerados no deploy |
| Login | User Pool próprio | outro User Pool (é preciso criar a conta de novo) |

### Isolamento entre as duas stacks

`infra/bin/infra.ts` instancia a mesma classe duas vezes. A segunda recebe três propriedades que a primeira não usa, então o template da `InfraStack` não muda (comparei o template antes e depois: só mudam os hashes dos assets):

- `nameSuffix: '-Desafio3'`: todo nome físico fixo ganha o sufixo (2 tabelas, EventBus, 2 filas, tópico SNS, política IAM do Bedrock, política de headers do CloudFront e os 7 alarmes). Sem isso as duas stacks colidiriam, e no caso do SNS e dos alarmes uma stack **sobrescreveria** a outra sem dar erro.
- `siteOriginFromDistribution: true`: o CORS e os links do Oráculo e da busca (`STORE_URL`) apontam para o CloudFront da própria stack. O domínio só existe depois do deploy, então não há parâmetro `AllowedOrigin` nessa stack, e o CORS nunca é `*`.
- `deliveryEmail: true`: cria o parâmetro `SenderEmail` e dá ao `processOrder` a permissão de enviar e-mail pelo SES.

### Mídia Digital e Mídia Física

No checkout, antes de confirmar o pagamento, a pessoa escolhe o tipo de mídia. A escolha abre um modal:

- **Mídia Digital:** pede o e-mail de entrega. O processamento gera uma key `XXXX-XXXX-XXXX` por unidade comprada e envia um e-mail agradecendo e entregando as keys.
- **Mídia Física:** pede rua e número, complemento (opcional), bairro, cidade, UF e CEP. O processamento não gera keys e envia um e-mail agradecendo e informando que os produtos vão para o endereço.

`POST /orders` passa a exigir `deliveryType` (`"digital"` ou `"physical"`) com `deliveryEmail` ou `shippingAddress`, além da `idempotencyKey`. O servidor valida e normaliza tudo (e-mail, UF entre as 27, CEP em `12345-678`, só os 6 campos do endereço são gravados) e responde 400 se faltar algo. A validação fica em `backend/delivery.mjs`.

O modal e os campos são montados com `createElement` e `textContent`, sem `innerHTML` com dado digitado. O destino fica só em memória e nunca vai para o `localStorage` nem para o `sessionStorage`. A chave de idempotência muda se o tipo ou os dados de entrega mudarem.

### E-mail pelo Amazon SES

O envio é de melhor esforço e acontece **depois** que o pedido foi confirmado. Falha do SES (conta em sandbox, remetente ou destinatário não verificado, throttling) não derruba o pedido nem manda a mensagem para a DLQ:

- o pedido grava `emailStatus: "sent"` quando o SES aceitou o envio, ou `"simulated_or_failed"` em qualquer outro caso;
- no caso de falha, o conteúdo do e-mail vai para o CloudWatch Logs para conferência, com o destinatário mascarado (`a***@dominio.com`) e o endereço de entrega omitido (só cidade e UF). As keys aparecem no log porque são mock;
- mensagem duplicada do SQS não reenvia e-mail.

A permissão IAM é só `ses:SendEmail`, limitada às identidades da conta e à condição `ses:FromAddress` igual ao `SenderEmail`.

### Agente de compras conversacional (Strands Agents + Amazon Bedrock AgentCore)

O chat do Oráculo vira um agente que pesquisa, explica e **fecha a compra na conversa**, em mídia digital ou física. O agente reaproveita as entregas dos desafios anteriores: a busca semântica do Desafio 2 e o catálogo e os pedidos orientados a eventos do Desafio 1.

```mermaid
flowchart LR
    Chat[Chat do Oráculo<br/>index.html + oraculo-agente.js] -->|POST /agent + JWT| APIGW[API Gateway HTTP]
    APIGW --> Proxy[Lambda agentProxy.mjs]
    Proxy -->|InvokeAgentRuntime<br/>sessão = SHA-256 de sub + aba| Runtime[AgentCore Runtime<br/>Python 3.12 ARM64, pacote .zip no S3]
    Runtime --> Agente[Strands Agent<br/>us.amazon.nova-pro-v1:0]
    Agente -->|buscar_produtos| Search[GET /search · Desafio 2]
    Agente -->|obter_detalhes_produto| Products[GET /products · Desafio 1]
    Agente -->|iniciar_checkout_digital / fisico<br/>com o JWT do cliente| Orders[POST /orders → EventBridge → SQS → processOrder]
    Orders -->|chaves, emailStatus| Agente
```

| Peça | O que faz |
|---|---|
| `agent/` (Python 3.12) | Agente com **Strands Agents SDK** e modelo `us.amazon.nova-pro-v1:0` (perfil de inferência do Bedrock). `main.py` é o entrypoint do AgentCore (`BedrockAgentCoreApp`: `POST /invocations` e `GET /ping`). |
| `agent/build_package.py` | Monta `agent/dist/` com o código e as dependências **já compiladas para Linux ARM64 / CPython 3.12** (`uv pip --python-platform aarch64-manylinux2014`). Sem Docker. |
| AgentCore Runtime | **Direct code deployment**: o CDK zipa `agent/dist`, envia ao bucket de assets (S3) e cria o `AWS::BedrockAgentCore::Runtime` com `PYTHON_3_12` e entrypoint `main.py`. Não há imagem nem repositório ECR, o que mantém a proposta serverless mais enxuta. |
| `backend/agentProxy.mjs` | Lambda da rota `POST /agent` (JWT do Cognito obrigatório, throttling 2 req/s, burst 5, alarme de erros). Valida a mensagem, prende a sessão ao usuário e chama `InvokeAgentRuntime`. |
| `frontend/oraculo-agente.js` | Com login e `agentEnabled: true` no `config.json`, o chat usa `/agent` e mostra um card do pedido (número, total, chaves ou endereço), montado só com `textContent`. Sem login, o chat continua no RAG do `/chat`. |
| `frontend/dados-salvos.js` | Até 2 e-mails, 2 endereços e 2 cartões fictícios por usuário (no navegador), usados no checkout, no perfil e nos atalhos do chat. |

**As 4 ferramentas do agente** (`agent/calabouco_agent/tools.py`):

| Ferramenta | Rota reaproveitada | Observação |
|---|---|---|
| `buscar_produtos(query)` | `GET /search` | Busca semântica com Titan Embeddings (Desafio 2) |
| `obter_detalhes_produto(id)` | `GET /products` | Preço oficial, descrição, planos e DLCs |
| `iniciar_checkout_digital(produto_id, email, ...)` | `POST /orders` (`pagamentoPosterior: true`) | Cria o pedido digital `AGUARDANDO_PAGAMENTO`; a chave sai depois do pagamento |
| `iniciar_checkout_fisico(produto_id, nome, email, endereco_completo, ...)` | `POST /orders` (`pagamentoPosterior: true`) | Lê o endereço escrito na conversa e valida no formato do backend; se faltar CEP, UF ou número, o agente pergunta só o que falta |

`buscar_produtos` completa cada resultado com os metadados auditados do catálogo (`modos`, `estiloDeCombate`, `tags`) e marca `atende_ao_pedido`: se o cliente pede "por turnos", "co-op", "PvP", "single-player" ou "mundo aberto", o resultado que não atende vem com `atende_ao_pedido: false` e não vira card no chat. Exemplos: Dark Souls III não é por turnos; Skyrim não tem multiplayer. Se nada atende, a ferramenta manda o agente dizer isso com transparência e oferecer as alternativas mais próximas.

### Pagamento fora do chat (cartão e PIX)

Dados de cartão nunca passam pelo modelo, pelo histórico da sessão nem pelos logs:

- **Barreira em três camadas:** `oraculo-agente.js` (não envia a mensagem), `agentProxy.mjs` (responde sem chamar o AgentCore) e `runtime.py` do agente (recusa antes do Strands). Todas detectam 13 a 19 dígitos seguidos, com espaço, ponto ou hífen entre eles; CEP, CPF e telefone não chegam a 13 dígitos.
- **Pedido aguardando pagamento:** depois da confirmação do resumo, o agente cria o pedido com `pagamentoPosterior: true`. O `createOrder` grava `status: "AGUARDANDO_PAGAMENTO"` e **não** publica o evento (sem chaves e sem e-mail ainda).
- **Cartão:** o chat mostra o botão **"Clique aqui para finalizar a sua compra"**, que abre `checkout.html?pedido=<id>`. A página (`pagamento-pedido.js`) busca o pedido no `GET /orders/{id}`, mostra o total calculado no servidor, valida o cartão fictício só no navegador, apaga os campos e chama `POST /orders/{id}/pagamento` apenas com `{ "metodoPagamento": "cartao" }`.
- **PIX:** o chat mostra um card com o mesmo visual do checkout da loja: selo **PIX 5% OFF** com o desconto já aplicado, QR Code com o castelo 🏰, **CHAVE PIX (FICTÍCIA)** `calabouco-do-pix@dungeon.com` com o botão **COPIAR**, a legenda "Escaneie o QR Code ou copie a chave." e o botão amarelo **CONFIRMAR PAGAMENTO VIA PIX**. O botão chama a mesma rota e, quando o `processOrder` confirma, troca o card pela chave digital ou pelo resumo do envio físico.
- **`backend/confirmPayment.mjs`** (`POST /orders/{orderId}/pagamento`, JWT): confere dono e método do pedido, passa `AGUARDANDO_PAGAMENTO → PENDING` com escrita condicional, marca `pagamentoSimulado: true` e publica o mesmo `OrderCreated` do checkout do site. Daí em diante é o fluxo do Desafio 1 (EventBridge → SQS → `processOrder`). Repetir a confirmação é seguro.
- Pedidos ainda não pagos aparecem em Meu Perfil com o link "Finalizar pagamento"; os pagos mostram as chaves (digital) ou a cidade de envio (físico).
- O botão "Clique aqui para finalizar a sua compra" fica centralizado e dentro do balão do chat (`box-sizing: border-box`, `max-width: 100%`, fonte e padding menores, quebra de linha permitida). Antes, o `width: 100%` + `padding` do `.btn-confirmar` num `<a>` estourava a borda do card.

### E-mails, endereços e cartões fictícios salvos

`frontend/dados-salvos.js` guarda até **2 e-mails de entrega digital**, **2 endereços físicos** e **2 cartões fictícios** por usuário, no `localStorage` do navegador (chave `calabouco_dadosSalvos:<e-mail>`), sem infra nova e sem dado pessoal no backend. O logout explícito apaga essas chaves, como já faz com perfil e carrinho.

- **Cartão:** o cadastro (perfil e checkout) pede nome, número completo, validade (MM/AA ou MM/AAAA) e CVV, mas só guarda apelido, 4 últimos dígitos, nome e validade, sem bandeira. O número completo e o CVV são descartados ao salvar, e a exibição é mascarada (`**** **** **** 1234`). A única regra de validade é o ano não ser anterior ao ano atual (`ano >= new Date().getFullYear()`), sem Luhn nem checagem de número real. A mesma regra vale no pagamento do pedido do chat (`validarCartaoFicticio`).
- **`checkout.html`:** seletor "Cartão salvo" (preenche nome e validade e dispensa o número; o CVV continua sendo pedido) e caixa "Salvar este cartão fictício". No modal de entrega, seletor "E-mail salvo"/"Endereço salvo" que preenche os campos e caixa "Salvar este e-mail/endereço". Se já houver 2, a entrega segue e só aparece o aviso.
- **`perfil.html`:** painel "Dados salvos" para ver, adicionar e remover cada item.
- **Chat:** quando o agente pede e-mail ou endereço, aparecem atalhos com os dados salvos que preenchem a caixa de mensagem (o cliente revisa e envia; o endereço vai no formato que o agente já lê). O card do pedido tem "💾 Salvar este e-mail" ou "Salvar este endereço". Cartão nunca passa pelo chat: só se escolhe ou salva cartão na página de checkout.

### Sem raciocínio interno no chat

O Amazon Nova às vezes escreve o raciocínio em `<thinking>...</thinking>` antes da resposta. O texto passa por `remover_raciocinio` no agente (`runtime.py` e `main.py`), por `removerRaciocinio` no `agentProxy.mjs` e de novo no `oraculo-agente.js`: blocos `<thinking>`/`<reasoning>` (qualquer caixa, com quebras de linha, até sem a tag de fechamento) são removidos e o texto é aparado. O system prompt também manda responder sempre em português do Brasil, mesmo quando o cliente escreve em outro idioma, e nunca mostrar tags XML ou raciocínio.

### Sem jogo inventado

No teste no ar, uma pergunta em inglês fez o modelo responder em inglês, sem chamar `buscar_produtos`, e citar jogos que a loja não vende (Disgaea 6 e Persona 5 Royal) com links para ids de outros jogos. Agora `agent/calabouco_agent/guardrail.py` confere toda resposta antes de ela sair do Runtime, sem LLM:

1. cada link `produto.html?id=N` precisa ter id e nome de um produto que as ferramentas devolveram na sessão (pega id trocado);
2. nome em **negrito** (o prompt reserva negrito para jogos e preços) precisa ser um produto devolvido pelas ferramentas ou algo que o próprio cliente escreveu;
3. jogo do catálogo citado pelo nome, com ou sem link, exige que ele tenha sido consultado com `buscar_produtos`/`obter_detalhes_produto` na sessão;
4. títulos populares que a loja não vende (Persona, Final Fantasy, Disgaea etc.) só podem aparecer se o cliente perguntou deles;
5. resposta em inglês ou espanhol é barrada: a loja responde sempre em português do Brasil (cada mensagem vai ao modelo com um lembrete de idioma).

Negrito de ênfase comum ("**três opções**") não é tratado como nome de jogo, e numerais romanos e arábicos se equivalem ("Original Sin II" = "Original Sin 2"). Esses dois falsos positivos apareceram no primeiro teste no ar, quando respostas corretas caíram no aviso seguro. O log registra o motivo de cada reprovação (só nomes de jogos, nunca a mensagem do cliente).

O catálogo vem de `GET /products` (cache de 60 s). Se alguma regra falhar, o agente recebe a lista de problemas e responde de novo uma vez; se insistir, o cliente recebe um aviso seguro em vez da sugestão. O log do Runtime registra as ferramentas chamadas em cada turno (`ferramentas=buscar_produtos`). Limite: um jogo inventado em texto corrido, sem negrito e fora da lista da regra 4, não é detectável sem LLM e depende do prompt.

### Catálogo auditado na Steam

As tags, os modos e o estilo de combate dos 20 jogos foram conferidos na página oficial de cada um na Steam (categorias da loja como Single-player, Online Co-op e PvP, gêneros e tags de usuários); World of Warcraft, que não está na Steam, foi conferido em worldofwarcraft.blizzard.com. A fonte de verdade é `scripts/catalog-metadata.mjs`, que atualiza `scripts/products.json` e `backend/data/products-enriched.json`; depois os embeddings e o JSON-LD são gerados de novo e o catálogo é gravado na tabela `CalaboucoProducts-Desafio3`. O enriquecimento antigo, gerado por LLM, tinha erros como Baldur's Gate 1 e 2 com "combate em turnos" (são tempo real com pausa), Tyranny e Dragon Age: Origins como "RPG de ação", dificuldade "muito alta" em jogos com dificuldade ajustável e tags concatenadas numa string só.

**Garantias que ficam no código, não no prompt:**

- **Confirmação em duas etapas:** a ferramenta só cria o pedido se o mesmo resumo (produto, entrega, e-mail, endereço e pagamento) foi mostrado numa mensagem **anterior**. Se o modelo pular a etapa ou algum dado mudar, a ferramenta devolve o resumo de novo e não cria nada.
- **Idempotência:** cada resumo tem uma `idempotencyKey` (UUID) que vai para o `createOrder`. Repetir a confirmação depois de um 503 reaproveita a chave, sem pedido duplicado.
- **Sessão presa ao usuário:** o `runtimeSessionId` é o SHA-256 do `sub` do JWT mais o id da aba. Outro usuário que mande o mesmo id cai em outra sessão do AgentCore.
- **Preço sempre do catálogo:** o agente nunca envia preço; o `createOrder` recalcula tudo.
- **Pagamento fora do modelo:** o agente cria o pedido aguardando pagamento e nunca recebe dados de cartão (detalhes abaixo).
- **Sem acesso direto a dados:** o role do Runtime só invoca o modelo pelo perfil de inferência configurado (condição `bedrock:InferenceProfileArn`). Não tem DynamoDB, EventBridge, SQS nem SES: tudo passa pelo HTTP API com o JWT do próprio cliente, que o API Gateway valida de novo.
- **Token e dados pessoais fora dos logs:** o proxy e o agente logam só o nome do erro. O token só existe durante a mensagem e não é devolvido ao navegador.

Para o pedido físico, `backend/delivery.mjs` aceita dois campos opcionais novos: `shippingAddress.recipientName` (nome do destinatário) e `contactEmail` (e-mail de confirmação; sem ele, vale o e-mail da conta). `deliveryEmail` continua exclusivo do digital.

### Amazon SES em sandbox (limitação transparente)

A conta AWS do bootcamp está com o SES em **sandbox** (`ProductionAccessEnabled: false`) e sem nenhuma identidade verificada (`Identities: []`). Nesse modo o SES só entrega para endereços verificados, então o envio real para o comprador fica bloqueado. O fluxo não quebra por isso:

- o `processOrder` confirma o pedido e gera as chaves **antes** de tentar o e-mail;
- a falha do SES vira `emailStatus: "simulated_or_failed"` no pedido, e o conteúdo do e-mail vai para o CloudWatch Logs com o destinatário mascarado e o endereço omitido;
- a mensagem do SQS **não** volta para a fila nem vai para a DLQ;
- a chave de ativação (digital) ou o resumo do envio (físico) aparecem no **card do chat** depois do pagamento e em **Meu Perfil** (histórico de pedidos).

Para envio real: verificar o remetente (`aws sesv2 create-email-identity --email-identity <email>`) e, em sandbox, cada destinatário; ou pedir acesso de produção ao SES.

### Como subir (rodar no CMD, com as credenciais SSO)

Antes do primeiro deploy, no SES da região `us-east-1`, verifique o e-mail remetente. Em sandbox, verifique também os e-mails que vão receber (o do comprador no caso físico, o de entrega no digital).

```
python -m pip install uv
python agent\build_package.py

cd infra
npx cdk deploy CalaboucoDoPix-Desafio3 -c agentcore=on --require-approval never ^
  --parameters CalaboucoDoPix-Desafio3:SenderEmail=remetente-verificado@seudominio.com ^
  --parameters CalaboucoDoPix-Desafio3:AlertEmail=seu@email.com
```

- `-c agentcore=on` liga o agente (Runtime, `agentProxy`, rota `POST /agent` e `agentEnabled` no `config.json`). Sem ele a stack fica sem o agente e o chat continua no RAG. O synth falha com uma mensagem clara se `agent/dist` não tiver sido gerado.
- Passe sempre o nome da stack. `cdk deploy` sem nome tentaria publicar as duas, inclusive a `InfraStack`.
- `SenderEmail` não tem valor padrão e precisa ser exatamente o e-mail verificado no SES.
- Parâmetros opcionais: `MonthlyBudgetUSD`, `BedrockModelId` (chat RAG) e `AgentModelId` (agente, padrão `us.amazon.nova-pro-v1:0`).
- Se o deploy falhar por limite de concorrência reservada da conta, acrescente `-c aiReservedConcurrency=off`.

### Outputs do deploy atual

| Output | Valor |
|---|---|
| `LojaPublicaURL` (CloudFront) | https://d23mbrx3eukhl6.cloudfront.net |
| `ApiEndpointURL` (API Gateway) | https://211r2jpuf1.execute-api.us-east-1.amazonaws.com |
| `ProductsTableName` | `CalaboucoProducts-Desafio3` |
| `ShoppingAgentRuntimeArn` | `arn:aws:bedrock-agentcore:us-east-1:982421206873:runtime/calabouco_shopping_agent_Desafio3-GTqD2NHdfN` (status `READY`) |
| `config.json` do site | `agentEnabled: true` |

Depois do deploy, a tabela de produtos da stack nova está vazia. Carregue o catálogo (no CMD, na pasta `scripts`):

```
cd ..\scripts
set PRODUCTS_TABLE=CalaboucoProducts-Desafio3
node seed.mjs
```

O deploy imprime `ApiEndpointURL`, `LojaPublicaURL` (o endereço do site novo) e `ProductsTableName`, que é o valor exato para usar em `PRODUCTS_TABLE`.

### Limitações conhecidas

- O e-mail de entrega é digitado pela pessoa. Com o cadastro aberto e o auto-confirm ligado, qualquer um pode pedir que o SES envie uma mensagem para um endereço qualquer. Em sandbox isso só alcança endereços verificados. Em produção seria preciso verificar o e-mail e limitar o volume.
- `sitemap.xml`, `robots.txt`, `llms.txt`, o JSON-LD e as metatags do `index.html` ainda citam o domínio do Desafio 2. Isso não afeta o funcionamento do site novo.
- Não há pagamento real: PIX e cartão são simulados.
- O API Gateway corta a resposta em 30 s. Resposta em streaming é o próximo passo.
- O pagamento é simulado: a página de checkout valida o cartão fictício e descarta os dados, e o PIX é confirmado pelo botão do card. Não há gateway de pagamento real.
- A filtragem de recomendações cobre as restrições explícitas (por turnos, co-op, PvP, single-player, mundo aberto). Pedidos mais subjetivos dependem do modelo e do prompt.
- O checkout conversacional compra um produto por vez (jogo ou plano de assinatura). DLCs continuam pelo carrinho do site.
- O histórico da conversa fica na memória da sessão do AgentCore (até 15 min de inatividade). Não há AgentCore Memory de longo prazo.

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
├── agent/                      # Desafio 3: agente de compras (Strands Agents + AgentCore Runtime, Python 3.12)
│   ├── main.py                 # entrypoint do AgentCore (BedrockAgentCoreApp: /invocations e /ping)
│   ├── build_package.py        # monta agent/dist (.zip ARM64) sem Docker
│   ├── requirements.txt        # strands-agents, bedrock-agentcore
│   ├── calabouco_agent/
│   │   ├── tools.py            # as 4 ferramentas (busca, detalhes, checkout digital e físico)
│   │   ├── checkout.py         # confirmação em duas etapas, endereço, totais em centavos
│   │   ├── store_api.py        # cliente HTTP das rotas da loja (biblioteca padrão)
│   │   ├── runtime.py          # validação do payload e sessões por usuário
│   │   ├── sanitize.py         # remove <thinking> e barra número de cartão
│   │   ├── agent_factory.py    # Agent do Strands + BedrockModel
│   │   ├── prompt.py
│   │   └── config.py
│   └── tests/                  # 94 testes (unittest), com o SDK real do Strands e do AgentCore
├── backend/                    # Lambdas Node.js (.mjs)
│   ├── agentProxy.mjs          # Desafio 3: POST /agent (JWT) → InvokeAgentRuntime; barra cartão e <thinking>
│   ├── confirmPayment.mjs      # Desafio 3: POST /orders/{id}/pagamento (pagamento simulado → OrderCreated)
│   ├── autoConfirmUser.mjs     # preSignUp trigger, controlado por ALLOW_AUTO_CONFIRM
│   ├── chatRag.mjs             # POST /chat — Bedrock RAG + anti-alucinação
│   ├── delivery.mjs            # Desafio 3: valida mídia digital/física, gera key XXXX-XXXX-XXXX, monta e-mails
│   ├── createOrder.mjs         # POST /orders — preço server-side em centavos, limites, idempotência, 503 se o EventBridge falhar
│   ├── getOrders.mjs           # GET /orders (paginado) e /orders/{id} — JWT, log sanitizado
│   ├── getProducts.mjs         # GET /products
│   ├── processOrder.mjs        # Consumidor SQS — batch loop + idempotência + keys e e-mail (SES) por tipo de mídia
│   ├── semanticSearch.mjs      # GET /search — embeddings + cosseno
│   ├── package.json
│   ├── data/
│   │   ├── products-enriched.json   # Catálogo enriquecido com IA
│   │   └── catalog-embeddings.json  # Vetores Titan Embed (gerado)
│   └── __tests__/
│       ├── autoConfirmUser.test.mjs  # 6 testes (inclui env var desabilitada)
│       ├── catalogData.test.mjs      # 7 testes (embeddings × products.json, WoW com planos)
│       ├── chatRag.test.mjs          # 47 testes (inclui mismatch id/nome, empate e limite de preço, histórico)
│       ├── chatRag.robustez.test.mjs # 58 testes (body null, regex de preço, "mais caro", stripInternalIds, entrada vazia)
│       ├── createOrder.test.mjs      # 58 testes (inclui quantidade, limite 50, metodoPagamento, DLC, assinatura e body inválido)
│       ├── createOrder.idempotencia.test.mjs # 25 testes (503 do EventBridge, teto de 200 unidades, centavos, idempotencyKey)
│       ├── getOrders.test.mjs
│       ├── getOrders.paginacao.test.mjs      # 4 testes (LastEvaluatedKey)
│       ├── getProducts.test.mjs
│       ├── processOrder.test.mjs     # 13 testes (inclui batch multi-record e uma chave por unidade)
│       ├── semanticSearch.test.mjs
│       └── semanticSearch.sanitizacao.test.mjs # 7 testes (query vazia/controles sem chamar o Bedrock)
├── docs/
│   ├── RELATORIO_AVALIACAO_IA.md
│   └── RELATORIO_GEO.md
├── frontend/                   # Interface Web estática
│   ├── app.js                  # carrinho com incremento de quantidade
│   ├── auth.js                 # obterUsuarioLogado com verificação de exp (JWT)
│   ├── dungeon-extras.js
│   ├── index.html              # Home com JSON-LD, OG, busca IA, chat Oráculo
│   ├── oraculo-agente.js       # Desafio 3: chat → POST /agent, card do cartão (link) e card do PIX
│   ├── pagamento-pedido.js     # Desafio 3: checkout.html?pedido=<id> (pagamento com cartão fora do chat)
│   ├── dados-salvos.js         # Desafio 3: até 2 e-mails, endereços e cartões fictícios salvos por usuário
│   ├── logo-sem-fundo.png
│   ├── og-cover.jpeg
│   ├── llms.txt
│   ├── robots.txt
│   ├── sitemap.xml
│   ├── style.css
│   ├── ucp-manifest.json
│   └── __tests__/
│       ├── app.test.js         # carrinho, renderMarkdownSafe, montarItemPedido
│       ├── auth.test.js
│       ├── paginas-reais.test.js  # scripts/páginas reais em jsdom: login, busca, carrinho, sessão
│       ├── oraculo-agente.test.js # chat com o agente, cards do cartão e do PIX
│       ├── dados-salvos.test.js   # e-mails, endereços e cartões fictícios salvos (21 testes)
│       └── package.json
├── infra/                      # IaC AWS CDK (TypeScript)
│   ├── bin/infra.ts
│   ├── lib/infra-stack.ts      # IAM Bedrock por ARN, throttling por rota, concorrência reservada, PITR, timeouts
│   ├── test/infra.test.ts      # 104 testes
│   ├── test/agente.test.ts     # 18 testes do agente (Runtime .zip, proxy, rotas, IAM, config.json)
│   └── package.json
├── scripts/                    # Scripts offline/batch
│   ├── enrich-catalog.mjs      # Enriquece catálogo com Bedrock Nova Micro
│   ├── generate-embeddings.mjs # Gera vetores Titan Embed
│   ├── generate-jsonld.mjs     # Injeta JSON-LD no index.html
│   ├── catalog-metadata.mjs    # Desafio 3: modos, combate e tags auditados na Steam (fonte de verdade)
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
# Conta com limite de concorrência baixo (ex.: 10)? Adicione: -c aiReservedConcurrency=off

# 6. Popular catálogo no DynamoDB (primeira vez)
cd ../scripts && npm install
node seed.mjs
```

---

## 🧪 Testes automatizados

1.075 testes passando localmente. Os de Node (infra, backend e frontend) também rodam no GitHub Actions a cada push/PR para `main`.

| Suíte | Testes | Comando |
|---|---|---|
| Infra CDK (`infra/`) | 122 | `node node_modules/jest/bin/jest.js --no-coverage --forceExit` |
| Backend (`backend/`) | 445 | `node --experimental-vm-modules node_modules/jest/bin/jest.js --no-coverage --forceExit` |
| Frontend (`frontend/__tests__/`) | 414 | `node node_modules/jest/bin/jest.js --no-coverage --forceExit` |
| Agente Python (`agent/`) | 94 | `python -m unittest discover -s tests -t .` (com `pip install -r requirements.txt`) |
| **Total** | **1.075** | |

Novos nesta rodada: remoção de `<thinking>` (inglês, maiúsculas, quebras de linha, tag sem fechamento) no agente, no proxy e no navegador; conferência anti-alucinação (`test_guardrail.py`: a resposta real que vazou no ar, id trocado, nome inventado sem link, jogo citado sem busca, resposta em inglês, rótulos do checkout que não são jogos) com correção e aviso seguro; bloqueio de número de cartão nas três camadas sem chamar o modelo nem logar; `atende_ao_pedido` (Dark Souls III não passa como "por turnos", Skyrim não passa como "multiplayer"); metadados auditados de todos os 20 jogos; `createOrder` com `pagamentoPosterior`; `confirmPayment` (dono, método, idempotência, corrida, 503, dados de cartão ignorados); card do cartão com o link do checkout, card do PIX com QR, chave, COPIAR e confirmação; e a página `checkout.html?pedido=`.

Estratégia de QA do Desafio 3: as decisões críticas (preço, confirmação, idempotência, validação de endereço e e-mail, isolamento de sessão) ficam em código determinístico e testado, fora do modelo. Os testes de contrato cobrem cada fronteira: payload do AgentCore (`/ping` e `/invocations` com o SDK real), schema das ferramentas que o modelo enxerga, proxy (`InvokeAgentRuntime`), roteamento do chat entre `/agent` e `/chat` com o código real da página, e o template CDK (o da `InfraStack` não muda). O que não é coberto por teste automatizado é a qualidade das respostas do modelo, avaliada manualmente.

### Pré-requisito (primeira vez)

```bash
cd infra && npm install
cd ../backend && npm install
cd ../frontend/__tests__ && npm install
cd ../../scripts && npm install
```

### Infra CDK (`infra/`) — 122 testes

`agente.test.ts` (18): rota `POST /orders/{orderId}/pagamento` com JWT e Lambda `confirmPayment`, Runtime com `CodeConfiguration` (`PYTHON_3_12`, `main.py`, código no S3, sem ECR), nome válido, variáveis da loja, IAM só com Bedrock pelo perfil de inferência (sem DynamoDB/EventBridge/SES/SQS), synth falha sem `agent/dist`, `agentProxy` com timeout de 29 s e permissão `InvokeAgentRuntime`, `POST /agent` com JWT e throttling, stage dependendo das 8 rotas, alarme, Output, `agentEnabled` só na stack com agente, e nada disso sem `shoppingAgent`. `infra.test.ts` (104):

```bash
cd infra
node node_modules/jest/bin/jest.js --no-coverage --forceExit
```

Valida: DynamoDB (tabelas, GSI, PITR), SQS+DLQ, EventBridge, Cognito (trigger + `ALLOW_AUTO_CONFIRM`), 7 Lambdas (handlers, envs, timeout de `createOrder` e de `processOrder` abaixo do visibilityTimeout da fila), 6 rotas API, stage `$default` com throttling padrão e por rota (`POST /chat`, `GET /search`, com chaves conferidas contra os `RouteKey` reais), concorrência reservada da chatRag e da semanticSearch (padrão, `off` e valor inválido), S3, CloudFront, asset do frontend sem `__tests__`, ResponseHeadersPolicy, IAM Bedrock restrito por ARN, leitura+escrita da createOrder na tabela de pedidos, exatamente 7 alarmes (5xx com a métrica `5xx` do HTTP API e nenhum `5XXError`; invocações da chatRag), notificações do Budget, Outputs.

### Backend (`backend/`) — 445 testes

Desafio 3 (64 novos): pagamento (`pagamento.test.mjs`), `<thinking>` e cartão no proxy, metadados auditados no `catalogData`, `agentProxy` (sessão presa ao usuário via SHA-256, 401/400/503, limpeza do pedido e das fontes, 429 em throttling, logs sem token/e-mail/ARN), `recipientName` e `contactEmail` no pedido físico, e-mail físico para o `contactEmail` com o destinatário omitido nos logs. Demais:

```bash
cd backend
node --experimental-vm-modules node_modules/jest/bin/jest.js --no-coverage --forceExit
```

Cobre: autoConfirmUser (com e sem `ALLOW_AUTO_CONFIRM`), createOrder (401 sem e-mail no JWT, server-side pricing em centavos com PIX exato, sanitização de quantidade, limite de 50 itens e de 200 unidades, validação de `metodoPagamento`, DLC e assinatura precificadas pelo catálogo, body inválido → 400, `idempotencyKey` (reenvio, 409, chave inválida), 503 quando o `PutEvents` lança ou devolve `FailedEntryCount`/`ErrorCode`, log sem objeto do SDK nem e-mail), processOrder (SQS + idempotência + batch multi-record + uma chave por unidade), getOrders (JWT + 403 + log sanitizado + paginação por `LastEvaluatedKey`), getProducts, semanticSearch (cosseno + fallback + query vazia/controles sem chamar o Bedrock), chatRag (RAG + anti-alucinação + mismatch id/nome + empate e limite de preço + validação do histórico + body `null` → 400 + regex de preço que ignora "até 4 jogadores" + "mais caro" que ignora "mais características" + `stripInternalIds` sem corromper texto), catalogData (embeddings × `products.json`, `planos` do WoW), `Content-Type` com `charset=utf-8` nos handlers.

### Frontend (`frontend/__tests__/`) — 414 testes

Dados salvos (21 novos, `dados-salvos.test.js`): limite de 2 por tipo e por usuário sem duplicar, cartão só com apelido/final/nome/validade (sem número completo nem CVV no storage), validade com ano >= ano atual (sem Luhn), dado corrompido ou cartão vencido ignorado, endereço do resumo do agente, `checkout.html` real (cartão salvo preenche e dispensa o número; e-mail e endereço salvos no modal de entrega; limite cheio só avisa), painel do perfil sem XSS, atalhos e "Salvar" no chat (nunca cartão), botão do cartão dentro do card e logout apagando os dados.

Desafio 3 (34 novos, `oraculo-agente.test.js`): cards do cartão e do PIX, confirmação do PIX, `checkout.html?pedido=`, cartão barrado no chat, `<thinking>` removido, `sendChatMessage` real de `index.html` em jsdom usando `/agent` com login e `/chat` sem login, dica de login uma vez, card do pedido digital e físico, card sem XSS, sessão do agente na aba e limpa no logout. Demais:

```bash
cd frontend/__tests__
node node_modules/jest/bin/jest.js --no-coverage --forceExit
```

Cobre: `auth.js` real (erros do Cognito com mensagens amigáveis, resposta não-JSON, desafio sem `AuthenticationResult`, logout completo, JWT malformado sem apagar nada), app.js real em jsdom (total e rótulo por quantidade, deduplicação de DLC/assinatura, remoção que decrementa a quantidade, releitura do `localStorage` entre abas, normalização 1..99) + checkout (agrupamento, payload `montarItemPedido` com `dlcId`/`planoId`, trava `checkoutEmAndamento`, `idempotencyKey` reaproveitada após 503/5xx/timeout/não-JSON/erro de rede e trocada após sucesso/409, 401 → login, limite de 200 unidades) + guarda de sessão do perfil, `paginas-reais.test.js` (scripts e páginas reais em jsdom: destino do redirect do login, mapeamento da busca para o catálogo, carrinho sem cupom e agrupado por id + plano, e-mail do header renderizado como texto (sem XSS), widget do Oráculo escondido com o carrinho lateral aberto, botão inline que só abre o chat, Escape e foco no carrinho, carrinho fechado com `translateX(100%)`, os dois "Sair" limpando perfil e histórico, `carrinhoCompras` corrompido em todas as páginas, `auth.js` com token válido/expirado/malformado, fallback "Sem nota"), `renderMarkdownSafe` real (negrito, itálico, links com `rel="noopener noreferrer"`, URL solta → "Ver página do jogo", payload de URL solta dentro de link sem nenhum atributo `on*`, `JaVaScRiPt:` e `data:` bloqueados, URLs com `_` intactas), GEO (robots.txt, sitemap, llms.txt, JSON-LD, og:image) e identidade visual (logo, widget de chat).

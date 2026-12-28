# Infra (AWS CDK, TypeScript)

Stack única `InfraStack` (`lib/infra-stack.ts`) do Calabouço do Pix. Arquitetura geral, fluxo de pedidos, trade-offs e totais de testes: ver o [README da raiz](../README.md).

## Recursos

| Área | Recurso |
|---|---|
| API | API Gateway HTTP com throttling padrão de 50 req/s (burst 100) e limites por rota: `POST /chat` 2 req/s (burst 5) e `GET /search` 5 req/s (burst 10). Os limites valem por rota para todos os clientes somados, não por IP |
| Rotas públicas | `GET /products`, `GET /search`, `POST /chat` |
| Rotas com JWT (Cognito) | `POST /orders`, `GET /orders`, `GET /orders/{orderId}` |
| Lambdas (Node 22) | getProducts, createOrder (timeout 15 s, leitura+escrita em `CalaboucoOrders` para a idempotência), getOrders, processOrder (29 s, abaixo do visibilityTimeout de 30 s da fila), semanticSearch e chatRag (29 s, 512 MB, concorrência reservada de 3 cada), autoConfirmUser |
| Dados | DynamoDB `CalaboucoProducts` (PK `id` numérica) e `CalaboucoOrders` (PK `orderId`, GSI `userEmail-createdAt-index`). PAY_PER_REQUEST, PITR ligado, `RemovalPolicy.DESTROY` |
| Eventos | EventBridge `CalaboucoEventBus`, regra `OrderCreated`, fila SQS `CalaboucoOrdersQueue` e DLQ `CalaboucoOrdersDLQ` (retenção 14 dias, 3 tentativas) |
| Auth | Cognito User Pool (cadastro aberto, login por e-mail) com trigger preSignUp `autoConfirmUser`, que só confirma se `ALLOW_AUTO_CONFIRM='true'` |
| IA | Bedrock restrito por IAM a `amazon.titan-embed-text-v2:0` e ao modelo de `BedrockModelId` |
| Front-end | Bucket S3 privado, CloudFront com OAC, redirecionamento para HTTPS e headers `nosniff`, `X-Frame-Options: DENY` e `Referrer-Policy`. Sem CSP nem HSTS. `BucketDeployment` publica `frontend/` sem `__tests__` e gera `config.json` |
| Observabilidade | SNS `CalaboucoAlerts` e 7 alarmes CloudWatch: DLQ, erros de 4 Lambdas, 5xx da API (métrica `5xx` do HTTP API) e invocações da chatRag (> 300 em 5 min). AWS Budget mensal **só de alerta** (gasto real 80% e 100%, previsão 100%); não bloqueia gastos |

## Parâmetros do CloudFormation

| Parâmetro | Padrão | Uso |
|---|---|---|
| `AllowedOrigin` | URL do CloudFront | Origem permitida no CORS |
| `AlertEmail` | `alertas@calabouco.dev` | Destinatário dos alarmes e do budget |
| `MonthlyBudgetUSD` | `10` | Limite do AWS Budget |
| `BedrockModelId` | `amazon.nova-micro-v1:0` | Modelo usado pelo chat |

Outputs: `ApiEndpointURL` e `LojaPublicaURL`.

## Comandos

```bash
npm install
npm run build        # tsc
npm test             # jest (76 testes; leva alguns minutos por causa do empacotamento de assets)
npx cdk synth
```

Deploy (manual):

```bash
npx cdk deploy --require-approval never \
  --parameters AllowedOrigin=https://d3eiz2ykv9d06r.cloudfront.net \
  --parameters AlertEmail=teu@email.com \
  --parameters MonthlyBudgetUSD=10 \
  --parameters BedrockModelId=amazon.nova-micro-v1:0
```

Contexto `aiReservedConcurrency` (concorrência reservada da chatRag e da semanticSearch):

| Valor | Efeito |
|---|---|
| (ausente) | 3 em cada função |
| `-c aiReservedConcurrency=5` | qualquer inteiro de 1 a 50 |
| `-c aiReservedConcurrency=off` | sem concorrência reservada (`none` e `0` também) |

Em conta nova o limite total de concorrência pode ser 10, e a AWS exige que pelo menos 10 fiquem sem reserva. Nesse caso, reservar 3 + 3 faz o deploy falhar: use `-c aiReservedConcurrency=off` ou peça aumento de cota. Valor inválido falha no `cdk synth` com mensagem clara.

## Pontos de atenção

- `Code.fromAsset('../backend')` empacota o diretório `backend/` inteiro, inclusive `node_modules` de desenvolvimento.
- `Source.asset('../frontend')` exclui `__tests__` (testes e `node_modules` de teste). O próximo deploy remove do bucket os arquivos de teste que já estavam publicados, porque o `BucketDeployment` apaga o que não está no asset.
- O throttling é aplicado por escape hatch no `CfnStage` do stage `$default`, porque criar um segundo stage `$default` faz o deploy falhar.

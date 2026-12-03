# 🏰 Calabouço do Pix - E-commerce Serverless na AWS

Aplicação de e-commerce de jogos e assinaturas construída sobre uma arquitetura **100% Serverless e orientada a eventos na AWS**, provisionada via **Infrastructure as Code (IaC)** com **AWS CDK (TypeScript)**, entregue com **Amazon S3 + Amazon CloudFront (OAC)** e invalidação automática de cache no deploy.

🔗 **Loja Pública no Ar (CloudFront HTTPS):** `[https://d3eiz2ykv9d06r.cloudfront.net](https://d3eiz2ykv9d06r.cloudfront.net)`  
🔗 **Endpoint Base da API:** `[https://bmue0jvxf4.execute-api.us-east-1.amazonaws.com](https://bmue0jvxf4.execute-api.us-east-1.amazonaws.com)`

---

## 🏗️ Arquitetura da Solução

```mermaid
flowchart TD
    Cliente[Navegador do Cliente] -->|HTTPS / Cache de Borda| CF[Amazon CloudFront]
    CF -->|Origin Access Control - OAC| S3[Amazon S3 - Bucket Privado]
    Cliente -->|Cadastro e Login| Cognito[Amazon Cognito User Pool]
    Cliente -->|GET /products| APIGW[Amazon API Gateway HTTP API]
    Cliente -->|POST /orders + JWT Token| APIGW

    Cognito -.->|Trigger PreSignUp| LambdaAuth[Lambda: autoConfirmUser]
    Cognito -.->|Valida Token JWT| APIGW

    APIGW --> LambdaProd[Lambda: getProducts]
    APIGW --> LambdaOrder[Lambda: createOrder]

    LambdaProd -->|Scan| DDBProd[(DynamoDB: CalaboucoProducts)]
    LambdaOrder -->|PutItem: PENDENTE| DDBOrd[(DynamoDB: CalaboucoOrders)]
    LambdaOrder -->|Evento: OrderCreated| EB[Amazon EventBridge]

    EB -->|Regra OrderCreatedRule| LambdaProc[Lambda: processOrder]
    LambdaProc -->|UpdateItem: CONFIRMADO| DDBOrd
```

### Serviços AWS Utilizados
* **Amazon S3:** Bucket privado (`BLOCK_ALL`) que armazena os arquivos estáticos do front-end e recebe o `config.json` gerado dinamicamente durante o deploy via `BucketDeployment`.
* **Amazon CloudFront:** Distribuição CDN configurada com **Origin Access Control (OAC)** para acessar o S3 privado com segurança, redirecionamento forçado para **HTTPS** (`REDIRECT_TO_HTTPS`) e **invalidação automática de cache (`/*`)** a cada deploy do CDK.
* **Amazon API Gateway (HTTP API):** Exposição das rotas REST (`GET /products` pública e `POST /orders` protegida por autorizador JWT) com CORS habilitado.
* **AWS Lambda (Node.js 22):** Funções isoladas por responsabilidade (`getProducts`, `createOrder`, `processOrder` e `autoConfirmUser`).
* **Amazon DynamoDB:** Banco NoSQL em modo *Pay-Per-Request* com duas tabelas: `CalaboucoProducts` (catálogo) e `CalaboucoOrders` (pedidos).
* **Amazon EventBridge:** Barramento de eventos customizado (`CalaboucoEventBus`) que desacopla a criação do pedido do processamento assíncrono via `OrderCreatedRule`.
* **Amazon Cognito:** Gestão de identidade, cadastro e autenticação de usuários com confirmação automática no pré-cadastro (`autoConfirmUser`) e emissão de tokens JWT.
* **AWS CDK (TypeScript):** Definição e provisionamento automatizado de toda a infraestrutura na nuvem.

### Regras e Recursos do Front-end
* **Controle de sessão e mochila/carrinho:** O carrinho (`carrinhoCompras` / `window.carrinho`) só opera com sessão autenticada no Cognito. Sem login, o carrinho é zerado, ações de compra/remoção/checkout exigem registro na guilda e o cabeçalho exibe o status dinâmico da **Mochila**.
* **Proteção de perfil:** A página `perfil.html` bloqueia ficha, configurações e histórico quando não há sessão ativa.
* **Camada temática de RPG (`dungeon-extras.js`):** Banner rotativo do mercador, portão etário com dupla confirmação para títulos restritos, metadados de faixa etária, nota no Metacritic, honrarias, lançamento e estúdio nos cards e na PDP, além de mural de análises com filtro, voto de utilidade e exclusão apenas das análises do próprio usuário logado.
* **Histórico local no checkout:** Ao confirmar o pedido logada, o checkout registra o resumo em `calabouco_historico` no `localStorage`.

---

## 📁 Estrutura do Repositório

```text
calabouco-do-pix-aws/
├── .github/
│   └── workflows/
│       └── ci.yml              # Pipeline de CI (GitHub Actions)
├── backend/                    # Funções AWS Lambda (.mjs)
│   ├── autoConfirmUser.mjs
│   ├── createOrder.mjs
│   ├── getProducts.mjs
│   ├── processOrder.mjs
│   ├── package.json
│   ├── package-lock.json
│   └── __tests__/              # Testes unitários do backend
│       ├── autoConfirmUser.test.mjs
│       ├── createOrder.test.mjs
│       ├── getProducts.test.mjs
│       └── processOrder.test.mjs
├── frontend/                   # Interface Web estática
│   ├── app.js
│   ├── auth.js
│   ├── carrinho.html
│   ├── checkout.html
│   ├── como-fiz.html
│   ├── dados-critica.js
│   ├── dungeon-extras.js
│   ├── index.html
│   ├── login.html
│   ├── perfil.html
│   ├── produto.html
│   ├── style.css
│   └── __tests__/              # Testes de lógica do frontend
│       ├── app.test.js
│       ├── auth.test.js
│       ├── package.json
│       └── package-lock.json
├── infra/                      # Infraestrutura como Código (AWS CDK)
│   ├── bin/
│   │   └── infra.ts
│   ├── lib/
│   │   └── infra-stack.ts
│   ├── test/
│   │   └── infra.test.ts       # Testes de infraestrutura CDK
│   ├── cdk.json
│   ├── jest.config.js
│   ├── package.json
│   ├── package-lock.json
│   ├── tsconfig.json
│   └── README.md
├── scripts/                    # Carga inicial de dados no DynamoDB
│   ├── products.json
│   └── seed.mjs
├── .gitignore
└── README.md
```

---

## 🚀 Como Reproduzir o Deploy e Invalidar o Cache

1. **Instalar dependências e subir a infraestrutura:**
   ```bash
   cd infra
   npm install
   cdk deploy
   ```
   Ao final do deploy, o CDK exibe os outputs `LojaPublicaURL` (URL HTTPS do CloudFront) e `ApiEndpointURL`, além de executar a invalidação automática (`/*`) na distribuição.

2. **Popular o catálogo inicial no DynamoDB:**
   ```bash
   cd ../scripts
   npm install @aws-sdk/client-dynamodb @aws-sdk/lib-dynamodb
   node seed.mjs
   ```

3. **Invalidação manual de cache no CloudFront (opcional, caso suba arquivos direto no S3 fora do CDK):**
   ```bash
   aws cloudfront create-invalidation --distribution-id <ID_DA_DISTRIBUICAO> --paths "/*"
   ```

---

## 🧪 Testes Automatizados

[![CI](https://github.com/nimithileth/calabouco-do-pix-aws/actions/workflows/ci.yml/badge.svg)](https://github.com/nimithileth/calabouco-do-pix-aws/actions/workflows/ci.yml)

O projeto tem três conjuntos de testes independentes, cada um com seu próprio `package.json` e `node_modules`. Eles também rodam automaticamente via GitHub Actions em todo push e pull request para a branch `main`.

### Pré-requisito

Instale as dependências em cada pasta antes de rodar os testes pela primeira vez:

```bash
cd infra && npm install
cd ../backend && npm install
cd ../frontend/__tests__ && npm install
```

### Infra CDK (`infra/`)

Valida os recursos CloudFormation sintetizados pela stack: tabelas DynamoDB, EventBus, Cognito, funções Lambda (runtime, handlers, env vars), rotas da API Gateway, bucket S3, distribuição CloudFront, permissões IAM e outputs.

```bash
cd infra
node node_modules/jest/bin/jest.js --no-coverage --forceExit
```

### Backend — Lambda handlers (`backend/`)

Testes unitários com mocks do AWS SDK para `getProducts`, `createOrder`, `processOrder` e `autoConfirmUser`. Sem credenciais reais, sem rede.

```bash
cd backend
node --experimental-vm-modules node_modules/jest/bin/jest.js --no-coverage --forceExit
```

### Frontend (`frontend/__tests__/`)

Testes de lógica pura de `auth.js` e `app.js`: normalização de erros Cognito, estado de sessão, operações de carrinho, checkout e lookup de metadados de jogos.

```bash
cd frontend/__tests__
node node_modules/jest/bin/jest.js --no-coverage --forceExit
```
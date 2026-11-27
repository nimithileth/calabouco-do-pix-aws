# 🏰 Calabouço do Pix - E-commerce Serverless na AWS

Aplicação de e-commerce de jogos e assinaturas migrada para uma arquitetura **100% Serverless e orientada a eventos na AWS**, provisionada via **Infrastructure as Code (IaC)** com **AWS CDK (TypeScript)**.

🔗 **Loja Pública no Ar:** http://infrastack-calaboucositebucketd0d87e4d-wmnyd7qgszz8.s3-website-us-east-1.amazonaws.com  
🔗 **Endpoint Base da API:** `https://bmue0jvxf4.execute-api.us-east-1.amazonaws.com`

---

## 🏗️ Arquitetura da Solução

```mermaid
flowchart TD
    Cliente[Navegador do Cliente] -->|HTML / CSS / JS| S3[Amazon S3 - Static Website]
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
* **Amazon S3:** Hospedagem estática do front-end (`index.html`, `produto.html`, `login.html`, `checkout.html`, `como-fiz.html`, `style.css`, `app.js`, `auth.js`) e geração automática do `config.json` no momento do deploy.
* **Amazon API Gateway (HTTP API):** Exposição das rotas REST (`GET /products` pública e `POST /orders` protegida por autorizador JWT) com configuração de CORS.
* **AWS Lambda (Node.js 20):** Funções isoladas por responsabilidade (`getProducts`, `createOrder`, `processOrder` e `autoConfirmUser`).
* **Amazon DynamoDB:** Banco NoSQL em modo *Pay-Per-Request* com duas tabelas: `CalaboucoProducts` (catálogo com 20 jogos e DLCs) e `CalaboucoOrders` (pedidos).
* **Amazon EventBridge:** Barramento de eventos customizado (`CalaboucoEventBus`) que desacopla a criação do pedido do processamento assíncrono.
* **Amazon Cognito:** Gestão de identidade, cadastro e autenticação de usuários com emissão de tokens JWT.
* **AWS CDK (TypeScript):** Definição e provisionamento automatizado de toda a infraestrutura na nuvem.

---

## 📁 Estrutura do Repositório

```text
calabouco-do-pix-aws/
├── backend/                # Funções AWS Lambda (.mjs)
│   ├── autoConfirmUser.mjs
│   ├── createOrder.mjs
│   ├── getProducts.mjs
│   └── processOrder.mjs
├── frontend/               # Interface Web estática
│   ├── app.js
│   ├── auth.js
│   ├── checkout.html
│   ├── como-fiz.html
│   ├── index.html
│   ├── login.html
│   ├── produto.html
│   └── style.css
├── infra/                  # Infraestrutura como Código (AWS CDK)
│   ├── bin/infra.ts
│   └── lib/infra-stack.ts
├── scripts/                # Carga inicial de dados no DynamoDB
│   ├── products.json
│   └── seed.mjs
└── README.md
```

---

## 🚀 Como Reproduzir o Deploy

1. **Instalar dependências e subir a infraestrutura:**

   ```bash
   cd infra
   npm install
   cdk deploy
   ```

2. **Popular o catálogo inicial no DynamoDB:**

   ```bash
   cd ../scripts
   npm install @aws-sdk/client-dynamodb @aws-sdk/lib-dynamodb
   node seed.mjs
   ```
import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as lambdaEventSources from 'aws-cdk-lib/aws-lambda-event-sources';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import * as integrations from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as authorizers from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as snsSubscriptions from 'aws-cdk-lib/aws-sns-subscriptions';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cloudwatchActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as agentcore from 'aws-cdk-lib/aws-bedrockagentcore';
import * as fs from 'fs';
import * as path from 'path';

/**
 * Pasta do pacote do agente (direct code deployment do AgentCore). Falha cedo, no synth, se o
 * pacote não foi gerado: sem isso o Runtime subiria sem dependências e quebraria só na 1ª chamada.
 */
export function resolveAgentPackageDir(dir?: string): string {
  const pasta = dir ?? path.join(__dirname, '../../agent/dist');
  if (!fs.existsSync(path.join(pasta, 'main.py')) || !fs.existsSync(path.join(pasta, 'strands'))) {
    throw new Error(
      `Pacote do agente não encontrado em ${pasta}. Gere com: python agent/build_package.py`,
    );
  }
  return pasta;
}

/**
 * Interpreta o contexto `aiReservedConcurrency`.
 * undefined -> 3 (padrão); 'off'/'none'/'0' -> undefined (sem reserva); inteiro 1..50 -> N.
 */
export function resolveAiReservedConcurrency(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === '') return 3;
  const s = String(raw).trim().toLowerCase();
  if (s === 'off' || s === 'none' || s === '0') return undefined;
  if (!/^\d+$/.test(s)) {
    throw new Error(`Contexto aiReservedConcurrency inválido: "${raw}". Use inteiro 1..50, 'off' ou 'none'.`);
  }
  const n = Number(s);
  if (n < 1 || n > 50) {
    throw new Error(`Contexto aiReservedConcurrency fora do intervalo 1..50: ${n}.`);
  }
  return n;
}

export interface InfraStackProps extends cdk.StackProps {
  /** Sufixo anexado a todos os nomes físicos fixos (permite uma segunda stack na mesma conta/região). Padrão ''. */
  nameSuffix?: string;
  /** true: CORS e STORE_URL vêm do CloudFront da própria stack (sem o parâmetro AllowedOrigin). Padrão false. */
  siteOriginFromDistribution?: boolean;
  /** true: processOrder envia e-mail pelo SES (parâmetro SenderEmail obrigatório). Padrão false. */
  deliveryEmail?: boolean;
  /**
   * true: o stage $default do HTTP API passa a depender de todas as rotas (DependsOn).
   * Sem isso, num deploy do ZERO o CloudFormation cria o stage em paralelo com as rotas e falha com
   * "Unable to find Route by key POST /chat within the provided RouteSettings".
   * Padrão false para não alterar o template da InfraStack já em produção.
   */
  routeStageDependency?: boolean;
  /**
   * true: agente de compras (Strands Agents) no Amazon Bedrock AgentCore Runtime, Lambda agentProxy
   * e rota POST /agent (checkout conversacional do Desafio 3). O Runtime usa direct code deployment:
   * pacote .zip (Python 3.12, Linux ARM64) no S3, sem Docker nem ECR. Padrão false.
   */
  shoppingAgent?: boolean;
  /**
   * Pasta com o pacote pronto do agente (código + dependências ARM64), gerada por
   * `python agent/build_package.py`. Padrão: agent/dist.
   */
  agentPackageDir?: string;
}

export class InfraStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: InfraStackProps) {
    super(scope, id, props);

    const nameSuffix = props?.nameSuffix ?? '';
    const siteOriginFromDistribution = props?.siteOriginFromDistribution ?? false;
    const deliveryEmail = props?.deliveryEmail ?? false;
    const routeStageDependency = props?.routeStageDependency ?? false;
    const shoppingAgent = props?.shoppingAgent ?? false;

    // A distribuição é criada depois da API; Lazy adia a resolução do domínio até o synth,
    // sem reordenar os constructs (o template legado não muda).
    let distribution: cloudfront.Distribution | undefined;
    const storeUrl = cdk.Lazy.string({
      produce: () => `https://${distribution!.distributionDomainName}`,
    });

    // ─── Parâmetros ───────────────────────────────────────────────────────────

    const allowedOriginParam = siteOriginFromDistribution
      ? undefined
      : new cdk.CfnParameter(this, 'AllowedOrigin', {
        type: 'String',
        default: 'https://d3eiz2ykv9d06r.cloudfront.net',
        description: 'Origem CORS permitida (URL pública do CloudFront)',
      });

    const alertEmailParam = new cdk.CfnParameter(this, 'AlertEmail', {
      type: 'String',
      default: 'alertas@calabouco.dev',
      description: 'E-mail para alertas CloudWatch e budget',
    });

    const monthlyBudgetParam = new cdk.CfnParameter(this, 'MonthlyBudgetUSD', {
      type: 'Number',
      default: 10,
      description: 'Limite mensal USD para AWS Budget',
    });

    const bedrockModelParam = new cdk.CfnParameter(this, 'BedrockModelId', {
      type: 'String',
      default: 'amazon.nova-micro-v1:0',
      description: 'Model ID do Amazon Bedrock para o chatbot RAG',
    });

    // Sem default: o deploy exige o valor. Precisa ser identidade verificada no SES.
    const senderParam = deliveryEmail
      ? new cdk.CfnParameter(this, 'SenderEmail', {
        type: 'String',
        allowedPattern: '^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$',
        constraintDescription: 'Informe um e-mail válido (identidade verificada no SES)',
        description: 'E-mail remetente das mensagens de entrega (identidade verificada no Amazon SES)',
      })
      : undefined;

    // ─── 1. DynamoDB ───────────────────────────────────────────────────────────

    // removalPolicy: DESTROY é intencional — ambiente de demo/portfólio para facilitar limpeza.
    // Em produção real substitua por RETAIN.
    const productsTable = new dynamodb.Table(this, 'ProductsTable', {
      tableName: `CalaboucoProducts${nameSuffix}`,
      partitionKey: { name: 'id', type: dynamodb.AttributeType.NUMBER },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
    });

    // removalPolicy: DESTROY é intencional — ambiente de demo/portfólio para facilitar limpeza.
    // Em produção real substitua por RETAIN.
    const ordersTable = new dynamodb.Table(this, 'OrdersTable', {
      tableName: `CalaboucoOrders${nameSuffix}`,
      partitionKey: { name: 'orderId', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
    });

    ordersTable.addGlobalSecondaryIndex({
      indexName: 'userEmail-createdAt-index',
      partitionKey: { name: 'userEmail', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'createdAt', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    // ─── 2. EventBridge ───────────────────────────────────────────────────────

    const eventBus = new events.EventBus(this, 'CalaboucoEventBus', {
      eventBusName: `CalaboucoEventBus${nameSuffix}`,
    });

    // ─── 3. SQS + DLQ ─────────────────────────────────────────────────────────

    const ordersDlq = new sqs.Queue(this, 'CalaboucoOrdersDLQ', {
      queueName: `CalaboucoOrdersDLQ${nameSuffix}`,
      retentionPeriod: cdk.Duration.days(14),
    });

    const ordersQueue = new sqs.Queue(this, 'CalaboucoOrdersQueue', {
      queueName: `CalaboucoOrdersQueue${nameSuffix}`,
      visibilityTimeout: cdk.Duration.seconds(30),
      deadLetterQueue: { queue: ordersDlq, maxReceiveCount: 3 },
    });

    // ─── 4. Cognito ───────────────────────────────────────────────────────────

    const autoConfirmUserFn = new lambda.Function(this, 'AutoConfirmUserFn', {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: 'autoConfirmUser.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend')),
      environment: {
        // ⚠️  Remover (ou definir como 'false') antes de ir para produção real.
        ALLOW_AUTO_CONFIRM: 'true',
      },
    });

    const userPool = new cognito.UserPool(this, 'CalaboucoUserPool', {
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      autoVerify: { email: true },
      passwordPolicy: { minLength: 6, requireLowercase: true, requireUppercase: false, requireDigits: true, requireSymbols: false },
      lambdaTriggers: { preSignUp: autoConfirmUserFn },
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const userPoolClient = userPool.addClient('CalaboucoWebClient', {
      authFlows: { userPassword: true, userSrp: true },
    });

    // ─── 5. Lambdas de comércio ───────────────────────────────────────────────

    const getProductsFn = new lambda.Function(this, 'GetProductsFn', {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: 'getProducts.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend')),
      environment: { PRODUCTS_TABLE: productsTable.tableName },
    });
    productsTable.grantReadData(getProductsFn);

    const createOrderFn = new lambda.Function(this, 'CreateOrderFn', {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: 'createOrder.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend')),
      timeout: cdk.Duration.seconds(15),
      environment: {
        ORDERS_TABLE: ordersTable.tableName,
        PRODUCTS_TABLE: productsTable.tableName,
        EVENT_BUS_NAME: eventBus.eventBusName,
      },
    });
    // createOrder faz GetItem (idempotência) e PutItem na tabela de pedidos.
    ordersTable.grantReadWriteData(createOrderFn);
    productsTable.grantReadData(createOrderFn);
    eventBus.grantPutEventsTo(createOrderFn);

    const processOrderFn = new lambda.Function(this, 'ProcessOrderFn', {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: 'processOrder.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend')),
      // Precisa ficar abaixo do visibilityTimeout da fila (30s) para a mensagem não
      // voltar a ficar visível enquanto ainda está sendo processada.
      timeout: cdk.Duration.seconds(29),
      environment: {
        ORDERS_TABLE: ordersTable.tableName,
        ...(senderParam ? { SENDER_EMAIL: senderParam.valueAsString } : {}),
      },
    });
    ordersTable.grantReadWriteData(processOrderFn);

    if (senderParam) {
      // SESv2 SendEmail usa a action ses:SendEmail. Em sandbox o destinatário também precisa
      // ser identidade verificada, então o recurso é identity/* (conta/região), restrito pelo From.
      processOrderFn.addToRolePolicy(new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ['ses:SendEmail'],
        resources: [cdk.Stack.of(this).formatArn({ service: 'ses', resource: 'identity', resourceName: '*' })],
        conditions: { StringEquals: { 'ses:FromAddress': senderParam.valueAsString } },
      }));
    }

    const getOrdersFn = new lambda.Function(this, 'GetOrdersFn', {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: 'getOrders.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend')),
      environment: { ORDERS_TABLE: ordersTable.tableName, ORDERS_GSI_NAME: 'userEmail-createdAt-index' },
    });
    ordersTable.grantReadData(getOrdersFn);

    const orderCreatedRule = new events.Rule(this, 'OrderCreatedRule', {
      eventBus,
      eventPattern: { detailType: ['OrderCreated'] },
    });
    orderCreatedRule.addTarget(new targets.SqsQueue(ordersQueue));

    processOrderFn.addEventSource(new lambdaEventSources.SqsEventSource(ordersQueue, {
      batchSize: 1,
      reportBatchItemFailures: true,
    }));

    // ─── 6. Lambdas de IA (Desafio 2) ─────────────────────────────────────────

    // Política IAM mínima para Bedrock — apenas InvokeModel nos dois modelos específicos utilizados
    const bedrockInvokePolicy = new iam.Policy(this, 'BedrockInvokePolicy', {
      policyName: `CalaboucoBedrockInvokePolicy${nameSuffix}`,
      statements: [
        new iam.PolicyStatement({
          effect: iam.Effect.ALLOW,
          actions: ['bedrock:InvokeModel'],
          resources: [
            `arn:aws:bedrock:${this.region}::foundation-model/amazon.titan-embed-text-v2:0`,
            `arn:aws:bedrock:${this.region}::foundation-model/${bedrockModelParam.valueAsString}`,
          ],
        }),
      ],
    });

    // Concorrência reservada nas Lambdas que chamam o Bedrock (limita paralelismo e custo).
    // RISCO: em contas novas o limite total de concorrência pode ser 10, e a AWS exige que o
    // "unreserved" fique >= 10. Reservar demais FAZ O DEPLOY FALHAR. Por isso é configurável:
    //   cdk deploy -c aiReservedConcurrency=off  -> não reserva (desliga)
    //   cdk deploy -c aiReservedConcurrency=5    -> usa 5 nas duas funções (inteiro 1..50)
    // Padrão (sem contexto): 3 em cada função.
    const aiReservedConcurrency = resolveAiReservedConcurrency(this.node.tryGetContext('aiReservedConcurrency'));

    const semanticSearchFn = new lambda.Function(this, 'SemanticSearchFn', {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: 'semanticSearch.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend')),
      timeout: cdk.Duration.seconds(29),
      memorySize: 512,
      reservedConcurrentExecutions: aiReservedConcurrency,
      environment: {
        AWS_REGION_OVERRIDE: this.region,
        EMBED_MODEL_ID: 'amazon.titan-embed-text-v2:0',
        ...(siteOriginFromDistribution ? { STORE_URL: storeUrl } : {}),
      },
    });
    semanticSearchFn.role?.attachInlinePolicy(bedrockInvokePolicy);

    const chatRagFn = new lambda.Function(this, 'ChatRagFn', {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: 'chatRag.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend')),
      timeout: cdk.Duration.seconds(29),
      memorySize: 512,
      reservedConcurrentExecutions: aiReservedConcurrency,
      environment: {
        AWS_REGION_OVERRIDE: this.region,
        EMBED_MODEL_ID: 'amazon.titan-embed-text-v2:0',
        BEDROCK_MODEL_ID: bedrockModelParam.valueAsString,
        ...(siteOriginFromDistribution ? { STORE_URL: storeUrl } : {}),
      },
    });
    chatRagFn.role?.attachInlinePolicy(bedrockInvokePolicy);

    // ─── 7. API Gateway ───────────────────────────────────────────────────────

    const httpApi = new apigwv2.HttpApi(this, 'CalaboucoHttpApi', {
      corsPreflight: {
        allowOrigins: [allowedOriginParam ? allowedOriginParam.valueAsString : storeUrl],
        allowMethods: [
          apigwv2.CorsHttpMethod.GET,
          apigwv2.CorsHttpMethod.POST,
          apigwv2.CorsHttpMethod.OPTIONS,
        ],
        allowHeaders: ['Content-Type', 'Authorization'],
      },
    });

    // Aplica throttling no stage $default gerenciado pelo HttpApi via escape hatch.
    // Protege os endpoints públicos /chat e /search (Bedrock) contra abuso de custo.
    const cfnDefaultStage = httpApi.defaultStage?.node.defaultChild as apigwv2.CfnStage;
    if (cfnDefaultStage) {
      cfnDefaultStage.defaultRouteSettings = {
        throttlingRateLimit: 50,   // requisições/segundo em regime estacionário
        throttlingBurstLimit: 100, // pico máximo de requisições simultâneas
      };
      // Limites mais baixos por rota nas rotas públicas que chamam o Bedrock.
      // A chave precisa ser idêntica ao RouteKey da rota ("<METODO> <path>").
      cfnDefaultStage.routeSettings = {
        'POST /chat': { ThrottlingRateLimit: 2, ThrottlingBurstLimit: 5 },
        'GET /search': { ThrottlingRateLimit: 5, ThrottlingBurstLimit: 10 },
        // Agente de compras: cada mensagem pode chamar o Bedrock várias vezes (ferramentas).
        ...(shoppingAgent ? { 'POST /agent': { ThrottlingRateLimit: 2, ThrottlingBurstLimit: 5 } } : {}),
      };
    }

    const authorizer = new authorizers.HttpUserPoolAuthorizer(
      'CalaboucoAuthorizer', userPool, { userPoolClients: [userPoolClient] }
    );

    httpApi.addRoutes({ path: '/products', methods: [apigwv2.HttpMethod.GET], integration: new integrations.HttpLambdaIntegration('GetProductsIntegration', getProductsFn) });
    httpApi.addRoutes({ path: '/orders', methods: [apigwv2.HttpMethod.POST], integration: new integrations.HttpLambdaIntegration('CreateOrderIntegration', createOrderFn), authorizer });
    httpApi.addRoutes({ path: '/orders', methods: [apigwv2.HttpMethod.GET], integration: new integrations.HttpLambdaIntegration('GetOrdersIntegration', getOrdersFn), authorizer });
    httpApi.addRoutes({ path: '/orders/{orderId}', methods: [apigwv2.HttpMethod.GET], integration: new integrations.HttpLambdaIntegration('GetOrderByIdIntegration', getOrdersFn), authorizer });

    // Rotas de IA — públicas (sem autenticação JWT)
    httpApi.addRoutes({ path: '/search', methods: [apigwv2.HttpMethod.GET], integration: new integrations.HttpLambdaIntegration('SemanticSearchIntegration', semanticSearchFn) });
    httpApi.addRoutes({ path: '/chat', methods: [apigwv2.HttpMethod.POST], integration: new integrations.HttpLambdaIntegration('ChatRagIntegration', chatRagFn) });

    // ─── 7b. Agente de compras: Strands + Bedrock AgentCore (Desafio 3) ──────
    //
    // Chat (frontend) → POST /agent (JWT) → agentProxyFn → InvokeAgentRuntime → AgentCore Runtime
    // (pacote .zip ARM64 de agent/dist no S3) → ferramentas Strands → este mesmo HTTP API:
    // GET /search (Desafio 2), GET /products (Desafio 1) e POST /orders com o JWT do cliente.
    // O agente não tem permissão de DynamoDB/EventBridge: só Bedrock (modelo) e as rotas públicas da loja.
    let agentProxyFn: lambda.Function | undefined;
    let confirmPaymentFn: lambda.Function | undefined;
    let agentRuntime: agentcore.Runtime | undefined;
    if (shoppingAgent) {
      const agentModelParam = new cdk.CfnParameter(this, 'AgentModelId', {
        type: 'String',
        default: 'us.amazon.nova-pro-v1:0',
        allowedPattern: '^[a-z]{2,4}\\.[A-Za-z0-9.:-]+$',
        description: 'Perfil de inferência do Amazon Bedrock usado pelo agente de compras (Strands)',
      });

      agentRuntime = new agentcore.Runtime(this, 'ShoppingAgentRuntime', {
        // Nome aceita só [A-Za-z0-9_]: o sufixo "-Desafio3" vira "_Desafio3".
        runtimeName: `calabouco_shopping_agent${nameSuffix.replace(/[^A-Za-z0-9_]/g, '_')}`,
        description: 'Calabouco do Pix - agente de compras com checkout conversacional (Strands Agents)',
        // Direct code deployment: o CDK zipa a pasta, envia ao bucket de assets (S3) e o Runtime
        // executa `python main.py` em Python 3.12 / ARM64. Sem Docker nem ECR.
        agentRuntimeArtifact: agentcore.AgentRuntimeArtifact.fromCodeAsset({
          path: resolveAgentPackageDir(props?.agentPackageDir),
          runtime: agentcore.AgentCoreRuntime.PYTHON_3_12,
          entrypoint: ['main.py'],
        }),
        environmentVariables: {
          STORE_API_URL: httpApi.apiEndpoint,
          STORE_URL: allowedOriginParam ? allowedOriginParam.valueAsString : storeUrl,
          AGENT_MODEL_ID: agentModelParam.valueAsString,
        },
      });

      // Converse/ConverseStream via perfil de inferência: o perfil + os modelos que ele roteia,
      // e só quando a chamada vem por ESTE perfil (condição bedrock:InferenceProfileArn).
      const inferenceProfileArn = `arn:aws:bedrock:${this.region}:${this.account}:inference-profile/${agentModelParam.valueAsString}`;
      agentRuntime.addToRolePolicy(new iam.PolicyStatement({
        actions: ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream'],
        resources: [inferenceProfileArn],
      }));
      agentRuntime.addToRolePolicy(new iam.PolicyStatement({
        actions: ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream'],
        resources: ['arn:aws:bedrock:*::foundation-model/*'],
        conditions: { StringEquals: { 'bedrock:InferenceProfileArn': inferenceProfileArn } },
      }));

      agentProxyFn = new lambda.Function(this, 'AgentProxyFn', {
        runtime: lambda.Runtime.NODEJS_22_X,
        handler: 'agentProxy.handler',
        code: lambda.Code.fromAsset(path.join(__dirname, '../../backend')),
        // Abaixo do limite de 30 s da integração do HTTP API.
        timeout: cdk.Duration.seconds(29),
        memorySize: 256,
        reservedConcurrentExecutions: aiReservedConcurrency,
        environment: { AGENT_RUNTIME_ARN: agentRuntime.agentRuntimeArn },
      });
      agentRuntime.grantInvokeRuntime(agentProxyFn);

      // Com JWT: o agente cria pedidos em nome do cliente, então só usuário logado conversa com ele.
      // Visitante sem login continua no /chat (RAG do Desafio 2).
      httpApi.addRoutes({ path: '/agent', methods: [apigwv2.HttpMethod.POST], integration: new integrations.HttpLambdaIntegration('AgentProxyIntegration', agentProxyFn), authorizer });

      // Pagamento (simulado) do pedido que o agente criou AGUARDANDO_PAGAMENTO: cartão na página
      // checkout.html?pedido=<id>, PIX no card do chat. Recebe só { metodoPagamento } (nunca dados
      // de cartão), passa o pedido para PENDING e publica o mesmo OrderCreated do checkout do site.
      confirmPaymentFn = new lambda.Function(this, 'ConfirmPaymentFn', {
        runtime: lambda.Runtime.NODEJS_22_X,
        handler: 'confirmPayment.handler',
        code: lambda.Code.fromAsset(path.join(__dirname, '../../backend')),
        timeout: cdk.Duration.seconds(15),
        environment: { ORDERS_TABLE: ordersTable.tableName, EVENT_BUS_NAME: eventBus.eventBusName },
      });
      ordersTable.grantReadWriteData(confirmPaymentFn);
      eventBus.grantPutEventsTo(confirmPaymentFn);
      httpApi.addRoutes({ path: '/orders/{orderId}/pagamento', methods: [apigwv2.HttpMethod.POST], integration: new integrations.HttpLambdaIntegration('ConfirmPaymentIntegration', confirmPaymentFn), authorizer });
    }

    // O stage usa routeSettings com as chaves 'POST /chat' e 'GET /search'. Num deploy do zero o
    // CloudFormation cria o stage em paralelo com as rotas, e o routeSettings falha se a rota ainda
    // não existe. O DependsOn força: rotas primeiro, stage depois. Cobre TODAS as rotas (inclusive as
    // que forem adicionadas no futuro), porque busca as HttpRoute filhas da API em vez de listá-las.
    if (routeStageDependency && cfnDefaultStage) {
      httpApi.node.findAll()
        .filter((c): c is apigwv2.HttpRoute => c instanceof apigwv2.HttpRoute)
        .forEach((rota) => cfnDefaultStage.addDependency(rota.node.defaultChild as cdk.CfnResource));
    }

    // ─── 8. S3 + CloudFront ───────────────────────────────────────────────────

    const siteBucket = new s3.Bucket(this, 'CalaboucoSiteBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    const securityHeadersPolicy = new cloudfront.ResponseHeadersPolicy(this, 'CalaboucoSecurityHeaders', {
      responseHeadersPolicyName: `CalaboucoSecurityHeaders${nameSuffix}`,
      securityHeadersBehavior: {
        contentTypeOptions: { override: true },
        frameOptions: { frameOption: cloudfront.HeadersFrameOption.DENY, override: true },
        referrerPolicy: { referrerPolicy: cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN, override: true },
      },
    });

    const dist = new cloudfront.Distribution(this, 'CalaboucoDistribution', {
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        responseHeadersPolicy: securityHeadersPolicy,
        cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
      },
      defaultRootObject: 'index.html',
    });
    distribution = dist;

    new s3deploy.BucketDeployment(this, 'DeployFrontend', {
      sources: [
        // Exclui os testes do frontend (node_modules/arquivos de teste) da publicação.
        s3deploy.Source.asset(path.join(__dirname, '../../frontend'), { exclude: ['__tests__', '__tests__/**'] }),
        s3deploy.Source.jsonData('config.json', {
          apiUrl: httpApi.apiEndpoint,
          userPoolId: userPool.userPoolId,
          clientId: userPoolClient.userPoolClientId,
          region: this.region,
          // O chat do Oráculo só usa POST /agent quando a rota existe.
          ...(shoppingAgent ? { agentEnabled: true } : {}),
        }),
      ],
      destinationBucket: siteBucket,
      distribution: dist,
      distributionPaths: ['/*'],
    });

    // ─── 9. SNS + CloudWatch Alarms ───────────────────────────────────────────

    const alertTopic = new sns.Topic(this, 'CalaboucoAlerts', {
      topicName: `CalaboucoAlerts${nameSuffix}`,
      displayName: 'Calabouço do Pix — Alertas',
    });
    alertTopic.addSubscription(new snsSubscriptions.EmailSubscription(alertEmailParam.valueAsString));
    const snsAction = new cloudwatchActions.SnsAction(alertTopic);

    const makeErrorAlarm = (id: string, name: string, fn: lambda.Function) =>
      new cloudwatch.Alarm(this, id, {
        alarmName: `${name}${nameSuffix}`,
        metric: fn.metricErrors({ period: cdk.Duration.minutes(1), statistic: 'Sum' }),
        threshold: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        evaluationPeriods: 1,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      });

    const dlqAlarm = new cloudwatch.Alarm(this, 'DlqMessagesAlarm', {
      alarmName: `CalaboucoDLQMessages${nameSuffix}`,
      metric: ordersDlq.metricApproximateNumberOfMessagesVisible({ period: cdk.Duration.minutes(1), statistic: 'Maximum' }),
      threshold: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });

    const processOrderErrorsAlarm = makeErrorAlarm('ProcessOrderErrorsAlarm', 'CalaboucoProcessOrderErrors', processOrderFn);
    const createOrderErrorsAlarm  = makeErrorAlarm('CreateOrderErrorsAlarm',  'CalaboucoCreateOrderErrors',  createOrderFn);
    const semanticSearchErrorsAlarm = makeErrorAlarm('SemanticSearchErrorsAlarm', 'CalaboucoSemanticSearchErrors', semanticSearchFn);
    const chatRagErrorsAlarm = makeErrorAlarm('ChatRagErrorsAlarm', 'CalaboucoChatRagErrors', chatRagFn);

    const api5xxAlarm = new cloudwatch.Alarm(this, 'Api5xxAlarm', {
      alarmName: `CalaboucoApi5xx${nameSuffix}`,
      // HTTP API publica '5xx'; a métrica '5XXError' é de REST API e nunca dispara aqui.
      metric: httpApi.metricServerError({ period: cdk.Duration.minutes(1), statistic: 'Sum' }),
      threshold: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });

    // Detecta abuso cedo: muitas invocações do chat (Bedrock) em 5 minutos.
    const chatRagInvocationsAlarm = new cloudwatch.Alarm(this, 'ChatRagInvocationsAlarm', {
      alarmName: `CalaboucoChatRagInvocations${nameSuffix}`,
      metric: chatRagFn.metricInvocations({ period: cdk.Duration.minutes(5), statistic: 'Sum' }),
      threshold: 300,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });

    const agentProxyErrorsAlarm = agentProxyFn
      ? makeErrorAlarm('AgentProxyErrorsAlarm', 'CalaboucoAgentProxyErrors', agentProxyFn)
      : undefined;
    const confirmPaymentErrorsAlarm = confirmPaymentFn
      ? makeErrorAlarm('ConfirmPaymentErrorsAlarm', 'CalaboucoConfirmPaymentErrors', confirmPaymentFn)
      : undefined;

    [dlqAlarm, processOrderErrorsAlarm, createOrderErrorsAlarm, semanticSearchErrorsAlarm, chatRagErrorsAlarm, api5xxAlarm, chatRagInvocationsAlarm, agentProxyErrorsAlarm, confirmPaymentErrorsAlarm]
      .forEach((a) => a?.addAlarmAction(snsAction));

    // ─── 10. AWS Budget ───────────────────────────────────────────────────────

    // O budget é apenas de ALERTA (e-mail): NÃO bloqueia nem limita gastos.
    // Sem Budget Actions automáticas (exigiriam roles/IAM extras e podem quebrar o deploy).
    // Sem BudgetName fixo: mudanças como incluir uma notificação forçam replacement do
    // AWS::Budgets::Budget, e o CloudFormation cria o novo antes de apagar o antigo. Com nome
    // fixo o novo colide com o antigo ("same name but a different internalId"). Sem nome, o
    // CloudFormation gera um nome único a cada recurso.
    new cdk.CfnResource(this, 'CalaboucoBudget', {
      type: 'AWS::Budgets::Budget',
      properties: {
        Budget: {
          BudgetType: 'COST',
          TimeUnit: 'MONTHLY',
          BudgetLimit: { Amount: monthlyBudgetParam.valueAsNumber, Unit: 'USD' },
        },
        NotificationsWithSubscribers: [
          {
            Notification: { NotificationType: 'ACTUAL', ComparisonOperator: 'GREATER_THAN', Threshold: 80, ThresholdType: 'PERCENTAGE' },
            Subscribers: [{ SubscriptionType: 'EMAIL', Address: alertEmailParam.valueAsString }],
          },
          {
            Notification: { NotificationType: 'ACTUAL', ComparisonOperator: 'GREATER_THAN', Threshold: 100, ThresholdType: 'PERCENTAGE' },
            Subscribers: [{ SubscriptionType: 'EMAIL', Address: alertEmailParam.valueAsString }],
          },
          {
            Notification: { NotificationType: 'FORECASTED', ComparisonOperator: 'GREATER_THAN', Threshold: 100, ThresholdType: 'PERCENTAGE' },
            Subscribers: [{ SubscriptionType: 'EMAIL', Address: alertEmailParam.valueAsString }],
          },
        ],
      },
    });

    // ─── Outputs ─────────────────────────────────────────────────────────────

    new cdk.CfnOutput(this, 'ApiEndpointURL', { value: httpApi.apiEndpoint });
    new cdk.CfnOutput(this, 'LojaPublicaURL', { value: `https://${dist.distributionDomainName}` });
    // Com sufixo, o nome da tabela difere do padrão: expõe o nome exato para o seed.mjs (PRODUCTS_TABLE).
    // Só na stack sufixada, para não alterar o template da InfraStack.
    if (nameSuffix) {
      new cdk.CfnOutput(this, 'ProductsTableName', { value: productsTable.tableName });
    }
    if (agentRuntime) {
      new cdk.CfnOutput(this, 'ShoppingAgentRuntimeArn', { value: agentRuntime.agentRuntimeArn });
    }
  }
}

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
import * as path from 'path';

export class InfraStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // ─── Parâmetros ───────────────────────────────────────────────────────────

    // RF-04: origem CORS configurável via parâmetro de deploy
    const allowedOriginParam = new cdk.CfnParameter(this, 'AllowedOrigin', {
      type: 'String',
      default: 'https://d3eiz2ykv9d06r.cloudfront.net',
      description: 'Origem permitida para CORS (URL pública do CloudFront)',
    });

    // RF-05: e-mail para alertas e budget
    const alertEmailParam = new cdk.CfnParameter(this, 'AlertEmail', {
      type: 'String',
      default: 'alertas@calabouco.dev',
      description: 'E-mail para receber alertas CloudWatch e notificações de budget',
    });

    // RF-05: limite mensal de budget em USD
    const monthlyBudgetParam = new cdk.CfnParameter(this, 'MonthlyBudgetUSD', {
      type: 'Number',
      default: 10,
      description: 'Limite mensal de custo em USD para o AWS Budget',
    });

    // ─── 1. Tabelas DynamoDB ───────────────────────────────────────────────────

    const productsTable = new dynamodb.Table(this, 'ProductsTable', {
      tableName: 'CalaboucoProducts',
      partitionKey: { name: 'id', type: dynamodb.AttributeType.NUMBER },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const ordersTable = new dynamodb.Table(this, 'OrdersTable', {
      tableName: 'CalaboucoOrders',
      partitionKey: { name: 'orderId', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // RF-02: GSI para consultar pedidos por usuário sem Scan
    ordersTable.addGlobalSecondaryIndex({
      indexName: 'userEmail-createdAt-index',
      partitionKey: { name: 'userEmail', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'createdAt', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    // ─── 2. EventBridge Custom Bus ────────────────────────────────────────────

    const eventBus = new events.EventBus(this, 'CalaboucoEventBus', {
      eventBusName: 'CalaboucoEventBus',
    });

    // ─── 3. SQS — Fila principal + DLQ (RF-01) ────────────────────────────────

    const ordersDlq = new sqs.Queue(this, 'CalaboucoOrdersDLQ', {
      queueName: 'CalaboucoOrdersDLQ',
      retentionPeriod: cdk.Duration.days(14),
    });

    const ordersQueue = new sqs.Queue(this, 'CalaboucoOrdersQueue', {
      queueName: 'CalaboucoOrdersQueue',
      visibilityTimeout: cdk.Duration.seconds(30),
      deadLetterQueue: {
        queue: ordersDlq,
        maxReceiveCount: 3,
      },
    });

    // ─── 4. Cognito + AutoConfirm Trigger ─────────────────────────────────────

    const autoConfirmUserFn = new lambda.Function(this, 'AutoConfirmUserFn', {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: 'autoConfirmUser.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend')),
    });

    const userPool = new cognito.UserPool(this, 'CalaboucoUserPool', {
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      autoVerify: { email: true },
      passwordPolicy: {
        minLength: 6,
        requireLowercase: true,
        requireUppercase: false,
        requireDigits: true,
        requireSymbols: false,
      },
      lambdaTriggers: {
        preSignUp: autoConfirmUserFn,
      },
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const userPoolClient = userPool.addClient('CalaboucoWebClient', {
      authFlows: {
        userPassword: true,
        userSrp: true,
      },
    });

    // ─── 5. Lambdas de Produtos e Pedidos ─────────────────────────────────────

    const getProductsFn = new lambda.Function(this, 'GetProductsFn', {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: 'getProducts.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend')),
      environment: {
        PRODUCTS_TABLE: productsTable.tableName,
      },
    });
    productsTable.grantReadData(getProductsFn);

    const createOrderFn = new lambda.Function(this, 'CreateOrderFn', {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: 'createOrder.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend')),
      environment: {
        ORDERS_TABLE: ordersTable.tableName,
        PRODUCTS_TABLE: productsTable.tableName,  // RF-03: busca preço server-side
        EVENT_BUS_NAME: eventBus.eventBusName,
      },
    });
    ordersTable.grantWriteData(createOrderFn);
    productsTable.grantReadData(createOrderFn);   // RF-03: leitura do catálogo
    eventBus.grantPutEventsTo(createOrderFn);

    const processOrderFn = new lambda.Function(this, 'ProcessOrderFn', {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: 'processOrder.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend')),
      environment: {
        ORDERS_TABLE: ordersTable.tableName,
      },
    });
    ordersTable.grantReadWriteData(processOrderFn);

    // RF-02: Lambda para consultar pedidos do usuário autenticado
    const getOrdersFn = new lambda.Function(this, 'GetOrdersFn', {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: 'getOrders.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend')),
      environment: {
        ORDERS_TABLE: ordersTable.tableName,
        ORDERS_GSI_NAME: 'userEmail-createdAt-index',
      },
    });
    ordersTable.grantReadData(getOrdersFn);

    // RF-01: EventBridge → SQS (substitui invocação direta da Lambda)
    const orderCreatedRule = new events.Rule(this, 'OrderCreatedRule', {
      eventBus,
      eventPattern: {
        detailType: ['OrderCreated'],
      },
    });
    orderCreatedRule.addTarget(new targets.SqsQueue(ordersQueue));

    // RF-01: SQS → processOrderFn (com suporte a partial batch failures)
    processOrderFn.addEventSource(new lambdaEventSources.SqsEventSource(ordersQueue, {
      batchSize: 1,
      reportBatchItemFailures: true,
    }));

    // ─── 6. API Gateway HTTP API ───────────────────────────────────────────────

    // RF-04: CORS restrito ao domínio do CloudFront (parâmetro AllowedOrigin)
    const httpApi = new apigwv2.HttpApi(this, 'CalaboucoHttpApi', {
      corsPreflight: {
        allowOrigins: [allowedOriginParam.valueAsString],
        allowMethods: [
          apigwv2.CorsHttpMethod.GET,
          apigwv2.CorsHttpMethod.POST,
          apigwv2.CorsHttpMethod.OPTIONS,
        ],
        allowHeaders: ['Content-Type', 'Authorization'],
      },
    });

    const authorizer = new authorizers.HttpUserPoolAuthorizer(
      'CalaboucoAuthorizer',
      userPool,
      { userPoolClients: [userPoolClient] }
    );

    httpApi.addRoutes({
      path: '/products',
      methods: [apigwv2.HttpMethod.GET],
      integration: new integrations.HttpLambdaIntegration('GetProductsIntegration', getProductsFn),
    });

    httpApi.addRoutes({
      path: '/orders',
      methods: [apigwv2.HttpMethod.POST],
      integration: new integrations.HttpLambdaIntegration('CreateOrderIntegration', createOrderFn),
      authorizer,
    });

    // RF-02: rotas de consulta de pedidos autenticadas
    httpApi.addRoutes({
      path: '/orders',
      methods: [apigwv2.HttpMethod.GET],
      integration: new integrations.HttpLambdaIntegration('GetOrdersIntegration', getOrdersFn),
      authorizer,
    });

    httpApi.addRoutes({
      path: '/orders/{orderId}',
      methods: [apigwv2.HttpMethod.GET],
      integration: new integrations.HttpLambdaIntegration('GetOrderByIdIntegration', getOrdersFn),
      authorizer,
    });

    // ─── 7. Bucket S3 Privado ─────────────────────────────────────────────────

    const siteBucket = new s3.Bucket(this, 'CalaboucoSiteBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // ─── 8. CloudFront com OAC + headers de segurança (RF-11) ─────────────────

    // RF-11: ResponseHeadersPolicy com X-Content-Type-Options, X-Frame-Options, Referrer-Policy
    const securityHeadersPolicy = new cloudfront.ResponseHeadersPolicy(
      this,
      'CalaboucoSecurityHeaders',
      {
        responseHeadersPolicyName: 'CalaboucoSecurityHeaders',
        securityHeadersBehavior: {
          contentTypeOptions: { override: true },
          frameOptions: {
            frameOption: cloudfront.HeadersFrameOption.DENY,
            override: true,
          },
          referrerPolicy: {
            referrerPolicy: cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
            override: true,
          },
        },
      }
    );

    const distribution = new cloudfront.Distribution(this, 'CalaboucoDistribution', {
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        responseHeadersPolicy: securityHeadersPolicy,
        // RF-11: ficheiros dinâmicos (HTML, config, manifests) sem cache agressivo
        cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
      },
      // RF-11: ficheiros estáticos com hash podem ter cache longo (futuro bundler)
      // additionalBehaviors['/assets/*'] com max-age=31536000 — preparado aqui como comentário
      defaultRootObject: 'index.html',
    });

    // ─── 9. Deploy do Front-end + Invalidação de Cache ────────────────────────

    new s3deploy.BucketDeployment(this, 'DeployFrontend', {
      sources: [
        s3deploy.Source.asset(path.join(__dirname, '../../frontend')),
        s3deploy.Source.jsonData('config.json', {
          apiUrl: httpApi.apiEndpoint,
          userPoolId: userPool.userPoolId,
          clientId: userPoolClient.userPoolClientId,
          region: this.region,
        }),
      ],
      destinationBucket: siteBucket,
      distribution,
      distributionPaths: ['/*'],
    });

    // ─── 10. SNS + CloudWatch Alarms (RF-05) ──────────────────────────────────

    const alertTopic = new sns.Topic(this, 'CalaboucoAlerts', {
      topicName: 'CalaboucoAlerts',
      displayName: 'Calabouço do Pix — Alertas',
    });

    alertTopic.addSubscription(
      new snsSubscriptions.EmailSubscription(alertEmailParam.valueAsString)
    );

    const snsAction = new cloudwatchActions.SnsAction(alertTopic);

    // Alarme: mensagens visíveis na DLQ > 0
    const dlqAlarm = new cloudwatch.Alarm(this, 'DlqMessagesAlarm', {
      alarmName: 'CalaboucoDLQMessages',
      alarmDescription: 'Mensagens na DLQ de pedidos — requer investigação',
      metric: ordersDlq.metricApproximateNumberOfMessagesVisible({
        period: cdk.Duration.minutes(1),
        statistic: 'Maximum',
      }),
      threshold: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    dlqAlarm.addAlarmAction(snsAction);

    // Alarme: erros na Lambda processOrder
    const processOrderErrorsAlarm = new cloudwatch.Alarm(this, 'ProcessOrderErrorsAlarm', {
      alarmName: 'CalaboucoProcessOrderErrors',
      alarmDescription: 'Erros na Lambda processOrder',
      metric: processOrderFn.metricErrors({
        period: cdk.Duration.minutes(1),
        statistic: 'Sum',
      }),
      threshold: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    processOrderErrorsAlarm.addAlarmAction(snsAction);

    // Alarme: erros na Lambda createOrder
    const createOrderErrorsAlarm = new cloudwatch.Alarm(this, 'CreateOrderErrorsAlarm', {
      alarmName: 'CalaboucoCreateOrderErrors',
      alarmDescription: 'Erros na Lambda createOrder',
      metric: createOrderFn.metricErrors({
        period: cdk.Duration.minutes(1),
        statistic: 'Sum',
      }),
      threshold: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    createOrderErrorsAlarm.addAlarmAction(snsAction);

    // Alarme: erros 5xx no API Gateway
    const api5xxAlarm = new cloudwatch.Alarm(this, 'Api5xxAlarm', {
      alarmName: 'CalaboucoApi5xx',
      alarmDescription: 'Erros 5xx no API Gateway',
      metric: new cloudwatch.Metric({
        namespace: 'AWS/ApiGateway',
        metricName: '5XXError',
        dimensionsMap: {
          ApiId: httpApi.apiId,
        },
        period: cdk.Duration.minutes(1),
        statistic: 'Sum',
      }),
      threshold: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    api5xxAlarm.addAlarmAction(snsAction);

    // ─── 11. AWS Budget (RF-05) ───────────────────────────────────────────────

    new cdk.CfnResource(this, 'CalaboucoBudget', {
      type: 'AWS::Budgets::Budget',
      properties: {
        Budget: {
          BudgetName: 'CalaboucoBudget',
          BudgetType: 'COST',
          TimeUnit: 'MONTHLY',
          BudgetLimit: {
            Amount: monthlyBudgetParam.valueAsNumber,
            Unit: 'USD',
          },
        },
        NotificationsWithSubscribers: [
          {
            Notification: {
              NotificationType: 'ACTUAL',
              ComparisonOperator: 'GREATER_THAN',
              Threshold: 80,
              ThresholdType: 'PERCENTAGE',
            },
            Subscribers: [
              { SubscriptionType: 'EMAIL', Address: alertEmailParam.valueAsString },
            ],
          },
          {
            Notification: {
              NotificationType: 'FORECASTED',
              ComparisonOperator: 'GREATER_THAN',
              Threshold: 100,
              ThresholdType: 'PERCENTAGE',
            },
            Subscribers: [
              { SubscriptionType: 'EMAIL', Address: alertEmailParam.valueAsString },
            ],
          },
        ],
      },
    });

    // ─── Outputs ─────────────────────────────────────────────────────────────

    new cdk.CfnOutput(this, 'ApiEndpointURL', {
      value: httpApi.apiEndpoint,
    });

    new cdk.CfnOutput(this, 'LojaPublicaURL', {
      value: `https://${distribution.distributionDomainName}`,
    });
  }
}

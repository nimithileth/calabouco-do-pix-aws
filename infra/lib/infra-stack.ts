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
import * as path from 'path';

export class InfraStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // ─── Parâmetros ───────────────────────────────────────────────────────────

    const allowedOriginParam = new cdk.CfnParameter(this, 'AllowedOrigin', {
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

    // ─── 1. DynamoDB ───────────────────────────────────────────────────────────

    // removalPolicy: DESTROY é intencional — ambiente de demo/portfólio para facilitar limpeza.
    // Em produção real substitua por RETAIN.
    const productsTable = new dynamodb.Table(this, 'ProductsTable', {
      tableName: 'CalaboucoProducts',
      partitionKey: { name: 'id', type: dynamodb.AttributeType.NUMBER },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
    });

    // removalPolicy: DESTROY é intencional — ambiente de demo/portfólio para facilitar limpeza.
    // Em produção real substitua por RETAIN.
    const ordersTable = new dynamodb.Table(this, 'OrdersTable', {
      tableName: 'CalaboucoOrders',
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
      eventBusName: 'CalaboucoEventBus',
    });

    // ─── 3. SQS + DLQ ─────────────────────────────────────────────────────────

    const ordersDlq = new sqs.Queue(this, 'CalaboucoOrdersDLQ', {
      queueName: 'CalaboucoOrdersDLQ',
      retentionPeriod: cdk.Duration.days(14),
    });

    const ordersQueue = new sqs.Queue(this, 'CalaboucoOrdersQueue', {
      queueName: 'CalaboucoOrdersQueue',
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
    ordersTable.grantWriteData(createOrderFn);
    productsTable.grantReadData(createOrderFn);
    eventBus.grantPutEventsTo(createOrderFn);

    const processOrderFn = new lambda.Function(this, 'ProcessOrderFn', {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: 'processOrder.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend')),
      // Precisa ficar abaixo do visibilityTimeout da fila (30s) para a mensagem não
      // voltar a ficar visível enquanto ainda está sendo processada.
      timeout: cdk.Duration.seconds(29),
      environment: { ORDERS_TABLE: ordersTable.tableName },
    });
    ordersTable.grantReadWriteData(processOrderFn);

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
      policyName: 'CalaboucoBedrockInvokePolicy',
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

    const semanticSearchFn = new lambda.Function(this, 'SemanticSearchFn', {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: 'semanticSearch.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend')),
      timeout: cdk.Duration.seconds(29),
      memorySize: 512,
      environment: {
        AWS_REGION_OVERRIDE: this.region,
        EMBED_MODEL_ID: 'amazon.titan-embed-text-v2:0',
      },
    });
    semanticSearchFn.role?.attachInlinePolicy(bedrockInvokePolicy);

    const chatRagFn = new lambda.Function(this, 'ChatRagFn', {
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: 'chatRag.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend')),
      timeout: cdk.Duration.seconds(29),
      memorySize: 512,
      environment: {
        AWS_REGION_OVERRIDE: this.region,
        EMBED_MODEL_ID: 'amazon.titan-embed-text-v2:0',
        BEDROCK_MODEL_ID: bedrockModelParam.valueAsString,
      },
    });
    chatRagFn.role?.attachInlinePolicy(bedrockInvokePolicy);

    // ─── 7. API Gateway ───────────────────────────────────────────────────────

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

    // Aplica throttling no stage $default gerenciado pelo HttpApi via escape hatch.
    // Protege os endpoints públicos /chat e /search (Bedrock) contra abuso de custo.
    const cfnDefaultStage = httpApi.defaultStage?.node.defaultChild as apigwv2.CfnStage;
    if (cfnDefaultStage) {
      cfnDefaultStage.defaultRouteSettings = {
        throttlingRateLimit: 50,   // requisições/segundo em regime estacionário
        throttlingBurstLimit: 100, // pico máximo de requisições simultâneas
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

    // ─── 8. S3 + CloudFront ───────────────────────────────────────────────────

    const siteBucket = new s3.Bucket(this, 'CalaboucoSiteBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    const securityHeadersPolicy = new cloudfront.ResponseHeadersPolicy(this, 'CalaboucoSecurityHeaders', {
      responseHeadersPolicyName: 'CalaboucoSecurityHeaders',
      securityHeadersBehavior: {
        contentTypeOptions: { override: true },
        frameOptions: { frameOption: cloudfront.HeadersFrameOption.DENY, override: true },
        referrerPolicy: { referrerPolicy: cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN, override: true },
      },
    });

    const distribution = new cloudfront.Distribution(this, 'CalaboucoDistribution', {
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        responseHeadersPolicy: securityHeadersPolicy,
        cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
      },
      defaultRootObject: 'index.html',
    });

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

    // ─── 9. SNS + CloudWatch Alarms ───────────────────────────────────────────

    const alertTopic = new sns.Topic(this, 'CalaboucoAlerts', {
      topicName: 'CalaboucoAlerts',
      displayName: 'Calabouço do Pix — Alertas',
    });
    alertTopic.addSubscription(new snsSubscriptions.EmailSubscription(alertEmailParam.valueAsString));
    const snsAction = new cloudwatchActions.SnsAction(alertTopic);

    const makeErrorAlarm = (id: string, name: string, fn: lambda.Function) =>
      new cloudwatch.Alarm(this, id, {
        alarmName: name,
        metric: fn.metricErrors({ period: cdk.Duration.minutes(1), statistic: 'Sum' }),
        threshold: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        evaluationPeriods: 1,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      });

    const dlqAlarm = new cloudwatch.Alarm(this, 'DlqMessagesAlarm', {
      alarmName: 'CalaboucoDLQMessages',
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
      alarmName: 'CalaboucoApi5xx',
      metric: new cloudwatch.Metric({ namespace: 'AWS/ApiGateway', metricName: '5XXError', dimensionsMap: { ApiId: httpApi.apiId }, period: cdk.Duration.minutes(1), statistic: 'Sum' }),
      threshold: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      evaluationPeriods: 1,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });

    [dlqAlarm, processOrderErrorsAlarm, createOrderErrorsAlarm, semanticSearchErrorsAlarm, chatRagErrorsAlarm, api5xxAlarm]
      .forEach((a) => a.addAlarmAction(snsAction));

    // ─── 10. AWS Budget ───────────────────────────────────────────────────────

    new cdk.CfnResource(this, 'CalaboucoBudget', {
      type: 'AWS::Budgets::Budget',
      properties: {
        Budget: {
          BudgetName: 'CalaboucoBudget',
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
            Notification: { NotificationType: 'FORECASTED', ComparisonOperator: 'GREATER_THAN', Threshold: 100, ThresholdType: 'PERCENTAGE' },
            Subscribers: [{ SubscriptionType: 'EMAIL', Address: alertEmailParam.valueAsString }],
          },
        ],
      },
    });

    // ─── Outputs ─────────────────────────────────────────────────────────────

    new cdk.CfnOutput(this, 'ApiEndpointURL', { value: httpApi.apiEndpoint });
    new cdk.CfnOutput(this, 'LojaPublicaURL', { value: `https://${distribution.distributionDomainName}` });
  }
}

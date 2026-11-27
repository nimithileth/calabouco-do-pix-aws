import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import * as integrations from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as authorizers from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import * as path from 'path';

export class InfraStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // =================================================================
    // 1. BANCO DE DADOS (DYNAMODB)
    // =================================================================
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

    // =================================================================
    // 2. AUTENTICAÇÃO (AMAZON COGNITO - LOGIN OPCIONAL)
    // =================================================================
    const autoConfirmFn = new lambda.Function(this, 'AutoConfirmUserFn', {
      runtime: lambda.Runtime.NODEJS_20_X,
      handler: 'autoConfirmUser.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend')),
    });

    const userPool = new cognito.UserPool(this, 'CalaboucoUserPool', {
      userPoolName: 'CalaboucoUsers',
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      autoVerify: { email: true },
      passwordPolicy: {
        minLength: 6,
        requireLowercase: true,
        requireDigits: true,
        requireUppercase: false,
        requireSymbols: false,
      },
      lambdaTriggers: {
        preSignUp: autoConfirmFn,
      },
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const userPoolClient = userPool.addClient('CalaboucoWebClient', {
      authFlows: {
        userPassword: true,
      },
    });

    // =================================================================
    // 3. BARRAMENTO DE EVENTOS (EVENTBRIDGE)
    // =================================================================
    const eventBus = new events.EventBus(this, 'CalaboucoEventBus', {
      eventBusName: 'CalaboucoEventBus',
    });

    // =================================================================
    // 4. FUNÇÕES LAMBDA DO BACK-END
    // =================================================================
    const getProductsFn = new lambda.Function(this, 'GetProductsFn', {
      runtime: lambda.Runtime.NODEJS_20_X,
      handler: 'getProducts.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend')),
      environment: {
        PRODUCTS_TABLE: productsTable.tableName,
      },
    });

    const createOrderFn = new lambda.Function(this, 'CreateOrderFn', {
      runtime: lambda.Runtime.NODEJS_20_X,
      handler: 'createOrder.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend')),
      environment: {
        ORDERS_TABLE: ordersTable.tableName,
        EVENT_BUS_NAME: eventBus.eventBusName,
      },
    });

    const processOrderFn = new lambda.Function(this, 'ProcessOrderFn', {
      runtime: lambda.Runtime.NODEJS_20_X,
      handler: 'processOrder.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend')),
      environment: {
        ORDERS_TABLE: ordersTable.tableName,
      },
    });

    // Permissões mínimas entre as Lambdas, o banco e o EventBridge
    productsTable.grantReadData(getProductsFn);
    ordersTable.grantWriteData(createOrderFn);
    eventBus.grantPutEventsTo(createOrderFn);
    ordersTable.grantWriteData(processOrderFn);

    // Regra do EventBridge: quando sair "OrderCreated", acorda a processOrderFn
    new events.Rule(this, 'OrderCreatedRule', {
      eventBus,
      eventPattern: {
        source: ['calabouco.orders'],
        detailType: ['OrderCreated'],
      },
      targets: [new targets.LambdaFunction(processOrderFn)],
    });

    // =================================================================
    // 5. API GATEWAY (HTTP API + CORS + AUTORIZADOR COGNITO)
    // =================================================================
    const httpApi = new apigwv2.HttpApi(this, 'CalaboucoHttpApi', {
      apiName: 'CalaboucoApi',
      corsPreflight: {
        allowOrigins: ['*'],
        allowMethods: [
          apigwv2.CorsHttpMethod.GET,
          apigwv2.CorsHttpMethod.POST,
          apigwv2.CorsHttpMethod.OPTIONS,
        ],
        allowHeaders: ['Content-Type', 'Authorization'],
      },
    });

    const cognitoAuthorizer = new authorizers.HttpUserPoolAuthorizer(
      'CalaboucoAuthorizer',
      userPool,
      { userPoolClients: [userPoolClient] }
    );

    // Rota pública: qualquer visitante vê os jogos
    httpApi.addRoutes({
      path: '/products',
      methods: [apigwv2.HttpMethod.GET],
      integration: new integrations.HttpLambdaIntegration('GetProductsIntegration', getProductsFn),
    });

    // Rota protegida: exige login para fechar compra
    httpApi.addRoutes({
      path: '/orders',
      methods: [apigwv2.HttpMethod.POST],
      integration: new integrations.HttpLambdaIntegration('CreateOrderIntegration', createOrderFn),
      authorizer: cognitoAuthorizer,
    });

    // =================================================================
    // 6. HOSPEDAGEM DO FRONT-END (AMAZON S3 STATIC WEBSITE)
    // =================================================================
    const siteBucket = new s3.Bucket(this, 'CalaboucoSiteBucket', {
      websiteIndexDocument: 'index.html',
      websiteErrorDocument: 'index.html',
      publicReadAccess: true,
      blockPublicAccess: new s3.BlockPublicAccess({
        blockPublicAcls: false,
        blockPublicPolicy: false,
        ignorePublicAcls: false,
        restrictPublicBuckets: false,
      }),
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // Sobe os arquivos de ../frontend e gera o config.json automaticamente com os IDs reais
    new s3deploy.BucketDeployment(this, 'DeployFrontend', {
      sources: [
        s3deploy.Source.asset(path.join(__dirname, '../../frontend')),
        s3deploy.Source.jsonData('config.json', {
          apiUrl: httpApi.apiEndpoint,
          region: this.region,
          userPoolId: userPool.userPoolId,
          clientId: userPoolClient.userPoolClientId,
        }),
      ],
      destinationBucket: siteBucket,
    });

    // =================================================================
    // 7. SAÍDAS NO TERMINAL (LINKS IMPORTANTES)
    // =================================================================
    new cdk.CfnOutput(this, 'LojaPublicaURL', {
      value: siteBucket.bucketWebsiteUrl,
      description: 'URL publica da loja no S3',
    });

    new cdk.CfnOutput(this, 'ApiEndpointURL', {
      value: httpApi.apiEndpoint,
      description: 'URL base do API Gateway',
    });
  }
}
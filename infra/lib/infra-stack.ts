import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import * as integrations from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as authorizers from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as path from 'path';

export class InfraStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // 1. Tabelas DynamoDB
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

    // 2. EventBridge Custom Bus
    const eventBus = new events.EventBus(this, 'CalaboucoEventBus', {
      eventBusName: 'CalaboucoEventBus',
    });

    // 3. Cognito + AutoConfirm Trigger
    const autoConfirmUserFn = new lambda.Function(this, 'AutoConfirmUserFn', {
      runtime: lambda.Runtime.NODEJS_20_X,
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

    // 4. Lambdas de Produtos e Pedidos
    const getProductsFn = new lambda.Function(this, 'GetProductsFn', {
      runtime: lambda.Runtime.NODEJS_20_X,
      handler: 'getProducts.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend')),
      environment: {
        PRODUCTS_TABLE: productsTable.tableName,
      },
    });
    productsTable.grantReadData(getProductsFn);

    const createOrderFn = new lambda.Function(this, 'CreateOrderFn', {
      runtime: lambda.Runtime.NODEJS_20_X,
      handler: 'createOrder.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend')),
      environment: {
        ORDERS_TABLE: ordersTable.tableName,
        EVENT_BUS_NAME: eventBus.eventBusName,
      },
    });
    ordersTable.grantWriteData(createOrderFn);
    eventBus.grantPutEventsTo(createOrderFn);

    const processOrderFn = new lambda.Function(this, 'ProcessOrderFn', {
      runtime: lambda.Runtime.NODEJS_20_X,
      handler: 'processOrder.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend')),
      environment: {
        ORDERS_TABLE: ordersTable.tableName,
      },
    });
    ordersTable.grantReadWriteData(processOrderFn);

    const orderCreatedRule = new events.Rule(this, 'OrderCreatedRule', {
      eventBus,
      eventPattern: {
        detailType: ['OrderCreated'],
      },
    });
    orderCreatedRule.addTarget(new targets.LambdaFunction(processOrderFn));

    // 5. API Gateway HTTP API
    const httpApi = new apigwv2.HttpApi(this, 'CalaboucoHttpApi', {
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

    // 6. Bucket S3 Privado + CloudFront com OAC
    const siteBucket = new s3.Bucket(this, 'CalaboucoSiteBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    const distribution = new cloudfront.Distribution(this, 'CalaboucoDistribution', {
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      },
      defaultRootObject: 'index.html',
    });

    // 7. Deploy do Front-end + Invalidação de Cache no CloudFront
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

    // Outputs
    new cdk.CfnOutput(this, 'ApiEndpointURL', {
      value: httpApi.apiEndpoint,
    });

    new cdk.CfnOutput(this, 'LojaPublicaURL', {
      value: `https://${distribution.distributionDomainName}`,
    });
  }
}
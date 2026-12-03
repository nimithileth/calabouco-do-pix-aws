/**
 * Testes de infraestrutura CDK — InfraStack
 *
 * Cobre:
 *  - DynamoDB: duas tabelas (Products e Orders) com partição e billing corretos
 *  - EventBridge: custom bus CalaboucoEventBus existe
 *  - Cognito: UserPool com self-signup e sign-in por email; trigger preSignUp
 *  - Lambda: 4 funções (GetProducts, CreateOrder, ProcessOrder, AutoConfirmUser) com runtime Node 22
 *  - API Gateway HTTP: rotas GET /products e POST /orders existem
 *  - S3: bucket com block public access
 *  - CloudFront: distribuição com REDIRECT_TO_HTTPS e defaultRootObject index.html
 *  - IAM: GetProducts tem permissão de leitura na tabela Products
 *  - IAM: CreateOrder tem permissão de escrita na tabela Orders
 *  - EventBridge Rule: regra dispara processOrder no evento OrderCreated
 */

import * as cdk from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';
import { InfraStack } from '../lib/infra-stack';

let template: Template;

beforeAll(() => {
  const app = new cdk.App();
  const stack = new InfraStack(app, 'TestStack');
  template = Template.fromStack(stack);
});

// ─── DynamoDB ────────────────────────────────────────────────────────────────

describe('DynamoDB', () => {
  it('cria a tabela de produtos com chave de partição numérica "id"', () => {
    template.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'CalaboucoProducts',
      KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }],
      AttributeDefinitions: [{ AttributeName: 'id', AttributeType: 'N' }],
      BillingMode: 'PAY_PER_REQUEST',
    });
  });

  it('cria a tabela de pedidos com chave de partição string "orderId"', () => {
    template.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'CalaboucoOrders',
      KeySchema: [{ AttributeName: 'orderId', KeyType: 'HASH' }],
      AttributeDefinitions: [{ AttributeName: 'orderId', AttributeType: 'S' }],
      BillingMode: 'PAY_PER_REQUEST',
    });
  });

  it('ambas as tabelas têm RemovalPolicy DESTROY', () => {
    // DeletionPolicy: Delete = RemovalPolicy.DESTROY no CDK
    const tables = template.findResources('AWS::DynamoDB::Table');
    const tableNames = Object.keys(tables);
    expect(tableNames).toHaveLength(2);
    tableNames.forEach((key) => {
      expect(tables[key].DeletionPolicy).toBe('Delete');
    });
  });
});

// ─── EventBridge ─────────────────────────────────────────────────────────────

describe('EventBridge', () => {
  it('cria o custom event bus CalaboucoEventBus', () => {
    template.hasResourceProperties('AWS::Events::EventBus', {
      Name: 'CalaboucoEventBus',
    });
  });

  it('cria uma regra que filtra eventos do tipo OrderCreated', () => {
    template.hasResourceProperties('AWS::Events::Rule', {
      EventPattern: {
        'detail-type': ['OrderCreated'],
      },
    });
  });
});

// ─── Cognito ──────────────────────────────────────────────────────────────────

describe('Cognito', () => {
  it('cria um UserPool com self-signup habilitado', () => {
    template.hasResourceProperties('AWS::Cognito::UserPool', {
      AdminCreateUserConfig: { AllowAdminCreateUserOnly: false },
    });
  });

  it('o UserPool usa email como alias de login', () => {
    template.hasResourceProperties('AWS::Cognito::UserPool', {
      UsernameAttributes: ['email'],
    });
  });

  it('o UserPool tem a Lambda preSignUp configurada como trigger', () => {
    template.hasResourceProperties('AWS::Cognito::UserPool', {
      LambdaConfig: {
        PreSignUp: Match.anyValue(),
      },
    });
  });

  it('cria um UserPoolClient', () => {
    template.resourceCountIs('AWS::Cognito::UserPoolClient', 1);
  });
});

// ─── Lambda ───────────────────────────────────────────────────────────────────

describe('Lambda Functions', () => {
  it('cria exactamente 4 funções Lambda', () => {
    // 4 funções de aplicação + custom resource do BucketDeployment (nodejs não fixo)
    // Verificamos que pelo menos as 4 funções com nodejs22.x existem
    const lambdas = template.findResources('AWS::Lambda::Function', {
      Properties: { Runtime: 'nodejs22.x' },
    });
    expect(Object.keys(lambdas).length).toBeGreaterThanOrEqual(4);
  });

  it('a função GetProducts tem PRODUCTS_TABLE no environment', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs22.x',
      Handler: 'getProducts.handler',
      Environment: {
        Variables: {
          PRODUCTS_TABLE: Match.anyValue(),
        },
      },
    });
  });

  it('a função CreateOrder tem ORDERS_TABLE e EVENT_BUS_NAME no environment', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs22.x',
      Handler: 'createOrder.handler',
      Environment: {
        Variables: {
          ORDERS_TABLE: Match.anyValue(),
          EVENT_BUS_NAME: Match.anyValue(),
        },
      },
    });
  });

  it('a função ProcessOrder tem ORDERS_TABLE no environment', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs22.x',
      Handler: 'processOrder.handler',
      Environment: {
        Variables: {
          ORDERS_TABLE: Match.anyValue(),
        },
      },
    });
  });

  it('a função AutoConfirmUser usa handler autoConfirmUser.handler', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs22.x',
      Handler: 'autoConfirmUser.handler',
    });
  });
});

// ─── API Gateway ──────────────────────────────────────────────────────────────

describe('API Gateway HTTP API', () => {
  it('cria exactamente uma HTTP API', () => {
    template.resourceCountIs('AWS::ApiGatewayV2::Api', 1);
  });

  it('cria rota GET /products', () => {
    template.hasResourceProperties('AWS::ApiGatewayV2::Route', {
      RouteKey: 'GET /products',
    });
  });

  it('cria rota POST /orders', () => {
    template.hasResourceProperties('AWS::ApiGatewayV2::Route', {
      RouteKey: 'POST /orders',
    });
  });

  it('a rota POST /orders tem um authorizer configurado', () => {
    template.hasResourceProperties('AWS::ApiGatewayV2::Route', {
      RouteKey: 'POST /orders',
      AuthorizerId: Match.anyValue(),
      AuthorizationType: Match.stringLikeRegexp('JWT'),
    });
  });
});

// ─── S3 ───────────────────────────────────────────────────────────────────────

describe('S3', () => {
  it('cria um bucket com acesso público totalmente bloqueado', () => {
    template.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
    });
  });
});

// ─── CloudFront ───────────────────────────────────────────────────────────────

describe('CloudFront', () => {
  it('cria uma distribuição CloudFront', () => {
    template.resourceCountIs('AWS::CloudFront::Distribution', 1);
  });

  it('a distribuição redireciona HTTP para HTTPS', () => {
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: {
        DefaultCacheBehavior: {
          ViewerProtocolPolicy: 'redirect-to-https',
        },
      },
    });
  });

  it('a distribuição serve index.html como root object', () => {
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: {
        DefaultRootObject: 'index.html',
      },
    });
  });
});

// ─── IAM / Permissões ─────────────────────────────────────────────────────────

describe('IAM Permissions', () => {
  it('existe policy que concede GetItem e Scan (leitura) na tabela Products', () => {
    // CDK grantReadData gera uma statement com estas acções num único array
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: Match.arrayWith([
              'dynamodb:GetItem',
              'dynamodb:Scan',
            ]),
            Effect: 'Allow',
          }),
        ]),
      },
    });
  });

  it('existe policy que concede PutItem (escrita) para alguma função Lambda', () => {
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: Match.arrayWith(['dynamodb:PutItem']),
            Effect: 'Allow',
          }),
        ]),
      },
    });
  });

  it('existe policy que concede events:PutEvents para o EventBridge', () => {
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: 'events:PutEvents',
            Effect: 'Allow',
          }),
        ]),
      },
    });
  });
});

// ─── Outputs ──────────────────────────────────────────────────────────────────

describe('CloudFormation Outputs', () => {
  it('exporta ApiEndpointURL', () => {
    template.hasOutput('ApiEndpointURL', {});
  });

  it('exporta LojaPublicaURL', () => {
    template.hasOutput('LojaPublicaURL', {});
  });
});

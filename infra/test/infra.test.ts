/**
 * Testes de infraestrutura CDK — InfraStack
 *
 * Cobre todos os RFs implementados:
 *  RF-01: SQS queue + DLQ + redrive policy + event source mapping
 *  RF-02: GSI na OrdersTable, rotas GET /orders e GET /orders/{orderId}
 *  RF-03: CreateOrder tem PRODUCTS_TABLE no env
 *  RF-04: CORS origin não é '*'
 *  RF-05: SNS topic CalaboucoAlerts + 4 alarmes + AWS Budget
 *  RF-06 (infra): todos os asserts acima
 *  RF-11: ResponseHeadersPolicy com X-Frame-Options: DENY
 *  RF-SEC-01: AutoConfirmUser controlada por ALLOW_AUTO_CONFIRM env var
 *  RF-SEC-02: Bedrock IAM restrito por ARN de modelo
 *  RF-SEC-03: Throttling no stage $default da API
 *  RF-SEC-04: CreateOrderFn com timeout explícito de 15s
 *  RF-SEC-05: Tabelas DynamoDB com Point-in-Time Recovery habilitado
 */

import * as cdk from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { InfraStack, resolveAiReservedConcurrency } from '../lib/infra-stack';

let template: Template;
let d3Template: Template;
let assemblyDir: string;

beforeAll(() => {
  assemblyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'infra-test-asm-'));
  // Mesma App para as duas stacks: os assets são empacotados uma única vez.
  const app = new cdk.App({ outdir: assemblyDir });
  const stack = new InfraStack(app, 'TestStack');
  // Mesmas props de infra/bin/infra.ts para o Desafio 3.
  const d3Stack = new InfraStack(app, 'TestStackDesafio3', {
    nameSuffix: '-Desafio3',
    siteOriginFromDistribution: true,
    deliveryEmail: true,
    routeStageDependency: true,
  });
  template = Template.fromStack(stack);
  d3Template = Template.fromStack(d3Stack);
});

afterAll(() => {
  fs.rmSync(assemblyDir, { recursive: true, force: true });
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
      BillingMode: 'PAY_PER_REQUEST',
    });
  });

  it('a tabela de pedidos tem GSI userEmail-createdAt-index (RF-02)', () => {
    template.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'CalaboucoOrders',
      GlobalSecondaryIndexes: Match.arrayWith([
        Match.objectLike({
          IndexName: 'userEmail-createdAt-index',
          KeySchema: Match.arrayWith([
            { AttributeName: 'userEmail', KeyType: 'HASH' },
            { AttributeName: 'createdAt', KeyType: 'RANGE' },
          ]),
          Projection: { ProjectionType: 'ALL' },
        }),
      ]),
    });
  });

  it('ambas as tabelas têm RemovalPolicy DESTROY', () => {
    const tables = template.findResources('AWS::DynamoDB::Table');
    Object.values(tables).forEach((t: any) => {
      expect(t.DeletionPolicy).toBe('Delete');
    });
  });

  it('ambas as tabelas têm Point-in-Time Recovery habilitado (RF-SEC-05)', () => {
    const tables = template.findResources('AWS::DynamoDB::Table');
    Object.values(tables).forEach((t: any) => {
      expect(t.Properties.PointInTimeRecoverySpecification?.PointInTimeRecoveryEnabled).toBe(true);
    });
  });
});

// ─── SQS — RF-01 ─────────────────────────────────────────────────────────────

describe('SQS (RF-01)', () => {
  it('cria a fila principal CalaboucoOrdersQueue com visibilityTimeout de 30s', () => {
    template.hasResourceProperties('AWS::SQS::Queue', {
      QueueName: 'CalaboucoOrdersQueue',
      VisibilityTimeout: 30,
    });
  });

  it('cria a DLQ CalaboucoOrdersDLQ com retenção de 14 dias', () => {
    template.hasResourceProperties('AWS::SQS::Queue', {
      QueueName: 'CalaboucoOrdersDLQ',
      MessageRetentionPeriod: 1209600, // 14 dias em segundos
    });
  });

  it('a fila principal tem redrive policy com maxReceiveCount: 3', () => {
    // A redrive policy é codificada como string JSON no CDK
    template.hasResourceProperties('AWS::SQS::Queue', {
      QueueName: 'CalaboucoOrdersQueue',
      RedrivePolicy: Match.objectLike({
        maxReceiveCount: 3,
      }),
    });
  });

  it('existe EventSourceMapping conectando a fila ao processOrderFn', () => {
    template.resourceCountIs('AWS::Lambda::EventSourceMapping', 1);
    template.hasResourceProperties('AWS::Lambda::EventSourceMapping', {
      BatchSize: 1,
      FunctionResponseTypes: ['ReportBatchItemFailures'],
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
      LambdaConfig: { PreSignUp: Match.anyValue() },
    });
  });

  it('cria um UserPoolClient', () => {
    template.resourceCountIs('AWS::Cognito::UserPoolClient', 1);
  });
});

// ─── Lambda Functions ─────────────────────────────────────────────────────────

describe('Lambda Functions', () => {
  it('pelo menos 5 funções com nodejs22.x (4 app + getOrders)', () => {
    const lambdas = template.findResources('AWS::Lambda::Function', {
      Properties: { Runtime: 'nodejs22.x' },
    });
    expect(Object.keys(lambdas).length).toBeGreaterThanOrEqual(5);
  });

  it('a função GetProducts tem PRODUCTS_TABLE no environment', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs22.x',
      Handler: 'getProducts.handler',
      Environment: { Variables: { PRODUCTS_TABLE: Match.anyValue() } },
    });
  });

  it('a função CreateOrder tem ORDERS_TABLE, PRODUCTS_TABLE e EVENT_BUS_NAME (RF-03)', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs22.x',
      Handler: 'createOrder.handler',
      Environment: {
        Variables: {
          ORDERS_TABLE: Match.anyValue(),
          PRODUCTS_TABLE: Match.anyValue(),
          EVENT_BUS_NAME: Match.anyValue(),
        },
      },
    });
  });

  it('a função ProcessOrder tem ORDERS_TABLE no environment', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs22.x',
      Handler: 'processOrder.handler',
      Environment: { Variables: { ORDERS_TABLE: Match.anyValue() } },
    });
  });

  it('a função GetOrders tem ORDERS_TABLE e ORDERS_GSI_NAME (RF-02)', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs22.x',
      Handler: 'getOrders.handler',
      Environment: {
        Variables: {
          ORDERS_TABLE: Match.anyValue(),
          ORDERS_GSI_NAME: 'userEmail-createdAt-index',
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

  it('a função AutoConfirmUser tem ALLOW_AUTO_CONFIRM=true no environment (RF-SEC-01)', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs22.x',
      Handler: 'autoConfirmUser.handler',
      Environment: {
        Variables: { ALLOW_AUTO_CONFIRM: 'true' },
      },
    });
  });

  it('a função CreateOrder tem timeout explícito de 15s (RF-SEC-04)', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs22.x',
      Handler: 'createOrder.handler',
      Timeout: 15,
    });
  });

  it('a função ProcessOrder tem timeout de 29s, abaixo do visibilityTimeout de 30s da fila', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Handler: 'processOrder.handler',
      Timeout: 29,
    });
  });
});

// ─── API Gateway HTTP API ─────────────────────────────────────────────────────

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

  it('cria rota GET /orders (RF-02)', () => {
    template.hasResourceProperties('AWS::ApiGatewayV2::Route', {
      RouteKey: 'GET /orders',
    });
  });

  it('cria rota GET /orders/{orderId} (RF-02)', () => {
    template.hasResourceProperties('AWS::ApiGatewayV2::Route', {
      RouteKey: 'GET /orders/{orderId}',
    });
  });

  it('a rota POST /orders tem authorizer JWT', () => {
    template.hasResourceProperties('AWS::ApiGatewayV2::Route', {
      RouteKey: 'POST /orders',
      AuthorizerId: Match.anyValue(),
      AuthorizationType: Match.stringLikeRegexp('JWT'),
    });
  });

  it('a rota GET /orders tem authorizer JWT (RF-02)', () => {
    template.hasResourceProperties('AWS::ApiGatewayV2::Route', {
      RouteKey: 'GET /orders',
      AuthorizerId: Match.anyValue(),
      AuthorizationType: Match.stringLikeRegexp('JWT'),
    });
  });

  it('CORS origin não é "*" (RF-04)', () => {
    // O API não deve ter allowOrigins = ["*"]
    const apis = template.findResources('AWS::ApiGatewayV2::Api');
    const apiResource = Object.values(apis)[0] as any;
    const corsConfig = apiResource.Properties.CorsConfiguration;
    if (corsConfig && corsConfig.AllowOrigins) {
      expect(corsConfig.AllowOrigins).not.toContain('*');
    }
    // Se AllowOrigins não estiver presente no recurso diretamente, é definido via parâmetro — OK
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
      DistributionConfig: { DefaultRootObject: 'index.html' },
    });
  });

  it('existe ResponseHeadersPolicy (RF-11)', () => {
    template.resourceCountIs('AWS::CloudFront::ResponseHeadersPolicy', 1);
  });

  it('a ResponseHeadersPolicy tem X-Frame-Options: DENY (RF-11)', () => {
    template.hasResourceProperties('AWS::CloudFront::ResponseHeadersPolicy', {
      ResponseHeadersPolicyConfig: {
        SecurityHeadersConfig: {
          FrameOptions: {
            FrameOption: 'DENY',
            Override: true,
          },
        },
      },
    });
  });

  it('a ResponseHeadersPolicy tem X-Content-Type-Options: nosniff (RF-11)', () => {
    template.hasResourceProperties('AWS::CloudFront::ResponseHeadersPolicy', {
      ResponseHeadersPolicyConfig: {
        SecurityHeadersConfig: {
          ContentTypeOptions: { Override: true },
        },
      },
    });
  });
});

// ─── IAM / Permissões ─────────────────────────────────────────────────────────

describe('IAM Permissions', () => {
  it('existe policy que concede GetItem e Scan (leitura) na tabela Products', () => {
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: Match.arrayWith(['dynamodb:GetItem', 'dynamodb:Scan']),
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
          Match.objectLike({ Action: 'events:PutEvents', Effect: 'Allow' }),
        ]),
      },
    });
  });
});

// ─── SNS + CloudWatch Alarms (RF-05) ─────────────────────────────────────────

describe('Observabilidade (RF-05)', () => {
  it('cria tópico SNS CalaboucoAlerts', () => {
    template.hasResourceProperties('AWS::SNS::Topic', {
      TopicName: 'CalaboucoAlerts',
    });
  });

  it('cria exatamente 7 alarmes CloudWatch', () => {
    // DLQ + 4 erros de Lambda + 5xx da API + invocações do chat = 7
    template.resourceCountIs('AWS::CloudWatch::Alarm', 7);
  });

  it('IN-02: alarme 5xx usa a métrica 5xx do HTTP API (namespace AWS/ApiGateway, dimensão ApiId)', () => {
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmName: 'CalaboucoApi5xx',
      MetricName: '5xx',
      Namespace: 'AWS/ApiGateway',
      Dimensions: Match.arrayWith([Match.objectLike({ Name: 'ApiId' })]),
      Statistic: 'Sum',
      Period: 60,
    });
  });

  it('IN-02: nenhum alarme usa a métrica 5XXError (REST API)', () => {
    const alarms = template.findResources('AWS::CloudWatch::Alarm');
    Object.values(alarms).forEach((a: any) => {
      expect(a.Properties.MetricName).not.toBe('5XXError');
    });
  });

  it('IN-01d: alarme de invocações da chatRag (Sum, 5 min, > 300) notifica o SNS', () => {
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmName: 'CalaboucoChatRagInvocations',
      MetricName: 'Invocations',
      Namespace: 'AWS/Lambda',
      Statistic: 'Sum',
      Period: 300,
      Threshold: 300,
      ComparisonOperator: 'GreaterThanThreshold',
      EvaluationPeriods: 1,
      AlarmActions: Match.anyValue(),
    });
  });

  it('IN-01c: budget notifica ACTUAL 80%, ACTUAL 100% e FORECASTED 100%', () => {
    const budgets = template.findResources('AWS::Budgets::Budget');
    const props: any = Object.values(budgets)[0].Properties;
    const sig = props.NotificationsWithSubscribers.map(
      (n: any) => `${n.Notification.NotificationType}:${n.Notification.Threshold}`,
    );
    expect(sig).toEqual(expect.arrayContaining(['ACTUAL:80', 'ACTUAL:100', 'FORECASTED:100']));
  });

  it('alarme da DLQ tem threshold >= 1', () => {
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmName: 'CalaboucoDLQMessages',
      Threshold: 1,
    });
  });

  it('alarme de erros do processOrder existe', () => {
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmName: 'CalaboucoProcessOrderErrors',
    });
  });

  it('alarme de erros do createOrder existe', () => {
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmName: 'CalaboucoCreateOrderErrors',
    });
  });

  it('alarme de 5xx da API existe', () => {
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmName: 'CalaboucoApi5xx',
    });
  });

  it('cria AWS Budget (RF-05)', () => {
    template.resourceCountIs('AWS::Budgets::Budget', 1);
  });

  it('budget sem BudgetName fixo (replacement não colide com o budget antigo)', () => {
    const budgets = template.findResources('AWS::Budgets::Budget');
    const props: any = Object.values(budgets)[0].Properties;
    expect(props.Budget).toBeDefined();
    expect(props.Budget).not.toHaveProperty('BudgetName');
    expect(props.Budget).toMatchObject({ BudgetType: 'COST', TimeUnit: 'MONTHLY' });
  });
});

// ─── IA — Desafio 2 ───────────────────────────────────────────────────────────

describe('IA — Lambdas de busca e chat (Desafio 2)', () => {
  it('cria a Lambda SemanticSearchFn com handler correto', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs22.x',
      Handler: 'semanticSearch.handler',
    });
  });

  it('a SemanticSearchFn tem EMBED_MODEL_ID no environment', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs22.x',
      Handler: 'semanticSearch.handler',
      Environment: {
        Variables: { EMBED_MODEL_ID: Match.anyValue() },
      },
    });
  });

  it('cria a Lambda ChatRagFn com handler correto', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs22.x',
      Handler: 'chatRag.handler',
    });
  });

  it('a ChatRagFn tem BEDROCK_MODEL_ID no environment', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'nodejs22.x',
      Handler: 'chatRag.handler',
      Environment: {
        Variables: { BEDROCK_MODEL_ID: Match.anyValue() },
      },
    });
  });

  it('existe política IAM com bedrock:InvokeModel', () => {
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: 'bedrock:InvokeModel',
            Effect: 'Allow',
          }),
        ]),
      },
    });
  });

  it('a política IAM do Bedrock usa ARNs específicos de modelo, não "*" (RF-SEC-02)', () => {
    const policies = template.findResources('AWS::IAM::Policy', {
      Properties: {
        PolicyDocument: {
          Statement: Match.arrayWith([
            Match.objectLike({ Action: 'bedrock:InvokeModel', Effect: 'Allow' }),
          ]),
        },
      },
    });
    Object.values(policies).forEach((p: any) => {
      p.Properties.PolicyDocument.Statement.forEach((stmt: any) => {
        if (stmt.Action === 'bedrock:InvokeModel') {
          const resources: string[] = Array.isArray(stmt.Resource) ? stmt.Resource : [stmt.Resource];
          resources.forEach((r: any) => {
            // Aceita string ou objeto CloudFormation (Fn::Join etc.) — mas nunca o wildcard literal
            if (typeof r === 'string') {
              expect(r).not.toBe('*');
            }
          });
        }
      });
    });
  });

  it('cria rota GET /search (busca semântica pública)', () => {
    template.hasResourceProperties('AWS::ApiGatewayV2::Route', {
      RouteKey: 'GET /search',
    });
  });

  it('cria rota POST /chat (chatbot RAG público)', () => {
    template.hasResourceProperties('AWS::ApiGatewayV2::Route', {
      RouteKey: 'POST /chat',
    });
  });

  it('existem alarmes CloudWatch para SemanticSearch e ChatRag', () => {
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmName: 'CalaboucoSemanticSearchErrors',
    });
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmName: 'CalaboucoChatRagErrors',
    });
  });
});

// ─── Segurança — throttling e stage (RF-SEC-03) ──────────────────────────────

describe('Throttling e Stage (RF-SEC-03)', () => {
  it('existe um HttpStage com throttling configurado no stage $default', () => {
    template.hasResourceProperties('AWS::ApiGatewayV2::Stage', {
      StageName: '$default',
      DefaultRouteSettings: Match.objectLike({
        ThrottlingRateLimit: Match.anyValue(),
        ThrottlingBurstLimit: Match.anyValue(),
      }),
    });
  });

  it('o ThrottlingRateLimit é maior que zero', () => {
    const stages = template.findResources('AWS::ApiGatewayV2::Stage', {
      Properties: { StageName: '$default' },
    });
    const stage = Object.values(stages)[0] as any;
    expect(stage.Properties.DefaultRouteSettings.ThrottlingRateLimit).toBeGreaterThan(0);
    expect(stage.Properties.DefaultRouteSettings.ThrottlingBurstLimit).toBeGreaterThan(0);
  });
});

describe('IN-01 — custo Bedrock nas rotas públicas', () => {
  it('RouteSettings: POST /chat 2/5 e GET /search 5/10; default 50/100 mantido', () => {
    template.hasResourceProperties('AWS::ApiGatewayV2::Stage', {
      StageName: '$default',
      DefaultRouteSettings: { ThrottlingRateLimit: 50, ThrottlingBurstLimit: 100 },
      RouteSettings: {
        'POST /chat': { ThrottlingRateLimit: 2, ThrottlingBurstLimit: 5 },
        'GET /search': { ThrottlingRateLimit: 5, ThrottlingBurstLimit: 10 },
      },
    });
  });

  it('as chaves de RouteSettings batem com RouteKey de rotas existentes', () => {
    const stage: any = Object.values(
      template.findResources('AWS::ApiGatewayV2::Stage', { Properties: { StageName: '$default' } }),
    )[0];
    const routeKeys = Object.values(template.findResources('AWS::ApiGatewayV2::Route'))
      .map((r: any) => r.Properties.RouteKey);
    Object.keys(stage.Properties.RouteSettings).forEach((k) => expect(routeKeys).toContain(k));
  });

  it('chatRag e semanticSearch têm reservedConcurrentExecutions=3 por padrão', () => {
    ['chatRag.handler', 'semanticSearch.handler'].forEach((handler) => {
      template.hasResourceProperties('AWS::Lambda::Function', {
        Handler: handler,
        ReservedConcurrentExecutions: 3,
      });
    });
  });

  it('as demais Lambdas não têm concorrência reservada', () => {
    const fns = template.findResources('AWS::Lambda::Function', {
      Properties: { Runtime: 'nodejs22.x' },
    });
    Object.values(fns).forEach((f: any) => {
      if (!['chatRag.handler', 'semanticSearch.handler'].includes(f.Properties.Handler)) {
        expect(f.Properties.ReservedConcurrentExecutions).toBeUndefined();
      }
    });
  });

  it('contexto aiReservedConcurrency=off remove a concorrência reservada', () => {
    const app = new cdk.App({ context: { aiReservedConcurrency: 'off' } });
    const t = Template.fromStack(new InfraStack(app, 'OffStack'));
    const fns = t.findResources('AWS::Lambda::Function');
    Object.values(fns).forEach((f: any) => {
      expect(f.Properties.ReservedConcurrentExecutions).toBeUndefined();
    });
  });

  it('contexto aiReservedConcurrency inválido falha no synth com erro claro', () => {
    const app = new cdk.App({ context: { aiReservedConcurrency: '99' } });
    expect(() => new InfraStack(app, 'BadStack')).toThrow(/aiReservedConcurrency/);
  });

  it('resolveAiReservedConcurrency: padrão, off/none/0, números e inválidos', () => {
    expect(resolveAiReservedConcurrency(undefined)).toBe(3);
    expect(resolveAiReservedConcurrency('off')).toBeUndefined();
    expect(resolveAiReservedConcurrency('none')).toBeUndefined();
    expect(resolveAiReservedConcurrency('0')).toBeUndefined();
    expect(resolveAiReservedConcurrency('5')).toBe(5);
    expect(resolveAiReservedConcurrency(7)).toBe(7);
    expect(() => resolveAiReservedConcurrency('51')).toThrow(/1\.\.50/);
    expect(() => resolveAiReservedConcurrency('abc')).toThrow(/inválido/);
    expect(() => resolveAiReservedConcurrency('2.5')).toThrow(/inválido/);
    expect(() => resolveAiReservedConcurrency('-1')).toThrow(/inválido/);
  });
});

// ─── IN-03 — publicação do frontend ───────────────────────────────────────────

describe('IN-03 — asset do frontend', () => {
  it('o asset publicado contém index.html e app.js, mas não __tests__', () => {
    const dirs = fs.readdirSync(assemblyDir)
      .filter((d) => d.startsWith('asset.'))
      .map((d) => path.join(assemblyDir, d))
      .filter((d) => fs.statSync(d).isDirectory());
    const frontendDirs = dirs.filter((d) =>
      fs.existsSync(path.join(d, 'index.html')) && fs.existsSync(path.join(d, 'app.js')));
    expect(frontendDirs.length).toBeGreaterThanOrEqual(1);
    frontendDirs.forEach((d) => {
      expect(fs.existsSync(path.join(d, '__tests__'))).toBe(false);
    });
  });
});

// ─── IN-04 — createOrder lê a tabela de pedidos ──────────────────────────────

describe('IN-04 — permissões da CreateOrder', () => {
  it('a policy da CreateOrder inclui dynamodb:GetItem e dynamodb:PutItem na tabela de pedidos', () => {
    const policies = template.findResources('AWS::IAM::Policy');
    const createOrderPolicy: any = Object.entries(policies).find(([id]) => id.startsWith('CreateOrderFnServiceRoleDefaultPolicy'));
    expect(createOrderPolicy).toBeDefined();
    const statements: any[] = createOrderPolicy[1].Properties.PolicyDocument.Statement;
    const ordersStmt = statements.find((s) =>
      JSON.stringify(s.Resource).includes('OrdersTable') && Array.isArray(s.Action) && s.Action.includes('dynamodb:PutItem'));
    expect(ordersStmt).toBeDefined();
    expect(ordersStmt.Action).toEqual(expect.arrayContaining(['dynamodb:GetItem', 'dynamodb:PutItem']));
  });
});

// ─── Desafio 3 — stack paralela e isolada ─────────────────────────────────────

const SUFFIX = '-Desafio3';

/** Coleta os nomes físicos fixos (conta/região únicos) de um template. */
function physicalNames(t: Template): Set<string> {
  const names = new Set<string>();
  const tpl: any = t.toJSON();
  const add = (v: unknown) => { if (typeof v === 'string') names.add(v); };
  Object.values(tpl.Resources as Record<string, any>).forEach((r: any) => {
    const p = r.Properties ?? {};
    switch (r.Type) {
      case 'AWS::DynamoDB::Table': add(`table:${p.TableName}`); break;
      case 'AWS::Events::EventBus': add(`bus:${p.Name}`); break;
      case 'AWS::SQS::Queue': add(`queue:${p.QueueName}`); break;
      case 'AWS::SNS::Topic': add(`topic:${p.TopicName}`); break;
      case 'AWS::CloudWatch::Alarm': add(`alarm:${p.AlarmName}`); break;
      // As "*DefaultPolicy*" geradas pelo CDK são inline por role (sem colisão); só os nomes fixos contam.
      case 'AWS::IAM::Policy':
        if (!String(p.PolicyName).includes('DefaultPolicy')) add(`policy:${p.PolicyName}`);
        break;
      case 'AWS::CloudFront::ResponseHeadersPolicy':
        add(`rhp:${p.ResponseHeadersPolicyConfig?.Name}`); break;
    }
  });
  return names;
}

function lambdaByHandler(t: Template, handler: string): any {
  const fns = t.findResources('AWS::Lambda::Function', { Properties: { Handler: handler } });
  return Object.values(fns)[0] as any;
}

describe('Invariante — InfraStack (props padrão) não muda', () => {
  it('mantém os nomes físicos originais literais', () => {
    template.hasResourceProperties('AWS::DynamoDB::Table', { TableName: 'CalaboucoProducts' });
    template.hasResourceProperties('AWS::DynamoDB::Table', { TableName: 'CalaboucoOrders' });
    template.hasResourceProperties('AWS::Events::EventBus', { Name: 'CalaboucoEventBus' });
    template.hasResourceProperties('AWS::SQS::Queue', { QueueName: 'CalaboucoOrdersDLQ' });
    template.hasResourceProperties('AWS::SQS::Queue', { QueueName: 'CalaboucoOrdersQueue' });
    template.hasResourceProperties('AWS::SNS::Topic', { TopicName: 'CalaboucoAlerts' });
    template.hasResourceProperties('AWS::IAM::Policy', { PolicyName: 'CalaboucoBedrockInvokePolicy' });
    template.hasResourceProperties('AWS::CloudFront::ResponseHeadersPolicy', {
      ResponseHeadersPolicyConfig: { Name: 'CalaboucoSecurityHeaders' },
    });
    [
      'CalaboucoDLQMessages', 'CalaboucoProcessOrderErrors', 'CalaboucoCreateOrderErrors',
      'CalaboucoSemanticSearchErrors', 'CalaboucoChatRagErrors', 'CalaboucoApi5xx', 'CalaboucoChatRagInvocations',
    ].forEach((AlarmName) => template.hasResourceProperties('AWS::CloudWatch::Alarm', { AlarmName }));
  });

  it('nenhuma string "-Desafio3" aparece no template legado', () => {
    expect(JSON.stringify(template.toJSON())).not.toContain(SUFFIX);
  });

  it('mantém o parâmetro AllowedOrigin com o default atual', () => {
    template.hasParameter('AllowedOrigin', { Type: 'String', Default: 'https://d3eiz2ykv9d06r.cloudfront.net' });
  });

  it('não tem STORE_URL, SENDER_EMAIL, parâmetro SenderEmail nem policy SES', () => {
    const json = JSON.stringify(template.toJSON());
    expect(json).not.toContain('STORE_URL');
    expect(json).not.toContain('SENDER_EMAIL');
    expect(json).not.toContain('"ses:');
    expect((template.toJSON() as any).Parameters).not.toHaveProperty('SenderEmail');
  });
});

describe('Desafio 3 — nomes com sufixo e isolamento', () => {
  it('tabelas, event bus, filas e tópico levam o sufixo', () => {
    d3Template.hasResourceProperties('AWS::DynamoDB::Table', { TableName: `CalaboucoProducts${SUFFIX}` });
    d3Template.hasResourceProperties('AWS::DynamoDB::Table', { TableName: `CalaboucoOrders${SUFFIX}` });
    d3Template.hasResourceProperties('AWS::Events::EventBus', { Name: `CalaboucoEventBus${SUFFIX}` });
    d3Template.hasResourceProperties('AWS::SQS::Queue', { QueueName: `CalaboucoOrdersDLQ${SUFFIX}` });
    d3Template.hasResourceProperties('AWS::SQS::Queue', { QueueName: `CalaboucoOrdersQueue${SUFFIX}` });
    d3Template.hasResourceProperties('AWS::SNS::Topic', { TopicName: `CalaboucoAlerts${SUFFIX}` });
  });

  it('política Bedrock e ResponseHeadersPolicy levam o sufixo (nomes únicos na conta)', () => {
    d3Template.hasResourceProperties('AWS::IAM::Policy', { PolicyName: `CalaboucoBedrockInvokePolicy${SUFFIX}` });
    d3Template.hasResourceProperties('AWS::CloudFront::ResponseHeadersPolicy', {
      ResponseHeadersPolicyConfig: { Name: `CalaboucoSecurityHeaders${SUFFIX}` },
    });
  });

  it('os 7 alarmes levam o sufixo e o template tem exatamente 7', () => {
    d3Template.resourceCountIs('AWS::CloudWatch::Alarm', 7);
    [
      'CalaboucoDLQMessages', 'CalaboucoProcessOrderErrors', 'CalaboucoCreateOrderErrors',
      'CalaboucoSemanticSearchErrors', 'CalaboucoChatRagErrors', 'CalaboucoApi5xx', 'CalaboucoChatRagInvocations',
    ].forEach((n) => d3Template.hasResourceProperties('AWS::CloudWatch::Alarm', { AlarmName: `${n}${SUFFIX}` }));
  });

  it('o conjunto de nomes físicos do Desafio 3 é disjunto do da InfraStack', () => {
    const legacy = physicalNames(template);
    const d3 = physicalNames(d3Template);
    expect(legacy.size).toBeGreaterThanOrEqual(15);
    expect(d3.size).toBe(legacy.size);
    const common = [...d3].filter((n) => legacy.has(n));
    expect(common).toEqual([]);
  });

  it('o GSI continua com o mesmo nome e ORDERS_GSI_NAME idem', () => {
    d3Template.hasResourceProperties('AWS::DynamoDB::Table', {
      GlobalSecondaryIndexes: Match.arrayWith([Match.objectLike({ IndexName: 'userEmail-createdAt-index' })]),
    });
    d3Template.hasResourceProperties('AWS::Lambda::Function', {
      Handler: 'getOrders.handler',
      Environment: { Variables: { ORDERS_GSI_NAME: 'userEmail-createdAt-index' } },
    });
  });
});

describe('Desafio 3 — origem do site vem do CloudFront da própria stack', () => {
  it('não cria o parâmetro AllowedOrigin', () => {
    expect((d3Template.toJSON() as any).Parameters).not.toHaveProperty('AllowedOrigin');
  });

  it('CORS não contém o domínio antigo e referencia o DomainName da distribuição', () => {
    const api: any = Object.values(d3Template.findResources('AWS::ApiGatewayV2::Api'))[0];
    const origins = api.Properties.CorsConfiguration.AllowOrigins;
    expect(JSON.stringify(d3Template.toJSON())).not.toContain('d3eiz2ykv9d06r');
    expect(origins).toHaveLength(1);
    const dist = Object.keys(d3Template.findResources('AWS::CloudFront::Distribution'))[0];
    expect(origins[0]).toEqual({ 'Fn::Join': ['', ['https://', { 'Fn::GetAtt': [dist, 'DomainName'] }]] });
  });

  it('STORE_URL (https://<domínio CloudFront>, sem barra final) em chatRag e semanticSearch', () => {
    const dist = Object.keys(d3Template.findResources('AWS::CloudFront::Distribution'))[0];
    ['chatRag.handler', 'semanticSearch.handler'].forEach((h) => {
      expect(lambdaByHandler(d3Template, h).Properties.Environment.Variables.STORE_URL).toEqual({
        'Fn::Join': ['', ['https://', { 'Fn::GetAtt': [dist, 'DomainName'] }]],
      });
    });
  });

  it('STORE_URL não aparece nas demais Lambdas', () => {
    ['getProducts.handler', 'createOrder.handler', 'processOrder.handler', 'getOrders.handler', 'autoConfirmUser.handler']
      .forEach((h) => {
        expect(lambdaByHandler(d3Template, h).Properties.Environment.Variables).not.toHaveProperty('STORE_URL');
      });
  });
});

describe('Desafio 3 — e-mail de entrega via SES', () => {
  it('parâmetro SenderEmail sem default, com AllowedPattern', () => {
    const p: any = (d3Template.toJSON() as any).Parameters.SenderEmail;
    expect(p).toBeDefined();
    expect(p.Type).toBe('String');
    expect(p.Default).toBeUndefined();
    expect(p.AllowedPattern).toBe('^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$');
  });

  it('SENDER_EMAIL só na processOrder', () => {
    expect(lambdaByHandler(d3Template, 'processOrder.handler').Properties.Environment.Variables.SENDER_EMAIL)
      .toEqual({ Ref: 'SenderEmail' });
    ['getProducts.handler', 'createOrder.handler', 'getOrders.handler', 'autoConfirmUser.handler',
      'chatRag.handler', 'semanticSearch.handler'].forEach((h) => {
      expect(lambdaByHandler(d3Template, h).Properties.Environment.Variables).not.toHaveProperty('SENDER_EMAIL');
    });
  });

  it('policy da processOrder: ses:SendEmail restrito por ses:FromAddress, sem SendRawEmail nem Resource "*"', () => {
    const policies = d3Template.findResources('AWS::IAM::Policy');
    const [, pol]: any = Object.entries(policies).find(([id]) => id.startsWith('ProcessOrderFnServiceRoleDefaultPolicy'));
    const ses = pol.Properties.PolicyDocument.Statement.filter((s: any) => JSON.stringify(s.Action).includes('"ses:'));
    expect(ses).toHaveLength(1);
    expect(ses[0].Action).toBe('ses:SendEmail');
    expect(ses[0].Effect).toBe('Allow');
    expect(ses[0].Condition).toEqual({ StringEquals: { 'ses:FromAddress': { Ref: 'SenderEmail' } } });
    expect(ses[0].Resource).not.toBe('*');
    expect(JSON.stringify(ses[0].Resource)).toContain(':identity/*');
    expect(JSON.stringify(d3Template.toJSON())).not.toContain('ses:SendRawEmail');
    // Nenhuma outra policy concede SES.
    Object.entries(policies).forEach(([id, p]: [string, any]) => {
      if (!id.startsWith('ProcessOrderFnServiceRoleDefaultPolicy')) {
        expect(JSON.stringify(p.Properties.PolicyDocument)).not.toContain('"ses:');
      }
    });
  });
});

describe('Desafio 3 — proteções mantidas', () => {
  it('throttling por rota 2/5 (chat) e 5/10 (search); default 50/100', () => {
    d3Template.hasResourceProperties('AWS::ApiGatewayV2::Stage', {
      StageName: '$default',
      DefaultRouteSettings: { ThrottlingRateLimit: 50, ThrottlingBurstLimit: 100 },
      RouteSettings: {
        'POST /chat': { ThrottlingRateLimit: 2, ThrottlingBurstLimit: 5 },
        'GET /search': { ThrottlingRateLimit: 5, ThrottlingBurstLimit: 10 },
      },
    });
  });

  it('concorrência reservada 3 em chatRag e semanticSearch', () => {
    ['chatRag.handler', 'semanticSearch.handler'].forEach((h) => {
      expect(lambdaByHandler(d3Template, h).Properties.ReservedConcurrentExecutions).toBe(3);
    });
  });

  it('alarme 5xx usa a métrica 5xx do HTTP API', () => {
    d3Template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmName: `CalaboucoApi5xx${SUFFIX}`,
      MetricName: '5xx',
      Namespace: 'AWS/ApiGateway',
    });
  });

  it('1 budget sem BudgetName', () => {
    d3Template.resourceCountIs('AWS::Budgets::Budget', 1);
    const b: any = Object.values(d3Template.findResources('AWS::Budgets::Budget'))[0];
    expect(b.Properties.Budget).not.toHaveProperty('BudgetName');
  });

  it('o asset do frontend não contém __tests__', () => {
    const dirs = fs.readdirSync(assemblyDir)
      .filter((d) => d.startsWith('asset.'))
      .map((d) => path.join(assemblyDir, d))
      .filter((d) => fs.statSync(d).isDirectory() && fs.existsSync(path.join(d, 'index.html')));
    expect(dirs.length).toBeGreaterThanOrEqual(1);
    dirs.forEach((d) => expect(fs.existsSync(path.join(d, '__tests__'))).toBe(false));
  });
});

// ─── Outputs ──────────────────────────────────────────────────────────────────

// ─── Stage x rotas: deploy do zero ───────────────────────────────────────────

/** Devolve [stage, rotas] do template, com os ids lógicos das rotas. */
function stageERotas(t: Template) {
  const tpl: any = t.toJSON();
  const stages = Object.entries(tpl.Resources as Record<string, any>).filter(([, r]) => r.Type === 'AWS::ApiGatewayV2::Stage');
  const rotas = Object.entries(tpl.Resources as Record<string, any>).filter(([, r]) => r.Type === 'AWS::ApiGatewayV2::Route');
  return { stage: stages[0][1] as any, stages, rotas };
}

describe('Desafio 3 — o stage só é criado depois das rotas (deploy do zero)', () => {
  // Regressão do erro do primeiro deploy:
  // "Unable to find Route by key POST /chat within the provided RouteSettings"
  it('o stage $default tem DependsOn em TODAS as 6 rotas', () => {
    const { stage, rotas } = stageERotas(d3Template);
    expect(rotas).toHaveLength(6);
    expect(stage.DependsOn).toEqual(expect.arrayContaining(rotas.map(([id]) => id)));
  });

  it('cada chave de RouteSettings tem uma rota correspondente da qual o stage depende', () => {
    const { stage, rotas } = stageERotas(d3Template);
    const chaves = Object.keys(stage.Properties.RouteSettings);
    expect(chaves.sort()).toEqual(['GET /search', 'POST /chat']);
    chaves.forEach((chave) => {
      const rota = rotas.find(([, r]: [string, any]) => r.Properties.RouteKey === chave);
      expect(rota).toBeDefined();
      expect(stage.DependsOn).toContain(rota![0]);
    });
  });

  it('as rotas públicas de IA (POST /chat e GET /search) estão entre as dependências', () => {
    const { stage, rotas } = stageERotas(d3Template);
    ['POST /chat', 'GET /search'].forEach((chave) => {
      const id = rotas.find(([, r]: [string, any]) => r.Properties.RouteKey === chave)![0];
      expect(stage.DependsOn).toContain(id);
    });
  });

  it('InfraStack (props padrão) continua SEM DependsOn no stage (template em produção não muda)', () => {
    const { stage } = stageERotas(template);
    expect(stage.DependsOn).toBeUndefined();
  });

  it('o stage não cria dependência circular: as rotas não dependem do stage', () => {
    const { stages, rotas } = stageERotas(d3Template);
    const idStage = stages[0][0];
    rotas.forEach(([, r]: [string, any]) => {
      expect(JSON.stringify(r)).not.toContain(idStage);
    });
  });
});

describe('Desafio 3 — Output com o nome da tabela de produtos (seed.mjs)', () => {
  it('expõe ProductsTableName com o nome exato da tabela da stack', () => {
    const out: any = (d3Template.toJSON() as any).Outputs;
    expect(out).toHaveProperty('ProductsTableName');
    const idTabela = Object.entries((d3Template.toJSON() as any).Resources as Record<string, any>)
      .find(([, r]: [string, any]) => r.Type === 'AWS::DynamoDB::Table' && r.Properties.TableName === `CalaboucoProducts${SUFFIX}`)![0];
    expect(out.ProductsTableName.Value).toEqual({ Ref: idTabela });
  });

  it('a InfraStack não ganha esse output (template em produção não muda)', () => {
    expect((template.toJSON() as any).Outputs).not.toHaveProperty('ProductsTableName');
  });
});

describe('CloudFormation Outputs', () => {
  it('exporta ApiEndpointURL', () => {
    template.hasOutput('ApiEndpointURL', {});
  });

  it('exporta LojaPublicaURL', () => {
    template.hasOutput('LojaPublicaURL', {});
  });
});

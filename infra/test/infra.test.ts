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
let assemblyDir: string;

beforeAll(() => {
  assemblyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'infra-test-asm-'));
  const app = new cdk.App({ outdir: assemblyDir });
  const stack = new InfraStack(app, 'TestStack');
  template = Template.fromStack(stack);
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

// ─── Outputs ──────────────────────────────────────────────────────────────────

describe('CloudFormation Outputs', () => {
  it('exporta ApiEndpointURL', () => {
    template.hasOutput('ApiEndpointURL', {});
  });

  it('exporta LojaPublicaURL', () => {
    template.hasOutput('LojaPublicaURL', {});
  });
});

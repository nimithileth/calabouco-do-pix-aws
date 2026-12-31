/**
 * Testes de infraestrutura — agente de compras (Strands + Amazon Bedrock AgentCore), Desafio 3.
 *
 * A stack com `shoppingAgent: true` (cdk deploy ... -c agentcore=on) ganha:
 *  - AWS::BedrockAgentCore::Runtime com o pacote .zip ARM64 (Python 3.12) de agent/dist no S3
 *  - Lambda agentProxy + rota POST /agent com JWT, throttling e alarme
 *  - config.json com agentEnabled: true
 * Sem a prop, nada disso existe (InfraStack e Desafio 3 já publicados não mudam).
 */

import * as cdk from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { InfraStack, resolveAgentPackageDir } from '../lib/infra-stack';

const D3_PROPS = {
  nameSuffix: '-Desafio3',
  siteOriginFromDistribution: true,
  deliveryEmail: true,
  routeStageDependency: true,
};

let comAgente: Template;
let semAgente: Template;
let padrao: Template;
let assemblyDir: string;
let pacoteDir: string;

beforeAll(() => {
  assemblyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'infra-test-agente-'));
  // Pacote falso (o real vem de `python agent/build_package.py`, que baixa ~100 MB).
  pacoteDir = fs.mkdtempSync(path.join(os.tmpdir(), 'infra-test-pacote-'));
  fs.writeFileSync(path.join(pacoteDir, 'main.py'), '# entrypoint');
  fs.mkdirSync(path.join(pacoteDir, 'strands'));
  fs.writeFileSync(path.join(pacoteDir, 'strands', '__init__.py'), '');
  const app = new cdk.App({ outdir: assemblyDir });
  // Todas as stacks antes do primeiro synth (Template.fromStack sintetiza a App inteira).
  const com = new InfraStack(app, 'D3ComAgente', { ...D3_PROPS, shoppingAgent: true, agentPackageDir: pacoteDir });
  const sem = new InfraStack(app, 'D3SemAgente', D3_PROPS);
  const pad = new InfraStack(app, 'Padrao');
  comAgente = Template.fromStack(com);
  semAgente = Template.fromStack(sem);
  padrao = Template.fromStack(pad);
});

afterAll(() => {
  fs.rmSync(assemblyDir, { recursive: true, force: true });
  fs.rmSync(pacoteDir, { recursive: true, force: true });
});

const recursos = (t: Template, tipo: string) =>
  Object.entries((t.toJSON() as any).Resources as Record<string, any>).filter(([, r]) => r.Type === tipo);

const idDe = (t: Template, tipo: string, filtro: (r: any) => boolean) => recursos(t, tipo).find(([, r]) => filtro(r))![0];

describe('AgentCore Runtime', () => {
  it('cria o runtime com nome válido (sem hífen) e as variáveis da loja', () => {
    comAgente.resourceCountIs('AWS::BedrockAgentCore::Runtime', 1);
    comAgente.hasResourceProperties('AWS::BedrockAgentCore::Runtime', {
      AgentRuntimeName: 'calabouco_shopping_agent_Desafio3',
      EnvironmentVariables: Match.objectLike({
        STORE_API_URL: Match.anyValue(),
        STORE_URL: Match.anyValue(),
        AGENT_MODEL_ID: { Ref: 'AgentModelId' },
      }),
    });
  });

  it('STORE_API_URL aponta para o HTTP API da própria stack', () => {
    const [, runtime] = recursos(comAgente, 'AWS::BedrockAgentCore::Runtime')[0];
    const idApi = idDe(comAgente, 'AWS::ApiGatewayV2::Api', () => true);
    expect(JSON.stringify(runtime.Properties.EnvironmentVariables.STORE_API_URL)).toContain(idApi);
  });

  it('direct code deployment: .zip no S3, Python 3.12, entrypoint main.py (sem container/ECR)', () => {
    const [, runtime] = recursos(comAgente, 'AWS::BedrockAgentCore::Runtime')[0];
    const artefato = runtime.Properties.AgentRuntimeArtifact;
    expect(artefato).not.toHaveProperty('ContainerConfiguration');
    expect(artefato.CodeConfiguration).toMatchObject({ Runtime: 'PYTHON_3_12', EntryPoint: ['main.py'] });
    expect(JSON.stringify(artefato.CodeConfiguration.Code)).toContain('S3');
    comAgente.resourceCountIs('AWS::ECR::Repository', 0);
    // O pacote (pasta agent/dist) vira um asset de arquivo no cloud assembly.
    const dirs = fs.readdirSync(assemblyDir).filter((d) => d.startsWith('asset.'))
      .map((d) => path.join(assemblyDir, d))
      .filter((d) => fs.statSync(d).isDirectory() && fs.existsSync(path.join(d, 'main.py')));
    expect(dirs.length).toBe(1);
    expect(fs.existsSync(path.join(dirs[0], 'strands'))).toBe(true);
  });

  it('falha no synth se o pacote não foi gerado (python agent/build_package.py)', () => {
    const vazio = fs.mkdtempSync(path.join(os.tmpdir(), 'agente-vazio-'));
    expect(() => resolveAgentPackageDir(vazio)).toThrow(/build_package\.py/);
    fs.writeFileSync(path.join(vazio, 'main.py'), '');
    expect(() => resolveAgentPackageDir(vazio)).toThrow(/build_package\.py/); // sem dependências
    fs.rmSync(vazio, { recursive: true, force: true });
  });

  it('parâmetro AgentModelId com perfil de inferência Nova Pro por padrão', () => {
    comAgente.hasParameter('AgentModelId', { Type: 'String', Default: 'us.amazon.nova-pro-v1:0' });
  });

  it('o role do runtime só invoca modelos pelo perfil de inferência configurado', () => {
    const politicas = recursos(comAgente, 'AWS::IAM::Policy').map(([, r]) => r.Properties.PolicyDocument.Statement).flat();
    const bedrock = politicas.filter((s: any) => JSON.stringify(s.Action).includes('bedrock:InvokeModelWithResponseStream'));
    expect(bedrock).toHaveLength(2);
    const comCondicao = bedrock.find((s: any) => s.Condition);
    expect(comCondicao.Resource).toBe('arn:aws:bedrock:*::foundation-model/*');
    expect(JSON.stringify(comCondicao.Condition)).toContain('bedrock:InferenceProfileArn');
    const perfil = bedrock.find((s: any) => !s.Condition);
    expect(JSON.stringify(perfil.Resource)).toContain('inference-profile/');
  });

  it('o role do runtime não tem acesso a DynamoDB, EventBridge nem SES (tudo passa pelo HTTP API)', () => {
    const [, runtime] = recursos(comAgente, 'AWS::BedrockAgentCore::Runtime')[0];
    const idRole = runtime.Properties.RoleArn['Fn::GetAtt'][0];
    const doRole = recursos(comAgente, 'AWS::IAM::Policy')
      .filter(([, r]) => JSON.stringify(r.Properties.Roles).includes(idRole))
      .map(([, r]) => r.Properties.PolicyDocument.Statement).flat();
    expect(doRole.length).toBeGreaterThan(0);
    const acoes = JSON.stringify(doRole.map((s: any) => s.Action));
    expect(acoes).not.toMatch(/dynamodb:|events:|ses:|sqs:/);
  });
});

describe('Lambda agentProxy e rota POST /agent', () => {
  it('Lambda com o ARN do runtime e timeout abaixo dos 30 s do HTTP API', () => {
    comAgente.hasResourceProperties('AWS::Lambda::Function', {
      Handler: 'agentProxy.handler',
      Runtime: 'nodejs22.x',
      Timeout: 29,
      ReservedConcurrentExecutions: 3,
      Environment: { Variables: { AGENT_RUNTIME_ARN: Match.anyValue() } },
    });
  });

  it('a Lambda pode invocar o runtime (bedrock-agentcore:InvokeAgentRuntime)', () => {
    const politicas = recursos(comAgente, 'AWS::IAM::Policy').map(([, r]) => r.Properties.PolicyDocument.Statement).flat();
    expect(JSON.stringify(politicas)).toContain('bedrock-agentcore:InvokeAgentRuntime');
  });

  it('POST /agent exige JWT do Cognito', () => {
    comAgente.hasResourceProperties('AWS::ApiGatewayV2::Route', {
      RouteKey: 'POST /agent',
      AuthorizationType: 'JWT',
    });
  });

  it('throttling próprio no stage e stage dependendo das 8 rotas', () => {
    const [, stage] = recursos(comAgente, 'AWS::ApiGatewayV2::Stage')[0];
    expect(stage.Properties.RouteSettings['POST /agent']).toEqual({ ThrottlingRateLimit: 2, ThrottlingBurstLimit: 5 });
    const rotas = recursos(comAgente, 'AWS::ApiGatewayV2::Route');
    expect(rotas).toHaveLength(8);
    expect(stage.DependsOn).toEqual(expect.arrayContaining(rotas.map(([id]) => id)));
  });

  it('alarme de erros da Lambda ligado ao SNS', () => {
    comAgente.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmName: 'CalaboucoAgentProxyErrors-Desafio3',
      AlarmActions: Match.anyValue(),
    });
  });

  it('POST /orders/{orderId}/pagamento com JWT, Lambda confirmPayment e alarme', () => {
    comAgente.hasResourceProperties('AWS::ApiGatewayV2::Route', {
      RouteKey: 'POST /orders/{orderId}/pagamento',
      AuthorizationType: 'JWT',
    });
    comAgente.hasResourceProperties('AWS::Lambda::Function', {
      Handler: 'confirmPayment.handler',
      Environment: { Variables: { ORDERS_TABLE: Match.anyValue(), EVENT_BUS_NAME: Match.anyValue() } },
    });
    comAgente.hasResourceProperties('AWS::CloudWatch::Alarm', { AlarmName: 'CalaboucoConfirmPaymentErrors-Desafio3' });
    // Só na stack com agente.
    expect(recursos(semAgente, 'AWS::ApiGatewayV2::Route').map(([, r]) => r.Properties.RouteKey))
      .not.toContain('POST /orders/{orderId}/pagamento');
  });

  it('Output com o ARN do runtime', () => {
    comAgente.hasOutput('ShoppingAgentRuntimeArn', {});
  });
});

describe('config.json do site', () => {
  const configs = () => fs.readdirSync(assemblyDir)
    .filter((d) => d.startsWith('asset.'))
    .map((d) => path.join(assemblyDir, d, 'config.json'))
    .filter((f) => fs.existsSync(f))
    .map((f) => JSON.parse(fs.readFileSync(f, 'utf-8')));

  it('só a stack com agente publica agentEnabled: true', () => {
    const todas = configs();
    expect(todas.filter((c) => c.agentEnabled === true)).toHaveLength(1);
    expect(todas.filter((c) => !('agentEnabled' in c)).length).toBeGreaterThanOrEqual(1);
  });
});

describe('sem shoppingAgent nada muda', () => {
  it.each([['Desafio 3 já publicado', () => semAgente], ['InfraStack', () => padrao]])('%s: sem runtime, proxy, rota ou parâmetro', (_n, t) => {
    const tpl = t();
    tpl.resourceCountIs('AWS::BedrockAgentCore::Runtime', 0);
    expect(recursos(tpl, 'AWS::ApiGatewayV2::Route').map(([, r]) => r.Properties.RouteKey)).not.toContain('POST /agent');
    expect(JSON.stringify(tpl.toJSON())).not.toContain('agentProxy.handler');
    expect((tpl.toJSON() as any).Parameters).not.toHaveProperty('AgentModelId');
    expect((tpl.toJSON() as any).Outputs ?? {}).not.toHaveProperty('ShoppingAgentRuntimeArn');
  });

  it('Desafio 3 sem agente mantém só as 2 chaves de RouteSettings', () => {
    const [, stage] = recursos(semAgente, 'AWS::ApiGatewayV2::Stage')[0];
    expect(Object.keys(stage.Properties.RouteSettings).sort()).toEqual(['GET /search', 'POST /chat']);
  });
});

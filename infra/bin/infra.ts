#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib/core';
import { InfraStack } from '../lib/infra-stack';

const app = new cdk.App();
new InfraStack(app, 'InfraStack', {
  /* If you don't specify 'env', this stack will be environment-agnostic.
   * Account/Region-dependent features and context lookups will not work,
   * but a single synthesized template can be deployed anywhere. */

  /* Uncomment the next line to specialize this stack for the AWS Account
   * and Region that are implied by the current CLI configuration. */
  // env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEFAULT_REGION },

  /* Uncomment the next line if you know exactly what Account and Region you
   * want to deploy the stack to. */
  // env: { account: '123456789012', region: 'us-east-1' },

  /* For more information, see https://docs.aws.amazon.com/cdk/latest/guide/environments.html */
});

// Desafio 3: stack paralela e isolada, no ar ao mesmo tempo que a InfraStack acima.
//  - nameSuffix: todos os nomes físicos fixos (tabelas, EventBus, filas, SNS, alarmes, políticas)
//    ganham o sufixo, então nada colide com a InfraStack.
//  - siteOriginFromDistribution: CORS e links do Oráculo usam o CloudFront DESTA stack
//    (não há como saber o domínio antes do deploy, e o padrão antigo apontava para o Desafio 2).
//  - deliveryEmail: processOrder envia e-mail pelo SES (parâmetro SenderEmail obrigatório).
// Deploy: `cdk deploy CalaboucoDoPix-Desafio3 ...`. Sem o nome da stack o CDK tentaria
// publicar as duas, inclusive a InfraStack do Desafio 2.
new InfraStack(app, 'CalaboucoDoPix-Desafio3', {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: 'us-east-1' },
  description: 'Calabouco do Pix - Desafio 3 (Concierge): site isolado com entrega digital/fisica',
  nameSuffix: '-Desafio3',
  siteOriginFromDistribution: true,
  deliveryEmail: true,
  routeStageDependency: true,
  // Agente de compras (Strands + Bedrock AgentCore) e rota POST /agent. Liga com
  // `-c agentcore=on`, depois de gerar o pacote .zip ARM64 com `python agent/build_package.py`
  // (sem Docker). Sem o contexto, a stack fica igual à já publicada (o chat continua no /chat).
  shoppingAgent: app.node.tryGetContext('agentcore') === 'on',
});

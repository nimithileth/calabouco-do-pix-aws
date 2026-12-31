/**
 * Testes — agentProxy.mjs (POST /agent -> Amazon Bedrock AgentCore Runtime)
 */
import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import crypto from 'node:crypto';

const mockSend = jest.fn();

jest.unstable_mockModule('@aws-sdk/client-bedrock-agentcore', () => ({
  BedrockAgentCoreClient: jest.fn(() => ({ send: mockSend })),
  InvokeAgentRuntimeCommand: jest.fn((p) => ({ _params: p })),
}));

const { handler, MSG_CARTAO_BLOQUEADO, contemNumeroDeCartao, removerRaciocinio } = await import('../agentProxy.mjs');
const { InvokeAgentRuntimeCommand } = await import('@aws-sdk/client-bedrock-agentcore');

const ARN = 'arn:aws:bedrock-agentcore:us-east-1:123456789012:runtime/calabouco_shopping_agent-abc';
const SESSAO = '2b7d4c1e-9a8f-4e2b-8c3d-1f2e3d4c5b6a';
const TOKEN = 'eyJhbGciOi.eyJzdWIiOi.assinatura';

const evento = ({ body, claims = { email: 'cliente@calabouco.dev', sub: 'sub-123' }, auth = `Bearer ${TOKEN}` } = {}) => ({
  headers: auth === undefined ? {} : { authorization: auth },
  requestContext: { authorizer: { jwt: { claims } } },
  body: body === undefined ? JSON.stringify({ message: 'Quero comprar Elden Ring', sessionId: SESSAO }) : body,
});

const respostaAgente = (dados) => ({
  statusCode: 200,
  response: { transformToString: async () => (typeof dados === 'string' ? dados : JSON.stringify(dados)) },
});

const corpo = (r) => JSON.parse(r.body);
const payloadEnviado = () => JSON.parse(new TextDecoder().decode(InvokeAgentRuntimeCommand.mock.calls[0][0].payload));

describe('agentProxy', () => {
  let errSpy;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.AGENT_RUNTIME_ARN = ARN;
    errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    errSpy.mockRestore();
    delete process.env.AGENT_RUNTIME_ARN;
  });

  it('invoca o AgentCore com sessão presa ao usuário e repassa o token', async () => {
    mockSend.mockResolvedValue(respostaAgente({ response: 'Olá!', order: null, sources: [] }));
    const r = await handler(evento());
    expect(r.statusCode).toBe(200);
    expect(corpo(r)).toEqual({ response: 'Olá!', order: null, sources: [] });

    const params = InvokeAgentRuntimeCommand.mock.calls[0][0];
    const esperado = crypto.createHash('sha256').update(`sub-123:${SESSAO}`).digest('hex');
    expect(params.agentRuntimeArn).toBe(ARN);
    expect(params.qualifier).toBe('DEFAULT');
    expect(params.runtimeSessionId).toBe(esperado);
    expect(params.runtimeSessionId.length).toBeGreaterThanOrEqual(33); // mínimo do AgentCore
    expect(payloadEnviado()).toEqual({
      prompt: 'Quero comprar Elden Ring',
      sessionId: esperado,
      user: { email: 'cliente@calabouco.dev' },
      accessToken: TOKEN,
    });
  });

  it('mesmo sessionId de outro usuário vira outra sessão do AgentCore', async () => {
    mockSend.mockResolvedValue(respostaAgente({ response: 'ok' }));
    await handler(evento());
    await handler(evento({ claims: { email: 'outro@x.com', sub: 'sub-999' } }));
    const [a, b] = InvokeAgentRuntimeCommand.mock.calls.map((c) => c[0].runtimeSessionId);
    expect(a).not.toBe(b);
  });

  it('401 sem claims de e-mail/sub', async () => {
    expect((await handler(evento({ claims: { email: 'a@b.com' } }))).statusCode).toBe(401);
    expect((await handler(evento({ claims: {} }))).statusCode).toBe(401);
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('503 sem AGENT_RUNTIME_ARN', async () => {
    delete process.env.AGENT_RUNTIME_ARN;
    expect((await handler(evento())).statusCode).toBe(503);
  });

  it.each([
    ['JSON inválido', '{', 'Body inválido.'],
    ['array', '[]', 'Body inválido.'],
    ['sem mensagem', JSON.stringify({ sessionId: SESSAO }), "Campo 'message' é obrigatório."],
    ['só controle', JSON.stringify({ message: '\u0000\u0001 ', sessionId: SESSAO }), "Campo 'message' é obrigatório."],
    ['mensagem longa', JSON.stringify({ message: 'x'.repeat(501), sessionId: SESSAO }), 'Mensagem não pode ter mais de 500 caracteres.'],
    ['sem sessão', JSON.stringify({ message: 'oi' }), 'sessionId inválido.'],
    ['sessão com caractere proibido', JSON.stringify({ message: 'oi', sessionId: `${SESSAO}/../x` }), 'sessionId inválido.'],
  ])('400: %s', async (_nome, body, msg) => {
    const r = await handler(evento({ body }));
    expect(r.statusCode).toBe(400);
    expect(corpo(r).message).toBe(msg);
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('limpa o pedido e as fontes devolvidos pelo agente', async () => {
    mockSend.mockResolvedValue(respostaAgente({
      response: 'Pedido criado!',
      order: {
        orderId: 'abc', numero: 'ABC', tipo: 'digital', status: 'CONFIRMED', emailStatus: 'sent', totalFinal: 189.99,
        produto: "Baldur's Gate 3", chaves: [{ item: 'BG3', chave: 'AAAA-BBBB-CCCC', extra: 'x' }], token: 'vazou?',
      },
      sources: [{ id: 3, nome: 'BG3', preco: 199.99, imagem: 'a.jpg', url: 'https://x/produto.html?id=3', embedding: [1, 2] }, null],
    }));
    const r = corpo(await handler(evento()));
    expect(r.order.chaves).toEqual([{ item: 'BG3', chave: 'AAAA-BBBB-CCCC' }]);
    expect(r.order).not.toHaveProperty('token');
    expect(r.order).not.toHaveProperty('endereco');
    expect(r.sources).toEqual([{ id: 3, nome: 'BG3', preco: 199.99, imagem: 'a.jpg', url: 'https://x/produto.html?id=3' }]);
  });

  it('pedido físico devolve endereço e destinatário, sem chaves', async () => {
    mockSend.mockResolvedValue(respostaAgente({
      response: 'ok',
      order: { tipo: 'fisica', endereco: 'Rua X, 1, Centro, SP/SP, CEP 01234-567', destinatario: 'Maria', chaves: [{ item: 'a', chave: 'b' }] },
    }));
    const { order } = corpo(await handler(evento()));
    expect(order.tipo).toBe('fisica');
    expect(order.destinatario).toBe('Maria');
    expect(order).not.toHaveProperty('chaves');
  });

  it('resposta do agente fora do formato vira 502', async () => {
    mockSend.mockResolvedValue(respostaAgente('não é json'));
    expect((await handler(evento()))).toMatchObject({ statusCode: 502 });
    mockSend.mockResolvedValue(respostaAgente({ outra: 'coisa' }));
    expect((await handler(evento()))).toMatchObject({ statusCode: 502 });
  });

  it('throttling vira 429; outros erros 502; log só com o nome do erro', async () => {
    mockSend.mockRejectedValue(Object.assign(new Error('detalhe interno arn:aws:...'), { name: 'ThrottlingException' }));
    expect((await handler(evento())).statusCode).toBe(429);
    mockSend.mockRejectedValue(Object.assign(new Error('arn:aws:secret'), { name: 'AccessDeniedException' }));
    expect((await handler(evento())).statusCode).toBe(502);
    const logs = JSON.stringify(errSpy.mock.calls);
    expect(logs).toContain('AccessDeniedException');
    expect(logs).not.toContain('arn:aws');
    expect(logs).not.toContain(TOKEN);
    expect(logs).not.toContain('cliente@calabouco.dev');
  });

  it('remove <thinking> (inglês, maiúsculas, quebras de linha e tag sem fechamento)', async () => {
    mockSend.mockResolvedValue(respostaAgente({
      response: '<THINKING>\nThe user wants a turn-based game.\nCall buscar_produtos.\n</THINKING>\n\nTemos **BG3**.<thinking>sobrou',
    }));
    expect(corpo(await handler(evento())).response).toBe('Temos **BG3**.');
  });

  it('resposta só com raciocínio vira mensagem padrão', async () => {
    mockSend.mockResolvedValue(respostaAgente({ response: '<thinking>só isso</thinking>' }));
    expect(corpo(await handler(evento())).response).toMatch(/reformular/);
  });

  it.each(['4111 1111 1111 1111', 'cartão 5500-0000-0000-0004 cvv 123', '378282246310005'])(
    'número de cartão (%s) não chega ao AgentCore nem aos logs', async (cartao) => {
      const r = await handler(evento({ body: JSON.stringify({ message: `pode cobrar no ${cartao}`, sessionId: SESSAO }) }));
      expect(r.statusCode).toBe(200);
      expect(corpo(r)).toMatchObject({ response: MSG_CARTAO_BLOQUEADO, blocked: true, order: null });
      expect(mockSend).not.toHaveBeenCalled();
      expect(JSON.stringify(errSpy.mock.calls)).not.toContain(cartao);
    },
  );

  it('CEP, CPF e telefone não são confundidos com cartão', () => {
    ['CEP 01234-567', 'CPF 123.456.789-09', '(11) 98765-4321', 'Rua X, 123'].forEach((t) => {
      expect(contemNumeroDeCartao(t)).toBe(false);
    });
    expect(removerRaciocinio('sem tags')).toBe('sem tags');
  });

  it('trunca resposta muito longa', async () => {
    mockSend.mockResolvedValue(respostaAgente({ response: 'a'.repeat(5000) }));
    expect(corpo(await handler(evento())).response).toHaveLength(4000);
  });
});

/**
 * Testes unitários — createOrder.mjs
 *
 * Cobre:
 *  - Caminho feliz: grava no DynamoDB, publica no EventBridge, retorna 202
 *  - Carrinho vazio: retorna 400 sem chamar o SDK
 *  - Body ausente/inválido: retorna 400
 *  - Email anônimo quando não há JWT no contexto
 *  - Email extraído corretamente do token JWT (requestContext.authorizer.jwt.claims)
 *  - Falha do DynamoDB: retorna 500
 *  - Falha do EventBridge: retorna 500
 *  - orderId gerado é um UUID válido
 *  - Status inicial do pedido é PENDING
 *  - Pedido gravado contém os campos itens, metodoPagamento, totalBruto, desconto, totalFinal
 */

import { jest, describe, it, expect, beforeEach } from '@jest/globals';

const mockDynamoSend = jest.fn();
const mockEbSend = jest.fn();

jest.unstable_mockModule('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient: jest.fn(() => ({})),
}));

jest.unstable_mockModule('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: {
    from: jest.fn(() => ({ send: mockDynamoSend })),
  },
  PutCommand: jest.fn((params) => ({ _params: params })),
}));

jest.unstable_mockModule('@aws-sdk/client-eventbridge', () => ({
  EventBridgeClient: jest.fn(() => ({ send: mockEbSend })),
  PutEventsCommand: jest.fn((params) => ({ _params: params })),
}));

const { handler } = await import('../createOrder.mjs');
const { PutCommand } = await import('@aws-sdk/lib-dynamodb');
const { PutEventsCommand } = await import('@aws-sdk/client-eventbridge');

// Evento base autenticado
const makeEvent = (overrides = {}) => ({
  body: JSON.stringify({
    itens: [{ id: 1, nome: 'Baldur\'s Gate 3', preco: 199.99 }],
    metodoPagamento: 'pix',
    totalBruto: 199.99,
    desconto: 0,
    totalFinal: 199.99,
  }),
  requestContext: {
    authorizer: {
      jwt: {
        claims: { email: 'aventureiro@calabouco.com' },
      },
    },
  },
  ...overrides,
});

describe('createOrder handler', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.ORDERS_TABLE = 'CalaboucoOrders';
    process.env.EVENT_BUS_NAME = 'CalaboucoEventBus';
    mockDynamoSend.mockResolvedValue({});
    mockEbSend.mockResolvedValue({});
  });

  it('retorna 202 no caminho feliz', async () => {
    const result = await handler(makeEvent());
    expect(result.statusCode).toBe(202);
  });

  it('a resposta de sucesso contém orderId e status PENDING', async () => {
    const result = await handler(makeEvent());
    const body = JSON.parse(result.body);
    expect(body.orderId).toBeDefined();
    expect(body.status).toBe('PENDING');
  });

  it('o orderId gerado é um UUID v4 válido', async () => {
    const result = await handler(makeEvent());
    const { orderId } = JSON.parse(result.body);
    expect(orderId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    );
  });

  it('extrai o email do JWT quando presente', async () => {
    await handler(makeEvent());
    const putCall = PutCommand.mock.calls[0][0];
    expect(putCall.Item.userEmail).toBe('aventureiro@calabouco.com');
  });

  it('usa email anônimo quando requestContext não tem JWT', async () => {
    const event = makeEvent({ requestContext: undefined });
    await handler(event);
    const putCall = PutCommand.mock.calls[0][0];
    expect(putCall.Item.userEmail).toBe('cliente@anonimo.com');
  });

  it('o pedido gravado tem status PENDING', async () => {
    await handler(makeEvent());
    const putCall = PutCommand.mock.calls[0][0];
    expect(putCall.Item.status).toBe('PENDING');
  });

  it('o pedido gravado preserva itens, totalFinal e metodoPagamento', async () => {
    await handler(makeEvent());
    const putCall = PutCommand.mock.calls[0][0];
    expect(putCall.Item.itens).toHaveLength(1);
    expect(putCall.Item.totalFinal).toBe(199.99);
    expect(putCall.Item.metodoPagamento).toBe('pix');
  });

  it('publica evento OrderCreated no EventBridge com source e detailType corretos', async () => {
    await handler(makeEvent());
    const ebCall = PutEventsCommand.mock.calls[0][0];
    const entry = ebCall.Entries[0];
    expect(entry.Source).toBe('calabouco.orders');
    expect(entry.DetailType).toBe('OrderCreated');
    expect(entry.EventBusName).toBe('CalaboucoEventBus');
  });

  it('o Detail do evento contém o pedido serializado', async () => {
    await handler(makeEvent());
    const ebCall = PutEventsCommand.mock.calls[0][0];
    const detail = JSON.parse(ebCall.Entries[0].Detail);
    expect(detail.status).toBe('PENDING');
    expect(detail.itens).toHaveLength(1);
  });

  it('retorna 400 quando itens está vazio', async () => {
    const event = makeEvent({
      body: JSON.stringify({ itens: [], totalFinal: 0 }),
    });
    const result = await handler(event);
    expect(result.statusCode).toBe(400);
    expect(mockDynamoSend).not.toHaveBeenCalled();
    expect(mockEbSend).not.toHaveBeenCalled();
  });

  it('retorna 400 quando itens está ausente no body', async () => {
    const event = makeEvent({ body: JSON.stringify({ totalFinal: 100 }) });
    const result = await handler(event);
    expect(result.statusCode).toBe(400);
  });

  it('retorna 400 quando body é null/ausente', async () => {
    const event = makeEvent({ body: null });
    const result = await handler(event);
    expect(result.statusCode).toBe(400);
  });

  it('retorna 500 quando DynamoDB lança exceção', async () => {
    mockDynamoSend.mockRejectedValueOnce(new Error('DynamoDB unavailable'));
    const result = await handler(makeEvent());
    expect(result.statusCode).toBe(500);
  });

  it('retorna 500 quando EventBridge lança exceção', async () => {
    mockEbSend.mockRejectedValueOnce(new Error('EventBridge unavailable'));
    const result = await handler(makeEvent());
    expect(result.statusCode).toBe(500);
  });

  it('retorna 500 quando body é JSON inválido', async () => {
    const event = makeEvent({ body: '{invalid json' });
    const result = await handler(event);
    expect(result.statusCode).toBe(500);
  });

  it('usa metodoPagamento "cartao" como padrão quando não enviado', async () => {
    const event = makeEvent({
      body: JSON.stringify({
        itens: [{ id: 1, nome: 'Jogo', preco: 50 }],
        totalFinal: 50,
      }),
    });
    await handler(event);
    const putCall = PutCommand.mock.calls[0][0];
    expect(putCall.Item.metodoPagamento).toBe('cartao');
  });
});

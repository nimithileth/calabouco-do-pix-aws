/**
 * Testes unitários — createOrder.mjs (RF-03: validação server-side)
 *
 * Cobre:
 *  - Caminho feliz: busca preço no catálogo, calcula total, grava e publica evento
 *  - Tentativa de adulteração: precoUnitario no payload é ignorado
 *  - Produto inexistente → 400
 *  - Cupom enviado → 400
 *  - PIX → desconto de 5% calculado server-side
 *  - Cartão → sem desconto
 *  - Carrinho vazio → 400
 *  - orderId é UUID v4 válido
 *  - Falha do DynamoDB na busca de produto → 500
 *  - Falha do EventBridge → 500
 */

import { jest, describe, it, expect, beforeEach } from '@jest/globals';

const mockDynamoSend = jest.fn();
const mockEbSend = jest.fn();

jest.unstable_mockModule('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient: jest.fn(() => ({})),
}));

jest.unstable_mockModule('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: { from: jest.fn(() => ({ send: mockDynamoSend })) },
  PutCommand: jest.fn((p) => ({ _params: p })),
  GetCommand: jest.fn((p) => ({ _params: p })),
}));

jest.unstable_mockModule('@aws-sdk/client-eventbridge', () => ({
  EventBridgeClient: jest.fn(() => ({ send: mockEbSend })),
  PutEventsCommand: jest.fn((p) => ({ _params: p })),
}));

const { handler } = await import('../createOrder.mjs');
const { PutCommand, GetCommand } = await import('@aws-sdk/lib-dynamodb');
const { PutEventsCommand } = await import('@aws-sdk/client-eventbridge');

const PRODUTO_MOCK = { id: 1, nome: "Baldur's Gate 3", preco: 199.99 };

const makeEvent = (bodyOverride = {}) => ({
  body: JSON.stringify({
    itens: [{ id: 1, quantidade: 1 }],
    metodoPagamento: 'cartao',
    ...bodyOverride,
  }),
  requestContext: {
    authorizer: { jwt: { claims: { email: 'aventureiro@calabouco.com' } } },
  },
});

describe('createOrder handler (server-side pricing)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.ORDERS_TABLE = 'CalaboucoOrders';
    process.env.PRODUCTS_TABLE = 'CalaboucoProducts';
    process.env.EVENT_BUS_NAME = 'CalaboucoEventBus';
    // GetCommand para produto retorna PRODUTO_MOCK por padrão
    mockDynamoSend.mockImplementation((cmd) => {
      if (cmd._params && cmd._params.Key && 'id' in cmd._params.Key) {
        return Promise.resolve({ Item: PRODUTO_MOCK });
      }
      return Promise.resolve({});
    });
    mockEbSend.mockResolvedValue({});
  });

  it('retorna 202 no caminho feliz', async () => {
    const result = await handler(makeEvent());
    expect(result.statusCode).toBe(202);
  });

  it('busca o preço no catálogo (GetCommand com id numérico)', async () => {
    await handler(makeEvent());
    const getCall = GetCommand.mock.calls[0][0];
    expect(getCall.TableName).toBe('CalaboucoProducts');
    expect(getCall.Key.id).toBe(1);
  });

  it('ignora precoUnitario enviado pelo cliente — usa preço real do catálogo', async () => {
    // Payload com adulteração de preço
    const event = makeEvent({
      itens: [{ id: 1, quantidade: 1, precoUnitario: 0.01 }],
    });
    await handler(event);
    const putCall = PutCommand.mock.calls[0][0];
    // totalFinal deve ser calculado com o preço real (199.99), não 0.01
    expect(putCall.Item.totalFinal).toBe(199.99);
    expect(putCall.Item.itens[0].precoUnitario).toBe(199.99);
  });

  it('calcula desconto PIX de 5% server-side', async () => {
    const result = await handler(makeEvent({ metodoPagamento: 'pix' }));
    expect(result.statusCode).toBe(202);
    const putCall = PutCommand.mock.calls[0][0];
    expect(putCall.Item.metodoPagamento).toBe('pix');
    expect(putCall.Item.desconto).toBeCloseTo(10.0, 1);
    expect(putCall.Item.totalFinal).toBeCloseTo(189.99, 1);
  });

  it('sem desconto para cartão', async () => {
    await handler(makeEvent({ metodoPagamento: 'cartao' }));
    const putCall = PutCommand.mock.calls[0][0];
    expect(putCall.Item.desconto).toBe(0);
    expect(putCall.Item.totalFinal).toBe(199.99);
  });

  it('o orderId gerado é UUID v4 válido', async () => {
    const result = await handler(makeEvent());
    const { orderId } = JSON.parse(result.body);
    expect(orderId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    );
  });

  it('publica evento OrderCreated com preço correto no EventBridge', async () => {
    await handler(makeEvent());
    const ebCall = PutEventsCommand.mock.calls[0][0];
    const detail = JSON.parse(ebCall.Entries[0].Detail);
    expect(detail.totalFinal).toBe(199.99);
    expect(detail.itens[0].precoUnitario).toBe(199.99);
  });

  it('retorna 400 quando produto não existe no catálogo', async () => {
    mockDynamoSend.mockResolvedValue({ Item: undefined });
    const result = await handler(makeEvent());
    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body).message).toMatch(/não encontrado/i);
  });

  it('retorna 400 quando codigoCupom é enviado', async () => {
    const result = await handler(makeEvent({ codigoCupom: 'DUNGEON10' }));
    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body).message).toMatch(/cupons/i);
  });

  it('retorna 400 quando carrinho está vazio', async () => {
    const result = await handler(makeEvent({ itens: [] }));
    expect(result.statusCode).toBe(400);
    expect(mockDynamoSend).not.toHaveBeenCalled();
  });

  it('retorna 500 em falha do DynamoDB na busca do produto', async () => {
    mockDynamoSend.mockRejectedValueOnce(new Error('DynamoDB error'));
    const result = await handler(makeEvent());
    expect(result.statusCode).toBe(500);
  });

  it('retorna 500 em falha do EventBridge', async () => {
    mockEbSend.mockRejectedValueOnce(new Error('EventBridge error'));
    const result = await handler(makeEvent());
    expect(result.statusCode).toBe(500);
  });

  it('retorna 500 para JSON inválido no body', async () => {
    const event = { ...makeEvent(), body: '{invalid' };
    const result = await handler(event);
    expect(result.statusCode).toBe(500);
  });
 
  // ─── Validação de quantidade ───────────────────────────────────────────────

  it('quantidade negativa é sanitizada para 1', async () => {
    const event = makeEvent({ itens: [{ id: 1, quantidade: -5 }] });
    await handler(event);
    const putCall = PutCommand.mock.calls[0][0];
    expect(putCall.Item.itens[0].quantidade).toBe(1);
  });

  it('quantidade zero é sanitizada para 1', async () => {
    const event = makeEvent({ itens: [{ id: 1, quantidade: 0 }] });
    await handler(event);
    const putCall = PutCommand.mock.calls[0][0];
    expect(putCall.Item.itens[0].quantidade).toBe(1);
  });

  it('quantidade muito alta (> 99) é truncada para 99', async () => {
    const event = makeEvent({ itens: [{ id: 1, quantidade: 9999 }] });
    await handler(event);
    const putCall = PutCommand.mock.calls[0][0];
    expect(putCall.Item.itens[0].quantidade).toBe(99);
  });

  it('retorna 400 quando carrinho tem mais de 50 itens', async () => {
    const itensDemais = Array.from({ length: 51 }, (_, i) => ({ id: 1, quantidade: 1 }));
    const result = await handler(makeEvent({ itens: itensDemais }));
    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body).message).toMatch(/50 itens/i);
    // Não deve ter chamado DynamoDB
    expect(mockDynamoSend).not.toHaveBeenCalled();
  });

  // ─── Validação de metodoPagamento ──────────────────────────────────────────

  it('metodoPagamento inválido ("boleto") → 400 e nada é gravado nem publicado', async () => {
    const result = await handler(makeEvent({ metodoPagamento: 'boleto' }));
    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body).message).toBe('Método de pagamento inválido.');
    expect(mockDynamoSend).not.toHaveBeenCalled();
    expect(mockEbSend).not.toHaveBeenCalled();
  });

  it.each([
    ['null', null],
    ['número', 123],
    ['objeto', { tipo: 'pix' }],
    ['string vazia', ''],
    ['caixa diferente ("PIX")', 'PIX'],
  ])('metodoPagamento %s → 400', async (_rotulo, valor) => {
    const result = await handler(makeEvent({ metodoPagamento: valor }));
    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body).message).toBe('Método de pagamento inválido.');
    expect(mockDynamoSend).not.toHaveBeenCalled();
  });

  it('metodoPagamento ausente → assume "cartao" (202, sem desconto)', async () => {
    // JSON.stringify descarta `undefined`, então o campo não chega ao handler
    const result = await handler(makeEvent({ metodoPagamento: undefined }));
    expect(result.statusCode).toBe(202);
    const putCall = PutCommand.mock.calls[0][0];
    expect(putCall.Item.metodoPagamento).toBe('cartao');
    expect(putCall.Item.desconto).toBe(0);
  });

  // ─── Content-Type com charset ──────────────────────────────────────────────

  it('respostas de sucesso e de erro usam Content-Type com charset=utf-8', async () => {
    const ok = await handler(makeEvent());
    expect(ok.headers['Content-Type']).toBe('application/json; charset=utf-8');

    const erro = await handler(makeEvent({ metodoPagamento: 'boleto' }));
    expect(erro.headers['Content-Type']).toBe('application/json; charset=utf-8');
  });
});

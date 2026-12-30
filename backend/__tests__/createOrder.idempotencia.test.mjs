/**
 * Testes de regressão — createOrder.mjs
 *  - BE-01: falha do EventBridge (exceção, FailedEntryCount, ErrorCode) → 503, nunca 202
 *  - BE-02: teto global de unidades (MAX_UNIDADES_POR_PEDIDO = 200)
 *  - BE-12: totais e desconto PIX em centavos inteiros
 *  - Idempotência: idempotencyKey (UUID) vira orderId; reenvio não duplica pedido
 */

import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';

const mockDynamoSend = jest.fn();
const mockEbSend = jest.fn();

jest.unstable_mockModule('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient: jest.fn(() => ({})),
}));
jest.unstable_mockModule('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: { from: jest.fn(() => ({ send: mockDynamoSend })) },
  PutCommand: jest.fn((p) => ({ _params: p, _type: 'Put' })),
  GetCommand: jest.fn((p) => ({ _params: p, _type: 'Get' })),
}));
jest.unstable_mockModule('@aws-sdk/client-eventbridge', () => ({
  EventBridgeClient: jest.fn(() => ({ send: mockEbSend })),
  PutEventsCommand: jest.fn((p) => ({ _params: p })),
}));

const { handler, MAX_UNIDADES_POR_PEDIDO } = await import('../createOrder.mjs');
const { PutCommand, GetCommand } = await import('@aws-sdk/lib-dynamodb');
const { PutEventsCommand } = await import('@aws-sdk/client-eventbridge');

const EMAIL = 'aventureiro@calabouco.com';
const CHAVE = '3f2b8c1e-7a4d-4e5f-9b6a-1c2d3e4f5a6b';
const JSON_UTF8 = 'application/json; charset=utf-8';

const CATALOGO = {
  1: { id: 1, nome: "Baldur's Gate 3", preco: 199.99 },
  2: { id: 2, nome: 'Elden Ring Deluxe', preco: 264.9 },
  3: { id: 3, nome: 'Tyranny', preco: 59.9 },
};

const makeEvent = (bodyOverride = {}, email = EMAIL) => ({
  body: JSON.stringify({
    itens: [{ id: 1, quantidade: 1 }],
    metodoPagamento: 'cartao',
    deliveryType: 'digital',
    deliveryEmail: 'entrega@calabouco.com',
    ...bodyOverride,
  }),
  requestContext: { authorizer: { jwt: { claims: { email } } } },
});

const conditionalCheckFailed = () =>
  Object.assign(new Error('The conditional request failed'), { name: 'ConditionalCheckFailedException' });

/** Simula DynamoDB: catálogo por Key.id, pedidos por Key.orderId, Put com condição. */
function mockDynamo({ pedidoExistente } = {}) {
  mockDynamoSend.mockImplementation((cmd) => {
    const p = cmd._params;
    if (cmd._type === 'Put') {
      if (pedidoExistente && p.ConditionExpression === 'attribute_not_exists(orderId)') {
        return Promise.reject(conditionalCheckFailed());
      }
      return Promise.resolve({});
    }
    if (p.Key && 'orderId' in p.Key) return Promise.resolve({ Item: pedidoExistente });
    return Promise.resolve({ Item: CATALOGO[p.Key.id] });
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env.ORDERS_TABLE = 'CalaboucoOrders';
  process.env.PRODUCTS_TABLE = 'CalaboucoProducts';
  process.env.EVENT_BUS_NAME = 'CalaboucoEventBus';
  mockDynamo();
  mockEbSend.mockResolvedValue({ FailedEntryCount: 0, Entries: [{ EventId: 'e1' }] });
});

const putsDePedido = () => PutCommand.mock.calls.map((c) => c[0]);

// ─── BE-01: falha do EventBridge ─────────────────────────────────────────────

describe('createOrder — falha ao publicar no EventBridge (BE-01)', () => {
  let espiao;
  beforeEach(() => { espiao = jest.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => espiao.mockRestore());

  it('PutEvents lança → 503 com mensagem do contrato e orderId; pedido já gravado', async () => {
    mockEbSend.mockRejectedValueOnce(Object.assign(new Error('boom'), { name: 'ThrottlingException' }));
    const r = await handler(makeEvent());

    expect(r.statusCode).toBe(503);
    expect(r.headers['Content-Type']).toBe(JSON_UTF8);
    const body = JSON.parse(r.body);
    expect(body.message).toBe('Pedido registrado, mas o processamento está temporariamente indisponível. Tente novamente em instantes.');
    expect(body.orderId).toBe(putsDePedido()[0].Item.orderId);
    expect(body.status).toBeUndefined();
  });

  it('FailedEntryCount > 0 (SDK não lança) → 503, nunca 202', async () => {
    mockEbSend.mockResolvedValueOnce({
      FailedEntryCount: 1,
      Entries: [{ ErrorCode: 'InternalFailure', ErrorMessage: 'x' }],
    });
    const r = await handler(makeEvent());
    expect(r.statusCode).toBe(503);
  });

  it('Entries[i].ErrorCode mesmo com FailedEntryCount ausente → 503', async () => {
    mockEbSend.mockResolvedValueOnce({ Entries: [{ ErrorCode: 'ThrottlingException' }] });
    const r = await handler(makeEvent());
    expect(r.statusCode).toBe(503);
  });

  it('loga só orderId e ErrorCode (sem e-mail nem itens)', async () => {
    mockEbSend.mockResolvedValueOnce({
      FailedEntryCount: 1,
      Entries: [{ ErrorCode: 'InternalFailure', ErrorMessage: `falhou para ${EMAIL}` }],
    });
    const r = await handler(makeEvent());
    const { orderId } = JSON.parse(r.body);

    const logado = JSON.stringify(espiao.mock.calls);
    expect(logado).toContain(orderId);
    expect(logado).toContain('InternalFailure');
    expect(logado).not.toContain(EMAIL);
    expect(logado).not.toContain('Baldur');
  });
});

// ─── BE-02: teto global de unidades ──────────────────────────────────────────

describe('createOrder — teto global de unidades (BE-02)', () => {
  it('MAX_UNIDADES_POR_PEDIDO é 200', () => {
    expect(MAX_UNIDADES_POR_PEDIDO).toBe(200);
  });

  it('3 linhas × 99 = 297 unidades → 400 e nada é lido, gravado ou publicado', async () => {
    const r = await handler(makeEvent({
      itens: [{ id: 1, quantidade: 99 }, { id: 2, quantidade: 99 }, { id: 3, quantidade: 99 }],
    }));
    expect(r.statusCode).toBe(400);
    expect(r.headers['Content-Type']).toBe(JSON_UTF8);
    expect(JSON.parse(r.body).message).toBe('Pedido excede o limite de 200 unidades.');
    expect(mockDynamoSend).not.toHaveBeenCalled();
    expect(mockEbSend).not.toHaveBeenCalled();
  });

  it('50 linhas com quantidade 9999 (clamp 99 cada) → 400 pelo teto', async () => {
    const itens = Array.from({ length: 50 }, () => ({ id: 1, quantidade: 9999 }));
    const r = await handler(makeEvent({ itens }));
    expect(r.statusCode).toBe(400);
    expect(JSON.parse(r.body).message).toBe('Pedido excede o limite de 200 unidades.');
  });

  it('exatamente 200 unidades é aceito (99 + 99 + 2)', async () => {
    const r = await handler(makeEvent({
      itens: [{ id: 1, quantidade: 99 }, { id: 2, quantidade: 99 }, { id: 3, quantidade: 2 }],
    }));
    expect(r.statusCode).toBe(202);
  });

  it('201 unidades → 400', async () => {
    const r = await handler(makeEvent({
      itens: [{ id: 1, quantidade: 99 }, { id: 2, quantidade: 99 }, { id: 3, quantidade: 3 }],
    }));
    expect(r.statusCode).toBe(400);
  });
});

// ─── BE-12: centavos inteiros ────────────────────────────────────────────────

describe('createOrder — totais e desconto PIX em centavos (BE-12)', () => {
  // Regra antiga: Number((total * 0.05).toFixed(2)). 264,90 × 5% = 13,245 → o float ficava em
  // 13,2449999… e arredondava para 13,24; em centavos inteiros, 26490 × 5 / 100 = 1324,5 → 1325.
  it('PIX R$ 264,90: desconto 13,25 (antes 13,24) e total 251,65', async () => {
    const r = await handler(makeEvent({ itens: [{ id: 2, quantidade: 1 }], metodoPagamento: 'pix' }));
    expect(r.statusCode).toBe(202);
    const { Item } = putsDePedido()[0];
    expect(Item.totalBruto).toBe(264.9);
    expect(Item.desconto).toBe(13.25);
    expect(Item.totalFinal).toBe(251.65);
  });

  it('PIX 3 × R$ 59,90 = 179,70: desconto 8,99 (antes 8,98) e total 170,71', async () => {
    const r = await handler(makeEvent({ itens: [{ id: 3, quantidade: 3 }], metodoPagamento: 'pix' }));
    expect(r.statusCode).toBe(202);
    const { Item } = putsDePedido()[0];
    expect(Item.totalBruto).toBe(179.7);
    expect(Item.desconto).toBe(8.99);
    expect(Item.totalFinal).toBe(170.71);
  });

  it('soma 0,10 + 0,20 resulta em exatamente 0,30', async () => {
    mockDynamoSend.mockImplementation((cmd) => {
      if (cmd._type === 'Put') return Promise.resolve({});
      return Promise.resolve({ Item: { id: cmd._params.Key.id, nome: 'x', preco: cmd._params.Key.id === 1 ? 0.1 : 0.2 } });
    });
    const r = await handler(makeEvent({ itens: [{ id: 1, quantidade: 1 }, { id: 2, quantidade: 1 }] }));
    expect(r.statusCode).toBe(202);
    expect(putsDePedido()[0].Item.totalBruto).toBe(0.3);
  });
});

// ─── Idempotência ────────────────────────────────────────────────────────────

describe('createOrder — idempotencyKey', () => {
  it.each([
    ['texto livre', 'abc'],
    ['UUID incompleto', '3f2b8c1e-7a4d-4e5f-9b6a'],
    ['variante inválida', '3f2b8c1e-7a4d-4e5f-cb6a-1c2d3e4f5a6b'],
    ['número', 123],
    ['objeto', { a: 1 }],
    ['string vazia', ''],
  ])('chave inválida (%s) → 400 sem tocar no DynamoDB', async (_r, chave) => {
    const r = await handler(makeEvent({ idempotencyKey: chave }));
    expect(r.statusCode).toBe(400);
    expect(r.headers['Content-Type']).toBe(JSON_UTF8);
    expect(JSON.parse(r.body).message).toEqual(expect.any(String));
    expect(mockDynamoSend).not.toHaveBeenCalled();
    expect(mockEbSend).not.toHaveBeenCalled();
  });

  it('chave válida (em maiúsculas) vira o orderId em minúsculas, com PutCommand condicional', async () => {
    const r = await handler(makeEvent({ idempotencyKey: CHAVE.toUpperCase() }));
    expect(r.statusCode).toBe(202);
    expect(JSON.parse(r.body)).toMatchObject({ orderId: CHAVE, status: 'PENDING' });
    expect(JSON.parse(r.body).duplicado).toBeUndefined();

    const put = putsDePedido()[0];
    expect(put.Item.orderId).toBe(CHAVE);
    expect(put.ConditionExpression).toBe('attribute_not_exists(orderId)');
    const detail = JSON.parse(PutEventsCommand.mock.calls[0][0].Entries[0].Detail);
    expect(detail.orderId).toBe(CHAVE);
  });

  it('sem chave: orderId é UUID v4 aleatório e a ConditionExpression continua presente', async () => {
    await handler(makeEvent());
    const put = putsDePedido()[0];
    expect(put.Item.orderId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(put.ConditionExpression).toBe('attribute_not_exists(orderId)');
  });

  it('reenvio do mesmo usuário com pedido PENDING → republica o evento e responde 202 com duplicado: true', async () => {
    const existente = { orderId: CHAVE, userEmail: EMAIL, status: 'PENDING', itens: [], totalFinal: 199.99 };
    mockDynamo({ pedidoExistente: existente });

    const r = await handler(makeEvent({ idempotencyKey: CHAVE }));

    expect(r.statusCode).toBe(202);
    expect(r.headers['Content-Type']).toBe(JSON_UTF8);
    expect(JSON.parse(r.body)).toMatchObject({ orderId: CHAVE, status: 'PENDING', duplicado: true });
    expect(GetCommand.mock.calls.some((c) => c[0].Key.orderId === CHAVE && c[0].TableName === 'CalaboucoOrders')).toBe(true);
    expect(PutEventsCommand).toHaveBeenCalledTimes(1);
    expect(JSON.parse(PutEventsCommand.mock.calls[0][0].Entries[0].Detail).orderId).toBe(CHAVE);
  });

  it('reenvio com pedido já CONFIRMED → 202 duplicado com status atual, sem republicar', async () => {
    mockDynamo({ pedidoExistente: { orderId: CHAVE, userEmail: EMAIL, status: 'CONFIRMED' } });

    const r = await handler(makeEvent({ idempotencyKey: CHAVE }));

    expect(r.statusCode).toBe(202);
    expect(JSON.parse(r.body)).toMatchObject({ orderId: CHAVE, status: 'CONFIRMED', duplicado: true });
    expect(mockEbSend).not.toHaveBeenCalled();
  });

  it('chave já usada por OUTRO usuário → 409 sem vazar dados e sem publicar', async () => {
    mockDynamo({ pedidoExistente: { orderId: CHAVE, userEmail: 'outro@calabouco.com', status: 'PENDING', totalFinal: 999 } });

    const r = await handler(makeEvent({ idempotencyKey: CHAVE }));

    expect(r.statusCode).toBe(409);
    expect(r.headers['Content-Type']).toBe(JSON_UTF8);
    expect(JSON.parse(r.body)).toEqual({ message: 'Chave de idempotência já utilizada.' });
    expect(r.body).not.toContain('outro@');
    expect(mockEbSend).not.toHaveBeenCalled();
  });

  it('reenvio de pedido PENDING cuja republicação falha → 503 (e não 202)', async () => {
    const espiao = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockDynamo({ pedidoExistente: { orderId: CHAVE, userEmail: EMAIL, status: 'PENDING' } });
    mockEbSend.mockResolvedValueOnce({ FailedEntryCount: 1, Entries: [{ ErrorCode: 'InternalFailure' }] });

    const r = await handler(makeEvent({ idempotencyKey: CHAVE }));

    expect(r.statusCode).toBe(503);
    expect(JSON.parse(r.body).orderId).toBe(CHAVE);
    espiao.mockRestore();
  });

  it('ConditionalCheckFailed sem idempotencyKey não é tratado como reenvio (propaga → 500)', async () => {
    const espiao = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockDynamo({ pedidoExistente: { orderId: 'x', userEmail: EMAIL, status: 'PENDING' } });
    const r = await handler(makeEvent());
    expect(r.statusCode).toBe(500);
    expect(mockEbSend).not.toHaveBeenCalled();
    espiao.mockRestore();
  });
});

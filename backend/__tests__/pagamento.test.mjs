/**
 * Testes — pagamento fora do chat (Desafio 3):
 *  - createOrder com pagamentoPosterior: pedido AGUARDANDO_PAGAMENTO, sem evento;
 *  - confirmPayment (POST /orders/{id}/pagamento): simula o pagamento, passa para PENDING e
 *    publica o OrderCreated; nunca recebe nem grava dados de cartão.
 */
import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';

const mockDynamoSend = jest.fn();
const mockEbSend = jest.fn();

jest.unstable_mockModule('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient: jest.fn(() => ({})),
}));
jest.unstable_mockModule('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: { from: jest.fn(() => ({ send: mockDynamoSend })) },
  PutCommand: jest.fn((p) => ({ _tipo: 'Put', _params: p })),
  GetCommand: jest.fn((p) => ({ _tipo: 'Get', _params: p })),
  UpdateCommand: jest.fn((p) => ({ _tipo: 'Update', _params: p })),
}));
jest.unstable_mockModule('@aws-sdk/client-eventbridge', () => ({
  EventBridgeClient: jest.fn(() => ({ send: mockEbSend })),
  PutEventsCommand: jest.fn((p) => ({ _params: p })),
}));

const { handler: criar } = await import('../createOrder.mjs');
const { handler: pagar } = await import('../confirmPayment.mjs');
const { PutCommand, UpdateCommand } = await import('@aws-sdk/lib-dynamodb');
const { PutEventsCommand } = await import('@aws-sdk/client-eventbridge');

const EMAIL = 'comprador@calabouco.com';
const ORDER_ID = '2b7d4c1e-9a8f-4e2b-8c3d-1f2e3d4c5b6a';
const claims = (email = EMAIL) => ({ authorizer: { jwt: { claims: { email } } } });

const eventoCriar = (over = {}) => ({
  body: JSON.stringify({
    itens: [{ id: 1, quantidade: 1 }],
    metodoPagamento: 'pix',
    deliveryType: 'digital',
    deliveryEmail: 'entrega@exemplo.com',
    idempotencyKey: ORDER_ID,
    ...over,
  }),
  requestContext: claims(),
});

const eventoPagar = ({ body = { metodoPagamento: 'pix' }, orderId = ORDER_ID, email = EMAIL } = {}) => ({
  pathParameters: { orderId },
  body: typeof body === 'string' ? body : JSON.stringify(body),
  requestContext: claims(email),
});

const PEDIDO = {
  orderId: ORDER_ID, userEmail: EMAIL, status: 'AGUARDANDO_PAGAMENTO', metodoPagamento: 'pix',
  itens: [{ id: 1, nome: "Baldur's Gate 3", quantidade: 1, precoUnitario: 199.99 }],
  totalBruto: 199.99, desconto: 10, totalFinal: 189.99, deliveryType: 'digital', deliveryEmail: 'entrega@exemplo.com',
};

let errSpy;
beforeEach(() => {
  jest.clearAllMocks();
  process.env.ORDERS_TABLE = 'CalaboucoOrders';
  process.env.PRODUCTS_TABLE = 'CalaboucoProducts';
  process.env.EVENT_BUS_NAME = 'CalaboucoEventBus';
  mockEbSend.mockResolvedValue({});
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => errSpy.mockRestore());

const comPedido = (pedido) => mockDynamoSend.mockImplementation((cmd) => {
  if (cmd._tipo === 'Get') return Promise.resolve({ Item: pedido });
  return Promise.resolve({});
});

describe('createOrder — pagamentoPosterior', () => {
  beforeEach(() => {
    mockDynamoSend.mockImplementation((cmd) => {
      if (cmd._tipo === 'Get') return Promise.resolve({ Item: { id: 1, nome: "Baldur's Gate 3", preco: 199.99 } });
      return Promise.resolve({});
    });
  });

  it('grava AGUARDANDO_PAGAMENTO, não publica evento e devolve o total do servidor', async () => {
    const r = await criar(eventoCriar({ pagamentoPosterior: true }));
    expect(r.statusCode).toBe(202);
    const body = JSON.parse(r.body);
    expect(body).toMatchObject({ orderId: ORDER_ID, status: 'AGUARDANDO_PAGAMENTO', totalFinal: 189.99, metodoPagamento: 'pix' });
    expect(PutCommand.mock.calls[0][0].Item.status).toBe('AGUARDANDO_PAGAMENTO');
    expect(PutEventsCommand).not.toHaveBeenCalled();
  });

  it('sem a flag continua igual ao checkout do site (PENDING + evento)', async () => {
    const r = await criar(eventoCriar());
    expect(JSON.parse(r.body).status).toBe('PENDING');
    expect(PutEventsCommand).toHaveBeenCalledTimes(1);
  });

  it.each(['sim', 1, null])('400 com pagamentoPosterior %p', async (v) => {
    const r = await criar(eventoCriar({ pagamentoPosterior: v }));
    expect(r.statusCode).toBe(400);
    expect(JSON.parse(r.body).message).toBe('pagamentoPosterior inválido.');
  });
});

describe('confirmPayment — POST /orders/{id}/pagamento', () => {
  it('PIX: passa para PENDING com condição e publica o OrderCreated', async () => {
    comPedido(PEDIDO);
    const r = await pagar(eventoPagar());
    expect(r.statusCode).toBe(202);
    const update = UpdateCommand.mock.calls[0][0];
    expect(update.ConditionExpression).toBe('#st = :aguardando');
    expect(update.ExpressionAttributeValues[':pending']).toBe('PENDING');
    const detail = JSON.parse(PutEventsCommand.mock.calls[0][0].Entries[0].Detail);
    expect(detail).toMatchObject({ orderId: ORDER_ID, status: 'PENDING', deliveryType: 'digital', pagamentoSimulado: true });
    expect(PutEventsCommand.mock.calls[0][0].Entries[0].DetailType).toBe('OrderCreated');
  });

  it('cartão: dados de cartão no body são ignorados (nada gravado, nada publicado, nada logado)', async () => {
    comPedido({ ...PEDIDO, metodoPagamento: 'cartao' });
    const r = await pagar(eventoPagar({ body: { metodoPagamento: 'cartao', numero: '4111111111111111', cvv: '123' } }));
    expect(r.statusCode).toBe(202);
    const gravado = JSON.stringify([UpdateCommand.mock.calls, PutEventsCommand.mock.calls, errSpy.mock.calls]);
    expect(gravado).not.toContain('4111111111111111');
    expect(gravado).not.toContain('cvv');
  });

  it('método diferente do pedido → 400', async () => {
    comPedido(PEDIDO);
    const r = await pagar(eventoPagar({ body: { metodoPagamento: 'cartao' } }));
    expect(r.statusCode).toBe(400);
    expect(UpdateCommand).not.toHaveBeenCalled();
  });

  it('pedido de outro usuário → 403; inexistente → 404', async () => {
    comPedido(PEDIDO);
    expect((await pagar(eventoPagar({ email: 'outro@x.com' }))).statusCode).toBe(403);
    comPedido(undefined);
    expect((await pagar(eventoPagar())).statusCode).toBe(404);
    expect(PutEventsCommand).not.toHaveBeenCalled();
  });

  it('já CONFIRMED → 200 sem republicar; PENDING → republica (idempotente)', async () => {
    comPedido({ ...PEDIDO, status: 'CONFIRMED' });
    const r1 = await pagar(eventoPagar());
    expect(r1.statusCode).toBe(200);
    expect(JSON.parse(r1.body).jaPago).toBe(true);
    expect(PutEventsCommand).not.toHaveBeenCalled();

    comPedido({ ...PEDIDO, status: 'PENDING' });
    const r2 = await pagar(eventoPagar());
    expect(r2.statusCode).toBe(202);
    expect(UpdateCommand).not.toHaveBeenCalled();
    expect(PutEventsCommand).toHaveBeenCalledTimes(1);
  });

  it('confirmação concorrente (ConditionalCheckFailed) não quebra', async () => {
    mockDynamoSend.mockImplementation((cmd) => {
      if (cmd._tipo === 'Get') return Promise.resolve({ Item: PEDIDO });
      if (cmd._tipo === 'Update') return Promise.reject(Object.assign(new Error('x'), { name: 'ConditionalCheckFailedException' }));
      return Promise.resolve({});
    });
    expect((await pagar(eventoPagar())).statusCode).toBe(202);
  });

  it('EventBridge falhou → 503 (repetir é seguro)', async () => {
    comPedido(PEDIDO);
    mockEbSend.mockResolvedValue({ FailedEntryCount: 1, Entries: [{ ErrorCode: 'InternalFailure' }] });
    expect((await pagar(eventoPagar())).statusCode).toBe(503);
  });

  it.each([
    ['sem JWT', { requestContext: {} }, 401],
    ['orderId inválido', eventoPagar({ orderId: '../x' }), 400],
    ['body inválido', eventoPagar({ body: '{' }), 400],
    ['método inválido', eventoPagar({ body: { metodoPagamento: 'boleto' } }), 400],
    ['status estranho', null, 409],
  ])('%s', async (_n, evento, status) => {
    comPedido({ ...PEDIDO, status: 'CANCELADO' });
    expect((await pagar(evento ?? eventoPagar())).statusCode).toBe(status);
  });
});

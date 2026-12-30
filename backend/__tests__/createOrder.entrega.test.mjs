/**
 * Testes — createOrder.mjs: entrega digital vs. física (Desafio 3)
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

const ENDERECO = {
  street: 'Rua das Flores, 123',
  complement: 'Apto 4',
  neighborhood: 'Centro',
  city: 'São Paulo',
  state: 'SP',
  zipCode: '01234-567',
};

const makeEvent = (bodyOverride = {}) => ({
  body: JSON.stringify({
    itens: [{ id: 1, quantidade: 1 }],
    metodoPagamento: 'cartao',
    ...bodyOverride,
  }),
  requestContext: { authorizer: { jwt: { claims: { email: 'comprador@calabouco.com' } } } },
});

const digital = (over = {}) => makeEvent({ deliveryType: 'digital', deliveryEmail: 'entrega@exemplo.com', ...over });
const fisico = (addr = {}, over = {}) =>
  makeEvent({ deliveryType: 'physical', shippingAddress: { ...ENDERECO, ...addr }, ...over });

const pedidoGravado = () => PutCommand.mock.calls[0][0].Item;
const pedidoPublicado = () => JSON.parse(PutEventsCommand.mock.calls[0][0].Entries[0].Detail);

const MSG_TIPO = 'deliveryType inválido: use "digital" ou "physical".';
const MSG_END = 'Endereço de entrega inválido: informe rua e número, bairro, cidade, estado (UF) e CEP.';

describe('createOrder — entrega digital vs. física', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.ORDERS_TABLE = 'CalaboucoOrders';
    process.env.PRODUCTS_TABLE = 'CalaboucoProducts';
    process.env.EVENT_BUS_NAME = 'CalaboucoEventBus';
    mockDynamoSend.mockImplementation((cmd) => {
      if (cmd._params?.Key && 'id' in cmd._params.Key) {
        return Promise.resolve({ Item: { id: 1, nome: "Baldur's Gate 3", preco: 199.99 } });
      }
      return Promise.resolve({});
    });
    mockEbSend.mockResolvedValue({});
  });

  const expectNadaGravado = () => {
    expect(PutCommand).not.toHaveBeenCalled();
    expect(PutEventsCommand).not.toHaveBeenCalled();
    expect(mockEbSend).not.toHaveBeenCalled();
    expect(GetCommand).not.toHaveBeenCalled();
    expect(mockDynamoSend).not.toHaveBeenCalled();
  };

  describe('deliveryType', () => {
    it('400 quando deliveryType está ausente', async () => {
      const r = await handler(makeEvent());
      expect(r.statusCode).toBe(400);
      expect(JSON.parse(r.body).message).toBe(MSG_TIPO);
      expect(r.headers['Content-Type']).toBe('application/json; charset=utf-8');
      expectNadaGravado();
    });

    it.each(['DIGITAL', 'fisico', '', 1, null, ['digital']])('400 para deliveryType %p', async (tipo) => {
      const r = await handler(makeEvent({ deliveryType: tipo, deliveryEmail: 'a@b.com', shippingAddress: ENDERECO }));
      expect(r.statusCode).toBe(400);
      expect(JSON.parse(r.body).message).toBe(MSG_TIPO);
      expectNadaGravado();
    });
  });

  describe('digital', () => {
    it.each([undefined, '', 'sem-arroba', 'a@b', 'a b@c.com', 'a@c.com\nb@d.com', 42])(
      '400 com deliveryEmail %p',
      async (email) => {
        const r = await handler(makeEvent({ deliveryType: 'digital', deliveryEmail: email }));
        expect(r.statusCode).toBe(400);
        expect(JSON.parse(r.body).message).toBe('deliveryEmail inválido.');
        expectNadaGravado();
      },
    );

    it('grava deliveryType e deliveryEmail normalizado e NÃO grava shippingAddress', async () => {
      const r = await handler(digital({ deliveryEmail: '  Entrega@Exemplo.COM ', shippingAddress: ENDERECO }));
      expect(r.statusCode).toBe(202);
      const pedido = pedidoGravado();
      expect(pedido.deliveryType).toBe('digital');
      expect(pedido.deliveryEmail).toBe('entrega@exemplo.com');
      expect(pedido).not.toHaveProperty('shippingAddress');
      expect(pedido.userEmail).toBe('comprador@calabouco.com');
    });

    it('o evento OrderCreated carrega deliveryType e deliveryEmail, sem endereço', async () => {
      await handler(digital());
      const detail = pedidoPublicado();
      expect(detail.deliveryType).toBe('digital');
      expect(detail.deliveryEmail).toBe('entrega@exemplo.com');
      expect(detail).not.toHaveProperty('shippingAddress');
    });
  });

  describe('físico', () => {
    it.each([undefined, null, 'Rua X', []])('400 com shippingAddress %p', async (addr) => {
      const r = await handler(makeEvent({ deliveryType: 'physical', shippingAddress: addr }));
      expect(r.statusCode).toBe(400);
      expect(JSON.parse(r.body).message).toBe(MSG_END);
      expectNadaGravado();
    });

    it.each(['street', 'neighborhood', 'city', 'state', 'zipCode'])('400 sem o campo %s', async (campo) => {
      const addr = { ...ENDERECO };
      delete addr[campo];
      const r = await handler(makeEvent({ deliveryType: 'physical', shippingAddress: addr }));
      expect(r.statusCode).toBe(400);
      expect(JSON.parse(r.body).message).toBe(MSG_END);
      expectNadaGravado();
    });

    it('400 com UF inválida', async () => {
      const r = await handler(fisico({ state: 'XX' }));
      expect(r.statusCode).toBe(400);
      expectNadaGravado();
    });

    it('grava endereço normalizado (whitelist) e NÃO grava deliveryEmail', async () => {
      const r = await handler(fisico(
        { state: 'sp', zipCode: '01234567', street: '  Rua   das Flores, 123 ', country: 'BR' },
        { deliveryEmail: 'ignorado@exemplo.com' },
      ));
      expect(r.statusCode).toBe(202);
      const pedido = pedidoGravado();
      expect(pedido.deliveryType).toBe('physical');
      expect(pedido.shippingAddress).toEqual(ENDERECO);
      expect(pedido).not.toHaveProperty('deliveryEmail');
    });

    it('o evento OrderCreated carrega deliveryType e shippingAddress, sem deliveryEmail', async () => {
      await handler(fisico());
      const detail = pedidoPublicado();
      expect(detail.deliveryType).toBe('physical');
      expect(detail.shippingAddress).toEqual(ENDERECO);
      expect(detail).not.toHaveProperty('deliveryEmail');
    });
  });

  describe('payload malicioso', () => {
    it('HTML em campos do endereço é gravado como texto, sem alteração além da normalização', async () => {
      const xss = '<img src=x onerror=alert(1)>';
      const r = await handler(fisico({ street: xss, complement: '<script>x</script>', city: xss }));
      expect(r.statusCode).toBe(202);
      const addr = pedidoGravado().shippingAddress;
      expect(addr.street).toBe(xss);
      expect(addr.complement).toBe('<script>x</script>');
      expect(addr.city).toBe(xss);
    });

    it('e-mail com HTML é rejeitado', async () => {
      const r = await handler(digital({ deliveryEmail: '<img onerror=alert(1)>@x.com' }));
      expect(r.statusCode).toBe(400);
      expectNadaGravado();
    });

    it('caractere de controle no endereço é rejeitado', async () => {
      const r = await handler(fisico({ street: 'Rua X\r\nBcc: a@b.com' }));
      expect(r.statusCode).toBe(400);
      expectNadaGravado();
    });
  });
});

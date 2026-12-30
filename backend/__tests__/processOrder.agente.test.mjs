/**
 * Testes — processOrder.mjs com pedido físico criado pelo agente de compras (contactEmail).
 */
import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';

const mockSend = jest.fn();
const mockSesSend = jest.fn();

jest.unstable_mockModule('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient: jest.fn(() => ({})),
}));
jest.unstable_mockModule('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: { from: jest.fn(() => ({ send: mockSend })) },
  UpdateCommand: jest.fn((p) => ({ _params: p })),
}));
jest.unstable_mockModule('@aws-sdk/client-sesv2', () => ({
  SESv2Client: jest.fn(() => ({ send: mockSesSend })),
  SendEmailCommand: jest.fn((p) => ({ _params: p })),
}));

const { handler } = await import('../processOrder.mjs');
const { SendEmailCommand } = await import('@aws-sdk/client-sesv2');

const PEDIDO = {
  orderId: 'abcdef12-3456-7890-abcd-ef1234567890',
  userEmail: 'conta@calabouco.com',
  itens: [{ nome: 'Elden Ring', quantidade: 1 }],
  totalFinal: 274.5,
  deliveryType: 'physical',
  contactEmail: 'maria@exemplo.com',
  shippingAddress: {
    street: 'Rua das Flores, 123', complement: '', neighborhood: 'Centro',
    city: 'São Paulo', state: 'SP', zipCode: '01234-567', recipientName: 'Maria Silva',
  },
};
const evento = (detail) => ({ Records: [{ body: JSON.stringify({ detail }) }] });

describe('processOrder — físico com contactEmail', () => {
  let logSpy;
  let warnSpy;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.ORDERS_TABLE = 'CalaboucoOrders';
    process.env.SENDER_EMAIL = 'loja@calabouco.com';
    mockSend.mockResolvedValue({});
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    logSpy.mockRestore();
    warnSpy.mockRestore();
    delete process.env.SENDER_EMAIL;
  });

  it('envia a confirmação para o contactEmail, com o destinatário no corpo', async () => {
    mockSesSend.mockResolvedValue({ MessageId: 'm1' });
    await handler(evento(PEDIDO));
    const params = SendEmailCommand.mock.calls[0][0];
    expect(params.Destination.ToAddresses).toEqual(['maria@exemplo.com']);
    expect(params.Content.Simple.Body.Text.Data).toContain('Destinatário: Maria Silva');
  });

  it('falha do SES: log com e-mail mascarado e sem nome nem rua', async () => {
    mockSesSend.mockRejectedValue(Object.assign(new Error('Email address not verified maria@exemplo.com'), { name: 'MessageRejected' }));
    await handler(evento(PEDIDO));
    const logs = JSON.stringify([...logSpy.mock.calls, ...warnSpy.mock.calls]);
    expect(logs).toContain('m***@exemplo.com');
    expect(logs).not.toContain('maria@exemplo.com');
    expect(logs).not.toContain('Maria Silva');
    expect(logs).not.toContain('Rua das Flores');
  });
});

/**
 * Testes unitários — getOrders.mjs (RF-02)
 *
 * Cobre:
 *  - GET /orders: QueryCommand com userEmail do JWT, devolve array
 *  - GET /orders/{orderId}: GetCommand, verifica propriedade, devolve pedido
 *  - GET /orders/{orderId} de outro usuário → 403
 *  - Sem JWT (userEmail ausente) → 401
 *  - orderId não encontrado → 404
 *  - Falha de SDK → 500 sem stack trace
 */

import { jest, describe, it, expect, beforeEach } from '@jest/globals';

const mockSend = jest.fn();

jest.unstable_mockModule('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient: jest.fn(() => ({})),
}));

jest.unstable_mockModule('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: { from: jest.fn(() => ({ send: mockSend })) },
  QueryCommand: jest.fn((p) => ({ _params: p })),
  GetCommand: jest.fn((p) => ({ _params: p })),
}));

const { handler } = await import('../getOrders.mjs');
const { QueryCommand, GetCommand } = await import('@aws-sdk/lib-dynamodb');

const makeEvent = (overrides = {}) => ({
  requestContext: { authorizer: { jwt: { claims: { email: 'user@test.com' } } } },
  pathParameters: null,
  ...overrides,
});

const PEDIDO_MOCK = {
  orderId: 'ord-123',
  userEmail: 'user@test.com',
  status: 'CONFIRMED',
  totalFinal: 199.99,
  itens: [{ nome: 'Elden Ring', quantidade: 1 }],
  createdAt: '2025-01-01T00:00:00.000Z',
};

describe('getOrders handler', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.ORDERS_TABLE = 'CalaboucoOrders';
    process.env.ORDERS_GSI_NAME = 'userEmail-createdAt-index';
  });

  describe('GET /orders (lista)', () => {
    it('chama QueryCommand com o email do JWT e devolve 200', async () => {
      mockSend.mockResolvedValueOnce({ Items: [PEDIDO_MOCK] });
      const result = await handler(makeEvent());
      expect(result.statusCode).toBe(200);
      const body = JSON.parse(result.body);
      expect(body).toHaveLength(1);
      expect(body[0].orderId).toBe('ord-123');
      const qCall = QueryCommand.mock.calls[0][0];
      expect(qCall.ExpressionAttributeValues[':email']).toBe('user@test.com');
      expect(qCall.IndexName).toBe('userEmail-createdAt-index');
    });

    it('devolve array vazio quando não há pedidos', async () => {
      mockSend.mockResolvedValueOnce({ Items: [] });
      const result = await handler(makeEvent());
      expect(result.statusCode).toBe(200);
      expect(JSON.parse(result.body)).toEqual([]);
    });

    it('retorna 401 quando JWT está ausente', async () => {
      const result = await handler({ requestContext: {}, pathParameters: null });
      expect(result.statusCode).toBe(401);
    });

    it('retorna 500 em falha de SDK sem expor stack trace', async () => {
      mockSend.mockRejectedValueOnce(new Error('DynamoDB timeout'));
      const result = await handler(makeEvent());
      expect(result.statusCode).toBe(500);
      const body = JSON.parse(result.body);
      expect(body.message).not.toMatch(/DynamoDB/i);
    });
  });

  describe('GET /orders/{orderId}', () => {
    it('devolve 200 com o pedido quando pertence ao usuário', async () => {
      mockSend.mockResolvedValueOnce({ Item: PEDIDO_MOCK });
      const result = await handler(makeEvent({ pathParameters: { orderId: 'ord-123' } }));
      expect(result.statusCode).toBe(200);
      expect(JSON.parse(result.body).orderId).toBe('ord-123');
      const gCall = GetCommand.mock.calls[0][0];
      expect(gCall.Key.orderId).toBe('ord-123');
    });

    it('retorna 403 quando pedido pertence a outro usuário', async () => {
      mockSend.mockResolvedValueOnce({ Item: { ...PEDIDO_MOCK, userEmail: 'outro@test.com' } });
      const result = await handler(makeEvent({ pathParameters: { orderId: 'ord-123' } }));
      expect(result.statusCode).toBe(403);
    });

    it('retorna 404 quando pedido não existe', async () => {
      mockSend.mockResolvedValueOnce({ Item: undefined });
      const result = await handler(makeEvent({ pathParameters: { orderId: 'nao-existe' } }));
      expect(result.statusCode).toBe(404);
    });

    it('retorna 500 em falha de SDK', async () => {
      mockSend.mockRejectedValueOnce(new Error('timeout'));
      const result = await handler(makeEvent({ pathParameters: { orderId: 'ord-123' } }));
      expect(result.statusCode).toBe(500);
    });
  });
});

/**
 * Testes de regressão — getOrders.mjs (BE-14): GET /orders segue LastEvaluatedKey.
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
const { QueryCommand } = await import('@aws-sdk/lib-dynamodb');

const event = {
  requestContext: { authorizer: { jwt: { claims: { email: 'user@test.com' } } } },
  pathParameters: null,
};

describe('getOrders — paginação do GET /orders (BE-14)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSend.mockReset();
    process.env.ORDERS_TABLE = 'CalaboucoOrders';
    process.env.ORDERS_GSI_NAME = 'userEmail-createdAt-index';
  });

  it('segue LastEvaluatedKey: 2ª chamada usa ExclusiveStartKey e a lista é concatenada em ordem', async () => {
    const chave = { orderId: 'o2', userEmail: 'user@test.com', createdAt: '2025-01-02' };
    mockSend
      .mockResolvedValueOnce({ Items: [{ orderId: 'o3' }, { orderId: 'o2' }], LastEvaluatedKey: chave })
      .mockResolvedValueOnce({ Items: [{ orderId: 'o1' }] });

    const r = await handler(event);

    expect(r.statusCode).toBe(200);
    expect(r.headers['Content-Type']).toBe('application/json; charset=utf-8');
    expect(JSON.parse(r.body).map((p) => p.orderId)).toEqual(['o3', 'o2', 'o1']);
    expect(QueryCommand).toHaveBeenCalledTimes(2);
    expect(QueryCommand.mock.calls[0][0].ExclusiveStartKey).toBeUndefined();
    expect(QueryCommand.mock.calls[1][0].ExclusiveStartKey).toEqual(chave);
    expect(QueryCommand.mock.calls[1][0].ScanIndexForward).toBe(false);
    expect(QueryCommand.mock.calls[1][0].ExpressionAttributeValues[':email']).toBe('user@test.com');
  });

  it('uma página só (sem LastEvaluatedKey) → uma única Query', async () => {
    mockSend.mockResolvedValueOnce({ Items: [{ orderId: 'o1' }] });
    await handler(event);
    expect(QueryCommand).toHaveBeenCalledTimes(1);
  });

  it('teto de 20 páginas: não roda indefinidamente se a chave nunca acaba', async () => {
    mockSend.mockResolvedValue({ Items: [{ orderId: 'x' }], LastEvaluatedKey: { orderId: 'x' } });

    const r = await handler(event);

    expect(r.statusCode).toBe(200);
    expect(QueryCommand).toHaveBeenCalledTimes(20);
    expect(JSON.parse(r.body)).toHaveLength(20);
  });

  it('falha numa página seguinte → 500 sem vazar detalhes', async () => {
    const espiao = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockSend
      .mockResolvedValueOnce({ Items: [{ orderId: 'o1' }], LastEvaluatedKey: { orderId: 'o1' } })
      .mockRejectedValueOnce(new Error('throttled'));
    const r = await handler(event);
    expect(r.statusCode).toBe(500);
    espiao.mockRestore();
  });
});

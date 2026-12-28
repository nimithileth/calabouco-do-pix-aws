/**
 * Testes unitários — processOrder.mjs (RF-01 + idempotência)
 *
 * Cobre:
 *  - Formato SQS: event.Records[0].body com envelope EventBridge
 *  - Caminho feliz: UpdateCommand com status CONFIRMED, chaves PIX-XXXXXX-XXXXXX
 *  - Idempotência: ConditionalCheckFailedException → handler retorna sem relançar
 *  - Falha real de DynamoDB → propaga (para SQS retry → DLQ)
 *  - UpdateCommand usa ConditionExpression e ExpressionAttributeNames corretos
 */

import { jest, describe, it, expect, beforeEach } from '@jest/globals';

const mockSend = jest.fn();

jest.unstable_mockModule('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient: jest.fn(() => ({})),
}));

jest.unstable_mockModule('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: { from: jest.fn(() => ({ send: mockSend })) },
  UpdateCommand: jest.fn((p) => ({ _params: p })),
}));

const { handler } = await import('../processOrder.mjs');
const { UpdateCommand } = await import('@aws-sdk/lib-dynamodb');

// Monta evento SQS com envelope EventBridge
const makeSqsEvent = (overrides = {}) => ({
  Records: [
    {
      body: JSON.stringify({
        version: '0',
        source: 'calabouco.orders',
        'detail-type': 'OrderCreated',
        detail: {
          orderId: 'order-uuid-123',
          userEmail: 'aventureiro@calabouco.com',
          itens: [
            { nome: "Baldur's Gate 3" },
            { nome: 'Elden Ring' },
          ],
          ...overrides,
        },
      }),
    },
  ],
});

describe('processOrder handler (SQS + idempotência)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.ORDERS_TABLE = 'CalaboucoOrders';
    mockSend.mockResolvedValue({});
  });

  it('parseia evento SQS com envelope EventBridge corretamente', async () => {
    await handler(makeSqsEvent());
    expect(UpdateCommand).toHaveBeenCalledTimes(1);
    const params = UpdateCommand.mock.calls[0][0];
    expect(params.Key.orderId).toBe('order-uuid-123');
  });

  it('atualiza o pedido para CONFIRMED', async () => {
    await handler(makeSqsEvent());
    const params = UpdateCommand.mock.calls[0][0];
    expect(params.ExpressionAttributeValues[':status']).toBe('CONFIRMED');
  });

  it('usa ConditionExpression de idempotência', async () => {
    await handler(makeSqsEvent());
    const params = UpdateCommand.mock.calls[0][0];
    expect(params.ConditionExpression).toBe(
      'attribute_not_exists(#st) OR #st = :pending'
    );
    expect(params.ExpressionAttributeValues[':pending']).toBe('PENDING');
  });

  it('usa ExpressionAttributeNames para evitar conflito com palavra reservada', async () => {
    await handler(makeSqsEvent());
    const params = UpdateCommand.mock.calls[0][0];
    expect(params.ExpressionAttributeNames['#st']).toBe('status');
  });

  it('gera chaves PIX-XXXXXX-XXXXXX para cada item', async () => {
    await handler(makeSqsEvent());
    const params = UpdateCommand.mock.calls[0][0];
    const chaves = params.ExpressionAttributeValues[':chaves'];
    expect(chaves).toHaveLength(2);
    chaves.forEach((c) => {
      expect(c.chaveAtivacao).toMatch(/^PIX-[0-9A-F]{6}-[0-9A-F]{6}$/);
    });
  });

  it('idempotência: ConditionalCheckFailedException → não relança', async () => {
    const err = new Error('Condition failed');
    err.name = 'ConditionalCheckFailedException';
    mockSend.mockRejectedValueOnce(err);
    // Não deve lançar
    await expect(handler(makeSqsEvent())).resolves.toBeUndefined();
  });

  it('falha real do DynamoDB → propaga para o SQS fazer retry', async () => {
    mockSend.mockRejectedValueOnce(new Error('DynamoDB timeout'));
    await expect(handler(makeSqsEvent())).rejects.toThrow('DynamoDB timeout');
  });

  it('pedido com itens vazios gera array de chaves vazio', async () => {
    await handler(makeSqsEvent({ itens: [] }));
    const params = UpdateCommand.mock.calls[0][0];
    expect(params.ExpressionAttributeValues[':chaves']).toEqual([]);
  });

  it('define processedAt como data ISO válida', async () => {
    await handler(makeSqsEvent());
    const params = UpdateCommand.mock.calls[0][0];
    const ts = params.ExpressionAttributeValues[':processedAt'];
    expect(() => new Date(ts).toISOString()).not.toThrow();
  });

  it('chaves geradas são diferentes entre invocações', async () => {
    await handler(makeSqsEvent());
    const c1 = UpdateCommand.mock.calls[0][0].ExpressionAttributeValues[':chaves'][0].chaveAtivacao;
    jest.clearAllMocks();
    mockSend.mockResolvedValue({});
    await handler(makeSqsEvent());
    const c2 = UpdateCommand.mock.calls[0][0].ExpressionAttributeValues[':chaves'][0].chaveAtivacao;
    expect(c1).not.toBe(c2);
  });

  it('quantidade 3 gera exatamente 3 chaves de ativação diferentes (uma por unidade)', async () => {
    await handler(makeSqsEvent({ itens: [{ nome: 'Elden Ring', quantidade: 3 }] }));
    const chaves = UpdateCommand.mock.calls[0][0].ExpressionAttributeValues[':chaves'];

    expect(chaves).toHaveLength(3);
    chaves.forEach((c) => {
      expect(c.item).toBe('Elden Ring');
      expect(c.chaveAtivacao).toMatch(/^PIX-[0-9A-F]{6}-[0-9A-F]{6}$/);
    });
    expect(new Set(chaves.map((c) => c.chaveAtivacao)).size).toBe(3);
  });

  it('pedido misto: chaves = soma das quantidades (2 + 1), sem quantidade assume 1', async () => {
    await handler(makeSqsEvent({
      itens: [
        { nome: 'Baldur\'s Gate 3', quantidade: 2 },
        { nome: 'Trilha Sonora' },               // sem quantidade → 1
        { nome: 'World of Warcraft', quantidade: 0 }, // inválida → 1
      ],
    }));
    const chaves = UpdateCommand.mock.calls[0][0].ExpressionAttributeValues[':chaves'];

    expect(chaves.map((c) => c.item)).toEqual([
      "Baldur's Gate 3", "Baldur's Gate 3", 'Trilha Sonora', 'World of Warcraft',
    ]);
  });

  it('processa batch com múltiplos records, confirmando cada pedido individualmente', async () => {
    const event = {
      Records: [
        {
          body: JSON.stringify({
            version: '0',
            source: 'calabouco.orders',
            'detail-type': 'OrderCreated',
            detail: { orderId: 'order-A', userEmail: 'a@test.com', itens: [{ nome: 'Jogo A' }] },
          }),
        },
        {
          body: JSON.stringify({
            version: '0',
            source: 'calabouco.orders',
            'detail-type': 'OrderCreated',
            detail: { orderId: 'order-B', userEmail: 'b@test.com', itens: [{ nome: 'Jogo B' }] },
          }),
        },
      ],
    };

    await handler(event);

    // Deve ter chamado UpdateCommand uma vez por record
    expect(UpdateCommand).toHaveBeenCalledTimes(2);
    const ids = UpdateCommand.mock.calls.map(c => c[0].Key.orderId);
    expect(ids).toContain('order-A');
    expect(ids).toContain('order-B');
  });
});

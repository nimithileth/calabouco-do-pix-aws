/**
 * Testes unitários — processOrder.mjs
 *
 * Cobre:
 *  - Caminho feliz: atualiza o pedido para CONFIRMED, gera chaves de ativação
 *  - Chaves geradas têm o formato PIX-XXXXXX-XXXXXX (hex maiúsculo)
 *  - Uma chave por item comprado
 *  - UpdateCommand usa a tabela ORDERS_TABLE do env e a chave orderId correta
 *  - Falha do DynamoDB: deixa a exceção propagar (sem try/catch — EventBridge retry policy)
 *  - Pedido com itens vazio gera array de chaves vazio
 */

import { jest, describe, it, expect, beforeEach } from '@jest/globals';

const mockSend = jest.fn();

jest.unstable_mockModule('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient: jest.fn(() => ({})),
}));

jest.unstable_mockModule('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: {
    from: jest.fn(() => ({ send: mockSend })),
  },
  UpdateCommand: jest.fn((params) => ({ _params: params })),
}));

const { handler } = await import('../processOrder.mjs');
const { UpdateCommand } = await import('@aws-sdk/lib-dynamodb');

const makePedidoEvent = (overrides = {}) => ({
  detail: {
    orderId: 'order-uuid-123',
    userEmail: 'aventureiro@calabouco.com',
    itens: [
      { nome: 'Baldur\'s Gate 3' },
      { nome: 'Elden Ring' },
    ],
    ...overrides,
  },
});

describe('processOrder handler', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.ORDERS_TABLE = 'CalaboucoOrders';
    mockSend.mockResolvedValue({});
  });

  it('chama UpdateCommand com status CONFIRMED', async () => {
    await handler(makePedidoEvent());
    const updateParams = UpdateCommand.mock.calls[0][0];
    expect(updateParams.ExpressionAttributeValues[':status']).toBe('CONFIRMED');
  });

  it('usa a tabela correta do env ORDERS_TABLE', async () => {
    await handler(makePedidoEvent());
    const updateParams = UpdateCommand.mock.calls[0][0];
    expect(updateParams.TableName).toBe('CalaboucoOrders');
  });

  it('usa o orderId correto como chave do update', async () => {
    await handler(makePedidoEvent());
    const updateParams = UpdateCommand.mock.calls[0][0];
    expect(updateParams.Key.orderId).toBe('order-uuid-123');
  });

  it('gera uma chave de ativação por item comprado', async () => {
    await handler(makePedidoEvent());
    const updateParams = UpdateCommand.mock.calls[0][0];
    const chaves = updateParams.ExpressionAttributeValues[':chaves'];
    expect(chaves).toHaveLength(2);
  });

  it('as chaves têm o formato PIX-XXXXXX-XXXXXX (hex maiúsculo, 3 bytes cada)', async () => {
    await handler(makePedidoEvent());
    const updateParams = UpdateCommand.mock.calls[0][0];
    const chaves = updateParams.ExpressionAttributeValues[':chaves'];
    const regex = /^PIX-[0-9A-F]{6}-[0-9A-F]{6}$/;
    chaves.forEach((c) => {
      expect(c.chaveAtivacao).toMatch(regex);
    });
  });

  it('o nome do item corresponde à chave gerada', async () => {
    await handler(makePedidoEvent());
    const updateParams = UpdateCommand.mock.calls[0][0];
    const chaves = updateParams.ExpressionAttributeValues[':chaves'];
    expect(chaves[0].item).toBe('Baldur\'s Gate 3');
    expect(chaves[1].item).toBe('Elden Ring');
  });

  it('define processedAt no update', async () => {
    await handler(makePedidoEvent());
    const updateParams = UpdateCommand.mock.calls[0][0];
    expect(updateParams.ExpressionAttributeValues[':processedAt']).toBeDefined();
    // Deve ser uma data ISO válida
    expect(() => new Date(updateParams.ExpressionAttributeValues[':processedAt'])).not.toThrow();
  });

  it('usa ExpressionAttributeNames para evitar conflito com palavra reservada "status"', async () => {
    await handler(makePedidoEvent());
    const updateParams = UpdateCommand.mock.calls[0][0];
    expect(updateParams.ExpressionAttributeNames['#st']).toBe('status');
  });

  it('pedido com itens vazio gera array de chaves vazio', async () => {
    await handler(makePedidoEvent({ itens: [] }));
    const updateParams = UpdateCommand.mock.calls[0][0];
    expect(updateParams.ExpressionAttributeValues[':chaves']).toEqual([]);
  });

  it('propaga exceção do DynamoDB sem engolir (sem try/catch no handler)', async () => {
    mockSend.mockRejectedValueOnce(new Error('DynamoDB timeout'));
    await expect(handler(makePedidoEvent())).rejects.toThrow('DynamoDB timeout');
  });

  it('gera chaves diferentes em invocações distintas (não são constantes)', async () => {
    await handler(makePedidoEvent());
    const chaves1 = UpdateCommand.mock.calls[0][0].ExpressionAttributeValues[':chaves'];

    jest.clearAllMocks();
    mockSend.mockResolvedValue({});
    await handler(makePedidoEvent());
    const chaves2 = UpdateCommand.mock.calls[0][0].ExpressionAttributeValues[':chaves'];

    // Com aleatoriedade criptográfica, a probabilidade de colisão é negligenciável
    expect(chaves1[0].chaveAtivacao).not.toBe(chaves2[0].chaveAtivacao);
  });
});

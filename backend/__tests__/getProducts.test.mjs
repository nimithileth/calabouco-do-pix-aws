/**
 * Testes unitários — getProducts.mjs
 *
 * Cobre:
 *  - Caminho feliz: scan retorna itens, resposta 200 ordenada por id numérico
 *  - Scan vazio: retorna 200 com array vazio
 *  - Variável de ambiente PRODUCTS_TABLE é passada ao ScanCommand
 *  - Falha de SDK: retorna 500 com mensagem de erro amigável
 */

import { jest, describe, it, expect, beforeEach } from '@jest/globals';

// --- Mock do AWS SDK antes de importar o handler ---
const mockSend = jest.fn();

jest.unstable_mockModule('@aws-sdk/client-dynamodb', () => ({
  DynamoDBClient: jest.fn(() => ({})),
}));

jest.unstable_mockModule('@aws-sdk/lib-dynamodb', () => ({
  DynamoDBDocumentClient: {
    from: jest.fn(() => ({ send: mockSend })),
  },
  ScanCommand: jest.fn((params) => ({ _params: params })),
}));

// Importação dinâmica DEPOIS dos mocks (obrigatório em ESM)
const { handler } = await import('../getProducts.mjs');
const { ScanCommand } = await import('@aws-sdk/lib-dynamodb');

describe('getProducts handler', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.PRODUCTS_TABLE = 'CalaboucoProducts';
  });

  it('retorna 200 com produtos ordenados por id numérico', async () => {
    mockSend.mockResolvedValueOnce({
      Items: [
        { id: 3, nome: 'Elden Ring', preco: 199.99 },
        { id: 1, nome: 'Baldur\'s Gate', preco: 59.90 },
        { id: 2, nome: 'Dark Souls', preco: 89.90 },
      ],
    });

    const result = await handler();

    expect(result.statusCode).toBe(200);
    const body = JSON.parse(result.body);
    expect(body).toHaveLength(3);
    expect(body[0].id).toBe(1);
    expect(body[1].id).toBe(2);
    expect(body[2].id).toBe(3);
  });

  it('usa o nome da tabela da variável de ambiente PRODUCTS_TABLE', async () => {
    mockSend.mockResolvedValueOnce({ Items: [] });

    await handler();

    expect(ScanCommand).toHaveBeenCalledWith(
      expect.objectContaining({ TableName: 'CalaboucoProducts' })
    );
  });

  it('retorna 200 com array vazio quando o scan não encontra itens', async () => {
    mockSend.mockResolvedValueOnce({ Items: [] });

    const result = await handler();

    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body)).toEqual([]);
  });

  it('retorna 200 quando Items é undefined (DynamoDB pode omitir o campo)', async () => {
    mockSend.mockResolvedValueOnce({});

    const result = await handler();

    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body)).toEqual([]);
  });

  it('retorna 500 e mensagem amigável quando o SDK lança exceção', async () => {
    mockSend.mockRejectedValueOnce(new Error('ProvisionedThroughputExceededException'));

    const result = await handler();

    expect(result.statusCode).toBe(500);
    const body = JSON.parse(result.body);
    expect(body).toHaveProperty('message');
    expect(body.message).toMatch(/erro interno/i);
  });

  it('define Content-Type application/json; charset=utf-8 em todos os casos', async () => {
    mockSend.mockResolvedValueOnce({ Items: [] });
    const ok = await handler();
    expect(ok.headers['Content-Type']).toBe('application/json; charset=utf-8');

    mockSend.mockRejectedValueOnce(new Error('boom'));
    const err = await handler();
    expect(err.headers['Content-Type']).toBe('application/json; charset=utf-8');
  });
});

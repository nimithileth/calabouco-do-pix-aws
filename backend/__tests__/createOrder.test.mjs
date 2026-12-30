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
 *  - Falha do EventBridge → 503 (BE-01)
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
    deliveryType: 'digital',
    deliveryEmail: 'entrega@calabouco.com',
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

  it('retorna 401 sem e-mail no JWT e não grava pedido nem publica evento', async () => {
    const semEmail = { ...makeEvent(), requestContext: { authorizer: { jwt: { claims: {} } } } };
    const result = await handler(semEmail);
    expect(result.statusCode).toBe(401);
    expect(result.headers['Content-Type']).toBe('application/json; charset=utf-8');
    expect(JSON.parse(result.body).message).toBe('Token inválido ou ausente.');
    expect(mockDynamoSend).not.toHaveBeenCalled();
    expect(mockEbSend).not.toHaveBeenCalled();
  });

  it('retorna 401 sem requestContext (nunca usa e-mail genérico)', async () => {
    const { requestContext, ...semContexto } = makeEvent();
    const result = await handler(semContexto);
    expect(result.statusCode).toBe(401);
    expect(PutCommand).not.toHaveBeenCalled();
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
    expect(putCall.Item.desconto).toBe(10);
    expect(putCall.Item.totalFinal).toBe(189.99);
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

  it('retorna 503 (não 500/202) em exceção do EventBridge, com orderId', async () => {
    const espiao = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockEbSend.mockRejectedValueOnce(new Error('EventBridge error'));
    const result = await handler(makeEvent());
    expect(result.statusCode).toBe(503);
    expect(JSON.parse(result.body).orderId).toBeDefined();
    espiao.mockRestore();
  });

  it('retorna 400 (não 500) para JSON inválido no body', async () => {
    const event = { ...makeEvent(), body: '{invalid' };
    const result = await handler(event);
    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body).message).toBe('Body inválido.');
    expect(mockDynamoSend).not.toHaveBeenCalled();
  });

  it.each([
    ['null', 'null'],
    ['array', '[1,2,3]'],
    ['número', '42'],
    ['string JSON', '"texto"'],
  ])('body JSON que não é objeto (%s) → 400', async (_rotulo, bruto) => {
    const result = await handler({ ...makeEvent(), body: bruto });
    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body).message).toBe('Body inválido.');
    expect(mockDynamoSend).not.toHaveBeenCalled();
  });

  it('body ausente continua tratado como objeto vazio → 400 (deliveryType é validado antes do carrinho)', async () => {
    const result = await handler({ ...makeEvent(), body: undefined });
    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body).message).toBe('deliveryType inválido: use "digital" ou "physical".');
    expect(mockDynamoSend).not.toHaveBeenCalled();
  });

  it('body sem itens, mas com entrega válida → 400 de carrinho vazio', async () => {
    const result = await handler(makeEvent({ itens: [] }));
    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body).message).toBe('O carrinho está vazio.');
  });

  it('erro interno logado só com a mensagem, sem o objeto do SDK (500 genérico ao cliente)', async () => {
    const espiao = jest.spyOn(console, 'error').mockImplementation(() => {});
    const erroSdk = Object.assign(new Error('DynamoDB timeout'), {
      $metadata: { requestId: 'abc' },
      arn: 'arn:aws:dynamodb:us-east-1:123456789012:table/CalaboucoProducts',
    });
    mockDynamoSend.mockRejectedValueOnce(erroSdk);

    const result = await handler(makeEvent());

    expect(result.statusCode).toBe(500);
    expect(JSON.parse(result.body).message).toBe('Erro ao registrar o pedido.');
    expect(espiao).toHaveBeenCalledWith('Erro ao criar pedido:', 'DynamoDB timeout');
    const logado = JSON.stringify(espiao.mock.calls);
    expect(logado).not.toContain('arn:aws');
    expect(logado).not.toContain('requestId');
    espiao.mockRestore();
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

// ─── DLC e assinatura: preço sempre do catálogo ──────────────────────────────
// Fixtures com a mesma forma do catálogo real (scripts/products.json):
//  - DLC tem id string com hífen ("bg3-deluxe"); no carrinho o id vira "3-bg3-deluxe".
//  - Assinatura NÃO tem `preco`: só `planos[]`.

const PRODUTO_COM_DLC = {
  id: 3,
  nome: "Baldur's Gate 3",
  preco: 199.99,
  dlcs: [
    { id: 'bg3-deluxe', nome: 'Digital Deluxe Edition DLC', preco: 97.45 },
    { id: 'bg3-trilha', nome: 'Trilha Sonora', preco: 30 },
  ],
};

const ASSINATURA_MOCK = {
  id: 19,
  nome: 'World of Warcraft',
  tipo: 'assinatura',
  planos: [
    { id: 'wow-1m', label: '1 mês', duracao: '30 dias', preco: 54.9 },
    { id: 'wow-3m', label: '3 meses', duracao: '90 dias', preco: 153.71 },
  ],
};

// GetCommand por Key.id → devolve o produto do mapa (ou Item undefined)
function mockCatalogo(porId) {
  mockDynamoSend.mockImplementation((cmd) => {
    const key = cmd._params && cmd._params.Key;
    if (key && 'id' in key) return Promise.resolve({ Item: porId[key.id] });
    return Promise.resolve({});
  });
}

function itemGravado(indice = 0) {
  return PutCommand.mock.calls[0][0].Item.itens[indice];
}

describe('createOrder handler — DLC e assinatura (preço server-side)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.ORDERS_TABLE = 'CalaboucoOrders';
    process.env.PRODUCTS_TABLE = 'CalaboucoProducts';
    process.env.EVENT_BUS_NAME = 'CalaboucoEventBus';
    mockEbSend.mockResolvedValue({});
    mockCatalogo({ 3: PRODUTO_COM_DLC, 19: ASSINATURA_MOCK });
  });

  // ─── DLC ───────────────────────────────────────────────────────────────────

  it('DLC válida (id composto "3-bg3-deluxe"): busca o produto pai e usa o preço da DLC, ignorando preço adulterado', async () => {
    const result = await handler(makeEvent({
      itens: [{ id: '3-bg3-deluxe', tipo: 'dlc', quantidade: 1, preco: 0.01, precoUnitario: 0.01 }],
    }));

    expect(result.statusCode).toBe(202);

    // Antes: Number("3-bg3-deluxe") = NaN. Agora a chave é o id numérico do produto PAI.
    const getCall = GetCommand.mock.calls[0][0];
    expect(getCall.TableName).toBe('CalaboucoProducts');
    expect(getCall.Key.id).toBe(3);

    expect(itemGravado()).toMatchObject({
      id: '3-bg3-deluxe',
      produtoId: 3,
      dlcId: 'bg3-deluxe',
      tipo: 'dlc',
      quantidade: 1,
      precoUnitario: 97.45,
    });
    expect(itemGravado().nome).toBe("Baldur's Gate 3 — Digital Deluxe Edition DLC");

    const { Item } = PutCommand.mock.calls[0][0];
    expect(Item.totalBruto).toBe(97.45);
    expect(Item.totalFinal).toBe(97.45);
  });

  it('DLC com produtoId + dlcId explícitos (sem id): mesmo resultado, quantidade 2', async () => {
    const result = await handler(makeEvent({
      itens: [{ produtoId: 3, dlcId: 'bg3-trilha', quantidade: 2 }],
    }));

    expect(result.statusCode).toBe(202);
    expect(GetCommand.mock.calls[0][0].Key.id).toBe(3);
    expect(itemGravado()).toMatchObject({ dlcId: 'bg3-trilha', quantidade: 2, precoUnitario: 30 });
    expect(PutCommand.mock.calls[0][0].Item.totalFinal).toBe(60);
  });

  it('DLC inexistente no produto → 400, sem gravar pedido nem publicar evento', async () => {
    const result = await handler(makeEvent({ itens: [{ id: '3-dlc-que-nao-existe', quantidade: 1 }] }));

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body).message).toMatch(/DLC/);
    expect(PutCommand).not.toHaveBeenCalled();
    expect(mockEbSend).not.toHaveBeenCalled();
  });

  it('DLC que existe em OUTRO produto não vale para este (19 não tem "bg3-deluxe") → 400', async () => {
    const result = await handler(makeEvent({ itens: [{ id: '19-bg3-deluxe', quantidade: 1 }] }));

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body).message).toMatch(/DLC/);
    expect(PutCommand).not.toHaveBeenCalled();
  });

  it('DLC de produto pai que não existe no catálogo → 400', async () => {
    const result = await handler(makeEvent({ itens: [{ id: '999-bg3-deluxe', quantidade: 1 }] }));

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body).message).toMatch(/não encontrado/i);
    expect(PutCommand).not.toHaveBeenCalled();
  });

  // ─── Assinatura ────────────────────────────────────────────────────────────

  it('assinatura com planoId válido: usa preço e rótulo do plano no catálogo, ignorando os do cliente', async () => {
    const result = await handler(makeEvent({
      itens: [{ id: 19, tipo: 'assinatura', planoId: 'wow-3m', planoLabel: 'FRAUDE', preco: 0.01, quantidade: 1 }],
    }));

    expect(result.statusCode).toBe(202);
    expect(GetCommand.mock.calls[0][0].Key.id).toBe(19);
    expect(itemGravado()).toMatchObject({
      id: 19,
      nome: 'World of Warcraft',
      tipo: 'assinatura',
      planoId: 'wow-3m',
      planoLabel: '3 meses',
      precoUnitario: 153.71,
      quantidade: 1,
    });
    expect(PutCommand.mock.calls[0][0].Item.totalFinal).toBe(153.71);
  });

  it('assinatura com planoId inexistente → 400, sem gravar pedido', async () => {
    const result = await handler(makeEvent({ itens: [{ id: 19, planoId: 'wow-99m', quantidade: 1 }] }));

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body).message).toMatch(/Plano/);
    expect(PutCommand).not.toHaveBeenCalled();
    expect(mockEbSend).not.toHaveBeenCalled();
  });

  it('assinatura sem planoId → 400 (antes o total virava NaN: produto não tem preço próprio)', async () => {
    const result = await handler(makeEvent({ itens: [{ id: 19, quantidade: 1 }] }));

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body).message).toMatch(/assinatura/i);
    expect(PutCommand).not.toHaveBeenCalled();
  });

  it('planoId em produto que não é assinatura (sem planos[]) → 400', async () => {
    const result = await handler(makeEvent({ itens: [{ id: 3, planoId: 'wow-1m', quantidade: 1 }] }));

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body).message).toMatch(/Plano/);
    expect(PutCommand).not.toHaveBeenCalled();
  });

  // ─── Pedido misto e validações mantidas ────────────────────────────────────

  it('pedido misto (jogo + DLC + assinatura): cada linha com o preço certo e total somado', async () => {
    const result = await handler(makeEvent({
      itens: [
        { id: 3, quantidade: 1 },
        { id: '3-bg3-deluxe', quantidade: 1 },
        { id: 19, planoId: 'wow-1m', quantidade: 1 },
      ],
    }));

    expect(result.statusCode).toBe(202);
    expect(GetCommand).toHaveBeenCalledTimes(3);

    const itens = PutCommand.mock.calls[0][0].Item.itens;
    expect(itens.map((i) => i.tipo)).toEqual(['jogo', 'dlc', 'assinatura']);
    expect(itens.map((i) => i.precoUnitario)).toEqual([199.99, 97.45, 54.9]);
    expect(PutCommand.mock.calls[0][0].Item.totalBruto).toBe(352.34);
  });

  it('o tipo vem do catálogo, não do cliente: "tipo: dlc" num jogo comum é tratado como jogo', async () => {
    const result = await handler(makeEvent({ itens: [{ id: 3, tipo: 'dlc', quantidade: 1 }] }));

    expect(result.statusCode).toBe(202);
    expect(itemGravado()).toMatchObject({ tipo: 'jogo', precoUnitario: 199.99 });
  });

  it('quantidade continua sanitizada (1..99) para DLC e assinatura', async () => {
    const result = await handler(makeEvent({
      itens: [
        { id: '3-bg3-deluxe', quantidade: -5 },
        { id: 19, planoId: 'wow-1m', quantidade: 9999 },
      ],
    }));

    expect(result.statusCode).toBe(202);
    expect(itemGravado(0).quantidade).toBe(1);
    expect(itemGravado(1).quantidade).toBe(99);
  });

  it('limite de 50 itens continua valendo com DLCs no carrinho', async () => {
    const itens = Array.from({ length: 51 }, () => ({ id: '3-bg3-deluxe', quantidade: 1 }));
    const result = await handler(makeEvent({ itens }));

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body).message).toMatch(/50 itens/i);
    expect(mockDynamoSend).not.toHaveBeenCalled();
  });

  it('metodoPagamento continua validado: "boleto" com DLC → 400', async () => {
    const result = await handler(makeEvent({
      itens: [{ id: '3-bg3-deluxe', quantidade: 1 }],
      metodoPagamento: 'boleto',
    }));

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body).message).toBe('Método de pagamento inválido.');
    expect(mockDynamoSend).not.toHaveBeenCalled();
  });

  it('PIX aplica 5% sobre o total de DLC + assinatura', async () => {
    const result = await handler(makeEvent({
      itens: [
        { id: '3-bg3-deluxe', quantidade: 1 },
        { id: 19, planoId: 'wow-1m', quantidade: 1 },
      ],
      metodoPagamento: 'pix',
    }));

    expect(result.statusCode).toBe(202);
    const { Item } = PutCommand.mock.calls[0][0];
    expect(Item.totalBruto).toBe(152.35); // 97.45 + 54.90
    expect(Item.desconto).toBe(7.62);
    expect(Item.totalFinal).toBe(144.73);
  });

  // ─── Ids inválidos nunca chegam ao DynamoDB ────────────────────────────────

  it.each([
    ['texto', 'abc'],
    ['composto sem número no início', 'abc-xyz'],
    ['composto sem dlcId', '3-'],
    ['zero', 0],
    ['negativo', -3],
    ['decimal', 1.5],
  ])('id inválido (%s) → 400 sem consultar o DynamoDB', async (_rotulo, id) => {
    const result = await handler(makeEvent({ itens: [{ id, quantidade: 1 }] }));

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body).message).toBe('Item inválido no carrinho.');
    expect(mockDynamoSend).not.toHaveBeenCalled();
  });

  it('item nulo dentro de itens → 400 (antes dava TypeError e 500)', async () => {
    const result = await handler(makeEvent({ itens: [null] }));

    expect(result.statusCode).toBe(400);
    expect(mockDynamoSend).not.toHaveBeenCalled();
  });

  it('itens que não é array → 400', async () => {
    const result = await handler(makeEvent({ itens: { length: 3 } }));

    expect(result.statusCode).toBe(400);
    expect(mockDynamoSend).not.toHaveBeenCalled();
  });

  it('id numérico em string ("3") continua funcionando como jogo', async () => {
    const result = await handler(makeEvent({ itens: [{ id: '3', quantidade: 1 }] }));

    expect(result.statusCode).toBe(202);
    expect(GetCommand.mock.calls[0][0].Key.id).toBe(3);
    expect(itemGravado()).toMatchObject({ tipo: 'jogo', precoUnitario: 199.99 });
  });

  it('produto sem preço válido no catálogo → 500 (nunca grava total NaN)', async () => {
    mockCatalogo({ 4: { id: 4, nome: 'Catálogo quebrado' } });

    const result = await handler(makeEvent({ itens: [{ id: 4, quantidade: 1 }] }));

    expect(result.statusCode).toBe(500);
    expect(PutCommand).not.toHaveBeenCalled();
  });
});

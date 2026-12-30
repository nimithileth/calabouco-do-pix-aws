/**
 * Testes — processOrder.mjs: chaves digitais, e-mail SESv2 e emailStatus (Desafio 3)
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
const { UpdateCommand } = await import('@aws-sdk/lib-dynamodb');
const { SendEmailCommand } = await import('@aws-sdk/client-sesv2');

const ENDERECO = {
  street: 'Rua das Flores, 123',
  complement: 'Apto 4',
  neighborhood: 'Centro',
  city: 'São Paulo',
  state: 'SP',
  zipCode: '01234-567',
};
const DETAIL_BASE = {
  orderId: 'abcdef12-3456-7890-abcd-ef1234567890',
  userEmail: 'comprador@calabouco.com',
  itens: [
    { nome: "Baldur's Gate 3", quantidade: 2 },
    { nome: 'Elden Ring', quantidade: 1 },
  ],
  totalFinal: 400,
};
const DIGITAL = { ...DETAIL_BASE, deliveryType: 'digital', deliveryEmail: 'entrega@exemplo.com' };
const FISICO = { ...DETAIL_BASE, deliveryType: 'physical', shippingAddress: ENDERECO };

const record = (detail) => ({ body: JSON.stringify({ 'detail-type': 'OrderCreated', detail }) });
const evento = (...details) => ({ Records: details.map(record) });

const erroNomeado = (name, message = 'erro') => Object.assign(new Error(message), { name });
const updates = () => UpdateCommand.mock.calls.map((c) => c[0]);
const updateConfirmacao = (i = 0) => updates().filter((p) => p.ExpressionAttributeValues[':status'])[i];
const updateEmail = (i = 0) => updates().filter((p) => p.ExpressionAttributeValues[':emailStatus'])[i];
const emailEnviado = (i = 0) => SendEmailCommand.mock.calls[i][0];

const CHAVE_RE = /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/;

describe('processOrder — entrega e e-mail', () => {
  let logSpy;
  let warnSpy;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.ORDERS_TABLE = 'CalaboucoOrders';
    process.env.SENDER_EMAIL = 'loja@calabouco.com';
    mockSend.mockResolvedValue({});
    mockSesSend.mockResolvedValue({ MessageId: 'm1' });
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    logSpy.mockRestore();
    warnSpy.mockRestore();
    delete process.env.SENDER_EMAIL;
  });

  const logsTexto = () => JSON.stringify([...logSpy.mock.calls, ...warnSpy.mock.calls]);

  describe('digital', () => {
    it('gera N chaves XXXX-XXXX-XXXX (soma das quantidades) e grava em chaves', async () => {
      await handler(evento(DIGITAL));
      const chaves = updateConfirmacao().ExpressionAttributeValues[':chaves'];
      expect(chaves).toHaveLength(3);
      chaves.forEach((c) => expect(c.chaveAtivacao).toMatch(CHAVE_RE));
      expect(chaves.map((c) => c.item)).toEqual(["Baldur's Gate 3", "Baldur's Gate 3", 'Elden Ring']);
      expect(new Set(chaves.map((c) => c.chaveAtivacao)).size).toBe(3);
    });

    it('envia e-mail ao deliveryEmail com as chaves e marca emailStatus "sent"', async () => {
      await handler(evento(DIGITAL));
      const chaves = updateConfirmacao().ExpressionAttributeValues[':chaves'];

      expect(mockSesSend).toHaveBeenCalledTimes(1);
      const p = emailEnviado();
      expect(p.FromEmailAddress).toBe('loja@calabouco.com');
      expect(p.Destination).toEqual({ ToAddresses: ['entrega@exemplo.com'] });
      expect(p.Content.Simple.Subject.Charset).toBe('UTF-8');
      expect(p.Content.Simple.Body.Text.Charset).toBe('UTF-8');
      for (const c of chaves) expect(p.Content.Simple.Body.Text.Data).toContain(c.chaveAtivacao);

      const upd = updateEmail();
      expect(upd.Key.orderId).toBe(DIGITAL.orderId);
      expect(upd.ExpressionAttributeValues[':emailStatus']).toBe('sent');
      expect(() => new Date(upd.ExpressionAttributeValues[':emailProcessedAt']).toISOString()).not.toThrow();
      expect(logSpy.mock.calls.some((c) => String(c[0]).includes('emailStatus: sent') && String(c[0]).includes(DIGITAL.orderId))).toBe(true);
    });

    it('o e-mail só é enviado depois da confirmação condicional', async () => {
      const ordem = [];
      mockSend.mockImplementation(async (cmd) => {
        ordem.push(cmd._params.ExpressionAttributeValues[':status'] ? 'confirma' : 'emailStatus');
        return {};
      });
      mockSesSend.mockImplementation(async () => { ordem.push('ses'); return {}; });
      await handler(evento(DIGITAL));
      expect(ordem).toEqual(['confirma', 'ses', 'emailStatus']);
    });
  });

  describe('físico', () => {
    it('não gera chaves, envia e-mail ao userEmail com o endereço e marca "sent"', async () => {
      await handler(evento(FISICO));
      expect(updateConfirmacao().ExpressionAttributeValues[':chaves']).toEqual([]);

      const p = emailEnviado();
      expect(p.Destination).toEqual({ ToAddresses: ['comprador@calabouco.com'] });
      expect(p.Content.Simple.Body.Text.Data).toContain(
        'Rua das Flores, 123 - Apto 4, Centro, São Paulo/SP, CEP 01234-567',
      );
      expect(updateEmail().ExpressionAttributeValues[':emailStatus']).toBe('sent');
    });
  });

  describe('falhas do envio (melhor esforço)', () => {
    it('MessageRejected (sandbox) não lança; pedido confirmado; emailStatus "simulated_or_failed"', async () => {
      mockSesSend.mockRejectedValueOnce(erroNomeado('MessageRejected', 'Email address is not verified: entrega@exemplo.com'));

      await expect(handler(evento(DIGITAL))).resolves.toBeUndefined();

      expect(updateConfirmacao().ExpressionAttributeValues[':status']).toBe('CONFIRMED');
      expect(updateEmail().ExpressionAttributeValues[':emailStatus']).toBe('simulated_or_failed');
      expect(warnSpy).toHaveBeenCalled();
    });

    it('log da simulação é mascarado: sem e-mail completo, com chaves', async () => {
      mockSesSend.mockRejectedValueOnce(erroNomeado('MessageRejected', 'Email address is not verified: entrega@exemplo.com'));
      await handler(evento(DIGITAL));
      const chaves = updateConfirmacao().ExpressionAttributeValues[':chaves'];

      const saida = logsTexto();
      expect(saida).not.toContain('entrega@exemplo.com');
      expect(saida).not.toContain('comprador@calabouco.com');
      expect(saida).toContain('e***@exemplo.com');
      expect(saida).toContain('MessageRejected');
      expect(saida).toContain(DIGITAL.orderId);
      for (const c of chaves) expect(saida).toContain(c.chaveAtivacao);
    });

    it('físico: log da simulação redige o endereço e mantém cidade/UF', async () => {
      mockSesSend.mockRejectedValueOnce(erroNomeado('MessageRejected'));
      await handler(evento(FISICO));

      const saida = logsTexto();
      expect(saida).not.toContain('Rua das Flores');
      expect(saida).not.toContain('Apto 4');
      expect(saida).not.toContain('Centro');
      expect(saida).not.toContain('01234-567');
      expect(saida).not.toContain('comprador@calabouco.com');
      expect(saida).toContain('c***@calabouco.com');
      expect(saida).toContain('São Paulo/SP');
    });

    it.each([undefined, '', '   '])('SENDER_EMAIL = %p: não chama o SES e marca "simulated_or_failed"', async (valor) => {
      if (valor === undefined) delete process.env.SENDER_EMAIL;
      else process.env.SENDER_EMAIL = valor;

      await expect(handler(evento(DIGITAL))).resolves.toBeUndefined();

      expect(mockSesSend).not.toHaveBeenCalled();
      expect(updateEmail().ExpressionAttributeValues[':emailStatus']).toBe('simulated_or_failed');
      expect(warnSpy).toHaveBeenCalled();
    });

    it('falha ao gravar emailStatus não lança e registra aviso', async () => {
      mockSend.mockImplementation(async (cmd) => {
        if (cmd._params.ExpressionAttributeValues[':emailStatus']) throw erroNomeado('ProvisionedThroughputExceededException');
        return {};
      });
      await expect(handler(evento(DIGITAL))).resolves.toBeUndefined();
      expect(warnSpy.mock.calls.some((c) => String(c[0]).includes('emailStatus'))).toBe(true);
    });

    it('dados de entrega malformados (físico sem endereço) não lançam', async () => {
      const { shippingAddress, ...semEndereco } = FISICO;
      await expect(handler(evento(semEndereco))).resolves.toBeUndefined();
      expect(mockSesSend).not.toHaveBeenCalled();
      expect(updateEmail().ExpressionAttributeValues[':emailStatus']).toBe('simulated_or_failed');
    });

    it('digital sem deliveryEmail não chama o SES e marca "simulated_or_failed"', async () => {
      const { deliveryEmail, ...semEmail } = DIGITAL;
      await expect(handler(evento(semEmail))).resolves.toBeUndefined();
      expect(mockSesSend).not.toHaveBeenCalled();
      expect(updateEmail().ExpressionAttributeValues[':emailStatus']).toBe('simulated_or_failed');
    });
  });

  describe('idempotência', () => {
    it('mensagem duplicada (ConditionalCheckFailedException) NÃO envia e-mail nem grava emailStatus', async () => {
      mockSend.mockRejectedValueOnce(erroNomeado('ConditionalCheckFailedException'));
      await expect(handler(evento(DIGITAL))).resolves.toBeUndefined();
      expect(mockSesSend).not.toHaveBeenCalled();
      expect(SendEmailCommand).not.toHaveBeenCalled();
      expect(updateEmail()).toBeUndefined();
    });

    it('falha real do DynamoDB na confirmação propaga e não envia e-mail', async () => {
      mockSend.mockRejectedValueOnce(new Error('DynamoDB timeout'));
      await expect(handler(evento(DIGITAL))).rejects.toThrow('DynamoDB timeout');
      expect(mockSesSend).not.toHaveBeenCalled();
    });
  });

  describe('pedido legado (sem deliveryType)', () => {
    it('mantém o formato PIX-XXXXXX-XXXXXX e não envia e-mail', async () => {
      await handler(evento(DETAIL_BASE));
      const chaves = updateConfirmacao().ExpressionAttributeValues[':chaves'];
      expect(chaves).toHaveLength(3);
      chaves.forEach((c) => expect(c.chaveAtivacao).toMatch(/^PIX-[0-9A-F]{6}-[0-9A-F]{6}$/));
      expect(mockSesSend).not.toHaveBeenCalled();
      expect(updateEmail()).toBeUndefined();
      expect(UpdateCommand).toHaveBeenCalledTimes(1);
    });
  });

  describe('lote', () => {
    it('falha do SES no primeiro registro não impede o processamento do segundo', async () => {
      mockSesSend
        .mockRejectedValueOnce(erroNomeado('Throttling'))
        .mockResolvedValueOnce({ MessageId: 'm2' });
      const segundo = { ...DIGITAL, orderId: 'segundo-pedido-0002', deliveryEmail: 'outro@exemplo.com' };

      await expect(handler(evento(DIGITAL, segundo))).resolves.toBeUndefined();

      expect(updates().filter((p) => p.ExpressionAttributeValues[':status'])).toHaveLength(2);
      expect(mockSesSend).toHaveBeenCalledTimes(2);
      expect(emailEnviado(1).Destination.ToAddresses).toEqual(['outro@exemplo.com']);
      expect(updateEmail(0).ExpressionAttributeValues[':emailStatus']).toBe('simulated_or_failed');
      expect(updateEmail(1).ExpressionAttributeValues[':emailStatus']).toBe('sent');
      expect(updateEmail(1).Key.orderId).toBe('segundo-pedido-0002');
    });
  });
});

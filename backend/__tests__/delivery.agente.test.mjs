/**
 * Testes — campos opcionais usados pelo agente de compras (Desafio 3, checkout conversacional):
 * shippingAddress.recipientName e contactEmail no pedido físico.
 */
import { describe, it, expect } from '@jest/globals';
import { validarEntrega, montarEmailFisico, MSG_CONTACT_EMAIL } from '../delivery.mjs';

const ENDERECO = {
  street: 'Rua das Flores, 123',
  complement: 'Apto 4',
  neighborhood: 'Centro',
  city: 'São Paulo',
  state: 'SP',
  zipCode: '01234-567',
};
const fisico = (over = {}, extra = {}) => ({ deliveryType: 'physical', shippingAddress: { ...ENDERECO, ...over }, ...extra });

describe('validarEntrega — recipientName (opcional)', () => {
  it('sem recipientName: mesma saída de antes (6 campos)', () => {
    const r = validarEntrega(fisico());
    expect(r.ok).toBe(true);
    expect(Object.keys(r.entrega.shippingAddress).sort()).toEqual(
      ['city', 'complement', 'neighborhood', 'state', 'street', 'zipCode'],
    );
  });

  it('null conta como ausente', () => {
    expect(validarEntrega(fisico({ recipientName: null })).entrega.shippingAddress).not.toHaveProperty('recipientName');
  });

  it('normaliza espaços e grava o nome', () => {
    const r = validarEntrega(fisico({ recipientName: '  Maria   da Silva ' }));
    expect(r.entrega.shippingAddress.recipientName).toBe('Maria da Silva');
  });

  it.each(['A', 'x'.repeat(81), 'Maria\u0007', 42, {}, ''])('rejeita recipientName %p', (nome) => {
    expect(validarEntrega(fisico({ recipientName: nome })).ok).toBe(false);
  });
});

describe('validarEntrega — contactEmail (opcional, só físico)', () => {
  it('normaliza e grava contactEmail', () => {
    const r = validarEntrega(fisico({}, { contactEmail: '  Maria@Exemplo.COM ' }));
    expect(r).toEqual({ ok: true, entrega: { deliveryType: 'physical', shippingAddress: ENDERECO, contactEmail: 'maria@exemplo.com' } });
  });

  it('ausente ou null: não grava o campo', () => {
    expect(validarEntrega(fisico()).entrega).not.toHaveProperty('contactEmail');
    expect(validarEntrega(fisico({}, { contactEmail: null })).entrega).not.toHaveProperty('contactEmail');
  });

  it.each(['invalido', 'a@b', 42, ''])('rejeita contactEmail %p', (email) => {
    expect(validarEntrega(fisico({}, { contactEmail: email }))).toEqual({ ok: false, message: MSG_CONTACT_EMAIL });
  });

  it('digital ignora contactEmail (whitelist)', () => {
    const r = validarEntrega({ deliveryType: 'digital', deliveryEmail: 'a@b.com', contactEmail: 'c@d.com' });
    expect(r.entrega).toEqual({ deliveryType: 'digital', deliveryEmail: 'a@b.com' });
  });
});

describe('montarEmailFisico — destinatário e contato', () => {
  const pedido = {
    orderId: 'abcdef12-0000', userEmail: 'conta@calabouco.com', totalFinal: 274.5,
    itens: [{ nome: 'Elden Ring', quantidade: 1 }],
    shippingAddress: { ...ENDERECO, recipientName: 'Maria Silva' },
  };

  it('envia para contactEmail quando existe', () => {
    expect(montarEmailFisico({ ...pedido, contactEmail: 'maria@exemplo.com' }).to).toBe('maria@exemplo.com');
  });

  it('sem contactEmail continua indo para o e-mail da conta', () => {
    expect(montarEmailFisico(pedido).to).toBe('conta@calabouco.com');
  });

  it('inclui o destinatário no texto, mas não na versão redigida (logs)', () => {
    expect(montarEmailFisico(pedido).text).toContain('Destinatário: Maria Silva');
    expect(montarEmailFisico(pedido, { redigirEndereco: true }).text).not.toContain('Maria Silva');
  });
});

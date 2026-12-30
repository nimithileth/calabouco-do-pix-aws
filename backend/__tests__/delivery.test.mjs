/**
 * Testes unitários — delivery.mjs (mídia digital vs. física)
 */
import { describe, it, expect } from '@jest/globals';
import {
  validarEntrega,
  gerarChaveMidiaDigital,
  mascararEmail,
  formatarEndereco,
  montarEmailDigital,
  montarEmailFisico,
} from '../delivery.mjs';

const ENDERECO = {
  street: 'Rua das Flores, 123',
  complement: 'Apto 4',
  neighborhood: 'Centro',
  city: 'São Paulo',
  state: 'SP',
  zipCode: '01234-567',
};

const MSG_END = 'Endereço de entrega inválido: informe rua e número, bairro, cidade, estado (UF) e CEP.';

const fisico = (over = {}) => ({ deliveryType: 'physical', shippingAddress: { ...ENDERECO, ...over } });

describe('validarEntrega — tipo', () => {
  it.each([undefined, null, '', 'Digital', 'fisico', 1, {}])('rejeita deliveryType %p', (tipo) => {
    expect(validarEntrega({ deliveryType: tipo })).toEqual({
      ok: false,
      message: 'deliveryType inválido: use "digital" ou "physical".',
    });
  });

  it('rejeita body sem deliveryType', () => {
    expect(validarEntrega({}).ok).toBe(false);
  });
});

describe('validarEntrega — digital', () => {
  it('aceita e normaliza e-mail (trim + minúsculas)', () => {
    expect(validarEntrega({ deliveryType: 'digital', deliveryEmail: '  Fulano@Exemplo.COM ' })).toEqual({
      ok: true,
      entrega: { deliveryType: 'digital', deliveryEmail: 'fulano@exemplo.com' },
    });
  });

  it('ignora shippingAddress enviado junto', () => {
    const r = validarEntrega({ deliveryType: 'digital', deliveryEmail: 'a@b.com', shippingAddress: ENDERECO });
    expect(r.entrega).toEqual({ deliveryType: 'digital', deliveryEmail: 'a@b.com' });
  });

  const invalidos = {
    'sem @': 'fulano.exemplo.com',
    'com espaço interno': 'ful ano@exemplo.com',
    'sem TLD (a@b)': 'a@b',
    'TLD de 1 letra': 'a@b.c',
    'com \\n no meio': 'a@exemplo.com\nbcc:x@y.com',
    'com tab': 'a\t@exemplo.com',
    'maior que 254': `${'a'.repeat(60)}@${'b'.repeat(200)}.com`,
    'parte local > 64': `${'a'.repeat(65)}@exemplo.com`,
    vazio: '',
    'só espaços': '   ',
    'dois @': 'a@b@exemplo.com',
  };
  it.each(Object.entries(invalidos))('rejeita e-mail %s', (_nome, email) => {
    expect(validarEntrega({ deliveryType: 'digital', deliveryEmail: email })).toEqual({
      ok: false,
      message: 'deliveryEmail inválido.',
    });
  });

  it.each([undefined, null, 42, {}, ['a@b.com']])('rejeita e-mail não string (%p)', (email) => {
    expect(validarEntrega({ deliveryType: 'digital', deliveryEmail: email }).ok).toBe(false);
  });

  it('aceita parte local com exatamente 64 caracteres', () => {
    expect(validarEntrega({ deliveryType: 'digital', deliveryEmail: `${'a'.repeat(64)}@exemplo.com` }).ok).toBe(true);
  });
});

describe('validarEntrega — físico', () => {
  it('aceita endereço completo', () => {
    expect(validarEntrega(fisico())).toEqual({
      ok: true,
      entrega: { deliveryType: 'physical', shippingAddress: ENDERECO },
    });
  });

  it('normaliza UF para maiúsculas, CEP com hífen, trim e espaços repetidos', () => {
    const r = validarEntrega(fisico({
      street: '  Rua   das  Flores,   123 ',
      state: 'rj',
      zipCode: '12345678',
    }));
    expect(r.entrega.shippingAddress).toMatchObject({
      street: 'Rua das Flores, 123',
      state: 'RJ',
      zipCode: '12345-678',
    });
  });

  it('aceita CEP já formatado', () => {
    expect(validarEntrega(fisico({ zipCode: '12345-678' })).entrega.shippingAddress.zipCode).toBe('12345-678');
  });

  it('whitelist: descarta campos extras e ignora deliveryEmail', () => {
    const r = validarEntrega({
      deliveryType: 'physical',
      deliveryEmail: 'a@b.com',
      shippingAddress: { ...ENDERECO, country: 'BR', admin: true },
    });
    expect(r.ok).toBe(true);
    expect(Object.keys(r.entrega).sort()).toEqual(['deliveryType', 'shippingAddress']);
    expect(Object.keys(r.entrega.shippingAddress).sort()).toEqual(
      ['city', 'complement', 'neighborhood', 'state', 'street', 'zipCode'],
    );
  });

  it('complemento é opcional (ausente, nulo ou vazio viram "")', () => {
    for (const complement of [undefined, null, '']) {
      const r = validarEntrega(fisico({ complement }));
      expect(r.ok).toBe(true);
      expect(r.entrega.shippingAddress.complement).toBe('');
    }
  });

  it.each(['street', 'neighborhood', 'city', 'state', 'zipCode'])('rejeita sem %s', (campo) => {
    const end = { ...ENDERECO };
    delete end[campo];
    expect(validarEntrega({ deliveryType: 'physical', shippingAddress: end })).toEqual({ ok: false, message: MSG_END });
  });

  it.each([undefined, null, 'Rua X', [], 5])('rejeita shippingAddress %p', (addr) => {
    expect(validarEntrega({ deliveryType: 'physical', shippingAddress: addr })).toEqual({ ok: false, message: MSG_END });
  });

  it('rejeita UF inexistente (XX) e UF com tamanho errado', () => {
    expect(validarEntrega(fisico({ state: 'XX' })).ok).toBe(false);
    expect(validarEntrega(fisico({ state: 'SPP' })).ok).toBe(false);
    expect(validarEntrega(fisico({ state: 'S' })).ok).toBe(false);
  });

  it.each(['1234567', '123456789', 'abcde-fgh', '12345-67', '1234-5678', '12 345-678'])('rejeita CEP %s', (cep) => {
    expect(validarEntrega(fisico({ zipCode: cep })).ok).toBe(false);
  });

  it.each(['street', 'complement', 'neighborhood', 'city', 'state', 'zipCode'])(
    'rejeita caractere de controle em %s',
    (campo) => {
      const valor = campo === 'state' ? 'S\nP' : campo === 'zipCode' ? '01234-56\u00007' : 'valor\u0007ok\nx';
      expect(validarEntrega(fisico({ [campo]: valor })).ok).toBe(false);
    },
  );

  it('rejeita campo que não é string', () => {
    expect(validarEntrega(fisico({ street: 123 })).ok).toBe(false);
    expect(validarEntrega(fisico({ complement: 5 })).ok).toBe(false);
  });

  it('respeita os limites de tamanho', () => {
    expect(validarEntrega(fisico({ street: 'ab' })).ok).toBe(false);
    expect(validarEntrega(fisico({ street: 'a'.repeat(121) })).ok).toBe(false);
    expect(validarEntrega(fisico({ street: 'a'.repeat(120) })).ok).toBe(true);
    expect(validarEntrega(fisico({ complement: 'a'.repeat(61) })).ok).toBe(false);
    expect(validarEntrega(fisico({ neighborhood: 'a' })).ok).toBe(false);
    expect(validarEntrega(fisico({ neighborhood: 'a'.repeat(81) })).ok).toBe(false);
    expect(validarEntrega(fisico({ city: 'a' })).ok).toBe(false);
    expect(validarEntrega(fisico({ city: 'a'.repeat(81) })).ok).toBe(false);
  });

  it('campo só com espaços conta como vazio', () => {
    expect(validarEntrega(fisico({ city: '   ' })).ok).toBe(false);
  });
});

describe('gerarChaveMidiaDigital', () => {
  it('segue o formato XXXX-XXXX-XXXX com [A-Z0-9]', () => {
    for (let i = 0; i < 50; i++) {
      expect(gerarChaveMidiaDigital()).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    }
  });

  it('gera 1000 chaves sem repetição', () => {
    const chaves = new Set(Array.from({ length: 1000 }, () => gerarChaveMidiaDigital()));
    expect(chaves.size).toBe(1000);
  });
});

describe('mascararEmail', () => {
  it('mantém a primeira letra e o domínio', () => {
    expect(mascararEmail('aventureiro@calabouco.com')).toBe('a***@calabouco.com');
  });

  it('não vaza nada em entrada inválida', () => {
    expect(mascararEmail(undefined)).toBe('***');
    expect(mascararEmail('semarroba')).toBe('***');
    expect(mascararEmail('@dominio.com')).toBe('***');
  });
});

describe('formatarEndereco', () => {
  it('monta uma linha legível', () => {
    expect(formatarEndereco(ENDERECO)).toBe('Rua das Flores, 123 - Apto 4, Centro, São Paulo/SP, CEP 01234-567');
  });

  it('omite o complemento vazio', () => {
    expect(formatarEndereco({ ...ENDERECO, complement: '' })).toBe('Rua das Flores, 123, Centro, São Paulo/SP, CEP 01234-567');
  });
});

describe('montagem dos e-mails', () => {
  const pedidoBase = {
    orderId: 'abcdef12-3456-7890-abcd-ef1234567890',
    userEmail: 'comprador@calabouco.com',
    itens: [
      { nome: "Baldur's Gate 3", quantidade: 2 },
      { nome: 'Elden Ring', quantidade: 1 },
    ],
    totalFinal: 1234.56,
  };

  it('digital: contém cada key ao lado do item, número do pedido, total e destino = deliveryEmail', () => {
    const chaves = [
      { item: "Baldur's Gate 3", chaveAtivacao: 'AAAA-BBBB-CCCC' },
      { item: "Baldur's Gate 3", chaveAtivacao: 'DDDD-EEEE-FFFF' },
      { item: 'Elden Ring', chaveAtivacao: 'GGGG-HHHH-IIII' },
    ];
    const email = montarEmailDigital({ ...pedidoBase, deliveryType: 'digital', deliveryEmail: 'entrega@exemplo.com' }, chaves);

    expect(email.to).toBe('entrega@exemplo.com');
    expect(email.subject).toContain('ABCDEF12');
    for (const c of chaves) expect(email.text).toContain(`${c.item}: ${c.chaveAtivacao}`);
    expect(email.text).toContain('2x Baldur');
    expect(email.text).toContain('Total: R$ 1.234,56');
    expect(email.text).toContain('#ABCDEF12');
    expect(email.text).not.toMatch(/<[a-z]+/i);
  });

  it('físico: contém o endereço formatado e destino = userEmail', () => {
    const email = montarEmailFisico({ ...pedidoBase, deliveryType: 'physical', shippingAddress: ENDERECO });

    expect(email.to).toBe('comprador@calabouco.com');
    expect(email.text).toContain(formatarEndereco(ENDERECO));
    expect(email.text).toContain('Total: R$ 1.234,56');
    expect(email.text).toContain('#ABCDEF12');
  });

  it('físico com redigirEndereco remove rua, complemento, bairro e CEP, mantendo cidade/UF', () => {
    const email = montarEmailFisico(
      { ...pedidoBase, deliveryType: 'physical', shippingAddress: ENDERECO },
      { redigirEndereco: true },
    );
    expect(email.text).not.toContain('Rua das Flores');
    expect(email.text).not.toContain('Apto 4');
    expect(email.text).not.toContain('Centro');
    expect(email.text).not.toContain('01234-567');
    expect(email.text).toContain('[endereço omitido]');
    expect(email.text).toContain('São Paulo/SP');
  });

  it('formata valores pequenos e sem milhar', () => {
    const email = montarEmailFisico({ ...pedidoBase, totalFinal: 59.9, deliveryType: 'physical', shippingAddress: ENDERECO });
    expect(email.text).toContain('Total: R$ 59,90');
  });

  it('físico sem shippingAddress lança TypeError (nunca monta e-mail sem endereço)', () => {
    expect(() => montarEmailFisico({ ...pedidoBase, deliveryType: 'physical' })).toThrow(TypeError);
  });
});
